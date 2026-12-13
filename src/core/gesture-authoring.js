// Coordinates in an editable track belong to the stabilized 1280 x 720 plate.
// Never resample the original observations when the artist moves a correction.
import { EXAMPLE_WATER_GESTURE, WATER_CUES, normalizeWaterGesture, waterSample, palmSample } from './water-gesture.js';
import { normalizeCompositeGraph, normalizeCompositeParams, COMPOSITE_NODES } from './live-composite-graph.js';

export const GESTURE_LOOKS = {
  daylight: { label:'浅底 · 自然水光', params:{opacity:.91, trail:8.9, depth:1, front:.61, caustics:.78, wrap:.73,
    glint:1.01, bloom:1.05, mist:.95, curl:.87, deep:'#1d4a83', crest:'#3bd0df', detail:.52,
    defocus:.82, swell:.88, speed:.88, width:1, ripple:1} },
  blue: { label:'暗底 · 银蓝流光', params:{opacity:1.10, trail:10, depth:1.12, front:.58, caustics:.50, wrap:.92,
    glint:1.32, bloom:1.31, mist:1.13, curl:1.16, deep:'#3b4cea', crest:'#6defff', detail:.62,
    defocus:1.02, swell:.94, speed:.94, width:1.09, ripple:1.08} },
  ink: { label:'低饱和 · 薄雾', params:{opacity:.76, trail:6.2, depth:.76, front:.38, caustics:.46, wrap:.49,
    glint:.72, bloom:.64, mist:1.18, curl:.83, deep:'#29557a', crest:'#88d4d0', detail:.39,
    defocus:1.33, swell:.71, speed:.70, width:.92,ripple:.89} }
};
const clip=(n,a,b)=>Math.min(b,Math.max(a,n));
const mix=(a,b,t)=>a+(b-a)*t;
const round=n=>Math.round(n*1000)/1000;
const smooth=t=>t*t*(3-2*t);
export function chooseLook(data) {
  let histogram=new Uint32Array(256),n=0;
  for(let i=0;i+3<data.length;i+=16){
    if(data[i+3]<64)continue;
    const y=Math.round(.2126*data[i]+.7152*data[i+1]+.0722*data[i+2]);
    histogram[y]++;n++;
  }
  if(!n)throw Error('请先指定有效的底片区域。');
  let median=0, acc=histogram[0];
  while(acc<n/2)acc+=histogram[++median];
  return {key:median<96?'blue':median>=157?'daylight':'ink',median};
}
export function screenToPlate([x,y],[a,b,c,d]) {
  const k=a*a+b*b;
  if(!(k>1e-7))throw new Error('当前画布跟踪不可逆。');
  return [((x-c)*a+(y-d)*b)/k,((y-d)*a-(x-c)*b)/k];
}
export function plateToScreen([x,y],[a,b,c,d]) {return [a*x-b*y+c,b*x+a*y+d];}
export function localCanvasRect(container,aspect) {
  const w=Math.min(container.width,container.height*aspect), h=w/aspect;
  return {x:(container.width-w)/2,y:(container.height-h)/2,width:w,height:h};
}
export function rectFromPoints(p1,p2){
  const r=[Math.min(p1[0],p2[0]),Math.min(p1[1],p2[1]),Math.max(p1[0],p2[0]),Math.max(p1[1],p2[1])].map(round);
  if(r[2]-r[0]<28||r[3]-r[1]<22)throw Error('请拖出更大的画布范围。');
  return r;
}
export function fitCues(start,end,cues=WATER_CUES.map(x=>x[1])){
  if(!Number.isFinite(start)||!Number.isFinite(end)||end-start<.08)throw Error('时间区间太短。');
  if(!Array.isArray(cues)||cues.length!==WATER_CUES.length||cues.some((v,i)=>!Number.isFinite(v)||(i&&v<=cues[i-1])))
    throw Error('动作时间必须按顺序递增。');
  const l=cues.at(-1)-cues[0];
  return cues.map(t=>start+(t-cues[0])*(end-start)/l);
}

// A recipe is deliberately much smaller than a project. It is safe to share
// without sharing the plate, a tracked person, a filename or an old mask.
const recipeKeys=[...Object.keys(GESTURE_LOOKS.daylight.params),'seed'];
export function parseRecipe(value) {
  const r=typeof value==='string'?JSON.parse(value):value;
  if(r?.format!=='pms-gesture-look-1'||!r.look||!Array.isArray(r.rhythm)||
    r.rhythm[0]!==0||r.rhythm.at(-1)!==1)throw Error('请选择从「水光」面板导出的手势配方。');
  const look={};
  for(const key of recipeKeys) {
    const spec=COMPOSITE_NODES.waterbrush.fields[key],v=r.look[key];
    if(spec.kind==='color' ? typeof v!=='string'||!/^#[0-9a-f]{6}$/i.test(v) :
      !Number.isFinite(v)||v<spec.min||v>spec.max)throw Error('配方中的「'+spec.label+'」无效。');
    look[key]=v;
  }
  return {format:r.format,look,rhythm:fitCues(0,1,r.rhythm)};
}
export function createRecipe(params) {
  const p=normalizeCompositeParams('waterbrush',params);
  const rhythm=fitCues(0,1,p.gesture.cues);
  return parseRecipe({format:'pms-gesture-look-1',look:p,rhythm});
}
export function applyRecipe(params,raw,{timing=false}={}) {
  const {look,rhythm}=parseRecipe(raw);
  if(!timing)return look;
  const g=params.gesture;
  const cues=fitCues(g.cues[0],g.cues.at(-1),rhythm);
  return {...look,gesture:normalizeWaterGesture({...g,cues,pins:[]})};
}

// Pin a few visible beats instead of hand-editing every cue. The neighbouring
// locked beats stay at their exact source times. Neither the clip nor measured
// tracks get time-stretched; only the procedural animation's clock changes.
export function pinCue(g,index,time) {
  const original=g.cues,last=original.length-1;
  if(!Number.isInteger(index)||index<0||index>last||!Number.isFinite(time))throw Error('请选择动作时间。');
  const pins=(g.pins||[]).filter(k=>k!==index);
  const left=pins.findLast(k=>k<index)??0,right=pins.find(k=>k>index)??last;
  if(index!==left && time<=original[left])throw Error('请将时间设在「'+WATER_CUES[left][0]+'」之后。');
  if(index!==right && time>=original[right])throw Error('请将时间设在「'+WATER_CUES[right][0]+'」之前。');
  const cues=original.slice();
  cues[index]=time;
  for(const [a,b] of [[left,index],[index,right]]){
    for(let i=a+1;i<b;i++){
      cues[i]=mix(cues[a],cues[b],(original[i]-original[a])/(original[b]-original[a]));
    }
  }
  if(cues.some((v,i)=>i&&v-cues[i-1]<.0001))throw Error('可分配的时间过短，请把动作间隔拉开。');
  return normalizeWaterGesture({...g,cues,pins:[...pins,index]});
}
export function retimeGesture(g,index,time,{ripple=false,fps=g.fps}={}){
  if(!Number.isInteger(index)||index<0||index>=g.cues.length||!Number.isFinite(time))throw new Error('请选择动作时间。');
  const cues=[...g.cues],shift=time-cues[index];
  if(index && time-cues[index-1]<Math.min(.5/fps,.0002))throw new Error('该动作应晚于「'+WATER_CUES[index-1][0]+'」。');
  if(!ripple && index+1<cues.length && cues[index+1]-time<.0002)throw new Error('该动作应早于「'+WATER_CUES[index+1][0]+'」。');
  if(ripple && g.pins?.some(i=>i>index))throw Error('后续已有锁定的动作，请先解除锁定或使用弹性对齐。');
  if(ripple) for(let i=index;i<cues.length;i++)cues[i]+=shift;
  else cues[index]=time;
  return normalizeWaterGesture({...g,cues});
}

export function upsertKey(keys,time,point,fps=30){
  if(![time,...point].every(Number.isFinite))throw Error('标记坐标无效。');
  const row=[time,round(point[0]),round(point[1])];
  return [...keys.filter(a=>Math.abs(a[0]-time)>.49/fps),row].sort((a,b)=>a[0]-b[0]);
}
export function keyedPosition(keys,time){
  if(!keys.length)return null;
  let first=0,last=keys.length-1;
  if(time<=keys[0][0])return keys[0].slice(1);
  if(time>=keys[last][0])return keys[last].slice(1);
  while(last-first>1){
    const j=(first+last)>>1;if(keys[j][0]<=time)first=j;else last=j;
  }
  const a=keys[first],b=keys[last],v=(time-a[0])/(b[0]-a[0]);
  return [mix(a[1],b[1],v),mix(a[2],b[2],v)];
}
function correction(points,t,radius){
  if(!points.length)return [0,0];
  let a=0,b=points.length;
  while(a<b){const m=(a+b)>>1;if(points[m][0]<t)a=m+1;else b=m}
  const l=points[a-1],r=points[a];
  if(l && r && r[0]-l[0]<=2*radius){
    const f=smooth((t-l[0])/(r[0]-l[0]));
    return [mix(l[1],r[1],f),mix(l[2],r[2],f)];
  }
  const k=!r||l && t-l[0]<r[0]-t ? l : r;
  const w=smooth(clip(1-Math.abs(k[0]-t)/radius,0,1));
  return [k[1]*w,k[2]*w];
}
function editedSampler(g,part) {
  const keys=g[part+'Keys']||[];
  const base=t=>part==='tip'?waterSample(g,'tip',t):palmSample(g,t);
  if(!keys.length)return base;
  if(g[part+'Manual'])return t=>keyedPosition(keys,t);
  const diff=keys.map(([t,x,y])=>{const p=base(t);return [t,x-p[0],y-p[1]];});
  return t=>{const [x,y]=base(t),[dx,dy]=correction(diff,t,g.correctionSpan||.42);return [x+dx,y+dy]};
}
export function evaluatedGesture(g){
  const result={...g};
  if(g.tipKeys?.length){
    const get=editedSampler(g,'tip');
    const start=g.tipManual?Math.round(g.tipKeys[0][0]*g.fps):Math.min(g.tipStart,Math.round(g.tipKeys[0][0]*g.fps));
    const last=g.tipManual?Math.round(g.tipKeys.at(-1)[0]*g.fps):Math.max(g.tipStart+g.tip.length-1,Math.round(g.tipKeys.at(-1)[0]*g.fps));
    if(last-start>14400)throw Error('轨迹长度超出上限。');
    result.tipStart=start;
    result.tip=Array.from({length:Math.max(2,1+last-start)},(_,i)=>get((i+start)/g.fps));
    if(g.tipManual)delete result.gaps;
    else if(g.gaps)result.gaps=unresolvedGaps(g);
  }
  if(g.palmKeys?.length) {
    if(g.palmManual)result.palm=g.palmKeys;
    else {
      const get=editedSampler(g,'palm'),times=new Set(g.palm.map(k=>k[0]));
      for(const [t] of g.palmKeys){times.add(t);times.add(t-(g.correctionSpan||.42));times.add(t+(g.correctionSpan||.42));}
      result.palm=[...times].sort((a,b)=>a-b).map(t=>[t,...get(t)]);
    }
  }
  return result;
}
// A single correction in the middle of a long occlusion cannot validate the
// entire interval. Keep all unsupervised spans marked (and non-emitting).
export function unresolvedGaps(g){
  const result=[],span=g.correctionSpan||.42;
  for(const [a,b] of g.gaps||[]){
    let cursor=a;
    for(const [t] of g.tipKeys||[]){
      if(t<a)continue;
      if(t>b||cursor>b)break;
      if(t-span>cursor)result.push([cursor,t-span]);
      cursor=Math.max(cursor,t+span);
    }
    if(cursor<=b)result.push([cursor,b]);
  }
  return result;
}

export function addRepair(g,action,screenPath,t,{radius,span,follow}) {
  const m=waterSample(g,'plane',t),step=Math.max(1,Math.ceil(screenPath.length/2048)),points=[];
  for(let i=0;i<screenPath.length;i++){
    if(i%step!==0&&i!==screenPath.length-1)continue;
    const p=screenToPlate(screenPath[i],m),last=points.at(-1);
    if(!last||Math.hypot(last[0]-p[0],last[1]-p[1])>.45)points.push(p.map(round));
  }
  if(points.length>2048)points.splice(2047,1);
  const stroke={time:t,action,radius,span,follow,points};
  return normalizeWaterGesture({...g,patches:[...g.patches||[],stroke]});
}
export function activeRepairs(g,t){
  return (g.patches||[]).filter(s=>Math.abs(t-s.time)<=s.span+.49/g.fps);
}
export function markGesture(g,part,t,point,manual=false){
  const key=part+'Keys',tag=part+'Manual';
  const out={...g,[key]:upsertKey(g[key]||[],t,point,g.fps),[tag]:manual||!!g[tag]};
  return normalizeWaterGesture(out);
}
export function inferOrbit(g,start=g.cues[4],end=g.cues[5]){
  const e=evaluatedGesture(g);
  const points=e.tip.filter((_,i)=>{const t=(i+e.tipStart)/e.fps;return t>=start&&t<=end});
  if(points.length<3)throw Error('请先在绕圈和收笔之间记录轨迹。');
  const lo=[],hi=[];
  for(let a=0;a<2;a++){
    const vals=points.map(p=>p[a]).sort((a,b)=>a-b);
    lo.push(vals[Math.floor(vals.length*.035)]);hi.push(vals[Math.ceil((vals.length-1)*.965)]);
  }
  if(hi[0]-lo[0]<28||hi[1]-lo[1]<28)throw Error('选定轨迹不足以确定环流，试试在画面上拖出绕圈范围。');
  return [(lo[0]+hi[0])/2,(lo[1]+hi[1])/2,(hi[0]-lo[0])/2,(hi[1]-lo[1])/2].map(round);
}
export function fitStage(g,bounds) {
  const [x,y,r,b]=bounds, w=r-x,h=b-y;
  const stage=[w/695,h/464,x-282*w/695,y-90*h/464];
  return normalizeWaterGesture({...g,bounds,stage,orbit:[x+.45*w,y+.528*h,.23*w,.37*h]});
}

export function makeGestureScene(plate,info={},options={}) {
  if(!plate?.id)throw Error('请先导入实景视频或图片。');
  const fps=clip(Number(info.fps)||30,1,60);
  const duration=clip(Math.round((info.duration||10)*fps)/fps,.1,120);
  let width=info.width||1920,height=info.height||1080;
  const scale=Math.min(1,3840/Math.max(width,height),Math.sqrt(3840*2160/(width*height)));
  const even=v=>Math.max(16,2*Math.floor((v*scale+.01)/2));
  width=even(width);height=even(height);
  const sequence=options.mode==='sequence',recipe=options.recipe?parseRecipe(options.recipe):null;
  const cues=fitCues(0,duration,recipe?.rhythm);
  const blank=normalizeWaterGesture({fps,tip:[[640,360],[640,360]],tipManual:true,palmManual:true,palm:[[0,640,360]],cues});
  const demoTip=EXAMPLE_WATER_GESTURE.tip;
  const tipCount=Math.max(2,Math.round(cues[9]*fps)+1);
  const g=sequence?normalizeWaterGesture({...blank,tipManual:false,practice:true,
    tip:Array.from({length:tipCount},(_,i)=>demoTip[Math.round(i*(demoTip.length-1)/(tipCount-1))]),
    palm:[[cues[9],620,373],[cues[10],665,333],[cues[12],720,382]]}):blank;
  const n=(id,type,x,y,name,params={})=>({id,type,name,position:{x,y},params});
  const mask=options.mask;
  const nodes=[n('plate','media',0,0,'实景底片',{asset:plate.id}),
    n('fx-preview','waterbrush',278,156,'手势水流',{...(recipe?.look||GESTURE_LOOKS.daylight.params),gesture:g,mode:options.mode||'follow',reticle:'off'}),
    n('mix','merge',560,24,'水流叠加'),n('output','output',841,24,'最终合成')];
  const edge=(from,to,port)=>({from,to,port});
  const edges=[edge('plate','fx-preview','background'),edge('plate','mix','background'),edge('fx-preview','mix','foreground'),edge('mix','output','image')];
  if(mask){nodes.push(n('glove','media',0,204,'前景遮挡',{asset:mask.id}));edges.push(edge('glove','fx-preview','mask'));}
  const source=info.audioCodec?{...plate,audioCodec:info.audioCodec}:plate;
  return {schemaVersion:1,standalone:true,openOnLoad:true,previewOnly:true,keepAudio:info.audio!==false&&['mp4','m4v','mov','webm'].includes(plate.extension),
    assets:mask?[source,mask]:[source],graph:normalizeCompositeGraph({nodes,edges}),fps,duration,width,height,time:sequence?cues[4]:0};
}

export function rigRange(duration,fps,pair) {
  const last=Math.max(0,Math.round(duration*fps)-1);
  const first=clip(Number.isFinite(pair?.[0])?Math.round(pair[0]*fps):0,0,last);
  const end=clip(Number.isFinite(pair?.[1])?Math.round(pair[1]*fps):last,first,last);
  return {first,last:end,frames:end-first+1,start:first/fps,end:end/fps};
}

// A delivery is a copy of the compiled output branch, not a destructive
// cleanup of the editing graph. Detached mattes and discarded variants must
// not leak into a hand-off (or make it unnecessarily large).
export function deliveryDocument(doc,plan){
  const ids=new Set(plan.order.map(n=>n.id));
  if(doc.keepAudio)ids.add('plate');
  const nodes=doc.graph.nodes.filter(n=>ids.has(n.id));
  const edges=doc.graph.edges.filter(e=>ids.has(e.from)&&ids.has(e.to));
  const media=new Set(nodes.filter(n=>n.type==='media').map(n=>n.params.asset));
  return {...doc,openOnLoad:true,standalone:true,graph:{...doc.graph,nodes,edges},assets:doc.assets.filter(a=>media.has(a.id))};
}
