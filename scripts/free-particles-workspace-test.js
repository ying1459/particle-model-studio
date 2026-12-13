import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { preview } from 'vite';

const out = process.argv[2] || 'verification/particle-p1/chrome';
await mkdir(out, { recursive:true });
const server=await preview({preview:{host:'127.0.0.1',open:false},logLevel:'error'});
const base=server.resolvedUrls.local[0];
let browser;
const errors=[],assets=[],result={};
try {
  browser=await chromium.launch({channel:'chrome',headless:true});
  const createPage=async scale=>{
    const p=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:scale,acceptDownloads:true});
    p.on('pageerror',err=>errors.push(err.message));
    p.on('console',m=>{
      if (/GL_INVALID|Shader Error|runtime failed|too many active WebGL/i.test(m.text())) {
        errors.push(m.text()); console.error(m.text());
      }
    });
    p.on('request',request=>{
      if (/\.(glb|gltf|mov|mp4|obj|stl|fbx|ply)(?:$|\?)/i.test(request.url())) assets.push(request.url());
    });
    p.setDefaultTimeout(30000);
    return p;
  };
  const page=await createPage(1);
  const l=selector=>page.locator(selector),click=selector=>l(selector).click();
  const snap=name=>page.screenshot({path:out+'/'+name+'.png',animations:'disabled'});
  const ready=p=>p.waitForFunction(()=>window.particleStudio?.isReady(),null,{timeout:60000});
  const shot=async(name,data)=>writeFile(out+'/'+name+'.png',Buffer.from(data.split(',')[1],'base64'));
  const change=async(selector,value)=>{
    const input=l(selector);
    await input.fill(String(value));await input.press('Tab');
  };
  const pause=async()=>{if((await l('#playTimeline').innerText()).includes('暂停'))await click('#playTimeline')};
  const stages=async()=>page.evaluate(()=>particleStudio.getOperatorGraph());
  const menu=async id=>{await click('#workspace-menu-file');await click('[data-command="'+id+'"]')};
  const preset=async id=>{
    await click('#newParticleScene');await click('[data-particle-preset="'+id+'"]');
    await click('.pf-dialog:not(.pf-drawing) .pf-apply');await l('.pf-dialog:not(.pf-drawing)').waitFor({state:'hidden'});
    await pause();
    assert.equal(await page.evaluate(()=>particleStudio.getParticleSource().preset),id);
  };
  const capture=async(p,i)=>p.evaluate(i=>particleStudio.renderFrame(i/30,undefined,i/30),i);
  // Float blending order can change an 8-bit channel by a rounding step.
  // Compare decoded pixels, not the compressed PNG byte stream.
  const comparePixels=async ([a,b])=>{
    const pixels=async data=>{
      const im=new Image();
      im.src=data;await im.decode();
      const c=document.createElement('canvas');c.width=im.width;c.height=im.height;
      const ctx=c.getContext('2d');ctx.drawImage(im,0,0);
      return ctx.getImageData(0,0,c.width,c.height);
    };
    const [p,q]=await Promise.all([pixels(a),pixels(b)]);
    if (p.width!==q.width || p.height!==q.height) throw new Error('Frame size changed');
    let error=0,peak=0,changed=0;
    for (let i=0;i<p.data.length;i++) {
      const diff=Math.abs(p.data[i]-q.data[i]);
      error+=diff;peak=Math.max(peak,diff);if(diff)changed++;
    }
    return {mae:error/p.data.length,peak,changed};
  };
  const stats=async()=>page.evaluate(()=>{
    const s=particleStudio.getOperatorRuntimeStats();
    return { error:s.error, fallback:s.fallback, feedback:s.resources.resources.find(r=>r.metadata?.stage==='particle-feedback')?.metadata };
  });
  await page.goto(base+'?particles=smoke');
  await ready(page);
  await page.evaluate(()=>particleStudio.setQualityMode('high',{persist:false}));
  await snap('smoke-lead');
  result.smoke=await page.evaluate(async()=>{
    const s=particleStudio;
    const render=i=>s.renderFrame(i/30,undefined,i/30);
    const measure=async png=>{
      const img=new Image();img.src=png;await img.decode();
      const canvas=document.createElement('canvas');canvas.width=img.width;canvas.height=img.height;
      const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);
      const data=ctx.getImageData(0,0,img.width,img.height).data;
      let peak=0,top=img.height,base=-1,pixels=0;
      for(let i=0;i<data.length;i+=4) {
        peak=Math.max(peak,data[i],data[i+1],data[i+2]);
        if(data[i+2]<12)continue;
        const y=Math.floor(i/4/img.width);
        top=Math.min(top,y);base=Math.max(base,y);pixels++;
      }
      return {width:img.width,height:img.height,peak,top,base,pixels};
    };
    const black=render(23),start=render(36),middle=render(112),high=render(212),end=render(348);
    render(0);
    const repeat=render(212);
    const rt=s.getOperatorRuntimeStats();
    const p=s.captureProject();
    return {frames:await Promise.all([black,start,middle,high,end].map(measure)),replayExact:repeat===high,
      description:{bytes:JSON.stringify(p).length,model:p.scene.model,models:p.scene.sceneModels,
        videos:p.scene.videoPlanes?.items?.length||0,hasBase64:JSON.stringify(p).includes(';base64,')},
      pending:rt.resources.resources.find(r=>r.metadata?.stage==='particle-feedback').metadata.pendingTicks};
  });
  console.log('Smoke',result.smoke);
  const [black,start,middle,high]=result.smoke.frames;
  assert.deepEqual([black.width,black.height,black.peak],[1920,1080,0]);
  assert.ok(start.top>850 && start.base>=1074 && start.pixels>0);
  assert.ok(middle.top<start.top-300 && high.top<middle.top-100 && high.pixels>middle.pixels);
  assert.ok(result.smoke.replayExact && result.smoke.pending===0);
  assert.equal(result.smoke.description.models,null);
  assert.equal(result.smoke.description.model,null);
  assert.equal(result.smoke.description.videos,0);
  assert.equal(result.smoke.description.hasBase64,false);
  // The same smoke plate must survive a straight-alpha roundtrip. A saturated
  // opacity buffer would pass a black-only check, but leave dark edges in use.
  const alpha=await createPage(1);
  await alpha.goto(base+'?particles=smoke&transparent=1&export=1&duration=12');
  await ready(alpha);
  const rgb=await capture(page,215),rgba=await capture(alpha,215);
  await alpha.close();
  result.alpha=await page.evaluate(async ([rgb,rgba])=>{
    const ctx=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
    ctx.canvas.width=1920;ctx.canvas.height=1080;
    const data=[];
    for (const src of [rgb,rgba]) {
      const im=new Image();im.src=src;await im.decode();
      ctx.clearRect(0,0,1920,1080);ctx.drawImage(im,0,0);
      data.push(ctx.getImageData(0,0,1920,1080).data);
    }
    const [b,a]=data;
    let darkFringe=0,visible=0,peakError=0,total=0;
    for(let i=0;i<b.length;i+=4) {
      if(b[i+1]<12 && a[i+3]>60)darkFringe++;
      if(b[i+1]>8) {
        visible++;
        for(let k=0;k<3;k++) {
          const error=Math.abs(a[i+k]*(a[i+3]/255)-b[i+k]);
          total+=error;peakError=Math.max(peakError,error);
        }
      }
    }
    return {darkFringe,visible,peakError,mae:total/(3*visible)};
  },[rgb,rgba]);
  console.log('Alpha coverage:',result.alpha);
  assert.equal(result.alpha.darkFringe,0);
  assert.ok(result.alpha.visible>10000 && result.alpha.mae<1 && result.alpha.peakError<4);
  await page.evaluate(()=>particleStudio.setCameraTime(7));
  await page.waitForFunction(()=>particleStudio.getOperatorRuntimeStats().resources.resources.some(
    r=>r.metadata?.stage==='particle-feedback'&&r.metadata?.computeFrames>=210&&!r.metadata?.pendingTicks));
  await snap('smoke-panel');
  result.idle=await page.evaluate(async()=>{
    const frame=()=>particleStudio.getOperatorRuntimeStats().frame;
    const wait=n=>new Promise(done=>{
      function tick(){if(--n>0)requestAnimationFrame(tick);else done();}
      requestAnimationFrame(tick);
    });
    await wait(6);
    const before=frame();
    await wait(36);
    const after=frame();
    particleStudio.setCameraTime(7+2/30);
    await wait(6);
    return {before,after,resumed:frame()};
  });
  assert.equal(result.idle.before,result.idle.after,'a settled timeline should not keep rendering');
  assert(result.idle.resumed>result.idle.after,'seeking should wake the renderer');
  const standard=await capture(page,142);
  await change('#pf-particle-convection-breeze + input','-0.32');
  assert.equal((await stages()).nodes.find(n=>n.id==='particle-convection').params.breeze,-0.32);
  const shifted=await capture(page,142);
  assert.notEqual(shifted,standard);
  await shot('smoke-draft',shifted);
  await click('[data-workspace-mode="graph"]');
  await l('select[aria-label="粒子调节"]').selectOption('particle-convection');
  assert.equal(await l('[data-param-key="breeze"]').inputValue(),'-0.32');
  await change('[data-param-key="rise"]','1.18');
  await snap('convection-graph');
  await click('[data-workspace-mode="layout"]');
  assert.equal(await l('#pf-particle-convection-rise + input').inputValue(),'1.18');
  await click('#newParticleScene');
  await snap('starters');
  await click('.pf-dialog:not(.pf-drawing) .pf-cancel');
  await preset('mist');
  await page.evaluate(()=>{particleStudio.setCameraTime(0);particleStudio.setQualityMode('high',{persist:false})});
  const native=await capture(page,55);
  const hd=await createPage(1.5);
  await hd.goto(base+'?particles=mist');
  await ready(hd);
  await hd.evaluate(()=>particleStudio.setQualityMode('high',{persist:false}));
  const scaled=await capture(hd,55);
  await hd.close();
  await shot('standard',native);await shot('high-dpi',scaled);
  result.hiDpi=await page.evaluate(comparePixels,[native,scaled]);
  console.log('HiDPI pixels:',result.hiDpi);
  assert.ok(result.hiDpi.mae<0.01);
  await click('#pfEditMist');
  const canvas=l('.pf-drawing canvas');
  await snap('edit-jet');
  await click('.pf-drawing .pf-cancel');
  await click('#pfDraw');
  const b=await canvas.boundingBox();
  for(let k=0;k<2;k++){
    for(let i=0;i<=20;i++){
      const t=i/20;
      await page.mouse.move(b.x+b.width*(0.14+0.7*t),b.y+b.height*(0.49+0.29*Math.sin(t*6.28+k*0.55)));
      if(i===0)await page.mouse.down();
    }
    await page.mouse.up();
  }
  await snap('draw');
  await click('.pf-drawing .pf-apply');
  await l('.pf-drawing').waitFor({state:'hidden'});
  await pause();
  const download=page.waitForEvent('download');
  await menu('save-as');await (await download).saveAs(out+'/Drawn.pms');
  const doc=JSON.parse(await readFile(out+'/Drawn.pms','utf8'));
  assert.equal(doc.scene.particleSource.strokes.length,2);
  await page.evaluate(()=>particleStudio.setQualityMode('high',{persist:false}));
  const drawn=await capture(page,31);
  const drawnReport=await stats();
  await shot('drawn',drawn);
  await page.evaluate(p=>particleStudio.applyProject(p),doc);
  const restored=await capture(page,31);
  await shot('restored',restored);
  if (restored!==drawn) {
    await writeFile(out+'/restored.json',JSON.stringify(await page.evaluate(()=>particleStudio.captureProject())));
    await writeFile(out+'/reports.json',JSON.stringify([drawnReport,await stats()]));
  }
  result.drawn=await page.evaluate(comparePixels,[drawn,restored]);
  console.log('Drawing roundtrip:',result.drawn);
  assert.ok(result.drawn.mae<0.001 && result.drawn.peak<=2,'drawn project must roundtrip');
  assert.deepEqual(await page.evaluate(()=>particleStudio.getParticleSource()),doc.scene.particleSource);
  await preset('orb');
  await page.evaluate(()=>particleStudio.setQualityMode('high',{persist:false}));
  const orb=await capture(page,51);
  result.orb=await stats();
  assert.equal(result.orb.feedback.trailStyle,'ribbon');
  assert.ok(result.orb.feedback.trailStrands>0 && result.orb.feedback.trailHistorySamples>1);
  assert.ok(result.orb.feedback.trailByteLength < result.orb.feedback.basePositionByteLength);
  await click('[data-section="light"]');
  await click('#pf-particle-trail-enabled');
  const noTrails=await capture(page,51);
  result.trailImpact=await page.evaluate(comparePixels,[orb,noTrails]);
  assert.ok(result.trailImpact.changed>10000 && result.trailImpact.peak>10);
  await click('[data-section="motion"]');
  await click('#pf-particle-fluid-enabled');
  const noFluid=await capture(page,51);
  result.fluidImpact=await page.evaluate(comparePixels,[noTrails,noFluid]);
  assert.ok(result.fluidImpact.mae>0.1 && result.fluidImpact.changed>10000);
  assert.equal((await stats()).feedback.fluidGrid,0);
  await click('#pf-particle-fluid-enabled');
  await click('[data-section="light"]');
  await click('#pf-particle-trail-enabled');
  const reenabled=await capture(page,51);
  result.reenabled=await page.evaluate(comparePixels,[orb,reenabled]);
  assert.ok(result.reenabled.mae<0.01,'enabling trails while paused restores previously captured history');
  await click('[data-section="motion"]');
  await l('#pf-particle-fluid-gridSize').selectOption('32');
  await capture(page,33);
  assert.equal((await stats()).feedback.fluidGrid,32);
  await page.setViewportSize({width:1000,height:720});
  await snap('compact');
  await click('.pf-tools [data-action="back"]');
  await click('.pf-dialog:not(.pf-drawing) .pf-apply');
  await page.waitForFunction(()=>particleStudio.getParticleSource()?.shape==='strokes');
  await l('.pf-dialog:not(.pf-drawing)').waitFor({state:'hidden'});
  assert.deepEqual(assets,[]);
  result.freeMediaRequests=[...assets];
  await page.goto(base);await ready(page);
  await preset('point');
  await click('.pf-tools [data-action="back"]');
  await click('.pf-dialog:not(.pf-drawing) .pf-apply');
  await l('.pf-dialog:not(.pf-drawing)').waitFor({state:'hidden'});
  assert.ok(await page.evaluate(()=>!particleStudio.getParticleSource() && particleStudio.getSceneModels()?.models.length===1));
  result.modelRestore=true;
  assert.deepEqual(errors,[]);
  console.log('Free emitters, drawing, graph controls, motion, restoration and DPR: OK');
} finally {
  await writeFile(out+'/results.json',JSON.stringify({result,errors,assets},null,2));
  await browser?.close();await server.httpServer.close();
}
