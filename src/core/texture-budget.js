// Dimensions, compressed bytes and resident mip storage are three different
// limits. A diffuse map's size tells us nothing about the video export size.
const MiB=1024*1024;
export function textureLimits({maxSide=8192,systemBytes,availableBytes,deviceBytes,deviceFreeBytes}={}){
  const side=Number.isInteger(maxSide)&&maxSide>=2048?maxSide:8192;
  const system=systemBytes>0?systemBytes:4*1024*MiB;
  const pool=Math.min(system/6,availableBytes>0?availableBytes*.55:Infinity,
    deviceBytes>0?deviceBytes*.46:Infinity,deviceFreeBytes>0?deviceFreeBytes*.76:Infinity);
  return {side,bytes:Math.floor(Math.max(64*MiB,pool)),measured:!!deviceBytes};
}
export function residentBytes(width,height){
  let sum=0;
  for(;;){
    sum+=width*height*4;
    if(width===1&&height===1)return sum;
    width=Math.max(1,Math.floor(width/2));height=Math.max(1,Math.floor(height/2));
  }
}
export function checkMap(width,height,used,limits){
  if(![width,height].every(n=>Number.isSafeInteger(n)&&n>=1))throw Error('贴图尺寸无效。');
  if(Math.max(width,height)>limits.side)throw Error('贴图 '+width+' × '+height+' 超出当前显卡的单边上限 '+limits.side+'。原文件未改动。');
  const next=used+residentBytes(width,height);
  if(next>limits.bytes)throw Error('当前贴图和多级纹理至少需要 '+Math.ceil(next/MiB)+' MiB，本次可用预算为 '+
    Math.floor(limits.bytes/MiB)+' MiB。请释放显存后重试。原图未缩小。');
  return next;
}

// Inspect common headers before allocating a decoded bitmap. The browser
// decoder is authoritative; formats with unknown dimensions are rechecked.
export function mapDimensions(bytes){
  if(!bytes||bytes.length<26)return null;
  const d=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const u16=i=>d.getUint16(i,true);
  if(d.getUint32(0)===0x89504e47&&d.getUint32(12)===0x49484452)return [d.getUint32(16),d.getUint32(20)];
  if(d.getUint16(0)===0x424d&&d.getUint32(14,true)>=40)return [d.getInt32(18,true),Math.abs(d.getInt32(22,true))];
  if(bytes.length>=30&&d.getUint32(0)===0x52494646&&d.getUint32(8)===0x57454250){
    const tag=d.getUint32(12);
    if(tag===0x56503858)return [1+u16(24)+bytes[26]*65536,1+u16(27)+bytes[29]*65536];
    if(tag===0x5650384c)return [(u16(21)&16383)+1,((d.getUint32(21,true)>>>14)&16383)+1];
    if(tag===0x56503820)return [u16(26)&16383,u16(28)&16383];
  }
  if(d.getUint16(0)===0xffd8){
    let i=2;
    while(i+9<bytes.length&&bytes[i]===255){
      while(i<bytes.length&&bytes[i]===255)i++;
      if(i+8>=bytes.length)break;
      const id=bytes[i++];
      if(id===0xda||id===0xd9)break;
      if(id>=0xc0&&id<=0xcf&&![0xc4,0xc8,0xcc].includes(id))return [d.getUint16(i+5),d.getUint16(i+3)];
      const n=d.getUint16(i);if(n<2)break;
      i+=n;
    }
  }
  return null;
}
