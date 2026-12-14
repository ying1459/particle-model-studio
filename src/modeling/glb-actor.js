import * as THREE from 'three';
import { finishImportedMesh } from './mesh-finish.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';

export const GLB_LIMIT=32*1024*1024;

// This editor accepts self-contained GLB only. Never let a model or a project
// supply external texture paths for the renderer to resolve.
export function inspectGlb(bytes) {
  if(!(bytes instanceof ArrayBuffer)||bytes.byteLength>GLB_LIMIT||bytes.byteLength<28)throw Error('请选择 32 MiB 以内的独立 GLB。');
  const view=new DataView(bytes);
  if(view.getUint32(0,true)!==0x46546c67||view.getUint32(4,true)!==2||view.getUint32(8,true)!==bytes.byteLength||
      view.getUint32(16,true)!==0x4e4f534a)throw Error('请选择有效的 glTF 2.0 二进制文件。');
  const length=view.getUint32(12,true);
  if(!length||length>bytes.byteLength-20)throw Error('GLB 描述不完整。');
  const data=JSON.parse(new TextDecoder().decode(new Uint8Array(bytes,20,length)));
  if((data.buffers||[]).some(b=>b.uri!=null)||(data.images||[]).some(i=>i.uri!=null||!Number.isInteger(i.bufferView))) {
    throw Error('GLB 依赖外部资源，请先把模型和贴图嵌入一个 GLB。');
  }
  if(!data.meshes?.length||data.meshes.length>2048||data.nodes?.length>8000||data.animations?.length>200||
     (data.accessors||[]).some(a=>!Number.isInteger(a.count)||a.count<0||a.count>8000000))throw Error('GLB 缺少网格或超出建模预览预算。');
  return data;
}

export async function describeModelFile(file) {
  if (!file||file.size>GLB_LIMIT||!/\.glb$/i.test(file.name))throw Error('请导入 32 MiB 以内的 GLB 模型。');
  const bytes=await file.arrayBuffer();
  inspectGlb(bytes);
  const dataUrl=await new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(reader.error);
    reader.readAsDataURL(new Blob([bytes],{type:'model/gltf-binary'}));
  });
  return { id:'asset-'+crypto.randomUUID(),name:file.name.slice(0,100),dataUrl };
}

export async function loadActor(descriptor) {
  if (!descriptor.dataUrl?.startsWith('data:model/gltf-binary;base64,'))throw Error('缺少可内嵌的 GLB 数据。');
  const bytes=await (await fetch(descriptor.dataUrl)).arrayBuffer();
  inspectGlb(bytes);
  const manager=new THREE.LoadingManager();
  manager.setURLModifier(url=>{
    if(url.startsWith('blob:')||url.startsWith('data:image/'))return url;
    throw Error('模型引用了外部文件。');
  });
  const gltf=await new GLTFLoader(manager).parseAsync(bytes,'');
  gltf.scene.updateMatrixWorld(true);
  const box=new THREE.Box3().setFromObject(gltf.scene,true);
  const height=box.max.y-box.min.y;
  if(!Number.isFinite(height)||height<1e-6)throw Error('GLB 没有可见高度。');
  const midpoint=box.getCenter(new THREE.Vector3());
  const pivot=[midpoint.x,box.min.y,midpoint.z];
  const clips=gltf.animations.map((c,index)=>({index,name:(c.name||'动作 '+(index+1)).slice(0,80),duration:c.duration}));
  let deformed=false;
  gltf.scene.traverse(o=>{if(o.isSkinnedMesh||o.morphTargetInfluences?.length)deformed=true;});
  return { gltf, height, pivot, clips, deformed, id:descriptor.id, name:descriptor.name, dataUrl:descriptor.dataUrl };
}

export function releaseActor(asset) {
  const resources=new Set();
  asset.gltf.scene.traverse(node=>{
    if(node.geometry)resources.add(node.geometry);
    if(node.skeleton)resources.add(node.skeleton);
    for (const mat of [].concat(node.material||[])) {
      resources.add(mat);
      for(const v of Object.values(mat)) if (v?.isTexture) resources.add(v);
    }
  });
  resources.forEach(item=>{item.dispose();if(item.isTexture)item.image?.close?.();});
}

function placedClip(clip,removeTravel) {
  if(!removeTravel)return clip;
  // Strip linear horizontal travel only from the principal moving root.
  // Preserve the vertical bob and cyclical motion of hips and feet.
  const result=clip.clone();
  let root=null,longest=0;
  for(const track of result.tracks) {
    if(!track.name.endsWith('.position')||track.getValueSize()!==3)continue;
    const v=track.values,i=v.length-3;
    const distance=Math.hypot(v[i]-v[0],v[i+2]-v[2]);
    if(distance>longest){longest=distance;root=track;}
  }
  if(!root||longest<.0001||root.getInterpolation()===undefined||root.createInterpolant?.isInterpolantFactoryMethodGLTFCubicSpline)return result;
  const v=root.values,last=v.length-3;
  const dx=v[last]-v[0],dz=v[last+2]-v[2],seconds=root.times.at(-1)-root.times[0];
  if(seconds>0)for(let i=0;i<root.times.length;i++){
    const t=(root.times[i]-root.times[0])/seconds;
    v[3*i]-=dx*t;v[3*i+2]-=dz*t;
  }
  return result;
}

export function buildAsset(o,parent,asset) {
  if(!asset)throw Error('请先载入 GLB 部件。');
  const root=cloneSkeleton(asset.gltf.scene);
  const center=new THREE.Group();
  const ratio=o.shape/asset.height;
  center.scale.setScalar(ratio);
  center.position.fromArray(asset.pivot).multiplyScalar(-ratio);
  center.add(root);
  parent.add(center);
  const sheets=[];
  root.traverse(node=>{ if(node.isMesh) {
    finishImportedMesh(node,o.sculpt,ratio);
    if(node.userData.mediumCard){sheets.push(node.material);return;}
    const materials=Array.isArray(node.material)?node.material:[node.material];
    // A transparent window/surface is not an opaque blocker in the depth
    // pass. Keep actual masked foliage casting its cut-out silhouette.
    node.receiveShadow=true;
    node.castShadow=materials.some(m=>m.alphaTest>0||(!m.transparent&&!m.transmission));
    if(node.isSkinnedMesh)node.frustumCulled=false;
  }});
  const clip=asset.gltf.animations[o.clip];
  const drift=seconds=>{for(const m of sheets)m.uniforms.uTime.value=seconds;};
  if(!clip||clip.duration<=0)return sheets.length?drift:undefined;
  const mixer=new THREE.AnimationMixer(root);
  const action=mixer.clipAction(placedClip(clip,o.inPlace));
  action.play();
  return (seconds,recipe,pose)=>{
    const phase=pose&&o.stride>0&&o.motion ? pose.distance/o.stride*clip.duration : seconds*recipe.pace;
    drift(seconds);mixer.setTime((phase*o.rate)%clip.duration);
  };
}

// Static snapshot at the sampled pose for GLB delivery and particle conversion.
// Do not export the authoring skeleton in bind pose or retain hidden helpers.
export function bakeActor(source,prepare) {
  const group=new THREE.Group();group.name=source.name;
  source.parent?.updateWorldMatrix(true,false);
  source.updateMatrixWorld(true);
  source.traverseVisible(node=>{
    if(!node.isMesh||node.userData.helper)return;
    let geometry=node.geometry;
    if(node.isSkinnedMesh || node.morphTargetInfluences?.length){
      node.skeleton?.update();
      geometry=geometry.clone();
      const vertices=new Float32Array(geometry.attributes.position.count*3);
      const point=new THREE.Vector3();
      for(let i=0;i<vertices.length/3;i++){
        node.getVertexPosition(i,point);
        point.toArray(vertices,i*3);
      }
      geometry.setAttribute('position',new THREE.BufferAttribute(vertices,3));
      geometry.morphAttributes={};
      geometry.deleteAttribute('skinIndex');geometry.deleteAttribute('skinWeight');
      geometry.computeVertexNormals();geometry.computeBoundingBox();geometry.computeBoundingSphere();
    }
    // Expand the instance transforms as ordinary nodes referencing a shared
    // mesh. Exporters that don't implement EXT_mesh_gpu_instancing still get
    // every occurrence. Keep matrix shear when a parent scales a radial array.
    const material=node.userData.exportMaterial||node.material;
    for(let i=0;i<(node.isInstancedMesh?node.count:1);i++){
      const copy=new THREE.Mesh(geometry,material);
      if(node.isInstancedMesh&&node.instanceColor){
        const color=new THREE.Color();node.getColorAt(i,color);
        copy.material=material.clone();copy.material.color.multiply(color);
      }
      copy.name=node.name+(node.isInstancedMesh?' #'+(i+1):'');
      const world=node.matrixWorld.clone();
      if(node.isInstancedMesh){
        const local=new THREE.Matrix4();
        node.getMatrixAt(i,local);world.multiply(local);
      }
      prepare?.(copy,node,world);
      world.decompose(copy.position,copy.quaternion,copy.scale);
      copy.updateMatrix();
      if(world.elements.some((v,j)=>Math.abs(v-copy.matrix.elements[j])>1e-5)) {
        copy.geometry=copy.geometry.clone().applyMatrix4(world);
        copy.position.set(0,0,0);copy.quaternion.identity();copy.scale.setScalar(1);
      }
      group.add(copy);
    }
  });
  return group;
}
