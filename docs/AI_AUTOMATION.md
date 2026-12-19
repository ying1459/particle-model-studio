# AI 控制：CLI 与 MCP

1.11.0 提供 20 个操作（含 1.0.24 的 11 个原操作）。桌面应用、CLI、MCP 共用同一份参数契约；不是模拟鼠标点击，也不开放任意 JavaScript / shell 执行。

**角色动作**：[本地 PMX / VMD 打包](MOTION.md)使用 `node automation/motion.js model.pmx action.vmd music.wav --out motion.pms`。再对工程使用 `--project`、`--render` 或在桌面打开。此离线封装不增加 MCP 方法，也不会让实时接口读取任意外部贴图。

## 地形与场景构建

[地形指令](LANDFORMS.md)覆盖 `type:"terrain"`、`terrain.stamps`、`patchLayers` / `patchPads` / `patchPaths`、`along.path`、`scatter.tile` 和 `place.side:"terrain"`。先用 `studio_scene_catalog` 查看 terrain 的单位及预算。用 `studio_scene_read({survey:{id:"ground",points:[[0,0]]}})` 核对世界空间的实际表面，或在独立工程上执行 `node automation/director.js --survey 工程.pms ground "0,0"`。不需要外部地形生成脚本。自定义输出宽高成对传入并使用偶数像素。

## 日光、校样与分组交付

从空白构件到有空气层次的镜头，见[日光传输](DAYLIGHT.md)。`dayFit:{}` 一次适配镜头，`dayFit:{subject:"body"}` 适配局部，`set.bounceCache` 取 0 逐点、1 混合、2 光网，`set.bounceOcclusion` 控制反弹光路径阻隔。`scene_read.lastRenderDaylight` 可核对缓存尺寸和构建次数。

试光交接：`--check --looks 表.json` 预检参数，正式导出得到 `looks.png` 与 `looks.json`。后者可再次用于 `--looks`，或者拖到桌面建模区。界面生成的试光表也能直接给 CLI 用。MCP `scene_preview.looks` 接收 2–9 个稀疏设置对象，不是报告封装；传报告中的各行 `set`。遇到已有曲线以曲线为准，`warnings` 标出具体候选与略过项。[分档、采用和撤销](DAYLIGHT.md#同一帧选光不抄参数)。

`scene_export` 的 GLB 可传 `objects:["body","trim"]`，与 `selectedOnly:true` 互斥；清单不接受隐藏、缺失或重复 ID。`origin` 取 `world`、`base` 或 `center`，不传时全部可见按工程坐标、指定清单按底部中心、仅当前选中按几何中心。命令行对应 `--glb --objects body,trim --origin base`。完成后在 `scene_job.timing` 或 `result.json.mesh` 查 ID、原点和从原坐标减去的 `pivot`。视频不接受网格选项。

## 效果与组片

[制作工作流](PRODUCTION.md)说明 `automation/look.js` 与 `automation/reel.js`：先检查分组差异，再另存工程；一次命令导出分镜、节点册和带配乐的多镜头视频。它们按显式给定的本地路径工作，与 MCP 操作分开。MCP 的 `scene_preview` 支持 `moments:true`，按实测入水或感应回放选帧，不与 `frames`、`looks`、`subject` 同用。

## 模型感应与照明

见[局部消散、体积雾与 Blender 场景桥](TOUCH_AND_OPTICS.md)。原有 `scene_apply` 已支持 `objects[].touch`、`objects[].sculpt`、`volumes`、`removeVolumes` 和新的光影字段。`scene_catalog` 可读字段与范围。`scene_apply.curves` 以字段名映射到最多 48 个 `{time,value}`，空数组删除单轨。`touchTime` 只重映射已录的感应，`airTime` 独立控制烟水。实时命中不写入文档，录制后是部件空间的轨迹。转换 Blender 源文件是本机显式的命令或桌面打开动作，不接受远程地址、节点代码或配方内文件名。

## 按效果核对能力

`node automation/director.js --support GI` 离线可用。连接桌面程序后可用 `node automation/cli.js scene-catalog '{"support":"PCSS"}'` 或 MCP `studio_scene_catalog({support:"WA03"})`，不改变正在编辑的镜头。不传 support 仍返回原建模目录与参数范围。指定 `*` 才列出全部能力记录。

查询按实际工作区和实现范围解释，不按命中数排名。V 为示例或专项测试已用、C 为代码中有实现、P 为部分覆盖或近似、A 为导入可承载、N 为本版未发现对应实现、D 为创作方法。N 的 file 和 symbol 是相关排查位置，proof 为空。未命中时返回空数组及说明。

## 启动

**只做离线镜头**：先看[单命令交付与 .pms 续改](STUDIO_WORKFLOW.md)。此模式无需提前打开桌面应用。[建模和物理工作流](FORM_FORGE.md)含空白起稿、组件包、SVG、引用查询、试光和工程拆解。

**固定镜头与感应**：静态场景的原光照是可选的本地文件处理步骤，执行 `node automation/blend-light.js 源.blend 静态.pms 含光照.pms mesh-1`。MCP 读取状态不携带光照二进制。场景差量用 `objects[].touch.motion="dust"` 进行表面剥离；`"silk"` 为光丝。`set:{pipeline:"physical",wash:1,washBlack:1}` 为玄底白墨，`washBlack:0` 为素纸浓墨，`wash:0` 回到原光影。着墨和调感应时保留原感应源与机位，双层缓存仍可复用。MCP 不启动外部 Blender。参数范围和限制详见[感应与光影](TOUCH_AND_OPTICS.md)。

**操作当前工程**：使用同版本应用与工具包。直接启动桌面程序并在工具包目录执行 Node 命令，或从源码构建启动：

```powershell
npm ci
npm run electron
```

安装包内置桌面连接桥。工具包的 CLI 与 MCP 已备好依赖，使用 Node.js 22+ 运行即可。保持桌面应用打开，在另一个终端调用（以下路径按实际检出目录修改）：

```powershell
node automation/cli.js status
node automation/cli.js schema
node automation/cli.js apply-style '{"style":"fluid-ribbon","preview":true}'
node automation/cli.js set-options '{"options":{"dissolve":0.55,"speed":0,"flowDirectionPreset":"right"}}'
node automation/cli.js render-frame '{"outputPath":"D:/Exports/preview.png","width":1280,"height":720}'
```

也可以 `npm run cli -- status`。复杂参数建议保存为 UTF-8 JSON 文件，使用 `node automation/cli.js set-options "@options.json"`，避免不同 shell 的引号差异。成功返回 `{ "ok": true, "result": ... }`；失败输出 JSON 到 stderr，并以退出码 1 结束。`schema` 离线可用，包含所有字段与范围。

## MCP 配置

在支持 stdio MCP 的客户端中添加下面的服务。路径按实际检出目录修改；Windows 上建议把 `command` 改成 `node.exe` 的绝对路径。**直接启动 Node，不要用 npm 启动 MCP**，以免 npm 的 stdout 日志干扰协议。

```json
{
  "mcpServers": {
    "particle-model-studio": {
      "command": "node",
      "args": ["D:/Particle Studio 1.6/AI镜头工具包/automation/mcp-server.js"]
    }
  }
}
```

连接器按需连接已运行的桌面应用，不自动打开或关闭软件。使用官方 `@modelcontextprotocol/sdk` 的 stdio 传输；初始化、能力协商和消息分帧由 SDK 处理。

## 操作列表

CLI 命令使用连字符；MCP 工具使用 `studio_` 前缀和下划线。

| CLI / MCP 后缀 | 作用 | 主要参数 |
| --- | --- | --- |
| `status` | 就绪状态、模型 ID/变换、当前参数、镜头、关键帧数量 | 无 |
| `set-options` / `set_options` | 修改当前模型，记一次撤销；仅更新传入字段 | `options` |
| `apply-style` / `apply_style` | 应用三种风格；可明确准备预览外观 | `style`, `preview` |
| `select-model` / `select_model` | 选择模型，不推进或重置流动 | `id` |
| `set-camera` / `set_camera` | 修改镜头姿态与可选焦距 | `position`, `target`, `focalLength` |
| `undo` / `redo` | 按活动工作区撤销、重做（也包括人工 UI 编辑） | 无 |
| `scene-catalog` / `scene_catalog` | 工作面绘制、表面摆放、图层、参数范围、自动机位 | 无 |
| `scene-read` / `scene_read` | 读取建模配方、帧、revision、GLB / PMX 片段、警告，不含素材字节 | 可选 survey（地形 XZ 查询）、probe（画幅定位） |
| `scene-apply` / `scene_apply` | 一次应用差量，或只校验 | blank 或 template、look、set、world、dayFit、draw、place、unpack、curves、objects、components、fixtures、volumes、remove、removeComponents、removeFixtures、select、camera 或 compose、retime、frame、revision、dryRun |
| `scene-import` / `scene_import` | 添加自包含 GLB，返回角色 ID 与动画片段 | 绝对 path、id、position、height、revision |
| `scene-preview` / `scene_preview` | 实际机位或单件近景 PNG；返回投影边界和提示 | frames（1–9 项）、subject、looks（同一帧 2–9 组）、audit、width、height、outputPath、overwrite、revision |
| `scene-export` / `scene_export` | 创建异步建模视频 / 静态几何任务 | 绝对 path（.mp4 或 .glb）、selectedOnly（仅 GLB）、overwrite、revision |
| `scene-job` / `scene_job` | running / complete / cancelled / failed | id |
| `scene-cancel` / `scene_cancel` | 请求取消任务并等待清理 | id |
| `get-graph` / `get_graph` | 读取节点图 | 无 |
| `render-frame` / `render_frame` | 渲染当前场景/镜头为 PNG | `time`, `dissolve`, `width`, `height`, `outputPath`, `overwrite` |
| `save-project` / `save_project` | 无对话框保存可移植工程 | 绝对 `path`, `overwrite` |
| `open-project` / `open_project` | 替换当前工程；请先保存 | 绝对 `path`, 必填 `confirm: true` |
| `import-model` / `import_model` | 追加并选中本地模型，不清除已有模型 | 绝对 `path` |

`preview: true` 会重设当前模型的粒子化、消散进度、速度、颗粒尺寸与适量辉光，保留颜色、数量、镜头及关键帧；普通风格切换保留这些创作参数。`set_options` 与 `apply_style` 当前面向 **Creator**，在自定义 Graph 模式中返回明确错误，避免悄悄改写图谱。

## 画幅测量与光照范围

`studio_scene_read({"probe":{"frame":1,"points":[[0.36,0.8],[0.5,0.63]]}})` 查询视线遇到的最近静态地形。传 `id` 仅查指定地块，或用 `"axis":"z","level":0` 改查坐标平面。每次 1–128 对 UV，左上 0,0，右下 1,1。返回 `point` 为世界 XYZ、`focusDistance` 为光轴深度、`distance` 为斜距。它不拾取前景建筑或树丛。反向查高程用 `studio_scene_read({"survey":{"id":"base","points":[[1,3]]}})`。

`studio_scene_apply({"dayFit":{}})` 按成片画幅适配照明，指定 `{"dayFit":{"subject":"surface","margin":1.5}}` 按真实部件包围盒计算。不要和手动 `set.probe` 或投影范围一起提交。使用 `studio_scene_preview` 的 `looks` 在同一帧比较光照；用 `timing.continuity` 找视频中需回看的帧。完整步骤见[日光与校样](DAYLIGHT.md)。

## 推荐建模工作流

优先查看[通用建模](MODELING.md)。`draw` 生成普通可编辑部件，`place` 用真实边界对齐，`unpack` 拆开组件或从直线阵列提取一件，`world` 独立调环境层。跨工程用 `node automation/parts.js --list` 和 `--take` 取件，目标工程不被覆盖。空白场景不实例化样板。

1. `studio_status` 核对工作区和就绪状态，`studio_scene_catalog` 查询能力，`studio_scene_read` 读取原始 ID 与 revision。
2. 已有内容先备份。将[样例](../examples/shots/studio-push.json)或差量提交给 `studio_scene_apply`，先用 `dryRun:true`、确认 warnings 和帧数，再带相同 revision 正式提交。blank:true 从零重建，template 会重建样板；只改天色用 look。scene-read 和预检可查看 links 与 build。一次应用可撤销。
3. `studio_scene_preview` 取 1–9 帧，按需用 subject 参数查看动作，再看完整画面。检查图是实渲，不会改变当前帧。投影范围按几何框判断；audit:true 另用 GPU 蒙版比较遮挡比例。两者都不能代替目视检查。
4. 用 `studio_save_project` 保存独立副本。调用 `studio_scene_export` 后，按 id 调用 `studio_scene_job`，直到 complete 并验证文件；需要时用 `studio_scene_cancel`。**拿到任务 ID 不等于文件已生成。**
5. 配方校验、取景、输出由软件执行；自然语言解析由用户选用的助手负责，不需要在应用中配置模型账户。

## 推荐粒子工作流

1. `studio_status` 确认 `ready: true`，获得实际模型 ID。
2. 必要时 `studio_save_project` 保存备份，再选中目标模型。
3. `studio_apply_style` 初始化外观，`studio_set_options` 小幅调整。
4. `studio_render_frame` 不传 `outputPath` 时直接返回 MCP 图像块，让 AI 看图迭代；CLI 通常传输出路径。
5. 满意后保存为新的 `.pms`。不要盲目循环重试失败的写操作。

## 行为边界与资源限制

- `render_frame.time` 只指定流场采样时间（按速度积分），**不执行时间轴 seek**；不传 `time` 时使用各模型当前流动相位。使用当前镜头和模型姿态，结束后恢复消散进度及输出分辨率。运动中的视口仍可能在两次请求之间变化，精确比较前应暂停自动旋转、播放和流动。
- PNG 最大 3840 × 2160；粒子数量最大 100 万；本轮模型入口支持独立 GLB / OBJ / STL / FBX，最大 256 MiB。不解析 OBJ 外置 MTL 或外置贴图依赖。
- 建模支持 PNG、静态 GLB 和异步 MP4。建模中的 `scene_import` 为 32 MiB 自包含 GLB 入口，与粒子工作区的 `import_model` 不同。建模活动时不对隐藏的三维场景执行粒子参数修改和 PNG 导出。
- 文件默认不覆盖；已存在时返回 `FILE_EXISTS`。明确 `overwrite: true` 后才替换；写入使用同目录临时文件，失败时保留原文件。
- `open_project` 的 `confirm: true` 是明确替换意图，不是“自动保存”。`save_project` 另存当前工作区的副本，不改用户原有 Ctrl+S 目标或手工编辑的未保存标记。
- 粒子参数修改只影响当前所选模型；已有关键帧在时间轴播放时仍优先于手动参数。

## 本地连接与故障排查

- Windows 使用随机命名管道，其他平台使用 Unix socket；**不监听 TCP / HTTP 端口**。
- 每次交互式桌面启动生成随机 token，连接信息保存在用户主目录 `.particle-model-studio/automation.json`。这是凭据，不要提交到 Git 或发送给别人。
- 多实例默认连接到最近启动的交互式应用。原生独立批处理不注册连接。需要隔离实例时，在应用和 CLI/MCP **两端**设置同一个 `PARTICLE_STUDIO_CONNECTION` 文件路径。
- `PARTICLE_STUDIO_AUTOMATION=0` 可在启动桌面时关闭接口。纯 `npm run dev` 网页没有 Electron 连接桥。
- 请求限制 512 KiB，排队上限 16；操作串行执行。客户端 120 秒超时；超时不代表写入已回滚，请先检查状态与输出文件。
- `NOT_RUNNING` / `CONNECTION_FAILED`：启动 1.0.24 或更新的桌面应用，检查连接文件路径；1.0.23 及更早的 exe 不含这个接口。
- 未知字段、非有限数字、越界参数和未知方法都返回错误，不会默默忽略。

## 验证

```powershell
npm run test:automation
```

测试覆盖本地鉴权、输入校验、串行执行、禁止隐式覆盖、UI 预览和撤销、工程保存重开、模型追加、CLI 子进程，以及官方 MCP 客户端的 initialize / tools/list / tools/call / 图像返回。结果在 `verification/automation/result.json`。

参考：[MCP 官方服务器指南](https://modelcontextprotocol.io/docs/develop/build-server)、[官方 TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)。
