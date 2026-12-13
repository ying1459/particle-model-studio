import assert from 'node:assert/strict';
import { readFile, mkdir, mkdtemp, readdir, stat, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { _electron as electron } from 'playwright';
import ffmpeg from 'ffmpeg-static';
import { plateToScreen } from '../src/core/gesture-authoring.js';
import { waterSample } from '../src/core/water-gesture.js';

// Independent, generated take: a moving board, two fixed anchors and a third
// independently moving brush. No customer media or extracted tracks required.
const root=fileURLToPath(new URL('../',import.meta.url));
const home=path.join(root,'verification','gesture-runtime');
await mkdir(home,{recursive:true});
const run=await mkdtemp(path.join(home,'take-'));
const movie=path.join(run,'travel.mp4'),W=640,H=360,FPS=30,N=72;
const camera=i=>[Math.round(i*.51),Math.round(6*Math.sin(i/15))];
const marker=i=>[152+4*i,Math.round(173+64*Math.sin(i/11))];
function fixture(){
  const pixels=Buffer.alloc(W*H*3*N);
  for(let i=0;i<N;i++){
    const [dx,dy]=camera(i),[tx,ty]=marker(i);
    for(let y=0;y<H;y++)for(let x=0;x<W;x++){
      const ax=x-dx,ay=y-dy,k=((i*H+y)*W+x)*3;
      let l=ax<44||ax>591||ay<36||ay>326?130:222;
      if(Math.abs(ax-76)<11&&Math.abs(ay-70)<11)l=Math.abs(ax-76)<5?54:146;
      if(Math.hypot(ax-546,ay-62)<11)l=47;
      if(Math.hypot(ax-546,ay-62)<5)l=146;
      const r=Math.hypot(x-tx,y-ty);
      if(r<13)l=r>=9?42:r>=5?252:85;
      pixels[k]=l;pixels[k+1]=l+3;pixels[k+2]=l;
    }
  }
  const task=spawnSync(ffmpeg,['-loglevel','error','-nostdin','-y','-f','rawvideo','-video_size',W+'x'+H,
    '-pixel_format','rgb24','-framerate','30','-i','pipe:0','-f','lavfi','-i','sine=frequency=446:duration=2.4',
    '-c:v','libx264','-g','60','-crf','13','-pix_fmt','yuv420p','-c:a','aac',movie],
    {windowsHide:true,timeout:30000,input:pixels});
  assert.equal(task.status,0,task.stderr.toString());
}
fixture();
const env={...process.env,PARTICLE_STUDIO_BACKGROUND:'1',PARTICLE_STUDIO_AUTOMATION:'0'};
delete env.ELECTRON_RUN_AS_NODE;
const packaged=process.env.PMS_EXECUTABLE;
const app=await electron.launch({executablePath:packaged||path.join(root,'node_modules','electron','dist','electron.exe'),
  args:[...(packaged?[]:['.']),'--user-data-dir='+path.join(run,'profile'),'--disable-renderer-backgrounding',
    '--disable-background-timer-throttling','--disable-backgrounding-occluded-windows'],env,cwd:root,timeout:60000});
const page=await app.firstWindow(),errors=[];
page.setDefaultTimeout(20000);
page.on('dialog',dialog=>dialog.accept());
page.on('pageerror',e=>errors.push(e.message));
page.on('console',m=>{if(m.type()==='error'&&!m.text().includes('INFO: Created TensorFlow Lite'))errors.push(m.text().slice(0,280))});
const el=sel=>page.locator(sel);
const btn=id=>el('[data-gs="'+id+'"]');
const click=id=>btn(id).click();
const doc=()=>page.evaluate(()=>particleStudio.getLiveCompositeDocument());
const gesture=async()=> (await doc()).graph.nodes.find(n=>n.type==='waterbrush').params.gesture;
async function wait(time=null){
  await page.waitForFunction(t=>{
    const s=particleStudio.getCompositeStats();
    return !s.exporting&&(s.error||s.render&&(t===null||Math.abs(s.render.time-t)<.004));
  },time,{timeout:90000});
  const info=await page.evaluate(()=>particleStudio.getCompositeStats());
  if(info.error)throw Error(info.error);
}
async function seek(i){
  const frame=el('.lc-current-frame');
  await frame.fill(String(i+1));await frame.press('Tab');await wait(i/FPS);
}
async function draw(id,points){
  await click(id);
  const b=await el('.gs-overlay').boundingBox();
  assert(b,'missing overlay: '+id);
  const move=([x,y])=>page.mouse.move(b.x+x*b.width/W,b.y+y*b.height/H);
  await move(points[0]);await page.mouse.down();
  for(const p of points.slice(1))await move(p);
  await page.mouse.up();
}
async function shot(name){
  const url=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].capturePage(undefined,{stayHidden:true,stayAwake:true})).toDataURL());
  await writeFile(path.join(run,name+'.png'),Buffer.from(url.split(',')[1],'base64'));
}
async function output(name){
  const target=path.join(run,name);
  await app.evaluate(({dialog},filePath)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath})},target);
  return target;
}
async function status(){
  const msg=await el('.lc-export-status').textContent();
  assert.match(msg,/已保存/);
}
const render=()=>page.evaluate(()=>particleStudio.renderCompositeFrame(1,640,360,'output'));
try{
  await page.waitForFunction(()=>window.particleStudio?.isReady(),null,{timeout:90000});
  await app.evaluate(({BrowserWindow})=>{
    const window=BrowserWindow.getAllWindows()[0];
    window.setContentSize(1280,840);window.webContents.setBackgroundThrottling(false);
  });
  await el('[data-workspace-mode=composite]').click();
  await click('new');
  await el('.gs-setup input[type=file]').setInputFiles(movie);
  await page.waitForFunction(()=>!document.querySelector('[data-gs=create]').disabled);
  await click('create');await wait(0);
  const first=await doc();
  assert(first.standalone&&first.keepAudio&&first.fps===30&&first.width===W&&first.height===H&&Math.round(first.duration*30)===N);
  assert.deepEqual(first.graph.nodes.map(n=>n.type),['media','waterbrush','merge','output']);
  await el('.gs-fold summary').filter({hasText:'移动镜头'}).click();
  await draw('anchors',[[76,70],[546,62]]);await click('board');await wait();
  const board=await gesture();
  assert.equal(board.plane.length,N,await el('.gs-toast').textContent());
  for(let i=0;i<N;i++){
    const [x,y]=plateToScreen([640,360],board.plane[i]),[tx,ty]=camera(i);
    assert(Math.hypot(x-640-tx*2,y-360-ty*2)<4,'camera frame '+i);
  }
  await draw('tip',[marker(0)]);await click('marker');await wait();
  const measured=await gesture();
  assert.equal(measured.tip.length,N,await el('.gs-toast').textContent());
  assert.deepEqual(measured.gaps,[]);
  const err=measured.tip.map((p,i)=>{
    const [x,y]=plateToScreen(p,waterSample(measured,'plane',i/FPS)),[a,b]=marker(i);
    return Math.hypot(x-2*a,y-2*b);
  });
  assert(Math.max(...err)<5);
  console.log('moving plate + marker:',N,'frames, maximum error at 1280x720:',Math.max(...err).toFixed(2));
  await seek(30);await draw('tip',[[275,200]]);
  assert.equal((await gesture()).tipKeys.length,1);
  await el('.lc-toolbar [data-action=undo]').click();assert.deepEqual((await gesture()).tipKeys,[]);
  await el('.lc-toolbar [data-action=redo]').click();assert.equal((await gesture()).tipKeys.length,1);
  await draw('bounds',[[49,37],[596,320]]);
  const before=await render();
  await el('.gs-proof').selectOption('split');
  await el('.gs-compare').fill('315');
  assert.equal(await render(),before,'proof is preview-only');
  await el('.gs-fold summary').filter({hasText:'修补遮挡'}).click();
  await draw('cover',[marker(25),marker(28)]);
  assert.equal((await gesture()).patches.length,1);assert.equal(await el('.gs-proof').inputValue(),'mask');
  assert.notEqual(await render(),before);
  await page.keyboard.press('Escape');
  await el('.lc-toolbar [data-action=undo]').click();
  assert.equal(await render(),before,'undo removes the matte edit');
  await click('tab-look');await click('look-blue');await click('adapt');await wait();
  assert.equal(await el('[data-param=deep]').inputValue(),'#1d4a83');
  await el('[aria-label="动作模式"]').selectOption('sequence');await click('tab-timing');
  await el('[data-gs=cue-mark][data-index="4"]').click();
  assert((await gesture()).pins.includes(4));assert.equal((await gesture()).cues[4],1);
  await el('[aria-label="动作模式"]').selectOption('follow');
  await seek(18);await click('in');await seek(30);await click('out');
  await click('tab-deliver');await click('compare');
  const sample=await output('range.mp4');
  await click('segment');await wait();await status();
  const check=spawnSync(ffmpeg,['-hide_banner','-loglevel','verbose','-i',sample,'-map','0:v','-c:v','copy','-f','null','-'],{windowsHide:true});
  assert.match(check.stderr.toString(),/13 packets muxed/);
  assert.doesNotMatch(check.stderr.toString(),/Audio:/);
  const project=await output('editable.pms');
  const saved=await page.evaluate(async()=>(await particleStudio.saveProject(true)).ok);
  assert(saved);
  const parsed=JSON.parse(await readFile(project,'utf8'));
  assert(parsed.liveComposite.assets[0].dataUrl&&!parsed.scene.model&&!parsed.scene.sceneModels);
  assert.deepEqual(parsed.liveComposite.workRange,[.6,1]);
  const zip=await output('bundle.zip');
  await writeFile(zip,'pre-existing');
  // Even a background window rendering a tiny shot can finish before the
  // next Playwright animation frame. Cancel after the first committed frame.
  await page.evaluate(()=>{
    const bar=document.querySelector('.lc-export-progress');
    const observer=new MutationObserver(()=>{
      if(bar.value>0&&!bar.hidden){
        observer.disconnect();
        document.querySelector('.lc-export [data-action=cancel]').click();
      }
    });
    observer.observe(bar,{attributes:true,attributeFilter:['value']});
  });
  await click('package');await wait();
  assert.equal(await readFile(zip,'utf8'),'pre-existing');
  await btn('include-alpha').check();
  await click('package');await wait();await status();
  assert((await stat(zip)).size>5000);
  assert((await readdir(run)).every(f=>!f.startsWith('.pms-')&&!f.endsWith('.partial')));
  const data=await readFile(zip);
  for(const item of ['01_成片.mp4','02_合成工程.pms','03_透明层.mov','04_水光配方.json','SHA256.txt'])assert(data.includes(Buffer.from(item)));
  await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]})},project);
  await el('#workspace-menu-file').click();await el('[data-command="open"]').click();
  await page.waitForFunction(()=>document.querySelector('[data-gs="tab-track"]')?.getAttribute('aria-pressed')==='true');
  await wait(1);
  assert.deepEqual((await doc()).workRange,[.6,1]);
  assert.equal((await gesture()).plane.length,N);
  await draw('path',[[88,91],[250,85],[390,206],[409,220]]);
  const redraw=await gesture();
  assert.equal(redraw.tip.length,N);
  assert.deepEqual(redraw.tip[4],measured.tip[4]);
  assert.notDeepEqual(redraw.tip[20],measured.tip[20]);
  assert.deepEqual(redraw.tip.at(-1),measured.tip.at(-1));
  // Take an actual clean-plate reference on this light fixture, then undo.
  // Supply neither a trained model nor a prebuilt mask.
  await click('clean');await wait();
  const key=(await doc()).graph.nodes.find(n=>n.type==='cleanplate');
  assert.equal(key.params.method,'glove');
  await seek(24);await el('.gs-proof').selectOption('mask');await wait();
  const alpha=await page.evaluate(async id=>{
    const data=await particleStudio.renderCompositeFrame(.8,640,360,id);
    const image=new Image();image.src=data;await image.decode();
    const c=document.createElement('canvas');c.width=640;c.height=360;
    const ctx=c.getContext('2d');ctx.drawImage(image,0,0);
    return ctx.getImageData(392,164,1,1).data[0];
  },key.id);
  assert.equal(alpha,0,'unchanged paper remains open');
  await el('.gs-proof').selectOption('');
  await el('.lc-toolbar [data-action=undo]').click();
  assert(!(await doc()).graph.nodes.some(n=>n.type==='cleanplate'));
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1000,720));
  await page.waitForTimeout(750);
  for(const selector of ['.lc-toolbar','.lc-inspector','.lc-timeline','.gs-band']){
    const fit=await el(selector).evaluate(e=>e.scrollWidth<=e.clientWidth+1);
    assert(fit,selector+' overflows at 1000 px');
  }
  await shot('gesture');
  assert.deepEqual(errors,[]);
  console.log('PASS',run);
}catch(e){
  await shot('failure').catch(()=>{});
  console.error(run,errors,await el('.gs-toast').textContent().catch(()=>''),await el('.lc-export-status').textContent().catch(()=>''));
  throw e;
}finally{await app.close();}
