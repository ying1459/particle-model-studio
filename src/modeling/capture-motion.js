import {inPlaceOf} from '../core/rig-motion.js';
import {AnimationMixer} from 'three';
import {decodeMotion,isMotionData,streamedMotion} from '../core/motion-package.js';
import {streamedPack} from './motion-stream.js';
import {readPmx,readVmd,MMD_LIMITS} from '../core/mmd-format.js';
import {normalizeModelingRecipe,makeModelObject,blankModel} from '../core/modeling-recipe.js';
import {bindMotion,createPoseSolver} from './mmd-pose.js';
import {rigAdjustments} from './rig-adjust.js';
import {inferRig,skinBounds} from './rig-map.js';
import {motionWriter,motionReader} from './retarget.js';

async function sampleAction(model,rig,pose,sample,options,progress){
  const {fps,frames}=options;
  const writer=motionWriter(model,rig,options);
  for(let i=0;i<frames;i++){
    sample(i/fps);writer.write(i,pose);
    if(i%180===179){
      progress((i+1)/frames);
      if(typeof window!=='undefined')await new Promise(r=>setTimeout(r,0));
    }
  }
  return writer.finish();
}

// A VMD supplies keys, not rest lengths or axes. Use the selected source
// armature for the solve. Never open its image directory or attach another
// model to the target project just to recover this information.
export async function captureVmd(pmx,vmd,progress=()=>{}){
  if(!pmx?.size||!vmd?.size||pmx.size>MMD_LIMITS.pmx||vmd.size>MMD_LIMITS.vmd)throw Error('请选择一份原绑定 PMX 和一份 VMD。');
  const model=readPmx(await pmx.arrayBuffer());
  const clip=bindMotion(model,readVmd(await vmd.arrayBuffer()),vmd.name);
  if(!clip.tracks.length)throw Error('此 VMD 未匹配到身体动作，请检查原骨架。');
  const {height,pivot}=skinBounds(model);
  const rig=inferRig(model,height,pivot);
  if(!rig)throw Error('未在源 PMX 中找到能驱动动作的骨架。');
  const actor=makeModelObject('asset','source',{asset:'source',shape:1.75,inPlace:false});
  const s=blankModel(),pose=createPoseSolver(model,clip),layer=rigAdjustments(model,rig);
  const fps=60,frames=Math.min(120*fps,Math.round(fps*clip.duration));
  return sampleAction(model,rig,pose,time=>{
    pose.sample(time);layer.apply(pose,actor,s,time);
  },{name:vmd.name,frames,fps},progress);
}

// Read only animation and rig data. Nothing in the source document is run
// or copied into the target's armature, mesh, material list or shot.
export async function captureAction(doc,progress=()=>{}){
  const s=normalizeModelingRecipe(doc.modeling||doc);
  const parts=s.objects.filter(o=>o.visible&&o.type==='asset');
  const owner=parts.find(o=>o.id===s.selected)||(parts.length===1?parts[0]:null);
  if(!owner)throw Error('请在源工程选中要借用动作的角色后保存。');
  const descriptor=s.assets.find(a=>a.id===owner.asset);
  const take=owner.take&&!owner.take.off?owner.take:null;
  const {fps,duration}=s;
  const frames=Math.max(1,Math.min(fps*120,Math.round(fps*duration)));
  let rig,model,pose,sample,dispose,title;
  try{
    if(isMotionData(descriptor.dataUrl)){
      const handle=descriptor.dataUrl;
      let pack;
      if(streamedMotion(handle)){
        if(!globalThis.window?.electronAPI?.modelRigURL)throw Error('请在桌面版读取大型动作项目。');
        const url=await window.electronAPI.modelRigURL(handle);
        pack=await streamedPack(url,{borrow:true,clip:take?-1:owner.clip});
      }else pack=decodeMotion(handle);
      model=readPmx(pack.pmx);
      const {height,pivot}=skinBounds(model,pack.hidden);
      rig=inferRig(model,height,pivot);
      if(!rig)throw Error('源角色没有可识别的四肢。');
      const raw=pack.motions[owner.clip];
      const clip=raw&&!take?bindMotion(model,readVmd(raw.bytes),raw.name):null;
      if(!clip&&!take&&!owner.poseKeys?.length)throw Error('请先给源角色选择动作或拖动记录一个姿势。');
      title=take?.name||clip?.name;
      pose=createPoseSolver(model,clip);
      const layer=rigAdjustments(model,rig),remap=take?motionReader(model,rig,take):null;
      sample=time=>{
        const seconds=time*s.pace*owner.rate%(take?take.frames/take.fps:clip?.duration||duration);
        pose.sample(seconds,inPlaceOf(owner));
        remap?.(pose,seconds,inPlaceOf(owner));
        layer.apply(pose,owner,s,time);
      };
    }else{
      const {loadActor,releaseActor}=await import('./glb-actor.js');
      const {glbPose}=await import('./glb-pose.js');
      const actor=await loadActor(descriptor);dispose=()=>releaseActor(actor);
      if(!actor.binding)throw Error('GLB 没有可识别的绑定角色。');
      ({rig,model}=actor.binding);
      const root=actor.gltf.scene,driver=glbPose(root,null,actor.binding,take);
      const clip=take?null:actor.gltf.animations[owner.clip];
      if(!clip&&!take&&!owner.poseKeys?.length)throw Error('源角色没有可读取的动作。');
      title=take?.name||clip?.name;
      const mixer=clip&&new AnimationMixer(root);
      if(mixer)mixer.clipAction(clip).play();
      pose=driver.handles.pose;
      sample=time=>{
        driver.reset();
        const seconds=time*s.pace*owner.rate%(take?take.frames/take.fps:clip?.duration||duration);
        mixer?.setTime(seconds);
        driver.apply(owner,s,time,null,true,seconds);
      };
    }
    return await sampleAction(model,rig,pose,sample,{fps,frames,name:title||owner.name},progress);
  }finally{dispose?.();}
}
