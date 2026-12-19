import { useEffect, useMemo, useReducer } from "react";
import { DropZone } from "./components/DropZone";
import { ExtractionSettings } from "./components/ExtractionSettings";
import { TaskQueue } from "./components/TaskQueue";
import {
  cancelBatch,
  getDefaultOutputDirectory,
  listenForFileDrops,
  openOutputDirectory,
  runBatch,
  selectInputFiles,
  selectOutputDirectory,
} from "./lib/desktop";
import { appReducer, createInitialState } from "./lib/task-state";

function debugState(): string | null {
  return import.meta.env.DEV ? new URLSearchParams(window.location.search).get("state") : null;
}

function formatError(error: unknown, fallback: string): string {
  if (typeof error === "string" && error.trim()) return error;
  if (error instanceof Error && error.message.trim()) return error.message;
  return fallback;
}

export default function App() {
  const [state, dispatch] = useReducer(appReducer, undefined, () => createInitialState(debugState()));
  const runnableTasks = useMemo(
    () => state.tasks.filter((task) => task.status === "waiting" || task.status === "failed"),
    [state.tasks],
  );
  const hasCompleted = useMemo(
    () => state.tasks.some((task) => task.status === "completed"),
    [state.tasks],
  );
  const hasFinishedBatch = state.tasks.length > 0 && runnableTasks.length === 0 && !state.isProcessing;

  useEffect(() => {
    let disposed = false;
    void getDefaultOutputDirectory()
      .then((outputRoot) => {
        if (!disposed) dispatch({ type: "set-default-output", outputRoot });
      })
      .catch((error) => {
        if (!disposed) {
          dispatch({
            type: "set-notice",
            message: formatError(error, "无法获取默认输出目录，请手动选择输出目录"),
          });
        }
      });
    return () => {
      disposed = true;
    };
  }, []);

  useEffect(() => {
    let disposed = false;
    let unlisten: () => void = () => undefined;
    void listenForFileDrops(
      (paths) => dispatch({ type: "add-inputs", paths }),
      (value) => dispatch({ type: "set-dragging", value }),
    )
      .then((cleanup) => {
        if (disposed) cleanup();
        else unlisten = cleanup;
      })
      .catch((error) => {
        if (!disposed) {
          dispatch({
            type: "set-notice",
            message: formatError(error, "拖放监听初始化失败，请点击上方区域选择文件"),
          });
        }
      });
    return () => {
      disposed = true;
      unlisten();
    };
  }, []);

  async function addSelectedFiles() {
    if (state.isProcessing) return;
    try {
      const paths = await selectInputFiles();
      dispatch({ type: "add-inputs", paths });
    } catch (error) {
      dispatch({ type: "set-notice", message: formatError(error, "无法选择文件") });
    }
  }

  async function chooseOutputDirectory() {
    if (state.isProcessing) return;
    try {
      const outputRoot = await selectOutputDirectory();
      if (outputRoot) dispatch({ type: "set-output", outputRoot });
    } catch (error) {
      dispatch({ type: "set-notice", message: formatError(error, "无法选择输出目录") });
    }
  }

  async function openDirectory(path: string) {
    try {
      await openOutputDirectory(path);
      dispatch({ type: "set-notice", message: null });
    } catch (error) {
      dispatch({ type: "set-notice", message: formatError(error, "无法打开输出目录") });
    }
  }

  async function handleCancelBatch() {
    if (!state.isProcessing) return;
    try {
      await cancelBatch();
    } catch (error) {
      dispatch({ type: "set-notice", message: formatError(error, "无法取消提取") });
    }
  }

  async function handlePrimaryAction() {
    if (state.isProcessing || state.tasks.length === 0) return;
    if (hasFinishedBatch) {
      await openDirectory(state.outputRoot);
      return;
    }

    dispatch({ type: "run-started" });
    try {
      await runBatch(
        {
          inputs: runnableTasks.map((task) => task.inputPath),
          outputRoot: state.outputRoot,
          convertTex: state.convertTex,
          copyProject: state.copyProject,
        },
        (event) => dispatch({ type: "batch-event", event }),
      );
    } catch (error) {
      dispatch({ type: "run-failed", message: formatError(error, "无法开始提取") });
    }
  }

  const buttonLabel = state.isProcessing
    ? "正在提取…"
    : state.tasks.length === 0
      ? "请先添加文件"
      : hasFinishedBatch
        ? "打开输出目录"
        : "开始提取";

  return (
    <main className="app-shell">
      <header className="app-header">
        <h1>RePKG UI Tool</h1>
        {state.notice && (
          <p className="app-notice" role="status" title={state.notice}>
            {state.notice}
          </p>
        )}
      </header>
      <DropZone
        disabled={state.isProcessing}
        isDragging={state.isDragging}
        onSelect={() => void addSelectedFiles()}
      />
      <div className="workspace-grid">
        <TaskQueue
          tasks={state.tasks}
          isProcessing={state.isProcessing}
          hasCompleted={hasCompleted}
          onRemoveTask={(id) => dispatch({ type: "remove-task", id })}
          onClearTasks={() => dispatch({ type: "clear-tasks" })}
          onResetTasks={() => dispatch({ type: "reset-tasks" })}
          onCancelBatch={() => void handleCancelBatch()}
          onOpenTaskOutput={(outputPath) => void openDirectory(outputPath)}
        />
        <ExtractionSettings
          convertTex={state.convertTex}
          copyProject={state.copyProject}
          outputLabel={state.outputRoot}
          disabled={state.isProcessing}
          buttonLabel={buttonLabel}
          buttonDisabled={state.isProcessing || state.tasks.length === 0}
          processing={state.isProcessing}
          onConvertTexChange={(value) => dispatch({ type: "set-convert-tex", value })}
          onCopyProjectChange={(value) => dispatch({ type: "set-copy-project", value })}
          onSelectOutput={() => void chooseOutputDirectory()}
          onPrimaryAction={() => void handlePrimaryAction()}
        />
      </div>
    </main>
  );
}
