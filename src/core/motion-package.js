import { MMD_LIMITS,readPmx } from './mmd-format.js';

// One self-contained entry in the existing asset table. No paths, scripts,
// remote URLs, thumbnail files or sampled animation caches enter a project.
export const MOTION_TYPE='data:application/x-pms-motion;base64,';
export const streamedMotion=value=>typeof value==='string'&&/^pms-motion:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value);
export const isMotionData=value=>typeof value==='string'&&(value.startsWith(MOTION_TYPE)||streamedMotion(value));
export const isMotionFile=name=>/\.(pmx|vmd)$/i.test(name);
const check=(ok,msg='内嵌动作素材损坏。')=>{if(!ok)throw Error(msg);};
const baseName=s=>String(s||'').split(/[\\/]/).at(-1).replace(/[\u0000-\u001f]/g,'').slice(0,120);
const toBytes=b=>b instanceof Uint8Array?b:new Uint8Array(b);
export function imagePath(file){
  if(typeof file!=='string'||file.length>512||/[:?*#"<>\u0000-\u001f|]/.test(file))return '';
  const parts=file.replace(/\\/g,'/').replace(/^(\.\/)+/,'').split('/');
  if(parts.some(x=>!x||x.trim()!==x||x.endsWith('.')||/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(x)))return '';
  const name=parts.join('/');
  return /\.(png|jpe?g|bmp|webp)$/i.test(name)?name:'';
}
export function imageType(input){
  const b=toBytes(input);
  if(b.length<12||b.length>MMD_LIMITS.image)return '';
  if(b[0]===137&&b[1]===80&&b[2]===78&&b[3]===71)return 'image/png';
  if(b[0]===255&&b[1]===216&&b[2]===255)return 'image/jpeg';
  if(b[0]===66&&b[1]===77)return 'image/bmp';
  if(b[0]===82&&b[1]===73&&b[2]===70&&b[3]===70&&b[8]===87&&b[9]===69&&b[10]===66&&b[11]===80)return 'image/webp';
  return '';
}
export function checkWave(input){
  const b=toBytes(input);
  const text=new TextDecoder().decode(b.subarray(0,12));
  check(b.byteLength>=44&&b.byteLength<=MMD_LIMITS.audio&&text.startsWith('RIFF')&&text.endsWith('WAVE'),'请选择 48 MiB 内的 WAV 音频。');
}
export function textureFiles(data,hidden=[]){
  const skip=new Set(hidden);
  const maps=new Set(data.materials.filter((m,i)=>m.diffuse[3]>0&&m.count&&!skip.has(i)).map(m=>m.map));
  return data.textures.flatMap((name,index)=>{
    const path=imagePath(name);
    return maps.has(index)&&path?[{index,path}]:[];
  });
}
function validateHidden(hidden){
  check(Array.isArray(hidden)&&hidden.length<=2048&&hidden.every(i=>Number.isInteger(i)&&i>=0&&i<2048),'PMX 材质过滤索引无效。');
  return [...new Set(hidden)];
}
export function encode(bytes){
  if(bytes.toBase64)return bytes.toBase64();
  if(typeof Buffer!=='undefined')return Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength).toString('base64');
  const result=[];
  for(let i=0;i<bytes.length;i+=24576)result.push(btoa(String.fromCharCode(...bytes.subarray(i,i+24576))));
  return result.join('');
}
export function decode64(text){
  if(Uint8Array.fromBase64)return Uint8Array.fromBase64(text);
  if(typeof Buffer!=='undefined')return new Uint8Array(Buffer.from(text,'base64'));
  const out=new Uint8Array(Math.ceil(text.length*.75));
  let n=0;
  for(let i=0;i<text.length;i+=65536){
    const raw=atob(text.slice(i,i+65536));
    for(let j=0;j<raw.length;j++)out[n++]=raw.charCodeAt(j);
  }
  return out.subarray(0,n);
}
export function motionChunks({pmx,images=[],motions=[],audio=null,hidden=[]}){
  let total=0;
  const chunks=[],files=[];
  function add(kind,input,attrs={}){
    const data=kind==='image'&&input?.prefix?input:toBytes(input);
    check(Number.isSafeInteger(data.length)&&data.length>0&&data.length<=MMD_LIMITS[kind],kind+' 文件过大或为空。');
    total+=data.length;
    chunks.push(data);files.push({kind,size:data.length,...attrs});
  }
  check(images.length<=256&&motions.length<=32,'单个角色最多嵌入 256 张贴图和 32 段动作。');
  add('pmx',pmx);
  for(const {index,bytes,source} of images){
    check(Number.isInteger(index)&&index>=0&&index<4096&&imageType(source?.prefix||bytes),'角色贴图格式无效。');
    add('image',source||bytes,{index});
  }
  for(const {name,bytes} of motions)add('vmd',bytes,{name:baseName(name)});
  if(audio){checkWave(audio.bytes);add('audio',audio.bytes,{name:baseName(audio.name)});}
  const meta=new TextEncoder().encode(JSON.stringify({version:1,files,hidden:validateHidden(hidden)}));
  check(meta.length<=65536&&meta.length+8+total<=MMD_LIMITS.package,'动作素材超出存储预算。');
  const data=new Uint8Array(meta.length+8);
  data.set([80,77,83,77]);
  new DataView(data.buffer).setUint32(4,meta.length,true);
  data.set(meta,8);
  return {chunks:[data,...chunks],size:data.length+total};
}
export function joinMotion({chunks,size}){
  check(chunks.every(c=>c instanceof Uint8Array),'分段素材请流式写入。');
  const data=new Uint8Array(size);
  let start=0;
  for(const chunk of chunks){data.set(chunk,start);start+=chunk.length;}
  return data;
}
export function encodeMotion(input){
  const packet=motionChunks(input);
  check(packet.size<=MMD_LIMITS.inline,'大型动作素材请使用桌面版分块保存。');
  return MOTION_TYPE+encode(joinMotion(packet));
}

export function decodeMotion(dataUrl){
  check(typeof dataUrl==='string'&&dataUrl.startsWith(MOTION_TYPE)&&dataUrl.length<130_000_000);
  return motionBytes(decode64(dataUrl.slice(MOTION_TYPE.length)));
}

// Header validation is identical for inline projects, staged desktop files
// and borrowing a clip. Size fields must exhaust the registered file.
export function motionHeaderSize(data){
  check(data.length>=8&&String.fromCharCode(...data.subarray(0,4))==='PMSM');
  const n=new DataView(data.buffer,data.byteOffset,8).getUint32(4,true);
  check(n>0&&n<=65536);
  return 8+n;
}
export function motionIndex(data,total){
  let start=motionHeaderSize(data);
  check(Number.isSafeInteger(total)&&total>start&&total<=MMD_LIMITS.package&&data.length>=start);
  const {version,files,hidden}=JSON.parse(new TextDecoder().decode(data.subarray(8,start)));
  check(version===1&&Array.isArray(files)&&files.length<=290);
  const result={files:[],hidden:validateHidden(hidden)};
  const seen=new Set();
  let pmx=0,clips=0,audio=0;
  for(const {kind,size,index,name} of files){
    check(Number.isInteger(size)&&size>0&&size<=MMD_LIMITS[kind]&&size<=total-start);
    if(kind==='pmx')check(++pmx===1);
    else if(kind==='image'){
      check(seen.size<256&&Number.isInteger(index)&&index>=0&&index<4096&&!seen.has(index));
      seen.add(index);
    }else if(kind==='vmd')check(++clips<=32);
    else if(kind==='audio')check(++audio===1);
    else check(false);
    result.files.push({kind,offset:start,length:size,index,name:baseName(name)});
    start+=size;
  }
  check(start===total&&pmx===1);
  return result;
}
export function motionBytes(data){
  const {hidden,files}=motionIndex(data,data.length);
  const pack={images:[],motions:[],audio:null,hidden};
  for(const {kind,offset,length,index,name} of files){
    const bytes=data.subarray(offset,offset+length);
    if(kind==='pmx')pack.pmx=bytes;
    else if(kind==='image'){check(imageType(bytes));pack.images.push({index,bytes});}
    else if(kind==='vmd')pack.motions.push({name,bytes});
    else{checkWave(bytes);pack.audio={name,bytes};}
  }
  return pack;
}

export function motionSettings(height,duration){
  // A moving character needs space for footwork toward the camera,
  // not the tight bounding box of a stationary bind pose.
  const aim=height*.53;
  const camera={time:0,position:[0,aim,height*2.88],target:[0,aim,0],fov:29};
  return {view:'shot',seconds:0,fps:60,duration:Math.min(120,Math.max(.25,duration||12)),
    camera:{keys:[camera]},orbit:{position:camera.position.slice(),target:camera.target.slice()}};
}

export function modelMaterials(bytes,hidden=[]){
  const pmx=readPmx(bytes,{materialsOnly:true});
  return textureFiles(pmx,validateHidden(hidden));
}
