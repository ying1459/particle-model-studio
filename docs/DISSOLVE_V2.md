# 消散与操作体验优化（1.0.24）

## 改动

- 消散页提供 **应用消散 / 播放或暂停流动 / 完整形态**，每次快速操作记一个撤销步骤。应用消散（原“一键预览”）直接设置当前模型的粒子化、消散和颗粒外观，可用 Ctrl+Z 撤销。
- 流场与拖丝控制移回消散页，生长控制仍放在生长页。切换风格不覆盖进度与速度。
- Creator 消散用静态空间前沿确定剥落顺序，时间仅改变风场，减少边缘跳变。
- 使用未归一化的解析 Fourier curl 场和固定步数 RK2 积分；同邻域粒子沿同一连续场推进。随机数只分布沿流线的样本和末端细尘，不再给每个点独立的大片偏移。
- 行程随年龄增长，不再由先增后减的边缘遮罩驱动位置，避免尾迹缩回表面。
- 未脱落部分保留深度写入；脱落部分使用独立、深度测试开启、深度写入关闭的柔和叠加层，替代尾迹上的屏幕空间二值抖动。
- 速度为 0、每模型独立相位、时间轴确定性积分和未指定新风格的旧 Graph 分支继续保留。

## 参考与范围

查阅了 [Derivative 粒子外力案例](https://derivative.ca/tags/particlesgpu)、[Noise POP 的 Gradient / Curl 输出](https://docs.derivative.ca/Noise_POP)、[DBraun 的 TouchDesigner 示例库](https://github.com/DBraun/TouchDesigner_Shared) 和 [GPU 粒子教程](https://github.com/interactiveimmersivehq/Introduction-to-touchdesigner/blob/master/GLSL/12-7-GPU-Particle-Systems.md)。参考的是空间连续流场、推进和生命周期的组织方式，未复制第三方着色器或素材。

这仍是可跳帧、可重复渲染的创作流场，不是完整的流体求解器，也不代表已经达到所有 TD 作品的视觉质量。密度、模型尺度、镜头、颜色与光照仍显著影响效果。新增尾迹层不写深度，景深使用主体的深度，尾迹景深是近似值。

Low / Medium / High 对应 4 / 6 / 8 个 RK2 步；Medium 和 High 加入一层细节场。材质新增一次尾迹绘制，GPU 开销较旧版增加；零行程跳过积分。

## 验证

```powershell
npm run test:graph
npm run test:particle-flow
npm run test:dissolve
npm run test:automation
```

`dissolve-visual-test.js` 在隔离 Electron 用户目录中，通过实际渲染器导出三种风格、五个进度的 PNG，不依赖不稳定的 Electron 窗口截图。固定采样、质量、镜头与参数。输出位于 `verification/dissolve-v2/`；另有第二个环形几何体的 `verification/automation/torus-flow.png`。

依赖审计仍报告 Electron / Vite / 打包链的高危及严重项；本轮没有以跨大版本升级替代视觉和自动化验证。应单独安排依赖升级回归，不应把当前构建当作已完成安全审计的发布版。
