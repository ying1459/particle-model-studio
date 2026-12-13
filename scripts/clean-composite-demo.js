import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
await mkdir(path.join(root,'exports'),{recursive:true});
const out=await mkdtemp(path.join(root,'exports','observatory-'));
const packaged=process.argv.includes('--packaged'),render=process.argv.includes('--render');
const env={...process.env,PARTICLE_STUDIO_BACKGROUND:'1',PARTICLE_STUDIO_AUTOMATION:'0'};delete env.ELECTRON_RUN_AS_NODE;
const app=await electron.launch({executablePath:path.join(root,packaged?'release/win-unpacked/Particle Model Studio.exe':'node_modules/electron/dist/electron.exe'),args:[...(packaged?[]:['.']),`--user-data-dir=${path.join(out,'profile')}`],cwd:root,env,timeout:60000});
const errors=[];
try{
  const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));
  await page.waitForFunction(()=>window.particleStudio?.isReady(),null,{timeout:90000});
  await page.getByRole('tab',{name:'实景合成',exact:true}).click();
  await page.locator('[data-action="demo"]').click();
  await page.waitForFunction(()=>!particleStudio.getCompositeStats().exporting&&particleStudio.getLiveCompositeDocument().graph.nodes.some(n=>n.id==='fx-preview'),null,{timeout:60000});
  const doc=await page.evaluate(()=>particleStudio.getLiveCompositeDocument());
  assert.equal(doc.assets.length,1);assert.equal(doc.assets[0].extension,'mp4');
  const sourceHash=createHash('sha256').update(Buffer.from(doc.assets[0].dataUrl.split(',')[1],'base64')).digest('hex');
  const expected=createHash('sha256').update(await readFile(path.join(root,'public/studio-demo/observatory.mp4'))).digest('hex');
  assert.equal(sourceHash,expected,'demo must load the original observatory plate');
  for(const [name,target] of [['00-original-plate','plate'],['01-generated-particles','fx-preview'],['02-composite','output']]){
    const data=await page.evaluate(target=>particleStudio.renderCompositeFrame(0,1280,720,target),target);
    await writeFile(path.join(out,`${name}.png`),Buffer.from(data.split(',')[1],'base64'));
  }
  await page.locator('.lc-resolution').selectOption('1280x720');
  await page.locator('.lc-fps').fill('29.97');await page.locator('.lc-fps').dispatchEvent('change');
  await app.evaluate(({dialog},out)=>{dialog.showSaveDialog=async(_owner,options)=>({canceled:false,filePath:`${out}/observatory.${options.filters[0].extensions[0]}`});},out.replaceAll('\\','/'));
  const saved=await page.evaluate(()=>particleStudio.saveProject(true));assert(saved.ok,saved.error);
  if(render){
    await page.locator('[data-action="video"]').click();
    await page.waitForFunction(()=>!particleStudio.getCompositeStats().exporting,null,{timeout:300000});
    assert((await page.locator('.lc-export-status').textContent()).startsWith('已保存：'));
    assert((await stat(path.join(out,'observatory.mp4'))).size>10000);
  }
  assert.deepEqual(errors,[]);
  const result={ok:true,packaged,version:await app.evaluate(({app})=>app.getVersion()),sourceHash,nodes:doc.graph.nodes.length,video:render?'observatory.mp4':null,project:path.basename(saved.path),width:1280,height:720,fps:29.97,duration:doc.duration,frames:Math.round(doc.duration*29.97),audio:false,errors,out};
  await writeFile(path.join(out,'report.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
}finally{await app.close();}
