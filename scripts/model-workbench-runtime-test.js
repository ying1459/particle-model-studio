// Exercise the same gestures and files in Chrome and the installed desktop app.
// The legacy fixture is a normal file read by the picker, not an editor mode.
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile, writeFile, mkdir, mkdtemp, stat } from 'node:fs/promises';
import { chromium, _electron } from 'playwright';
import { preview } from 'vite';
import { modelingPreset } from '../src/core/modeling-recipe.js';
import { clipProject } from '../src/core/reel.js';

const executable=process.env.PMS_EXECUTABLE;
const root=path.resolve(process.argv[2]||'verification/model-workbench');
await mkdir(root,{recursive:true});const out=await mkdtemp(path.join(root,'run-'));
const file=path.resolve(process.env.PMS_LEGACY_SOURCE||path.join(out,'原场景.pms'));
if(!process.env.PMS_LEGACY_SOURCE)await writeFile(file,JSON.stringify(clipProject({model:modelingPreset('sunset')})));
const original=await stat(file);
const errors=[],checks=[];
let browser,app,server,p,failDialog=false;
const viewport={width:1680,height:980};
const next=async(ms=160)=>{await p.waitForTimeout(ms);};
const el=s=>p.locator(s),button=id=>el('[data-studio-action="'+id+'"]').first();
const click=async id=>{await button(id).click();};
const doc=()=>p.evaluate(()=>particleStudio.getModelingDocument());
const command=plan=>p.evaluate(data=>particleStudio.automation('scene_apply',data),plan);
const property=async (name,value)=>{
  const field=p.getByLabel(name,{exact:true});
  if(await field.evaluate(e=>e.tagName)==='SELECT')await field.selectOption(value);
  else {await field.fill(String(value));await field.blur();}
};
const waitCount=n=>p.waitForFunction(n=>particleStudio.getModelingDocument().objects.length===n,n);
const focus=()=>el('.mw-stage canvas').focus();
const key=async k=>{await focus();await p.keyboard.press(k);};
const snap=async name=>{
  await p.mouse.move(5,6);await next(320);
  const dest=path.join(out,name+'.png');
  if(app){
    const encoded=await app.evaluate(async({BrowserWindow})=>{
      const win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith('particle://app/'));
      const frame=()=>win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
      await frame();await new Promise(r=>setTimeout(r,130));return (await frame()).toPNG().toString('base64');
    });
    await writeFile(dest,Buffer.from(encoded,'base64'));
  }else await p.screenshot({path:dest,animations:'disabled'});
  console.log('screenshot',name);
};
async function move(x,y){
  const r=await el('.mw-stage canvas').boundingBox();
  await p.mouse.move(r.x+r.width*x,r.y+r.height*y,{steps:4});
}
async function point(x,y){
  await move(x,y);await p.mouse.down();await p.mouse.up();
}
async function start(kind){
  if(!await el('.mw-draft-panel').isVisible())await click('model-draft');
  await click('draft-'+kind);await next();
}
async function fresh(){
  await p.keyboard.press('Control+n');await el('[data-result=start-modeling]').click();await waitCount(0);
  await next();
}
async function overflow(){
  const result=await p.evaluate(()=>[...document.querySelectorAll('.mw-toolbar,.mw-inspector,.mw-fields,.mw-draft-panel,.mw-timeline,.mw-parts-dialog[open] main,.mw-parts-dialog[open] section')]
    .filter(n=>n.clientWidth>0&&n.scrollWidth>n.clientWidth+2).map(n=>[n.className,n.scrollWidth-n.clientWidth]));
  assert.deepEqual(result,[]);
}
async function save(name){
  const dest=path.join(out,name+'.pms');
  if(app){
    await app.evaluate(({dialog},dest)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:dest});},dest);
    await key('Control+Shift+s');
    await p.waitForFunction(name=>document.querySelector('#projectName').textContent===name,path.basename(dest));
  }else{
    const dl=p.waitForEvent('download');await key('Control+Shift+s');await (await dl).saveAs(dest);
  }
  return JSON.parse(await readFile(dest,'utf8'));
}
try{
  console.log('out',out);
  if(executable){
    app=await _electron.launch({executablePath:path.resolve(executable),args:['--user-data-dir='+path.join(out,'profile'),'--disable-background-timer-throttling','--disable-renderer-backgrounding'],
      env:{...process.env,PARTICLE_STUDIO_AUTOMATION:'0',PARTICLE_STUDIO_BACKGROUND:'1'},timeout:65000});
    p=await app.firstWindow();
    await app.evaluate(({BrowserWindow,dialog},v)=>{
      BrowserWindow.getAllWindows()[0].setContentSize(v.width,v.height);
      dialog.showMessageBoxSync=()=>1;
    },viewport);
  }else{
    server=await preview({preview:{host:'127.0.0.1',open:false},logLevel:'error'});
    browser=await chromium.launch({channel:'chrome'});
    p=await browser.newPage({viewport,acceptDownloads:true});
  }
  p.setDefaultTimeout(18000);p.on('pageerror',e=>errors.push(e.message.slice(0,260)));
  p.on('console',m=>{if(m.type()==='error'||/GL_INVALID|Shader Error|WEBGL: INVALID/i.test(m.text()))errors.push(m.text().slice(0,260));});
  p.on('dialog',d=>failDialog?d.dismiss():d.accept());
  if(server)await p.goto(server.resolvedUrls.local[0]);
  await p.waitForFunction(()=>window.particleStudio?.isReady(),null,{timeout:70000});
  await el('[data-workspace-mode=modeling]').click();
  await p.waitForFunction(()=>particleStudio.getModelingStats()?.ready);
  const blank=await doc();
  assert.equal(blank.view,'orbit');assert.equal(blank.objects.length,0);
  assert(!Object.hasOwn(blank,'preset'));assert.equal(await el('#modelPreset').count(),0);
  await overflow();await snap('01-空工作区');
  checks.push('empty startup');
  await click('start-box');await property('拉伸尺寸',.32);
  await move(.24,.60);await p.mouse.down();await move(.64,.47);await next(240);
  assert(await el('.mw-draft-coords').isVisible());
  if(!app)await p.screenshot({path:path.join(out,'02-绘制底面.png')});
  await p.mouse.up();await waitCount(1);
  const first=(await doc()).objects[0];
  assert.equal(first.type,'box');assert.equal(first.position[1],.16);assert.equal(first.scale[1],.32);
  await start('cylinder');await click('draft-face');await property('拉伸尺寸',1.35);
  await move(.415,.471);await p.mouse.down();await move(.49,.471);await p.mouse.up();await waitCount(2);
  assert.equal((await doc()).objects[1].position[1],.32);
  await start('extrude');await property('拉伸尺寸',.8);
  for(const xy of [[.59,.53],[.78,.58],[.69,.76],[.56,.68],[.55,.56]])await point(...xy);
  await key('Enter');await waitCount(3);
  await start('sweep');
  await property('工作面','xy');await property('工作面位置',.4);
  for(const xy of [[.35,.6],[.29,.4],[.46,.22],[.57,.36]])await point(...xy);
  await click('draft-apply');await waitCount(4);
  const built=await doc();assert.equal(built.objects[3].rail.length,4);
  assert.equal(built.objects[3].position[2],.4);assert.equal(built.objects[2].rotation[0],-90);
  assert(!(await p.evaluate(()=>particleStudio.getModelingStats().solo)));
  await snap('03-视图内建模');
  await start('extrude');await point(.4,.6);await point(.46,.4);await key('Escape');
  assert.deepEqual((await doc()).objects,built.objects);
  const beforePlan=await doc();
  await start('box');
  await property('工作面','zy');
  await p.getByLabel('正交绘制',{exact:false}).check();
  await p.waitForFunction(()=>particleStudio.getModelingStats()?.orthographic);
  await next(300);
  await move(.57,.52);await p.mouse.wheel(0,-90);await next(200);
  await move(.41,.44);await p.mouse.down();await move(.59,.56);
  if(!app)await p.screenshot({path:path.join(out,'03b-正交绘制.png')});
  await p.mouse.up();await waitCount(5);
  const orthogonal=await doc();
  assert.equal(orthogonal.objects[4].position[0],.4);
  assert.deepEqual(orthogonal.camera,beforePlan.camera);
  assert.deepEqual(orthogonal.orbit,beforePlan.orbit);
  assert.equal(await p.evaluate(()=>particleStudio.getModelingStats().orthographic),false);
  await key('Control+z');await waitCount(4);
  checks.push('true orthographic drafting does not alter either camera');
  await key('Control+z');await waitCount(3);await key('Control+y');await waitCount(4);
  checks.push('4 live sketch tools, face alignment, cancel, undo and redo');
  await click('model-tab-light');
  await property('天空','weather');await property('地表','water');
  await click('world-ridges');await click('model-shot');
  await property('天顶','#23538a');await property('地平线','#f7bba3');
  await property('日轮大小数值',2.2);
  const daylight=await doc();
  assert.equal(daylight.world.sky,'weather');assert(daylight.world.ridges&&!daylight.world.skyline);
  assert.equal(daylight.world.zenith,'#23538a');
  assert.deepEqual(daylight.objects,built.objects);assert.deepEqual(daylight.camera,built.camera);
  await snap('04-环境分层');
  await el('[data-workspace-mode=layout]').click();await el('[data-workspace-mode=modeling]').click();
  assert.deepEqual((await doc()).world,daylight.world);
  const reloaded=await save('草图');assert(!reloaded.modeling.preset);
  failDialog=true;await p.keyboard.press('Control+n');await el('[data-result=start-modeling]').click();await next();
  assert.equal((await doc()).objects.length,4);failDialog=false;
  await fresh();assert.equal((await doc()).world.sky,'solid');
  checks.push('independent world, save, working-set protection');
  await click('model-add');await waitCount(1);
  await property('新部件位置','above');await property('摆放间距',.15);
  await el('#modelObjectType').selectOption('cylinder');await click('model-add');await waitCount(2);
  const obj=(await doc()).objects;
  assert(Math.abs(obj[1].position[1]-1.15)<.00001);
  assert.deepEqual(obj[0].position,[0,0,0]);assert.equal((await doc()).view,'orbit');
  await click('model-place');
  await p.locator('.mp-linked input').uncheck();
  await property('局部尺寸 Y',1.8);
  await property('对齐方向','right');
  await property('对齐间距',.36);
  await snap('04b-尺寸与对齐');
  await click('placement-apply');await el('.mw-precision').waitFor({state:'detached'});
  const aligned=(await doc()).objects[1];
  assert(Math.abs(aligned.position[0]-1.36)<.0001);
  assert(Math.abs(aligned.position[1]+.4)<.0001);
  assert(Math.abs(aligned.scale[1]*1.24-1.8)<.0001);
  await key('Control+z');assert.deepEqual((await doc()).objects,obj);
  await fresh();checks.push('actual geometry placement and resize');
  await el('#modelPartsInput').setInputFiles(file);
  await el('.mw-parts-dialog[open]').waitFor();
  await click('parts-clear');await el('[data-pick=ids][value=pier]').check();
  await el('.mp-preview canvas:not([hidden])').waitFor();
  await click('parts-origin');await el('.mp-preview canvas:not([hidden])').waitFor();
  await overflow();await snap('05-从旧工程取件');await click('parts-apply');await waitCount(1);
  const deck=await doc();assert.deepEqual(deck.world,blank.world);
  assert(!deck.preset);assert.equal(deck.objects[0].id,'pier');
  await click('model-unpack');await waitCount(20);
  const split=await doc();
  assert.equal(split.objects[0].repeat[0].count,152);
  assert(split.objects.every(o=>o.type!=='pier'));
  assert.equal((await doc()).world.sky,'solid');
  await snap('06-结构展开');
  await property('要提取的序号',76);await click('model-extract-one');await waitCount(22);
  await property('部件颜色','#ee8a24');await property('位置Y',2.05);
  const single=(await doc()).objects[0];
  assert.equal(single.position[1],2.05);assert.equal(single.color,'#ee8a24');
  assert.equal((await doc()).objects[1].repeat[0].count,75);
  assert.equal((await doc()).objects[2].repeat[0].count,76);
  await click('model-focus');await next(250);await snap('07-单独编辑第76块');
  const copy=await save('拆出单件');
  assert(!copy.modeling.preset);assert.equal(copy.modeling.objects.length,22);
  await key('Control+z');assert.notEqual((await doc()).objects[0].position[1],2.05);
  await key('Control+y');
  assert.equal((await doc()).objects[0].position[1],2.05);
  assert.equal((await stat(file)).mtimeMs,original.mtimeMs);
  checks.push('non-destructive source picker, structure expansion, isolate one member');
  await fresh();await p.evaluate(value=>particleStudio.applyProject(value),copy);await waitCount(22);
  assert.deepEqual((await doc()).objects,copy.modeling.objects);
  await fresh();
  await command({draw:[{id:'other',kind:'extrude',height:.6,points:[[-1,-.7],[1,-.7],[.45,.9],[-.5,.6]]}]});
  await command({world:{sky:'gradient',surface:'floor'}});
  await command({objects:[{id:'other',repeat:[{count:4,step:[2,0,0]}]}]});
  await command({unpack:{id:'other',copy:3}});
  await waitCount(3);assert.equal((await doc()).objects[0].type,'extrude');
  await click('model-frame-all');
  if(app)await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1040,740));
  else await p.setViewportSize({width:1000,height:720});
  await next();await overflow();await snap('08-小屏');
  await start('sweep');await overflow();await snap('09-小屏绘制');await key('Escape');
  checks.push('reopen, API parity, compact layout');
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({ok:true,out,checks,errors}));
}catch(e){
  if(p){await snap('failure').catch(()=>{});console.log('ui',await el('.mw-status').textContent().catch(()=>''),errors);}
  throw e;
}finally{
  if(app)await app.close({timeout:10000}).catch(()=>app.process().kill());
  if(browser)await browser.close();if(server)await server.close();
}
