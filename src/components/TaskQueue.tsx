import type { ExtractionTask } from "../types";
import { TaskRow } from "./TaskRow";

interface TaskQueueProps {
  tasks: ExtractionTask[];
  isProcessing: boolean;
  hasCompleted: boolean;
  onRemoveTask: (id: string) => void;
  onClearTasks: () => void;
  onResetTasks: () => void;
  onCancelBatch: () => void;
  onOpenTaskOutput: (outputPath: string) => void;
}

export function TaskQueue(props: TaskQueueProps) {
  return (
    <section className="queue-section" aria-labelledby="queue-title">
      <div className="section-header">
        <h2 id="queue-title">处理队列</h2>
        {props.tasks.length > 0 && (
          <div className="queue-actions">
            {props.isProcessing ? (
              <button
                className="text-button text-button--danger"
                type="button"
                onClick={props.onCancelBatch}
              >
                取消提取
              </button>
            ) : (
              <>
                {props.hasCompleted && (
                  <button
                    className="text-button"
                    type="button"
                    onClick={props.onResetTasks}
                  >
                    重新提取
                  </button>
                )}
                <button
                  className="text-button"
                  type="button"
                  onClick={props.onClearTasks}
                >
                  清空队列
                </button>
              </>
            )}
          </div>
        )}
      </div>
      <div className="queue-panel">
        {props.tasks.length === 0 ? (
          <p className="queue-empty">尚未添加文件</p>
        ) : (
          <ul className="task-list">
            {props.tasks.map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                disabled={props.isProcessing}
                onRemove={props.onRemoveTask}
                onOpenOutput={props.onOpenTaskOutput}
              />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
