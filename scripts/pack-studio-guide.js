// Construct an offline guide only from artifacts produced by the distributed
// application. Run after pack:director. Existing shot directories are verified
// rather than silently replaced.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile, copyFile, writeFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import assert from 'node:assert/strict';
import ffmpeg from 'ffmpeg-static';
const execute=promisify(execFile);
const root=fileURLToPath(new URL('../',import.meta.url));
const [release,picture]=process.argv.slice(2);
if(!release||!picture)throw Error('Pass the prepared release directory and the 04-route.png UI capture.');
const dest=path.resolve(release);
const input=name=>path.join(root,name);
const out=name=>path.join(dest,name);
const deck=out('示范工程'),kit=out('AI镜头工具包');
const readJSON=async name=>JSON.parse(await readFile(name,'utf8'));
const samples=await readJSON(input('examples/shot-gallery.json'));
const version=(await readJSON(input('package.json'))).version;
assert.equal((await readJSON(path.join(kit,'package.json'))).version,version);
const settings={cwd:kit,windowsHide:true,timeout:300000,maxBuffer:4000000};
const checks=[];
const scenes=[];
for (const item of samples) {
  const dir=path.join(deck,item.id);
  const file=base=>path.join(dir,base);
  const json=path.join(kit,'examples/shots',item.source+'.json');
  if(!existsSync(dir)){
    const args=[path.join(kit,'automation/director.js'),'@'+json,'--out',dir];
    if(item.base!=null)args.push('--project',path.join(deck,samples[item.base].id,'scene.pms'));
    if(item.flags)args.push(...item.flags.split(' '));
    await execute(process.execPath,args,settings);
  }
  const result=await readJSON(file('result.json'));
  assert(result.ok,result.error);
  assert.equal(result.warnings.length,0,item.id+': '+result.warnings.join(';'));
  assert.deepEqual(await readJSON(file('plan.json')),await readJSON(json));
  const project=await readJSON(file('scene.pms'));
  assert(project.modeling.standalone&&!project.liveComposite&&!project.operatorGraph);
  assert.equal(project.appVersion,version);
  const model=project.modeling;
  scenes.push(model);
  assert.deepEqual([model.width,model.height],result.size);
  assert.equal(Math.round(model.duration*model.fps),result.frames);
  const frame=await readFile(file('frame.png'));
  assert.deepEqual([frame.readUInt32BE(16),frame.readUInt32BE(20)],result.size);
  assert.equal(result.proofFrames.length,6);
  for(const name of Object.values(result.artifacts))assert((await stat(file(name))).size>20);
  if(item.flags.includes('--glb')) {
    const glb=await readFile(file('model.glb'));
    assert.equal(glb.toString('ascii',0,4),'glTF');assert.equal(glb.readUInt32LE(8),glb.length);
  }
  let decodedFrames=0;
  if(item.flags.includes('--video')){
    const {stdout}=await execute(ffmpeg,['-v','error','-xerror','-i',file('shot.mp4'),'-map','0:v:0','-f','framemd5','-'],settings);
    const rows=stdout.split(/\r?\n/).filter(row=>/^0,/.test(row));
    assert(stdout.includes(result.size.join('x')));
    assert.equal(rows.length,result.frames);
    assert.notEqual(rows[0].split(',').at(-1),rows.at(-1).split(',').at(-1));
    decodedFrames=rows.length;
  }
  item.result=result;
  checks.push({id:item.id,frames:result.frames,decodedFrames,output:result.artifacts});
}
assert.deepEqual(scenes[2].objects,scenes[3].objects);
assert.deepEqual(scenes[2].camera,scenes[3].camera);
assert.notEqual(scenes[2].atmosphere,scenes[3].atmosphere);
const page=await readFile(input('scripts/studio-guide.html'),'utf8');
const html=page.replace('/*SHOT_LIST*/[]',()=>JSON.stringify(samples).replaceAll('<','\\u003c'));
await copyFile(path.resolve(picture),path.join(deck,'路线编辑.png'));
await writeFile(out('00_开始.html'),html,{flag:'wx'});
console.log(JSON.stringify({ok:true,checks},null,2));
