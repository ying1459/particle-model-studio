import {
  REEL_LIMITS, AUDIO_TYPES, audioSource, clipFromProject, conformTimeline, packReel, readReel, shareReel
} from '../core/reel.js';

const extension=file=>file.name.split('.').pop().toLowerCase();
const read=async(f,cap=REEL_LIMITS.file)=>{
  if(f.size>cap)throw Error(f.name+' 超过容量上限。');
  return JSON.parse((await f.text()).replace(/^\uFEFF/,''));
};
async function soundtrack(file){
  const type=AUDIO_TYPES[extension(file)];
  if(!type||file.size>REEL_LIMITS.audio)throw Error('请选择 96 MiB 以内的 WAV、MP3 或 M4A 文件。');
  const url=await new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onerror=()=>reject(reader.error);
    reader.onload=()=>resolve(reader.result);
    reader.readAsDataURL(file);
  });
  return audioSource(file.name,'data:'+type+';base64,'+url.slice(url.indexOf(',')+1));
}
export async function readReelFiles(input,progress=()=>{}){
  const files=[...input],find=ext=>files.filter(f=>extension(f)===ext);
  if(files.length===1&&find('pmsreel').length)return {replace:true,value:readReel(await read(files[0])),name:files[0].name};
  const audio=files.filter(f=>Object.hasOwn(AUDIO_TYPES,extension(f)));
  const sheets=find('json'),projects=find('pms').sort((a,b)=>a.name.localeCompare(b.name,'zh-CN',{numeric:true}));
  if(projects.length>REEL_LIMITS.shots||audio.length>1||sheets.length>1||
    files.length!==projects.length+sheets.length+audio.length||(!projects.length&&(!audio.length||sheets.length)))
    throw Error('可导入 1–64 个建模工程、一份时间表和一首配乐；打开 .pmsreel 时请单独选择。');
  const score=audio.length?await soundtrack(audio[0]):null;
  if(!projects.length)return {audio:score};
  const meta=sheets.length?await read(sheets[0],128*1024):null;
  let clips=[];
  for(const f of projects){
    progress('读取 '+(clips.length+1)+' / '+projects.length+' · '+f.name);
    try{
      const clip=clipFromProject(await read(f),f.name);
      clips=shareReel({clips:[...clips,clip]}).clips;
    }catch(e){throw Error(f.name+'：'+e.message);}
  }
  return {replace:!!meta,value:conformTimeline(clips,meta,score)};
}
export function reelBlob(reel){
  const blob=new Blob([JSON.stringify(packReel(reel))],{type:'application/octet-stream'});
  if(blob.size>REEL_LIMITS.file)throw Error('组片超过 384 MiB，请减少不共用的素材。');
  return blob;
}
export function saveDownload(file,data){
  const a=document.createElement('a');a.download=file;
  const object=data instanceof Blob;
  a.href=object?URL.createObjectURL(data):data;a.click();
  if(object)setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
// The waveform comes from decoded samples, not a decorative or random trace.
export async function scoreWave(url,canvas,ratio,valid){
  const data=await (await fetch(url)).arrayBuffer();
  const ac=new OfflineAudioContext(1,1,16000);
  const sound=await ac.decodeAudioData(data);
  if(!valid())return;
  const channels=Array.from({length:Math.min(sound.numberOfChannels,2)},(_,i)=>sound.getChannelData(i));
  const w=canvas.width=2000,h=canvas.height=44,ctx=canvas.getContext('2d');
  ctx.fillStyle='#75bfae';
  const step=sound.length/(w*ratio);
  for(let i=0;i<Math.min(w,Math.ceil(w*ratio));i++){
    let p=0;
    for(let j=Math.floor(i*step);j<Math.min((i+1)*step,sound.length);j+=Math.max(1,Math.floor(step/240)))
      for(const ch of channels)p=Math.max(p,Math.abs(ch[j]));
    const size=Math.max(1,Math.pow(p,.65)*(h-2));
    ctx.fillRect(i,(h-size)/2,1,size);
  }
}
