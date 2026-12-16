# Particle Model Studio 1.9.0 · 把镜头交给软件

已有多个项目？用[效果库、动作检查与组片](PRODUCTION.md)提取风格、同帧比较，把单镜头排成含配乐的成片。支持浏览器编辑与桌面渲染。

要自己画轮廓、做参数组件、沿线支撑、布料或入水镜头，先看[从造型到可复用镜头](FORM_FORGE.md)。

建模工作区和 AI 使用同一个场景、同一套参数、同一渲染器。对话助手负责把意图整理成数据，程序负责建物体、走路线、运镜、检查和交付。没有在程序里塞进一段固定视频，也不必每次写一份独立动画代码。程序本身不是聊天模型。

交互展陈、局部粒子与 `.blend` 静态转场景见[感应和光影](TOUCH_AND_OPTICS.md)。

## 人在界面里怎么做

1. **建模**首次进入是空工作区，B 绘制，或点「取件」复用旧工程局部。Ctrl+N → 新建空白建模工程会另起文件。拖入 JSON 先检查，点「应用镜头」才改场景，Ctrl+Z 一次撤回。见[通用建模](MODELING.md)。
2. **部件**：Ctrl+F 按名称、ID 或类型筛选，展开关联查看谁在用它。从列表添加形体、行人或 GLB。双击部件进入自由取景，F 定位选中，Shift+F 查看全部，G / R / S 切换移动、旋转和缩放，/ 切换独显，Esc 返回成片镜头。调整颜色、外形、比例和表面。GLB 保留自带材质。
3. **运动**：选主体 → 添加路线。在俯视图拖「起」「终」和中间方块；Shift 按 0.1 米吸附。X 向右，Z 朝观察者，Y 为高度，可在下方输入。填写起止秒数、弯曲、缓动、朝向和自转。路线取代默认行走速度。内置行人的双步距离控制走完一左一右所需的路程；动作按距离而非帧数推进。
4. **环境**：天空、地表、远山、天际线与光源各自设置。点「自定云天」可调天顶、地平线、云底、太阳颜色与大小。反射水面用于环境；需要运动碰撞时，在「物理」中添加局部水面。
5. **镜头**：先设输出画幅，再选择主体。自动取景测量实际模型，提供静态、推进、跟随和弧线环绕，生成的是可编辑机位，不是锁死的预渲染。手动调整时切到自由取景，在时间轴选帧后记录机位。跟随叠加的是主体从第一帧起的位移。改时长默认裁剪或延长；勾选同步伸缩则同时拉伸已有路线、机位时间与播放头。切换横竖屏后可重新自动取景。
6. **六帧检查**默认优先动作事件。可换等距查看完整构图，或在当前帧附近查看连续动作。点击单元格跳到该帧；运动面板的「单件动作检查」放大动作并用中性光检查，不作为成片机位。投影边界可提示出画或可能裁切；批处理及 audit 模式还会对照两张可见性蒙版，检查主体是否被严重遮挡。检查不能代替逐帧和美术审核。
7. **输出**：单镜头从第 1 帧导出无音频 MP4；需要配乐时用「组片」，PNG 导出当前帧。独显、网格、线框和手柄不会出现在成片中。静态 GLB 烘焙当前帧的可见物件，带部分纹理和静态水面，不含程序天空、实时折射或动画轨道。保留动作请存 **.pms**。Ctrl+S 和 Ctrl+Shift+S 跟随当前工作区，切换保存对象会重新选择文件名。
8. 「复制为粒子」把当前所选姿势的几何体送入粒子流程。建模源工程保留；粒子场景可经「文件 → 返回转换前工程」返回。它不是动画骨骼和粒子之间的实时链接。

**其他工作区**：Ctrl+K 搜索，右键参数标题固定最多 6 个常用参数；视口空格、J/K/L 控制播放，方向键逐帧，Shift+方向键跳十帧，Home/End 首尾，Ctrl+Z 撤销、Ctrl+Y 重做。密集关键帧先点簇展开，避免误拖。输出标签指示当前是三维、合成还是建模。

## 交给 Codex

在含有 `.agents/skills/particle-studio-director` 的项目或工具包目录发起对话。例如：

> 用 $particle-studio-director 做一段蓝调湖边跟拍，人物从左往右走，先看六帧和脚步，再给我可编辑工程。

> 沿用这个 scene.pms，改为晨雾和 4.5 秒。路线同步缩短，人物加背包，跟随机位稍微偏侧。另存一个新版本。

> 不用湖景。做竖屏棚拍，青瓷瓶缓慢推近，光从左上方来。

聊天助手选用下面两条路径之一。工具包内含 CLI 和已打包的 MCP 服务，Node.js 22 或更高版本即可运行，无需下载依赖。源码模式需先安装项目依赖并构建。双击桌面应用、使用内置配方或原生批处理无需 Node。

## 独立批处理：一次调用交付

在工具包根目录执行。便携程序放在工具包的同级目录；移动后也可用 `--app "完整的 EXE 路径"` 指定。每次使用新目录；即使上次失败也不覆盖。

```powershell
node automation/director.js "@examples/shots/blue-tracking.json" --out "跟拍-01"
node automation/director.js "@examples/shots/edit-follow.json" --project "跟拍-01/scene.pms" --out "跟拍-02" --video
node automation/director.js "@examples/shots/studio-push.json" --out "棚拍-01" --video --glb --selected
```

- 只取样时省略 `--video`。有移动演员时通常会自动生成局部图，也可以 `--subject walk-b` 指定。内置模型不需外部文件。
- 自带 GLB：用 `--asset "lead=E:\素材\角色.glb"` 明确导入。配方里用 `{"id":"lead","clip":0,"inPlace":true,"stride":1.22,"motion":{"to":[4,0,0]}}` 继续编辑该对象，**不必写 type**。文件路径由命令显式提供，不从外部 JSON 读取。
- 已有工程直接取样用 `--render 上版/scene.pms --frame 118 --frames 114,116,118,120,122 --out 新目录`，不需要额外 JSON。新镜头用 `blank:true`（旧配方的 `template` 可显式指定）；续改用 `--project` 且省略两者。只支持独立建模 .pms 底稿。
- 结果：`scene.pms`、`plan.json`、`proof.png`、`frame.png`、`result.json`。按需附加 `detail.png`、`shot.mp4`、`model.glb`。plan 是本次输入，可能只是差量；跨电脑带走 scene.pms。以 result.json 的 ok 和实际文件为准，失败时读 error。
- 批处理在独立隐藏会话运行，不覆盖已打开桌面程序的连接文件；作业完成即退出。为了不中断实时编辑，建议不要在同一张 GPU 同时开多个高负载渲染。

### 原生入口（无 Node）

从包含 EXE 与「AI镜头工具包」的交付目录执行。原生模式需要**绝对路径**，路径有空格时加双引号。

```powershell
$exe = (Resolve-Path '.\Particle-Model-Studio-1.9.0-Windows-x64-Lite.exe').Path
$json = (Resolve-Path '.\AI镜头工具包\examples\shots\studio-push.json').Path
$out = Join-Path $PWD '全新镜头01'
& $exe --studio-shot "$json" --studio-out "$out" --studio-video | Out-Null
Get-Content -Raw -Encoding UTF8 (Join-Path $out 'result.json')
```

原生 `--studio-shot` 也接收独立建模 .pms 的绝对路径。参数逐个传入：`--studio-frame 118`、`--studio-frames 116,118,120`、`--studio-kit`、`--studio-svg ID 路径`、`--studio-graphic ID 路径`、`--studio-looks`、`--studio-project`、`--studio-asset ID 路径`、`--studio-subject ID`、`--studio-glb`、`--studio-selected` 与 Node 命令含义相同。

## 实时控制：同一份工程上迭代

桌面程序打开时，使用 [CLI / MCP](AI_AUTOMATION.md)。先 scene-read 读取对象 ID、revision 和素材动作。scene-apply 先加 dryRun 和 revision，检查后再用同一 revision 正式提交。revision 过期必须重新读取。工具返回错误时不要假设已完成。

```powershell
node automation/cli.js status
node automation/cli.js scene-catalog
node automation/cli.js scene-read
node automation/cli.js scene-apply "@examples/shots/product-turntable.json"
```

### 调用约定

- `template`：sunset / blue / mist / studio。最后一种为空白棚拍。省略且无 `blank:true` 时是针对现有工程的差量。只改布光用 `look`：sunset / blue / mist / soft / warm / dark。单项 set 在预设之后覆盖。
- `objects` 按 **id** 修改；新增才需要 type。ID 为字母、数字、下划线或短横线，不超过 80 字符；name 可中文。最多 96 个顶层部件。remove 列表删除，select 指定当前部件。若删跟随对象，请同步用 `camera.follow:""` 清除跟随或重新 compose。
- position、rotation、scale 是三元素数组。距离用米，角度用度，时间用秒，帧号从 1 开始。shape 的含义与范围随 type 改变，用 scene-catalog 查询。finish 支持 native / matte / glaze / brushed / mirror / glass / wood / linen / silk / luminous。
- `motion`：从部件 position 到绝对终点 to。start、end、bend、spin、face 和 ease 可选，ease 为 linear、smooth 或 gravity；也可用 motion.track 绑定扫掠路径。用 `{"enabled":false}` 清除。速度由路线长度与时长决定，行人静止或反向可直接调 shape。
- `compose`：subject + style（frame / push / follow / orbit）。fill 为主体占比上限，angle 为起始方位，tilt 为俯角，arc 为环绕角。与 camera 二选一。手工 `camera.keys` 每个机位含 time、position、target 与可选 fov；上限 48 个。follow 叠加主体位移，空字符串关闭。
- `set`：duration 0.25–120 秒、fps 1–60、width 与 height 取 scene-catalog 列出的组合；quality 为 standard、fine、cinema（每输出帧 4 个时空子样本），hardware 控制优先尝试 NVENC。顶层 `retime:true` 需要 set.duration，不会改动新提交的绝对机位时间。
- GLB 仅限自包含、带可见网格的 glTF 2 二进制，每个至多 32 MiB，最多 16 个，总量约 96 MiB。保留动画片段，可选 clip 索引；-1 是绑定姿态。stride 大于 0 且有路线时按行程采样，0 按时间播放。inPlace 尝试消除主要平移轨道的线性水平位移，不是自动重定向。依赖外部贴图、压缩扩展或复杂根运动的模型请先转换并检查。
- 不是无限制文本生成三维模型、仿真或自动动作捕捉。内置行人供风格化中远景使用。近景英雄角色建议使用已有精细绑骨 GLB；无绑定的静态 GLB 只会整体运动。工作区不替代通用 DCC。
