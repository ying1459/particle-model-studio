import * as T from 'three';
import {waterCamera} from './lake-radiance.js';
import {sweepBounds,sweptIndices,shadowReceivers} from './cover-window.js';
import {hillHorizon} from './lake-window.js';

// Every packet contains the ORIGINAL instances intersecting its column,
// including their whole wind envelope and a derivative guard. A plant can
// be in more than one list. No density/distance threshold or prefix LOD.
export function windRange(e,m,l,box){
  let lo=1,hi=-1;
  const {min,max}=box;
  for(let corner=0;corner<8;corner++){
    const x=corner&1?min.x:max.x,y=corner&2?min.y:max.y,z=corner&4?min.z:max.z;
    const a=m[l]*x+m[l+4]*y+m[l+8]*z+m[l+12];
    const b=m[l+1]*x+m[l+5]*y+m[l+9]*z+m[l+13];
    const c=m[l+2]*x+m[l+6]*y+m[l+10]*z+m[l+14];
    const w=e[3]*a+e[7]*b+e[11]*c+e[15];
    if(!(w>0))return [-1,1];
    const u=(e[0]*a+e[4]*b+e[8]*c+e[12])/w;
    lo=Math.min(lo,u);hi=Math.max(hi,u);
  }
  return [lo,hi];
}

function batch({src,parts,size}){
  const mesh=new T.InstancedMesh(src.geometry,src.material,size);
  const tint=src.instanceColor?new T.InstancedBufferAttribute(new Float32Array(size*3),3):null;
  mesh.instanceColor=tint;
  let k=0;
  for(const [source,ids] of parts){
    const m=source.instanceMatrix.array,c=source.instanceColor?.array;
    for(let i=0;i<ids.length;i++,k++){
      const index=ids[i];
      for(let a=0;a<16;a++)mesh.instanceMatrix.array[16*k+a]=m[16*index+a];
      if(tint)for(let a=0;a<3;a++)tint.array[3*k+a]=c[3*index+a];
    }
  }
  mesh.receiveShadow=src.receiveShadow;mesh.castShadow=src.castShadow;
  mesh.customDepthMaterial=src.customDepthMaterial;
  mesh.userData=src.userData;mesh.matrixWorld.copy(src.matrixWorld);
  mesh.matrixAutoUpdate=mesh.matrixWorldAutoUpdate=mesh.frustumCulled=false;
  return mesh;
}

export function windSectors(view,sources,width,columns,land=[],eye=null,water=null){
  const clip=new T.Matrix4().multiplyMatrices(view.projectionMatrix,view.matrixWorldInverse);
  let terrain=land.length?hillHorizon(view,land):null;
  if(!terrain&&eye){
    const primary=shadowReceivers(eye,view);
    if(primary&&water!==null){
      // A reflected receiver outside the ordinary lens matters too.
      const lens=new T.PerspectiveCamera();
      waterCamera(lens,eye,water);
      const reflection=shadowReceivers(lens,view);
      if(reflection)terrain=(l,b,r,t)=>primary(l,b,r,t)&&reflection(l,b,r,t);
    }else terrain=primary;
  }
  const table=Array.from({length:columns},()=>new Map());
  const local=new T.Matrix4();
  let instances=0,entries=0;
  for(const src of sources){
    const ids=sweptIndices(src,clip,terrain);
    if(ids&&!ids.length)continue;
    local.multiplyMatrices(clip,src.matrixWorld);
    const box=sweepBounds(src),m=src.instanceMatrix.array;
    const spans=Array.from({length:columns},()=>[]);
    const count=ids?ids.length:src.count;
    for(let j=0;j<count;j++){
      const i=ids?ids[j]:j;
      const [l,r]=box?windRange(local.elements,m,16*i,box):[-1,1];
      const a=Math.max(0,Math.floor(((l+1)*.5-3/width)*columns));
      const b=Math.min(columns-1,Math.floor(((r+1)*.5+3/width)*columns));
      for(let t=a;t<=b;t++){spans[t].push(i);entries++;}
      instances++;
    }
    const id=src.geometry.id+';'+src.material.id+';'+src.matrixWorld.elements.join(',');
    for(let t=0;t<columns;t++){
      const indices=spans[t];
      if(!indices.length)continue;
      let group=table[t].get(id);
      if(!group){group={src,parts:[],size:0};table[t].set(id,group);}
      group.parts.push([src,indices]);group.size+=indices.length;
    }
  }
  const lanes=table.map((map,i)=>{
    const x=Math.floor(width*i/columns),end=Math.floor(width*(i+1)/columns);
    return {x,width:end-x,meshes:Array.from(map.values(),batch)};
  });
  return {lanes,instances,entries,dispose(){
    for(const item of lanes)for(const mesh of item.meshes)mesh.dispose();
  }};
}
