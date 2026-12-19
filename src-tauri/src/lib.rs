use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    fs,
    future::Future,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
};
use tauri::{ipc::Channel, AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_shell::{
    process::{CommandChild, CommandEvent},
    ShellExt,
};

#[derive(Default)]
struct AppState {
    running: AtomicBool,
    cancelled: AtomicBool,
    active_child: Mutex<Option<CommandChild>>,
}

impl AppState {
    fn terminate_child(&self) {
        let mut guard = self
            .active_child
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(child) = guard.take() {
            let _ = child.kill();
        }
    }

    fn cancel(&self) {
        self.cancelled.store(true, Ordering::Release);
        self.terminate_child();
    }

    fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Acquire)
    }
}

struct RunningGuard<'a>(&'a AtomicBool);

impl Drop for RunningGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BatchRequest {
    inputs: Vec<String>,
    output_root: String,
    convert_tex: bool,
    copy_project: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct BatchEvent {
    event: &'static str,
    data: Value,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BridgeEvent {
    #[serde(rename = "type")]
    kind: String,
    total_steps: Option<u32>,
    percent: Option<u8>,
    output_path: Option<String>,
    code: Option<String>,
    message: Option<String>,
}

#[tauri::command]
async fn select_input_files(app: AppHandle) -> Result<Vec<String>, String> {
    let selected = app
        .dialog()
        .file()
        .add_filter("RePKG 文件", &["pkg", "mpkg", "tex"])
        .blocking_pick_files()
        .unwrap_or_default();
    let paths = selected
        .into_iter()
        .filter_map(|path| path.into_path().ok())
        .collect::<Vec<_>>();
    normalize_inputs(paths).map(|items| items.into_iter().map(path_to_string).collect())
}

#[tauri::command]
async fn select_output_directory(app: AppHandle) -> Result<Option<String>, String> {
    Ok(app
        .dialog()
        .file()
        .blocking_pick_folder()
        .and_then(|path| path.into_path().ok())
        .map(path_to_string))
}

#[tauri::command]
async fn run_batch(
    app: AppHandle,
    state: State<'_, AppState>,
    request: BatchRequest,
    on_event: Channel<BatchEvent>,
) -> Result<(), String> {
    if state
        .running
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return Err("已有提取批次正在运行".into());
    }
    state.cancelled.store(false, Ordering::Release);
    let _running_guard = RunningGuard(&state.running);

    let output_root = PathBuf::from(request.output_root);
    if !output_root.is_absolute() {
        return Err("输出目录必须是绝对路径".into());
    }
    fs::create_dir_all(&output_root).map_err(|error| format!("无法创建输出目录：{error}"))?;

    let inputs = dedupe_raw_inputs(request.inputs);
    let app_for_queue = app.clone();
    let channel_for_queue = on_event.clone();
    let convert_tex = request.convert_tex;
    let copy_project = request.copy_project;
    run_sequential(inputs, move |raw_input| {
        let app = app_for_queue.clone();
        let channel = channel_for_queue.clone();
        let output_root = output_root.clone();
        async move {
            if app.state::<AppState>().is_cancelled() {
                return Ok(());
            }

            let validated = match validate_input_path(Path::new(&raw_input)) {
                Ok(path) => path,
                Err(message) => {
                    send_event(
                        &channel,
                        "task-failed",
                        json!({
                            "inputPath": raw_input,
                            "code": "INVALID_INPUT",
                            "message": message
                        }),
                    );
                    return Err(message);
                }
            };

            let output_path = unique_output_directory(&output_root, &validated);
            let result = run_bridge_task(
                &app,
                &raw_input,
                &validated,
                &output_path,
                convert_tex,
                copy_project,
                &channel,
            )
            .await;
            if let Err(message) = &result {
                if !app.state::<AppState>().is_cancelled() {
                    send_event(
                        &channel,
                        "task-failed",
                        json!({
                            "inputPath": raw_input,
                            "code": "EXTRACTION_FAILED",
                            "message": message
                        }),
                    );
                }
            }
            result
        }
    })
    .await;

    if state.is_cancelled() {
        send_event(&on_event, "batch-cancelled", json!({}));
    } else {
        send_event(&on_event, "batch-completed", json!({}));
    }
    Ok(())
}

#[tauri::command]
fn cancel_batch(state: State<'_, AppState>) {
    if state.running.load(Ordering::Acquire) {
        state.cancel();
    }
}

#[tauri::command]
fn open_output_directory(app: AppHandle, output_path: String) -> Result<(), String> {
    let path = PathBuf::from(output_path);
    if !path.is_absolute() {
        return Err("输出目录必须是绝对路径".into());
    }
    let canonical = fs::canonicalize(&path).map_err(|_| "输出目录不存在".to_string())?;
    if !canonical.is_dir() {
        return Err("输出目录不存在".into());
    }
    let display_path = strip_windows_verbatim_prefix(canonical);
    app.opener()
        .open_path(path_to_string(display_path), None::<&str>)
        .map_err(|error| format!("无法打开输出目录：{error}"))
}

async fn run_bridge_task(
    app: &AppHandle,
    event_input_path: &str,
    input: &Path,
    output: &Path,
    convert_tex: bool,
    copy_project: bool,
    channel: &Channel<BatchEvent>,
) -> Result<(), String> {
    let input_string = path_to_string(input.to_path_buf());
    let output_string = path_to_string(output.to_path_buf());
    let command = app
        .shell()
        .sidecar("repkg-bridge")
        .map_err(|error| format!("无法定位 RePKG Bridge：{error}"))?
        .args([
            "extract".to_string(),
            "--input".to_string(),
            input_string,
            "--output".to_string(),
            output_string,
            "--convert-tex".to_string(),
            convert_tex.to_string(),
            "--copy-project".to_string(),
            copy_project.to_string(),
        ]);
    let (mut receiver, child) = command
        .spawn()
        .map_err(|error| format!("无法启动 RePKG Bridge：{error}"))?;

    {
        let state = app.state::<AppState>();
        let mut guard = state
            .active_child
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if state.is_cancelled() {
            let _ = child.kill();
            return Ok(());
        }
        *guard = Some(child);
    }

    let mut terminal_event_received = false;
    let mut stderr = String::new();
    let mut protocol_error = None;
    let mut stdout_buffer = Vec::new();
    'events: while let Some(event) = receiver.recv().await {
        match event {
            CommandEvent::Stdout(bytes) => {
                match decode_bridge_events(&mut stdout_buffer, &bytes, false) {
                    Ok(events) => {
                        for bridge_event in events {
                            terminal_event_received |=
                                forward_bridge_event(channel, event_input_path, bridge_event);
                        }
                    }
                    Err(message) => {
                        protocol_error = Some(message);
                        break 'events;
                    }
                }
            }
            CommandEvent::Stderr(bytes) => {
                append_stderr_capped(&mut stderr, &String::from_utf8_lossy(&bytes), 4096);
            }
            CommandEvent::Terminated(_) => {
                match decode_bridge_events(&mut stdout_buffer, &[], true) {
                    Ok(events) => {
                        for bridge_event in events {
                            terminal_event_received |=
                                forward_bridge_event(channel, event_input_path, bridge_event);
                        }
                    }
                    Err(message) => protocol_error = Some(message),
                }
                break;
            }
            CommandEvent::Error(message) => append_stderr_capped(&mut stderr, &message, 4096),
            _ => {}
        }
    }

    if protocol_error.is_some() {
        app.state::<AppState>().terminate_child();
    } else {
        app.state::<AppState>()
            .active_child
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .take();
    }

    if app.state::<AppState>().is_cancelled() {
        Ok(())
    } else if let Some(message) = protocol_error {
        Err(message)
    } else if terminal_event_received {
        Ok(())
    } else if stderr.trim().is_empty() {
        Err("Bridge 未返回完成事件".into())
    } else {
        Err(format!("Bridge 异常退出：{}", stderr.trim()))
    }
}

fn append_stderr_capped(stderr: &mut String, chunk: &str, max_bytes: usize) {
    stderr.push_str(chunk);
    if stderr.len() > max_bytes {
        let mut cut = stderr.len() - max_bytes;
        while cut < stderr.len() && !stderr.is_char_boundary(cut) {
            cut += 1;
        }
        stderr.drain(..cut);
    }
}

fn decode_bridge_events(
    buffer: &mut Vec<u8>,
    bytes: &[u8],
    flush: bool,
) -> Result<Vec<BridgeEvent>, String> {
    buffer.extend_from_slice(bytes);
    let mut lines = Vec::new();
    while let Some(newline) = buffer.iter().position(|byte| *byte == b'\n') {
        lines.push(buffer.drain(..=newline).collect::<Vec<_>>());
    }
    if flush && !buffer.is_empty() {
        lines.push(std::mem::take(buffer));
    }

    lines
        .into_iter()
        .filter_map(|mut line| {
            while matches!(line.last(), Some(b'\n' | b'\r')) {
                line.pop();
            }
            (!line.is_empty()).then_some(line)
        })
        .map(|line| {
            let text = std::str::from_utf8(&line)
                .map_err(|error| format!("Bridge 返回了无效 UTF-8：{error}"))?;
            serde_json::from_str(text).map_err(|error| format!("Bridge 返回了无效事件：{error}"))
        })
        .collect()
}

fn forward_bridge_event(
    channel: &Channel<BatchEvent>,
    input_path: &str,
    bridge_event: BridgeEvent,
) -> bool {
    match bridge_event.kind.as_str() {
        "started" => send_event(
            channel,
            "task-started",
            json!({ "inputPath": input_path, "totalSteps": bridge_event.total_steps }),
        ),
        "progress" => send_event(
            channel,
            "task-progress",
            json!({ "inputPath": input_path, "percent": bridge_event.percent.unwrap_or(0) }),
        ),
        "completed" => send_event(
            channel,
            "task-completed",
            json!({
                "inputPath": input_path,
                "outputPath": bridge_event.output_path.unwrap_or_default()
            }),
        ),
        "failed" => send_event(
            channel,
            "task-failed",
            json!({
                "inputPath": input_path,
                "code": bridge_event.code.unwrap_or_else(|| "EXTRACTION_FAILED".into()),
                "message": bridge_event.message.unwrap_or_else(|| "提取失败".into())
            }),
        ),
        _ => return false,
    }
    matches!(bridge_event.kind.as_str(), "completed" | "failed")
}

fn send_event(channel: &Channel<BatchEvent>, event: &'static str, data: Value) {
    let _ = channel.send(BatchEvent { event, data });
}

async fn run_sequential<T, F, Fut>(items: Vec<T>, mut run: F) -> Vec<Result<(), String>>
where
    F: FnMut(T) -> Fut,
    Fut: Future<Output = Result<(), String>>,
{
    let mut results = Vec::with_capacity(items.len());
    for item in items {
        results.push(run(item).await);
    }
    results
}

fn validate_input_path(path: &Path) -> Result<PathBuf, String> {
    let canonical =
        fs::canonicalize(path).map_err(|_| format!("输入文件不存在：{}", path.display()))?;
    if !canonical.is_file() || !is_supported_file(&canonical) {
        return Err(format!("不支持的输入文件：{}", path.display()));
    }
    Ok(strip_windows_verbatim_prefix(canonical))
}

fn normalize_inputs(paths: Vec<PathBuf>) -> Result<Vec<PathBuf>, String> {
    let mut known = HashSet::new();
    let mut normalized = Vec::new();
    for path in paths {
        let canonical = validate_input_path(&path)?;
        let key = path_to_string(canonical.clone()).to_lowercase();
        if known.insert(key) {
            normalized.push(canonical);
        }
    }
    Ok(normalized)
}

fn dedupe_raw_inputs(inputs: Vec<String>) -> Vec<String> {
    let mut known = HashSet::new();
    let mut unique = Vec::with_capacity(inputs.len());
    for input in inputs {
        let cleaned = strip_windows_verbatim_str(&input);
        let key = cleaned.replace('/', "\\").to_lowercase();
        if known.insert(key) {
            unique.push(input);
        }
    }
    unique
}

fn strip_windows_verbatim_prefix(path: PathBuf) -> PathBuf {
    let text = path_to_string(path);
    PathBuf::from(strip_windows_verbatim_str(&text))
}

fn strip_windows_verbatim_str(path: &str) -> String {
    if let Some(rest) = path.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = path.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        path.to_string()
    }
}

fn is_supported_file(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            matches!(
                extension.to_ascii_lowercase().as_str(),
                "pkg" | "mpkg" | "tex"
            )
        })
}

fn unique_output_directory(output_root: &Path, input: &Path) -> PathBuf {
    let stem = input
        .file_stem()
        .and_then(|value| value.to_str())
        .filter(|value| !value.is_empty())
        .unwrap_or("output");
    let first = output_root.join(stem);
    if !first.exists() {
        return first;
    }
    for index in 2.. {
        let candidate = output_root.join(format!("{stem} ({index})"));
        if !candidate.exists() {
            return candidate;
        }
    }
    unreachable!()
}

fn path_to_string(path: PathBuf) -> String {
    path.to_string_lossy().into_owned()
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_shell::init())
        .manage(AppState::default())
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
                window.state::<AppState>().cancel();
            }
        })
        .invoke_handler(tauri::generate_handler![
            select_input_files,
            select_output_directory,
            run_batch,
            cancel_batch,
            open_output_directory
        ])
        .run(tauri::generate_context!())
        .expect("运行 RePKG GUI 时发生错误");
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures::executor::block_on;
    use std::sync::{Arc, Mutex};
    use tempfile::tempdir;

    #[test]
    fn 扩展名校验不区分大小写() {
        assert!(is_supported_file(Path::new("wallpaper.PKG")));
        assert!(is_supported_file(Path::new("mobile.MpKg")));
        assert!(!is_supported_file(Path::new("readme.txt")));
    }

    #[test]
    fn 路径规范化后去重并拒绝文件夹() {
        let directory = tempdir().unwrap();
        let file = directory.path().join("壁纸.PKG");
        fs::write(&file, b"fixture").unwrap();
        let result = normalize_inputs(vec![file.clone(), file]).unwrap();
        assert_eq!(result.len(), 1);
        assert!(normalize_inputs(vec![directory.path().to_path_buf()]).is_err());
    }

    #[test]
    fn 同名输出目录按序递增且不覆盖() {
        let directory = tempdir().unwrap();
        fs::create_dir(directory.path().join("forest")).unwrap();
        fs::create_dir(directory.path().join("forest (2)")).unwrap();
        assert_eq!(
            unique_output_directory(directory.path(), Path::new("forest.pkg")),
            directory.path().join("forest (3)")
        );
    }

    #[test]
    fn 事件解析保留真实百分比() {
        let event: BridgeEvent = serde_json::from_str(
            r#"{"type":"progress","completedSteps":13,"totalSteps":20,"percent":65}"#,
        )
        .unwrap();
        assert_eq!(event.kind, "progress");
        assert_eq!(event.percent, Some(65));
    }

    #[test]
    fn 事件解析支持跨字节块的中文内容() {
        let payload =
            "{\"type\":\"failed\",\"code\":\"INVALID_PACKAGE\",\"message\":\"无法解析文件\"}\n";
        let bytes = payload.as_bytes();
        let split = payload.find('法').unwrap() + 1;
        let mut buffer = Vec::new();

        assert!(decode_bridge_events(&mut buffer, &bytes[..split], false)
            .unwrap()
            .is_empty());
        let events = decode_bridge_events(&mut buffer, &bytes[split..], false).unwrap();

        assert_eq!(events.len(), 1);
        assert_eq!(events[0].kind, "failed");
        assert_eq!(events[0].message.as_deref(), Some("无法解析文件"));
        assert!(buffer.is_empty());
    }

    #[test]
    fn 顺序执行且单项失败后继续() {
        let order = Arc::new(Mutex::new(Vec::new()));
        let captured = order.clone();
        let results = block_on(run_sequential(vec![1, 2, 3], move |item| {
            let captured = captured.clone();
            async move {
                captured.lock().unwrap().push(item);
                if item == 2 {
                    Err("失败".into())
                } else {
                    Ok(())
                }
            }
        }));
        assert_eq!(*order.lock().unwrap(), vec![1, 2, 3]);
        assert!(results[1].is_err());
        assert!(results[2].is_ok());
    }

    #[test]
    fn 规范化路径移除扩展前缀并支持去重() {
        let directory = tempdir().unwrap();
        let file = directory.path().join("壁纸.pkg");
        fs::write(&file, b"fixture").unwrap();
        let normalized = normalize_inputs(vec![file]).unwrap();
        assert!(!path_to_string(normalized[0].clone()).starts_with(r"\\?\"));

        assert_eq!(strip_windows_verbatim_str(r"\\?\D:\a\b.pkg"), r"D:\a\b.pkg");
        assert_eq!(
            strip_windows_verbatim_str(r"\\?\UNC\server\share\b.pkg"),
            r"\\server\share\b.pkg"
        );
        let deduped = dedupe_raw_inputs(vec![
            r"D:\wallpapers\scene.pkg".into(),
            r"\\?\D:\wallpapers\scene.pkg".into(),
            "d:/wallpapers/scene.pkg".into(),
        ]);
        assert_eq!(deduped.len(), 1);
    }

    #[test]
    fn 截断包含中文的stderr不会触发字符边界崩溃() {
        let mut stderr = String::new();
        let chunk = "错误：无法解析中文路径下的纹理文件。\n";
        for _ in 0..200 {
            append_stderr_capped(&mut stderr, chunk, 4096);
        }
        assert!(stderr.len() <= 4096);
        assert!(stderr.ends_with(chunk));
    }
}
