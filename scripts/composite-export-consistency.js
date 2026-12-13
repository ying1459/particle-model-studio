import {_electron as electron} from 'playwright';
import {mkdir,readFile,writeFile,mkdtemp} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const root=process.cwd();
await mkdir(path.join(root,'exports'),{recursive:true});
const out=await mkdtemp(path.join(root,'exports','frame-audit-'));
const doc=JSON.parse(await readFile(path.join(root,'public/studio-demo/observatory.json'),'utf8'));
doc.assets=[{sourcePath:path.join(root,'public/studio-demo/observatory.mp4'),id:'observatory'}];
doc.width=2560;doc.height=1440;
const env={...process.env,PARTICLE_STUDIO_BACKGROUND:'1',PARTICLE_STUDIO_AUTOMATION:'0'};delete env.ELECTRON_RUN_AS_NODE;
const app=await electron.launch({executablePath:path.join(root,'node_modules/electron/dist/electron.exe'),args:['.',`--user-data-dir=${await mkdtemp(path.join(out,'audit-profile-'))}`],cwd:root,env});
try{
 const page=await app.firstWindow();await page.waitForFunction(()=>window.particleStudio?.isReady(),null,{timeout:90000});await page.getByRole('tab',{name:'实景合成',exact:true}).click();
 await page.evaluate(async doc=>{doc.assets=[{...await electronAPI.registerCompositeMedia({path:doc.assets[0].sourcePath}),id:doc.assets[0].id}];doc.duration=.1;doc.fps=10;particleStudio.setLiveCompositeDocument(doc);},doc);
 const warmTest=await page.evaluate(async()=>{const cold=await particleStudio.renderCompositeFrame(2.5,1280,720);for(let i=0;i<=5;i++)await particleStudio.renderCompositeFrame(i*.5,1280,720);const warm=await particleStudio.renderCompositeFrame(2.5,1280,720);return {cold,warm};});
 for(const [name,data] of Object.entries(warmTest))await writeFile(path.join(out,'audit-'+name+'.png'),Buffer.from(data.split(',')[1],'base64'));assert(warmTest.cold===warmTest.warm,'frame must not depend on the render order');
 const before=await page.evaluate(()=>particleStudio.getLiveCompositeDocument());
 const expected=await page.evaluate(()=>particleStudio.renderCompositeFrame(0,2560,1440));await writeFile(path.join(out,'audit-expected.png'),Buffer.from(expected.split(',')[1],'base64'));
 await app.evaluate(async({dialog,ipcMain},out)=>{
   dialog.showSaveDialog=async()=>({canceled:false,filePath:out+'/audit.mp4'});
   const handler=ipcMain._invokeHandlers.get('composite-export-frame');ipcMain.removeHandler('composite-export-frame');ipcMain.handle('composite-export-frame',async(e,p)=>{globalThis.compositeAuditFrame=p.dataUrl;return handler(e,p)});
 },out.replaceAll('\\','/'));
 await page.locator('#liveCompositeWorkspace [data-action="video"]').click();await page.waitForFunction(()=>document.querySelector('.lc-export-status').textContent.startsWith('已保存：'),null,{timeout:60000});
 const actual=await app.evaluate(()=>globalThis.compositeAuditFrame);await writeFile(path.join(out,'audit-actual.png'),Buffer.from(actual.split(',')[1],'base64'));
 const after=await page.evaluate(()=>particleStudio.getLiveCompositeDocument());
 assert.deepEqual(after.graph,before.graph,'export must not mutate the graph');
 await writeFile(path.join(out,'audit-state.json'),JSON.stringify({before,after},null,2));
 const reread=await page.evaluate(()=>particleStudio.renderCompositeFrame(0,2560,1440));await writeFile(path.join(out,'audit-after.png'),Buffer.from(reread.split(',')[1],'base64'));
 assert(actual===expected,'UI export raw frame must match direct frame rendering');assert(reread===expected,'canvas resize transitions must preserve pixels');
 console.log('Preview and export matched before and after resizing.');
}finally{await app.close()}
