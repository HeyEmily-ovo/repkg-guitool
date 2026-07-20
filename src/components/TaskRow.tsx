import type { ExtractionTask } from "../types";

function statusText(task: ExtractionTask): string {
  if (task.status === "processing") return `处理中 ${task.percent}%`;
  if (task.status === "completed") return "完成";
  if (task.status === "failed") return `失败：${task.errorMessage ?? "提取失败"}`;
  return "等待中";
}

export function TaskRow({ task }: { task: ExtractionTask }) {
  return (
    <li className="task-row" data-status={task.status}>
      <span className="task-row__name" title={task.inputPath}>{task.fileName}</span>
      <span className="task-row__status" title={statusText(task)}>{statusText(task)}</span>
    </li>
  );
}
