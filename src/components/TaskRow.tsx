import type { ExtractionTask } from "../types";

interface TaskRowProps {
  task: ExtractionTask;
  disabled: boolean;
  onRemove: (id: string) => void;
  onOpenOutput: (outputPath: string) => void;
}

function statusText(task: ExtractionTask): string {
  if (task.status === "processing") return `处理中 ${task.percent}%`;
  if (task.status === "completed") return "完成";
  if (task.status === "failed") return `失败：${task.errorMessage ?? "提取失败"}`;
  return "等待中";
}

export function TaskRow({ task, disabled, onRemove, onOpenOutput }: TaskRowProps) {
  return (
    <li className="task-row" data-status={task.status}>
      <span className="task-row__name" title={task.inputPath}>{task.fileName}</span>
      <div className="task-row__meta">
        <span className="task-row__status" title={statusText(task)}>{statusText(task)}</span>
        {task.status === "completed" && task.outputPath && (
          <button
            className="task-row__action"
            type="button"
            onClick={() => onOpenOutput(task.outputPath!)}
            title={task.outputPath}
          >
            打开目录
          </button>
        )}
        {!disabled && (
          <button
            className="task-row__remove"
            type="button"
            aria-label={`移除 ${task.fileName}`}
            title="移除"
            onClick={() => onRemove(task.id)}
          >
            ×
          </button>
        )}
      </div>
      {task.status === "processing" && (
        <div className="task-row__progress" aria-hidden="true">
          <div className="task-row__progress-fill" style={{ width: `${task.percent}%` }} />
        </div>
      )}
    </li>
  );
}
