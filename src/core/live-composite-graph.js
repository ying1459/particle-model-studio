// Independent 2D compositing graph; deliberately does not alter the 3D operator graph.
import { IDENTITY_TRACK, normalizeTrack, normalizePolygon } from './live-composite-tracking.js';
import { EXAMPLE_WATER_GESTURE, normalizeWaterGesture } from './water-gesture.js';
const number = (label, value, min, max, step = 0.01) => ({ label, value, min, max, step, kind: 'number' });
const choice = (label, value, options) => ({ label, value, options, kind: 'select' });
const color = (label, value) => ({ label, value, kind: 'color' });
const define = (label, color, inputs, fields = {}, optional = []) => ({ label, color, inputs, fields, optional });
export const COMPOSITE_NODES = {
  waterbrush: define('手势水流粒子', '#28658b', ['background', 'mask'], {
    mode: choice('动作模式','sequence',{follow:'只跟笔尖',sequence:'完整动作',palm:'掌心涟漪',tide:'流动海浪'}),
    autoHand: choice('自动遮挡','on',{on:'启用手部估计',off:'只用外部遮罩'}),
    reticle: choice('光标保护','on',{on:'保留原片圆形光标',off:'无光标 · 自然落笔'}),
    opacity: number('水流强度', 1, 0, 1.6),
    trail: number('留痕 / 秒', 9, 1, 18, .1),
    depth: number('纵深透视', 1, 0, 1.5, .05),
    front: number('掠过手部', .76, 0, 1, .05),
    caustics: number('投射水光', .90, 0, 1.5, .05),
    wrap: number('手部映光', .78, 0, 1.5, .05),
    width: number('笔触宽度', 1, .15, 2.5, .05),
    curl: number('涡流卷曲', 1, 0, 2, .05),
    mist: number('水雾飞沫', 1, 0, 2.5, .05),
    bloom: number('水光晕染', 1, 0, 2.2, .05),
    glint: number('粒子高光', 1, 0, 2.5, .05),
    ripple: number('掌心涟漪', 1, 0, 2, .05),
    swell: number('海浪起伏', 1, 0, 1.7, .05),
    speed: number('海浪流速', 1, 0, 2.5, .05),
    detail: number('近景水流强度', .68, 0, 1.4),
    defocus: number('近景柔焦 / 720p 像素', .83, 0, 4, .05),
    deep: color('深水', '#132585'), crest: color('浪尖', '#14e5fd'),
    channel: choice('手部遮挡通道', 'luma', {luma:'亮度 · 黑白视频', alpha:'透明度 Alpha'}),
    seed: number('随机种子', 73, 1, 65535, 1),
    offset: number('轨迹偏移 / 秒', 0, -120, 120, .001),
    gesture: {label:'手势与画布轨迹', kind:'gesture', value:EXAMPLE_WATER_GESTURE}
  }, ['background', 'mask']),
  orbit: define('空间环流粒子', '#477459', [], {
    layer: choice('深度分层','front',{front:'前半环',back:'后半环',all:'完整环流'}),
    count: number('粒子数量',7500,0,18000,1), seed: number('随机种子',21,1,100000,1),
    x: number('中心 X',.475,-2,3), y: number('中心 Y',.43,-2,3),
    radius: number('水平半径',.115,.005,1), height: number('螺旋高度',.53,.01,2),
    turns: number('螺旋圈数',2.3,.2,8), speed: number('流动速度',1,-3,3),
    turbulence: number('涡流起伏',.4,0,1),
    dispersion: number('散射厚度',.007,.0005,.1,.0005), size: number('粒径 / 1080p 像素',1.15,.2,8,.05),
    shutter: number('运动模糊 / 秒',.008,0,.08,.001), opacity: number('透明度',.85,0,1),
    color: color('能量颜色','#a583ff')
  }),
  cornerpin: define('平面跟踪 / CornerPin','#407d83',['image'],{
    offset: number('跟踪时间偏移 / 秒',0,-120,120,.001),
    track: {label:'跟踪数据 JSON',kind:'track',value:IDENTITY_TRACK}
  }),
  polygon: define('多边形遮罩','#6c5285',[],{
    points:{label:'顶点 JSON · 左上原点 0–1',kind:'polygon',value:[[.4,.2],[.6,.2],[.6,.8],[.4,.8]]}
  }),
  mask: define('遮罩 / Holdout','#6c5285',['image','mask'],{
    invert:choice('遮罩用途','keep',{keep:'保留遮罩内部',remove:'挖除遮罩内部'}),
    channel:choice('遮罩通道','alpha',{alpha:'透明度 Alpha',luma:'亮度 · 黑白视频'}),
    opacity:number('遮罩强度',1,0,1)
  }),
  cleanplate: define('空镜差分遮挡','#6c5285',['image','background'],{
    method:choice('空镜处理','difference',{difference:'普通差分',glove:'浅色手套补全'}),
    threshold:number('差异阈值',.065,.004,.7,.005), softness:number('柔和过渡',.065,.002,.5,.005),
    expand:number('边缘扩张',1,0,8,.25)
  }),
  blur: define('预乘 Alpha 模糊','#77623c',['image'],{radius:number('半径 / 1080p 像素',2,0,120,.25)}),
  finish: define('镜头质感 / Grain','#77623c',['image'],{
    grain:number('细颗粒',.003,0,.05,.001),vignette:number('边缘压暗',.08,0,.8),contrast:number('对比度',1,0.5,2,.01)
  }),
  media: define('图片 / 视频输入', '#407d83', [], {
    asset: { label: '素材', value: '', kind: 'asset' },
    fit: choice('画幅适配', 'contain', { contain: '完整显示', cover: '填满画幅', stretch: '拉伸' }),
    offset: number('素材起始时间 / 秒', 0, 0, 86400, .01),
    speed: number('播放速度', 1, .05, 4),
    loop: choice('结束行为', 'hold', { hold: '停在末帧', loop: '循环' })
  }),
  particles: define('程序粒子发射器', '#477459', [], {
    count: number('粒子数量', 650, 0, 5000, 1), seed: number('随机种子', 5, 0, 100000, 1),
    size: number('粒径 / 1080p 像素', 2.8, .2, 25), spread: number('扩散宽度', .16, .01, 1),
    speed: number('上升速度', .12, -.5, .5), turbulence: number('流场扰动', .12, 0, .7),
    lifetime: number('生命周期 / 秒', 6, .2, 60), opacity: number('透明度', .8, 0, 1),
    color: color('粒子颜色', '#ad86ff')
  }),
  key: define('HSV 色域提取', '#6c5285', ['image'], {
    mode: choice('提取模式', 'off', { off: '保留原始 Alpha', keep: '保留目标色', remove: '移除目标色' }),
    hue: number('目标色相 / 度', 267, 0, 360, 1), tolerance: number('色相容差 / 度', 42, 1, 180, 1),
    softness: number('色相柔边 / 度', 14, .1, 90, .5), minSaturation: number('最低饱和度', .12, 0, 1),
    minBrightness: number('最低亮度', .08, 0, 1)
  }),
  alpha: define('Alpha 修整', '#6c5285', ['image'], {
    black: number('黑场阈值', 0, 0, .99), white: number('白场阈值', 1, .01, 1),
    opacity: number('透明度', 1, 0, 1)
  }),
  transform: define('二维变换', '#4b727b', ['image'], {
    x: number('水平位置 / 画幅比例', 0, -10, 10), y: number('垂直位置 / 画幅比例', 0, -10, 10),
    scale: number('缩放', 1, .01, 10), rotation: number('旋转 / 度', 0, -3600, 3600, 1)
  }),
  grade: define('曝光 / 着色', '#77623c', ['image'], {
    exposure: number('曝光 / EV', 0, -5, 5), saturation: number('饱和度', 1, 0, 3), tint: color('颜色相乘', '#ffffff')
  }),
  glow: define('柔和辉光', '#77623c', ['image'], {
    radius: number('半径 / 1080p 像素', 10, 0, 80, .5), strength: number('辉光强度', .65, 0, 5)
  }),
  merge: define('图层合成', '#526a83', ['background', 'foreground'], {
    mode: choice('混合模式', 'over', { over: '正常 Alpha', add: '线性减淡', screen: '滤色' }),
    space: choice('混合光空间','display',{display:'显示数值 · 兼容',linear:'线性光 · sRGB 解码'}),
    opacity: number('前景不透明度', 1, 0, 1)
  }),
  output: define('合成输出', '#826448', ['image'])
};

export function normalizeCompositeParams(type, input = {}) {
  const definition = COMPOSITE_NODES[type];
  if (!definition) throw new Error(`未知合成节点：${type}`);
  return Object.fromEntries(Object.entries(definition.fields).map(([key, field]) => {
    let value = input[key] ?? field.value;
    if (field.kind === 'number') value = Number.isFinite(Number(value)) ? Math.max(field.min, Math.min(field.max, Number(value))) : field.value;
    else if (field.kind === 'select') value = Object.hasOwn(field.options, value) ? value : field.value;
    else if (field.kind === 'color') value = /^#[0-9a-f]{6}$/i.test(value) ? value : field.value;
    else if (field.kind === 'track') value = normalizeTrack(value);
    else if (field.kind === 'gesture') value = normalizeWaterGesture(value);
    else if (field.kind === 'polygon') value = normalizePolygon(value);
    else value = String(value).slice(0, 160);
    return [key, value];
  }));
}

export function normalizeCompositeGraph(input) {
  if (!Array.isArray(input?.nodes) || !Array.isArray(input?.edges) || input.nodes.length > 128 || input.edges.length > 256) throw new Error('合成图格式不正确，最多支持 128 个节点。');
  const nodes = input.nodes.map(n => {
    if (!n || typeof n.id !== 'string' || !n.id || n.id.length > 160 || !COMPOSITE_NODES[n.type]) throw new Error('合成图包含无效节点。');
    return { id: n.id, type: n.type, name: String(n.name || COMPOSITE_NODES[n.type].label).slice(0, 80),
      position: { x: Number.isFinite(n.position?.x) ? n.position.x : 0, y: Number.isFinite(n.position?.y) ? n.position.y : 0 },
      params: normalizeCompositeParams(n.type, n.params), bypass: Boolean(n.bypass) };
  });
  if (new Set(nodes.map(n => n.id)).size !== nodes.length) throw new Error('合成节点 ID 重复。');
  return { nodes, edges: input.edges.map(e => ({ from: String(e.from), to: String(e.to), port: String(e.port) })) };
}

export function compileCompositeGraph(input, target = 'output') {
  const graph = normalizeCompositeGraph(input), byId = new Map(graph.nodes.map(n => [n.id, n])), incoming = new Map();
  for (const e of graph.edges) {
    const node = byId.get(e.to);
    if (!byId.has(e.from) || !node || !COMPOSITE_NODES[node.type].inputs.includes(e.port)) throw new Error('连线端口或节点不存在。');
    const key = `${e.to}\0${e.port}`;
    if (incoming.has(key)) throw new Error('一个输入端口只能连接一条线。');
    incoming.set(key, e.from);
  }
  const visiting = new Set(), visited = new Set(), order = [];
  function visit(id) {
    if (visiting.has(id)) throw new Error('合成图包含循环连线。');
    if (visited.has(id)) return;
    const n = byId.get(id); if (!n) throw new Error('预览输出节点不存在。');
    visiting.add(id);
    for (const port of COMPOSITE_NODES[n.type].inputs) {
      const source = incoming.get(`${id}\0${port}`);
      if (!source && COMPOSITE_NODES[n.type].optional.includes(port)) continue;
      if (!source) throw new Error(`${n.name} 的 ${port} 输入尚未连接。`);
      visit(source);
    }
    visiting.delete(id); visited.add(id); order.push(n);
  }
  visit(target);
  return { graph, order, input: (id, port) => incoming.get(`${id}\0${port}`) };
}

export function createCompositeGraph() {
  const node = (id, type, x, y, name, params = {}) => ({ id, type, name: name || COMPOSITE_NODES[type].label, position: { x, y }, params: normalizeCompositeParams(type, params) });
  const edge = (from, to, port = 'image') => ({ from, to, port });
  return { nodes: [
    node('plate', 'media', 0, 0, '实景底片'), node('plate-grade', 'grade', 270, 0, '底片调色'),
    node('overlay', 'media', 0, 210, '粒子图片 / 视频'), node('key', 'key', 270, 210),
    node('matte', 'alpha', 540, 210), node('transform', 'transform', 810, 210),
    node('particle-grade', 'grade', 1080, 210, '粒子着色'), node('glow', 'glow', 1350, 210),
    node('merge', 'merge', 1620, 0, '粒子叠加实景'),
    node('emitter', 'particles', 540, 440), node('emitter-transform', 'transform', 810, 440),
    node('emitter-glow', 'glow', 1080, 440, '程序粒子辉光'),
    node('merge-emitter', 'merge', 1890, 0, '程序粒子叠加'), node('output', 'output', 2160, 0)
  ], edges: [edge('plate','plate-grade'),edge('overlay','key'),edge('key','matte'),edge('matte','transform'),edge('transform','particle-grade'),edge('particle-grade','glow'),edge('plate-grade','merge','background'),edge('glow','merge','foreground'),edge('emitter','emitter-transform'),edge('emitter-transform','emitter-glow'),edge('merge','merge-emitter','background'),edge('emitter-glow','merge-emitter','foreground'),edge('merge-emitter','output')] };
}

export function compositeMediaTime(time, params, duration) {
  const value = Math.max(0, time * params.speed + params.offset), end = Math.max(0, duration - .001);
  return params.loop === 'loop' && duration > 0 ? value % duration : Math.min(value, end);
}

export function seededRandom(seed) {
  let state = (Number(seed) || 1) >>> 0;
  return () => { state = (Math.imul(1664525, state) + 1013904223) >>> 0; return state / 4294967296; };
}
