// Lossless RGB predictor for short in-memory previews. Rows keep the
// original WebGL order. Each 8-pixel block has its own widths, so a hard
// edge does not set the precision of a whole scanline. No quantisation.
const zig=d=>((d<<24>>24)<<1)^(d<<24>>31);
const unzig=u=>(u>>>1)^-(u&1);

function pack(view,at,bits,a){
  const lo=a[0]|a[1]<<bits|a[2]<<(bits*2)|a[3]<<(bits*3);
  const hi=a[4]|a[5]<<bits|a[6]<<(bits*2)|a[7]<<(bits*3);
  view.setUint32(at,bits===8?lo:lo|hi<<(bits*4),true);
  if(bits>4)view.setUint32(at+4,hi>>>(32-4*bits),true);
  return at+bits;
}
function unpack(view,at,bits,a){
  const lo=view.getUint32(at,true),mid=bits*4,mask=(1<<bits)-1;
  const hi=bits===8?view.getUint32(at+4,true):bits<=4?lo>>>mid:
    (lo>>>mid)|(view.getUint32(at+4,true)<<(32-mid));
  a[0]=lo&mask;a[1]=(lo>>>bits)&mask;a[2]=(lo>>>(bits*2))&mask;a[3]=(lo>>>(bits*3))&mask;
  a[4]=hi&mask;a[5]=(hi>>>bits)&mask;a[6]=(hi>>>(bits*2))&mask;a[7]=(hi>>>(bits*3))&mask;
  return at+bits;
}

// An optional immutable frame per decoder lane lets stationary shots
// reuse exact pixels. No delta chains: reverse playback, random access and
// editing the very first key still require only one independent packet.
function prefersReference(rgba,base){
  if(!base||base.length!==rgba.length||rgba.length<32)return false;
  let spatial=0,temporal=0;
  const step=32*Math.max(1,Math.floor(rgba.length/32768));
  for(let i=0;i<=rgba.length-32;i+=step){
    let a=0,b=0;
    for(let k=i+4;k<i+32;k+=4){
      a|=zig(rgba[k+1]-rgba[k-3]);
      b|=zig(rgba[k+1]-base[k+1]);
    }
    spatial+=32-Math.clz32(a);temporal+=32-Math.clz32(b);
  }
  return temporal<=spatial;
}

export function packPixels(rgba,base){
  const length=rgba.length;
  if(!length||length%4)throw Error('预览像素尺寸无效。');
  const output=new Uint8Array(Math.ceil(length/32)*26+12);
  const view=new DataView(output.buffer);
  const red=new Uint8Array(8),green=new Uint8Array(8),blue=new Uint8Array(8);
  const delta=prefersReference(rgba,base);
  let r=0,g=0,b=0,at=0,run=0;
  // 0xff is not a possible pair of bit widths (each is in 0..8).
  if(delta)output[at++]=255;
  const end=length-length%32;
  for(let i=0;i<end;){
    let R=0,G=0,B=0;
    for(let j=0;j<8;j++,i+=4){
      if(rgba[i+3]!==255)return rgba;
      if(delta){g=base[i+1];r=base[i]-g;b=base[i+2]-g;}
      const y=rgba[i+1],x=rgba[i]-y,z=rgba[i+2]-y;
      R|=red[j]=zig(x-r);G|=green[j]=zig(y-g);B|=blue[j]=zig(z-b);
      r=x;g=y;b=z;
    }
    if(delta&&!(R|G|B)){
      if(run&&output[run]<255)output[run]++;
      else{run=at;output[at++]=144;}
      continue;
    }
    run=0;
    const a=32-Math.clz32(R),c=32-Math.clz32(G),d=32-Math.clz32(B);
    output[at++]=a|(c<<4);output[at++]=d;
    at=pack(view,at,a,red);
    at=pack(view,at,c,green);
    at=pack(view,at,d,blue);
  }
  for(let i=end;i<length;i++)output[at++]=rgba[i];
  // Leave four pad bytes for an unaligned read of the last short block.
  if(at+4>=length)return rgba;
  return output.buffer.transferToFixedLength?new Uint8Array(output.buffer.transferToFixedLength(at+4)):output.slice(0,at+4);
}

export function unpackPixels(packet,rgba,base){
  const length=rgba.length;
  if(packet.length===length){rgba.set(packet);return rgba;}
  const view=new DataView(packet.buffer,packet.byteOffset,packet.byteLength);
  const red=new Uint8Array(8),green=new Uint8Array(8),blue=new Uint8Array(8);
  const delta=packet[0]===255;
  let at=delta?1:0,r=0,g=0,b=0;
  if(delta){
    if(base?.length!==length)throw Error('缺少试播参考帧。');
    rgba.set(base);
  }
  const end=length-length%32;
  for(let i=0;i<end;){
    const h=packet[at++];
    if(delta&&h>=144){
      const next=i+(h-143)*32;
      if(next>end)throw Error('试播像素范围错误。');
      // Even if the reference has an alpha channel, these are opaque.
      for(let j=i+3;j<next;j+=4)rgba[j]=255;
      i=next;continue;
    }
    const d=packet[at++];
    at=unpack(view,at,h&15,red);
    at=unpack(view,at,h>>>4,green);
    at=unpack(view,at,d,blue);
    if(delta){
      for(let j=0;j<8;j++,i+=4){
        const dy=unzig(green[j]);
        rgba[i]+=dy+unzig(red[j]);rgba[i+1]+=dy;rgba[i+2]+=dy+unzig(blue[j]);rgba[i+3]=255;
      }
    }else{
      for(let j=0;j<8;j++,i+=4){
        r+=unzig(red[j]);g+=unzig(green[j]);b+=unzig(blue[j]);
        rgba[i]=r+g;rgba[i+1]=g;rgba[i+2]=b+g;rgba[i+3]=255;
      }
    }
  }
  for(let i=end;i<length;i++)rgba[i]=packet[at++];
  if(at+4!==packet.length)throw Error('预览数据不完整。');
  return rgba;
}

// A lane holds one replaceable scratch image. The owner keeps the compressed
// anchors, so neither scrubbing nor revising a key creates unbounded history.
export function frameLane(){
  let reference=null,current=-1;
  return ({id,frame,packet,predict,group,anchor})=>{
    const pixels=new Uint8Array(frame);
    if(predict&&group!==current){
      current=group;
      reference??=new Uint8Array(pixels.length);
      if(anchor)unpackPixels(new Uint8Array(anchor),reference);
      else{
        if(packet)throw Error('试播参考帧尚未就绪。');
        reference.set(pixels);
        const packed=packPixels(pixels);
        const data=packed.buffer===frame?frame.slice(0):packed.buffer;
        return {id,frame,packet:new ArrayBuffer(0),anchor:data,group};
      }
    }
    if(packet){
      if(!packet.byteLength&&reference)pixels.set(reference);
      else unpackPixels(new Uint8Array(packet),pixels,reference);
      return {id,frame,packet};
    }
    const bytes=packPixels(pixels,reference).buffer;
    return frame===bytes?{id,packet:frame}:{id,frame,packet:bytes};
  };
}
