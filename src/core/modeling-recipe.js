import { normalizeTake } from './rig-motion.js';
import { normalizePoseKeys } from './pose-keys.js';
import { normalizeLand } from './landform.js';
import { resolveLegacy, legacyDefaults } from './legacy-scenes.js';
import { WORLD_DEFAULTS, normalizeWorld, worldLayers } from './world-layers.js';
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
export const streamedRig=value=>typeof value==='string'&&/^pms-rig:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value);
import { isMotionData } from './motion-package.js';

export const EMBEDDED_GLB_CHARS = 134_217_728; // 96 MiB before base64
export const MODEL_TYPES = Object.freeze({
  pier: '木栈桥', lamp: '岸灯', bicycle: '自行车', sailboat: '帆船', skiff: '小艇', walker: '行人',
  pine: '松树', house: '湖畔小屋', box: '立方体', sphere: '球体', cylinder: '圆柱',
  cone: '圆锥', torus: '圆环', vase: '旋转花瓶', terrain:'地形', asset: '自带 GLB', ...FORMS
});
export const MODEL_PRESETS = Object.freeze({
  sunset:'落日湖岸', blue:'蓝调泊岸', mist:'雾中清晨', studio:'空白造型'
});

export const MODEL_FINISHES = Object.freeze({native:'原始',matte:'哑光',glaze:'釉面',brushed:'拉丝金属',mirror:'镜面金属',glass:'透光玻璃',wood:'原木',linen:'织物',silk:'丝缎',luminous:'自发光'});
export const HORIZONS={lake:'完整湖岸',sea:'海天',sky:'仅天空'};
export const SKIES=Object.freeze({sunset:'暮色',blue:'蓝调',mist:'晨雾'});
export const STAGE_FIELDS = {
  lightAngle:['主光方向',-180,180,.01], lightPower:['主光',0,6,.05],
  fillPower:['补光',0,3,.05], rimPower:['轮廓光',0,6,.05]
};
export const CURVE_FIELDS={
  ...CLOCK_FIELDS,...STAGE_FIELDS,
  airDensity:AIR_FIELDS.airDensity,airLevel:AIR_FIELDS.airLevel,cloudShade:AIR_FIELDS.cloudShade,shadeShift:AIR_FIELDS.shadeShift,
  cloudCast:LENS_FIELDS.cloudCast,mistCast:LENS_FIELDS.mistCast,
  airLight:LENS_FIELDS.airLight,airForward:LENS_FIELDS.airForward,
  skyRadiance:LENS_FIELDS.skyRadiance,sunTemperature:LENS_FIELDS.sunTemperature,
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
  walker:'#67707a', pine:'#36504c', house:'#bc9067', vase:'#8ac7bd',cloth:'#b7674d',water:'#198e9a',cushion:'#d68362',assembly:'#ffffff',grove:'#729344',terrain:'#7e9258'
};
const base = {
  pipeline:'classic',...lensDefaults,...airDefaults,
  atmosphere:'sunset', seed:18, sunX:.116, sunY:.035, clouds:.59, haze:.48,
  mountains:1, wind:.72, waves:.8, lights:.63, glow:1.19, exposure:1,
  backdrop:'#37414e',lightAngle:-38,lightPower:3.1,fillPower:1.42,rimPower:2.1,
  branch:.62, travel:0, cameraHeight:1.6, distance:6, fov:36, pace:1,
  duration:12, fps:30, width:1920, height:1080, seconds:0, environment:false,horizon:'sky',floor:true,
  view:'shot', selected:'', quality:'standard', hardware:true,videoDetail:false
};
export const validModelSize=(w,h)=>[w,h].every(n=>Number.isInteger(n)&&n>=128&&n%2===0)&&w<=3840&&h<=2160;
export const MODEL_SIZES = [[1280,640],[1920,960],[2560,1280],[3840,1920],[1920,1080],[3840,2160],[1080,1920],[1080,1080]];
export const ENV_FIELDS = {
  sunX:['太阳方位',-6,6,.001], sunY:['太阳高度',-.07,4,.001],
  clouds:['云量',0,1,.01], haze:['空气透视',0,1,.01], mountains:['峰高',0,2,.01],
  waves:['水纹',0,2,.01], wind:['风速',0,2,.01], lights:['岸线灯光',0,2,.02],
  branch:['近景垂叶',0,1,.01], glow:['光晕',0,2,.02], exposure:['曝光',.25,1.8,.01],
  seed:['地貌种子',1,999,1]
};
export const AIM_FIELD=['目标高度',-500,500,.01];
export const SHOT_FIELDS = {
  travel:['横移距离',-9,9,.1], distance:['机位距离',4,60,.1], cameraHeight:['机位高度',.3,20,.05],
  fov:['垂直视角',12,75,.25], pace:['动作速度',0,2,.02]
};
export const SHAPE_FIELDS = {
  terrain:['地形宽 / 米',.5,1200,.1,24],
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
    inPlace:options.inPlace!==false,...(options.secondary===false&&{secondary:false}),
    ...(options.take&&{take:normalizeTake(options.take)}),
    ...(options.poseKeys!==undefined&&{poseKeys:normalizePoseKeys(options.poseKeys)}),
    ...(options.contacts===false&&{contacts:false}),...(options.grounding===false&&{grounding:false})
  } : {};
  return {
    ...(type==='terrain'&&{terrain:normalizeLand(options.terrain)}),
    ...formData(type,options,step===1?Math.round(shape):shape),
    ...surfaceOptions(type,options),
    ...linked, ...(motion && {motion}),
    ...(own(MODEL_FINISHES,options.finish)&&type!=='asset'&&type!=='terrain'&&options.finish!=='native'&&{finish:options.finish}),
    type, id, name:String(options.name || MODEL_TYPES[type]).trim().slice(0,40) || MODEL_TYPES[type],
    position: vector(options.position,500,0), rotation: vector(options.rotation,3600,0),
    scale: vector(options.scale,100,1).map(v=>Math.max(.03,v)),
    color: typeof options.color === 'string' && /^#[0-9a-f]{6}$/i.test(options.color)
      ? options.color : palette[type] || '#b7cbdf',
    shape: step === 1 ? Math.round(shape) : shape,
    visible:options.visible !== false, variant: options.variant === 1 ? 1 : 0
  };
}

// No template lookup, object creation or hidden dependency on a sample.
// The editor starts in construction view. Render jobs use the shot camera.
export function blankModel(view='shot'){
  return {schemaVersion:MODEL_VERSION,...base,view,world:{...WORLD_DEFAULTS},objects:[],aimHeight:.72};
}
const skyValues={
  sunset:{}, blue:{sunX:-.082,sunY:-.016,clouds:.63,exposure:.84,lights:1.55,glow:1.45},
  mist:{sunX:.023,sunY:.095,clouds:.68,haze:.85,lights:.2,exposure:1.01}
};
// Explicit old recipe IDs remain readable; never use them to initialize a
// workspace, new file, relighting operation or per-object placement.
export function modelingPreset(preset) {
  if(preset===undefined)return blankModel();
  if (!own(MODEL_PRESETS, preset)) throw Error('未找到建模样板。');
  return resolveLegacy(preset,{schemaVersion:MODEL_VERSION,...base,
    atmosphere:own(SKIES,preset)?preset:'sunset',...skyValues[preset]},makeModelObject);
}

// A look is independent from the starting object layout. Relighting a
// customized scene must not recreate its actors, move its camera or reset time.
export function relight(model,look) {
  if (own(SKIES,look)) {
    const defaults={...base,...skyValues[look],atmosphere:look};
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
  const legacy=own(MODEL_PRESETS,input.preset);
  const defaults=legacy?{...base,...legacyDefaults}:blankModel();
  const model = { schemaVersion: MODEL_VERSION, ...defaults, objects:[] };
  const ids = new Set();
  for (const value of input.objects) {
    const id = value?.id;
    if (typeof id !== 'string' || !/^[\w-]{1,80}$/.test(id) || ids.has(id)) throw Error('建模部件编号无效或重复。');
    ids.add(id);
    model.objects.push(makeModelObject(value.type,id,value));
  }
  if(typeof input.muteScore==='boolean')model.muteScore=input.muteScore;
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
          typeof a.dataUrl!=='string' || (!streamedRig(a.dataUrl)&&(isMotionData(a.dataUrl)?a.dataUrl.length>130_000_000:
            !a.dataUrl.startsWith('data:model/gltf-binary;base64,')||a.dataUrl.length>45_000_000)))
        throw Error('请使用内嵌的 GLB 或 PMX 动作素材。');
      used.add(a.id);
      total+=a.dataUrl.length;
      return {id:a.id,name:String(a.name||'模型.glb').slice(0,100),dataUrl:a.dataUrl};
    });
    if(total>EMBEDDED_GLB_CHARS || references.size!==used.size)throw Error('建模工程缺少模型或素材总量超过 96 MiB。');
  }
  if (own(MODEL_PRESETS,input.preset)) model.preset = input.preset;
  model.atmosphere=own(SKIES,input.atmosphere)?input.atmosphere:own(SKIES,model.preset)?model.preset:'sunset';
  if (validModelSize(input.width,input.height)) {
    model.width = input.width;
    model.height = input.height;
  }
  if (typeof input.backdrop==='string' && /^#[0-9a-f]{6}$/i.test(input.backdrop)) model.backdrop=input.backdrop;
  for (const [key,[,min,max,step]] of Object.entries({...ENV_FIELDS, ...SHOT_FIELDS, ...STAGE_FIELDS,...LENS_FIELDS,...AIR_FIELDS})) {
    const value = bounded(input[key],min,max,defaults[key]);
    model[key] = step===1 ? Math.round(value) : value;
  }
  // Existing ink scenes keep their original tonal mapping until relit.
  if(input.wash>0&&!own(input,'washShade'))model.washShade=0;
  model.duration = bounded(input.duration,.25,120,12);
  model.fps = Math.round(bounded(input.fps,1,60,30));
  model.seconds = bounded(input.seconds,0,Math.max(0,Math.round(model.duration*model.fps)-1)/model.fps,0);
  model.selected = ids.has(input.selected) ? input.selected : model.objects[0]?.id || '';
  model.environment = input.environment===true||(legacy&&input.preset!=='studio'&&input.environment!==false);
  if(Array.isArray(input.probe))model.probe=vector(input.probe,500,0);
  model.pipeline=own(STUDIO_PIPELINES,input.pipeline)?input.pipeline:'classic';
  model.horizon=own(HORIZONS,input.horizon)?input.horizon:legacy?'lake':'sky';
  model.floor=input.floor!==false;
  if(input.world!==undefined||!legacy){
    const layers=input.world??worldLayers({...model,world:undefined});
    model.world=normalizeWorld(layers);
    model.floor=model.world.surface==='floor';
    model.aimHeight=bounded(input.aimHeight,-500,500,.72);
  }else if(input.aimHeight!==undefined)model.aimHeight=bounded(input.aimHeight,-500,500,.72);
  model.quality = ['fine','cinema'].includes(input.quality) ? input.quality : 'standard';
  model.hardware = input.hardware !== false;
  model.videoDetail=input.videoDetail===true;
  model.view = input.view === 'orbit' ? 'orbit' : 'shot';
  if (Array.isArray(input.orbit?.position) && Array.isArray(input.orbit?.target)) {
    model.orbit = {position:vector(input.orbit.position,6400,0),target:vector(input.orbit.target,6400,0)};
    if(Array.isArray(input.orbit.up))model.orbit.up=vector(input.orbit.up,1,0);
    if(Number.isFinite(input.orbit.fov))model.orbit.fov=bounded(input.orbit.fov,12,85,42);
  }
  return model;
}

// A small, deterministic 5-D sample design for the sensor, pupil and
// shutter. Fit it once per sample count, never once per frame. Independent
// 2-D grids paired in index order can turn a circular bokeh into a slash
// and correlate fast pans with the subpixel jitter.
const filmLattices=new Map();
function sampleDesign(n){
  if(filmLattices.has(n))return filmLattices.get(n);
  const half=n>>1;
  const random=seedSequence(931+n*7103);
  const list=Array.from({length:n},(_,i)=>i);
  const shuffle=values=>{
    const row=values.slice();
    for(let i=row.length-1;i>0;i--){
      const j=Math.floor(random()*(i+1));
      [row[i],row[j]]=[row[j],row[i]];
    }
    return row;
  };
  const pupil=list.map(i=>{
    if(i===half*2)return [0,0];
    const k=i%half,sign=i<half?1:-1;
    const r=sign*Math.sqrt((k+.5)/half),theta=k*1.94161103873+.438;
    return [r*Math.cos(theta),r*Math.sin(theta)];
  });
  const unit=list.map(i=>(i+.5)/n-.5);
  let best=Infinity,winner;
  for(let trial=0;trial<112;trial++){
    const sx=shuffle(unit),sy=shuffle(unit),disc=shuffle(pupil);
    const samples=list.map(i=>[sx[i],sy[i],...disc[i],unit[i]]);
    let cost=0;
    for(let a=0;a<4;a++)for(let b=a+1;b<5;b++){
      if(a===2&&b===3)continue;
      let moment=0;
      for(const p of samples)moment+=p[a]*p[b];
      const weight=i=>i===2||i===3?4:12;
      cost+=moment*moment*weight(a)*weight(b)/(n*n);
    }
    for(let i=0;i<n;i++)for(let j=0;j<i;j++){
      const dx=sx[i]-sx[j],dy=sy[i]-sy[j];
      const a=disc[i][0]-disc[j][0],b=disc[i][1]-disc[j][1];
      for(let k=-1;k<=1;k++){
        const d2=(dx+k*a*.32)**2+(dy+k*b*.32)**2;
        cost+=(k?.2:1)*.096/((.03+d2*n)**2*n);
      }
    }
    if(cost<best){winner=samples;best=cost;}
  }
  filmLattices.set(n,winner);
  return winner;
}

// Push samples through the inverse CDF of a tent filter. No image blur,
// history buffer or dependence on playback order, even on a hard cut.
function reconstruct(v,mix){
  return v+mix*(Math.sign(v)*1.225*(1-Math.sqrt(1-2*Math.abs(v)))-v);
}
export function shutterSamples(model,time){
  const n=Math.min(32,Math.max(4,Math.round(model.filmSamples??4)));
  const width=(model.shutterAngle??180)/(360*model.fps);
  const radius=model.pipeline==='physical'?(model.pupilMM||0)*.0005:0;
  const filter=model.sensorAA||0;
  const original=[[-.25,-.25],[.25,.25],[-.25,.25],[.25,-.25]];
  const design=n===4?null:sampleDesign(n);
  return Array.from({length:n},(_,i)=>{
    const [sx,sy]=design?design[i]:original[i];
    const sample={x:reconstruct(sx,filter),y:reconstruct(sy,filter),
      time:Math.min(model.duration,Math.max(0,time+((i+.5)/n-.5)*width))};
    if(n>4||filter)sample.phase=(i*.618033988749895)%1;
    if(radius){
      if(design){
        sample.dx=radius*design[i][2];sample.dy=radius*design[i][3];
      }else{
        const j=i>>1,dist=(i%2?-1:1)*radius*Math.sqrt((j+.5)/2),angle=j*2.39996322973+.438;
        sample.dx=dist*Math.cos(angle);sample.dy=dist*Math.sin(angle);
      }
    }
    return sample;
  });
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
