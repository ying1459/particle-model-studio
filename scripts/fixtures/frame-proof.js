// Deliberately separate from a performance take. A pixel readback
// serializes the GPU; the persistent report contains digests, not frames.
export async function frameProof({fps,frames}){
  const canvas=document.querySelector('.mw-stage canvas'),gl=canvas.getContext('webgl2');
  const slider=document.querySelector('#modelTimeline'),tick=()=>new Promise(requestAnimationFrame);
  const read=()=>particleStudio.getModelingStats(),draw=gl.drawElements;
  const {width:w,height:h}=canvas;
  const rgba=new Uint8Array(4*w*h);
  // Include close pairs, backwards seeks and widely separated poses.
  const sequence=[6,8,3,11,28,45,59,14,43,64,117,187,298,
    ...[.23,.91,.52,.35,.79,.98,.67].map(x=>Math.floor(x*(frames-1))+1)];
  const records=[];
  let requested=false;
  gl.drawElements=function(...args){
    const result=draw.apply(this,args);
    if(requested&&!gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING)){
      if(w!==gl.drawingBufferWidth||h!==gl.drawingBufferHeight)throw Error('Window changed during proof');
      gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
      requested=false;
    }
    return result;
  };
  try{
    for(const frame of new Set(sequence.filter(n=>n>0&&n<=frames))){
      requested=true;slider.value=frame;
      slider.dispatchEvent(new Event('input',{bubbles:true}));
      for(let i=0;i<150&&requested;i++)await tick();
      const s=read(),v=s.preview;
      if(requested||s.error||s.playing||s.frameCache||v.stage||v.live||v.cached||
          Math.abs(v.time-(frame-1)/fps)>1e-6||!Number.isFinite(v.time))throw Error(s.error||'Wrong reference frame '+frame);
      if(s.motion?.some(m=>m.physics?.channels&&!m.simulated))throw Error('Missing secondary motion at '+frame);
      const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',rgba));
      const hash=Array.from(digest,x=>x.toString(16).padStart(2,'0')).join('');
      records.push([frame,v.time,hash,s.motion?.[0]?.simulated??'glb',v.triangles]);
    }
    return {w,h,records,glError:gl.getError()};
  }finally{
    gl.drawElements=draw;
    slider.dispatchEvent(new Event('change',{bubbles:true}));
  }
}
