import {writeFile,mkdtemp,mkdir,readFile,readdir} from 'node:fs/promises';
import assert from 'node:assert/strict';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {mannequinFile} from './fixtures/rig-mannequin.js';
import {blankModel,makeModelObject,normalizeModelingRecipe} from '../src/core/modeling-recipe.js';

// From an empty document. Two unrelated synthetic hierarchies, a routed
// rigid object, dense moving cover and either the studio floor or a lake.
// No example scenes, private identifiers, external motion or media.
const base=path.resolve(process.argv[2]||'verification/stage-runtime');
await mkdir(base,{recursive:true});
const out=await mkdtemp(path.join(base,'stage-'));
const actors=[],assets=[];
for(const [n,spec] of [{},{names:'plain',extra:false,scale:9,legs:.39}].entries()){
  const id='test'+n;
  const bytes=await mannequinFile(spec);
  assets.push({id,name:id+'.glb',dataUrl:'data:model/gltf-binary;base64,'+bytes.toString('base64')});
  actors.push(makeModelObject('asset',id,{asset:id,name:id,shape:1.95-.25*n,
    position:[2.7*n-1.35,.025,-.3*n],rate:1+n*.4}));
}
const gate={position:[1,3,15],target:[0,1,0],fov:36};
const light={pipeline:'physical',daylight:1,sunTilt:33,lightAngle:-38,skySamples:8,skySpan:42,farSpan:120,
  seed:923,wind:.74,softness:.76,quality:'standard',width:1920,height:1080,fps:60,
  view:'shot',camera:{keys:[{...gate,time:0},{...gate,time:13}]},duration:18};
for(const lake of [false,true]){
  const name=lake?'mirror':'floor';
  const objects=[
    makeModelObject('terrain','domain',{shape:32,position:[0,-.01,lake?-10:-8],terrain:{
      length:lake?21:17,resolution:320,relief:0,layers:[
        {kind:'meadow',size:.18,count:69000,detail:2,wind:.83,seed:609,windAngle:-33},
        {kind:'spire',size:1.45,count:64,detail:2,z:-4,wind:.62,seed:637}
      ]}}),
    makeModelObject('box','column',{shape:.12,position:[-3.07,0,-2.2],scale:[.86,2.5,.63]}),
    makeModelObject('sphere','runner',{position:[-3,.56,1.8],motion:{to:[3,.6,1.8],start:0,end:15,bend:.25}}),
    ...actors
  ];
  const world=lake?{sky:'weather',surface:'water',level:-.12}:{sky:'solid',surface:'floor',level:-.01};
  const m=normalizeModelingRecipe({...blankModel(),...light,world,objects,assets,selected:actors[0].id});
  const file=path.join(out,name+'.pms');
  await writeFile(file,JSON.stringify({format:'particle-model-studio-project',schemaVersion:1,
    appVersion:'1.13.0',savedAt:new Date().toISOString(),scene:{options:{},model:null,sceneModels:null},
    modeling:{...m,standalone:true,openOnLoad:true}}));
  console.log(file);
  const result=spawnSync(process.execPath,['scripts/realtime-rig-test.js',file,path.join(out,name),'6',
    'views,take,lifecycle,workbench'],{windowsHide:true,stdio:'inherit'});
  if(result.error)throw result.error;
  if(result.status!==0)throw Error('Stage regression: '+name);
  const dir=path.join(out,name);
  const runs=(await readdir(dir)).filter(item=>item.startsWith('run-'));
  assert.equal(runs.length,1);
  const {tests}=JSON.parse(await readFile(path.join(dir,runs[0],'report.json'),'utf8'));
  const {stats}=tests.find(t=>t.mode==='take');
  const {stats:mouse}=tests.find(t=>t.mode==='pointer');
  assert.equal(mouse.stages,mouse.frames,'Stationary pose workbench dropped the environment field');
  assert.equal(mouse.all,mouse.retired);assert(mouse.keys>20);
  assert.equal(stats.live,stats.frames,'Unexpected fallback to a different renderer');
  assert.equal(stats.failed,0);assert.equal(stats.submitted,stats.retired);
  // These limits are for the two controlled landscapes above. They
  // should catch a missing character, incorrect transfer, ghosted edit
  // or frozen mirror. Do not infer the display refresh rate from them.
  const {pairs}=tests.find(t=>t.mode==='views');
  assert.equal(pairs.length,5);
  for(const {all,subject,frame} of pairs){
    assert(all.mae<1.5&&all.lumaSSIM8>.98,`Surface mismatch: ${name} frame ${frame}`);
    assert(Math.abs(1-all.gradientRatio)<.08,`Edge contrast: ${name} frame ${frame}`);
    assert(subject&&subject.mae<3.5&&subject.lumaSSIM8>.94,`Rig mismatch: ${name} frame ${frame}`);
  }
}
