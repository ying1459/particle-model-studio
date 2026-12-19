// Executed in the real renderer by Playwright. Count changed timeline
// samples, not rAF callbacks, animation keys, planned FPS or cached frames.
// A fence follows each final draw, without stalling for a pixel readback.
export async function measureTake({ms,fps}){
  const canvas=document.querySelector('.mw-stage canvas'),gl=canvas.getContext('webgl2');
  const read=()=>particleStudio.getModelingStats(),tick=()=>new Promise(requestAnimationFrame);
  const seconds=ms/1000;
  // In a minute-long test the first stroke alone crosses the previous
  // 2048-key ceiling at 60 fps. Then release, change limbs and continue.
  const long=seconds>=58;
  const strokes=[
    ['leftHand',Math.min(.95,seconds*.064),seconds*(long?.62:.32)],
    ['rightFoot',seconds*(long?.67:.41),seconds*(long?.78:.64)],
    ['rightHand',seconds*(long?.84:.78),seconds*.96]
  ];
  const events=[],rows=[],fences=[];
  const startView=read().preview,{width,height}=startView;
  let prev=startView.time,held=null,index=0,missing=0,live=0,phys=0,waits=0;
  let submitted=0,retired=0,worst=0,failed=0,final;
  const send=(type,x=0,y=0)=>{
    const t=performance.now();
    canvas.dispatchEvent(new PointerEvent(type,{
      pointerId:29,button:0,buttons:type==='pointerup'?0:1,pointerType:'mouse',
      clientX:held.x+x,clientY:held.y+y,bubbles:true,cancelable:true
    }));
    if(type!=='pointermove')events.push([type,held.point,+(performance.now()-t).toFixed(2),rows.length]);
  };
  let fb=gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
  const bind=gl.bindFramebuffer,draw=gl.drawElements;
  gl.bindFramebuffer=function(k,f){
    if(k!==gl.READ_FRAMEBUFFER)fb=f;
    return bind.call(this,k,f);
  };
  gl.drawElements=function(...args){
    draw.apply(this,args);
    if(!fb){
      const fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
      if(!fence)throw Error('Could not fence the final canvas');
      fences.push(fence);submitted++;
    }
  };
  function poll(){
    while(fences.length){
      const state=gl.clientWaitSync(fences[0],0,0);
      if(state===gl.TIMEOUT_EXPIRED)break;
      if(state===gl.WAIT_FAILED)failed++;
      gl.deleteSync(fences.shift());retired++;
    }
    worst=Math.max(worst,fences.length);
  }
  const start=performance.now();
  try{
    try{
      while(performance.now()-start<ms){
        const age=(performance.now()-start)/1000,stroke=strokes[index];
        if(!held&&stroke&&age>=stroke[1]){
          held=read().posePoints.find(o=>o.point===stroke[0]);
          if(!held)throw Error('Missing visible limb: '+stroke[0]);
          send('pointerdown');
        }
        if(held){
          send('pointermove',28*Math.sin(3*age),-18-24*Math.cos(4*age));
          if(age>=stroke[2]){send('pointerup');held=null;index++;}
        }
        const nominal=await tick(),now=performance.now(),s=read(),p=s.preview;
        poll();
        if(s.error||s.frameCache||p.cached||p.live||!s.playing||s.direction!==1||
            p.width!==width||p.height!==height||canvas.width!==width||canvas.height!==height)
          throw Error(s.error||'Stopped, resized or switched preview policy');
        if(s.waitingForMotion)waits++;
        if(p.time===prev)continue;
        const jump=Math.round((p.time-prev)*fps);
        if(jump<1)throw Error('Unexpected seek or loop; shorten the take');
        missing+=jump-1;
        if(p.stage)live++;
        if(s.motion?.length&&s.motion.every(m=>!m.physics?.channels||m.simulated))phys++;
        prev=p.time;
        rows.push([+(now-start).toFixed(2),+p.time.toFixed(6),jump,+s.frameMs.toFixed(2),
          retired,!!held,+(now-nominal).toFixed(2)]);
      }
      final=read();
    }finally{
      gl.drawElements=draw;gl.bindFramebuffer=bind;
      if(held)send('pointerup');
    }
    gl.flush();
    for(let i=0;i<48&&fences.length;i++){await tick();poll();}
  }finally{
    for(const f of fences)gl.deleteSync(f);
  }
  if(rows.length<2||index!==strokes.length)throw Error('Incomplete take');
  const times=rows.slice(1).map((v,i)=>v[0]-rows[i][0]).sort((a,b)=>a-b);
  const quant=p=>+times[Math.ceil(p*times.length)-1].toFixed(2);
  const first=rows[0],last=rows.at(-1);
  // Summarize entire wall-clock seconds separately from endpoint FPS.
  // Include the first second; omit only an incomplete tail. Count
  // actual changed draws, not missing project slots or pointer events.
  const perSecond=Array(Math.floor(ms/1000)).fill(0);
  let drawing=0;
  for(const [t,,,,,pressed] of rows){
    const i=Math.floor(t/1000);
    if(i<perSecond.length)perSecond[i]++;
    if(pressed)drawing++;
  }
  return {rows,end:final,perSecond,stats:{
    fps:+((rows.length-1)*1000/(last[0]-first[0])).toFixed(3),
    frames:rows.length,drawing,live,loss:missing,minSecond:Math.min(...perSecond),maxSecond:Math.max(...perSecond),
    overTwo:times.filter(t=>t>2000/fps).length,p50:quant(.5),p95:quant(.95),p99:quant(.99),max:quant(1),
    firstMs:first[0],wallMs:last[0],timelineMs:+(1000*(last[1]-startView.time)).toFixed(2),
    phys,waits,submitted,retired,failed,worst,events,wh:[width,height],glError:gl.getError()
  }};
}
