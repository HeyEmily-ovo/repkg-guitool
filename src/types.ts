export type TaskStatus = "waiting" | "processing" | "completed" | "failed";

export interface ExtractionTask {
  id: string;
  inputPath: string;
  fileName: string;
  status: TaskStatus;
  percent: number;
  outputPath?: string;
  errorMessage?: string;
}

export interface BatchRequest {
  inputs: string[];
  outputRoot: string;
  convertTex: boolean;
  copyProject: boolean;
}

export type BatchEvent =
  | { event: "task-started"; data: { inputPath: string; totalSteps?: number } }
  | { event: "task-progress"; data: { inputPath: string; percent: number } }
  | { event: "task-completed"; data: { inputPath: string; outputPath: string } }
  | { event: "task-failed"; data: { inputPath: string; message: string; code?: string } }
  | { event: "batch-completed"; data: Record<string, never> }
  | { event: "batch-cancelled"; data: Record<string, never> };
