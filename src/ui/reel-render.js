import {prepareGround} from '../modeling/ground-images.js';
import { worldLayers } from '../core/world-layers.js';
import { createModelViewport } from '../modeling/viewport.js';
import { loadActor, releaseActor } from '../modeling/glb-actor.js';
import { reelPlan, reelFrame, readReel } from '../core/reel.js';

const canvas=()=>document.createElement('canvas');
const size=(plan,max)=>{
  const k=Math.min(1,max/Math.max(plan.width,plan.height));
  return [Math.max(2,Math.round(plan.width*k)),Math.max(2,Math.round(plan.height*k))];
};
export function timecode(index,fps){
  const pad=n=>String(n).padStart(2,'0');
  return [Math.floor(index/3600/fps),Math.floor(index/60/fps)%60,Math.floor(index/fps)%60,index%fps].map(pad).join(':');
}

// The reel is a separate surface. There is no hidden load/save of the editor's
// scene and no change to selection, undo, interactive pins or source playhead.
export function createReelRenderer(){
  const gl=canvas(),library=new Map();
  const engine=createModelViewport(gl,{asset:id=>library.get(id)});
  engine.setLocked(true);
  let current,closed=false;
  async function attach(model){
    if(closed)throw Error('组片预览已关闭。');
    if(model===current)return;
    await prepareGround(model);
    const fresh=new Map();
    try{
      for(const a of model.assets||[]){
        if(library.get(a.id)?.dataUrl!==a.dataUrl)fresh.set(a.id,await loadActor(a));
        if(closed)throw Error('组片预览已关闭。');
      }
      for(const o of model.objects){
        const actor=fresh.get(o.asset)||library.get(o.asset);
        if(o.visible&&actor?.mmd)await actor.mmd.prepare(o);
        if(o.touch?.enabled&&actor&&(actor.deformed||actor.clips[o.clip]))throw Error(o.name+'：感应需要静态网格。');
      }
    }catch(e){fresh.forEach(releaseActor);throw e;}
    const keep=new Set(model.assets?.map(a=>a.id));
    for(const [id,asset] of library)if(!keep.has(id)||fresh.has(id)){
      releaseActor(asset);library.delete(id);
    }
    fresh.forEach((actor,id)=>library.set(id,actor));
    engine.response.reset();
    current=model;
  }
  async function draw(reel,plan,index,{target,max=1280,raw=false,fade=true}={}){
    const point=reelFrame(plan,index),model=reel.clips[point.clip].model;
    await attach(model);
    const [w,h]=raw?[plan.width,plan.height]:size(plan,max);
    engine.render(model,point.seconds,w,h,{output:true});
    if(target){
      const [tw,th]=size(plan,max);
      if(target.width!==tw)target.width=tw;
      if(target.height!==th)target.height=th;
      const ctx=target.getContext('2d',{alpha:false});
      ctx.fillStyle='#000';ctx.fillRect(0,0,tw,th);ctx.globalAlpha=fade?point.alpha:1;
      ctx.drawImage(gl,0,0,tw,th);ctx.globalAlpha=1;
    }
    return raw?engine.read(w,h):point;
  }
  // A read-only construction view for evaluating a partial import. A
  // temporary camera can frame the chosen geometry without altering either file.
  let turn;
  function copyFrame(target,width,height){
    if(target.width!==width)target.width=width;
    if(target.height!==height)target.height=height;
    target.getContext('2d',{alpha:false}).drawImage(gl,0,0);
  }
  // Orbit only the temporary, isolated view. No gizmo, project camera,
  // origin transform or saved orbit is moved by this inspection.
  function turnParts(dx=0,dy=0,wheel=0,reset=false){
    if(!turn||closed)return;
    const {pose,orbit,target,width,height}=turn;
    if(reset)engine.setOrbit(pose);
    else{
      const view=engine.pose(),[x,y,z]=view.position.map((v,i)=>v-view.target[i]);
      const radius=Math.max(.45,Math.min(4800,Math.hypot(x,y,z)*Math.exp(.001*wheel)));
      const angle=Math.atan2(x,z)-dx*.008;
      const pitch=Math.max(.014,Math.min(1.543,Math.atan2(y,Math.hypot(x,z))+dy*.008));
      const flat=radius*Math.cos(pitch);
      const offset=[flat*Math.sin(angle),radius*Math.sin(pitch),flat*Math.cos(angle)];
      engine.setOrbit({target:pose.target,position:pose.target.map((v,i)=>v+offset[i])});
    }
    engine.render(orbit,orbit.seconds,width,height);
    copyFrame(target,width,height);
  }
  async function previewParts(model,target,ids,focus=true,initial=null){
    turn=null;
    await attach(model);
    const ratio=ids?.length&&focus?16/9:model.width/model.height;
    const width=Math.min(920,Math.round(570*ratio)),height=Math.round(width/ratio);
    const orbit=ids?.length&&focus?{...model,view:'orbit'}:null;
    if(orbit){
      engine.setGrid(false);engine.setOrbit(initial||engine.defaultOrbit({environment:false}));
      engine.render(orbit,model.seconds,width,height);
    }else engine.render(model,model.seconds,width,height,{output:true});
    const boxes=ids.map(id=>engine.worldBounds(id)).filter(Boolean);
    const bounds=!boxes.length?null:{
      min:[0,1,2].map(i=>Math.min(...boxes.map(b=>b.min[i]))),
      max:[0,1,2].map(i=>Math.max(...boxes.map(b=>b.max[i])))
    };
    if(orbit&&bounds){
      if(initial)orbit.world={...worldLayers(orbit),surface:'floor',level:bounds.min[1]};
      const pose=engine.frameParts(ids,ratio);
      if(pose){
        engine.render(orbit,model.seconds,width,height);
        turn={pose,orbit,target,width,height};
      }
    }
    copyFrame(target,width,height);
    return bounds;
  }
  function dispose(){
    if(closed)return;
    closed=true;engine.dispose();library.forEach(releaseActor);library.clear();current=null;
    gl.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
  }
  return {draw,previewParts,turnParts,dispose,stats:()=>engine.stats()};
}

export async function renderReelProof(renderer,reel,{onShot,signal}={}){
  const plan=reelPlan(reel),rows=plan.cuts;
  const cols=Math.min(rows.length,Math.min(5,Math.ceil(Math.sqrt(rows.length*1.18))));
  const high=Math.ceil(rows.length/cols);
  const [w,h]=size(plan,Math.min(1000,Math.floor(3040/cols),Math.floor(7530/high)-48));
  const cw=Math.max(242,w),ch=h+41,gap=10;
  const sheet=canvas();sheet.width=(cw+gap)*cols+gap;sheet.height=(ch+gap)*high+gap;
  const ctx=sheet.getContext('2d'),poster=canvas();
  ctx.fillStyle='#0d131c';ctx.fillRect(0,0,sheet.width,sheet.height);
  for(const cut of rows){
    signal?.throwIfAborted();
    const x=gap+(cut.index%cols)*(cw+gap),y=gap+Math.floor(cut.index/cols)*(ch+gap);
    await renderer.draw(reel,plan,cut.poster,{target:poster,max:Math.max(w,h)});
    ctx.fillStyle='#18222e';ctx.fillRect(x,y,cw,ch);
    ctx.drawImage(poster,x+Math.floor((cw-w)/2),y,w,h);
    ctx.font='600 16px "Segoe UI","Microsoft YaHei UI",sans-serif';ctx.fillStyle='#d7e3ed';ctx.textAlign='left';
    ctx.fillText(cut.name,x+12,y+h+26,cw-143);
    ctx.textAlign='right';ctx.font='15px Consolas,monospace';ctx.fillStyle='#9adcc9';
    ctx.fillText(timecode(cut.start,plan.fps),x+cw-12,y+h+26);
    onShot?.(cut,poster);
    await new Promise(resolve=>setTimeout(resolve,0));
  }
  return sheet.toDataURL('image/png');
}

export async function exportReel(renderer,reel,{desktop=window.electronAPI,signal,onProgress,monitor,hardware=true}={}){
  if(!desktop?.beginCompositeExport)throw Error('视频输出请使用桌面版。');
  const plan=reelPlan(reel),{frames,fps,width,height,fadeIn,fadeOut}=plan;
  signal?.throwIfAborted();
  const job=await desktop.beginCompositeExport({source:'reel',format:'mp4',width,height,fps,frames,
    raw:true,hardware,fadeIn,fadeOut,soundtrack:reel.audio});
  if(job.cancelled)return job;
  const {id,encoder}=job,start=performance.now();
  let done=false,cancelling,write;
  const cancel=()=>{cancelling??=desktop.cancelCompositeExport({id}).catch(()=>{});};
  signal?.addEventListener('abort',cancel,{once:true});
  const flush=async()=>{if(write){const error=await write;write=null;if(error)throw error;}};
  try{
    for(let index=0;index<frames;index++){
      signal?.throwIfAborted();
      const show=index===0||index===frames-1||index%Math.max(1,Math.floor(fps/4))===0;
      const raw=await renderer.draw(reel,plan,index,{raw:true,target:show?monitor:null,max:1024});
      await flush();signal?.throwIfAborted();
      write=desktop.writeCompositeFrame({id,index,raw}).then(()=>null,e=>e);
      if(show)onProgress?.({index,frames,encoder,clip:reelFrame(plan,index).clip,elapsed:(performance.now()-start)/1000});
    }
    await flush();signal?.throwIfAborted();
    const result=await desktop.finishCompositeExport({id});done=true;
    return {...result,encoder,elapsedMs:Math.round(performance.now()-start)};
  }finally{
    signal?.removeEventListener('abort',cancel);
    if(!done){cancel();await cancelling;}
  }
}

// Batch entry is installed only in the isolated --studio-reel window.
export async function renderReelBatch(){
  const {document:packed,video,hardware,nodes}=await window.electronAPI.reelBatchInput();
  const reel=readReel(packed),plan=reelPlan(reel),renderer=createReelRenderer();
  try{
    const proof=await renderReelProof(renderer,reel);
    const atlas=nodes?await (await import('./reel-atlas.js')).renderNodeAtlas(renderer,reel):null;
    const result=video?await exportReel(renderer,reel,{hardware}):null;
    return {proof,atlas,report:{...plan,storage:reel.storage,audio:reel.audio?.name||null,
      ...(result&&{encoder:result.encoder,elapsedMs:result.elapsedMs})}};
  }finally{renderer.dispose();}
}
