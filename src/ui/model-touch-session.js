import { CircleStop, X } from 'lucide';
import { button } from './studio-controls.js';
import { appendContactKey, TRACK_LIMIT } from '../core/surface-response.js';

// A take records contacts on the part, not every screen event. A missing
// point is a real release, including gaps through holes in the geometry.
export function createTouchSession({root,stage,canvas,get,getEngine,view,report,patch,redraw,pause,seek,active}){
  let presenting=false,take=null,started=0,lastAmbient=0;
  const left=document.createElement('div');
  left.className='mw-take';left.hidden=true;
  const status=document.createElement('output');
  const stop=button('end-take','保存轨迹',()=>finish(true),CircleStop,'完成');
  const cancel=button('discard-take','放弃本次轨迹',()=>finish(false),X,'取消');
  left.append(status,stop,cancel);stage.append(left);
  const reduce=matchMedia('(prefers-reduced-motion: reduce)');
  function exhibit(on){
    if(on===presenting||take)return;
    const engine=getEngine();
    presenting=on;
    if(on){
      pause();view('shot');started=performance.now();lastAmbient=0;
    }
    root.classList.toggle('mw-exhibit',on);
    if(window.electronAPI?.setExhibit)window.electronAPI.setExhibit(on).catch(()=>{});
    else if(on)stage.requestFullscreen?.().catch(()=>{});
    else if(document.fullscreenElement===stage)document.exitFullscreen().catch(()=>{});
    engine?.response.reset();redraw();canvas.focus({preventScroll:true});
  }
  function fullscreen(){if(!document.fullscreenElement&&!window.electronAPI)exhibit(false);}
  function record(id){
    if(take||presenting||!active()||!getEngine())return;
    pause();view('shot');seek(1);
    const interval=Math.max(1/get().fps,get().duration/(TRACK_LIMIT-3));
    take={id,points:[],start:null,interval,previous:-1,lastContact:false};
    getEngine().response.record(true);
    for(const el of root.querySelectorAll('.mw-inspector,.mw-timeline,.mw-toolbar'))el.inert=true;
    left.hidden=false;status.textContent='移到所选部件开始录制';
    canvas.focus({preventScroll:true});redraw();
  }
  function finish(save){
    if(!take)return;
    const {id,points,start}=take;
    take=null;left.hidden=true;
    getEngine()?.response.record(false);
    for(const el of root.querySelectorAll('.mw-inspector,.mw-timeline,.mw-toolbar'))el.inert=false;
    seek(1);
    if(save&&points.length){
      const t=Math.min(get().duration,(performance.now()-start)*.001);
      if(points.at(-1).point&&t>points.at(-1).time&&points.length<TRACK_LIMIT)appendContactKey(points,{time:t});
      if(patch({objects:[{id,touch:{track:points}}]},'录制感应轨迹'))report('轨迹已写入部件 · 回放或保存工程');
    }else report(save?'没有命中所选部件，原轨迹未更改。':'已取消，原轨迹未更改。');
    canvas.focus({preventScroll:true});redraw();
  }
  function afterDraw(now){
    if(!take)return;
    const hit=getEngine().response.hit();
    const point=hit?.id===take.id?hit.point:null;
    if(point&&take.start===null)take.start=now;
    if(take.start===null)return;
    const t=Math.min(get().duration,Math.max(0,(now-take.start)*.001));
    status.textContent=t.toFixed(2)+' / '+get().duration+' s'+(point?' · 命中':' · 已离开');
    const transition=!!point!==take.lastContact;
    if(t>take.previous&&((point&&t>=take.previous+take.interval-.001)||transition)){
      appendContactKey(take.points,{time:t,...(point&&{point:point.map(v=>Math.round(v*1e5)/1e5)})});
      take.lastContact=!!point;take.previous=t;
    }
    if(t>=get().duration||take.points.length>=TRACK_LIMIT-1)finish(true);
  }
  function beforeDraw(now){
    if(take?.start!=null){
      get().seconds=Math.min((now-take.start)*.001,get().duration);
      return true;
    }
    // Keep the fractional remainder at 60/90/144 Hz. Resetting to "now"
    // makes an extra refresh slip in whenever a frame arrives just early.
    const period=1000/30;
    if(presenting&&!reduce.matches&&now-lastAmbient>=period-.5&&
      (get().volumes?.length||get().airDensity||get().wash>0&&get().washDrift>0||get().objects.some(o=>o.sculpt?.style==='sheet'))){
      lastAmbient=now-lastAmbient>=2*period?now:lastAmbient+period;
      return true;
    }
    return false;
  }
  function key(e){
    if(!active()||e.altKey||e.ctrlKey||e.metaKey)return;
    const k=e.key.toLowerCase();
    if(take){
      if(k==='escape')finish(false);
      if(k==='enter')finish(true);
    }else if(presenting){
      if(k==='escape'||k==='i')exhibit(false);
      else if(k===' '&&!e.repeat)getEngine()?.response.preview(true);
    }else return;
    e.preventDefault();e.stopImmediatePropagation();
  }
  function keyup(e){if(e.key===' '&&presenting)getEngine()?.response.preview(false);}
  function clear(){exhibit(false);finish(false);}
  document.addEventListener('fullscreenchange',fullscreen);
  document.addEventListener('keydown',key,true);document.addEventListener('keyup',keyup,true);
  return {record,finish,present:()=>exhibit(!presenting),clear,afterDraw,beforeDraw,
    isPresenting:()=>presenting,recording:()=>!!take,
    ambient:()=>presenting&&!reduce.matches?(performance.now()-started)*.001+get().seconds:get().seconds,
    dispose(){clear();document.removeEventListener('fullscreenchange',fullscreen);
      document.removeEventListener('keydown',key,true);document.removeEventListener('keyup',keyup,true);}};
}
