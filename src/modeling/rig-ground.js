import { terrainSampler,sampledLattice } from '../core/elevation.js';
import { MathUtils,Vector3,Quaternion } from 'three';
import { isUnder } from './rig-map.js';

// The editor redraws a held pose for mouse-up, camera navigation and
// individual lens samples. Re-solving the same input is unnecessary.
// Track all contributing terrain tiles (not just the first in the file),
// the world-space placement and the actual secondary-solver readiness.
export function poseInputs(){
  let last=[];
  return (o,scene,placement,seconds,phase,simulated=false)=>{
    const next=[seconds,phase,simulated,o.poseKeys,o.grounding,o.contacts,o.inPlace,o.shape,
      ...(placement?.position||o.position),placement?.yaw,placement?.roll,...o.scale,...o.rotation,
      scene.world?.surface,scene.world?.level];
    for(const t of scene.objects||[]){
      if(t.visible&&t.terrain&&!t.motion)next.push(t.terrain,t.shape,...t.position,...t.rotation,...t.scale);
    }
    if(last.length===next.length&&next.every((x,i)=>x===last[i]))return true;
    last=next;
    return false;
  };
}

const lattices=new WeakMap();
function groundTile(tile){
  const {terrain,shape}=tile;
  const cached=lattices.get(terrain);
  if(cached?.shape===shape)return cached;
  const sampler=terrainSampler(tile);
  const result={shape,sampler,lattice:sampledLattice(sampler)};
  lattices.set(terrain,result);return result;
}

// The rig operates before object placement. Query the actual triangles
// under the feet, not the scene's water level or a global Y=0 constant.
export function supportPlane(recipe,object,placement,rig){
  if(object.grounding===false||object.rotation[0]||object.rotation[2]||placement?.roll)return null;
  const [x,y,z]=placement?.position||object.position;
  const ratio=object.shape/rig.height,[sx,sy,sz]=object.scale.map(v=>v*ratio);
  const [px,py,pz]=rig.pivot;
  const yaw=MathUtils.degToRad(object.rotation[1])+(placement?.yaw||0);
  const ca=Math.cos(yaw),sa=Math.sin(yaw);
  const tiles=[];
  for(const t of recipe.objects||[]){
    if(!t.visible||!t.terrain||t.motion||t.rotation[0]||t.rotation[2])continue;
    const angle=t.rotation[1]*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle);
    const dx=x-t.position[0],dz=z-t.position[2],pad=object.shape*1.5;
    if(Math.abs(dx*c-dz*s)>t.shape*t.scale[0]*.5+pad||Math.abs(dz*c+dx*s)>t.terrain.length*t.scale[2]*.5+pad)continue;
    const {sampler,lattice}=groundTile(t);
    tiles.push((u,v)=>{
      const x=u+dx,z=v+dz;
      const h=sampler.sample((x*c-z*s)/t.scale[0],(z*c+x*s)/t.scale[2],lattice);
      return h==null?null:h*t.scale[1]+t.position[1];
    });
  }
  const base=recipe.world?.surface==='floor'?recipe.world.level||0:null;
  const tolerance=rig.height*sy*.16;
  if(!tiles.length){
    if(base===null||Math.abs(base-y)>tolerance)return null;
    const level=py+(base-y)/sy;
    return ()=>level;
  }
  return (u,v)=>{
    const a=(u-px)*sx,b=(v-pz)*sz;
    let h=base;
    for(const sample of tiles){
      const value=sample(a*ca+b*sa,b*ca-a*sa);
      if(value!==null&&Math.abs(value-y)<tolerance&&(h===null||value>h))h=value;
    }
    return h===null||Math.abs(h-y)>tolerance?null:py+(h-y)/sy;
  };
}

// Use sole extremities from weighted vertices (also find grant-driven
// deform bones). Retain the front, heel and outer edge, not just the ankle.
export function footSupport(model,rig,limb){
  const {end}=limb,{bones,positions,joints,weights}=model;
  const origin=new Vector3(...bones[end].position);
  const family=bones.map((_,i)=>isUnder(bones,i,end));
  for(const id of model.order){
    const b=bones[id];
    if(family[b.grant?.source]||family[b.parent])family[id]=true;
  }
  const cloud=[];
  if(positions&&weights)for(let i=0;i<positions.length/3;i++){
    if(model.visibleVertices&&!model.visibleVertices[i])continue;
    let w=0;
    for(let n=i*4;n<i*4+4;n++)if(family[joints[n]])w+=weights[n];
    if(w<.55)continue;
    const point=new Vector3().fromArray(positions,i*3).sub(origin);
    if(point.length()<rig.height*.2&&point.y<rig.height*.025)cloud.push(point);
  }
  // positions are sampled in world bind space. Store the support hull in
  // the joint's own axes so that a tilted GLB rest ankle isn't applied twice.
  const inverse=new Quaternion().fromArray(bones[end].orientation||[0,0,0,1]).invert();
  if(!cloud.length)return [new Vector3(0,rig.pivot[1]-origin.y,0).applyQuaternion(inverse)];
  const samples=new Set();
  for(const slope of [0,.05,.12,.22,.32,.45,.6,.8,1,1.25,1.6,2,3,5,10,50])for(let k=0;k<(slope?48:1);k++){
    const x=slope*Math.sin(k*Math.PI/24),z=slope*Math.cos(k*Math.PI/24);
    let min=Infinity,point;
    for(const p of cloud){
      const v=p.x*x+p.y+p.z*z;
      if(v<min){min=v;point=p;}
    }
    samples.add(point);
  }
  // The lowest point of the heel can lie above a different terrain
  // triangle from the toe. Include local sole extrema as well as its hull.
  const tiles=new Map(),unit=rig.height/100;
  for(const v of cloud){
    const key=Math.floor(v.x/unit)*256+Math.floor(v.z/unit);
    if(!tiles.has(key)||v.y<tiles.get(key).y)tiles.set(key,v);
  }
  for(const p of tiles.values())samples.add(p);
  return [...samples].map(v=>v.applyQuaternion(inverse));
}

export function soleGap(limb,pose,at,ground){
  const p=new Vector3();
  let gap=Infinity;
  for(const sample of limb.sole){
    p.copy(sample).applyQuaternion(pose.orientation[limb.end]).add(at);
    const floor=ground(p.x,p.z);
    if(floor!==null&&Number.isFinite(floor))gap=Math.min(gap,p.y-floor);
  }
  return gap;
}
