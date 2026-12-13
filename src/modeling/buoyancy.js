import * as THREE from 'three';
import { copiesOf } from '../core/form-tools.js';
import { regionData } from '../core/form-tools.js';
import { poseMatrix } from './contact.js';
import { actorAt, sampleRail } from '../core/scene-motion.js';

const rest=new WeakMap();

// A deterministic footprint packer, not a second rigid-body engine. Keep
// floating props out of low guide rails and previously occupied footprints.
// Re-evaluating at a random frame produces the same spacing and drift.
export function surfaceSpacing(objects,water) {
  const fixed=[],crowd=[];
  for(const o of objects){
    if(o.type!=='sweep'||o.buoy||o.repeat||o.scatter||o.motion)continue;
    const transform=poseMatrix(o,0,1);
    let r=0;
    for(const region of regionData(o))for(const [x,y] of region.outer)r=Math.max(r,Math.hypot(x,y));
    r*=o.shape*Math.max(1,o.endScale)*Math.max(...o.scale);
    const pts=sampleRail(o).map(p=>new THREE.Vector3(...p).applyMatrix4(transform));
    for(let i=1;i<pts.length;i++){
      const a=pts[i-1],b=pts[i];
      if(Math.min(a.y,b.y)>water.position[1]+r+.25||Math.max(a.y,b.y)<water.position[1]-r-.25)continue;
      const dx=b.x-a.x,dz=b.z-a.z;
      fixed.push({x:a.x,z:a.z,dx,dz,inv:1/Math.max(.00001,dx*dx+dz*dz),r,id:o.id});
    }
  }
  const angle=water.rotation[1]*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle);
  const [cx,,cz]=water.position;
  return {
    clear(){crowd.length=0;},
    reserve(x,z,r){crowd.push({x,z,r});},
    place(x,z,radius,own){
      const maxX=Math.max(.001,water.shape*water.scale[0]*.5-radius);
      const maxZ=Math.max(.001,water.surface.length*water.scale[2]*.5-radius);
      let u=c*(x-cx)-s*(z-cz),v=s*(x-cx)+c*(z-cz);
      if(Math.abs(u)>maxX+radius||Math.abs(v)>maxZ+radius)return {x,z};
      for(let pass=0;pass<5;pass++){
        let changed=false;
        const shift=(px,pz,r)=>{
          let dx=x-px,dz=z-pz;
          const d2=dx*dx+dz*dz,d=r+radius+.04;
          if(d2>=d*d)return;
          if(d2<1e-12)dx=.00001;
          const k=d/Math.hypot(dx,dz)-1;
          x+=dx*k;z+=dz*k;changed=true;
        };
        for(const b of fixed){
          if(b.id===own)continue;
          const t=Math.max(0,Math.min(1,((x-b.x)*b.dx+(z-b.z)*b.dz)*b.inv));
          shift(b.x+t*b.dx,b.z+t*b.dz,b.r);
        }
        for(const item of crowd)shift(item.x,item.z,item.r);
        u=THREE.MathUtils.clamp(c*(x-cx)-s*(z-cz),-maxX,maxX);
        v=THREE.MathUtils.clamp(s*(x-cx)+c*(z-cz),-maxZ,maxZ);
        x=cx+c*u+s*v;z=cz-s*u+c*v;
        if(!changed)break;
      }
      crowd.push({x,z,r:radius});return {x,z};
    }
  };
}
function prepare(part,o) {
  const batches=Array.from({length:copiesOf(o)},()=>({items:[],box:new THREE.Box3()}));
  const root=part.group.children[0];
  root.updateWorldMatrix(true,true);
  for(const mesh of root.children){
    if(!mesh.isMesh)continue;
    const n=mesh.isInstancedMesh?mesh.count:1;
    if(!mesh.geometry.boundingBox)mesh.geometry.computeBoundingBox();
    for(let i=0;i<n;i++){
      const local=new THREE.Matrix4();
      if(mesh.isInstancedMesh)mesh.getMatrixAt(i,local);else local.copy(mesh.matrix);
      const row=batches[Math.floor(i*batches.length/n)];
      row.items.push({mesh,i,local});
    }
  }
  const result={batches,root};rest.set(part.group,result);return result;
}
function restore(mesh,i,local){
  if(mesh.isInstancedMesh){mesh.setMatrixAt(i,local);mesh.instanceMatrix.needsUpdate=true;mesh.boundingBox=null;mesh.boundingSphere=null;}
  else {mesh.matrix.copy(local);mesh.matrixWorldNeedsUpdate=true;}
}

export function waterTransform(o,t,surface,occupancy,box,j=0){
  if(!o.buoy||!surface||o.motion&&t<o.motion.end)return null;
  const center=box.getCenter(new THREE.Vector3());
  const rise=o.motion?Math.min(1,(t-o.motion.end)*3.2):1;
  let carryX=0,carryZ=0;
  if(o.motion){
    const v=actorAt(o,o.motion.end-.065).position,w=actorAt(o,o.motion.end).position;
    const travel=(1-Math.exp(-1.6*(t-o.motion.end)))*.48/.065;
    carryX=(w[0]-v[0])*travel;carryZ=(w[2]-v[2])*travel;
  }
  const {draft,rock,drift}=o.buoy;
  const phase=j*18.421+center.x*2.23+center.z*.37;
  let dx=carryX+drift*Math.sin(phase+t*.678)*rise,dz=carryZ+drift*Math.cos(.49*phase-t*.36)*rise;
  const bounds=box.getSize(new THREE.Vector3());
  const radius=Math.max(.015,Math.max(bounds.x,bounds.z)*(o.type==='sphere'?.403:o.type==='torus'?.43:.46));
  if(occupancy){
    const arrived=occupancy.place(center.x+dx,center.z+dz,radius,o.motion?.track);
    dx=arrived.x-center.x;dz=arrived.z-center.z;
  }
  const sample=surface.sample(center.x+dx,center.z+dz);
  if(!sample)return null;
  const dy=(sample.height-box.min.y-(box.max.y-box.min.y)*draft)*rise;
  const angle=value=>Math.max(-.21,Math.min(.21,value*rock*rise));
  const tilted=o.type==='sphere'&&!!o.scatter;
  const rotation=new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(
    angle(-sample.gz)+(tilted?Math.cos(phase*.63)*.83:0),angle(Math.sin(phase+t*.82)*.065),
    angle(sample.gx)+(tilted?Math.sin(phase)*.97:0)));
  return new THREE.Matrix4().makeTranslation(center.x+dx,center.y+dy,center.z+dz).multiply(rotation)
    .multiply(new THREE.Matrix4().makeTranslation(-center.x,-center.y,-center.z));
}

// Kinematic followers sample the solved height field. No hidden keyframes.
// Draft is based on the bounds of the whole assembly, not each little piece.
export function floatOnWater(part,o,surface,t,occupancy) {
  if(!part)return;
  let data=rest.get(part.group);
  if(!o.buoy||!surface||o.motion&&t<o.motion.end) {
    if(data)for(const row of data.batches)for(const item of row.items)restore(item.mesh,item.i,item.local);
    return;
  }
  if(!data)data=prepare(part,o);
  data.root.updateWorldMatrix(true,false);
  const world=data.root.matrixWorld,inverse=world.clone().invert();
  const localWorld=new THREE.Matrix4(),box=new THREE.Box3(),delta=new THREE.Matrix4();
  for(const [j,row] of data.batches.entries()){
    row.box.makeEmpty();
    for(const {mesh,local} of row.items){
      box.copy(mesh.geometry.boundingBox).applyMatrix4(localWorld.multiplyMatrices(world,local));
      row.box.union(box);
    }
    const shifted=waterTransform(o,t,surface,occupancy,row.box,j);
    if(shifted)delta.multiplyMatrices(inverse,shifted).multiply(world);
    else delta.identity();
    for(const item of row.items)restore(item.mesh,item.i,localWorld.multiplyMatrices(delta,item.local));
  }
}
