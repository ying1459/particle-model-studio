import { fields, list, num } from './form-tools.js';
import { weatheredSurface } from './weathering.js';
import { changeCoverKind, landSteps, LAND_LIMITS, normalizeLand, landBudget, COVER_COST } from './landform.js';

export const saturate=x=>Math.max(0,Math.min(1,x));
const tau=Math.PI*2;
const smooth=t=>t*t*(3-2*t);
const mix=(a,b,t)=>a+(b-a)*t;
export { rng,noiseField } from './field-noise.js';
import { rng,noiseField } from './field-noise.js';
// Uniform Catmull-Rom: points are actual height constraints, not weights.
function cubic(a,b,c,d,t){
  return b+.5*t*((c-a)+t*((2*a-5*b+4*c-d)+t*(3*(b-c)+d-a)));
}
export function gridHeight(grid,u,v){
  const m=grid[0].length-1,n=grid.length-1;
  const x=saturate(u)*m,z=saturate(v)*n,i=Math.min(m-1,Math.floor(x)),j=Math.min(n-1,Math.floor(z));
  const lo=Math.max(i-1,0),hi=Math.min(m,i+2);
  const row=r=>cubic(r[lo],r[i],r[i+1],r[hi],x-i);
  return cubic(row(grid[Math.max(j-1,0)]),row(grid[j]),row(grid[j+1]),row(grid[Math.min(j+2,n)]),z-j);
}

// Data-only sculpting primitives used by the viewport editor. Resample the
// control surface, never the displaced terrain, to avoid adding noise twice.
export function resizeHeights(grid,columns,rows){
  if(![columns,rows].every(n=>Number.isInteger(n)&&n>=2&&n<=LAND_LIMITS.axis))throw Error('高程网格每边为 2–33 点。');
  return Array.from({length:rows},(_,z)=>Array.from({length:columns},(_,x)=>
    Math.min(500,Math.max(-500,+gridHeight(grid,x/(columns-1),z/(rows-1)).toFixed(4)))));
}
export function stampHeight(grid,{x,z,radius,tool,strength,level}){
  return grid.map((row,j)=>row.map((h,i)=>{
    const d=Math.hypot(x-i,z-j);
    if(d>=radius)return h;
    const a=1-smooth(d/radius);
    const hi=grid[Math.max(0,j-1)][i],lo=grid[Math.min(grid.length-1,j+1)][i];
    const mean=(hi+lo+row[Math.max(0,i-1)]+row[Math.min(row.length-1,i+1)])*.25;
    const y=tool==='smooth'?mix(h,mean,a):tool==='level'?mix(h,level,a):h+a*strength*(tool==='lower'?-1:1);
    return Math.min(500,Math.max(-500,+y.toFixed(4)))||0;
  }));
}


// Shot commands, not persisted operators. Address a single layer without
// round-tripping a whole hillside. Never guess when names are ambiguous.
export function landChanges(input,width){
  const {patchLayers,patchPads,patchPaths,stamps,...base}=input;
  const result=normalizeLand(base);
  function edit(target,patches,key,max){
    if(patches===undefined)return;
    const touched=new Set();
    for(const patch of list(patches,1,max,'地形差量')){
      const token=patch?.[key];
      if(!token||typeof token!=='string'||touched.has(token))throw Error('地形差量缺少或重复标识：'+(token||key));
      touched.add(token);
      const {op='edit',...values}=patch;
      const hits=target.filter(p=>p[key]===token);
      if(op==='add'){
        if(hits.length)throw Error('已有同名项：'+token);
        target.push(values);
      }else{
        if(hits.length!==1)throw Error('地形差量需要唯一匹配：'+token);
        if(op==='edit'){
          // Drop obsolete branch-only parameters, never unknown fields in
          // the incoming patch: those are still checked by normalizeLand.
          const prior=target===result.layers&&Object.hasOwn(values,'kind')?changeCoverKind(hits[0],values.kind):hits[0];
          target[target.indexOf(hits[0])]=Object.assign(prior,values);
        }else if(op==='remove'&&Object.keys(values).length===1)target.splice(target.indexOf(hits[0]),1);
        else throw Error('无效的地形差量。删除时只传标识和 op。');
      }
    }
  }
  edit(result.layers,patchLayers,'name',LAND_LIMITS.layers);
  edit(result.pads,patchPads,'name',LAND_LIMITS.pads);
  edit(result.paths,patchPaths,'id',LAND_LIMITS.paths);
  if(stamps!==undefined)for(const stamp of list(stamps,1,128,'高程笔触')){
    fields(stamp,['tool','x','z','radius','level','strength'],'高程笔触');
    const {tool,radius=1.65,level=0,strength=.5}=stamp;
    if(!['raise','lower','level','smooth'].includes(tool))throw Error('未知地形笔刷。');
    const grid=result.heights;
    const x=(num(stamp.x,-width*.5,width*.5,'落笔 X')/width+.5)*(grid[0].length-1);
    const z=(num(stamp.z,-result.length*.5,result.length*.5,'落笔 Z')/result.length+.5)*(grid.length-1);
    result.heights=stampHeight(grid,{x,z,tool,radius:num(radius,.75,16,'笔刷半径'),
      level:num(level,-500,500,'笔刷标高'),strength:num(strength,.001,100,'笔刷力度')});
  }
  return result;
}

function falloff(d,edge){
  return d<=0?1:d>=edge?0:1-smooth(d/edge);
}
export function regionWeight(o,x,z){
  const a=o.angle*Math.PI/180,c=Math.cos(a),s=Math.sin(a),dx=x-o.x,dz=z-o.z;
  const u=dx*c-dz*s,v=dx*s+dz*c,w=o.width*.5,l=o.length*.5;
  const d=o.oval?(Math.hypot(u/w,v/l)-1)*Math.min(w,l):Math.max(Math.abs(u)-w,Math.abs(v)-l);
  return falloff(d,o.feather);
}
function stroke(path){
  const segments=[],{points,feather}=path,r=path.width*.5,reach=r+feather;
  for(let i=1;i<points.length;i++){
    const [x,z]=points[i-1],[ex,ez]=points[i],dx=ex-x,dz=ez-z;
    segments.push({x,z,dx,dz,k:1/Math.max(1e-14,dx*dx+dz*dz),
      l:Math.min(x,ex)-reach,h:Math.max(x,ex)+reach,b:Math.min(z,ez)-reach,t:Math.max(z,ez)+reach});
  }
  return (x,z)=>{
    let best=Infinity;
    for(const s of segments){
      if(x<s.l||x>s.h||z<s.b||z>s.t)continue;
      const dx=x-s.x,dz=z-s.z,u=saturate((dx*s.dx+dz*s.dz)*s.k);
      const a=dx-u*s.dx,b=dz-u*s.dz;
      best=Math.min(best,a*a+b*b);
    }
    return falloff(Math.sqrt(best)-r,feather);
  };
}
export function terrainSampler(part){
  const t=part.terrain,width=part.shape,length=t.length,[nx,nz]=landSteps(width,t);
  const noise=noiseField(t.seed),a=t.bearing*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
  const pads=t.pads.filter(p=>p.enabled),paths=t.paths.filter(p=>p.enabled).map(p=>({p,weight:stroke(p)}));
  function displace(x,z){
    if(!t.relief)return 0;
    let u=(x*c-z*s)/(t.period*t.stretch)+3.13,v=(z*c+x*s)/t.period+7.71;
    if(t.warp){
      const f=noise(.76*u+20,.76*v+9)+.23*noise(u*2.8,v*2.8);
      const g=noise(.76*u+77,.76*v-13)+.23*noise(u*2.8+10,v*2.8+15);
      u+=f*t.warp;v+=g*t.warp;
    }
    let h=0,amp=1,weight=1;
    for(let i=0;i<t.octaves;i++){
      const n=noise(u,v),r=1-Math.min(1,Math.abs(n));
      h+=amp*mix(n,(r*r-.48)*1.6*weight,t.ridge);
      weight=.53+.75*r;
      const k=1.98*u+.48*v+8.27;
      v=1.98*v-.48*u-12.35;u=k;amp*=t.persistence;
    }
    return h*t.relief;
  }
  const substrate=weatheredSurface(t,width,nx,nz,(x,z)=>
    gridHeight(t.heights,x/width+.5,z/length+.5)+displace(x,z));
  function point(x,z,out){
    let y=substrate(x,z);
    for(const p of pads)if(p.level)y=mix(y,p.height,regionWeight(p,x,z));
    for(let i=0;i<paths.length;i++){
      const b=paths[i],k=b.weight(x,z);
      y+=k*b.p.cut;
      if(out)out[i]=b.p.paint?k:0;
    }
    return y;
  }
  function density(x,z){
    let k=1;
    for(const p of pads)if(p.clear)k*=1-regionWeight(p,x,z);
    for(const b of paths)if(b.p.clear)k*=1-b.weight(x,z);
    return k;
  }
  const X=i=>(i/nx-.5)*width,Z=j=>(j/nz-.5)*length;
  const at=(i,j)=>point(X(i),Z(j));
  // Intersect the exact same two triangles used by the visible mesh.
  function sample(x,z,values,normal){
    if(Math.abs(x)>width*.5+1e-9||Math.abs(z)>length*.5+1e-9)return null;
    const fx=saturate(x/width+.5)*nx,fz=saturate(z/length+.5)*nz;
    const i=Math.min(nx-1,Math.floor(fx)),j=Math.min(nz-1,Math.floor(fz)),k=i+j*(nx+1),u=fx-i,v=fz-j;
    const b=values?values[k+1]:at(i+1,j),d=values?values[k+nx+1]:at(i,j+1);
    let y,dx,dz;
    if(u+v<=1){
      const a=values?values[k]:at(i,j);
      dx=b-a;dz=d-a;y=a+u*dx+v*dz;
    }else{
      const f=values?values[k+nx+2]:at(i+1,j+1);
      dx=f-d;dz=f-b;y=f+(u-1)*dx+(v-1)*dz;
    }
    if(normal){
      const vx=-dx*nx/width,vz=-dz*nz/length,len=1/Math.sqrt(1+vx*vx+vz*vz);
      normal[0]=vx*len;normal[1]=len;normal[2]=vz*len;
    }
    return y;
  }
  return {X,Z,nx,nz,sample,point,density,paths,noise};
}
export function worldElevation(o,x,z,sampler=terrainSampler(o)){
  if(o.motion||o.rotation[0]||o.rotation[2])throw Error('请使用静止且未绕 X、Z 倾斜的地形。');
  const a=o.rotation[1]*Math.PI/180,c=Math.cos(a),s=Math.sin(a),dx=x-o.position[0],dz=z-o.position[2];
  const y=sampler.sample((dx*c-dz*s)/o.scale[0],(dz*c+dx*s)/o.scale[2]);
  if(y===null)throw Error('落点超出地形边界。');
  return y*o.scale[1]+o.position[1];
}



// Evaluate the same lattice for offline scattering and editor checks. The
// Float32 conversion is the same as uploading a rendered elevation mesh.
export function sampledLattice(field){
  const {nx,nz,X,Z,point}=field;
  const data=new Float32Array((nx+1)*(nz+1));
  for(let j=0,k=0;j<=nz;j++)for(let i=0;i<=nx;i++)data[k++]=point(X(i),Z(j));
  return data;
}
export const coverSeed=(part,layer)=>layer.seed+Math.imul(part.terrain.seed,241);

// Keep the acceptance test and RNG consumption identical for the renderer,
// the editor's distribution map and the command line's dry-run report.
export function coverSamples(part,layer,sampler,heights,visit){
  const {sample,density,noise}=sampler;
  const {count,seed,minY,maxY,variation,cluster,patch,respect}=layer;
  const cos=Math.cos(layer.slope*Math.PI/180),key=coverSeed(part,layer),random=rng(key);
  let quota=0;
  const regions=[layer,...(layer.zones||[])].map((zone,index)=>{
    const {x,z,angle,oval,feather}=zone;
    const theta=angle*Math.PI/180;
    if(index)quota+=zone.share;
    return {x,z,oval,feather,c:Math.cos(theta),s:Math.sin(theta),enabled:zone.enabled,limit:quota,
      width:zone.width||part.shape,length:zone.length||part.terrain.length,scale:index?zone.scale:1,
      stats:{name:zone.name,attempts:0,placed:0}};
  });
  const normal=new Float32Array(3);
  const rejected={outside:0,height:0,slope:0,mask:0,edge:0,cluster:0};
  let placed=0;
  for(let i=0;i<count;i++){
    // Stable candidates: masks, edits to slope and changes to the amount
    // must not shuffle the surviving locations.
    const a=random(),b=random(),chance=random(),spin=random(),k=random(),l=random(),v=random(),extra=random();
    let region=regions[0];
    if(regions.length>1){
      // A separate low-discrepancy coordinate: no extra draws from the
      // seeded position stream and no reseeding when the count changes.
      const slot=((i*.6180339887498949+.5+key*.0000763)%1)*100;
      for(let j=1;j<regions.length;j++)if(slot<regions[j].limit){
        if(regions[j].enabled)region=regions[j];
        break;
      }
    }
    region.stats.attempts++;
    const {x,z,oval,feather,width,length,c,s,scale}=region;
    const dx=oval?Math.sqrt(a)*Math.cos(tau*b):a*2-1,dz=oval?Math.sqrt(a)*Math.sin(tau*b):b*2-1;
    const u=dx*.5*width,w=dz*.5*length;
    const px=x+c*u+s*w,pz=z+c*w-s*u;
    const y=sample(px,pz,heights,normal);
    if(y===null){rejected.outside++;continue;}
    if(y<minY||y>maxY){rejected.height++;continue;}
    if(normal[1]<cos){rejected.slope++;continue;}
    let weight=respect?density(px,pz):1;
    if(!weight||chance>weight){rejected.mask++;continue;}
    if(feather){
      const edge=oval?(1-Math.sqrt(a))*Math.min(width,length):Math.min((1-Math.abs(dx))*width,(1-Math.abs(dz))*length);
      weight*=saturate(.5*edge/feather);
      if(!weight||chance>weight){rejected.edge++;continue;}
    }
    const field=noise(px/patch+seed*.317,pz/patch+3.7);
    weight*=1-cluster+cluster*saturate(.42+1.52*field);
    if(!weight||chance>weight){rejected.cluster++;continue;}
    const h=layer.size*scale*Math.max(.05,1+variation*((k*2-1)*.76+.38*field));
    const span=h*layer.spread*(.8+.43*l);
    placed++;region.stats.placed++;
    visit?.(i,px,y,pz,h,span,normal,spin,v,extra,field);
  }
  return {name:layer.name,kind:layer.kind,attempts:count,placed,rejected,...(regions.length>1&&{zones:regions.map(p=>p.stats)})};
}
export const LAND_FILTERS={outside:'范围越界',height:'标高',slope:'坡度',mask:'场地或路径避让',edge:'边缘羽化',cluster:'聚簇'};
export function coverFeedback(report){
  const [key,n]=Object.entries(report.rejected).sort((a,b)=>b[1]-a[1])[0];
  return n?'主要限制：'+LAND_FILTERS[key]+'（'+n.toLocaleString('zh-CN')+'）':'';
}
export function coverWarnings(tiles=[]){
  return tiles.flatMap(t=>t.layers.filter(l=>!l.placed&&l.rejected).map(l=>
    t.id+' / '+l.name+' 未生成覆盖。'+coverFeedback(l)));
}
// A wide, masked scattering region can reject most candidates. Only if
// the coarse face cap is exceeded, count the exact deterministic survivors
// against conservative prototype costs. Cache counts, not mutable height
// or instance buffers; the key includes the entire local placement recipe.
const reservations=new Map();
function countSurvivors(objects){
  let triangles=0,placed=0;
  for(const tile of objects){
    if(tile.type!=='terrain')continue;
    const {layers,...settings}=tile.terrain;
    const key=JSON.stringify([tile.shape,settings]);
    let record=reservations.get(key);
    if(!record){
      record=new Map();reservations.set(key,record);
      if(reservations.size>LAND_LIMITS.tiles*2)reservations.delete(reservations.keys().next().value);
    }
    const [cols,rows]=landSteps(tile.shape,tile.terrain);
    triangles+=cols*rows*2;
    let field,lattice;
    for(const layer of layers){
      if(!layer.enabled)continue;
      const layerKey=JSON.stringify(layer);
      let count=record.get(layerKey);
      if(count===undefined){
        field??=terrainSampler(tile);
        lattice??=sampledLattice(field);
        count=coverSamples(tile,layer,field,lattice).placed;
        record.set(layerKey,count);
        if(record.size>LAND_LIMITS.layers*3)record.delete(record.keys().next().value);
      }
      placed+=count;
      triangles+=count*COVER_COST[layer.kind][layer.detail-1];
    }
  }
  return {triangles,placed};
}
export function measuredLandBudget(objects){
  return landBudget(objects,countSurvivors);
}
export function predictCover(objects){
  return objects.filter(o=>o.terrain).map(o=>{
    const field=terrainSampler(o),layers=o.terrain.layers.filter(l=>l.enabled);
    const values=layers.length?sampledLattice(field):null;
    return {id:o.id,layers:layers.map(l=>coverSamples(o,l,field,values))};
  });
}

// Command-line and live-agent inspection without allocating render buffers.
export function surveyLand(model,{id,points}={}){
  const tile=model.objects.find(o=>o.id===id&&o.terrain);
  if(!tile)throw Error('请指定有效的地形部件 ID。');
  if(!Array.isArray(points)||!points.length||points.length>256||
    points.some(p=>!Array.isArray(p)||p.length!==2||p.some(n=>!Number.isFinite(n)||Math.abs(n)>3000)))
    throw Error('请提供 1–256 组世界 X Z 坐标。');
  if(tile.motion||tile.rotation[0]||tile.rotation[2])throw Error('请使用静止且未绕 X、Z 倾斜的地形。');
  const sampler=terrainSampler(tile);
  const {position,scale,rotation}=tile;
  const a=rotation[1]*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
  const round=n=>+n.toFixed(6);
  return {id,unit:'m',points:points.map(([x,z])=>{
    const dx=x-position[0],dz=z-position[2];
    const u=(dx*c-dz*s)/scale[0],v=(dz*c+dx*s)/scale[2],normal=[];
    const h=sampler.sample(u,v,null,normal);
    if(h===null)return {x,z,outside:true};
    const nx=normal[0]/scale[0],ny=normal[1]/scale[1],nz=normal[2]/scale[2],len=Math.hypot(nx,ny,nz);
    return {x,y:round(position[1]+scale[1]*h),z,
      normal:[(c*nx+s*nz)/len,ny/len,(c*nz-s*nx)/len].map(round),
      slope:round(Math.acos(Math.min(1,ny/len))*180/Math.PI),density:round(sampler.density(u,v))};
  })};
}

// UI binding is explicit about the transition from absolute Y to height
// relative to a surface. Keep an in-bounds XZ and shrink the footprint only
// if a previous free scatter would extend beyond this (possibly rotated) tile.
export function bindGroundScatter(part,tiles,id){
  const next=tiles.find(p=>p.id===id),last=tiles.find(p=>p.id===part.scatter.tile);
  const position=part.position.slice(),spread=part.scatter.spread.slice();
  if(!next){
    if(last)position[1]+=worldElevation(last,position[0],position[2]);
    return {position,scatter:{tile:''}};
  }
  if(!last)position[1]=0;
  const a=next.rotation[1]*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
  const w=next.shape*next.scale[0]/2,h=next.terrain.length*next.scale[2]/2;
  const dx=position[0]-next.position[0],dz=position[2]-next.position[2];
  let mx=w-Math.abs(dx*c-dz*s),mz=h-Math.abs(dx*s+dz*c);
  if(mx<=0||mz<=0){
    position[0]=next.position[0];position[2]=next.position[2];mx=w;mz=h;
  }
  const rx=Math.abs(c)*spread[0]+Math.abs(s)*spread[2],rz=Math.abs(s)*spread[0]+Math.abs(c)*spread[2];
  const fit=Math.min(1,mx/Math.max(.000001,rx),mz/Math.max(.000001,rz));
  if(fit<1)for(const k of [0,2])spread[k]=Math.floor(spread[k]*fit*10000)/10000;
  return {position,scatter:{tile:id,spread}};
}

// A path with a lateral displacement is offset at its vertices, not per
// sample. This preserves continuity at corners. Limit the miter at hairpins.
// Distance is measured along horizontal world XZ; pitch follows the mesh.
export function terrainGuide(tile,along){
  const path=tile.terrain.paths.find(p=>p.id===along.path);
  if(!path)throw Error('地表路径不存在：'+(along.path||'未选择'));
  if(tile.motion||tile.rotation[0]||tile.rotation[2])throw Error('地表引导需要静止且未倾斜的地形。');
  const {position,scale,rotation}=tile;
  const a=rotation[1]*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
  const points=[];
  for(const [x,z] of path.points){
    const p=[position[0]+c*x*scale[0]+s*z*scale[2],position[2]-s*x*scale[0]+c*z*scale[2]];
    const last=points.at(-1);
    if(!last||Math.hypot(p[0]-last[0],p[1]-last[1])>1e-6)points.push(p);
  }
  if(points.length<2)throw Error('地表路径应包含至少两个不同的点。');
  const edges=points.slice(1).map(([x,z],i)=>{
    const dx=x-points[i][0],dz=z-points[i][1],d=Math.hypot(dx,dz);
    return [-dz/d,dx/d];
  });
  const projected=points.map(([x,z],i)=>{
    const l=edges[i-1]||edges[0],r=edges[i]||edges.at(-1);
    const f=(along.offset||0)/Math.max(.5,1+l[0]*r[0]+l[1]*r[1]);
    return [x+f*(l[0]+r[0]),z+f*(l[1]+r[1])];
  });
  const distance=[0];
  for(let i=1;i<points.length;i++){
    const [x,z]=projected[i],[u,v]=projected[i-1];
    distance.push(distance.at(-1)+Math.hypot(x-u,z-v));
  }
  const total=distance.at(-1);
  if(total<1e-6)throw Error('地表偏移后路径长度为零。');
  const sampler=terrainSampler(tile);
  return {length:total,sample(f){
    const d=f*total;
    let i=1;
    while(i<distance.length-1&&distance[i]<d)i++;
    const t=(d-distance[i-1])/Math.max(1e-12,distance[i]-distance[i-1]);
    const [x0,z0]=projected[i-1],[x1,z1]=projected[i];
    const x=mix(x0,x1,t),z=mix(z0,z1,t);
    return {position:[x,worldElevation(tile,x,z,sampler),z],yaw:Math.atan2(z0-z1,x1-x0)};
  }};
}
