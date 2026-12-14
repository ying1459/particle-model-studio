import { chromium } from 'playwright';
import { mkdir,stat } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL,fileURLToPath } from 'node:url';
import { collection } from './forge-collection.js';
const root=path.resolve(process.argv[2]),out=path.resolve(process.argv[3]);
await mkdir(out,{recursive:true});
const browser=await chromium.launch({channel:'chrome'});
const page=await browser.newPage({viewport:{width:1480,height:920}});
const errors=[];
const el=s=>page.locator(s);
page.on('pageerror',e=>errors.push(e.message));
page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,250));});
page.on('request',r=>{if(!r.url().startsWith('file:'))errors.push(r.url());});
const screenshot=async(name)=>{
  const bad=await page.evaluate(()=>[...document.querySelectorAll('body,header,.work,.intro,.titleline,#gallery,.links,.terminal,video,.comparison,footer')].filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth+2).map(el=>[el.className,el.clientWidth,el.scrollWidth]));
  if(bad.length)errors.push([name,bad]);
  await page.screenshot({path:path.join(out,name+'.png')});
};
try{
  // Keep this test's path and command out of the user's actual clipboard.
  await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.lastCopy=text;}}}));
  await page.goto(pathToFileURL(path.join(root,'00_开始.html')).href);
  await page.waitForFunction(n=>document.querySelectorAll('#gallery img').length===n,collection.length);
  const version=await el('header .brand small').textContent();
  assert(/^\d+\.\d+\.\d+$/.test(version)&& (await el('footer').textContent()).includes(version),'guide version mismatch');
  await page.evaluate(()=>Promise.all([...document.images].filter(i=>i.src).map(image=>image.decode())));
  await screenshot('01-home');
  for(const [i,item] of collection.entries()){
    await el('#gallery button').nth(i).click();
    assert.equal(await el('h1').textContent(),item.title);
    for(const name of ['scene.pms','result.json','plan.json','proof.png','model.glb','frame.png'])
      assert((await stat(path.join(root,'示范工程',item.dir,name))).isFile());
    if(item.video){
      await page.waitForFunction(()=>document.querySelector('#player').readyState>=1);
      await el('#cover').click();
      await page.waitForFunction(()=>document.querySelector('#player').currentTime>.15);
      assert(await el('#cover').isHidden());
      await el('#player').evaluate(p=>p.pause());
      if(i===0){
        await el('#mark').click();
        await page.waitForFunction(()=>!document.querySelector('video').seeking&&document.querySelector('#clock').textContent.includes('118'));
        await el('#next').click();
        await page.waitForFunction(()=>!document.querySelector('video').seeking&&document.querySelector('#clock').textContent.includes('119'));
        await el('#prev').click();
        await page.waitForFunction(()=>!document.querySelector('video').seeking&&document.querySelector('#clock').textContent.includes('118'));
        await screenshot('02-impact');
        await el('#examine').click();
        await el('#copy').click();
        const replay=await page.evaluate(()=>window.lastCopy);
        assert(replay.includes('--render')&&replay.includes('--frame 118 ')&&replay.includes('--frames 110,112,114,116,118,120,122,124,126'));
        await el('#rebuild').click();
      }
    }else{
      assert(await el('#photo').isVisible());await el('#photo').evaluate(e=>e.decode());
    }
    await el('#path').click();
    assert.equal(await page.evaluate(()=>window.lastCopy),path.join(root,'示范工程',item.dir,'scene.pms'));
    await el('#copy').click();
    const command=await page.evaluate(()=>window.lastCopy);
    assert(command.startsWith('node automation/director.js ')&&command.includes(item.recipe+'.json'));
    const links=await page.evaluate(()=>[...document.querySelectorAll('a')].filter(e=>e.offsetWidth&&!e.hash).map(e=>e.href));
    for(const link of links){
      const full=fileURLToPath(link);
      assert(full.startsWith(root+path.sep),link);
      if(!link.endsWith('SHA256SUMS.txt')||process.argv.includes('--sealed'))assert((await stat(full)).isFile());
    }
  }
  if(await el('#compare').isVisible()){
    await el('#lit').click();
    await el('#left').evaluate(e=>e.decode());
    await el('#split').press('ArrowRight');
    assert.equal(await el('#split').inputValue(),'33');
    await el('#compare').evaluate(e=>e.scrollIntoView({behavior:'instant'}));
    await screenshot('03-compare');await el('#old').click();
  }
  await el('#gallery button').first().click();
  await el('#gallery button').first().press('ArrowRight');assert.equal(await el('h1').textContent(),collection[1].title);
  await el('#gallery button').nth(1).press('ArrowLeft');
  for(const [w,h] of [[1280,720],[1024,768],[820,1000],[390,844]]){
    await page.setViewportSize({width:w,height:h});
    await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
    await screenshot('top-'+w);
    await el('#agent').evaluate(e=>e.scrollIntoView({behavior:'instant'}));
    await screenshot('cli-'+w);
  }
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({ok:true,projects:collection.length,errors}));
}catch(error){console.error(errors);await screenshot('failed');throw error;}
finally{await browser.close();}
