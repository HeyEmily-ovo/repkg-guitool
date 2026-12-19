import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { downloadDir, join } from "@tauri-apps/api/path";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import type { BatchEvent, BatchRequest } from "../types";

export async function selectInputFiles(): Promise<string[]> {
  return invoke<string[]>("select_input_files");
}

export async function selectOutputDirectory(): Promise<string | null> {
  return invoke<string | null>("select_output_directory");
}

export async function getDefaultOutputDirectory(): Promise<string> {
  if (!isTauri()) return "Downloads/RePKG";
  return join(await downloadDir(), "RePKG");
}

export async function runBatch(
  request: BatchRequest,
  onEvent: (event: BatchEvent) => void,
): Promise<void> {
  const channel = new Channel<BatchEvent>();
  channel.onmessage = onEvent;
  await invoke("run_batch", { request, onEvent: channel });
}

export async function cancelBatch(): Promise<void> {
  await invoke("cancel_batch");
}

export async function openOutputDirectory(outputPath: string): Promise<void> {
  await invoke("open_output_directory", { outputPath });
}

export async function listenForFileDrops(
  onPaths: (paths: string[]) => void,
  onDragging: (isDragging: boolean) => void,
): Promise<() => void> {
  if (!isTauri()) return () => undefined;
  return getCurrentWebview().onDragDropEvent((event) => {
    if (event.payload.type === "over") onDragging(true);
    else if (event.payload.type === "drop") {
      onDragging(false);
      onPaths(event.payload.paths);
    } else onDragging(false);
  });
}
