import type { BatchEvent, ExtractionTask } from "../types";

export interface AppState {
  tasks: ExtractionTask[];
  outputRoot: string;
  convertTex: boolean;
  copyProject: boolean;
  isProcessing: boolean;
  isDragging: boolean;
}

export type AppAction =
  | { type: "add-inputs"; paths: string[] }
  | { type: "set-output"; outputRoot: string }
  | { type: "set-convert-tex"; value: boolean }
  | { type: "set-copy-project"; value: boolean }
  | { type: "set-dragging"; value: boolean }
  | { type: "run-started" }
  | { type: "run-failed"; message: string }
  | { type: "batch-event"; event: BatchEvent };

const supportedExtensions = new Set(["pkg", "mpkg", "tex"]);

export function fileNameFromPath(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
}

export function isSupportedPath(path: string): boolean {
  const fileName = fileNameFromPath(path);
  const extension = fileName.includes(".") ? fileName.split(".").at(-1)?.toLowerCase() : "";
  return extension !== undefined && supportedExtensions.has(extension);
}

export function pathKey(path: string): string {
  return path.replaceAll("/", "\\").toLocaleLowerCase();
}

export function createTask(inputPath: string, index: number): ExtractionTask {
  return {
    id: `${pathKey(inputPath)}-${index}`,
    inputPath,
    fileName: fileNameFromPath(inputPath),
    status: "waiting",
    percent: 0,
  };
}

function updateTask(
  tasks: ExtractionTask[],
  inputPath: string,
  update: (task: ExtractionTask) => ExtractionTask,
): ExtractionTask[] {
  const key = pathKey(inputPath);
  return tasks.map((task) => (pathKey(task.inputPath) === key ? update(task) : task));
}

export function appReducer(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case "add-inputs": {
      if (state.isProcessing) return state;
      const known = new Set(state.tasks.map((task) => pathKey(task.inputPath)));
      const additions: ExtractionTask[] = [];
      for (const path of action.paths) {
        const key = pathKey(path);
        if (!isSupportedPath(path) || known.has(key)) continue;
        known.add(key);
        additions.push(createTask(path, state.tasks.length + additions.length));
      }
      return additions.length === 0 ? state : { ...state, tasks: [...state.tasks, ...additions] };
    }
    case "set-output":
      return state.isProcessing ? state : { ...state, outputRoot: action.outputRoot };
    case "set-convert-tex":
      return state.isProcessing ? state : { ...state, convertTex: action.value };
    case "set-copy-project":
      return state.isProcessing ? state : { ...state, copyProject: action.value };
    case "set-dragging":
      return state.isProcessing ? state : { ...state, isDragging: action.value };
    case "run-started":
      return {
        ...state,
        isProcessing: true,
        isDragging: false,
        tasks: state.tasks.map((task) => task.status === "failed"
          ? { ...task, status: "waiting", percent: 0, errorMessage: undefined }
          : task),
      };
    case "run-failed":
      return {
        ...state,
        isProcessing: false,
        tasks: state.tasks.map((task) => task.status === "waiting" || task.status === "processing"
          ? { ...task, status: "failed", errorMessage: action.message }
          : task),
      };
    case "batch-event": {
      const { event } = action;
      if (event.event === "batch-completed") return { ...state, isProcessing: false };
      if (event.event === "task-started") {
        return {
          ...state,
          tasks: updateTask(state.tasks, event.data.inputPath, (task) => ({
            ...task,
            status: "processing",
            percent: 0,
            errorMessage: undefined,
          })),
        };
      }
      if (event.event === "task-progress") {
        return {
          ...state,
          tasks: updateTask(state.tasks, event.data.inputPath, (task) => ({
            ...task,
            status: "processing",
            percent: Math.max(task.percent, Math.min(100, event.data.percent)),
          })),
        };
      }
      if (event.event === "task-completed") {
        return {
          ...state,
          tasks: updateTask(state.tasks, event.data.inputPath, (task) => ({
            ...task,
            status: "completed",
            percent: 100,
            outputPath: event.data.outputPath,
          })),
        };
      }
      return {
        ...state,
        tasks: updateTask(state.tasks, event.data.inputPath, (task) => ({
          ...task,
          status: "failed",
          errorMessage: event.data.message,
        })),
      };
    }
  }
}

export function createInitialState(debugState?: string | null): AppState {
  const state: AppState = {
    tasks: [],
    outputRoot: "Downloads/RePKG",
    convertTex: true,
    copyProject: false,
    isProcessing: false,
    isDragging: false,
  };
  if (!debugState || debugState === "empty") return state;

  state.tasks = ["forest.pkg", "space.mpkg", "texture.tex"].map((file, index) =>
    createTask(`C:\\samples\\${file}`, index),
  );
  if (debugState === "processing") {
    state.isProcessing = true;
    state.tasks[0] = { ...state.tasks[0], status: "processing", percent: 65 };
  } else if (debugState === "complete") {
    state.tasks = state.tasks.map((task) => ({ ...task, status: "completed", percent: 100 }));
  }
  return state;
}
