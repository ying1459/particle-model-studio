import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  CONTACTS,appendContactKey,advanceSpring,advanceWake,createContactField,normalizeVolumes,fitCloudBank,touchSettings,trackAt,TRACK_LIMIT
} from '../src/core/surface-response.js';
import { makeModelObject,normalizeModelingRecipe } from '../src/core/modeling-recipe.js';
import { applyShotPlan,compactShotPlan,sceneCatalog } from '../src/core/shot-director.js';
import { validateAutomationRequest } from '../src/core/studio-automation.js';
import {EMISSION_HZ, EMISSION_TICKS} from '../src/core/grain-history.js';
import {curveAt,sampleShot} from '../src/core/shot-curves.js';
import {windData} from '../src/modeling/wind-volume.js';
import { createContactPicker } from '../src/modeling/mesh-contact.js';
import { surfaceSeeds, takeBounds } from '../src/modeling/surface-seeds.js';
import { weightedGeometry } from '../src/modeling/weighted-normals.js';
import { projectEmissions,projectedBounds } from '../src/modeling/contact-footprint.js';
import { heightOpticalDepth } from '../src/modeling/height-atmosphere.js';

function near(x,y,limit=1e-6){assert(Math.abs(x-y)<limit,x+' vs '+y);}
const track=[{time:.1,point:[-.24,.32,.5]},{time:.95,point:[.47,.22,.43]},{time:1.3},
  {time:2,point:[-.5,.5,0]},{time:2.2}];
const make=()=>({blank:true,set:{duration:4,filmShiftY:.11,agx:1,airDensity:.12,bounceLight:.56},
  objects:[{type:'box',id:'test',touch:{radius:.47,count:55000,echo:'#557799',track}}],
  volumes:[{id:'fog',color:'#fbfad0',extent:[2,1,3]}]});

test('shot envelopes can advance the air, suspend the take and return it without reversing the lens',()=>{
  const keys=(...arr)=>arr.map(([time,value])=>({time,value}));
  const curves={touchTime:keys([0,0],[1,2],[2,2],[4,0]),airTime:keys([0,1.5],[4,6.5]),
    washClouds:keys([0,.3],[.1,.6],[2,1.23],[2.2,1.23],[4,.6]),lightAngle:keys([0,-70],[4,48])};
  validateAutomationRequest('scene_apply',{curves});
  validateAutomationRequest('scene_apply',{curves:{touchTime:[]}});
  assert.throws(()=>validateAutomationRequest('scene_apply',{curves:{}}));
  const plan={...make(),curves};
  validateAutomationRequest('scene_apply',plan);
  const doc=applyShotPlan(null,plan);
  const frozen=sampleShot(doc,1.34),frozen2=sampleShot(doc,1.89);
  assert.equal(frozen.contact,2);assert.equal(frozen2.contact,2);
  assert(frozen2.ambient>frozen.ambient);
  near(sampleShot(doc,4).contact,0);near(sampleShot(doc,2,5).ambient,7);
  assert.equal(sampleShot(doc,2).model.lightAngle,-11);
  assert.notEqual(doc.lightAngle,-11);
  for(let t=0;t<=4;t+=.002){
    const amount=curveAt(doc.curves.washClouds,t);
    assert(amount>=.3&&amount<=1.230001);
  }
  const compact=compactShotPlan(doc);
  validateAutomationRequest('scene_apply',compact);
  assert.deepEqual(applyShotPlan(null,compact),doc);
  const slow=applyShotPlan(doc,{retime:true,set:{duration:8}});
  assert.deepEqual(slow.objects[0].touch.track,doc.objects[0].touch.track);
  near(sampleShot(slow,6).contact,sampleShot(doc,3).contact);
  const reset=applyShotPlan(doc,{curves:{touchTime:[],washClouds:[],airTime:[],lightAngle:[]}});
  assert(!reset.curves);assert.equal(sampleShot(reset,1.5).model,reset);
  for(const invalid of [{extra:[]},{wash:keys([0,1.17])},{touchTime:keys([0,0],[0,1])},{sunTilt:keys([2,-90])},{airTime:keys([0,-1])}]){
    assert.throws(()=>applyShotPlan(doc,{curves:invalid}));
  }
});
test('interactive controls, volume transforms and take survive recipe / CLI / MCP round trips',()=>{
  const plan=make();
  validateAutomationRequest('scene_apply',plan);
  const original=applyShotPlan(null,plan);
  const exported=compactShotPlan(original);
  validateAutomationRequest('scene_apply',exported);
  assert.deepEqual(applyShotPlan(null,exported),original);
  assert.deepEqual(normalizeModelingRecipe(JSON.parse(JSON.stringify(original))),original);
  const next=applyShotPlan(original,{retime:true,set:{duration:2},objects:[{id:'test',touch:{scatter:.9}}],
    volumes:[{id:'fog',cover:.61}]});
  near(next.objects[0].touch.track[1].time,.475);near(original.objects[0].touch.track[1].time,.95);
  assert.equal(next.objects[0].touch.echo,'#557799');
  assert.deepEqual(next.volumes[0].extent,[2,1,3]);
  const cleared=applyShotPlan(next,{removeVolumes:['fog'],objects:[{id:'test',touch:{track:[]}}]});
  assert(!cleared.volumes&&!cleared.objects[0].touch.track);
  assert.equal(sceneCatalog().touch.maxKeys,TRACK_LIMIT);
  assert(!sceneCatalog().touch.fields.track);
});
test('ink and contact grain controls round-trip without changing prior transports',()=>{
  const plan=make();
  Object.assign(plan.set,{pipeline:'physical',wash:1,washBlack:1,washRelief:.96,washKey:.91,washEdge:.62,
    washBleed:.91,washPaper:.79,washSpace:.69,washPlane:8,washHills:.52,washRise:-6.1,washAzimuth:-11.4,
    washDrift:.54,washWater:.78,washVeil:.91,washClouds:1.15,washHeight:-.36,washShade:.88,washSpan:4.7,washWind:35,washSilk:1.53});
  Object.assign(plan.objects[0].touch,{motion:'dust',strata:2,inheritance:.79,shards:.24,cohesion:.74,framing:.72,lifetime:3.2,ink:.71});
  validateAutomationRequest('scene_apply',plan);
  const doc=applyShotPlan(null,plan);
  const compact=compactShotPlan(doc);
  validateAutomationRequest('scene_apply',compact);
  assert.deepEqual(applyShotPlan(null,compact),doc);
  assert.deepEqual(normalizeModelingRecipe(JSON.parse(JSON.stringify(doc))),doc);
  const off=applyShotPlan(doc,{set:{wash:0}});
  assert.deepEqual(off.objects,doc.objects);
  assert.equal(off.washBlack,1);assert.equal(off.wash,0);assert.equal(doc.wash,1);
  assert.equal(touchSettings({}).motion,'vortex');
  assert.equal(touchSettings({motion:'silk'}).motion,'silk');
  assert.equal(applyShotPlan(null,make()).wash,0);
  for(const key of ['wash','washBlack','washBleed','washPlane','washAzimuth','washShade','washClouds','washHeight','washSpan','washWind','washSilk']){
    assert.throws(()=>validateAutomationRequest('scene_apply',{set:{[key]:-1001}}));
  }
  for(const bad of [{strata:2.5},{strata:5},{inheritance:1.1},{framing:1.01},{lifetime:.1},{lifetime:6},{cohesion:-.01},{shards:3}])
    assert.throws(()=>touchSettings({motion:'dust',...bad}));
});
test('cloud placement fits transformed geometry, not a pivot; old ink keeps its tone',()=>{
  const original=applyShotPlan(null,make());
  const {washShade,...older}=original;
  assert(washShade>.5);
  assert.equal(normalizeModelingRecipe({...older,wash:1}).washShade,0);
  assert.equal(normalizeModelingRecipe({...older,wash:0}).washShade,washShade);
  const box={min:[-1,10,5],max:[4,14,8]};
  assert.deepEqual(fitCloudBank(box),{washHeight:10.76,washSpan:3});
  assert.deepEqual(fitCloudBank({min:[0,-420,0],max:[0,-420,0]}),{washHeight:-120,washSpan:.2});
  assert.deepEqual(fitCloudBank({min:[0,460,0],max:[960,461,0]}),{washHeight:120,washSpan:150});
});
test('a stationary source feeds new cohorts; emitted samples survive a jump and the solid closing',()=>{
  const opt=touchSettings({motion:'dust',radius:1,lifetime:3.15,attack:.29,release:.37});
  const field=createContactField();
  const run=(n,p)=>{for(let i=0;i<n;i++)field.step(p,1/EMISSION_HZ,opt);};
  run(10*EMISSION_HZ,[3,2,1]);
  const h=field.history;
  assert.equal(h.data.filter((v,i)=>i<EMISSION_TICKS*4&&i%4===3&&v>.99).length,EMISSION_TICKS);
  const old=Math.round(h.tick)%EMISSION_TICKS*4;
  assert.deepEqual([...h.data.slice(old,old+3)],[3,2,1]);
  assert(h.data[old+3]>.9999);
  run(EMISSION_HZ,[30,2,1]);
  const current=Math.round(h.tick)%EMISSION_TICKS*4;
  assert.deepEqual([...h.data.slice(old,old+3)],[3,2,1]);
  assert.deepEqual([...h.data.slice(current,current+3)],[30,2,1]);
  assert.equal(h.data.filter((v,i)=>i<EMISSION_TICKS*4&&i%4===0&&v===30).length,EMISSION_HZ);
  run(EMISSION_HZ,null);
  assert.equal(field.nodes.length,0);
  assert(field.active&&h.active);
  assert.equal(h.data[Math.round(h.tick)%EMISSION_TICKS*4+3],0,'no new births on release');
  run(3*EMISSION_HZ,null);
  assert(!h.active&&!field.active);
  run(5,[9,2,0]);assert(h.active);
  field.clear();assert(!h.active&&!h.data.some(Boolean));
});
test('recorded holds compress without changing the moment a stroke moves or lifts',()=>{
  const points=[],raw=[];
  for(let i=0;i<=510;i++){
    const key={time:i/60,...(i<500&&{point:[i<400?.5:.8,1,0]})};
    if(i>500)break;
    appendContactKey(points,key);raw.push(key);
  }
  assert.deepEqual(points,[raw[0],raw[399],raw[400],raw[500]]);
  for(let i=0;i<1000;i++){
    const t=i/120;
    near(trackAt(points,t)[0],trackAt(raw,t)[0]);
  }
  assert.equal(trackAt(points,501/60),null);
  const still=[];
  for(let i=0;i<400;i++)appendContactKey(still,raw[i]);
  appendContactKey(still,{time:7});
  assert.deepEqual(still,[raw[0],{time:7}]);
});
test('a new stroke starts at rest without erasing the old gust',()=>{
  const opt=touchSettings({motion:'dust',radius:.8});
  const field=createContactField();
  for(let i=0;i<20;i++)field.step([i*.027,0,0],1/60,opt);
  const offset=(EMISSION_TICKS+20)*4;
  const at=field.history.data[offset];assert(at>.2);
  field.step([17,0,5],1/60,opt);
  assert.equal(field.history.data[offset],at);
  assert.equal(field.history.data[offset+4],0);
});
test('a dust history at a random subframe is independent of seeking and temporal sampling',()=>{
  const opt=touchSettings({motion:'dust',radius:.49,lifetime:2.16,track});
  const state=createContactField();
  for(const t of [.084,.235,1.91,2.11,.451,1.03,1.046,1.9,2.56,3.784,4.976,8.21,1.48]){
    const other=createContactField();other.replay(t,opt);state.replay(t,opt);
    assert.deepEqual(state.history?.data,other.history?.data,'history at '+t);
    assert.equal(state.active,other.active);assert.deepEqual(state.nodes,other.nodes);
  }
  state.replay(1.93,{...opt,motion:'vortex'});
  assert(!state.history?.active);
});
test('low and high frame rates leave the same occupied stationary emitter history',()=>{
  const opt=touchSettings({motion:'dust',lifetime:4.8});
  const simulate=fps=>{
    const field=createContactField();
    for(let i=0;i<7*fps;i++)field.step([2,3,4],1/fps,opt);
    return field.history;
  };
  const a=simulate(24),b=simulate(144);
  assert(a.active&&b.active);near(a.tick,b.tick);
  // Centre, emission weight and velocity have settled. The slower front
  // is interpolated onto the grid; compare its sub-ppm residual separately.
  for(let i=0;i<a.data.length;i++){
    if(i>=4*EMISSION_TICKS&&i%4===3)near(a.data[i],b.data[i]);
    else assert.equal(a.data[i],b.data[i]);
  }
});
test('the air texture has small divergence on the periodic grid, including tile boundaries',()=>{
  const {side:n,data}=windData();
  const id=(x,y,z)=>4*((x+n)%n+n*((y+n)%n+n*((z+n)%n)));
  let divergence=0,energy=0;
  for(let z=0;z<n;z++)for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const div=data[id(x+1,y,z)]-data[id(x-1,y,z)]
      +data[id(x,y+1,z)+1]-data[id(x,y-1,z)+1]
      +data[id(x,y,z+1)+2]-data[id(x,y,z-1)+2];
    divergence+=div*div;
    energy+=(data[id(x,y,z)]-127.5)**2;
  }
  assert(energy>n**3*250);
  assert(Math.sqrt(divergence/energy)<.05);
});
test('a shifted lens projects each birth independently of later hits and releases',()=>{
  const lens=new THREE.PerspectiveCamera(40,16/9,.05,300);
  lens.projectionMatrix.elements[8]=.38;
  const m=lens.projectionMatrix,axis=new THREE.Vector3(0,0,1);
  const front=new THREE.Vector4(0,0,-5,1),back=new THREE.Vector4(0,0,5,1);
  const bounds=projectedBounds(m,axis,front,.2,1.48);
  assert(bounds[0]>.25&&bounds[0]<.31&&bounds[2]<.38);
  assert(bounds[1]<.5&&bounds[3]>.5);
  assert.equal(projectedBounds(m,axis,back,.2,1.48),null);
  assert.deepEqual(projectedBounds(m,axis,new THREE.Vector4(0,0,-.06,1),.3,1),[0,0,1,1]);
  const row=EMISSION_TICKS*4;
  const data=new Float32Array(row*3);
  const project=()=>projectEmissions(data,m,axis,.2,1.48);
  data.set(front.toArray(),0);project();
  const first=data.slice(row*2,row*2+4);
  near(first[0],bounds[0]);near(first[1],bounds[1]);
  near(first[2],bounds[2]-bounds[0]);near(first[3],bounds[3]-bounds[1]);
  data.set(back.toArray(),4);
  data.set([1.2,.3,-4,1],row-4);
  project();
  assert.deepEqual(data.slice(row*2,row*2+4),first);
  assert(data[row*3-4]>first[0]+first[2]);
  assert(!data.slice(row*2+4,row*2+8).some(Boolean));
  data[3]=0;project();assert(!data.slice(row*2,row*2+4).some(Boolean));
});
test('contact budgets and input checks run before allocation',()=>{
  for(const invalid of [
    {count:10000000},{count:5000.2},{depth:0},{seed:NaN},{drift:1},{fire:'green'},
    {track:[{time:1},{time:1}]},{track:[{time:2,point:[1,Number.NaN,0]}]},
    {track:[{time:4,point:[1,2,3],script:true}]},{track:new Array(TRACK_LIMIT+1).fill({time:0})}
  ])assert.throws(()=>touchSettings(invalid));
  for(const v of [{id:'bad',extent:[1,-1,2]},{id:'bad',phase:2},{id:'bad',color:'blue'},{id:'bad',src:'external'}])
    assert.throws(()=>normalizeVolumes([v]));
  assert.throws(()=>normalizeVolumes([{id:'a'},{id:'a'}]));
  assert.throws(()=>makeModelObject('water','water',{touch:{}}));
  assert.throws(()=>makeModelObject('cylinder','shape',{sculpt:{}}));
  assert.throws(()=>makeModelObject('asset','card',{sculpt:{style:'sheet'},touch:{}}));
  assert.throws(()=>applyShotPlan(null,{blank:true,objects:['a','b'].map(id=>({id,type:'torus',touch:{count:700000}}))}),/120/);
  assert.throws(()=>validateAutomationRequest('scene_apply',{objects:[{id:'id',touch:{script:'custom'}}]}));
});
test('closed spring solutions preserve velocity and are independent of frame subdivision',()=>{
  for(const solve of [(s,d)=>advanceSpring(s,1,d,.62),(s,d)=>advanceWake(s,1,d,11,.4),(s,d)=>advanceWake(s,1,d,11,1)]){
    const a={x:.16,v:-2},b={...a};
    solve(a,.47);
    for(let i=0;i<47;i++)solve(b,.01);
    near(a.x,b.x,1e-11);near(a.v,b.v,1e-11);
  }
  const s=advanceWake({x:0,v:0},1,.27,12,.3);
  assert(s.x>1,'a low-damping material overshoots');
  advanceWake(s,0,5,12,.3);near(s.x,0);
});
test('fast jumps never draw across untouched space and all sites eventually retire',()=>{
  const opt=touchSettings({radius:.4,release:.52});
  const f=createContactField();
  f.step([0,0,0],.56,opt);assert(f.nodes[0].x>.99);
  f.step([12,0,0],.05,opt);
  assert.equal(f.nodes.length,2);
  assert(f.nodes.every(n=>n.p[0]===0||n.p[0]===12));
  for(let i=0;i<130;i++)f.step([i*.13,0,0],.02,opt);
  assert(f.nodes.length<=CONTACTS);
  assert(f.wake[0].x>.1);
  f.step(null,4,opt);assert(!f.active);
  f.clear();assert.equal(f.clock,0);
});
test('subframe replay is exact after random seeks and holds only until the recorded exit',()=>{
  const o=touchSettings({track}),a=createContactField();
  assert.equal(trackAt(track,0),null);
  assert.equal(trackAt(track,1.7),null);
  near(trackAt(track,.525)[0],.115);
  for(const t of [.6,.614,.755,.36,1.775,1.755,1.755,3.03,.125,8]){
    a.replay(t,o);const b=createContactField();b.replay(t,o);
    assert.deepEqual(a.nodes,b.nodes);assert.deepEqual(a.wake,b.wake);
  }
  assert(!a.active);
});
test('area-weighted smoothing splits creases and preserves every triangle and UV',()=>{
  const src=new THREE.BufferGeometry();
  src.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,2,0,0,0,2,0,0,0,.2],3));
  src.setAttribute('uv',new THREE.Float32BufferAttribute([0,0,1,0,0,1,1,1],2));
  src.setIndex([0,1,2,1,0,3]);
  const hard=weightedGeometry(src,45,.9).geometry,soft=weightedGeometry(src,120,1).geometry;
  assert.equal(hard.attributes.position.count,6);
  assert.equal(soft.attributes.position.count,4);
  const n=soft.attributes.normal;
  near(n.getY(0)/n.getZ(0),.1);
  for(const data of [hard,soft]){
    for(const name of ['position','uv'])for(let i=0;i<src.index.count;i++){
      const a=src.attributes[name],b=data.attributes[name];
      for(let k=0;k<a.itemSize;k++)near(a.getComponent(src.index.getX(i),k),b.getComponent(data.index.getX(i),k));
    }
  }
  assert(!src.attributes.normal);
});
test('the contact index tests original triangles, respects holes, instance poses and occluders',()=>{
  const group=new THREE.Group(),camera=new THREE.PerspectiveCamera(50,1,.01,100);
  camera.position.set(0,0,5);camera.updateMatrixWorld();
  const g=new THREE.TorusGeometry(.8,.16,32,132);
  const mesh=new THREE.InstancedMesh(g,new THREE.MeshBasicMaterial(),2);
  mesh.setMatrixAt(0,new THREE.Matrix4());
  mesh.setMatrixAt(1,new THREE.Matrix4().makeTranslation(2.5,0,.22));
  group.add(mesh);group.updateMatrixWorld(true);
  const parts=new Map([['shape',{group}]]);
  const picker=createContactPicker();
  picker.prepare(parts);
  const at=x=>picker.hit(parts,camera,new THREE.Vector2(x,0));
  assert.equal(at(0),null);
  assert.equal(at(.34)?.instance,0);
  assert(picker.stats().trianglesTested<g.index.count/9);
  const wall=new THREE.Group();
  wall.add(new THREE.Mesh(new THREE.BoxGeometry(3,3,.1),new THREE.MeshBasicMaterial()));
  wall.position.z=1;wall.updateMatrixWorld(true);parts.set('front',{group:wall});
  assert.equal(at(.34)?.id,'front');
  wall.visible=false;
  group.position.x=-2.5;group.updateMatrixWorld(true);
  const hit=at(.34);
  assert.equal(hit.instance,1);near(hit.point[0]-hit.world[0],2.5);
  mesh.setMatrixAt(1,new THREE.Matrix4().makeTranslation(16,0,0));
  assert(!at(.34));picker.clear();assert.equal(picker.stats().instances,0);
});
test('a retimed take uses the actual local stroke extent; ordinary sampling retains the whole part',()=>{
  const axis=new THREE.Vector3(0,0,1);
  const settings={radius:.5,depth:2,track:[{time:0,point:[0,0,0]},{time:1}]};
  const bounds=takeBounds(settings,axis);
  assert(bounds.containsPoint(new THREE.Vector3(.5,0,1)));
  assert(!bounds.containsPoint(new THREE.Vector3(.6,0,0)));
  const group=new THREE.Group(),geometry=new THREE.BoxGeometry(.5,.5,.5);
  for(const x of [0,6]){
    const node=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial());
    node.position.x=x;group.add(node);
  }
  group.updateMatrixWorld();
  const broad=surfaceSeeds(group,1000,22),focused=surfaceSeeds(group,1000,22,bounds);
  near(focused.area*2,broad.area);
  assert(!focused.geometry.attributes.position.array.some(x=>x>.26));
  assert.equal(takeBounds({...settings,track:[{time:0}]},axis),null);
  for(const item of [broad,focused])item.geometry.dispose();
  geometry.dispose();group.children.forEach(o=>o.material.dispose());
});
test('surface sites use triangle area after instance transforms, interpolated colours and a fixed seed',()=>{
  const root=new THREE.Group();
  const tri=new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3));
  tri.setAttribute('color',new THREE.Float32BufferAttribute([1,0,0,0,1,0,0,0,1],3));
  const two=new THREE.InstancedMesh(tri,new THREE.MeshBasicMaterial({vertexColors:true}),2);
  two.setMatrixAt(0,new THREE.Matrix4());
  two.setMatrixAt(1,new THREE.Matrix4().makeScale(3,1,1).setPosition(3,0,0));
  root.add(two);root.position.set(2,1,5);root.updateMatrixWorld(true);
  const sample=()=>surfaceSeeds(root,4000,1213);
  const a=sample(),b=sample();
  near(a.area,2);
  assert.deepEqual(a.geometry.attributes.position.array,b.geometry.attributes.position.array);
  const {position,aTint}=a.geometry.attributes;
  let large=0;
  for(let i=0;i<position.count;i++){
    if(position.getX(i)>2)large++;
    near(position.getZ(i),0);
    near(aTint.getX(i)+aTint.getY(i)+aTint.getZ(i),1,.005);
  }
  assert.equal(large,3000);
});
test('height fog is a path integral, with correct horizontal, reversed and split limits',()=>{
  near(heightOpticalDepth(2,2,8,2,1,.24),1.92);
  near(heightOpticalDepth(2,2+1e-9,8,2,1,.24),1.92);
  const ab=heightOpticalDepth(-1,3,12,0,2,.12);
  near(ab,heightOpticalDepth(3,-1,12,0,2,.12));
  near(ab,heightOpticalDepth(-1,1,6,0,2,.12)+heightOpticalDepth(1,3,6,0,2,.12));
  assert.equal(heightOpticalDepth(1,8,10,0,1,0),0);
});
