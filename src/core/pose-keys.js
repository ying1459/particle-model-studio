// A part owns sparse adjustments in rig space, never a replacement clip.
// Positions are fractions of bind height so the same edit survives resizing.
// One uninterrupted stroke at the maximum authored duration and rate.
// This bounds editable keys, not time sampling, pose precision or rig size.
export const POSE_LIMIT=120*60;
export const POSE_POINTS={
  leftFoot:'左脚',rightFoot:'右脚',leftHand:'左手',rightHand:'右手',
  leftKnee:'左膝',rightKnee:'右膝',leftElbow:'左肘',rightElbow:'右肘',
  head:'头部',hips:'腰部'
};
const compare=(a,b)=>a.time-b.time||a.clip-b.clip||a.point.localeCompare(b.point);
const same=(a,b)=>a.point===b.point&&a.clip===b.clip&&Math.abs(a.time-b.time)<1e-5;
const valid=(v,low,high)=>Number.isFinite(v)&&v>=low&&v<=high;
export function normalizePoseKeys(input){
  if(input==null)return [];
  if(!Array.isArray(input)||input.length>POSE_LIMIT)throw Error('每个角色最多 '+POSE_LIMIT+' 个姿势调整点。');
  const result=[];
  for(const k of input){
    if(!k||!Object.hasOwn(POSE_POINTS,k.point)||typeof k.point!=='string'||
        !Number.isInteger(k.clip)||!valid(k.clip,-2,199)||!valid(k.time,0,120)||
        !valid(k.fade,.04,8)||!Array.isArray(k.delta)||k.delta.length!==3||
        !k.delta.every(n=>valid(n,-2,2)))throw Error('角色姿势的时间、部位或偏移无效。');
    result.push({point:k.point,clip:k.clip,time:k.time,delta:k.delta.slice(),fade:k.fade});
  }
  result.sort(compare);
  for(let i=1;i<result.length;i++)if(same(result[i-1],result[i]))throw Error('同一时间的姿势调整点重复。');
  return result;
}
export function writePoseKey(keys,key){
  return normalizePoseKeys([...(keys||[]).filter(k=>!same(k,key)),key]);
}
export const poseClip=o=>o?.take&&!o.take.off?-2:o?.clip;
function lowerBound(keys,time){
  let lo=0,hi=keys.length;
  while(lo<hi){
    const mid=(lo+hi)>>1;
    if(keys[mid].time<time)lo=mid+1;else hi=mid;
  }
  return lo;
}
function exact(keys,point,clip,time){
  for(let i=lowerBound(keys,time-1e-5);i<keys.length&&keys[i].time<=time+1e-5;i++){
    const k=keys[i];
    if(k.point===point&&k.clip===clip&&Math.abs(k.time-time)<1e-5)return i;
  }
  return -1;
}
export function keysHere(o,seconds,fps){
  const keys=o?.poseKeys||[],half=.5/fps,out=[];
  for(let i=lowerBound(keys,seconds-half);i<keys.length&&keys[i].time<=seconds+half;i++){
    const k=keys[i];
    if(k.clip===poseClip(o)&&Math.abs(k.time-seconds)<half)out.push(k);
  }
  return out;
}
const smooth=x=>x<=0?0:x>=1?1:x*x*(3-2*x);

// Authoring operations replace arrays instead of mutating existing keys.
// Index each completed lane once. A live stroke also publishes its exact
// offset at the current sample, so solving a pose never re-indexes the
// entire growing take at mouse frequency.
const tracks=new WeakMap(),current=new WeakMap();
function lanes(keys,clip){
  let index=tracks.get(keys);
  if(!index){
    tracks.set(keys,index=new Map());
    for(const k of keys){
      let parts=index.get(k.clip);
      if(!parts)index.set(k.clip,parts=new Map());
      let lane=parts.get(k.point);
      if(!lane)parts.set(k.point,lane=[]);
      lane.push(k);
    }
  }
  return index.get(clip);
}
export function poseOffsets(keys,clip,time){
  if(!keys?.length)return null;
  const tick=current.get(keys);
  if(tick&&tick.time===time&&tick.clip===clip){
    const out={};
    for(const point in tick.offsets)out[point]=tick.offsets[point].slice();
    return out;
  }
  const parts=lanes(keys,clip);
  if(!parts)return null;
  const result={};
  for(const [point,lane] of parts){
    let next=lowerBound(lane,time);
    if(lane[next]?.time===time)next++;
    const a=lane[next-1],b=lane[next];
    if(a&&b&&b.time-a.time<=a.fade+b.fade){
      const u=smooth((time-a.time)/(b.time-a.time));
      result[point]=a.delta.map((x,i)=>x*(1-u)+b.delta[i]*u);
    }else{
      const key=a&&time-a.time<a.fade?a:b;
      if(!key)continue;
      const weight=smooth(1-Math.abs(time-key.time)/key.fade);
      if(weight)result[point]=key.delta.map(n=>n*weight);
    }
  }
  return Object.keys(result).length?result:null;
}

// Continuous editing follows the real transport clock (including reverse).
// The finger supplies an offset from the original take, not a displacement
// from the preceding edit. Nothing is written to the source clip or rig.
// Keep the returned list immutable: pose evaluation uses its identity.
export function poseStroke(original,{point,clip,fade,fps,direction,start}){
  const source=original||[];
  let keys=source,clock=start,count=0,anchor,previous,last,reason='';
  const eq=(a,b)=>a&&b&&a.fade===b.fade&&a.delta.every((v,i)=>v===b.delta[i]);
  const snap=v=>Math.floor(v*fps+.00001)/fps;
  function sample(seconds,offset){
    if(reason)return false;
    const time=snap(seconds);
    if((time-snap(clock))*direction<-.5/fps){reason='loop';return false;}
    clock=seconds;
    if(!offset||offset.length!==3||!offset.every(Number.isFinite))return true;
    const values=poseOffsets(source,clip,time)||{};
    const base=values[point]||[0,0,0];
    const delta=offset.map((v,i)=>Math.max(-2,Math.min(2,base[i]+v)));
    const position=exact(keys,point,clip,time);
    const match=keys[position];
    const key={point,clip,time,delta,fade:match?.fade??fade};
    if(match===last&&last&&eq(last,key))return true;
    // Compact only the completed portion of an unchanged hold. Keep
    // both ends and the latest editable frame: a pointerup can still
    // change this sample. Never remove an original authoring point.
    const extending=!match&&eq(anchor,previous)&&eq(previous,last)&&
      Math.abs(last.time-anchor.time)<=anchor.fade+last.fade&&
      exact(source,point,clip,previous.time)<0;
    const replace=match?position:extending?exact(keys,point,clip,previous.time):-1;
    if(replace<0&&keys.length>=POSE_LIMIT){reason='limit';return false;}
    const next=keys.slice();
    if(replace>=0)next.splice(replace,1);
    if(!next.length||compare(next.at(-1),key)<0)next.push(key);
    else{
      let lo=lowerBound(next,key.time);
      while(lo<next.length&&compare(next[lo],key)<0)lo++;
      next.splice(lo,0,key);
    }
    current.set(next,{time,clip,offsets:{...values,[point]:delta}});
    if(last?.time!==time){
      count++;
      if(!extending)anchor=previous;
      previous=last;
    }
    last=key;keys=next;
    return true;
  }
  return {sample,get keys(){return keys;},get count(){return count;},get reason(){return reason;}};
}
