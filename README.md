# Particle Model Studio · 粒子模型工作室

**Windows x64 · v1.13.0**　从空白工程搭建三维场景，调整日光、材质和云雾，再把选中的部件转成粒子。建模、动画和实景合成都可以在本机完成，也可通过 CLI / MCP 让 AI 读取工程、试调参数和检查渲染结果。

[**安装版 EXE**](https://github.com/ying1459/particle-model-studio/releases/download/v1.13.0/Particle-Model-Studio-1.13.0-Windows-x64-Setup.exe) · [便携版 EXE](https://github.com/ying1459/particle-model-studio/releases/download/v1.13.0/Particle-Model-Studio-1.13.0-Windows-x64-Lite.exe) · [AI 工具 ZIP](https://github.com/ying1459/particle-model-studio/releases/download/v1.13.0/Particle-Model-Studio-1.13.0-Director.zip) · [SHA-256](https://github.com/ying1459/particle-model-studio/releases/download/v1.13.0/SHA256SUMS-1.13.0.txt) · [更新说明](docs/releases/v1.13.0.md)

想双击 `.pms` 工程和 `.pmsreel` 组片直接打开，选择安装版。便携版适合免安装试用。[历史示范工程包](https://github.com/ying1459/particle-model-studio/releases/download/v1.9.0/Particle-Studio-1.9.0-Windows-x64-Toolkit.zip) 可选，其中附带的是旧版程序，请用上方新版打开示例。

## 原机位边播边改 · v1.13.0

- **直接改动作**：在原来的成片机位选角色，勾选「运动 → 边播边改」。空格播放，直接拖手脚，松开后动作继续。Esc 取消这一笔，Ctrl+Z 撤销整段拖动。不勾选时仍可用「拖动改姿势」定格微调。改动只写入调整层，不改原片段或绑定。
- **全景实时**：默认「输出 → 播放预览 → 全景实时 · 原分辨率」。固定机位的大型日光场景把可复用的环境光和逐帧计算的角色分开，不用点「内存试播」。勾选「边播边改」后，停稳的自由视图也可以使用；撤销姿势保留当前取景。不缩小画布或贴图，不删部件或关物理。播放中的远处树冠、云雾和阴影采用分区更新，与每帧全场重算会有差异。要核对时暂停，或选「完整 · 每帧重算」。实际帧率和适用条件见[动作工作流](docs/MOTION.md#大场景与播放)。
- **自然树草**：选地形 →「造型 → 编辑高程与分区 → 覆盖」，新增可调的 EZ-Tree 树种或弧叶草甸。老场景需主动点「本地形 · 转为自然树草」。切到「岩土与雪」增加实拍肌理，贴图随软件离线提供。详见[地形、覆盖和贴坡布置](docs/LANDFORMS.md)。

桌面版把 **PMX + 动作 VMD + 可选 WAV** 拖进画面，就能播放、倒放、逐帧和区间循环。保留原模型的骨骼父级、蒙皮和材质分组，发梢、衣物与独立挂件的物理在后台计算，动作、材质和配乐可保存到工程。建模区可单独调整预览性能，输出仍按原画幅和质量渲染。详见[角色动画、导入限制与性能测试](docs/MOTION.md)。

## 在同一帧挑选光照

![1.9.0 同帧试光：同一面带拱洞的石墙，从四个光向检查真实投影和材质](docs/images/daylight-1.9.0.png)

1. **Ctrl+N → 空白建模工程**。把 AI 工具 ZIP 解压后 `examples/forge/` 下的 [daylight-wall.json](examples/forge/daylight-wall.json) 拖进建模区，检查后点击「应用镜头」。这份配方从空白开始，请先保存当前作品。
2. 拖入同目录的 [daylight-angles.json](examples/forge/daylight-angles.json)。四格使用同一个机位，观察窗口内侧和地面的阴影。点击画面采用，**Ctrl+Z** 撤销；**Esc** 退出不修改。
3. 想自己调，打开「环境 → 同帧试光」，选择色温、仰角或雾密度，输入区间生成多档对照。保存的参数可以直接交给 CLI 的 `--looks`，结果报告 `looks.json` 也能拖回软件。[日光与校样操作](docs/DAYLIGHT.md)

## 把表面变成粒子

![《风蚀白瓷》第 119 帧，软件中的镜头节点与时间曲线](docs/images/ink-vessel-1.5.1.png)

**从表面化尘，到让时间停住。** 打开历史示范工程包的 `示范工程/08_风蚀白瓷/scene.pms`。跳到第 119 帧，点「建模 → 节点」，能看到触点从哪里来、表面如何消散、粒子和云海如何进入最后的画面。点节点可返回对应参数面板，也可以直接导出高清关系图。[感应、水墨与光照手册](docs/TOUCH_AND_OPTICS.md)

- 第 97–131 帧，颗粒停住，机位和云海继续移动。用「镜头 → 时间与光影曲线」修改停驻或倒流。
- 在副本中清除已录触点，悬停瓶身，移开后看表面复原。给其他刚性部件开启「感应」也能使用，不依赖这只瓶子。
- 「建模 → 节点」显示当前镜头的**只读关系**；要自己添加和连接粒子算子，请进入粒子工作区的「图谱」。

![《潮汐泳馆》：可编辑的三维场景，包含滑道、浮球、水面和玻璃顶棚](docs/images/forge-1.3.0.png)

*软件实际输出，1920 × 1080。示范工程包内的「01_潮汐泳馆」有 79 个顶层部件。移动滑道路径，能看到支撑跟着变；拖动播放头，可以检查球离轨和入水。*

## 先打开一个能改的镜头

1. 解压上方的历史示范工程包，打开 `00_开始.html` 看示范。
2. 启动 v1.13.0 编辑器，按 **Ctrl+O** 打开 `示范工程/01_潮汐泳馆/scene.pms`，按 **Ctrl+Shift+S** 另存副本。
3. 在建模工作区按 **Ctrl+F** 找到滑道，查看它的下游引用，调整路径或支柱数，再用 **Ctrl+Z** 比较。想从更小的例子开始，可对照「05_参数风扇」和「06_三叶变体」。
4. 保留 `scene.pms`，其中有参数、物体关系、模拟和机位。`model.glb` 是供其他软件使用的静态模型，`shot.mp4` 是可直接播放的成片。部分 `plan.json` 只记录相对上一版的修改。

> 旧版示范工程包包含 8 个工程、8 份 GLB、7 段视频和离线导览。**GitHub 的 Source code ZIP 不含桌面程序。** Windows 程序未做代码签名，请从[正式发布页](https://github.com/ying1459/particle-model-studio/releases/tag/v1.13.0)下载并核对哈希。

## 选择创作入口

| 想做什么 | 从哪里开始 |
| --- | --- |
| [绘制和组装](docs/MODELING.md) | 按 B 选择工作面，绘制造型并按尺寸贴靠。取件、拆分实例、选择多件导出或复制为粒子。 |
| [生成地形与植被](docs/LANDFORMS.md) | 编辑高程和整地区，绘制道路，按坡度、高度和避让区分配草木、碎石与阵列。 |
| [复用效果与组片](docs/PRODUCTION.md) | 在效果库对照参数，组合多个镜头、裁剪并添加配乐，保存为 `.pmsreel`。 |
| [自己建模](docs/FORM_FORGE.md) | 从空白轮廓或 SVG 做带孔拉伸、旋转、扫掠。用 `.pmskit` 保存可调的组件，沿路径排布、承托和运动。 |
| [做无模型粒子](docs/PARTICLE_P1.md) | Ctrl+N → 新建纯粒子场景 → 一缕青烟。可换点、球面或手绘线发射；[图谱](docs/PARTICLE_P0.md)支持多流群集、属性、力场和光丝。 |
| [做交互式表面消散](docs/TOUCH_AND_OPTICS.md) | 建模 → 感应 → 开启感应，录制触点或按 I 进入沉浸。可切换风蚀、涡旋、飞流，独立调节表面复原与离面颗粒寿命。 |
| [让模型消散](docs/DISSOLVE_V2.md) | 拖入模型，选择流体丝带、风化烟尘或能量爆散，调整剥落、扰动和拖丝，用关键帧编排过渡。 |
| [在视频上叠加粒子](docs/LIVE_COMPOSITING.md) | 实景合成 → 载入星仪示例。在原始底片、透明粒子层和最终合成之间切换，单独修改遮挡、发光、混合。 |
| [让水流跟随手势](docs/GESTURE_STUDIO.md) | 实景合成 → 手势合成 → 导入底片。可追踪手部或标记、手绘修正、局部重跟踪和补画遮挡，再打包交接。 |
| [让 AI 续改镜头](docs/STUDIO_WORKFLOW.md) | 用 JSON 描述部件和镜头，用 CLI 或 MCP 预检、调整、输出多帧检查图和视频。编辑与渲染在本机进行。 |

### 工作区与操作

- 将 `.pms` 拖到窗口打开工程，替换前会确认。
- 模型直接追加到 3D 场景；图片导入图片点云，视频导入视频平面。
- 在 **实景合成** 拖入多张图片 / 视频会创建并连接图层；拖到已有媒体节点则替换该素材，可撤销。
- 拖入时有落点提示，导入 / 导出期间有冲突保护。目录请展开后再拖文件，工程文件请单独拖入。
- **Ctrl+K** 搜索命令与参数，右键参数标题可固定。布局、图谱、动画与输出用于三维粒子工程；建模、实景合成有各自的编辑状态，保存前请确认当前工作区。

| 操作 | 快捷键 / 入口 |
| --- | --- |
| 打开 / 保存 / 另存为 | `Ctrl+O` / `Ctrl+S` / `Ctrl+Shift+S` |
| 撤销 / 图谱重做 | `Ctrl+Z` / 图谱内 `Ctrl+Shift+Z` |
| 动画播放 / 首尾帧 | 画面聚焦时 `Space` / `Home` / `End` |
| 图谱平移 / 搜索 | 中键或 `Space + 左键` / `/` |
| 图谱适配 / 定位 / 原始缩放 | `Home` 全图 / `F` 选中 / `1` 原始大小 |
| 取消图谱拖动或连线 | `Esc` |

## AI 与自动化

**先核对，再创作。** 在「帮助 → 能力核对」搜索具体效果，或运行下面的 `--support` 查询。核对表按 17 个主题收录 345 个术语位置，包含交叉项、有限实现和未支持项，并非 345 个已实现功能。

### 离线生成一个新工程

解压 AI 工具 ZIP，在含 `automation` 的目录使用 Node.js 22+ 执行。可将便携版 EXE 放在该文件夹旁边，或用 `--app "程序完整路径"` 指定桌面程序。源码用户先在仓库根目录执行 `npm ci` 和 `npm run build`。输出目录须为新路径。

```powershell
node automation/director.js --support GI
node automation/director.js "@examples/forge/daylight-wall.json" --looks examples/forge/daylight-angles.json --out "试光-01" --frames 1
node automation/director.js "@examples/forge/fan.json" --kit examples/forge/rotor.pmskit --out "叶轮-01" --glb
node automation/director.js --links "叶轮-01/scene.pms" wheel
```

[镜头与批处理](docs/STUDIO_WORKFLOW.md) · [项目内导演技能](.agents/skills/particle-studio-director/SKILL.md) · [示例配方](examples/forge)

### 实时编辑正在运行的工程

启动同版本桌面程序，再运行 `node automation/cli.js status` 与 `node automation/cli.js schema`。CLI 和 MCP 共用 20 个操作，支持读场景、预检、批量修改、PNG 反馈、异步导出及取消等。Windows 走本地命名管道，MCP 使用 stdio。连接 AI 客户端是可选的，软件本身不包含对话模型。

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

[查看完整配置、命令参数与故障排查 →](docs/AI_AUTOMATION.md)

## 素材、场景与输出能力

| 类别 | 支持内容 |
| --- | --- |
| 模型输入 | GLB、GLTF、FBX、OBJ、STL；建模还支持 PMX / VMD；桌面版可调用本机 Blender 转换 `.blend` |
| 模型与粒子 | 表面采样、贴图颜色继承、实体 / 粒子过渡、消散、扩散与局部逸散 |
| 场景 | 多模型集合、材质、HDR / EXR、点光、日光、聚光、面光与多摄像机 |
| 镜头与后期 | 相机路径、参数关键帧、多层辉光、屏幕空间薄透镜景深 |
| 图片与点云 | 图片转彩色空间点云；加载 PLY、SPLAT、KSPLAT、SPZ |
| 工程 | `.pms` 保存场景、资源、参数、灯光、相机、图谱、关键帧与导出设置 |
| 输出 | PNG 静帧、透明 ProRes 4444 MOV、H.264 MP4、360° 等距柱状 MP4 |
| 互动 | MediaPipe 本地手势识别，可映射到流动、生长、Morph 或消散 |

## 运行条件与边界

- 建议使用支持 WebGL 2 的独立显卡。编辑、保存和常规导出在本地完成。安装源码依赖、配置可选的 SHARP 以及使用在线 AI 服务时可能需要联网；外部客户端能看到你授权其读取的内容。
- 「Lite」不删减编辑器功能。所有公开版本均不捆绑 SHARP 的 Python 环境或模型权重。普通图片点云无需 SHARP；可选的平面跟踪需本机 Python、OpenCV 和 NumPy。
- 建模面向参数化场景与镜头，不是通用拓扑编辑器。内置行人适合中远景；水面基于高度场，入水用球形代理，光纹为近似效果。NeDO 是可选的本地布料求解辅助，不等于完整 CUDA 模拟器。
- 自定义粒子图谱尚无完整运动快照和任意跳帧重放。AI 接口也未开放所有工作区的任意写入。复杂场景、长时 4K 导出和跨显卡逐像素一致性请以实测为准。

## 从 1.5.1 升级

- **建模**：首次进入是空工作区。地形、石材铺砌、分区散布、接地风化和雾体可分别编辑。旧场景的读取入口仍保留。
- **光影**：日光传输用静态遮挡、天光采样和一次间接光改善背光面。它是实时近似，不是完整路径追踪。默认预览保持窗口原分辨率，只有手动选「自动」或「流畅」才会降档，暂停后逐步精修，电影模式每帧 4–32 个样本。
- **交付**：支持角色单镜头 WAV 配乐；多镜头请用组片。静态 GLB 只保留几何和可烘焙的表面，地表覆盖需要查看器支持 `EXT_mesh_gpu_instancing`。要继续改造型、雾、交互和动作，请保留 `.pms`。使用骨骼重映射或姿势修改的工程请用 1.11 或更新的程序编辑。

## 本地开发

本版在 Windows x64、Node.js 24、npm 11 下验证。源码安装会下载 Electron 和 FFmpeg 等依赖。浏览器开发用 `npm run dev`；桌面文件、编码与实时自动化请在 Electron 中验证。

```powershell
npm ci
npm run electron
```

```powershell
# 退出应用后，按需要串行执行
npm run test:daylight
npm run test:workbench
npm run test:production
npm run test:contact
npm run test:forge
npm run test:composite
npm run test:automation
npm run dist:win:release
```

| 目录 | 用途 |
| --- | --- |
| `src/core`、`src/modeling` | 工程数据、节点与模拟、参数化几何、材质、光照与渲染 |
| `src/ui`、`electron` | 工作区交互、桌面文件、视频与后台任务 |
| `automation`、`examples` | CLI、MCP、离线镜头与可复用配方 |
| `scripts`、`docs` | 测试、打包、操作手册和版本记录 |

[打包、同机位对照与回归](docs/FORM_FORGE_DEVELOPMENT.md) · [动作与全景预览测试](docs/MOTION.md) · [历史验证记录（1.9.0）](docs/releases/v1.9.0-local.md) · [提交问题或建议](https://github.com/ying1459/particle-model-studio/issues)

<details>
<summary>历史版本与展示素材</summary>

- [1.5.1 更新说明](docs/releases/v1.5.1.md) · [本机验证](docs/releases/v1.5.1-local.md)
- [1.3.0 更新说明](docs/releases/v1.3.0.md) · [本机验证](docs/releases/v1.3.0-local.md)
- [1.0.24 更新说明](docs/releases/v1.0.24.md) · [消散效果](docs/images/dissolve-1.0.24.png) · [历史验收](docs/WORKSPACE_ACCEPTANCE_2026-10-24.md)
- [1.0.23 更新记录](docs/releases/v1.0.23.md) · [1.0.22 更新记录](docs/releases/v1.0.22.md) · [1.0.21 更新记录](docs/releases/v1.0.21.md)
- [1.0.21 界面](docs/images/studio-1.0.21.png) · [1.0.21 图谱](docs/images/operator-graph-1.0.21.png) · [1.0.21 宣传片](https://github.com/ying1459/particle-model-studio/releases/download/v1.0.21/Particle-Model-Studio-1.0.21-Promo-1080p.mp4)
- [图谱交互接手记录](docs/PROJECT_TAKEOVER_2026-09-11.md)

</details>

项目自有代码采用 [MIT License](LICENSE)，第三方组件与模型遵循各自许可，详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
