import { DAY_FIELDS } from './scene-look.js';

/**
 * Optional two-depth light field, not scene geometry. It can only participate
 * in shading when its source lens, geometry and illumination are intact.
 * Motion of a contact is allowed; a new camera or edited set falls back to
 * ordinary relightable materials instead of dragging the source view along.
 */
const rasterBudget=3840*2160,packedBudget=90*1024*1024;
const code=/^[0-9a-f]{16}$/;
const integer=(v,a,b)=>Number.isInteger(v)&&v>=a&&v<=b;
const cleanId=v=>typeof v==='string'&&/^[\w-]{1,80}$/.test(v);
export function normalizeLightCache(raw){
  if(!raw||raw.format!=='radiance-z1'||!cleanId(raw.target)||typeof raw.signature!=='string'||!code.test(raw.signature)||
      !integer(raw.width,128,3840)||!integer(raw.height,128,2160)||raw.width*raw.height>rasterBudget||
      !integer(raw.samples,1,4096)||!integer(raw.frame,-1048574,1048574)||
      !Array.isArray(raw.transfer)||raw.transfer.length!==1024||!raw.transfer.every(x=>integer(x,0,65535)))
    throw Error('光照缓存格式无效，请重新烘焙。');
  const {format,width,height,target,frame,samples,signature,transfer,surface,behind}=raw;
  for(const encoded of [surface,behind]){
    if(typeof encoded!=='string'||encoded.length<12||encoded.length%4||encoded.length>packedBudget||
       encoded.length>Math.ceil(width*height*11)+65536)
      throw Error('光照缓存编码或容量无效。');
  }
  if(surface.length+behind.length>packedBudget)throw Error('光照缓存超出内嵌预算。请降低烘焙分辨率。');
  return {format,width,height,target,frame,samples,signature,transfer:transfer.slice(),surface,behind};
}

// This is a content-change check, not a cryptographic identity. GLBs in a
// document are immutable and replaced by ID; never hash a 96 MiB URL per frame.
export function lightSignature(model){
  const {camera,filmShiftX,filmShiftY,filmRoll,objects,volumes,fixtures,components}=model;
  const scene={camera,filmShiftX,filmShiftY,filmRoll,volumes,fixtures,components,
    objects:objects.map(({touch,name,...part})=>part),
    assets:model.assets?.map(a=>[a.id,a.dataUrl.length,a.dataUrl.slice(-64)])};
  for(const key of ['lightPower','lightAngle','fillPower','sunTilt','rimPower','reflectionGain','softness',
    'environment','world','aimHeight','floor','backdrop','probe','airDensity','airHeight','airSpeed','airLevel','airRipple',
    'airScale','skyDepth','nightStars','moonRadius','moonYaw','moonElevation','moonPower','bounceReach',
    'bounceLight','occlusion','shafts'])scene[key]=model[key];
  // Defaults are omitted so legacy signatures remain valid.
  if(volumes)scene.volumes=volumes.map(v=>{
    if(v.wisps!==0)return v;
    const {wisps,...old}=v;return old;
  });
  if(scene.world){
    // Adding a new slider at its neutral setting must not break a previously
    // baked, otherwise unchanged file.
    const neutral={cloudScale:1,cloudLight:1,waterBody:0,waterMirror:1};
    scene.world=Object.fromEntries(Object.entries(scene.world).filter(([k,v])=>neutral[k]!==v));
  }
  if(model.airCurve!==undefined&&model.airCurve!==1)scene.airCurve=model.airCurve;
  if(model.airBanks)scene.airBanks=model.airBanks;
  if(model.airSky!==undefined&&model.airSky!==1)scene.airSky=model.airSky;
  if(model.airStart)scene.airStart=model.airStart;
  if(model.airReach&&model.airReach!==250)scene.airReach=model.airReach;
  if(model.shadowSpan)scene.shadow=[model.shadowSpan,model.shadowLead];
  if(model.cloudShade)scene.cloudShade=[model.cloudShade,model.shadeSize,model.shadeBias,model.shadeShift,model.airSpeed];
  if(model.daylight){
    scene.daylight=Object.fromEntries(Object.keys(DAY_FIELDS).map(key=>[key,model[key]]));
    scene.sky=[model.clouds,model.glow,model.seed];
    if(model.mistCast)scene.mistCasters=model.volumes;
    if(model.cloudCast)scene.cloudWind=model.wind;
  }
  const json=JSON.stringify(scene);
  let a=2166136261,b=0x9e3779b9;
  for(let i=0;i<json.length;i++){
    const n=json.charCodeAt(i);
    a=Math.imul(a^n,16777619);
    b=Math.imul(b^n,2246822519);
  }
  return [a,b].map(n=>(n>>>0).toString(16).padStart(8,'0')).join('');
}

export function cacheStatus(model){
  const cache=model.lightCache;
  if(!cache)return 'none';
  if(model.rayLight===0||model.pipeline!=='physical')return 'off';
  if(!model.camera||model.camera.keys.length!==1||model.camera.follow||
    Math.abs(model.width*cache.height-model.height*cache.width)>1)return 'lens';
  if(!model.objects.some(o=>o.id===cache.target&&o.type==='asset'&&o.visible))return 'stale';
  if(model.curves&&['lightPower','lightAngle','fillPower','rimPower','sunTilt','airDensity','airLevel','cloudShade','shadeShift',
    ...(model.daylight?['airLight','airForward','skyRadiance','sunTemperature','cloudCast','mistCast']:[])].some(k=>model.curves[k]))return 'stale';
  if(lightSignature(model)!==cache.signature)return 'stale';
  if(model.objects.some(o=>o.touch?.enabled&&o.id!==cache.target))return 'target';
  return 'ready';
}

export const cacheLabels={
  ready:'原镜头光照 · 双层',off:'使用实时光照',lens:'机位变化 · 使用实时光照',
  stale:'场景变化 · 使用实时光照',target:'其他感应源 · 使用实时光照'
};
