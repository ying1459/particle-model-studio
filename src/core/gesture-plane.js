import { normalizeWaterGesture, waterSample } from './water-gesture.js';
import { plateToScreen, screenToPlate } from './gesture-authoring.js';

// A two-point solve is a similarity, not a perspective corner pin. The shots
// most suited to it have two textured contacts fixed to the drawing surface.
export function solvePair([p,q],[a,b]) {
  const [x,y]=p,dx=q[0]-x,dy=q[1]-y,u=b[0]-a[0],v=b[1]-a[1];
  const d=dx*dx+dy*dy;
  if(d<64||Math.hypot(u,v)<8)throw Error('请将两个参考点分开。');
  const k=(u*dx+v*dy)/d,r=(v*dx-u*dy)/d;
  return [k,r,a[0]-k*x+r*y,a[1]-r*x-k*y];
}

export function reprojectGesture(g,plane,planeStart=0) {
  const out={...g,plane,planeStart};
  // Preserve observed image positions in all channels; only lingering water
  // should move with the camera. Bounds and procedural shapes stay in plate space.
  const move=(t,p)=>screenToPlate(plateToScreen(p,waterSample(g,'plane',t)),waterSample(out,'plane',t));
  if(!g.practice)out.tip=g.tip.map((p,i)=>move((g.tipStart+i)/g.fps,p));
  for(const key of ['palm','tipKeys','palmKeys','hands','outlines']){
    if(!g[key]?.length||key==='palm'&&g.practice)continue;
    out[key]=g[key].map(([time,...xy])=>{
      const row=[time];
      for(let i=0;i<xy.length;i+=2)row.push(...move(time,[xy[i],xy[i+1]]));
      return row;
    });
  }
  if(g.patches?.length)out.patches=g.patches.map(s=>({...s,points:s.points.map(p=>move(s.time,p))}));
  return normalizeWaterGesture(out);
}

export function solveBoardMotion(g,rows) {
  const first=rows[0],last=rows.at(-1);
  if(!first?.pair||rows.length<3)throw Error('请从有两个清晰锚点的画面开始。');
  const base=waterSample(g,'plane',first.t);
  const reference=first.pair.map(p=>screenToPlate(p,base));
  const observed=[];
  for(const row of rows){
    if(!row.pair)continue;
    const m=solvePair(reference,row.pair);
    const prev=observed.at(-1);
    if(prev){
      const dt=row.t-prev.t;
      const scale=Math.hypot(m[0],m[1])/Math.hypot(base[0],base[1]);
      const a=plateToScreen([640,360],prev.m),b=plateToScreen([640,360],m);
      if(scale<.55||scale>1.85||Math.hypot(a[0]-b[0],a[1]-b[1])>10+650*dt||
        Math.hypot(m[0]-prev.m[0],m[1]-prev.m[1])>.018+.74*dt)continue;
    }
    observed.push({t:row.t,m});
  }
  if(observed.length<.72*rows.length||last.t-observed.at(-1).t>.16||
    observed.some((r,i)=>i>0&&r.t-observed[i-1].t>Math.max(.28,2.1/g.fps))){
    throw Error('画布锚点丢失过久，未修改原有跟踪。请选对比更强的固定细节，或缩短工作段。');
  }
  const planeStart=Math.round(first.t*g.fps);
  const count=1+Math.round(last.t*g.fps)-planeStart;
  if(count>14401)throw Error('画布跟踪区间过长。');
  let j=1;
  const sampled=Array.from({length:count},(_,i)=>{
    const t=(i+planeStart)/g.fps;
    while(j<observed.length-1&&t>observed[j].t)j++;
    const a=observed[j-1],b=observed[j],w=Math.max(0,Math.min(1,(t-a.t)/(b.t-a.t)));
    return a.m.map((v,k)=>v+w*(b.m[k]-v));
  });
  const plane=sampled.map((m,i)=>!i||i===count-1?m:m.map((v,k)=>v*.6+(sampled[i-1][k]+sampled[i+1][k])*.2));
  return {gesture:reprojectGesture(g,plane,planeStart),detected:observed.length,total:rows.length};
}
