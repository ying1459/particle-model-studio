// Deterministic motion in metres and seconds. Shared by the editor, agent
// previews, GLB baking and every sub-frame of final rendering.
import { terrainGuide } from './elevation.js';
import { cameraAim } from './world-layers.js';
export const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
export const mix=(a,b,t)=>a+(b-a)*t;
const smooth=t=>t*t*(3-2*t);
const valid=(n,min,max)=>Number.isFinite(n)&&n>=min&&n<=max;
const copyVec=v=>Array.isArray(v)&&v.length===3&&v.every(n=>valid(n,-500,500))?v.slice():null;
const vecMix=(a,b,u)=>a.map((n,i)=>mix(n,b[i],u));
const distance=(a,b)=>Math.hypot(...a.map((n,i)=>n-b[i]));
const radians=angle=>angle*Math.PI/180;

export function normalizeRoute(value) {
  if(!value || value.enabled===false)return undefined;
  const {track='',roll=false,to=track?[0,0,0]:null,start=0,end=12,bend=0,spin=0,ease='linear',face=true}=value;
  if(typeof track!=='string'||(track&&!/^[\w-]{1,80}$/.test(track)))throw Error('路径部件编号无效。');
  const target=copyVec(to);
  if (!target || !valid(start,0,120) || !valid(end,.001,120) || end<=start ||
      !valid(bend,-100,100) || !valid(spin,-3600,3600) || !['linear','smooth','gravity'].includes(ease) ||typeof roll!=='boolean'||
      typeof face!=='boolean') throw Error('运动路线无效：检查终点坐标和起止时间。');
  return {to:target,start,end,bend,spin,ease,face,...(roll&&{roll}),...(track&&{track})};
}

export function normalizeShotCamera(value,ids) {
  if(!value)return undefined;
  const {keys=[],follow='',ease='smooth'}=value;
  if(!Array.isArray(keys)||keys.length>48||!['linear','smooth','spline'].includes(ease)||
      typeof follow!=='string'||(follow&&!ids.has(follow)))throw Error('镜头轨道或跟随对象无效。');
  const frames=keys.map(({time,position,target,fov=38})=>{
    if(!valid(time,0,120)||!copyVec(position)||!copyVec(target)||!valid(fov,8,100)||
      distance(position,target)<.001)throw Error('机位坐标、注视点或视角无效。');
    return { time,position:position.slice(),target:target.slice(),fov };
  }).sort((a,b)=>a.time-b.time);
  if(frames.some((item,i)=>i>0&&item.time-frames[i-1].time<1e-5))throw Error('同一时刻只能有一个镜头关键帧。');
  return frames.length||follow ? { keys:frames,follow,ease } : undefined;
}

// Equal arc length samples prevent a curved path from speeding up at its ends.
// The small table is invalidated by a transform or a path edit, not by time.
const routeCache=new WeakMap();
// Guide geometry stays in the project once. A tracked actor uses its own
// position as an offset in world metres; a change to the rail drives both
// mesh and motion. No executable expressions or cyclic references in .pms.
const guides=new WeakMap();
export function linkTracks(model) {
  for(const o of model.objects)if(o.motion?.track){
    const rail=model.objects.find(p=>p.id===o.motion.track);
    if(rail?.type!=='sweep'||rail.motion||rail.repeat||rail.scatter||rail.along||rail.buoy)throw Error(o.name+' 的路径需要一个没有运动或阵列的扫掠部件。');
    guides.set(o,rail);
  }
}
export function sampleRail(o) {
  const points=o.rail;
  if(!o.smooth||points.length<3)return points.map(p=>p.slice());
  const result=[points[0].slice()];
  for(let i=1;i<points.length;i++) {
    const b=points[i-1],c=points[i];
    const a=points[i-2]||b.map((v,j)=>2*v-c[j]);
    const d=points[i+1]||c.map((v,j)=>2*v-b[j]);
    const u=Math.sqrt(distance(a,b)),v=Math.sqrt(distance(b,c)),w=Math.sqrt(distance(c,d));
    // Non-uniform centripetal Hermite tangents at the span endpoints.
    const m=b.map((x,j)=>v*((x-a[j])/u-(c[j]-a[j])/(u+v)+(c[j]-x)/v));
    const n=c.map((x,j)=>v*((x-b[j])/v-(d[j]-b[j])/(v+w)+(d[j]-x)/w));
    for(let j=1;j<=o.detail;j++){
      const t=j/o.detail,s=1-t;
      result.push(b.map((x,k)=>s*s*(1+2*t)*x+t*t*(1+2*s)*c[k]+s*t*(s*m[k]-t*n[k])));
    }
  }
  return result;
}
function trackCurve(o,rail) {
  const signature=JSON.stringify([o.position,rail.rail,rail.detail,rail.smooth,rail.position,rail.rotation,rail.scale]);
  if(routeCache.get(o)?.signature===signature)return routeCache.get(o);
  const [rx,ry,rz]=rail.rotation.map(radians);
  const pts=sampleRail(rail).map(point=>{
    let [x,y,z]=point.map((p,i)=>p*rail.scale[i]);
    [x,y]=[x*Math.cos(rz)-y*Math.sin(rz),x*Math.sin(rz)+y*Math.cos(rz)];
    [x,z]=[x*Math.cos(ry)+z*Math.sin(ry),z*Math.cos(ry)-x*Math.sin(ry)];
    [y,z]=[y*Math.cos(rx)-z*Math.sin(rx),y*Math.sin(rx)+z*Math.cos(rx)];
    return [x,y,z].map((v,i)=>v+rail.position[i]+o.position[i]);
  });
  const table=[0];
  for(let i=1;i<pts.length;i++)table.push(table[i-1]+distance(pts[i-1],pts[i]));
  const length=table.at(-1);
  function sample(fraction){
    const d=length*fraction;
    let a=0,b=pts.length-1;
    while(b-a>1){const k=(a+b)>>1;if(table[k]<=d)a=k;else b=k;}
    const t=(d-table[a])/Math.max(1e-8,table[b]-table[a]);
    const dx=pts[b][0]-pts[a][0],dz=pts[b][2]-pts[a][2];
    return {position:vecMix(pts[a],pts[b],t),distance:d,yaw:Math.hypot(dx,dz)<1e-7?0:Math.atan2(-dz,dx)};
  }
  const built={signature,length,sample};
  routeCache.set(o,built);return built;
}
export function guideSamples(rail,along) {
  const {start=0,end=1,count}=along,land=rail.type==='terrain';
  const track=land?terrainGuide(rail,along):trackCurve({position:[0,0,0]},rail);
  const dt=land?Math.max(.0001,.46*(end-start)/Math.max(1,count-1)):.001;
  return Array.from({length:count},(_,index)=>{
    const f=count>1?start+(end-start)*index/(count-1):start;
    const p=track.sample(f);
    const a=track.sample(Math.max(0,f-dt)).position,b=track.sample(Math.min(1,f+dt)).position;
    const dx=b[0]-a[0],dy=b[1]-a[1],dz=b[2]-a[2];
    return {position:p.position,yaw:land?Math.atan2(-dz,dx):p.yaw,tilt:Math.atan2(dy,Math.hypot(dx,dz))};
  });
}
function curve(object) {
  if(object.motion.track&&guides.has(object))return trackCurve(object,guides.get(object));
  const {position:from,motion:{to,bend}}=object;
  const signature=from.join()+':'+to.join()+':'+bend;
  if(routeCache.get(object)?.signature===signature)return routeCache.get(object);
  const dx=to[0]-from[0],dz=to[2]-from[2],len=Math.hypot(dx,dz);
  const nx=len>1e-6?-dz/len:0,nz=len>1e-6?dx/len:0;
  function point(u){
    const offset=4*bend*u*(1-u);
    return [mix(from[0],to[0],u)+nx*offset,mix(from[1],to[1],u),mix(from[2],to[2],u)+nz*offset];
  }
  let last=point(0);
  const table=[0];
  for(let i=1;i<=80;i++){
    const sample=point(i/80);
    table.push(table[i-1]+distance(last,sample));
    last=sample;
  }
  const length=table.at(-1);
  function sample(fraction) {
    const d=length*fraction;
    let low=0,high=80;
    while(high-low>1) {
      const mid=(low+high)>>1;
      if(table[mid]<=d)low=mid;else high=mid;
    }
    const u=(low+(d-table[low])/Math.max(1e-8,table[high]-table[low]))/80;
    const tangent=4*bend*(1-2*u);
    return {position:point(u),distance:d,yaw:len<1e-6?0:Math.atan2(-(dz+nz*tangent),dx+nx*tangent)};
  }
  const result={length,sample,signature};
  routeCache.set(object,result);
  return result;
}

// Convert equal-distance samples to a downhill timing curve. Gravitational
// potential sets relative speeds; normalize to the author's event endpoints.
// This is a constrained path, not a free-flight rigid-body simulation.
function falling(path,u) {
  const n=128;
  if(!path.timing){
    const table=new Float64Array(n+1);
    const y=path.sample(0).position[1];
    for(let i=1;i<=n;i++){
      const h=path.sample((i-.5)/n).position[1];
      const speed=Math.sqrt(Math.max(.09,1+19.62*(y-h)));
      table[i]=table[i-1]+1/speed;
    }
    for(let i=1;i<=n;i++)table[i]/=table[n];
    path.timing=table;
  }
  const table=path.timing;
  let i=0;while(i<n-1&&table[i+1]<=u)i++;
  const rate=1/(n*(table[i+1]-table[i]));
  return [i/n+(u-table[i])*rate,rate];
}

export function actorAt(object,time,pace=1) {
  const motion=object.motion;
  if (motion) {
    const duration=motion.end-motion.start;
    const u=clamp((time-motion.start)/duration,0,1);
    const path=curve(object);
    const [t,derivative]=motion.ease==='gravity'?falling(path,u):motion.ease==='smooth'?[smooth(u),6*u*(1-u)]:[u,1];
    const point=path.sample(t);
    return {
      position:point.position,yaw:(motion.face?point.yaw:0)+radians(motion.spin*t),
      ...(motion.roll&&{roll:-point.distance/(.57*object.scale[1])}),
      distance:point.distance, speed:time<motion.start||time>motion.end?0:path.length/duration*derivative,
      travel:path.length, average:path.length/duration
    };
  }
  if(object.type==='walker') {
    const amount=time*object.shape*pace;
    const yaw=radians(object.rotation[1]);
    const [x,y,z]=object.position;
    return {position:[x+Math.cos(yaw)*amount,y,z-Math.sin(yaw)*amount],
      yaw:object.shape<0?Math.PI:0, distance:Math.abs(amount),speed:Math.abs(object.shape*pace)};
  }
  return {position:object.position.slice(),yaw:0,distance:0,speed:0};
}

// Shape-preserving cubic interpolation. Tangents share time units on both
// sides of a key, avoiding a complete camera stop at every intermediate key.
function interpolateKey(keys,i,t,read){
  const a=keys[i],b=keys[i+1];
  if(!b||!t)return read(a);
  const h=b.time-a.time,y=read(a),z=read(b);
  const slope=k=>(read(keys[k+1])-read(keys[k]))/(keys[k+1].time-keys[k].time);
  const tangent=k=>{
    if(!k||k===keys.length-1)return 0;
    const p=slope(k-1),q=slope(k);
    if(p*q<=0)return 0;
    const l=keys[k].time-keys[k-1].time,r=keys[k+1].time-keys[k].time;
    return 3*(l+r)/((2*r+l)/p+(2*l+r)/q);
  };
  const s=1-t;
  return y*s*s*(1+2*t)+z*t*t*(1+2*s)+h*s*t*(s*tangent(i)-t*tangent(i+1));
}

export function shotAt(scene,time,actualAnchor=null) {
  const {keys=[],follow,ease}=scene.camera||{};
  const drift=scene.travel*(time/scene.duration-.5);
  let position=[drift,scene.cameraHeight,scene.distance];
  let target=[drift,cameraAim(scene),0],fov=scene.fov;
  if(keys.length) {
    const i=Math.max(0,keys.findLastIndex(key=>key.time<=time));
    const a=keys[i],b=keys[i+1]||a;
    const t=clamp((time-a.time)/Math.max(.0001,b.time-a.time),0,1);
    const u=ease==='smooth'?smooth(t):t;
    position=vecMix(a.position,b.position,u);
    target=vecMix(a.target,b.target,u);
    fov=mix(a.fov,b.fov,u);
    if(ease==='spline'){
      position=[0,1,2].map(k=>interpolateKey(keys,i,t,p=>p.position[k]));
      target=[0,1,2].map(k=>interpolateKey(keys,i,t,p=>p.target[k]));
      fov=interpolateKey(keys,i,t,p=>p.fov);
    }
  }
  if (follow) {
    const subject=scene.objects.find(o=>o.id===follow);
    if (subject) {
      const current=actualAnchor??actorAt(subject,time,scene.pace).position;
      const start=actorAt(subject,0,scene.pace).position;
      const delta=current.map((n,i)=>n-start[i]);
      position=position.map((n,i)=>n+delta[i]);
      target=target.map((n,i)=>n+delta[i]);
    }
  }
  return {position,target,fov};
}
