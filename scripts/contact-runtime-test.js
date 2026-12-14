// Real UI + real WebGL, no injected model shader or synthetic render shortcut.
// node scripts/contact-runtime-test.js NEW_OUTPUT_DIR [YOUR_LOCAL_PROJECT.pms]
import assert from 'node:assert/strict';
import { mkdir,mkdtemp,readFile,writeFile } from 'node:fs/promises';
import path from 'node:path';
import { preview } from 'vite';
import { chromium } from 'playwright';
import { applyShotPlan } from '../src/core/shot-director.js';

if(!process.argv[2])await mkdir('verification',{recursive:true});
const out=path.resolve(process.argv[2]||await mkdtemp('verification/contact-'));
await mkdir(out,{recursive:true});
console.log('contact verification',out);
const custom=!!process.argv[3];
const file=custom?path.resolve(process.argv[3]):path.join(out,'contact.pms');
if(!custom){
  const recipe=applyShotPlan(null,{
    blank:true,set:{floor:false,pipeline:'physical',width:1920,height:1080,backdrop:'#25303b',airDensity:.038,agx:.7,
      airLevel:-.72,airHeight:.42,defocus:0,bounceLight:.6,duration:6},
    camera:{keys:[{time:0,position:[0,.8,5],target:[0,.83,0],fov:27}]},
    objects:[{type:'sphere',id:'subject',name:'瓷面',color:'#f5dabc',scale:[2.4,1.6,1.6],touch:{motion:'dust',radius:.29,depth:1.65,count:125000,flow:.68,unfold:1.06,scatter:1.4,lifetime:3.57,bearing:143,ink:1.16,lift:.085}},
      {type:'box',id:'other',name:'独立对照',position:[1.62,.38,0],scale:[.42,.54,.5],color:'#9baab7'}],
    volumes:[{id:'smoke',position:[-1.73,.95,-.9],extent:[1.85,1.86,4.2],scatter:1.4,density:1.6,cover:.73}],
    select:'subject'
  });
  await writeFile(file,JSON.stringify({format:'particle-model-studio-project',schemaVersion:1,
    scene:{options:{},model:null,sceneModels:null},modeling:{...recipe,standalone:true,openOnLoad:true}}),{flag:'wx'});
}
const input=JSON.parse(await readFile(file,'utf8')).modeling;
const subject=input.objects.find(o=>o.touch?.enabled);
assert(subject,'choose an interactive project');
const server=await preview({preview:{host:'127.0.0.1',open:false},logLevel:'error'});
const browser=await chromium.launch({channel:'chrome'});
const page=await browser.newPage({viewport:{width:1520,height:928},acceptDownloads:true});
page.setDefaultTimeout(42000);
const errors=[],checks=[],report={errors,checks,chrome:browser.version()};
page.on('pageerror',e=>errors.push(e.message));
page.on('console',m=>{if(m.type()==='error'||/GL_INVALID|shader error/i.test(m.text()))errors.push(m.text().slice(-580));});
page.on('dialog',d=>d.accept());
const el=locator=>page.locator(locator);
const action=name=>el('[data-studio-action="'+name+'"]');
const btn=name=>action(name).click();
const screen=el('.mw-stage canvas');
const stats=()=>page.evaluate(()=>particleStudio.getModelingStats());
const press=key=>page.keyboard.press(key);
const snap=async(name,isolated=false)=>{
  const opts={path:path.join(out,name+'.png'),animations:'disabled'};
  return isolated?await screen.screenshot(opts):await page.screenshot(opts);
};
const frame=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
async function move(x,y,steps=1){
  const rect=await screen.boundingBox();
  return page.mouse.move(rect.x+rect.width*x,rect.y+rect.height*y,{steps});
}
async function target(){
  const x=custom?Number(process.env.STUDIO_CONTACT_X||.533):.5;
  const y=custom?Number(process.env.STUDIO_CONTACT_Y||.398):.52;
  await move(x,y);
  await page.waitForFunction(id=>particleStudio.getModelingStats().touch?.hit?.id===id&&
    particleStudio.getModelingStats().touch.targets.find(a=>a.id===id)?.energy>.88,subject.id);
}
const settled=()=>page.waitForFunction(()=>!particleStudio.getModelingStats().touch.animating);
async function difference(a,b){
  return await page.evaluate(async urls=>{
    const layers=await Promise.all(urls.map(async src=>{
      const image=new Image();image.src='data:image/png;base64,'+src;await image.decode();
      const c=document.createElement('canvas');c.width=image.width;c.height=image.height;
      const ctx=c.getContext('2d');ctx.drawImage(image,0,0);
      return ctx.getImageData(0,0,c.width,c.height);
    }));
    const [a,b]=layers;let changed=0,sum=0,rim=0;
    for(let i=0;i<a.data.length;i+=4){
      const delta=Math.max(...[0,1,2].map(k=>Math.abs(a.data[i+k]-b.data[i+k])));
      sum+=delta;
      if(delta>9){
        changed++;
        const x=(i/4%a.width)/a.width;
        if(x<.14||x>.9)rim++;
      }
    }
    return {changed,rim,mean:sum/(a.width*a.height),pixels:a.width*a.height};
  },[a,b].map(b=>b.toString('base64')));
}
try {
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(()=>window.particleStudio?.isReady(),null,{timeout:90000});
  const start=Date.now();
  await el('#projectInput').setInputFiles(file);
  await page.waitForFunction(id=>particleStudio.getModelingStats()?.touch?.targets?.some(t=>t.id===id),subject.id,{timeout:100000});
  await move(.02,.035);await settled();await frame();
  report.openMs=Date.now()-start;
  const idle=await snap('01-rest',true);
  await target();await frame();
  const touch=(await stats()).touch;
  assert(touch.hit&&touch.targets.some(t=>t.active));
  const hovered=await snap('02-hit',true);
  report.touch=touch;
  if(subject.touch.motion==='dust'){
    // One pointer event, then several seconds with *no* mouse movement.
    // This is the stopped editor so the camera and ambient clock are fixed.
    const trigger=touch.targets.find(t=>t.id===subject.id);
    const samples=[],times=[];
    for(const elapsed of [2.6,3.6,4.6,5.6]){
      await page.waitForFunction(([id,t])=>particleStudio.getModelingStats().touch.targets
        .some(x=>x.id===id&&x.airborne&&x.age>=t),[subject.id,trigger.age+elapsed]);
      const state=(await stats()).touch;
      assert.deepEqual(state.hit.point,touch.hit.point);
      times.push(state.targets.find(t=>t.id===subject.id).age);
      samples.push(await snap('02-held-'+samples.length,true));
    }
    const deltas=await Promise.all(samples.slice(1).map((sample,i)=>difference(samples[i],sample)));
    assert(deltas.every(result=>result.changed>180),'the airborne material stopped moving');
    report.hold={times,deltas};
    checks.push('stationary hover renews airborne particles at the same 3D point');
  }
  report.lightCache=(await stats()).lightCache;
  if(input.lightCache)assert.equal(report.lightCache.active,true,'source lens unexpectedly fell back');
  await move(.04,.06);
  if(subject.touch.motion==='dust'&&subject.touch.lifetime>2.35*subject.touch.release){
    await page.waitForFunction(id=>particleStudio.getModelingStats().touch.targets
      .some(x=>x.id===id&&x.energy<.006&&x.airborne),subject.id);
    assert(!(await stats()).touch.hit);
    const wake=await snap('02-left',true);
    report.departure=await difference(idle,wake);
    assert(report.departure.changed>45,'emitted material vanished along with the solid mask');
    checks.push('airborne particles outlast the closed surface');
  }
  await settled();await frame();
  const restored=await snap('03-recovered',true);
  report.activation=await difference(idle,hovered);
  report.restoration=await difference(idle,restored);
  console.log('image',report.openMs,report.activation,report.restoration);
  assert(report.activation.changed>450,'local effect not visible');
  assert(report.activation.changed<report.activation.pixels*.48,'unrelated materials changed');
  assert(report.activation.rim<report.activation.pixels*.006,'distant geometry unexpectedly disturbed');
  assert(report.restoration.mean<.15,'resting geometry did not recover');
  checks.push('real hit, local response, empty sky and restoration');
  const flow=el('.shot-flow');
  const beforeFlow=await el('#modelFrame').inputValue();
  await btn('shot-flow');await flow.waitFor({state:'visible'});
  assert.equal(await flow.locator('[data-flow=grains]').count(),1);
  assert.equal(await flow.locator('image').count(),1);
  const exported=page.waitForEvent('download');await btn('flow-save');
  const png=path.join(out,'04-node-layout.png');
  await (await exported).saveAs(png);
  const bytes=await readFile(png);
  assert.equal(bytes.readUInt32BE(16),3600);assert.equal(bytes.readUInt32BE(20),1752);
  await flow.locator('[data-flow=grains]').click();
  await flow.waitFor({state:'hidden'});
  assert.equal(await el('#modelFrame').inputValue(),beforeFlow);
  assert.equal(await action('model-tab-touch').getAttribute('aria-pressed'),'true');
  checks.push('live shot diagram exports PNG, routes to the active panel and leaves the playhead alone');
  await btn('model-tab-touch');await frame();await snap('04-controls');
  const buttonWidths=await page.evaluate(()=>Array.from(document.querySelectorAll('.mw-local-actions button'),b=>[b.offsetWidth,b.scrollWidth]));
  assert(buttonWidths.every(([w,s])=>s<=w+1),'button label overflows');
  if(input.selected===subject.id){
    await btn('touch-pin');await frame();
    await page.waitForFunction(id=>particleStudio.getModelingStats().touch.pin===id,subject.id);
    await page.waitForFunction(()=>particleStudio.getModelingStats().touch.targets.some(t=>t.energy>.92));
    const stayed=(await stats()).touch.hit;
    assert.equal(stayed.id,subject.id);
    await move(.04,.06);await frame();
    assert.deepEqual((await stats()).touch.hit.point,stayed.point);
    const selector=page.getByLabel('粒子运动',{exact:true});
    const original=await selector.inputValue();
    if(original!=='silk')await selector.selectOption('silk');
    await page.waitForFunction(()=>particleStudio.getModelingStats().touch.targets.some(t=>t.strands>0));
    const originalInk=await el('#model-ink').inputValue();
    const amount=Number(originalInk)>.9?'0.52':'1.18';
    const box=page.getByLabel('墨影浓度数值',{exact:true});
    await box.fill(amount);await box.press('Tab');
    await frame();
    assert.equal(Number(await el('#model-ink').inputValue()),Number(amount));
    await snap('04b-pin');
    await screen.focus();await press('Control+z');await frame();
    assert.equal(await el('#model-ink').inputValue(),originalInk);
    if(original!=='silk'){await selector.selectOption(original);await frame();}
    const ink=page.getByLabel('全景笔墨',{exact:true});
    const originalPrint=await ink.inputValue();
    if(original!=='dust'){await selector.selectOption('dust');await frame();}
    if(originalPrint!=='night')await ink.selectOption('night');
    await frame();
    await page.waitForFunction(()=>particleStudio.getModelingStats().touch.targets.some(t=>t.active&&t.motion==='dust'));
    const grain=(await stats()).touch.targets.find(t=>t.id===subject.id);
    if(input.lightCache){
      assert(grain.projected>0&&grain.projected<=grain.samples,'surface sampling lost its calibrated source');
      assert.equal(grain.strands,0,'a second ribbon was drawn over the grains');
    }else assert.equal(grain.projected,0);
    const life=el('#model-lifetime');
    const previous=await life.inputValue();
    const seconds=+previous<3?'3.95':'2.25';
    const timeBox=page.getByLabel('飘散寿命 / 秒数值',{exact:true});
    await timeBox.fill(seconds);await timeBox.press('Tab');await frame();
    assert.equal(await life.inputValue(),seconds);
    await screen.focus();await press('Control+z');await frame();
    assert.equal(await life.inputValue(),previous);
    const air=page.getByText('体积云海与风',{exact:true});
    await air.click();await frame();
    const getAir=()=>page.evaluate(()=>{
      const {washSpan,washHeight,washDrift,washClouds}=particleStudio.getModelingDocument();
      return {washSpan,washHeight,washDrift,washClouds};
    });
    const before=await getAir();
    await btn('ink-fit-cloud');await frame();
    const fitted=await getAir();
    assert(fitted.washClouds>0&&fitted.washSpan>=.2);
    await snap('04-fit');
    if(input.lightCache)assert.equal((await stats()).lightCache.active,true);
    if(JSON.stringify(before)!==JSON.stringify(fitted)){
      await screen.focus();await press('Control+z');await frame();
      assert.deepEqual(await getAir(),before);
    }
    checks.push('lifetime and world-space cloud placement are editable, undoable and independent of light baking');
    const night=await snap('04c-white-ink',true);
    await ink.selectOption('day');await frame();
    const paper=await snap('04d-black-ink',true);
    const polarity=await difference(night,paper);
    assert(polarity.changed>polarity.pixels*.68,'paper switch did not affect the displayed lens');
    report.polarity=polarity;
    await btn('touch-original');await frame();
    assert.equal(await ink.inputValue(),'off');
    if(original!=='dust'){await selector.selectOption(original);await frame();}
    if(input.pipeline==='physical'){
      const saturation=()=>page.evaluate(()=>particleStudio.getModelingDocument().saturation);
      const saved=await saturation();
      await btn('touch-mono');await frame();
      assert.notEqual(await saturation(),saved);
      await btn('touch-mono');await frame();
      assert.equal(await saturation(),saved);
    }
    if(originalPrint!=='off'){await ink.selectOption(originalPrint);await frame();}
    assert.equal((await stats()).touch.pin,subject.id);
    checks.push('dust, black / light grounds and original lens compare without losing the contact');
    await screen.focus();await press('Escape');await frame();
    assert(!(await stats()).touch.pin);
    await settled();
    checks.push('pin survives slider input, switching transport, undo and monochrome; Escape releases');
  }
  await btn('touch-full');await frame();
  if(input.washClouds>0&&input.washDrift>0){
    await move(.03,.04);await settled();await frame();
    const a=await snap('05-still-a',true);
    await page.waitForTimeout(1800);
    const b=await snap('05-still-b',true);
    report.ambient=await difference(a,b);
    assert(report.ambient.changed>500&&!((await stats()).touch.hit),'idle clouds failed to drift');
    checks.push('immersive atmosphere moves without a contact or a running timeline');
  }
  await target();
  const intervals=await page.evaluate(async()=>{
    const arr=[];let last=performance.now();
    for(let i=0;i<60;i++){
      await new Promise(requestAnimationFrame);
      const now=performance.now();arr.push(now-last);last=now;
    }
    return arr;
  });
  report.performance={preview:(await stats()).preview,intervals,
    averageMs:intervals.reduce((a,b)=>a+b,0)/intervals.length,p95:intervals.slice().sort((a,b)=>a-b)[56]};
  await snap('05-present');
  await move(custom?.83:.62,custom?.36:.53,17);await page.waitForTimeout(300);
  await snap('06-sweep');
  await move(.04,.03);await settled();
  await press('Escape');await frame();assert(!(await stats()).presenting);
  if(!custom||input.lightCache){
    await btn('touch-record');await target();
    await page.waitForTimeout(840);await press('Enter');await frame();
    const still=await page.evaluate(()=>particleStudio.getModelingDocument().objects.find(o=>o.touch?.enabled).touch.track);
    assert.equal(still.length,2,'a motionless hold should record only onset and release');
    assert(still[0].point&&!still[1].point&&still[1].time>.75);
    report.stillKeys=still;
    checks.push('one stationary contact records as onset and release, with no artificial movement');
    await btn('touch-clear');
  }
  await btn('touch-record');await target();
  await move(.555,.51,8);await page.waitForTimeout(150);await press('Enter');await frame();
  const n=await page.evaluate(()=>particleStudio.getModelingDocument().objects.find(o=>o.touch?.enabled).touch.track?.length);
  assert(n>=2,'no touch samples captured');report.keys=n;
  await btn('touch-review');await page.waitForTimeout(400);await snap('07-replay');
  if(!custom){
    await btn('model-tab-shot');await frame();
    await page.getByText('时间与光影曲线',{exact:true}).click();
    const value=page.getByLabel('当前帧曲线值',{exact:true});
    await value.fill('0.35');await btn('curve-save');await frame();
    const saved=await page.evaluate(()=>particleStudio.getModelingDocument().curves);
    assert.equal(saved.touchTime[0].value,.35);
    await screen.focus();await press('End');await frame();
    await value.fill('0.2');await btn('curve-save');await frame();
    assert.equal(await action('curve-jump').count(),2);
    await action('curve-jump').first().click();await frame();
    await snap('07-curve');
    await action('curve-remove').first().click();
    await action('curve-remove').first().click();
    assert(!(await page.evaluate(()=>particleStudio.getModelingDocument().curves)));
    await btn('model-tab-touch');
    checks.push('shot time curves add, seek, reverse and clear');
  }
  await btn('touch-clear');await press('Control+z');await frame();
  assert.equal(await page.evaluate(()=>particleStudio.getModelingDocument().objects.find(o=>o.touch?.enabled).touch.track?.length),n);
  await btn('touch-clear');
  await btn('touch-enable');assert(!(await stats()).error);
  await btn('touch-enable');await frame();
  checks.push('immersive preview, pointer sweep, recording, replay, clear, undo and toggle');
  for(const width of [1520,1000]){
    await page.setViewportSize({width,height:width===1000?720:928});
    for(const name of ['objects','form','touch','light','shot','physics']){
      await btn('model-tab-'+name);await frame();
      const bad=await page.evaluate(()=>Array.from(document.querySelectorAll('.mw-toolbar,.mw-timeline,.mw-inspector-nav,.mw-fields,.mw-local-actions button'))
        .filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+3).map(e=>[e.className,e.scrollWidth,e.clientWidth]));
      assert.deepEqual(bad,[],name+' overflow @'+width+' '+JSON.stringify(bad));
      await snap(width+'-'+name);
    }
  }
  checks.push('wide and compact editor layout');
  assert.deepEqual(errors,[]);
  console.log('passed',checks,'keys',n,'avg RAF',report.performance.averageMs,'P95',report.performance.p95);
} catch(e){
  console.log('last',JSON.stringify(await stats()).slice(-500),errors);
  await snap('failed').catch(()=>{});throw e;
} finally {
  await writeFile(path.join(out,'result.json'),JSON.stringify(report,null,2));
  await browser.close();server.httpServer?.closeAllConnections?.();await server.close();
}
