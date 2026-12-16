import test from 'node:test';
import assert from 'node:assert/strict';
import { frameProbe,surveyFrame } from '../src/core/frame-survey.js';
import { shotAt } from '../src/core/scene-motion.js';
import { Box3, PerspectiveCamera, Mesh, Raycaster, Vector3 } from 'three';
import { applyShotPlan,compactShotPlan,sceneSummary,sceneCatalog } from '../src/core/shot-director.js';
import { blankModel,makeModelObject,normalizeModelingRecipe } from '../src/core/modeling-recipe.js';
import { normalizeLand,landBudget,GROWTH,COVER_COST } from '../src/core/landform.js';
import { measuredLandBudget,coverSamples,bindGroundScatter,predictCover,coverWarnings,terrainSampler,stampHeight,resizeHeights,gridHeight,surveyLand,worldElevation } from '../src/core/elevation.js';
import { guideSamples } from '../src/core/scene-motion.js';
import { takeParts } from '../src/core/scene-parts.js';
import { validateAutomationRequest } from '../src/core/studio-automation.js';
import { outerTransforms } from '../src/modeling/array-transforms.js';
import { buildObject,releasePart,measurePart } from '../src/modeling/objects.js';
import { bakeActor } from '../src/modeling/glb-actor.js';
import { partSignature } from '../src/modeling/scene-instances.js';

const close=(a,b,tolerance=1e-5)=>assert(Math.abs(a-b)<tolerance,a+' differs from '+b);
const apply=(plan,scene=blankModel())=>{
  validateAutomationRequest('scene_apply',plan);
  return applyShotPlan(scene,plan,null,measurePart);
};
const patch={id:'surface',type:'terrain',position:[1,2,-4],shape:28,terrain:{
  seed:313,resolution:48,length:18,heights:[[1,.6,3],[0,.2,.5],[.1,4,1.3]],relief:.93,
  pads:[{height:1.18,x:0,z:0,angle:26,width:5,length:4}],
  paths:[{id:'edge',points:[[-11,4],[-5,3],[1,4],[6,3]],width:1.8,cut:-.23}],
  layers:[{kind:'blade',count:124,seed:71,cluster:0,slope:88}]}};
const sample=()=>apply({blank:true,objects:[patch]});

test('a blank terrain is a native editable object; custom sizes, masks and isolated patches survive round trips',()=>{
  const source=sample();
  assert.equal(source.preset,undefined);assert.equal(source.objects.length,1);
  assert.equal(source.assets,undefined);assert.equal(source.components,undefined);
  assert.equal(sceneCatalog().terrain.kinds.crown,GROWTH.crown);
  const one=apply({objects:[{id:'surface',terrain:{snow:true,snowLine:3.3}}],
    world:{cloudScale:.5,cloudLight:1.6,waterBody:.6,waterMirror:.5},
    set:{width:1774,height:1080,airStart:54,airSky:.5,airReach:510,airHeight:92,shadowLead:11,shadowSpan:110,cloudShade:.33}},source);
  assert.equal(source.objects[0].terrain.snow,false);
  assert.deepEqual(one.objects[0].terrain.paths,source.objects[0].terrain.paths);
  const delta=compactShotPlan(one);
  assert(delta.blank&&!delta.template);
  assert.equal(delta.set.height,1080);
  assert.deepEqual(apply(delta),one);
  assert.deepEqual(normalizeModelingRecipe(JSON.parse(JSON.stringify(one))),one);
  assert.deepEqual(apply({objects:[{id:'surface',terrain:{paths:[],pads:[],layers:[]}}]},one).objects[0].terrain.layers,[]);
  assert.equal(sceneSummary(one).build.landscape.attempts,124);
  for(const w of [1,135,1921,5000,Infinity])assert.throws(()=>apply({set:{width:w,height:1024}}));
});

test('typed local edits use the same stamp as the UI and refuse ambiguous layer references',()=>{
  const seed=sample(),tile=seed.objects[0],name=tile.terrain.layers[0].name;
  const change=terrain=>apply({objects:[{id:tile.id,terrain}]},seed);
  const a=change({patchLayers:[{name,count:547},{name:'added',kind:'spire',op:'add'}],
    patchPads:[{name:'场地',level:false}],patchPaths:[{id:'edge',width:.9}],
    stamps:[{x:0,z:0,tool:'raise',radius:2,strength:.91}]});
  const t=a.objects[0].terrain;
  assert.equal(t.layers[0].count,547);assert.equal(t.layers[1].name,'added');
  assert(!t.pads[0].level);assert.equal(t.paths[0].width,.9);
  assert.deepEqual(t.heights,stampHeight(patch.terrain.heights,{x:1,z:1,tool:'raise',radius:2,strength:.91}));
  assert(!('patchLayers' in t)&&!('stamps' in t));assert.deepEqual(apply(compactShotPlan(a)),a);
  assert(!change({patchLayers:[{name,op:'remove'}]}).objects[0].terrain.layers.length);
  assert.throws(()=>change({stamps:[{x:0,z:-100,tool:'smooth'}]}));
  assert.throws(()=>change({patchLayers:[{name:'missing',count:22}]}));
  assert.throws(()=>change({layers:[...patch.terrain.layers,...patch.terrain.layers],patchLayers:[{name,count:23}]}));
  assert.throws(()=>change({patchPaths:[{id:'edge',op:'remove',paint:true}]}));
  assert.deepEqual(seed,sample());
});

test('sculpt, smooth and resample change the data lattice, not the procedural detail or adjacent history',()=>{
  const flat=[[0,0],[0,0]];
  const m=resizeHeights(flat,5,5);
  const p={x:2,z:2,radius:2,strength:3};
  const a=stampHeight(m,{...p,tool:'raise'});
  assert.equal(a[2][2],3);assert.equal(a[0][2],0);assert.equal(m[2][2],0);
  assert.deepEqual(stampHeight(a,{...p,tool:'lower'}),m);
  assert(stampHeight(a,{...p,tool:'smooth'})[2][2]<a[2][2]);
  assert.equal(stampHeight(a,{...p,tool:'level',level:-3.28})[2][2],-3.28);
  const b=resizeHeights(a,9,9);
  close(b[4][4],3);close(gridHeight(a,.5,.5),3);assert.throws(()=>resizeHeights(m,90,4));
});

test('sensor probes agree with mesh raycasts under pitch, film shift, roll, draped paths and yaw',()=>{
  const camera={keys:[{time:0,position:[4.7,8.9,12.3],target:[-1.53,2.6,-3],fov:51},
    {time:2,position:[-9,9,11],target:[.4,2.2,-4],fov:45}]};
  const tile={...patch,rotation:[0,-29,0],scale:[1.2,.57,1.75]};
  const m=apply({blank:true,camera,set:{duration:4,width:1920,height:980,filmRoll:16,filmShiftX:.12,filmShiftY:-.1,fps:24},objects:[tile]});
  const part=buildObject(m.objects[0],null,m);
  part.setTransform(m.objects[0]);part.group.updateMatrixWorld(true);
  let land;part.group.traverse(n=>{if(n.userData.landMaterial)land=n;});
  const ray=new Raycaster(),lens=new PerspectiveCamera(50,m.width/m.height,.08,1450);
  let hits=0,misses=0;
  try{
    for(const frame of [1,28,48]){
      const view=shotAt(m,(frame-1)/24);
      const probe=frameProbe(m,{frame,id:tile.id});
      lens.fov=view.fov;
      lens.position.fromArray(view.position);lens.lookAt(...view.target);
      lens.rotateZ(m.filmRoll*Math.PI/180);lens.updateMatrixWorld(true);lens.updateProjectionMatrix();
      lens.projectionMatrix.elements[8]+=2*m.filmShiftX;lens.projectionMatrix.elements[9]+=2*m.filmShiftY;
      lens.projectionMatrixInverse.copy(lens.projectionMatrix).invert();
      for(let i=0;i<97;i++){
        const u=(i*.754877666)%1,v=(.05+i*.569840296)%1;
        ray.setFromCamera({x:2*u-1,y:1-2*v},lens);
        const actual=ray.intersectObject(land,false)[0],data=probe.sample([u,v]);
        assert.equal(!data.miss,!!actual);
        if(!actual){misses++;continue;}
        hits++;
        close(actual.point.distanceTo(new Vector3(...data.point)),0,2e-5);
        close(-actual.point.clone().applyMatrix4(lens.matrixWorldInverse).z,data.focusDistance,2e-5);
        close(actual.distance,data.distance,2e-5);
      }
    }
  }finally{releasePart(part);}
  assert(hits>90&&misses>12);
  const probe={points:[[.64,.71]],axis:'z',level:-7,frame:12};
  validateAutomationRequest('scene_read',{probe});
  assert.equal(surveyFrame(m,probe).points[0].point[2],-7);
  assert.throws(()=>surveyFrame(m,{...probe,id:'tile'}));
  assert.throws(()=>surveyFrame(m,{...probe,points:[[-1,1]]}));
  assert.throws(()=>surveyFrame(m,{...probe,frame:99}));
  assert.throws(()=>validateAutomationRequest('scene_read',{probe:{...probe,axis:'q'}}));
});

test('sensor probes return the nearest terrain, optional named underlay and vertical camera rays',()=>{
  const tile={type:'terrain',shape:10,terrain:{length:10,relief:0}};
  const m=apply({blank:true,camera:{keys:[{time:0,position:[0,7,0],target:[0,0,0],fov:37}]},
    objects:[{...tile,id:'base'},{...tile,id:'high',position:[0,2,0]}]});
  const q={points:[[.5,.5]]},hit=surveyFrame(m,q).points[0];
  assert.equal(hit.id,'high');close(hit.focusDistance,5);
  assert.equal(surveyFrame(m,{...q,id:'base'}).points[0].id,'base');
});

test('zones share a fixed budget and editing one does not shuffle the other origins',()=>{
  const zoneA={name:'bank',x:-7,width:3,length:2,angle:-45,oval:true,share:15,scale:.83};
  const zoneB={name:'ledge',x:7,width:2,length:4,angle:15,share:30.9,scale:1.3};
  const scene=(zones,count=2000)=>apply({blank:true,objects:[{id:'tile',type:'terrain',shape:25,
    terrain:{length:11,relief:0,layers:[{name:'trees',kind:'spire',count,width:2,length:3,cluster:0,seed:47,zones}]}}]});
  function project(m){
    const tile=m.objects[0],data=[];
    const stats=coverSamples(tile,tile.terrain.layers[0],terrainSampler(tile),null,
      (i,x,y,z,h,w)=>{data[i]=[x,y,z,h,w];});
    assert.equal(stats.placed,stats.attempts);
    return {data,stats};
  }
  const zero=scene([]),a=scene([zoneA,zoneB]);
  const b=scene([{...zoneA,x:-5},zoneB]),c=scene([{...zoneA,enabled:false},zoneB]);
  const {data,stats}=project(a),base=project(zero),changed=project(b),disabled=project(c);
  assert.equal(landBudget(zero.objects).landscape.triangles,landBudget(a.objects).landscape.triangles);
  assert.deepEqual(data,project(scene([zoneA,zoneB],2300)).data.slice(0,2000));
  for(const [i,p] of data.entries()){
    if(p[0]<-4){
      close(p[0]+2,changed.data[i][0]);
      assert.deepEqual(disabled.data[i],base.data[i]);
    }else {assert.deepEqual(changed.data[i],p);assert.deepEqual(disabled.data[i],p);}
  }
  assert.equal(stats.zones.length,3);
  assert.equal(stats.zones.reduce((s,z)=>s+z.attempts,0),stats.attempts);
  close(stats.zones[1].attempts,300,3);close(stats.zones[2].attempts,618,3);
  const edited=apply({objects:[{id:'tile',terrain:{patchLayers:[{name:'trees',zones:[]}]}}]},a);
  assert.deepEqual(edited.objects,zero.objects);
  assert.deepEqual(project(normalizeModelingRecipe(a)),{data,stats});
  assert.throws(()=>scene([zoneA,{...zoneB,share:89}]),/100%/);
  assert.throws(()=>scene([{...zoneB,scale:0}]));
  assert.throws(()=>scene(Array.from({length:17},()=>({...zoneB,share:1}))));
});

test('world inspection, ground snapping and picks match the rendered triangles under non-uniform scale and yaw',()=>{
  const scene=apply({objects:[{...patch,rotation:[0,27,0],scale:[1.3,1.7,.67]}]});
  const tile=scene.objects[0],part=buildObject(tile,null,scene);
  try{
    part.setTransform(tile);part.group.updateMatrixWorld(true);
    const mesh=part.group.children[0].children[0];
    const points=[[1,-4],[3.121,1.32],[-3,-4.7],[10,-5.75],[970,800]];
    const request={survey:{id:tile.id,points}};
    validateAutomationRequest('scene_read',request);
    const samples=surveyLand(scene,request.survey).points;
    close(samples[0].y,2+1.7*1.18);assert.equal(samples[0].density,0);assert(samples.at(-1).outside);
    for(const p of samples.slice(0,-1)){
      const ray=new Raycaster(new Vector3(p.x,40,p.z),new Vector3(0,-1,0));
      const hit=ray.intersectObject(mesh,false)[0];assert(hit);
      close(hit.point.y,p.y);
      const norm=new Vector3().fromArray(p.normal);close(norm.length(),1);
      close(Math.acos(norm.y)*180/Math.PI,p.slope,1e-3);
      const snap=apply({objects:[{id:'plate',type:'box',position:[p.x,70,p.z]}],
        place:[{id:'plate',reference:tile.id,side:'terrain',gap:.223}]},scene);
      close(snap.objects[1].position[1],p.y+.223);
    }
    assert.throws(()=>worldElevation(tile,400,400));
    assert.throws(()=>surveyLand(scene,{id:tile.id,points:[]}));
  }finally{releasePart(part);}
});

test('a path references its stable ID, stays draped after edits and links arbitrary parts to the same surface',()=>{
  const line={id:'marker',type:'box',along:{track:patch.id,path:'edge',offset:.51,align:'tangent',count:13,spin:3,size:.13,seed:32}};
  const s=apply({objects:[patch,line]});
  const [tile,row]=s.objects;
  const samples=guideSamples(tile,row.along);
  assert.equal(samples.length,13);
  for(const {position:[x,y,z],yaw,tilt} of samples){
    close(worldElevation(tile,x,z),y);assert(Number.isFinite(tilt+yaw));
  }
  const oldSignature=partSignature(row,s);
  const change=apply({objects:[{id:patch.id,terrain:{seed:312,paths:[{...patch.terrain.paths[0],name:'New name',paint:false}]}}]},s);
  assert.notEqual(partSignature(row,change),oldSignature);
  assert.deepEqual(outerTransforms(row,s),outerTransforms(row,s));
  assert.notDeepEqual(outerTransforms(row,s),outerTransforms(row,change));
  assert.throws(()=>apply({objects:[{id:patch.id,terrain:{paths:[]}}]},s));
  assert.throws(()=>apply({objects:[{id:line.id,along:{offset:500}}]},s));
  assert.throws(()=>apply({remove:[patch.id]},s));
  assert.equal(s.objects[0].terrain.paths[0].id,'edge');
  const moved=apply({objects:[{id:'placed',type:'box'}],place:[{id:'placed',side:'terrain',reference:tile.id,at:[4,2]}]},s);
  close(moved.objects[2].position[1],worldElevation(tile,4,2));
  assert.throws(()=>apply({objects:[{id:'placed',type:'box'}],place:[{id:'placed',side:'ground',at:[4,2]}]},s));
  const kit=takeParts(s,s,{ids:[line.id],offset:[3,2,1]});
  const newLine=kit.scene.objects.find(o=>o.id===kit.report.ids.marker);
  assert.equal(newLine.along.track,kit.report.ids.surface);assert.equal(newLine.along.path,'edge');
});

test('seeded scatter follows the real grade, preserves XZ on relighting and remaps terrain dependencies',()=>{
  const tree={id:'seed',type:'cone',position:[1,.2,-3],scatter:{tile:'surface',count:12,spread:[3,0,4],seed:11}};
  const s=apply({objects:[patch,tree]});
  const [tile,row]=s.objects;
  for(const matrix of outerTransforms(row,s)){
    const p=new Vector3().setFromMatrixPosition(matrix).add(new Vector3().fromArray(row.position));
    close(worldElevation(tile,p.x,p.z)+.2,p.y);
  }
  const kit=takeParts(s,s,{ids:[tree.id],offset:[1,3,-2]});
  const placed=kit.scene.objects.find(o=>o.id===kit.report.ids.seed);
  assert.deepEqual(placed.position,[2,.2,-5]);assert.equal(placed.scatter.tile,kit.report.ids.surface);
  assert.notEqual(placed.scatter.tile,tile.id);assert.equal(kit.report.dependencies[0],tile.id);
  assert.throws(()=>apply({objects:[{id:tree.id,position:[100,0,0]}]},s));
  assert.throws(()=>apply({objects:[{id:tree.id,scatter:{tile:'unknown'}}]},s));
  const free=apply({objects:[{id:tree.id,scatter:{tile:''}}]},s);
  assert(!free.objects[1].scatter.tile);
  const other=makeModelObject('terrain','tiny',{shape:2,rotation:[0,32,0],position:[-20,5,40],terrain:{length:3}});
  const clamp=bindGroundScatter(free.objects[1],[other],other.id);
  assert.deepEqual(clamp.position,[-20,0,40]);assert(clamp.scatter.spread[0]<1);
  const placedOn=apply({objects:[other,{id:tree.id,...clamp}]},free).objects[1];
  const detached=bindGroundScatter(placedOn,[other],'');
  close(detached.position[1],worldElevation(other,-20,40));
});

test('sparse edits leave unrelated terrain geometry, neighboring buffers and draped assemblies intact',()=>{
  const model=apply({objects:[{...patch,terrain:{...patch.terrain,layers:[...patch.terrain.layers,{kind:'crag',count:27}]}},
    {type:'cylinder',id:'light',along:{track:patch.id,path:'edge',count:4}}]});
  const [tile,row]=model.objects,part=buildObject(tile,null,model);
  try{
    const parent=part.group.children[0],before=parent.children.slice();
    let disposed=false;before[1].children[0].geometry.addEventListener('dispose',()=>disposed=true);
    const changed=apply({objects:[{id:tile.id,terrain:{layers:[{...tile.terrain.layers[0],seed:777},tile.terrain.layers[1]]}}]},model);
    assert.equal(partSignature(tile,model),partSignature(changed.objects[0],changed));
    assert.equal(partSignature(row,model),partSignature(row,changed));
    assert(part.update(changed.objects[0],.12,changed));
    assert.equal(parent.children[0],before[0]);assert.equal(parent.children[2],before[2]);
    assert.notEqual(parent.children[1],before[1]);assert(disposed);
    assert(!part.update(changed.objects[0],.18,changed));
    assert.deepEqual(part.landscape.layers.map(x=>x.placed),predictCover(changed.objects)[0].layers.map(x=>x.placed));
  }finally{releasePart(part);}
});

test('all cover generators share meshes, are deterministic and fit their stated upper bounds; GLB pigment stays legal',()=>{
  for(const kind of Object.keys(GROWTH))for(const detail of [1,2,3,4]){
    const layer={kind,detail,seed:45,count:3,cluster:0,slope:90};
    const tile=makeModelObject('terrain','plot',{terrain:{resolution:18,snow:true,snowLine:-5,layers:[layer]}});
    const a=buildObject(tile),b=buildObject(tile);
    try{
      assert.deepEqual(a.landscape,b.landscape);
      assert.equal(a.landscape.placed,3);
      assert(a.landscape.layers[0].triangles<=3*COVER_COST[kind][detail-1],kind+detail);
      assert(a.landscape.layers[0].triangles>0);
      const first=a.group.children[0].children[1].children[0],second=b.group.children[0].children[1].children[0];
      assert(first.isInstancedMesh&&first.count===3);
      assert.deepEqual(first.instanceMatrix.array,second.instanceMatrix.array);
      const before=first.instanceColor?.array.slice();
      const copy=bakeActor(a.group);assert(copy.children.some(m=>m.isInstancedMesh));
      assert.deepEqual(first.instanceColor?.array,before);
      for(const mesh of copy.children){
        assert(mesh instanceof Mesh);
        const {position,color,cavity}=mesh.geometry.attributes;
        assert(!cavity);assert(position.array.every(Number.isFinite));
        assert(color.array.every(x=>x>=0&&x<=1));
        if(mesh.instanceColor)assert(mesh.instanceColor.array.every(x=>x>=0&&x<=1));
      }
      assert(!new Box3().setFromObject(copy).isEmpty());
    }finally{releasePart(a);releasePart(b);}
  }
});

test('only rejected candidates release mesh reservations and undoing a mask rechecks the cap',()=>{
  const layer={kind:'crown',count:280,seed:198,detail:4,cluster:0};
  const tile=makeModelObject('terrain','c',{shape:20,terrain:{resolution:32,length:20,relief:0,
    pads:[{x:-4,width:10,length:24,feather:0}],layers:[layer]}});
  const objects=[tile];
  assert.throws(()=>landBudget(objects),/预算/);
  const predicted=predictCover(objects)[0].layers[0];
  const checked=measuredLandBudget(objects).landscape;
  assert.equal(checked.placed,predicted.placed);assert(checked.placed>64&&checked.placed<202);
  assert.equal(checked.triangles,32*32*2+COVER_COST.crown[3]*checked.placed);
  assert.equal(checked.candidateTriangles,32*32*2+62000*280);
  assert.deepEqual(sceneSummary({...blankModel(),objects}).build.landscape,checked);
  tile.terrain.pads[0].enabled=false;
  assert.throws(()=>measuredLandBudget(objects),/预算/);
  tile.terrain.pads[0].enabled=true;
  assert.deepEqual(measuredLandBudget(objects).landscape,checked);
  tile.terrain.layers[0].respect=false;
  assert.throws(()=>measuredLandBudget(objects),/预算/);
  tile.terrain.layers[0].respect=true;tile.terrain.layers[0].count=300000;
  assert.throws(()=>measuredLandBudget([tile,tile]),/投放量/);
});

test('invalid fields, excessive scatter, path segments and expanded mesh budgets fail before renderer allocation',()=>{
  for(const value of [{heights:[[0,0],[0,0,0]]},{heights:[[0,1],[null,0]]},{evil:1},{seed:3.4},
    {pads:[{x:2000}]},{layers:[{kind:'bad'}]},{layers:[{kind:'blade',minY:30,maxY:20}]},
    {paths:[patch.terrain.paths[0],patch.terrain.paths[0]]},{paths:[{points:[[0,1],[1,0]],id:'../a'}]},
    {resolution:8192},{snowColor:'bad'},{snow:'yes'}])assert.throws(()=>normalizeLand(value));
  assert.throws(()=>apply({objects:[{type:'box',id:'a',terrain:{}}]}));
  assert.throws(()=>apply({objects:[{...patch,finish:'mirror'}]}));
  assert.throws(()=>apply({objects:[{...patch,terrain:{layers:[{kind:'crown',detail:3,count:100000}]}}]}),/预算/);
  const tile=makeModelObject('terrain','x',{shape:700,terrain:{length:700,resolution:768}});
  assert.throws(()=>landBudget([tile,tile,tile]),/预算/);
  const layer={kind:'blade',count:16,slope:89,cluster:0};
  const empty=makeModelObject('terrain','t',{terrain:{resolution:24,pads:[{width:90,length:90}],layers:[layer]}});
  const prediction=predictCover([empty]);
  assert(coverWarnings(prediction)[0].includes('避让'));
  const part=buildObject(empty);
  assert.equal(part.landscape.layers[0].rejected.mask,16);
  assert.deepEqual(part.landscape.layers[0].rejected,prediction[0].layers[0].rejected);
  assert.equal(part.landscape.placed,0);releasePart(part);
  const g=terrainSampler(tile);assert.equal(g.sample(400,0),null);
});
