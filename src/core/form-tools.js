import { courseSettings,courseLayout } from './cladding.js';
import { graphicData } from './graphic.js';
import { materialSettings, supportsSurface } from './scene-look.js';
import { profileRegions } from './profile-path.js';

export const FORMS={extrude:'轮廓拉伸',revolve:'截面旋转',sweep:'路径扫掠',cloth:'布面',cushion:'弹性体',water:'水面',grove:'枝叶植株',assembly:'自制组件'};
export const DIMENSIONS={
  extrude:['厚度 / 米',.001,60,.005,.18],revolve:['旋转角 / °',1,360,1,360],
  grove:['株高 / 米',.25,32,.05,7.5],sweep:['截面倍率',.002,20,.002,.065],cloth:['布宽 / 米',.1,16,.01,2.2],
  cushion:['半径 / 米',.05,5,.01,.54],water:['水面宽 / 米',.1,100,.1,6],assembly:['整体倍率',.01,20,.01,1]
};
export const STATIC_TYPES=['box','sphere','cone','cylinder','torus','vase','extrude','revolve','sweep','grove'];
export const FORM_TYPES=['extrude','revolve','sweep'];
export const FABRICS=['cloth','cushion'];
export const COLLIDERS=['off','sphere','box'];
export const ANCHORS={free:'自由落下',corners:'上方两角',top:'固定上沿',left:'固定左边',sides:'固定左右',all:'四角',center:'上沿中点',custom:'指定网格点'};
export const SIM_FIELDS={
  subdivision:['表面细分',1,4,1,3],height:['布长 / 米',.1,16,.01,1.6],resolution:['网格细分',4,42,1,20],
  gravity:['重力',-20,30,.1,9.81],gust:['阵风',0,3,.01,.6],stiffness:['抗拉',0,1,.01,.92],
  bend:['抗弯',0,1,.01,.19],damping:['阻尼',0,5,.02,.85],friction:['摩擦',0,1,.01,.32],
  thickness:['接触间隙',.002,.1,.001,.018],iterations:['迭代',2,18,1,7],
  pressure:['体积比',.4,1.7,.01,1],tear:['撕裂阈值',0,3,.01,0],
  pleat:['初始收褶',0,.48,.01,.04],floor:['地面 / 米',-100,100,.01,0]
};
export const SURFACE_FIELDS={
  roughness:['倒影柔化',0,1,.01,0],coating:['反射涂层',0,1,.01,0],
  depth:['透射深度 / 米',.04,10,.01,1.65],caustics:['水底焦散',0,2,.01,1],distortion:['折射扰动',0,2,.01,.85],
  length:['水面长 / 米',.1,100,.1,9],waves:['波幅',0,2,.01,.6],speed:['流速',0,3,.01,.78],
  clarity:['透亮度',0,1,.01,.65],reflection:['反射',0,1,.01,.75],splash:['溅水',0,2,.01,1]
};
export const DEFAULT_PROFILE={
  extrude:'M-.65 0L.65 0L.65 .78Q.65 1.36 0 1.36Q-.65 1.36 -.65 .78Z',
  revolve:'M0 0L.44 0Q.64 .5 .49 1.1L.43 1.1Q.56 .54 .38 .06L0 .06Z',
  sweep:'M1 0A1 1 0 1 1 -1 0A1 1 0 1 1 1 0Z'
};
export const DEFAULT_RAIL=[[-.85,.25,0],[-.5,1,.24],[.14,1.18,.36],[.72,.8,-.1],[.94,.05,-.25]];
export const FORM_LIMITS={copies:512,triangles:2400000,rigidParts:320,drawParts:480,physicsPoints:5100,activeSurfaces:4,neuralPoints:324};
export const COMPONENT_LIMIT=32;
export const partId=v=>typeof v==='string'&&/^[\w-]{1,80}$/.test(v);

export function fields(data,allowed,label){
  if(!data||typeof data!=='object'||Array.isArray(data))throw Error(label+' 需要对象。');
  for(const k of Object.keys(data))if(!allowed.includes(k))throw Error(label+' 包含未知字段：'+k);
}
export function num(n,lo,hi,label,integer=false){
  if(!Number.isFinite(n)||n<lo||n>hi||(integer&&!Number.isInteger(n)))
    throw Error(label+' 应为 '+lo+'～'+hi+(integer?' 的整数':'')+'。');
  return n;
}
export function list(value,lo,hi,label){
  if(!Array.isArray(value)||value.length<lo||value.length>hi)throw Error(label+' 需 '+lo+'～'+hi+' 项。');
  return value;
}
const vec=(value,range,label)=>list(value,3,3,label).map(n=>num(n,-range,range,label));
const flag=(value,label)=>{
  if(typeof value!=='boolean')throw Error(label+' 应为开关。');
  return value;
};
function options(data,specs,allowed,label){
  fields(data,[...Object.keys(specs),...allowed],label);
  return Object.fromEntries(Object.entries(specs).map(([k,[name,lo,hi,step,initial]])=>
    [k,num(data[k]===undefined?initial:data[k],lo,hi,name,step===1)]));
}
export const clothRows=(o)=>Math.min(48,Math.max(4,Math.round(o.sim.resolution*o.sim.height/o.shape)));
export function simOptions(type,values={}) {
  const cloth=type==='cloth';
  const allowed=cloth?['pin','pins','self','solver','wind','handles']:['wind'];
  const specs=Object.fromEntries(Object.entries(SIM_FIELDS).filter(([k])=>cloth?k!=='pressure':!['height','resolution','tear','pleat','subdivision'].includes(k)));
  const s=options(values,specs,allowed,'动力学');
  s.wind=vec(values.wind??(cloth?[1.15,0,.36]:[0,0,0]),30,'风');
  if(cloth) {
    s.pin=values.pin??'corners';
    if(!Object.hasOwn(ANCHORS,s.pin))throw Error('未知固定方式。');
    s.solver=values.solver??'xpbd';
    if(!['xpbd','nedo'].includes(s.solver))throw Error('未知解算器。');
    s.self=flag(values.self??false,'自碰撞');
    if(values.handles?.length){
      s.handles=list(values.handles,1,12,'牵引点').map(h=>{
        fields(h,['target','u','v','radius'],'牵引点');
        if(!partId(h.target))throw Error('牵引目标编号无效。');
        return {target:h.target,u:num(h.u,0,1,'横向位置'),v:num(h.v,0,1,'纵向位置'),radius:num(h.radius??0,0,.5,'选区半径')};
      });
    }
    if(s.pin==='custom'){
      s.pins=list(values.pins,1,64,'固定点').map(p=>list(p,2,2,'固定点 UV').map(n=>num(n,0,1,'归一化坐标')));
    }
    if(s.tear>0&&s.tear<1.02)throw Error('撕裂阈值为 0（关闭）或 1.02～3 倍的原始边长。');
  }
  return s;
}
export function surfaceOptions(value={}) {
  const s=options(value,SURFACE_FIELDS,['impulses'],'水面');
  s.impulses=list(value.impulses??[],0,24,'入水事件').map(hit=>{
    fields(hit,['x','z','time','strength'],'入水事件');
    return {x:num(hit.x,-50,50,'入水 X'),z:num(hit.z,-50,50,'入水 Z'),time:num(hit.time,0,120,'入水时间'),strength:num(hit.strength??1,0,3,'入水强度')};
  });
  return s;
}

export function repeats(data) {
  const out=list(data,0,2,'阵列').map(r=>{
    fields(r,['count','angle','axis','step','pivot','space'],'阵列');
    if(!['x','y','z'].includes(r.axis??'y'))throw Error('旋转轴应为 x、y 或 z。');
    if(!['local','assembly'].includes(r.space??'local'))throw Error('阵列坐标应为 local 或 assembly。');
    const m={...(r.space==='assembly'&&{space:r.space}),count:num(r.count,1,FORM_LIMITS.copies,'重复次数',true),
      step:vec(r.step??[0,0,0],500,'阵列位移'),axis:r.axis??'y',
      pivot:vec(r.pivot??[0,0,0],500,'阵列中心'),angle:num(r.angle??0,-360,360,'单次角度')};
    if(m.count>1&&m.step.every(n=>!n)&&m.angle%360===0)throw Error('阵列间距或旋转角应非零。');
    return m;
  });
  if(copiesOf({repeat:out})>FORM_LIMITS.copies)throw Error('单件两组阵列相乘最多 '+FORM_LIMITS.copies+' 份。');
  return out;
}
export const copiesOf=o=>(o.repeat?.reduce((n,r)=>n*r.count,1)??1)*(o.scatter?.count??o.along?.count??1);
export const SCATTER_FIELDS={
  count:['散布数量',1,128,1,8],seed:['随机种子',1,10000,1,51],spin:['随机朝向',0,180,.5,180],
  size:['尺寸浮动',0,.8,.01,.17],clearance:['最小间隔',0,50,.01,.4]
};
export function scatterOptions(data) {
  const params=options(data,SCATTER_FIELDS,['spread','tints','enabled','tile'],'散布参数');
  if(data.tile!==undefined&&data.tile!==''){
    if(!partId(data.tile))throw Error('请提供有效的散布地形 ID。');
    params.tile=data.tile;
  }
  params.spread=vec(data.spread||[5,0,4],200,'散布半径');
  if(params.spread.some(n=>n<0))throw Error('随机半径应为非负。');
  params.tints=list(data.tints||[],0,16,'配色').map(c=>{
    if(typeof c!=='string'||!/^#[0-9a-f]{6}$/i.test(c))throw Error('散布配色需要六位十六进制颜色。');return c;
  });
  return params;
}
export function floatSettings(p){
  fields(p,['water','draft','rock','drift','release'],'漂浮');
  if(!partId(p.water))throw Error('请选择水面 ID。');
  if(p.release&&!['follow','ballistic'].includes(p.release))throw Error('未知入水方式。');
  return {water:p.water,...(p.release==='ballistic'&&{release:'ballistic'}),draft:num(p.draft??.37,0,1,'吃水比'),rock:num(p.rock??1,0,3,'起伏'),
    drift:num(p.drift??.11,0,2,'漂移幅度')};
}

const regionCache=new Map();
export function regionData({profile,detail}) {
  const key=detail+'|'+profile;
  if(!regionCache.has(key)){
    if(regionCache.size>=96)regionCache.delete(regionCache.keys().next().value);
    regionCache.set(key,profileRegions(profile,detail));
  }
  return regionCache.get(key);
}
export function formData(type,p={},shape) {
  const o={};
  if(p.courses!==undefined){
    if(type!=='extrude')throw Error('实体铺砌需要轮廓拉伸。');
    const value=courseSettings(p.courses);
    if(value)o.courses=value;
  }
  if(FORM_TYPES.includes(type)){
    o.profile=p.profile??DEFAULT_PROFILE[type];
    o.detail=num(p.detail??10,2,48,'曲线分段',true);
    const regions=regionData(o);
    if(type==='revolve'&&regions.some(r=>[r.outer,...r.holes].some(l=>l.some(([x])=>x< -1e-8))))
      throw Error('旋转截面的 X 为半径，必须大于或等于 0。');
    if(type==='extrude'){
      o.bevel=num(p.bevel??0,0,.5,'倒角');
      if(p.rake!==undefined)o.rake=num(p.rake,-8,8,'纵向倾斜');
    }
    if(type==='sweep'){
      o.rail=list(p.rail??DEFAULT_RAIL,2,96,'空间路径').map(pt=>vec(pt,500,'路径点'));
      for(let i=1;i<o.rail.length;i++)if(Math.hypot(...o.rail[i].map((n,k)=>n-o.rail[i-1][k]))<.0001)
        throw Error('路径相邻点不能重合。');
      o.frame=p.frame??'transport';
      if(!['transport','level'].includes(o.frame))throw Error('截面姿态需要 transport 或 level。');
      o.smooth=flag(p.smooth??true,'平滑路径');
      o.twist=num(p.twist??0,-1440,1440,'总扭转');
      o.endScale=num(p.endScale??1,.01,10,'末端倍率');
    }
  }
  if(p.repeat!==undefined) {
    if(![...STATIC_TYPES,'assembly'].includes(type))throw Error('阵列仅支持静态造型与组件。');
    const repeat=repeats(p.repeat);
    if(repeat.length)o.repeat=repeat;
  }
  if(type==='assembly'){
    if(!partId(p.source))throw Error('请选择可用组件。');
    o.source=p.source;
    o.params=list(p.params??[],0,24,'组件参数').map(param=>{
      fields(param,['key','value'],'组件参数');
      if(!partId(param.key))throw Error('组件参数名称无效。');
      return {key:param.key,value:num(param.value,-10000,10000,'组件参数')};
    });
  }
  if(p.along&&p.along.track!=='') {
    const a=p.along;
    fields(a,['track','count','start','end','align','level','tints','path','offset','size','spin','seed'],'沿线阵列');
    if(![...STATIC_TYPES,'assembly'].includes(type)||!partId(a.track))throw Error('沿线阵列需要造型和有效路径。');
    const start=num(a.start??0,0,1,'沿线起点');
    const align=a.align??'none';
    if(!['none','yaw','tangent','span'].includes(align))throw Error('沿线朝向无效。');
    const tints=scatterOptions({tints:a.tints}).tints;
    o.along={track:a.track,count:num(a.count??8,1,256,'沿线数量',true),start,end:num(a.end??1,start,1,'沿线终点'),align,tints};
    if(a.path!==undefined&&a.path!==''){
      if(!partId(a.path))throw Error('请提供地表路径 ID。');
      o.along.path=a.path;
      o.along.offset=num(a.offset??0,-500,500,'路径侧移');
    }else if(a.offset)throw Error('路径侧移需绑定地表路径。');
    if(a.seed!==undefined||a.spin!==undefined||a.size!==undefined){
      if(align==='span'&&(a.spin||a.size))throw Error('固定标高时请先清零随机尺寸和角度。');
      o.along.seed=num(a.seed??1,1,99999,'阵列种子',true);
      o.along.size=num(a.size??0,0,.8,'阵列尺寸浮动');
      o.along.spin=num(a.spin??0,0,180,'阵列随机朝向');
    }
    if(align==='span'){
      if(p.buoy?.water)throw Error('支撑阵列需要固定标高，请先取消水面跟随。');
      o.along.level=num(a.level??0,-500,500,'支撑标高');
    }
    if(copiesOf(o)>FORM_LIMITS.copies)throw Error('沿线总实例数超过上限。');
  }
  if(p.scatter&&p.scatter.enabled!==false) {
    if(o.along)throw Error('沿线阵列与随机散布请二选一。');
    if(![...STATIC_TYPES,'assembly'].includes(type))throw Error('散布需要基础造型或组件。');
    o.scatter=scatterOptions(p.scatter);
    if(copiesOf(o)>FORM_LIMITS.copies)throw Error('阵列与散布相乘最多 '+FORM_LIMITS.copies+' 份。');
  }
  if(p.buoy&&p.buoy.water!==''){
    if(![...STATIC_TYPES,'assembly'].includes(type))throw Error('漂浮需要基础造型或组件。');
    o.buoy=floatSettings(p.buoy);
  }
  if(p.collider!==undefined&&p.collider!=='off'){
    if(!STATIC_TYPES.includes(type)||!COLLIDERS.includes(p.collider))throw Error('碰撞体需要独立的静态造型。');
    if(o.repeat||o.scatter||o.along)throw Error('请对独立部件设置碰撞体，阵列暂不参与接触。');
    o.collider=p.collider;
  }
  if(FABRICS.includes(type)){
    o.sim=simOptions(type,p.sim);
    if(type==='cloth'&&o.sim.solver==='nedo'&&(o.sim.resolution+1)*(clothRows({shape,sim:o.sim})+1)>FORM_LIMITS.neuralPoints)
      throw Error('NeDO 辅助限 324 个顶点，请降低网格细分或缩短布长。');
  }
  if(type==='water')o.surface=surfaceOptions(p.surface);
  if(p.anchor&&p.anchor!=='native') {
    if(!STATIC_TYPES.includes(type)||type==='sweep'||!['base','center'].includes(p.anchor))throw Error('该部件使用原始轴心。');
    o.anchor=p.anchor;
  }
  if(p.graphic!==undefined){
    if(!['box','extrude'].includes(type))throw Error('贴花需使用立方体或轮廓拉伸。');
    const art=graphicData(p.graphic);
    if(art)o.graphic=art;
  }
  if(p.pbr!==undefined){
    if(!supportsSurface({type}))throw Error('当前部件使用独立材质。');
    const settings=materialSettings(p.pbr);
    if(settings)o.pbr=settings;
  }
  return o;
}

export const formKeys=['courses','rake','anchor','graphic','along','scatter','buoy','pbr','profile','detail','bevel','rail','frame','smooth','twist','endScale','repeat','collider','source','params','sim','surface'];
export function checkFormEdit(type,edit) {
  for(const field of formKeys){
    if(!Object.hasOwn(edit,field))continue;
    const ok=field==='anchor'?STATIC_TYPES.includes(type)&&type!=='sweep':field==='graphic'?['box','extrude'].includes(type):field==='pbr'?supportsSurface({type}):['profile','detail'].includes(field)?FORM_TYPES.includes(type):
      ['along','repeat','scatter','buoy'].includes(field)?[...STATIC_TYPES,'assembly'].includes(type):
      field==='collider'?STATIC_TYPES.includes(type):
      ['bevel','courses','rake'].includes(field)?type==='extrude':field==='sim'?FABRICS.includes(type):
      field==='surface'?type==='water':['source','params'].includes(field)?type==='assembly':type==='sweep';
    if(!ok)throw Error(field+' 不适用于 '+type+'。');
  }
}

// Bound the expanded draw cost before allocating buffers; repeated shapes share
// GPU buffers but still cost rasterization time. Intentionally conservative.
export function estimatePart(o){
  const p=o.shape;
  let cost={box:p?588:12,sphere:2*p*p,cylinder:144,cone:100,torus:576,vase:18800,grove:48960}[o.type]||0;
  if(FORM_TYPES.includes(o.type)){
    const n=regionData(o).reduce((total,r)=>total+r.outer.length+r.holes.reduce((s,h)=>s+h.length+2,0),0);
    cost=n*(o.type==='extrude'?o.bevel?18:4:o.type==='revolve'?2*Math.max(6,Math.ceil(p/4))+2:
      2*(o.rail.length-1)*(o.smooth?o.detail:1)+2);
  }
  if(o.courses)cost+=courseLayout(o,regionData(o)).faces;
  return cost*copiesOf(o);
}
