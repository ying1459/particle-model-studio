import {textureBudget} from './texture-device.js';
import {streamedMotion} from '../core/motion-package.js';
import {inPlaceOf} from '../core/rig-motion.js';
import * as T from 'three';
import { hasGrant } from '../core/mmd-format.js';
import { activeMorphs,createPoseSolver } from './mmd-pose.js';
import { armClearance } from './arm-clearance.js';
import { contactPlan } from './rig-contact.js';
import {poseInputs} from './rig-ground.js';
import { attachContacts } from './contact-surface.js';
import { mappingSummary } from './retarget.js';
import { inferRig } from './rig-map.js';
import { rigAdjustments,rigHandles } from './rig-adjust.js';
import { motionCache } from './mmd-cache.js';
import { faceStream,skinSetup } from './mmd-skin.js';

async function readInWorker(message){
  const worker=new Worker(new URL('./motion-reader.worker.js',import.meta.url),{type:'module'});
  try{
    return await new Promise((resolve,reject)=>{
      worker.onerror=event=>reject(Error(event.message||'角色解码进程不可用。'));
      worker.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data);
      worker.postMessage(message);
    });
  }finally{worker.terminate();}
}
function meshData(model,images,hidden){
  const textures=new Map(),shared=new Map();
  const skip=new Set(hidden);
  for(const {index,bitmap} of images){
    if(shared.has(bitmap)){
      textures.set(index,shared.get(bitmap));continue;
    }
    const texture=new T.Texture(bitmap);
    shared.set(bitmap,texture);
    texture.flipY=false;texture.colorSpace=T.SRGBColorSpace;
    texture.wrapS=texture.wrapT=T.RepeatWrapping;
    texture.anisotropy=4;texture.needsUpdate=true;
    textures.set(index,texture);
  }
  // Keep the entire PMX index buffer in source order. Only contiguous
  // material runs may share a batch. Alpha-zero surfaces retain their
  // vertex/skin data but are not forced visible in the colour pass.
  const materials=[],ranges=[],box=new T.Box3(),point=new T.Vector3();
  let size=0,authored=0,overrides=0,lastKey='';
  for(let i=0;i<model.materials.length;i++){
    const {label,map,diffuse,flags,start,count}=model.materials[i];
    if(!count||diffuse[3]<=0)continue;
    authored+=count;
    if(skip.has(i)){overrides++;continue;}
    const key=[map,...diffuse,flags&1].join(':');
    const previous=ranges.at(-1);
    if(previous&&previous[0]+previous[1]===start&&lastKey===key)previous[1]+=count;
    else{
      const tex=textures.get(map)||null;
      const material=new T.MeshStandardMaterial({
        name:label,map:tex,side:flags&1?T.DoubleSide:T.FrontSide,
        color:new T.Color().fromArray(diffuse),roughness:.77,metalness:0,
        opacity:Math.min(1,diffuse[3]),transparent:diffuse[3]<.999,
        alphaTest:tex?Math.min(.25,diffuse[3]*.5):0
      });
      material.shadowSide=T.DoubleSide;
      ranges.push([start,count,materials.length]);materials.push(material);lastKey=key;
    }
    size+=count;
    for(let j=start;j<start+count;j++)box.expandByPoint(point.fromArray(model.positions,model.indices[j]*3));
  }
  if(!size)throw Error('PMX 中没有可见的材质面。');
  const height=box.max.y-box.min.y;
  if(!(height>1e-5&&height<1e6))throw Error('模型尺寸超出预览范围。');
  const center=box.getCenter(new T.Vector3());
  return {ranges,materials,height,triangles:size/3,baseTriangles:authored/3,overrides,pivot:[center.x,box.min.y,center.z],bounds:box,dispose(){
    for(const m of materials)m.dispose();
    shared.forEach(t=>{t.dispose();t.image?.close?.();});
  }};
}

async function stageMotion(raw,desktop,source){
  const id=await desktop.stageMotion({total:raw.size});
  try{
    const size=8*1048576;
    let handle;
    for(const part of raw.chunks){
      if(part instanceof Uint8Array||part.blob){
        for(let i=0;i<part.length;i+=size){
          const chunk=part.blob?new Uint8Array(await part.blob.slice(i,i+size).arrayBuffer()):part.slice(i,i+size);
          handle=await desktop.stageMotion({id,chunk});
        }
      }else{
        handle=await desktop.stageMotion({id,source,offset:part.offset,length:part.length});
      }
    }
    if(!streamedMotion(handle))throw Error('动作素材没有完整写入。');
    return handle;
  }catch(e){await desktop.stageMotion({id,abort:true}).catch(()=>{});throw e;}
}

export async function loadMotionActor(descriptor,files=[]){
  const file=files.find(f=>/\.pmx$/i.test(f.name));
  const desktop=window.electronAPI;
  const selection=file&&desktop?.readPmxImages?await desktop.readPmxImages(file,true):[];
  const handle=selection.handle||descriptor.dataUrl;
  if(streamedMotion(handle)&&!desktop?.modelRigURL)throw Error('请在桌面版打开大型动作工程。');
  let data,keep=false;
  try{
    const streamURL=streamedMotion(handle)?new URL(await desktop.modelRigURL(handle),location.href).href:null;
    const limits=await textureBudget();
    data=await readInWorker({files,images:Array.isArray(selection)?selection:[],dataUrl:handle,
      streamURL,limits,canStream:!!desktop?.stageMotion});
    if(data.raw){
      try{data.dataUrl=await stageMotion(data.raw,desktop,handle);}
      catch(e){for(const image of data.images)image.bitmap.close();throw e;}
      data.raw=null;
    }
    keep=data.dataUrl===handle;
  }finally{
    if(selection.handle)await desktop.stageMotion({finish:handle,keep}).catch(()=>{});
  }
  let mesh;
  try{mesh=meshData(data.model,data.images,data.hidden);}
  catch(e){for(const image of data.images)image.bitmap.close();throw e;}
  const clips=data.clips.map(({name,duration,stats},index)=>({name,duration,index,...stats}));
  const id=files.length?'motion-'+crypto.randomUUID():descriptor.id;
  const name=(file?.name||descriptor.name).slice(0,100);
  const dataUrl=data.dataUrl||descriptor.dataUrl;
  const {model}=data;
  const rig=inferRig(model,mesh.height,mesh.pivot);
  if(rig){
    const visible=model.visibleVertices=new Uint8Array(model.positions.length/3);
    for(const [start,count] of mesh.ranges)for(let j=start;j<start+count;j++)visible[model.indices[j]]=1;
  }
  const contacts=contactPlan(model,rig);
  const stats={vertices:model.positions.length/3,triangles:mesh.triangles,materials:model.materials.length,
    sourceTriangles:model.indices.length/3,baseTriangles:mesh.baseTriangles,filteredMaterials:mesh.overrides,
    batches:mesh.ranges.length,bones:model.bones.length,ik:model.ik.length,grants:model.bones.filter(hasGrant).length,
    grantRecords:model.bones.filter(b=>b.grant).length,
    sdef:model.skinTypes[3],qdef:model.skinTypes[4],textures:data.images.length,texels:data.pixels,textureStats:data.textureStats,missing:data.missing,
    bodies:model.bodies.length,constraints:model.constraints.length};
  const audio=data.audio;
  const score=audio?{name:audio.name,url:URL.createObjectURL(audio.blob),blob:audio.blob}:null;
  const caches=new Map(),tracks=new Map();
  function clipFor(o){
    if(o.take&&!o.take.off&&rig)return {take:o.take,rig,duration:o.take.frames/o.take.fps,expressions:[]};
    return data.clips[o.clip];
  }
  function secondary(o){
    const clip=clipFor(o);
    if(o.secondary===false||!clip)return null;
    const key=clip.take?.id||o.clip;
    if(!caches.has(key))caches.set(key,motionCache(model,clip,mesh.height));
    return caches.get(key);
  }
  function clipTime(clip,o,seconds,pace,placement){
    if(!clip)return 0;
    const phase=placement&&o.stride>0&&o.motion?placement.distance/o.stride*clip.duration:seconds*pace;
    return phase*o.rate%clip.duration;
  }
  const native={...stats,selected:data.selected,cameras:data.cameras,score,instantiate,
    prime:o=>secondary(o)?.prime(),status:o=>secondary(o)?.stats(),
    waiting(o,seconds,pace,placement,rolling=false){
      const job=secondary(o);
      if(!job)return;
      const t=clipTime(clipFor(o),o,seconds,pace,placement);
      job.demand(t,rolling&&!placement?pace*o.rate:0);
      if(job.available(t))return;
      job.start();
      const result=job.stats();
      if(t*result.rate>result.frames-1)result.error='当前动作采样位置超出 120 秒。';
      return result;
    },
    async prepare(o){
      const job=secondary(o);
      if(!job)return;
      job.demand(0);
      await job.start();
      const result=job.stats();
      if(result.status!=='ready')throw Error('角色物理未就绪：'+(result.error||'尚未完成计算。'));
    }};
  function instantiate(o,parent){
    const clip=clipFor(o);
    const g=new T.BufferGeometry();
    const targets=activeMorphs(model,clip);
    const attr=(name,array,n)=>g.setAttribute(name,new T.BufferAttribute(array,n));
    attr('position',targets.length?model.positions.slice():model.positions,3);
    attr('normal',model.normals,3);attr('uv',model.texcoords,2);
    attr('skinIndex',model.joints,4);attr('skinWeight',model.weights,4);
    if(model.sdef){
      attr('pmsPivot',model.sdef.center,4);attr('pmsLeft',model.sdef.left,3);attr('pmsRight',model.sdef.right,3);
    }
    g.setIndex(new T.BufferAttribute(model.indices,1));
    for(const group of mesh.ranges)g.addGroup(...group);
    const actor=new T.SkinnedMesh(g,mesh.materials.map(m=>m.clone()));
    actor.name=o.name;actor.userData.studioBody=true;
    // Bounds follow the travelling rig, not the first action's bind pose.
    actor.frustumCulled=false;
    actor.boundingSphere=mesh.bounds.getBoundingSphere(new T.Sphere());
    actor.boundingSphere.radius*=3;
    actor.castShadow=true;actor.receiveShadow=true;
    parent.add(actor);
    const pose=createPoseSolver(model,clip);
    const skin=skinSetup(actor,model,pose);
    const morph=faceStream(model,g.attributes.position,targets);
    const cache=secondary(o);
    const slot=clip?.take?.id??o.clip;
    if(contacts&&clip&&!tracks.has(slot)){
      if(tracks.size>16)tracks.clear();
      tracks.set(slot,clip.clearance||armClearance(model,clip,contacts));
    }
    const adjust=rig&&rigAdjustments(model,rig,contacts,tracks.get(slot));
    const surface=attachContacts(actor,model,contacts);
    const samePose=poseInputs();
    let last=-1,frames=0,work=0,lastMs=0,simulated=false;
    function update(seconds,recipe,placement,current=o){
      const time=clipTime(clip,current,seconds,recipe.pace,placement);
      cache?.start();
      const ready=!!cache?.available(time);
      if(!ready&&cache&&time>120)throw Error('当前动作采样位置超出 120 秒，已停止以保留完整物理。');
      if(samePose(current,recipe,placement,seconds,time,ready))return;
      simulated=ready;
      const start=performance.now();
      pose.sample(time,inPlaceOf(current));
      cache?.apply(pose,time);
      if(adjust&&(clip||current.poseKeys?.length))adjust.apply(pose,current,recipe,seconds,placement,time);
      morph?.(pose.morphWeights);
      skin.update();
      surface?.update(pose,current.contacts!==false&&(clip||current.poseKeys?.length));
      actor.boundingSphere.center.copy(pose.position[0]);
      last=time;frames++;lastMs=performance.now()-start;work+=lastMs;
    }
    if(rig)update.handles=rigHandles(rig,pose,parent);
    update.pending=()=>simulated!==!!cache?.available(last);
    const summary=clip?.take?{name:clip.take.name,duration:clip.duration,transfer:mappingSummary(model,rig,clip.take)}:clips[o.clip];
    update.stats=()=>({...stats,contacts:surface?.stats(),ground:adjust?.floorStats,clip:summary,time:last,frames,lastMs,physics:cache?.stats(),simulated,meanMs:work/Math.max(1,frames)});
    update.dispose=()=>{skin.dispose();g.dispose();actor.material.forEach(m=>m.dispose());};
    return update;
  }
  return {id,name,dataUrl,clips,rig,mapTake:t=>mappingSummary(model,rig,t),contacts:!!contacts,height:mesh.height,pivot:mesh.pivot,deformed:true,mmd:native,
    dispose(){for(const cache of caches.values())cache?.cancel();if(score)URL.revokeObjectURL(score.url);mesh.dispose();}};
}
