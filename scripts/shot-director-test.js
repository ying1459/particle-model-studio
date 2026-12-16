import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { actorAt, shotAt, normalizeRoute, normalizeShotCamera } from '../src/core/scene-motion.js';
import { composeShot, retimeShot } from '../src/core/shot-composition.js';
import { walkPose, gaitWeight } from '../src/core/walk-cycle.js';
import { MODEL_SIZES, modelingPreset, makeModelObject, normalizeModelingRecipe } from '../src/core/modeling-recipe.js';
import { compactShotPlan, sceneCatalog, sceneSummary, applyShotPlan } from '../src/core/shot-director.js';
import { validateAutomationRequest } from '../src/core/studio-automation.js';
import { meshSelection } from '../src/core/scene-parts.js';
import { inspectGlb, bakeActor, buildAsset } from '../src/modeling/glb-actor.js';
import { buildObject, measureSubject, releasePart } from '../src/modeling/objects.js';
import { readShotOptions, proofFrames, detailFrames } from '../automation/shot-runner.js';

const near=(a,b,tol=1e-7)=>assert(Math.abs(a-b)<tol,a+' ≠ '+b);
const apply=(plan,base=modelingPreset())=>applyShotPlan(base,validateAutomationRequest('scene_apply',plan),measureSubject);
const recipe=async name=>JSON.parse(await readFile(new URL('../examples/shots/'+name+'.json',import.meta.url),'utf8'));
const tested=() => makeModelObject('walker','a',{position:[1,2,3],motion:{start:2,end:9,bend:.7,to:[8,2,3]}});

test('typed catalog and distributed shot cards create ordinary reusable recipes',async()=>{
  const catalog=sceneCatalog();
  assert.equal(catalog.templates.length,4);
  assert(catalog.objects.length>=15);
  assert.deepEqual(catalog.sizes,MODEL_SIZES);
  for (const plan of [catalog.example,await recipe('product-turntable'),await recipe('blue-tracking'),await recipe('studio-push')]) {
    const model=apply(plan);
    assert.deepEqual(normalizeModelingRecipe(JSON.parse(JSON.stringify(model))),model);
    assert.deepEqual(sceneSummary(model).warnings,[]);
    const portable=compactShotPlan(model);
    assert.deepEqual(apply(portable,modelingPreset('blue')),model);
  }
  const blue=apply(await recipe('blue-tracking'));
  const revised=apply(await recipe('edit-follow'),blue);
  assert.equal(revised.objects.find(o=>o.id==='walk-a').motion.end,4.5);
  assert.equal(revised.camera.follow,'walk-a');
  assert.equal(revised.fps*revised.duration,108);
  const daylight=apply({look:'mist',set:{exposure:1.17}},blue);
  assert.equal(daylight.atmosphere,'mist');
  assert.equal(daylight.exposure,1.17);
  assert.equal(daylight.seed,blue.seed);
  assert.deepEqual(daylight.camera,blue.camera);
  assert.deepEqual(daylight.objects,blue.objects);
  assert.deepEqual(apply(compactShotPlan(daylight)),daylight);
  assert.equal(blue.camera.keys.length,2);
  assert.equal(blue.duration,6);
  assert.deepEqual(compactShotPlan(modelingPreset()),{blank:true});
  assert.deepEqual(compactShotPlan(modelingPreset('sunset')),{template:'sunset'});
});

test('sparse upserts and deletes preserve unrelated fields; one invalid part aborts the whole plan',()=>{
  const old=modelingPreset('sunset'),json=JSON.stringify(old);
  const edited=apply({objects:[{id:'walk-a',bag:false,motion:{to:[1,1.19,.3]}},{id:'tree',type:'pine'}],
    remove:['bicycle'],select:'walk-a',set:{duration:8}},old);
  const newActor=edited.objects.find(o=>o.id==='walk-a');
  assert.deepEqual(newActor.position,old.objects.find(o=>o.id==='walk-a').position);
  assert.equal(newActor.motion.end,8);
  assert.equal(edited.objects.length,old.objects.length);
  assert.equal(apply({objects:[{id:'walk-a',motion:{enabled:false}}]},edited).objects.find(o=>o.id==='walk-a').motion,undefined);
  for(const plan of [{remove:['missing']},{objects:[{id:'part'}]},
    {objects:[{id:'walk-a',bag:false},{id:'pier',shape:86}]},{objects:[{id:'pier'},{id:'pier'}]},
    {objects:[{id:'pier',motion:{end:3}}]},{objects:[{id:'pier',bag:true}]},
    {set:{width:2560}},{select:'bad'},{frame:361},{camera:{follow:'missing'}},
    {camera:{keys:[]},compose:{}},{compose:{subject:'x'}},{objects:[{id:'w',type:'asset'}]},
    {objects:[{id:'walk-a',stride:.3}]},{objects:[{id:'tree',type:'pine',visible:false}],compose:{subject:'tree'}},
    {objects:[{id:'bad path',type:'pine'}]},{objects:[{id:'walk-b',position:[1,2]}]},
    {objects:[{id:'pier',motion:{enabled:true,to:[2,0,1],start:8,end:7}}]},{set:{fps:24.5}},
    {set:{fps:24},retime:true},{set:{unknown:1}},{postProcess:'foo'}]) {
    assert.throws(()=>apply(plan,old),JSON.stringify(plan));
    assert.equal(JSON.stringify(old),json);
  }
  assert.throws(()=>validateAutomationRequest('scene_preview',{frames:Array(10).fill(1)}));
  assert.throws(()=>validateAutomationRequest('scene_export',{path:'x',ticket:'mine'}));
  assert.throws(()=>validateAutomationRequest('scene_apply',JSON.parse('{"template":"studio","__proto__":{"bad":true}}')));
});

test('distance-driven Bezier movement is even, continuous and independent of wall clock',()=>{
  const o=tested();
  assert.deepEqual(actorAt(o,1).position,o.position);
  assert.deepEqual(actorAt(o,10).position,o.motion.to);
  near(actorAt(o,5.5).position[2],3.7,1e-5);
  let prior=actorAt(o,2);
  const stride=prior.travel/100;
  for(let i=1;i<=100;i++){
    const a=actorAt(o,2+7*i/100);
    near(a.distance-prior.distance,stride);
    near(Math.hypot(...a.position.map((v,k)=>v-prior.position[k])),stride,5e-5);
    prior=a;
  }
  const end=prior.position;
  o.motion.to[0]=4;
  assert.notDeepEqual(actorAt(o,9).position,end,'path cache invalidated');
  o.motion={...o.motion,ease:'smooth',spin:90,face:false};
  near(actorAt(o,2).speed,0);near(actorAt(o,9).yaw,Math.PI/2);
  assert.throws(()=>normalizeRoute({to:[1,NaN,0]}));
  const still=makeModelObject('box','p',{motion:{to:[0,0,0],spin:360,end:6}});
  near(actorAt(still,3).yaw,Math.PI);
  const back=makeModelObject('walker','b',{shape:-1,rotation:[0,90,0]});
  near(actorAt(back,2).position[2],2);near(actorAt(back,2).yaw,Math.PI);
});

test('heel-toe contacts stay on the floor and do not slide at slow or full walking speed',()=>{
  let planted=0;
  for(const speed of [.16,1.14])for(const variant of [0,1])for(const stride of [.56,1.16,1.36]) {
    let last;
    const step=.001;
    for(let i=0;i<=1600;i++) {
      const distance=i*step;
      const pose=walkPose(distance,speed,variant,stride);
      assert(pose.legs.some(l=>l.stance));
      for(const [j,leg] of pose.legs.entries()){
        const {kneeX,kneeY,x,y,pivot,angle}=leg;
        near(Math.hypot(kneeX,kneeY-pose.hips),.449);
        near(Math.hypot(kneeX-x,kneeY-y),.426);
        assert(kneeX>(pose.hips-kneeY)/(pose.hips-y)*x);
        const sole=y+pivot*Math.sin(angle)-.069*Math.cos(angle);
        assert(sole>=-1e-8&&sole<.049);
        if(!leg.stance)continue;
        near(sole,0);
        const prev=last?.legs[j];
        if(prev?.stance&&prev.pivot===pivot&&leg.phase>prev.phase){
          const plantedX=l=>l.x+l.pivot*Math.cos(l.angle)+.069*Math.sin(l.angle);
          near(plantedX(leg)+step,plantedX(prev),2e-7);planted++;
        }
      }
      last=pose;
    }
  }
  assert(planted>19000);
});

test('a walking route with a delayed start or early stop settles both feet instead of freezing mid-air',()=>{
  const actor=tested();
  for(const t of [0,1.95,2,9,9.33,12]){
    const sample=actorAt(actor,t);
    const gait=walkPose(sample.distance,sample.average,0,1.22,gaitWeight(t,12,actor.motion));
    assert.equal(gait.activity,0);
    for(const leg of gait.legs){near(leg.x,0);near(leg.y,.069);near(leg.angle,0);}
  }
  assert.equal(gaitWeight(4,12,actor.motion),1);
  assert.equal(gaitWeight(0,12),1);
});

test('recorded camera moves and follows relative displacement without double-counting',()=>{
  const scene=modelingPreset('studio');
  scene.objects=[tested()];scene.selected='a';
  scene.camera=normalizeShotCamera({follow:'a',ease:'linear',keys:[
    {time:10,position:[2,2,7],target:[0,2,0],fov:24},
    {time:0,position:[0,2,7],target:[0,2,0],fov:38}]},new Set(['a']));
  const mid=shotAt(scene,5);
  near(mid.position[0],actorAt(scene.objects[0],5).position[0]);
  near(mid.fov,31);near(shotAt(scene,11).position[0],9);
  const sample=shotAt(scene,4);
  retimeShot(scene,6);
  assert.deepEqual(shotAt(scene,2),sample);
  assert.throws(()=>normalizeShotCamera({keys:[scene.camera.keys[0],scene.camera.keys[0]]},new Set()));
  assert.throws(()=>normalizeShotCamera({keys:[{time:0,position:[0,0,0],target:[0,0,0]}]},new Set()));
});

test('automatic framing fits all model corners for square, portrait and cinematic screens',()=>{
  for(const [width,height] of [[1080,1080],[1080,1920],[3840,1920]]) {
    const actor=makeModelObject('bicycle','bike',{position:[-.35,1,.1],rotation:[0,21,0]});
    const scene={...modelingPreset('studio'),width,height,objects:[actor],selected:'bike'};
    const {min,max}=measureSubject(actor,scene);
    for(const style of ['frame','push','follow','orbit']){
      scene.camera=composeShot(scene,{style,fill:.78,tilt:12,arc:180},measureSubject);
      const camera=new THREE.PerspectiveCamera(32,width/height,.08,1450);
      for(let i=0;i<=60;i++){
        const pose=shotAt(scene,scene.duration*i/60);
        camera.position.fromArray(pose.position);camera.lookAt(...pose.target);camera.updateMatrixWorld();
        for(let k=0;k<8;k++){
          const point=new THREE.Vector3().fromArray(min.map((n,j)=>k&(1<<j)?max[j]:n)).project(camera);
          assert(Math.max(Math.abs(point.x),Math.abs(point.y))<.781,JSON.stringify({style,width,height,point}));
          assert(point.z>-1&&point.z<1);
        }
      }
    }
  }
});

test('glTF gate rejects unresolved resources; animation evaluation and baked morph depend on timeline',()=>{
  const bytes=obj=>{
    const text=Buffer.from(JSON.stringify(obj));
    const data=Buffer.alloc(20+text.length);
    data.write('glTF',0);data.writeUInt32LE(2,4);data.writeUInt32LE(data.length,8);
    data.writeUInt32LE(text.length,12);data.write('JSON',16);text.copy(data,20);
    return data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength);
  };
  assert.throws(()=>inspectGlb(new ArrayBuffer(4)));
  assert.throws(()=>inspectGlb(bytes({meshes:[{}],images:[{uri:'missing.png'}]})));
  assert.throws(()=>inspectGlb(bytes({meshes:[{}],buffers:[{uri:'other.bin'}]})));
  const g=new THREE.BoxGeometry(1,1,1);
  const pos=g.attributes.position.clone();
  for(let i=0;i<pos.count;i++)pos.setY(i,pos.getY(i)+.23);
  g.morphAttributes.position=[pos];
  const mesh=new THREE.Mesh(g,new THREE.MeshStandardMaterial());
  mesh.name='Hero';mesh.morphTargetInfluences[0]=.5;
  const scene=new THREE.Group();scene.add(mesh);
  const track=new THREE.VectorKeyframeTrack('Hero.position',[0,.5,1],[0,0,0,1,.25,0,2,0,0]);
  const clip=new THREE.AnimationClip('Walk',1,[track]);
  const asset={gltf:{scene,animations:[clip]},height:1,pivot:[0,0,0]};
  const actor=makeModelObject('asset','hero',{asset:'asset',clip:0,shape:1,inPlace:true});
  const group=new THREE.Group();
  const sample=buildAsset(actor,group,asset);
  sample(.5,{pace:1});
  const node=group.getObjectByName('Hero');
  near(node.position.x,0);near(node.position.y,.25);
  const baked=bakeActor(group);
  const fixed=baked.children[0].geometry;
  near(fixed.attributes.position.getY(0),g.attributes.position.getY(0)+.115);
  assert.deepEqual(fixed.morphAttributes,{});
  sample(.95,{pace:1});sample(.5,{pace:1});near(node.position.y,.25);
  assert.equal(track.values[6],2);
  const part=buildObject(actor,asset);
  part.asset=asset;part.setTransform(actor,0);part.update(actor,.5,{pace:1});
  releasePart(part);
  fixed.dispose();mesh.geometry.dispose();mesh.material.dispose();
});

test('explicit GLB groups have one pivot, reject partial/ambiguous bakes and preserve editor ordering',()=>{
  const args=['--studio-shot',path.resolve('my.json'),'--studio-out',path.resolve('new'),'--studio-glb'];
  const picked=readShotOptions([...args,'--studio-objects','b,a','--studio-origin','world']);
  assert.deepEqual(picked.objects,['b','a']);assert.equal(picked.origin,'world');
  const model={objects:['a','b','c','d'].map(id=>({id,visible:id!=='d'}))};
  const group=meshSelection(model,picked.objects);
  assert.equal(group.anchor,'base');assert.deepEqual(group.include.map(x=>x.id),['a','b']);
  assert.equal(meshSelection(model,'c').anchor,'center');
  assert.equal(meshSelection(model).anchor,'world');
  for(const list of [['d'],['a','d'],['x'],['a','a'],[]])assert.throws(()=>meshSelection(model,list));
  for(const flags of [['--studio-objects','a,b','--studio-selected'],['--studio-objects','a,a'],['--studio-origin','xyz'],['--studio-objects','a,,b']])
    assert.throws(()=>readShotOptions([...args,...flags]));
  for(const input of [{path:'file.mp4',objects:['x']},{path:'file.mp4',origin:'base'},{path:'file.glb',objects:['x','x']},{path:'file.glb',objects:['x'],selectedOnly:true}])
    assert.throws(()=>validateAutomationRequest('scene_export',input));
  validateAutomationRequest('scene_export',{path:'a.glb',objects:['ok','b'],origin:'base'});
});

test('offline flags keep imports explicit, in bounds and outputs separate',()=>{
  const args=['--studio-shot',path.resolve('plan.json'),'--studio-out',path.resolve('new'),'--studio-video'];
  assert.equal(readShotOptions(args).video,true);
  assert.throws(()=>readShotOptions([...args,'--studio-selected']));
  assert.throws(()=>readShotOptions([...args,'--studio-asset','x=relative.glb']));
  assert.throws(()=>readShotOptions([...args,'--studio-other','x']));
  assert.throws(()=>readShotOptions([...args,'--studio-out','existing']));
  assert.throws(()=>readShotOptions(['--studio-shot','abc','--studio-out',path.resolve('new')]));
  assert.deepEqual(proofFrames(1),[1]);assert.deepEqual(proofFrames(5),[1,2,3,4,5]);
  for(const total of [1,4,60,360,7200]){
    for(const frames of [proofFrames(total),detailFrames(total,30,total)]){
      assert.equal(new Set(frames).size,frames.length);
      assert(frames.every(f=>f>=1&&f<=total));
    }
  }
});
