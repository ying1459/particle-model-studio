import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {secondaryInterval,advanceDynamics} from '../src/modeling/secondary-priority.js';
import {outsideLightColumn,clearMirror} from '../src/modeling/mirror-column.js';
import {combinedSurface,pairStorage} from '../src/modeling/material-pair.js';
import {createMotionScore} from '../src/ui/motion-score.js';
import {cloudSlide,bankWindow} from '../src/modeling/cloud-shadow.js';
import {poseStroke,poseOffsets,keysHere,normalizePoseKeys} from '../src/core/pose-keys.js';
import {previewBudget,transportSample,displayHeadroom,refinementGate} from '../src/core/preview-budget.js';
import {supportsStage,stageIdentity,liveRoot,canTransferView} from '../src/modeling/stage-plan.js';
import {jointProducts,posePalettes,sharePalettes,solvedPalette,solvedMatrices} from '../src/modeling/skin-palette.js';
import {morphSpan,shapeLayouts,constantShapes,releaseShapeLayout} from '../src/modeling/morph-span.js';
import {contactField} from '../src/modeling/rig-contact.js';
import {spans,contactPages,updateDisplacements} from '../src/modeling/deform-upload.js';
import {contactCage} from '../src/modeling/contact-cage.js';
import {registerCage} from '../src/modeling/cage-kernel.js';
import {windSectors} from '../src/modeling/wind-sectors.js';
import {coverEnvelope,movingCanopies,sweptIndices} from '../src/modeling/cover-window.js';
import {visitSupport} from '../src/modeling/skin-support.js';
import {strainTopology,strainSolver,paletteReader} from '../src/modeling/skin-strain.js';
import {strainKernel} from '../src/modeling/strain-kernel.js';
import {bindInfluences} from '../src/modeling/extra-influences.js';
import {poseRuns,modelSnapshot} from '../src/core/motion-history.js';
import {faceStream} from '../src/modeling/mmd-skin.js';

test('streaming physics only borrows time ahead of the playhead, never numerical steps',async()=>{
  assert.equal(secondaryInterval(200,0,60),0);
  assert.equal(secondaryInterval(3,1,60),0);
  assert.equal(secondaryInterval(6,2,60),0);
  assert.equal(secondaryInterval(Infinity,1,60),0);
  assert(secondaryInterval(12,1,60)>secondaryInterval(6,1,60));
  assert(secondaryInterval(100,.25,60)<=28);
  const seen=[];
  function* poses(){
    for(let i=0;i<19;i++){seen.push(i);yield i;}
  }
  await advanceDynamics(poses(),()=>seen.length===2?4:0);
  assert.deepEqual(seen,Array.from({length:19},(_,i)=>i));
  function* failed(){yield 0;throw Error('worker test');}
  await assert.rejects(advanceDynamics(failed(),()=>0),/worker test/);
});

test('a stationary reflection is sealed only if the complete shadow column misses its lens',()=>{
  const cell={minX:.36,minY:.23,maxX:.47,maxY:.42};
  const identity=new T.Matrix4();
  assert(!outsideLightColumn(identity,cell));
  assert(!outsideLightColumn(new T.Matrix4().makeTranslation(0,0,10000),cell)); // only depth changed
  assert(!outsideLightColumn(new T.Matrix4().makeScale(0,1,1),cell));
  const side=new T.Matrix4().makeTranslation(.65,0,0);
  assert(outsideLightColumn(side,cell));
  assert(!outsideLightColumn(side,cell,.011,.011));
  const r={domain:cell,extent:{x:4096,y:4096},matrix:identity,filter:{x:.01,y:.01,z:.01,w:.03},bias:.01};
  const camera={matrixWorldInverse:identity,projectionMatrix:side};
  assert(!clearMirror(camera,identity,r));
  camera.projectionMatrix=new T.Matrix4().makeTranslation(.79,0,0);
  assert(clearMirror(camera,identity,r));
  assert(!clearMirror(camera,side,r));
  assert(!clearMirror(camera,identity,{...r,domain:{...cell,minY:.001}}));
  assert(!clearMirror(camera,identity,{...r,domain:{...cell,maxY:NaN}}));
  const subset={width:1024,height:512,scissor:new T.Vector4(0,0,512,512)};
  camera.projectionMatrix.identity();
  assert(clearMirror(camera,identity,r,subset));
  subset.scissor.set(512,0,512,512);
  assert(!clearMirror(camera,identity,r,subset));
  subset.scissor.set(0,0,690,512);
  assert(!clearMirror(camera,identity,r,subset)); // PCSS and guard band
  const rounded=identity.clone();
  rounded.elements[15]=1-Number.EPSILON;
  subset.scissor.set(0,0,512,512);
  assert(clearMirror(camera,rounded,{...r,matrix:rounded},subset));

  // A point known to be inside the mirrored frustum can never be
  // separated, even under perspective, oblique and reversed sun axes.
  for(let k=0;k<130;k++){
    const p=new T.Matrix4().makePerspective(-.09,.13,.08,-.11,.1,179);
    const rot=new T.Matrix4().makeRotationFromEuler(new T.Euler(k*.17,k*.37,k*.19));
    p.multiply(rot).multiply(new T.Matrix4().makeTranslation(k%7,-2,k%11));
    const point=new T.Vector3(.99*Math.cos(k),.99*Math.sin(k),k/66-.99).applyMatrix4(p.clone().invert());
    const box={minX:point.x-.005,maxX:point.x+.003,minY:point.y-.015,maxY:point.y};
    assert(!outsideLightColumn(p,box));
  }
});

test('paired glTF material keeps all original levels and rejects any additional channel consumer',()=>{
  const texture=new T.Texture({width:4096,height:4096});
  texture.flipY=false;
  const mat=new T.MeshStandardMaterial({roughnessMap:texture,metalnessMap:texture});
  assert.equal(combinedSurface(mat),texture);
  assert.deepEqual(pairStorage(4096,4096),{levels:13,size:44739242});
  assert.deepEqual(pairStorage(7,5),{levels:3,size:84});
  assert.deepEqual(pairStorage(1,5),{levels:3,size:16});
  for(const slot of ['aoMap','map','emissiveMap','alphaMap','normalMap']){
    mat[slot]=texture.clone();assert(!combinedSurface(mat));mat[slot]=null;
  }
  for(const [k,v] of Object.entries({format:T.RGBFormat,flipY:true,generateMipmaps:false,channel:-1,
    isRenderTargetTexture:true,premultiplyAlpha:true,colorSpace:T.SRGBColorSpace,type:T.HalfFloatType,mipmaps:[{}]})){
    const prev=texture[k];texture[k]=v;
    assert(!combinedSurface(mat),k);
    texture[k]=prev;
  }
  mat.metalnessMap=texture.clone();assert(!combinedSurface(mat));
});

test('live shot clock is full resolution, uses real project frames and never accumulates time debt',()=>{
  const clock=previewBudget(),model={};
  for(let i=0;i<90;i++){
    assert.equal(clock.choose(model,'stage',true,true),0);
    clock.record(40*i,0);
  }
  assert.equal(transportSample(122/60,2,60,1,10),121/60);
  assert.equal(transportSample(118/60,2,60,-1,10),119/60);
  for(const dir of [1,-1]){
    let p=2;
    const at=t=>transportSample(2+dir*t/60,p,60,dir,10);
    // Late, then three spare display refreshes. No skipped or
    // repeated frame, and we are caught up to the sound clock.
    for(const [i,t] of [3,3,4,4,5].entries()){
      p=at(t);
      assert.equal(Math.round(p*60),120+dir*(i+1));
    }
    assert.equal(at(10),(120+dir*10)/60);
    assert.equal(transportSample(2+dir*3/30,2,30,dir,10),(60+dir*3)/30);
  }
  assert.equal(transportSample(5.1,2,60,1,10),5.1);
  assert.equal(transportSample(.01,9.99,60,1,10),0);
  assert.equal(transportSample(11,0,60,-1,10),10);
  for(const hz of [60,90,120,144]){
    let p=0;
    for(let i=0;i<=hz*4;i++){
      const t=i/hz,present=transportSample(t,p,60,1,4);
      assert(present>=p&&Math.round(present*60)-Math.round(p*60)<=1);
      assert(Math.abs(t-present)<=1/60+1e-8);
      p=present;
    }
    assert.equal(p,4);
  }
});

test('only spare refreshes can absorb a third frame; the live meter excludes repeated submissions',()=>{
  const display=displayHeadroom(),budget=previewBudget(),doc={};
  for(let k=0;k<12;k++)assert(!display.tick(1+k*1000/60,60));
  assert.equal(transportSample(124/60,2,60,1,9),124/60);
  display.reset();display.tick(1,60);
  assert(display.tick(1+1000/120,60));
  assert.equal(transportSample(124/60,2,60,1,9,true),121/60);
  assert.equal(transportSample(125/60,2,60,1,9,true),125/60);
  assert(!display.tick(150,60)); // one anomalous callback is not a faster display
  display.reset();
  for(let i=0;i<20;i++)display.tick(1+i*1000/144,60);
  for(let i=1;i<=7;i++)assert(display.tick(133+i*24,60));
  assert.equal(transportSample(124/60,2,60,1,9,display.tick(318,60)),121/60);
  assert.equal(transportSample(125/60,2,60,1,9,display.tick(335,60)),125/60);
  for(let i=0;i<25;i++)display.tick(355+i*17,60);
  assert(!display.tick(784,60));
  display.reset();assert(!display.tick(1,60));
  for(let k=0;k<142;k++){
    assert.equal(budget.choose(doc,'stage',true,true),0);
    budget.record(k*1000/120,0,Math.floor(k/2));
  }
  assert.deepEqual(budget.stats(),{fps:60,p95:16.7,level:0});
});

test('starting at the cued sample never forces a seek; real jumps, repeat and reverse still work',()=>{
  const savedAudio=globalThis.Audio,savedDocument=globalThis.document;
  const seeks=[];
  let player;
  try{
    globalThis.document={hidden:false};
    globalThis.Audio=class {
      constructor(){player=this;this.duration=10;this.at=0;this.paused=true;}
      get currentTime(){return this.at;}
      set currentTime(v){this.at=v;seeks.push(v);}
      play(){this.paused=false;return Promise.resolve();}
      pause(){this.paused=true;}
      removeAttribute(){}
      load(){}
    };
    const score=createMotionScore(()=>assert.fail());
    score.attach({url:'blob:mock'},false);
    score.play(0);assert.deepEqual(seeks,[]);assert(!score.stats().paused);
    score.play(2.5);assert.deepEqual(seeks,[2.5]);
    score.play(2.5,false);assert(score.stats().paused);
    score.play(2.5);assert.deepEqual(seeks,[2.5]);
    player.ended=true;score.play(2.5);assert.deepEqual(seeks,[2.5,2.5]);
    score.release();
  }finally{
    if(savedAudio===undefined)delete globalThis.Audio;else globalThis.Audio=savedAudio;
    if(savedDocument===undefined)delete globalThis.document;else globalThis.document=savedDocument;
  }
});

test('idle refinement does not queue expensive frames over an edit or wait on the UI thread',()=>{
  let requests=0,deletes=0,available=false;
  const gl={TIMEOUT_EXPIRED:2,SYNC_GPU_COMMANDS_COMPLETE:1,
    fenceSync(k,flag){assert.equal(k,1);assert.equal(flag,0);return ++requests;},
    clientWaitSync(f,flags,budget){assert(f);assert.equal(flags,0);assert.equal(budget,0);return available?3:2;},
    deleteSync(f){assert(f);deletes++;}
  };
  const gate=refinementGate(()=>gl);
  assert(gate.ready());gate.mark();assert(!gate.ready());gate.mark();
  assert.equal(requests,1);available=true;assert(gate.ready());assert.equal(deletes,1);
  gate.mark();available=false;assert(!gate.ready());gate.cancel();
  assert(gate.ready());assert.equal(deletes,2);
});

test('light field signatures ignore poses and asset bytes, not physical or camera changes',()=>{
  const actor={id:'actor',type:'asset',visible:true},tile={id:'ground',type:'terrain',position:[2,0,0],visible:true};
  const parts=new Map([['actor',{group:new T.Group(),handles:{}}],['ground',{group:new T.Group()}]]);
  const camera=new T.PerspectiveCamera(),light=new T.DirectionalLight();
  const surface={sky:'weather',surface:'water'};
  const model={objects:[actor,tile],daylight:1,pipeline:'physical',view:'shot',camera:{keys:[{}]},
    assets:[{toJSON(){throw Error('read an embedded file');}}],exposure:1};
  const key=(rev=1,w=1870)=>stageIdentity(model,parts,camera,light,w,960,2,rev);
  assert(supportsStage(model,surface));assert(liveRoot(actor,parts.get('actor')));
  const lens={position:[0,3,5],target:[1,0,0],fov:42};
  const can=(b,ease)=>supportsStage({...model,camera:{keys:[lens,b],ease}},surface);
  assert(can({...lens,time:2}));assert(!can(lens,'spline'));assert(!can({...lens,target:[1,.01,0]}));
  assert(!can({fov:42}));assert(!can({...lens,fov:54}));
  assert(!supportsStage({...model,camera:{follow:'actor'}},surface));
  assert(!supportsStage({...model,curves:{wind:[{}]}},surface));
  assert(!supportsStage({...model,view:'orbit'},surface));
  assert(supportsStage({...model,view:'orbit'},surface,true));
  assert(!supportsStage({...model,view:'orbit',fixtures:[{}]},surface,true));
  assert(!supportsStage({...model,view:'orbit',curves:{wind:[{}]}},surface,true));
  assert(!supportsStage({...model,objects:[{visible:true,type:'lamp'},actor]},surface));
  assert(!supportsStage(model,{...surface,skyline:true}));
  const a=key();assert(a);
  model.seconds=2;actor.poseKeys=[{time:1}];actor.position=[2,3,4];
  assert.equal(key(),a);assert.notEqual(key(2),a);assert.notEqual(key(1,2000),a);
  tile.position[0]++;assert.notEqual(key(),a);tile.position[0]--;
  camera.position.y++;camera.updateMatrixWorld();assert.notEqual(key(),a);
  const b=key();model.exposure=.97;assert.notEqual(key(),b);
  const c=key();parts.get('ground').group=new T.Group();assert.notEqual(key(),c);
});


test('an unavailable resolved FBO falls back before touching the view, without leaving the wrong target bound',()=>{
  const target={},previous={};
  const gl={blitFramebuffer(){},checkFramebufferStatus:()=>2,FRAMEBUFFER_COMPLETE:2};
  let current=previous,fb={};
  const renderer={getContext:()=>gl,getRenderTarget:()=>current,setRenderTarget:x=>{current=x;},
    properties:{get:x=>{assert.equal(current,x);return {__webglFramebuffer:fb};}}};
  assert(canTransferView(renderer,target));assert.equal(current,previous);
  fb=[{}];assert(!canTransferView(renderer,target));assert.equal(current,previous);
  fb=undefined;assert(!canTransferView(renderer,target));
  fb={};gl.checkFramebufferStatus=()=>4;assert(!canTransferView(renderer,target));
  delete gl.blitFramebuffer;assert(!canTransferView(renderer,target));assert.equal(current,previous);
});

test('solar cloud motion is a projected translation; finite fog uses a conservative independent window',()=>{
  const axes=new T.Matrix3().setFromMatrix4(new T.Matrix4().makeRotationFromEuler(new T.Euler(.7,.3,.5)));
  const inv=1/311,wind=.83,scale=.554,seed=135;
  const p=new T.Vector3(17.2,9.3,-44.65);
  const from=8.066,to=8.22,slide=cloudSlide(new T.Vector2(),axes,inv,scale,wind,to-from);
  const sun=new T.Vector3().setFromMatrix3Column(axes,2);
  const column=(position,t)=>{
    const d=(132-position.y)/sun.y;
    return position.clone().addScaledVector(sun,d).multiplyScalar(.001/Math.max(.16,scale*1.98))
      .add(new T.Vector3(seed*.137-t*wind*.017,seed*.276,seed*.318-t*wind*.006));
  };
  const shifted=p.clone().add(new T.Vector3(slide.x*2/inv,slide.y*6/inv,0).applyMatrix3(axes));
  assert(column(shifted,from).distanceTo(column(p,to))<1e-12);
  assert.equal(cloudSlide(new T.Vector2(),axes,inv,scale,0,1).lengthSq(),0);
  const origin=new T.Vector3(-23,0,18),ball=new T.Matrix4().compose(p,
    new T.Quaternion().setFromEuler(new T.Euler(1.01,-.46,.46)),new T.Vector3(52,19,7));
  const size=448,rect=bankWindow([ball.clone().invert()],1,axes,origin,inv,size);
  const eye=axes.clone().transpose();
  for(let i=0;i<1000;i++){
    const n=new T.Vector3(Math.cos(i*.157),Math.sin(i*.37+1),Math.sin(i*.19)).normalize()
      .applyMatrix4(ball).sub(origin).applyMatrix3(eye).multiplyScalar(.5*size*inv).addScalar(.5*size);
    assert(n.x>rect.x+1&&n.x<rect.x+rect.w-1&&n.y>rect.y+1&&n.y<rect.y+rect.h-1);
  }
});


test('one dense stroke spans the full time grid; current, replayed and reverse offsets agree',()=>{
  const config={point:'rightHand',clip:-2,fade:.38,start:0,fps:60,direction:1};
  const first=poseStroke([],config);
  for(let i=0;i<60*120;i++)assert(first.sample(i/60,[.23*Math.sin(i),.1234,i*.0001]));
  assert.equal(first.count,7200);assert.equal(first.keys.length,7200);
  const reference=normalizePoseKeys(first.keys);
  const reverse=poseStroke(reference,{...config,start:119.99,direction:-1});
  for(let i=7199;i>3400;i--){
    const time=i/60;
    assert(reverse.sample(time,[.125,-.08,.09]));
    const v=poseOffsets(reverse.keys,-2,time).rightHand;
    assert(Math.abs(v[0]-reference[i].delta[0]-.125)<1e-12);
    v[0]=9;
    assert.notEqual(poseOffsets(reverse.keys,-2,time).rightHand[0],9);
  }
  assert.deepEqual(first.keys,reference);
  for(let i=0;i<7200;i+=13){
    const {time,delta}=reverse.keys[i];
    assert.deepEqual(poseOffsets(reverse.keys,-2,time).rightHand,delta);
    assert.equal(poseOffsets(reverse.keys,0,time),null);
    assert.equal(keysHere({take:{},poseKeys:reverse.keys},time,60).length,1);
  }
  const history=modelSnapshot({objects:[{poseKeys:reverse.keys}]},true);
  assert.equal(history.objects[0].poseKeys,reverse.keys);
  const copy=modelSnapshot(history);
  copy.objects[0].poseKeys[0].delta[0]=1;
  assert.notEqual(reverse.keys[0].delta[0],1);
});

test('only exactly matching skins within one actor share a palette; a second pose is never stale',()=>{
  const root=new T.Group(),a=new T.Bone(),b=new T.Bone();
  a.position.set(-3,.44,.03);a.rotation.set(.2,-.7,.17);b.position.set(1,1,2);
  root.add(a);a.add(b);root.updateMatrixWorld(true);
  const make=()=>{
    const mesh=new T.SkinnedMesh();
    mesh.bind(new T.Skeleton([a,b]),new T.Matrix4());
    root.add(mesh);return mesh;
  };
  const x=make(),y=make(),z=make();
  z.skeleton.boneInverses[1].elements[4]+=.000001;
  assert.equal(sharePalettes(root),2);
  assert.equal(x.skeleton,y.skeleton);assert.notEqual(x.skeleton,z.skeleton);
  const parts=new Map([[0,{asset:{},group:root}]]);
  const texture=x.skeleton.computeBoneTexture().boneTexture;
  for(let i=0;i<3;i++){
    b.rotation.set(.4+i,.7*i,.13);root.updateMatrixWorld(true);
    const previous=texture.version;
    const expected=x.skeleton.clone();expected.update();
    if(i===2)solvedPalette(x.skeleton,x.skeleton.bones.map((joint,j)=>
      new T.Matrix4().multiplyMatrices(joint.matrixWorld,x.skeleton.boneInverses[j])));
    const frame=i===1?new Map():null;
    if(frame){
      const a=jointProducts(x.skeleton,frame);
      assert.equal(a,jointProducts(y.skeleton,frame));
      assert.notEqual(a,jointProducts(z.skeleton,frame));
      assert.equal(frame.size,2);
    }
    const scope=posePalettes(parts,frame);
    try{
      if(frame)assert.equal(solvedMatrices(x.skeleton),frame.get(x.skeleton).matrices);
      assert.equal(scope.count,2);x.skeleton.update();y.skeleton.update();
      assert.equal(texture.version,previous+1);
      assert.deepEqual(x.skeleton.boneMatrices.slice(0,32),expected.boneMatrices);
    }finally{scope.end();}
    if(frame)assert(!solvedMatrices(x.skeleton));
    x.skeleton.update();assert.equal(texture.version,previous+2);
  }
});

test('a constant shape layout retains every vertex, joint set and nonzero weight, then restores source identity',()=>{
  const p=new T.Float32BufferAttribute([1,2,3,-4,5,6,13,9,7],3);
  const g=new T.BufferGeometry().setAttribute('position',p).setIndex([0,1,2]);
  g.setAttribute('weights_1',new T.Float32BufferAttribute(Array(12).fill(.02),4));
  g.morphTargetsRelative=true;
  g.morphAttributes.position=Array.from({length:23},(_,k)=>new T.Float32BufferAttribute(
    Array.from({length:9},(_,i)=>(i-4)*(k-10)*.005),3));
  const mesh=new T.Mesh(g),root=new T.Group();root.add(mesh);
  const parts=new Map([[0,{group:root,asset:{}}]]);
  const weights=mesh.morphTargetInfluences;
  const attrs=g.morphAttributes.position;
  constantShapes(mesh);
  for(let j=0;j<4;j++){
    weights[0]=j?.125:0;weights[4]=j?-1.03:0;weights[22]=j*.002;
    const expected=Array.from({length:3},(_,i)=>mesh.getVertexPosition(i,new T.Vector3()));
    const scope=shapeLayouts(parts);
    try{
      assert.equal(scope.views,1);assert.equal(scope.channels,23);assert.equal(scope.weighted,j?3:0);
      assert.equal(mesh.geometry.index,g.index);assert.equal(mesh.geometry.attributes.weights_1,g.attributes.weights_1);
      for(let i=0;i<3;i++)assert(mesh.getVertexPosition(i,new T.Vector3()).distanceTo(expected[i])<2e-6);
    }finally{scope.restore();}
    assert.equal(mesh.geometry,g);assert.equal(mesh.morphTargetInfluences,weights);
    assert.equal(g.morphAttributes.position,attrs);
  }
  assert.deepEqual([...morphSpan([0,-.1,0,0,1e-20,0],new Int32Array(2))],[1,5]);
  releaseShapeLayout(mesh);
});

test('a moving expression and a second mesh retain conservative eye, light and contact bounds',()=>{
  const g=new T.BufferGeometry();
  const base=new Float32Array([1,0,0,1,2,0,0,0,0]),p=new T.BufferAttribute(base.slice(),3);
  g.setAttribute('position',p);
  g.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0],4));
  g.setAttribute('skinIndex',new T.Uint16BufferAttribute(new Uint16Array(12),4));
  const mesh=new T.SkinnedMesh(g),bone=new T.Bone();
  mesh.bind(new T.Skeleton([bone]),new T.Matrix4());
  const pose=faceStream({positions:base,morphs:[{ids:[0],values:[.2,.4,-.5]}]},p,[0]);
  for(const weight of [0,1,-.3,2,.7]){
    bone.rotation.set(-weight,weight,.3);bone.updateMatrixWorld();pose([weight]);
    const bound=new T.Box3();
    assert(visitSupport(mesh,(x,y,z)=>bound.expandByPoint(new T.Vector3(x,y,z)),true));
    for(let i=0;i<3;i++)assert(bound.clone().expandByScalar(1e-7).containsPoint(mesh.getVertexPosition(i,new T.Vector3())));
  }
});

test('fixed light views bound every possible gust without shrinking the navigation guard',()=>{
  const g=new T.BoxGeometry(.02,1,.02).translate(0,.5,0);
  g.computeBoundingBox();
  const mesh=new T.InstancedMesh(g,new T.MeshStandardMaterial(),4);
  for(const [i,x] of [0,1.12,1.30,2].entries())mesh.setMatrixAt(i,new T.Matrix4().makeTranslation(x,0,0));
  coverEnvelope(mesh,.1);
  const at=wind=>sweptIndices(mesh,new T.Matrix4(),null,wind);
  assert.deepEqual(at(0),[0]);
  assert.deepEqual(at(1),[0,1]);
  assert.deepEqual(at(2),[0,1,2]);
  assert.deepEqual(at(),[0,1,2]);
  assert.deepEqual(at(NaN),at());
  assert.equal(mesh.count,4);
  mesh.dispose();mesh.material.dispose();g.dispose();
});

test('projected gusts choose real cutout geometry, not a plant name, camera shortcut or density change',()=>{
  const camera=new T.PerspectiveCamera(40,1.8,.1,1000);
  camera.updateMatrixWorld(true);
  const g=new T.PlaneGeometry(.82,1.1).translate(0,.5,0);
  g.computeBoundingBox();
  const make=(x,z,amplitude,opacity=true)=>{
    const material=new T.MeshStandardMaterial(opacity?{map:new T.Texture(),alphaTest:.44}:{});
    const mesh=new T.InstancedMesh(g,material,1);
    mesh.setMatrixAt(0,new T.Matrix4().makeTranslation(x,0,z));
    coverEnvelope(mesh,amplitude);
    return mesh;
  };
  const still=make(0,-6,0),near=make(0,-6,.02),far=make(0,-400,.02);
  const solid=make(0,-6,.02,false),outside=make(-180,-6,.02),tall=make(0,-90,.2);
  const forest=[still,near,far,solid,outside,tall];
  const snapshot=()=>forest.map(mesh=>[mesh.count,mesh.material.id,...mesh.instanceMatrix.array]);
  const before=snapshot();
  const candidates=wind=>movingCanopies(camera,forest,[],1920,1080,wind);
  assert.deepEqual(candidates(0),[]);
  assert.deepEqual(candidates(1),[near,tall]);
  camera.position.set(-180,0,0);camera.updateMatrixWorld(true);
  assert.deepEqual(candidates(1),[outside]);
  assert.deepEqual(snapshot(),before);
  for(const mesh of forest){mesh.dispose();mesh.material.map?.dispose();mesh.material.dispose();}
  g.dispose();
});

test('light sectors preserve all swept instances crossing boundaries and own no source geometry',()=>{
  const camera=new T.OrthographicCamera(-4,4,1,-1,.01,30);
  camera.position.set(0,0,4);camera.updateMatrixWorld(true);
  const g=new T.BoxGeometry(.2,.9,.2);g.computeBoundingBox();
  const material=new T.MeshStandardMaterial();
  const src=new T.InstancedMesh(g,material,5);
  const xs=[-3,-2,0,2,3];
  xs.forEach((x,i)=>src.setMatrixAt(i,new T.Matrix4().makeTranslation(x,0,0)));
  coverEnvelope(src,.05);src.updateMatrixWorld();
  let disposed=false;g.addEventListener('dispose',()=>{disposed=true;});
  const packets=windSectors(camera,[src],1024,4);
  assert.equal(packets.instances,5);assert.equal(packets.lanes.length,4);
  for(const {meshes,x,width} of packets.lanes){
    const positions=[];
    for(const m of meshes){
      assert.equal(m.geometry,g);assert.equal(m.material,material);
      for(let i=0;i<m.count;i++)positions.push(m.instanceMatrix.array[16*i+12]);
    }
    for(const v of xs){
      const pixel=(v/8+.5)*1024;
      if(pixel>=x&&pixel<=x+width)assert(positions.includes(v));
    }
  }
  packets.dispose();assert(!disposed);assert.equal(src.count,5);
});

test('history snapshots share only immutable data and preserve sparse keys inside a dense edit',()=>{
  const take={data:'abc',inPlace:false,sourceBones:['left'],holds:[[1,3,5]]};
  const model={objects:[{take,poseKeys:[{time:1}]}],assets:[{dataUrl:'video'}]};
  const before=modelSnapshot(model),part=modelSnapshot(model.objects[0]);
  take.data='new';take.holds[0][0]=0;take.sourceBones[0]='right';
  model.objects[0].poseKeys[0].time=2;
  assert.equal(before.objects[0].take.data,'abc');assert.equal(part.take.data,'abc');
  assert.equal(before.objects[0].take.holds[0][0],1);assert.equal(part.take.sourceBones[0],'left');
  assert.equal(before.objects[0].poseKeys[0].time,1);
  const times=[0,...Array.from({length:120},(_,i)=>2+i/60),5];
  const bands=poseRuns(times,60);assert.equal(bands.length,3);
  assert.equal(bands[1].end,times[120]);assert.equal(times.length,122);
});

function checkPadding(delta,box){
  const exact=[0,0,0];
  for(let i=0;i<delta.length;i++)exact[i%3]=Math.max(exact[i%3],Math.abs(delta[i]));
  assert.deepEqual([...box],exact);
}

test('sparse uploads include the old pose, new welds and last partial page, including after hidden solves',()=>{
  const count=25137,previous=[4,18,255,256,280],current=[9111,13110,25134,25136];
  const a=contactPages(count,previous),b=contactPages(count,current);
  for(let i=0;i<a.length;i++)a[i]|=b[i];
  const attr=new T.BufferAttribute(new Float32Array(3*count),3);
  for(const id of current)attr.setXYZ(id,id,23,51);
  const gpu=attr.array.slice();
  for(const id of previous)gpu[3*id]=10;
  updateDisplacements(attr,spans(a,count));
  assert(attr.updateRanges.length&&attr.updateRanges.length<=10);
  for(const {start,count:n} of attr.updateRanges){
    assert(start>=0&&n>0&&start+n<=gpu.length);
    gpu.set(attr.array.subarray(start,start+n),start);
  }
  assert.deepEqual(gpu,attr.array);
  updateDisplacements(attr,spans(a.fill(1),count));
  assert.deepEqual(attr.updateRanges,[]); // full transfer on dense edits
  const alternating=contactPages(124832,Array.from({length:82},(_,j)=>1537*j).filter(i=>i<124832));
  const list=spans(alternating,124832);
  assert(list.length<=10);
  if(list.length)for(let j=0;j<alternating.length;j++)if(alternating[j])
    assert(list.some(row=>row.start<=j*3*256&&row.start+row.count>j*3*256));
});

test('packed strain evaluates all influence sets and all passes, bit for bit with the reference solver',()=>{
  registerCage(readFileSync(new URL('../src/modeling/cage.wasm',import.meta.url)));
  const g=new T.PlaneGeometry(.8,.5,27,16),count=g.attributes.position.count;
  const indices=new Uint16Array(count*4),weights=new Float32Array(count*4);
  const extra=new Uint16Array(count*4),other=new Float32Array(count*4);
  const bones=Array.from({length:6},(_,i)=>{
    const bone=new T.Bone();bone.position.set(.01*i,.003*i,0);bone.updateMatrixWorld();return bone;
  });
  for(let i=0;i<count;i++){
    indices.set([i%28>=14?1:0,2,3,4],i*4);weights.set([.625,.125,.0625,.0625],i*4);
    extra[i*4]=5;other[i*4]=.125;
  }
  for(const [id,value] of Object.entries({skinIndex:indices,skinWeight:weights,joints_1:extra,weights_1:other}))
    g.setAttribute(id,new T.BufferAttribute(value,4));
  const mesh=new T.SkinnedMesh(g);
  mesh.bind(new T.Skeleton(bones),new T.Matrix4().makeRotationX(.212));
  mesh.bindMode=T.DetachedBindMode;mesh.updateMatrixWorld(true);
  bindInfluences(mesh);
  const topology=strainTopology(mesh,2);assert(topology.seams.length>10);
  const a=strainSolver(topology),b=strainKernel(topology,mesh),sample=paletteReader(mesh);
  assert(b);
  let affected=0;
  for(let i=0;i<70;i++){
    bones[1].position.z=.37*Math.sin(i*.379);bones[5].rotation.y=i*.167;
    for(const bone of bones)bone.updateMatrixWorld();
    const before=b.delta.slice();
    if(i%3===0)b.dirty.fill(0);
    const frame=i%2?new Map():null;
    assert.deepEqual(b.solve(frame),a.solve(sample()));
    for(let j=0;j<b.delta.length;j++){
      if(b.delta[j]!==before[j])assert(b.dirty[Math.floor(j/(3*256))]);
    }
    if(frame)assert.equal(frame.size,1);
    assert.deepEqual(b.stats(),a.stats());
    checkPadding(b.delta,b.bounds);
    affected+=b.stats().vertices;
  }
  assert(affected>count);
});


test('bulk PMX projection matches both capsule sweeps, seam basis, leg wrap and backing on moving limbs',()=>{
  const dir=new T.Vector3(),v=new T.Vector3(),w=24,n=w*18;
  const positions=new Float32Array(n*3),normals=new Float32Array(n*3),backing=new Int32Array(n).fill(-1);
  const response=new Float32Array(n*4),seam=response.slice(),bindGap=new Float32Array(n);
  const indices=[];
  for(let i=0;i<n;i++){
    const k=i%w,j=Math.floor(i/w);
    v.set(k*.016-.19,j*.025-.117,.047*Math.sin(i*.19)).toArray(positions,3*i);
    dir.set(Math.sin(k),.3+Math.cos(i),.63).normalize().toArray(normals,3*i);
    if(k%5===0)backing[i]=k%9;
    else{
      dir.multiplyScalar(.71+.23*Math.sin(.84*i)).toArray(response,4*i);
      response[4*i+3]=1+k%4;
      bindGap[i]=.021+.012*Math.sin(.379*i);
      dir.normalize().toArray(seam,4*i);seam[4*i+3]=2+j%6;
    }
    if(j&&k)indices.push(i,i-1,i-w,i-1,i-w-1,i-w);
  }
  const model={positions,normals,indices,visibleVertices:new Uint8Array(n).fill(1)};
  const segments=Array.from({length:10},(_,i)=>({from:i,to:i+1,r0:.053,r1:.065}));
  const plan={segments,height:1.7,legs:[{start:6},{start:8}],arms:[{start:0},{start:3}],
    head:11,pelvis:12,firstLeg:6,response,seam,bindGap,backing};
  const pose={position:[],orientation:[]},axis=new T.Vector3(.721,.52,-.22).normalize();
  registerCage(null);
  const a=contactCage(model,plan);
  registerCage(readFileSync(new URL('../src/modeling/cage.wasm',import.meta.url)));
  const b=contactCage(model,plan),field=contactField(plan);
  assert(!a.fast&&b.fast);
  for(let j=0;j<24;j++){
    for(let i=0;i<13;i++){
      pose.position[i]=new T.Vector3(.109*Math.sin(i+.14*j),.251-.036*i,.052*Math.cos(.7*i+.23*j));
      pose.orientation[i]=new T.Quaternion().setFromAxisAngle(axis,.49*i+.036*j);
    }
    const skinned=(i,p)=>p.fromArray(positions,i*3).addScalar(.025*Math.sin(i+.4*j));
    field.update(pose,true);
    const reference=a.solve(field,skinned);
    const accelerated=b.solve({...field,project(){throw Error('per-vertex dispatch');}},skinned);
    assert.deepEqual(accelerated,reference);
    checkPadding(accelerated,b.bounds);
    for(const {idx,delta} of a.nodes)assert(delta.equals(b.nodes[idx].delta));
    assert(accelerated.some(v=>Math.abs(v)>.01));
  }
});

test('packed contact kernels match the full double-precision CPU path including pinned and welded points',()=>{
  const positions=[],response=[],indices=[];
  const w=19,h=21;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    positions.push(x*.023,y*.021,Math.sin(x*.6)*.003);response.push(.3,.8,.12,y?3:0);
    if(x&&y){const i=y*w+x;indices.push(i,i-1,i-w,i-w,i-1,i-w-1);}
  }
  positions.push(...positions.slice(-3));response.push(...response.slice(-4));
  const m={positions:new Float32Array(positions),indices:new Uint32Array(indices)};
  const plan={height:1.7,response:new Float32Array(response)};
  registerCage(null);
  const a=contactCage(m,plan);
  const wasm=readFileSync(new URL('../src/modeling/cage.wasm',import.meta.url));
  registerCage(wasm);
  const b=contactCage(m,plan);
  assert(!a.fast&&b.fast);assert(a.edges.length>50);
  for(let t=0;t<34;t++){
    const field={project(i,p){p.z+=.054*Math.cos(.1*i+t);if(i%9===0)p.x+=.18;}};
    const read=(i,v)=>v.fromArray(m.positions,3*i).addScalar(.04*Math.sin(i+t*.3));
    assert.deepEqual(a.solve(field,read),b.solve(field,read));
  }
});
