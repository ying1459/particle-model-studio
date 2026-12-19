// Performance settings belong to the viewport, never to the saved shot.
// Use discrete rungs: continuously resizing a WebGL/MSAA target while a
// camera moves costs more than the pixels saved and makes motion unstable.
export function previewBudget(){
  let level=0,start=0,previous,slow=0,samples=0,fps=0,p95=0,document,adaptive,frame;
  const times=[];
  function clear(){
    start=slow=samples=fps=p95=0;
    times.length=0;previous=frame=undefined;
  }
  function reset(){level=0;document=null;clear();}
  function choose(scene,policy,active,heavy){
    if(scene!==document){reset();document=scene;}
    adaptive=policy==='auto'||policy==='fast';
    if(!adaptive)level=0;
    if(!active){clear();return 0;}
    if(!adaptive)return 0;
    if(policy==='fast')return Math.max(2,level);
    return Math.max(heavy?1:0,level);
  }
  function record(now,chosen,stamp){
    // A second pointer event or a toolbar redraw of the same sample
    // is not another frame of playback. Paused edits do not pass a stamp.
    if(stamp!==undefined&&stamp===frame)return;
    frame=stamp;
    if(previous===undefined){
      previous=start=now;
      return;
    }
    const delta=now-previous;
    previous=now;
    // Count long frames on the meter, but do not let a one-off event
    // select a proxy rung. Native and light-field modes have no rungs.
    if(adaptive){
      if(delta>350)samples=slow=0;
      else{
        if(delta>20)slow++;
        if(++samples>=28){
          if(slow>=8)level=Math.min(3,chosen+1);
          samples=slow=0;
        }
      }
    }
    times.push(delta);
    if(now-start>=920){
      fps=Math.round(10000*times.length/(now-start))/10;
      times.sort((a,b)=>a-b);
      p95=Math.round(times[Math.ceil(.95*times.length)-1]*10)/10;
      times.length=0;start=now;
    }
  }
  return {reset,choose,record,stats:()=>({fps,p95,level})};
}

// A fixed-rate camera on a faster monitor gets spare presentations. Use
// them to drain a short OS hitch, never slow the timeline or audio clock.
// If the debt persists or crosses a cut, return to real time immediately.
export function transportSample(seconds,previous,fps,direction,end,repay=false){
  const slot=Math.floor(seconds*fps+1e-7),prior=Math.round(previous*fps);
  const steps=(slot-prior)*direction;
  const headroom=fps>=59?(repay?3:2):1;
  const next=steps>1&&steps<=1+headroom?prior+direction:slot;
  return Math.min(end,next/fps);
}

export function displayHeadroom(){
  let last=0,spareUntil=0,fast=0;
  return {
    tick(now,fps){
      const interval=now-last;
      // Several closely spaced refreshes establish recurring spare
      // slots. Keep that evidence over a short burst of expensive draws;
      // never increase the maximum number of outstanding project frames.
      if(interval>120||interval<=0)spareUntil=0;
      if(now>=spareUntil)fast=0;
      if(last>0&&interval>0&&interval<800/fps){
        fast=Math.min(4,fast+1);
        spareUntil=now+(fast===4?360:120);
      }
      last=now;
      return now<spareUntil;
    },
    reset(){last=spareUntil=fast=0;}
  };
}

// Progressive idle samples may be substantially more expensive than a
// display refresh. Keep at most one in flight. An edit cancels only the
// fence, never waits for a picture or skips a requested film sample.
export function refinementGate(context){
  let gl,fence;
  function cancel(){
    if(fence){gl.deleteSync(fence);fence=null;}
  }
  return {
    ready(){
      if(!fence)return true;
      if(gl.clientWaitSync(fence,0,0)===gl.TIMEOUT_EXPIRED)return false;
      cancel();return true;
    },
    mark(){
      gl??=context();
      if(gl?.fenceSync&&!fence)fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
    },
    cancel
  };
}

export function previewLimit(level){
  // Only opt-in proxy levels use a long edge budget. A full preview
  // resolves every device pixel in the canvas, including HiDPI windows.
  return [Infinity,1120,896,704][level];
}
