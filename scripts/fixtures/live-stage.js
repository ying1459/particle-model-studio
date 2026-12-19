import assert from 'node:assert/strict';

// Optional end-to-end checks for a daylight scene with a single shot and
// an editable, selected rig. All edits are in the isolated, unsaved window.
export async function checkStage({app,page,scene,el,btn,seek,key,settled,verify,report}){
  async function changeLabel(name,value){
     const input=el('select[aria-label="'+name+'"]');
     await input.selectOption(value);
     await settled();
  }
  const readScene=()=>page.evaluate(()=>{
   const {camera,view,sunTilt,quality,selected,width,height,objects}=particleStudio.getModelingDocument();
   return {camera,view,sunTilt,quality,selected,width,height,parts:objects.map(o=>[o.id,o.visible])};
  });
  const init=await readScene(),track=[];
    assert.equal(init.view,'shot');
  const summarize=s=>({scene:s.surfaceField,shade:s.shadowLayers,light:s.skyField.updates,mirror:s.mirror?.layered??false,
    preview:s.preview,r:s.rigs?.[0]?.frames,m:s.motion?.[0]?.frames,bytes:s.textures});
  async function check(label,live){
   const start=await settled();
   await btn('play').click();
   await page.waitForFunction(t=>{const s=particleStudio.getModelingStats();return s.error||s.playing&&s.preview.time>=t+.145},start.preview.time);
   const s=await page.evaluate(()=>particleStudio.getModelingStats());
   await key('k');const p=await settled();
   verify(p);verify(s);assert(!p.preview.stage&&!p.playing);
   assert.equal(!!s.preview.stage,live,label);assert(s.playing&&!s.error,s.error);
   assert.deepEqual([s.preview.width,s.preview.height],[p.preview.width,p.preview.height]);
   const value={label,before:summarize(start),during:summarize(s),after:summarize(p)};
   track.push(value);
   console.log("CHECK",label,s.preview.stage?'stage':'native',s.surfaceField?.builds,s.shadowLayers?.builds,s.skyField.updates,s.preview.width,s.preview.height,s.textures);
   return value.during;
  }
  report.life=track;
  const a=await check('cold',true);
  await seek(Math.min(310,Math.round(scene.fps*scene.duration*.3)));const b=await check('seek',true);assert.equal(a.scene.builds,b.scene.builds);
  await el('[data-model-tab="light"]').click();
  const light=el('#model-sunTilt');
  await light.evaluate(f=>{f.value=String(+f.value+(+f.value+4.3>+f.max?-4.3:4.3));f.dispatchEvent(new Event('input',{bubbles:true}));f.dispatchEvent(new Event('change',{bubbles:true}));});
  await settled();const shifted=await readScene();assert.notEqual(shifted.sunTilt,init.sunTilt);
  const c=await check('relight',true);assert(c.scene.builds>b.scene.builds&&c.light>b.light);
  await key('Control+z');await settled();
  assert.deepEqual(await readScene(),init);
  const d=await check('undo',true);assert(d.scene.builds>c.scene.builds&&d.light>c.light);
  await el('[data-model-tab="export"]').click();
  await changeLabel('播放预览','full');await check('native',false);
  await changeLabel('播放预览','stage');await check('resume',true);
  await btn('orbit').click();await settled();await check('freeCamera',false);
  await btn('shot').click();const e=await check('return',true);
  const size=async(w,h)=>{
    await app.evaluate(({BrowserWindow},[w,h])=>BrowserWindow.getAllWindows()[0].setContentSize(w,h),[w,h]);
    await page.waitForTimeout(370);await settled();
  };
  await size(1650,977);const f=await check('layout',true);
  assert(f.scene.builds>e.scene.builds);assert.notEqual(f.preview.width,e.preview.width);
  const previous=report.display.window;
  await size(previous.width,previous.height);const g=await check('restored',true);
  assert.equal(g.preview.width,e.preview.width);assert(g.scene.builds>f.scene.builds);
  assert.deepEqual(await readScene(),init);
  // Arm a moving shot in one click. Neither the projection nor the audio
  // should restart while the inspector swaps its controls.
  await el('[data-model-tab="motion"]').click();await seek(1);
  const arm=page.getByLabel('边播边改',{exact:true});
  if(await btn('pose').getAttribute('aria-pressed')==='true')await btn('pose').click();
  await btn('play').click();
  await page.waitForFunction(()=>particleStudio.getModelingStats().preview.time>.21);
  const before=await page.evaluate(()=>particleStudio.getModelingStats().preview.time);
  await arm.check();
  const active=await settled();
  verify(active);assert(active.playing&&active.preview.stage&&active.preview.time>=before);
  assert(await arm.isChecked());assert(active.posePoints.length);
  await key('k');await settled();await btn('pose').click();
  assert.deepEqual(await readScene(),init);
  const glError=await page.evaluate(()=>document.querySelector('.mw-stage canvas').getContext('webgl2').getError());
  assert.equal(glError,0);
  console.log('LIFETIME',track.length,glError);
}
