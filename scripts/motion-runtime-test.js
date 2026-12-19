// Isolated native app: synthetic articulated paper, motion and silent WAV.
// An optional existing project is only opened for live timing/seek checks.
import {quietEnv,quietWindow} from './fixtures/quiet-window.js';
import path from 'node:path';
import { writeFile,mkdtemp,mkdir,readFile,stat } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { _electron } from 'playwright';
import ffmpeg from 'ffmpeg-static';
import { motionFixture } from './motion-fixture.js';
import { checkFullRigs } from './motion-integrity.js';
const root=path.resolve(process.argv[2]||'verification/motion');
await mkdir(root,{recursive:true});
const out=await mkdtemp(path.join(root,'run-'));
console.log(out);
const packaged=process.env.PMS_EXECUTABLE;
const env=quietEnv();
const app=await _electron.launch({executablePath:path.resolve(packaged||'node_modules/electron/dist/electron.exe'),
  args:[...(packaged?[]:['.']),'--mute-audio','--user-data-dir='+path.join(out,'profile'),
    '--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling'],env,timeout:70000});
let page;
const errors=[],checks=[];
const report={out,checks,errors};
const check=name=>{checks.push(name);console.log('PASS',name);};
try{
  page=await app.firstWindow();
  report.app=await quietWindow(app,page);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'||/GL_INVALID|shader error/i.test(m.text()))errors.push(m.text().slice(0,650));});
  page.on('dialog',d=>{errors.push('Unexpected dialog: '+d.type());return d.dismiss();});
  const $=s=>page.locator(s).first(),button=id=>$('[data-studio-action="model-'+id+'"]');
  const tab=mode=>$('[data-workspace-mode="'+mode+'"]').click();
  const state=()=>page.evaluate(()=>particleStudio.getModelingStats());
  const settled=async()=>{
    await page.waitForFunction(()=>!particleStudio.getModelingStats()?.busy,null,{timeout:90000});
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
    const s=await state();
    assert(!s.error,s.error);
    return s;
  };
  const seek=async value=>{
    await $('#modelFrame').fill(String(value));await $('#modelFrame').press('Tab');
    return settled();
  };
  const key=async k=>{await $('.mw-stage canvas').focus();await page.keyboard.press(k);};
  const choose=async name=>{
    const file=path.join(out,name);
    await app.evaluate(({dialog},dest)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:dest});},file);
    return file;
  };
  await page.waitForFunction(()=>window.particleStudio?.isReady(),null,{timeout:90000});
  await page.evaluate(()=>{
    const el=document.createElement('input');
    el.type='file';el.multiple=true;el.id='qa-input';el.hidden=true;document.body.append(el);
  });
  const fixture=motionFixture();
  const model=path.join(out,'叶片.pmx'),anim=path.join(out,'旋转.vmd'),audio=path.join(out,'节拍.wav');
  await mkdir(path.join(out,'maps'));
  await writeFile(model,fixture.pmx);await writeFile(anim,fixture.vmd);await writeFile(audio,fixture.wav);
  await writeFile(path.join(out,'maps','paper.png'),fixture.image);
  async function drop(files){
    await $('#qa-input').setInputFiles(files);
    await page.evaluate(()=>{
      const dt=new DataTransfer();
      for(const f of document.querySelector('#qa-input').files)dt.items.add(f);
      const target=document.body;
      for(const type of ['dragenter','dragover','drop'])target.dispatchEvent(new DragEvent(type,{dataTransfer:dt,bubbles:true,cancelable:true}));
    });
    await page.waitForFunction(()=>!particleStudio.getFileDropState().busy&&particleStudio.getFileDropState().result!==null,null,{timeout:80000});
    return page.evaluate(()=>particleStudio.getFileDropState().result);
  }
  const result=await drop([model,anim,audio]);
  assert.equal(result.ok,true,result.error);
  assert.equal(result.mode,'motion');
  await page.waitForFunction(()=>particleStudio.getModelingStats()?.motion?.length===1);
  const s=await settled();
  assert.equal(s.motion[0].textures,1);
  assert.equal(s.motion[0].sdef,3);
  assert.equal(s.score.name,'节拍.wav');
  assert.equal(s.motion[0].clip.matched,1);
  assert.equal(await $('#modelTimeline').getAttribute('max'),'120');
  check('Drop PMX + VMD + WAV from layout, open native editor, resolve relative texture');
  await tab('animation');
  assert.equal(await $('body').getAttribute('data-workspace-view'),'modeling');
  const shotA=await $('.mw-stage canvas').screenshot();
  await seek(51);
  const shotB=await $('.mw-stage canvas').screenshot();
  assert(!shotA.equals(shotB),'The animation did not deform the actual render');
  await seek(8);await seek(51);
  assert(shotB.equals(await $('.mw-stage canvas').screenshot()),'Random seeks did not reproduce the same pose');
  await key('[');await seek(85);await key(']');
  assert.equal((await state()).range.first,51);
  assert.equal((await state()).range.last,85);
  await key('Space');await page.waitForTimeout(1300);
  const forward=await state();
  assert(forward.playing&&!forward.score.paused&&forward.preview.time>=50/60&&forward.preview.time<85/60);
  await key('j');await page.waitForTimeout(300);
  const reverse=await state();
  assert(reverse.playing&&reverse.direction===-1&&reverse.score.paused&&reverse.preview.time>=50/60&&reverse.preview.time<85/60);
  await key('k');await key('\\');
  assert.equal((await state()).range,null);
  check('Pixel-identical random seeks, review range, play, reverse, pause and clear');
  await button('score').click();assert((await state()).score.muted);
  await key('Control+z');assert(!(await state()).score.muted);
  const baseClip=await page.evaluate(()=>particleStudio.getModelingDocument().objects[0].asset);
  const second=path.join(out,'take 2.vmd');
  await writeFile(second,fixture.vmd);
  await $('#modelMotionInput').setInputFiles(second);
  await page.waitForFunction(()=>particleStudio.getModelingStats()?.motion?.[0]?.clip?.name==='take 2');
  await settled();
  await key('Control+z');await settled();
  assert.equal(await page.evaluate(()=>particleStudio.getModelingDocument().objects[0].asset),baseClip);
  await key('Control+y');await settled();
  assert.equal((await state()).motion[0].clip.index,1);
  check('Add another action to the same native part, score mute, undo and redo');
  const destination=await choose('saved.pms');
  await key('Control+Shift+s');
  await page.waitForFunction(()=>document.querySelector('.studio-project-name')?.textContent?.includes('saved')||
    document.body.innerText.includes('saved'),null,{timeout:12000}).catch(()=>{});
  const doc=JSON.parse(await readFile(destination,'utf8'));
  assert(doc.modeling.standalone);
  assert(!JSON.stringify(doc).includes(out));
  await $('#projectInput').setInputFiles(destination);
  await settled();
  assert.equal((await state()).motion[0].clip.index,1);
  check('Save and reopen embedded action library, no local absolute paths in the project');
  await tab('output');
  await $('#model-size').selectOption('1280x640');
  await $('#model-duration').fill('0.5');await $('#model-duration').press('Tab');await settled();
  const glb=await choose('frame.glb');
  await button('all').click();await settled();
  assert.equal((await readFile(glb)).toString('ascii',0,4),'glTF');
  const movie=await choose('test.mp4');
  await button('video').click();await settled();
  assert((await stat(movie)).size>512);
  const probe=spawnSync(ffmpeg,['-hide_banner','-i',movie,'-map','0:v:0','-map','0:a:0','-f','null','-'],{windowsHide:true});
  const stderr=probe.stderr.toString();
  assert.equal(probe.status,0,stderr.slice(-600));
  assert.match(stderr,/Audio: aac/);assert.match(stderr,/1280x640/);assert.match(stderr,/frame=\s*30\s/);
  check('Static GLB plus H.264 / AAC output with full-frame accounting');
  const existing=process.env.PMS_TEST_PROJECT;
  if(existing){
    const load=async()=>{
      await $('#projectInput').setInputFiles(path.resolve(existing));
      await page.waitForFunction(()=>particleStudio.getModelingStats()?.motion?.[0]?.bones>2,null,{timeout:80000});
      await settled();
    };
    await load();
    const finished=async()=>{
      await page.waitForFunction(()=>['ready','fallback'].includes(particleStudio.getModelingStats().motion?.[0]?.physics?.status),null,{polling:200,timeout:150000});
      const physics=(await state()).motion[0].physics;
      assert.equal(physics.status,'ready',physics.error);
      return physics;
    };
    report.first=await finished();
    await tab('animation');
    const baseline=await state();
    assert(baseline.motion[0].clip.matched>0);
    if(baseline.score?.duration>0){
      await button('match-score').click();
      assert(Math.abs(await page.evaluate(()=>particleStudio.getModelingDocument().duration)-baseline.score.duration)<.001);
      await button('match-motion').click();
      assert(Math.abs(await page.evaluate(()=>particleStudio.getModelingDocument().duration)-baseline.motion[0].clip.duration)<.001);
    }
    await seek(720);await key('j');await page.waitForTimeout(550);
    const s=await state();assert(s.motion[0].time<11.8&&s.motion[0].simulated&&s.score?.paused);
    await key('k');await seek(1);
    const copy=await choose('project-roundtrip.pms');
    await key('Control+Shift+s');
    await page.waitForFunction(()=>document.body.innerText.includes('project-roundtrip'),null,{timeout:45000});
    const restored=JSON.parse(await readFile(copy,'utf8'));
    const original=JSON.parse(await readFile(existing,'utf8'));
    checkFullRigs(original.modeling,baseline.motion);
    assert(restored.modeling.assets[0].dataUrl===original.modeling.assets[0].dataUrl,'Motion payload changed on save');
    check('Full source bundle, score and physics options survive a desktop Save As');
    await $('#projectInput').setInputFiles(destination);
    await page.waitForFunction(()=>particleStudio.getModelingStats()?.motion?.[0]?.bones===2);
    await $('#projectInput').setInputFiles(copy);
    await page.waitForFunction(()=>particleStudio.getModelingStats()?.motion?.[0]?.bones>2,null,{timeout:80000});
    report.second=await finished();
    checkFullRigs(restored.modeling,(await state()).motion);
    assert(report.second.reused,'Cached physics did not survive project replacement');
    check('Existing project: full dynamics bake, reverse with audio paused, disk-cache reopen');
  }
  assert.deepEqual(errors,[]);
}catch(e){
  console.error('UI',await page?.evaluate(()=>[document.body.dataset.workspaceView,document.querySelector('.mw-status')?.textContent,particleStudio.getFileDropState()]).catch(()=>null));
  console.error(errors);throw e;
}finally{
  await writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2));await app.close();
}
