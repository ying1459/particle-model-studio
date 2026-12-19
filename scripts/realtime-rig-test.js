// Real desktop renderer. This measures *changed* camera frames rather
// than callbacks or the display's refresh rate. No prior pose store or
// frame replay, no screen captures; pixel checks run separately from timing.
import path from 'node:path';
import {readFile,writeFile,mkdir,mkdtemp} from 'node:fs/promises';
import assert from 'node:assert/strict';
import { _electron } from 'playwright';
import { checkStage } from './fixtures/live-stage.js';
import { compareViews } from './fixtures/view-compare.js';
import { pointerTest } from './fixtures/live-input.js';
import { measureTake } from './fixtures/live-take.js';
import { frameProof } from './fixtures/frame-proof.js';
import { quietEnv,quietWindow } from './fixtures/quiet-window.js';
import { checkFullRigs } from './motion-integrity.js';

const [file,folder,duration='7',modes='play,foot,hand,replay,delta,live']=process.argv.slice(2);
if(!file||!folder||!(+duration>=2))throw Error('node scripts/realtime-rig-test.js selected-rig.pms output [seconds] [play,foot,hand,replay,delta,live,orbit,body,follow,take,pointer,workbench,views,lifecycle,proof]');
const scene=JSON.parse(await readFile(file,'utf8')).modeling;
const actor=scene.objects.find(o=>o.id===scene.selected);
assert(actor?.visible!==false&&actor?.asset,'Select a visible articulated actor before saving the project');
await mkdir(folder,{recursive:true});
const out=await mkdtemp(path.resolve(folder,'run-'));
const profile=process.env.PMS_TEST_PROFILE?path.resolve(process.env.PMS_TEST_PROFILE):await mkdtemp(path.resolve(out,'isolated-'));
const positional=process.env.PMS_LAUNCH_ARGV==='1',opened=Date.now();
const exe=process.env.PMS_EXECUTABLE,errors=[],report={errors,tests:[],positional};
console.log(out);
const app=await _electron.launch({executablePath:path.resolve(exe||'node_modules/electron/dist/electron.exe'),
  args:[...(exe?[]:['.']),'--mute-audio','--disable-gpu-shader-disk-cache','--user-data-dir='+profile,
    '--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling',
    ...(positional?[path.resolve(file)]:[])],
  env:quietEnv(),timeout:72000});
try{
  const page=await app.firstWindow();
  // Preserve the original 1920 x 1080 logical stress window by default.
  // An additional hardware pass may match the panel's refresh alone
  // ("rate") or also use its actual full desktop extent ("panel").
  const display=process.env.PMS_PROFILE_DISPLAY||'stress';
  assert(['stress','rate','panel'].includes(display));
  report.display=await app.evaluate(({BrowserWindow,screen},mode)=>{
    const win=BrowserWindow.getAllWindows()[0],wc=win.webContents;
    const {displayFrequency:hz,scaleFactor:scale,size}=screen.getPrimaryDisplay();
    if(mode!=='stress'&&wc.isOffscreen()&&Number.isFinite(hz)&&hz>0)wc.setFrameRate(Math.round(hz));
    return {mode,screen:size,scale,hz,requestedHz:wc.isOffscreen()?wc.getFrameRate():null,
      window:mode==='panel'?size:{width:1920,height:1080}};
  },display);
  console.log('DISPLAY',JSON.stringify(report.display));
  report.version=await quietWindow(app,page,report.display.window);
  const actual=await app.evaluate(({app,BrowserWindow})=>({
    dir:app.getPath('userData'),quiet:BrowserWindow.getAllWindows().every(w=>!w.isVisible()&&!w.isFocused()&&w.webContents.isAudioMuted())
  }));
  assert(actual.quiet);assert.equal(path.resolve(actual.dir),profile);
  page.setDefaultTimeout(120000);
  page.on('console',m=>{if(m.type()==='error'||/GL_INVALID|shader error/i.test(m.text()))errors.push(m.text().slice(0,600));});
  page.on('pageerror',e=>errors.push(e.stack||e.message));
  page.on('dialog',d=>{errors.push('Unexpected dialog: '+d.type());return d.dismiss();});
  const el=s=>page.locator(s).first();
  const btn=id=>el('[data-studio-action="model-'+id+'"]');
  const key=async k=>{await el('.mw-stage canvas').focus();await page.keyboard.press(k);};
  const settled=async()=>{
    await page.waitForFunction(()=>!particleStudio.getModelingStats()?.busy);
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const s=await page.evaluate(()=>particleStudio.getModelingStats());
    assert(!s.error,s.error);assert.deepEqual(errors,[]);
    return s;
  };
  const seek=async frame=>{
    const input=el('#modelFrame');
    await input.fill(String(frame));await input.press('Tab');await settled();
  };
  await page.waitForFunction(()=>window.particleStudio?.isReady());
  await page.evaluate(()=>new Promise((resolve,reject)=>{
    const db=indexedDB.open('pms-motion-poses',2);db.onerror=()=>reject(db.error);
    db.onupgradeneeded=()=>{for(const name of ['poses','usage','preferences'])if(!db.result.objectStoreNames.contains(name))db.result.createObjectStore(name);};
    db.onsuccess=()=>{
      const t=db.result.transaction(['preferences'],'readwrite');
      t.objectStore('preferences').put({enabled:false,epoch:7},'policy');
      t.oncomplete=()=>{db.result.close();resolve(true);};t.onerror=()=>reject(t.error);
    };
  }));
  if(!positional)await el('[data-workspace-mode="modeling"]').click();
  const t0=positional?opened:Date.now();
  if(!positional)await el('#projectInput').setInputFiles(path.resolve(file));
  await page.waitForFunction(id=>{
    const s=particleStudio.getModelingStats();return s?.ready&&!s.busy&&s.preview&&particleStudio.getModelingDocument().selected===id;
  },scene.selected,{timeout:180000});
  // In the first-use case keep the application's default camera, pause
  // refinement and playback policy. No seek, pre-roll or open-and-close
  // of the output controls before arming the moving edit.
  const direct=['take','pointer','workbench'].includes(modes)&&!process.env.PMS_PLAYBACK_POLICY&&scene.view==='shot'&&!scene.seconds;
  if(direct){
    report.policy=(await settled()).playbackPolicy;
    assert.equal(report.policy,'stage');
  }else{
    await el('[data-model-tab="export"]').click();
    const policy=el('select[aria-label="播放预览"]');
    report.policy=process.env.PMS_PLAYBACK_POLICY||await policy.inputValue();
    assert(['stage','full'].includes(report.policy),'Use full-resolution previews only');
    await policy.selectOption(report.policy);
    const polish=el('select[aria-label="暂停精修"]');
    if(await polish.count())await polish.selectOption('off');
    await btn('shot').click();
  }
  const initial=await settled();
  report.loadMs=Date.now()-t0;
  report.gpu=await page.evaluate(()=>{
    const gl=document.querySelector('.mw-stage canvas').getContext('webgl2'),ext=gl.getExtension('WEBGL_debug_renderer_info');
    return ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):null;
  });
  report.initial=initial;
  const verify=s=>{
    if(s.motion?.length)checkFullRigs(scene,s.motion);
    else assert(s.rigs?.length,'No live rig');
    assert(!s.frameCache&&!s.preview.cached&&!s.preview.live);
    assert(!s.motion?.[0]?.physics?.reused);
  };
  verify(initial);
  console.log('READY',report.version,report.loadMs,report.gpu,initial.objects,initial.preview.width,initial.preview.height);
  const pose=async frame=>{
    await el('[data-model-tab="motion"]').click();
    await seek(frame);
    if(await btn('pose').getAttribute('aria-pressed')!=='true')await btn('pose').click();
    return settled();
  };
  const keys=()=>page.evaluate(()=>particleStudio.getModelingDocument().objects.flatMap(o=>o.poseKeys||[]));
  async function body(){
    const sceneInfo=()=>page.evaluate(()=>{
      const d=particleStudio.getModelingDocument();
      return {camera:d.camera,parts:d.objects.map(o=>[o.id,o.visible,o.position,o.rotation,o.scale])};
    });
    await btn('shot').click();
    const previous=await pose(1),source=await sceneInfo();
    const span=st=>{
      const y=st.posePoints.map(p=>p.y);
      return y.length?Math.max(...y)-Math.min(...y):0;
    };
    await btn('pose-body').click();
    const focused=await settled();verify(focused);
    const rect=await el('.mw-stage canvas').boundingBox();
    assert(!focused.solo&&focused.posePoints.length>=4);
    assert(focused.posePoints.every(p=>p.x>=rect.x&&p.x<=rect.x+rect.width&&p.y>=rect.y&&p.y<=rect.y+rect.height));
    assert.deepEqual(await sceneInfo(),source);
    const fraction=span(focused)/rect.height;
    console.log('BODY',span(previous)/previous.preview.height,fraction,focused.posePoints.length);
    report.tests.push({mode:'body',fraction,visible:focused.posePoints.length});
  }
  const run=async mode=>{
    const limb=mode==='hand'?'leftHand':mode==='foot'?'leftFoot':null;
    const orbit=mode==='orbit';
    if(limb)await pose(1);
    else if(orbit)await btn('orbit').click();
    else {assert(['play','replay'].includes(mode));await btn('shot').click();}
    const before=await settled();verify(before);
    // The transform gizmo uses native pointer capture. Start and end an
    // actual middle drag, then drive the same pointer once per RAF below.
    let mouseId;
    if(orbit){
      const rect=await el('.mw-stage canvas').boundingBox();
      await page.mouse.move(rect.x+.44*rect.width,rect.y+.5*rect.height);
      await page.evaluate(()=>addEventListener('pointerdown',e=>{window.__qaOrbit=e.pointerId;},{once:true,capture:true}));
      await page.mouse.down({button:'middle'});
      mouseId=await page.evaluate(()=>{const id=window.__qaOrbit;delete window.__qaOrbit;return id;});
      assert(Number.isInteger(mouseId),'No real pointer reached the editor');
    }
    const result=await page.evaluate(async({ms,limb,orbit,mouseId})=>{
      const c=document.querySelector('.mw-stage canvas'),gl=c.getContext('webgl2'),st=()=>particleStudio.getModelingStats();
      const play=document.querySelector('[data-studio-action="model-play"]');
      const original=gl.clear,points=st().posePoints;
      const r=c.getBoundingClientRect();
      const point=limb?points.find(t=>t.point===limb):{x:r.x+.44*r.width,y:r.y+.5*r.height};
      if(!point)throw Error('Missing grip: '+limb);
      const fire=(type,x=0,y=0)=>c.dispatchEvent(new PointerEvent(type,{pointerId:mouseId??7,pointerType:'mouse',clientX:point.x+x,clientY:point.y+y,
        button:orbit?1:0,buttons:type==='pointerup'?0:orbit?4:1,bubbles:true,cancelable:true}));
      const rows=[];
      let calls=0,last=0,previous=-1,changed=0,elapsed=0,phys=0,waiting=0;
      gl.clear=function(...args){calls++;return original.apply(this,args);};
      const started=performance.now();
      if(limb)fire('pointerdown');else if(!orbit)play.click();
      let final;
      try{
        while(elapsed<ms){
          await new Promise(requestAnimationFrame);elapsed=performance.now()-started;
          const s=st(),p=s.preview;
          if(s.error||s.frameCache||p.cached||p.live)throw Error(s.error||'Not a native live render');
          if(s.waitingForMotion)waiting++;
          if(last!==calls&&(limb||orbit||p.time!==previous)){
            last=calls;
            const at=limb?s.posePoints.find(t=>t.point===limb)?.y:orbit?JSON.stringify(s.orbit):p.time;
            if(at!==previous)changed++;
            previous=at;
            if(s.motion?.[0]?.simulated)phys++;
            rows.push([+elapsed.toFixed(2),+s.frameMs.toFixed(2),p.width,p.height,p.time,p.triangles]);
          }
          if(limb)fire('pointermove',23*Math.sin(.003*elapsed),-18-53*(.5-.5*Math.cos(.004*elapsed)));
          if(orbit)fire('pointermove',95*Math.sin(.002*elapsed),-28*Math.sin(.0014*elapsed));
        }
        final=st();
      }finally{
        if(limb)fire('pointerup');else if(!orbit)play.click();
        gl.clear=original;
      }
      return {rows,final,phys,waiting,changed};
    },{ms:1000*Number(duration),limb,orbit,mouseId}).finally(async()=>{
      if(orbit)await page.mouse.up({button:'middle'});
    });
    await settled();
    const {rows,final,phys,waiting,changed}=result;
    assert(rows.length>=4&&changed>3,'No live motion');
    assert(rows.every(x=>x[2]===before.preview.width&&x[3]===before.preview.height),'The canvas resolution changed');
    if(final.motion?.[0]?.physics?.channels)assert.equal(phys,rows.length);
    if(limb)assert((await keys()).some(k=>k.point===limb),'Edit missing');
    verify(final);
    const samples=rows.filter(v=>v[0]>Math.min(880,250*duration));
    assert(samples.length>=2,'Not enough changed frames to calculate steady timing');
    const times=samples.slice(1).map((v,i)=>v[0]-samples[i][0]).sort((a,b)=>a-b);
    const pct=q=>+times[Math.ceil(q*times.length)-1].toFixed(2);
    const fps=list=>+((list.length-1)*1000/(list.at(-1)[0]-list[0][0])).toFixed(2);
    const stats={mode,frames:rows.length,changed,phys,waiting,wh:rows[0].slice(2,4),fps:fps(samples),includingStartup:fps(rows),firstMs:rows[0][0],
      p50:pct(.5),p95:pct(.95),peak:pct(1),active:final.receivers?.active,tiles:final.receivers?.part};
    console.log('BENCH',JSON.stringify(stats));
    report.tests.push({mode,stats,rows,final});
    if(orbit)await btn('shot').click();
  };
  // Hold the exact same pose across pointerup, and read the final
  // on-screen draw before the compositor invalidates the default buffer.
  // Never save a character image. These stalls are NOT in the FPS test.
  async function equalPixels(){
    for(const [limb,f,dx,dy] of [['leftFoot',1,24,-80],['leftHand',1,91,-78],['rightFoot',23,-24,-53],['rightHand',74,-46,64]]){
      const s=await pose(f);assert(s.posePoints.some(p=>p.point===limb));
      const result=await page.evaluate(async({limb,dx,dy})=>{
        const c=document.querySelector('.mw-stage canvas'),gl=c.getContext('webgl2'),read=()=>particleStudio.getModelingStats();
        const shots={},old=gl.drawElements,t=read().posePoints.find(p=>p.point===limb);
        const fire=(type,m)=>c.dispatchEvent(new PointerEvent(type,{clientX:t.x+dx*m,clientY:t.y+dy*m,pointerId:11,pointerType:'mouse',
          bubbles:true,cancelable:true,button:0,buttons:type==='pointerup'?0:1}));
        const wait=()=>new Promise(requestAnimationFrame);
        let phase='';
        gl.drawElements=function(...args){
          const result=old.apply(this,args);
          if(phase&&!this.getParameter(this.DRAW_FRAMEBUFFER_BINDING)){
            const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight,a=new Uint8Array(w*h*4);
            gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,a);shots[phase]=a;phase='';
          }
          return result;
        };
        try{
          fire('pointerdown',0);
          for(let j=1;j<=8;j++){
            if(j===1)phase='first';if(j===8)phase='hold';
            fire('pointermove',j/8);await wait();await wait();
          }
          const active=read();
          phase='after';fire('pointerup',1);await wait();await wait();
          const final=read();
          const {first,hold,after}=shots;
          if(!first||!hold||!after||hold.length!==after.length)throw Error('Missing screen readback');
          let diffs=0,peak=0,moved=0;
          for(let i=0;i<hold.length;i++){
            if(first[i]!==hold[i])moved++;
            if(hold[i]===after[i])continue;
            diffs++;peak=Math.max(peak,Math.abs(hold[i]-after[i]));
          }
          // Some transparent materials vary by a rounding unit even
          // when the identical stopped frame is drawn twice by the full
          // renderer. Measure this independently. Never drop individual
          // channels from the original diff or apply a model-specific mask.
          let idlePeak=0,idleCount=0;
          if(diffs){
            const slider=document.querySelector('#modelTimeline');
            const low=after.slice(),high=after.slice();
            for(let retry=0;retry<12;retry++){
              phase='repeat';shots.repeat=null;
              slider.dispatchEvent(new Event('input',{bubbles:true}));
              await wait();await wait();
              const s=read(),again=shots.repeat;
              if(!again||s.preview.time!==final.preview.time||s.receivers?.active||s.preview.cached||s.preview.live)
                throw Error('Idle reference was not a full redraw of the same pose');
              for(let i=0;i<again.length;i++){
                if(again[i]<low[i])low[i]=again[i];
                if(again[i]>high[i])high[i]=again[i];
              }
            }
            slider.dispatchEvent(new Event('change',{bubbles:true}));
            for(let i=0;i<high.length;i++){
              if(low[i]!==high[i])idleCount++;
              idlePeak=Math.max(idlePeak,high[i]-low[i]);
            }
          }
          return {limb,time:active.preview.time,release:final.preview.time,channels:hold.length,moved,diffs,peak,idlePeak,idleCount,proof:active.receivers};
        }finally{gl.drawElements=old;}
      },{limb,dx,dy});
      report.tests.push({mode:'delta',...result});
      console.log('PIXELS',result.limb,result.time,result.moved,result.diffs,result.peak,result.proof?.active,'idle',result.idleCount,result.idlePeak);
      assert.equal(result.time,result.release);assert(result.moved>50);
    }
    for(const t of report.tests.filter(t=>t.mode==='delta')){
      assert(t.peak<=Math.min(1,t.idlePeak)&&t.diffs<=Math.min(t.idleCount,Math.ceil(t.channels*.000002)),
        t.limb+' drift exceeds idle full-render variability');
    }
  }
  async function live(){
    for(const [limb,f,direction,cancel] of [['leftFoot',40,1,false],['rightHand',109,-1,false],['leftHand',86,1,true]]){
      await pose(f);const before=await keys();
      if(direction>0)await btn('play').click();else await key('j');
      const result=await page.evaluate(async({limb,direction,cancel})=>{
        const c=document.querySelector('.mw-stage canvas'),read=()=>particleStudio.getModelingStats();
        const tick=()=>new Promise(requestAnimationFrame);
        for(let i=0;i<7;i++)await tick();
        const a=read(),p=a.posePoints.find(t=>t.point===limb);
        if(!a.playing||a.direction!==direction||!p)throw Error('Cannot pick a playing rig');
        const send=(type,x=0,y=0)=>c.dispatchEvent(new PointerEvent(type,{pointerId:6,button:0,buttons:type==='pointerup'?0:1,pointerType:'mouse',
          clientX:p.x+x,clientY:p.y+y,bubbles:true,cancelable:true}));
        send('pointerdown');
        const values=new Set();
        for(let i=0;i<31;i++){
          send('pointermove',i/2,-28-22*Math.sin(i*.11));await tick();
          const s=read();
          if(s.error||s.playing||s.preview.cached||s.preview.live||Math.abs(s.preview.time-a.preview.time)>.019)throw Error('Lost held pose');
          values.add(s.posePoints.find(t=>t.point===limb).y);
        }
        const b=read();send(cancel?'pointercancel':'pointerup',15,-22);
        for(let i=0;i<10;i++)await tick();
        const d=read();
        return {limb,direction,cancel,pre:a.preview.time,at:b.preview.time,after:d.preview.time,resumed:d.playing,dir:d.direction,
          moves:values.size,frameCache:!!d.frameCache,sim:d.motion?.[0]?.simulated,error:d.error};
      },{limb,direction,cancel});
      if(result.resumed)await btn('play').click();
      await settled();
      const after=await keys();
      console.log('LIVE',JSON.stringify(result));report.tests.push({mode:'live',...result});
      assert(!result.error&&!result.frameCache&&result.resumed===!cancel&&result.moves>12);
      if(cancel){assert.equal(result.after,result.at);assert.deepEqual(after,before);}
      else{
        assert(result.dir===direction&&(result.after-result.at)*direction>0);
        assert(after.some(k=>k.point===limb&&Math.abs(k.time-result.at)<.019));
        await key('Control+z');await settled();assert.deepEqual(await keys(),before);
        await key('Control+y');await settled();assert.deepEqual(await keys(),after);
      }
    }
  }
  async function follow(){
    const record=page.getByLabel('边播边改',{exact:true});
    await pose(1);await record.check();
    for(const [limb,dir,stop] of [['leftHand',1,'commit'],['rightFoot',-1,'commit'],['leftFoot',1,'cancel']]){
      const reverse=dir===-1;
      await pose(reverse?240:1);
      const original=await keys();
      if(reverse)await key('j');else await btn('play').click();
      const result=await page.evaluate(async({limb,dir,seconds,stop})=>{
        const c=document.querySelector('.mw-stage canvas'),read=()=>particleStudio.getModelingStats();
        const tick=()=>new Promise(requestAnimationFrame);
        for(let i=0;i<7;i++)await tick();
        const a=read(),p=a.posePoints.find(t=>t.point===limb);
        if(!a.playing||a.direction!==dir||!p)throw Error('Cannot grab during transport');
        const send=(type,x=0,y=0)=>c.dispatchEvent(new PointerEvent(type,{pointerId:29,button:0,buttons:type==='pointerup'?0:1,pointerType:'mouse',
          clientX:p.x+x,clientY:p.y+y,bubbles:true,cancelable:true}));
        send('pointerdown');
        const rows=[];
        let prev=a.preview.time,waits=0,phys=0,now=0;
        const start=performance.now();
        while(now<1000*seconds){
          send('pointermove',37*Math.sin(.003*now),-37-27*Math.cos(.004*now));
          await tick();now=performance.now()-start;
          const s=read(),v=s.preview;
          if(s.error||s.frameCache||v.live||v.cached||!s.playing||s.direction!==dir||v.width!==a.preview.width||v.height!==a.preview.height)
            throw Error(s.error||'Timeline stopped or switched preview mode');
          if(s.waitingForMotion)waits++;
          const t=v.time;
          if(t===prev)continue;
          if((t-prev)*dir<0)throw Error('The transport crossed a loop; shorten the measurement');
          if(s.motion?.[0]?.simulated)phys++;
          rows.push([+now.toFixed(2),t]);
          prev=t;
        }
        const last=read(),timeline=particleStudio.getModelingDocument();
        const recorded=timeline.objects.find(o=>o.id===timeline.selected).poseKeys?.filter(k=>k.point===limb)||[];
        if(stop==='cancel')send('pointercancel');else send('pointerup');
        await tick();await tick();
        const end=read();
        if(!end.playing||end.direction!==dir)throw Error('Release interrupted playback');
        return {rows,first:a.preview.time,last:last.preview.time,end:end.preview.time,
          wh:[a.preview.width,a.preview.height],recorded:recorded.length,phys,waits};
      },{limb,dir,stop,seconds:reverse||stop==='cancel'?1.5:Math.min(12,+duration)});
      await key('k');const completed=await settled();verify(completed);
      const after=await keys();
      const {rows,...summary}=result,n=rows.length;
      assert(n>=8&&result.recorded>=6&&dir*(result.last-result.first)>1);
      if(completed.motion?.[0]?.physics?.channels)assert.equal(result.phys,n);
      const times=rows.slice(1).map((x,i)=>x[0]-rows[i][0]).sort((a,b)=>a-b);
      const fps=+((n-1)*1000/(rows.at(-1)[0]-rows[0][0])).toFixed(2);
      const stats={limb,dir,stop,frames:n,fps,p95:+times[Math.ceil(.95*times.length)-1].toFixed(2),...summary};
      report.tests.push({mode:'follow',stats,rows});console.log('FOLLOW',JSON.stringify(stats));
      if(stop==='cancel')assert.deepEqual(after,original);
      else{
        assert(after.length>=original.length+6);
        const active=after.filter(k=>k.point===limb);assert(active.some(k=>k.delta.some(v=>Math.abs(v)>.01)));
        await key('Control+z');await settled();assert.deepEqual(await keys(),original);
        await key('Control+y');await settled();assert.deepEqual(await keys(),after);
        await key('Control+z');await settled();assert.deepEqual(await keys(),original);
      }
    }
    await record.uncheck();
  }
  async function take(){
    assert(+duration+.5<scene.duration,'Leave a half second before the loop');
    const record=page.getByLabel('边播边改',{exact:true});
    if(direct){
      await el('[data-model-tab="motion"]').click();
      assert.equal(initial.preview.time,0);
    }else await pose(1);
    await record.check();
    assert(await record.isChecked());
    const snapshot=()=>page.evaluate(()=>{
      const {camera,view,objects,selected,assets,seconds,...config}=particleStudio.getModelingDocument();
      return {camera,view,selected,parts:objects.map(o=>[o.id,o.visible,o.position,o.rotation,o.scale]),
        size:[config.width,config.height,config.fps],quality:[config.quality,config.filmSamples,config.skySamples],
        keys:objects.find(o=>o.id===selected)?.poseKeys||[]};
    });
    const {keys:before,...original}=await snapshot();
    await btn('play').click();
    const result=await page.evaluate(measureTake,{ms:+duration*1000,fps:scene.fps});
    await key('k');verify(await settled());
    const {keys:after,...current}=await snapshot();
    const {stats,end}=result;
    stats.keys=after.length;
    report.tests.push({mode:'take',...result});
    console.log('TAKE',JSON.stringify(stats));
    verify(end);
    assert.deepEqual(current,original);
    // The number of influences, bound meshes and remapped channels are
    // properties of the imported asset, not knobs for a timing run.
    const layout=s=>(s.rigs||[]).map(({time,frames,strainVertices,...info})=>info);
    assert.deepEqual(layout(end),layout(initial));
    assert.equal(stats.glError,0);assert.equal(stats.failed,0);
    assert.equal(stats.submitted,stats.retired);assert(stats.retired>=stats.frames);
    if(end.motion?.some(m=>m.physics?.channels))assert.equal(stats.phys,stats.frames);
    assert.equal(stats.waits,0);
    for(const limb of ['leftHand','rightFoot','rightHand']){
      const changed=after.filter(k=>k.point===limb&&!before.some(b=>b.time===k.time&&b.point===limb&&
        b.clip===k.clip&&k.delta.every((x,i)=>x===b.delta[i])));
      assert(changed.some(k=>k.delta.some(x=>Math.abs(x)>.001)),limb+' did not record');
    }
    for(let i=0;i<3;i++){await key('Control+z');await settled();}
    assert.deepEqual((await snapshot()).keys,before);
    await record.uncheck();
  }
  for(const mode of modes.split(',')){
    if(mode==='delta')await equalPixels();
    else if(mode==='live')await live();
    else if(mode==='body')await body();
    else if(mode==='follow')await follow();
    else if(mode==='take')await take();
    else if(mode==='pointer'||mode==='workbench'){
      const free=mode==='workbench';
      const camera=free&&await page.evaluate(()=>particleStudio.getModelingDocument().camera);
      if(free)await btn('orbit').click();
      const {orbit,grid}=await settled();
      await pointerTest({page,el,btn,key,keys,settled,verify,report,scene,duration,direct,pose});
      if(free){
        const after=await settled();
        assert.deepEqual(after.orbit,orbit);
        assert.equal(after.grid,grid);
        report.workbench={orbit,grid,wh:[after.preview.width,after.preview.height]};
        await btn('shot').click();verify(await settled());
        const restored=await page.evaluate(()=>particleStudio.getModelingDocument().camera);
        assert.deepEqual(restored,camera);
      }
    }
    else if(mode==='proof'){
      // Random access may jump to the end of a long clip. Never compare
      // provisional cloth or mix this isolated proof into timed playback.
      await page.waitForFunction(()=>{
        const m=particleStudio.getModelingStats().motion||[];
        return m.every(r=>!r.physics||r.physics.status==='ready'||r.physics.status==='static'||r.physics.error);
      },null,{timeout:240000});
      assert(!(await settled()).motion?.some(r=>r.physics?.error));
      const p=report.proof=await page.evaluate(frameProof,{fps:scene.fps,frames:Math.round(scene.fps*scene.duration)});
      assert.equal(p.glError,0);assert(p.records.length>0);
      if(process.env.PMS_REFERENCE_REPORT){
        const ref=JSON.parse(await readFile(process.env.PMS_REFERENCE_REPORT,'utf8')).proof;
        const pick=x=>[x.w,x.h,x.records.map(row=>row.slice(0,4))];
        assert.deepEqual(pick(p),pick(ref));
      }
      console.log('PROOF',p.w,p.h,p.records.length,p.records.map(r=>r[2].slice(0,8)).join(' '));
    }
    else if(mode==='lifecycle')await checkStage({app,page,scene,el,btn,seek,key,settled,verify,report});
    else if(mode==='views'){
      await pose(1);
      const result=await page.evaluate(compareViews,{fps:scene.fps,frames:Math.round(scene.fps*scene.duration)});
      report.tests.push({mode,...result});
      assert.equal(result.glError,0);
      for(const pair of result.pairs)console.log('VIEW',JSON.stringify(pair));
      verify(await settled());
    }
    else await run(mode);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS');
}catch(e){
  console.error('FAILED',e.message.slice(0,350),errors.slice(0,2));throw e;
}finally{
  await writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2));
  await app.close();
}
