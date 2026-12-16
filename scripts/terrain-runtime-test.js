// Run against Chrome or a new, isolated packaged window. No sample project
// is needed. Optionally open the caller's own file read-only for UI proof.
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir,mkdtemp,readFile,writeFile } from 'node:fs/promises';
import { chromium,_electron } from 'playwright';
import { preview } from 'vite';
import { meshGroupChecks } from './mesh-group-checks.js';
import { daylightChecks } from './daylight-runtime-checks.js';

const root=path.resolve(process.argv[2]||'verification/terrain');
await mkdir(root,{recursive:true});
const out=await mkdtemp(path.join(root,'run-')),executable=process.env.PMS_EXECUTABLE;
console.log(out);
let p,app,server,browser;
const errors=[];
const $=s=>p.locator(s);
const action=id=>$('[data-studio-action="'+id+'"]').first();
const click=async id=>{await action(id).click();};
const wait=async(ms=220)=>p.waitForTimeout(ms);
const property=async(name,value)=>{
  const target=await $('.land-editor[open]').count()?$('.land-editor[open]'):p;
  const input=target.getByLabel(name,{exact:true}).first();
  if(await input.evaluate(e=>e.tagName)==='SELECT')await input.selectOption(value);
  else {await input.fill(String(value));await input.blur();}
};
const current=()=>p.evaluate(()=>particleStudio.getModelingDocument());
const objects=async n=>p.waitForFunction(n=>particleStudio.getModelingDocument().objects.length===n,n);
const shot=async(name)=>{
  await p.mouse.move(1,1);await wait(450);
  const file=path.join(out,name+'.png');
  if(app){
    const image=await app.evaluate(async({BrowserWindow})=>{
      const win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith('particle://app/'));
      const frame=()=>win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
      await frame();await new Promise(r=>setTimeout(r,185));return (await frame()).toPNG().toString('base64');
    });
    await writeFile(file,Buffer.from(image,'base64'));
  }else await p.screenshot({path:file,animations:'disabled'});
  console.log('proof',name);
};
const checkFit=async()=>{
  const bad=await p.evaluate(()=>[...document.querySelectorAll('.mw-toolbar,.mw-fields,.land-editor,.land-editor aside,.le-inspect,.le-tools,.le-tabs,.le-actions,.le-duo,.le-slider')]
    .filter(el=>el.clientWidth>0&&el.scrollWidth>el.clientWidth+3).map(el=>[el.className,el.textContent.slice(0,22),el.scrollWidth-el.clientWidth]));
  assert.deepEqual(bad,[]);
  if(await land().isVisible())assert(await p.evaluate(()=>[...document.querySelectorAll('.le-slider>span')].every(n=>n.clientHeight<30&&n.clientWidth>=79)),'field labels wrap');
};
const press=async key=>{await $('.mw-stage canvas').focus();await p.keyboard.press(key);};
const add=async kind=>{await $('#modelObjectType').selectOption(kind);await click('model-add');};
const land=()=>$('.land-editor[open]');
const proof=async()=>{
  await click('land-preview');
  await p.waitForFunction(()=>{const e=document.querySelector('.land-editor img');return e&&!e.hidden&&e.complete&&e.naturalWidth>100;});
};
const pick=async(x,y)=>{
  const r=await land().locator('canvas').boundingBox();
  await p.mouse.click(r.x+r.width*x,r.y+r.height*y);await wait(40);
};
const viewport={width:1632,height:964};
async function resize(width,height){
  if(app)await app.evaluate(({BrowserWindow},v)=>BrowserWindow.getAllWindows()[0].setContentSize(v.width,v.height),{width,height});
  else await p.setViewportSize({width,height});
  await wait();
}
async function open(file){
  const bytes=await readFile(file);
  const model=JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,'')).modeling;
  const tile=model.objects.find(o=>o.terrain);
  assert(tile);
  await $('#projectInput').setInputFiles(file);
  await p.waitForFunction(({id,n})=>{
    const doc=particleStudio.getModelingDocument();
    const status=particleStudio.getModelingStats();
    return status?.ready&&!status.busy&&status.objects===n&&doc?.objects.length===n&&doc?.objects.some(o=>o.id===id);
  },{id:tile.id,n:model.objects.length},{timeout:90000});
  await wait(750);
  const live=await current();
  assert.deepEqual(live.objects,model.objects);
  assert.deepEqual(await readFile(file),bytes);
  return live;
}
try {
  if(executable){
    app=await _electron.launch({executablePath:path.resolve(executable),args:['--user-data-dir='+path.join(out,'profile'),'--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows'],
      env:{...process.env,PARTICLE_STUDIO_AUTOMATION:'0',PARTICLE_STUDIO_BACKGROUND:'1'},timeout:60000});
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
  p.setDefaultTimeout(75000);
  p.on('pageerror',e=>{errors.push(e.message.slice(0,600));console.error(e.message);});
  p.on('console',m=>{
    if(m.type()==='error'||/GL_INVALID|Shader Error|WEBGL: INVALID/i.test(m.text())){
      errors.push(m.text().slice(0,1600));console.error(m.text().slice(0,1600));
    }
  });
  p.on('dialog',d=>d.accept());
  if(server)await p.goto(server.resolvedUrls.local[0]);
  await p.waitForFunction(()=>window.particleStudio?.isReady(),null,{timeout:70000});
  await $('[data-workspace-mode=modeling]').click();
  await p.waitForFunction(()=>particleStudio.getModelingStats()?.ready);
  assert.equal((await current()).objects.length,0);
  await add('terrain');await objects(1);
  const initial=await current();
  assert.equal(initial.preset,undefined);
  assert.equal(initial.world.surface,'none');
  assert.equal(initial.camera.keys.length,1);
  await click('forge-edit-terrain');
  await property('列数',9);await property('行数',7);
  await property('水蚀强度',.31);
  await pick(.5,.5);
  const elevation=land().locator('input[data-elevation=y]');
  assert(Number(await elevation.inputValue())>0,'the first stamp was dropped before the first drawn frame');
  await click('land-undo');assert.equal(Number(await elevation.inputValue()),0);
  await click('land-redo');assert(Number(await elevation.inputValue())>0);
  await click('land-tab-material');await p.getByLabel('覆盖积雪',{exact:true}).check();
  await property('雪线高度',1.2);
  await click('land-tab-pads');await click('land-add');await pick(.66,.4);
  await click('land-tab-paths');await click('land-add');await pick(.38,.33);
  await property('带宽 / 米',.51);
  await click('land-tab-layers');await property('添加覆盖类型','spire');await click('land-add');
  await property('投放上限',62);
  await property('最低标高',400);
  await p.waitForFunction(()=>document.querySelector('.le-forecast')?.textContent.includes('标高'));
  await property('最低标高',-15);await property('范围宽',10);await property('范围深',9);
  await pick(.55,.45);await click('land-copy');await click('land-remove');
  const primary=await land().getByLabel('中心 X',{exact:true}).inputValue();
  await click('land-add-zone');
  await property('分区占比 / %',32);await property('分区倍率',1.27);
  await property('分区名称','林下');await land().getByLabel('椭圆形',{exact:true}).check();
  await pick(.3,.53);
  const secondary=await land().getByLabel('中心 X',{exact:true}).inputValue();
  assert.notEqual(primary,secondary);
  await property('投放分区','0');
  assert.equal(await land().getByLabel('中心 X',{exact:true}).inputValue(),primary);
  await property('投放分区','1');
  assert.equal(await land().getByLabel('中心 X',{exact:true}).inputValue(),secondary);
  await click('land-remove-zone');await click('land-undo');
  await p.waitForFunction(()=>document.querySelector('.le-zone-report')?.textContent.includes('选区'));
  await checkFit();await shot('01-cover');
  await resize(1100,720);
  await click('land-tab-heights');await checkFit();await shot('02-sculpt');
  await proof();await shot('03-preview');
  assert.deepEqual((await current()).objects,initial.objects);
  await click('land-apply');await land().waitFor({state:'hidden'});
  const after=await current(),t=after.objects[0].terrain;
  assert.equal(t.layers[0].count,62);
  const area=t.layers[0].zones[0];
  assert.equal(area.share,32);assert.equal(area.scale,1.27);assert(area.oval);assert.equal(area.name,'林下');
  assert.equal(t.heights.length,7);assert.equal(t.heights[0].length,9);
  assert.equal(t.erosion,.31);assert(t.heights[3][4]>0);assert.equal(t.paths[0].points.length,3);assert.equal(t.snow,true);
  await press('Control+z');assert.deepEqual((await current()).objects,initial.objects);
  await press('Control+y');assert.deepEqual((await current()).objects,after.objects);
  const checkCounts=async (visible)=>{
    await p.waitForFunction(visible=>{
      const count=particleStudio.getModelingStats().terrain?.[0]?.placed;
      return (visible?count>0:count===0)&&
        document.querySelector('.mw-land-count')?.textContent.includes('已生成 '+count+' 件')&&
        document.querySelector('.mw-land-layers small')?.textContent===(visible?String(count):'已隐藏');
    },visible,{timeout:15000});
  };
  await checkCounts(true);
  await click('land-layer-show-0');await checkCounts(false);
  await press('Control+z');await checkCounts(true);
  assert.deepEqual((await current()).objects,after.objects);
  await click('forge-edit-terrain');await property('地貌种子',450);await click('land-cancel');
  assert.deepEqual((await current()).objects,after.objects);
  await resize(viewport.width,viewport.height);
  await click('model-tab-objects');assert.equal(await p.getByLabel('新部件位置',{exact:true}).inputValue(),'tile');
  await add('box');await objects(2);
  await click('model-place');await property('对齐方向','terrain');await click('placement-apply');
  const startDrop=(await current()).objects[1].position;
  await click('model-drop-land');await p.keyboard.press('Escape');
  await $('.mw-terrain-placement').waitFor({state:'detached'});
  await click('model-drop-land');
  const stage=await $('.mw-stage canvas').boundingBox();
  await p.mouse.click(stage.x+stage.width*.438,stage.y+stage.height*.539);
  await $('.mw-terrain-placement').waitFor({state:'detached'});
  const dropped=(await current()).objects[1].position;
  assert.notDeepEqual(dropped,startDrop);
  const surface=await p.evaluate(params=>particleStudio.automation('scene_read',params),{survey:{id:after.objects[0].id,points:[[dropped[0],dropped[2]]]}});
  assert(Math.abs(surface.survey.points[0].y-dropped[1])<1e-4);
  await press('Control+z');assert.deepEqual((await current()).objects[1].position,startDrop);
  await click('model-tab-form');
  await property('引导路径',after.objects[0].id+':'+t.paths[0].id);
  await property('沿线数量',13);await property('朝向','tangent');await property('路径侧移 / 米',.14);
  await property('尺寸浮动',.21);await wait();
  assert.equal((await current()).objects[1].along?.count,13);
  assert.deepEqual((await current()).objects[1].position,[0,0,0]);
  await shot('04-contour');
  await click('model-tab-objects');await add('sphere');await objects(3);
  await click('model-tab-form');await property('多实例','yes');
  await property('贴地散布',after.objects[0].id);await property('散布数量',34);
  assert.equal((await current()).objects[2].scatter.tile,after.objects[0].id);
  assert.equal((await current()).objects[2].position[1],0);
  await click('model-tab-export');await property('画幅宽度',1570);await property('画幅高度',820);
  await click('model-apply-size');
  assert.equal((await current()).width,1570);
  assert.equal((await current()).height,820);
  await checkFit();
  const dest=path.join(out,'地形测试.pms');
  if(app){
    await app.evaluate(({dialog},dest)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:dest});},dest);
    await press('Control+Shift+s');
    await p.waitForFunction(name=>document.querySelector('#projectName').textContent===name,path.basename(dest));
  }else{
    const dl=p.waitForEvent('download');await press('Control+Shift+s');await (await dl).saveAs(dest);
  }
  await p.keyboard.press('Control+n');await $('[data-result=start-modeling]').click();await objects(0);
  const verified=await open(dest);
  assert.deepEqual(verified.objects[0].terrain.layers[0].zones,t.layers[0].zones);
  assert.equal(verified.width,1570);assert.equal(verified.objects[2].scatter.count,34);
  await daylightChecks({p,click,shot,property,current,press,checkFit,wait});
  const monitor=$('dialog.shot-monitor');
  async function openMonitor(){
    await click('model-tab-shot');await click('model-monitor');
    await monitor.waitFor({state:'visible'});
    await p.waitForFunction(()=>document.querySelector('.shot-monitor .sm-render')?.naturalWidth>0,null,{timeout:60000});
  }
  await openMonitor();
  await property('测量目标','plane:z');await property('测量平面位置',.2);
  const pane=await $('.shot-monitor .sm-window').boundingBox();
  await p.mouse.click(pane.x+pane.width*.47,pane.y+pane.height*.52);
  assert.match(await $('.shot-monitor .sm-value').textContent(),/XYZ/);
  await click('monitor-pin');await shot('19-monitor');await click('monitor-exit');
  await openMonitor();assert(await $('.shot-monitor .sm-ref').isVisible());
  await p.keyboard.press('Escape');
  await monitor.waitFor({state:'hidden'});
  if(process.argv[3]){
    const started=Date.now();
    const source=await open(path.resolve(process.argv[3]));
    await click('model-shot');await click('model-tab-objects');await wait(700);
    if(source.daylight&&source.quality==='cinema'&&!source.lightCache&&!source.wash&&!source.objects.some(o=>o.touch?.enabled))
      await p.waitForFunction(n=>particleStudio.getModelingStats().preview?.samples===n,Math.min(8,source.filmSamples),{timeout:45000});
    await shot('05-project');
    console.log('loaded + ready + screenshot (ms)',Date.now()-started);
    await click('shot-flow');await $('[data-flow=height]').waitFor();await wait(450);await shot('06-nodes');await p.keyboard.press('Escape');
    const select=source.objects.filter(o=>o.terrain).at(-1);
    await click('model-tab-form');
    await property('当前部件',select.id);await wait(320);await shot('07-layers');
    await click('forge-edit-terrain');await shot('08-height');
    await click('land-tab-paths');await shot('09-path');
    await click('land-tab-layers');
    const multi=select.terrain.layers.findIndex(z=>z.zones?.length);
    if(multi>=0){
      await click('land-row-'+multi);await property('投放分区','1');await checkFit();await shot('18-zones');
    }
    await proof();await shot('10-edit');
    await click('land-cancel');await checkFit();
    if(source.daylight){
      if(process.argv[4]){
        await openMonitor();
        assert(!await $('.shot-monitor .sm-ref').isVisible());
        const clean=await current();
        await $('.shot-monitor [type=file]').setInputFiles(path.resolve(process.argv[4]));
        await $('.shot-monitor .sm-line').waitFor();
        await p.waitForFunction(()=>document.querySelector('.shot-monitor .sm-ref')?.naturalWidth>0);
        const zone=await $('.shot-monitor .sm-window').boundingBox();
        await p.mouse.move(zone.x+zone.width*.5,zone.y+zone.height*.54);
        await p.mouse.down();await p.mouse.move(zone.x+zone.width*.38,zone.y+zone.height*.41,{steps:6});await p.mouse.up();
        assert(Math.abs(38-Number(await $('.shot-monitor [type=range]').inputValue()))<1);
        await p.mouse.click(zone.x+zone.width*.658,zone.y+zone.height*.89);
        assert.match(await $('.shot-monitor .sm-value').textContent(),/XYZ/);
        const hit=await p.evaluate(()=>particleStudio.automation('scene_read',{probe:{frame:1,points:[[.658,.89]]}}));
        assert(hit.probe.points[0].point.every(Number.isFinite));
        console.log('sensor hit',hit.probe.points[0].id,hit.probe.points[0].point);
        await p.waitForFunction(()=>document.querySelector('.shot-monitor .sm-tone')?.textContent.includes('对照'));
        await shot('20-reference');
        await click('monitor-guides');
        for(const [u,v] of [[.12,.08],[.245,.128],[.141,.29],[.20,.46],[.246,.687],[.548,.397],[.64,.55],[.826,.313],[.889,.689],[.23,.93],[.71,.903],[.79,.797]]){
          await p.mouse.click(zone.x+zone.width*u,zone.y+zone.height*v);
          const value=await $('.shot-monitor .sm-tone').textContent();
          assert(value.includes('局部亮度'));console.log('gate',u,v,value);
        }
        await click('monitor-guides');
        await p.mouse.click(zone.x+zone.width*.658,zone.y+zone.height*.89);
        await property('对照方式','mix');await click('monitor-scale');
        await p.waitForFunction(()=>document.querySelector('.shot-monitor .sm-window')?.clientWidth===document.querySelector('.shot-monitor .sm-render')?.naturalWidth);
        await click('monitor-scale');await click('monitor-clear');
        assert(!await $('.shot-monitor .sm-ref').isVisible());
        assert.deepEqual(await current(),clean);
        if(!source.curves?.focusDistance){
          await click('monitor-focus');await monitor.waitFor({state:'hidden'});
          assert.notEqual((await current()).focusDistance,clean.focusDistance);
          await press('Control+z');assert.equal((await current()).focusDistance,clean.focusDistance);
        }else await click('monitor-exit');
      }
      await click('model-tab-light');await shot('13-daylight');await checkFit();
      await p.getByText('日光范围与精度',{exact:true}).click();await shot('14-day-field');await checkFit();
      await resize(1140,730);await checkFit();await shot('15-compact');
      await resize(viewport.width,viewport.height);
      await click('model-tab-form');await property('当前部件',source.selected);
      if(source.objects.find(o=>o.id===source.selected)?.type==='assembly'){
        await click('forge-definition');
        await shot('16-assembly');await p.keyboard.press('Escape');
      }
    }
  }
  await meshGroupChecks({p,app,out,shot,click,current,selection:process.argv[5]?.split(',')});
  assert.deepEqual(errors,[]);
  console.log('PASS: blank / sculpt / pads / masks / preview / undo / path / scatter / dimensions / save / reopen');
} catch (e) {
  console.error(e?.stack||e);
  if(p&&!p.isClosed()){
    console.error('editor status',await p.evaluate(()=>[...document.querySelectorAll('.mw-status,.land-editor footer output')].map(e=>e.textContent)));
    await shot('failure').catch(()=>{});
  }
  process.exitCode=1;
} finally{
  if(app)await app.close().catch(()=>{});
  if(browser)await browser.close();
  if(server)await server.close();
}
