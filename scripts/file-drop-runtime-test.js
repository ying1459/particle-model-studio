import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import ffmpeg from 'ffmpeg-static';
import {_electron as electron} from 'playwright';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),out=path.join(root,'verification','file-drop');
await mkdir(out,{recursive:true});const run=await mkdtemp(path.join(out,'run-')),packaged=process.argv.includes('--packaged');
const paths={};
for(const name of ['a.OBJ','b.obj']){paths[name]=path.join(run,name);await writeFile(paths[name],'o Triangle\nv -1 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');}
paths.video=path.join(run,'video.mp4');const ff=spawnSync(ffmpeg,['-hide_banner','-loglevel','error','-n','-f','lavfi','-i','color=c=red:s=64x64:r=4:d=1','-c:v','libx264','-pix_fmt','yuv420p',paths.video],{windowsHide:true});assert.equal(ff.status,0,ff.stderr?.toString());
const env={...process.env,PARTICLE_STUDIO_BACKGROUND:'1',PARTICLE_STUDIO_AUTOMATION:'0'};delete env.ELECTRON_RUN_AS_NODE;
let app,accept=true;const errors=[],checks=[];
try{
  app=await electron.launch({executablePath:path.join(root,packaged?'release/win-unpacked/Particle Model Studio.exe':'node_modules/electron/dist/electron.exe'),args:[...(packaged?[]:['.']),`--user-data-dir=${path.join(run,'profile')}`],cwd:root,env,timeout:60000});
  const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>accept?d.accept():d.dismiss());
  await page.waitForFunction(()=>window.particleStudio?.isReady(),null,{timeout:90000});
  await page.evaluate(()=>{const input=document.createElement('input');input.type='file';input.multiple=true;input.id='drop-test-files';input.hidden=true;document.body.append(input);});
  for(const [name,color] of [['red.png','red'],['green.png','lime'],['blue.png','blue']]){
    paths[name]=path.join(run,name);const data=await page.evaluate(color=>{const c=document.createElement('canvas');c.width=c.height=64;const x=c.getContext('2d');x.fillStyle=color;x.fillRect(0,0,64,64);return c.toDataURL();},color);await writeFile(paths[name],Buffer.from(data.split(',')[1],'base64'));
  }
  const drop=async(files,selector='body')=>{
    await page.locator('#drop-test-files').setInputFiles(files);
    await page.evaluate(selector=>{const dt=new DataTransfer();for(const file of document.querySelector('#drop-test-files').files)dt.items.add(file);const target=document.querySelector(selector);for(const type of ['dragenter','dragover','drop'])target.dispatchEvent(new DragEvent(type,{dataTransfer:dt,bubbles:true,cancelable:true}));},selector);
    await page.waitForFunction(()=>!particleStudio.getFileDropState().busy&&particleStudio.getFileDropState().result!==null,null,{timeout:90000});
    return page.evaluate(()=>particleStudio.getFileDropState().result);
  };
  const originalCount=(await page.evaluate(()=>particleStudio.getSceneModels())).models.length;
  assert.equal((await drop([paths['a.OBJ'],paths['b.obj']],'#dropZone')).count,2);
  assert.equal((await page.evaluate(()=>particleStudio.getSceneModels())).models.length,originalCount+2);
  assert(!(await page.locator('#dropZone').evaluate(e=>e.classList.contains('dragging'))));
  assert(!(await page.locator('.file-drop-overlay').isVisible()));checks.push('global multi-model drop appends instead of replacing; overlay dismisses');
  assert.equal((await drop([paths['red.png']])).count,1);assert((await page.evaluate(()=>particleStudio.captureProject())).scene.imageSplat);checks.push('image drop imports the 3D image point cloud');
  assert.equal((await drop([paths.video])).count,1);assert.equal((await page.evaluate(()=>particleStudio.captureProject())).scene.videoPlanes.items.length,1);checks.push('video drop imports a 3D video plane');
  await page.getByRole('tab',{name:'实景合成',exact:true}).click();await page.evaluate(()=>particleStudio.setLiveCompositeDocument());
  assert.equal((await drop([paths['red.png'],paths['green.png'],paths['blue.png']],'.lc-stage')).count,3);
  let graph=await page.evaluate(()=>particleStudio.getLiveCompositeDocument());assert.equal(graph.assets.length,3);assert.equal(graph.graph.nodes.filter(n=>n.type==='media').length,3);
  assert(graph.graph.edges.some(e=>e.to==='output'&&e.from.startsWith('merge-')));
  await page.evaluate(()=>particleStudio.renderCompositeFrame(0,64,64));checks.push('multiple composite images fill input slots and auto-connect extra layers');
  const oldPlate=graph.graph.nodes.find(n=>n.id==='plate').params.asset;
  await page.locator('#drop-test-files').setInputFiles(paths['blue.png']);
  await page.evaluate(()=>{const dt=new DataTransfer();dt.items.add(document.querySelector('#drop-test-files').files[0]);for(const type of ['dragenter','dragover'])document.querySelector('.lc-node[data-id="plate"]').dispatchEvent(new DragEvent(type,{dataTransfer:dt,bubbles:true,cancelable:true}));});
  assert(await page.locator('.file-drop-overlay').isVisible());assert(await page.locator('.lc-node[data-id="plate"]').evaluate(e=>e.classList.contains('file-drop-target')));
  await app.evaluate(async({BrowserWindow})=>{await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});});await page.waitForTimeout(150);
  const screenshot=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG().toString('base64'));await writeFile(path.join(out,packaged?'drag-target-packaged.png':'drag-target.png'),Buffer.from(screenshot,'base64'));
  assert.equal((await drop([paths['blue.png']],'.lc-node[data-id="plate"]')).count,1);
  graph=await page.evaluate(()=>particleStudio.getLiveCompositeDocument());assert.notEqual(graph.graph.nodes.find(n=>n.id==='plate').params.asset,oldPlate);assert.equal(graph.graph.nodes.filter(n=>n.type==='media').length,3);
  await page.locator('.lc-graph').press('Control+z');assert.equal((await page.evaluate(()=>particleStudio.getLiveCompositeDocument())).graph.nodes.find(n=>n.id==='plate').params.asset,oldPlate);checks.push('dropping on a media node replaces only that input; undo restores it');
  const projectPath=path.join(run,'拖入 工程 [测试].pms');await writeFile(projectPath,JSON.stringify(await page.evaluate(()=>particleStudio.captureProject())));
  await app.evaluate(({dialog})=>{dialog.showOpenDialog=async()=>{throw new Error('Dropped project must not open a file picker');};});
  await page.locator('#drop-test-files').setInputFiles(projectPath);
  assert.equal(await page.evaluate(()=>electronAPI.getPathForFile(document.querySelector('#drop-test-files').files[0])),projectPath);
  accept=false;assert((await drop([projectPath])).cancelled);accept=true;
  const opened=await drop([projectPath]);assert(opened.ok);assert.equal(opened.mode,'project');
  assert((await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].getTitle())).includes('拖入 工程 [测试]'));checks.push('native-path PMS drop uses existing streaming open flow without a picker; replacement can be cancelled');
  assert.match((await drop([projectPath,paths['a.OBJ']])).error,/单独/);
  const url=page.url(),bad=path.join(run,'notes.txt');await writeFile(bad,'not a scene');assert.match((await drop([bad])).error,/没有可导入/);assert.equal(page.url(),url);checks.push('ambiguous project batches and unsupported files do not import or navigate');
  await page.evaluate(()=>{const event=new DragEvent('drop',{bubbles:true,cancelable:true});Object.defineProperty(event,'dataTransfer',{value:{types:['Files'],files:[],items:[{webkitGetAsEntry:()=>({isDirectory:true,name:'folder'})}]}});document.body.dispatchEvent(event);});
  assert.match((await page.evaluate(()=>particleStudio.getFileDropState().result)).error,/目录/);
  assert(await page.evaluate(()=>{const dt=new DataTransfer();dt.setData('text/plain','keep native text drag');const event=new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true});document.body.dispatchEvent(event);return !event.defaultPrevented;}));checks.push('directories report an actionable error; text drags remain native');
  await app.evaluate(({dialog},run)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:run+'/busy.mp4'});},run.replaceAll('\\','/'));
  await page.getByRole('tab',{name:'实景合成',exact:true}).click();await page.locator('.lc-duration').fill('120');await page.locator('.lc-duration').dispatchEvent('change');
  await page.locator('[data-action="video"]').click();await page.waitForFunction(()=>particleStudio.getCompositeStats().exporting);
  assert.match((await drop([paths['a.OBJ']])).error,/导出/);
  await page.locator('[data-action="cancel"]').click();await page.waitForFunction(()=>!particleStudio.getCompositeStats().exporting,null,{timeout:15000});checks.push('drop during export is rejected without mutating the project');
  assert.deepEqual(errors,[]);const report={ok:true,packaged,checks,errors,run};await writeFile(path.join(out,packaged?'report-packaged.json':'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}catch(error){await writeFile(path.join(out,packaged?'report-packaged.json':'report.json'),JSON.stringify({ok:false,packaged,checks,errors,error:error.stack,run},null,2));throw error;}
finally{await app?.close();}
