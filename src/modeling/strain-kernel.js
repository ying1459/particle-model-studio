import {Matrix4,Vector3} from 'three';
import {poseMemory} from './cage-kernel.js';
import {vertexPage} from './deform-upload.js';
import {jointProducts} from './skin-palette.js';

// Mesh-local strand corrections. Only host-generated offsets enter the
// kernel; the stride of a vertex comes from the real number of sets.
// Never collapse skin weights onto a four-joint palette.
export function strainKernel(topology,mesh){
  const {geometry:g,skeleton}=mesh;
  const {vertices,from,to,seams,offsets,adjacent,base,ids,lengths,height}=topology;
  const sets=[[g.attributes.skinIndex,g.attributes.skinWeight]];
  for(let k=1;g.attributes['weights_'+k];k++)sets.push([g.attributes['joints_'+k],g.attributes['weights_'+k]]);
  const n=vertices.length,edgeCount=from.length;
  if(!n||!edgeCount||!seams.length)return;
  let bytes=65536;
  const block=size=>{
    const start=bytes;bytes+=Math.ceil(size/16)*16;return start;
  };
  const nodes=block(64*n),palette=block(128*skeleton.bones.length),inverse=block(128);
  const influences=block(16*4*sets.length*n),edges=block(edgeCount*16),seen=block(edgeCount);
  const cuts=block(offsets.byteLength),links=block(adjacent.byteLength),seed=block(seams.byteLength);
  const wave=block(4*edgeCount),next=block(4*edgeCount),index=block(ids.byteLength);
  const active=block(4*n),result=block(12*ids.length),stats=block(24);
  const pages=Math.ceil(ids.length/vertexPage),marks=block(pages);
  const wasm=poseMemory(bytes);
  if(!wasm?.strain)return;
  const buf=wasm.memory.buffer,u=new Uint32Array(buf),d=new Float64Array(buf);
  const bind=mesh.bindMatrix.clone(),p=new Vector3(),m=new Matrix4();
  const used=new Set();
  let write=influences;
  for(let k=0;k<n;k++){
    const i=vertices[k],node=nodes+k*64;
    p.fromArray(base,i*3).applyMatrix4(bind);
    d[node/8]=p.x;d[node/8+1]=p.y;d[node/8+2]=p.z;
    u[node/4+6]=write;
    for(const [joints,weights] of sets)for(let j=0;j<4;j++){
      const w=weights.getComponent(i,j);
      if(w===0)continue;
      const bone=joints.getComponent(i,j);
      if(!Number.isInteger(bone)||!skeleton.bones[bone]||!skeleton.boneInverses[bone])return;
      used.add(bone);u[write/4]=palette+bone*128;d[write/8+1]=w;write+=16;
    }
    u[node/4+7]=write;
  }
  for(let k=0;k<edgeCount;k++){
    const j=edges+k*16;
    u[j/4]=from[k];u[j/4+1]=to[k];d[j/8+1]=lengths[k]*1.3+.0008*height;
  }
  for(let i=0;i<offsets.length;i++)u[cuts/4+i]=links+offsets[i]*4;
  u.set(adjacent,links/4);u.set(seams,seed/4);
  for(let k=0;k<ids.length;k++){
    const head=(nodes+ids[k]*64+60)/4;
    u[index/4+k]=u[head];u[head]=index+k*4;
  }
  const required=[...used],delta=new Float32Array(buf,result,ids.length*3);
  function solve(frame){
    for(let i=0;i<16;i++)d[inverse/8+i]=mesh.bindMatrixInverse.elements[i];
    const shared=jointProducts(skeleton,frame);
    if(shared)d.set(shared.data,palette/8);
    else for(let k=0;k<required.length;k++){
      const bone=required[k];
      m.multiplyMatrices(skeleton.bones[bone].matrixWorld,skeleton.boneInverses[bone]);
      const offset=palette/8+16*bone;
      for(let j=0;j<16;j++)d[offset+j]=m.elements[j];
    }
    wasm.strain(nodes,n,inverse,edges,edgeCount,cuts,seed,seams.length,seen,wave,next,index,active,
      result,height,stats,marks);
    return delta;
  }
  return {solve,delta,dirty:new Uint8Array(buf,marks,pages),bounds:new Float32Array(buf,stats+8,3),stats:()=>({vertices:u[stats/4],edges:u[stats/4+1],seams:seams.length})};
}
