import * as THREE from 'three';
import { guideSamples } from '../core/scene-motion.js';
import { projectGraphic } from './graphic-map.js';
import { growCanopy } from './foliage.js';
import { makeModelObject } from '../core/modeling-recipe.js';
import { resolveAssembly } from '../core/assembly-kit.js';
import { FORM_TYPES } from '../core/form-tools.js';
import { buildSolid } from './solid-tools.js';
import { getSurfacePattern } from './material-patterns.js';
import { paintGeometry, finishSurface } from './surfaces.js';

import { outerTransforms,placements,localMatrix } from './array-transforms.js';
export { placements,localMatrix };

function place(root,source,matrices,tints) {
  // A single consistent vertex layout lets the GPU reuse the full PBR
  // program for standalone forms, coloured rows and plain arrays. Keep
  // transparent geometry and true non-design meshes on their usual path.
  const shared=!!getSurfacePattern(source.material)&&!source.material.transparent;
  const mesh=matrices.length===1&&!shared?source:new THREE.InstancedMesh(source.geometry,source.material,matrices.length);
  if(mesh.isInstancedMesh){
    for(const [i,m] of matrices.entries()){
      mesh.setMatrixAt(i,m);
      if(tints?.length)mesh.setColorAt(i,tints[i]);
    }
    if(shared&&!tints?.length){
      mesh.instanceColor=new THREE.InstancedBufferAttribute(new Float32Array(3*matrices.length).fill(1),3);
      mesh.userData.neutralTint=true;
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

function tileShape(o){
  if(!o?.terrain)return o;
  const {layers,...terrain}=o.terrain;
  return [o.id,o.position,o.rotation,o.scale,o.shape,terrain];
}
export function partSignature(o,model){
  const drape=o.scatter?.tile&&[o.position[0],o.position[2],tileShape(model.objects.find(p=>p.id===o.scatter.tile))];
  const surface=o.terrain&&{...o.terrain,layers:undefined};
  const extra=o.type==='assembly'?model?.components?.find(c=>c.id===o.source):null;
  return JSON.stringify([o.type,o.color,o.finish,o.variant,o.shape,o.type==='asset'?null:o.stride,o.bag,o.clip,o.take&&!o.take.off?o.take.id:null,o.inPlace,o.secondary,!!o.motion,
    o.courses,o.rake,o.anchor,o.buoy,o.graphic,o.pbr,o.profile,o.bevel,o.detail,o.rail,o.twist,o.endScale,o.smooth,o.frame,o.repeat,o.repeat?.some(m=>m.space==='assembly')||o.scatter||o.along?o.scale:null,o.scatter,o.along,o.along?.align==='span'?o.position[1]:null,o.along&&tileShape(model.objects.find(p=>p.id===o.along.track)),(o.scatter||o.along)&&o.rotation,o.params,extra,o.sim,o.surface,o.sculpt,surface,drape]);
}
