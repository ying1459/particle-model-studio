# 2026-09-11 项目接手与第一轮优化

> 本文保留第一轮图谱交互优化的阶段记录；测试数量、打包和提交状态仅代表当时。后续消散、CLI/MCP、菜单与工作区的整体验收见 [2026-10-24 验收摘要](WORKSPACE_ACCEPTANCE_2026-10-24.md)。

## 基线与范围

- 接手版本：1.0.23，Git 基线 `710c8f1`，开始时工作区干净。
- 阅读了 README、现有交接文件、TouchDesigner 路线图、图谱内核和桌面测试。
- 基线：59 项图谱 / 粒子 / 景深单元测试通过，Vite 构建通过。
- 保留 Creator / Graph 双层设计，不改 GPU 着色器、作品参数、工程 schema 或导出链，不直接替换渲染框架。

## GitHub 对照与取舍

| 参考项目 | 查阅内容 | 对本项目的启发与决定 |
| --- | --- | --- |
| [three.quarks](https://github.com/Alchemist0823/three.quarks) | BatchedRenderer、独立 core、行为组合与 JSON 效果加载 | 后续优先量测多模型 draw call 与共享材质；延续无副作用 core 模块。当前不引入另一套粒子状态与渲染器。 |
| [three-nebula](https://github.com/creativelifeform/three-nebula) | 粒子初始化器、行为与 JSON 系统描述 | 保持配置、模拟驱动与渲染分离；用于后续固定步长与状态重放方案对照，不照搬依赖或立即升级 Three.js。 |
| [xyflow](https://github.com/xyflow/xyflow) | [独立 viewport 状态](https://reactflow.dev/api-reference/types/viewport)、[边界适配](https://reactflow.dev/api-reference/utils/get-viewport-for-bounds)、[图工具源码](https://github.com/xyflow/xyflow/blob/main/packages/system/src/utils/graph.ts) | 本轮独立实现视图平移 / 缩放、指针锚定与节点定位；不把原生 DOM 编辑器迁移到 React，不增加运行时依赖。 |

以上是架构和交互参考，不是复制上游代码；没有把本地项目上传到外部服务。

## 本轮已实现

### 1. 独立视图数学

新增 `src/core/operator-graph-viewport.js`，负责 `{ x, y, zoom }`、屏幕 / 图谱坐标变换、鼠标锚定缩放与边界适配。视图变化不调用图谱提交、不触发 GPU 图重编译、不占撤销记录，也不改变 `.pms` 格式。

图谱支持 10%–200% 缩放、中键平移、空格 + 左键平移、Home 全图、F 选中与 1 原始大小。节点拖动、新节点放置和连线预览共用逆变换。

### 2. 节点搜索

搜索逻辑与控件分为 `operator-graph-search.js` 和 `operator-graph-search-box.js`。支持中文名称、英文类型、ID、类别、多关键词与全角字符归一化。已有节点优先，新增节点其次；空结果不会误添加。支持键盘选择、IME 输入、焦点退出和 ARIA combobox / listbox 状态。

### 3. 编辑可靠性

- 工作区切换保留图谱撤销 / 重做与视图位置。
- 检测工程 / API 从外部替换图谱，重建该图历史，避免撤销回另一张图。
- 图谱与 Creator 快捷键隔离；保留全局工程保存 / 打开。
- 输入框的原生撤销不会再同时撤销节点或 Creator 参数。
- Esc、pointercancel、窗口失焦、关闭图谱会清理未完成操作；取消拖动恢复原位置，不提交历史。
- 工具栏允许换行，视图控制与搜索保持可访问。

## 验证方式

```bash
npm run test:graph
npm run test:graph-ui
npm run test:particle-flow
npm run test:electron
```

- 单元测试新增 10 项，累计 69 项。
- 新增桌面界面回归使用隔离的 Electron 用户目录，覆盖搜索、鼠标锚定缩放、缩放后拖动与连线、Tab 切换历史、文本撤销隔离、取消拖拽、空格平移、工程替换与 1440 / 1024 宽度。
- 旧桌面 smoke 的平移断言从滚动条位置调整为视图矩阵位置；原有 1:1 拖动与工程 / 导出断言保留。
- 界面检查结果与截图输出在 `verification/graph-workspace/`，不提交测试素材和用户目录。

图谱交互断言默认不采集截图，可用 `node scripts/operator-graph-workspace-test.js --screenshots` 额外采集。此次最初两轮界面检查与截图成功，后续重复运行出现 Electron `page.screenshot` 超时；保留该环境问题，不将截图超时计为通过。完整桌面测试支持 `npm run test:electron -- --no-screenshots` 单独运行原有功能断言，默认命令仍会采集截图。本地浏览器界面另行人工式复核。

### 本轮最终结果

| 验证 | 结果 |
| --- | --- |
| `npm run test:graph` | 69 / 69 通过 |
| `npm run build` | 通过；仍有既有主包体积警告 |
| `npm run test:graph-ui` | 10 组真实桌面交互检查通过，无控制台错误；默认不截图 |
| `npm run test:particle-flow` | 通过；零速度冻结与多模型独立相位通过 |
| `npm run test:electron -- --no-screenshots` | 通过；约 33 MB 工程往返、资源内嵌、恢复副本、视频代理和 360 MP4 等原有断言通过，无控制台错误 |
| Electron 默认截图采集 | 重复运行出现超时，尚未解决；未算作通过 |
| 本地浏览器图谱画面 | 搜索定位后截图复核通过，错误日志为空 |

## 下一轮优先级

1. **工程可靠性**：大 GLB / HDR / 多模型 / 视频平面组合的保存、恢复与导出压力测试，记录耗时、内存峰值和失败提示。
2. **确定性运动**：固定步长、GPU 状态快照 / 恢复、seek / export 重放。先定义合同和测试，再改模拟；当前不声称已有完整运动重放。
3. **启动与大场景性能**：主包分块、按需加载大型输入格式、材质 / draw call 批处理，先建立冷启动和大场景指标。当前构建仍提示主包超过 500 kB。
4. **图谱效率**：框选、多选移动、子图复制粘贴和自动布局；继续复用不可变编辑内核与单步历史。

未自动提交 Git、推送 GitHub、发布 Release 或生成新安装包。当前改动供本地验证后合并。
