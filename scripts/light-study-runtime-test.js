// Exercise the GUI/CLI handoff on a neutral fixture or optional external
// .pms and --looks files. No modifications to an open document on disk.
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { chromium,_electron } from 'playwright';
import { preview } from 'vite';
import { lightDelta,readLightTable } from '../src/core/light-study.js';
import { applyShotPlan } from '../src/core/shot-director.js';

const root=path.resolve(process.argv[2]||'verification/light-study');
await mkdir(root,{recursive:true});
const out=await mkdtemp(path.join(root,'run-'));
console.log(out);
const [, , ,src,tableFile]=process.argv;
const sample=tableFile?await readFile(tableFile):Buffer.from(JSON.stringify(
  [{},{sunTemperature:3800,sunTilt:21},{lightAngle:12,fillPower:.5},{lightAngle:127,sunTilt:32}]
  .map((set,i)=>({set,index:i+1,tone:{white:5}}))));
const sets=readLightTable(sample.toString('utf8'));
const fixture=src?await readFile(src):null;
const executable=process.env.PMS_EXECUTABLE;
let app,browser,p,server;
const errors=[];
const el=q=>p.locator(q);
const button=k=>el('[data-studio-action="'+k+'"]').first();
const hit=id=>button(id).click();
const study=()=>el('dialog.light-study');
const file=()=>study().locator('input[type=file]');
const picks=()=>study().locator('.ls-picks button');
const doc=()=>p.evaluate(()=>particleStudio.getModelingDocument());
const size=async(width,height)=>{
  if(app)await app.evaluate(({BrowserWindow},v)=>BrowserWindow.getAllWindows()[0].setContentSize(v.width,v.height),{width,height});
  else await p.setViewportSize({width,height});
};
const shot=async name=>{
  const location=path.join(out,name+'.png');
  const fit=await p.evaluate(()=>[...document.querySelectorAll('dialog.light-study, .light-study nav,.ls-picks,.ls-range,.ls-files,.light-study header')].filter(v=>v.scrollWidth>v.clientWidth+2||v.scrollHeight>v.clientHeight+3).map(v=>[v.className,v.clientWidth,v.scrollWidth,v.clientHeight,v.scrollHeight]));
  assert.deepEqual(fit,[]);
  if(app){
    const image=await app.evaluate(async({BrowserWindow})=>{
      const w=BrowserWindow.getAllWindows()[0];
      const capture=()=>w.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
      await capture();await new Promise(r=>setTimeout(r,240));return (await capture()).toPNG().toString('base64');
    });
    await writeFile(location,Buffer.from(image,'base64'));
  }else await p.screenshot({path:location,animations:'disabled'});
  console.log('proof',name);
};
async function ready(n){
  await p.waitForFunction(n=>{
    const d=document.querySelector('dialog.light-study[open]:not([aria-busy])');
    return d&&d.querySelectorAll('.ls-picks button').length===n&&d.querySelector('img').naturalWidth>0;
  },n,{timeout:95000});
  await study().locator('img').evaluate(img=>img.decode());
}
try{
  if(executable){
    app=await _electron.launch({executablePath:path.resolve(executable),args:['--user-data-dir='+path.join(out,'profile'),'--disable-renderer-backgrounding','--disable-background-timer-throttling','--disable-backgrounding-occluded-windows'],
      env:{...process.env,PARTICLE_STUDIO_AUTOMATION:'0',PARTICLE_STUDIO_BACKGROUND:'1'},timeout:80000});
    p=await app.firstWindow();
    await app.evaluate(({dialog})=>{dialog.showMessageBoxSync=()=>1;});
  }else{
    server=await preview({preview:{host:'127.0.0.1',open:false},logLevel:'error'});
    browser=await chromium.launch({channel:'chrome'});
    p=await browser.newPage({acceptDownloads:true});
  }
  p.setDefaultTimeout(90000);await size(1600,946);
  p.on('pageerror',e=>errors.push(e.message));
  p.on('console',m=>{if(m.type()==='error'||/GL_INVALID|Shader Error/.test(m.text()))errors.push(m.text().slice(0,350));});
  p.on('dialog',d=>{errors.push(d.message());d.dismiss();});
  if(server)await p.goto(server.resolvedUrls.local[0]);
  await p.waitForFunction(()=>window.particleStudio?.isReady());
  await el('[data-workspace-mode=modeling]').click();
  await p.waitForFunction(()=>particleStudio.getModelingStats()?.ready);
  if(src){
    await el('#projectInput').setInputFiles(path.resolve(src));
    await p.waitForFunction(n=>{const s=particleStudio.getModelingStats();return s.ready&&s.objects===n&&!s.busy;},JSON.parse(fixture.toString('utf8')).modeling.objects.length);
  }else await p.evaluate(()=>particleStudio.automation('scene_apply',{
    blank:true,world:{sky:'weather',surface:'floor'},set:{pipeline:'physical',daylight:1,skySamples:6},
    objects:[{type:'box',id:'box',shape:.11},{type:'sphere',id:'round',position:[1,0,1]}],
    camera:{keys:[{time:0,position:[-2,1.2,4],target:[0,.48,0]}]}
  }));
  await hit('model-tab-light');
  const original=await doc();
  await el('#modelLightTable').setInputFiles({name:'looks.json',mimeType:'application/json',buffer:sample});
  await ready(sets.length);
  assert.match(await study().locator('header span').textContent(),/导入/);
  await file().setInputFiles({name:'trial.json',mimeType:'application/json',buffer:Buffer.from('[{},{"objects":[]}]')});
  await el('.light-study output.error').waitFor();
  assert.deepEqual(await doc(),original);
  await file().setInputFiles({name:'looks.json',mimeType:'application/json',buffer:sample});
  await el('.light-study output.error').waitFor({state:'hidden'});
  await ready(sets.length);
  assert(!await el('.light-study output').evaluate(e=>e.textContent.includes('500.00%')));
  assert.deepEqual(await doc(),original);
  const target=sets.findIndex(s=>Object.keys(lightDelta(original,s).changes).length>0);
  assert(target>=0);
  await picks().nth(target).hover();
  assert.match(await el('.light-study output').textContent(),/平均亮度/);
  await shot('01-import');
  if(!executable){
    const download=async id=>{
      const pending=p.waitForEvent('download');await hit(id);return readFile(await (await pending).path());
    };
    assert.deepEqual(readLightTable((await download('light-save')).toString()),sets);
    const png=await download('light-image');
    assert.equal(png.toString('ascii',1,4),'PNG');
  }
  await picks().nth(target).click();await study().waitFor({state:'detached'});
  const applied=await doc(),expected=applyShotPlan(original,{set:lightDelta(original,sets[target]).changes});
  assert.deepEqual(applied.objects,original.objects);assert.deepEqual(applied.camera,original.camera);
  for(const key of Object.keys(sets[target]))assert.deepEqual(applied[key],expected[key],key);
  await hit('undo');assert.deepEqual(await doc(),original);
  await size(1100,706);
  await p.keyboard.press('Control+k');await el('#studioQuery').fill('导入与对比');await p.keyboard.press('Enter');
  await ready(4);
  await p.getByLabel('试光变量',{exact:true}).selectOption('sunTemperature');
  await p.getByLabel('试光起值').fill('2800');await p.getByLabel('试光终值').fill('7800');
  await p.getByLabel('试光档数').selectOption('5');await hit('light-run');
  await ready(6);await picks().nth(3).focus();await shot('02-bracket');
  const widths=await study().locator('.ls-bracket input').evaluateAll(els=>els.map(x=>[x.getBoundingClientRect().width,x.clientWidth,x.scrollWidth]));
  assert(widths.every(([w,client,scroll])=>w>=80&&client>=scroll-1),JSON.stringify(widths));
  assert.equal(await p.getByLabel('试光起值').inputValue(),'2800');
  assert.equal(await p.getByLabel('试光终值').inputValue(),'7800');
  await p.keyboard.press('Escape');await study().waitFor({state:'detached'});
  assert.deepEqual(await doc(),original);
  const drop=async (selector,raw)=>p.evaluate(([selector,raw])=>{
    const dt=new DataTransfer();dt.items.add(new File([raw],'raw.json',{type:'application/json'}));
    const target=document.querySelector(selector);
    for(const type of ['dragenter','dragover','drop'])target.dispatchEvent(new DragEvent(type,{dataTransfer:dt,bubbles:true,cancelable:true}));
  },[selector,raw]);
  await drop('.mw-stage','[{},{"lightAngle":-11}]');
  await ready(2);
  assert.equal(await p.evaluate(()=>particleStudio.getFileDropState().result?.mode),'light-study');
  await drop('dialog.light-study','[{"lightAngle":17},{"lightAngle":-28},{"lightAngle":99}]');
  await ready(3);
  const box=await study().locator('img').boundingBox();
  const point=(x,y)=>p.mouse.click(box.x+box.width*x,box.y+box.height*y);
  await point(.75,.75);
  assert(await study().isVisible());assert.deepEqual(await doc(),original);
  await point(.25,.25);await study().waitFor({state:'detached'});
  assert.equal((await doc()).lightAngle,17);
  await hit('undo');assert.deepEqual(await doc(),original);
  if(src)assert.deepEqual(await readFile(src),fixture);
  assert.deepEqual(errors,[]);
  console.log('PASS: imported report / re-render / apply / undo / bracket / Esc / 3-up / empty cell / L1');
}catch(e){
  console.error(e.stack,errors);
  if(p&&!p.isClosed()){
    console.error('notes',await el('.shot-proof output,.mw-status').allTextContents());
    await p.screenshot({path:path.join(out,'failure.png'),timeout:10000}).catch(()=>{});
  }
  process.exitCode=1;
}finally{await app?.close();await browser?.close();await server?.close();}
