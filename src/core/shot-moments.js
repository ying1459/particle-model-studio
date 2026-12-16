// Project time is measured in displayed frames; contacts may run on a held,
// offset or reversed simulation clock. Never use a raw take time as a frame.
import { sceneTimeline } from './studio-transport.js';
import { curveAt } from './shot-curves.js';

export function evenlySpaced(total,limit=6) {
  const count=Math.min(total,limit);
  return Array.from({length:count},(_,i)=>1+Math.round((total-1)*i/Math.max(1,count-1)));
}

export function shotMoments(model,simulation={},limit=6) {
  const grid=sceneTimeline(model.duration,model.fps);
  const {frames,fps}=grid;
  const table=new Map();
  const place=(f,label,weight,source='')=>{
    if(!Number.isInteger(f)||f<1||f>frames)return;
    const old=table.get(f);
    if(!old||old.weight<weight)table.set(f,{frame:f,label,weight,source});
  };
  const nearest=(t,title,weight,id)=>{
    if(t>=0&&t<=model.duration)place(grid.frameAt(t),title,weight,id);
  };
  const firstAt=t=>1+Math.ceil(t*fps-1e-7);
  const objects=model.objects.filter(o=>o.visible!==false);
  for(const item of simulation?.released||[]){
    // Measured on the same fixed-step solver as the export, not predicted
    // from a guessed floor height or from the object's bounding box.
    if(Number.isFinite(item.release))place(firstAt(item.release),'离轨',94,item.id);
    if(Number.isFinite(item.impact)){
      const f=firstAt(item.impact);
      place(f-1,'入水前',99,item.id);
      place(f,'触水',105,item.id);
      place(f+Math.max(1,Math.round(.16*fps)),'水花',97,item.id);
    }
  }
  const timeKeys=model.curves?.touchTime;
  const recorded=objects.filter(o=>o.touch?.enabled&&o.touch.track?.length);
  if(recorded.length&&timeKeys){
    for(let i=1;i<timeKeys.length;i++){
      const a=timeKeys[i-1],b=timeKeys[i],c=timeKeys[i+1];
      if(a.value===b.value){
        if(i>1&&timeKeys[i-2].value===a.value)continue;
        let j=i;
        while(timeKeys[j+1]?.value===a.value)j++;
        const end=timeKeys[j];
        const f=firstAt(a.time),g=1+Math.floor(end.time*fps+1e-7);
        if(f<=g){
          place(f,'停驻开始',98);
          place(g,'停驻结束',97);
        }
        if(timeKeys[j+1]?.value<a.value)nearest((end.time+timeKeys[j+1].time)/2,'倒流',96);
      }else if(c&&(b.value-a.value)*(c.value-b.value)<0){
        nearest(b.time,c.value<b.value?'转为倒流':'恢复正放',94);
      }
    }
  }
  // Locate contact onset/release in display order. Binary search is bounded
  // even for dense recordings. A skipped sub-frame tap is not a visible hit.
  if(recorded.length){
    const times=Array.from({length:frames},(_,i)=>timeKeys?curveAt(timeKeys,i/fps):i/fps);
    for(const {id,touch} of recorded){
      const track=touch.track;
      const active=t=>{
        let low=0,high=track.length;
        while(low<high){
          const mid=(low+high)>>1;
          if(track[mid].time<=t+1e-8)low=mid+1;
          else high=mid;
        }
        return low>0&&!!track[low-1].point;
      };
      let was=false,start;
      const boost=id===model.selected?3:0;
      for(let i=0;i<=frames;i++){
        const on=i<frames&&active(times[i]);
        if(on===was)continue;
        if(on){
          start=i;
          if(i>0)place(i+1,'触点进入',87+boost,id);
        }else{
          const apex=start+1+Math.floor((i-1-start)*.63);
          place(apex,'剥离中',80+boost,id);
          if(i<frames){
            place(i+1,'触点离开',89+boost,id);
            // Check recovery only in a forward-running tail.
            if(times[i]>=times[i-1]){
              const target=times[i]+Math.max(.1,touch.release||0);
              const after=times.findIndex((t,j)=>j>i&&t>=target);
              if(after>=0&&!active(times[after]))place(after+1,'复原中',74+boost,id);
            }
          }
        }
        was=on;
      }
    }
  }
  for(const o of objects){
    for(const hit of o.surface?.impulses||[])nearest(hit.time,'水面扰动',66,o.id);
    if(o.motion){
      nearest(o.motion.start,'起步',30,o.id);
      nearest(o.motion.end,'到达',32,o.id);
    }
  }
  for(const key of model.camera?.keys||[])nearest(key.time,'机位',22);
  const weights=[...table.values()].filter(e=>e.frame>1&&e.frame<frames);
  const n=Math.max(1,Math.min(9,frames,Math.floor(limit)));
  const chosen=[1];
  if(n>1)chosen.push(frames);
  if(!weights.length){
    for(const f of evenlySpaced(frames,n))if(!chosen.includes(f))chosen.push(f);
  }
  while(chosen.length<n){
    let best,score=-1;
    const space=f=>Math.min(...chosen.map(v=>Math.abs(f-v)));
    for(const item of weights){
      const d=space(item.frame);
      if(!d)continue;
      const rank=item.weight+Math.min(1,d*6/frames)*6;
      if(rank>score){score=rank;best=item.frame;}
    }
    if(!best){
      let longest=0;
      chosen.sort((a,b)=>a-b);
      for(let j=1;j<chosen.length;j++){
        const gap=chosen[j]-chosen[j-1];
        if(gap>longest){longest=gap;best=chosen[j-1]+Math.floor(gap/2);}
      }
    }
    chosen.push(best);
  }
  return chosen.sort((a,b)=>a-b).map(frame=>{
    const item=table.get(frame);
    const label=frame===1?'首帧':frame===frames?'尾帧':item?.label||'过程';
    return {frame,label,...(item?.source&&frame>1&&frame<frames?{source:item.source}:{})};
  });
}
