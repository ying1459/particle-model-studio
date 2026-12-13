import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import * as THREE from 'three';
import { applyShotPlan, compactShotPlan } from '../src/core/shot-director.js';
import { validateAutomationRequest } from '../src/core/studio-automation.js';
import { normalizeModelingRecipe } from '../src/core/modeling-recipe.js';
import { buildObject, releasePart } from '../src/modeling/objects.js';
import { bakeActor } from '../src/modeling/glb-actor.js';
import { createDynamics, dynamicKey } from '../src/modeling/dynamics.js';
import { registerNeural, predictNeural, neuralHistory } from '../src/modeling/neural-step.js';
import { actorAt } from '../src/core/scene-motion.js';
import { contactFrame, makeCollider } from '../src/modeling/contact.js';
import { DT } from '../src/modeling/constraints.js';
import { surfaceField } from '../src/modeling/surface-field.js';

const base='src/modeling/neural/';
const weights=readFileSync(base+'nedo-1205.bin');
const wasm=readFileSync(base+'matmul.wasm');
registerNeural(wasm,weights);
const plan=(recipe,current)=>applyShotPlan(current,validateAutomationRequest('scene_apply',recipe));
const newWorld=objects=>plan({blank:true,objects});
const run=m=>{
  const parts=new Map(m.objects.map(o=>[o.id,buildObject(o,null,m)]));
  const sim=createDynamics(m,parts);
  function at(t){
    for(const o of m.objects){const part=parts.get(o.id);part.setTransform(o,t,m.pace);part.update(o,t,m);}
    sim.apply(parts,t);return sim.stats();
  }
  return {parts,sim,at,close:()=>parts.forEach(releasePart)};
};
const cloth={id:'fabric',type:'cloth',shape:2.12,position:[0,2.7,0],sim:{wind:[1,0,1.2],resolution:14,pleat:.12}};
const collision={id:'ball',type:'sphere',position:[0,.666,-1.2],scale:[.78,.78,.78],collider:'sphere',motion:{to:[0,.666,.93],end:1}};
const pool={id:'tank',type:'water',shape:6,position:[0,.56,0],surface:{waves:0,length:7}};
const v=(data,i)=>new THREE.Vector3().fromArray(data,i*3);

test('bundled NeDO on a graph: three history-dependent iterations agree with independent FP32 PyTorch reference',()=>{
  assert.equal(createHash('sha256').update(weights).digest('hex'),'8fb2e6fdc185d0fab8e443efdd2de1d800d9b53b739dc162bd98a431b53e4d0c');
  assert(WebAssembly.validate(wasm));
  // Values produced by tools/neural/verify.py from the pinned published weights.
  const expected=JSON.parse(readFileSync('scripts/fixtures/nedo-output.json','utf8'));
  const n=6,w=new Float32Array(n).fill(1);w[0]=0;
  const adj=Array.from(w,(_,i)=>[(i+1)%n,(i+n-1)%n]);
  const state=neuralHistory(n),out=new Float32Array(n*3);
  for(const [step,ref] of expected.entries()){
    const grad=Float32Array.from({length:3*n},(_,i)=>Math.sin(i*7+step)*.07);
    predictNeural(grad,w,adj,state,out);
    assert(out.every((value,i)=>Math.abs(value-ref.update[i])<3e-8));
    assert(state.log.every((value,i)=>Math.abs(value-ref.log[i])<2e-5));
    state.last.set(out);state.last.fill(0,0,3);
  }
});

test('NeDO is evaluated inside the timestep and changes the final cloth, with accepted energy descent',()=>{
  const a=newWorld([cloth]),b=plan({objects:[{id:'fabric',sim:{solver:'nedo'}}]},a);
  const physical=run(a),learned=run(b);
  physical.at(1.08);const data=learned.at(1.08).bodies[0];
  assert(data.predictions>40&&data.accepted>5&&data.energySaved>0);
  assert.equal(data.solver,'nedo+xpbd');
  assert(learned.sim.bodies[0].draw.some((val,i)=>Math.abs(val-physical.sim.bodies[0].draw[i])>1e-6));
  assert.notEqual(dynamicKey(a),dynamicKey(b));
  learned.close();physical.close();
});

test('free fall, wind response, exact pins and dynamic floor follow parameters instead of a pose clip',()=>{
  const m=newWorld([{...cloth,sim:{pin:'free',resolution:12,wind:[0,0,0],floor:.25}}]);
  const hold=plan({objects:[{id:'fabric',sim:{gravity:0}}]},m);
  const a=run(m),b=run(hold),c=run(newWorld([cloth]));
  a.at(.43);b.at(.43);c.at(.43);
  const particle=c.sim.bodies[0];
  for(let i=0;i<particle.w.length;i++)if(!particle.w[i])assert(v(particle.x,i).distanceTo(v(particle.origin,i))<1e-9);
  assert(a.sim.bodies[0].x[1]<b.sim.bodies[0].x[1]-.5);
  assert(Math.abs(b.sim.bodies[0].x[1]-2.7)<1e-7);
  assert(c.sim.bodies[0].x.some((n,i)=>i%3===2&&Math.abs(n-particle.origin[i])>.01));
  assert(a.at(1.5).bodies[0].min[1]>=.26799999);
  a.close();b.close();c.close();
});

test('independent moving handles keep their bind offsets, support hidden targets, and invalidate the cache',()=>{
  const m=newWorld([{...cloth,sim:{...cloth.sim,pin:'free',wind:[0,0,0],handles:[{target:'A',u:0,v:0},{target:'B',u:1,v:0}]}},
    {id:'A',type:'box',position:[0,0,0],visible:false,motion:{to:[.31,0,0],end:1,face:false}},
    {id:'B',type:'sphere',position:[1,1,0],motion:{to:[1,1.33,0],end:1,face:false}}]);
  const sim=run(m);sim.at(1);
  const b=sim.sim.bodies[0],last=3*cloth.sim.resolution;
  assert.equal(sim.sim.stats().bodies[0].pinned,2);
  assert(Math.abs(b.x[0]-b.origin[0]-.31)<1e-6);
  assert(Math.abs(b.x[last+1]-b.origin[last+1]-.33)<1e-6);
  assert.throws(()=>plan({remove:['A']},m));
  assert.notEqual(dynamicKey(m),dynamicKey(plan({objects:[{id:'A',motion:{end:2}}]},m)));
  sim.close();
});

test('a moving sphere displaces the mesh; the static snapshot bakes the deformation rather than rest positions',()=>{
  const m=newWorld([{...cloth,position:[0,2.16,0],sim:{wind:[0,0,0],resolution:16}},collision]);
  const sim=run(m),t=32/60;
  const stats=sim.at(t);
  const {origin,radius}=contactFrame(makeCollider(m.objects[1],sim.parts.get('ball').group),t,DT,1);
  const center=new THREE.Vector3(...origin);
  assert(stats.bodies[0].contacts>0);
  const b=sim.sim.bodies[0];
  for(let i=0;i<b.w.length;i++)if(b.w[i])assert(v(b.x,i).distanceTo(center)>=radius+m.objects[0].sim.thickness-1e-7);
  const snapshot=bakeActor(sim.parts.get('fabric').group);
  const pos=snapshot.children[0].geometry.attributes.position;
  assert.equal(pos.count,(16*3+1)*((b.x.length/3/17-1)*3+1));
  assert(pos.array.some((x,i)=>i%3===2&&Math.abs(x)>.2));
  sim.close();
});

test('box contact handles rotation; a moving attachment carries pinned points, not the entire sheet',()=>{
  const scene=newWorld([
    {...cloth,shape:1.4,position:[0,2.1,.66],sim:{resolution:10,pin:'top',wind:[0,0,0]},motion:{to:[.64,2.1,.66],face:false,end:1}},
    {id:'wall',type:'box',shape:0,scale:[1.9,1.19,1.11],position:[0,.07,-.64],rotation:[0,23,0],collider:'box',motion:{to:[0,.07,.8],end:1,face:false}}
  ]);
  const a=run(scene);
  const body=a.at(.5).bodies[0];assert(body.contacts>0);
  const b=a.sim.bodies[0];assert(Math.abs(b.draw[0]-b.origin[0]-.32)<1e-6);
  assert(b.draw.some((n,i)=>i%3===2&&Math.abs(n-b.origin[i])>.17));
  a.close();
});

test('pressure body conserves enclosed volume after impact while deforming; pressure changes the target',()=>{
  const base=newWorld([{id:'soft',type:'cushion',position:[0,1.55,0],shape:.51}]);
  const a=run(base),b=run(plan({objects:[{id:'soft',sim:{pressure:1.22}}]},base));
  const s=a.at(1.1).bodies[0],t=b.at(1.1).bodies[0];
  assert.equal(s.vertices,642);assert(s.contacts>0);assert(Math.abs(s.volumeRatio-1)<.04);
  assert(s.max[1]-s.min[1]<.98);assert(t.volumeRatio>s.volumeRatio+.14);
  a.close();b.close();
});

test('topological damage is driven by stretching, survives seek and disappears before the event',()=>{
  const setup=tear=>newWorld([{...cloth,shape:2.02,position:[0,2.1,0],sim:{resolution:9,pin:'all',height:1.84,wind:[0,0,0],tear}},collision]);
  const weak=run(setup(1.14)),strong=run(setup(2.3));
  const weakEnd=weak.at(.67).bodies[0],whole=strong.at(.67).bodies[0];
  assert(weakEnd.cuts>0&&weakEnd.triangles<whole.triangles&&whole.cuts===0);
  assert.equal(weak.at(0).bodies[0].cuts,0);
  assert.deepEqual(weak.at(.67).bodies[0],weakEnd);
  weak.close();strong.close();
});

test('water is quiet without input; only local impacts propagate across adjacent cells and damp',()=>{
  const blank=newWorld([pool]),shot=plan({objects:[{id:'tank',surface:{impulses:[{time:.2,x:0,z:0,strength:1.1}]}}]},blank);
  const a=run(shot);
  assert.equal(a.at(.12).water[0].peak,0);
  const hit=a.at(.24).water[0];assert.equal(hit.impacts,1);assert(hit.peak>.03);
  const field=a.sim.water[0];
  const still=field.sample(1.25,0).height;
  a.at(.83);assert(Math.abs(field.sample(1.25,0).height-still)>.0001);
  const late=a.at(5.2).water[0];assert(late.peak<hit.peak*.3);
  assert.equal(a.at(.12).water[0].peak,0);
  const calm=surfaceField(blank.objects[0]);
  for(let i=0;i<120;i++)calm.advance(i/60,[]);
  assert.equal(calm.stats().peak,0);
  a.close();
});

test('geometry, motion and water use one rail; lifting the rail eliminates the impact without editing event times',()=>{
  const m=newWorld([pool,{id:'path',type:'sweep',rail:[[-1,2,.5],[.21,1,0],[.48,.08,0]],visible:false},
    {id:'ball',type:'sphere',scale:[.48,.48,.48],motion:{track:'path',end:1.5},collider:'sphere',buoy:{water:'tank'}}]);
  const lifted=plan({objects:[{id:'path',position:[0,4,0]}]},m);
  assert.notEqual(dynamicKey(m),dynamicKey(lifted));
  const a=run(m),b=run(lifted);
  assert.equal(a.at(.5).water[0].impacts,0);
  assert.equal(a.at(1.78).water[0].impacts,1);assert.equal(b.at(1.78).water[0].impacts,0);
  const startFrame=new THREE.Box3().setFromObject(a.parts.get('ball').group,true);
  assert(startFrame.min.y<.56&&startFrame.max.y>.56);
  a.close();b.close();
});

test('seek checkpoints retain velocities, accepted network history, water state and exact subframe samples',()=>{
  const make=()=>run(normalizeModelingRecipe(newWorld([pool,{...cloth,sim:{...cloth.sim,solver:'nedo',resolution:8}},collision])));
  const a=make(),b=make(),target=2.137;
  a.at(target);
  for(let i=0;i<=65;i++)b.at(i/30);
  b.at(3.11);b.at(.36);b.at(target);
  assert.deepEqual(b.sim.bodies[0].draw,a.sim.bodies[0].draw);
  assert.deepEqual(b.sim.water[0].state.draw,a.sim.water[0].state.draw);
  assert.deepEqual(a.sim.stats().bodies,b.sim.stats().bodies);
  a.close();b.close();
});

test('a rolling ball leaves its actual guide before impact; a higher exit delays contact, not a retimed trigger',()=>{
  const model=newWorld([pool,
    {id:'track',type:'sweep',visible:false,rail:[[-1,2.42,.5],[-.1,1.433,0],[.41,1.1,0]]},
    {id:'bead',type:'sphere',scale:[.5,.5,.5],anchor:'center',collider:'sphere',
      motion:{track:'track',end:1.2,roll:true,ease:'gravity'},buoy:{water:'tank',release:'ballistic',draft:.35}}
  ]);
  const path=model.objects[2];
  assert(actorAt(path,.35).speed<actorAt(path,1.19).speed);
  const end=actorAt(path,1.2);
  assert(Math.abs(end.roll+end.travel/.285)<1e-7);
  const a=run(model),lift=run(plan({objects:[{id:'track',position:[0,.73,0]}]},model));
  const start=a.at(1.2);assert.equal(start.water[0].impacts,0);
  const hit=a.at(1.91);
  assert(hit.released[0].impact>1.2&&hit.released[0].impact<1.6);
  assert.equal(hit.water[0].impacts,1);
  assert(lift.at(1.91).released[0].impact>hit.released[0].impact+.05);
  assert(a.at(4).released[0].center[1]>.54);
  a.at(.06);
  assert.deepEqual(a.at(1.91).released,hit.released);
  a.close();lift.close();
});

test('a real force, not a rest-position snap, carries the sheet around a moving, floating sphere',()=>{
  const make=draft=>newWorld([pool,{id:'prop',type:'sphere',anchor:'center',position:[0,2,0],
    collider:'sphere',buoy:{water:'tank',draft,drift:0}},{...cloth,position:[0,1.93,0],sim:{wind:[0,0,0],resolution:12}}]);
  const a=run(make(.3)),b=run(make(.85));
  a.at(.54);b.at(.54);
  assert(a.sim.bodies[0].x.some((n,i)=>Math.abs(n-b.sim.bodies[0].x[i])>.04));
  const bounds=new THREE.Box3().setFromObject(a.parts.get('prop').group,true);
  assert(Math.abs(bounds.getCenter(new THREE.Vector3()).y-.788)<.002);
  a.close();b.close();
});

test('out of budget, unknown or invalid physics input is rejected atomically; compact data stays portable',()=>{
  const m=newWorld([cloth,pool]),before=JSON.stringify(m);
  for(const edit of [
    {id:'fabric',sim:{resolution:42,solver:'nedo'}},{id:'fabric',sim:{pin:'custom',pins:[[-.001,.5]]}},
    {id:'fabric',sim:{tear:.5}},{id:'fabric',sim:{wind:[0,0,35]}},{id:'fabric',surface:{}},
    {id:'tank',rotation:[43,0,0]},{id:'tank',surface:{impulses:[{x:4,z:0,time:1}]}},
    {id:'tank',motion:{to:[0,1,0]}},{id:'fabric',repeat:[{count:3,step:[.2,0,0]}]}])
    assert.throws(()=>plan({objects:[edit]},m),JSON.stringify(edit));
  assert.equal(JSON.stringify(m),before);
  assert.deepEqual(plan(compactShotPlan(m)),m);
});
