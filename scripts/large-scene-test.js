import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { preview } from 'vite';
import { chromium } from 'playwright';

const out=path.resolve(process.argv[3]||'verification/large-scene');
await mkdir(out,{recursive:true});
const server=await preview({preview:{host:'127.0.0.1'},logLevel:'error'});
const browser=await chromium.launch({channel:'chrome'});
const page=await browser.newPage({viewport:{width:1630,height:938},acceptDownloads:true});
page.setDefaultTimeout(50000);
const errors=[],checks=[],overflow=[];
const el=q=>page.locator(q),action=name=>el('[data-studio-action="'+name+'"]'),btn=name=>action(name).click();
const field=title=>el('[aria-label="'+title+'"]');
const doc=()=>page.evaluate(()=>particleStudio.getModelingDocument());
const stats=()=>page.evaluate(()=>particleStudio.getModelingStats());
const nextFrame=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
const update=async(control,n)=>{await control.fill(String(n));await control.press('Tab');await nextFrame();};
const uiText=async()=>({app:await el('.mw-status').textContent(),dialog:await el('.forge-dialog[open] output').allTextContents()});
const snapshot=async name=>{
  await nextFrame();
  await page.mouse.move(2,3);
  const bad=await page.evaluate(()=>[...document.querySelectorAll('.mw-toolbar,.mw-fields,.mw-inspector-nav,.forge-dialog[open],.forge-drawing,.forge-shape,.mw-timeline')].filter(el=>el.offsetWidth&&el.scrollWidth>el.clientWidth+2).map(el=>[el.className,el.scrollWidth,el.clientWidth]));
  if(bad.length)overflow.push({name,bad});
  await page.screenshot({path:path.join(out,name+'.png'),animations:'disabled'});
};
page.on('pageerror',e=>{console.error(e);errors.push(e.message);});
page.on('console',m=>{
  if(m.type()==='error'||/GL_INVALID|shader error/i.test(m.text())){
    errors.push(m.text().slice(0,1200));console.error(m.text().slice(0,1500));
  }
});
const project=JSON.parse((await readFile(path.resolve(process.argv[2]),'utf8')).replace(/^\uFEFF/,''));
const report={errors,overflow,checks};
async function playback() {
  await btn('model-first');
  await nextFrame();
  await btn('model-play');
  const data=await page.evaluate(async()=>{
    const points=[],now=()=>performance.now(),start=now(),api=window.particleStudio;
    while(now()-start<5100){
      await new Promise(resolve=>requestAnimationFrame(resolve));
      const stats=api.getModelingStats();
      const frame=Number(document.querySelector('#modelFrame').value);
      if(points.at(-1)?.frame!==frame)points.push({frame,t:now()-start,ms:stats.frameMs,width:document.querySelector('.mw-stage canvas').width});
    }
    return points;
  });
  await btn('model-play');
  await nextFrame();
  await page.waitForFunction(()=>!particleStudio.getModelingStats().playing);
  const gaps=data.slice(1).map((v,i)=>v.t-data[i].t).sort((a,b)=>a-b);
  const widths=[...new Set(data.map(p=>p.width))];
  return {frames:data.length,ms:Math.round(data.at(-1).t),maxGap:Math.round(gaps.at(-1)),median:Math.round(gaps[gaps.length>>1]),widths};
}
try{
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(()=>window.particleStudio?.isReady(),null,{timeout:90000});
  const before=Date.now();
  await el('#projectInput').setInputFiles(path.resolve(process.argv[2]));
  await page.waitForFunction(n=>particleStudio.getModelingStats()?.active&&particleStudio.getModelingStats().ready&&particleStudio.getModelingDocument().objects.length===n,project.modeling.objects.length,{timeout:80000});
  await nextFrame();
  report.openMs=Date.now()-before;
  await btn('model-tab-objects');
  await snapshot('01-open');
  const original=await doc();
  assert.equal(original.selected,'float');
  assert.equal(original.objects.find(o=>o.id==='stand').along.align,'span');
  report.play=await playback();
  await snapshot('02-paused');
  report.play2=await playback();
  report.stats=await stats();
  checks.push('Open a multi-kit production .pms through the file input and play twice');
  await btn('model-first');
  await nextFrame();
  assert.equal(await el('#modelPreset').count(),0,'no implicit template selector');
  await el('.mw-stage canvas').focus();
  await page.keyboard.press('Control+f');
  await field('搜索部件').fill('瓷面滑道');
  assert.equal(await el('.mw-item:visible').count(),1);
  await field('搜索部件').press('Enter');
  assert.equal((await doc()).selected,'chute');
  await el('.mw-related summary').click();
  const related=el('.mw-related [data-ref]');
  assert(await related.count()>=4);
  await snapshot('03-links');
  await btn('model-delete');
  assert.equal((await doc()).objects.length,original.objects.length);
  assert.match((await uiText()).app,/解除/);
  await el('.mw-related [data-ref=stand]').click();
  assert.equal((await doc()).selected,'stand');
  await btn('model-tab-form');
  await update(field('沿线数量'),5);
  assert.equal((await doc()).objects.find(o=>o.id==='stand').along.count,5);
  await snapshot('04-spans');
  await el('.mw-stage canvas').focus();
  await page.keyboard.press('Control+z');await nextFrame();
  assert.equal((await doc()).objects.find(o=>o.id==='stand').along.count,4);
  await btn('model-tab-objects');
  await field('筛选部件').selectOption('physics');
  await field('搜索部件').fill('water');
  assert.equal(await el('.mw-item:visible').count(),1);
  await el('[data-model-id=pool]').click();
  assert.equal((await doc()).selected,'pool');
  await field('搜索部件').fill('ghost-01');
  assert.equal(await el('.mw-item:visible').count(),0);
  await btn('parts-reset');
  assert.equal(await el('.mw-item:visible').count(),original.objects.length);
  await btn('model-tab-physics');
  await snapshot('05-water');
  await btn('model-tab-light');
  await update(el('#model-softness + input'),1.18);
  assert.equal((await doc()).softness,1.18);
  await el('.mw-stage canvas').focus();await page.keyboard.press('Control+z');await nextFrame();
  assert.equal((await doc()).softness,original.softness);
  await page.setViewportSize({width:1024,height:730});
  await btn('model-tab-objects');
  await snapshot('06-compact');
  checks.push('Ctrl+F, name/ID/scope filter, linked navigation, protected delete, edit support count, softness and undo');
  assert.deepEqual(overflow,[]);
  assert.deepEqual(errors,[]);
} catch(e) {
  await snapshot('failure').catch(()=>{});
  errors.push(String(e));throw e;
} finally {
  await writeFile(path.join(out,'result.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report).slice(0,1150));
  await browser.close();await server.close();
}
