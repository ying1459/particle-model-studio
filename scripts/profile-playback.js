// Exercise the built editor, not a standalone animation loop. Input and all
// measurements stay local. Avoid screenshots/DevTools sampling while timing.
import {quietEnv,quietWindow} from './fixtures/quiet-window.js';
import path from 'node:path';
import { readFile,writeFile,mkdir,mkdtemp } from 'node:fs/promises';
import { chromium,_electron } from 'playwright';
import { preview } from 'vite';
import assert from 'node:assert/strict';
import { checkFullRigs } from './motion-integrity.js';

const [filename,out,bundle='dist',seconds='10',fps='0',mode='play']=process.argv.slice(2);
if(!filename||!out)throw Error('node scripts/profile-playback.js scene.pms output [dist] [seconds] [fps] [play|orbit|seek|all]');
const source=await readFile(filename,'utf8');
const doc=JSON.parse(source.replace(/^\uFEFF/,''));
const scene=doc.modeling;
assert(scene?.objects.length);
if(+fps)scene.fps=+fps;
await mkdir(out,{recursive:true});
const electron=process.env.PMS_ELECTRON||process.env.PMS_EXECUTABLE;
const server=electron?null:await preview({build:{outDir:path.resolve(bundle)},preview:{host:'127.0.0.1',open:false},logLevel:'error'});
const startup=!!(electron&&process.env.PMS_STARTUP&&!Number(fps));
const launched=Date.now();
let browser,app;
try{
  let p;
  const view=process.env.PMS_HD?{width:1920,height:1080}:{width:1632,height:964};
  if(electron){
    const exe=process.env.PMS_EXECUTABLE;
    const env=quietEnv();
    const profile=await mkdtemp(path.resolve(out,'profile-'));
    app=await _electron.launch({executablePath:path.resolve(exe||'node_modules/electron/dist/electron.exe'),
      args:[...(exe?[]:['.']),...(startup?[path.resolve(filename)]:[]),'--mute-audio','--user-data-dir='+profile,
        '--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows','--disable-background-timer-throttling'],
      env,timeout:60000});
    p=await app.firstWindow();
    await quietWindow(app,p,view);
  }else{
    browser=await chromium.launch({channel:'chrome',args:['--mute-audio']});
    p=await browser.newPage({viewport:view});
  }
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.on('console',msg=>{if(msg.type()==='error'||/GL_INVALID|Shader Error/.test(msg.text()))errors.push(msg.text().slice(0,900));});
  p.on('dialog',d=>{errors.push('Unexpected dialog: '+d.type());return d.dismiss();});
  if(server)await p.goto(server.resolvedUrls.local[0]);
  await p.waitForFunction(()=>window.particleStudio?.isReady(),null,{timeout:60000});
  if(!startup)await p.locator('[data-workspace-mode=modeling]').click();
  await p.waitForFunction(()=>particleStudio.getModelingStats()?.ready,null,{timeout:80000});
  const gpu=await p.evaluate(()=>{
    const gl=document.querySelector('.mw-stage canvas').getContext('webgl2');
    const id=gl.getExtension('WEBGL_debug_renderer_info');
    const orig=gl.clear;
    window.bench={calls:0};
    gl.clear=function(...args){bench.calls++;return orig.apply(this,args);};
    return id?gl.getParameter(id.UNMASKED_RENDERER_WEBGL):'unknown';
  });
  const t0=startup?launched:Date.now();
  if(+fps){
    const tmp=path.resolve(out,'benchmark-input.pms');
    await writeFile(tmp,JSON.stringify(doc));
    await p.locator('#projectInput').setInputFiles(tmp);
  }else if(!startup)await p.locator('#projectInput').setInputFiles(path.resolve(filename));
  await p.waitForFunction(n=>{
    const s=particleStudio.getModelingStats();
    return s?.ready&&s.objects===n&&s.preview&&!s.busy;
  },scene.objects.length,{timeout:120000});
  const ready=Date.now()-t0;
  const policy=process.env.PMS_PREVIEW||'full';
  await p.locator('[data-model-tab="export"]').click();
  await p.locator('select[aria-label="播放预览"]').selectOption(policy);
  const btn=id=>p.locator('[data-studio-action="model-'+id+'"]').first();
  const stats=()=>p.evaluate(()=>{
    const {preview,frameMs,geometries,textures,playing,renderer,motion,rigs,score,performance:performanceStats}=particleStudio.getModelingStats();
    return {preview,frameMs,geometries,textures,playing,renderer,motion,rigs,score,performanceStats};
  });
  await p.waitForTimeout(1050);
  const report={gpu,policy,ready,startup,app:app?await app.evaluate(({app})=>app.getVersion()):'Chrome',
    viewport:await p.evaluate(()=>[innerWidth,innerHeight,devicePixelRatio,document.visibilityState]),
    projectFps:scene.fps,duration:scene.duration,initial:await stats(),errors};
  console.log(JSON.stringify({gpu,ready,fps:scene.fps,initial:report.initial.preview}));
  if(process.env.PMS_CAPTURE)await p.screenshot({path:path.join(out,'initial.png')});
  for(const action of mode==='all'?['play','seek','orbit']:[mode]){
    if(action==='orbit')await btn('orbit').click();
    await p.waitForTimeout(650);
    const result=await p.evaluate(async({action,ms})=>{
      const canvas=document.querySelector('.mw-stage canvas'),scrub=document.querySelector('#modelTimeline');
      const r=canvas.getBoundingClientRect(),cx=r.x+.16*r.width,cy=r.y+.24*r.height;
      const fire=(event,x,y)=>canvas.dispatchEvent(new PointerEvent(event,{pointerId:1,pointerType:'mouse',clientX:x,clientY:y,button:0,buttons:event==='pointerup'?0:1,bubbles:true}));
      const play=document.querySelector('[data-studio-action="model-play"]');
      const rows=[],tasks=[],drifts=[];
      let physical=0,rigFrames=0,rigTime=-1,scoreSamples=0,peakDrift=0,errors=0;
      const obs=new PerformanceObserver(list=>{for(const e of list.getEntries())tasks.push([Math.round(e.startTime-start),Math.round(e.duration)]);});
      obs.observe({type:'longtask'});
      const start=performance.now();
      let prior=bench.calls,t=0,lastTime=-1,rafCount=0;
      if(action==='play')play.click();
      if(action==='orbit')fire('pointerdown',cx,cy);
      if(action==='seek')scrub.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));
      while(t<ms){
        await new Promise(requestAnimationFrame);
        t=performance.now()-start;rafCount++;
        const s=particleStudio.getModelingStats(),now=s.preview?.time;
        if(bench.calls!==prior&&(action!=='play'||now!==lastTime)){
          rows.push([+t.toFixed(2),+now.toFixed(5),+(s.frameMs||0).toFixed(2),s.preview?.width,s.preview?.triangles,performance.memory?.usedJSHeapSize]);
          const rig=s.motion?.[0]||s.rigs?.[0];
          if(rig&&rig.time!==rigTime){rigFrames++;rigTime=rig.time;}
          if(rig?.simulated)physical++;
          if(action==='play'&&s.score&&!s.score.paused&&t>350&&s.score.time<s.score.duration-.05&&now<s.score.duration-.05){
            scoreSamples++;peakDrift=Math.max(peakDrift,Math.abs(now-s.score.time));
            drifts.push(Math.abs(now-s.score.time));
          }
          if(s.error)errors++;
          prior=bench.calls;lastTime=now;
        }
        if(action==='seek'){
          scrub.value=1+Math.floor((+scrub.max-1)*(.5-.49*Math.cos(t*.0015)));
          scrub.dispatchEvent(new Event('input',{bubbles:true}));
        }
        if(action==='orbit')fire('pointermove',cx+Math.sin(.002*t)*100,cy+Math.sin(.0034*t)*36);
      }
      const {preview,renderer,motion,rigs,score,mirror,shadowLayers,coverWindow,performance:perf,error}=particleStudio.getModelingStats();
      if(action==='play')play.click();
      if(action==='orbit')fire('pointerup',cx,cy);
      if(action==='seek')scrub.dispatchEvent(new PointerEvent('pointerup',{bubbles:true}));
      obs.disconnect();
      drifts.sort((a,b)=>a-b);
      const p95DriftMs=Math.round(1000*(drifts[Math.floor(drifts.length*.95)]||0));
      return {preview,renderer,motion,rigs,score,mirror,shadowLayers,coverWindow,perf,rows,rafCount,tasks,error,physical,rigFrames,scoreSamples,peakDrift,p95DriftMs,errors};
    },{action,ms:1000*Number(seconds)});
    const {rows}=result;
    const quantiles=list=>{
      list.sort((x,y)=>x-y);
      return Object.fromEntries([50,95,99,100].map(q=>['p'+q,+list[Math.ceil(list.length*q*.01)-1]?.toFixed(2)]));
    };
    const slice=rows.filter(row=>row[0]>Math.min(1500,+seconds*250));
    const frames=slice.slice(1).map((v,i)=>v[0]-slice[i][0]);
    const rate=a=>a.length>1?+((a.length-1)*1000/(a.at(-1)[0]-a[0][0])).toFixed(2):0;
    const summary={action,total:rows.length,firstMs:rows[0]?.[0],fps:rate(rows),steady:rate(slice),
      interval:quantiles(frames),cpu:quantiles(slice.map(r=>r[2])),over34:frames.filter(t=>t>34).length,over50:frames.filter(t=>t>50).length,
      longTasks:result.tasks.length,preview:result.preview};
    report[action]={...result,summary};
    console.log(JSON.stringify(summary));
    await p.waitForTimeout(700);
    report[action].after=await stats();
    if(process.env.PMS_LIVE_VIEW&&action==='play'){
      await btn('first').click();await p.waitForTimeout(1200);await btn('play').click();
      await p.waitForTimeout(2200);await p.screenshot({path:path.join(out,'live.png')});
      await btn('play').click();await p.waitForTimeout(1250);
      await p.screenshot({path:path.join(out,'still.png')});
    }
    await writeFile(path.join(out,'pacing.json'),JSON.stringify(report));
    assert(!result.error,result.error);
    assert(!result.errors);
    if(policy==='full'&&action==='play'){
      assert(!result.preview.live&&!result.preview.cached,'Proxy or cached frame in a direct benchmark');
      assert(rows.every(row=>row[3]===report.initial.preview.width),'Preview width changed during playback');
    }
    if(process.env.PMS_EXPECT_TRANSFER&&action==='play'){
      const rig=result.rigs.find(r=>r.mapped?.matched.length);
      assert(rig&&rig.joints&&rig.skinned,'No skinned character receiving a borrowed take');
      assert(result.rigFrames>=rows.length*.96,'Retargeted rig not advancing');
      const target=Number(process.env.PMS_EXPECT_TRANSFER);
      if(target>1)assert.equal(rig.mapped.matched.length,target,'Unexpected number of mapped channels');
    }
    if(process.env.PMS_EXPECT_MOTION&&action==='play'){
      checkFullRigs(scene,result.motion);
      assert(result.rigFrames>=rows.length*.96,'Rig not advancing');
      assert(result.physical>=rows.length*.95,'Physics not keeping up');
      assert(!result.score?.failed,'Audio failed');
    }
    assert(rows.length>2,'No frames for '+action);
  }
  assert.deepEqual(errors,[]);
}finally{await app?.close();await browser?.close();await server?.close();}
