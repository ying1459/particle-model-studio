# Particle Model Studio / 粒子模型工作室

<p align="center">
  <img src="build/app-icon.png" width="112" alt="Particle Model Studio 图标" />
</p>

[![Release](https://img.shields.io/github/v/release/ying1459/particle-model-studio)](https://github.com/ying1459/particle-model-studio/releases/latest)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64-0078D6)](https://github.com/ying1459/particle-model-studio/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![AI](https://img.shields.io/badge/AI-CLI%20%2F%20MCP-20b8b0)](docs/AI_AUTOMATION.md)

## 把 3D 模型变成粒子动画，也让 AI 参与创作

**Particle Model Studio 是一款本地运行的实时 3D 粒子创作软件。** 导入模型后，可以从完整形态出发，制作逐步剥落、流丝消散、风化烟尘和能量爆散，再加入辉光、景深、镜头运动与关键帧，导出静帧或视频。

不必先搭建复杂节点系统：**Creator 用预设和直观参数快速调效果，中文 Graph 用节点组合深入控制，动画与输出工作区负责完成镜头。** 也可以接入 CLI / MCP，让 AI 查询场景、调整参数、返回渲染图，再根据画面继续修改。

**当前版本：1.0.24 · Windows x64 · 安装版 / 免安装版 · 本地编辑与渲染**

[**下载安装版 EXE**](https://github.com/ying1459/particle-model-studio/releases/download/v1.0.24/Particle-Model-Studio-1.0.24-Windows-x64-Setup.exe) · [**下载免安装 ZIP**](https://github.com/ying1459/particle-model-studio/releases/download/v1.0.24/Particle-Model-Studio-1.0.24-Windows-x64-Lite.zip) · [更新说明](docs/releases/v1.0.24.md) · [AI 接入指南](docs/AI_AUTOMATION.md)

![1.0.24 实际渲染：环形模型表面向连续粒子流过渡](docs/images/dissolve-1.0.24.png)

*1.0.24 打包程序的实际 PNG 渲染输出：环形模型、流体丝带风格、固定镜头。不是概念图或 AI 生成的效果图；模型、密度、镜头和参数会影响最终外观。*

## 你可以用它做什么

| 创作目标 | 使用方式 |
| --- | --- |
| **模型消散与转场** | 从模型表面采样粒子，控制粒子化进度、剥落前沿、流动方向与拖丝，让实体逐步过渡为粒子 |
| **产品与角色的特效镜头** | 使用流体丝带、风化烟尘、能量爆散三种风格起步，再调整颗粒、颜色、辉光与景深 |
| **局部逸散与破碎** | 进入“逸散”页，调节数量、距离、风向、湍流和破碎范围，保留需要的模型主体 |
| **相机与参数动画** | 为镜头和参数添加独立关键帧，在动画工作区定位帧号、跳转关键帧与预览播放 |
| **自定义粒子系统** | 在中文图谱中组合发射、生命周期、力场、吸引、碰撞、Trail、GPU Feedback 与后期节点 |
| **AI 辅助调效果** | 让 AI 读取当前场景、修改所选模型、调整相机、获取 PNG 反馈并保存工程；也可用 CLI 编写脚本 |

### 三种风格，从预设开始再细调

- **流体丝带**：连续束状流线，适合有机形体和方向明确的消散。
- **风化烟尘**：短拖丝与柔边颗粒，适合缓慢剥落、风蚀和尘化。
- **能量爆散**：更强的方向与卷曲，适合冲击、聚散和传送类镜头。

消散页提供“一键预览”“暂停 / 继续”“完整形态”，不用在多个属性页之间来回寻找起步参数。1.0.24 使用连续 curl 流场、生命周期渐隐和独立柔和尾迹层；[查看实现与边界](docs/DISSOLVE_V2.md)。

## 四个工作区，各管一步

| 工作区 | 主要用途 | 常用操作 |
| --- | --- | --- |
| **布局** | 整理场景并调整外观 | 导入 / 复制模型，设置位置、旋转、缩放，调粒子、材质、灯光和镜头 |
| **图谱** | 组织自定义效果链 | 搜索中文 / 英文节点，添加、连接、旁路，缩放与定位，撤销 / 重做 |
| **动画** | 编排镜头与参数变化 | 首尾帧、前后关键帧、帧号跳转，相机 / 消散 K 帧，播放预览 |
| **输出** | 检查画幅并导出 | 横屏 / 竖屏 / 方形 / 4K 预设，分辨率与帧率摘要，PNG / 视频输出 |

顶部的 **文件 / 编辑 / 渲染 / 窗口 / 帮助** 提供工程操作、撤销、输出、面板切换和使用指南。切换工作区主要改变操作布局，图谱的视图与撤销历史会保留。建模入口仍处于规划阶段。

## 从模型到成片

1. **启动软件**：安装 Setup，或完整解压 Lite ZIP 后运行 `Particle Model Studio.exe`。ZIP 版需保留同目录文件。
2. **导入模型**：使用“文件 → 导入素材”或拖入模型。先保存一份 `.pms` 工程。
3. **预览效果**：选择一种风格，在“消散”页点击“一键预览”；调整方向、速度、密度与拖丝。需要从完整模型开始时，使用“完整形态”。
4. **安排变化**：进入“动画”，为消散等参数和相机添加 K 帧，检查起点、过程与结尾。风场流动和时间轴播放是两项独立控制。
5. **检查画幅**：进入“输出”，选择横屏、竖屏或方形等预设，再设置格式、尺寸与 FPS。
6. **保存并导出**：`Ctrl+S` 保存工程；从“渲染”菜单保存当前 PNG，或导出整段视频。视频从时间轴首帧开始，不取决于当前播放头位置。

| 操作 | 快捷键 / 入口 |
| --- | --- |
| 打开 / 保存 / 另存为 | `Ctrl+O` / `Ctrl+S` / `Ctrl+Shift+S` |
| 撤销 / 图谱重做 | `Ctrl+Z` / 图谱内 `Ctrl+Shift+Z` |
| 动画播放 / 首尾帧 | 画面聚焦时 `Space` / `Home` / `End` |
| 图谱平移 / 搜索 | 中键或 `Space + 左键` / `/` |
| 图谱适配 / 定位 / 原始缩放 | `Home` 全图 / `F` 选中 / `1` 原始大小 |
| 取消图谱拖动或连线 | `Esc` |

## 让 AI 通过 CLI / MCP 操控

软件不是通过模拟鼠标点击来接受 AI 操作。**桌面应用、CLI 与 MCP 共用同一份校验契约，操作串行执行。** Windows 使用本地命名管道，MCP 使用 stdio；不开放 TCP 服务或任意 shell / JavaScript 执行入口。

### CLI：终端与脚本入口

安装 Node.js，检出本仓库并安装依赖，保持 **1.0.24 或更新的桌面版**运行。在项目目录执行：

```powershell
npm ci
node automation/cli.js status
node automation/cli.js schema
```

`status` 获取场景与实际模型 ID，`schema` 查看可调用操作、字段与范围。复杂参数可保存为 JSON 文件，再使用 `@文件路径` 传入。桌面安装包包含连接桥，外部 CLI / MCP 客户端使用源码目录与 Node.js 依赖。

### MCP：给 AI 一个可看图的创作循环

在支持 stdio MCP 的客户端中配置服务；将路径替换为本机源码目录：

```json
{
  "mcpServers": {
    "particle-model-studio": {
      "command": "node",
      "args": ["C:/path/to/particle-model-studio/automation/mcp-server.js"]
    }
  }
}
```

推荐流程：**查询场景 → 保存备份 → 选择模型 → 调整风格与参数 → 获取 PNG → 对照画面修改 → 保存工程**。

目前提供 **11 个操作**：场景查询、参数修改、应用风格、选择模型、相机控制、撤销、读取图谱、渲染 PNG、保存工程、打开工程、导入模型。MCP 可直接返回图像，方便 AI 看图迭代；文件默认不覆盖，打开工程需要明确确认。

[查看完整配置、命令参数与故障排查 →](docs/AI_AUTOMATION.md)

## 素材、场景与输出能力

| 类别 | 支持内容 |
| --- | --- |
| 模型输入 | GLB、GLTF、FBX、OBJ、STL；桌面版可调用本机 Blender 转换 `.blend` |
| 模型与粒子 | 表面采样、贴图颜色继承、实体 / 粒子过渡、消散、扩散与局部逸散 |
| 场景 | 多模型集合、材质、HDR / EXR、点光、日光、聚光、面光与多摄像机 |
| 镜头与后期 | 相机路径、参数关键帧、多层辉光、屏幕空间薄透镜景深 |
| 图片与点云 | 图片转彩色空间点云；加载 PLY、SPLAT、KSPLAT、SPZ |
| 工程 | `.pms` 保存场景、资源、参数、灯光、相机、图谱、关键帧与导出设置 |
| 输出 | PNG 静帧、透明 ProRes 4444 MOV、H.264 MP4、360° 等距柱状 MP4 |
| 互动 | MediaPipe 本地手势识别，可映射到流动、生长、Morph 或消散 |

> Lite 并非删减编辑功能的试用版：两种下载都包含完整编辑器、视频导出与 AI 控制桥；“Lite”表示不捆绑 SHARP 的 Python 环境和模型权重。SHARP 单图重建需额外配置，并受其自身许可约束，详见 [第三方说明](THIRD_PARTY_NOTICES.md)。普通图片点云不依赖 SHARP。

## 1.0.24 更新重点

- **消散与操作**：连续流场推进、柔和尾迹、快速预览与暂停，拖丝参数回到消散页。
- **完整工作流**：补齐顶部菜单，开放动画 / 输出工作区，优化窄面板与导出进度提示。
- **模型显示**：修复薄面从背面消失，以及显隐关键帧未刷新实体材质。
- **视频可靠性**：修复末帧启动导出导致整段静止、自定义图谱未带入导出及 360° 格式切换问题。
- **图谱与 AI**：增加搜索 / 导航与跨工作区历史，并提供 CLI / MCP 控制。

发布前通过 **74 项单元测试**、打包程序工作区 / CLI / MCP 与桌面回归；视频检查包含实际解码。Setup 与 ZIP 的公共应用文件逐项校验一致。测试范围与未覆盖项见 [发布说明](docs/releases/v1.0.24.md)。

## 下载须知与当前边界

- 当前提供 **Windows x64** 安装版和免安装 ZIP。[下载页](https://github.com/ying1459/particle-model-studio/releases/tag/v1.0.24)附有 [SHA-256 校验值](https://github.com/ying1459/particle-model-studio/releases/download/v1.0.24/SHA256SUMS-1.0.24.txt)。本版未附代码签名证书，Windows 可能提示未知发布者。
- 编辑、保存与视频导出在本地完成；CLI / MCP 的首次依赖安装及可选 SHARP 环境准备可能需要联网。
- Creator 面向快速粒子创作，不等同于完整流体求解器或三维建模软件；建模工作区尚未开放。
- 自定义 Graph 的完整运动状态快照与 seek / export 重放尚未完成；CLI / MCP 暂未开放图谱写入、时间轴编排与视频导出。
- 4K 长片、超大模型及复杂组合场景压力测试尚未覆盖。依赖审计仍有高危及严重项，本次功能回归不代表完成安全审计。

## 本地开发

```powershell
npm ci
npm run electron
```

纯网页开发使用 `npm run dev`；桌面文件操作、视频导出和本地 AI 连接桥应在 Electron 中验证。

```powershell
# 构建：解包目录 / 安装版与 ZIP
npm run dist:win
npm run dist:win:release

# 单元与桌面回归（建议串行执行）
npm run test:graph
npm run test:workspace
npm run test:graph-ui
npm run test:automation
npm run test:particle-flow
npm run test:electron -- --no-screenshots
```

技术栈：**Three.js / GLSL、Electron / Vite、WebGL GPU Feedback、MediaPipe、GaussianSplats3D、FFmpeg、MCP SDK**。

## 文档与反馈

- [1.0.24 更新说明](docs/releases/v1.0.24.md) · [CLI / MCP 接入](docs/AI_AUTOMATION.md) · [消散实现](docs/DISSOLVE_V2.md)
- [整体验收与复测](docs/WORKSPACE_ACCEPTANCE_2026-10-24.md) · [开发路线与实现边界](docs/TOUCHDESIGNER_PARITY_ROADMAP.md)
- [提交问题或功能建议](https://github.com/ying1459/particle-model-studio/issues)

<details>
<summary>历史版本与展示素材</summary>

历史截图与宣传片不代表 1.0.24 的界面或效果：

- [1.0.23 更新记录](docs/releases/v1.0.23.md) · [1.0.22 更新记录](docs/releases/v1.0.22.md) · [1.0.21 更新记录](docs/releases/v1.0.21.md)
- [1.0.21 界面](docs/images/studio-1.0.21.png) · [1.0.21 图谱](docs/images/operator-graph-1.0.21.png) · [1.0.21 宣传片](https://github.com/ying1459/particle-model-studio/releases/download/v1.0.21/Particle-Model-Studio-1.0.21-Promo-1080p.mp4)
- [图谱交互接手记录](docs/PROJECT_TAKEOVER_2026-09-11.md)

</details>

项目自有代码采用 [MIT License](LICENSE)，第三方组件与模型遵循各自许可，详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
