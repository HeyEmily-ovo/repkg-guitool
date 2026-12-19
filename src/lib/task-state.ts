import type { BatchEvent, ExtractionTask } from "../types";

export interface AppState {
  tasks: ExtractionTask[];
  outputRoot: string;
  outputCustomized: boolean;
  convertTex: boolean;
  copyProject: boolean;
  isProcessing: boolean;
  isDragging: boolean;
  notice: string | null;
}

export type AppAction =
  | { type: "add-inputs"; paths: string[] }
  | { type: "remove-task"; id: string }
  | { type: "clear-tasks" }
  | { type: "reset-tasks" }
  | { type: "set-default-output"; outputRoot: string }
  | { type: "set-output"; outputRoot: string }
  | { type: "set-convert-tex"; value: boolean }
  | { type: "set-copy-project"; value: boolean }
  | { type: "set-dragging"; value: boolean }
  | { type: "set-notice"; message: string | null }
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

export function normalizeDisplayPath(path: string): string {
  if (path.startsWith("\\\\?\\UNC\\")) return `\\\\${path.slice(8)}`;
  if (path.startsWith("\\\\?\\")) return path.slice(4);
  return path;
}

export function pathKey(path: string): string {
  return normalizeDisplayPath(path).replaceAll("/", "\\").toLocaleLowerCase();
}

export function createTask(inputPath: string, index: number): ExtractionTask {
  const displayPath = normalizeDisplayPath(inputPath);
  return {
    id: `${pathKey(displayPath)}-${index}`,
    inputPath: displayPath,
    fileName: fileNameFromPath(displayPath),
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
      let unsupportedCount = 0;
      for (const path of action.paths) {
        if (!isSupportedPath(path)) {
          unsupportedCount += 1;
          continue;
        }
        const key = pathKey(path);
        if (known.has(key)) continue;
        known.add(key);
        additions.push(createTask(path, state.tasks.length + additions.length));
      }
      const notice = unsupportedCount > 0
        ? `已忽略 ${unsupportedCount} 个不支持的项（仅支持 .pkg / .mpkg / .tex）`
        : additions.length > 0
          ? null
          : state.notice;
      if (additions.length === 0 && notice === state.notice) return state;
      return {
        ...state,
        tasks: additions.length === 0 ? state.tasks : [...state.tasks, ...additions],
        notice,
      };
    }
    case "remove-task": {
      if (state.isProcessing) return state;
      const tasks = state.tasks.filter((task) => task.id !== action.id);
      return tasks.length === state.tasks.length ? state : { ...state, tasks, notice: null };
    }
    case "clear-tasks":
      return state.isProcessing || state.tasks.length === 0
        ? state
        : { ...state, tasks: [], notice: null };
    case "reset-tasks":
      return state.isProcessing || state.tasks.length === 0
        ? state
        : {
          ...state,
          notice: null,
          tasks: state.tasks.map((task) => ({
            ...task,
            status: "waiting",
            percent: 0,
            outputPath: undefined,
            errorMessage: undefined,
          })),
        };
    case "set-default-output":
      return state.isProcessing || state.outputCustomized
        ? state
        : { ...state, outputRoot: action.outputRoot };
    case "set-output":
      return state.isProcessing
        ? state
        : { ...state, outputRoot: action.outputRoot, outputCustomized: true, notice: null };
    case "set-convert-tex":
      return state.isProcessing ? state : { ...state, convertTex: action.value };
    case "set-copy-project":
      return state.isProcessing ? state : { ...state, copyProject: action.value };
    case "set-dragging":
      return state.isProcessing ? state : { ...state, isDragging: action.value };
    case "set-notice":
      return { ...state, notice: action.message };
    case "run-started":
      return {
        ...state,
        isProcessing: true,
        isDragging: false,
        notice: null,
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
      if (event.event === "batch-cancelled") {
        return {
          ...state,
          isProcessing: false,
          notice: "已取消提取",
          tasks: state.tasks.map((task) => task.status === "processing"
            ? { ...task, status: "waiting", percent: 0 }
            : task),
        };
      }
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
    outputCustomized: false,
    convertTex: true,
    copyProject: false,
    isProcessing: false,
    isDragging: false,
    notice: null,
  };
  if (!debugState || debugState === "empty") return state;

  state.tasks = ["forest.pkg", "space.mpkg", "texture.tex"].map((file, index) =>
    createTask(`C:\\samples\\${file}`, index),
  );
  if (debugState === "processing") {
    state.isProcessing = true;
    state.tasks[0] = { ...state.tasks[0], status: "processing", percent: 65 };
  } else if (debugState === "complete") {
    state.tasks = state.tasks.map((task) => ({
      ...task,
      status: "completed",
      percent: 100,
      outputPath: `Downloads/RePKG/${task.fileName.replace(/\.[^.]+$/, "")}`,
    }));
  }
  return state;
}
