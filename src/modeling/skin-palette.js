import {Skeleton,Matrix4} from 'three';

// SkeletonUtils clones a skeleton for each primitive, even when several
// primitives use the same glTF skin. Within ONE actor only, reuse a GPU
// palette if the actual ordered joint objects and every inverse bind
// matrix agree. No remapping by name, rest pose, count, or proximity.
export function sharePalettes(root){
  const unique=[];
  root.traverse(mesh=>{
    if(!mesh.isSkinnedMesh)return;
    const skeleton=mesh.skeleton;
    if(skeleton.update!==Skeleton.prototype.update)return;
    const {bones,boneInverses}=skeleton;
    if(!bones.length||bones.length!==boneInverses.length)return;
    const same=unique.find(other=>other===skeleton||other.bones.length===bones.length&&
      bones.every((bone,i)=>bone===other.bones[i]&&
        (boneInverses[i]===other.boneInverses[i]||boneInverses[i].equals(other.boneInverses[i]))));
    if(same)mesh.skeleton=same;
    else unique.push(skeleton);
  });
  return unique.length;
}

// One immutable pose can feed multiple WebGL render calls: the sun, the
// reflected eye and the main eye. The next temporal sample or edit always
// starts a fresh scope. Do not interfere with custom skeleton solvers.
const entries=new WeakMap(),solved=new WeakMap();
// PMX has already computed these matrices in double precision to sample
// its contact cage. Upload that very palette instead of multiplying again.
export function solvedPalette(skeleton,values){
  if(values)solved.set(skeleton,values);else solved.delete(skeleton);
}

// A glTF skin can be used by many cloth pieces, two eyes, sunlight
// and the conservative moving bounds. Share the f64 joint products for
// ONE propagated pose. The storage is reusable, its contents are not.
const storage=new WeakMap();
export function jointProducts(s,frame){
  if(!frame||s.update!==Skeleton.prototype.update&&s.update!==update)return;
  const ready=frame.get(s);
  if(ready)return ready;
  const {bones,boneInverses}=s;
  if(!bones.length||bones.length!==boneInverses.length||bones.length>4096)return;
  let packet=storage.get(s);
  if(!packet||packet.matrices.length!==bones.length){
    const data=new Float64Array(bones.length*16);
    const matrices=bones.map((_,i)=>{
      const m=new Matrix4();
      m.elements=data.subarray(i*16,i*16+16);
      return m;
    });
    packet={data,matrices};
    storage.set(s,packet);
  }
  for(let i=0;i<bones.length;i++){
    if(!bones[i]||!boneInverses[i])return;
    packet.matrices[i].multiplyMatrices(bones[i].matrixWorld,boneInverses[i]);
  }
  frame.set(s,packet);
  return packet;
}
export function solvedMatrices(skeleton){return solved.get(skeleton)||entries.get(skeleton)?.packet?.matrices;}

function update(){
  const state=entries.get(this);
  if(!state.busy){Skeleton.prototype.update.call(this);return;}
  if(state.done)return;
  const out=this.boneMatrices,ready=solved.get(this);
  if(state.packet)out.set(state.packet.data);
  else if(ready){
    for(let i=0;i<ready.length;i++){
      const e=ready[i].elements;
      for(let j=0;j<16;j++)out[16*i+j]=e[j];
    }
  }else{
    // Same column-major products and evaluation order as Matrix4.
    // Avoid repeated polymorphic Matrix4.toArray calls into Float32.
    const bones=this.bones,bind=this.boneInverses;
    for(let i=0;i<bones.length;i++){
      const world=bones[i]?.matrixWorld.elements,inverse=bind[i].elements;
      if(!world){out.set(inverse,16*i);continue;}
      for(let j=0;j<16;j+=4){
        const x=inverse[j],y=inverse[j+1],z=inverse[j+2],w=inverse[j+3],p=16*i+j;
        out[p]=world[0]*x+world[4]*y+world[8]*z+world[12]*w;
        out[p+1]=world[1]*x+world[5]*y+world[9]*z+world[13]*w;
        out[p+2]=world[2]*x+world[6]*y+world[10]*z+world[14]*w;
        out[p+3]=world[3]*x+world[7]*y+world[11]*z+world[15]*w;
      }
    }
  }
  if(this.boneTexture)this.boneTexture.needsUpdate=true;
  state.done=true;
}
export function posePalettes(parts,joints){
  const used=[];
  for(const part of parts.values())if(part.asset&&part.group.visible){
    part.group.traverseVisible(mesh=>{
      if(!mesh.isSkinnedMesh)return;
      const s=mesh.skeleton;
      if(s.update===Skeleton.prototype.update){
        entries.set(s,{busy:false,done:false});
        s.update=update;
      }
      const entry=s.update===update&&entries.get(s);
      if(!entry||entry.busy)return;
      entry.busy=true;entry.done=false;entry.packet=joints?.get(s);used.push(entry);
    });
  }
  return {count:used.length,end(){
    for(const entry of used){entry.busy=false;entry.packet=undefined;}
  }};
}
