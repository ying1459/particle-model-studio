// Generate the public plate + editable composite exclusively from the original
// GLB-free armillary scene. Keep private takes, images and tracked points local.
// Usage: node scripts/prepare-composite-demo.js OUTPUT_FROM_ORNAMENT_SHOT [EMPTY_TARGET_DIRECTORY]
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir,readFile,writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { PerspectiveCamera,Vector3 } from 'three';
import { shotAt } from '../src/core/scene-motion.js';
import { compileCompositeGraph,normalizeCompositeGraph } from '../src/core/live-composite-graph.js';
import { applyShotPlan } from '../src/core/shot-director.js';
import { readKit } from '../src/core/assembly-kit.js';
import { makeModelObject } from '../src/core/modeling-recipe.js';

const root=fileURLToPath(new URL('../',import.meta.url));
const load=async name=>JSON.parse(await readFile(name,'utf8'));
const source=process.argv[2];
if(!source)throw Error('Pass the director output for examples/forge/ornament.json');
const scene=(await load(path.join(source,'scene.pms'))).modeling;
const plan=await load(path.join(root,'examples/forge/ornament.json'));
plan.components=readKit(await readFile(path.join(root,'examples/forge/arcade.pmskit'),'utf8'),makeModelObject);
const expected=applyShotPlan(null,plan);
for(const key of ['camera','objects','components','width','height','fps','duration'])
  assert.deepEqual(scene[key],expected[key],'Not the stock observatory: '+key);
assert(!scene.assets?.length);
const video=await readFile(path.join(source,'shot.mp4'));
const hash=createHash('sha256').update(video).digest('hex');
const {width,height,fps,duration}=scene;
const center=new Vector3(...scene.objects.find(o=>o.id==='star').position);
const frames=Array.from({length:Math.round(fps*duration)},(_,i)=>{
  const view=shotAt(scene,i/fps);
  const camera=new PerspectiveCamera(view.fov,width/height,.01,500);
  camera.position.fromArray(view.position);camera.lookAt(...view.target);camera.updateMatrixWorld();
  const ndc=center.clone().project(camera);
  const scale=(7.1/camera.position.distanceTo(center))*Math.tan(Math.PI/8)/Math.tan(view.fov*Math.PI/360);
  return [scale,0,(1+ndc.x-scale)/2,0,scale,(1-ndc.y-scale)/2,0,0,1].map(v=>Number(v.toFixed(7)));
});
const track={fps,frames};
const points=Array.from({length:48},(_,i)=>{
  const angle=Math.PI*i/24;
  return [Number((.5+.054*Math.cos(angle)).toFixed(6)),Number((.5+.096*Math.sin(angle)).toFixed(6))];
});
const nodes=[],edges=[];
function add(id,type,name,x,y,params={},inputs={}){
  nodes.push({id,type,name,position:{x:x*235,y:y*165},params});
  for(const [port,from] of Object.entries(inputs))edges.push({from,to:id,port});
}
const orbit={seed:126,count:8200,x:.5,y:.5,radius:.166,height:.36,turns:2.25,speed:1.06,
  dispersion:.0055,turbulence:.25,size:1.45,shutter:.009,opacity:.9,color:'#77edfa'};
add('plate','media','01 · 星仪展厅 / 干净底片',0,0,{asset:'observatory'});
add('mask-shape','polygon','02 · 星球轮廓',0,1,{points});
add('soft-edge','blur','03 · 羽化轮廓',1,1,{radius:1.6},{image:'mask-shape'});
add('back-orbit','orbit','04 · 背面星尘',0,2,{...orbit,layer:'back'});
add('back-holdout','mask','05 · 星球遮挡',2,1,{invert:'remove'},{image:'back-orbit',mask:'soft-edge'});
add('front-orbit','orbit','06 · 正面星尘',1,3,{...orbit,layer:'front'});
add('back-light','glow','07 · 远层光晕',3,1,{radius:14,strength:.75},{image:'back-holdout'});
add('front-light','glow','08 · 近层光晕',3,3,{radius:8,strength:1.2},{image:'front-orbit'});
add('dust','merge','09 · 星尘叠加',4,2,{mode:'add',space:'linear'},{background:'back-light',foreground:'front-light'});
add('fx-preview','cornerpin','10 · 相机跟随 / 透明粒子',5,2,{track},{image:'dust'});
add('beauty','merge','11 · 合成到展厅',6,0,{mode:'screen',space:'linear'},{background:'plate',foreground:'fx-preview'});
add('output','output','12 · 最终合成',7,0,{},{image:'beauty'});
const graph=normalizeCompositeGraph({nodes,edges});
assert.equal(compileCompositeGraph(graph).order.length,nodes.length);
const doc={schemaVersion:1,graph,assets:[],width,height,fps,duration,time:0};
const out=path.resolve(process.argv[3]||path.join(root,'public/studio-demo'));
await mkdir(out,{recursive:true});
await writeFile(path.join(out,'observatory.mp4'),video,{flag:'wx'});
await writeFile(path.join(out,'observatory.json'),JSON.stringify(doc,null,2)+'\n',{flag:'wx'});
console.log({hash,frames:frames.length,nodes:nodes.length});
