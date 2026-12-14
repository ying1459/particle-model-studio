import * as THREE from 'three';
import { guideSamples } from '../core/scene-motion.js';
import { projectGraphic } from './graphic-map.js';
import { growCanopy } from './foliage.js';
import { makeModelObject, seedSequence } from '../core/modeling-recipe.js';
import { resolveAssembly } from '../core/assembly-kit.js';
import { FORM_TYPES } from '../core/form-tools.js';
import { buildSolid } from './solid-tools.js';
import { paintGeometry, finishSurface } from './surfaces.js';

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

function place(root,source,matrices,tints) {
  const mesh=matrices.length===1?source:new THREE.InstancedMesh(source.geometry,source.material,matrices.length);
  if(mesh.isInstancedMesh){
    for(const [i,m] of matrices.entries()){
      mesh.setMatrixAt(i,m);
      if(tints?.length)mesh.setColorAt(i,tints[i]);
    }
    mesh.computeBoundingBox();mesh.computeBoundingSphere();
  }else{
    if(tints?.length)mesh.material.color.multiply(tints[0]);
    mesh.matrix.copy(matrices[0]);
    mesh.matrixAutoUpdate=false;
  }
  mesh.castShadow=source.castShadow;
  mesh.receiveShadow=source.receiveShadow;
  mesh.name=source.name;
  root.add(mesh);
}

// Every array shares ONE source buffer and material, including the subarrays
// of user-built assemblies. No scene/asset names enter this builder.
function outerTransforms(o,model) {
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
    return guideSamples(guide,o.along).flatMap(({position,yaw,tilt})=>{
      const m=new THREE.Matrix4().makeTranslation(...position);
      if(o.along.align!=='none')m.multiply(new THREE.Matrix4().makeRotationY(yaw));
      if(o.along.align==='tangent')m.multiply(new THREE.Matrix4().makeRotationZ(tilt));
      return base.map(p=>inv.clone().multiply(m).multiply(frame).multiply(p));
    });
  }
  if(!o.scatter)return base;
  const {seed,count,spin,size,spread,clearance}=o.scatter;
  const random=seedSequence(seed),unit=()=>random()*2-1;
  const transforms=[],used=[];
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
    used.push(best);
    const s=1+size*unit();
    const yaw=new THREE.Matrix4().makeRotationY(rad(unit()*spin));
    const transform=new THREE.Matrix4().makeTranslation(...best.toArray()).multiply(yaw).scale(new THREE.Vector3(s,s,s));
    for(const p of base)transforms.push(inv.clone().multiply(transform).multiply(frame).multiply(p));
  }
  return transforms;
}
// Fit the *whole* source (including all component children and repeats) to
// each vertical gap. Inspect real vertices once, not the AABB of a rotated
// profile. Only the instance matrices change; no per-post geometry is made.
function spanTransforms(o,model,batch) {
  const guide=model.objects.find(p=>p.id===o.along.track);
  const size=o.type==='assembly'?o.shape:1;
  const frame=localMatrix({...o,position:[0,0,0],scale:o.scale.map(n=>n*size)});
  const inv=frame.clone().invert();
  let low=Infinity,high=-Infinity;
  for(const {mesh,transforms} of batch){
    const attr=mesh.geometry.attributes.position;
    for(const t of transforms){
      const e=frame.clone().multiply(t).elements;
      for(let i=0;i<attr.count;i++){
        const y=e[1]*attr.getX(i)+e[5]*attr.getY(i)+e[9]*attr.getZ(i)+e[13];
        low=Math.min(low,y);high=Math.max(high,y);
      }
    }
  }
  if(!(high-low>1e-8))return [];
  const level=o.along.level-o.position[1];
  return guideSamples(guide,o.along).map(({position:[x,y,z],yaw})=>{
    // At a crossing collapse to a sub-millimetre sliver, never a singular
    // matrix: inverse normal transforms and static export stay well-defined.
    const factor=Math.max(Math.abs(level-y),.00001)/(high-low);
    const m=new THREE.Matrix4().makeTranslation(x,Math.min(level,y)-factor*low,z);
    m.multiply(new THREE.Matrix4().makeRotationY(yaw));
    m.scale(new THREE.Vector3(1,factor,1));
    return inv.clone().multiply(m).multiply(frame);
  });
}

export function buildDesign(o,root,model,primitive) {
  const composite=o.type==='assembly';
  const definition=composite&&model?.components?.find(c=>c.id===o.source);
  const parts=composite?resolveAssembly(definition,o,makeModelObject):[o];
  const outer=outerTransforms(o,model),batch=[];
  if(composite)root.scale.setScalar(o.shape);
  for(const part of parts){
    if(composite&&!part.visible)continue;
    const source=new THREE.Group();
    if(part.type==='grove')growCanopy(part,source);
    else if(FORM_TYPES.includes(part.type)) {
      const mesh=new THREE.Mesh(paintGeometry(buildSolid(part),part.color),
        new THREE.MeshStandardMaterial({vertexColors:true,roughness:.6,metalness:.06}));
      mesh.name=part.name;mesh.castShadow=mesh.receiveShadow=true;
      source.add(mesh);
    }else primitive(part,source);
    const local=composite?localMatrix(part):new THREE.Matrix4();
    const localMods=(!composite?[]:part.repeat||[]).filter(m=>m.space!=='assembly');
    const parentMods=(!composite?[]:part.repeat||[]).filter(m=>m.space==='assembly');
    const inner=placements({repeat:localMods});
    const parents=placements({repeat:parentMods});
    const transforms=outer.flatMap(b=>parents.flatMap(g=>inner.map(a=>b.clone().multiply(g).multiply(local).multiply(a))));
    for(const mesh of [...source.children]){
      if(part.anchor){
        const g=mesh.geometry;
        g.computeBoundingBox();
        const center=g.boundingBox.getCenter(new THREE.Vector3());
        g.translate(-center.x,part.anchor==='center'?-center.y:-g.boundingBox.min.y,-center.z);
      }
      if(composite)mesh.material.color.set(o.color);
      finishSurface(mesh,composite&&o.finish?{...part,finish:o.finish}:part);
      projectGraphic(mesh,part);
      batch.push({mesh,transforms});
    }
  }
  const row=o.scatter||o.along,palette=row?.tints;
  const spans=o.along?.align==='span'?spanTransforms(o,model,batch):null;
  for(const {mesh,transforms} of batch){
    const matrices=spans?.length?spans.flatMap(s=>transforms.map(t=>s.clone().multiply(t))):transforms;
    const tints=palette?.length?matrices.map((_,i)=>new THREE.Color(palette[Math.floor(i*row.count/matrices.length)%palette.length])):null;
    place(root,mesh,matrices,tints);
  }
}

export function partSignature(o,model){
  const extra=o.type==='assembly'?model?.components?.find(c=>c.id===o.source):null;
  return JSON.stringify([o.type,o.color,o.finish,o.variant,o.shape,o.stride,o.bag,o.clip,o.rate,o.inPlace,!!o.motion,
    o.anchor,o.buoy,o.graphic,o.pbr,o.profile,o.bevel,o.detail,o.rail,o.twist,o.endScale,o.smooth,o.frame,o.repeat,o.repeat?.some(m=>m.space==='assembly')||o.scatter||o.along?o.scale:null,o.scatter,o.along,o.along?.align==='span'?o.position[1]:null,o.along&&model.objects.find(p=>p.id===o.along.track),(o.scatter||o.along)&&o.rotation,o.params,extra,o.sim,o.surface,o.sculpt]);
}
