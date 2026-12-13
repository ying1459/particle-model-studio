# 工作室回归方法 · 给下一次开发

目标是把每次工作的新增能力留下，而不是把镜头脚本塞回渲染器。给创作者和 AI 的操作方法另见[造型与物理](FORM_FORGE.md)。

## 修改放哪一层

| 涉及 | 入口 | 先问自己 |
|---|---|---|
| 输入字段、单位、边界 | `src/core/modeling-recipe.js`、`form-tools.js`、`scene-look.js`、`studio-automation.js` | 新字段的缺省值会否改变旧工程？界面、CLI 和 MCP 是同一范围吗？ |
| 组件、依赖、预算 | `assembly-kit.js`、`scene-links.js`、`shot-director.js` | 删除前能列出引用吗？多次实例和隐藏路径还有效吗？ |
| 实体与表面 | `src/modeling/solid-tools.js`、`bevel-solid.js`、`scene-instances.js`、`material-patterns.js` | 俯视、侧视和逆光是否都成立？孔洞、法线和边缘是否可导出？ |
| 时间与求解 | `src/core/scene-motion.js`、`src/modeling/dynamics.js`、`constraints.js`、`surface-field.js` | 正放、倒跳、重开、不同输出帧率还是同一时刻的状态吗？ |
| 光学与输出 | `light-stage.js`、`penumbra.js`、`water-optics.js`、`interior-optics.js`、`bake-surfaces.js` | 首帧、反射视图与输出一致吗？借用的网格/材质是否误释放？ |
| 编辑器 | `src/ui/modeling-workspace.js`、`part-outliner.js`、`forge-panel.js`、`profile-editor.js` | 能从空白手动实现吗？一组操作能否一次撤销？ |
| 调用与交付 | `automation/director.js`、`automation/shot-runner.js`、`scripts/pack-director-tools.js` | 无源码目录、含空格中文路径、参数换序、只带程序和工具包可用吗？ |

1. 用可复现的小失败例确定是哪层的问题。可直接调用 `node automation/director.js --render 原工程.pms --frame 118 --frames 114,116,118,120,122 --out 新目录`，不为检查改动原工程。若只是比例与机位，改配方；若同类任务都会遇到，才加通用能力。不要在 `src` 里按示范工程名、对象 ID 或某个帧号选择功能。
2. 保留前一版，生成实际 .pms；相同机位、时刻、画幅、硬件环境对照。分别看固定几何只改照明的结果、以及结构与材质都优化的结果。不要把物件变多当成质量证明。
3. 新程序能力至少跨两种题材使用；验证手工界面和结构化输入都能到达。Skill 只描述入口，不提供另一套模拟器。
4. 改动涉及核心依赖时同步检查 `package.json → build.files` 和 `pack-director-tools.js`。桌面 main、浏览器和独立工具的打包入口不同。

## 源码测试（PowerShell）

```powershell
npm ci
npm run build
$tests = rg -l 'node:test' scripts -g '*test.js'
node --test --test-reporter=spec $tests
node scripts/forge-editor-test.js verification/forge-test-01
node scripts/shot-editor-test.js verification/director-test-01
node scripts/modeling-workspace-test.js verification/model-test-01
```

要调整学习求解器时，先看 THIRD_PARTY_NOTICES.md。开发环境可用 `npm run build:neural` 重建本项目 SIMD 内核。转换工具只接受固定哈希的权重；`tools/neural/verify.py` 独立生成参考值。运行发行程序不需要 PyTorch。不要在日常测试自动下载或执行第三方代码。

## 用新目录制作并验证交付

下面每次都指定**从没用过的路径**。先打软件，再打工具、从数据生成案例，最后封包。不要使用 electron-builder 的发布选项上传测试版本。

```powershell
$dst = "release/forge-check-01"
if (Test-Path -LiteralPath $dst) { throw "请换一个全新目录" }
npm run build
& .\node_modules\.bin\electron-builder.cmd --win portable --x64 --publish never "--config.directories.output=$dst"
node scripts/pack-forge.js --render "$dst"
npm run verify:forge -- "$dst"
node scripts/large-scene-test.js "$dst/示范工程/01_潮汐泳馆/scene.pms" verification/large-check-01
$env:STUDIO_TOOLS=(Resolve-Path "$dst/AI镜头工具包").Path
$env:PMS_EXECUTABLE=(Resolve-Path "$dst/win-unpacked/Particle Model Studio.exe").Path
$env:BATCH_EXE=$env:PMS_EXECUTABLE
node scripts/shot-director-runtime-test.js
node scripts/shot-batch-test.js
node scripts/modeling-runtime-test.js --full --cinema
```

- `--render` 会在目录缺少工具包时制作工具包。首个场景使用便携 EXE，其余优先使用同版 unpacked。全程只把示例 JSON 与组件交给本机软件。
- `forge-verification.js` 校验工程的拆分与重建、引用关系、压力/接触、水面事件、GLB 的属性与索引、嵌入纹理、六帧警告。独立的 Khronos glTF 校验器要求零错误、零警告；未绑定的备用 UV 和非 2 幂尺寸的贴花等提示保留在报告，不自动删除可编辑数据。FFmpeg 按实际解码帧核对逐帧哈希；不是只读视频容器头。
- `large-scene-test.js` 通过真实 Chrome 文件入口打开工程，记录两次播放的帧间隔，测试过滤、关联跳转、删除保护、改标高阵列与撤销。不要与其他重负载输出同时测帧间隔。
- 若 `--stage` 不带 `--study`，不出现对照区。`--study` 仅用独立存档的同帧证据；目录应包含 `scripts/pack-forge.js` 的 study 白名单文件。校验记录使用与版本一致的 `docs/releases/v版本-local.md`，先按本次结果更新，不能沿用过期性能数字。

```powershell
node scripts/pack-forge.js --stage "$dst"
node scripts/forge-guide-test.js "$dst" verification/guide-check-01
node scripts/pack-forge.js --bundle "$dst"
$archive=(Get-ChildItem -LiteralPath $dst -Filter '*-Toolkit.zip').FullName
python scripts/check-forge-archive.py "$archive" verification/forge-extract-01
$expanded=(Get-ChildItem verification/forge-extract-01 -Directory).FullName
node scripts/forge-guide-test.js "$expanded" verification/guide-check-02 --sealed
node scripts/capabilities-ui-test.js verification/capability-check-01 "$expanded" --sealed
node scripts/forge-standalone-test.js "$expanded"
```

压缩包内的 `plan.json` 既是生成记录，也是差量示范的必需文件。即使早期 `result.artifacts` 没列出它也要收录。Windows 使用 Node CLI 时仍可传 `--asset "ID=路径"`；封装层将 ID 和绝对路径分开交给桌面进程，避免参数顺序影响启动。

## 能力核对表也要跟版本走

条目维护在 `src/core/studio-capabilities.js`。帮助菜单、离线核对页、CLI 和 MCP 使用相同数据。新增能力后补齐可复现的例子，再调高验证状态；不要因为依赖库里出现某个名词就标注为原生。更新版本和状态分布的测试快照时检查 `scripts/capabilities-test.js` 中每项证据的实际定位。打包前在 `scripts/forge-verification.js` 检查渲染和 GLB，封包后另用 Node 24 的 `--permission` 隔离工具包测试，避免父级 node_modules 恰好补上漏装的文件。

## 判断是否退步

```powershell
npm run compare:forge -- "上次交付目录" "本次交付目录"
npm run compare:forge -- "$expanded" "同版重渲目录" --strict
```

比较的是每份建模数据、实渲静帧、检查图、布光对照、动力学记录和新增告警。`--strict` 用于同一台机器同一版本重建，要求上述 PNG 文件逐字节一致；不要求 MP4 编码器封装、GLB 二进制排序和耗时逐字节相同。新版本正常变化时查看 RGB 平均绝对差、通道偏差大于 8 的像素占比和变化字段，并用实际画面判断。单独复看主动作前后几帧和相机移动；六帧不是全片质量担保。
