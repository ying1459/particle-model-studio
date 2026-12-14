// Sparse, shape-preserving shot animation. A hold or a reversal is a
// legitimate creative choice, particularly for a separate simulation clock.
export const CURVE_LIMIT=48;
export const CLOCK_FIELDS={
  touchTime:['感应回放时间 / 秒',0,120,.001],
  airTime:['烟水时间 / 秒',0,120,.001]
};

export function normalizeCurves(input,fields){
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('镜头曲线必须按参数名组织。');
  const result={};
  for(const [name,keys] of Object.entries(input)){
    if(!Object.hasOwn(fields,name))throw Error('不支持的镜头曲线：'+name);
    if(!Array.isArray(keys)||keys.length>CURVE_LIMIT)throw Error('每条镜头曲线最多 48 个关键帧。');
    if(!keys.length)continue;
    const [label,min,max]=fields[name];
    let last=-1;
    result[name]=keys.map(k=>{
      if(!k||typeof k!=='object'||Object.keys(k).some(x=>x!=='time'&&x!=='value')||
        !Number.isFinite(k.time)||k.time<0||k.time>120||k.time-last<.000001)
        throw Error(label+' 的关键帧时间需在 0–120 秒内严格递增。');
      if(!Number.isFinite(k.value)||k.value<min||k.value>max)
        throw Error(label+' 的关键帧数值须在 '+min+' 到 '+max+' 之间。');
      last=k.time;
      return {time:k.time,value:k.value};
    });
  }
  return Object.keys(result).length?result:undefined;
}

function tangent(a,b,c){
  const left=b.time-a.time,right=c.time-b.time;
  const u=(b.value-a.value)/left,v=(c.value-b.value)/right;
  if(u*v<=0)return 0;
  return 3*(left+right)/((left+2*right)/u+(2*left+right)/v);
}

// Hermite interpolation with harmonic slopes; monotonic segments stay
// in range. Two keys are linear; equal consecutive values are exact holds.
export function curveAt(keys,time){
  if(time<=keys[0].time)return keys[0].value;
  if(time>=keys.at(-1).time)return keys.at(-1).value;
  let i=0;
  while(keys[i+1].time<time)i++;
  const a=keys[i],b=keys[i+1],h=b.time-a.time,d=b.value-a.value;
  if(!d)return a.value;
  const u=(time-a.time)/h;
  const left=i?h*tangent(keys[i-1],a,b):d;
  const right=i+2<keys.length?h*tangent(a,b,keys[i+2]):d;
  return a.value+u*(left+u*(3*d-2*left-right+u*(-2*d+left+right)));
}

export function sampleShot(scene,time,ambient=time){
  if(!scene.curves)return {model:scene,ambient,contact:time};
  // Only settings move. Assets, authoritative playhead and geometry are
  // never copied or overwritten, even for a fractional shutter sample.
  const model={...scene};
  let contact=time;
  for(const [name,keys] of Object.entries(scene.curves)){
    const value=curveAt(keys,time);
    if(name==='touchTime')contact=Math.max(0,value);
    else if(name==='airTime')ambient=value+(ambient-time);
    else model[name]=value;
  }
  return {model,ambient,contact};
}
