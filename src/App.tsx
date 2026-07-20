import { useEffect, useMemo, useReducer } from "react";
import { DropZone } from "./components/DropZone";
import { ExtractionSettings } from "./components/ExtractionSettings";
import { TaskQueue } from "./components/TaskQueue";
import {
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

export default function App() {
  const [state, dispatch] = useReducer(appReducer, undefined, () => createInitialState(debugState()));
  const runnableTasks = useMemo(
    () => state.tasks.filter((task) => task.status === "waiting" || task.status === "failed"),
    [state.tasks],
  );
  const hasFinishedBatch = state.tasks.length > 0 && runnableTasks.length === 0 && !state.isProcessing;

  useEffect(() => {
    void getDefaultOutputDirectory().then((outputRoot) => dispatch({ type: "set-output", outputRoot }));
  }, []);

  useEffect(() => {
    let unlisten: () => void = () => undefined;
    void listenForFileDrops(
      (paths) => dispatch({ type: "add-inputs", paths }),
      (value) => dispatch({ type: "set-dragging", value }),
    ).then((cleanup) => { unlisten = cleanup; });
    return () => unlisten();
  }, []);

  async function addSelectedFiles() {
    if (state.isProcessing) return;
    const paths = await selectInputFiles();
    dispatch({ type: "add-inputs", paths });
  }

  async function chooseOutputDirectory() {
    if (state.isProcessing) return;
    const outputRoot = await selectOutputDirectory();
    if (outputRoot) dispatch({ type: "set-output", outputRoot });
  }

  async function handlePrimaryAction() {
    if (state.isProcessing || state.tasks.length === 0) return;
    if (hasFinishedBatch) {
      await openOutputDirectory(state.outputRoot);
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
      const message = typeof error === "string"
        ? error
        : error instanceof Error
          ? error.message
          : "无法开始提取";
      dispatch({ type: "run-failed", message });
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
      <h1>RePKG UI Tool</h1>
      <DropZone
        disabled={state.isProcessing}
        isDragging={state.isDragging}
        onSelect={() => void addSelectedFiles()}
      />
      <TaskQueue tasks={state.tasks} />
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
    </main>
  );
}
