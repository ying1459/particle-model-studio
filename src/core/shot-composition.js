import { sceneTimeline } from './studio-transport.js';
import { actorAt } from './scene-motion.js';

export const COMPOSITIONS = Object.freeze({
  frame:'静态取景', push:'缓慢推进', follow:'跟随主体', orbit:'弧线环绕'
});

const deg=angle=>angle*Math.PI/180;
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const round=n=>Number(n.toFixed(6));

// Frame the actual geometry, not a hand-tuned distance for one sample scene.
// Both landscape and portrait must contain all eight corners. Camera keys
// are regular editable keys after creation; no script is saved in a project.
export function composeShot(scene,guide,measure) {
  const {style='frame',subject=scene.selected,fill=.76,arc=84,tilt=style==='follow'?3:11,fov=32}=guide;
  const actor=scene.objects.find(o=>o.id===subject);
  if(!actor?.visible)throw Error('自动取景需要一个可见的主体。');
  if(!Object.hasOwn(COMPOSITIONS,style))throw Error('未知运镜方式。');
  if(!measure)throw Error('自动取景需要测量模型。');
  const {min,max}=measure(actor,scene,undefined,{absolute:style==='frame'});
  if(![...min,...max].every(Number.isFinite))throw Error('主体没有可用的空间范围。');
  const target=min.map((v,i)=>(v+max[i])/2);
  const half=max.map((v,i)=>(v-min[i])/2);
  const angle=guide.angle??(style==='orbit'?-arc*.5:0);
  const span=style==='orbit'?arc:0;
  const end=sceneTimeline(scene.duration,scene.fps).lastTime;
  const segments=end===0?0:style==='push'?1:style==='orbit'?Math.max(2,Math.ceil(Math.abs(span)/9)):0;
  const slope=Math.tan(deg(fov)*.5)*fill,aspect=scene.width/scene.height;
  const elevation=deg(tilt),se=Math.sin(elevation),ce=Math.cos(elevation);
  const basis=yaw=>{
    const sn=Math.sin(deg(yaw)),cs=Math.cos(deg(yaw));
    return {eye:[sn*ce,se,cs*ce],right:[cs,0,-sn],up:[-sn*se,ce,-cs*se]};
  };
  let distance=.28;
  for(let i=0;i<=Math.max(1,segments*2);i++){
    const {eye,right,up}=basis(angle+span*i/Math.max(1,segments*2));
    for(let j=0;j<8;j++){
      const p=half.map((n,k)=>(j&(1<<k))?n:-n);
      const depth=dot(p,eye);
      distance=Math.max(distance,depth+.12,depth+Math.max(Math.abs(dot(p,right))/aspect,Math.abs(dot(p,up)))/slope);
    }
  }
  const keys=[];
  for(let i=0;i<=segments;i++){
    const u=i/Math.max(1,segments);
    const {eye}=basis(angle+span*u);
    const d=distance*(style==='push'?1.49-.49*u:1)*(segments>1?1.005:1);
    const position=target.map((n,k)=>round(n+eye[k]*d));
    if([...position,...target].some(n=>Math.abs(n)>500))throw Error('主体距原点太远或过大，请移近或缩小后取景。');
    keys.push({time:end*u,position,target:target.map(round),fov});
  }
  return {follow:style==='frame'?'':actor.id,ease:style==='push'?'smooth':'linear',keys};
}

// A duration edit normally trims/extends the timeline. Retiming is a separate
// explicit command: stretch path and camera times, preserving spatial edits.
export function retimeShot(scene,duration) {
  const ratio=duration/scene.duration;
  const retime=t=>t*ratio;
  const times=[...(scene.camera?.keys||[]).map(k=>k.time),...scene.objects.flatMap(o=>o.motion?[o.motion.end]:o.surface?.impulses.map(hit=>hit.time)||[])];
  for(const keys of Object.values(scene.curves||{}))for(const key of keys)times.push(key.time);
  // With a recorded source clock, keys in the take remain in source
  // seconds. Only the edit time of the clock envelope is stretched.
  if(!scene.curves?.touchTime)for(const o of scene.objects)for(const key of o.touch?.track||[])times.push(key.time);
  if(times.some(t=>retime(t)>120+1e-7))throw Error('等比伸缩后的路线或机位超出 120 秒。');
  for(const k of scene.camera?.keys||[])k.time=Math.min(120,retime(k.time));
  for(const actor of scene.objects)if(actor.motion){
    actor.motion.start=retime(actor.motion.start);
    actor.motion.end=Math.min(120,retime(actor.motion.end));
  }
  for(const {surface} of scene.objects)if(surface)for(const hit of surface.impulses)hit.time=Math.min(120,retime(hit.time));
  for(const keys of Object.values(scene.curves||{}))for(const key of keys)key.time=Math.min(120,retime(key.time));
  if(!scene.curves?.touchTime)for(const o of scene.objects)for(const key of o.touch?.track||[])key.time=Math.min(120,retime(key.time));
  scene.seconds=retime(scene.seconds);
  scene.duration=duration;
}

// Convert sampled model bounds to the actor's starting coordinate system.
// The look-at point follows translation but does not bob with every footstep.
export function relativeBounds(actor,scene,measure,{absolute=false}={}) {
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  const start=actorAt(actor,0,scene.pace).position;
  const times=new Set([0]);
  if(actor.motion||actor.type==='walker'||actor.type==='asset'||actor.sim||actor.buoy||actor.surface) {
    const count=actor.sim||actor.buoy?16:actor.motion?.track?24:8;
    for(let i=1;i<=count;i++)times.add(scene.duration*i/count);
    if(actor.motion){
      const a=Math.min(scene.duration,actor.motion.start),b=Math.min(scene.duration,actor.motion.end);
      for(let i=0;i<=count;i++)times.add(a+(b-a)*i/count);
    }
  }
  for(const t of Array.from(times).sort((a,b)=>a-b)) {
    const box=measure(t);
    const anchor=absolute?start:box.anchor||actorAt(actor,t,scene.pace).position;
    for(let i=0;i<3;i++){
      const shift=start[i]-anchor[i];
      min[i]=Math.min(min[i],box.min[i]+shift);max[i]=Math.max(max[i],box.max[i]+shift);
    }
  }
  return {min,max};
}
