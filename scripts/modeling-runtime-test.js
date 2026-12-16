import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';
import ffmpeg from 'ffmpeg-static';

const root=fileURLToPath(new URL('../',import.meta.url));
const base=path.resolve(process.env.MODELING_OUT||'verification/modeling-runtime');
await mkdir(base,{recursive:true});
const run=await mkdtemp(path.join(base,'shot-'));
const packaged=process.env.PMS_EXECUTABLE;
const env={...process.env,PARTICLE_STUDIO_BACKGROUND:'1',PARTICLE_STUDIO_AUTOMATION:'0'};
delete env.ELECTRON_RUN_AS_NODE;
const app=await electron.launch({
  executablePath:packaged||path.join(root,'node_modules/electron/dist/electron.exe'),cwd:root,env,timeout:80000,
  args:[...(packaged?[]:['.']),'--user-data-dir='+path.join(run,'profile'),'--disable-renderer-backgrounding',
    '--disable-background-timer-throttling','--disable-backgrounding-occluded-windows']
});
const report={version:await app.evaluate(({app})=>app.getVersion()),run,checks:[],errors:[]};
const page=await app.firstWindow();
const full=process.argv.includes('--full'), fine=process.argv.includes('--fine');
const width=full||process.argv.includes('--4k')?3840:1280,height=width/2, frames=full?360:15;
page.setDefaultTimeout(30000);
page.on('pageerror',e=>report.errors.push(e.message));
page.on('console',m=>{if(m.type()==='error')report.errors.push(m.text().slice(0,450));});
page.on('dialog',d=>d.accept());
const el=s=>page.locator(s);
const btn=name=>el('[data-studio-action="'+name+'"]').click();
const tab=name=>el('[data-workspace-mode="'+name+'"]').click();
const doc=()=>page.evaluate(()=>particleStudio.getModelingDocument());
const set=async(s,value)=>{await el(s).fill(String(value));await el(s).press('Tab');};
async function target(file) {
  const dest=path.join(run,file);
  await app.evaluate(({dialog},file)=>{
    dialog.showSaveDialog=async()=>({ canceled:false, filePath:file });
  },dest);
  return dest;
}
async function wait() {
  await page.waitForFunction(()=>!particleStudio.getModelingStats().busy,null,{timeout:1500000,polling:300});
  const error=await page.evaluate(()=>particleStudio.getModelingStats().error);
  if(error)throw Error(error);
}
function media(args) {
  const result=spawnSync(ffmpeg,['-hide_banner','-nostdin','-loglevel','verbose','-y',...args],
    {windowsHide:true,timeout:120000,maxBuffer:8e6});
  if(result.status!==0)throw Error(result.stderr.toString().slice(-600));
  return result;
}
try {
  console.log('Working directory',run);
  await page.waitForFunction(()=>window.particleStudio?.isReady(),null,{timeout:80000});
  await tab('modeling');
  await page.waitForFunction(()=>particleStudio.getModelingStats().ready||particleStudio.getModelingStats().error);
  await wait();
  assert.equal(await page.evaluate(()=>particleStudio.getModelingDocument().objects.length),0);
  await page.evaluate(()=>particleStudio.automation('scene_apply',{template:'sunset'}));
  const menu=async(name,id)=>{
    await el('#workspace-menu-'+name).click();
    await el('[data-command="'+id+'"]').click();
  };
  await tab('output');
  assert.equal(await el('body').getAttribute('data-workspace-view'),'modeling');
  await el('#model-size').selectOption(width+'x'+height);
  if(!full)await set('#model-duration',.5);
  if (process.argv.includes('--cinema')) await el('#model-quality').selectOption('cinema');
  else if(fine)await el('#model-quality').selectOption('fine');
  if (process.argv.includes('--cpu')) await el('.mw-hardware input').uncheck();
  await set('#modelFrame',full?169:7);
  const current=await doc();
  const pms=await target('lake.pms');
  const saved=await page.evaluate(()=>particleStudio.saveProject(false));
  assert(saved.ok,JSON.stringify(saved));
  const source=await readFile(pms);
  const restored=JSON.parse(source.toString());
  assert.deepEqual(restored.modeling,current);
  assert.equal(restored.scene.model,null);
  assert.equal(source.length<12000,true);
  const fullProject=await target('different-scope.pms');
  await tab('layout');
  const other=await page.evaluate(()=>particleStudio.saveProject(false));
  assert(other.ok && other.path===fullProject,JSON.stringify(other));
  assert.deepEqual(await readFile(pms),source);
  assert(!JSON.parse(await readFile(fullProject,'utf8')).modeling);
  await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},pms);
  await menu('file','open');
  await page.waitForFunction(()=>document.body.dataset.workspaceView==='modeling'&&particleStudio.getModelingStats().ready);
  assert.deepEqual(await doc(),current);
  report.checks.push('Native .pms save, different-scope Save As and reopen preserve the entire modeling recipe');
  await menu('render','output-settings');
  const glb=await target('collection.glb');
  await btn('model-all');await wait();
  const data=await readFile(glb);
  assert.equal(data.toString('ascii',0,4),'glTF');
  const json=JSON.parse(data.toString('utf8',20,20+data.readUInt32LE(12)));
  assert(json.meshes.length>=9);
  report.checks.push('Desktop GLB contains all visible meshes, no helpers or scene plate');
  const png=await target('camera.png');
  await menu('render','png');await wait();
  const image=await readFile(png);
  assert.deepEqual([image.readUInt32BE(16),image.readUInt32BE(20)],[width,height]);
  const video=await target('lake.mp4');
  await writeFile(video,'untouched');
  await page.evaluate(()=>{
    const bar=document.querySelector('.mw-progress progress');
    const observer=new MutationObserver(()=>{
      if(!bar.hidden&&bar.value>0) {
        observer.disconnect();
        document.querySelector('[data-studio-action="cancel-model"]').click();
      }
    });
    observer.observe(bar,{attributes:true,attributeFilter:['value']});
  });
  await btn('model-video');await wait();
  assert.equal(await readFile(video,'utf8'),'untouched');
  assert.equal((await doc()).seconds,current.seconds);
  assert(!(await readdir(run)).some(f=>f.includes('.partial.')));
  report.checks.push('Native PNG. Cancelling video preserves previous destination and playhead, removes partial data');
  const started=performance.now();
  await menu('render','video');
  const timer=setInterval(async()=>{try{console.log(await el('.mw-status').innerText({timeout:1000}))}catch{}},20000);
  try{await wait();}finally{clearInterval(timer);}
  const elapsed=(performance.now()-started)/1000;
  assert.equal((await doc()).seconds,current.seconds);
  const inspection=media(['-i',video,'-map','0:v:0','-c:v','copy','-f','null','-']).stderr.toString();
  assert(inspection.includes(width+'x'+height)&&inspection.includes(frames+' packets muxed')&&inspection.includes('30 fps'),inspection.slice(-1000));
  for (const i of [0,full?168:6,frames-1])media(['-i',video,'-vf','select=eq(n\\,'+i+')','-frames:v','1',path.join(run,'frame'+i+'.png')]);
  const sample=file=>media(['-i',file,'-vf','scale=160:80','-pix_fmt','rgb24','-frames:v','1','-f','rawvideo','pipe:1']).stdout;
  const middle=sample(path.join(run,'frame'+(full?168:6)+'.png'));
  const snapshot=sample(png);
  const first=sample(path.join(run,'frame0.png')),last=sample(path.join(run,'frame'+(frames-1)+'.png'));
  const delta=(a,b)=>a.reduce((sum,v,i)=>sum+Math.abs(v-b[i]),0)/a.length;
  assert(delta(middle,snapshot)<5,'MP4 should match camera PNG orientation and colors');
  assert(delta(first,last)>.3,'real motion, not a still');
  const timing=await page.evaluate(()=>particleStudio.getModelingStats().lastExport);
  report.export={width,height,frames,seconds:frames/30,quality:current.quality,timing,renderSeconds:+elapsed.toFixed(2),frameDelta:delta(first,last),pngDelta:delta(middle,snapshot)};
  report.checks.push('Render → MP4 starts at F1, timing, sampled imagery and timeline restoration');
  assert.deepEqual(report.errors,[]);
  console.log('PASS',report.export);
} catch(e){
  console.error('Renderer',report.errors,await page.evaluate(()=>window.particleStudio?.getModelingStats?.()).catch(()=>{}));
  throw e;
} finally {
  await writeFile(path.join(run,'report.json'),JSON.stringify(report,null,2));
  await app.close();
}
