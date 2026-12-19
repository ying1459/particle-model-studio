import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {applyShotPlan,compactShotPlan} from '../src/core/shot-director.js';
import {validateAutomationRequest} from '../src/core/studio-automation.js';
import {poseStroke,normalizePoseKeys,poseOffsets,POSE_LIMIT} from '../src/core/pose-keys.js';
import {blankModel} from '../src/core/modeling-recipe.js';
import {landCover,growCover,COVER_COST,LEAF_FORMS} from '../src/core/landform.js';
import {terrainSampler,sampledLattice,coverSamples} from '../src/core/elevation.js';
import {meadowField} from '../src/modeling/ground-surface.js';
import {botanicalTree} from '../src/modeling/botanical-tree.js';
import {coverWindow,coverEnvelope,insideIndices,shadowReceivers,movingGuard,withinGuard} from '../src/modeling/cover-window.js';
import {reflectionCrop} from '../src/modeling/water-proof.js';
import {tileMask} from '../src/modeling/receiver-field.js';
import {visitSupport} from '../src/modeling/skin-support.js';
import {bindInfluences} from '../src/modeling/extra-influences.js';
import {partBounds} from '../src/modeling/part-bounds.js';
import {poseInputs} from '../src/modeling/rig-ground.js';

function apply(model,plan){
  validateAutomationRequest('scene_apply',plan);
  return applyShotPlan(model,plan);
}
test('opt-in botanical replacement preserves each root, zone and source document; typed patches work in both directions',()=>{
  const layer={kind:'crown',name:'A',detail:2,count:260,seed:79,size:4.2,wind:.6,
    zones:[{x:3,width:6,z:2,length:4,share:40,scale:.76}]};
  const model=apply(blankModel(),{blank:true,objects:[{type:'terrain',id:'hill',shape:14,terrain:{
    seed:97,length:14,resolution:28,layers:[layer,{name:'B',kind:'blade',count:720},{name:'C',kind:'spire',count:100}]}}]});
  const tile=model.objects[0],old=tile.terrain.layers;
  const sampler=terrainSampler(tile),grid=sampledLattice(sampler);
  const points=l=>{
    const out=[];
    coverSamples(tile,l,sampler,grid,(i,x,y,z,h,w,n)=>out.push([i,x,y,z,h,w,...n]));
    return out;
  };
  const natural=old.map(growCover);
  assert.deepEqual(natural.map(x=>x.kind),['deciduous','meadow','evergreen']);
  assert.deepEqual(old.map(x=>x.kind),['crown','blade','spire']);
  assert(natural.every(l=>growCover(l)===l));
  for(let i=0;i<old.length;i++){
    const roots=points(old[i]);assert(roots.length);
    assert.deepEqual(points(natural[i]),roots);
  }
  const update=(m,attrs)=>apply(m,{objects:[{id:'hill',terrain:{microDetail:.83,textureScale:1.2,patchLayers:[{name:'A',...attrs}]}}]});
  const a=update(model,{kind:'deciduous',leafStyle:'ash',forkAngle:38,branchDensity:.84,sinuosity:1.5,upturn:1.2});
  const ground=a.objects[0].terrain;
  assert.equal(ground.microDetail,.83);assert.equal(ground.layers[0].leafStyle,'ash');
  assert.deepEqual(points(ground.layers[0]),points(old[0]));
  assert.deepEqual(apply(blankModel(),compactShotPlan(a)),a);
  assert.deepEqual(update(a,{kind:'crown'}).objects[0].terrain.layers[0],old[0]);
  assert.throws(()=>update(a,{kind:'blade',forkAngle:21}));
  assert.throws(()=>update(a,{kind:'evergreen',leafStyle:'unknown'}));
  assert.throws(()=>update(a,{kind:'deciduous',branchDensity:99}));
});

test('EZ-Tree uses deterministic, editable branch geometry within every declared allocation bound',()=>{
  for(const kind of ['evergreen','deciduous'])for(const detail of [1,2,3,4]){
    const spec=landCover({kind,detail,branchDensity:1,fullness:1.4,lean:.27});
    const a=botanicalTree(spec,231),b=botanicalTree(spec,231);
    const c=botanicalTree({...spec,forkAngle:21},231);
    const tri=(a.wood.index.count+a.crown.index.count)/3;
    assert(tri>0&&tri<=COVER_COST[kind][detail-1]);
    for(const mesh of ['wood','crown']){
      assert.equal(a[mesh].userData.generator,'EZ-Tree');
      assert.deepEqual(a[mesh].attributes.position.array,b[mesh].attributes.position.array);
      assert.notDeepEqual(a[mesh].attributes.position.array,c[mesh].attributes.position.array);
      for(const attr of Object.values(a[mesh].attributes))assert(attr.array.every(Number.isFinite));
      a[mesh].dispose();b[mesh].dispose();c[mesh].dispose();
    }
  }
  for(const leafStyle of Object.keys(LEAF_FORMS))assert.equal(landCover({kind:'deciduous',leafStyle}).leafStyle,leafStyle);
});

test('grass substrate follows accepted roots and their scale, resets on removal and ignores rocks',()=>{
  const nx=80,nz=40,stride=nx+1,field=new Float32Array((nx+1)*(nz+1));
  const roots=new T.InstancedMesh(new T.BoxGeometry(),new T.MeshBasicMaterial(),2);
  roots.userData.coverKind='meadow';
  roots.setMatrixAt(0,new T.Matrix4().makeScale(.10,.10,.10).setPosition(-2,0,1));
  roots.setMatrixAt(1,new T.Matrix4().makeScale(.7,.7,.7).setPosition(2,0,1));
  const compute=meshes=>meadowField([{children:meshes}],nx,nz,8,4,field);
  compute([roots]);
  const at=(x,z)=>field[(z*10+20)*stride+x*10+40];
  assert(at(-2,1)>0&&at(-2,1)<at(2,1));
  assert.equal(at(0,1),0);assert.equal(at(-1.8,1),0);assert(at(1.8,1)>0);
  assert.equal(at(-2,-1),0);
  assert(field.every(f=>f>=0&&f<=1));
  const initial=field.slice();compute([roots]);assert.deepEqual(field,initial);
  compute([]);assert(field.every(f=>f===0));
  roots.userData.coverKind='crag';
  compute([roots]);assert(field.every(f=>f===0));
  roots.geometry.dispose();roots.material.dispose();roots.dispose();
});

test('wind envelopes, compact stream restoration and camera changes never mutate authoring instances',()=>{
  const g=new T.BoxGeometry(1,1,1);g.computeBoundingBox();
  const o=new T.InstancedMesh(g,new T.MeshBasicMaterial(),4);
  for(const [i,x] of [0,1.51,4,-8].entries()){
    o.setMatrixAt(i,new T.Matrix4().makeTranslation(x,0,-3));
    o.setColorAt(i,new T.Color(i/4,1,.3));
  }
  const lens=new T.OrthographicCamera(-1,1,1,-1,.1,20);lens.updateMatrixWorld();
  coverEnvelope(o,.15);
  assert.deepEqual(insideIndices(o,lens.projectionMatrix),[0,1]);
  const matrix=o.instanceMatrix,color=o.instanceColor;
  const marker=new T.Mesh(new T.BufferGeometry()),window=coverWindow(marker);
  for(let j=0;j<4;j++){
    window.begin(lens);window.apply(o);
    if(j===3){assert.equal(o.count,2);assert.notEqual(o.instanceMatrix,matrix);}
    window.end();
    for(const a of Object.values(marker.geometry.attributes)){
      if(a.isInstancedBufferAttribute&&j===1)a.onUploadCallback();
    }
    assert.equal(o.count,4);assert.equal(o.instanceMatrix,matrix);assert.equal(o.instanceColor,color);
  }
  lens.position.x=4;lens.updateMatrixWorld();window.begin(lens);window.apply(o);
  assert.equal(o.count,4);window.end();window.dispose();
  marker.geometry.dispose();marker.material.dispose();o.dispose();o.material.dispose();g.dispose();
});

test('shadow window keeps off-screen sun casters and the entire search filter across shifted and rolled lenses',()=>{
  const light=new T.OrthographicCamera(-25,25,25,-25,.5,120);
  const camera=new T.PerspectiveCamera(37,1.79,.02,800);
  camera.setViewOffset(1720,940,34,-47,1720,940);
  camera.position.set(-2.1,4.2,11);
  camera.lookAt(.2,2,4);camera.rotateZ(.16);camera.updateMatrixWorld();
  let rejected=0;
  for(const [x,y,z] of [[9,13,2],[-17,6,-6],[10,1,-4],[0,45,.1],[1,.5,29]]){
    light.position.set(x,y,z);light.lookAt(0,0,0);light.updateMatrixWorld();
    const miss=shadowReceivers(camera,light);
    if(!miss)continue;
    for(let i=-1;i<=1;i+=.1)for(let j=-1;j<=1;j+=.1)if(miss(i,j,i+.01,j+.01))rejected++;
    for(let u=-1;u<=1;u+=.25)for(let v=-1;v<=1;v+=.25){
      const ray=new T.Vector3(u,v,0).unproject(camera).sub(camera.position).normalize();
      for(const t of [.001,.18,3,16,45,742]){
        const p=camera.position.clone().addScaledVector(ray,t).addScaledVector(light.position,.4).project(light);
        for(const a of [-.085,.085])for(const b of [-.085,.085]){
          assert.equal(miss(p.x+a,p.y+b,p.x+a,p.y+b),false);
        }
      }
    }
  }
  assert(rejected>0);
  assert.equal(shadowReceivers(null,light),null);
  assert.equal(shadowReceivers(light,camera),null);
});

test('moving windows reuse only fully contained lenses, including the near plane',()=>{
  const lens=new T.PerspectiveCamera(36,1.7,.03,1400);
  const sun=new T.OrthographicCamera(-50,50,50,-50,.5,250);
  const projection=c=>{c.updateMatrixWorld();return new T.Matrix4().multiplyMatrices(c.projectionMatrix,c.matrixWorldInverse);};
  for(const c of [lens,sun]){
    c.position.set(1,2,8);c.lookAt(0,2,0);projection(c);
    const guard=movingGuard(c,8);
    assert(withinGuard(guard,projection(c)));
    c.translateX(.3);assert(withinGuard(guard,projection(c)));
    c.translateX(33);assert(!withinGuard(guard,projection(c)));
  }
  lens.position.set(0,3,7);lens.lookAt(0,2,0);projection(lens);
  const first=movingGuard(lens,4);
  lens.rotateY(1.1);assert(!withinGuard(first,projection(lens)));
  assert(!withinGuard(first,new T.Matrix4().makeScale(1,0,1)));
});

test('body framing includes rigid bone attachments, preserves scene props and falls back to a full part',()=>{
  const root=new T.Group(),joint=new T.Bone();
  const g=new T.BoxGeometry(),m=new T.MeshBasicMaterial();
  const hand=new T.Mesh(g,m),prop=new T.Mesh(g,m);
  prop.position.set(45,50,80);hand.position.set(1,3,2);
  root.add(prop);
  assert.deepEqual(partBounds(root,{body:true}),partBounds(root));
  root.add(joint);joint.add(hand);
  const body=partBounds(root,{body:true}),full=partBounds(root);
  assert.deepEqual(body.getCenter(new T.Vector3()).toArray(),[1,3,2]);
  assert(full.max.x>=45&&body.max.x<2);
  assert(root.children.includes(prop)&&prop.visible&&joint.visible&&hand.visible);
  g.dispose();m.dispose();
});

test('tile prefix sums conservatively include edges, narrow openings and odd sensor extents',()=>{
  const w=151,h=67,nx=Math.ceil(w/16),ny=Math.ceil(h/16);
  const pixels=new Uint8Array(nx*ny*4);
  assert.equal(tileMask(w,h,pixels),null);
  const active=[[0,0],[3,1],[9,4]];
  for(const [x,y] of active)pixels[4*(x+y*nx)]=255;
  const mask=tileMask(w,h,pixels);
  assert.deepEqual([mask.x,mask.y,mask.width,mask.height],[0,0,w,h]);
  for(const [x,y] of active){
    const left=2*x*16/w-1,bottom=2*y*16/h-1;
    assert(!mask.hidden(left,bottom,left+.00001,bottom+.00001));
  }
  assert(mask.hidden(.14,-.55,.46,-.23));
  assert(!mask.hidden(-1,-1,1,1));
  const rect=reflectionCrop({x:0,y:0,width:w,height:h},w,h,.26,{left:0,right:.01,bottom:.3,top:.33});
  assert.equal(rect.x+rect.width,w);assert(rect.y<.30*h&&rect.y+rect.height>.33*h);
  assert.equal(reflectionCrop({x:0,y:0,width:w,height:h},w,h,1,{left:0,right:1,bottom:0,top:1}),undefined);
});

test('continuous drag is additive over the original clip and reversible, including reverse, a hold and a loop boundary',()=>{
  const left={point:'leftHand',clip:-2,fade:.4,time:1,delta:[0,.13,0]};
  const right={...left,point:'rightFoot',delta:[.2,0,0]};
  const source=normalizePoseKeys([right,left,{...left,clip:1}]);
  const saved=structuredClone(source);
  const cfg={point:left.point,clip:-2,fps:60,fade:.4,start:1,direction:1};
  const s=poseStroke(source,cfg);
  assert(s.sample(1,null));assert.equal(s.count,0);
  assert(s.sample(1,[0,.2,0]));assert(s.sample(1,[0,.4,0]));
  assert.equal(s.count,1);assert.equal(poseOffsets(s.keys,-2,1).leftHand[1],.53);
  assert.equal(poseOffsets(s.keys,1,1).leftHand[1],.13);
  assert.deepEqual(poseOffsets(s.keys,-2,1).rightFoot,[.2,0,0]);
  const a=s.keys;
  for(let i=1;i<=120;i++)assert(s.sample(1+i/60,[.17,-.31,0]));
  assert.equal(a.length,source.length);
  assert.equal(s.count,121);assert(s.keys.length<50);
  for(let i=1;i<=120;i++){
    const t=1+i/60,base=poseOffsets(source,-2,t)?.leftHand?.[1]||0;
    const value=poseOffsets(s.keys,-2,t)?.leftHand;
    assert(value&&Math.abs(value[1]-(base-.31))<1e-12);
  }
  const finish=s.keys;
  assert(!s.sample(0,[1,1,1]));assert.equal(s.reason,'loop');assert.equal(s.keys,finish);
  assert.deepEqual(normalizePoseKeys(finish),finish);
  assert.deepEqual(source,saved);
  const reverse=poseStroke(source,{...cfg,direction:-1,start:4});
  for(let i=240;i>=100;i--)assert(reverse.sample(i/60,[.67,-.4,.09]));
  reverse.sample(100/60,[.6,-.3,12]);
  assert.equal(reverse.count,141);
  assert.equal(poseOffsets(reverse.keys,-2,101/60).leftHand[0],.67);
  assert.equal(poseOffsets(reverse.keys,-2,100/60).leftHand[2],2);
  assert.deepEqual(normalizePoseKeys(reverse.keys),reverse.keys);
  assert(!reverse.sample(4,[0,0,0]));
});

test('stroke capacity keeps every earlier adjustment; invalid deltas never enter the take',()=>{
  const spec={point:'leftFoot',clip:0,fps:60,fade:.16,start:0,direction:1};
  const stroke=poseStroke([],spec);
  stroke.sample(0,[.2,NaN,.1]);assert.equal(stroke.count,0);
  for(let i=0;i<POSE_LIMIT;i++)assert(stroke.sample(i/60,[i%2,.05,0]));
  const before=stroke.keys;
  assert(!stroke.sample(POSE_LIMIT/60,[.2,.1,0]));
  assert.equal(stroke.reason,'limit');assert.equal(stroke.keys,before);
  assert.equal(before.length,POSE_LIMIT);
  assert.deepEqual(normalizePoseKeys(before),before);
});

test('bounds include additional weight sets, scaled bind frames, shape keys and post-skin correction',()=>{
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute([.2,.1,0,.3,.3,.23,.2,0,.1],3));
  for(const [set,off] of [['',0],['_1',4]]){
    const ids=new T.Uint16BufferAttribute([0,1,2,3,1,2,3,0,0,2,1,3].map(k=>k+off),4);
    const weights=new T.Float32BufferAttribute(Array(12).fill(.125),4);
    g.setAttribute(set?'joints_1':'skinIndex',ids);g.setAttribute(set?'weights_1':'skinWeight',weights);
  }
  g.morphAttributes.position=[new T.Float32BufferAttribute([0,.4,.8,0,.2,0,0,0,-.1],3)];
  g.morphTargetsRelative=true;
  const m=new T.SkinnedMesh(g,new T.MeshStandardMaterial());
  const bones=Array.from({length:8},()=>new T.Bone());
  m.add(...bones);m.scale.set(.78,.8,.92);m.position.set(-2,1,4);m.updateMatrixWorld(true);
  m.bind(new T.Skeleton(bones));bindInfluences(m);
  const correction=new T.Float32BufferAttribute([.5,.8,0,0,.2,0,.4,0,0],3);g.setAttribute('pmsStrain',correction);
  for(const t of [0,.28,.79,1,.14]){
    m.morphTargetInfluences[0]=t;
    for(let i=1;i<bones.length;i++){bones[i].position.y=i*t;bones[i].rotation.x=t*i;}
    m.updateMatrixWorld(true);
    const bounds=new T.Box3();
    assert(visitSupport(m,(x,y,z)=>bounds.expandByPoint(new T.Vector3(x,y,z))));
    for(let i=0;i<3;i++){
      const p=m.getVertexPosition(i,new T.Vector3()).add(new T.Vector3().fromBufferAttribute(correction,i));
      assert(bounds.clone().expandByScalar(1e-6).containsPoint(p));
    }
  }
  m.skeleton.dispose();g.dispose();m.customDepthMaterial.dispose();m.customDistanceMaterial.dispose();m.material.dispose();
});

test('held pose reuse responds to projection-independent changes on any tile or rig',()=>{
  const same=poseInputs();
  const item={shape:1.9,rotation:[0,0,0],position:[0,1,0],scale:[1,1,1]};
  const doc={objects:[{...item,terrain:{},visible:true},{...item,terrain:{},visible:true}]};
  const sample=(ready=true)=>same(item,doc,null,3,2,ready);
  assert(!sample());assert(sample());
  doc.objects[1].terrain={};assert(!sample());
  item.position[1]++;assert(!sample());
  item.poseKeys=[];assert(!sample());assert(sample());
  assert(!sample(false));
});
