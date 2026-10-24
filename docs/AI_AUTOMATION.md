# AI 控制：CLI 与 MCP

1.0.24 已加入 11 个操作。桌面应用、CLI、MCP 共用同一份参数契约；不是模拟鼠标点击，也不开放任意 JavaScript / shell 执行。

## 启动

先安装 Node.js，检出 v1.0.24 源码并在项目目录运行 `npm ci`。桌面端可以直接启动 1.0.24 安装版或 Lite 版，也可以从源码启动：

```powershell
npm ci
npm run electron
```

安装包内置桌面连接桥；外部 CLI / MCP 脚本使用检出的源码与 Node.js 依赖。保持桌面应用打开，在另一个终端调用（以下路径按实际检出目录修改）：

```powershell
node E:/ai/lizi/automation/cli.js status
node E:/ai/lizi/automation/cli.js schema
node E:/ai/lizi/automation/cli.js apply-style '{"style":"fluid-ribbon","preview":true}'
node E:/ai/lizi/automation/cli.js set-options '{"options":{"dissolve":0.55,"speed":0,"flowDirectionPreset":"right"}}'
node E:/ai/lizi/automation/cli.js render-frame '{"outputPath":"E:/ai/lizi/exports/preview.png","width":1280,"height":720}'
```

也可以 `npm run cli -- status`。复杂参数建议保存为 UTF-8 JSON 文件，使用 `node E:/ai/lizi/automation/cli.js set-options @E:/ai/lizi/options.json`，避免不同 shell 的引号差异。成功返回 `{ "ok": true, "result": ... }`；失败输出 JSON 到 stderr，并以退出码 1 结束。`schema` 离线可用，包含所有字段与范围。

## MCP 配置

在支持 stdio MCP 的客户端中添加下面的服务。路径按实际检出目录修改；Windows 上建议把 `command` 改成 `node.exe` 的绝对路径。**直接启动 Node，不要用 npm 启动 MCP**，以免 npm 的 stdout 日志干扰协议。

```json
{
  "mcpServers": {
    "particle-model-studio": {
      "command": "node",
      "args": ["E:/ai/lizi/automation/mcp-server.js"]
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
| `undo` | 撤销最近一次编辑（也包括人工 UI 编辑） | 无 |
| `get-graph` / `get_graph` | 读取节点图 | 无 |
| `render-frame` / `render_frame` | 渲染当前场景/镜头为 PNG | `time`, `dissolve`, `width`, `height`, `outputPath`, `overwrite` |
| `save-project` / `save_project` | 无对话框保存可移植工程 | 绝对 `path`, `overwrite` |
| `open-project` / `open_project` | 替换当前工程；请先保存 | 绝对 `path`, 必填 `confirm: true` |
| `import-model` / `import_model` | 追加并选中本地模型，不清除已有模型 | 绝对 `path` |

`preview: true` 会重设当前模型的粒子化、消散进度、速度、颗粒尺寸与适量辉光，保留颜色、数量、镜头及关键帧；普通风格切换保留这些创作参数。`set_options` 与 `apply_style` 当前面向 **Creator**，在自定义 Graph 模式中返回明确错误，避免悄悄改写图谱。

## 推荐 AI 工作流

1. `studio_status` 确认 `ready: true`，获得实际模型 ID。
2. 必要时 `studio_save_project` 保存备份，再选中目标模型。
3. `studio_apply_style` 初始化外观，`studio_set_options` 小幅调整。
4. `studio_render_frame` 不传 `outputPath` 时直接返回 MCP 图像块，让 AI 看图迭代；CLI 通常传输出路径。
5. 满意后保存为新的 `.pms`。不要盲目循环重试失败的写操作。

## 行为边界与资源限制

- `render_frame.time` 只指定流场采样时间（按速度积分），**不执行时间轴 seek**；不传 `time` 时使用各模型当前流动相位。使用当前镜头和模型姿态，结束后恢复消散进度及输出分辨率。运动中的视口仍可能在两次请求之间变化，精确比较前应暂停自动旋转、播放和流动。
- PNG 最大 3840 × 2160；粒子数量最大 100 万；本轮模型入口支持独立 GLB / OBJ / STL / FBX，最大 256 MiB。不解析 OBJ 外置 MTL 或外置贴图依赖。
- 目前 CLI/MCP 提供 PNG 静帧导出，视频导出继续使用桌面界面；未开放图谱写入、批量任务与时间轴编排。
- 文件默认不覆盖；已存在时返回 `FILE_EXISTS`。明确 `overwrite: true` 后才替换；写入使用同目录临时文件，失败时保留原文件。
- `open_project` 的 `confirm: true` 是明确替换意图，不是“自动保存”。
- API 修改只影响当前所选对象；已有关键帧在时间轴播放时仍优先于手动参数。

## 本地连接与故障排查

- Windows 使用随机命名管道，其他平台使用 Unix socket；**不监听 TCP / HTTP 端口**。
- 每次桌面启动生成随机 token，连接信息保存在用户主目录 `.particle-model-studio/automation.json`。这是凭据，不要提交到 Git 或发送给别人。
- 多实例默认连接到最近启动的应用。需要隔离实例时，在应用和 CLI/MCP **两端**设置同一个 `PARTICLE_STUDIO_CONNECTION` 文件路径。
- `PARTICLE_STUDIO_AUTOMATION=0` 可在启动桌面时关闭接口。纯 `npm run dev` 网页没有 Electron 连接桥。
- 请求限制 64 KiB，排队上限 16；操作串行执行。客户端 120 秒超时；超时不代表写入已回滚，请先检查状态与输出文件。
- `NOT_RUNNING` / `CONNECTION_FAILED`：启动 1.0.24 或更新的桌面应用，检查连接文件路径；1.0.23 及更早的 exe 不含这个接口。
- 未知字段、非有限数字、越界参数和未知方法都返回错误，不会默默忽略。

## 验证

```powershell
npm run test:automation
```

测试覆盖本地鉴权、输入校验、串行执行、禁止隐式覆盖、UI 预览和撤销、工程保存重开、模型追加、CLI 子进程，以及官方 MCP 客户端的 initialize / tools/list / tools/call / 图像返回。结果在 `verification/automation/result.json`。

参考：[MCP 官方服务器指南](https://modelcontextprotocol.io/docs/develop/build-server)、[官方 TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)。
