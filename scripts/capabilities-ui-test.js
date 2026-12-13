import assert from 'node:assert/strict';
import { mkdir,stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL,fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { preview } from 'vite';

const out=path.resolve(process.argv[2]),ref=path.resolve(process.argv[3]);
const full=process.argv.includes('--sealed');
await mkdir(out,{recursive:true});
const server=await preview({preview:{host:'127.0.0.1'},logLevel:'error'});
const browser=await chromium.launch({channel:'chrome'});
const page=await browser.newPage({viewport:{width:1450,height:890}});
const errors=[],frames=[];page.setDefaultTimeout(9000);
page.on('pageerror',e=>errors.push(e.message));
page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,320));});
await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.testValue=text;}}}));
const el=s=>page.locator(s);
const find=el('.cp-tools input');
const shot=async name=>{
  await page.mouse.move(1,1);
  const overflow=await page.evaluate(()=>[...document.querySelectorAll('.pms-check,.cp-header,.cp-columns,.cp-detail,.cp-rows,.cp-entry,.cp-tools,.cp-command,.cp-filters')].filter(t=>t.clientWidth&&t.scrollWidth>t.clientWidth+2).map(t=>t.className));
  if(overflow.length)errors.push([name,...overflow.slice(0,3)]);
  await page.screenshot({path:path.join(out,name+'.png')});frames.push(name);
};
async function exercise(prefix){
  await find.waitFor();
  assert.equal(await el('.cp-entry').count(),345);
  await find.fill('GI');
  assert.equal(await el('.cp-rows [data-level=V]').count(),0);
  assert.equal(await el('.cp-rows [data-row=LT01]').count(),1);
  await shot(prefix+'-gi');
  await find.fill('DLSS');assert.equal(await el('.cp-detail .cp-state').textContent(),'尚未实现');
  await find.fill('布料');await el('[data-row=AN16]').click();
  assert.equal(await el('.cp-detail .cp-state').textContent(),'示例已用');
  await el('.cp-copy').click();assert.equal(await page.evaluate(()=>window.testValue),'node automation/director.js --support AN16');
  if(full&&prefix==='offline'){
    const proof=await el('.cp-detail a').evaluate(a=>a.href);
    assert((await stat(fileURLToPath(proof))).isFile());
  }
  await el('.cp-reset').click();
  await el('.cp-tools select').selectOption('WA');
  assert.equal(await el('.cp-entry').count(),12);
  await el('[data-row=WA03]').click();
  assert.equal(await el('.cp-detail .cp-state').textContent(),'部分实现');
  await shot(prefix+'-water');
  await page.keyboard.press('ArrowDown');
  assert.equal(await el('.cp-entry[aria-pressed=true]').getAttribute('data-row'),'WA04');
  await el('.cp-filter[data-level=V]').click();
  assert.equal(await el('.cp-entry').count(),5);
  await find.fill('not_here');
  assert.equal(await el('.cp-entry').count(),0);
  assert.equal(await el('.cp-copy').count(),0);
  await el('.cp-reset').click();
  await find.fill('PCSS');assert.equal(await el('.cp-entry').count(),1);
  assert.equal(await el('.cp-detail .cp-state').textContent(),'示例已用');
}
try{
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(()=>window.particleStudio?.isReady(),null,{timeout:90000});
  await el('#workspace-menu-help').click();
  await el('#workspace-menu-help-popup [data-command=capabilities]').click();
  await exercise('app');
  await page.setViewportSize({width:1024,height:700});await shot('app-small');
  await page.keyboard.press('Escape');await el('dialog.pms-check-dialog').waitFor({state:'detached'});
  await page.keyboard.press('Control+k');
  await page.keyboard.type('capability');await page.keyboard.press('Enter');
  await find.waitFor({timeout:5000});
  await el('.cp-close').click();
  await page.setViewportSize({width:1380,height:910});
  await page.goto(pathToFileURL(path.join(ref,'03_能力核对.html')).href);
  await exercise('offline');
  await page.setViewportSize({width:390,height:840});
  await find.fill('Lumen');await shot('mobile');
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({ok:true,frames,errors}));
}catch(e){console.error(errors);await shot('failure');throw e;}
finally{await browser.close();await server.close();}
