// A versioned, reviewed inventory, not runtime GPU detection. Rows are
// application-specific acceptance checks. No external text, network access
// or executable instructions are loaded at run time.
export const auditVersion='1.13.0';
export const reviewStates={
  "V": {
    "name": "示例已用",
    "hint": "样例或专项测试走过这条实现路径。只覆盖下列范围，不代表全功能或画质保证。"
  },
  "C": {
    "name": "代码可核",
    "hint": "有对应代码或底层着色路径，还没有单独的效果验收。"
  },
  "P": {
    "name": "部分实现",
    "hint": "只覆盖一部分或是近似方法，不可把完整技术当作已支持。"
  },
  "A": {
    "name": "依赖素材",
    "hint": "导入器可读取对应数据；需要素材自带。不是原生制作工具，须用实际文件验证。"
  },
  "N": {
    "name": "尚未实现",
    "hint": "本版核查未找到独立、可用的对应实现。下方仅列相关排查位置，不是实现证据。"
  },
  "D": {
    "name": "创作方法",
    "hint": "是制作判断或设计目标，不是单个算法开关。"
  }
};

// Each checkpoint points to a code branch and a reproducible scene or test.
// For gaps the branch is the nearest boundary, not proof of implementation.
const areas={
  terrain:["建模","src/modeling/terrain.js","buildTerrain","部件 → 地形 → 编辑地形 → 岩土与雪","scripts/terrain-test.js"],
  sculptLand:["建模","src/ui/land-editor.js","editLand","部件 → 地形 → 编辑地形 → 高程 / 整地 / 路径","scripts/terrain-runtime-test.js"],
  wild:["建模","src/modeling/land-cover.js","buildCover","部件 → 地形 → 编辑地形 → 覆盖","scripts/terrain-test.js"],
  drape:["建模","src/core/elevation.js","terrainGuide","造型 → 沿线阵列 → 地表路径 / 路径侧移","scripts/terrain-runtime-test.js"],
  cloudField:["建模","src/modeling/cloud-shadow.js","weatherColumn","环境 → 日光传输 → 云雾投影","scripts/daylight-runtime-checks.js"],
  dome:["建模","src/modeling/day-transport.js","domeVisibility","环境 → 日光传输 → 遮蔽、反弹与透光","scripts/daylight-runtime-checks.js"],
  lattice:["建模","src/modeling/sun-grid.js","createSunGrid","环境 → 日光传输 → 遮蔽、反弹与透光 → 反弹光采样","scripts/daylight-runtime-checks.js"],
  barrier:["建模","src/modeling/bounce-volume.js","returnVisibility","环境 → 日光传输 → 反弹光遮挡","scripts/daylight-runtime-checks.js"],
  albedo:["建模","src/modeling/day-transport.js","gatherSun","环境 → 日光传输 → 间接日照","scripts/daylight-runtime-checks.js"],
  sunAir:["建模","src/modeling/day-atmosphere.js","spectralSky","环境 → 日光传输 → 天空散射与体积云","scripts/daylight-runtime-checks.js"],
  gas:["建模","src/modeling/day-atmosphere.js","airExtinction","环境 → 日光传输 → 空气透视与散射","scripts/daylight-runtime-checks.js"],
  canopy:["建模","src/modeling/day-transport.js","transmittedGLSL","环境 → 日光传输 → 叶片透光","scripts/daylight-runtime-checks.js"],
  thermal:["建模","src/modeling/light-stage.js","solarColor","环境 → 日光色温或局部灯光 → 光色来源","scripts/daylight-runtime-checks.js"],
  climate:["建模","src/modeling/surface-climate.js","attenuateExposure","环境 → 日光传输 → 接地与风化","scripts/daylight-runtime-checks.js"],
  coverage:["建模","src/modeling/land-cover.js","cullCoverBatch","地形覆盖 → 实例批次和投影视锥","scripts/daylight-test.js"],
  coastline:["建模","src/modeling/lake-window.js","waterWindow","环境 → 日光传输 → 水面与原生地形","scripts/daylight-test.js"],
  iris:["建模","src/modeling/entrance-pupil.js","sampleEntrance","输出 → 电影 → 入瞳直径 · 成片校样定位","scripts/daylight-test.js"],
  monitor:["建模","src/ui/shot-monitor.js","frameProbe","镜头或输出 → 成片校样 · 对照与定位","scripts/terrain-runtime-test.js"],
  continuity:["建模","src/core/frame-continuity.js","frameContinuity","输出 → 上次输出 · 逐帧检查","scripts/frame-continuity-test.js"],
  bridge:["建模","electron/blend-static.py","def morton","导入模型 → Blender 静态场景","docs/TOUCH_AND_OPTICS.md"],
  accel:["建模交互","src/modeling/mesh-contact.js","function triangleTree","感应 → 作用对象 · 原始网格拾取","scripts/surface-response-test.js"],
  touch:["建模交互","src/modeling/surface-response.js","createContactField","感应 → 开启感应 → 移到网格表面","scripts/contact-runtime-test.js"],
  sourceLight:["建模","src/modeling/light-cache.js","createLightCache","感应 → 原镜头光照 → 选择 .blend 烘焙","scripts/blend-import-runtime-test.js"],
  softGrain:["建模交互","src/modeling/contact-shaders.js","uContactSoft","感应 → 光丝、颗粒与流动 → 交界柔化","scripts/contact-runtime-test.js"],
  smooth:["建模","src/modeling/weighted-normals.js","weightedGeometry","GLB → 造型 → 网格修改器","scripts/surface-response-test.js"],
  meshFinish:["建模","src/modeling/mesh-finish.js","labelMesh","GLB → 造型 → 按分件比例着色或岩层与坡面","docs/TOUCH_AND_OPTICS.md"],
  glassLayer:["建模","src/modeling/optical-surfaces.js","crystalline","GLB → 造型 → 透射与掠光","docs/TOUCH_AND_OPTICS.md"],
  mist:["建模","src/modeling/local-volumes.js","createLocalVolumes","环境 → 光影增强 → 局部体积雾","scripts/contact-runtime-test.js"],
  altitude:["建模","src/modeling/height-atmosphere.js","heightOpticalDepth","环境 → 光影增强 → 高度雾与天幕","scripts/surface-response-test.js"],
  nightSky:["建模","src/modeling/height-atmosphere.js","astral","环境 → 光影增强 → 棚拍 → 天幕渐变","docs/TOUCH_AND_OPTICS.md"],
  secondary:["建模","src/modeling/interior-optics.js","const indirect","环境 → 光影增强 → 屏幕漫反射反弹","scripts/contact-runtime-test.js"],
  displayAgx:["建模 / 布局","src/modeling/interior-optics.js","AgXToneMapping","环境 → 光影增强 → AgX 显示混合","scripts/contact-runtime-test.js"],
  probe:["建模","src/modeling/irradiance.js","createIrradiance","环境 → 光影增强 · 环境反射","01"],
  occ:["建模","src/modeling/interior-optics.js","float horizon","环境 → 光影增强 · 接触阴影","04"],
  light:["建模","src/modeling/light-stage.js","createLightStage","环境 → 棚拍或天空 → 调整主光","05"],
  lights:["建模","src/modeling/light-stage.js","setFixtures","环境 → 局部灯光","02"],
  world:["布局","src/main.js","pmremGenerator.fromEquirectangular","布局 → 环境 → 拖入 HDR 或 EXR","scripts/file-drop-runtime-test.js"],
  sky:["建模","src/modeling/shore.js","skyFragment","环境 → 天空、雾霭与太阳方向","01"],
  shadow:["建模","src/modeling/light-stage.js","fitShadow","环境 → 光影增强 · 主光方向","01"],
  soft:["建模","src/modeling/penumbra.js","studioSun","环境 → 光影增强 · 主光半径","04"],
  gobo:["建模","src/modeling/light-stage.js","lamp.map=graphicMap","环境 → 投影灯 · 投影图案","02"],
  pbr:["建模","src/modeling/surfaces.js","finishSurface","部件 → 表面；造型 → 材质细节","05"],
  grade:["建模","src/modeling/interior-optics.js","vec3 develop","环境 → 光影增强 · 同帧试光","01"],
  bake:["建模","src/modeling/bake-surfaces.js","createMaterialBake","输出 → 导出可见部件 GLB","07"],
  planar:["建模","src/modeling/water-patch.js","createWaterMirrors","物理 → 水面 · 反射；造型 → 湿润","01"],
  optics:["建模","src/modeling/water-optics.js","lightThroughWater","物理 → 水面 · 折射扰动与透射深度","01"],
  gpu:["建模","src/modeling/viewport.js","createModelViewport","建模 → 视口与输出","scripts/modeling-runtime-test.js"],
  film:["建模","src/modeling/interior-optics.js","vec3 lens","环境 → 光影增强 · 景深与焦距","03"],
  brdf:["渲染底层","node_modules/three/src/renderers/shaders/ShaderChunk/lights_physical_pars_fragment.glsl.js","BRDF_GGX","Three.js 标准物理材质，不是独立开关","05"],
  pattern:["建模","src/modeling/material-patterns.js","applyPattern","造型 → 纹理、尺寸与粗糙度","01"],
  gltf:["导入素材","node_modules/three/examples/jsm/loaders/GLTFLoader.js","GLTFLoader","建模 → 部件 → 导入自包含 GLB","scripts/shot-director-runtime-test.js"],
  waves:["建模","src/modeling/surface-field.js","surfaceField","物理 → 水面 · 入水事件","01"],
  flex:["建模","src/modeling/flexible-mesh.js","buildFlexible","物理 → 布面 · 表面细分","03"],
  silk:["建模","src/modeling/surfaces.js","sheenRoughness","选布面 → 部件 → 表面 → 丝缎","03"],
  grove:["建模","src/modeling/foliage.js","growCanopy","部件 → 枝叶植株；造型 → 散布","01"],
  print:["建模","src/modeling/graphic-map.js","projectGraphic","盒体或拉伸件 → 造型 → 文字 / 彩色 SVG","02"],
  inst:["建模","src/modeling/scene-instances.js","buildDesign","造型 → 阵列与组件","05"],
  particles:["粒子","src/main.js","vSpriteAngle","布局 → 粒子；图谱 → 粒子渲染","scripts/smoke-test.js"],
  bevel:["建模","src/modeling/bevel-solid.js","beveledSolid","造型 → 拉伸 → 倒角","07"],
  profile:["建模","src/ui/profile-editor.js","openProfileEditor","造型 → 扫掠 → 空间路径","scripts/forge-editor-test.js"],
  kit:["建模","src/core/assembly-kit.js","resolveAssembly","造型 → 工程组件库","05"],
  frustum:["渲染底层","node_modules/three/src/renderers/WebGLRenderer.js","frustumCulled","普通网格的引擎绘制筛选","scripts/modeling-runtime-test.js"],
  visibility:["建模","src/modeling/visibility-check.js","createVisibilityCheck","镜头批处理 → 六帧可见比例","01"],
  shafts:["建模","src/modeling/interior-optics.js","float skyPath","环境 → 光影增强 · 空气散射","01"],
  spawn:["粒子","src/core/free-particle-source.js","createFreeParticleGeometry","新建纯粒子场景 → 发射","scripts/free-particles-workspace-test.js"],
  wind:["建模","src/modeling/constraints.js","aerodynamicForces","物理 → 布面 · 风和阵风","03"],
  sea:["建模","src/modeling/shore.js","lakeFragment","环境 → 湖面或海面","scripts/modeling-runtime-test.js"],
  spray:["建模","src/modeling/water-patch.js","makeCrown","球形碰撞 → 入水 · 检查 F114–130","01"],
  scatter:["建模","src/modeling/scene-instances.js","outerTransforms","造型 → 散布","01"],
  agx:["布局","src/main.js","THREE.AgXToneMapping","布局中的显示变换","scripts/smoke-test.js"],
  bloom:["建模","src/modeling/interior-optics.js","glarePass","环境 → 光影增强 · 高光扩散","01"],
  glare:["建模","src/modeling/interior-optics.js","vec3 diffraction","环境 → 光影增强 · 镜头星芒","01"],
  lens:["布局","src/main.js","cameraApertureBlades","布局 → 相机 → 景深与散景","scripts/smoke-test.js"],
  shutter:["建模","src/core/modeling-recipe.js","shutterSamples","输出 → 电影模式","scripts/daylight-test.js"],
  camera:["建模","src/core/shot-composition.js","composeShot","镜头 → 自动取景与关键帧","scripts/shot-editor-test.js"],
  quality:["布局","src/main.js","normalizeQualityMode","布局 → 预览画质","scripts/electron-smoke-test.js"],
  actor:["建模","src/modeling/glb-actor.js","buildAsset","部件 → 导入模型；运动 → 动作片段","scripts/shot-director-runtime-test.js"],
  rebind:["动画","src/modeling/retarget.js","motionReader","选择角色 → 运动 → 借用动作 · 骨骼重映射","scripts/rig-edit-test.js"],
  poseLayer:["动画","src/ui/pose-edit.js","createPoseEditor","运动 → 拖动改姿势","scripts/rig-edit-test.js"],
  feet:["动画","src/modeling/rig-ground.js","footSupport","运动 → 脚底贴地","scripts/rig-edit-test.js"],
  mmd:["建模","src/modeling/mmd-actor.js","loadMotionActor","导入 PMX / VMD → 运动 → 角色动画","scripts/motion-runtime-test.js"],
  ik:["建模","src/modeling/mmd-pose.js","createPoseSolver","PMX → 运动 → 动作片段","scripts/motion-test.js"],
  temporal:["建模","src/modeling/live-resolve.js","createLiveResolve","输出 → 播放预览 → 自动；大场景成片镜头","scripts/profile-playback.js"],
  budget:["建模","src/core/preview-budget.js","previewBudget","输出 → 播放预览","scripts/profile-playback.js"],
  gait:["建模","src/core/walk-cycle.js","walkPose","部件 → 行人；运动 → 单件动作检查","scripts/shot-editor-test.js"],
  dynamics:["建模","src/modeling/dynamics.js","createDynamics","物理 → 固定点、牵引与接触","04"],
  feedback:["粒子","src/core/gpu-particle-feedback.js","GpuParticleFeedbackManager","图谱 → 粒子反馈","scripts/gpu-flock-runtime-test.js"],
  graph:["粒子","src/core/operator-runtime.js","OperatorGraphRuntime","图谱 → 执行预览","scripts/operator-runtime-test.js"],
  fluid:["粒子","src/core/gpu-fluid-grid.js","createFluidGrid","粒子 → 三维流体","scripts/gpu-fluid-runtime-test.js"],
  smoke:["粒子","src/core/particle-convection.js","CONVECTION_GLSL","新建纯粒子场景 → 一缕青烟","scripts/free-particles-workspace-test.js"],
  tears:["建模","src/modeling/constraints.js","detectTears","物理 → 布面 · 撕裂阈值","scripts/dynamics-test.js"],
  free:["建模","src/modeling/immersed-sphere.js","releasedSphere","球体 → 物理 → 入水响应","01"],
  volume:["建模","src/modeling/constraints.js","projectVolume","物理 → 弹性体 · 体积比","04"],
  motion:["建模","src/core/scene-motion.js","actorAt","运动 → 路径；镜头 → 运镜","01"],
  game:["工作区","src/core/studio-transport.js","sceneTimeline","编辑器播放控制","scripts/studio-workflow-test.js"],
  audio:["实拍合成","src/ui/live-composite-workspace.js","plateAudio","实拍合成 → 保留底片声音","scripts/composite-audio-test.js"],
  links:["建模","src/core/scene-links.js","objectLinks","部件 → 引用关系","scripts/large-scene-test.js"],
  metric:["建模","src/ui/modeling-workspace.js","frameMs","视口与导出计时","scripts/large-scene-test.js"],
  resources:["粒子","src/core/operator-resource-pool.js","OperatorResourcePool","图谱 → 资源池","scripts/operator-resource-pool-test.js"]
};

// State + checkpoint | acceptance label | behavior or limitation | aliases.
const reviews=[
  ["LT","光源与间接照明",[
    "P albedo|全局间接照明|日光传输按静态几何估算半球可见性和一次反射日照；另有屏幕内漫反射。没有递归或完整路径追踪。|gi global illumination rsm",
    "P secondary|动态物体参与间接光|可见物体的本帧颜色和深度参与反弹；离屏动态物体不参与，静态探针仍排除运动体。|gi realtime",
    "P sourceLight|预烘焙场景光|本机 Cycles 可为固定镜头烘焙前后两层辐亮度与深度。几何照常参与感应；换机位回到实时材质。不是全场景光照贴图。|gi bake cycles blender 原镜头光照",
    "N bake|烘焙光照纹理|金属度和粗糙度图不含光照；没有展开第二套光照 UV 并烘焙的流程。|lightmap",
    "P lattice|空间采光探针|有单点反射环境与多点日照漫反射光网，局部灯具和室内多次反弹不进光网。|light probe",
    "V lattice|三维辐照度网格|三维光网缓存静态几何反弹的日光通量和方向矩，按位置三线性插值，再用接收法线计算一次漫反射。|irradiance 反弹光采样",
    "N probe|动态漫反射探针阵列|无逐探针射线更新、可见性距离和空间插值。|ddgi gi",
    "P lattice|辐亮度场缓存|缓存一次间接日照的三色入射能量和方向矩，不存任意方向的完整辐亮度分布。|radiance cache",
    "N probe|表面采样点传光|没有在物体表面部署辐射样点交换能量。|surfel gi",
    "P barrier|体素间接照明|从天光深度重建静态体素遮挡，按格追查反弹路径，光网缓存一次间接日照。不是体素锥追踪或多次传播。|vxgi voxel gi",
    "P secondary|屏幕内的反弹光|从当前颜色和深度按接收法线、半径与遮挡采集一次漫反射近似，不含离屏与多次反弹。|ssgi gi",
    "N probe|混合追踪间接光|没有屏幕追踪与场景追踪之间的补偿链路。|lumen gi",
    "N probe|多次漫反射反弹|场景捕获一次，没有递归迭代多次反弹。|multi bounce gi",
    "P barrier|周边色彩反染|静态受光面的颜色按距离、方向和体素阻隔参与一次漫反射估算。薄结构与不可见内壁有误差。|color bleeding",
    "V light|天空环境补光|半球灯和场景环境贴图参与表面着色，可对比天空与室内亮度。|sky light",
    "V dome|遮蔽天光|在天光范围内按 4–24 个静态场景深度方向估计上半球可见度，受方向数和网格分辨率限制。|sky occlusion",
    "V dome|偏折环境法线|可见方向的一阶矩引导漫反射环境取样。未改变直射光、镜面或网格法线。|bent normal",
    "N probe|球谐照明场|没有可布置、插值和编辑的球谐光场。|sh harmonic",
    "V probe|环境图像参与照明|场景立方体捕获和棚拍环境参与金属与粗糙面的反射。|ibl",
    "C world|导入高动态环境|布局可拖入 HDR 或 EXR，预过滤后用作环境；不是建模页的贴图入口。|hdri hdr exr",
    "V sunAir|太阳与天空联动|日光传输共用主光方向、光强和色温；天色与云内遮光同时响应。|sun sky",
    "V light|方向光|改变 sunX、sunY，比较阴影方向和水上光带。|directional",
    "V lights|点光、聚光与矩形面光|工程可加 8 盏局部灯，聚光最多 2 盏。未开放任意形状面积灯。|point spot area rect",
    "C lights|矩形面光积分|矩形灯接入 Three.js 的 LTC 着色库，不是面光路径追踪。|ltc",
    "N lights|真实灯具配光文件|局部灯无配光文件字段。|ies",
    "V gobo|图案投影灯|同一份矢量图可印在实体上，也可以交给聚光灯投到地面。|gobo cookie",
    "P secondary|自发光材料照亮环境|亮面可参与当前画面的一次漫反射近似；不会作为实际光源投影。|emission emissive",
    "D lights|可见灯具与光源对应|分别建立灯罩和光源，让高光能找到画面里的来源。|practical",
    "D light|有动机的布光|光从窗、天井还是台灯来是镜头设计决定的。|motivation",
    "V light|棚拍三点布光|主光、补光、轮廓光独立调强度，保留物体和机位。|three point",
    "V light|轮廓光|棚拍的 rimPower 控制背侧勾边。|rim",
    "P light|反光板与填充|有填充强度和面光；反光板本身不会自动解出准确反弹量。|fill bounce",
    "N lights|引导室内采光的窗口|窗旁面光是人为补光，不是采样门户。|portal",
    "N lights|按视锥簇分灯|固定灯具数量，不建立各可见簇的灯表。|clustered deferred",
    "N lights|按屏幕分块筛灯|没有每像素块的灯剔除阶段。|tiled",
    "N lights|海量光源抽样|局部灯按受限灯表直接求值。|many lights",
    "N lights|光样本蓄水池重用|无每像素时空光样本复用。|restir",
    "N lights|大规模随机光照|没有随机灯抽样与对应的降噪组合。|megalights",
    "P shadow|漏光控制|偏置和深度测试改善直接光穿透；单探针仍可能跨墙串光。|leak",
    "N lights|标定照度和光通量|界面为相对强度，没做完整的光度单位标定。|lux lm cd 光度 candela",
    "V thermal|逐光源开尔文色温|单灯 1500–12000 K，可恢复自定颜色；主日光 2200–9200 K。三波段近似，不含真实光谱标定。|kelvin",
    "P sunAir|日照时段变化|可动画方位、仰角、天幕与色温，未从时间、经纬度拟合日轨。|day night"
  ]],
  ["SH","阴影与遮挡",[
    "V shadow|光源深度阴影|方向光与聚光使用深度贴图，增强模式提高主光阴影图分辨率。|shadow map",
    "P soft|分级联阴影|实时主阴影随镜头移动，外部转入场景固定的静态远影。不是沿相机深度进行多级分割的完整 CSM。|csm cascade",
    "P soft|级联边界过渡|主投影边缘向静态远影平滑过渡；动态投影仍受主阴影范围限制。|cascade",
    "N shadow|分页阴影纹理|没有按可见需求调入阴影页。|virtual shadow",
    "V shadow|深度比较软阴影|标准管线使用 PCF 软过滤，光源半径为零时也能回到固定过滤。|pcf",
    "V soft|随距离变化的半影|先找遮挡深度，再按间距扩大过滤盘；调整主光半径可见近硬远软。|pcss",
    "P occ|贴地接触暗部|靠主光阴影和邻域深度压暗接缝，没有独立短程光线追踪。|contact",
    "N occ|屏幕空间直接阴影|读屏幕深度做遮挡，不沿光线方向逐像素追踪直接阴影。|screen shadow",
    "N shadow|距离场投影|没有物体有符号距离场的阴影步进。|sdf",
    "N shadow|胶囊体投影|角色的阴影来自网格，不用胶囊近似。|capsule",
    "N shadow|光追阴影|软边来自深度过滤，并没有射线求交。|rt shadow",
    "V cloudField|云层投到地面|在远影范围内沿日光穿过真实三维云场与局部雾体。与地表、空气和水面共用透射率；另保留独立手动云影。|cloud shadow",
    "C soft|阴影深度及斜率偏置|光源法线偏置配合接收平面的深度斜率补偿。|bias",
    "V occ|局部环境遮蔽|建模光影增强的接触阴影控制近邻表面的压暗。|ao",
    "V occ|屏幕空间环境遮蔽|读深度、重建邻域位置并做边缘感知混合；与上项是同一实现。|ssao ao",
    "N occ|专用地平线遮蔽增强算法|现有采样卷积没有实现该专用算法。|hbao+ hbao",
    "N occ|切片地平线积分|不逐方向积分天空可见弧。|gtao",
    "N occ|射线追踪环境遮蔽|没有发射遮蔽射线。|rtao",
    "N occ|场景距离场环境遮蔽|没有全局距离体。|dfao",
    "A gltf|预存环境遮蔽纹理|GLB 可自带遮蔽通道；软件没有把场景遮挡烘到新 UV 的工具。|ao map",
    "P pbr|遮蔽镜面反射|有导入材质的遮蔽响应和画面接触压暗；无独立反射可见性求解。|specular ao",
    "N pbr|微表面阴影遮蔽|凹凸着色改变法线，并非用微观几何计算光源可见性。|micro shadow",
    "N occ|地平线遮挡|当前按邻域向量累积，不追踪方位最大遮挡角。|hbao"
  ]],
  ["RF","反射与高光",[
    "N planar|屏幕空间反射步进|水面用镜像相机重绘，没有从主画面沿反射线找命中点。|ssr",
    "N planar|分层深度加速反射|没有分级深度金字塔搜索。|hi-z ssr",
    "V probe|环境反射探针|房间内可指定一个 probe 位置与 reflectionGain。|reflection probe",
    "V probe|场景反射捕获|静态场景变化会重新抓取，动态物体不进入静态捕获。|capture",
    "N probe|盒投影视差校正|单点立方体贴图未按房间边界校正视差。|parallax cubemap",
    "V planar|平面镜像|水平水面与湿面使用镜像视角；湿面共享代表性高度。|planar",
    "N planar|光追反射|镜像相机不等于任意曲面射线追踪。|rt reflection",
    "N planar|屏幕反射加离屏光追回退|无屏幕追踪与光追回退切换。|hybrid ssr",
    "N planar|随机采样屏幕反射|水波扰动的是镜像坐标，不是随机屏幕空间反射。|stochastic ssr",
    "V pbr|粗糙光泽反射|金属、釉面用粗糙度调节环境高光，湿面另做反射模糊。|glossy",
    "V optics|掠射角反射增强|水面随视角调整反射与透射的比例。|fresnel",
    "V pbr|表面镜面高光|按法线、视角和粗糙度得到高光。|specular",
    "C brdf|法线变化引起的高光闪烁抑制|标准材料按法线导数扩大几何粗糙度；不覆盖自写水面所有闪烁。|specular aa"
  ]],
  ["RT","光线追踪与重建",[
    "N gpu|专用硬件射线追踪|当前建模走 WebGL 光栅管线；显卡支持和软件调用是两件事。|rtx dxr hardware ray tracing",
    "N gpu|着色器内射线查询|未调用专用查询接口。|ray query queries inline",
    "P accel|场景求交加速树|局部消散在 CPU 侧构建网格层次包围盒，查询鼠标命中；不用于路径追踪。|bvh",
    "P accel|实例与网格两层追踪结构|交互拾取有世界实例和局部三角面两级树，同源实例共享底层；不调用 GPU 追踪接口。|tlas blas",
    "N probe|射线间接光|环境采集不是追踪间接光。|rtgi",
    "N planar|射线镜面求交|与反射区光追项同属未实现能力。|rt reflection",
    "N shadow|射线遮光测试|方向光只用深度图。|rt shadows",
    "N optics|射线半透明|玻璃与水面都未追踪多层透明路径。|rt translucent",
    "N optics|追踪焦散路径|水底光纹由程序产生，不是追踪聚焦光线的能量。|rt caustic",
    "N gpu|路径积分渲染|电影模式是多次光栅采样，并非路径追踪。|path tracing pt",
    "N film|蒙特卡洛噪声重建|景深、高光模糊及遮蔽滤波都不是光追降噪器。|denoise",
    "N film|时空方差滤波|没有历史方差与运动矢量重投影。|svgf",
    "N film|专用实时光追降噪|未接该类去噪运行库。|nrd",
    "P brdf|重要性采样|环境预过滤有定向分布采样，没有通用光路采样器。|importance",
    "N film|蓝噪声采样序列|使用确定性抖动和哈希；没有验证的蓝噪声序列。|blue noise"
  ]],
  ["MT","表面与材质",[
    "V pbr|物理表面着色|标准与物理材质参与反射、粗糙高光与直射光着色。|pbr",
    "V pattern|金属度和粗糙度|在造型页独立设置；可烘为 GLB 的合并贴图。|metal rough",
    "V pattern|基础色|物体颜色、组件染色及分色材料共同决定色彩。|base color albedo",
    "A gltf|法线贴图|建模导入的 GLB 可有法线纹理；图案凹凸不是通用法线贴图编辑器。|normal map",
    "N pattern|附加微法线层|材质有程序微凹凸，但没有第二张用户法线图的混合通道。|detail normal",
    "V bake|粗糙度贴图|釉面、湿润、接缝的粗糙度变化可烘进 GLB，导回可读。|roughness map",
    "P pattern|高度纹理|程序计算局部起伏再改法线，未开放任意外部高度图。|height map",
    "N pattern|视差遮挡贴图|表面起伏不沿视线搜索高度层。|pom",
    "P waves|顶点位移|水面按网格位移，布面按求解结果变形；不是通用贴图置换修改器。|displacement",
    "P flex|几何细分|曲面、轮廓和布面有生成细分；不是 GPU 自适应细分着色阶段。|tessellation",
    "N pattern|微小几何置换|材质纹路不在轮廓上生成对应微三角面。|micro displacement",
    "P pattern|三向投射|按主法线择一投影，不对三个坐标面做平滑权重混合。|triplanar",
    "P pattern|材质叠层|可组合基色、磨损、湿润与图案，没有任意堆栈编辑器。|layers",
    "P pattern|材质间混合|内置配方混合辅色、缝隙及表面响应，未开放任意两套材质混合。|blend",
    "P pbr|顶点色混合|读取网格顶点色并乘以实例颜色；不等于顶点画笔刷材质权重。|vertex color",
    "P terrain|按地形高度混合材质|原生高程面按坡度、凹部、雪线与路径混合岩土和积雪，非任意材质堆栈。|height blend",
    "A gltf|透明涂层|GLB 加载器识别 clearcoat 扩展；内置釉面不算清漆层编辑。|clearcoat",
    "A gltf|各向异性高光|有 GLB 扩展读取路径；拉丝颜色图不等于方向性高光模型。|anisotropy",
    "V silk|布料绒光|丝缎和织物使用物理材质的绒光参数，落布工程可查。|sheen",
    "A gltf|薄膜彩虹色|仅在带相应材质扩展的 GLB 中有读取路径。|iridescence",
    "N pbr|次表面散射|布料绒光、玻璃透明度不能模拟皮下扩散。|sss",
    "N film|屏幕空间皮下散射|后期没有材质分区和受控散射核。|sssss",
    "P glassLayer|半透明|透明边界结合掠射高光、透射与反射环境；不是任意着色节点或多层折射求解。|translucent",
    "V wild|双面叶片|双面枝叶及投影，近景用折叶和叶脉遮罩；小枝采用覆盖率保持的渐远遮罩。|two sided",
    "P optics|透射|水面有折射与透射，普通玻璃为近似；外来 GLB 可保留透射扩展。|transmission",
    "C brdf|微表面多次散射补偿|引擎的标准物理着色有能量补偿，不是场景多次反弹。|multiscattering",
    "C brdf|微表面高光分布|标准材料使用 GGX 反射项；不是另一个可选渲染器。|ggx brdf",
    "V pattern|近看细节|木纹、釉砖缝、拉丝、细石与织物细节在表面坐标产生。|detail",
    "N bake|贴图图集制作|导出多个独立纹理，未做多物件 UV 图集打包。|atlas",
    "N pattern|条带装饰图集|装饰条用实体或分色构成，没有条带图集定位工具。|trim sheet",
    "V bake|可平铺贴图|程序表面按物理尺度重复，导出保留纹理寻址与 UV。|tileable",
    "P pattern|打破机械平铺|瓷砖色差、木板接缝和噪声扰动可减弱重复，不是随机贴图块投掷。|anti tile",
    "P pattern|随机材质取样|有位置种子和噪声变化，不是多样本随机贴图重构。|stochastic",
    "V print|印花与文字|在盒体或拉伸实体上绑定彩色 SVG、字样和图案。|decal svg",
    "N print|延迟管线贴花|没有向几何缓冲写入的延迟贴花通道。|deferred decal",
    "N print|贴合任意曲面的独立贴花网格|投到已有物件的 UV，不生成贴合目标三角面的新贴片。|mesh decal",
    "P meshFinish|边沿磨损|修改器结合边角权重、噪声和边缘色，近似表现材质磨亮。|wear",
    "P climate|风化|用地形、上方遮挡和材质生成返潮与雨蚀。是静态老化响应，不累计实际年代与降雨量。|weathering",
    "C pattern|污渍遮罩|程序噪声参与脏污、粗糙度与湿润分布。|grime dirt",
    "P smooth|曲率贴图|邻面折角形成局部弯曲权重，网格使用顶点属性；未烘焙独立曲率纹理。|curvature",
    "P planar|潮湿和积水|有湿度、破碎反光和代表性湿面；没有降雨汇集及排水模拟。|wet puddle",
    "P terrain|积雪|雪线、坡度、背风与凹部汇积影响静态沉积覆盖；未模拟降雪和融化。|snow",
    "P climate|苔藓生长分层|原生表面可按地形、檐下遮蔽和湿度分布苔衣。不是生长、扩散或生态仿真。|moss",
    "V pattern|程序化材质|改间距、轴向、粗糙度、拼缝或分色段数即可重算表面。|procedural"
  ]],
  ["GE","几何与规模",[
    "N inst|按距离切换模型精度|对象可设固定细分，运行时不自动换近中远网格。|lod",
    "N inst|远处合并层级模型|组件层次不是分层代理几何。|hlod",
    "N inst|按视图调入虚拟几何|没有微几何页、误差树或按屏幕精度选簇。|nanite",
    "P bridge|小网格簇剔除|静态读入按空间排序分簇，再按簇执行视锥剔除。不是硬件网格着色器。|meshlet",
    "P gpu|由 GPU 决定绘制工作|粒子模拟在 GPU，建模对象的组织与提交仍在 CPU。|gpu driven",
    "N gpu|间接绘制命令|没有由 GPU 生成绘制参数的通用路径。|indirect",
    "V inst|实例化绘制|阵列共享几何；地表覆盖在 GLB 中保留 EXT_mesh_gpu_instancing，普通静态阵列共享网格和变换节点。|instancing",
    "P coverage|层级实例|组件内外阵列可组合，覆盖物按空间分桶和包围盒剔除；不是任意网格的层级代理树。|hism",
    "N grove|远景替身图|植株为真实网格，不会自动烘成多角度替身。|impostor",
    "N grove|八面体方向替身|未烘焙或选取多视角图集。|octahedral",
    "P particles|朝相机的面片|粒子能用屏幕朝向的点精灵；普通物件没有自动广告牌切换。|billboard",
    "P bake|减面|导出会合并重复顶点，但不会按误差目标减少三角形数量。|decimation",
    "V bevel|倒角与切边|带孔拉伸和盒体支持圆角，过窄部位限制有效半径。|bevel chamfer",
    "V smooth|加权顶点法线修改器|静态 GLB 按边邻接、折角和面面积重算法线，保留原始拓扑和 UV 边界。|weighted normal",
    "P smooth|法线平滑组|可按邻面折角划分平滑扇区，没有逐面指定任意组的编辑工具。|smooth groups",
    "D profile|外轮廓的辨识度|用截面和线框核对剪影，节点数量本身不能保证造型质量。|silhouette",
    "V kit|混合拼装部件|可混合原生形体、组件与导入模型；打包组件时成员限静态造型。|kitbash",
    "V kit|可反复使用的构件|组件包可在新工程插入。泳馆和星仪展厅复用同一批拱窗。|modular pmskit",
    "V coverage|视锥剔除|先按包围球检查，密集覆盖物再按带风动余量的包围盒筛选，镜像相机与阴影单独判断。|frustum",
    "P coastline|遮挡剔除加速|水面镜像用高程极值层级排除被整块地形挡住的视束；不是全场景网格的 GPU 遮挡查询。|occlusion culling",
    "N visibility|深度金字塔剔除|地形高程极值只用于水面视窗，没有通用的相机深度金字塔。|hiz hi-z",
    "N frustum|按物件距离停绘|相机远裁面不等于每类物件可设距离预算。|distance cull",
    "N inst|按需调入三维资产|工程读写分块与世界随镜头流送不同。|streaming",
    "N bake|虚拟纹理分页|没有按需驻留贴图页。|vt",
    "N bake|运行中更新虚拟纹理页|程序材质直接着色，未写入分页缓存。|rvt",
    "C bake|多级缩小纹理|导出纹理采用多级过滤；不表示所有离屏缓冲都有 mip 链。|mipmap",
    "N bake|纹理流送|没有根据驻留预算按需载入精度层。|texture streaming"
  ]],
  ["SK","天空与空气",[
    "P sunAir|天空大气|沿视线分层积分三色波段与气溶胶单散射；没有多重散射和全光谱传输。|atmosphere",
    "V sunAir|分子散射|球壳高度、密度衰减和三通道散射系数参与瑞利相函数积分；仅单次散射。|rayleigh",
    "P sunAir|气溶胶散射|浑浊度控制气溶胶消光，用 HG 前向散射瓣近似，并非完整米氏理论。|mie",
    "V gas|空气透视|相机到最近表面按高度、距离与天空受光积分，沿途读取场景遮挡并叠加局部雾体。|aerial",
    "V altitude|贴地高度雾|根据视线两端的世界高度和距离积分消光，可用空间扰动改变低空雾层。|height fog",
    "V altitude|指数高度雾|在深度可见范围内积分指数密度，水平视线使用连续极限。|exponential fog",
    "V mist|体积雾|局部雾体按相机光线积分密度，读取场景深度、主光和最强聚光灯的阴影。|volumetric fog 烟雾",
    "N shafts|相机视锥体素雾|未维护三维视锥体素光照缓存。|froxel",
    "V shafts|穿过遮挡的光束|主光阴影与相机深度共同决定空气亮度，可通过天窗和树冠检查。|god rays shafts",
    "V shafts|云隙光般的条束|与上一项共用实现，实际可用窗框或树木遮挡主光；不是云体求解。|crepuscular",
    "V sunAir|三维体积云|天空云层按三维密度步进并向光源求透射，支持云底、厚度、消光、云缘和漂移。独立局部雾体有云丝细节；不做气象预测。|volumetric cloud 云海 云丝 体积云 云雾",
    "V cloudField|地面随云明暗变化|随时间和风向更新同一光空间遮光场，静止载体复用缓存。局部雾按光线分六个自适应深度段。|cloud shadow",
    "C sky|包围式天幕|大球背面绘制天空，可随镜头转向。|sky dome",
    "P nightSky|夜空与星野|棚拍模式下有基于视线的渐变天空和星点，没有按日期定位的真实星图。|stars night",
    "P nightSky|月光|可以指定月盘方向、角尺寸及光晕；主光需另外调整，没有天体联动。|moon",
    "N sky|天气联动|能单独调云、雾、风，但没有一致的天气状态机。|weather",
    "P spawn|降雨和飘雪效果|可用通用发射器模拟下落，未做专用降水、积累和地面反应。|rain snow",
    "P wind|风场|布料有风向和阵风，天空与湖面另有风速，不共享全场三维风场。|wind",
    "P sky|尘埃与雾霭|可调远景雾霭及独立漂浮粒子，不是共同参与照明的尘埃体积。|dust haze",
    "N film|热气扭曲|没有受温度或热源控制的折射屏幕场。|heat"
  ]],
  ["WA","水面与水下",[
    "N sea|频谱海洋|湖面由多尺度程序波叠加，无频谱变换海洋解算。|fft ocean",
    "N sea|摆线型涌浪|当前湖面着色与池面高度场不含独立的摆线波位移。|gerstner",
    "P optics|池底焦散|能调动态亮纹，纹理由程序生成，不是通过几何折射聚能算出。|caustics",
    "P optics|水下雾化|有按透射路径的颜色吸收；没有相机潜入水中的体积后期。|underwater",
    "V optics|水面折射|使用水下颜色和深度缓冲，按视线重投影到实际池底。|refraction",
    "P spray|白沫|入水有短暂水冠与液滴，湖面有波峰高光；没有随流输运和消散的泡沫层。|foam",
    "N sea|浅滩冲浪|没有沿岸破浪、回流与湿沙交界。|shore",
    "N waves|可画流向贴图|可设置波速和冲击位置，不能导入二维水流方向图。|flow map",
    "V optics|按水深显色|透射距离控制颜色衰减，需要水线与真实底面深度配合。|depth water",
    "V planar|水面倒影|实时镜像场景，并用表面扰动改变取样位置。|water reflection",
    "V planar|湿地表反射|材质 wet 可使水平面局部变湿；不模拟自动积水。|wet",
    "V waves|涟漪扩散|部件入水或手动事件激起网格波动，可以任意跳帧重放。|ripples"
  ]],
  ["VG","植被与自然",[
    "V wild|随风摆动的树冠|地形针叶、阔叶和 EZ-Tree 分枝按世界风速、每层风响应和顶点高度摆动。独立的旧植株部件保持静态。|foliage wind EZ-Tree",
    "V wild|顶点风位移|地形条叶、花序及树枝顶点与投影使用同一随时间变化的位移，非流体求解。|vertex wind",
    "N grove|枝条轴心编码|没有用纹理存储枝条层级轴心的导入和执行工具。|pivot painter",
    "V wild|成片草叶|条叶、弧叶草甸、花序与分枝穗在实际网格上分布，同一层可分区分配数量和比例、避让路径与设置风向。|grass meadow",
    "N grove|踩踏草地|不响应脚部或交互体弯折。|grass interaction",
    "N grove|远景树替身|枝叶仍是实体几何，未自动切换图像替身。|tree impostor",
    "P canopy|叶片透光|日光方向与观察角形成反向透射瓣，并非按叶厚和内部光路计算吸收。|foliage translucent",
    "V canopy|叶片背照|背光方向改变时亮度和叶色按入射方向、观察角与几何遮光改变。|backlight",
    "N grove|透明度转采样覆盖|近景阔叶有实体轮廓，远景枝簇做阈值测试，没有启用专用透明度转采样覆盖。|a2c",
    "N inst|抖动切换模型精度|没有距离层切换，也就没有层间渐隐。|dither lod",
    "V scatter|带种子的空间散布|位置范围、数量、扰动、尺寸、颜色和最小间距可配置并复现。|scatter",
    "P wild|按生态区自动选种|按标高、坡度和局部范围筛选用户指定的植被，不建模湿度和种群竞争。|biome",
    "V wild|地表覆盖层|原生地形支持多层贴地覆盖、禁入区、种子重放、实落数量和筛选原因；并非任意导入网格。|ground cover",
    "V wild|石块与碎片散布|按地形起伏贴坡散布带随机扰动的岩块，或将自建组件设置为贴地散布。|debris rocks",
    "P terrain|地形交界混合|支持地形块内岩土、积雪和路径的渐变混合，独立块边界不自动缝合。|terrain blend",
    "P sculptLand|可绘制地景层|可绘路径、雕刻高程、圈定区域并添加覆盖层，不是通用多通道材质权重绘制。|landscape"
  ]],
  ["CA","相机与后期",[
    "V gpu|高动态中间缓冲|建模在半浮点目标渲染，再转换为显示图；普通 MP4 不因此成为 HDR 母版。|hdr",
    "V grade|输出色调映射|高亮先压缩再显示，不把水面所有亮点直接截为白色。|tone map",
    "N grade|ACES 工作流|未实现这套色彩管理或变换；实际曲线另有实现。|aces",
    "C grade|电影感高光过渡|建模增强管线有自定义高光肩部，保留亮色层次。|filmic",
    "V displayAgx|AgX 显示变换|布局和建模均可使用 Three.js AgX 变换；不等于加载源文件全部色彩管理配置。|agx",
    "V grade|基础调色|曝光、反差、冷暖和饱和度可参数化比较。|grading",
    "N grade|导入调色查找表|没有让用户加载三维颜色查找表的入口。|lut",
    "N grade|自动曝光适应|检查图会统计亮度，但不会据此逐帧自动调整曝光。|auto exposure",
    "N grade|曝光值标定|曝光滑块不是经光圈、快门和感光度换算的曝光值。|ev100",
    "N grade|局部曝光补偿|全画面压高光不等于分区域调节明暗。|local exposure",
    "V bloom|高亮扩散|建模增强管线提取高亮并合成多尺度模糊；可调 bloom。|bloom",
    "P glare|镜头眩光|可见太阳星芒和扩散；没有完整的多镜片鬼影。|flare",
    "N glare|变形宽银幕横向耀斑|未实现可调水平拉伸耀斑。|anamorphic",
    "V iris|焦外虚化|电影输出可偏移入瞳并用离轴投影锁定焦平面；零入瞳使用屏幕景深。成片校样可按画面测量对焦。|dof",
    "V lens|焦外光斑|布局可设置光圈叶片、圆度和散景高光，区别于建模的景深近似。|bokeh",
    "V shutter|运动曝光拖影|电影模式按 0–360° 快门和 4–32 个时空样本重新渲染主体与镜头。|motion blur",
    "N shutter|分物件快门|没给每件物体独立的模糊强度和速度缓存。|object blur",
    "N film|镜头色散|没有按镜片模型分离红绿蓝取样位置。|chromatic",
    "V grade|暗角|边缘压暗随镜头位置变化，可调 vignette。|vignette",
    "P grade|胶片颗粒|画面有弱哈希抖动；没有独立胶片颗粒模型或颗粒尺寸调节。|grain",
    "N film|镜头桶形与枕形畸变|水面折射和全景投影不是镜头畸变校正。|lens distortion",
    "N film|画面锐化|没有独立的边缘锐化滤镜。|sharpen",
    "P iris|物理曝光相机|有入瞳、对焦距离和快门积分；未联动 ISO 或自动计算曝光。|aperture iso shutter",
    "P monitor|电影机位|可编排关键帧、对照参考图、从画幅读取地形或平面坐标与光轴深度。不是完整的实机镜头组。|cine 成片校样 画面定位",
    "P bridge|焦距与传感器|静态导入用 Blender 透视相机视框还原视场和画幅偏移，建模支持移轴与滚转。|focal sensor 移轴",
    "N camera|程序手持抖动|可手打机位变化，没有手持噪声运动模块。|camera shake",
    "P grade|白平衡|冷暖偏移是调色近似，没有按灰卡或开尔文标定白点。|white balance"
  ]],
  ["AA","抗锯齿与放大",[
    "P temporal|时域抗锯齿|日光大场景的静态布景在运镜播放时使用亚像素偏移与历史颜色。角色、交互、跳帧及离线输出不叠历史。|taa",
    "N shutter|时序超分辨率|没有跨帧细节重建与历史置信度。|tsr",
    "N gpu|NVIDIA 神经超分|未接相应运行库；NVENC 是视频编码器，不是超分。|dlss",
    "N gpu|AMD 超分|当前渲染管线未接该算法或 SDK。|fsr",
    "N gpu|Intel 超分|当前构建未接该 SDK。|xess",
    "C gpu|多重采样抗锯齿|视口和建模精细模式设多样本目标；可用样本数受图形环境限制。|msaa",
    "N film|快速边缘后处理抗锯齿|没有独立的 FXAA 通道。|fxaa",
    "N film|形态学抗锯齿|未运行边缘分型与查表混合。|smaa",
    "P temporal|上一帧重投影|大场景连续预览按镜头矩阵重投影、检查深度并限制邻域颜色；未接逐物体运动向量。|temporal reprojection",
    "V shutter|亚像素偏移|电影模式混合 4–32 个传感器位置，可调亚像素重建宽度以减轻枝叶闪动；不依赖前帧。|jitter",
    "N shutter|逐像素运动矢量|物体速度与粒子速度存在，但没有摄像机画面的速度贴图。|motion vectors",
    "P budget|动态分辨率|自动档在操作时分档减负。完整档与内存试播保留完整预览几何。无损短区间回放不写帧文件，不等于实时渲染。|dynamic resolution",
    "N shutter|生成中间帧|每帧重算，未用插帧模型生成画面。|frame generation"
  ]],
  ["AN","角色与动作",[
    "V mmd|骨骼片段播放|读取独立 GLB、桌面版 Blender 绑定角色或 PMX + VMD。可预览、倒放、烘当前姿态；不是通用绑定工具。|skeleton skeleton animation pmx vmd mmd",
    "P poseLayer|通用角色控制器|在识别出的人形四肢、头部和腰部直接拖动。不创建新骨骼，不是任意动物或机械绑定编辑器。|rig",
    "P ik|反向运动学|内置行人及 PMX 的膝关节、脚尖与受限 CCD 链。保留 VMD 开关，不给任意骨架重建约束。|ik pmx",
    "N gait|全身反解|不支持多个末端目标联合解躯干与四肢。|full body ik",
    "P feet|足部落地|人形根据鞋底蒙皮、地板和建模高程三角形修正脚底，重映射可锁定驻足。并非任意网格或动态楼梯解算。|foot ik",
    "N actor|动作数据库检索|没有基于姿态和路线找最近动作片段的系统。|motion matching",
    "P actor|动画混合|可切换片段、调整步速，内置步态有权重；未开放多片段交叉淡化。|animation blend",
    "N actor|多维动作混合空间|没有按方向和速度插值的动作网格。|blend space",
    "N actor|角色动作状态机|有片段和时间轴，没有状态条件与自动切换图。|state machine",
    "P actor|骨架根部位移|入场动画可保留或尝试去除主水平位移；不自动将根轨驱动碰撞角色。|root motion",
    "P actor|路径适配动作|可按路程采样步幅与速率，不会按目标重算全身骨骼姿势。|motion warp",
    "V gait|程序步态与动作|内置行人按行程摆腿、转脚和摆臂；不需导入步行动画。|procedural animation",
    "V poseLayer|附加姿势层|直接拖手脚等部位，按角色、片段和时间保存带渐变的局部调整。可看全身、按住定格松手续播，或勾选「边播边改」不停播地记录偏移。支持按拖动整段撤销和恢复当前帧。|additive pose 边播边改 跟播记录 调整动作 看全身",
    "N actor|布娃娃|PMX 的次级链不是全身失控物理，没有主动与布娃娃间的切换。|ragdoll",
    "P dynamics|物理驱动动作|运动件能带动布和软体，未实现骨骼跟随驱动的主动关节。|physical animation",
    "V dynamics|布料模拟|固定步长约束、布料自接触、独立牵引和可选 NeDO 辅助。|cloth xpbd nedo",
    "N actor|毛发梳理|无毛发造型、分区或梳理工具。|groom",
    "N actor|发丝级渲染|没有发丝几何模拟及专用散射。|strand",
    "A mmd|面部表演|可读 GLB 自带表情及 VMD 中与 PMX 同名的顶点、骨骼表情。无面捕、表情编辑及材质变换。|facial vmd",
    "P actor|形态目标|可读取含形态通道的网格、烘焙姿态；布局另有粒子变形，不是通用表情雕刻。|morph blendshape",
    "N actor|眼球专用着色|没有角膜、虹膜和泪线专用模型。|eye shader",
    "N actor|皮肤专用着色|普通材质能显示肤色，不具备皮肤多层散射。|skin shader",
    "V dynamics|跟随产生的次级动作|锚点移动带动布料。PMX 还可由后台刚体链缓存驱动衣摆、发梢，不包含发丝级解算。|secondary motion",
    "V rebind|骨架动作重定向|借用工程动作或 VMD + 源 PMX。人形按关节方向、掌心、骨长和落脚点映射，列出未对应项。不复制源骨架。|retarget remap 骨骼重映射"
  ]],
  ["VF","特效与模拟",[
    "V particles|粒子系统|可从点、形状、路径或模型采样发射，不以 GLB 为必需输入。|particles",
    "C feedback|GPU 粒子状态推进|反馈节点使用位置和速度缓冲更新粒子，不是单纯 GPU 画点。|gpu particles",
    "P graph|图式特效编辑|有算子图、反馈与资源管理；功能范围不是 Niagara 的一比一替代。|niagara",
    "N particles|粒子帧图集|点精灵和视频平面不等于可按粒龄播放纹理序列。|flipbook",
    "P softGrain|软粒子|建模感应粒子可按实体线性深度在交界衰减；并非所有图谱发射器都接入。|soft particles",
    "P fluid|流体求解|纯粒子区有三维速度网格、平流与压力迭代；建模水面是高度场，二者都不是任意三维自由液面。|fluid navier",
    "P smoke|烟火模拟|有浮升烟雾、湍动与光丝，未实现有温度及燃料反应的统一燃烧求解。|smoke fire",
    "P touch|破坏效果|可对刚性表面局部消散并回位，另有布面撕裂，不是实体破裂或建筑坍塌。|destruction hover 局部消散",
    "N tears|实体断裂|没有自动生成断面和碎块的实体破裂算法。|fracture",
    "P free|刚体运动|球体脱轨受重力、浸没浮力和阻力，另有碰撞代理；不是多刚体接触、堆叠和关节系统。|rigid body",
    "N free|车辆动力学|没有轮胎受力、悬架和传动模型。|vehicle",
    "V volume|软体体积约束|弹性体可落地、形变、回弹。实现为有体积约束的外壳，不是任意体积有限元。|soft body",
    "P touch|飞散碎屑|按表面积采样，在接触点施加弹性牵引、旋卷与回位；不是带断面的碰撞刚体。|debris 感应",
    "V touch|接触触发效果|在刚性网格上悬停、定点或录制。风蚀持续从表面剥离，离面颗粒按各自出生位置、气流与寿命飘散；可沉积成水墨，玄底保留投影和凹处明暗。飞流保留折角和丝束。不是流体求解器。|impact splash 感应 鼠标 hover 悬停 气流 惯性 寿命 持续发射 飞流 触点 风蚀 表面化尘 白墨 水墨 dust ink wash 明暗塑形 檐影",
    "V film|屏幕后处理|深度感知遮挡、光束、景深和高光扩散均在渲染后处理。|screen fx"
  ]],
  ["GM","交互与节奏",[
    "N game|命中停顿|编辑器暂停不是游戏事件驱动的停帧。|hit stop",
    "N camera|屏幕震动|没有交互强度驱动的镜头震动。|screen shake",
    "P camera|跟随平滑|可做样条与缓动跟随，没有带速度和阻尼的实时追赶控制器。|lag smoothing",
    "P camera|镜头前瞻|可以手工移动目标点，没有根据移动预测自动前瞻的模块。|look ahead",
    "N game|离地后跳跃宽限|当前是创作工具，未集成玩家跳跃控制器。|coyote",
    "N game|动作输入预存|快捷键与时间轴不包含游戏动作缓冲队列。|input buffer",
    "N game|动作取消窗口|未提供游戏技能与取消判定机制。|cancel",
    "D game|交互反馈密度|这是协调动画、声音与交互反馈的设计目标，不能用特效数量验收。|juice",
    "N game|触觉反馈|没有手柄震动或触觉输出接口。|haptics rumble",
    "D game|操作响应性|编辑与交互要测输入响应和卡顿；并非一个可打开的画质效果。|responsive",
    "V motion|缓动曲线|机位与物件路线可选线性、平滑或专用节奏；不是任意曲线编辑器。|easing",
    "P volume|挤压与拉伸|弹性体可随接触变形，未开放面向所有对象的动画形变控制器。|squash stretch",
    "D motion|动作预备|需要事先设计重心和时序，不会从一句动作名自动生成。|anticipation",
    "D dynamics|动作延续与收势|可用布料滞后帮助表现，节奏仍需逐镜调整。|follow through"
  ]],
  ["AU","声音与空间",[
    "N audio|按场景位置播放声音|合成可保留底片音轨，PMX 可随建模镜头播放并导出 WAV 配乐，没有三维声源。|spatial audio",
    "N audio|双耳定位|不存在头部传递函数处理。|hrtf",
    "N audio|墙体阻隔声音|画面遮挡检查不计算声波路径。|occlusion audio",
    "N audio|房间混响区|几何房间不自动创建声音空间。|reverb zone",
    "N audio|卷积混响|未提供脉冲响应卷积链。|convolution",
    "N audio|全景声场编码|可输出全景图像不代表能编码方向声场。|ambisonics",
    "N audio|程序生成声音|没有可合成或驱动声波的节点。|synthesis audio",
    "N audio|自适应配乐|未实现根据镜头和状态切换音乐层。|adaptive music",
    "N audio|动态混音|保留底片音频并非多轨混音器。|mix audio",
    "N audio|脚下材质触发声音|步态接地信息不触发按材质区分的脚步声。|footstep",
    "N audio|多普勒音高变化|移动物体没有声源速度关联。|doppler",
    "N audio|环境声景|没有环境声循环、分区或叠加轨道。|ambience"
  ]],
  ["WD","场景搭建",[
    "N inst|按区域装卸场景|全部对象以工程为单位载入。|partition",
    "N inst|开放世界连续加载|没有镜头周围区块移动窗口和远景分层流送。|open world",
    "V scatter|程序生成内容|路径、排列、散布、植被和组件可由参数重建；不包含通用地貌生成图。|pcg",
    "N links|独立可切换数据层|单件显隐和引用图不是环境数据层系统。|data layers",
    "P kit|场景实例|能实例化静态组件，不能嵌入整个可播放子关卡。|level instance",
    "V sculptLand|地形雕刻|控制点阵可抬高、压低、平滑、定高。多尺度扰动后可运行确定性液滴水蚀与碎石松弛，再整地铺路。|sculpt erosion",
    "V profile|曲线路径工具|能画截面、调空间节点，用同一条曲线控制扫掠、阵列与运动。|spline sweep",
    "P drape|沿线道路|路径可着色、升降和避让。以它引导任意造型或自制组件贴坡排列；未做自动路网和交叉口。|road",
    "D kit|场景陈设|组件与散布可帮助布景，摆放仍需检查功能关系和穿插。|set dressing",
    "D kit|用环境讲故事|道具与痕迹应对应场景用途，不会自动生成叙事。|storytelling",
    "D camera|镜头构图|自动取景能框住主体，视线重心和负空间仍需人工判断。|composition",
    "D camera|引导线|泳道和屋架可以组织视线，软件不会自动判断引导是否有效。|leading lines",
    "D grade|明度主次|统计亮度不代表知道哪里应该最亮。|value hierarchy",
    "D grade|整段色彩设计|可同帧试光，镜头之间的色彩节奏需要决定。|color script",
    "D visibility|剪影可读性|能测遮挡比例，不判断人物是否自然或剪影是否易认。|silhouette",
    "D profile|尺寸参照|坐标和参数用米；仍需以门、座位或人物等对照比例。|scale",
    "D scatter|零散道具|可复用并散布部件，选择何种细节与疏密是陈设决策。|props"
  ]],
  ["PF","性能与管线",[
    "P continuity|每帧预算|记录绘制、检查和编码等待。逐帧抽查近黑、近白、静止与局部变化，未按帧率自动分配预算。|frame budget",
    "N metric|GPU 分阶段分析|JavaScript 计时、三角形与纹理数不是 GPU 时间查询或硬件剖析器。|gpu profiling",
    "V inst|合批与实例化|阵列共享几何，重复成员使用实例化绘制；不是每个副本重新造网格。|batching",
    "N gpu|异步计算队列|GPU 反馈着色器不是独立计算队列调度。|async compute",
    "C pattern|着色程序复用|不同程序材料共享同一着色程序，通过统一参数切换图案。|shader cache",
    "P spray|运行前预热|入水辅助网格用空绘制范围提前准备材质；不是全管线 PSO 缓存系统。|pso",
    "N gpu|可变速率着色|半分辨率后期不是控制硬件着色频率。|vrs",
    "P gpu|减少重复覆盖|有深度测试与部分降采样；没有针对全部透明粒子重叠的专门消减器。|overdraw",
    "N resources|按需流送显存内容|资源复用和释放不等于视距驱动的驻留系统。|memory streaming",
    "N gpu|无绑定资源访问|材质仍使用明确绑定的纹理与统一参数。|bindless",
    "P graph|渲染依赖图|粒子算子有依赖与资源生命周期；不代表建模的每个渲染阶段都由通用帧图调度。|render graph"
  ]]
];
export const capabilityGroups=reviews.map(([code,name,items])=>({code,name,count:items.length}));
export const capabilities=reviews.flatMap(([code,group,items])=>items.map((input,i)=>{
  const [mark,label,detail,aliases='']=input.split('|');
  const [state,area]=mark.split(' ');
  const [scope,file,symbol,location,evidence]=areas[area];
  const id=code+String(i+1).padStart(2,'0');
  const proof=evidence.length===2?'示范工程 '+evidence:evidence;
  return {id,code,group,label,state,status:reviewStates[state].name,detail,aliases,
    scope,file,symbol,location,proof:state==='N'?null:proof};
}));

export function capabilityTotals(rows=capabilities){
  const counts=Object.fromEntries(Object.keys(reviewStates).map(key=>[key,0]));
  for(const entry of rows)counts[entry.state]++;
  return counts;
}
function fold(value){
  return value.normalize('NFKC').toLowerCase().replace(/[()，,、]/g,' ').trim();
}
export function selectChecks(text='',category='',state=''){
  const typed=text.normalize('NFKC').trim();
  const abbr=typed.match(/^(?:([A-Z][A-Z0-9+-]{1,8})\s*\(.+\)|.+\(([A-Z][A-Z0-9+-]{1,8})\))$/);
  const keyword=abbr&&(abbr[1]||abbr[2]);
  const input=keyword&&capabilities.some(r=>r.aliases.split(' ').includes(keyword.toLowerCase()))?keyword:typed;
  const query=fold(input).replaceAll('全局光照','gi').replaceAll('全局间接光','gi')
    .replaceAll('光线追踪','光追').replaceAll('光线跟踪','光追').replaceAll('光照探针','light probe')
    .replaceAll('光照贴图','lightmap').replaceAll('运动模糊','motion blur')
    .replaceAll('反向动力学','ik').replaceAll('逆向运动学','ik')
    .replaceAll('屏幕空间反射','ssr').replaceAll('体积光','光束');
  const words=query.split(/\s+/).filter(Boolean);
  return capabilities.filter(row=>{
    if(category&&row.code!==category||state&&row.state!==state)return false;
    if(!words.length)return true;
    const tokens=fold(row.id+' '+row.aliases).split(/\s+/);
    const names=fold(row.label+' '+row.group+' '+row.scope+
      (row.code==='RT'?' 光追':'')+(row.id==='AN16'?' 布面 牵引 软布':'')+
      (row.id==='VF14'?' 水花 触水 入水':'')+(row.id==='LT01'?' 全局照明':'')+
      (row.id==='RT01'?' 硬件光追':'')+(row.id==='SH06'?' 软阴影':'')+
      (row.id==='LT41'?' 色温':'')+(row.id==='GE03'?' 虚拟几何体':'')+
      (row.id==='RF06'?' 平面反射 镜面反射 倒影':'')+(row.id==='WA03'?' 水下光斑':'')+
      (row.id==='CA21'?' 镜头畸变':'')+(row.id==='AU01'?' 空间音频':''));
    if(query===row.code.toLowerCase())return true;
    return words.every(w=>tokens.includes(w)||names.includes(w)||
      (/^[a-z0-9]+$/.test(w)&&w.length>=4&&tokens.some(t=>t.startsWith(w))));
  });
}

// Distinguish no match, partial effects, imported-only features and authored
// workflows from proven native operations. Never guess success from a tag.
export function supportReport(term=''){
  const q=String(term).trim();
  if(q.length>128)throw Error('能力关键词最多 128 个字符。');
  const rows=q==='*'?capabilities:q?selectChecks(q):[];
  return {
    version:auditVersion,query:q,total:capabilities.length,
    counts:capabilityTotals(),states:reviewStates,
    note:'按核对条目统计，含重叠项。不是独立功能数量、完成百分比或设备性能检测。',
    ...(!q?{groups:capabilityGroups,usage:'例：--support GI、--support 布料、--support WA03，* 列出全部。'}:
      {matches:rows.length,results:rows,...(!rows.length&&{message:'未匹配。请改用中文短词、缩写或条目编号；未匹配不表示支持。'})})
  };
}
