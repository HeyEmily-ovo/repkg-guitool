import { expect, test } from "@playwright/test";

test("空队列状态与主按钮", async ({ page }) => {
  await page.goto("/?state=empty");
  await expect(page).toHaveTitle("RePKG UI Tool");
  await expect(page.getByText("尚未添加文件")).toBeVisible();
  await expect(page.getByRole("button", { name: "请先添加文件" })).toBeDisabled();
});

test("文件就绪状态", async ({ page }) => {
  await page.goto("/?state=ready");
  await expect(page.getByText("forest.pkg")).toBeVisible();
  await expect(page.getByText("等待中")).toHaveCount(3);
  await expect(page.getByRole("button", { name: "开始提取" })).toBeEnabled();
});

test("处理状态锁定所有设置", async ({ page }) => {
  await page.goto("/?state=processing");
  await expect(page.getByText("处理中 65%")).toBeVisible();
  await expect(page.getByLabel("转换 TEX 为图片")).toBeDisabled();
  await expect(page.getByRole("button", { name: "正在提取…" })).toBeDisabled();
});

test("完成状态可打开输出目录", async ({ page }) => {
  await page.goto("/?state=complete");
  await expect(page.getByText("完成")).toHaveCount(3);
  await expect(page.getByRole("button", { name: "打开输出目录" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "打开目录" })).toHaveCount(3);
  await expect(page.getByRole("button", { name: "重新提取" })).toBeVisible();
});

test("窄窗口尺寸下布局自适应且无水平溢出", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 560 });
  await page.goto("/?state=ready");
  const overflow = await page.evaluate(() => ({
    bodyOverflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    listOverflowX: (() => {
      const list = document.querySelector(".task-list");
      return list ? list.scrollWidth - list.clientWidth : 0;
    })(),
  }));
  expect(overflow.bodyOverflowX).toBeLessThanOrEqual(0);
  expect(overflow.listOverflowX).toBeLessThanOrEqual(0);
});
