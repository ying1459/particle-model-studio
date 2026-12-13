import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, rename, stat, readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';
import ffmpegPath from 'ffmpeg-static';
import { CompositeVideoExport } from '../electron/live-composite-export.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),out=path.join(root,'verification','live-composite');
await mkdir(out,{recursive:true});const run=await mkdtemp(path.join(out,'run-')),profile=path.join(run,'profile');
const errors=[],checks=[];let app;let performanceChecks;
const packaged=process.argv.includes('--packaged');
function ffmpeg(args){const r=spawnSync(ffmpegPath,['-hide_banner','-loglevel','error','-y',...args],{windowsHide:true,encoding:null,maxBuffer:32*1024*1024,timeout:60000});if(r.status!==0)throw new Error(r.stderr?.toString()||r.error?.message||'FFmpeg failed');return r.stdout;}
const videoPath=path.join(run,'seek-fixture.mp4');
ffmpeg(['-f','lavfi','-i','color=c=red:s=64x64:r=4:d=1','-f','lavfi','-i','color=c=lime:s=64x64:r=4:d=1','-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0','-c:v','libx264','-pix_fmt','yuv420p','-g','1',videoPath]);
const env={...process.env,PARTICLE_STUDIO_BACKGROUND:'1',PARTICLE_STUDIO_AUTOMATION:'0'};delete env.ELECTRON_RUN_AS_NODE;
try{
  app=await electron.launch({executablePath:packaged?path.join(root,'release','win-unpacked','Particle Model Studio.exe'):path.join(root,'node_modules','electron','dist','electron.exe'),args:[...(packaged?[]:['.']),`--user-data-dir=${profile}`],cwd:root,env,timeout:60000});
  const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
  await page.waitForFunction(()=>window.particleStudio?.isReady(),null,{timeout:90000});
  assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isVisible()),false);
  await page.getByRole('tab',{name:'实景合成',exact:true}).click();
  // Composite commands must never edit the hidden 3D scene.
  await page.locator('#workspace-menu-edit').click();
  assert(await page.locator('[data-command="duplicate-model"]').isDisabled());
  assert(await page.locator('[data-command="delete-model"]').isDisabled());
  await page.keyboard.press('Escape');
  await page.locator('#workspace-menu-render').click();
  assert(await page.locator('[data-command="camera-view"]').isDisabled());
  assert(await page.locator('[data-command="video"]').isEnabled());
  // Visibility alone does not catch a menu painted behind the compositing canvas.
  await page.locator('[data-command="output-settings"]').click({ timeout: 5000 });
  assert(await page.locator('.lc-video-format').isVisible());
  const transformBefore=await page.evaluate(()=>particleStudio.getTransformSelectionDebug());
  for(const key of ['g','r','s'])await page.locator('.lc-graph').press(key);
  const transformAfter=await page.evaluate(()=>particleStudio.getTransformSelectionDebug());
  assert.deepEqual(transformAfter,transformBefore,'composite shortcuts must not start a hidden 3D transform');
  const emitterBefore=await page.evaluate(()=>particleStudio.getLiveCompositeDocument().graph.nodes.find(n=>n.id==='emitter').params.count);
  await page.evaluate(()=>particleStudio.setCompositeNodeParams('emitter',{count:42}));
  await page.locator('#workspace-menu-edit').focus();await page.keyboard.press('Control+z');
  assert.equal(await page.evaluate(()=>particleStudio.getLiveCompositeDocument().graph.nodes.find(n=>n.id==='emitter').params.count),emitterBefore);
  await page.keyboard.press('Control+Shift+z');
  assert.equal(await page.evaluate(()=>particleStudio.getLiveCompositeDocument().graph.nodes.find(n=>n.id==='emitter').params.count),42);
  const timeline=page.locator('#liveCompositeWorkspace .lc-timeline');
  const currentFrame=page.locator('.lc-current-frame');
  await page.locator('.lc-fps').fill('59.94');await page.locator('.lc-fps').dispatchEvent('change');
  await page.locator('[data-action="last-frame"]').click();
  assert.equal(await currentFrame.inputValue(),'300');
  assert(Math.abs((await page.evaluate(()=>particleStudio.getLiveCompositeDocument().time))-299/59.94)<1e-9);
  await timeline.press('ArrowLeft');assert.equal(await currentFrame.inputValue(),'299');
  await currentFrame.fill('21');await currentFrame.press('Tab');
  assert(Math.abs((await page.evaluate(()=>particleStudio.getLiveCompositeDocument().time))-20/59.94)<1e-9);
  await timeline.press('Home');assert.equal(await currentFrame.inputValue(),'1');
  assert(await page.locator('[data-action="previous-frame"]').isDisabled());
  // Space on a focused button must activate it, not begin graph panning.
  await page.locator('[data-action="play"]').press('Space');
  assert((await page.evaluate(()=>particleStudio.getCompositeStats())).playing);
  await page.locator('[data-action="play"]').press('Space');
  assert(!(await page.evaluate(()=>particleStudio.getCompositeStats())).playing);
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1000,720));
  assert(await timeline.evaluate(el=>el.scrollWidth<=el.clientWidth));
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1440,880));
  checks.push('composite menu isolation, fractional-fps frame seeking, keyboard playback and narrow timeline');
  await page.evaluate(()=>particleStudio.setLiveCompositeDocument());
  await page.evaluate(()=>{
    window.compositeTest={
      node:(id,type,params={},x=0,y=0)=>({id,type,name:id,position:{x,y},params}),
      edge:(from,to,port='image')=>({from,to,port}),
      asset:(id,color,shape='solid')=>{const c=document.createElement('canvas');c.width=c.height=64;const x=c.getContext('2d');x.fillStyle=color;if(shape==='dot')x.fillRect(28,28,8,8);else x.fillRect(0,0,64,64);return {id,name:id,extension:'png',dataUrl:c.toDataURL()};},
      pixel:async(data,x=32,y=32)=>{const im=new Image();im.src=data;await im.decode();const c=document.createElement('canvas');c.width=im.width;c.height=im.height;const ctx=c.getContext('2d');ctx.drawImage(im,0,0);return [...ctx.getImageData(x,y,1,1).data];},
      set:(nodes,edges,assets)=>window.particleStudio.setLiveCompositeDocument({schemaVersion:1,graph:{nodes,edges},assets}),
      render:(time=0,target='output')=>window.particleStudio.renderCompositeFrame(time,64,64,target)
    };
  });
  const alpha=await page.evaluate(async()=>{
    const f=window.compositeTest;
    f.set([f.node('bg','media',{asset:'b'},0,0),f.node('fg','media',{asset:'f'},0,160),f.node('merge','merge',{},270,0),f.node('output','output',{},540,0)],[f.edge('bg','merge','background'),f.edge('fg','merge','foreground'),f.edge('merge','output')],[f.asset('b','blue'),f.asset('f','rgba(255,0,0,.5)')]);
    const result=await f.pixel(await f.render()),layer=await f.pixel(await f.render(0,'fg'));
    window.particleStudio.setCompositeNodeParams('merge',{opacity:0});const changed=await f.pixel(await f.render());return {result,layer,changed};
  });
  assert.deepEqual(alpha.result,[128,0,127,255]);assert.deepEqual(alpha.layer,[255,0,0,128]);assert.deepEqual(alpha.changed,[0,0,255,255]);checks.push('straight-alpha compositing, transparent layer export, and opacity pixels');
  await page.evaluate(()=>particleStudio.setCompositeNodeParams('merge',{opacity:1}));
  await page.locator('#liveCompositeWorkspace [data-id="bg"] .lc-socket.output').click();
  await page.locator('#liveCompositeWorkspace [data-id="merge"] .lc-socket.input[data-port="foreground"]').click();
  const rewired=await page.evaluate(async()=>compositeTest.pixel(await compositeTest.render()));assert.deepEqual(rewired,[0,0,255,255]);checks.push('editing real node sockets changes rendered pixels');
  const pro=await page.evaluate(async()=>{
    const f=compositeTest;
    f.set([f.node('bg','media',{asset:'b'}),f.node('fg','media',{asset:'f'}),f.node('merge','merge',{space:'linear'}),f.node('output','output')],[f.edge('bg','merge','background'),f.edge('fg','merge','foreground'),f.edge('merge','output')],[f.asset('b','black'),f.asset('f','rgba(255,255,255,.5)')]);
    const linear=await f.pixel(await f.render());
    const track={fps:1,frames:[[1,0,0,0,1,0,0,0,1],[1,0,.25,0,1,0,0,0,1]]};
    f.set([f.node('src','media',{asset:'dot'}),f.node('track','cornerpin',{track}),f.node('output','output')],[f.edge('src','track'),f.edge('track','output')],[f.asset('dot','red','dot')]);
    const first=await f.pixel(await f.render(0)),last=await f.render(1);
    f.set([f.node('src','media',{asset:'white'}),f.node('roto','polygon',{points:[[0,0],[.5,0],[.5,1],[0,1]]}),f.node('mask','mask',{invert:'remove'}),f.node('output','output')],[f.edge('src','mask'),f.edge('roto','mask','mask'),f.edge('mask','output')],[f.asset('white','white')]);
    const masked=await f.render(),inside=await f.pixel(masked,16,32),outside=await f.pixel(masked,48,32);
    f.set([f.node('src','media',{asset:'dot'}),f.node('blur','blur',{radius:60}),f.node('output','output')],[f.edge('src','blur'),f.edge('blur','output')],[f.asset('dot','red','dot')]);
    const soft=await f.pixel(await f.render(),37,32);
    f.set([f.node('orbit','orbit',{count:1200}),f.node('output','output')],[f.edge('orbit','output')],[]);
    const orbit=[await f.render(0),await f.render(.5),await f.render(.5)];
    await particleStudio.renderCompositeFrame(.5,160,90);const resizedBack=await f.render(.5);
    return {linear,first,lastCenter:await f.pixel(last),lastRight:await f.pixel(last,48,32),inside,outside,soft,orbitMoves:orbit[0]!==orbit[1],orbitRepeat:orbit[1]===orbit[2],resizeStable:resizedBack===orbit[2]};
  });
  assert(pro.linear[0]>185&&pro.linear[0]<190);assert(pro.first[3]>250&&pro.lastCenter[3]===0&&pro.lastRight[3]>250);assert(pro.inside[3]===0&&pro.outside[3]===255);assert(pro.soft[0]>230&&pro.soft[1]<5&&pro.soft[3]>0&&pro.soft[3]<255,JSON.stringify(pro));assert(pro.orbitMoves&&pro.orbitRepeat);
  assert(pro.resizeStable,'resizing CanvasTexture must recreate GPU storage and preserve particles');
  checks.push('linear-light merge, animated CornerPin, polygon holdout, premultiplied blur, deterministic 2.5D orbit, and preview/export resize stability');
  const key=await page.evaluate(async()=>{const f=compositeTest;f.set([f.node('src','media',{asset:'src'}),f.node('key','key',{mode:'remove',hue:120,tolerance:30}),f.node('output','output')],[f.edge('src','key'),f.edge('key','output')],[f.asset('src','lime')]);const removed=await f.pixel(await f.render());window.particleStudio.setCompositeNodeParams('key',{mode:'keep'});const kept=await f.pixel(await f.render());return {removed,kept};});
  assert.equal(key.removed[3],0);assert.deepEqual(key.kept,[0,255,0,255]);checks.push('HSV extraction changes real alpha');
  const effects=await page.evaluate(async()=>{
    const f=compositeTest;f.set([f.node('src','media',{asset:'src'}),f.node('transform','transform'),f.node('grade','grade'),f.node('glow','glow',{radius:30,strength:1}),f.node('output','output')],[f.edge('src','transform'),f.edge('transform','grade'),f.edge('grade','glow'),f.edge('glow','output')],[f.asset('src','rgb(60,30,20)','dot')]);
    const original=await f.render();window.particleStudio.setCompositeNodeParams('grade',{exposure:1});const bright=await f.pixel(await f.render(),32,32);
    window.particleStudio.setCompositeNodeParams('transform',{x:.25});const moved=await f.render();
    return {original:await f.pixel(original),bright,movedCenter:await f.pixel(moved),movedRight:await f.pixel(moved,48,32),glowAlpha:(await f.pixel(moved,52,32))[3]};
  });
  assert(effects.bright[0]>effects.original[0]);assert(effects.movedRight[3]>200&&effects.movedCenter[3]<5);assert(effects.glowAlpha>0);checks.push('transform, exposure, and premultiplied glow pixels');
  const procedural=await page.evaluate(async()=>{const f=compositeTest;f.set([f.node('emitter','particles',{seed:8,count:2000}),f.node('output','output')],[f.edge('emitter','output')],[]);return [await f.render(0),await f.render(1),await f.render(1)];});
  assert.notEqual(procedural[0],procedural[1]);assert.equal(procedural[1],procedural[2]);checks.push('animated procedural particles reproduce absolute-time frames');
  performanceChecks=await page.evaluate(async()=>{
    const f=compositeTest;
    f.set([f.node('bg','media',{asset:'b'}),f.node('grade','grade'),f.node('fg','particles',{count:100}),f.node('merge','merge'),f.node('output','output'),f.node('unused','media',{asset:'missing-unconnected'})],[f.edge('bg','grade'),f.edge('grade','merge','background'),f.edge('fg','merge','foreground'),f.edge('merge','output')],[f.asset('b','blue')]);
    const first=await f.render(0),cold=particleStudio.getCompositeStats().render;
    const second=await f.render(0),cached=particleStudio.getCompositeStats().render;
    await f.render(1);const animated=particleStudio.getCompositeStats().render;
    const jobs=await Promise.allSettled([f.render(1),f.render(1)]);
    return {identical:first===second,cold,cached,animated,concurrent:jobs.map(j=>j.status)};
  });
  assert(performanceChecks.identical);assert.equal(performanceChecks.cached.computedNodes,0);assert.equal(performanceChecks.cached.gpuPasses,0);assert.equal(performanceChecks.cached.cacheHits,5);assert.equal(performanceChecks.animated.cacheHits,2);assert.equal(performanceChecks.animated.computedNodes,3);assert.deepEqual(performanceChecks.concurrent,['fulfilled','rejected']);
  checks.push('static GPU cache, dirty-branch propagation, unused-media pruning, and export mutual exclusion');
  const seek=await page.evaluate(async(videoPath)=>{const f=compositeTest,asset={...await window.electronAPI.registerCompositeMedia({path:videoPath}),id:'v'};f.set([f.node('video','media',{asset:'v'}),f.node('output','output')],[f.edge('video','output')],[asset]);return {first:await f.pixel(await f.render(.1)),later:await f.pixel(await f.render(1.2)),back:await f.pixel(await f.render(.1))};},videoPath);
  assert(seek.first[0]>230&&seek.first[1]<10,JSON.stringify(seek));assert(seek.later[1]>230&&seek.later[0]<10,JSON.stringify(seek));assert.deepEqual(seek.first,seek.back);
  const scrubs=await page.evaluate(async()=>{const result=[];for(const time of [.1,1.2,.3,1.7,.1,1.2,.3,1.7])result.push({time,pixel:await compositeTest.pixel(await compositeTest.render(time))});return result;});
  for(const {time,pixel} of scrubs)assert(time<1?pixel[0]>230&&pixel[1]<10:pixel[1]>230&&pixel[0]<10,JSON.stringify({time,pixel}));
  checks.push('real MP4 frame-accurate forward/backward seek');

  // Mock dialogs only in this isolated hidden test app; never touch the user's running editor.
  await app.evaluate(({dialog},directory)=>{dialog.showSaveDialog=async(_owner,options)=>({canceled:false,filePath:`${directory}/test-export.${options.filters[0].extensions[0]}`});dialog.showOpenDialog=async()=>({canceled:false,filePaths:[`${directory}/test-export.pms`]});},run.replace(/\\/g,'/'));
  const saved=await page.evaluate(()=>window.particleStudio.saveProject(true));assert.equal(saved.ok,true,saved.error);
  const embedded=JSON.parse(await readFile(saved.path,'utf8'));assert(embedded.liveComposite.assets[0].dataUrl.startsWith('data:video/mp4;base64,'));
  await rename(videoPath,`${videoPath}.moved`);
  await page.evaluate(async()=>{const result=await window.electronAPI.openProject();if(!result.ok)throw new Error(result.error);await window.particleStudio.applyProject(result.document);});
  const restored=await page.evaluate(async()=>compositeTest.pixel(await compositeTest.render(1.2)));assert(restored[1]>230);checks.push('PMS embeds video and reopens after original media moves');

  // The same production IPC path used by the export button, with three exact frames.
  const exportResults=await page.evaluate(async()=>{
    const f=compositeTest;f.set([f.node('src','media',{asset:'src'}),f.node('output','output')],[f.edge('src','output')],[f.asset('src','rgba(255,0,0,.5)')]);
    const png=await f.render();const result=[];
    for(const format of ['mp4','mov']){const {id}=await electronAPI.beginCompositeExport({width:64,height:64,fps:3,frames:3,format});for(let index=0;index<3;index++)await electronAPI.writeCompositeFrame({id,index,dataUrl:png});result.push(await electronAPI.finishCompositeExport({id}));}
    await electronAPI.saveCompositePng({dataUrl:png});return result;
  });
  for(const result of exportResults)assert((await stat(result.path)).size>100);
  const mp4=ffmpeg(['-i',exportResults[0].path,'-frames:v','1','-f','rawvideo','-pix_fmt','rgba','pipe:1']);
  assert(mp4[0]>115&&mp4[0]<140&&mp4[1]<8&&mp4[2]<8&&mp4[3]===255);
  const mov=ffmpeg(['-i',exportResults[1].path,'-frames:v','1','-f','rawvideo','-pix_fmt','rgba','pipe:1']);assert(mov[3]>120&&mov[3]<136);checks.push('MP4 black alpha flatten and ProRes 4444 alpha survive FFmpeg decode');
  const encoder=new CompositeVideoExport(ffmpegPath),cancelPath=path.join(run,'cancel.mp4');await writeFile(cancelPath,'keep-existing-file');const job=encoder.begin('test',{width:64,height:64,fps:24,frames:10,format:'mp4',path:cancelPath});await encoder.cancel('test',job);assert.equal(await readFile(cancelPath,'utf8'),'keep-existing-file');checks.push('cancel preserves existing destination');

  await page.evaluate(()=>window.particleStudio.setLiveCompositeDocument());
  await page.locator('#liveCompositeWorkspace [data-action="demo"]').click();
  await page.waitForFunction(()=>!particleStudio.getCompositeStats().exporting&&particleStudio.getLiveCompositeDocument().graph.nodes.some(n=>n.id==='fx-preview'));
  const demo=await page.evaluate(()=>particleStudio.getLiveCompositeDocument());
  assert.equal(demo.assets.length,1,'clean example must not import a pre-rendered particle image or video');assert.equal(demo.assets[0].extension,'mp4');
  assert.equal(demo.graph.nodes.filter(n=>n.type==='media').length,1);assert.equal(demo.graph.nodes.filter(n=>n.type==='orbit').length,2);
  const plate=await page.evaluate(()=>particleStudio.renderCompositeFrame(0,1920,1080,'plate'));await writeFile(path.join(out,'demo-original-plate.png'),Buffer.from(plate.split(',')[1],'base64'));
  const png4k=await page.evaluate(()=>window.particleStudio.renderCompositeFrame(0,3840,2160,'fx-preview'));await writeFile(path.join(out,'transparent-particles-4K.png'),Buffer.from(png4k.split(',')[1],'base64'));
  const composite=await page.evaluate(()=>window.particleStudio.renderCompositeFrame(0,1920,1080));await writeFile(path.join(out,'demo-composite.png'),Buffer.from(composite.split(',')[1],'base64'));checks.push('4K RGBA node output and 1080p composited PNG');
  assert.notEqual(composite,plate);
  const generated=await page.evaluate(async()=>{
    const first=await particleStudio.renderCompositeFrame(0,320,180,'fx-preview');
    const moved=await particleStudio.renderCompositeFrame(2.5,320,180,'fx-preview');
    particleStudio.setCompositeNodeParams('front-orbit',{count:0});particleStudio.setCompositeNodeParams('back-orbit',{count:0});
    const empty=await particleStudio.renderCompositeFrame(0,320,180,'fx-preview');
    const im=new Image();im.src=empty;await im.decode();const c=document.createElement('canvas');c.width=320;c.height=180;const ctx=c.getContext('2d');ctx.drawImage(im,0,0);const bytes=ctx.getImageData(0,0,320,180).data;
    let alpha=0;for(let i=3;i<bytes.length;i+=4)alpha+=bytes[i];
    particleStudio.setCompositeNodeParams('front-orbit',{count:8500});particleStudio.setCompositeNodeParams('back-orbit',{count:8500});
    return {changesWithTime:first!==moved,removed:first!==empty,emptyAlpha:alpha};
  });assert(generated.changesWithTime&&generated.removed);assert.equal(generated.emptyAlpha,0);
  const previewMode=page.locator('.lc-preview-mode');
  for(const target of ['plate','fx-preview','output']){
    await previewMode.selectOption(target);
    await page.waitForFunction(target=>particleStudio.getCompositeStats().render?.target===target&&particleStudio.getCompositeStats().render?.width===960,target);
  }
  checks.push('clean video only, independent procedural particle layers, zero-count removes all FX, and original/FX/final preview switching');
  // Hidden Chromium captures can return the previous compositor surface once.
  // Flush it, then capture the updated surface rather than a stale pre-demo frame.
  await app.evaluate(async({BrowserWindow})=>{await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});});
  await page.waitForTimeout(300);
  const screenshot=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG().toString('base64'));await writeFile(path.join(out,'workspace.png'),Buffer.from(screenshot,'base64'));

  // Real editor dragging beyond both axes, undo, wire edits, and zoom.
  const workspace=page.locator('#liveCompositeWorkspace'),board=workspace.locator('.lc-graph');
  await workspace.locator('[data-action="graph-only"]').click();
  const before=await page.evaluate(()=>window.particleStudio.getLiveCompositeDocument().graph.nodes.find(n=>n.id==='plate').position);
  const box=await workspace.locator('[data-id="plate"] .lc-node-head').boundingBox();
  await page.mouse.move(box.x+15,box.y+8);await page.mouse.down();await page.mouse.move(box.x-35,box.y-20,{steps:5});await page.mouse.up();
  const moved=await page.evaluate(()=>window.particleStudio.getLiveCompositeDocument().graph.nodes.find(n=>n.id==='plate').position);assert(moved.x<0&&moved.y<0);
  await board.press('Control+z');assert.deepEqual(await page.evaluate(()=>window.particleStudio.getLiveCompositeDocument().graph.nodes.find(n=>n.id==='plate').position),before);
  const cancelledDragBox=await workspace.locator('[data-id="plate"] .lc-node-head').boundingBox();
  await page.mouse.move(cancelledDragBox.x+15,cancelledDragBox.y+8);await page.mouse.down();await page.mouse.move(cancelledDragBox.x+65,cancelledDragBox.y+38,{steps:3});
  await page.evaluate(()=>window.dispatchEvent(new Event('blur')));await page.mouse.up();
  assert.deepEqual(await page.evaluate(()=>particleStudio.getLiveCompositeDocument().graph.nodes.find(n=>n.id==='plate').position),before,'blur cancels rather than commits an unfinished node drag');
  const zoomBefore=await workspace.locator('.lc-graph-world').evaluate(e=>new DOMMatrix(getComputedStyle(e).transform).a);const b=await board.boundingBox();await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.wheel(0,-150);await page.waitForTimeout(100);assert((await workspace.locator('.lc-graph-world').evaluate(e=>new DOMMatrix(getComputedStyle(e).transform).a))>zoomBefore);
  checks.push('native editor unbounded drag, undo, and cursor zoom');
  // Start a long real export, then cancel from the UI. Preserve the old output,
  // unblock the menu, and allow a second export without restarting the app.
  const cancelDestination=path.join(run,'test-export.mp4');
  await writeFile(cancelDestination,'previous-successful-video');
  await workspace.locator('.lc-resolution').selectOption('1280x720');
  await workspace.locator('.lc-duration').fill('120');await workspace.locator('.lc-duration').dispatchEvent('change');
  await workspace.locator('[data-action="video"]').click();
  await page.waitForFunction(()=>document.querySelector('.lc-export-status').textContent.startsWith('渲染 '),null,{timeout:60000});
  await page.locator('#workspace-menu-file').click();
  assert(await page.locator('[data-command="open"]').isDisabled());
  assert(await page.locator('[data-command="save"]').isDisabled());
  await page.keyboard.press('Escape');
  assert.equal((await page.evaluate(()=>particleStudio.saveProject())).ok,false);
  await workspace.locator('[data-action="cancel"]').click();
  await page.waitForFunction(()=>!particleStudio.getCompositeStats().exporting,null,{timeout:15000});
  assert.equal(await readFile(cancelDestination,'utf8'),'previous-successful-video');
  assert.equal(await workspace.locator('.lc-export-status').textContent(),'已取消渲染。');
  assert(!(await readdir(run)).some(name=>name.includes('.partial.')));
  await page.locator('#workspace-menu-file').click();assert(!(await page.locator('[data-command="save"]').isDisabled()));await page.keyboard.press('Escape');
  checks.push('cancel during real rendering preserves the existing file, restores controls and releases export ownership');
  await workspace.locator('.lc-resolution').selectOption('1280x720');await workspace.locator('.lc-fps').fill('4');await workspace.locator('.lc-fps').dispatchEvent('change');await workspace.locator('.lc-duration').fill('0.5');await workspace.locator('.lc-duration').dispatchEvent('change');
  await workspace.locator('[data-action="video"]').click();await page.waitForFunction(()=>document.querySelector('.lc-export-status').textContent.startsWith('已保存：'),null,{timeout:60000});
  assert((await stat(path.join(run,'test-export.mp4'))).size>1000);checks.push('export button drives real timed frame rendering and encoder IPC');
  await page.getByRole('tab',{name:'图谱',exact:true}).click();assert(await page.locator('#operatorGraphWorkspace').isVisible());assert(!(await page.evaluate(()=>window.particleStudio.getCompositeStats())).active);await page.getByRole('tab',{name:'布局',exact:true}).click();checks.push('original 3D workspaces remain available');
  assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isVisible()),false);
  const existingVideo=await readFile(path.join(run,'test-export.mp4'));
  await page.evaluate(async()=>{const {id}=await electronAPI.beginCompositeExport({width:64,height:64,fps:24,frames:20,format:'mp4'});await electronAPI.writeCompositeFrame({id,index:0,dataUrl:compositeTest.asset('closing','red').dataUrl});});
  await app.close();app=null;
  assert.deepEqual(await readFile(path.join(run,'test-export.mp4')),existingVideo);assert(!(await readdir(run)).some(n=>n.includes('.partial.')));checks.push('closing app cancels encoder and removes partial output without overwriting destination');
  assert.deepEqual(errors,[]);await writeFile(path.join(out,packaged?'report-packaged.json':'report.json'),JSON.stringify({ok:true,packaged,checks,performanceChecks,errors,run},null,2));console.log(JSON.stringify({ok:true,packaged,checks,performanceChecks,errors,run},null,2));
}catch(error){await writeFile(path.join(out,packaged?'report-packaged.json':'report.json'),JSON.stringify({ok:false,packaged,checks,errors,error:error.stack,run},null,2));throw error;}
finally{await app?.close();}
