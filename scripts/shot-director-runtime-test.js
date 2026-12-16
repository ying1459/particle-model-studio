import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, readdir, stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';
import ffmpeg from 'ffmpeg-static';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { animatedFixture } from './fixtures/shot-animated-glb.js';
import { inspectGlb } from '../src/modeling/glb-actor.js';
import { callStudio } from '../automation/client.js';

const root=fileURLToPath(new URL('../',import.meta.url));
const base=path.resolve(process.env.DIRECTOR_OUT||'verification/shot-director');
const tools=path.resolve(process.env.STUDIO_TOOLS||root,'automation');
await mkdir(base,{recursive:true});
const run=await mkdtemp(path.join(base,'api-'));
const file=name=>path.join(run,name);
const profile=file('profile'),connectionFile=path.join(profile,'connection.json');
const packaged=process.env.PMS_EXECUTABLE;
const env={...process.env,PARTICLE_STUDIO_BACKGROUND:'1',PARTICLE_STUDIO_AUTOMATION:'1',PARTICLE_STUDIO_CONNECTION:connectionFile};
delete env.ELECTRON_RUN_AS_NODE;
const app=await electron.launch({
  executablePath:packaged||path.join(root,'node_modules/electron/dist/electron.exe'),cwd:root,env,timeout:90000,
  args:[...(packaged?[]:['.']),'--user-data-dir='+profile,'--disable-renderer-backgrounding',
    '--disable-background-timer-throttling','--disable-backgrounding-occluded-windows']
});
const report={version:await app.evaluate(({app})=>app.getVersion()),run,checks:[],errors:[]};
const page=await app.firstWindow();
page.on('pageerror',e=>report.errors.push(e.message));
page.on('console',m=>{if(m.type()==='error')report.errors.push(m.text().slice(0,300));});
page.on('dialog',d=>{report.errors.push('Unexpected dialog: '+d.message());d.dismiss();});
const execute=promisify(execFile);
const call=(method,params)=>callStudio(method,params,{connectionFile});
const cli=async(...args)=>JSON.parse((await execute(process.execPath,[path.join(tools,'cli.js'),...args],
  {cwd:root,env,windowsHide:true,maxBuffer:4*1024*1024})).stdout).result;
const mcp=new Client({name:'shot-workflow-test',version:'1.0'});
const tool=(method,args={})=>mcp.callTool({name:'studio_'+method,arguments:args});
const rpc=async(method,args={})=>{
  const value=await tool(method,args);
  assert(!value.isError,value.content[0].text.slice(0,300));
  return JSON.parse(value.content[0].text);
};
function pass(text) {
  report.checks.push(text);
  console.log(text);
}
async function wait(job) {
  const start=Date.now();
  while(job.status==='running'&&Date.now()-start<120000){
    await delay(80);
    job=await call('scene_job',{id:job.id});
    if(job.progress)assert(job.progress.completed<=job.progress.frames);
  }
  assert.equal(job.status,'complete',JSON.stringify(job));
  assert.equal(job.bytes,(await stat(job.path)).size);
  return job;
}
const image=async(name,args={})=>{
  const info=await call('scene_preview',{...args,outputPath:file(name+'.png')});
  const png=await readFile(file(name+'.png'));
  assert.equal(png.toString('ascii',1,4),'PNG');
  assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[info.width,info.height]);
  return png;
};
const inputs=name=>path.join(root,'examples/shots/'+name+'.json');
const read=()=>call('scene_read');
const currentFrame=async()=>(await read()).samples[0].frame;
try {
  // Do not synthesize mouse clicks or call internal renderer methods. All work,
  // including readiness, must go through the same interface as an external agent.
  const start=Date.now();
  while (Date.now()-start<70000) {
    try{if((await call('status')).ready)break;}catch{}
    await delay(150);
  }
  assert((await cli('status')).ready,'desktop did not become ready');
  await mcp.connect(new StdioClientTransport({command:process.execPath,args:[path.join(tools,'mcp-server.js')],env,stderr:'pipe'}));
  assert.equal(mcp.getServerVersion().version,report.version);
  const catalog=await rpc('scene_catalog');
  assert(catalog.objects.some(item=>item.type==='asset'));
  assert.equal(catalog.templates.length,4);
  const reviewed=await rpc('scene_catalog',{support:'PCSS'});
  assert.equal(reviewed.matches,1);assert.equal(reviewed.results[0].state,'V');
  const missing=await cli('scene-catalog',JSON.stringify({support:'DLSS'}));
  assert.equal(missing.results[0].state,'N');
  pass('Shared evidence lookup distinguishes native shadow filtering from unsupported neural upscaling');
  const initial=await read();
  assert(!initial.active);
  assert.equal(initial.objects?.length??initial.recipe.objects.length,0);
  assert(!initial.recipe.preset&&catalog.draw&&catalog.world&&catalog.place&&catalog.unpack);
  const plan=JSON.parse(await readFile(inputs('product-turntable'),'utf8'));
  const dry=await rpc('scene_apply',{...plan,dryRun:true,revision:initial.revision});
  assert(dry.dryRun&&dry.frames===96&&dry.samples.length===3);
  assert.deepEqual(await read(),initial);
  const created=await cli('scene-apply','@'+inputs('product-turntable'));
  assert.equal(created.recipe.selected,'cycle');
  assert.equal(created.frames,96);
  assert(created.active);
  const rev=created.revision;
  assert.notEqual(rev,initial.revision);
  const invalid=await tool('scene_apply',{set:{waves:1},revision:initial.revision});
  assert(invalid.isError,'reject stale revision');
  await assert.rejects(call('scene_apply',{objects:[{id:'cycle',motion:{end:-1}}]}));
  await assert.rejects(call('scene_apply',{objects:[{id:'unknown'}]}));
  await assert.rejects(call('scene_apply',{set:{duration:10},remove:['unknown']}));
  assert.deepEqual(await read(),created);
  pass('CLI and MCP: discover, preflight without edits, create with JSON; reject stale or invalid edits');
  const samples={frames:[1,19,37,55,73,96],width:1920};
  const before=await image('product',samples);
  await assert.rejects(image('product',samples),e=>e.code==='FILE_EXISTS');
  const received=await tool('scene_preview',{frames:[49],width:640,revision:rev});
  assert.equal(received.content[1]?.type,'image',received.content[0]?.text);
  assert.equal(Buffer.from(received.content[1].data,'base64').readUInt32BE(16),640);
  assert.equal(await currentFrame(),49);
  await assert.rejects(call('scene_preview',{frames:[97]}));
  await assert.rejects(call('scene_preview',{subject:'missing'}));
  const viewInfo=await rpc('scene_preview',{frames:[49],width:360});
  assert(viewInfo.bounds[0].subjects.find(o=>o.id==='cycle').inside);
  const off=await call('scene_apply',{camera:{keys:[{time:0,position:[55,1.1,3],target:[55,.5,0]}]}});
  const flagged=await rpc('scene_preview',{frames:[1],width:360,revision:off.revision});
  assert(flagged.warnings.some(w=>w.includes('出画')));
  await call('undo');
  assert.deepEqual((await read()).recipe,created.recipe);
  const project=file('product.pms');
  await call('save_project',{path:project});
  const saved=JSON.parse(await readFile(project,'utf8'));
  assert(saved.modeling.standalone);
  const changed=await rpc('scene_apply',{objects:[{id:'cycle',color:'#d98050'}],set:{duration:5},camera:{keys:[]},frame:3,revision:rev});
  assert.equal(changed.frames,120);
  await call('undo');assert.deepEqual((await read()).recipe,created.recipe);
  await call('redo');assert.deepEqual((await read()).recipe,changed.recipe);
  await call('open_project',{path:project,confirm:true});
  assert.deepEqual((await read()).recipe,created.recipe);
  assert(before.equals(await image('product-reopened',samples)),'reopened sheet differs');
  assert.equal(await currentFrame(),49);
  pass('1-based preview frames, PNG replies, no-overwrite, one-step undo/redo, pixel-identical .pms reopen');
  const glb=file('standalone.glb');
  await wait(await rpc('scene_export',{path:glb,selectedOnly:true}));
  const binary=await readFile(glb);
  assert.equal(binary.toString('ascii',0,4),'glTF');
  assert.equal(binary.readUInt32LE(8),binary.length);
  await assert.rejects(call('scene_export',{path:glb}),e=>e.code==='FILE_EXISTS');
  await call('scene_apply',{template:'studio'});
  const imported=await rpc('scene_import',{path:glb,id:'local-actor',height:1.15});
  assert.equal(imported.assets.length,1);
  assert(!JSON.stringify(imported).includes('data:model'));
  await call('scene_apply',{objects:[{id:'local-actor',motion:{to:[1.25,0,0],spin:45}}],frame:45});
  const meshImage=await image('import',{frames:[45]});
  const linked=file('asset.pms');
  await rpc('save_project',{path:linked});
  await call('scene_apply',{template:'sunset'});
  await call('open_project',{path:linked,confirm:true});
  assert(meshImage.equals(await image('import-reopened',{frames:[45]})));
  pass('async GLB export, self-contained local import, actor path, embedded asset survives .pms round trip');
  await call('scene_apply',{template:'studio',set:{duration:3,fps:30,width:1080,height:1080}});
  const actorFile=file('animated.glb');
  await writeFile(actorFile,await animatedFixture());
  const link=await rpc('scene_import',{path:actorFile,id:'bend',height:1.7,position:[0,0,0]});
  assert.deepEqual(link.assets[0].clips.map(clip=>clip.name),['Turn','Reverse']);
  await assert.rejects(call('scene_apply',{objects:[{id:'bend',clip:2}]}));
  const framed=await rpc('scene_apply',{objects:[{id:'bend',motion:{to:[3,0,0],end:3},clip:1,stride:1}],
    compose:{subject:'bend',style:'follow'},frame:16});
  assert.equal(framed.recipe.camera.follow,'bend');
  assert(Math.abs(framed.recipe.camera.keys[0].target[0])<.75,'camera should frame deformed mesh, not double-count actor travel');
  const samplesB={frames:[1,16,31,46,61,76],width:1452};
  const b1=await image('animated',samplesB);
  const b0=await image('bend-original',{frames:[1]});
  const bHalf=await image('bend-reverse',{frames:[16]});
  assert(!b0.equals(bHalf),'skeletal clip not sampled');
  const baked=file('baked.glb');
  await wait(await call('scene_export',{path:baked,selectedOnly:true}));
  const data=await readFile(baked);
  const bakedDoc=inspectGlb(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength));
  assert(!bakedDoc.skins&&!bakedDoc.animations&&!bakedDoc.meshes[0].primitives[0].targets);
  const acc=bakedDoc.accessors[bakedDoc.meshes[0].primitives[0].attributes.POSITION];
  const bakedWidth=(acc.max[0]-acc.min[0])*(bakedDoc.nodes.find(n=>n.mesh===0).scale?.[0]??1);
  assert(Math.abs(bakedWidth-1.1633)<.01,'baked GLB does not match the sampled two-joint pose');
  await call('save_project',{path:file('animated.pms')});
  await call('scene_apply',{template:'studio'});
  await call('open_project',{path:file('animated.pms'),confirm:true});
  assert(b1.equals(await image('animated-reopened',samplesB)));
  pass('two-joint GLB: clip selection, distance sync, camera framing, pose baking and deterministic re-open');
  const follow=await cli('scene-apply','@'+inputs('blue-tracking'));
  assert.equal(follow.recipe.camera.follow,'walk-a');
  await image('blue',{frames:[1,37,73,108,145,180],width:1920});
  await image('walk-a',{subject:'walk-a',frames:[1,7,13,19,25,31],width:1440});
  await call('scene_apply',{template:'sunset',frame:79});
  await image('shore',{frames:[79],width:1920});
  await image('walk-b',{subject:'walk-b',frames:[79,84,89,94,99,104],width:1440});
  assert.equal(await currentFrame(),79);
  const keep=file('preserve.mp4');
  await writeFile(keep,'prior output');
  const job=await call('scene_export',{path:keep,overwrite:true});
  await assert.rejects(call('scene_export',{path:file('parallel.mp4')}));
  const cancelled=await rpc('scene_cancel',{id:job.id});
  assert.equal(cancelled.status,'cancelled');
  assert.equal(await readFile(keep,'utf8'),'prior output');
  assert.equal(await currentFrame(),79);
  pass('alternate tracking shot, full scene + isolated gait checks, cancel MP4 preserves original file');
  await call('open_project',{path:project,confirm:true});
  const video=await wait(await rpc('scene_export',{path:file('product.mp4')}));
  assert.equal(video.timing.frames,96);
  const decoded=await execute(ffmpeg,['-hide_banner','-v','error','-i',video.path,'-map','0:v:0','-f','framemd5','-'],{windowsHide:true});
  const rows=decoded.stdout.split(/\r?\n/).filter(s=>/^0,/.test(s));
  assert.equal(rows.length,96);
  assert.match(decoded.stdout,/1280x640/);
  assert.notEqual(rows[0].split(',').at(-1),rows.at(-1).split(',').at(-1));
  assert.equal(await currentFrame(),49);
  assert(!(await readdir(run)).some(name=>name.startsWith('.particle-')||name.includes('.partial.')));
  report.video=video.timing;
  // In a second native project, use only general-purpose primitives. Prove
  // that AI tools drive the same learned dynamics, light comparison and
  // occlusion analysis as manual editing, with no scripts loaded into a scene.
  const forgePath=path.join(root,'examples/forge');
  const drape=JSON.parse(await readFile(path.join(forgePath,'drape.json'),'utf8'));
  const source=await read();
  const proposal=await rpc('scene_apply',{...drape,dryRun:true,revision:source.revision});
  assert(proposal.build.neuralPoints>0);
  assert.deepEqual(await read(),source);
  const done=await rpc('scene_apply',{...drape,revision:source.revision});
  const dyn=await rpc('scene_preview',{frames:[1,31,55],width:1056,audit:true,revision:done.revision});
  const end=dyn.bounds.at(-1).physics.bodies[0];
  assert(end.accepted>20&&end.energySaved>0);
  assert(dyn.bounds.every(b=>b.tone.mean>.001&&b.visibility?.projected>0));
  const lightStudy=await rpc('scene_preview',{frames:[42],looks:[{}, {lightAngle:73}],width:1280,revision:done.revision});
  assert.notDeepEqual(lightStudy.bounds[0].tone,lightStudy.bounds[1].tone);
  assert.equal((await read()).revision,done.revision);
  assert.equal(await currentFrame(),drape.frame);
  pass('MCP: no-template modeling, learned solver, same-frame relighting and GPU visibility metrics');
  const kit=JSON.parse(await readFile(path.join(forgePath,'rotor.pmskit'),'utf8'));
  const fan=JSON.parse(await readFile(path.join(forgePath,'fan.json'),'utf8'));
  const applied=await rpc('scene_apply',{...fan,components:kit.components});
  assert.equal(applied.build.instances,106);
  const patch=JSON.parse(await readFile(path.join(forgePath,'fan-edit.json'),'utf8'));
  const newFan=await rpc('scene_apply',patch);
  assert.equal(newFan.build.instances,81);
  assert.equal(newFan.recipe.objects.find(o=>o.id==='wheel').params[0].value,3);
  assert((await tool('scene_apply',{removeComponents:['guard']})).isError);
  assert.deepEqual(await read(),newFan);
  await image('kit-view',{frames:[1,41,81],width:960,audit:true});
  pass('MCP: parametric kit, local overrides, invalid reference leaves active recipe unchanged');
  const sketch={blank:true,world:{sky:'gradient',surface:'floor'},draw:[
    {id:'slab',kind:'box',height:.24,points:[[-2,-1],[2,1]]},
    {id:'post',kind:'cylinder',height:2,points:[[0,0],[.17,0]]}
  ],place:[{id:'post',reference:'slab',side:'above',gap:.12}],revision:newFan.revision};
  assert.equal((await rpc('scene_apply',{...sketch,dryRun:true})).actors,2);
  assert.deepEqual(await read(),newFan);
  const study=await rpc('scene_apply',sketch);
  assert(!study.recipe.preset);
  assert(Math.abs(study.recipe.objects[1].position[1]-.36)<.0001);
  const repeated=await rpc('scene_apply',{objects:[{id:'post',position:[-1,.36,0],repeat:[{count:3,space:'assembly',step:[1,0,0]}]}]});
  const split=await rpc('scene_apply',{unpack:{id:'post',copy:2},revision:repeated.revision});
  assert.equal(split.actors,4);
  assert.equal(split.recipe.world.sky,'gradient');assert(!split.recipe.preset);
  await image('partial-unpack',{frames:[1],width:960,audit:true});
  const groupIds=split.recipe.objects.slice(0,2).map(o=>o.id);
  const selection=await wait(await rpc('scene_export',{path:file('group.glb'),objects:groupIds,origin:'base'}));
  assert.deepEqual(selection.timing.objects,groupIds);
  assert.equal(selection.timing.origin,'base');
  assert.equal((await read()).revision,split.revision);
  pass('MCP: export only named parts at a shared base without editing the shot');
  pass('MCP: draw and place from no template, dry-run, world-only controls and single copy extraction');
  pass('MP4 via native renderer + independent ffmpeg decode of all frames, playhead restored');
  assert.deepEqual(report.errors,[]);
  report.ok=true;
} finally {
  await mcp.close().catch(()=>{});
  await app.close();
  await writeFile(file('report.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report));
}
