import { terrainSampler, worldElevation } from './elevation.js';

// Solve an axis-aligned face mate from measured geometry, not from a
// guessed centre, scale, object name, or the height of a sample set.
export const PLACEMENT ={right:'选中右侧',left:'选中左侧',above:'叠放在上',below:'贴在下方',front:'选中前方',back:'选中后方',center:'中心重合',origin:'世界原点'};
const axis={right:0,left:0,above:1,below:1,front:2,back:2};
export function faceTranslation(box,reference,side,gap=0){
  if(!Object.hasOwn(PLACEMENT,side)||!Number.isFinite(gap)||Math.abs(gap)>100)
    throw Error('摆放方向或间距无效。');
  const delta=[0,1,2].map(i=>{
    if(side==='origin'||!reference)return i===1?-box.min[1]:-(box.min[i]+box.max[i])/2;
    if(i===axis[side])return ['right','above','front'].includes(side)
      ?reference.max[i]+gap-box.min[i]:reference.min[i]-gap-box.max[i];
    return (reference.min[i]+reference.max[i]-box.min[i]-box.max[i])/2;
  });
  if(!delta.every(Number.isFinite))throw Error('部件没有可用于摆放的可见几何。');
  return delta;
}
export function movePart(part,shift){
  const move=point=>point.map((v,i)=>{
    const n=v+shift[i];
    if(!Number.isFinite(n)||Math.abs(n)>500)throw Error('部件位置超过工程范围。');
    return Number(n.toFixed(6));
  });
  const position=move(part.position);
  const to=part.motion&&!part.motion.track?move(part.motion.to):null;
  part.position=position;
  if(to)part.motion.to=to;
  return part;
}

export const ALIGNMENT={ground:'贴地',terrain:'贴合地形',...PLACEMENT};
export function checkPlacements(model,steps){
  if(!Array.isArray(steps)||!steps.length||steps.length>96)throw Error('请选择 1–96 个要摆放的部件。');
  return steps.map(({id,reference,side,gap=0,size,at})=>{
    const part=model.objects.find(o=>o.id===id);
    const target=model.objects.find(o=>o.id===reference);
    if(!part?.visible||part.sim||part.surface||part.buoy)throw Error('摆放需要可见且未受物理解算驱动的部件：'+id);
    if(!Number.isFinite(gap)||Math.abs(gap)>100||(!side&&!size))throw Error('请指定有效的方向和间距，或提供实际尺寸。');
    if(side&&!Object.hasOwn(ALIGNMENT,side))throw Error('未知摆放方向。');
    if(side&&side!=='ground'&&side!=='origin'){
      if(!target?.visible||target===part||target.sim||target.surface||target.buoy)
        throw Error('请指定另一件可见的刚性参照物：'+(reference||''));
    }else if(reference)throw Error('此操作不需要参照物。');
    if(at!==undefined&&(side!=='terrain'||!Array.isArray(at)||at.length!==2||at.some(n=>!Number.isFinite(n)||Math.abs(n)>500)))
      throw Error('地表落点需要世界 XZ 坐标。');
    if(side==='terrain'&&(part.along||part.scatter||part.type==='terrain'||part.motion?.track))throw Error('贴合地形需使用独立部件。');
    if(side==='terrain'&&(target.type!=='terrain'||target.motion||target.rotation[0]||target.rotation[2]))throw Error('请指定一块静止且未倾斜的地形。');
    if(size){
      if(part.repeat||part.along||part.scatter)throw Error('调整整体尺寸前请拆开阵列，或修改阵列间隔。');
      if(!Array.isArray(size)||size.length!==3||size.some(v=>!Number.isFinite(v)||v<.0001||v>500))throw Error('请以米输入三个有效的局部尺寸。');
    }
    return {part,target,side,gap,size,at};
  });
}

// Run after geometry validation but before camera composition. These are
// one-shot operations, not a second persistent hierarchy. The final scene
// stores normal transforms. Later steps can reference earlier results.
export function placeParts(model,steps,measure){
  const validated=checkPlacements(model,steps);
  if(!measure)throw Error('需要用建模渲染器测量部件。');
  const box=o=>{
    const b=measure(o,model);
    if(!b)throw Error('无法测量可见几何：'+o.name);
    return b;
  };
  const tiles=new Map();
  for(const {part,target,side,gap,size,at} of validated){
    if(size){
      const {localSize}=box(part);
      part.scale=part.scale.map((s,i)=>{
        const value=+(s*size[i]/localSize[i]).toFixed(8);
        if(!Number.isFinite(value)||value<.03||value>100)throw Error('目标尺寸超出缩放范围或某一轴厚度为零：'+part.name);
        return value;
      });
    }
    if(!side)continue;
    const bounds=box(part),level=model.world?.level||0;
    if(side==='terrain'){
      if(!tiles.has(target))tiles.set(target,terrainSampler(target));
      const [x,z]=at||[part.position[0],part.position[2]];
      const y=worldElevation(target,x,z,tiles.get(target));
      movePart(part,[x-part.position[0],y+gap-bounds.min[1],z-part.position[2]]);
      continue;
    }
    const vector=side==='ground'?[0,level+gap-bounds.min[1],0]:
      faceTranslation(bounds,target&&box(target),side,gap);
    if(side==='origin')vector[1]+=level+gap;
    movePart(part,vector);
  }
  return model;
}
