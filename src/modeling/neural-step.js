// Port of the single-mesh NeDO learned optimizer, Zhou et al., Apache 2.0.
// Changes: browser/CPU inference with flat transposed FP32 weights, SIMD dense
// layers and explicit JS graph gathers. This is not the upstream CUDA simulator.
import layout from './neural/layout.js';
import { FORM_LIMITS } from '../core/form-tools.js';

const width=96,max=FORM_LIMITS.neuralPoints;
let sources,compute;
export function registerNeural(wasm,weights) {
  sources={wasm,weights};compute=undefined;
}
function bytes(value) {
  if(typeof value!=='string')return new Uint8Array(value);
  if(!value.startsWith('data:'))throw Error('缺少本地网络权重。');
  const data=atob(value.slice(value.indexOf(',')+1)),result=new Uint8Array(data.length);
  for(let i=0;i<data.length;i++)result[i]=data.charCodeAt(i);
  return result;
}
function network(){
  if(!sources)throw Error('请载入内置 NeDO 模块。');
  const wasm=bytes(sources.wasm),weights=bytes(sources.weights);
  if(weights.length!==layout.bytes)throw Error('NeDO 数据长度不匹配。');
  if(!WebAssembly.validate(wasm))throw Error('此设备未启用 WebAssembly SIMD，请使用 XPBD。');
  const {linear,memory}=new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports;
  const base=65536;
  new Uint8Array(memory.buffer,base,weights.length).set(weights);
  let next=base+Math.ceil(layout.bytes/16)*16;
  const reserve=size=>{const out=new Float32Array(memory.buffer,next,size);next+=size*4;return out;};
  const features=reserve(max*9),x=reserve(max*width),a=reserve(max*width),b=reserve(max*width),
    wide=reserve(max*width*4),dir=reserve(max*3),pool=reserve(width),scales=reserve(3);
  const tensor=key=>new Float32Array(memory.buffer,base+layout[key][0],layout[key][1]);
  const dense=(key,input,out,n)=>{
    const [offset,ins,outs]=layout[key+'.weight'];
    linear(input.byteOffset,base+offset,base+layout[key+'.bias'][0],out.byteOffset,n,ins,outs);
  };
  function norm(key,input,out,n){
    const w=tensor(key+'.weight'),c=tensor(key+'.bias');
    for(let i=0;i<n*width;i+=width){
      let mean=0,sum=0;
      for(let j=0;j<width;j++)mean+=input[i+j];
      mean/=width;
      for(let j=0;j<width;j++)sum+=(input[i+j]-mean)**2;
      const factor=1/Math.sqrt(sum/width+.00001);
      for(let j=0;j<width;j++)out[i+j]=w[j]*(input[i+j]-mean)*factor+c[j];
    }
  }
  function swish(arr,n){
    for(let j=0;j<n;j++)arr[j]/=1+Math.exp(-arr[j]);
  }
  function gelu(arr,n){
    // erf polynomial. Avoid a different activation (e.g. replacing GELU with SiLU).
    for(let j=0;j<n;j++){
      const value=arr[j],u=Math.abs(value)*Math.SQRT1_2;
      const t=1/(1+.3275911*u);
      const tail=t*(.254829592+t*(-.284496736+t*(1.421413741+t*(-1.453152027+t*1.061405429))))*Math.exp(-u*u);
      arr[j]=.5*value*(value<0?tail:2-tail);
    }
  }
  function evaluate(adjacency,n){
    const len=n*width;
    dense('input_encoder.0',features,a,n);swish(a,len);
    dense('input_encoder.2',a,x,n);
    norm('blocks.0.norm1',x,a,n);
    b.fill(0,0,len);
    for(let i=0;i<n;i++){
      const list=adjacency[i];
      for(const neighbor of list)for(let j=0;j<width;j++)b[i*width+j]+=a[neighbor*width+j];
      if(list.length)for(let j=0;j<width;j++)b[i*width+j]/=list.length;
    }
    dense('blocks.0.projection',b,a,n);
    for(let i=0;i<len;i++)x[i]+=a[i];
    norm('blocks.0.norm2',x,a,n);
    dense('blocks.0.mlp.0',a,wide,n);gelu(wide,4*len);
    dense('blocks.0.mlp.2',wide,a,n);
    for(let i=0;i<len;i++)x[i]+=a[i];
    norm('output_norm',x,a,n);
    dense('direction_head.0',a,b,n);swish(b,len);
    dense('direction_head.2',b,dir,n);
    for(let j=0;j<width;j++){
      let sum=0;
      for(let i=0;i<len;i+=width)sum+=a[i+j];
      pool[j]=sum/n;
    }
    dense('scale_head.0',pool,b,1);swish(b,width);
    dense('scale_head.2',b,scales,1);
  }
  return {features,dir,scales,evaluate};
}

export function neuralHistory(count){
  return {gradient:new Float32Array(count*3),last:new Float32Array(count*3),
    log:new Float32Array(3).fill(Math.log(.0001))};
}
export function predictNeural(gradient,invMass,adjacency,state,out){
  const n=invMass.length;
  if(n>max||n<1||gradient.length!==3*n||out.length!==n*3||adjacency.length!==n)
    throw Error('NeDO 网格数据不符。');
  compute??=network();
  const {features,dir,scales,evaluate}=compute;
  let sum=0,free=0;
  for(let i=0;i<n;i++)if(invMass[i]){
    for(let j=i*3;j<i*3+3;j++)sum+=gradient[j]*gradient[j];
    free++;
  }
  const rms=Math.max(1.17549435e-38,Math.sqrt(sum/Math.max(free*3,1)));
  const scale=state.log.map(Math.exp);
  const clip=v=>10*Math.tanh(v*.1);
  for(let i=0;i<n;i++)for(let j=0;j<3;j++){
    const k=i*3+j,m=i*9+j;
    const value=invMass[i]?gradient[k]:0;
    features[m]=clip(value/rms);
    features[m+3]=invMass[i]?clip(state.gradient[k]/rms):0;
    features[m+6]=invMass[i]?clip(state.last[k]/scale[j]):0;
    state.gradient[k]=value;
  }
  evaluate(adjacency,n);
  for(let j=0;j<3;j++){
    state.log[j]=Math.max(-20,state.log[j]+2*Math.tanh(scales[j]/2)-1);
    scale[j]=Math.exp(state.log[j]);
  }
  for(let k=0;k<3*n;k++)out[k]=scale[k%3]*Math.tanh(dir[k]);
  return out;
}
