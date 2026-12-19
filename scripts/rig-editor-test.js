// Exercise the shipped editor with generated geometry only. No source file
// paths, model IDs or licensed character data are embedded in the checks.
import {quietEnv,quietWindow} from './fixtures/quiet-window.js';
import path from 'node:path';
import { writeFile,mkdtemp,mkdir,readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { _electron } from 'playwright';
import {mannequinFile} from './fixtures/rig-mannequin.js';
import {makeModelObject,blankModel,normalizeModelingRecipe} from '../src/core/modeling-recipe.js';
import {motionSettings} from '../src/core/motion-package.js';
const root=path.resolve(process.argv[2]||'verification/rig-editor');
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
  report.app=await quietWindow(app,page,{width:1720,height:980});
  page.on('pageerror',e=>errors.push(e.stack||e.message));
  page.on('console',m=>{if(m.type()==='error'||/GL_INVALID|shader error/i.test(m.text()))errors.push(m.text().slice(0,650));});
  page.on('dialog',d=>{errors.push('Unexpected dialog: '+d.type());return d.dismiss();});
  page.setDefaultTimeout(12500);
  const $=s=>page.locator(s).first(),button=id=>$('[data-studio-action="model-'+id+'"]');
  const tab=mode=>$('[data-workspace-mode="'+mode+'"]').click();
  const state=()=>page.evaluate(()=>particleStudio.getModelingStats());
  const settled=async()=>{
    await page.waitForFunction(()=>!particleStudio.getModelingStats()?.busy,null,{timeout:16500});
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

  {
  await tab('modeling');
  await button('add').click();await button('orbit').click();
  await settled();
  const canvas=$('.mw-stage canvas');
  const rect=await canvas.boundingBox(),{x,y,width:w,height:h}=rect;
  const drag=async (from,to,mouse='middle')=>{
    await page.mouse.move(x+from[0]*w,y+from[1]*h);
    await page.mouse.down({button:mouse});
    await page.mouse.move(x+to[0]*w,y+to[1]*h,{steps:14});
    await page.mouse.up({button:mouse});
    return (await settled()).orbit;
  }
  const radius=p=>Math.hypot(...p.position.map((x,i)=>x-p.target[i]));
  const initial=report.original=(await state()).orbit;
  const under=report.under=await drag([.35,.8],[.35,.22]);
  assert(under.position[1]<under.target[1]);
  assert.deepEqual(under.target,initial.target);
  assert(Math.abs(radius(initial)-radius(under))<1e-6);
  const turn=report.top=await drag([.65,.84],[.65,.09]);
  assert(Math.abs(radius(initial)-radius(turn))<1e-6);
  await page.keyboard.down('Shift');
  const pan=report.pan=await drag([.3,.4],[.6,.58]);
  await page.keyboard.up('Shift');
  assert(Math.abs(radius(pan)-radius(turn))<1e-6);assert.notDeepEqual(pan.target,turn.target);
  await page.mouse.move(x+w*.7,y+h*.4);await page.mouse.wheel(0,-260);await page.waitForTimeout(150);
  const zoom=report.zoom=(await state()).orbit;assert(radius(zoom)<radius(pan));assert.notDeepEqual(zoom.target,pan.target);
  await key('f');const focused=report.focus=(await settled()).orbit;
  await page.getByRole('button',{name:/仰视 · 保持/}).click();
  const bottom=report.bottom=(await settled()).orbit;
  assert(bottom.position[1]<bottom.target[1]&&Math.abs(bottom.position[0]-bottom.target[0])<1e-6);
  check('Orbit below ground, pass through pole, scale-correct pan, cursor zoom, focus, axis view');
  const s1=await page.evaluate(()=>particleStudio.getModelingDocument().camera);
  await button('shot').click();await settled();await button('orbit').click();await settled();
  assert.deepEqual(s1,await page.evaluate(()=>particleStudio.getModelingDocument().camera));
  check('Free navigation did not change shot');
  }
  async function actorFile(id,options){
    const b=await mannequinFile(options);
    const item=makeModelObject('asset',id,{name:id,asset:id,shape:1.75,inPlace:false});
    const asset={id,name:id+'.glb',dataUrl:'data:model/gltf-binary;base64,'+b.toString('base64')};
    const recipe=normalizeModelingRecipe({...blankModel(),...motionSettings(1.75,2),
      selected:id,objects:[item],assets:[asset]});
    const doc={format:'particle-model-studio-project',schemaVersion:1,appVersion:report.app,
      savedAt:new Date().toISOString(),scene:{options:{},model:null,sceneModels:null},
      modeling:{...recipe,standalone:true,openOnLoad:true}};
    const file=path.join(out,id+'.pms');await writeFile(file,JSON.stringify(doc));return file;
  }
  const target=await actorFile('DifferentLayout',{names:'plain',extra:false,scale:11,legs:.43});
  const src=await actorFile('Source',{});
  await $('#projectInput').setInputFiles(target);
  await page.waitForFunction(()=>particleStudio.getModelingStats()?.rigs?.length===1);
  await tab('animation');await settled();
  const fileEvent=page.waitForEvent('filechooser');await button('retarget').click();
  await (await fileEvent).setFiles(src);
  await page.waitForFunction(()=>particleStudio.getModelingStats()?.rigs?.[0]?.mapped?.matched.length===16);
  await settled();
  const mapping=(await state()).rigs[0].mapped;
  assert.equal(mapping.guessed.length,7);
  assert.equal(mapping.unmatched.length,0);assert(mapping.matched.every(x=>x.to.startsWith('Joint_')));
  check('Transfer animated GLB to unnamed, differently proportioned GLB');
  await seek(85);await key(']');await seek(1);
  // Audit resolved framebuffer bytes, not a CPU encode/decode loop. The
  // readback deliberately synchronizes the GPU, so do not time FPS here.
  await page.evaluate(()=>{
    const gl=document.querySelector('.mw-stage canvas').getContext('webgl2');
    const read=gl.getBufferSubData,draw=gl.drawElements;
    const proof=window.previewProof={original:[],shown:new Map(),record:false};
    const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).join(',');
    gl.getBufferSubData=function(...args){
      const value=read.apply(this,args);
      if(proof.record&&args[0]===gl.PIXEL_PACK_BUFFER)proof.original.push(hash(args[2]));
      return value;
    };
    gl.drawElements=function(...args){
      const value=draw.apply(this,args);
      if(proof.watch&&args[1]===6&&!gl.getParameter(gl.FRAMEBUFFER_BINDING)){
        const frame=document.querySelector('#modelFrame').valueAsNumber-1;
        if(!proof.shown.has(frame)){
          const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight,data=new Uint8Array(w*h*4);
          gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,data);
          proof.shown.set(frame,hash(data));
        }
      }
      return value;
    };
  });
  const record=()=>page.evaluate(()=>{previewProof.original=[];previewProof.record=true;});
  const verify=async (direction,count)=>{
    const source=await page.evaluate(async()=>{
      const proof=window.previewProof;
      proof.record=false;proof.shown.clear();
      return Promise.all(proof.original);
    });
    assert.equal(source.length,count);
    const prior=await page.evaluate(bytes=>{
      const p=window.previewProof;
      const old=p.source;
      p.source=[...bytes,...(old?.slice(bytes.length)||[])];
      return old?.[0];
    },source);
    if(prior)assert.notEqual(source[0],prior,'Dragging the foot should change the first image');
    await key(direction);
    await page.evaluate(()=>{previewProof.watch=true;});
    await page.waitForFunction(()=>previewProof.shown.size===85,null,{timeout:32000});
    const mismatches=await page.evaluate(async()=>{
      const p=window.previewProof;p.watch=false;
      const pixels=await Promise.all(p.source.map((_,i)=>p.shown.get(i)));
      return p.source.flatMap((original,i)=>pixels[i]===original?[]:[i+1]);
    });
    await key('k');await settled();await seek(1);
    assert.deepEqual(mismatches,[]);
    check('85/85 GPU frame hashes match '+(direction==='j'?'in reverse after partial repair':'in forward playback'));
  };
  await record();await button('cache').click();
  await page.waitForFunction(()=>particleStudio.getModelingStats()?.frameCache?.ready===85,null,{timeout:35000});
  await settled();
  const replay=(await state()).frameCache;
  assert.equal(replay.storage,'memory');assert.equal(replay.diskBytes,0);
  assert(replay.working<=replay.budget);assert(replay.compressed);
  await key('Space');await page.waitForTimeout(780);
  assert((await state()).preview.cached);
  await key('k');await settled();await seek(1);
  check('Memory-only preview and live pause');
  await verify('l',85);
  await button('pose').click();await settled();
  const point=async name=>(await state()).posePoints.find(p=>p.point===name);
  const leg=await point('leftFoot');
  await page.mouse.move(leg.x,leg.y);await page.mouse.down();
  await page.mouse.move(leg.x+8,leg.y-64,{steps:8});await page.mouse.up();
  const edit=await settled();
  const foot=await point('leftFoot');
  assert(foot.y<leg.y-32);
  assert.equal(edit.frameCache.ready,61);
  await record();await button('cache').click();await page.waitForFunction(()=>particleStudio.getModelingStats()?.frameCache?.ready===85);
  await settled();await verify('j',24);
  await key('Control+z');await settled();
  assert(Math.abs((await point('leftFoot')).y-leg.y)<.5);
  await key('Control+y');await settled();
  assert(Math.abs((await point('leftFoot')).y-foot.y)<.5);
  check('Recompute 24 of 85 frames; undo / redo the same direct edit');
  const saved=await choose('repose.pms');await key('Control+Shift+s');
  await page.waitForFunction(()=>document.body.innerText.includes('repose'));
  const doc=JSON.parse(await readFile(saved,'utf8')),base=JSON.parse(await readFile(target,'utf8'));
  const actor=doc.modeling.objects[0];
  assert.equal(doc.modeling.assets[0].dataUrl===base.modeling.assets[0].dataUrl,true);
  assert.equal(doc.modeling.assets.length,1);
  assert.equal(actor.poseKeys[0].clip,-2);assert.equal(actor.take.frames,120);
  await $('#projectInput').setInputFiles(saved);await page.waitForTimeout(490);await settled();
  assert.equal((await state()).frameCache,undefined);
  assert.equal((await state()).rigs[0].mapped.matched.length,16);
  const list=await page.evaluate(()=>particleStudio.getModelingDocument().objects[0].poseKeys);
  assert.deepEqual(list,actor.poseKeys);
  check('Save/restore the target, edit layer and borrowed motion without transient previews');
  // Record over a moving source clip with actual mouse capture. A drag
  // is one edit, not one undo entry per pose sample. Escape discards the
  // whole stroke and leaves the source, camera and playback alone.
  await page.locator('[data-model-tab="motion"]').click();
  await button('pose').click();await button('pose-body').click();await settled();
  const armed=page.getByLabel('边播边改',{exact:true});
  await armed.check();
  const adjustments=()=>page.evaluate(()=>particleStudio.getModelingDocument().objects[0].poseKeys);
  async function stroke(cancel){
    await seek(1);await key('l');
    await page.waitForFunction(()=>{const s=particleStudio.getModelingStats();return s.playing&&s.preview.time>.08;});
    const tip=await point('leftHand');
    assert(tip);
    await page.mouse.move(tip.x,tip.y);await page.mouse.down();
    try{
      await page.mouse.move(tip.x+45,tip.y-40,{steps:12});
      await page.waitForTimeout(204);
      const edit=await state();
      assert(edit.playing&&!edit.preview.cached&&!edit.frameCache&&!edit.preview.live);
      assert((await adjustments()).length>list.length+3);
      if(cancel)await key('Escape');
    }finally{await page.mouse.up();}
    assert((await state()).playing);
    await key('k');await settled();
    return adjustments();
  }
  assert.deepEqual(await stroke(true),list);
  const recorded=await stroke(false);assert(recorded.some(k=>k.point==='leftHand'&&k.clip===-2));
  await key('Control+z');await settled();assert.deepEqual(await adjustments(),list);
  await key('Control+y');await settled();assert.deepEqual(await adjustments(),recorded);
  const takeFile=await choose('stroke.pms');await key('Control+Shift+s');
  await page.waitForFunction(()=>document.body.innerText.includes('stroke'));
  const recordedDoc=JSON.parse(await readFile(takeFile,'utf8'));
  assert.deepEqual(recordedDoc.modeling.camera,doc.modeling.camera);
  assert.deepEqual(recordedDoc.modeling.objects[0].take,actor.take);
  assert.deepEqual(recordedDoc.modeling.assets,doc.modeling.assets);
  await $('#projectInput').setInputFiles(takeFile);await page.waitForTimeout(500);await settled();
  assert.deepEqual(await adjustments(),recorded);
  await $('#projectInput').setInputFiles(saved);await page.waitForTimeout(500);await settled();
  assert.deepEqual(await adjustments(),list);
  check('Continuous body take with real mouse, Escape, undo, redo, save and reopen; original camera and source unchanged');
  // Starting an oversize loop is not destructive. A native confirm on
  // every start used to leak out of a background window onto the desktop.
  // quietWindow fails this test on any JS dialog, even one that is blocked.
  await page.locator('[data-model-tab="export"]').click();
  await button('shot').click();await settled();
  await seek(85);await key(']');await seek(1);
  const setMemory=async n=>{
    await $('#model-memory-mib').fill(String(n));await $('#model-memory-mib').press('Tab');
  };
  const cancel=$('[data-studio-action="cancel-model"]');
  await setMemory(480);
  for(const method of ['button','escape']){
    await button('cache').click();
    await cancel.waitFor({state:'visible'});
    if(method==='button')await cancel.click();else await page.keyboard.press('Escape');
    const stopped=await settled();
    assert.equal(stopped.frameCache,undefined);
    assert.equal(stopped.range.last,85);
    assert(await cancel.isHidden());
    assert.match(await $('.mw-status').innerText(),/取消试播/);
  }
  check('No modal on repeated preview; cancel and Escape release frames and restore the range');
  await $('#model-size').selectOption('3840x2160');await settled();
  await page.locator('select[aria-label="内存试播"]').selectOption('output');
  await setMemory(128);
  await seek(85);await key(']');await seek(1);
  const before=await page.evaluate(()=>particleStudio.getModelingDocument().duration);
  for(let n=0;n<2;n++){
    await button('cache').click();
    await page.waitForFunction(()=>particleStudio.getModelingStats()?.frameCache?.ready===4);
    const ready=await settled();
    const info=ready.frameCache;
    assert.equal(info.width,3840);assert.equal(info.height,2160);
    assert.equal(info.diskBytes,0);assert.equal(info.source,'output');
    assert(info.limited&&info.working<=info.budget);
    assert.equal(ready.range.last,4);
    assert.match(await $('.mw-status').innerText(),/仅缩短试播/);
    await button('cache').click();
    const freed=await settled();
    assert.equal(freed.frameCache,undefined);assert.equal(freed.range.last,85);
    assert.equal(await page.evaluate(()=>particleStudio.getModelingDocument().duration),before);
  }
  check('Repeated 128 MiB rehearsal keeps four exact UHD frames and the full output range without a prompt');
  assert.deepEqual(errors,[]);
}catch(e){
  console.log('ERROR',e.message,errors.slice(0,3));console.log('status',await page?.evaluate(()=>[document.body.dataset.workspaceView,document.querySelector('.mw-status')?.textContent]).catch(()=>null));throw e;
}finally{await writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2));await app.close();}
