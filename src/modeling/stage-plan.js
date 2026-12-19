// A view-local light field, not a project or asset preset. Whole moving
// objects stay on the live path; their identity (not their current pose)
// is part of the dependency key.
const free=new Set(['walker','lamp','sailboat','skiff']);
export function liveRoot(o,part){
  return !!(o.motion||part.flex||free.has(o.type)||o.type==='asset'&&
    (part.handles||part.motionRig||part.asset?.clips?.[o.clip]||o.take&&!o.take.off||o.poseKeys?.length));
}

function fixedLens(m){
  const keys=m.camera?.keys;
  if(!keys?.length)return !m.travel;
  if(keys.length===1)return true;
  // A hold is often authored as the same two end keys. Keep splines
  // and any real camera movement on the ordinary rendering path.
  if(m.camera.ease==='spline')return false;
  const a=keys[0];
  const same=(v,ref)=>v?.length===3&&ref?.length===3&&v.every((x,i)=>Number.isFinite(x)&&x===ref[i]);
  return keys.every(k=>Number.isFinite(k?.fov)&&k.fov===a.fov&&same(k.position,a.position)&&same(k.target,a.target));
}
// A resolved depth transfer requires WebGL 2 and a single 2D FBO.
// A backend without this contract must use the ordinary camera, not
// discover that it cannot copy depth halfway through the first shot.
export function canTransferView(renderer,target){
  const gl=renderer.getContext();
  if(!gl?.blitFramebuffer||!renderer.properties?.get)return false;
  const previous=renderer.getRenderTarget();
  try{
    renderer.setRenderTarget(target);
    const fb=renderer.properties.get(target)?.__webglFramebuffer;
    return !!fb&&!Array.isArray(fb)&&gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE;
  }finally{renderer.setRenderTarget(previous);}
}

export function stageLimit(m,layers,editingOrbit=false){
  if(!m.daylight||m.pipeline!=='physical'||m.wash)return '当前不是日光物理场景';
  if(m.view==='shot'){
    if(m.camera?.follow||!fixedLens(m))return '跟随或移动中的镜头需要逐帧取景';
  }else if(m.view!=='orbit'||!editingOrbit)return '自由视图中勾选「运动 → 边播边改」，停下视角即可使用固定机位光照';
  if(m.fixtures?.length||layers.ridges||layers.skyline||m.lightCache)return '场景有独立灯具、动态背景或单独的光照缓存';
  if(Object.keys(m.curves||{}).some(k=>k!=='focusDistance'))return '环境或运动参数由曲线驱动';
  if(m.objects.some(o=>o.visible&&(o.touch?.enabled||o.type==='lamp'||o.surface||o.sim||o.buoy||
    o.sculpt?.style==='sheet'||o.terrain&&o.motion)))return '感应、灯光、镜面或运动表面需要逐帧更新';
  return '';
}

export function supportsStage(m,layers,editingOrbit=false){
  return !stageLimit(m,layers,editingOrbit);
}

// Don't serialize embedded GLBs, textures, height arrays, takes or editing
// strokes per frame. Geometry/material changes replace a part's root in
// sync(); vegetation layer edits increment the independent cover revision.
export function stageIdentity(m,parts,camera,light,width,height,samples,revision){
  const keys=[];
  let movers=0;
  for(const o of m.objects){
    if(!o.visible)continue;
    const part=parts.get(o.id),mobile=liveRoot(o,part);
    if(mobile)movers++;
    keys.push(mobile?[part.group.uuid]:[part.group.uuid,o.position,o.rotation,o.scale]);
  }
  if(!movers||movers===keys.length)return '';
  const {objects,seconds,components,assets,camera:shot,selected,orbit,curves,focusDistance,...scene}=m;
  return JSON.stringify([width,height,samples,revision,keys,scene,
    camera.matrixWorld.elements,camera.projectionMatrix.elements,light.position.toArray(),
    light.target.position.toArray(),light.shadow.mapSize.toArray(),light.shadow.camera.projectionMatrix.elements]);
}
