import { shotAt } from './scene-motion.js';

const clamp=(v,lo,hi)=>Math.max(lo,Math.min(v,hi));
const round=v=>Math.round(v*1000)/1000;
const difference=(a,b)=>a.map((x,i)=>x-b[i]);

// Fit a receiver volume, not a canned outdoor look. This one-shot sizing
// command changes no geometry, camera, key angle, colours or time curves.
export function fitDaylight(model,command,measure){
  if(!command||typeof command!=='object'||Array.isArray(command)||
    Object.keys(command).some(k=>!['subject','margin'].includes(k)))throw Error('日光适配只接受 subject 和 margin。');
  const {subject,margin=1.24}=command;
  if(!Number.isFinite(margin)||margin<1||margin>4)throw Error('日光适配边距为 1–4 倍。');
  const camera=shotAt(model,model.seconds);
  const toward=difference(camera.position,camera.target);
  const distance=Math.max(.001,Math.hypot(...toward));
  const axis=toward.map(n=>n/distance);
  const span=2*distance*Math.tan(camera.fov*Math.PI/360)*Math.hypot(1,model.width/model.height);
  let size=span,origin=camera.target;
  if(subject!==undefined){
    const o=model.objects.find(o=>o.id===subject&&o.visible);
    if(!o)throw Error('未找到可见的日光适配对象：'+subject);
    const bounds=measure?.(o,model);
    if(!bounds)throw Error('日光适配需要可测量的对象。');
    origin=bounds.max.map((n,i)=>(n+bounds.min[i])*.5);
    size=Math.hypot(...difference(bounds.max,bounds.min));
  }
  if(!Number.isFinite(size)||!origin.every(n=>Number.isFinite(n)&&Math.abs(n)<=500))
    throw Error('日光中心超出 ±500 米，请手动设置覆盖范围。');
  const shift=difference(origin,camera.target);
  const lead=clamp(shift.reduce((total,n,i)=>total+axis[i]*n,0),-500,500);
  const offset=Math.hypot(...shift.map((n,i)=>n-lead*axis[i]));
  const near=Math.max(1,size*margin),width=Math.max(1,size*margin+2*offset);
  if(near>800||width>800)throw Error('近场超过 800 米，请缩小边距、对准主体或改用部件适配。');
  let far=Math.max(5,near*3,span*3);
  for(const part of model.objects){
    if(!part.visible)continue;
    let radius=0;
    if(part.terrain){
      const t=part.terrain;
      radius=.5*Math.hypot(part.shape*part.scale[0],t.length*part.scale[2]);
    }
    far=Math.max(far,2*(Math.hypot(...difference(part.position,origin))+radius));
  }
  return {pipeline:'physical',daylight:1,probe:origin.map(round),skySpan:round(near),
    shadowSpan:round(width),shadowLead:round(lead),farSpan:round(Math.min(2200,far))};
}

export function daylightSummary(model){
  if(!model.daylight||model.pipeline!=='physical')return null;
  return {origin:model.probe||[0,0,0],near:model.skySpan,far:Math.max(model.skySpan,model.farSpan),
    shadow:model.shadowSpan||model.skySpan,directions:model.skySamples,
    azimuth:model.lightAngle,altitude:model.sunTilt,temperature:model.sunTemperature,
    projection:{sky:model.cloudCast,banks:model.mistCast}};
}

export function checkDayFit(model,command,settings={}){
  if(command?.subject!==undefined&&!model.objects.some(o=>o.visible&&o.id===command.subject))throw Error('日光适配主体不存在或已隐藏。');
  if(['shadowSpan','shadowLead','farSpan','skySpan','probe'].some(k=>Object.hasOwn(settings,k))||
      settings.pipeline==='classic'||settings.daylight===0)throw Error('dayFit 与手动覆盖冲突，请选一种。');
}
