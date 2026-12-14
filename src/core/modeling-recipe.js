import { CLOCK_FIELDS, normalizeCurves } from './shot-curves.js';
import { normalizeLightCache } from './light-cache.js';
import { AIR_FIELDS, airDefaults, normalizeVolumes, surfaceOptions, verifyResponseBudget } from './surface-response.js';
import { normalizeFixtures, lensDefaults, LENS_FIELDS, STUDIO_PIPELINES } from './scene-look.js';
import { FORMS, DIMENSIONS, formData } from './form-tools.js';
import { normalizeDefinitions, verifyBudget } from './assembly-kit.js';
import { normalizeRoute, normalizeShotCamera, linkTracks } from './scene-motion.js';

// A model is a small, bounded recipe, never executable project code.
// Coordinates use metres, +Y up, and degrees in the project/UI.
export const MODEL_VERSION = 1;
export const MODEL_LIMIT = 96;
export const EMBEDDED_GLB_CHARS = 134_217_728; // 96 MiB before base64
export const MODEL_TYPES = Object.freeze({
  pier: '木栈桥', lamp: '岸灯', bicycle: '自行车', sailboat: '帆船', skiff: '小艇', walker: '行人',
  pine: '松树', house: '湖畔小屋', box: '立方体', sphere: '球体', cylinder: '圆柱',
  cone: '圆锥', torus: '圆环', vase: '旋转花瓶', asset: '自带 GLB', ...FORMS
});
export const MODEL_PRESETS = Object.freeze({
  sunset:'落日湖岸', blue:'蓝调泊岸', mist:'雾中清晨', studio:'空白造型'
});

export const MODEL_FINISHES = Object.freeze({native:'原始',matte:'哑光',glaze:'釉面',brushed:'拉丝金属',mirror:'镜面金属',glass:'透光玻璃',wood:'原木',linen:'织物',silk:'丝缎',luminous:'自发光'});
export const HORIZONS={lake:'完整湖岸',sea:'海天',sky:'仅天空'};
export const SKIES=Object.freeze({sunset:'暮色',blue:'蓝调',mist:'晨雾'});
export const STAGE_FIELDS = {
  lightAngle:['主光方向',-180,180,1], lightPower:['主光',0,6,.05],
  fillPower:['补光',0,3,.05], rimPower:['轮廓光',0,6,.05]
};
export const CURVE_FIELDS={
  ...CLOCK_FIELDS,...STAGE_FIELDS,
  ...Object.fromEntries(Object.entries(AIR_FIELDS).filter(([k])=>k==='sunTilt'||k.startsWith('wash')&&!['washBlack','washPlane','washDrift'].includes(k))),
  washPlane:['实景距离 / 米',.01,1000,.01],exposure:['曝光',.25,1.8,.01],defocus:LENS_FIELDS.defocus,focusDistance:LENS_FIELDS.focusDistance
};
export const STAGE_LOOKS = {
  soft:{label:'柔光',backdrop:'#526272',lightAngle:-38,lightPower:3.1,fillPower:1.42,rimPower:2.1},
  warm:{label:'暖瓷',backdrop:'#bcaa91',lightAngle:-60,lightPower:2.52,fillPower:1.65,rimPower:1.6},
  dark:{label:'冷夜',backdrop:'#1b293c',lightAngle:65,lightPower:2.95,fillPower:.62,rimPower:3.9}
};
const palette = {
  pier:'#9a6441', lamp:'#384352', bicycle:'#87462c', sailboat:'#d0c6ac', skiff:'#8d6749',
  walker:'#67707a', pine:'#36504c', house:'#bc9067', vase:'#8ac7bd',cloth:'#b7674d',water:'#198e9a',cushion:'#d68362',assembly:'#ffffff',grove:'#729344'
};
const base = {
  pipeline:'classic',...lensDefaults,...airDefaults,
  preset:'sunset', atmosphere:'sunset', seed:18, sunX:.116, sunY:.035, clouds:.59, haze:.48,
  mountains:1, wind:.72, waves:.8, lights:.63, glow:1.19, exposure:1,
  backdrop:'#526272',lightAngle:-38,lightPower:3.1,fillPower:1.42,rimPower:2.1,
  branch:.62, travel:1.9, cameraHeight:4.76, distance:24, fov:22, pace:1,
  duration:12, fps:30, width:1920, height:960, seconds:0, environment:true,horizon:'lake',floor:true,
  view:'shot', selected:'pier', quality:'standard', hardware:true
};
export const MODEL_SIZES = [[1280,640],[1920,960],[2560,1280],[3840,1920],[1920,1080],[3840,2160],[1080,1920],[1080,1080]];
export const ENV_FIELDS = {
  sunX:['太阳方位',-6,6,.001], sunY:['太阳高度',-.07,4,.001],
  clouds:['云量',0,1,.01], haze:['空气透视',0,1,.01], mountains:['峰高',0,2,.01],
  waves:['水纹',0,2,.01], wind:['风速',0,2,.01], lights:['岸线灯光',0,2,.02],
  branch:['近景垂叶',0,1,.01], glow:['光晕',0,2,.02], exposure:['曝光',.25,1.8,.01],
  seed:['地貌种子',1,999,1]
};
export const SHOT_FIELDS = {
  travel:['横移距离',-9,9,.1], distance:['机位距离',4,60,.1], cameraHeight:['机位高度',.3,20,.05],
  fov:['垂直视角',12,75,.25], pace:['动作速度',0,2,.02]
};
export const SHAPE_FIELDS = {
  pier:['栈桥长度',4,72,.5,36], lamp:['灯柱高度',1.5,9,.1,3.5],
  bicycle:['轮胎半径',.18,.55,.005,.338], sailboat:['桅杆高度',.5,12,.1,4.8],
  skiff:['船身长度',1,8,.1,3.3], walker:['行走速度',-2.2,2.2,.02,1.02],
  pine:['树高',.6,15,.1,4.5], house:['屋脊高度',.35,3,.05,1.3],
  box:['圆角',0,.47,.01,.06], sphere:['横向分段',6,64,1,32],
  cylinder:['顶面半径',.05,1.2,.01,.5], cone:['底面半径',.1,1.4,.01,.62],
  torus:['管径',.003,.46,.001,.16], vase:['瓶腹宽度',.15,1.6,.01,.62], asset:['高度 / 米',.05,50,.01,1.75],...DIMENSIONS
};
const own = (map, key) => typeof key === 'string' && Object.hasOwn(map, key);
function bounded(value, min, max, fallback) {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
}
function vector(value, limit, fallback) {
  return [0,1,2].map(i=>bounded(value?.[i],-limit,limit,fallback));
}

export function makeModelObject(type, id, options = {}) {
  if (!own(MODEL_TYPES,type)) throw Error('未知的建模部件。');
  const [,min,max,step,initial] = SHAPE_FIELDS[type];
  const shape = bounded(options.shape,min,max,initial);
  const motion=normalizeRoute(options.motion);
  const linked=type==='walker' ? {
    stride:bounded(options.stride,.56,1.36,options.variant===1?1.141:1.224),
    bag:options.bag!==false
  } : type==='asset' ? {
    asset:options.asset,clip:Math.trunc(bounded(options.clip,-1,199,0)),
    rate:bounded(options.rate,0,4,1),stride:bounded(options.stride,0,8,0),
    inPlace:options.inPlace!==false
  } : {};
  return {
    ...formData(type,options,step===1?Math.round(shape):shape),
    ...surfaceOptions(type,options),
    ...linked, ...(motion && {motion}),
    ...(own(MODEL_FINISHES,options.finish)&&type!=='asset'&&options.finish!=='native'&&{finish:options.finish}),
    type, id, name:String(options.name || MODEL_TYPES[type]).trim().slice(0,40) || MODEL_TYPES[type],
    position: vector(options.position,500,0), rotation: vector(options.rotation,3600,0),
    scale: vector(options.scale,100,1).map(v=>Math.max(.03,v)),
    color: typeof options.color === 'string' && /^#[0-9a-f]{6}$/i.test(options.color)
      ? options.color : palette[type] || '#b7cbdf',
    shape: step === 1 ? Math.round(shape) : shape,
    visible:options.visible !== false, variant: options.variant === 1 ? 1 : 0
  };
}

export function modelingPreset(preset = 'sunset') {
  if (!own(MODEL_PRESETS, preset)) throw Error('未找到建模样板。');
  const model = { schemaVersion:MODEL_VERSION, ...base, preset, atmosphere:own(SKIES,preset)?preset:'sunset',objects:[] };
  if (preset === 'studio') {
    return { ...model, environment:false, selected:'', travel:0, cameraHeight:1.6, distance:6, fov:36 };
  }
  const add = (type,id,x,y,z,options) => model.objects.push(makeModelObject(type,id,{position:[x,y,z],...options}));
  add('pier','pier',0,1.19,0);
  add('lamp','lamp',-7.08,1.19,-.95);
  add('bicycle','bicycle',-7.39,1.19,-.74,{rotation:[-7,4,0]});
  add('walker','walk-a',-4.89,1.19,.27,{name:'行人 A',color:'#858c93'});
  add('walker','walk-b',-5.76,1.19,-.12,{name:'行人 B',color:'#965a47',variant:1,scale:[.94,.94,.94]});
  add('sailboat','boat-main',15.4,0,-47,{rotation:[0,-18,0]});
  add('skiff','boat-2',-10.1,0,-66,{name:'远舟',rotation:[0,21,0]});
  add('skiff','boat-3',-16.6,0,-37,{name:'系泊小艇',rotation:[0,-26,0],shape:3.8});
  add('pier','jetty',24.8,.48,-35,{name:'对岸浮台',shape:14,scale:[1,.4,.9],variant:1});
  if (preset === 'blue') Object.assign(model, { sunX:-.082,sunY:-.016,clouds:.63,exposure:.84,
    mountains:1.4, lights:1.55, branch:.46,wind:.53,seed:59,travel:-1.3,glow:1.45 });
  if (preset === 'mist') Object.assign(model, { sunX:.023,sunY:.095,clouds:.68,haze:.85,
    mountains:.86, lights:.2, branch:.52,seed:138, exposure:1.01, waves:.48, travel:0 });
  return model;
}

// A look is independent from the starting object layout. Relighting a
// customized scene must not recreate its actors, move its camera or reset time.
export function relight(model,look) {
  if (own(SKIES,look)) {
    const defaults=modelingPreset(look);
    model.environment=true;
    for(const key of ['atmosphere','sunX','sunY','clouds','haze','lights','exposure','glow']) model[key]=defaults[key];
    return;
  }
  if(!own(STAGE_LOOKS,look))throw Error('未知布光方案。');
  const {label,...values}=STAGE_LOOKS[look];
  Object.assign(model,values,{environment:false,exposure:1});
}

export function normalizeModelingRecipe(input) {
  if (input?.schemaVersion !== MODEL_VERSION || !Array.isArray(input.objects) || input.objects.length > MODEL_LIMIT) {
    throw Error('建模工程版本无效，或部件超过 ' + MODEL_LIMIT + ' 项。');
  }
  const model = { schemaVersion: MODEL_VERSION, ...base, objects:[] };
  const ids = new Set();
  for (const value of input.objects) {
    const id = value?.id;
    if (typeof id !== 'string' || !/^[\w-]{1,80}$/.test(id) || ids.has(id)) throw Error('建模部件编号无效或重复。');
    ids.add(id);
    model.objects.push(makeModelObject(value.type,id,value));
  }
  if(input.lightCache!==undefined)model.lightCache=normalizeLightCache(input.lightCache);
  if(input.curves!==undefined){
    const curves=normalizeCurves(input.curves,CURVE_FIELDS);
    if(curves)model.curves=curves;
  }
  if(input.volumes!==undefined){
    const entries=normalizeVolumes(input.volumes);
    if(entries.length)model.volumes=entries;
  }
  if(input.fixtures!==undefined){
    const entries=normalizeFixtures(input.fixtures);
    if(entries.length)model.fixtures=entries;
  }
  if (input.components!==undefined) {
    const definitions=normalizeDefinitions(input.components,makeModelObject);
    if(definitions.length)model.components=definitions;
  }
  linkTracks(model);
  verifyBudget(model,makeModelObject);
  verifyResponseBudget(model.objects);
  const camera=normalizeShotCamera(input.camera,ids);
  if (camera)model.camera=camera;
  const assets=input.assets||[];
  if(!Array.isArray(assets)||assets.length>16)throw Error('建模素材列表无效。');
  const references=new Set(model.objects.filter(o=>o.type==='asset').map(o=>o.asset));
  if(references.size) {
    const used=new Set();
    let total=0;
    model.assets=assets.filter(a=>references.has(a?.id)).map(a=>{
      if (!a || typeof a.id!=='string' || !/^[\w-]{1,80}$/.test(a.id) || used.has(a.id) ||
          typeof a.dataUrl!=='string' || !a.dataUrl.startsWith('data:model/gltf-binary;base64,') ||
          a.dataUrl.length>45_000_000)throw Error('请使用内嵌的 GLB 素材。');
      used.add(a.id);
      total+=a.dataUrl.length;
      return {id:a.id,name:String(a.name||'模型.glb').slice(0,100),dataUrl:a.dataUrl};
    });
    if(total>EMBEDDED_GLB_CHARS || references.size!==used.size)throw Error('建模工程缺少 GLB 或素材总量超过 96 MiB。');
  }
  if (own(MODEL_PRESETS,input.preset)) model.preset = input.preset;
  model.atmosphere=own(SKIES,input.atmosphere)?input.atmosphere:own(SKIES,model.preset)?model.preset:'sunset';
  if (MODEL_SIZES.some(([w,h]) => w===input.width && h===input.height)) {
    model.width = input.width;
    model.height = input.height;
  }
  if (typeof input.backdrop==='string' && /^#[0-9a-f]{6}$/i.test(input.backdrop)) model.backdrop=input.backdrop;
  for (const [key,[,min,max,step]] of Object.entries({...ENV_FIELDS, ...SHOT_FIELDS, ...STAGE_FIELDS,...LENS_FIELDS,...AIR_FIELDS})) {
    const value = bounded(input[key],min,max,base[key]);
    model[key] = step===1 ? Math.round(value) : value;
  }
  // Existing ink scenes keep their original tonal mapping until relit.
  if(input.wash>0&&!own(input,'washShade'))model.washShade=0;
  model.duration = bounded(input.duration,.25,120,12);
  model.fps = Math.round(bounded(input.fps,1,60,30));
  model.seconds = bounded(input.seconds,0,Math.max(0,Math.round(model.duration*model.fps)-1)/model.fps,0);
  model.selected = ids.has(input.selected) ? input.selected : model.objects[0]?.id || '';
  model.environment = input.environment !== false;
  if(Array.isArray(input.probe))model.probe=vector(input.probe,500,0);
  model.pipeline=own(STUDIO_PIPELINES,input.pipeline)?input.pipeline:'classic';
  model.horizon=own(HORIZONS,input.horizon)?input.horizon:'lake';model.floor=input.floor!==false;
  model.quality = ['fine','cinema'].includes(input.quality) ? input.quality : 'standard';
  model.hardware = input.hardware !== false;
  model.view = input.view === 'orbit' ? 'orbit' : 'shot';
  if (Array.isArray(input.orbit?.position) && Array.isArray(input.orbit?.target)) {
    model.orbit = {position:vector(input.orbit.position,500,0),target:vector(input.orbit.target,500,0)};
  }
  return model;
}

// Four subpixel positions and a 180° shutter, centred on the requested frame.
// Samples outside the shot hold at its boundary instead of wrapping to frame 1.
export function shutterSamples(model, time) {
  const offset = .25;
  const points = [[-offset,-offset], [offset,offset], [-offset,offset], [offset,-offset]];
  return points.map(([x,y],i) => ({
    x,y,time:Math.min(model.duration,Math.max(0,time+(i-1.5)/8/model.fps))
  }));
}

export function seedSequence(value) {
  let s = value >>> 0;
  return () => { s=(Math.imul(1664525,s)+1013904223)>>>0;return s / 4294967296; };
}

export function modelPose(object, seconds, pace = 1) {
  const time = seconds * pace;
  if (object.type === 'sailboat' || object.type === 'skiff') {
    const phase = object.position[0] + time * 1.6;
    return { x: .027*Math.cos(.48*phase), y:.037*Math.sin(phase), roll:.015*Math.sin(.86*phase) };
  }
  return { x:0,y:0,roll:0 };
}
