const NODE_LABELS = Object.freeze({
  'core.feedback': '反馈回路',
  'asset.model-input': '模型输入',
  'source.free-particles': '纯粒子源',
  'geometry.particle-sampler': '粒子采样',
  'simulation.dissolve': '流动消散',
  'simulation.force-field': '力场',
  'simulation.return-force': '回归 / 排斥',
  'simulation.emitter': '粒子发射器',
  'simulation.attribute': '逐粒子属性',
  'simulation.flock': '邻域群集',
  'simulation.fluid': '三维流体',
  'simulation.convection': '烟雾对流',
  'simulation.vortex': '涡旋力场',
  'simulation.sphere': '球面约束',
  'simulation.birth-life': '出生 / 生命周期',
  'simulation.attractor': '吸引器',
  'simulation.collision-plane': '平面碰撞',
  'simulation.trail': '粒子拖尾',
  'simulation.feedback-particles': '粒子反馈',
  'scene.camera': '相机',
  'render.particles': '粒子渲染',
  'post.glow': '多层深度辉光',
  'post.depth-of-field': '光圈景深',
  'output.viewport': '视口输出'
});

const CATEGORY_LABELS = Object.freeze({
  Core: '核心',
  Asset: '素材',
  Source: '粒子源',
  Geometry: '几何',
  Simulation: '模拟',
  Scene: '场景',
  Render: '渲染',
  Post: '后期',
  Output: '输出'
});

const PORT_LABELS = Object.freeze({
  input: '输入',
  output: '输出',
  geometry: '几何体',
  points: '粒子点',
  texture: '图像',
  color: '颜色',
  depth: '深度',
  camera: '相机',
  scene: '场景',
  material: '材质',
  signal: '信号',
  data: '数据',
  event: '事件'
});

const PORT_TYPE_LABELS = Object.freeze({
  any: '任意',
  geometry: '几何体',
  points: '粒子点',
  texture: '图像纹理',
  depth: '深度',
  camera: '相机',
  scene: '场景',
  material: '材质',
  signal: '数值信号',
  data: '数据',
  event: '事件'
});

const PARAM_LABELS = Object.freeze({
  aperture: '光圈值',
  attraction: '吸引力',
  blades: '光圈叶片数',
  bokehScale: '散景尺寸',
  burstCount: '爆发数量',
  centerX: '中心 X',
  centerY: '中心 Y',
  centerZ: '中心 Z',
  curl: '卷曲强度',
  damping: '阻尼',
  directionX: '方向 X',
  directionY: '方向 Y',
  directionZ: '方向 Z',
  dissolve: '消散进度',
  dissolveCoupling: '消散耦合',
  dissolveCurl: '消散卷曲',
  dissolveDirectionX: '消散方向 X',
  dissolveDirectionY: '消散方向 Y',
  dissolveDirectionZ: '消散方向 Z',
  dissolveEdgeWidth: '消散边缘宽度',
  dissolveLift: '消散上扬 / 下坠',
  dissolveMist: '雾化碎散',
  dissolveSpread: '消散扩散距离',
  dissolveTurbulence: '消散湍流',
  dofEnabled: '启用景深',
  drag: '空气阻力',
  duration: '持续时间',
  edgeBreak: '边缘撕裂',
  edgeFeather: '边缘羽化',
  emissionEnabled: '启用自发光',
  emissionIntensity: '自发光强度',
  enabled: '启用',
  emitterPolicy: '发射器组合',
  blendMode: '粒子混合',
  energyGain: '叠加亮度',
  timeSource: '模拟时钟',
  gridSize: '网格精度',
  pressureIterations: '压力迭代',
  extent: '空间倍率',
  gridOffsetY: '网格上移',
  rise: '上升速度',
  breeze: '侧风',
  sway: '摇曳',
  roll: '翻卷',
  transitionHeight: '起卷高度',
  diffusion: '扩散',
  plumeWidth: '旋涡半径',
  pulse: '脉动',
  coupling: '流体跟随',
  injection: '动量注入',
  dissipation: '流体耗散',
  buoyancy: '浮力',
  vorticity: '涡量增强',
  stirring: '搅动强度',
  eddyScale: '涡旋频率',
  microCurl: '细涡强度',
  densityGlow: '密度发光',
  colorRetention: '高光保色',
  axisX: '转轴 X',
  axisY: '转轴 Y',
  axisZ: '转轴 Z',
  spin: '旋转力',
  pull: '向心力',
  lift: '轴向力',
  side: '约束区域',
  rimWidth: '贴壁厚度比',
  style: '拖尾样式',
  strands: '光丝上限',
  offsetX: '发射偏移 X',
  offsetY: '发射偏移 Y',
  offsetZ: '发射偏移 Z',
  separation: '近距排斥',
  cohesion: '群集吸引',
  alignment: '速度对齐',
  maxForce: '群集力上限',
  source: '采样来源',
  sourceName: '上游属性名',
  target: '作用通道',
  inputMin: '输入起点',
  inputMax: '输入终点',
  outputMin: '输出起点',
  outputMax: '输出终点',
  colorLow: '起始颜色',
  colorHigh: '结束颜色',
  fade: '拖尾衰减',
  fadeIn: '淡入时间',
  fadeOut: '淡出时间',
  falloff: '衰减指数',
  filamentCurl: '流丝卷曲',
  filamentLength: '流丝长度',
  flowCharacter: '质感（丝滑 — 细碎）',
  flowDirectionPreset: '流动方向',
  flowStyle: '粒子流风格',
  focalLength: '焦距',
  focusDistance: '对焦距离',
  forceX: '作用力 X',
  forceY: '作用力 Y',
  forceZ: '作用力 Z',
  fov: '视野角度',
  friction: '摩擦力',
  glowExposure: '辉光曝光',
  glowRadius: '辉光半径',
  growth: '生长进度',
  growthFlow: '生长流动感',
  growthTurbulence: '生长湍流',
  growthWidth: '生长宽度',
  highlightGain: '高光增益',
  interval: '采样间隔',
  layers: '辉光层数',
  life: '反馈寿命',
  lifetimeMax: '最长寿命',
  lifetimeMin: '最短寿命',
  loaded: '模型已加载',
  loop: '循环发射',
  loopInterval: '循环间隔',
  maxVelocity: '最大速度',
  mode: '发射模式',
  modelVisibility: '模型显隐',
  name: '模型名称',
  noise: '噪波强度',
  noiseScale: '噪波大小',
  normalX: '平面法线 X',
  normalY: '平面法线 Y',
  normalZ: '平面法线 Z',
  offset: '平面偏移',
  opacity: '透明度',
  organicFlow: '花瓣流体',
  particleColor: '粒子颜色',
  particleCount: '粒子数量',
  particleizeProgress: '粒子化进度',
  pointSize: '粒子尺寸',
  positionSpread: '出生位置扩散',
  qualityLevel: '质量等级',
  qualityMode: '质量模式',
  radius: '作用半径',
  rate: '每秒发射数量',
  renderScale: '渲染比例',
  resetVersion: '状态重置版本',
  respawn: '寿命结束后重生',
  restitution: '碰撞弹性',
  roundness: '光圈圆度',
  sampleCleanup: '采样清理',
  samples: '采样数量',
  seed: '随机种子',
  sensorWidth: '传感器宽度',
  size: '拖尾尺寸',
  sizeRandom: '尺寸随机',
  speed: '速度',
  spread: '扩散强度',
  startTime: '开始时间',
  strength: '强度',
  substeps: '模拟子步数',
  surfaceBias: '表面偏移',
  swirl: '涡旋强度',
  timeScale: '时间缩放',
  turbulence: '湍流强度',
  type: '相机类型'
});

const PARAM_OPTIONS = Object.freeze({
  'render.particles:blendMode': [
    { value: 'surface', label: '实体表面' }, { value: 'energy', label: '发光叠加' },
    { value: 'vapor', label: '柔雾累积' }
  ],
  'simulation.feedback-particles:emitterPolicy': [
    { value: 'parallel', label: '并行分配' }, { value: 'last', label: '仅末个（旧版）' }
  ],
  'simulation.feedback-particles:timeSource': [
    { value: 'timeline', label: '跟随时间轴' },
    { value: 'seconds', label: '独立秒钟' }, { value: 'flow', label: '跟随风场（旧版）' }
  ],
  'simulation.fluid:gridSize': [
    { value: '32', label: '32³ · 快速' }, { value: '48', label: '48³ · 标准' }, { value: '64', label: '64³ · 精细' }
  ],
  'simulation.sphere:side': [
    { value: 'inside', label: '球体内' }, { value: 'outside', label: '球体外' }
  ],
  'simulation.trail:style': [
    { value: 'points', label: '分离点迹' }, { value: 'ribbon', label: '连续光丝' }
  ],
  'simulation.attribute:source': [
    { value: 'seed', label: '随机种子' }, { value: 'index', label: '粒子序号 0–1' },
    { value: 'emitter', label: '发射器序号 0–1' }, { value: 'attribute', label: '上游属性' },
    { value: 'x', label: '初始位置 X' }, { value: 'y', label: '初始位置 Y' }, { value: 'z', label: '初始位置 Z' }
  ],
  'simulation.attribute:target': [
    { value: 'custom', label: '仅存储属性' }, { value: 'mass', label: '质量' },
    { value: 'drag', label: '阻力倍率' }, { value: 'size', label: '粒径倍率' },
    { value: 'color', label: '双色渐变' }
  ],
  'simulation.dissolve:flowStyle': Object.freeze([
    Object.freeze({ value: 'fluid-ribbon', label: '流体丝带' }),
    Object.freeze({ value: 'weathered-dust', label: '风化烟尘' }),
    Object.freeze({ value: 'energy-burst', label: '能量爆散' })
  ]),
  'simulation.dissolve:flowDirectionPreset': Object.freeze([
    Object.freeze({ value: 'auto', label: '自动' }),
    Object.freeze({ value: 'left', label: '向左' }),
    Object.freeze({ value: 'right', label: '向右' }),
    Object.freeze({ value: 'up', label: '向上' }),
    Object.freeze({ value: 'down', label: '向下' }),
    Object.freeze({ value: 'forward', label: '向前' }),
    Object.freeze({ value: 'backward', label: '向后' }),
    Object.freeze({ value: 'custom', label: '自定义' })
  ]),
  'simulation.emitter:mode': Object.freeze([
    Object.freeze({ value: 'all', label: '全部粒子立即存在' }),
    Object.freeze({ value: 'continuous', label: '连续发射' }),
    Object.freeze({ value: 'burst', label: '爆发发射' })
  ]),
  'scene.camera:type': Object.freeze([
    Object.freeze({ value: 'perspective', label: '透视相机' }),
    Object.freeze({ value: 'panorama', label: '360° 全景相机' })
  ]),
  'render.particles:qualityMode': Object.freeze([
    Object.freeze({ value: 'auto', label: '自动' }),
    Object.freeze({ value: 'low', label: '低质量' }),
    Object.freeze({ value: 'medium', label: '中等质量' }),
    Object.freeze({ value: 'high', label: '高质量' })
  ])
});

export function operatorNodeLabel(type, fallback = '') {
  return NODE_LABELS[type] || fallback || type || '未知节点';
}

export function operatorCategoryLabel(category) {
  return CATEGORY_LABELS[category] || category || '其他';
}

export function operatorPortLabel(portId) {
  return PORT_LABELS[portId] || portId || '未命名端口';
}

export function operatorPortTypeLabel(type) {
  return PORT_TYPE_LABELS[type] || type || '未知类型';
}

export function operatorParamLabel(key) {
  return PARAM_LABELS[key] || key || '未命名参数';
}

export function operatorParamOptions(nodeType, key) {
  return PARAM_OPTIONS[`${nodeType}:${key}`] || null;
}
