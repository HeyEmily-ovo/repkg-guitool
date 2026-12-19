import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, vi } from "vitest";
import App from "./App";
import type { BatchEvent } from "./types";

const desktop = vi.hoisted(() => ({
  selectInputFiles: vi.fn<() => Promise<string[]>>(),
  selectOutputDirectory: vi.fn<() => Promise<string | null>>(),
  getDefaultOutputDirectory: vi.fn<() => Promise<string>>(),
  runBatch: vi.fn<(request: unknown, onEvent: (event: BatchEvent) => void) => Promise<void>>(),
  cancelBatch: vi.fn<() => Promise<void>>(),
  openOutputDirectory: vi.fn<(outputPath: string) => Promise<void>>(),
  listenForFileDrops: vi.fn<() => Promise<() => void>>(),
}));

vi.mock("./lib/desktop", () => desktop);

beforeEach(() => {
  window.history.replaceState({}, "", "/");
  vi.clearAllMocks();
  desktop.selectInputFiles.mockResolvedValue([]);
  desktop.selectOutputDirectory.mockResolvedValue(null);
  desktop.getDefaultOutputDirectory.mockResolvedValue("Downloads/RePKG");
  desktop.runBatch.mockResolvedValue();
  desktop.cancelBatch.mockResolvedValue();
  desktop.openOutputDirectory.mockResolvedValue();
  desktop.listenForFileDrops.mockResolvedValue(() => undefined);
});

describe("RePKG 主流程", () => {
  it("空队列禁用主按钮", async () => {
    render(<App />);
    await waitFor(() => expect(desktop.getDefaultOutputDirectory).toHaveBeenCalled());
    expect(screen.getByText("尚未添加文件")).toBeVisible();
    expect(screen.getByRole("button", { name: "请先添加文件" })).toBeDisabled();
  });

  it("选择文件后进入等待状态并可开始提取", async () => {
    desktop.selectInputFiles.mockResolvedValue(["C:\\wallpapers\\forest.pkg"]);
    render(<App />);
    await userEvent.click(screen.getByRole("button", { name: "选择 PKG、MPKG 或 TEX 文件" }));
    expect(await screen.findByText("forest.pkg")).toBeVisible();
    expect(screen.getByText("等待中")).toBeVisible();
    expect(screen.getByRole("button", { name: "开始提取" })).toBeEnabled();
  });

  it("处理中锁定设置并根据事件显示完成状态", async () => {
    const inputPath = "C:\\wallpapers\\forest.pkg";
    let completeBatch = () => undefined;
    desktop.selectInputFiles.mockResolvedValue([inputPath]);
    desktop.runBatch.mockImplementation((_request, onEvent) => new Promise<void>((resolve) => {
      onEvent({ event: "task-started", data: { inputPath, totalSteps: 2 } });
      onEvent({ event: "task-progress", data: { inputPath, percent: 65 } });
      completeBatch = () => {
        onEvent({ event: "task-completed", data: { inputPath, outputPath: "D:\\Downloads\\RePKG\\forest" } });
        onEvent({ event: "batch-completed", data: {} });
        resolve();
      };
    }));
    render(<App />);
    await userEvent.click(screen.getByRole("button", { name: "选择 PKG、MPKG 或 TEX 文件" }));
    await userEvent.click(await screen.findByRole("button", { name: "开始提取" }));
    expect(await screen.findByText("处理中 65%")).toBeVisible();
    expect(screen.getByLabelText("转换 TEX 为图片")).toBeDisabled();
    await act(async () => completeBatch());
    expect(await screen.findByText("完成")).toBeVisible();
    expect(screen.getByRole("button", { name: "打开输出目录" })).toBeEnabled();
  });

  it("失败任务显示原因且完成后可追加新任务", async () => {
    const failedPath = "C:\\wallpapers\\broken.pkg";
    desktop.selectInputFiles.mockResolvedValueOnce([failedPath]).mockResolvedValueOnce(["C:\\wallpapers\\new.tex"]);
    desktop.runBatch.mockImplementation(async (_request, onEvent) => {
      onEvent({ event: "task-started", data: { inputPath: failedPath } });
      onEvent({ event: "task-failed", data: { inputPath: failedPath, message: "无法解析文件" } });
      onEvent({ event: "batch-completed", data: {} });
    });
    render(<App />);
    const dropZone = screen.getByRole("button", { name: "选择 PKG、MPKG 或 TEX 文件" });
    await userEvent.click(dropZone);
    await userEvent.click(await screen.findByRole("button", { name: "开始提取" }));
    expect(await screen.findByText("失败：无法解析文件")).toBeVisible();
    await userEvent.click(dropZone);
    expect(await screen.findByText("new.tex")).toBeVisible();
    await waitFor(() => expect(screen.getByRole("button", { name: "开始提取" })).toBeEnabled());
  });

  it("批次无法启动时显示原因并允许重试", async () => {
    desktop.selectInputFiles.mockResolvedValue(["C:\\wallpapers\\gifscene.pkg"]);
    desktop.runBatch.mockRejectedValueOnce("输出目录没有写入权限").mockResolvedValueOnce();
    render(<App />);

    await userEvent.click(screen.getByRole("button", { name: "选择 PKG、MPKG 或 TEX 文件" }));
    await userEvent.click(await screen.findByRole("button", { name: "开始提取" }));

    expect(await screen.findByText("失败：输出目录没有写入权限")).toBeVisible();
    const retryButton = screen.getByRole("button", { name: "开始提取" });
    expect(retryButton).toBeEnabled();
    await userEvent.click(retryButton);
    expect(desktop.runBatch).toHaveBeenCalledTimes(2);
  });

  it("打开输出目录失败时显示提示且不产生未捕获异常", async () => {
    const inputPath = "C:\\wallpapers\\forest.pkg";
    desktop.selectInputFiles.mockResolvedValue([inputPath]);
    desktop.runBatch.mockImplementation(async (_request, onEvent) => {
      onEvent({ event: "task-completed", data: { inputPath, outputPath: "D:\\out\\forest" } });
      onEvent({ event: "batch-completed", data: {} });
    });
    desktop.openOutputDirectory.mockRejectedValueOnce("输出目录不存在");

    render(<App />);
    await userEvent.click(screen.getByRole("button", { name: "选择 PKG、MPKG 或 TEX 文件" }));
    await userEvent.click(await screen.findByRole("button", { name: "开始提取" }));
    await userEvent.click(await screen.findByRole("button", { name: "打开输出目录" }));

    expect(await screen.findByRole("status")).toHaveTextContent("输出目录不存在");
  });

  it("组件卸载早于拖放监听解析时会自动清理监听器", async () => {
    let resolveUnlisten!: (fn: () => void) => void;
    const cleanup = vi.fn();
    desktop.listenForFileDrops.mockReturnValue(
      new Promise<() => void>((resolve) => {
        resolveUnlisten = resolve;
      }),
    );

    const { unmount } = render(<App />);
    unmount();
    resolveUnlisten(cleanup);

    await waitFor(() => expect(cleanup).toHaveBeenCalledTimes(1));
  });

  it("支持移除单项、清空队列、完成后打开单项目录及重新提取", async () => {
    const first = "C:\\wallpapers\\forest.pkg";
    const second = "C:\\wallpapers\\space.mpkg";
    desktop.selectInputFiles.mockResolvedValue([first, second]);
    desktop.runBatch.mockImplementation(async (_request, onEvent) => {
      onEvent({ event: "task-completed", data: { inputPath: first, outputPath: "D:\\out\\forest" } });
      onEvent({ event: "batch-completed", data: {} });
    });

    render(<App />);
    await userEvent.click(screen.getByRole("button", { name: "选择 PKG、MPKG 或 TEX 文件" }));
    await userEvent.click(await screen.findByRole("button", { name: "移除 space.mpkg" }));
    expect(screen.queryByText("space.mpkg")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "开始提取" }));
    await userEvent.click(await screen.findByRole("button", { name: "打开目录" }));
    expect(desktop.openOutputDirectory).toHaveBeenCalledWith("D:\\out\\forest");

    await userEvent.click(screen.getByRole("button", { name: "重新提取" }));
    expect(screen.getByRole("button", { name: "开始提取" })).toBeEnabled();

    await userEvent.click(screen.getByRole("button", { name: "清空队列" }));
    expect(screen.getByText("尚未添加文件")).toBeVisible();
  });

  it("提取过程中可取消批次并恢复等待状态", async () => {
    const inputPath = "C:\\wallpapers\\forest.pkg";
    let emitCancelled = () => undefined;
    desktop.selectInputFiles.mockResolvedValue([inputPath]);
    desktop.runBatch.mockImplementation((_request, onEvent) => new Promise<void>((resolve) => {
      onEvent({ event: "task-started", data: { inputPath, totalSteps: 2 } });
      onEvent({ event: "task-progress", data: { inputPath, percent: 40 } });
      emitCancelled = () => {
        onEvent({ event: "batch-cancelled", data: {} });
        resolve();
      };
    }));
    desktop.cancelBatch.mockImplementation(async () => {
      emitCancelled();
    });

    render(<App />);
    await userEvent.click(screen.getByRole("button", { name: "选择 PKG、MPKG 或 TEX 文件" }));
    await userEvent.click(await screen.findByRole("button", { name: "开始提取" }));
    await userEvent.click(await screen.findByRole("button", { name: "取消提取" }));

    expect(desktop.cancelBatch).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole("status")).toHaveTextContent("已取消提取");
    expect(screen.getByText("等待中")).toBeVisible();
    expect(screen.getByRole("button", { name: "开始提取" })).toBeEnabled();
  });
});
