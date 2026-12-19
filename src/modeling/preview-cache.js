import {poseOffsets,poseClip} from '../core/pose-keys.js';

const MiB=1048576;
// A preview budget is a byte reservation, never a render-quality input.
// Let the OS retain a safety margin and recheck headroom while baking.
export function memoryAllowance({total,free,measured=false}={},requestedMiB=0){
  const inferred=(globalThis.navigator?.deviceMemory||4)*1024*MiB;
  const physical=Number.isFinite(total)&&total>0?total:inferred;
  const available=Number.isFinite(free)&&free>=0?Math.min(free,physical):physical*.36;
  // On a busy workstation 15% of installed RAM can exceed all free RAM.
  // Leave at least half of the current headroom in that case, rather
  // than declaring the machine full. Do not eat the final 640 MiB.
  const reserve=Math.max(640*MiB,Math.min(physical*.15,available*.5));
  const maximum=Math.floor(Math.max(0,available-reserve)/MiB)*MiB;
  const auto=Math.floor(.55*maximum/MiB)*MiB;
  const custom=Number.isSafeInteger(requestedMiB)&&requestedMiB>0;
  const budget=custom?Math.min(maximum,requestedMiB*MiB):auto;
  return {physical,available,reserve,maximum,auto,budget,custom,measured};
}
// Lock the negotiated margin for a running job. Other applications may
// consume the spare memory, but the encoder never lowers its own reserve.
export function previewHeadroom(plan,info){
  return info.measured?Math.max(0,info.available-(plan.margin??info.reserve)):null;
}
export async function previewMemory(requested=0){
  const info=await globalThis.window?.electronAPI?.previewMemory?.().catch(()=>null);
  return memoryAllowance(info??{},requested);
}
export function previewPlan(grid,range,{width,height},budget=memoryAllowance().budget){
  const first=range?.first||1,last=range?.last||grid.frames;
  const frames=last-first+1,bytes=width*height*4;
  const cap=Math.max(0,Math.floor(budget));
  // For a short UHD loop, decoder look-ahead and workers can cost
  // more than the images themselves. Keep the RGBA bytes directly
  // when there isn't room to amortise that overhead.
  const compressed=frames*bytes>Math.min(128*MiB,cap)&&frames>10&&cap>=bytes*10;
  // Count resident look-ahead buffers, the current GPU upload and encoder
  // scratch space in the budget. The packed frames can never consume it all.
  const slots=compressed?Math.max(2,Math.min(12,Math.floor(cap/bytes*.19))):0;
  const lanes=Math.max(1,Math.min(3,(globalThis.navigator?.hardwareConcurrency||4)>>1));
  const predict=compressed&&cap>=bytes*lanes*8&&frames>=lanes*4;
  const reserve=bytes*(compressed?slots+4+(predict?lanes:0):0);
  return {width,height,first,last,frames,fps:grid.fps,bytes,total:frames*bytes,
    storage:'memory',budget:cap,slots,reserve,compressed,lanes,predict,limited:false};
}
export function previewSize(bytes){
  return bytes>=1024*MiB?(bytes/1024/MiB).toFixed(2)+' GiB':Math.ceil(bytes/MiB)+' MiB';
}
export function windowIndices(frame,direction,count,size){
  const result=[];
  for(let i=0;i<Math.min(count,size);i++)result.push((frame+i*direction+count)%count);
  return result;
}

// A pose correction is local to that clip. Compare its evaluated influence,
// not just the closest key (two neighbouring fades may join). Skip this
// shortcut when state outside the pose layer changes.
export function changedFrames(previous,next,plan){
  const clean=s=>{
    const {assets,selected,orbit,seconds,view,lightCache,objects,...doc}=s;
    return JSON.stringify([doc,objects.map(({poseKeys,take,...o})=>[o,take?.id,take?.off,take?.inPlace]),
      assets?.map(a=>a.id),lightCache?.signature]);
  };
  if(previous.lightCache?.surface!==next.lightCache?.surface||previous.lightCache?.behind!==next.lightCache?.behind||
     previous.assets?.some((a,i)=>a.dataUrl!==next.assets?.[i]?.dataUrl)||
     previous.objects.some((o,i)=>o.take?.data!==next.objects[i]?.take?.data)||clean(previous)!==clean(next))return null;
  const list=[];
  for(let j=0;j<next.objects.length;j++){
    const a=previous.objects[j],b=next.objects[j];
    if(JSON.stringify(a.poseKeys)!==JSON.stringify(b.poseKeys))list.push([a,b]);
  }
  if(!list.length||next.objects.some(o=>o.sim||o.touch?.enabled||o.surface||o.collider))return null;
  const changed=[];
  for(let i=0;i<plan.frames;i++){
    const time=(i+plan.first-1)/plan.fps;
    const sample=o=>JSON.stringify(poseOffsets(o.poseKeys,poseClip(o),time));
    if(list.some(([a,b])=>sample(a)!==sample(b)))changed.push(i);
  }
  return changed;
}
function pixelCodec(fail,{lanes,predict,bytes}){
  const pool=[],pending=new Map(),anchors=new Map(),active=[];
  let id=0;
  function work(index,frame,packet){
    // The same lane owns both ends of the stream, even for a partial
    // rebuild or a reverse/random read. Never rotate anchors on an edit.
    // Five neighbouring frames share one spatial packet. Decoding needs
    // at most this anchor and the chosen frame, never a chain of deltas.
    const group=predict?Math.floor(index/5):index;
    const slot=group%lanes;
    let worker=pool[slot];
    if(!worker){
      worker=pool[slot]=new Worker(new URL('./preview-frame.worker.js',import.meta.url),{type:'module'});
      worker.onmessage=({data})=>{
        const record=pending.get(data.id);
        if(record){
          pending.delete(data.id);
          if(data.error)record.reject(Error(data.error));else record.resolve(data);
        }
      };
      worker.onerror=e=>{e.preventDefault();const err=Error(e.message||'内存试播组件不可用。');dispose();fail(err);};
    }
    const req=++id;
    return new Promise((resolve,reject)=>{
      pending.set(req,{resolve,reject});
      const anchor=predict&&group!==active[slot]?anchors.get(group):undefined;
      try{
        worker.postMessage({id:req,frame,packet,predict,group,anchor},packet?[frame,packet]:[frame]);
        active[slot]=group;
      }
      catch(e){pending.delete(req);reject(e);}
    });
  }
  async function dispose(){
    for(const w of pool)w?.terminate();
    pool.length=0;anchors.clear();active.length=0;
    for(const job of pending.values())job.reject(Error('已释放内存预览。'));
    pending.clear();
  }
  return {work,dispose,remember:(group,anchor)=>anchors.set(group,anchor),
    anchors:()=>predict?pool.length*bytes:0};
}

export function previewCache(plan,onFail){
  const {width,height,bytes,first,compressed,slots,reserve,budget}=plan;
  const map=new Map(),loading=new Map(),spare=[];
  const packets=[],meta=[];
  let ready=0,used=0,misses=0,disposed=false,building=false,resident=0;
  let wanted=new Set(),buffer,frames=plan.frames;
  const codec=compressed?pixelCodec(onFail,plan):null;
  function get(i){
    if(map.has(i)||disposed||!meta[i])return;
    if(loading.has(i))return loading.get(i);
    const buf=spare.pop()||new ArrayBuffer(bytes);
    const record=packets[i];
    const op=codec.work(i,buf,record.packet).then(({frame,packet})=>{
      loading.delete(i);
      if(disposed)return;
      record.packet=packet;
      if(wanted.has(i)&&packets[i]===record)map.set(i,new Uint8Array(frame));
      else if(spare.length<slots)spare.push(frame);
    }).catch(e=>{loading.delete(i);if(!disposed)onFail(e);});
    loading.set(i,op);
    return op;
  }
  function prime(frame,direction=1){
    if(!compressed||disposed||ready!==frames||frame<first||frame>=first+frames)return;
    const list=windowIndices(frame-first,direction,frames,slots);
    wanted=new Set(list);
    for(const [index,view] of map)if(!wanted.has(index)){
      map.delete(index);spare.push(view.buffer);
    }
    for(const i of list){
      if(loading.size+map.size>=slots)break;
      get(i);
    }
  }
  async function warm(frame,direction){
    prime(frame,direction);
    await Promise.all([...loading.values()]);
    return map.get(frame-first);
  }
  function read(frame,direction){
    if(disposed||ready!==frames)return null;
    const i=frame-first;
    if(i<0||i>=frames)return null;
    prime(frame,direction);
    const view=map.get(i);
    if(!view){misses++;return null;}
    used++;
    return {view,preview:meta[i]};
  }
  async function build(capture,pressure){
    if(budget-reserve<bytes)throw Error('试播内存不足。请释放内存或调整「试播内存」。原画质已保留。');
    const initial=ready===0;
    function shorten(i){
      if(!initial||i<2)throw Error('当前可用内存不足。请释放内存或选择更短的试播范围，画质不会自动降低。');
      frames=plan.frames=i;plan.last=first+i-1;
      plan.total=frames*bytes;plan.limited=true;
    }
    // Keep at most one encode in flight while the GPU renders the next
    // image. Commit in timeline order; never publish an incomplete packet.
    let pending=null;
    const ceiling=budget-reserve-(initial?Math.min(bytes*2,(budget-reserve)*.08):0);
    async function commit(){
      const {i,result,job}=pending;
      pending=null;
      const {frame,packet,error,anchor,group}=await job;
      if(error)throw error;
      if(disposed)throw Error('已取消。');
      const additional=packet.byteLength+(anchor?.byteLength||0);
      if(resident+additional>ceiling){
        shorten(i);return false;
      }
      buffer=frame?new Uint8Array(frame):null;
      if(anchor)codec.remember(group,anchor);
      packets[i]={packet,size:packet.byteLength};resident+=additional;
      meta[i]=result;ready++;
      return true;
    }
    building=true;
    try{
      if(loading.size)await Promise.all([...loading.values()]);
      let lastCheck=-Infinity;
      for(let i=0;i<frames;i++){
        if(disposed)throw Error('已清除预览暂存。');
        if(meta[i])continue;
        if(!compressed&&resident+bytes>budget){shorten(i);break;}
        if(pressure&&performance.now()-lastCheck>650){
          const free=await pressure();lastCheck=performance.now();
          if(free!=null&&free<Math.max(bytes,reserve)){
            if(pending&&!await commit())return;
            shorten(i);break;
          }
        }
        const view=buffer||new Uint8Array(bytes);
        buffer=null;
        const result=await capture(first+i,view,ready+Number(!!pending));
        if(disposed)throw Error('已取消。');
        if(compressed){
          if(pending&&!await commit())return;
          pending={i,result,job:codec.work(i,view.buffer).catch(error=>({error}))};
        }else{
          map.set(i,view);resident+=bytes;
          meta[i]=result;ready++;
        }
      }
      if(pending)await commit();
    }finally{buffer=null;building=false;}
  }
  function invalidate(indices){
    for(const i of indices)if(meta[i]){
      ready--;meta[i]=null;
      resident-=compressed?packets[i].size:bytes;packets[i]=null;
      if(map.has(i)&&compressed)spare.push(map.get(i).buffer);
      map.delete(i);
    }
  }
  async function dispose(){
    if(disposed)return;
    disposed=true;map.clear();spare.length=0;buffer=null;ready=resident=0;
    meta.length=packets.length=0;
    await codec?.dispose();
  }
  return {build,prime,warm,read,plan,invalidate,dispose,
    complete:()=>!disposed&&ready===frames,remaining:()=>frames-ready,
    stats:()=>({width,height,first,last:plan.last,frames,storage:'memory',diskBytes:0,compressed,source:plan.output?'output':'window',
      total:plan.total,budget,resident,anchors:codec?.anchors()||0,
      working:resident+(compressed?(map.size+spare.length+loading.size)*bytes+codec.anchors():0),
      limited:plan.limited,ready,playingFromCache:used,misses,buffered:map.size,building})};
}
