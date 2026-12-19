import { MMD_LIMITS,readPmx,readVmd } from '../core/mmd-format.js';
import {mapDimensions,checkMap,textureLimits} from '../core/texture-budget.js';
import { decodeMotion,encodeMotion,imageType,textureFiles,motionChunks } from '../core/motion-package.js';
import {streamedPack,imageBytes} from './motion-stream.js';
import {armClearance} from './arm-clearance.js';
import {inferRig,skinBounds} from './rig-map.js';
import {contactPlan} from './rig-contact.js';
import { bindMotion } from './mmd-pose.js';

const baseName=p=>p.split(/[\\/]/).at(-1).toLowerCase();
async function fileBytes(file,kind){
  if(!file?.size||file.size>MMD_LIMITS[kind])throw Error(file.name+' 为空或过大。');
  return new Uint8Array(await file.arrayBuffer());
}
async function digest(bytes){
  if(!self.crypto?.subtle)return '';
  const buffer=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(buffer),x=>x.toString(16).padStart(2,'0')).join('');
}
async function prepare({dataUrl,files=[],images=[],limits=textureLimits(),streamURL,canStream}){
  const fresh=files.find(f=>/\.pmx$/i.test(f.name));
  let pack;
  if(streamURL)pack=await streamedPack(streamURL);
  else pack=fresh?{pmx:await fileBytes(fresh,'pmx'),images,motions:[],hidden:[]}:decodeMotion(dataUrl);
  const model=readPmx(pack.pmx);
  const required=textureFiles(model,pack.hidden);
  const pictures=files.filter(f=>/\.(png|webp|bmp|jpe?g)$/i.test(f.name));
  const buffers=new Map(pack.images.map(e=>[e.index,e]));
  const fileSize=i=>i?.source?.length||i?.bytes?.length||0;
  let size=pack.pmx.byteLength+pack.images.reduce((s,i)=>s+fileSize(i),0)+pack.motions.reduce((s,m)=>s+m.bytes.length,0);
  for(const {index,path} of required){
    const matches=pictures.filter(file=>baseName(file.name)===baseName(path));
    const image=matches.find(f=>f.webkitRelativePath?.toLowerCase().endsWith('/'+path.toLowerCase()))||
      (matches.length===1?matches[0]:null);
    if(!image)continue;
    size+=image.size-fileSize(buffers.get(index));
    if(!image.size||image.size>MMD_LIMITS.image)throw Error(image.name+' 为空或过大。');
    if(!canStream&&size>MMD_LIMITS.inline)throw Error('请使用桌面版打开大型贴图工程。');
    buffers.set(index,{index,source:{blob:image,length:image.size}});
  }
  pack.images=[...buffers.values()];
  const motionFiles=files.filter(f=>/\.vmd$/i.test(f.name));
  let selected=-1,cameras=0;
  for(const file of motionFiles){
    const bytes=await fileBytes(file,'vmd');
    const motion=readVmd(bytes);
    if(!motion.count&&!motion.morphCount&&motion.cameras.length){cameras++;continue;}
    const same=pack.motions.findIndex(m=>m.name===file.name);
    const i=same<0?pack.motions.length:same;
    size+=bytes.length-(pack.motions[i]?.bytes.length||0);
    if(!canStream&&size>MMD_LIMITS.inline)throw Error('请使用桌面版打开大型动作工程。');
    if(i>=32)throw Error('一个角色最多 32 个动作片段。');
    pack.motions[i]={name:file.name,bytes};
    if(selected<0)selected=i;
  }
  if(motionFiles.length&&selected===-1)throw Error('这是镜头 VMD，请改选带骨骼动作的 VMD。');
  const music=files.find(f=>/\.wav$/i.test(f.name));
  if(music)pack.audio={name:music.name,bytes:await fileBytes(music,'audio')};
  const clips=pack.motions.map(({name,bytes})=>bindMotion(model,readVmd(bytes),name.replace(/\.vmd$/i,'')));
  if(selected>=0&&motionFiles.length>1){
    // Prefer the best rig match, never infer the take from a filename.
    const candidates=new Set(motionFiles.map(f=>f.name));
    const rank=stats=>stats.matched/(stats.animated||1);
    for(let i=0;i<clips.length;i++){
      if(!candidates.has(pack.motions[i].name))continue;
      const a=clips[i].stats,b=clips[selected].stats;
      if(a.matched>b.matched||a.matched===b.matched&&rank(a)>rank(b))selected=i;
    }
  }
  if(clips.length&&model.bodies.length){
    const {height,pivot}=skinBounds(model,pack.hidden);
    const plan=contactPlan(model,inferRig(model,height,pivot));
    const preferred=clips[Math.max(0,selected)];
    if(plan)preferred.clearance=armClearance(model,preferred,plan);
    delete model.visibleVertices;
  }
  if(clips.length&&model.constraints.length){
    const fingerprint=await digest(pack.pmx);
    if(fingerprint)for(let i=0;i<clips.length;i++)clips[i].hash=fingerprint+':'+await digest(pack.motions[i].bytes);
  }
  let raw;
  const write=files.length&&(!streamURL||music||motionFiles.length||pictures.length);
  const inline=write&&size+(pack.audio?.bytes.length||0)<=MMD_LIMITS.inline;
  const audio=pack.audio&&{name:pack.audio.name,blob:new Blob([pack.audio.bytes],{type:'audio/wav'})};
  const decoded=[];
  // Decode off the render thread and transfer ownership, not RGBA copies.
  let pixels=0,resident=0;
  const shared=new Map(),dimensions=[],frequencies=new Map();
  const need=new Set(required.map(r=>r.index));
  for(const item of pack.images){
    const n=fileSize(item);
    frequencies.set(n,(frequencies.get(n)||0)+1);
  }
  for(const item of pack.images){
    const {index}=item;
    if(!need.has(index)&&!write)continue;
    const bytes=await imageBytes(streamURL,item);
    if(inline&&item.source){item.bytes=bytes;delete item.source;}
    if(!need.has(index))continue;
    const size=mapDimensions(bytes);
    // Fingerprint only equal-length candidates. Keep the digest, not a
    // reference to every raw texture after its bitmap has been decoded.
    const key=frequencies.get(bytes.length)>1?await digest(bytes):null;
    const same=key&&shared.get(key);
    if(same){
      decoded.push({index,bitmap:same});
      dimensions.push([same.width,same.height]);continue;
    }
    if(size)checkMap(size[0],size[1],resident,limits);
    const blob=new Blob([bytes],{type:imageType(bytes)});
    let bitmap;
    try{bitmap=await createImageBitmap(blob,{premultiplyAlpha:'none',colorSpaceConversion:'none',imageOrientation:'none'});}
    catch{throw Error('贴图 '+(index+1)+' 解码失败'+(size?' ('+size.join(' × ')+')':'')+'，请检查源文件或可用内存。');}
    const {width,height}=bitmap;
    if(size&&(width!==size[0]||height!==size[1])&&(width!==size[1]||height!==size[0])){
      bitmap.close();throw Error('解码尺寸与原图不符，已停止导入，未缩小贴图。');
    }
    resident=checkMap(width,height,resident,limits);
    pixels+=width*height;
    if(key)shared.set(key,bitmap);
    dimensions.push([width,height]);decoded.push({index,bitmap});
  }
  if(write){
    const packet=motionChunks(pack);
    if(packet.size>MMD_LIMITS.inline){
      if(!canStream)throw Error('请使用桌面版打开大型贴图工程。');
      raw=packet;
    }else dataUrl=encodeMotion(pack);
  }
  return {model,clips,images:decoded,pixels,raw,textureStats:{dimensions,resident,limits},hidden:pack.hidden,missing:required.length-decoded.length,
    audio,selected,cameras,...(files.length&&{dataUrl})};
}

self.onmessage=async({data})=>{
  try{
    const result=await prepare(data);
    const movable=[...new Set(result.images.map(i=>i.bitmap))],m=result.model;
    for(const array of [...Object.values(m),...Object.values(m.sdef||{})])if(ArrayBuffer.isView(array))movable.push(array.buffer);
    for(const t of m.morphs)if(t.ids)movable.push(t.ids.buffer,t.values.buffer);
    if(result.raw)for(const c of result.raw.chunks)if(c instanceof Uint8Array)movable.push(c.buffer);
    self.postMessage(result,[...new Set(movable)]);
  }catch(e){
    self.postMessage({error:e instanceof RangeError?'PMX / VMD 文件损坏或未完整下载。':e.message||'解析动作素材失败。'});
  }
};
