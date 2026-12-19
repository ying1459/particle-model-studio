// Pack topology once. All offsets are internal: no file offsets or
// user-provided pointers cross the WebAssembly boundary.
import {contactPages,spans} from './deform-upload.js';

let program;
export function registerCage(data){
  if(!data||typeof WebAssembly==='undefined'){program=null;return;}
  try{
    const bytes=typeof data==='string'?Uint8Array.from(atob(data.slice(data.indexOf(',')+1)),v=>v.charCodeAt(0)):data;
    program=new WebAssembly.Module(bytes);
  }catch{program=null;} // Same CPU equations on hosts without WebAssembly.
}

export function poseMemory(bytes){
  if(!program||bytes>256*1024*1024)return;
  try{
    const wasm=new WebAssembly.Instance(program).exports;
    wasm.memory.grow(Math.ceil(bytes/65536)-1);
    return wasm;
  }catch{return;}
}

export function cageKernel(nodes,pairs,items,ids,factors,out,graph,plan){
  if(!program||!graph||!nodes.length)return;
  const {index,mass,owners,first,second,span,offsets,neighbors}=graph;
  const n=first.length;
  let bytes=65536;
  const reserve=size=>{
    const start=bytes;
    bytes+=Math.ceil(size/16)*16;
    return start;
  };
  const field=reserve(nodes.length*48),strings=reserve(pairs.length*24);
  // A point packs its current XYZ and graph data into one cache line
  // pair. Index -1 reads the zero point immediately before the array.
  const slots=reserve(index.length*36),points=reserve((index.length+1)*32)+32,edges=reserve(n*16);
  const links=reserve(neighbors.length*4),copies=reserve((items.length-index.length)*8);
  const wave=reserve(n*4),next=reserve(n*4),result=reserve(out.byteLength),box=reserve(12);
  const count=plan?.segments?.length+2;
  const packed=count>0&&plan.bindGap&&plan.seam;
  const rule=packed?reserve(nodes.length*88):0,caps=packed?reserve(32+count*160):0;
  const wasm=poseMemory(bytes);
  if(!wasm)return;
  const buf=wasm.memory.buffer,u=new Uint32Array(buf),f=new Float32Array(buf),d=new Float64Array(buf);
  for(let k=0;k<pairs.length;k++){
    const e=pairs[k],i=strings/4+k*6;
    u[i]=e.a.idx*48;u[i+1]=e.b.idx*48;d[i/2+1]=e.dist;
  }
  if(packed)for(let k=0,j=rule/8;k<nodes.length;k++,j+=11){
    // These rest-space rules do not change with a pose. Pack the
    // normalized response with the same operations as Vector3.length().
    const i=nodes[k].i,b=i*4,s=plan.seam,a=plan.response;
    const x=a[b],y=a[b+1],z=a[b+2],w=Math.sqrt(x*x+y*y+z*z),inv=1/w;
    d[j]=a[b+3];d[j+1]=w;d[j+2]=x*inv;d[j+3]=y*inv;d[j+4]=z*inv;
    d[j+5]=s[b+3];d[j+6]=s[b];d[j+7]=s[b+1];d[j+8]=s[b+2];d[j+9]=plan.bindGap[i];
  }
  let si=slots/4,ci=copies/4;
  for(let k=0;k<items.length;k++){
    const id=items[k],at=id*3,j=index[owners[id]];
    if(at!==j){u[ci++]=at*4;u[ci++]=j*4;continue;}
    u[si++]=owners[id]*32;
    for(let i=0;i<4;i++)u[si++]=ids[k*4+i]*48;
    for(let i=0;i<4;i++)f[si++]=factors[k*4+i];
  }
  for(let i=0,k=points/4;i<index.length;i++,k+=8){
    f[k+3]=mass[i];u[k+4]=offsets[i]*4;u[k+5]=offsets[i+1]*4;u[k+7]=index[i]*4;
  }
  for(let i=0,k=edges/4;i<n;i++,k+=4){
    u[k]=first[i]*32;u[k+1]=second[i]*32;f[k+2]=span[i];
  }
  for(let i=0;i<neighbors.length;i++)u[links/4+i]=neighbors[i]*16;
  const src=new Float32Array(buf,result,out.length);
  // Only the known contact set can ever be non-zero. Publish the same
  // ranges to the JS mirror used for picking and the GPU attribute.
  const ranges=spans(contactPages(out.length/3,items),out.length/3);
  const segments=ranges.map(({start,count})=>({start,values:src.subarray(start,start+count)}));
  let stamp=0;
  function storeNodes(includeRest){
    for(let k=0,j=field/8;k<nodes.length;k++,j+=6){
      const {p,delta}=nodes[k];
      d[j]=delta.x;d[j+1]=delta.y;d[j+2]=delta.z;
      if(includeRest){d[j+3]=p.x;d[j+4]=p.y;d[j+5]=p.z;}
    }
  }
  function relax(first,limit){
    storeNodes(!first);
    wasm.relax(field,strings,strings+pairs.length*24,first,limit);
    for(let k=0,j=field/8;k<nodes.length;k++,j+=6)nodes[k].delta.set(d[j],d[j+1],d[j+2]);
  }
  function project(volume,read){
    if(!packed||volume.plan!==plan||!wasm.project)return false;
    const data=volume.capsules?.();
    if(!data||data.start.length!==count)return false;
    const {start,end,basis,axes,spanSq,bounds}=data;
    basis.toArray(d,caps/8);
    for(let s=0,i=caps/8+4;s<count;s++,i+=20){
      start[s].toArray(d,i);axes[s].toArray(d,i+4);d[i+7]=spanSq[s];d[i+8]=end[s].w;
      for(let j=0;j<6;j++)d[i+9+j]=bounds[6*s+j];
      if(s>=2&&s<2+plan.firstLeg)volume.rotation(plan.segments[s-2].from).toArray(d,i+15);
    }
    for(let k=0,j=field/8;k<nodes.length;k++,j+=6){
      const {i,p}=nodes[k];read(i,p);
      d[j+3]=p.x;d[j+4]=p.y;d[j+5]=p.z;
    }
    const endField=field+nodes.length*48,endEdges=strings+pairs.length*24;
    wasm.project(field,endField,rule,caps,count,2+plan.firstLeg,plan.height,false);
    wasm.relax(field,strings,endEdges,0,2);
    wasm.project(field,endField,rule,caps,count,2+plan.firstLeg,plan.height,true);
    wasm.relax(field,strings,endEdges,2,3);
    for(let k=0,j=field/8;k<nodes.length;k++,j+=6)nodes[k].delta.set(d[j],d[j+1],d[j+2]);
    return true;
  }
  function finish(changed){
    if(changed)storeNodes(false);
    wasm.interpolate(field,slots,si*4,points);
    if(stamp>0xffffffe0){
      for(let i=0;i<n;i++)u[edges/4+4*i+3]=0;
      for(let i=0;i<index.length;i++)u[points/4+8*i+6]=0;
      stamp=0;
    }
    wasm.constrain(result,points,edges,edges+n*16,links,wave,next,stamp,copies,ci*4,points+index.length*32,box);
    stamp+=14;
    if(segments.length)for(const {start,values} of segments)out.set(values,start);
    else out.set(src);
  }
  return {relax,finish,project,bytes,ranges,bounds:new Float32Array(buf,box,3)};
}
