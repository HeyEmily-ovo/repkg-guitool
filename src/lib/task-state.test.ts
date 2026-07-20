import { appReducer, createInitialState } from "./task-state";

describe("任务状态", () => {
  it("过滤不支持格式并按规范化路径去重", () => {
    const state = appReducer(createInitialState(), {
      type: "add-inputs",
      paths: ["C:/壁纸/forest.PKG", "c:\\壁纸\\forest.pkg", "C:/壁纸/readme.txt"],
    });
    expect(state.tasks).toHaveLength(1);
    expect(state.tasks[0].fileName).toBe("forest.PKG");
  });

  it("真实进度只会单调递增并最终完成", () => {
    let state = appReducer(createInitialState(), { type: "add-inputs", paths: ["C:/forest.pkg"] });
    state = appReducer(state, { type: "run-started" });
    state = appReducer(state, {
      type: "batch-event",
      event: { event: "task-started", data: { inputPath: "C:/forest.pkg" } },
    });
    state = appReducer(state, {
      type: "batch-event",
      event: { event: "task-progress", data: { inputPath: "C:/forest.pkg", percent: 65 } },
    });
    state = appReducer(state, {
      type: "batch-event",
      event: { event: "task-progress", data: { inputPath: "C:/forest.pkg", percent: 40 } },
    });
    expect(state.tasks[0].percent).toBe(65);
    state = appReducer(state, {
      type: "batch-event",
      event: { event: "task-completed", data: { inputPath: "C:/forest.pkg", outputPath: "D:/out" } },
    });
    expect(state.tasks[0]).toMatchObject({ status: "completed", percent: 100, outputPath: "D:/out" });
  });
});
