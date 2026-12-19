import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {motionFixture} from './motion-fixture.js';
import {skinSetup} from '../src/modeling/mmd-skin.js';
import {readPmx} from '../src/core/mmd-format.js';
import {createPoseSolver} from '../src/modeling/mmd-pose.js';
import {mannequin,mannequinFile} from './fixtures/rig-mannequin.js';
import {makeModelObject,blankModel,normalizeModelingRecipe} from '../src/core/modeling-recipe.js';
import {normalizePoseKeys,writePoseKey,poseOffsets,keysHere} from '../src/core/pose-keys.js';
import {boneRoles,normalizeTake,inPlaceOf,roleLabel} from '../src/core/rig-motion.js';
import {glbRig,glbPose} from '../src/modeling/glb-pose.js';
import {loadActor,releaseActor} from '../src/modeling/glb-actor.js';
import {strainTopology,strainSolver,paletteReader} from '../src/modeling/skin-strain.js';
import {captureAction} from '../src/modeling/capture-motion.js';
import {motionWriter,mappingSummary,skeletonRoles,transferredMotion} from '../src/modeling/retarget.js';
import {footSupport,soleGap} from '../src/modeling/rig-ground.js';
import {ViewNavigation} from '../src/modeling/view-navigation.js';
const V=T.Vector3,Q=T.Quaternion;
const near=(x,y,eps=1e-6)=>assert.ok(Math.abs(x-y)<eps,x+' vs '+y);
function sampleRig(options={},yaw=0){
  const {mesh}=mannequin(options);
  const root=new T.Group();root.add(mesh);root.rotation.y=yaw;root.updateMatrixWorld(true);
  const b=new T.Box3().setFromObject(root,true),mid=b.getCenter(new V());
  const data=glbRig(root,b.max.y-b.min.y,[mid.x,b.min.y,mid.z]);
  const o=makeModelObject('asset','test',{asset:'sample',shape:1.8,inPlace:false});
  const scene=blankModel();
  scene.objects=[o];
  return {mesh,root,scene,data,o};
}
function makeAction(){
  const {data,root,scene,o}=sampleRig();
  const writer=motionWriter(data.model,data.rig,{name:'reach',frames:60,fps:60});
  const driver=glbPose(root,null,data);
  o.poseKeys=[{point:'leftFoot',clip:0,delta:[0,.125,.03],time:.5,fade:.4},
    {point:'rightHand',clip:0,delta:[.1,.05,.058],time:.5,fade:.3}];
  for(let i=0;i<60;i++){
    driver.reset();driver.apply(o,scene,i/60,null,true);writer.write(i,driver.handles.pose);
  }
  return writer.finish();
}
test('Free view crosses both poles, pans in screen space and zooms about the pointer',()=>{
  const view=new ViewNavigation(new T.PerspectiveCamera(32,16/9,.02,800));
  view.restore({target:[1,2,4],position:[1,2,14],fov:32});
  const basis=view.pose();
  view.turn(0,270,540);near(view.camera.position.y,12);
  view.turn(0,540,540);near(view.camera.position.y,-8);
  const inverted=view.pose();view.restore(inverted);
  near(view.camera.position.distanceTo(view.target),10);
  view.restore(basis);
  const shift=view.offset(80,40,540);
  view.pan(80,40,540);near(view.target.clone().add(shift).distanceTo(new V(1,2,4)),0);
  const world=view.offset(-105,47,540).add(view.target),projected=world.clone().project(view.camera);
  view.zoom(.5,375,317,{width:960,height:540,left:0,top:0});
  near(world.clone().project(view.camera).x,projected.x);near(world.clone().project(view.camera).y,projected.y);
  view.restore({position:[0,0,0],target:[0,0,0]});
  near(view.camera.fov,42);
  assert(view.camera.matrixWorld.elements.every(Number.isFinite));
});
test('Sparse pose keys are clip-local, ease to zero and survive an editable project round trip',()=>{
  const k={point:'leftFoot',clip:-2,time:1,delta:[.1,.2,0],fade:.2};
  const a=writePoseKey([],k),b=writePoseKey(a,{...k,delta:[.2,.12,0]});
  assert.equal(b.length,1);assert.equal(a[0].delta[1],.2);
  assert.equal(poseOffsets(b,0,1),null);assert.equal(poseOffsets(b,-2,.3),null);
  near(poseOffsets(b,-2,.9).leftFoot[1],.06);
  const take=makeAction(),o=makeModelObject('asset','a',{asset:'sample',take,poseKeys:b});
  const doc={...blankModel(),selected:'a',objects:[o],assets:[{id:'sample',name:'R',dataUrl:'data:model/gltf-binary;base64,AAAA'}]};
  const actor=normalizeModelingRecipe(JSON.parse(JSON.stringify(doc))).objects[0];
  assert.deepEqual(keysHere(actor,1,60),b);assert.equal(actor.take.data,take.data);
  assert.equal(inPlaceOf(actor),false);
  actor.take.off=true;
  assert.deepEqual(keysHere(actor,1,60),[]);assert.equal(inPlaceOf(actor),true);
  assert.throws(()=>normalizePoseKeys([k,k]));assert.throws(()=>normalizePoseKeys([{...k,delta:[0,NaN,0]}]));
});
test('Normalize, remap, change height and parent layouts; no drift after an arbitrary seek',()=>{
  const action=makeAction();
  assert(action.holds.length>0);
  assert.equal(action.sourceBones.length,boneRoles.length);
  for(const [options,yaw] of [[{scale:1.7,legs:.38},0],[{scale:11,legs:.43,names:'plain',extra:false},0],
     [{scale:2.5,legs:.46},Math.PI/2],[{scale:7,legs:.49,names:'plain',extra:false},.9]]){
    const {data,root,mesh,o,scene}=sampleRig(options,yaw);
    const {model,rig}=data;
    const map=skeletonRoles(model,rig);
    const names=mesh.skeleton.bones.map(b=>b.name);
    const parents=mesh.skeleton.bones.map(b=>b.parent);
    const sourceWeights=mesh.geometry.attributes.skinWeight.array.slice();
    const mapping=mappingSummary(model,rig,action);
    assert.equal(mapping.matched.length,16);assert.deepEqual(mapping.unmatched,[]);
    assert.equal(mapping.limbCount,4);
    if(options.names==='plain')assert(mapping.guessed.length>=4);
    const driver=glbPose(root,null,data,action);
    const check=time=>{
      driver.reset();driver.apply({...o,take:action},scene,time,null,false,time);
      const {position:p}=driver.handles.pose;
      for(const limb of rig.limbs)for(const [a,b] of [[limb.start,limb.mid],[limb.mid,limb.end]]){
        near(p[a].distanceTo(p[b]),map.rest[a].distanceTo(map.rest[b]),1e-4);
      }
      return p[map.ids.leftFoot].clone();
    };
    const a=check(.5),b=check(.01),c=check(.5);
    assert(a.y-b.y>.07*rig.height);
    near(a.distanceTo(c),0);
    assert.deepEqual(mesh.skeleton.bones.map(b=>b.name),names);
    assert(mesh.skeleton.bones.every((b,i)=>parents[i]===b.parent));
    assert.deepEqual(mesh.geometry.attributes.skinWeight.array,sourceWeights);
    driver.reset();
  }
});
test('A self-contained GLB action can be borrowed without copying the source asset',async()=>{
  const bytes=await mannequinFile(),dataUrl='data:model/gltf-binary;base64,'+bytes.toString('base64');
  const scene={...blankModel(),duration:2,selected:'unit',objects:[makeModelObject('asset','unit',{asset:'src'})],
    assets:[{id:'src',name:'Source',dataUrl}]};
  const take=await captureAction(scene);
  assert.equal(take.name,'Sway');
  assert.equal(take.frames,scene.fps*2);
  assert.equal(scene.assets[0].dataUrl,dataUrl);
  assert(!JSON.stringify(take).includes('data:model'));
  const dest=await loadActor({id:'dest',dataUrl:'data:model/gltf-binary;base64,'+
    (await mannequinFile({scale:3.2,names:'plain',legs:.44})).toString('base64')});
  try{assert.equal(dest.mapTake(take).matched.length,16);}finally{releaseActor(dest);}
});
test('Invalid motion data and malformed support intervals are rejected before solving',()=>{
  const take=makeAction();
  assert.throws(()=>normalizeTake({...take,holds:[[0,3,12],[0,11,18]]}));
  assert.throws(()=>normalizeTake({...take,palms:[[1,1,1,1],null]}));
  assert.throws(()=>normalizeTake({...take,data:take.data.slice(1)}));
  const bytes=Buffer.from(take.data,'base64');bytes.writeFloatLE(Infinity,0);
  assert.throws(()=>transferredMotion({...take,data:bytes.toString('base64')}));
  assert.equal(roleLabel('right-thumb3'),'右拇指3');
});
test('Sole in an arbitrarily rotated bind frame is not rotated twice',()=>{
  const turn=new Q().setFromAxisAngle(new V(1,0,0),1.21);
  const model={bones:[{parent:-1,position:[0,.1,0],orientation:turn.toArray()}],order:[0],
    positions:new Float32Array([0,0,.13,.04,.02,-.06]),joints:new Uint16Array(8),weights:new Float32Array([1,0,0,0,1,0,0,0])};
  const l={end:0};
  l.sole=footSupport(model,{pivot:[0,0,0],height:1.7},l);
  near(soleGap(l,{orientation:[turn]},new V(0,.1,0),()=>0),0);
});
test('QDEF preserves radius through a half turn, includes translation and ignores antipodal sign',()=>{
  const m=readPmx(motionFixture(undefined,{dual:true}).pmx);
  assert.equal(m.skinTypes[4],3);assert.equal(m.sdef.center[3],2);
  const pose=createPoseSolver(m,null);pose.sample(0);
  pose.rotation[1].setFromAxisAngle(new V(0,1,0),Math.PI);
  pose.local[0].x=2;pose.branch(0);
  const mesh=new T.SkinnedMesh(new T.BufferGeometry(),[new T.MeshStandardMaterial()]);
  const skin=skinSetup(mesh,m,pose);
  try{
    skin.update();const v=mesh.applyBoneTransform(0,new V(1,0,0));
    near(v.x,2);near(v.z,-1);near(v.y,0);
    const q=pose.orientation[1];q.set(-q.x,-q.y,-q.z,-q.w);
    skin.update();const p=mesh.applyBoneTransform(0,new V(1,0,0));
    near(v.distanceTo(p),0);
  }finally{skin.dispose();mesh.material[0].dispose();mesh.geometry.dispose();}
});
test('Stress correction limits a stretched synthetic triangle; CPU palette agrees with Three, no source edits',()=>{
  const g=new T.BufferGeometry();
  const positions=new Float32Array([0,0,0,.018,0,0,0,.02,0]),weights=new Float32Array([1,0,0,0,1,0,0,0,1,0,0,0]);
  g.setAttribute('position',new T.BufferAttribute(positions.slice(),3));
  g.setAttribute('skinWeight',new T.BufferAttribute(weights.slice(),4));
  g.setAttribute('skinIndex',new T.Uint16BufferAttribute([0,0,0,0,1,0,0,0,0,0,0,0],4));g.setIndex([0,1,2]);
  const mesh=new T.SkinnedMesh(g),a=new T.Bone(),b=new T.Bone();mesh.add(a,b);mesh.updateMatrixWorld(true);
  mesh.bind(new T.Skeleton([a,b]));mesh.updateMatrixWorld(true);
  const topology=strainTopology(mesh,1.8),s=strainSolver(topology),read=paletteReader(mesh);
  b.position.x=.25;mesh.updateMatrixWorld(true);const points=read();
  for(let i=0;i<3;i++){
    const p=new V().fromArray(positions,3*i);
    near(points(i,p.clone()).distanceTo(mesh.applyBoneTransform(i,p.clone())),0);
  }
  const out=s.solve(read());
  assert(s.stats().vertices>=2);assert(Math.abs(.268+out[3]-out[0])<.05);
  b.position.x=0;mesh.updateMatrixWorld(true);s.solve(read());
  assert(out.every(x=>x===0));assert.deepEqual(g.attributes.position.array,positions);
  assert.deepEqual(g.attributes.skinWeight.array,weights);
});
