import {secondaryInterval} from './secondary-priority.js';
import { Quaternion } from 'three';
import { jointProjection } from './mmd-joints.js';
import { previewMemory,previewSize } from './preview-cache.js';

// A cache stores only dynamic bones, not geometry, key poses,
// textures or the full skeleton at each frame. One producer at a time;
// no parallel set of WASM heaps when opening a crowd.
let queue=Promise.resolve();
let reserved=0,producers=0;
export function motionLayout(model,duration){
  // Several rigid bodies can drive the same bone. Charge for each actual
  // Float32 channel once; do not thin the 60 Hz solve as the clip grows.
  const dynamic=new Set(model.bodies.filter(b=>b.type&&b.boneIndex>=0).map(b=>b.boneIndex)).size;
  const rate=60,frames=Math.ceil(Math.min(120,duration)*rate)+1;
  return {rate,frames,dynamic,bytes:dynamic*frames*7*Float32Array.BYTES_PER_ELEMENT};
}

export function motionCache(model,clip,height){
  if(!model.constraints.length||!clip?.duration)return null;
  const {dynamic,rate,frames,bytes}=motionLayout(model,clip.duration);
  if(!dynamic)return null;
  let job=null,baked=0,ids,stride,worker,resolve,cache,error='',status='idle',disposed=false,reused=false,started=0,elapsed=0;
  const qa=new Quaternion(),qb=new Quaternion();
  const anchors=jointProjection(model,{anchorsOnly:true});
  let between,offsets;
  let ready;
  const first=new Promise(r=>ready=r);
  function stop(){
    worker?.terminate();worker=null;
    ready();
    if(resolve){resolve();resolve=null;}
  }
  function free(){
    if(cache){reserved-=bytes;cache=offsets=null;}
  }
  function cancel(){
    disposed=true;
    stop();free();
  }
  function fail(reason){
    status='fallback';error=String(reason||'物理缓存不可用。').slice(0,180);stop();free();
  }
  async function produce(){
    if(disposed)return;
    if(model.bodies.length>1024||model.constraints.length>4096){
      fail('当前刚体或关节数量超出物理解算器支持范围。');return;
    }
    try{
      const memory=await previewMemory();
      if(disposed)return;
      // A measured free count already excludes other resident takes.
      const room=Math.max(0,memory.available-memory.reserve*.65-(memory.measured?0:reserved));
      if(bytes>room){fail('完整物理需要 '+previewSize(bytes)+'，请释放内存后重新打开。');return;}
      status='baking';started=performance.now();
      // A block transfer already owns its ArrayBuffer. Keep one reference
      // per frame instead of allocating another full-duration copy.
      offsets=new Uint32Array(frames);
      cache=new Array(frames);
      reserved+=bytes;
      const done=new Promise(r=>resolve=r);
      worker=new Worker(new URL('./mmd-physics.worker.js',import.meta.url),{type:'module'});
      worker.onerror=e=>{e.preventDefault();fail(e.message);};
      worker.onmessage=({data})=>{
        if(disposed)return;
        if(data.error){fail(data.error);return;}
        if(data.done){
          elapsed=Math.round(performance.now()-started);
          if(baked!==frames){fail('衣物物理未完整计算，请重试。');return;}
          status='ready';stop();return;
        }
        if(data.indices){
          if(ids||data.indices.length!==dynamic){fail('动态骨骼数量和缓存布局不符。');return;}
          ids=data.indices;
          stride=ids.length*7;
          return;
        }
        if(!(data.slice instanceof Float32Array)||!stride||!Number.isInteger(data.count)||data.count<1||baked!==data.start||data.slice.length!==data.count*stride||data.start+data.count>frames){
          fail('物理数据块顺序异常。');return;
        }
        if(data.reused)reused=true;
        for(let k=0;k<data.count;k++,baked++){
          cache[baked]=data.slice;offsets[baked]=k*stride;
        }
        if(data.start===0)ready();
      };
      const {bones,order,ik,bodies,constraints,morphs}=model;
      const rig={bones,order,ik,bodies,constraints,morphs:morphs.map(({type,items})=>({type,items}))};
      worker.postMessage({model:rig,clip,height,rate,frames,persist:room>=2*bytes});
      await done;
    }catch(e){fail(e.message);}
  }
  function start(){
    if(!job&&!disposed){
      status='queued';
      producers++;
      job=queue=queue.then(produce,produce).finally(()=>{producers--;});
    }
    return job;
  }
  async function prime(){
    // A first block prevents a visible jump from bind-space cloth to the
    // settled pose. Do not wait behind a long or unrelated worker queue.
    if(disposed||baked||status==='fallback'||status==='static')return;
    start();
    let timer;
    try{await Promise.race([first,new Promise(r=>timer=setTimeout(r,850))]);}
    finally{clearTimeout(timer);}
  }
  let next=0,last=0;
  function demand(seconds,speed=0){
    if(!worker||status!=='baking')return;
    const interval=producers===1?secondaryInterval(baked/rate-seconds,speed,rate):0;
    const now=performance.now();
    if(!interval&&!last||interval&&now<next)return;
    worker.postMessage({kind:'lead',interval});
    last=interval;next=now+155;
  }
  function available(seconds){
    return !!cache&&baked>Math.ceil(seconds*rate);
  }
  function apply(pose,seconds){
    // A seek can run ahead of the worker. Keep hard kinematic anchors
    // attached even there, without inventing a new parent in the PMX.
    if(!available(seconds)){anchors.correct(pose);return;}
    const time=seconds*rate,start=Math.floor(time),mix=time-start;
    const end=Math.min(start+1,baked-1),a=cache[start],b=cache[end];
    let i=offsets[start],j=offsets[end];
    for(const id of ids){
      const p=pose.local[id];
      p.x+=a[i]+mix*(b[j]-a[i]);
      p.y+=a[i+1]+mix*(b[j+1]-a[i+1]);
      p.z+=a[i+2]+mix*(b[j+2]-a[i+2]);
      qa.fromArray(a,i+3).normalize();qb.fromArray(b,j+3).normalize();
      pose.rotation[id].copy(qa.slerp(qb,mix));
      i+=7;j+=7;
    }
    for(const id of model.order)pose.update(id);
    // A high-refresh preview also samples between the cached poses.
    // A chord through two valid poses can open a seam or violate limits.
    // Leave integer samples untouched; resolve fractional poses in the
    // same joint frames as the worker without integrating another step.
    if(mix>1e-8){
      anchors.correct(pose);
      if(1-mix>1e-8){
        between??=jointProjection(model);
        between.correct(pose,18);
      }
    }
  }
  return {start,prime,demand,available,apply,cancel,stats:()=>({status,error,rate,baked,frames,reused,elapsed,channels:ids?.length||0,bytes:cache?baked*dynamic*28:0})};
}
