// Single source of truth for drawing instances and making them independent.
import * as THREE from 'three';
import { worldElevation,terrainSampler } from '../core/elevation.js';
import { guideSamples } from '../core/scene-motion.js';
import { seedSequence } from '../core/modeling-recipe.js';

const rad=THREE.MathUtils.degToRad;
const axes={x:new THREE.Vector3(1,0,0),y:new THREE.Vector3(0,1,0),z:new THREE.Vector3(0,0,1)};

export function placements(o) {
  let transforms=[new THREE.Matrix4()];
  for(const mod of o.repeat||[]){
    const offsets=[];
    for(let i=0;i<mod.count;i++){
      const move=new THREE.Matrix4().makeTranslation(...mod.pivot.map((v,j)=>v+mod.step[j]*i));
      const turn=new THREE.Matrix4().makeRotationAxis(axes[mod.axis],rad(i*mod.angle));
      const matrix=move.multiply(turn).multiply(new THREE.Matrix4().makeTranslation(...mod.pivot.map(v=>-v)));
      for(const base of transforms)offsets.push(matrix.clone().multiply(base));
    }
    transforms=offsets;
  }
  return transforms;
}

export function localMatrix(o){
  const rot=new THREE.Quaternion().setFromEuler(new THREE.Euler(...o.rotation.map(rad)));
  return new THREE.Matrix4().compose(new THREE.Vector3(...o.position),rot,new THREE.Vector3(...o.scale));
}

// Every array shares ONE source buffer and material, including the subarrays
// of user-built assemblies. No scene/asset names enter this builder.
export function outerTransforms(o,model) {
  const within=placements({repeat:(o.repeat||[]).filter(m=>m.space!=='assembly')});
  const after=placements({repeat:(o.repeat||[]).filter(m=>m.space==='assembly')});
  if(!o.repeat?.some(m=>m.space==='assembly')&&!o.scatter&&!o.along)return within;
  const scale=new THREE.Matrix4().makeScale(...o.scale.map(v=>v*(o.type==='assembly'?o.shape:1)));
  const inverse=scale.clone().invert();
  const base=after.flatMap(m=>within.map(p=>inverse.clone().multiply(m).multiply(scale).multiply(p)));
  if(o.along?.align==='span')return base;
  if(o.along){
    const guide=model.objects.find(p=>p.id===o.along.track);
    const rotation=new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...o.rotation.map(rad)));
    const frame=rotation.multiply(scale),inv=frame.clone().invert();
    const next=seedSequence(o.along.seed||1);
    return guideSamples(guide,o.along).flatMap(({position,yaw,tilt})=>{
      const m=new THREE.Matrix4().makeTranslation(...position);
      if(o.along.align!=='none')m.multiply(new THREE.Matrix4().makeRotationY(yaw));
      if(o.along.align==='tangent')m.multiply(new THREE.Matrix4().makeRotationZ(tilt));
      if(o.along.spin)m.multiply(new THREE.Matrix4().makeRotationY(rad((next()*2-1)*o.along.spin)));
      if(o.along.size){
        const factor=1+(next()*2-1)*o.along.size;
        m.scale(new THREE.Vector3(factor,factor,factor));
      }
      return base.map(p=>inv.clone().multiply(m).multiply(frame).multiply(p));
    });
  }
  if(!o.scatter)return base;
  const {seed,count,spin,size,spread,clearance}=o.scatter;
  const random=seedSequence(seed),unit=()=>random()*2-1;
  const transforms=[],used=[];
  const tile=o.scatter.tile&&model.objects.find(p=>p.id===o.scatter.tile);
  const terrain=tile&&terrainSampler(tile);
  const rotation=new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...o.rotation.map(rad)));
  const frame=rotation.clone().multiply(scale),inv=frame.clone().invert();
  for(let i=0;i<count;i++){
    let best,distance=-1;
    for(let trial=0;trial<48;trial++){
      const test=new THREE.Vector3(...spread.map(n=>n*unit()));
      let closest=Infinity;
      for(const spot of used)closest=Math.min(closest,spot.distanceToSquared(test));
      if(closest>distance){distance=closest;best=test;}
      if(distance>=clearance*clearance)break;
    }
    used.push(best.clone());
    if(tile)best.y+=worldElevation(tile,best.x+o.position[0],best.z+o.position[2],terrain);
    const s=1+size*unit();
    const yaw=new THREE.Matrix4().makeRotationY(rad(unit()*spin));
    const transform=new THREE.Matrix4().makeTranslation(...best.toArray()).multiply(yaw).scale(new THREE.Vector3(s,s,s));
    for(const p of base)transforms.push(inv.clone().multiply(transform).multiply(frame).multiply(p));
  }
  return transforms;
}
