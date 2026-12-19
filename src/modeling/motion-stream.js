// Only the desktop's registered, immutable session asset URL reaches this
// reader. Never fetch a path from a PMX or from the project JSON.
import {motionHeaderSize,motionIndex,checkWave,imageType} from '../core/motion-package.js';

async function range(url,offset,length,total){
  const end=offset+length-1;
  const response=await fetch(url,{headers:{Range:'bytes='+offset+'-'+end},cache:'no-store'});
  const value=response.headers.get('Content-Range')||'';
  const size=Number(value.slice(value.lastIndexOf('/')+1));
  if(response.status!==206||!Number.isSafeInteger(size)||size<=end||total!==undefined&&total!==size||
     value!=='bytes '+offset+'-'+end+'/'+size){
    await response.body?.cancel();
    throw Error('角色素材分段读取失败，请重新打开原工程。');
  }
  const bytes=new Uint8Array(await response.arrayBuffer());
  if(bytes.length!==length)throw Error('角色素材数据不完整。');
  return {bytes,size};
}
export async function streamedPack(url,{borrow=false,clip=-1}={}){
  const {bytes:first,size}=await range(url,0,8);
  const n=motionHeaderSize(first);
  if(n>=size)throw Error('动作素材索引损坏。');
  const head=new Uint8Array(n);
  head.set(first);head.set((await range(url,8,n-8,size)).bytes,8);
  const {files,hidden}=motionIndex(head,size);
  const pack={images:[],motions:[],audio:null,hidden};
  let action=0;
  for(const {kind,offset,length,index,name} of files){
    if(kind==='image'){
      if(!borrow)pack.images.push({index,source:{offset,length,size}});
      continue;
    }
    if(kind==='audio'&&borrow)continue;
    const i=kind==='vmd'?action++:0;
    if(kind==='vmd'&&borrow&&i!==clip)continue;
    const {bytes}=await range(url,offset,length,size);
    if(kind==='pmx')pack.pmx=bytes;
    else if(kind==='vmd')pack.motions[i]={name,bytes};
    else{checkWave(bytes);pack.audio={name,bytes};}
  }
  return pack;
}
export async function imageBytes(url,item){
  if(item.bytes)return item.bytes;
  const s=item.source;
  const bytes=s.blob?new Uint8Array(await s.blob.arrayBuffer()):(await range(url,s.offset,s.length,s.size)).bytes;
  if(!imageType(bytes)||bytes.length!==s.length)throw Error('贴图格式或长度无效。');
  s.prefix=bytes.slice(0,12);
  return bytes;
}
