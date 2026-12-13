// One real launch per revision. No Playwright, window automation, editor
// globals, runtime injection, alternate renderer or reference footage.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
import ffmpeg from 'ffmpeg-static';
import { animatedFixture } from './fixtures/shot-animated-glb.js';

const root=fileURLToPath(new URL('../',import.meta.url));
const base=path.resolve(process.env.BATCH_OUT||'verification/shot-batch');
await mkdir(base,{recursive:true});
const dir=await mkdtemp(path.join(base,'独立验证-'));
const file=name=>path.join(dir,name);
const execute=promisify(execFile);
const toolDir=path.resolve(process.env.STUDIO_TOOLS||root);
const run=path.join(toolDir,'automation/director.js');
const cliArgs=process.env.BATCH_EXE?['--app',path.resolve(process.env.BATCH_EXE)]:[];
const env={...process.env,PARTICLE_STUDIO_CONNECTION:file('untouched.json')};
delete env.ELECTRON_RUN_AS_NODE;
const settings={cwd:toolDir,windowsHide:true,env,timeout:240000};
const input=name=>path.join(toolDir,'examples/shots/'+name+'.json');
const make=async(json,name,...options)=>{
  const {stdout}=await execute(process.execPath,[run,'@'+json,'--out',file(name),...options,...cliArgs],settings);
  const result=JSON.parse(stdout);
  assert(result.ok);
  for(const f of Object.values(result.artifacts))assert((await readFile(path.join(file(name),f))).length>20);
  assert.equal(await readFile(env.PARTICLE_STUDIO_CONNECTION,'utf8'),'unchanged');
  return result;
};
const json=async name=>JSON.parse(await readFile(file(name),'utf8'));
await writeFile(env.PARTICLE_STUDIO_CONNECTION,'unchanged');
const source=await make(input('blue-tracking'),'起点 01');
assert.equal(source.frames,180);assert(source.artifacts.detail);assert(!source.artifacts.video);
const primaryPath=file('起点 01/scene.pms');
const original=await readFile(primaryPath);
const patch=await make(input('edit-follow'),'跟拍 02','--project',primaryPath,'--video');
assert.equal(patch.frames,108);
assert.deepEqual(patch.size,[1280,640]);assert.equal(patch.duration,4.5);
const model=(await json('跟拍 02/scene.pms')).modeling;
assert.equal(model.camera.follow,'walk-a');
const hero=model.objects.find(o=>o.id==='walk-a');
assert(hero.bag&&hero.variant===0&&hero.motion.end===4.5);
assert(original.equals(await readFile(primaryPath)),'patch altered original project');
const decoded=await execute(ffmpeg,['-v','error','-i',file('跟拍 02/shot.mp4'),'-f','framemd5','-'],settings);
assert.equal(decoded.stdout.split(/\r?\n/).filter(row=>/^0,/.test(row)).length,108);
const relight=file('调整时段.json');
await writeFile(relight,JSON.stringify({look:'mist',frame:66}));
const day=await make(relight,'晨雾 03','--project',file('跟拍 02/scene.pms'));
assert.equal(day.frames,108);
const newLight=(await json('晨雾 03/scene.pms')).modeling;
assert.equal(newLight.atmosphere,'mist');
assert.deepEqual(newLight.objects,model.objects);assert.deepEqual(newLight.camera,model.camera);
await assert.rejects(make(input('blue-tracking'),'起点 01'),e=>e.stderr.includes('已存在'));
assert(original.equals(await readFile(primaryPath)));
const mesh=file('本地关节.glb'),plan=file('素材灯光.json');
await writeFile(mesh,await animatedFixture());
await writeFile(plan,JSON.stringify({
  template:'studio',look:'warm',set:{duration:2,width:1080,height:1920,fps:24},
  objects:[{id:'actor',clip:1,position:[-2,0,0],motion:{to:[2,0,0]},stride:1.3}],
  select:'actor',compose:{style:'follow',subject:'actor',tilt:5},frame:8
}));
const imported=await make(plan,'动作与材质 04','--asset','actor='+mesh,'--glb','--selected');
assert(imported.artifacts.model&&imported.artifacts.detail);
assert.deepEqual(imported.warnings,[]);
const embedded=(await json('动作与材质 04/scene.pms')).modeling;
assert(embedded.assets[0].dataUrl.startsWith('data:model/gltf-binary;base64,'));
// Exercise actual packaged argument parsing, not just the in-process
// validation. File-valued options are deliberately before --out.
const printed=file('印花 = 矢量.svg'),multiPlan=file('分离的输入.json');
await writeFile(printed,'<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#c06435"/></svg>');
await writeFile(multiPlan,JSON.stringify({blank:true,set:{duration:1},objects:[
  {id:'actor',clip:0},{id:'sign',type:'box',position:[-1,0,0]},
  {id:'plate',type:'extrude',shape:.08,position:[1,0,0]}],select:'actor'}));
const multi=file('独立输入 05');
const multiple=await execute(process.execPath,[run,'@'+multiPlan,'--asset','actor='+mesh,
  '--graphic','sign='+printed,'--svg','plate='+path.join(toolDir,'examples/forge/outline.svg'),
  '--out',multi,'--glb',...cliArgs],settings);
const mixed=JSON.parse(multiple.stdout);
const restored=(await json('独立输入 05/scene.pms')).modeling;
assert(mixed.ok&&mixed.artifacts.model);
assert.equal(restored.assets.length,1);
assert.equal(restored.objects.find(o=>o.id==='sign').graphic.layers.length,1);
assert(restored.objects.find(o=>o.id==='plate').profile.length>100);
const selectedFrames=[1,23,66,50,108];
const result=JSON.parse((await execute(process.execPath,[run,'--render',file('跟拍 02/scene.pms'),
  '--frame','66','--frames',selectedFrames.join(','),'--out',file('直接读镜头 06'),...cliArgs],settings)).stdout);
assert.deepEqual(result.proofFrames,selectedFrames);
assert.equal(result.stillFrame,66);
assert.equal(result.artifacts.plan,'plan.json');
assert.equal((await json('直接读镜头 06/plan.json')).frame,66);
assert.deepEqual((await json('直接读镜头 06/scene.pms')).modeling.objects,model.objects);
assert.deepEqual((await json('跟拍 02/scene.pms')).modeling,model);
const bad=file('拒绝未知字段.json');
await writeFile(bad,'{"template":"blue","set":{"unknown":0}}');
await assert.rejects(make(bad,'无效数据'),e=>e.stderr.includes('unknown'));
assert.deepEqual(await readdir(file('无效数据')),['result.json']);
assert.equal((await json('无效数据/result.json')).ok,false);
const report={dir,ok:true,source,patch,day,imported,mixed};
await writeFile(file('checks.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify({ok:true,dir,frames:patch.frames,encoder:patch.timing.encoder,
  ms:[source,patch,day,imported,mixed].map(t=>t.elapsedMs)}));
