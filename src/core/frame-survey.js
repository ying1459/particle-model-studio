import { shotAt } from './scene-motion.js';
import { sceneTimeline } from './studio-transport.js';
import { terrainSampler } from './elevation.js';

const round=x=>+x.toFixed(6);
const normalized=v=>{const len=Math.hypot(...v);return v.map(x=>x/len);};
const rad=Math.PI/180;

// Coordinates are fractions of the active gate, (0,0) upper left. Use the
// centre of the shutter and pupil, not the first jittered AA sub-sample.
export function sensorRays(scene,frame){
  const timeline=sceneTimeline(scene.duration,scene.fps);
  frame??=timeline.frameAt(scene.seconds);
  if(!Number.isInteger(frame)||frame<1||frame>timeline.frames)throw Error('画面测量帧超出镜头时长。');
  if(scene.camera?.follow&&scene.objects.find(o=>o.id===scene.camera.follow)?.buoy?.release==='ballistic')
    throw Error('抛落跟随机位需要实际物理解算，画面测量请使用普通机位。');
  const time=timeline.timeAt(frame);
  const {position:eye,target,fov}=shotAt(scene,time);
  const delta=target.map((x,i)=>x-eye[i]);
  if(Math.hypot(...delta)<1e-10)delta[2]=-1;
  if(delta[0]===0&&delta[2]===0)delta[2]=-.0001*Math.abs(delta[1]);
  const forward=normalized(delta);
  const side=normalized([-forward[2],0,forward[0]]);
  const up=[-side[2]*forward[1],side[2]*forward[0]-side[0]*forward[2],side[0]*forward[1]];
  const scale=Math.tan(.5*rad*fov),ratio=scene.width/scene.height;
  const roll=(scene.filmRoll||0)*rad,c=Math.cos(roll),s=Math.sin(roll);
  function at(u,v){
    const x=(u-.5+(scene.filmShiftX||0))*2*scale*ratio;
    const y=(.5-v+(scene.filmShiftY||0))*2*scale;
    return forward.map((q,i)=>q+(c*x-s*y)*side[i]+(s*x+c*y)*up[i]);
  }
  return {frame,time,eye,at};
}

export const measurableTile=o=>o.visible&&!!o.terrain&&!o.motion&&!o.rotation[0]&&!o.rotation[2];
function tileProbe(o,eye){
  const surface=terrainSampler(o),{nx,nz,X,Z,point}=surface;
  const a=rad*o.rotation[1],c=Math.cos(a),s=Math.sin(a);
  const {scale:[sx,sy,sz],position,shape:w,terrain:{length:l}}=o;
  const convert=([x,y,z])=>[(x*c-z*s)/sx,y/sy,(x*s+z*c)/sz];
  const [x,y,z]=convert(eye.map((q,i)=>q-position[i]));
  const u=(x/w+.5)*nx,v=(z/l+.5)*nz;
  const cache=new Map();
  const height=(i,j)=>{
    const k=(nx+1)*j+i;
    if(!cache.has(k))cache.set(k,Math.fround(point(X(i),Z(j))));
    return cache.get(k);
  };
  return (ray,near,far)=>{
    const [dx,dy,dz]=convert(ray),du=nx*dx/w,dv=nz*dz/l;
    for(const [pos,step,n] of [[u,du,nx],[v,dv,nz]]){
      if(Math.abs(step)<1e-12){
        if(pos<0||pos>n)return null;
        continue;
      }
      const a=-pos/step,b=(n-pos)/step;
      near=Math.max(near,Math.min(a,b));far=Math.min(far,Math.max(a,b));
    }
    if(far<near)return null;
    // Traverse only the cells pierced by this ray, in front-to-back order.
    // Both faces use the same diagonal as buildTerrain and terrainSampler.
    const first=(k,dir,n)=>Math.min(n-1,Math.max(0,dir<0?Math.ceil(k)-1:Math.floor(k)));
    let i=first(u+du*near,du,nx),j=first(v+dv*near,dv,nz);
    for(let m=0;m<nx+nz+2&&i>=0&&i<nx&&j>=0&&j<nz&&near<=far+1e-7;m++){
      const a=height(i,j),b=height(i+1,j),d=height(i,j+1),f=height(i+1,j+1);
      const nextX=Math.abs(du)<1e-12?Infinity:(i+(du>0?1:0)-u)/du;
      const nextZ=Math.abs(dv)<1e-12?Infinity:(j+(dv>0?1:0)-v)/dv;
      const end=Math.min(far,nextX,nextZ);
      let found=Infinity,gx=0,gz=0;
      for(let t=0;t<=1;t++){
        const gu=t?f-d:b-a,gv=t?f-b:d-a;
        const denom=dy-gu*du-gv*dv;
        if(Math.abs(denom)<1e-13)continue;
        const k=((t?f:a)-y+gu*(u-i-t)+gv*(v-j-t))/denom;
        if(k<near-1e-7||k>end+1e-7||k>=found)continue;
        const diag=(u+du*k-i)+(v+dv*k-j)-1;
        if(t?diag<-.0000001:diag>.0000001)continue;
        found=k;gx=-gu*nx*sy/(w*sx);gz=-gv*nz*sy/(l*sz);
      }
      if(Number.isFinite(found)){
        const normal=normalized([gx*c+gz*s,1,gz*c-gx*s]);
        return {depth:found,id:o.id,local:[x+dx*found,y+dy*found,z+dz*found].map(round),
          grid:[(u+du*found)/nx*(o.terrain.heights[0].length-1),(v+dv*found)/nz*(o.terrain.heights.length-1)].map(round),
          normal:normal.map(round),slope:round(Math.acos(Math.min(1,normal[1]))/rad)};
      }
      if(end>=far)break;
      if(nextX<=nextZ)i+=Math.sign(du);
      if(nextZ<=nextX)j+=Math.sign(dv);
      near=end;
    }
    return null;
  };
}

// Reuse a probe for a sequence of clicks. No renderer, imported mesh, depth
// readback or reference-image pixels are involved in the intersection.
export function frameProbe(scene,{frame,id,axis,level}={}){
  const lens=sensorRays(scene,frame);
  if(axis!==undefined&&(!['x','y','z'].includes(axis)||id!==undefined||!Number.isFinite(level)||Math.abs(level)>3000))
    throw Error('请指定 X、Y 或 Z 平面及 ±3000 米内的位置，或单独指定地形。');
  if(axis===undefined&&level!==undefined)throw Error('平面位置需要对应轴。');
  const coordinate=axis?'xyz'.indexOf(axis):-1;
  const tiles=axis?[]:scene.objects.filter(o=>measurableTile(o)&&(id===undefined||o.id===id)).map(o=>tileProbe(o,lens.eye));
  if(!axis&&!tiles.length)throw Error('请选择可见、静止且未倾斜的地形，或改用坐标平面。');
  function sample(uv){
    if(!Array.isArray(uv)||uv.length!==2||uv.some(x=>!Number.isFinite(x)||x<0||x>1))throw Error('画面坐标为 0–1 的 [U,V]，左上为原点。');
    const ray=lens.at(...uv);
    let hit;
    if(axis){
      const t=(level-lens.eye[coordinate])/ray[coordinate];
      if(t>=.08&&t<=1450)hit={depth:t};
    }else for(const trace of tiles){
      const next=trace(ray,.08,hit?.depth??1450);
      if(next&&(!hit||next.depth<hit.depth))hit=next;
    }
    if(!hit)return {uv,miss:true};
    const {depth,...extra}=hit;
    return {uv,...extra,point:lens.eye.map((q,i)=>round(q+depth*ray[i])),focusDistance:round(depth),distance:round(Math.hypot(...ray)*depth)};
  }
  return {frame:lens.frame,time:lens.time,eye:lens.eye,unit:'m',...(axis&&{axis,level}),sample};
}
export function surveyFrame(scene,query){
  if(!Array.isArray(query?.points)||!query.points.length||query.points.length>128)throw Error('请提供 1–128 个画面坐标。');
  const {sample,...info}=frameProbe(scene,query);
  return {...info,points:query.points.map(sample)};
}
