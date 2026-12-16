import test from 'node:test';
import assert from 'node:assert/strict';
import { Box3, Vector3 } from 'three';
import { partBounds } from '../src/modeling/part-bounds.js';
import { blankModel, makeModelObject, modelingPreset, normalizeModelingRecipe } from '../src/core/modeling-recipe.js';
import { validateAutomationRequest } from '../src/core/studio-automation.js';
import { compactShotPlan, applyShotPlan } from '../src/core/shot-director.js';
import { worldLayers, normalizeWorld, editWorld } from '../src/core/world-layers.js';
import { actorAt, shotAt } from '../src/core/scene-motion.js';
import { takeParts, selectionGraph, readPartsSource } from '../src/core/scene-parts.js';
import { copiesOf } from '../src/core/form-tools.js';
import { draftPart, snapCoordinate, WORKPLANES } from '../src/core/draft-tools.js';
import { faceTranslation, movePart } from '../src/core/placement.js';
import { buildObject, releasePart, measurePart } from '../src/modeling/objects.js';
import { clipProject } from '../src/core/reel.js';

const apply=(plan,base=null)=>applyShotPlan(base,validateAutomationRequest('scene_apply',plan));
const build=plan=>apply({blank:true,...plan});
const near=(a,b,eps=1e-5)=>assert(Math.abs(a-b)<eps,a+' vs '+b);
const bounds=scene=>{
  const box=new Box3();
  for(const item of scene.objects){
    if(!item.visible)continue;
    const part=buildObject(item,null,scene);
    try{
      part.setTransform(item);part.update(item,0,scene);part.group.updateMatrixWorld(true);
      box.union(partBounds(part.group));
    }finally{releasePart(part);}
  }
  return {min:box.min.toArray(),max:box.max.toArray(),size:box.getSize(new Vector3()).toArray()};
};
test('empty startup and a saved sketch have no implicit template',()=>{
  for(const m of [blankModel(),modelingPreset(),build({}),normalizeModelingRecipe({schemaVersion:1,objects:[]})]){
    assert.equal(m.objects.length,0);assert.equal(m.environment,false);
    assert(!('preset' in m));assert.equal(m.travel,0);assert.equal(m.world.sky,'solid');
    assert.equal(m.world.skyline,false);assert.equal(m.world.ridges,false);assert(!m.world.foliage);
    assert.deepEqual(compactShotPlan(m),{blank:true});
  }
  const m=build({draw:[{kind:'box',id:'test',points:[[-2,-1],[2,1]]}]});
  assert.equal(m.objects.length,1);
  const plan=compactShotPlan(m);
  assert(plan.blank&&!plan.template&&!plan.draw);
  assert.deepEqual(apply(plan,modelingPreset('blue')),m);
});
test('world layers are composable, preserve animated cameras, never inject content, and round trip alone',()=>{
  const model=build({objects:[{id:'x',type:'torus',motion:{to:[5,3,-2]}}]});
  const original=structuredClone(model);
  const one=apply({world:{sky:'gradient',surface:'water',level:-1,zenith:'#abcde0',ridges:true}},model);
  const two=apply({world:{skyline:true,ridges:false,surface:'none'},set:{environment:true}},one);
  assert.deepEqual(model,original);
  assert.equal(two.world.zenith,'#abcde0');assert.equal(two.world.sky,'gradient');assert(two.world.skyline&&!two.world.ridges);
  assert.deepEqual(two.objects,model.objects);
  for(const t of [0,1,6,12])assert.deepEqual(shotAt(two,t),shotAt(model,t));
  assert.deepEqual(apply(compactShotPlan(two)),two);
  const stage=apply({set:{environment:true}},model);
  assert.deepEqual(stage.world,model.world);
  const legacy=modelingPreset('mist'),angle=shotAt(legacy,4);
  assert.equal(worldLayers(legacy).surface,'water');
  editWorld(legacy,{ridges:false});legacy.environment=false;
  assert.deepEqual(shotAt(legacy,4),angle);
  assert.equal(legacy.world.skyline,true);
  for(const world of [{sky:'unknown'},{heading:361},{ridges:1},{surface:'blue'},{waterTint:'url(bad)'},{constructor:'x'}]){
    assert.throws(()=>normalizeWorld(world));
    assert.throws(()=>apply({world},model));
  }
});
test('sketch planes produce correct mesh bounds in metres, not flattened viewport images',()=>{
  for(const [plane,{u,v,n}] of Object.entries(WORKPLANES)){
    for(const kind of ['box','cylinder','extrude']){
      const points=kind==='extrude'?[[1,-2],[4,-2],[4,0],[2,0],[1,-1]]:kind==='box'?[[4,0],[1,-2]]:[[2,-1],[3,-1]];
      const input={id:'shape',plane,level:3,height:1.4,kind,points};
      const scene=build({draw:[input]});
      const box=bounds(scene);
      near(box.min[n],3);near(box.max[n],4.4);
      near(box.min[u],1);near(box.max[u],kind==='cylinder'?3:4);
      near(box.min[v],-2);near(box.max[v],0);
      assert.deepEqual(apply(compactShotPlan(scene)),scene);
    }
    const tube=draftPart({id:'path',kind:'sweep',points:[[1,2],[2,3],[9,10]],plane,level:.35,radius:.068});
    assert.equal(tube.position[n],.35);assert.equal(tube.rail[2][u],8);assert.equal(tube.rail[2][v],8);
  }
  assert.equal(snapCoordinate(-.43,.1),-.4);assert.equal(snapCoordinate(-.431,0),-.431);
});
test('a drawn guide, material, motion and array can be authored in one atomic instruction',()=>{
  const command={draw:[
    {id:'rail',kind:'sweep',points:[[0,0],[0,1],[2,1]],visible:false},
    {id:'tile',kind:'box',height:.12,points:[[0,0],[.4,.4]]}],
    objects:[{id:'tile',along:{track:'rail',count:7},pbr:{pattern:'ceramic'}},
      {id:'ball',type:'sphere',motion:{track:'rail'}}]};
  const m=build(command);
  assert.equal(m.objects.length,3);assert.equal(m.objects[1].along.count,7);
  assert.equal(m.objects[1].pbr.pattern,'ceramic');
  assert.equal(m.objects[2].motion.track,'rail');
  assert.deepEqual(apply(compactShotPlan(m)),m);
  assert.throws(()=>build({...command,objects:[{id:'rail',type:'cylinder'}]}));
});
test('invalid sketches fail atomically and never change an existing part',()=>{
  const before=build({objects:[{id:'x',type:'sphere'}]}),copy=structuredClone(before);
  const box={kind:'box',id:'new',points:[[0,0],[1,1]]};
  for(const delta of [{id:'x'},{points:[[0,0],[1,0]]},{kind:'extrude'},{plane:'none'},
    {height:5,level:499},{points:[[0,0],[4,200]]},{scale:[]},{kind:'sweep',points:[[1,1],[1,1]]}]){
    assert.throws(()=>apply({draw:[{...box,...delta}]},before),JSON.stringify(delta));
    assert.deepEqual(copy,before);
  }
});
test('placement uses real face extents and translates path endpoints, including off-centre pivots',()=>{
  const reference={min:[-4,0,-5],max:[1,1.9,3]},item={min:[2,-2,1],max:[4,0,4]};
  const delta=faceTranslation(item,reference,'above',.25);
  near(item.min[1]+delta[1],2.15);
  near(item.max[0]+item.min[0]+2*delta[0],-3);
  const o=makeModelObject('box','id',{position:[2,-2,1],motion:{to:[2,7,1]}});
  movePart(o,delta);near(o.motion.to[1]-o.position[1],9);
  const copy=structuredClone(o);
  assert.throws(()=>movePart(o,[0,490,0]));assert.deepEqual(o,copy);
});
test('the same one-shot size and alignment operations work through scene_apply and use earlier measurements',()=>{
  const initial=build({world:{level:.25},objects:[
    {id:'base',type:'box',color:'#092841',shape:0,position:[2,-5,0]},
    {id:'tube',type:'cylinder'},{id:'lid',type:'box',shape:0}]});
  const settings=validateAutomationRequest('scene_apply',{place:[
    {id:'base',size:[4,.3,3],side:'ground'},
    {id:'tube',size:[1,2.8,1],side:'above',reference:'base'},
    {id:'lid',size:[1.25,.1,1.25],side:'above',reference:'tube',gap:.45}
  ]});
  const result=applyShotPlan(initial,settings,null,measurePart);
  near(result.objects[0].position[1],.25);
  near(result.objects[1].position[1],.55);
  near(result.objects[2].position[1],3.8);
  for(const o of result.objects)near(o.position[0],2);
  assert.deepEqual(apply(compactShotPlan(result)),result);
  assert.throws(()=>applyShotPlan(initial,{place:[{id:'base',reference:'base',side:'right'}]},null,measurePart));
  assert.throws(()=>applyShotPlan(initial,{place:[{id:'base',side:'ground'},{id:'lid',size:[.0001,1,1]}]},null,measurePart));
  assert.equal(initial.objects[0].position[1],-5);
});
test('taking a part includes transitive references once and offsets guides, not their riders twice',()=>{
  const source=build({objects:[
    {id:'path',type:'sweep',rail:[[0,0,0],[2,0,0]],visible:false,position:[2,3,4]},
    {id:'bead',type:'sphere',motion:{track:'path',start:0,end:5}},
    {id:'posts',type:'box',along:{track:'path',count:5,align:'span',level:-2}},
    {id:'sheet',type:'cloth',sim:{handles:[{target:'bead',u:0,v:0,radius:.25}]}},
    {id:'loose',type:'torus'}
  ]});
  const dest=build({objects:[{id:'path',type:'box'},{id:'bead',type:'cylinder'}],
    camera:{keys:[{time:0,position:[1,4,8],target:[0,1,0]}]},set:{duration:17}});
  const copy=structuredClone([source,dest]);
  const {scene,report}=takeParts(dest,source,{ids:['sheet','posts'],offset:[1,2,3]});
  assert.equal(report.objects,4);assert.equal(report.renamed,2);
  assert.equal(scene.objects.length,6);assert(!scene.objects.some(o=>o.id==='loose'));
  const part=id=>scene.objects.find(o=>o.id===id);
  assert.equal(part('sheet').sim.handles[0].target,'bead-2');
  assert.equal(part('bead-2').motion.track,'path-2');
  assert.equal(part('posts').along.level,0);
  assert.deepEqual(part('path-2').position,[3,5,7]);
  assert.deepEqual(actorAt(part('bead-2'),0).position,[3,5,7]);
  assert.deepEqual(scene.camera,dest.camera);assert.equal(scene.duration,17);
  assert.deepEqual([source,dest],copy);
  assert.throws(()=>takeParts(dest,source,{ids:['missing']}));
  assert.throws(()=>takeParts(dest,source,{ids:['sheet'],offset:[501,0,0]}));
  assert.throws(()=>takeParts(dest,source,{ids:[]}));
  assert.throws(()=>readPartsSource({format:'particle-model-studio-project',schemaVersion:1,liveComposite:{}}));
  assert.deepEqual(readPartsSource(clipProject({model:scene})),scene);
});
test('components, GLB bytes and namespaces stay distinct across unrelated projects, even after undo reservations',()=>{
  function model(data,kind){
    return normalizeModelingRecipe({...blankModel(),components:[{id:'design',parts:[{id:'leg',type:kind}]}],
      objects:[{id:'x',type:'assembly',source:'design'},{id:'graphic',type:'asset',asset:'key'}],
      assets:[{id:'key',dataUrl:'data:model/gltf-binary;base64,'+data}]});
  }
  const dest=model('QUJD','box'),source=model('REVG','sphere');
  const a=takeParts(dest,source,{ids:['x','graphic']},['key-2']);
  assert.equal(a.scene.objects[2].source,'design-2');
  assert.equal(a.scene.objects[3].asset,'key-3');assert.equal(a.scene.assets.length,2);
  const b=takeParts(a.scene,dest,{ids:['x','graphic']});
  assert.equal(b.report.addedAssets,0);assert.equal(b.report.addedComponents,0);
  assert.deepEqual(b.scene.objects.slice(0,2),dest.objects);
});
test('selected lights carry their vector slides and a world layer does not import unrelated models',()=>{
  const s=build({objects:[{id:'label',type:'box',graphic:{caption:'line'}},{id:'other',type:'sphere'}],
    fixtures:[{id:'beam',kind:'spot',gobo:'label'}],volumes:[{id:'dust'}],world:{sky:'gradient',surface:'water',skyline:true}});
  const b=build({objects:[{id:'label',type:'torus'}]});
  const {scene}=takeParts(b,s,{lights:['beam'],volumes:['dust'],layers:['sky'],offset:[1,0,3]});
  assert.deepEqual(scene.fixtures[0].target,[1,0,3]);assert.equal(scene.fixtures[0].gobo,'label-2');
  assert.equal(scene.objects.length,2);assert.deepEqual(scene.volumes[0].position,[1,1,3]);
  assert.equal(scene.world.sky,'gradient');assert.equal(scene.world.surface,b.world.surface);assert.equal(scene.world.skyline,false);
  assert.equal(selectionGraph(s,{ids:['label']}).fixtures.size,0);
});
test('the old static deck is editable geometry and regular arrays, with individual members extractable',()=>{
  const source=modelingPreset('sunset');
  const standalone=takeParts(null,source,{ids:['pier']}).scene;
  const original=structuredClone(standalone);
  const all=apply({unpack:{id:'pier'}},standalone);
  assert(!all.preset);assert(!all.objects.some(o=>o.type==='pier'));
  assert(all.objects.length>=10&&all.objects.length<30);
  assert.equal(all.objects.reduce((n,o)=>n+copiesOf(o),0),473);
  const start=bounds(standalone),end=bounds(all);
  start.size.forEach((v,i)=>near(end.size[i],v,.01));
  const deck=all.objects[0];
  assert.equal(deck.repeat[0].count,152);
  const one=apply({unpack:{id:deck.id,copy:76}},all);
  assert(!one.objects[0].repeat);assert.equal(one.objects[1].repeat[0].count,75);
  assert.equal(one.objects[2].repeat[0].count,76);
  near(one.objects[0].position[0],-.11842,.0001);
  assert.deepEqual(standalone,original);assert.deepEqual(apply(compactShotPlan(one)),one);
  assert.throws(()=>apply({unpack:{id:'pier',copy:155}},all));
});
test('unpacking a user assembly keeps sibling instances linked to their original definition',()=>{
  const s=build({components:[{id:'pair',parts:[{id:'a',type:'box'},{id:'b',type:'sphere',position:[1,0,0]}]}],
    objects:[{id:'first',type:'assembly',position:[1,1,2],rotation:[0,90,0],shape:2,source:'pair'},
      {id:'second',type:'assembly',source:'pair'}]});
  const next=apply({unpack:{id:'first'}},s);
  assert.deepEqual(next.objects[1].position,[1,1,0]);assert.equal(next.objects[1].type,'sphere');
  assert.deepEqual(next.objects.at(-1),s.objects[1]);assert.deepEqual(s.components,next.components);
  const original=bounds(s),result=bounds(next);
  original.size.forEach((v,i)=>near(result.size[i],v));
});
test('array expansion preserves arbitrary work, rejects broken dependencies and excess capacity',()=>{
  for(const spec of [{repeat:[{count:4,angle:90,pivot:[2,0,0]}]},
    {scatter:{seed:8,count:5,spread:[3,0,2],spin:90}},
    {repeat:[{space:'assembly',count:7,step:[.3,0,0]}]}]){
    const s=build({objects:[{id:'unit',type:'box',shape:0,rotation:[0,15,0],...spec}]});
    const next=apply({unpack:{id:'unit'}},s);
    assert.equal(next.objects.length,copiesOf(s.objects[0]));
    const a=bounds(s),b=bounds(next);a.size.forEach((v,i)=>near(b.size[i],v,.0002));
    assert.deepEqual(apply(compactShotPlan(next)),next);
  }
  const full=build({objects:[{id:'x',type:'box',repeat:[{count:110,step:[1,0,0]}]}]});
  assert.throws(()=>apply({unpack:{id:'x'}},full));
  const linked=apply({camera:{follow:'x'}},full);
  assert.throws(()=>apply({unpack:{id:'x',copy:3}},linked));
});
