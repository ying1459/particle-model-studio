import assert from 'node:assert/strict';
import test from 'node:test';
import { frameBounds } from '../src/modeling/part-bounds.js';
import { gridLayout } from '../src/modeling/sun-grid.js';
import { barrierSize } from '../src/modeling/bounce-volume.js';
import { createDensity } from '../src/modeling/volume-density.js';
import { weatherKey } from '../src/modeling/cloud-shadow.js';
import { sprig,coverageMips } from '../src/modeling/leaf-sprig.js';
import { atmosphereNoise } from '../src/modeling/day-atmosphere.js';
import { isolateActorLight } from '../src/modeling/glb-actor.js';
import { releasePart } from '../src/modeling/objects.js';
import { takeParts } from '../src/core/scene-parts.js';
import { DataTexture,MeshStandardMaterial,Box3,BoxGeometry,BufferAttribute,Group,InstancedMesh,Mesh,MeshBasicMaterial,Raycaster,Vector3,DoubleSide,PerspectiveCamera } from 'three';
import { shareStaticStreams,orderImageViews } from '../src/modeling/glb-streams.js';
import { waterWindow,applyMirrorWindow,registerElevation } from '../src/modeling/lake-window.js';
import { coverBuckets,cullCoverBatch } from '../src/modeling/land-cover.js';
import { coverEnvelope,coverWindow,insideIndices } from '../src/modeling/cover-window.js';
import { solidVisibility } from '../src/modeling/solid-visibility.js';
import { BufferGeometry,Color,Matrix4,Scene } from 'three';
import { clipWater,waterCamera,waterSheets } from '../src/modeling/lake-radiance.js';
import { sampleEntrance } from '../src/modeling/entrance-pupil.js';
import { makeModelObject, blankModel, normalizeModelingRecipe,shutterSamples } from '../src/core/modeling-recipe.js';
import { applyShotPlan,compactShotPlan,sceneCatalog,sceneSummary } from '../src/core/shot-director.js';
import { validateAutomationRequest } from '../src/core/studio-automation.js';
import { courseLayout,courseSettings,courseStart,COURSE_FIELDS } from '../src/core/cladding.js';
import { contains,area } from '../src/core/profile-path.js';
import { estimatePart,regionData } from '../src/core/form-tools.js';
import { fitDaylight } from '../src/core/day-fit.js';
import { resolveAssembly,LINK_FIELD } from '../src/core/assembly-kit.js';
import { lightSignature } from '../src/core/light-cache.js';
import { captureLook,compareLook } from '../src/core/effect-transfer.js';
import { weatherLattice } from '../src/core/weathering.js';
import { terrainSampler,sampledLattice,worldElevation } from '../src/core/elevation.js';
import { sampleShot } from '../src/core/shot-curves.js';
import { measurePart } from '../src/modeling/objects.js';
import { buildSolid } from '../src/modeling/solid-tools.js';
import { partSignature } from '../src/modeling/scene-instances.js';
import { skyBasis,sunDirection,solarColor,sunVisibility } from '../src/modeling/day-field.js';
import { patternUV } from '../src/modeling/bake-surfaces.js';

const close=(a,b,d=1e-6)=>assert(Math.abs(a-b)<d,a+' != '+b);
const apply=(plan,current=blankModel())=>{
  validateAutomationRequest('scene_apply',plan);
  return applyShotPlan(current,plan,null,measurePart);
};
const slab={id:'shell',type:'extrude',profile:'M-2 -1H2V2H-2Z M-.49 -.38H.49V.61H-.49Z',
  shape:.16,bevel:.019,color:'#956642',courses:{width:.53,height:.297,chip:.42,gap:.021,seed:800},
  pbr:{pattern:'limestone',wear:.6}};
const radial={...slab,profile:'M-1.62 0 A1.62 1.62 0 1 0 1.62 0 A1.62 1.62 0 1 0 -1.62 0Z M-1 0 A1 1 0 1 0 1 0 A1 1 0 1 0 -1 0Z',
  courses:{width:.38,height:.7,bond:'radial',gap:.013,irregular:.17}};
const shape=raw=>makeModelObject(raw.type,raw.id,raw);

test('image completion order does not change a GLB, while sparse or interleaved views are preserved',()=>{
  function sample(order){
    const slots=[16,8,4,8];
    const buffers=[new ArrayBuffer(16)],bufferViews=[{byteOffset:0,byteLength:16,buffer:0}];
    const images=slots.slice(1).map(()=>({mimeType:'image/png'}));
    let byteOffset=16;
    for(const i of order){
      const data=new Uint8Array(slots[i]).fill(i===2?97:63);
      buffers.push(data.buffer);
      images[i-1].bufferView=bufferViews.length;
      bufferViews.push({buffer:0,byteOffset,byteLength:data.length});byteOffset+=data.length;
    }
    return {buffers,byteOffset,json:{images,bufferViews,accessors:[{bufferView:0}]}};
  }
  const A=sample([1,2,3]),B=sample([2,3,1]),count={};
  orderImageViews(A,count);orderImageViews(B,{});
  assert.deepEqual(A,B);assert.equal(A.byteOffset,28);
  assert.equal(A.json.images[0].bufferView,A.json.images[2].bufferView);
  assert.deepEqual(count,{images:3,sharedImages:1,reusedImageBytes:8});
  const sparse=sample([3,1,2]);sparse.json.accessors[0].sparse={};
  const original=structuredClone(sparse);orderImageViews(sparse,{});assert.deepEqual(sparse,original);
});

test('a course is clipped to positive contours, including a void wholly inside a single block',()=>{
  for(const raw of [slab,radial,{...slab,courses:{width:7,height:5,chip:0,gap:0,irregular:0}},
    {...slab,courses:{...slab.courses,bond:'radial',centerX:1.62,centerY:-.76}},
    {...slab,profile:'M0 0H4V3H3V1H1V3H0Z',courses:{width:5,height:1.41,chip:0,gap:0,irregular:0}}]){
    const o=shape(raw),regions=regionData(o);
    const plan=courseLayout(o,regions);
    assert(plan.cells.length>0);
    if(raw.courses.width===7){assert.equal(plan.cells.length,1);assert.equal(plan.cells[0].holes.length,1);}
    if(raw.courses.width===5)assert(plan.cells.length>=5);
    for(const cell of plan.cells){
      assert(area(cell.outer)>0);
      for(const hole of cell.holes)assert(area(hole)<0);
    }
    const geo=buildSolid(o);
    try{
      const {normal,position:p,color,uv}=geo.attributes;
      assert(p.count/3<=estimatePart(o));
      assert.equal(geo.userData.courseCount,plan.cells.length);
      assert.equal(normal.count,p.count);assert.equal(uv.count,p.count);
      assert([...color.array].every(x=>x>=0&&x<=1));
      for(let k=0;k<p.count;k+=3){
        assert(Number.isFinite(normal.getX(k)));
        const z=(p.getZ(k)+p.getZ(k+1)+p.getZ(k+2))/3;
        if(z<=o.shape*.5+.0000001||normal.getZ(k)<.9)continue;
        const point=[(p.getX(k)+p.getX(k+1)+p.getX(k+2))/3,(p.getY(k)+p.getY(k+1)+p.getY(k+2))/3];
        assert(regions.some(r=>contains(r.outer,point)&&!r.holes.some(h=>contains(h,point))),point.join(','));
      }
      if(raw===slab||raw===radial){
        const m=new Mesh(geo,new MeshBasicMaterial({side:DoubleSide}));
        const ray=x=>new Raycaster(new Vector3(x,0,3),new Vector3(0,0,-1)).intersectObject(m);
        assert.equal(ray(0).length,0);assert(ray(1.3).length>0);m.material.dispose();
      }
    }finally{geo.dispose();}
  }
});

test('cladding, affine rake and new PBR parameters persist; offsets move geometry and retain intrinsic pigments',()=>{
  const m=apply({blank:true,objects:[slab],dayFit:{subject:'shell'}});
  const part=m.objects[0],g=buildSolid(part);
  const second=apply({objects:[{id:slab.id,rake:-.347,courses:{seed:29},pbr:{pattern:'slate'}}]},m);
  const other=second.objects[0];
  assert.equal(other.courses.gap,.021);assert.equal(other.courses.seed,29);
  assert.notEqual(partSignature(part,m),partSignature(other,second));
  assert.equal(part.courses.seed,800);
  assert.equal(other.pbr.pattern,'slate');
  assert.deepEqual(apply(compactShotPlan(second)).objects,second.objects);
  const skew=buildSolid({...part,rake:-.347});
  const baked=patternUV(g,{p:part.pbr,data:{uPivot:{value:new Vector3()}}},new Vector3(1,1,1));
  try{
    assert.deepEqual(g.attributes.color.array,skew.attributes.color.array);
    assert.deepEqual(baked.attributes.color.array,g.attributes.color.array);
    const p=g.attributes.position,t=skew.attributes.position;
    for(let k=0;k<p.count;k+=137)close(t.getZ(k),p.getZ(k)-.347*p.getY(k));
    assert(baked.attributes.uv.array.every(Number.isFinite));
  }finally{g.dispose();skew.dispose();baked.dispose();}
  const bare=apply({objects:[{id:'shell',courses:{enabled:false},pbr:{pattern:'heartwood'}}]},second);
  assert(!bare.objects[0].courses);
  assert.equal(bare.objects[0].pbr.pattern,'heartwood');
  for(const key of Object.keys(COURSE_FIELDS))assert(LINK_FIELD.test('courses.'+key));
  assert.equal(courseStart(regionData(part)).width,.54);
});

test('course and slope linkage is numeric, reusable and bounded before geometry allocation',()=>{
  const m=apply({blank:true,components:[{id:'piece',parts:[slab],controls:[
    {key:'span',min:.32,max:1.5,value:.62,targets:[{part:'shell',field:'courses.width'},{part:'shell',field:'rake',factor:-.5}]}]}],
    objects:[{id:'a',type:'assembly',source:'piece'},{id:'b',type:'assembly',source:'piece',params:[{key:'span',value:1.28}]}]});
  const resolve=o=>resolveAssembly(m.components[0],o,makeModelObject)[0];
  close(resolve(m.objects[0]).courses.width,.62);close(resolve(m.objects[1]).rake,-.64);
  assert.throws(()=>apply({objects:[{type:'box',id:'fake',courses:{width:1}}]}),/courses/);
  assert.throws(()=>apply({objects:[{...slab,courses:{width:.02,height:.025,gap:.001}}]}),/预算/);
  assert.throws(()=>apply({objects:[{...slab,courses:{bond:'radial',centerX:500,centerY:500,width:.03,gap:0}}]}),/预算/);
  assert.throws(()=>courseSettings({width:.02,gap:.03}),/缝宽/);
  assert.throws(()=>courseSettings({bond:'none'}),/排布/);
  assert.throws(()=>courseSettings({loss:NaN}),/缺损/);
  assert(!LINK_FIELD.test('courses.__proto__'));assert(!LINK_FIELD.test('courses.jointColor'));
});

test('GLB stream interning preserves exact attribute bytes, independent UV, live geometry and per-node instance matrices',()=>{
  const source=new BoxGeometry(1,2,3,2,3,4),other=source.clone(),material=new MeshBasicMaterial();
  const changed=other.getAttribute('uv'),offset=other.getAttribute('position');
  changed.setX(0,changed.getX(0)+.025);
  other.setAttribute('paint',new BufferAttribute(new Float32Array(offset.array),3));
  const negativeZero=source.clone();
  const normal=negativeZero.attributes.normal;
  const i=normal.array.findIndex(x=>x===0);
  normal.array[i]=Object.is(normal.array[i],-0)?0:-0;
  const a=new Mesh(source,material),b=new Mesh(other,material),c=new InstancedMesh(negativeZero,material,2);
  const transforms=c.instanceMatrix,originalUV=changed.array.slice();
  const group=new Group();group.add(a,b,c);
  const result=shareStaticStreams(group);
  assert(result.shared>1&&result.reusedBytes>0);
  assert.equal(b.geometry.attributes.position,a.geometry.attributes.position);
  assert.notEqual(b.geometry.attributes.paint,a.geometry.attributes.position);
  assert.equal(a.geometry.index,b.geometry.index);
  assert.equal(b.geometry.attributes.uv,changed);
  assert.deepEqual(changed.array,originalUV);
  assert.deepEqual(b.geometry.groups,other.groups);
  assert.equal(other.getAttribute('position'),offset);
  assert.notEqual(offset,a.geometry.attributes.position);
  assert.notEqual(c.geometry.attributes.normal,a.geometry.attributes.normal);
  assert.equal(c.instanceMatrix,transforms);
  assert.equal(c.geometry.attributes.position,a.geometry.attributes.position);
  c.dispose();material.dispose();source.dispose();other.dispose();negativeZero.dispose();
});

test('frustum partition keeps every transform paired with its exact colour, without mutating the source',()=>{
  const poses=new Float32Array(16*1024),colors=new Float32Array(3*1024);
  for(let k=0;k<1024;k++){poses[16*k+12]=k%32;poses[16*k+14]=Math.floor(k/32);colors[3*k]=k;}
  const before=poses.slice();
  const groups=coverBuckets(poses,colors,650);
  assert(groups.length>1);
  const ids=new Set();
  for(const group of groups){
    for(let i=0;i<group.poses.length/16;i++){
      const id=group.poses[16*i+12]+32*group.poses[16*i+14];
      assert.equal(group.colors[3*i],id);ids.add(id);
    }
  }
  assert.equal(ids.size,1024);assert.deepEqual(poses,before);
});

test('sediment transport is repeatable, conservative, stable on a plane and pins seams',()=>{
  const nx=47,nz=22,grid=new Float64Array((nx+1)*(nz+1));
  for(let i=0;i<grid.length;i++)grid[i]=3.731*Math.sin(.15*i)+1.72*Math.cos(1.83*i);
  const run=(seed=42,erosion=.92,g=grid)=>weatherLattice(g.slice(),nx,nz,.26,.38,{erosion,talus:39,seed});
  const weather=run();
  assert.deepEqual(weather,run());assert.notDeepEqual(weather,run(43));assert.deepEqual(grid,run(42,0));
  const flat=grid.slice().fill(1.4345);
  assert.deepEqual(flat,run(42,1,flat));
  const total=g=>g.reduce((a,b)=>a+b,0);
  close(total(weather),total(grid),1e-8);
  for(let i=0;i<weather.length;i++){
    const x=i%(nx+1),z=Math.floor(i/(nx+1));
    assert(Number.isFinite(weather[i]));
    if(!x||!z||x===nx||z===nz)assert.equal(weather[i],grid[i]);
  }
});

test('weathering is upstream of platforms and ground placement; survey and display sample one lattice',()=>{
  const ground={id:'g',type:'terrain',shape:19,position:[0,2,0],terrain:{length:12,resolution:53,erosion:.85,talus:41,dip:28,strata:.42,snowDrift:.6,
    relief:1.4,seed:125,pads:[{x:0,z:0,height:1.4,width:4,length:6}]}};
  const m=apply({blank:true,objects:[ground,{type:'box',id:'p',position:[-5,0,2]}],place:[{id:'p',side:'terrain',reference:'g'}]});
  const [g,p]=m.objects,field=terrainSampler(g),values=sampledLattice(field);
  close(worldElevation(g,0,0),3.4);
  close(field.sample(-5,2,values),p.position[1]-2,2e-6);
  assert.deepEqual(sampledLattice(terrainSampler(g)),values);
  const other=apply({objects:[{id:'g',terrain:{seed:500}}]},m);
  assert.notDeepEqual(sampledLattice(terrainSampler(other.objects[0])),values);
  assert.deepEqual(normalizeModelingRecipe(m).objects,m.objects);
});

test('off-axis pupil rays agree at the focus plane; sampling is balanced and never wraps time',()=>{
  const base={pipeline:'physical',quality:'cinema',shutterAngle:243,pupilMM:63,focusDistance:14.5};
  for(const count of [4,5,6,9,12,16,29,32]){
    const doc=apply({blank:true,set:{...base,filmSamples:count}});
    assert.equal(sceneSummary(doc).warnings.some(s=>s.includes('入瞳')),false);
    const band=shutterSamples(doc,1);
    assert.equal(band.length,count);
    for(const key of ['x','y','dx','dy'])close(band.reduce((n,p)=>n+p[key],0),0);
    assert.equal(new Set(band.map(k=>k.x+','+k.y)).size,count);
    assert(band.every(s=>Math.hypot(s.dx,s.dy)<=doc.pupilMM*.0005+1e-12));
    assert(band.every(s=>Math.abs(s.time-1)<.5/doc.fps));
    assert(shutterSamples({...doc,shutterAngle:0},1.6).every(p=>p.time===1.6));
    assert(shutterSamples(doc,0).every(p=>p.time>=0));
    for(const offset of band){
      const c=new PerspectiveCamera(36,1.62,.02,120);
      c.position.set(3,2,11);c.lookAt(-2,1.7,-1);c.updateMatrixWorld();
      const near=c.localToWorld(new Vector3(.87,.82,-.57));
      const focus=c.localToWorld(new Vector3(1.9,.73,-doc.focusDistance));
      const pa=focus.clone().project(c),pb=near.clone().project(c);
      sampleEntrance(c,offset,doc.focusDistance);
      c.updateMatrixWorld();
      close(pa.distanceTo(focus.clone().project(c)),0);
      const reconstructed=pa.clone().unproject(c);
      close(reconstructed.distanceTo(focus),0);
      if(offset.dx)assert(pb.distanceTo(near.project(c))>.0001);
    }
  }
  assert.throws(()=>apply({set:{...base,filmSamples:65}}),/filmSamples/);
  assert.throws(()=>apply({set:{...base,pupilMM:-1}}),/pupilMM/);
});

test('cinema integration keeps a balanced gate, exact exposure strata and an independent circular pupil at every count',()=>{
  for(let n=4;n<=32;n++){
    const doc=apply({blank:true,set:{pipeline:'physical',quality:'cinema',pupilMM:100,shutterAngle:180,filmSamples:n,sensorAA:1,videoDetail:true}});
    const band=shutterSamples(doc,2),neutral=shutterSamples({...doc,sensorAA:0},2);
    assert.deepEqual(band,shutterSamples(doc,2));
    for(const key of ['x','y','dx','dy'])close(band.reduce((total,s)=>total+s[key],0),0);
    for(let i=0;i<n;i++){
      const a=band[i],b=neutral[i];
      close(a.time,2+((i+.5)/n-.5)*.5/doc.fps);
      close(a.dx,b.dx);close(a.dy,b.dy);
      assert(Math.abs(a.x)<1.225&&Math.abs(a.y)<1.225);
      assert(a.phase>=0&&a.phase<1);
      if(n>4){
        const p=band.filter(s=>Math.hypot(s.dx,s.dy)<1e-10);
        assert.equal(p.length,n%2);
      }
    }
    if(n>4)for(const k of ['x','y'])assert.equal(new Set(neutral.map(s=>Math.floor((s[k]+.5)*n))).size,n);
    assert.equal(doc.videoDetail,true);
  }
  assert.throws(()=>apply({set:{sensorAA:1.2}}));
  assert.throws(()=>apply({set:{videoDetail:3}}));
  assert.equal(blankModel().videoDetail,false);
});

test('a full landscape frames every corner and the saved orbit preserves coordinates beyond the shot gate',()=>{
  const box=new Box3(new Vector3(-240,-3,-450),new Vector3(209,215,114));
  for(const aspect of [.65,1,2.3]){
    const eye=new Vector3(1,.27,3),target=new Vector3();
    const pose=frameBounds(box,eye,target,42,aspect);
    const camera=new PerspectiveCamera(42,aspect,.1,4000);
    camera.position.fromArray(pose.position);camera.lookAt(...pose.target);camera.updateMatrixWorld();
    assert(camera.position.distanceTo(new Vector3(...pose.target))>220);
    assert.deepEqual(normalizeModelingRecipe({...blankModel(),orbit:pose}).orbit,pose);
    for(let i=0;i<8;i++){
      const q=new Vector3(i&1?box.min.x:box.max.x,i&2?box.min.y:box.max.y,i&4?box.min.z:box.max.z).project(camera);
      assert(Math.max(Math.abs(q.x),Math.abs(q.y))<.9&&q.z<1&&q.z>0);
    }
  }
});

test('a mirror window skips dry terrain but includes channels and keeps cropped pixels on the original sensor',()=>{
  const camera=new PerspectiveCamera(38,16/9,.1,150);
  camera.position.set(0,9,3);
  camera.lookAt(0,.2,0);camera.updateMatrixWorld(true);
  const mesh=new Mesh(new BoxGeometry(),new MeshStandardMaterial());
  const w=960,h=540;
  const grid=new Float32Array(65*65);
  const window=()=>{
    registerElevation(mesh,grid,64,64,35,35);
    return waterWindow(camera,0,[mesh],.2,w,h);
  };
  grid.fill(3);assert.equal(window(),null);
  grid.fill(-1);assert.deepEqual(window(),{x:0,y:0,width:w,height:h});
  grid.fill(3);
  for(let j=0;j<=64;j++)for(let i=24;i<=27;i++)grid[j*65+i]=-2;
  const inset=window();
  assert(inset&&inset.width<w*.74);
  assert(inset.x<w*.71&&inset.x+inset.width>w*.61);
  mesh.material.transparent=true;assert.equal(window().width,w);mesh.material.transparent=false;
  const target=new Vector3(-3,.2,.7),before=target.clone().project(camera);
  applyMirrorWindow(camera,inset,w,h);
  const cropped=target.clone().project(camera);
  close((before.x+1)*w/2,inset.x+(cropped.x+1)*inset.width/2);
  close((before.y+1)*h/2,inset.y+(cropped.y+1)*inset.height/2);
  close(cropped.z,before.z);
  close(cropped.unproject(camera).distanceTo(target),0);
  mesh.geometry.dispose();mesh.material.dispose();
});

test('a far sheet still reflects when only grazing rays hit water; view offsets and roll match reflected world points',()=>{
  const lens=new PerspectiveCamera(12,1.6,.08,220);
  lens.position.set(-3.7,80.64,5.8);
  lens.lookAt(-4,80,0);lens.rotateZ(.34);
  lens.setViewOffset(3200,2000,46.3,17.1,3200,2000);lens.updateMatrixWorld();
  assert(waterWindow(lens,.3,[],.17,380,236));
  const mirror=new PerspectiveCamera(),pose=lens.matrixWorld.clone(),gate=lens.projectionMatrix.clone();
  waterCamera(mirror,lens,.3);
  assert(pose.equals(lens.matrixWorld));assert(gate.equals(lens.projectionMatrix));
  assert.equal(clipWater(mirror,.3),false); // nothing but distant sky can reflect in this frustum
  lens.far=1200;lens.updateProjectionMatrix();
  waterCamera(mirror,lens,.3);
  assert(clipWater(mirror,.3));
  for(const v of [[-11,3,-96],[24,40,-144],[-7,.3,-187]]){
    const p=new Vector3(...v).project(mirror);
    const q=new Vector3(v[0],.6-v[1],v[2]).project(lens);
    close(p.x,-q.x);close(p.y,q.y);
  }
  const g=waterSheets();
  assert.equal(g.index.count,12);
  const a=g.attributes.position;
  for(let i=0;i<4;i++){
    close(a.getX(i),a.getX(4+i));close(a.getY(i),a.getY(4+i));
    close(a.getZ(i),0);close(a.getZ(i+4),1);
  }
  g.dispose();
});

test('a batch outside a mirror can still appear on screen and cast shadows into the camera',()=>{
  const mesh=new InstancedMesh(new BoxGeometry(27,1,1),new MeshBasicMaterial(),5);
  mesh.position.set(0,0,-6);mesh.updateMatrixWorld(true);
  mesh.computeBoundingBox();cullCoverBatch(mesh,.08);
  const camera=new PerspectiveCamera(20,1.5,.05,200);
  camera.updateMatrixWorld(true);
  const light=camera.clone();light.position.set(0,15,0);light.updateMatrixWorld(true);
  mesh.onBeforeRender(null,null,light);assert.equal(mesh.count,0);
  mesh.onAfterRender();assert.equal(mesh.count,5);
  mesh.onBeforeShadow(null,null,light,camera);assert.equal(mesh.count,5);
  mesh.onAfterShadow();
  mesh.onBeforeShadow(null,null,camera,light);assert.equal(mesh.count,0);
  mesh.onAfterShadow();assert.equal(mesh.count,5);
  light.lookAt(0,0,-6);light.updateMatrixWorld(true);
  mesh.onBeforeRender(null,null,light);assert.equal(mesh.count,5);
  mesh.onAfterRender();mesh.dispose();mesh.geometry.dispose();mesh.material.dispose();
});

test('fixed-camera lists preserve visible instance order and tint, displacement margins and the source buffers',()=>{
  const camera=new PerspectiveCamera(90,1,.1,50),matrix=new Matrix4();
  camera.updateMatrixWorld(true);
  const clip=new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
  const mesh=new InstancedMesh(new BoxGeometry(.2,2,.2),new MeshBasicMaterial(),5);
  for(const [i,x] of [-9,1,-15,5.35,0].entries()){
    mesh.setMatrixAt(i,matrix.makeTranslation(x,0,-5));
    mesh.setColorAt(i,new Color(i/5,0,0));
  }
  mesh.updateMatrixWorld(true);mesh.computeBoundingBox();
  coverEnvelope(mesh,0);
  assert.deepEqual(insideIndices(mesh,clip),[1,4]);
  coverEnvelope(mesh,.15); // tips reach back into the frame
  assert.deepEqual(insideIndices(mesh,clip),[1,3,4]);
  const marker={geometry:new BufferGeometry()};
  const panel=coverWindow(marker),poses=mesh.instanceMatrix,tints=mesh.instanceColor;
  panel.begin(camera);panel.apply(mesh);panel.end();
  panel.begin(camera);panel.apply(mesh);
  assert.equal(mesh.count,5,'not yet uploaded');
  panel.end();
  for(const a of Object.values(marker.geometry.attributes))a.onUploadCallback();
  panel.begin(camera);panel.apply(mesh);
  assert.equal(mesh.count,3);
  assert.equal(mesh.instanceMatrix.array[12],1);
  assert.equal(mesh.instanceColor.array[3],tints.array[9]);
  panel.end();
  assert.equal(mesh.count,5);assert.equal(mesh.instanceMatrix,poses);assert.equal(mesh.instanceColor,tints);
  camera.position.x=20;camera.updateMatrixWorld(true);
  panel.begin(camera);panel.apply(mesh);assert.equal(mesh.count,5);panel.end();
  panel.dispose();mesh.dispose();mesh.geometry.dispose();mesh.material.dispose();
});

test('instanced depth is read-only only for fully covered draws and restored even on failure',()=>{
  const scene=new Scene(),camera=new PerspectiveCamera(),geo=new BoxGeometry(1,1,1);
  const cover=new InstancedMesh(geo,new MeshStandardMaterial(),2);
  cover.userData.groundCover=true;
  const land=new Mesh(geo,new MeshStandardMaterial());land.userData.landMaterial=true;
  const shared=new Mesh(geo,cover.material);
  const skipped=new InstancedMesh(geo,new MeshStandardMaterial({alphaToCoverage:true}),2);
  skipped.userData.groundCover=true;
  const entry=object=>({object,material:object.material,geometry:geo});
  const list={opaque:[cover,land,skipped].map(entry),transmissive:[]};
  const target={},seen=[],pass=solidVisibility(scene);
  const marker=scene.children[0].children[0];
  const renderer={
    getRenderTarget:()=>target,renderLists:{get:()=>list},info:{render:{triangles:0}},
    renderBufferDirect:(_cam,_scene,_geo,depth,object)=>{
      assert.equal(depth.colorWrite,false);assert.equal(depth.depthWrite,true);
      seen.push([object.id,depth.polygonOffset]);renderer.info.render.triangles++;
    }
  };
  const run=()=>{
    seen.length=0;pass.begin(camera,target,true);marker.onBeforeRender(renderer,scene,camera);
  };
  run();
  assert.deepEqual(seen,[[cover.id,false],[land.id,true]]);
  assert.equal(cover.material.depthWrite,false);assert.equal(land.material.depthWrite,true);
  assert.equal(skipped.material.depthWrite,true);
  assert.equal(pass.end(),2);assert.equal(cover.material.depthWrite,true);
  list.opaque.push(entry(shared));
  run();assert.equal(cover.material.depthWrite,true);pass.end();
  list.opaque.pop();
  list.transmissive.push(entry(land));run();assert.equal(seen.length,0);pass.end();
  list.transmissive.length=0;
  land.onBeforeRender=()=>{throw Error('cancelled draw');};
  assert.throws(()=>{try{run();}finally{pass.end();}},/cancelled draw/);
  assert.equal(cover.material.depthWrite,true);assert.equal(land.material.depthWrite,true);
  pass.dispose();geo.dispose();cover.dispose();skipped.dispose();
  for(const m of [cover,land,skipped])m.material.dispose();
});

test('an oblique mirror rejects submerged triangles without breaking the lens shift or above-water projection',()=>{
  const camera=new PerspectiveCamera(43,1.85,.05,800);
  camera.position.set(0,-1.4,5.2);camera.lookAt(.4,1,0);camera.updateMatrixWorld();
  sampleEntrance(camera,{dx:.022,dy:.008},6.23);camera.updateMatrixWorld();
  const point=new Vector3(.12,1.4,-1.2),ref=point.clone().project(camera);
  assert(clipWater(camera,.5));
  const cut=point.clone().project(camera);
  close(cut.x,ref.x);close(cut.y,ref.y);
  assert(cut.z>-1&&cut.z<1);
  assert(new Vector3(.12,.1,-1.2).project(camera).z<-1);
  close(cut.unproject(camera).distanceTo(point),0);
});

test('one-shot fit uses world bounds or lens, never changes time, content or framing',()=>{
  const base=apply({blank:true,set:{width:1200,height:600},objects:[{type:'box',id:'b',position:[3,2,0],anchor:'center',scale:[2,4,6]}],
    camera:{keys:[{time:0,position:[0,0,10],target:[0,0,0],fov:40}]}});
  const frame=apply({dayFit:{margin:1}},base),item=apply({dayFit:{subject:'b',margin:1.1}},base);
  assert.equal(frame.pipeline,'physical');assert.equal(item.daylight,1);
  close(frame.skySpan,20*Math.tan(Math.PI/9)*Math.sqrt(5),.001);
  close(item.skySpan,1.1*Math.hypot(2,4,6),.001);
  assert.deepEqual(item.probe,[3,2,0]);assert.equal(base.daylight,0);
  assert.deepEqual(frame.objects,item.objects);assert.deepEqual(item.camera,base.camera);
  assert.deepEqual(item.objects,base.objects);assert(item.farSpan>item.skySpan);
  assert.equal(sceneSummary(item).daylight.directions,item.skySamples);
  assert(!sceneSummary(base).daylight);
  assert.throws(()=>apply({dayFit:{subject:'missing'}},item),/适配主体/);
  assert.throws(()=>apply({set:{skySpan:21},dayFit:{}},base),/冲突/);
  assert.throws(()=>fitDaylight(base,{margin:.9}),/边距/);
  assert.throws(()=>fitDaylight(base,{subject:'b'},()=>({min:[0,0,0],max:[876,900,90]})),/800/);
});

test('cutout mips keep negative space, straight colour and deterministic needles down to small clusters',()=>{
  for(const needles of [true,false]){
    const cut=needles?.315:.434;
    const a=sprig(17,needles,cut),b=sprig(17,needles,cut);
    assert.deepEqual(a.image.data,b.image.data);
    assert.equal(a.image,a.mipmaps[0]);
    assert(!a.generateMipmaps);
    assert.equal(a.mipmaps.length,9);
    for(const level of a.mipmaps.slice(0,6)){
      let n=0;
      for(let k=3;k<level.data.length;k+=4)if(level.data[k]>=Math.round(255*cut))n++;
      const coverage=n/(level.width*level.height);
      assert(coverage>.17&&coverage<.42,coverage);
    }
    a.dispose();b.dispose();
  }
  const bytes=new Uint8Array(8*4*4);
  for(let i=0;i<bytes.length;i+=8){bytes[i]=220;bytes[i+3]=255;}
  const tex=coverageMips(new DataTexture(bytes,4,8),.4);
  assert.equal(tex.mipmaps.at(-1).data[0],220);
  tex.dispose();
});

test('sun and camera media share a world-space density and only moving carriers change a projection key',()=>{
  const a=atmosphereNoise(),b=atmosphereNoise();
  assert.deepEqual(a.image.data,b.image.data);assert(a.image.data.some((x,i)=>i%4===3&&x>166));
  a.dispose();b.dispose();
  const doc=apply({blank:true,objects:[slab],set:{pipeline:'physical',daylight:1,cloudCast:.86,mistCast:.75,
    cloudDetail:.935,wind:.2,clouds:.8},world:{sky:'weather'},
    volumes:[{id:'a',position:[0,3,1],extent:[2,4,5],rotation:[0,90,0],speed:1,billow:.4,wisps:.8}]});
  const carrier=createDensity();carrier.update(doc,1);
  const U=carrier.uniforms;
  assert.equal(U.uCount.value,1);assert.equal(U.uClock.value,1);
  close(new Vector3(0,3,1).applyMatrix4(U.uVolumes.value[0]).length(),0);
  close(new Vector3(0,3,2).applyMatrix4(U.uVolumes.value[0]).length(),1);
  close(U.uFogColor.value[0].w,.8);
  const key=(sky,local,t,u)=>weatherKey(doc,doc.world,sky,local,t,u);
  assert.notEqual(key(true,true,0,1),key(true,true,1,1));
  assert.notEqual(key(false,true,0,1),key(false,true,0,2));
  assert.equal(key(false,true,0,1),key(false,true,2,1));
  assert.equal(key(true,false,0,1),key(true,false,0,2));
  assert.equal(sceneSummary(doc).warnings.length,0);
  assert.equal(sceneSummary(apply({removeVolumes:['a']},doc)).warnings.length,1);
  carrier.dispose();
});

test('hierarchical return-path occupancy fits the unused atlas colour row, even on smaller WebGL contexts',()=>{
  for(const edge of [256,330,409,512,585,704]){
    const n=barrierSize(edge);
    assert(n>0&&n%64===0);assert(16*n<=edge*6);assert(n*n/64<=edge);
    const scratchHeight=n*n/64+5*n/16;
    assert(scratchHeight<=edge*7);
    for(const z of [0,1,3,4,63,64,n-1].filter(z=>z<n)){
      const atX=n-1+(z>>2&15)*n,atY=n-1+(z>>6)*n;
      assert(atX<6*edge&&atY<edge);
      assert.equal((Math.floor(atX/n)+16*Math.floor(atY/n))*4+z%4,z);
    }
  }
  for(let edge=292;edge<=704;edge++){
    const {n,x,y,width,height}=gridLayout(edge);
    assert.equal(x,barrierSize(edge)*16);
    assert.equal(y,edge*3);assert(x+width<=6*edge);assert(y+height<=4*edge);
    assert(width*height>=3*n**3);assert(n%8===0);
  }
  assert.equal(gridLayout(704).n,64);
  assert.equal(barrierSize(704),192);
  assert.equal(barrierSize(110),0);
  assert.throws(()=>apply({set:{bounceOcclusion:-1}}));
  assert.throws(()=>apply({set:{bounceCache:3}}));
  assert.throws(()=>apply({set:{bounceCache:1.1}}));
});

test('a transport layer carries daylight and mist, never props, camera, artistic lamps or probe bounds',()=>{
  const donor=apply({blank:true,set:{daylight:1,pipeline:'physical',cloudDetail:.813,skyBend:.56,bounceOcclusion:.712,bounceCache:2,
    mistCast:.88,airForward:.32,skySpan:29,lightAngle:-53,probe:[.41,4,4]},objects:[slab],world:{sky:'weather'}});
  const dest=apply({blank:true,set:{lightAngle:12,skySpan:42,probe:[8,7,6]}});
  const {scene}=takeParts(dest,donor,{layers:['transport']});
  assert.equal(scene.objects.length,0);assert.equal(scene.pipeline,'physical');
  assert.equal(scene.airForward,.32);assert.equal(scene.skyBend,.56);assert.equal(scene.bounceOcclusion,.712);assert.equal(scene.bounceCache,2);assert.equal(scene.mistCast,.88);
  assert.equal(scene.skySpan,42);assert.equal(scene.lightAngle,12);assert.deepEqual(scene.probe,[8,7,6]);
  assert.deepEqual(scene.camera,dest.camera);
  assert.notEqual(scene.cloudDetail,.813);
  assert.equal(takeParts(dest,donor,{layers:['sky']}).scene.cloudDetail,.813);
});

test('fixture temperature is optional, respects bounds and never discards a hand-picked lamp colour',()=>{
  const fixture={id:'rim',kind:'point',color:'#7799bb',kelvin:2800};
  const original=apply({blank:true,fixtures:[fixture]});
  assert.equal(original.fixtures[0].kelvin,2800);
  assert.equal(original.fixtures[0].color,fixture.color);
  const restored=apply({fixtures:[{id:'rim',kelvin:0}]},original);
  assert.equal(restored.fixtures[0].color,fixture.color);
  assert.equal(restored.fixtures[0].kelvin,undefined);
  assert.throws(()=>apply({fixtures:[{...fixture,kelvin:1499}]}));
  assert.throws(()=>apply({fixtures:[{...fixture,kelvin:12001}]}));
  assert(solarColor(1500).b<solarColor(5900).b);
  assert(solarColor(12000).r<solarColor(5900).r);
});

test('daylight attachment never mutates or disposes shared imported mesh materials',()=>{
  const geo=new BoxGeometry(),mat=new MeshStandardMaterial(),basic=new MeshBasicMaterial();
  const create=()=>{const group=new Group();
    group.add(new Mesh(geo,[mat,mat,basic]),new Mesh(geo,mat));
    const part={group,asset:{}};
    isolateActorLight(part);isolateActorLight(part);return part;
  };
  const a=create(),b=create();
  assert.notEqual(a.lightingMaterials[0],b.lightingMaterials[0]);
  assert.equal(a.lightingMaterials.length,1);assert.notEqual(a.lightingMaterials[0],mat);
  assert.equal(a.group.children[0].material[1],a.group.children[1].material);
  assert.equal(a.group.children[0].material[2],basic);
  let originals=0,local=0;
  mat.addEventListener('dispose',()=>originals++);
  a.lightingMaterials[0].addEventListener('dispose',()=>local++);
  releasePart(a);releasePart(b);
  assert.equal(originals,0);assert.equal(local,1);
  mat.dispose();basic.dispose();geo.dispose();
});

test('solar axes, daylight curves, cache identity and look transfer distinguish transport from spatial settings',()=>{
  const params={blank:true,set:{daylight:1,pipeline:'physical',sunTilt:41,lightAngle:90,skySamples:24,skySpan:62,farSpan:700,airDensity:.0046,cloudShade:.7},
    curves:{airLight:[{time:0,value:.65},{time:2,value:1.35}],sunTemperature:[{time:0,value:4200},{time:2,value:5900}]}};
  const m=apply(params);
  const direction=sunDirection(m);
  close(direction.length(),1);close(direction.z,0);close(direction.y,Math.sin(41*Math.PI/180));
  assert.equal(sunVisibility(-1),0);assert.equal(sunVisibility(1),1);
  assert(solarColor(3000).b<solarColor(6200).b);
  for(let j=0;j<m.skySamples;j++){
    const v=skyBasis(j,m.skySamples);
    close(v.length(),1);assert(v.y>0&&v.y<1);
  }
  const at=sampleShot(m,1).model;
  close(at.sunTemperature,5050);close(at.airLight,1);
  assert.notEqual(lightSignature(at),lightSignature(m));
  const plain=blankModel();
  assert.equal(lightSignature(plain),lightSignature({...plain,skySpan:81}));
  const look=captureLook({kind:'model',model:m});
  assert.equal(look.values.daylight,1);assert(!('skySpan' in look.values));assert(!('skySamples' in look.values));
  const result=compareLook({kind:'model',model:plain},look,['day','light']);
  assert.equal(result.plan.set.pipeline,'physical');assert.equal(result.plan.set.daylight,1);
  assert.equal(sceneCatalog().terrain.kinds.reed,'分枝穗');
  assert.equal(sceneCatalog().settings.skySamples.max??sceneCatalog().settings.skySamples[2],24);
});
