// A look is a small allow-list of scalar controls, never a partial project.
// Coordinates, media, timings, RNG, quality budgets and graph wiring belong to
// the destination. The desktop panel and the offline CLI use the same diff.
import { AIR_FIELDS, TOUCH_FIELDS, TOUCH_MOTIONS, canRespond } from './surface-response.js';
import { LENS_FIELDS, STUDIO_PIPELINES } from './scene-look.js';
import { normalizeModelingRecipe, STAGE_FIELDS } from './modeling-recipe.js';
import { sampleShot } from './shot-curves.js';
import { FREE_LOOK_FIELDS } from './free-look-fields.js';
import { normalizeOperatorGraph, validateOperatorGraph } from './operator-graph.js';
import { COMPOSITE_NODES, normalizeCompositeParams } from './live-composite-graph.js';
import { parseRecipe } from './gesture-authoring.js';

export const LOOK_FORMAT='particle-studio-look-1';
export const LOOK_KINDS={model:'建模',water:'水流笔刷',free:'纯粒子'};
export const protectedSettings={
  model:'保留几何、机位、时间曲线、触点、感应半径、采样数和云层位置',
  water:'保留底片、遮罩、笔尖轨迹、动作节奏、光标保护和随机种子',
  free:'保留发射形状、出生时间、随机种子、模拟精度和图谱连线'
};
const lens={...STAGE_FIELDS,...LENS_FIELDS,...AIR_FIELDS,exposure:['曝光',.25,1.8,.01],pipeline:['管线',STUDIO_PIPELINES]};
const touch={...TOUCH_FIELDS,fire:['主色','color'],echo:['余色','color'],motion:['运动方式',TOUCH_MOTIONS]};
const groups={model:[],water:[],free:[]};
function group(kind,id,label,fields){
  groups[kind].push({id,label,fields:fields.map(([key,title,format,max,step])=>({key,title,format,max,step}))});
}
function model(id,label,names,part=false){
  group('model',id,label,names.split(' ').map(key=>[(part?'touch.':'')+key,...(part?touch:lens)[key]]));
}
model('ink','笔墨与留白','wash washBlack washRelief washKey washEdge washSpace washBleed washPaper washShade washWater');
model('cloud','云雾与远景','washClouds washDrift washWind washSilk washVeil washHills airDensity airRipple airSpeed');
model('day','日光传输','daylight sunTemperature turbidity skyVisibility skyBend bouncedSun bounceCache bounceOcclusion leafLight airLight airForward skyRadiance cloudMass cloudDetail cloudCast mistCast groundDamp rainWear lichen cloudShade');
model('light','光影与调色','pipeline lightAngle sunTilt lightPower fillPower rimPower exposure softness occlusion shafts bloom contrast temperature saturation vignette diffraction agx shadowTint highlightTint blackLevel filmGrain');
model('motion','剥离与风场','motion attack release inertia damping twist scatter lift flow bearing framing breadth eddy balance unfold cohesion lifetime',true);
model('grains','颗粒与轮廓','erosion noise softness size glow threads imprint ink tear strata inheritance shards fire echo',true);

function water(id,label,names){
  group('water',id,label,names.split(' ').map(k=>{
    const spec=COMPOSITE_NODES.waterbrush.fields[k];
    return [k,spec.label,spec.kind==='color'?'color':spec.min,spec.max,spec.step];
  }));
}
water('pigment','主笔与水色','opacity width deep crest');
water('space','空间与景深','depth front defocus detail');
water('light','水光与映射','caustics wrap bloom glint mist');
water('flow','流速与留痕','trail curl ripple swell speed');

const operators={
  'particle-convection':'simulation.convection','particle-vortex':'simulation.vortex',
  'return-vortex':'simulation.vortex','particle-fluid':'simulation.fluid',
  'particle-render':'render.particles','particle-trail':'simulation.trail',
  'particle-feedback':'simulation.feedback-particles','viewport-output':'output.viewport'
};
for(const [name,section] of Object.entries(FREE_LOOK_FIELDS)){
  const fields=section.fields.filter(([id,k])=>operators[id]&&!['gridSize','strands','timeScale'].includes(k));
  group('free',name,section.label,fields.map(([id,k,...info])=>[id+'.'+k,...info]));
}
const fieldMap=Object.fromEntries(Object.entries(groups).map(([kind,list])=>[kind,new Map(list.flatMap(g=>g.fields.map(f=>[f.key,f])))]));
function valid(field,value){
  const {format,max,step}=field;
  if(format==='color')return typeof value==='string'&&/^#[a-f0-9]{6}$/i.test(value);
  if(format==='check')return typeof value==='boolean';
  if(typeof format==='object')return typeof value==='string'&&Object.hasOwn(format,value);
  return Number.isFinite(value)&&value>=format&&value<=max&&(step!==1||Number.isInteger(value));
}
function display(field,value){
  if(value===undefined)return '未设置';
  if(typeof field.format==='object')return field.format[value]?.split(' · ')[0]??String(value);
  if(typeof value==='boolean')return value?'开':'关';
  return typeof value==='number'?String(+value.toFixed(4)):value;
}
export function parseLook(input){
  if(input?.format==='pms-gesture-look-1'){
    return captureLook({kind:'water',params:parseRecipe(input).look});
  }
  const kind=input?.kind;
  if(input?.format!==LOOK_FORMAT||typeof kind!=='string'||!Object.hasOwn(groups,kind)||
    !input.values||typeof input.values!=='object'||Array.isArray(input.values))throw Error('请选取从效果库导出的 .pmslook 文件。');
  const values={};
  for(const [k,v] of Object.entries(input.values)){
    const field=fieldMap[kind].get(k);
    if(!field||!valid(field,v))throw Error('效果参数不支持或超出范围：'+k.slice(0,64));
    values[k]=v;
  }
  if(!Object.keys(values).length)throw Error('没有可以复用的效果参数。');
  return {format:LOOK_FORMAT,kind,values};
}
export function projectTarget(doc,part){
  if(doc?.format!=='particle-model-studio-project'||doc.schemaVersion!==1)throw Error('请选择有效的工作室工程。');
  if(doc.modeling?.standalone){
    const model=normalizeModelingRecipe(doc.modeling);
    const object=model.objects.find(o=>o.id===(part||model.selected));
    if(part&&!object)throw Error('没有该建模部件：'+part);
    return {kind:'model',model,object};
  }
  const brushes=doc.liveComposite?.graph?.nodes?.filter(n=>n.type==='waterbrush')||[];
  if(brushes.length&&(doc.liveComposite.openOnLoad||!doc.scene?.particleSource)){
    const brush=part?brushes.find(n=>n.id===part):brushes[0];
    if(!brush)throw Error('没有该水流节点。');
    return {kind:'water',id:brush.id,params:normalizeCompositeParams('waterbrush',brush.params)};
  }
  if(doc.scene?.particleSource&&doc.operatorGraph)return {kind:'free',graph:normalizeOperatorGraph(doc.operatorGraph)};
  throw Error('支持独立建模、纯粒子图谱和带水流笔刷的合成工程。');
}

function operator(graph,id){
  const type=operators[id];
  const nodes=graph.nodes.filter(n=>n.type===type);
  // A renamed unique node is unambiguous. Never apply a second vortex
  // to the first one, or match an unrelated node that happens to share an ID.
  return nodes.find(n=>n.id===id)||(id!=='return-vortex'&&nodes.length===1&&nodes[0].id!=='return-vortex'?nodes[0]:null);
}
function read(target,key,settings){
  const [id,field]=key.split('.');
  if(target.kind==='water')return target.params[key];
  if(target.kind==='model')return field?target.object?.touch?.[field]:settings[key];
  return operator(target.graph,id)?.params[field];
}
export function captureLook(target){
  const values={};
  const settings=target.kind==='model'&&sampleShot(target.model,target.model.seconds||0).model;
  for(const [k,f] of fieldMap[target.kind]){
    const v=read(target,k,settings);
    if(valid(f,v))values[k]=v;
  }
  return parseLook({format:LOOK_FORMAT,kind:target.kind,values});
}
export function lookFromFile(data,part){
  return data?.format==='particle-model-studio-project'?captureLook(projectTarget(data,part)):parseLook(data);
}

function interpolate(field,was,to,amount){
  if(amount===0||was===to)return was;
  if(amount===1||was===undefined)return to;
  if(field.format==='color'){
    let rgb='#';
    for(let i=1;i<=5;i+=2){
      const a=parseInt(was.slice(i,i+2),16),b=parseInt(to.slice(i,i+2),16);
      rgb+=Math.round(a+(b-a)*amount).toString(16).padStart(2,'0');
    }
    return rgb;
  }
  if(typeof field.format==='number'&&Number.isFinite(was)){
    const value=was+(to-was)*amount;
    return field.step===1?Math.round(value):+value.toFixed(6);
  }
  return amount>=.5?to:was;
}

export function compareLook(target,input,selected,amount=1){
  if(!Number.isFinite(amount)||amount<0||amount>1)throw Error('效果强度需在 0 到 1 之间。');
  const look=parseLook(input);
  const {kind}=look;
  if(kind!==target.kind)throw Error('这是「'+LOOK_KINDS[kind]+'」效果，请在对应工作区使用。');
  const {object,model}=target;
  const blocks=[],set={},response={},water={},skipped=new Set();
  const graph=kind==='free'?structuredClone(target.graph):null;
  const allowed=groups[kind].map(g=>g.id);
  if(selected&&(!Array.isArray(selected)||selected.some(s=>!allowed.includes(s))))throw Error('包含未知效果分组。');
  let count=0;
  for(const group of groups[kind]){
    const changes=[];
    const enabled=selected?selected.includes(group.id):true;
    for(const field of group.fields){
      const {key,title}=field;
      if(!Object.hasOwn(look.values,key))continue;
      const [id,k]=key.split('.');
      const was=read(target,key,model);
      const value=interpolate(field,was,look.values[key],amount);
      if(kind==='model'&&model.curves?.[key]){skipped.add(title+'由时间曲线控制');continue;}
      if(kind==='model'&&k&&(!canRespond(object)||!object.visible||!object.touch?.enabled)){
        skipped.add('要复用离面颗粒，请先给目标刚性部件开启感应');continue;
      }
      if(kind==='free'&&was===undefined){skipped.add('目标图谱缺少对应的'+group.label+'参数');continue;}
      if(was===value||typeof value==='number'&&Math.abs(was-value)<1e-8)continue;
      changes.push({key,title,from:display(field,was),to:display(field,value)});
      if(!enabled)continue;
      count++;
      if(kind==='model'){
        if(k)response[k]=value;
        else set[key]=value;
      }else if(kind==='water')water[key]=value;
      else operator(graph,id).params[k]=value;
    }
    if(changes.length)blocks.push({id:group.id,label:group.label,changes,enabled});
  }
  const plan={};
  if(kind==='model'){
    if(Object.keys(set).length)plan.set=set;
    if(Object.keys(response).length)plan.objects=[{id:object.id,touch:response}];
    if((set.daylight??model.daylight)&&(set.pipeline??model.pipeline)!=='physical')skipped.add('日光传输需在光影增强管线中查看');
    if((set.wash??model.wash)>0&&(set.pipeline??model.pipeline)!=='physical')skipped.add('笔墨需在光影增强管线中查看');
  }
  if(graph&&!validateOperatorGraph(graph).valid)throw Error('效果和当前粒子图谱不兼容。');
  return {kind,count,blocks,skipped:[...skipped],plan,water,graph};
}
