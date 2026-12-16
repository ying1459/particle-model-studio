// An editable reel shares immutable media by content, never by the filename
// or a per-project GLB ID. Only explicit, embedded sources can be resolved.
import { normalizeModelingRecipe } from './modeling-recipe.js';
import { sceneTimeline } from './studio-transport.js';
import { documentScope } from './studio-session.js';

export const REEL_FORMAT='particle-studio-reel';
export const REEL_LIMITS={shots:64,frames:72000,audio:96*1024*1024,media:320*1024*1024,file:384*1024*1024};
export const AUDIO_TYPES={wav:'audio/wav',mp3:'audio/mpeg',m4a:'audio/mp4'};
const integer=(v,a,b)=>Number.isInteger(v)&&v>=a&&v<=b;
const label=n=>String(n||'').trim().replace(/[\\/<>:"|?*\u0000-\u001f]/g,'_').slice(0,96);
const stem=n=>label(n).replace(/\.pms$/i,'');
const check=(ok,msg)=>{if(!ok)throw Error(msg);};
const ready=(r)=>r&&typeof r==='object'&&!Array.isArray(r);
export function audioSource(name,url){
  const ext=String(name).split('.').pop().toLowerCase();
  const type=AUDIO_TYPES[ext],prefix='data:'+type+';base64,';
  check(typeof type==='string'&&typeof url==='string'&&url.startsWith(prefix)&&
    url.length>prefix.length+12&&url.length<=Math.ceil(REEL_LIMITS.audio*4/3)+64,'配乐请选择 96 MiB 以内的 WAV、MP3 或 M4A 文件。');
  return {name:label(name),dataUrl:url};
}
export function clipFromProject(doc,name='镜头'){
  check(doc?.format==='particle-model-studio-project'&&doc.schemaVersion===1&&documentScope(doc)==='modeling','请选择独立建模工程（.pms）。');
  const model=normalizeModelingRecipe(doc.modeling);
  const grid=sceneTimeline(model.duration,model.fps);
  return {name:stem(name)||'未命名镜头',from:1,to:grid.frames,model};
}
export function clipProject(clip){
  return {format:'particle-model-studio-project',schemaVersion:1,scene:{options:{},model:null,sceneModels:null},
    modeling:{...clip.model,standalone:true,openOnLoad:true}};
}
export function createReel(clips=[],settings={}){
  const m=clips[0]?.model;
  return {clips,fps:m?.fps||30,width:m?.width||1920,height:m?.height||1080,
    fadeIn:0,fadeOut:0,audio:null,...settings};
}
// A legacy cut sheet is timing metadata, not permission to resolve paths.
// Bind only names from the exact set of independently supplied projects.
export function conformTimeline(clips,meta,audio=null){
  if(!meta)return createReel(clips,{audio});
  check(Array.isArray(meta.shots)&&meta.shots.length===clips.length&&clips.length>0,
    '时间表与已选镜头数不一致，请同时选取完整的 .pms 镜头。');
  const pool=new Map(clips.map(c=>[c.name,c]));
  let at=0;
  const ordered=meta.shots.map(s=>{
    const c=pool.get(s.name);
    check(c,'时间表未匹配到所选镜头：'+label(s.name));
    pool.delete(s.name);
    check(c.model.fps===meta.fps&&c.model.width===meta.width&&c.model.height===meta.height&&s.inFrame===at&&
      s.frames===c.to&&s.untilFrame===at+c.to,'镜头与时间表的帧数、画幅或切点不符：'+c.name);
    at=s.untilFrame;return c;
  });
  check(at===meta.frames,'时间表的总帧数与镜头不一致。');
  if(meta.audio)check(audio&&meta.audio===audio.name,'请一并选择时间表指定的配乐：'+label(meta.audio));
  const fadeIn=meta.fadeInFrames??0,fadeOut=meta.fadeOutFrames??0;
  if(meta.fadeOutStartFrame!=null&&fadeOut)check(meta.fadeOutStartFrame===at-1-fadeOut,'时间表的淡出区间不连续。');
  const result=createReel(ordered,{audio,fadeIn,fadeOut});
  reelPlan(result);return result;
}

// Intern each large encoded stream separately. A shot can retain a different
// pivot, name, target or radiance transfer curve while sharing all pixels.
function mapStreams(model,convert){
  const {assets,lightCache,...rest}=model;
  if(assets)rest.assets=assets.map(a=>({...a,dataUrl:convert(a.dataUrl)}));
  if(lightCache)rest.lightCache={...lightCache,surface:convert(lightCache.surface),behind:convert(lightCache.behind)};
  return rest;
}
export function shareReel(reel){
  const pool=new Map();
  let before=0,unique=0;
  function reuse(bytes){
    check(typeof bytes==='string'&&bytes.length>0,'镜头中存在无效媒体。');
    before+=bytes.length;
    if(pool.has(bytes))return pool.get(bytes);
    unique+=bytes.length;
    check(unique<=REEL_LIMITS.media,'共享媒体超过 320 MiB，请分卷组片。');
    pool.set(bytes,bytes);return bytes;
  }
  const clips=reel.clips.map(c=>({...c,model:mapStreams(c.model,reuse)}));
  return {...reel,clips,storage:{before,unique,streams:pool.size,saved:before-unique}};
}
export function reelPlan(reel){
  const {width,height,fps,fadeIn,fadeOut,clips}=reel;
  check(Array.isArray(clips)&&integer(clips.length,1,REEL_LIMITS.shots),'组片需包含 1–64 个镜头。');
  check(integer(width,64,4096)&&integer(height,64,4096)&&!(width%2||height%2)&&width*height<=3840*2160,'组片画幅无效。');
  check(integer(fps,1,60),'输出帧率应为 1–60 的整数。');
  let frames=0;
  const cuts=clips.map(({model:m,from,to,name},i)=>{
    const source=sceneTimeline(m.duration,m.fps);
    check(Math.abs(m.width/m.height-width/height)<.002,'画幅比例不一致：'+label(name)+'。请先在镜头中调整构图。');
    check(integer(from,1,source.frames)&&integer(to,from,source.frames),'镜头入点或出点无效：'+label(name));
    const start=frames;
    frames+=Math.max(1,Math.round((to-from+1)*fps/m.fps));
    const focus=Math.max(from,Math.min(to,source.frameAt(m.seconds)));
    return {index:i,name:label(name),start,end:frames,length:frames-start,from,to,sourceFrames:source.frames,
      sourceFps:m.fps,poster:Math.min(frames-1,start+Math.round((focus-from)*fps/m.fps))};
  });
  check(frames<=REEL_LIMITS.frames,'组片总长度超过 72,000 帧，请分卷渲染。');
  check(integer(fadeIn,0,frames-1)&&integer(fadeOut,0,frames-1)&&fadeIn+fadeOut<frames,'淡入和淡出帧数之和须小于片长。');
  return {fps,width,height,frames,duration:frames/fps,fadeIn,fadeOut,cuts};
}
// Global indexes are zero-based. Local trims are inclusive and one-based,
// matching the editor and the six-frame check view.
export function reelFrame(plan,index){
  check(integer(index,0,plan.frames-1),'组片帧号越界。');
  const cut=plan.cuts.find(c=>index<c.end);
  const seconds=Math.min((cut.to-1)/cut.sourceFps,(cut.from-1)/cut.sourceFps+(index-cut.start)/plan.fps);
  const alpha=Math.min(1,plan.fadeIn?index/plan.fadeIn:1,plan.fadeOut?(plan.frames-1-index)/plan.fadeOut:1);
  return {index,clip:cut.index,seconds,frame:Math.min(cut.to,Math.round(seconds*cut.sourceFps+1e-8)+1),alpha};
}
export function packReel(reel){
  reelPlan(reel);
  const {width,height,fps,fadeIn,fadeOut,clips,audio}=reel;
  const media=[],index=new Map();
  let total=0;
  const store=bytes=>{
    if(index.has(bytes))return index.get(bytes);
    check(typeof bytes==='string'&&bytes.length>0,'无效的镜头媒体。');
    total+=bytes.length;
    check(total<=REEL_LIMITS.media,'共享媒体超过 320 MiB。');
    index.set(bytes,media.length);media.push(bytes);return media.length-1;
  };
  const shots=clips.map(({name,from,to,model})=>({name:label(name),from,to,model:mapStreams(model,store)}));
  const sound=audio?audioSource(audio.name,audio.dataUrl):null;
  check(total+(sound?.dataUrl.length||0)<REEL_LIMITS.file,'组片与配乐合计超出存储预算。');
  return {format:REEL_FORMAT,schemaVersion:1,width,height,fps,fadeIn,fadeOut,shots,media,audio:sound};
}
export function readReel(raw){
  check(ready(raw)&&raw.format===REEL_FORMAT&&raw.schemaVersion===1,'请选择工作室组片文件（.pmsreel）。');
  const {width,height,fps,fadeIn,fadeOut,shots,media,audio}=raw;
  check(Array.isArray(shots)&&integer(shots.length,1,REEL_LIMITS.shots)&&Array.isArray(media)&&media.length<=18*shots.length,'组片镜头或共享媒体数量不正确。');
  let total=0;
  for(const v of media){check(typeof v==='string'&&v.length>0,'媒体表无效。');total+=v.length;}
  check(total<=REEL_LIMITS.media,'共享媒体超过上限。');
  const resolve=i=>{check(integer(i,0,media.length-1),'找不到镜头引用的共享媒体。');return media[i];};
  const clips=shots.map(({name,from,to,model})=>{
    check(ready(model)&&(!model.assets||Array.isArray(model.assets)&&model.assets.length<=16),'组片中的镜头格式无效。');
    return {name:label(name)||'镜头',from,to,model:normalizeModelingRecipe(mapStreams(model,resolve))};
  });
  const reel=shareReel({clips,width,height,fps,fadeIn,fadeOut,audio:audio?audioSource(audio.name,audio.dataUrl):null});
  reelPlan(reel);
  return reel;
}
