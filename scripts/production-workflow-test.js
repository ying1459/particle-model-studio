import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ffmpeg from 'ffmpeg-static';
import { normalizeModelingRecipe } from '../src/core/modeling-recipe.js';
import { applyShotPlan } from '../src/core/shot-director.js';
import { suggestContact } from '../src/core/surface-response.js';
import { validateAutomationRequest } from '../src/core/studio-automation.js';
import { readShotOptions } from '../automation/shot-runner.js';
import { evenlySpaced,shotMoments } from '../src/core/shot-moments.js';
import { captureLook,compareLook,lookFromFile,parseLook,projectTarget } from '../src/core/effect-transfer.js';
import { freeParticleScene } from '../src/core/free-particle-recipes.js';
import { createRecipe,GESTURE_LOOKS } from '../src/core/gesture-authoring.js';
import { normalizeCompositeParams } from '../src/core/live-composite-graph.js';
import { clipFromProject,clipProject,conformTimeline,createReel,packReel,readReel,reelPlan,reelFrame,shareReel } from '../src/core/reel.js';
import { CompositeVideoExport } from '../electron/live-composite-export.js';

const videoOpts=dir=>({width:64,height:64,fps:12,frames:12,fadeIn:2,fadeOut:3,path:path.join(dir,'movie.mp4')});
const vessel=()=>applyShotPlan(null,JSON.parse(readFileSync(new URL('../examples/forge/ink-vessel.json',import.meta.url),'utf8')));
const make=(model,name='镜头')=>clipFromProject(clipProject({model}),name);
const fromDoc=(model)=>projectTarget(clipProject({model}));
async function temp(t){
  const directory=await mkdtemp(path.join(tmpdir(),'studio-produce-'));
  t.after(async()=>{
    for(const name of await readdir(directory))await rm(path.join(directory,name));
    await rmdir(directory);
  });
  return directory;
}

test('review includes both sides of measured immersion, actual release and splash, not fixed sample frames',()=>{
  for(const fps of [24,30,60]){
    const model={objects:[],duration:6,fps};
    const r=shotMoments(model,{released:[{id:'orb',release:1.149,impact:1.277}]});
    const hit=1+Math.ceil(fps*1.277);
    assert.equal(r.find(e=>e.label==='触水').frame,hit);
    assert.equal(r.find(e=>e.label==='入水前').frame,hit-1);
    assert.equal(r.find(e=>e.label==='离轨').frame,1+Math.ceil(fps*1.149));
    assert(r.find(e=>e.label==='水花').frame>hit);
    assert.deepEqual(r.map(m=>m.frame),[...new Set(r.map(m=>m.frame))].sort((a,b)=>a-b));
    assert.equal(r.at(-1).frame,fps*6);
  }
});
test('retimed contacts use display time for holds, reverse playback and release',()=>{
  const model=vessel();
  const marks=shotMoments(model);
  assert.equal(marks.find(x=>x.label==='停驻开始').frame,97);
  assert.equal(marks.find(x=>x.label==='停驻结束').frame,131);
  model.curves.touchTime=[{time:0,value:5},{time:1.2,value:2},{time:2,value:2},{time:5,value:0}];
  const reverse=shotMoments(model);
  assert(reverse.some(x=>x.label==='倒流'));
  assert(reverse.some(x=>x.label==='触点离开'&&x.frame>61));
  assert.deepEqual(evenlySpaced(1),[1]);
  for(let frames=1;frames<=7;frames++){
    const values=shotMoments({duration:frames,fps:1,objects:[]});
    assert.equal(values.length,Math.min(frames,6));
    assert.equal(values[0].frame,1);assert.equal(values.at(-1).frame,frames);
  }
});
test('CLI and MCP understand action review and reject ambiguous requests',()=>{
  validateAutomationRequest('scene_preview',{moments:true,width:1024});
  assert.throws(()=>validateAutomationRequest('scene_preview',{moments:true,frames:[1,2]}));
  const args=['--studio-shot',path.resolve('test.pms'),'--studio-out',path.resolve('not-created'),'--studio-moments'];
  assert(readShotOptions(args).moments);
  assert.throws(()=>readShotOptions([...args,'--studio-frames','10,20']));
});
test('look reuse skips animated controls, old contact path, budgets and spatial sizes',()=>{
  const current=vessel(),before=structuredClone(current),target=fromDoc(current);
  const source=vessel();
  const o=source.objects[0];o.touch.bearing=83;o.touch.radius=2;o.touch.count=660000;
  o.touch.track=[{time:.1,point:[42,35,70]}];
  delete source.curves;source.washClouds=.001;source.washHeight=6;source.exposure=.54;
  const look=captureLook(fromDoc(source));
  assert(!/track|seed|radius|asset|\.count|washHeight|camera|dataUrl|42,35/.test(JSON.stringify(look)));
  const result=compareLook(target,look,['motion','cloud'],.5);
  const next=applyShotPlan(current,result.plan);
  assert.equal(next.objects[0].touch.bearing,57);
  assert.equal(next.exposure,before.exposure);
  assert(result.skipped.some(s=>s.includes('云海浓度')));
  for(const k of ['radius','track','count','seed'])assert.deepEqual(next.objects[0].touch[k],before.objects[0].touch[k]);
  assert.deepEqual(next.curves,before.curves);assert.deepEqual(next.camera,before.camera);
  assert.deepEqual(current,before);
  assert.equal(compareLook(target,look,undefined,0).count,0);
});
test('a new surface uses destination metres and the remaining scene budget',()=>{
  const obj={scale:[1,1,1]},rest=[{touch:{enabled:true,count:1020000}}];
  const small=suggestContact(obj,rest,[1,1,1],2),large=suggestContact(obj,rest,[20,20,20],10);
  assert(small.radius<large.radius);assert.equal(small.count,180000);assert(!small.track);
});
test('a water look contains light, not tracking, keyed timing, plate assets or a random seed',()=>{
  const t=normalizeCompositeParams('waterbrush',{...GESTURE_LOOKS.daylight.params,seed:6,offset:1.56,reticle:'off'});
  const style=lookFromFile(createRecipe({...t,...GESTURE_LOOKS.blue.params}));
  const target={kind:'water',params:t};
  const result=compareLook(target,style,['light'],.5);
  assert(Math.abs(result.water.bloom-(t.bloom+GESTURE_LOOKS.blue.params.bloom)/2)<1e-6);
  assert(!('crest' in result.water));
  for(const k of ['gesture','offset','seed','reticle','channel','mode','autoHand'])assert(!(k in style.values));
  const out=normalizeCompositeParams('waterbrush',{...t,...result.water});
  assert.deepEqual(out.gesture,t.gesture);
  assert.equal(out.seed,t.seed);assert.equal(out.offset,t.offset);
});
test('free particle look edits the selected fields without reconstructing the emitter or deleting custom wires',()=>{
  const a=freeParticleScene('smoke').operatorGraph,b=structuredClone(a);
  b.nodes.find(n=>n.type==='simulation.convection').params.breeze=-.6;
  const target={kind:'free',graph:a},look=captureLook({kind:'free',graph:b});
  const diff=compareLook(target,look);
  assert.equal(diff.count,1);
  assert.deepEqual(diff.graph,b);
  assert.notDeepEqual(a,b);
  assert.throws(()=>compareLook(fromDoc(vessel()),look));
  assert.throws(()=>parseLook({...look,values:{'particle-fluid.gridSize':1024}}));
  assert.throws(()=>compareLook(target,look,['ghost']));
  assert.throws(()=>compareLook(target,look,undefined,NaN));
  assert.throws(()=>parseLook({...look,values:{'particle-render.energyGain':1e6}}));
});
test('a reel shares identical data but never aliases different GLBs with the same object ID',()=>{
  function asset(url){
    return normalizeModelingRecipe({schemaVersion:1,preset:'studio',objects:[{id:'asset1',type:'asset',asset:'mesh'}],
      assets:[{id:'mesh',name:'source.glb',dataUrl:'data:model/gltf-binary;base64,'+url}]});
  }
  const a=make(asset('QUJD'),'a'),b=make(asset('QUJD'),'b'),c=make(asset('REVG'),'c');
  const packed=packReel(createReel([a,b,c])),restored=readReel(JSON.parse(JSON.stringify(packed)));
  assert.equal(packed.media.length,2);assert.equal(restored.storage.saved,packed.media[0].length);
  assert.deepEqual(restored.clips.map(c=>c.model.assets[0].dataUrl),[a,b,c].map(c=>c.model.assets[0].dataUrl));
  assert.equal(shareReel(restored).storage.streams,2);
  assert.equal(clipProject(restored.clips[0]).modeling.standalone,true);
  packed.shots[0].model.assets[0].dataUrl=4;
  assert.throws(()=>readReel(packed),/共享媒体/);
});
test('trim, mixed frame rate, fade and cut boundaries use exactly the same integer lattice',()=>{
  const first=make(vessel(),'one'),second=make({...vessel(),fps:60},'two');
  first.from=31;first.to=90;second.from=21;second.to=80;
  const r=createReel([first,second],{fadeIn:6,fadeOut:7});
  const p=reelPlan(r);
  assert.equal(p.frames,90);assert.equal(p.duration,3);
  assert.equal(reelFrame(p,0).frame,31);
  assert.equal(reelFrame(p,59).frame,90);
  assert.equal(reelFrame(p,60).frame,21);
  assert.equal(reelFrame(p,60).clip,1);
  assert.equal(reelFrame(p,89).alpha,0);
  assert.equal(reelFrame(p,0).alpha,0);
  assert.equal(reelFrame(p,3).alpha,.5);
  assert.equal(reelFrame(p,6).alpha,1);
  assert.throws(()=>reelFrame(p,90));assert.throws(()=>reelFrame(p,-1));
  assert.throws(()=>reelPlan({...r,fadeOut:84}));
  assert.throws(()=>reelPlan({...r,width:1280}));
  assert.throws(()=>reelPlan({...r,clips:[{...first,from:0}]}));
});
test('metadata binds only the provided clips and rejects off-by-one edits and external filenames',()=>{
  const a=make(vessel(),'A'),b=make(vessel(),'B');
  const meta={width:1920,height:1080,fps:30,frames:480,
    shots:[{name:'B',inFrame:0,untilFrame:240,frames:240},{name:'A',inFrame:240,untilFrame:480,frames:240}]};
  assert.equal(conformTimeline([a,b],meta).clips[0].name,'B');
  assert.throws(()=>conformTimeline([a,b],{...meta,frames:479}));
  assert.throws(()=>conformTimeline([a,b],{...meta,audio:'../other.wav'}));
  assert.throws(()=>conformTimeline([a,b],{...meta,shots:[meta.shots[0],meta.shots[0]]}));
  assert.throws(()=>clipFromProject({format:'particle-model-studio-project',schemaVersion:1,scene:{}}));
});
test('WAV reel rendering pads short scores, applies end fades, and never overwrites a previous film',async t=>{
  const dir=await temp(t);
  const encode=new CompositeVideoExport(ffmpeg);
  const run=(...args)=>{
    const x=spawnSync(ffmpeg,['-hide_banner','-loglevel','error',...args],{windowsHide:true,timeout:20000});
    assert.equal(x.status,0,x.stderr.toString());return x.stdout;
  };
  const score={name:'source.wav',dataUrl:'data:audio/wav;base64,'+run('-f','lavfi','-i','sine=frequency=384:duration=0.2','-f','wav','pipe:1').toString('base64')};
  const options=videoOpts(dir);
  const send=async()=>{
    const {id}=await encode.beginReel(7,options,score);
    try{
      for(let i=0;i<12;i++)await encode.write(7,{id,index:i,raw:new Uint8Array(64*64*4).fill(220)});
      return await encode.finish(7,{id});
    }finally{await encode.cancelOwner(7);}
  };
  assert.equal((await send()).frames,12);
  const frames=run('-i',options.path,'-map','0:v','-vf','scale=2:2','-pix_fmt','gray','-f','rawvideo','pipe:1');
  assert.equal(frames.length,48);assert(frames[0]<6&&frames[12]>180&&frames[47]<6);
  const sound=run('-i',options.path,'-map','0:a','-ar','48000','-ac','1','-f','s16le','pipe:1');
  assert(sound.length>=96000&&sound.length<99000);
  const orig=await readFile(options.path);
  await assert.rejects(send(),/EEXIST|already exists/i);
  assert.deepEqual(await readFile(options.path),orig);
  assert.deepEqual(await readdir(dir),['movie.mp4']);
  await assert.rejects(encode.beginReel(7,options,{...score,dataUrl:'file:///other.wav'}));
  await assert.rejects(encode.beginReel(7,{...options,fadeIn:12},null));
});
test('cancelling a soundtrack render releases the encoder, partial movie and private audio',async t=>{
  const dir=await temp(t),encode=new CompositeVideoExport(ffmpeg);
  const {id}=await encode.beginReel(7,videoOpts(dir),null);
  await encode.cancel(7,{id});assert.equal(encode.jobs.size,0);assert.deepEqual(await readdir(dir),[]);
});
