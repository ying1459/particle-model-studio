import * as T from 'three';

const extraSets=geometry=>{
  const list=[];
  for(let i=1;geometry.attributes['joints_'+i]&&geometry.attributes['weights_'+i];i++)list.push(i);
  return list;
};

// GLTFLoader normalizes set zero by itself. Restore the original floating
// point weights from the embedded accessor before evaluating all sets.
function primaryWeights(geometry,index,description,bytes){
  const a=description?.accessors?.[index],view=description?.bufferViews?.[a?.bufferView];
  if(!a||!view||a.sparse||a.type!=='VEC4'||a.count!==geometry.attributes.position.count||view.buffer!==0)return null;
  const width={5126:4,5123:2,5121:1}[a.componentType];
  if(!width||view.extensions?.EXT_meshopt_compression)return null;
  const raw=new DataView(bytes);
  const step=view.byteStride||width*4,start=28+raw.getUint32(12,true)+(view.byteOffset||0)+(a.byteOffset||0);
  if(start+(a.count-1)*step+width*4>raw.byteLength)return null;
  const out=new Float32Array(a.count*4);
  for(let t=0;t<a.count;t++)for(let j=0;j<4;j++){
    const at=start+t*step+j*width;
    out[t*4+j]=width===4?raw.getFloat32(at,true):width===2?raw.getUint16(at,true)/65535:raw.getUint8(at)/255;
  }
  return out;
}
function cpuSkin(mesh,sets){
  const point=new T.Vector3(),at=new T.Vector3(),matrix=new T.Matrix4();
  mesh.applyBoneTransform=function(i,v){
    const {geometry,skeleton}=this;
    point.copy(v).applyMatrix4(this.bindMatrix);v.setScalar(0);
    for(const n of sets){
      const joints=geometry.attributes[n?'joints_'+n:'skinIndex'],weights=geometry.attributes[n?'weights_'+n:'skinWeight'];
      for(let j=0;j<4;j++){
        const w=weights.getComponent(i,j);
        if(!w)continue;
        const id=joints.getComponent(i,j);
        matrix.multiplyMatrices(skeleton.bones[id].matrixWorld,skeleton.boneInverses[id]);
        v.addScaledVector(at.copy(point).applyMatrix4(matrix),w);
      }
    }
    return v.applyMatrix4(this.bindMatrixInverse);
  };
}
export function restoreInfluences(gltf,description,bytes){
  const seen=new Set();
  let max=0,extended=0;
  gltf.scene.traverse(o=>{
    if(!o.isSkinnedMesh)return;
    max=Math.max(max,4);
    const g=o.geometry,extra=extraSets(g);
    if(!extra.length)return;
    if(extra.length>3)throw Error('单顶点超过 16 个骨骼影响。请检查源文件。');
    cpuSkin(o,[0,...extra]);
    if(seen.has(g))return;seen.add(g);
    const link=gltf.parser.associations.get(o);
    const attr=description.meshes[link?.meshes]?.primitives[link?.primitives]?.attributes;
    const restored=primaryWeights(g,attr?.WEIGHTS_0,description,bytes);
    const {skinWeight,skinIndex}=g.attributes;
    const out=restored||new Float32Array(skinWeight.count*4);
    for(let i=0;i<skinWeight.count;i++){
      let sum=0,n=0;
      for(const k of extra)for(let j=0;j<4;j++){
        const w=g.attributes['weights_'+k].getComponent(i,j);
        if(w>0){
          const bone=g.attributes['joints_'+k].getComponent(i,j);
          if(!o.skeleton.bones[bone])throw Error('蒙皮引用了缺失的骨骼。');
          n++;sum+=w;
        }
      }
      if(n)extended++;
      for(let j=0;j<4;j++){
        if(!restored)out[i*4+j]=skinWeight.getComponent(i,j)*Math.max(0,1-sum);
        if(out[i*4+j]>0){
          n++;if(!o.skeleton.bones[skinIndex.getComponent(i,j)])throw Error('主蒙皮缺少骨骼。');
        }
      }
      max=Math.max(max,n);
    }
    g.setAttribute('skinWeight',new T.BufferAttribute(out,4));
  });
  return {max,extended};
}

function patch(mat,sets){
  const base=mat.onBeforeCompile,key=mat.customProgramCacheKey();
  mat.customProgramCacheKey=()=>key+'-multi-'+sets.length;
  mat.onBeforeCompile=function(shader,renderer){
    base.call(this,shader,renderer);
    const names=sets.map(i=>'attribute vec4 joints_'+i+', weights_'+i+';').join('\n');
    const sum=sets.map(i=>['x','y','z','w'].map(c=>'if (weights_'+i+'.'+c+'>0.) pmsMore += weights_'+i+'.'+c+' * getBoneMatrix(joints_'+i+'.'+c+');').join('\n')).join('\n');
    const normal=T.ShaderChunk.skinnormal_vertex.replace('skinMatrix = bindMatrixInverse','skinMatrix += pmsMore;\n skinMatrix = bindMatrixInverse');
    const pos=T.ShaderChunk.skinning_vertex.replace('transformed = ( bindMatrixInverse','skinned += pmsMore * skinVertex;\n transformed = ( bindMatrixInverse');
    shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\n'+names)
      .replace('#include <skinbase_vertex>','#include <skinbase_vertex>\nmat4 pmsMore=mat4(0.);\n'+sum)
      .replace('#include <skinnormal_vertex>',normal)
      .replace('#include <skinning_vertex>',pos);
  };
}
export function bindInfluences(node){
  const extra=extraSets(node.geometry);if(!extra.length)return;
  cpuSkin(node,[0,...extra]);
  node.userData.studioRigMaterial=true;
  node.material=Array.isArray(node.material)?node.material.map(m=>m.clone()):node.material.clone();
  node.customDepthMaterial=new T.MeshDepthMaterial({depthPacking:T.RGBADepthPacking});
  node.customDistanceMaterial=new T.MeshDistanceMaterial();
  for(const m of [...[].concat(node.material),node.customDepthMaterial,node.customDistanceMaterial])patch(m,extra);
}
