# Particle Model Studio / 粒子模型工作室

<p align="center">
  <img src="build/app-icon.png" width="128" alt="Particle Model Studio app icon" />
</p>

[![Release](https://img.shields.io/github/v/release/ying1459/particle-model-studio)](https://github.com/ying1459/particle-model-studio/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64-0078D6)](https://github.com/ying1459/particle-model-studio/releases/latest)
[![Three.js](https://img.shields.io/badge/Three.js-000000?logo=threedotjs&logoColor=white)](https://threejs.org/)

## 它是什么

**Particle Model Studio 是一款支持 AI 操控的实时 3D 粒子工作室。** 导入模型即可制作连续流丝消散、逸散、烟尘、辉光与景深；通过动画和输出工作区完成关键帧编排及 PNG / MOV / MP4 导出。想快速创作可使用一键风格，需要深入调整可进入中文节点图谱，也可以通过本地 CLI / MCP 让 AI 查询场景、修改参数、控制相机并获取画面反馈。

> Creator 负责快速创作，Graph 提供节点组合，CLI / MCP 连接 AI 工作流；无需先搭建完整的节点系统。

![Particle Model Studio 从模型到成片的四步工作流](docs/images/workflow-overview.png)

## 一眼看懂软件

| 你要做什么 | 在软件里怎么做 | 得到什么 |
| --- | --- | --- |
| 快速做模型粒子效果 | 导入模型 → 选择三套风格之一 → 消散页一键预览 | 连续流丝、风化烟尘或能量爆散镜头 |
| 做模型逸散与局部破碎 | 点击右侧“逸散”，调整数量、距离、风向、湍流和破碎范围 | 模型本体与逸散颗粒连续衔接 |
| 做镜头与后期 | 设置相机、光圈景深、Deep Glow 风格辉光和关键帧 | 视口、相机预览、静帧与视频保持一致 |
| 搭复杂粒子系统 | 进入中文 Graph，组合发射、生命周期、力场、吸引、碰撞与反馈 | 可复用、可旁路、可诊断的高级效果链 |
| 让 AI 协助调效果 | 连接本地 CLI / MCP → 查询场景 → 修改参数 → 返回 PNG | 可检查、可撤销、可保存的 AI 辅助创作流程 |

## 粒子逸散图解

![Particle Model Studio 模型粒子逸散图解](docs/images/model-emission-overview.png)

模型逸散由五部分共同构成：模型本体决定保留的实体质感，局部破碎限定作用区域，逸散数量与距离控制尾迹规模，风向和湍流塑造运动路径，粒子尺寸、透明度与辉光控制最终材质。点击右侧“逸散”属性页会自动切换到该渲染模式。

## 实机效果

![Particle Model Studio 1.0.23 实机粒子效果](docs/images/promo-poster.jpg)

[▶ 观看 1.0.21 宣传片](https://github.com/ying1459/particle-model-studio/releases/download/v1.0.21/Particle-Model-Studio-1.0.21-Promo-1080p.mp4) · [⬇ 下载最新版](https://github.com/ying1459/particle-model-studio/releases/latest) · [🗺 开发路线](docs/TOUCHDESIGNER_PARITY_ROADMAP.md)

> 当前版本：**1.0.24** · Windows x64 · 安装版 / 免安装版 · 本地 CLI / MCP · 工程文件可自包含保存

### 1.0.24：消散工作台 + AI 控制

- 消散页新增一键预览、暂停/继续、完整形态，拖丝参数不再藏在生长页。
- 新的连续 curl 流场推进、生命周期渐隐与独立柔和尾迹层。[实现与验证](docs/DISSOLVE_V2.md)
- 新增本地 CLI 和 stdio MCP：场景查询、参数修改、风格、相机、模型导入、工程保存/打开与 PNG 图像反馈。[接入说明](docs/AI_AUTOMATION.md)
- 新功能已包含在 1.0.24；上方宣传片和下方标注旧版本的截图保留为历史展示，不代表本版界面和消散效果。[完整更新说明](docs/releases/v1.0.24.md)

### 1.0.24：菜单、动画 / 输出工作区与背面显示

- 顶部“文件 / 编辑 / 渲染 / 窗口 / 帮助”现在是真实菜单：打开、保存、另存、追加导入、撤销、模型复制 / 删除、PNG / 视频输出、面板切换和使用指南。支持方向键、Esc、焦点恢复；图谱撤销使用图谱历史，图谱重做仅在图谱中启用。
- “动画”集中提供首尾帧、前后关键帧、帧号跳转、相机 / 消散 K 帧、轨道计数；画面聚焦时 Space 播放 / 暂停，Home / End 跳到首尾。参数、相机和视频共用原有时间轴。
- “输出”提供横屏 / 竖屏 / 方形 / 4K 预设和尺寸、帧率、总帧数摘要，并进入相机画幅预览。退出时恢复原来的视图锁定和布局；输出参数仍保留。360° 模式禁用普通画幅预设；切回普通格式会退出全景相机模式。
- 导出设置和相机属性重新排版，避免窄面板截断数字。桌面端移除重复的英文系统菜单栏。建模工作区仍保持规划状态，并未开放建模算子。
- 实体模型和非选中模型快照统一双面显示，修复薄面从背面消失；这不是补造模型中原本不存在的几何面。
- 视频导出固定从时间轴首帧开始，避免播放头停在结尾时整段静止；模型显隐关键帧现在同步更新实体材质。导出状态显示素材准备、已渲染 / 总帧数、编码阶段和具体错误信息。
- 自定义图谱随视频输出传入独立渲染窗口，避免导出时退回 Creator 效果；回归会解码实际 MP4 / MOV 检查画面，而非只检查文件是否生成。
- 回归：`npm run test:workspace`，涵盖真实工程另存 / 打开、菜单 PNG 下载、工作区交互及单面 OBJ 正反面 / 部分粒子化 / 非选中显示测试。
- 测试覆盖与边界见 [验收摘要](docs/WORKSPACE_ACCEPTANCE_2026-10-24.md)；发布内容见 [v1.0.24](docs/releases/v1.0.24.md)。

### 1.0.23 粒子转换对齐修复

模型转成粒子时，实体和粒子现在共用同一采样中心、缩放与空间转换前沿；骨骼动画和 Morph Target 也直接同步当前姿态。未启用扩散或消散时，默认噪波与涡旋不会再把转换中的粒子推离模型表面。

### 1.0.22 逸散入口修复

右侧点击“逸散”会直接进入模型逸散模式，切回粒子、消散或生长页会返回模型粒子模式。工程中的逸散参数与关键帧保持不变，不再需要到“工程”页二次切换模式。

## Creator 与 Graph

| 模式 | 适合谁 | 使用方式 |
| --- | --- | --- |
| **Creator 创作模式** | 想快速出片的视觉创作者 | 三种一键风格 + 扩散、消散、速度、方向、质感等核心参数；高级塑形默认折叠 |
| **Graph 图谱模式** | 需要自定义模拟与后期链的用户 | 中文节点与端口；可组合 Emitter、Birth/Life、Force、Attractor、Collision、Trail、GPU Feedback、Glow、DOF 与输出 |

Creator 模式默认使用确定性解析流场，不会偷偷启动 GPU Feedback。每个模型拥有独立时间：**速度为 0 就完全静止，选择或切换模型不会启动、停止或重置动画。** 自定义 Graph 中仍可显式启用 GPU Feedback。

## 1.0.21：三种一键粒子流

| 流体丝带 | 风化烟尘 | 能量爆散 |
| --- | --- | --- |
| 连续束状流线，适合产品、角色与有机形体 | 短拖丝与柔边雾化，适合风化和缓慢剥落 | 强方向、高卷曲与窄亮边，适合冲击和传送 |
| ![流体丝带](docs/images/flow-fluid-ribbon.png) | ![风化烟尘](docs/images/flow-weathered-dust.png) | ![能量爆散](docs/images/flow-energy-burst.png) |

以上为 1.0.21 风格参考图。1.0.24 进一步采用连续 Fourier curl 场与 RK2 推进，配合静态剥落前沿、生命周期渐隐和独立尾迹层；Low / Medium / High 分别使用 4 / 6 / 8 个积分步。[消散实现与边界](docs/DISSOLVE_V2.md)

## 界面参考（1.0.21）

![Particle Model Studio Creator 创作界面](docs/images/studio-1.0.21.png)

- 三张风格卡直接可见，不需要打开下拉菜单寻找效果。
- “已静止 / 流动中”实时显示粒子时间状态。
- 右侧只保留常用参数，高级消散与塑形折叠收纳。
- 相机预览、主视口和导出使用一致的渲染链。

## 中文节点图谱

![Particle Model Studio 中文节点图谱](docs/images/operator-graph-1.0.21.png)

- 节点、端口、类型和主要参数均有中文名称。
- 鼠标中键平移画布；左键选择并拖拽节点，交互接近 Blender。
- 支持添加、复制、删除、旁路、撤销/重做、预演下游执行和资源诊断。
- Creator 图保持简单稳定；自定义 Graph 才启用跨帧 GPU Feedback 与复杂模拟。

### 1.0.24：图谱导航与搜索

- 搜索中文名称、英文类型或节点 ID；结果区分“定位已有节点”和“添加节点”，支持方向键与 Enter。
- 滚轮以鼠标位置为中心缩放（10%–200%）；中键或空格 + 左键平移。
- `Home` 适配全图，`F` 定位选中节点，`1` 恢复原始大小，`/` 打开搜索。
- 缩放后拖动节点与连接端口保持准确；`Esc` 取消未完成的拖拽或连线。
- 布局 / 图谱切换保留视图和撤销历史；输入框撤销不再触发图谱或创作模式撤销。

图谱交互的实现与 GitHub 参考见 [接手记录](docs/PROJECT_TAKEOVER_2026-09-11.md)；以上功能已包含在 1.0.24。

## 核心能力

| 工作流 | 能力 |
| --- | --- |
| 模型输入 | GLB、GLTF、FBX、OBJ、STL；桌面版可调用本机 Blender 转换 `.blend` |
| 粒子化 | 模型表面采样、贴图颜色继承、实体与粒子过渡、近景微粒密度补偿 |
| 消散与扩散 | 三种解析流场、连续侵蚀边缘、束状拖丝、方向预设、质感控制 |
| 图谱模拟 | Emitter、Birth/Life、Force、Return/Repel、Attractor、Plane Collision、Trail、GPU Feedback |
| 辉光 | 多层深度辉光，独立控制半径与曝光，低数值保持连续过渡 |
| 景深 | 有符号薄透镜 CoC、圆润多边形光圈、散景半径、高光、叶片与圆润度 |
| 场景 | 多模型集合、材质、HDR/EXR、点光、日光、聚光、面光、多摄像机 |
| 图片与 Splat | 图片转彩色空间点云；加载 PLY、SPLAT、KSPLAT、SPZ |
| 动画 | 参数独立关键帧、模型动作、相机路径、速度曲线、确定性时间轴 |
| 工程 | `.pms` 保存模型、资源、参数、灯光、相机、图谱、K 帧和导出设置 |
| 输出 | 透明 ProRes 4444 MOV、H.264 MP4、360° 等距柱状 MP4 |
| 互动 | MediaPipe 本地手势识别，可映射到流动、生长、Morph 或消散 |
| AI 控制 | 本地 CLI / stdio MCP，11 个操作：场景、参数、风格、相机、模型导入、工程与 PNG 反馈 |

## 快速开始

1. 从 [Releases](https://github.com/ying1459/particle-model-studio/releases/latest) 下载 Setup EXE 安装，或下载 Lite ZIP 并完整解压。
2. 启动 Particle Model Studio；使用 ZIP 时运行目录内的 `Particle Model Studio.exe`，不要只复制 exe。
3. 把模型、图片、HDR 或 Gaussian Splat 拖入软件。
4. 选择“流体丝带”“风化烟尘”或“能量爆散”。
5. 调整扩散、消散、速度、方向与质感；需要动画时添加参数或相机关键帧。
6. 使用 `Ctrl+S` 保存 `.pms`，再导出 MOV、MP4 或 360° MP4。

常用快捷键：`Ctrl+S` 保存、`Ctrl+Shift+S` 另存为、`Ctrl+O` 打开、`Ctrl+Z` 撤销。

## 下载说明

### Windows x64（安装版 / 免安装 Lite）

两种下载均包含完整编辑器、模型粒子、图片点云、Gaussian Splat 查看、图谱、动画、视频导出与本地 AI 控制桥；不包含 Apple SHARP 的 Python 运行时和模型权重。Setup 提供安装向导和目录选择；Lite ZIP 完整解压后运行。

[下载 1.0.24 安装版](https://github.com/ying1459/particle-model-studio/releases/download/v1.0.24/Particle-Model-Studio-1.0.24-Windows-x64-Setup.exe) · [下载 1.0.24 Lite ZIP](https://github.com/ying1459/particle-model-studio/releases/download/v1.0.24/Particle-Model-Studio-1.0.24-Windows-x64-Lite.zip) · [SHA-256 校验值](https://github.com/ying1459/particle-model-studio/releases/download/v1.0.24/SHA256SUMS-1.0.24.txt)

本版未附代码签名证书，Windows 可能显示未知发布者提示。请核对仓库来源和校验值。CLI / MCP 客户端需要另行安装 Node.js、检出本版源码并安装依赖，详见 [AI 接入说明](docs/AI_AUTOMATION.md)。

### SHARP 高质量单图重建

软件支持调用 Apple ml-sharp 生成真实 Gaussian Splat / 彩色 PLY，但运行时和权重体积很大，需要额外配置。SHARP 模型仅限非商业科研与学术开发，不适用于商业产品或服务；使用前请阅读 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。普通图片空间点云不依赖 SHARP，Lite 版可直接使用。

## 常见问题

**为什么模型被选中后不再自己流动？**

这是预期行为。选择只切换编辑对象；粒子是否运动只由“流动速度”或自定义 Graph 中显式启用的模拟控制。

**镜头靠近后粒子会消失吗？**

不会。渲染器会根据投影尺寸增加近景可见微粒，避免远密近疏和贴近后采样空洞。

**软件必须联网吗？**

编辑、工程保存、内置图片点云和视频导出均可离线完成。自行安装 SHARP 环境时可能需要联网下载依赖与权重。

**可以商用吗？**

项目自有代码使用 MIT License；第三方组件仍遵循各自许可。特别是 Apple SHARP 模型不能用于商业产品或服务。

## 本地开发

```bash
npm install
npm run dev
```

构建 Windows x64：

```bash
npm run dist:win
# 同时生成安装版 EXE 与免安装 ZIP
npm run dist:win:release
```

测试：

```bash
npm run test:graph
npm run test:graph-ui
npm run test:electron
npm run test:particle-flow
```

重新拍摄 README 截图并生成宣传片：

```bash
npm run promo:assets
```

## 技术栈

- Three.js + GLSL：实时 3D、模型采样、解析流场与粒子着色器
- Electron + Vite：Windows 桌面应用与构建
- WebGL GPU Feedback：自定义图谱中的跨帧粒子模拟
- MediaPipe Tasks Vision：本地手部识别
- GaussianSplats3D：Gaussian Splat 加载与预览
- FFmpeg：透明 MOV、MP4 与宣传素材编码

## 许可与反馈

项目自有源代码采用 [MIT License](LICENSE)。第三方组件详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

发现问题或有功能建议，请提交 [Issue](https://github.com/ying1459/particle-model-studio/issues)。如果它对你的工作有帮助，欢迎点一个 ⭐，也欢迎分享你的粒子作品。
