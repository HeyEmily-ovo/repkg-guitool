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

  it("Windows 扩展前缀路径可正常去重并匹配批次事件", () => {
    let state = appReducer(createInitialState(), {
      type: "add-inputs",
      paths: ["D:\\壁纸\\forest.pkg", "\\\\?\\D:\\壁纸\\forest.pkg", "D:\\壁纸\\notes.txt"],
    });
    expect(state.tasks).toHaveLength(1);
    expect(state.tasks[0].inputPath).toBe("D:\\壁纸\\forest.pkg");
    expect(state.notice).toContain("已忽略 1 个不支持的项");

    state = appReducer(state, { type: "run-started" });
    state = appReducer(state, {
      type: "batch-event",
      event: { event: "task-progress", data: { inputPath: "\\\\?\\D:\\壁纸\\forest.pkg", percent: 50 } },
    });
    state = appReducer(state, {
      type: "batch-event",
      event: {
        event: "task-completed",
        data: { inputPath: "\\\\?\\D:\\壁纸\\forest.pkg", outputPath: "D:\\out\\forest" },
      },
    });
    expect(state.tasks[0]).toMatchObject({ status: "completed", percent: 100, outputPath: "D:\\out\\forest" });
  });

  it("默认输出目录延迟返回不会覆盖用户已选目录", () => {
    let state = appReducer(createInitialState(), { type: "set-output", outputRoot: "E:\\CustomOut" });
    state = appReducer(state, { type: "set-default-output", outputRoot: "C:\\Users\\Demo\\Downloads\\RePKG" });
    expect(state.outputRoot).toBe("E:\\CustomOut");
  });

  it("支持移除、重置、清空以及取消批次", () => {
    let state = appReducer(createInitialState(), {
      type: "add-inputs",
      paths: ["C:/a.pkg", "C:/b.pkg"],
    });
    state = appReducer(state, { type: "remove-task", id: state.tasks[1].id });
    expect(state.tasks).toHaveLength(1);

    state = appReducer(state, { type: "run-started" });
    state = appReducer(state, {
      type: "batch-event",
      event: { event: "task-progress", data: { inputPath: "C:/a.pkg", percent: 50 } },
    });
    state = appReducer(state, { type: "batch-event", event: { event: "batch-cancelled", data: {} } });
    expect(state.isProcessing).toBe(false);
    expect(state.tasks[0]).toMatchObject({ status: "waiting", percent: 0 });

    state = appReducer(state, {
      type: "batch-event",
      event: { event: "task-completed", data: { inputPath: "C:/a.pkg", outputPath: "D:/out/a" } },
    });
    state = appReducer(state, { type: "reset-tasks" });
    expect(state.tasks[0]).toMatchObject({ status: "waiting", percent: 0, outputPath: undefined });

    state = appReducer(state, { type: "clear-tasks" });
    expect(state.tasks).toHaveLength(0);
  });
});
