// Exercise desktop .blend import with an explicitly supplied local file.
// node scripts/blend-import-runtime-test.js FILE.blend NEW_OUTPUT_DIR
import assert from 'node:assert/strict';
import { _electron as electron } from 'playwright';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
if(!process.argv[2]||!process.argv[3])throw Error('Pass a local .blend and a fresh verification folder.');
const file=path.resolve(process.argv[2]),out=path.resolve(process.argv[3]);
await mkdir(out);
async function hash(){
  const sha=createHash('sha256');for await(const buf of createReadStream(file))sha.update(buf);
  return sha.digest('hex');
}
const original=await hash();
const root=process.cwd(),exe=process.env.PMS_EXECUTABLE,env={...process.env,
  PARTICLE_STUDIO_BACKGROUND:'1',PARTICLE_STUDIO_AUTOMATION:'0'};
delete env.ELECTRON_RUN_AS_NODE;
const app=await electron.launch({cwd:root,env,timeout:90000,
  executablePath:exe||path.join(root,'node_modules/electron/dist/electron.exe'),
  args:[...(exe?[]:['.']),'--particles=point','--user-data-dir='+path.join(out,'profile')]});
const errors=[];
try{
  const page=await app.firstWindow();page.setDefaultTimeout(60000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'||/GL_INVALID|shader error/i.test(m.text()))errors.push(m.text().slice(-600));});
  page.on('dialog',d=>d.accept());
  await page.waitForFunction(()=>window.particleStudio?.isReady());
  await page.locator('[data-workspace-mode="modeling"]').click();
  await page.waitForFunction(()=>particleStudio.getModelingStats()?.ready);
  const initial=await page.evaluate(()=>particleStudio.getModelingDocument().objects.map(o=>o.id));
  const input=page.locator('#modelGlbInput');
  assert((await input.getAttribute('accept')).includes('.blend'));
  await input.setInputFiles(file);
  await page.waitForFunction(()=>{
    const state=particleStudio.getModelingStats();
    return !state.busy&&(state.error||particleStudio.getModelingDocument().assets?.length);
  },null,{timeout:240000});
  const meta=await page.evaluate(()=>{
    const doc=particleStudio.getModelingDocument();
    return {objects:doc.objects.length,assets:doc.assets?.length,volumes:doc.volumes?.length,lights:doc.fixtures?.length,
      lens:doc.camera?.keys[0]?.fov,shift:[doc.filmShiftX,doc.filmShiftY],error:particleStudio.getModelingStats().error};
  });
  console.log('scene',meta);
  assert(!meta.error&&meta.assets);
  await page.waitForTimeout(1300);
  const data=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
  await writeFile(path.join(out,'desktop.png'),Buffer.from(data,'base64'));
  await page.locator('.mw-stage canvas').focus();
  await page.keyboard.press('Control+z');
  await page.waitForFunction(()=>!particleStudio.getModelingDocument().assets?.length);
  assert.deepEqual(await page.evaluate(()=>particleStudio.getModelingDocument().objects.map(o=>o.id)),initial);
  await page.keyboard.press('Control+y');
  await page.waitForFunction(()=>particleStudio.getModelingDocument().assets?.length);
  if(process.env.PMS_TEST_LIGHT==='1'){
    await page.locator('[data-studio-action="model-tab-touch"]').click();
    const start=page.locator('[data-studio-action="bake-light"]');
    await start.locator('xpath=ancestor::details/summary').click();
    await page.getByLabel('光照采样',{exact:true}).selectOption('16');
    const choose=page.waitForEvent('filechooser');await start.click();
    await (await choose).setFiles(file);
    await page.waitForFunction(()=>{
      const s=particleStudio.getModelingStats();
      return s.error||!s.busy&&s.lightCache?.active;
    },null,{timeout:300000});
    meta.cache=await page.evaluate(()=>particleStudio.getModelingStats().lightCache);
    assert.equal(meta.cache.active,true,await page.evaluate(()=>particleStudio.getModelingStats().error));
    await page.locator('.mw-stage canvas').focus();await page.keyboard.press('Control+z');
    await page.waitForFunction(()=>!particleStudio.getModelingDocument().lightCache);
    await page.keyboard.press('Control+y');
    await page.waitForFunction(()=>particleStudio.getModelingStats().lightCache?.active);
    await page.waitForTimeout(500);
    const baked=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
    await writeFile(path.join(out,'source-light.png'),Buffer.from(baked,'base64'));
  }
  const target=path.join(out,'copy.pms');
  await app.evaluate(({dialog},target)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:target});},target);
  const saved=await page.evaluate(()=>particleStudio.saveProject(true));assert(saved.ok,saved.error);
  const doc=JSON.parse(await readFile(target,'utf8'));
  assert(doc.modeling.standalone);
  if(meta.cache)assert.equal(doc.modeling.lightCache.samples,16);
  assert.equal(doc.appVersion,await app.evaluate(({app})=>app.getVersion()));
  assert.equal(doc.modeling.assets.length,meta.assets);
  assert.equal(original,await hash(),'source modified');
  assert.deepEqual(errors,[]);
  console.log('PASS: import, undo, redo, save, version and unchanged source',doc.appVersion);
  await writeFile(path.join(out,'results.json'),JSON.stringify({meta,errors,version:doc.appVersion},null,2));
}finally{await app.close();}
