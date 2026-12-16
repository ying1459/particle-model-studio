// Desktop integration smoke test. Uses the actual renderers and save handlers,
// replacing only the OS file chooser in this isolated, temporary application.
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, writeFile, readFile, stat } from 'node:fs/promises';
import { _electron } from 'playwright';
import { applyShotPlan } from '../src/core/shot-director.js';
import { clipProject, readReel, reelPlan } from '../src/core/reel.js';

await mkdir('verification',{recursive:true});
const out=path.resolve(await mkdtemp('verification/production-'));
const fixture=JSON.parse(await readFile('examples/forge/ink-vessel.json','utf8'));
const model=applyShotPlan(null,fixture);
const target=path.join(out,'测试 造型.pms'),source=path.join(out,'薄墨.pms'),dest=path.join(out,'剪辑.pmsreel');
const doc=clipProject({model});
await writeFile(target,JSON.stringify(doc));
await writeFile(source,JSON.stringify(clipProject({model:applyShotPlan(model,{set:{washKey:.61,exposure:.89}})})));
const start=await stat(target);
const executable=process.argv[2]?path.resolve(process.argv[2]):undefined;
const issues=[];
const execute=promisify(execFile);
async function command(tool,...args){
  const {stdout}=await execute(process.execPath,[path.resolve('automation',tool+'.js'),...args],
    {windowsHide:true,timeout:120000,maxBuffer:4*1024*1024});
  const report=JSON.parse(stdout);
  assert.equal(report.ok,true);
  return report;
}

// Use the supported CLI from disk instead of duplicating its patch logic.
// This exact transfer is performed in the UI below. Changes must agree
// even when a user excludes the source's light and camera settings.
const snippet=path.join(out,'笔墨.pmslook'),copy=path.join(out,'命令行副本.pms');
await command('look','--extract',source,'--out',snippet);
const args=['--apply',snippet,'--to',target,'--groups','ink'];
const check=await command('look',...args,'--check');
assert.equal(check.count,1);
await assert.rejects(stat(copy),{code:'ENOENT'});
const applied=await command('look',...args,'--out',copy);
assert.deepEqual(applied.groups,check.groups);
const modified=JSON.parse(await readFile(copy,'utf8'));
assert.deepEqual(modified,JSON.parse(JSON.stringify({...doc,modeling:{...doc.modeling,washKey:.61}})));
await assert.rejects(command('look',...args,'--out',target));
assert.equal(await readFile(target,'utf8'),JSON.stringify(doc));
const open=file=>_electron.launch({
  ...(executable?{executablePath:executable}:{}),
  args:[...(executable?[]:[process.cwd()]),'--user-data-dir='+path.join(out,'profile'),file],
  env:{...process.env,PARTICLE_STUDIO_AUTOMATION:'0',PARTICLE_STUDIO_BACKGROUND:'1'},timeout:45000
});
async function run(file,test){
  const app=await open(file);
  try{
    const p=await app.firstWindow();p.setDefaultTimeout(32000);
    p.on('pageerror',e=>issues.push(e.message));p.on('dialog',d=>d.accept());
    await app.evaluate(({dialog},folder)=>{
      dialog.showSaveDialog=async(_window,opts)=>({canceled:false,
        filePath:folder+(opts.filters[0].extensions.includes('mp4')?'/film.mp4':'/剪辑.pmsreel')});
      dialog.showMessageBoxSync=()=>1;
    },out);
    const btn=id=>p.locator('[data-studio-action="'+id+'"]').first().click();
    await test(p,btn);
  }finally{await app.close({timeout:8000}).catch(()=>app.process().kill());}
}
await run(target,async(p,btn)=>{
  await p.waitForFunction(()=>window.particleStudio?.getModelingStats()?.ready&&particleStudio.getModelingStats().active);
  assert.equal(await p.locator('#projectName').textContent(),path.basename(target));
  const state=()=>p.evaluate(()=>particleStudio.getModelingDocument());
  const before=await state();
  await btn('shot-proof');await p.locator('[data-studio-action=proof-jump]').first().waitFor();
  const marks=await p.locator('[data-studio-action=proof-jump]').allTextContents();
  assert(marks.some(v=>v.includes('停驻开始')));assert(marks.some(v=>v.includes('停驻结束')));
  await btn('proof-even');await p.waitForFunction(()=>document.querySelector('[data-studio-action=proof-even]')?.getAttribute('aria-pressed')==='true');
  await p.keyboard.press('Escape');
  await btn('effect-shelf');await p.locator('.es-import input').setInputFiles(source);
  await p.waitForFunction(()=>document.querySelector('.es-images.es-compare')&&document.querySelector('.es-wait').hidden);
  await p.locator('[data-group="light"]').uncheck();
  await p.waitForFunction(()=>document.querySelector('.es-wait').hidden);
  assert.deepEqual(await state(),before);
  await btn('look-apply');await p.locator('.effect-shelf').waitFor({state:'detached'});
  const result=await state();
  assert.equal(result.washKey,modified.modeling.washKey);
  assert.equal(result.exposure,before.exposure);
  await btn('undo');assert.deepEqual(await state(),before);
  await btn('model-tab-export');await btn('model-reel');
  await p.waitForFunction(()=>document.querySelectorAll('.rp-clip img[src]').length===1);
  await p.locator('.rp-file').setInputFiles(source);
  await p.waitForFunction(()=>document.querySelectorAll('.rp-clip img[src]').length===2);
  await btn('reel-up');
  assert.equal(await p.locator('.rp-clip strong').first().textContent(),'薄墨');
  await btn('reel-undo');await btn('reel-save');
  await p.waitForFunction(()=>document.querySelector('.reel-panel footer output').textContent.includes('已保存组片'));
  assert.equal(reelPlan(readReel(JSON.parse(await readFile(dest,'utf8')))).frames,480);
});
assert.equal((await stat(target)).mtimeMs,start.mtimeMs);
await run(dest,async(p,btn)=>{
  await p.waitForFunction(()=>document.querySelectorAll('.rp-clip img[src]').length===2);
  const seek=async value=>{await p.locator('.rp-controls input').fill(String(value));await p.locator('.rp-controls input').blur();};
  await seek(5);await btn('reel-out');await seek(9);await btn('reel-out');
  assert.equal(await p.locator('.rp-controls input').getAttribute('max'),'9');
  await p.locator('.rp-size select').selectOption('960x540');
  await btn('reel-export');
  await p.waitForFunction(()=>document.querySelector('.reel-panel footer output').textContent.startsWith('已输出 9 帧'),null,{timeout:60000});
  const size=(await stat(path.join(out,'film.mp4'))).size;
  assert(size>5000);
  await btn('reel-export');
  await p.waitForFunction(()=>document.querySelector('.reel-panel footer output').textContent.includes('不覆盖已有作品'));
  assert.equal((await stat(path.join(out,'film.mp4'))).size,size);
  await btn('reel-edit');await p.waitForFunction(()=>particleStudio.getModelingStats().active);
  assert.equal((await p.evaluate(()=>particleStudio.getModelingDocument())).washKey,.61);
});
assert.deepEqual(issues,[]);
// A reel saved by the desktop must be usable without the editor session.
// Split -> repack checks full, untrimmed shots. Cuts stay in the .pmsreel.
const split=path.join(out,'重编镜头'),repacked=path.join(out,'重编.pmsreel');
const original=await command('reel','--check',dest);
const separated=await command('reel','--split',dest,'--out',split);
assert.deepEqual(separated.cuts,original.cuts);
await command('reel','--pack',split,'--out',repacked);
const unpack=async file=>readReel(JSON.parse(await readFile(file,'utf8')));
const models=async file=>(await unpack(file)).clips.map(c=>c.model);
assert.deepEqual(await models(repacked),await models(dest));
const proof=path.join(out,'节点核对');
const report=await command('reel','--render',dest,'--out',proof,'--nodes',...(executable?['--app',executable]:[]));
assert.deepEqual(report.cuts,original.cuts);
assert(!report.artifacts.video);
assert((await stat(path.join(proof,report.artifacts.proof))).size>1000);
const atlas=await readFile(path.join(proof,report.artifacts.nodes),'utf8');
for(const cut of original.cuts)assert(atlas.includes(cut.name));
assert(!atlas.includes(out)&&!atlas.includes('data:model/'));
assert.equal((await stat(target)).mtimeMs,start.mtimeMs);
console.log(JSON.stringify({ok:true,out,checks:[
  'look-cli-ui-parity','file-open','moment-proof','look-preview','selective-undo','reorder','save','reopen',
  'trim','encode','no-overwrite','edit-copy','reel-cli-roundtrip','offline-atlas'
]}));
