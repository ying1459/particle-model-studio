import assert from 'node:assert/strict';

// Separate from scripted pointer packets: let the browser generate trusted
// mouse, capture and release events. Observe an upper bound on input-to-GPU
// response with non-blocking fences. This is not physical display latency.
export async function pointerTest({page,el,btn,key,keys,settled,verify,report,scene,duration,direct,pose}){
  assert(+duration+1<scene.duration,'Leave a second before wrapping');
  if(!direct)await pose(1);
  await el('[data-model-tab="motion"]').click();
  const rec=page.getByLabel("边播边改",{exact:true});
  await rec.check();assert(await rec.isChecked());
  const original=await keys();
  const verifyDoc=()=>page.evaluate(()=>{
   const {assets,components,objects,seconds,...rest}=particleStudio.getModelingDocument();
   return {...rest,objects:objects.map(({poseKeys,...o})=>o)};
  });
  const prevScene=await verifyDoc();
  await btn('play').click();
  const limb=process.env.PMS_LIMB||'leftHand';
  const pick=await page.evaluate(async limb=>{
   const read=()=>particleStudio.getModelingStats();
   const c=document.querySelector('.mw-stage canvas'),gl=c.getContext('webgl2'),tick=()=>new Promise(requestAnimationFrame);
   const ctrl=new AbortController();
   let frame=0,held=false,count=0,before=0,start,stop,last,touch,wait=0,max=0,ignored=0,accepted=0,all=0,retired=0,physical=0;
   const frames=[],events=[],fences=[],applied=[],lag=[],errors=[];
   const capture=ev=>{
     if(ev.target!==c||!ev.isTrusted)return;
     const t=performance.now();
     if(ev.type==='pointerdown'){start=t;last=read().preview.time;held=true;events.push([ev.type,t]);}
     else if(held&&ev.type==='pointermove'&&ev.buttons===1){count++;touch=t;}
     else if(held){held=false;stop=t;events.push([ev.type,t]);}
   };
   for(const n of ['pointerdown','pointermove','pointerup','pointercancel'])window.addEventListener(n,capture,{capture:true,signal:ctrl.signal});
   const draw=gl.drawElements,bind=gl.bindFramebuffer;
   let fb=gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
   gl.bindFramebuffer=function(k,f){if(k!==gl.READ_FRAMEBUFFER)fb=f;return bind.call(this,k,f)};
   gl.drawElements=function(...a){
     draw.apply(this,a);
     if(!fb&&held){
       const sync=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
       const t=performance.now(),mark=count!==before?touch:null;
       if(mark!=null){applied.push(t-mark);accepted++;}else ignored++;
       before=count;
       fences.push({sync,mark});all++;
     }
   };
   const poll=()=>{
     while(fences.length){
       const {sync,mark}=fences[0];
       const v=gl.clientWaitSync(sync,0,0);
       if(v===gl.TIMEOUT_EXPIRED)break;
       if(v===gl.WAIT_FAILED)errors.push('gl fail');
       if(mark!=null)lag.push(performance.now()-mark);
       gl.deleteSync(sync);fences.shift();retired++;
     }
     max=Math.max(max,fences.length);
   };
   const sample=()=>{
     frame=requestAnimationFrame(sample);
     poll();
     if(!held)return;
     const s=read(),p=s.preview;
     if(!s.playing||s.direction!==1||p.live||s.frameCache||p.cached||s.error||p.width!==c.width||p.height!==c.height)errors.push('playback');
     if(s.waitingForMotion)wait++;
     if(last===p.time)return;
     last=p.time;
     if(s.motion?.length&&s.motion.every(m=>!m.physics?.channels||m.simulated))physical++;
     frames.push([performance.now(),p.time,s.frameMs,p.stage]);
   };
   window.endInputTest=async()=>{
     cancelAnimationFrame(frame);ctrl.abort();
     gl.bindFramebuffer=bind;gl.drawElements=draw;gl.flush();
     for(let j=0;j<100&&fences.length;j++){await tick();poll();}
     for(const {sync} of fences)gl.deleteSync(sync);
     const quant=vals=>{
        vals.sort((a,b)=>a-b);
        return [.50,.95,.99,1].map(x=>+(vals[Math.ceil(x*vals.length)-1]||0).toFixed(1));
     };
     return {frames,stats:{
       pointerEvents:count,accepted,ignored,events,wait,ms:stop-start,max,all,retired,physical,wh:[c.width,c.height],errors,code:gl.getError(),
       inputSubmit:quant(applied),inputRetire:quant(lag),interval:quant(frames.slice(1).map((v,i)=>v[0]-frames[i][0])),
     }};
   };
   frame=requestAnimationFrame(sample);
   for(let i=0;i<6;i++)await tick();
   const hit=read().posePoints.find(p=>p.point===limb);
   if(!hit)throw Error('no '+limb);
   return hit;
  },limb);
  await page.mouse.move(pick.x,pick.y);
  await page.mouse.down();
  const start=performance.now();
  let sent=0;
  try{
   for(;;){
     const t=(performance.now()-start)/1000;
     if(t>=+duration)break;
     await page.mouse.move(pick.x+26*Math.sin(3*t),pick.y-27-24*Math.cos(4*t));sent++;
   }
  }finally{await page.mouse.up();}
  const result=await page.evaluate(async()=>{try{return await window.endInputTest();}finally{delete window.endInputTest;}});
  await key('k');const last=await settled();verify(last);
  const edited=await keys();
  const changes=edited.filter(p=>!original.some(o=>o.point===p.point&&p.time===o.time&&o.delta.every((k,i)=>k===p.delta[i])));
  const {frames,stats}=result;
  const n=frames.length;
  stats.mode='pointer';stats.sent=sent;stats.keys=changes.length;stats.points=Array.from(new Set(changes.map(p=>p.point)));
  stats.frames=n;stats.p95=stats.interval[1];stats.stages=frames.filter(f=>f[3]).length;
  stats.fps=n>1?+((n-1)*1000/(frames.at(-1)[0]-frames[0][0])).toFixed(3):0;
  stats.loss=n>1?Math.round(scene.fps*(frames.at(-1)[1]-frames[0][1]))-n+1:0;
  report.tests.push({mode:'pointer',...result});
  console.log('INPUT',JSON.stringify(stats));
  assert.equal(stats.code,0);assert.deepEqual(stats.errors,[]);
  if(last.motion?.some(m=>m.physics?.channels))assert.equal(stats.physical,n);
  assert.equal(stats.wait,0);assert.equal(stats.all,stats.retired);assert(stats.all>=n);assert(stats.accepted>20);assert(n>20);
  assert.deepEqual(stats.points,[limb]);assert(changes.length>Math.min(20,scene.fps));
  assert.deepEqual(await verifyDoc(),prevScene);
  async function history(command,expected){
    await key(command);
    const current=await settled();verify(current);
    assert.deepEqual(await keys(),expected);
    if(prevScene.view==='orbit')assert.deepEqual(current.orbit,last.orbit,'A pose-history change moved the free camera');
    const doc=await verifyDoc();
    assert.equal(doc.view,prevScene.view);assert.deepEqual(doc.camera,prevScene.camera);
  }
  await history('Control+z',original);
  await history('Control+y',edited);
  await history('Control+z',original);
  await rec.uncheck();
}
