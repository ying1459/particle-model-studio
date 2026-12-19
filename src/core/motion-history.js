// Undo owns the editable state, not another copy of each base64 motion.
// No mutable take metadata (e.g. inPlace, foot holds or source bones)
// is shared. Strings are immutable; edits replace them, never mutate.
export function modelSnapshot({assets,lightCache,...value},history=false){
  const {objects,take}=value;
  // Only the internal undo stack uses immutable pose lists. Clipboard,
  // duplicate and command callers still receive independent deep copies.
  const light=o=>{
    const keys=history&&o.poseKeys;
    if(!o.take?.data&&!keys)return o;
    const copy={...o};
    if(keys)delete copy.poseKeys;
    if(o.take?.data)copy.take={...o.take,data:null};
    return copy;
  };
  if(objects)value.objects=objects.map(light);
  const snapshot=structuredClone(light(value));
  if(take?.data)snapshot.take.data=take.data;
  if(history&&value.poseKeys)snapshot.poseKeys=value.poseKeys;
  if(objects)for(let i=0;i<objects.length;i++){
    if(objects[i].take?.data)snapshot.objects[i].take.data=objects[i].take.data;
    if(history&&objects[i].poseKeys)snapshot.objects[i].poseKeys=objects[i].poseKeys;
  }
  if(assets)snapshot.assets=assets.slice();
  if(lightCache)snapshot.lightCache=lightCache;
  return snapshot;
}

// A continuous stroke may contain a thousand keys. A single connected
// run on the timeline is enough, without collapsing the actual keys.
export function poseRuns(times,fps){
  const out=[];
  for(const time of times){
    const last=out.at(-1);
    if(last&&times.length>48&&time-last.end<=1.00001/fps)last.end=time;
    else out.push({start:time,end:time});
  }
  return out;
}
