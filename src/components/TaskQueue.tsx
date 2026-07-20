import type { ExtractionTask } from "../types";
import { TaskRow } from "./TaskRow";

export function TaskQueue({ tasks }: { tasks: ExtractionTask[] }) {
  return (
    <section className="queue-section" aria-labelledby="queue-title">
      <h2 id="queue-title">处理队列</h2>
      <div className="queue-panel">
        {tasks.length === 0 ? (
          <p className="queue-empty">尚未添加文件</p>
        ) : (
          <ul className="task-list">
            {tasks.map((task) => <TaskRow key={task.id} task={task} />)}
          </ul>
        )}
      </div>
    </section>
  );
}
