import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import * as THREE from 'three';
import {lightSignature,normalizeLightCache,cacheStatus} from '../src/core/light-cache.js';
import {unpackRadiance} from '../src/modeling/light-cache.js';
import {normalizeModelingRecipe} from '../src/core/modeling-recipe.js';
import {applyShotPlan,compactShotPlan} from '../src/core/shot-director.js';
import {touchSettings,contactRadius,createContactField} from '../src/core/surface-response.js';
import {validateAutomationRequest} from '../src/core/studio-automation.js';
import {surfaceSeeds} from '../src/modeling/surface-seeds.js';
import {createStrands} from '../src/modeling/contact-strands.js';
import {imprintGeometry} from '../src/modeling/contact-imprint.js';
import {bakeRequest} from '../automation/blend-light.js';

function base(){
  const m=applyShotPlan(null,{blank:true,set:{pipeline:'physical',width:1920,height:1080},
    objects:[{id:'mesh-1',type:'box',touch:{motion:'silk',radius:.46}}],
    camera:{keys:[{time:0,position:[0,2,12],target:[0,1,0],fov:28}]}});
  m.assets=[{id:'scan',name:'scan.glb',dataUrl:'data:model/gltf-binary;base64,AA=='}];
  Object.assign(m.objects[0],{type:'asset',asset:'scan',clip:-1});
  const doc=normalizeModelingRecipe(m);
  const encoded=Buffer.alloc(16).toString('base64');
  doc.lightCache={format:'radiance-z1',width:1920,height:1080,samples:48,target:'mesh-1',frame:3,
    signature:lightSignature(doc),surface:encoded,behind:encoded,transfer:new Array(1024).fill(1)};
  return doc;
}
test('baked light stays attached only to its set, not edits, other emitters or changed lenses',()=>{
  const model=base();
  assert.equal(cacheStatus(model),'ready');
  const track=[{time:.1,point:[.2,.3,0]},{time:1.4}];
  const plan={objects:[{id:'mesh-1',touch:{motion:'silk',ink:.62,tear:1.22,unfold:1.04,
    breadth:1.17,bearing:-23,eddy:1.1,balance:-.47,imprint:.32,track}}],set:{saturation:0,contrast:1,exposure:1.1}};
  validateAutomationRequest('scene_apply',plan);
  const changed=applyShotPlan(model,plan);
  assert.equal(cacheStatus(changed),'ready');
  assert.equal(cacheStatus(normalizeModelingRecipe(JSON.parse(JSON.stringify(changed)))),'ready');
  const compact=compactShotPlan(changed);
  assert(!JSON.stringify(compact).includes('lightCache'));
  validateAutomationRequest('scene_apply',compact);
  assert.deepEqual(applyShotPlan(model,compact).objects[0].touch,changed.objects[0].touch);
  for(const patch of [{objects:[{id:'mesh-1',position:[0,0,5]}]},{set:{lightPower:1.22}},
     {set:{filmShiftX:.1}},{set:{backdrop:'#919376'}},{objects:[{id:'mesh-1',visible:false}]}])
    assert.equal(cacheStatus(applyShotPlan(changed,patch)),'stale');
  assert.equal(cacheStatus(applyShotPlan(changed,{set:{width:1080,height:1920}})),'lens');
  assert.equal(cacheStatus(applyShotPlan(changed,{set:{rayLight:0}})),'off');
  assert.equal(cacheStatus({...changed,pipeline:'classic'}),'off');
  assert.equal(cacheStatus(applyShotPlan(changed,{blank:true})),'none');
  assert.throws(()=>bakeRequest({...model,environment:true},'mesh-1'));
  assert.throws(()=>bakeRequest(model,'mesh-1',0));
  assert.throws(()=>bakeRequest(model,'outside'));
});
test('ink is a lens treatment; paper direction, grain density and interaction never rewrite light',()=>{
  const scene=base(),{surface,behind}=scene.lightCache;
  const change={set:{wash:1,washBlack:1,washHills:.6,washVeil:.91,washAzimuth:128,washDrift:.32,washPlane:12,
    washShade:.83,washClouds:.8,washHeight:1.25,washSpan:5.7,washWind:-32,washSilk:.49},
    objects:[{id:'mesh-1',touch:{motion:'dust',framing:.71,lifetime:4.16,ink:.96,cohesion:.73,inheritance:.84}}]};
  validateAutomationRequest('scene_apply',change);
  const night=applyShotPlan(scene,change);
  const day=applyShotPlan(night,{set:{washBlack:0,washPaper:1.3}});
  for(const state of [night,day,applyShotPlan(day,{set:{wash:0}})]){
    assert.equal(cacheStatus(state),'ready');
    assert.equal(state.lightCache.surface,surface);assert.equal(state.lightCache.behind,behind);
    assert.deepEqual(state.camera,scene.camera);
  }
  assert.equal(cacheStatus(applyShotPlan(night,{set:{filmShiftY:.1}})),'stale');
});
test('plane-shuffled half-floats restore row order and reject damage, invalid depths and oversize data',()=>{
  const pack=raw=>deflateSync(Buffer.from(raw)).toString('base64');
  const payload=pack([0,1,60,59,0,2,57,58,3,0,60,55,21,22,84,85]);
  assert.deepEqual(Array.from(unpackRadiance(payload,2,1)),[15360,14592,15363,21525,15105,14850,14080,21782]);
  const bad=Buffer.from(payload,'base64');
  bad[bad.length-1]^=8;
  assert.throws(()=>unpackRadiance(bad.toString('base64'),2,1));
  assert.throws(()=>unpackRadiance(pack(new Uint8Array(4000)),2,1));
  assert.throws(()=>unpackRadiance(pack([1,127,3,4,5,6,7,8]),1,1));
  assert.throws(()=>unpackRadiance(payload,4000,4000));
  const data=base().lightCache;
  for(const property of [{height:0},{width:9000},{target:'../a'},{transfer:[.1]},
      {samples:NaN},{signature:'not valid'},{frame:1.5},{surface:'broken'},{behind:null}]){
    assert.throws(()=>normalizeLightCache({...data,...property}));
  }
});
test('new directional transport is reversible and isolated on disjoint hits, including fractional replay',()=>{
  assert.equal(touchSettings({}).motion,'vortex');
  assert(contactRadius(18,3.4)<contactRadius(18,11.23));
  assert.equal(contactRadius(.0001,.0002),.005);
  assert.equal(contactRadius(99999,40000),80);
  for(const motion of ['none','toString',false])assert.throws(()=>touchSettings({motion}));
  for(const [key,value] of Object.entries({ink:-.1,eddy:4,tear:3,balance:-1.3,imprint:4,bearing:192,unfold:0,breadth:NaN})){
    assert.throws(()=>touchSettings({motion:'silk',[key]:value}));
    assert.throws(()=>validateAutomationRequest('scene_apply',{objects:[{id:'test',touch:{motion:'silk',[key]:value}}]}));
  }
  const opt=touchSettings({motion:'silk',radius:1,attack:.16,release:.7,unfold:.91,
    track:[{time:0,point:[0,0,0]},{time:.65,point:[.35,0,0]},{time:.66},{time:.86,point:[6,0,0]},{time:1.32}]});
  const field=createContactField();
  field.replay(.2,opt);assert(field.nodes[0].x>.96&&field.nodes[0].front.x<.36);
  field.replay(.65,opt);const peak=Math.max(...field.nodes.map(n=>n.front.x));
  field.replay(.84,opt);assert(peak>.66&&field.nodes.every(n=>n.elapsed>0&&n.front.x<peak));
  field.replay(.89,opt);assert(field.nodes.find(n=>n.p[0]===6).front.x<.1);
  for(const t of [.76,.223,1.3743,.24,.249,.249,.89,10]){
    const fresh=createContactField();fresh.replay(t,opt);field.replay(t,opt);
    assert.deepEqual(field.nodes,fresh.nodes);assert.deepEqual(field.wake,fresh.wake);
  }
  assert(!field.active);
});
test('imprint follows real sharp edges, omits coplanar diagonals and preserves instance transforms',()=>{
  for(const indexed of [true,false]){
    const box=new THREE.BoxGeometry(1,1,1);
    const geom=indexed?box:box.toNonIndexed();
    const mesh=new THREE.InstancedMesh(geom,new THREE.MeshBasicMaterial(),2);
    mesh.setMatrixAt(0,new THREE.Matrix4());mesh.setMatrixAt(1,new THREE.Matrix4().makeTranslation(3,0,0));
    const root=new THREE.Group();root.add(mesh);root.position.y=12;root.updateMatrixWorld(true);
    const samples=surfaceSeeds(root,3000,37);
    const trace=imprintGeometry(root,samples);
    assert.equal(trace.attributes.position.count,48);
    trace.computeBoundingBox();
    assert.deepEqual(trace.boundingBox.max.toArray(),[3.5,.5,.5]);
  }
});
test('strand roots are actual immutable sites and gather does not fabricate particles in empty space',()=>{
  const mesh=new THREE.Mesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshStandardMaterial({color:'#b77151'}));
  const root=new THREE.Group();root.add(mesh);root.updateMatrixWorld(true);
  const samples=surfaceSeeds(root,12200,37),strands=createStrands(samples);
  const axis=new THREE.Vector3(0,0,1);
  const at=z=>strands.gather([new THREE.Vector4(.01,0,z,1)],1,axis,.26,.59);
  assert.equal(at(8),0);assert.equal(at(0),0);
  const count=at(.5);
  assert(count>26&&count<=2688);
  const set=new Set(samples.geometry.attributes.aSeed.array);
  const roots=strands.geometry.attributes.aRoot;
  const data=roots.array.slice(0,count*4);
  for(let i=0;i<count;i++){
    assert(set.has(roots.getW(i)));assert.equal(roots.getZ(i),.5);
    const tint=strands.geometry.attributes.aTint;
    assert.equal(tint.getX(i),samples.geometry.attributes.aTint.getX(0));
    // The supplementary, low-coverage prefix fades in; only its alpha varies.
    assert(tint.getW(i)>0&&tint.getW(i)<=1);
  }
  assert.equal(at(4),0);
  assert.equal(at(.5),count);
  assert.deepEqual(roots.array.slice(0,count*4),data);
});
