import {textureSide} from './texture-device.js';
import {mapDimensions} from '../core/texture-budget.js';
import { streamedRig } from '../core/modeling-recipe.js';
import { restoreInfluences,bindInfluences } from './extra-influences.js';
import { mappingSummary } from './retarget.js';
import {poseInputs} from './rig-ground.js';
import { attachStrain } from './skin-strain.js';
import { glbRig,glbPose } from './glb-pose.js';
import { isMotionData } from '../core/motion-package.js';
import { noiseField,saturate } from '../core/elevation.js';
import * as THREE from 'three';
import {sharePalettes} from './skin-palette.js';
import {bindMorphSpan,constantShapes} from './morph-span.js';
import { finishImportedMesh } from './mesh-finish.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';

export const GLB_LIMIT=32*1024*1024;

// This editor accepts self-contained GLB only. Never let a model or a project
// supply external texture paths for the renderer to resolve.
export function inspectGlb(bytes,limit=GLB_LIMIT) {
  if(!(bytes instanceof ArrayBuffer)||bytes.byteLength>limit||bytes.byteLength<28)throw Error('请选择 32 MiB 以内的独立 GLB。');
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
  if(isMotionData(descriptor.dataUrl)){
    const {loadMotionActor}=await import('./mmd-actor.js');
    return loadMotionActor(descriptor);
  }
  const stream=streamedRig(descriptor.dataUrl);
  if(!stream&&!descriptor.dataUrl?.startsWith('data:model/gltf-binary;base64,'))throw Error('缺少可内嵌的 GLB 数据。');
  if(stream&&!globalThis.window?.electronAPI?.modelRigURL)throw Error('请在桌面版打开大型绑定工程。');
  const url=stream?await window.electronAPI.modelRigURL(descriptor.dataUrl):descriptor.dataUrl;
  const response=await fetch(url);if(!response.ok)throw Error('读取角色数据失败。');
  const bytes=await response.arrayBuffer();
  const description=inspectGlb(bytes,stream?384*1024**2:GLB_LIMIT);
  const maxSide=textureSide(),bin=28+new DataView(bytes).getUint32(12,true);
  for(const image of description.images||[]){
    const view=description.bufferViews?.[image.bufferView];
    if(!view||view.buffer!==0)continue;
    const size=mapDimensions(new Uint8Array(bytes,bin+(view.byteOffset||0),view.byteLength));
    if(size&&Math.max(...size)>maxSide)throw Error('GLB 贴图 '+size.join(' × ')+' 超过当前设备的单边上限 '+maxSide+'，未缩小贴图。');
  }
  const manager=new THREE.LoadingManager();
  manager.setURLModifier(url=>{
    if(url.startsWith('blob:')||url.startsWith('data:image/'))return url;
    throw Error('模型引用了外部文件。');
  });
  const gltf=await new GLTFLoader(manager).parseAsync(bytes,'');
  gltf.scene.updateMatrixWorld(true);
  const influences=restoreInfluences(gltf,description,bytes);
  // A stage or backdrop in the same file is still rendered but does not
  // determine the scale or pivot of the bound character.
  let box=new THREE.Box3();
  gltf.scene.traverseVisible(node=>{if(node.isSkinnedMesh)box.expandByObject(node,true);});
  if(box.isEmpty())box.setFromObject(gltf.scene,true);
  const height=box.max.y-box.min.y;
  if(!Number.isFinite(height)||height<1e-6)throw Error('GLB 没有可见高度。');
  const midpoint=box.getCenter(new THREE.Vector3());
  const pivot=[midpoint.x,box.min.y,midpoint.z];
  const clips=gltf.animations.map((c,index)=>({index,name:(c.name||'动作 '+(index+1)).slice(0,80),duration:c.duration}));
  let deformed=false;
  gltf.scene.traverse(o=>{if(o.isSkinnedMesh||o.morphTargetInfluences?.length)deformed=true;});
  const meta=description.asset?.extras?.studioRig;
  const links=meta?.version===1&&Array.isArray(meta.bindings)?meta.bindings.slice(0,8192)
    .filter(b=>b&&typeof b.owner==='string'&&typeof b.driver==='string'&&['socket','bend'].includes(b.kind)):[];
  const binding=deformed?glbRig(gltf.scene,height,pivot,links):null;
  const mapTake=binding?t=>mappingSummary(binding.model,binding.rig,t):null;
  const pieces=new Map();
  gltf.scene.traverse(node=>{if(node.isSkinnedMesh)pieces.set(node.geometry,node);});
  const rigInfo=binding&&{kind:'glb',joints:binding.model.bones.filter(b=>b.joint).length,skins:description.skins?.length||0,
    meshes:description.meshes.length,skinned:description.nodes.filter(n=>n.skin!=null&&n.mesh!=null).length,
    images:description.images?.length||0,shapes:description.meshes.reduce((sum,m)=>sum+(m.primitives[0]?.targets?.length||0),0),
    influences,sockets:binding.sockets.length,followers:binding.followers.length,
    twist:binding.followers.filter(link=>link.twist!=null).length};
  return { gltf, height, pivot, clips, deformed, binding,pieces,rigInfo,contacts:!!binding,rig:binding?.rig,mapTake,influences,id:descriptor.id, name:descriptor.name, dataUrl:descriptor.dataUrl };
}

export function releaseActor(asset) {
  if(asset.dispose)return asset.dispose();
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

// GLTFLoader shares materials across instances. Day transport must not
// attach a viewport's shader uniforms to the library or another document.
// Copy material state once per actor, while maps and meshes stay shared.
export function isolateActorLight(part){
  if(part.lightingMaterials||part.asset?.mmd)return;
  const local=new Map();
  function material(m){
    if(!m?.isMeshStandardMaterial)return m;
    if(!local.has(m))local.set(m,m.clone());
    return local.get(m);
  }
  part.group.traverse(node=>{
    if(!node.isMesh||node.userData.studioModified||node.userData.studioRigMaterial||node.userData.mediumCard)return;
    node.material=Array.isArray(node.material)?node.material.map(material):material(node.material);
  });
  part.lightingMaterials=[...local.values()];
}

export function buildAsset(o,parent,asset) {
  if(!asset)throw Error('请先载入 GLB 部件。');
  const center=new THREE.Group();
  const ratio=o.shape/asset.height;
  center.scale.setScalar(ratio);
  center.position.fromArray(asset.pivot).multiplyScalar(-ratio);
  parent.add(center);
  if(asset.mmd)return asset.mmd.instantiate(o,center);
  const root=cloneSkeleton(asset.gltf.scene);
  sharePalettes(root);
  center.add(root);
  const sheets=[],protectedMeshes=[];
  const take=o.take&&!o.take.off?o.take:null;
  const clip=take?null:asset.gltf.animations[o.clip];
  const animatedShapes=clip?.tracks.some(track=>track.name.includes('.morphTargetInfluences'));
  root.traverse(node=>{ if(node.isMesh) {
    finishImportedMesh(node,o.sculpt,ratio);
    if(node.userData.mediumCard){sheets.push(node.material);return;}
    // Only the source glTF vertex path (including our matching skin/strain
    // depth hooks) is eligible for the camera pre-pass. Sculpted and
    // procedural replacements may have their own deformation or cut-outs.
    if(!node.userData.studioModified)node.userData.studioAsset=true;
    const materials=Array.isArray(node.material)?node.material:[node.material];
    // A transparent window/surface is not an opaque blocker in the depth
    // pass. Keep actual masked foliage casting its cut-out silhouette.
    node.receiveShadow=true;
    node.castShadow=materials.some(m=>m.alphaTest>0||(!m.transparent&&!m.transmission));
    if(node.isSkinnedMesh){
      node.frustumCulled=false;bindInfluences(node);
      if(take&&asset.binding){
        const solve=attachStrain(node,asset.pieces.get(node.geometry),asset.height);
        if(solve)protectedMeshes.push(solve);
      }
    }
    if(!animatedShapes&&!node.isInstancedMesh&&!node.userData.studioModified&&node.geometry.morphTargetsRelative)
      constantShapes(node);
    else bindMorphSpan(node);
  }});
  const drift=seconds=>{for(const m of sheets)m.uniforms.uTime.value=seconds;};
  const edit=asset.binding&&glbPose(root,center,asset.binding,take);
  const mixer=clip?.duration>0?new THREE.AnimationMixer(root):null;
  if(!mixer&&!edit)return sheets.length?drift:undefined;
  if(mixer)mixer.clipAction(placedClip(clip,o.inPlace)).play();
  const samePose=poseInputs();
  let sampleTime=0,frames=0;
  const update=(seconds,recipe,pose,current=o,continuous,frame)=>{
    const duration=take?take.frames/take.fps:clip?.duration;
    const clock=duration&&pose&&current.stride>0&&current.motion?pose.distance/current.stride*duration:seconds*recipe.pace;
    const phase=duration?clock*current.rate%duration:seconds;
    if(samePose(current,recipe,pose,seconds,phase))return;
    edit?.reset();
    if(mixer)mixer.setTime(phase);
    sampleTime=take?phase:mixer?.time??seconds;
    edit?.apply(current,recipe,seconds,pose,!!mixer,take?sampleTime:0);
    if(protectedMeshes.length){
      const active=current.contacts!==false;
      if(active){center.updateWorldMatrix(true,false);root.updateMatrixWorld(true);}
      for(const solver of protectedMeshes)solver.update(active,frame);
    }
    frames++;drift(seconds);
    // The strain pass has already propagated the current transforms
    // through the complete skin hierarchy. A steady shot can reuse them.
    return protectedMeshes.length>0&&current.contacts!==false;
  };
  if(edit){
    update.handles=edit.handles;
    const mapped=take?asset.mapTake(take):null;
    update.rigStats=()=>({...asset.rigInfo,time:sampleTime,frames,mapped,
      strainVertices:protectedMeshes.reduce((n,m)=>n+m.count(),0)});
  }
  return update;
}

// Portable GLB does not execute the landscape shader. Retain the slope,
// snow and path colors as vertex pigment, while the .pms keeps all controls.
// Weather, sub-pixel relief and wind are native viewport effects only.
export function landPigment(source,t){
  const mesh=source.clone();
  const {position,normal,color,cavity}=mesh.attributes;
  const rock=new THREE.Color(t.rock),ice=new THREE.Color(t.snowColor),sample=new THREE.Color();
  const dir=(t.bearing||0)*Math.PI/180,dx=Math.cos(dir)*(t.snowDrift||0),dz=-Math.sin(dir)*(t.snowDrift||0);
  const noise=noiseField(t.seed),line=Math.cos(t.snowSlope*Math.PI/180),cliff=Math.cos(t.cliff*Math.PI/180);
  for(let i=0;i<position.count;i++){
    const x=position.getX(i),y=position.getY(i),z=position.getZ(i),valley=cavity.getY(i)+.8*(dx*normal.getX(i)+dz*normal.getZ(i));
    const grit=noise(x*1.15+y*.31,z*.83-y*.55);
    const slope=normal.getY(i)+grit*.06*t.grain;
    const raw=1-cavity.getZ(i);
    sample.fromBufferAttribute(color,i);
    sample.lerp(rock,saturate(.5+(cliff-slope)*4.3)*raw);
    const cover=t.snow?saturate(.5+(y-t.snowLine)/t.snowFade+valley*.5)*saturate(.68+(slope+.22*valley-line)*3.3):0;
    sample.lerp(ice,cover*raw);
    sample.multiplyScalar(cavity.getX(i)*(1+t.grain*grit*.26*(1-.75*cover)));
    color.setXYZ(i,saturate(sample.r),saturate(sample.g),saturate(sample.b));
  }
  mesh.deleteAttribute('cavity');mesh.deleteAttribute('grassRoots');
  return mesh;
}

// Static snapshot at the sampled pose for GLB delivery and particle conversion.
// Do not export the authoring skeleton in bind pose or retain hidden helpers.
export function bakeActor(source,prepare,imported=false) {
  const group=new THREE.Group();group.name=source.name;
  const groundMeshes=new Map();
  source.parent?.updateWorldMatrix(true,false);
  source.updateMatrixWorld(true);
  // A glTF instance batch can be nested under a scaled, rotated parent.
  // Preserve that TRS chain instead of decomposing an already sheared
  // product or expanding thousands of imported copies into separate nodes.
  const frames=new Map();
  function frame(parent){
    if(!parent)return group;
    if(frames.has(parent))return frames.get(parent);
    const root=parent===source;
    const next=new THREE.Group();
    (root?parent.matrixWorld:parent.matrix).decompose(next.position,next.quaternion,next.scale);
    (root?group:frame(parent.parent)).add(next);frames.set(parent,next);
    return next;
  }
  source.traverseVisible(node=>{
    if(!node.isMesh||node.userData.helper)return;
    if(imported&&node.isInstancedMesh&&!node.morphTargetInfluences?.length){
      if(!node.count)return;
      const copy=node.clone(false);
      if(node===source){
        node.matrixWorld.decompose(copy.position,copy.quaternion,copy.scale);
        copy.updateMatrix();group.add(copy);
      }else frame(node.parent).add(copy);
      return;
    }
    // Expanding a meadow into hundreds of thousands of Object3Ds would
    // exhaust memory. Keep its shared mesh and EXT_mesh_gpu_instancing.
    if(!imported&&node.isInstancedMesh&&node.userData.groundCover){
      const copy=node.clone(false);
      // HDR leaf-tip weights can exceed 1 in the native shader. Redistribute
      // that gain to instance tints so glTF COLOR_0 stays in its legal range.
      // Frustum buckets reference a shared prototype. Normalize one copy,
      // not the live geometry and not one independent GLB mesh per bucket.
      if(!groundMeshes.has(node.geometry)){
        const geometry=node.geometry.clone();
        const colors=geometry.attributes.color.array;
        const gains=[1,1,1];
        if(node.instanceColor){
          for(let i=0;i<colors.length;i++)gains[i%3]=Math.max(gains[i%3],colors[i]);
        }
        for(let i=0;i<colors.length;i++)colors[i]=saturate(colors[i]/gains[i%3]);
        groundMeshes.set(node.geometry,{geometry,gains});
      }
      const {geometry,gains}=groundMeshes.get(node.geometry);
      copy.geometry=geometry;
      if(copy.instanceColor){
        const hues=copy.instanceColor.array;
        for(let i=0;i<hues.length;i++)hues[i]=saturate(hues[i]*gains[i%3]);
      }
      node.matrixWorld.decompose(copy.position,copy.quaternion,copy.scale);
      copy.updateMatrix();group.add(copy);return;
    }
    let geometry=!imported&&node.userData.landMaterial?landPigment(node.geometry,node.userData.landMaterial):node.geometry;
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
      for(const k of ['pmsPivot','pmsLeft','pmsRight','pmsContactDelta','pmsStrain',...Object.keys(geometry.attributes)
        .filter(n=>/^(joints|weights)_\d+$/.test(n))])geometry.deleteAttribute(k);
      geometry.computeVertexNormals();geometry.computeBoundingBox();geometry.computeBoundingSphere();
    }
    // Expand the instance transforms as ordinary nodes referencing a shared
    // mesh. Exporters that don't implement EXT_mesh_gpu_instancing still get
    // every occurrence. Keep matrix shear when a parent scales a radial array.
    const material=node.userData.exportMaterial||node.material;
    for(let i=0;i<(node.isInstancedMesh?node.count:1);i++){
      const copy=new THREE.Mesh(geometry,material);
      if(node.isInstancedMesh&&node.instanceColor&&!node.userData.neutralTint){
        const color=new THREE.Color();node.getColorAt(i,color);
        copy.material=material.clone();copy.material.color.multiply(color);
      }
      copy.name=node.name+(node.isInstancedMesh&&node.count>1?' #'+(i+1):'');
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
