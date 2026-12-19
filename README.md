# RePKG GUI

面向 Windows 10/11 x64 的简约 RePKG 提取工具。支持批量导入 `.pkg`、`.mpkg` 和 `.tex`，按顺序提取文件、转换 TEX 纹理，并显示基于实际步骤的逐项进度，可用于提取WallpaperEngine中的部分场景壁纸。

## 使用

1. 解压便携 ZIP，并保持主程序与 `repkg-bridge.exe` 位于同一目录。
2. 启动 `RePKG GUI.exe`。
3. 拖放或选择文件，按需设置 TEX 转换和 `project.json` 复制选项。
4. 选择输出目录并开始提取；默认目录为 `Downloads/RePKG`。

程序不会覆盖已有任务目录。同名目录会依次命名为 `name (2)`、`name (3)`。

## 开发

前置条件：Node.js 24、Rust 1.95、.NET 8 SDK、Visual Studio 2022 C++ 桌面开发工作负载和 WebView2 Runtime。

```powershell
git submodule update --init --recursive
npm.cmd install
npm.cmd run verify
npm.cmd run test:e2e
```

项目分为三层：React 前端负责界面与任务状态，Rust/Tauri 负责桌面能力与顺序调度，.NET Bridge 直接调用固定版本的 `repkg-ng` 核心。

## 发布

```powershell
npm.cmd run release:portable
```

产物位于 `artifacts/RePKG-GUI-v0.1.1-win-x64-portable.zip`。Bridge 为 .NET 8 自包含单文件，目标电脑无需另行安装 .NET Runtime。

## 许可证

本项目使用 MIT License。第三方依赖及许可证见 `THIRD-PARTY-NOTICES.txt`。
