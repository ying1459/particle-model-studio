# 开发版整体验收 · 2026-10-24

本轮在 Windows x64 上完成源码构建、真实 Electron 交互、视频解码和打包程序复测。本次 GitHub 更新包含源码、测试和文档；未新增 Release、上传安装包或更改 1.0.23 发布版本号。

> 以上保留首次源码提交时的状态。后续按 1.0.24 重新打包发布，安装包、下载内容与发布验收见 [v1.0.24 发布说明](releases/v1.0.24.md)。

## 本轮范围

- 连续 curl 消散、生命周期渐隐与柔和尾迹；新增快速预览与暂停操作。
- 图谱搜索、鼠标锚定缩放、平移、定位和跨工作区撤销历史。
- 本地 CLI / stdio MCP，11 个操作共用校验契约和串行执行队列。
- 文件、编辑、渲染、窗口、帮助菜单，以及动画与输出工作区。
- 修复单面模型背面消失、显隐关键帧未刷新、末帧启动视频导出导致画面静止、自定义图谱未传入视频渲染器和全景格式切换问题。

## 验收结果

| 检查 | 结果与覆盖 |
| --- | --- |
| 核心单元测试 | 图谱 / 粒子等 71 项，加自动化 3 项，共 74 项通过 |
| 工作区交互 | 9 组通过：菜单键盘操作、时间轴、输出预设、窗口 / 帮助、小窗口布局、模型正反面、工程往返和真实图像 / 视频导出 |
| 图谱交互 | 10 组通过：搜索、缩放、拖拽、连线、历史与快捷键等 |
| CLI / MCP | 5 组通过：本地连接、参数 / 撤销、工程 / 模型、CLI 子进程、官方 SDK 客户端与 PNG 图像返回 |
| 粒子流场运行时 | 通过：速度为零冻结、多模型独立流动相位 |
| 既有桌面回归 | 通过：工程保存重开、资源内嵌、恢复副本、视频代理和 360° MP4 等 |
| 打包程序复测 | 工作区 9 组及 CLI / MCP 5 组通过 |

MP4 / MOV 检查不仅判断文件是否存在：测试会实际解码首帧，验证播放头停在末帧时仍从时间轴起点输出，并验证自定义图谱确实参与视频渲染。背面测试使用单面 OBJ，覆盖正反面、部分粒子化和非选中模型快照。

验收日志、截图、临时工程和用户配置位于本地忽略目录 `verification/`，不随仓库上传。

## 复测

在项目根目录执行，桌面回归应串行运行，避免与重新构建或打包同时进行：

```powershell
npm ci
npm run test:graph
node --test scripts/studio-automation-test.js
npm run build
node scripts/workspace-shell-test.js
node scripts/operator-graph-workspace-test.js
node scripts/particle-flow-runtime-test.js
node scripts/studio-automation-runtime-test.js
node scripts/electron-smoke-test.js --no-screenshots
```

本轮开发目录打包与复测命令：

```powershell
npx electron-builder --win dir --x64 --config.directories.output=release/workspace-update
$env:PARTICLE_STUDIO_TEST_EXE = (Resolve-Path 'release/workspace-update/win-unpacked/Particle Model Studio.exe').Path
node scripts/workspace-shell-test.js --packaged
node scripts/studio-automation-runtime-test.js --packaged
Remove-Item Env:PARTICLE_STUDIO_TEST_EXE
```

`win-unpacked` 需保留整个目录，不是可单独分发的 EXE。默认回归不依赖原生窗口截图；需要额外界面截图时可为工作区测试添加 `--screenshots`。

## 已知边界

- 4K 长片、超大模型和大规模组合场景的压力测试尚未覆盖。
- 当前小样本中，独立视频渲染器首次准备约 7–8 秒；界面已显示准备、逐帧渲染与编码进度。
- Windows 原生窗口截图曾出现超时；图像 / 视频验收使用实际渲染输出及解码，不把截图超时记为通过。
- 建模工作区仍未开放；CLI / MCP 暂不提供图谱写入、时间轴编排或视频导出。
- 自定义图谱的完整运动状态快照与 seek / export 重放仍未完成；本轮图谱传递修复不等同于完整状态重放。
- 依赖审计仍有高危及严重项，主包仍有体积警告；未完成依赖升级和安全审计，不能将本轮功能验收视为正式安全验收。
