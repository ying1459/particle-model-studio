import { guideSamples } from './scene-motion.js';
import { worldElevation, terrainSampler, measuredLandBudget } from './elevation.js';
import { STATIC_TYPES, FABRICS, FORM_LIMITS, COMPONENT_LIMIT, checkFormEdit, formKeys,
  list, fields, num, partId, copiesOf, estimatePart, clothRows } from './form-tools.js';

export const KIT_FORMAT='pms-kit/1';
const keys=['id','type','name','color','finish','visible','shape','scale','rotation','position',
  ...formKeys.filter(k=>!['source','params','sim','surface','collider','scatter','buoy','along'].includes(k))];
const xyz={x:0,y:1,z:2};
export const LINK_FIELD=/^(?:shape|bevel|rake|courses\.(?:centerX|centerY|width|height|gap|relief|chamfer|lap|staggering|irregular|chip|variation|loss|seed)|endScale|twist|(?:position|rotation|scale)\.[xyz]|rail\.\d{1,2}\.[xyz]|repeat\.[01]\.(?:count|angle|(?:step|pivot)\.[xyz]))$/;
const label=(v,fallback)=>String(v||fallback).trim().slice(0,40)||fallback;
function validatePart(raw,make) {
  fields(raw,keys,'组件内部零件');
  if(!partId(raw.id)||!STATIC_TYPES.includes(raw.type))throw Error('组件需使用 ID 唯一的基础造型，不支持嵌套、动画或引用文件。');
  checkFormEdit(raw.type,raw);
  const o=make(raw.type,raw.id,raw);
  for(const k of ['position','rotation','scale','shape','visible','color','finish']){
    if(Object.hasOwn(raw,k)&&JSON.stringify(raw[k])!==JSON.stringify(o[k]??'native'))throw Error(raw.id+' 的 '+k+' 超出范围。');
  }
  delete o.variant;
  return o;
}

function writeField(obj,path,value){
  // No evaluation or arbitrary property traversal. Only known numeric leaves.
  if(!LINK_FIELD.test(path))throw Error('未知的组件绑定：'+path);
  if(obj.type==='extrude'&&path==='rake')obj.rake??=0;
  const chain=path.split('.');
  let node=obj;
  for(const [i,token] of chain.entries()) {
    const k=Object.hasOwn(xyz,token)?xyz[token]:token;
    if(!node||!Object.hasOwn(node,k))throw Error(obj.id+' 找不到绑定目标：'+path);
    if(i+1===chain.length) {
      if(!Number.isFinite(node[k]))throw Error('绑定目标需要数值。');
      node[k]=value;
    }else node=node[k];
  }
}

export function resolveAssembly(def,actor,make) {
  if(!def||def.id!==actor.source)throw Error('缺少组件定义：'+actor.source);
  const overrides=new Map();
  for(const pair of actor.params||[]) {
    const ctrl=def.controls.find(c=>c.key===pair.key);
    if(!ctrl||overrides.has(pair.key))throw Error('组件参数无效或重复：'+pair.key);
    overrides.set(pair.key,num(pair.value,ctrl.min,ctrl.max,ctrl.label));
  }
  if(!def.controls.length)return def.parts;
  const parts=structuredClone(def.parts);
  const byId=new Map(parts.map(o=>[o.id,o]));
  for(const ctrl of def.controls){
    const v=overrides.get(ctrl.key)??ctrl.value;
    for(const t of ctrl.targets) {
      if(t.reciprocal&&Math.abs(v)<1e-9)throw Error(ctrl.label+' 不能为零。');
      const n=t.factor*(t.reciprocal?1/v:v)+t.offset;
      writeField(byId.get(t.part),t.field,t.round?Math.round(n):n);
    }
  }
  return parts.map(p=>validatePart(p,make));
}

export function normalizeDefinitions(data,make){
  const ids=new Set();
  let total=0;
  return list(data,0,COMPONENT_LIMIT,'组件库').map(input=>{
    fields(input,['id','name','parts','controls'],'组件定义');
    if(!partId(input.id)||ids.has(input.id))throw Error('组件 ID 无效或重复。');
    ids.add(input.id);
    const idsHere=new Set(),params=new Set(),targets=new Set();
    const parts=list(input.parts,1,64,'组件成员').map(p=>{
      if(++total>FORM_LIMITS.rigidParts||idsHere.has(p?.id))throw Error('组件零件过多或编号重复。');
      const item=validatePart(p,make);
      idsHere.add(item.id);
      return item;
    });
    if(!parts.some(p=>p.visible))throw Error('组件至少要有一个可见零件。');
    const controls=list(input.controls??[],0,24,'组件参数定义').map(c=>{
      fields(c,['key','label','min','max','value','targets'],'组件参数');
      if(!partId(c.key)||params.has(c.key))throw Error('参数名应唯一。');
      params.add(c.key);
      const min=num(c.min,-10000,10000,'参数下限'),max=num(c.max,min,10000,'参数上限');
      return {key:c.key,label:label(c.label,c.key),min,max,value:num(c.value,min,max,c.key),
        targets:list(c.targets,1,96,'联动关系').map(t=>{
          fields(t,['part','field','factor','offset','round','reciprocal'],'绑定目标');
          const id=t.part+':'+t.field;
          if(!idsHere.has(t.part)||typeof t.field!=='string'||!LINK_FIELD.test(t.field)||targets.has(id))throw Error('绑定目标无效或重复：'+id);
          targets.add(id);
          return {part:t.part,field:t.field,factor:num(t.factor??1,-1e4,1e4,'倍率'),offset:num(t.offset??0,-1e4,1e4,'偏移'),round:t.round===true,...(t.reciprocal===true&&{reciprocal:true})};
        })};
    });
    const def={id:input.id,name:label(input.name,input.id),parts,controls};
    resolveAssembly(def,{source:def.id},make);
    return def;
  });
}

export function verifyBudget(model,make){
  const land=measuredLandBudget(model.objects);
  let triangles=0,rigids=0,instances=0,physicsPoints=0,neuralPoints=0,surfaces=0,colliders=0;
  let graphics=0;
  for(const l of model.fixtures||[])if(l.gobo&&!model.objects.some(o=>o.id===l.gobo&&o.graphic))
    throw Error(l.name+' 缺少投影贴花：'+l.gobo);
  for(const o of model.objects) {
    if(o.graphic)graphics++;
    for(const h of o.sim?.handles||[]){
      const grip=model.objects.find(item=>item.id===h.target);
      if(!grip||grip.sim||grip.surface||grip.buoy||grip.repeat||grip.along||grip.scatter)
        throw Error(o.name+' 的牵引目标必须是独立刚性部件：'+h.target);
    }
    if(o.motion?.roll&&(o.type!=='sphere'||o.anchor!=='center'))throw Error('滚动适用于轴心位于几何中心的球体。');
    if(o.motion&&(o.type==='cushion'||o.sim?.pin==='free'))throw Error('自由落下的部件没有挂点，先取消路线或设置固定点。');
    if(o.along) {
      const rail=model.objects.find(r=>r.id===o.along.track);
      if(!rail||!['sweep','terrain'].includes(rail.type)||rail.motion||rail.along||rail.repeat||rail.scatter||rail.buoy||o.motion)
        throw Error(o.name+' 需要独立、静止的扫掠路径或地表路径。');
      if(rail.type==='terrain')guideSamples(rail,o.along);
      else if(o.along.path)throw Error('只有地形支持指定地表路径。');
    }
    if(o.scatter?.tile){
      const tile=model.objects.find(r=>r.id===o.scatter.tile);
      if(tile?.type!=='terrain'||o.motion||o.buoy)throw Error('贴地散布需要有效地形与静止部件。');
      const sampler=terrainSampler(tile);
      for(const x of [-1,1])for(const z of [-1,1])
        worldElevation(tile,o.position[0]+x*o.scatter.spread[0],o.position[2]+z*o.scatter.spread[2],sampler);
    }
    if(o.buoy?.release==='ballistic'&&(o.type!=='sphere'||o.collider!=='sphere'||o.anchor!=='center'||
      Math.abs(o.scale[0]-o.scale[1])>1e-6||Math.abs(o.scale[2]-o.scale[1])>1e-6))
      throw Error('自由入水需要统一缩放、居中轴心和球形碰撞的球体。');
    if(o.buoy&&!model.objects.some(s=>s.type==='water'&&s.id===o.buoy.water))throw Error(o.name+' 所引用的水面不存在。');
    if(o.motion?.track&&(o.repeat||o.scatter))throw Error('请将运动路径绑定给单一部件。');
    if(o.type==='assembly'){
      const children=resolveAssembly(model.components?.find(d=>d.id===o.source),o,make);
      for(const child of children){
        if(child.graphic)graphics++;
        const count=copiesOf(child)*copiesOf(o);
        if(count>4096)throw Error(o.name+' 阵列展开后数量过多。');
        triangles+=estimatePart(child)*copiesOf(o);
        instances+=count;rigids++;
      }
    }else if(STATIC_TYPES.includes(o.type)){
      triangles+=estimatePart(o);instances+=copiesOf(o);rigids++;
      if(o.collider)colliders++;
    }else if(FABRICS.includes(o.type)){
      const n=o.type==='cloth'?(o.sim.resolution+1)*(clothRows(o)+1):642;
      physicsPoints+=n;
      if(o.sim.solver==='nedo')neuralPoints+=n;
    }else if(o.type==='water'){
      if(o.motion||o.rotation[0]||o.rotation[2])throw Error('水面保持水平，可移动位置或绕 Y 轴旋转，请移除倾斜或运动路线。');
      for(const hit of o.surface.impulses)if(Math.abs(hit.x)>o.shape/2||Math.abs(hit.z)>o.surface.length/2)
        throw Error('入水事件不在局部水面内。');
      surfaces++;
    }
  }
  // The descriptor library and runtime draw list have different costs.
  // Reusing an existing component must not spend the definition budget
  // twice; keep counting every expanded triangle and every copy.
  if(triangles>FORM_LIMITS.triangles||rigids>FORM_LIMITS.drawParts||instances>16000)
    throw Error('造型预算超限：面 '+triangles+'/'+FORM_LIMITS.triangles+' · 展开部件 '+rigids+'/'+FORM_LIMITS.drawParts+' · 实例 '+instances+'/16000。');
  if(physicsPoints>FORM_LIMITS.physicsPoints||neuralPoints>FORM_LIMITS.neuralPoints||colliders>24)
    throw Error('模拟预算超限，请减少网格或碰撞体。');
  if(graphics>24)throw Error('单个场景最多 24 个独立贴花源。请使用阵列重复。');
  if(surfaces>FORM_LIMITS.activeSurfaces)throw Error('每个工程最多 4 片独立水面。');
  const followers=model.objects.filter(o=>o.buoy);
  return {...land,rigids,instances,estimatedSolidTriangles:triangles,physicsPoints,neuralPoints,surfaces,colliders,graphics,
    fixtures:model.fixtures?.length||0,floaters:followers.reduce((n,o)=>n+copiesOf(o),0),
    released:followers.filter(o=>o.buoy.release==='ballistic').length};
}

export function readKit(text,make){
  if(typeof text!=='string'||text.length>262144)throw Error('请使用不超过 256 KiB 的 .pmskit。');
  const data=JSON.parse(text.replace(/^\uFEFF/,''));
  fields(data,['format','components'],'组件包');
  if(data.format!==KIT_FORMAT)throw Error('无法识别的组件包版本。');
  const result=normalizeDefinitions(data.components,make);
  if(!result.length)throw Error('组件包为空。');
  return result;
}
export const kitText=components=>JSON.stringify({format:KIT_FORMAT,components},null,2)+'\n';

export function componentFromObjects(id,name,objects,make){
  if(!objects.length)throw Error('请选择造型。');
  const origin=objects[0].position;
  const parts=objects.map(o=>{
    if(!STATIC_TYPES.includes(o.type)||o.motion||o.collider||o.buoy||o.scatter||o.along)throw Error('只选择没有运动与碰撞的基础造型。');
    const part=structuredClone(o);
    delete part.variant;
    part.position=part.position.map((v,i)=>v-origin[i]);
    return part;
  });
  return normalizeDefinitions([{id,name,parts}],make)[0];
}
