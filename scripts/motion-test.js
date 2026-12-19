import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,writeFile,symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readPmx,readVmd,trackName } from '../src/core/mmd-format.js';
import { bindMotion,createPoseSolver,bezierWeight,activeMorphs } from '../src/modeling/mmd-pose.js';
import { decodeMotion,encodeMotion,imagePath,modelMaterials,motionSettings } from '../src/core/motion-package.js';
import { normalizeModelingRecipe,makeModelObject,blankModel } from '../src/core/modeling-recipe.js';
import { previewBudget } from '../src/core/preview-budget.js';
import { planFileDrop } from '../src/core/file-drop.js';
import { historyAllowed } from '../src/modeling/live-resolve.js';
import { simplifyGrid } from '../src/modeling/terrain.js';
import * as T from 'three';
import { motionFixture } from './motion-fixture.js';
import { localPmx } from '../automation/motion-source.js';
import { motionCache,motionLayout } from '../src/modeling/mmd-cache.js';
import { dynamicsPlan } from '../src/modeling/mmd-dynamics.js';
import { jointProjection } from '../src/modeling/mmd-joints.js';
import { skinSetup } from '../src/modeling/mmd-skin.js';
import { checkRigSource,checkFullRigs } from './motion-integrity.js';

const {pmx,vmd,image,wav}=motionFixture();
const raw={pmx,images:[{index:0,bytes:image}],motions:[{name:'turn.vmd',bytes:vmd}],audio:{name:'score.wav',bytes:wav}};
test('native PMX: bounded typed arrays, SDEF, winding and sparse morph',()=>{
  const m=readPmx(pmx);
  assert.equal(m.version,21);
  assert.equal(m.name,'Pinwheel');
  assert.deepEqual([...m.indices],[2,1,0]);
  assert(Math.abs(m.positions[2]+.3)<1e-6);
  assert.equal(m.normals[2],1);
  assert.equal(m.sdef.center[3],1);
  assert.equal(m.skinTypes[3],3);
  assert.deepEqual([...m.morphs[0].ids],[1]);
  assert.deepEqual(modelMaterials(pmx),[{index:0,path:'maps/paper.png'}]);
  assert.deepEqual(modelMaterials(pmx,[0]),[]);
  for(const b of [pmx.slice(0,20),pmx.slice(0,-1),Buffer.alloc(250)])assert.throws(()=>readPmx(b));
  for(const b of [vmd.slice(0,20),vmd.slice(0,-1),Buffer.alloc(250)])assert.throws(()=>readVmd(b));
});
test('motion bundles round trip through the native project; metadata cannot provide external URLs',()=>{
  const dataUrl=encodeMotion(raw);
  const scene=normalizeModelingRecipe({...blankModel(),...motionSettings(1.75,2),
    objects:[makeModelObject('asset','test',{asset:'m',inPlace:false,secondary:false})],
    assets:[{id:'m',name:'pin.pmx',dataUrl}],muteScore:true});
  assert.equal(scene.fps,60);
  assert.equal(scene.objects[0].secondary,false);
  assert.equal(scene.muteScore,true);
  const decoded=decodeMotion(scene.assets[0].dataUrl);
  assert.deepEqual(Buffer.from(decoded.pmx),pmx);
  assert.deepEqual(Buffer.from(decoded.motions[0].bytes),vmd);
  assert.deepEqual(Buffer.from(decoded.audio.bytes),wav);
  assert.equal(encodeMotion(decoded),dataUrl);
  assert.throws(()=>decodeMotion(dataUrl.slice(0,-52)));
  assert.throws(()=>encodeMotion({...raw,audio:{name:'bad.wav',bytes:image}}));
  assert.throws(()=>encodeMotion({...raw,hidden:['0']}));
  assert.throws(()=>normalizeModelingRecipe({...scene,assets:[{id:'m',dataUrl:'https://example.invalid/model.pmx'}]}));
});
test('motion solves exact keys, fractional positions and independent seeks, with names normalized',()=>{
  const m=readPmx(pmx),v=readVmd(vmd),c=bindMotion(m,v);
  assert.equal(trackName('右足ＩＫ'),'右足IK');
  assert.equal(c.duration,2);
  assert.equal(c.stats.matched,1);
  assert.deepEqual(activeMorphs(m,c),[0]);
  const solver=createPoseSolver(m,c);
  solver.sample(59/60);
  assert(Math.abs(solver.position[0].x-.25)<1e-6);
  assert(Math.abs(solver.orientation[0].z-Math.sin(Math.PI/8))<1e-6);
  assert.equal(solver.morphWeights[0],.5);
  const mid=solver.position[1].toArray();
  solver.sample(0);solver.sample(59/30);
  assert.equal(solver.position[0].x,.5);
  solver.sample(59/60);
  assert.deepEqual(solver.position[1].toArray(),mid);
  solver.sample(59/30,true);
  assert.equal(solver.position[0].x,0);
  assert.equal(bezierWeight(.5,0,0,127,127),.5);
  assert(bezierWeight(.5,95,0,125,87)<.3);
});
test('two-bone leg reaches the IK target and inherited rotations use solved pose',()=>{
  const bones=[[-1,0,2,0],[0,0,1,0],[1,0,0,0],[-1,0,.5,.5],[-1,0,1,0]].map(([parent,...position],id)=>({name:'b'+id,parent,position,layer:id===4?2:0}));
  bones[4].grant={source:1,rotation:true,ratio:1};
  const model={bones,order:[0,1,2,3,4],morphs:[],ik:[{target:3,effector:2,links:[{index:1,min:[0,0,0],max:[Math.PI,0,0]},{index:0}]}]};
  const pose=createPoseSolver(model,{last:60,tracks:[],toggles:[],expressions:[]});
  pose.sample(.2);
  assert(pose.position[2].distanceTo(pose.position[3])<1e-6);
  assert(pose.rotation[1].x>0);
  assert(pose.rotation[4].angleTo(pose.rotation[1])<1e-6);
});

test('PMX hard pin keeps an independent root and a single dynamic bone, even while seeking ahead of cache',()=>{
  const {pmx,vmd}=motionFixture(undefined,{pendant:true});
  const m=readPmx(pmx),clip=bindMotion(m,readVmd(vmd));
  assert.deepEqual(m.bones.map(b=>b.parent),[-1,-1]);
  const plan=dynamicsPlan(m);
  assert.deepEqual(plan.indices,[1]);
  assert.equal(plan.joints.length,1);
  assert.deepEqual(plan.params.map(b=>b.type),[0,1]);
  const joint=jointProjection(m),pose=createPoseSolver(m,clip);
  const cache=motionCache(m,clip,1.8);
  const lever=new T.Vector3().fromArray(m.constraints[0].position);
  assert.equal(joint.anchors,1);
  for(const time of [59/30,.107,0,.893,59/30]){
    pose.sample(time);
    const aim=lever.clone().applyQuaternion(pose.orientation[0]).add(pose.position[0]);
    const source=pose.orientation[0].clone();
    assert(!cache.available(time));
    cache.apply(pose,time);
    assert(aim.distanceTo(pose.position[1])<1e-6);
    assert(source.equals(pose.orientation[0]));
    joint.correct(pose,8);
    assert(aim.distanceTo(pose.position[1])<1e-6);
    const rel=source.invert().multiply(pose.orientation[1]);
    assert(Math.abs(new T.Euler().setFromQuaternion(rel).z)<=.250001);
  }
  cache.cancel();
  assert.deepEqual(m.bones.map(b=>b.parent),[-1,-1]);
});


test('Long, densely bound motions retain the same solve rate and charge for unique channels only',()=>{
  const bodies=Array.from({length:701},(_,i)=>({type:1,boneIndex:i%600}));
  const timing=motionLayout({bodies},120);
  assert.equal(timing.rate,60);
  assert.equal(timing.frames,7201);
  assert.equal(timing.dynamic,600);
  assert.equal(timing.bytes,600*28*7201);
});

test('fractional cache samples keep both the primary pin and its free chain closed during in-place travel',async()=>{
  const {pmx,vmd}=motionFixture(undefined,{pendant:true});
  const model=readPmx(pmx),clip=bindMotion(model,readVmd(vmd));
  const end=new T.Vector3(0,1.6,0);
  model.bones.push({...model.bones[1],name:'free end',position:end.toArray()});
  model.order.push(2);
  model.bodies.push({...model.bodies[1],boneIndex:2,position:end.toArray()});
  model.constraints.push({...model.constraints[0],rigidBodyIndex1:1,rigidBodyIndex2:2,position:end.toArray()});
  const pose=createPoseSolver(model,clip),arm=new T.Vector3().fromArray(model.bones[1].position);
  const cache=motionCache(model,clip,1.8);
  const worker=globalThis.Worker;
  // Supply exact samples on the cache grid. Linear interpolation of their
  // translations alone would trace a chord instead of the anchor's arc.
  globalThis.Worker=class{
    postMessage({frames,rate}){
      const slice=new Float32Array(frames*14);
      for(let i=0;i<frames;i++){
        pose.sample(i/rate);
        for(const [j,offset] of [arm,end].entries()){
          const at=i*14+j*7;
          offset.clone().applyQuaternion(pose.orientation[0]).add(pose.position[0]).sub(offset).toArray(slice,at);
          pose.orientation[0].toArray(slice,at+3);
        }
      }
      this.onmessage({data:{indices:[1,2]}});
      // The half-frame sampling below must also work across chunk boundaries.
      for(let i=0;i<frames;i+=20){
        const count=Math.min(frames-i,20);
        this.onmessage({data:{start:i,count,slice:slice.slice(i*14,(i+count)*14)}});
      }
      this.onmessage({data:{done:true}});
    }
    terminate(){}
  };
  try{
    await cache.start();
    assert.equal(cache.stats().status,'ready');
    for(const t of [19.5/60,110.4/60,3.1/60,60.5/60])for(const inPlace of [false,true]){
      assert(cache.available(t));
      pose.sample(t,inPlace);cache.apply(pose,t);
      const expected=arm.clone().applyQuaternion(pose.orientation[0]).add(pose.position[0]);
      assert(pose.position[1].distanceTo(expected)<1e-7);
      const seam=end.clone().sub(arm).applyQuaternion(pose.orientation[1]).add(pose.position[1]);
      assert(pose.position[2].distanceTo(seam)<1e-7);
    }
  }finally{
    cache.cancel();
    if(worker===undefined)delete globalThis.Worker;else globalThis.Worker=worker;
  }
});

test('a welded pair with two pins closes in world space without editing the independent roots',()=>{
  const {pmx}=motionFixture(undefined,{pendant:true});
  const m=readPmx(pmx),pin=m.constraints[0],center=new T.Vector3(.5,.8,0);
  m.bones.push({...m.bones[1],name:'second',position:center.toArray()});m.order.push(2);
  m.bodies.push({...m.bodies[1],boneIndex:2,position:center.toArray()});
  m.constraints.push({...pin,rigidBodyIndex2:2,position:center.toArray()},
    {...pin,rigidBodyIndex1:1,rigidBodyIndex2:2,position:[.25,.8,0],
      rotationLimitation1:[0,0,0],rotationLimitation2:[0,0,0]});
  const source=structuredClone(m.bones);
  const pose=createPoseSolver(m,null);
  pose.sample(0);
  pose.local[0].set(5,-1,3);
  pose.rotation[0].setFromAxisAngle(new T.Vector3(0,0,1),1.6);
  pose.update(0);
  const proj=jointProjection(m);
  assert.equal(proj.cycles,1);
  proj.correct(pose,80);
  for(const i of [1,2]){
    const target=new T.Vector3(...m.bones[i].position).applyQuaternion(pose.orientation[0]).add(pose.position[0]);
    assert(target.distanceTo(pose.position[i])<1e-5);
  }
  assert(pose.orientation[1].angleTo(pose.orientation[2])<1e-6);
  assert.deepEqual(m.bones,source);
});

test('rotation grants stay continuous at 180 degrees in either scrub direction, unset grants do not use bone zero',()=>{
  const model=readPmx(pmx),clip=bindMotion(model,readVmd(vmd));
  model.bones[0].axis=[0,0,1];
  model.bones[1].grant={source:0,ratio:.5,rotation:true};
  const rad=d=>d*Math.PI/180;
  for(const [i,degree] of [170,190].entries()){
    const q=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),rad(degree));
    clip.tracks[0].keys[i].quaternion=q.toArray().map(x=>i?-x:x);
  }
  const original=structuredClone(clip.tracks[0].keys);
  const pose=createPoseSolver(model,clip);
  for(const t of [1,.51,.49,0,.49999,.50001,1]){
    pose.sample(t*59/30);
    const twist=pose.rotation[1];
    assert(Math.abs(2*Math.atan2(twist.z,twist.w)-rad(85+10*t))<1e-5);
  }
  assert.deepEqual(structuredClone(clip.tracks[0].keys),original);
  model.bones[1].grant.source=-1;
  const idle=createPoseSolver(model,clip);idle.sample(1);
  assert(idle.rotation[1].equals(new T.Quaternion()));
});

test('three.js bones use authored parent order, detached SDEF and CPU hit coordinates agree in bind pose',()=>{
  const model=readPmx(pmx),pose=createPoseSolver(model,null);
  const mesh=new T.SkinnedMesh(new T.BufferGeometry(),[new T.MeshStandardMaterial()]);
  mesh.geometry.setAttribute('skinWeight',new T.BufferAttribute(model.weights,4));
  mesh.geometry.setAttribute('skinIndex',new T.BufferAttribute(model.joints,4));
  pose.sample(0);
  const skin=skinSetup(mesh,model,pose);skin.update();
  try{
    const [root,tip]=mesh.skeleton.bones;
    assert.equal(tip.parent,root);
    assert.equal(root.parent,null);
    assert.equal(mesh.bindMode,T.DetachedBindMode);
    for(let i=0;i<3;i++){
      const p=new T.Vector3().fromArray(model.positions,i*3);
      assert(mesh.applyBoneTransform(i,p.clone()).distanceTo(p)<1e-6);
    }
    pose.rotation[0].setFromAxisAngle(new T.Vector3(0,0,1),Math.PI/3);
    pose.local[0].set(2,-.2,0);
    pose.branch(0);skin.update();
    const p=new T.Vector3().fromArray(model.positions,3);
    const expected=p.clone().applyQuaternion(pose.orientation[0]).add(pose.position[0]);
    assert(mesh.applyBoneTransform(1,p).distanceTo(expected)<1e-6);
    assert(tip.getWorldPosition(new T.Vector3()).distanceTo(pose.position[1])<1e-6);
  }finally{skin.dispose();mesh.geometry.dispose();mesh.material[0].dispose();}
});

test('a performance pass rejects a filtered rig, a missing texture, missing faces and missing dynamics',()=>{
  const asset={id:'m',dataUrl:encodeMotion(raw)};
  const scene={objects:[{type:'asset',asset:'m'}],assets:[asset]};
  const rig=checkRigSource(asset);
  assert.doesNotThrow(()=>checkFullRigs(scene,[rig]));
  assert.throws(()=>checkFullRigs(scene,[{...rig,triangles:0}]),/Displayed rig/);
  assert.throws(()=>checkFullRigs(scene,[{...rig,sourceTriangles:0}]),/Displayed rig/);
  assert.throws(()=>checkRigSource({dataUrl:encodeMotion({...raw,hidden:[0]})}),/unfiltered/);
  assert.throws(()=>checkRigSource({dataUrl:encodeMotion({...raw,images:[]})}),/texture/);
  asset.dataUrl=encodeMotion({...raw,pmx:motionFixture(undefined,{pendant:true}).pmx});
  const pendant={...checkRigSource(asset),clip:{},physics:{channels:0}};
  assert.throws(()=>checkFullRigs(scene,[pendant]),/channel count/);
  pendant.physics.channels=1;
  checkFullRigs(scene,[pendant]);
});

test('PMX texture paths stay under the selected model, including real paths',async()=>{
  for(const s of ['../p.png','/p.png','D:\\p.png','https://a/p.png','foo.png?','./../x.jpg','\\\\host\\dir\\x.png','image.svg','con.png','maps/./p.png','maps\\..\\secret.jpg'])assert.equal(imagePath(s),'');
  assert.equal(imagePath('.\\maps\\纸.png'),'maps/纸.png');
  const parent=await mkdtemp(path.join(tmpdir(),'pms-motion-'));
  const root=path.join(parent,'scene'),file=path.join(root,'test.pmx');
  await mkdir(root);await mkdir(path.join(root,'maps'));
  await writeFile(file,pmx);
  await writeFile(path.join(root,'maps','paper.png'),image);
  assert.equal((await localPmx(file)).images.length,1);
  await mkdir(path.join(parent,'outside'));
  await writeFile(path.join(parent,'outside','paper.png'),image);
  await symlink(path.join(parent,'outside'),path.join(root,'link'),process.platform==='win32'?'junction':'dir');
  await writeFile(file,motionFixture('link/paper.png').pmx);
  assert.equal((await localPmx(file)).images.length,0);
});
test('PMX, VMD and WAV travel together; no accidental project replacement',()=>{
  assert.equal(planFileDrop([{name:'x.PMX'},{name:'a.vmd'},{name:'music.wav'}]).mode,'motion');
  assert.equal(planFileDrop([{name:'a.vmd'}]).mode,'motion');
  assert.throws(()=>planFileDrop([{name:'x.pmx'},{name:'y.pmx'}]));
  assert.throws(()=>planFileDrop([{name:'x.pmx'},{name:'y.pms'}]));
  assert.equal(planFileDrop([{name:'x.pmx'}],{zone:'world'}).accepted.length,0);
});
test('camera history rejects cuts, repeated frames, resizes and unrelated samples',()=>{
  const prev={width:1120,height:574};
  assert(historyAllowed(1/60,1120,574,prev));
  assert(historyAllowed(-1/30,1120,574,prev));
  assert(!historyAllowed(0,1120,574,prev));
  assert(!historyAllowed(.12,1120,574,prev));
  assert(!historyAllowed(1/60,896,459,prev));
  assert(!historyAllowed(1/60,1120,574,null));
});
test('interactive terrain preserves original streams and reaches all four corners on odd grids',()=>{
  const nx=249,nz=207,n=(nx+1)*(nz+1);
  const g=new T.BufferGeometry(),positions=new T.BufferAttribute(new Float32Array(n*3),3);
  const indices=new T.BufferAttribute(new Uint32Array(nx*nz*6),1);
  g.setAttribute('position',positions);g.setIndex(indices);
  const preview=simplifyGrid(g,nx,nz);
  assert.strictEqual(preview.attributes.position,positions);
  assert.strictEqual(g.index,indices);
  assert.equal(preview.index.count,Math.ceil(nx/2)*Math.ceil(nz/2)*6);
  for(const i of [0,nx,n-nx-1,n-1])assert(preview.index.array.includes(i));
  assert(preview.index.array.every(i=>i<n));
  let removed=false;
  preview.addEventListener('dispose',()=>removed=true);
  g.dispose();assert(removed);
});
test('interactive detail responds to sustained load only, never changes export or another project',()=>{
  const b=previewBudget(),s={};
  assert.equal(b.choose(s,'auto',true,true),1);
  for(let i=1;i<=32;i++)b.record(i*32,1);
  assert.equal(b.choose(s,'auto',true,true),2);
  assert.equal(b.choose(s,'auto',false,true),0);
  assert.equal(b.choose(s,'full',true,true),0);
  assert.equal(b.choose({},'auto',true,false),0);
});
