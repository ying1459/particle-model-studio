# Particle Model Studio 1.9.0 · 从造型到可复用镜头

静态 GLB 网格修改器、Blender 灯光与雾体、鼠标消散、沉浸预览及录制见[感应和光影](TOUCH_AND_OPTICS.md)。

**先试一次改动，再决定要不要从头搭。** 打开软件，按 Ctrl+O 选择 `示范工程/01_潮汐泳馆/scene.pms`；不要打开 MP4 或 GLB 期待还能拉动原来的路径。切到「建模」工作区。成片镜头是交付机位，自由视图用来造型。按 Ctrl+Shift+S 先另存一份。

## 一条滑道，五处联动

1. 让画布获得焦点，按 **Ctrl+F** 搜「瓷面滑道」或 `chute`，回车。列表支持名称、ID、类型、组件以及「有运动、有关联、有物理、多实例、已隐藏」。
2. 展开右侧 **被引用 5**。橙色浮球按这条路径走，支柱、法兰、连接箍和承托按它排列。点其中一行就能跳到对应部件。修改前先看这里；删除仍被使用的路径会被拦下，并提示应在哪个面板解除关联。
3. 选回「瓷面滑道」→ **造型 → 空间路径**。切换投影，拖动一个中段点，小幅改变弧线。应用后从顶部切到「成片镜头」，用时间轴检查浮球和支撑。放开一个点并不代表所有碰撞都能自动解决：若改弯后穿过其他东西，也要改相邻布景。
4. 选「随轨立柱」→ **造型 → 沿线阵列**，把 4 改为 5；「连接固定标高」把每一根从对应路径点拉到同一世界高度。也能在天花板下做吊杆。**改数量只改该部件**，配套法兰若也要增减，可在同一次配方里提交多个 ID。Ctrl+Z 撤销。
5. 选 `float` → **运动** 查看沿路径、加速和滚动；**物理** 查看球形碰撞和脱轨入水。在原镜头 F114–F124 附近逐帧看离轨、下落、接触和首次水花。水面的事件列表可以为空：碰撞也能激起波纹。
6. 在 **环境** 改太阳方向、主光半径、接触阴影或高光扩散，点「同帧试光」，选择喜欢的一格。只换光用这里；不要使用会重建场景的模板指令。按「六帧检查」看实际构图，点击某格跳到对应帧，再用「输出」导出。

## 不用泳馆、外部模型或 Skill，如何从零做

- 直接进入「建模」就是空工作区，按 B 在工作面上绘制，或用「取件」合入已有部件。详见[通用建模](MODELING.md)。或在顶部「配方」输入下方 JSON，先校验、再应用。`blank:true` 从零开始，和已有内容无关。每一次应用都可撤销。
- **拉伸**：在「造型」中落点、拉曲柄、添加内孔，或导入纯路径 SVG。孔洞按嵌套奇偶识别。改厚度、圆角。过窄的边会自动缩小有效倒角，以免孔和面翻转。
- **旋转**：画径向截面，X 是非负半径，Y 是高度。改变旋转角做局部弧段。**扫掠**：截面和空间路径分开画，选择平行运送或保持水平，调整扭转和末端倍率。可单独隐藏引导线，绑定依然生效。
- **实体铺砌**：选轮廓拉伸件，在「造型」打开实体铺砌。沿局部 XY 错缝排布用 `courses.bond:"running"`，放射排布用 `"radial"` 并指定圆心 `centerX/centerY`。轮廓和内洞都会裁切砌块。宽、高、缝、凸起、磨边单位为米。缝宽不超过块宽与行高较小值的 39%。`rake` 是缩放前每升高 1 米沿局部 Z 移动的距离；实体背板一起倾斜。组件可联动铺砌数值及纵倾。纹理 `limestone`、`slate`、`heartwood` 分别用于风化石灰岩、板岩、原木。几何负责投影，表面负责微细起伏。
- **复用**：选没有动态依赖的静态造型 →「造型 → 工程组件库 → 收为组件」。在「编辑定义」添加联动参数；同一参数可绑多个成员的厚度、位置、转角或阵列。线性为 `值 × 倍率 + 偏移`；倒数为 `倍率 ÷ 值 + 偏移`。例如叶片数量绑阵列份数（取整），同时驱动 360 除以份数的角度。编辑定义会更新所有实例，实例参数只改一份。
- **跨项目**：导出单件或整个库为 `.pmskit`，在另一个项目「导入包」后插入。包是验证过的 JSON 数据，不执行代码。发行包内 `examples/forge` 只是使用相同接口的样例，不是渲染器内的场景分支。
- **表面**：设置世界尺寸、粗糙度、金属度、凹凸和湿润度。实体上的文字或彩色图案走「造型 → 文字 / 彩色 SVG」；勾画窗框的穿孔用「导入 SVG」。两者不是同一件事。投影灯可引用贴花 ID；编辑这张图，印刷面和投影同步更新。
- **布面与弹性体**：在「物理」添加后，先设尺寸、重力、地面与固定点，再给障碍物选择盒或球碰撞。布面可把一片网格绑到另一个独立部件，最多 12 个牵引片区。后者动，布随之变形。自由布与体积体由模拟决定位置，不额外叠一条位移路线。

### 可粘贴的小例子：沿曲线搭一道栏杆

```json
{
  "blank": true,
  "set": {"pipeline":"physical","softness":3.5,"backdrop":"#445463","duration":4},
  "objects":[
    {"id":"rail","type":"sweep","shape":0.055,"color":"#c19564","finish":"brushed",
     "rail":[[-2,0.85,0],[-0.6,1.18,-0.36],[0.8,1.5,0.14],[2,1.12,0]]},
    {"id":"posts","type":"cylinder","scale":[0.056,1,0.056],"color":"#407c75",
     "along":{"track":"rail","count":17,"align":"span","level":0}}
  ],
  "select":"posts",
  "compose":{"style":"orbit","subject":"posts","arc":42,"fill":0.69}
}
```

把配方换成 `{"objects":[{"id":"posts","along":{"count":9}}]}` 并应用：栏杆从 17 根变为 9 根，原路径和机位不动。这里没有名叫“栏杆”的专用建模操作。

## 先问「到底支持什么」

在软件 **帮助 → 能力核对**（或 Ctrl+K 搜索能力核对），也可在交付目录打开 `03_能力核对.html`。按类别、状态、中文短词、缩写或条目编号查找。这里是特定版本的人工核查记录，既不是硬件检测，也不表示开启某个名词后能自动做好作品。样例使用过的路径、只从代码确认的路径、有限近似和由素材带入的特性分开列。

例如，`PCSS` 可查到按遮挡距离变化的主光软阴影；`WA03` 是近似的池底光纹，`RT09` 不是同一件事。导入清漆材质不等于有清漆编辑器。粒子区有体积流速网格，建模水面仍是高度场。若一个词没有匹配结果，应继续查实现或做小试验，不推断支持或不支持。

```powershell
node automation/director.js --support
node automation/director.js --support PCSS
node automation/director.js --support WA03
node automation/director.js --support DLSS
```

## 让 AI 反复调用

在本仓库或解压后的 **AI镜头工具包** 目录打开 PowerShell。工具包使用 Node.js 22+，本地有同级便携 EXE 时会自动识别；可用 `--app "完整路径"` 指向其他同版程序。源码模式先运行 `npm ci` 和 `npm run build`。原生 EXE 批处理无需 Node，见[镜头工作流](STUDIO_WORKFLOW.md)。

```powershell
node automation/director.js --catalog
node automation/director.js --schema
node automation/director.js --inspect examples/forge/rotor.pmskit
node automation/director.js "@examples/forge/fan.json" --kit examples/forge/rotor.pmskit --check
node automation/director.js "@examples/forge/fan.json" --kit examples/forge/rotor.pmskit --out "叶轮-01" --glb
node automation/director.js "@examples/forge/fan-edit.json" --project "叶轮-01/scene.pms" --out "叶轮-02" --video
```

`--check` 只读数据并验证引用与预算，不打开编辑器，不导入 GLB，不实际执行取景与渲染。`--inspect` 也可读独立建模工程。所有输出都需要新目录。实用的第二轮指令是“只改叶片数量和主光角度，保留其余已确认内容；先给检查图”，而不是每次都从零搭。不单独建模时，同一组件中重复出来的叶片共享定义；调整某一片前要先把它拆成独立成员。

### 直接复核已有工程，不需要重写一份 JSON

```powershell
node automation/director.js --render "../示范工程/01_潮汐泳馆/scene.pms" --frame 118 --frames 114,116,118,120,122,124,126,128,130 --out "水花复核-01"
```

`--frame` 取当前静帧和随附 GLB，不指定时使用保存的那一帧。`--frames` 取 1–9 个不同的检查帧，按书写顺序排图，也用于可见性和模拟诊断。帧号每次从 1 开始。两个选项同样适用于普通配方。它们不会裁短 `--video` 导出的整段视频。原工程保持不变，所有输出在新目录。

### 场景与库分开，能复原也能换题材

```powershell
node automation/director.js "@examples/forge/gallery.json" --kit examples/forge/structure.pmskit --kit examples/forge/arcade.pmskit --kit examples/forge/furniture.pmskit --looks examples/forge/daylights.json --out "泳馆-01" --video --glb
node automation/director.js --links "泳馆-01/scene.pms" chute
node automation/director.js --split "泳馆-01/scene.pms" --out "泳馆-源"
node automation/director.js "@泳馆-源/scene.json" --kit "泳馆-源/parts.pmskit" --out "泳馆-重建"
node automation/director.js "@examples/forge/ornament.json" --kit examples/forge/arcade.pmskit --out "星仪-01"
node automation/director.js "@examples/forge/outline.json" --svg plate=examples/forge/outline.svg --out "扣板-01" --glb
node automation/director.js "@examples/forge/drape.json" --out "落布-01" --video
node automation/director.js "@examples/forge/pull.json" --out "双点牵引-01" --video
```

- `--links FILE [ID]`：先看会影响谁；ID 不填时输出全图。`--split` 把原生工程拆成 `scene.json`、`source.json` 和可选 `parts.pmskit`，检查重建后的部件、组件、灯与相机。它不保留自由视图、撤销栈或外部 GLB；含 GLB 的工程使用 `--project` 和小差量，保留 .pms 底稿。
- `--svg ID=FILE` 将形状填入本次 `objects` 中的部件；`--graphic ID=FILE` 读取彩色实填图层。SVG 先转曲、展开描边和引用；不支持脚本、滤镜、外链、网页 CSS、位图或任意文档。向量路径按米、Y 向上；导入 SVG 时由软件处理 Y 方向。
- `--looks FILE` 接收 2–9 组布光数据，保持同一帧与机位生成 `looks.png` 和 `looks.json`。`result.json` 含预算、告警、选中或跟随对象的可见比例、亮度统计和导出计时；`dynamics.json` 是抽样时刻的状态，不是所有网格缓存。`plan.json` 可能只是差量，`scene.pms` 才是完整工作底稿。
- 实时 MCP：先 `studio_scene_read` 核对 revision、links 与资产。`studio_scene_apply` 先 dryRun、再以相同 revision 提交。`studio_scene_preview` 传 `frames` 和 `audit:true` 检查实际遮挡，或用单帧加 `looks` 比较。使用 `studio_scene_export` 后查询 `studio_scene_job` 至完成。详见 [AI 接口](AI_AUTOMATION.md)。这里没有调用在线生成服务。

## 关键约定和边界

| 层 | 约定 |
|---|---|
| 镜头 | 米、Y 朝上，旋转用度，时间用秒，F1 = 0 秒。`set.duration` 0.25–120；fps 1–60。`camera.keys` 是秒，`frame` 是帧数，两者不要混用。 |
| 更新 | 无 `blank`、`template` 时是按 ID 修改，不靠数组序号。成员 `params` 按 key 合并、传空数组清空。`components` 按 ID 交付整个定义，灯按 ID 更新。移除用 `remove`、`removeComponents`、`removeFixtures`。切换模板前先另存。 |
| 数据预算 | 每镜头 96 个顶层部件，32 组组件。每个部件最多 512 份阵列/散布，另受总体造型预算约束。单个 SVG / 组件包 256 KiB，镜头 JSON 与合并配方 512 KiB，实时请求还要留出通信字段空间。以 `--check` 结果为准。 |
| 水 | 水面是二维高度场，叠加透射深度、反射、程序焦散和触水响应；不是三维体积流体。需实建水底，`surface.depth` 覆盖实际水深，另设水线。湿润材质共用代表性水平反射平面。`release:"ballistic"` 只适用于居中、等比缩放、球形碰撞的球。路线跟随不是任意轨道上的刚体求解。 |
| 变形 | 60 Hz 固定步进；XPBD 约束、近似自接触、撕裂及体积约束。勾选 NeDO 辅助时用本地权重和 WASM 做受限的布面修正，并保留约束和接触处理。不是完整 CUDA 实现；辅助模式总计至多 324 个顶点，所有柔体总计 5100 点。 |
| 光线 | 光影增强使用静态环境探针、方向光遮挡、深度接触、光束、景深和高光扩散。最多 8 盏局部灯，其中最多 2 盏投影灯。实时近似不含路径追踪、全场景多次反弹或物理光谱。 |
| 导出 | MP4 无声。GLB 是拍摄帧的可见几何快照，普通阵列展开为共享网格节点，地表覆盖保留实例扩展。保留可移植的基色与金属粗糙度图、布面金线、矢量贴花与半透明水面。贴图有像素预算，复杂材质可能简化。实时反射、光束、动态水花、程序天空、动作、约束、编辑关系继续保存在 .pms 中。独立导回 GLB 时每个限 32 MiB，整个项目素材总量约 96 MiB。 |
| 验收 | 六帧实渲与蒙版能发现出画、严重遮挡；不保证没穿模、不代替审美判断。物体本来就是大环境时，包围盒“可能被裁切”常是正常的。快速动作必须再看前后几帧。 |

**软件、数据和 Skill 的分工**：几何、材质、物理、时间轴、输出和校验在软件里；镜头和组件库只存数据；项目内 Skill 只说明 AI 应先读什么、如何小步修改、如何检查和交付。不安装 Skill 也可以手工画、用 JSON 或直接调用本地程序。
