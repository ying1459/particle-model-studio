import { fields, list, num, partId } from './form-tools.js';

// Metres, Y up. The lattice, platforms, strokes and distribution regions all
// live in part space; moving a tile never changes its random field.
export const LAND_FIELDS={
  length:['纵深 / 米',.5,1200,.1,24], resolution:['长边细分',16,768,1,112],
  seed:['地貌种子',1,99999,1,1],relief:['扰动高度',0,160,.01,.55], period:['主波长',.05,500,.05,9],
  octaves:['细节层数',1,10,1,6],persistence:['细节强度',0,.85,.01,.48],ridge:['锐脊',0,1,.01,.12],
  warp:['扭曲',0,2,.01,.22],stretch:['拉伸',.1,12,.05,1],bearing:['走向 / °',-180,180,.5,0],
  erosion:['水蚀强度',0,1,.01,0],talus:['碎石休止角 / °',9,90,.5,42],
  strata:['岩层间距 / 米',.03,50,.01,1.65],dip:['岩层倾角 / °',-84,84,.5,14],snowDrift:['背风积雪',-1,1,.01,0],
  microDetail:['实拍肌理',0,1,.01,0],textureScale:['纹理尺度',.2,6,.01,1],
  grain:['表面颗粒',0,2,.01,.55],cliff:['露岩坡度 / °',0,90,.5,43],
  snowLine:['雪线高度',-500,500,.1,20],snowFade:['过渡 / 米',.01,150,.01,6],snowSlope:['积雪坡度 / °',0,90,.5,46]
};
export const REGION_FIELDS={
  x:['中心 X',-800,800,.01,0],z:['中心 Z',-800,800,.01,0],
  width:['范围宽',0,1600,.01,0],length:['范围深',0,1600,.01,0],angle:['朝向 / °',-360,360,.5,0],
  feather:['羽化 / 米',0,400,.01,0]
};
export const PAD_FIELDS={...REGION_FIELDS,width:['场地宽',.02,1600,.01,4],length:['场地深',.02,1600,.01,4],
  height:['标高 / 米',-500,500,.01,0],feather:['羽化 / 米',0,400,.01,1]};
export const PATH_FIELDS={
  width:['带宽 / 米',.02,300,.01,1],feather:['羽化 / 米',0,60,.01,.3],cut:['升降 / 米',-100,100,.01,0]
};
export const ZONE_FIELDS={...REGION_FIELDS,
  share:['分区占比 / %',.1,100,.1,10],scale:['分区倍率',.1,3,.01,1]};
export const LEAF_FORMS={oak:'栎叶枝簇',ash:'羽状复叶',pine:'针叶枝簇',blade:'单片弯叶'};
export const GROWTH_FIELDS={
  forkAngle:['主枝张角 / °',10,88,.5,52],branchDensity:['分枝密度',.28,1,.01,.9],
  sinuosity:['枝条弯曲',0,2,.01,1],upturn:['向光生长',0,3,.01,1]
};
export const isBranchingTree=kind=>kind==='evergreen'||kind==='deciduous';
export const isTree=kind=>kind==='spire'||kind==='crown'||isBranchingTree(kind);
export const COVER_FIELDS={
  ...REGION_FIELDS,count:['投放上限',1,300000,1,800],seed:['散布种子',1,99999,1,1],detail:['几何精度',1,4,1,1],
  size:['高度 / 米',.005,120,.005,.32],variation:['高低变化',0,.98,.01,.38],spread:['横向倍率',.05,10,.01,1],
  slope:['最大坡度 / °',0,90,.5,55],minY:['最低标高',-800,800,.01,-800],maxY:['最高标高',-800,800,.01,800],
  cluster:['成簇',0,1,.01,.18],patch:['簇间距',.02,200,.01,3.4],wind:['风响应',0,3,.01,.6],
  trunk:['枝下高比例',0,.82,.01,.21],fullness:['冠层厚度',.12,1.8,.01,1],
  leafSize:['叶片尺度',.22,2,.01,1],breakup:['枝冠疏密变化',0,1,.01,.52],
  crownBias:['上部扩冠',-1,1,.01,0],windAngle:['风向 / °',-180,180,.5,22],
  lean:['倾斜',0,1,.01,.12],sink:['埋入比例',0,1,.01,0]
};
export const GROWTH={blade:'条叶',meadow:'弧叶草甸',bloom:'花序',reed:'分枝穗',deciduous:'阔叶树 · EZ-Tree',evergreen:'针叶树 · EZ-Tree',spire:'针叶分枝',crown:'阔叶分枝',crag:'碎岩'};
export const LAND_LIMITS={axis:33,pads:32,paths:16,segments:160,layers:32,zones:16,
  samples:1500000,attempts:520000,triangles:15600000,tiles:12,groups:80};
// Upper bounds per placement, including leaf sprays, independent of masks.
export const COVER_COST={blade:[12,18,27,60],meadow:[12,18,27,60],bloom:[9,18,27,72],reed:[13,25,45,67],spire:[66,362,1440,11200],crown:[72,640,23600,62000],deciduous:[96,960,12000,62000],evergreen:[96,576,1440,8960],crag:[20,80,320,1280]};
const color=(v,fallback)=>{
  if(v===undefined)return fallback;
  if(typeof v!=='string'||!/^#[a-f0-9]{6}$/i.test(v))throw Error('地形颜色使用 #rrggbb。');
  return v;
};
function flag(v,d){
  if(v===undefined)return d;
  if(typeof v!=='boolean')throw Error('地形开关应为布尔值。');
  return v;
}
function checked(o,specs,keys,label){
  fields(o,[...Object.keys(specs),...keys],label);
  return Object.fromEntries(Object.entries(specs).map(([key,[name,min,max,step,d]])=>
    [key,num(o[key]===undefined?d:o[key],min,max,name,step===1)]));
}
const named=(o,label)=>({name:String(o.name||label).trim().slice(0,40)||label,enabled:flag(o.enabled,true)});
export function coverZone(input,index=0){
  const props=checked(input,ZONE_FIELDS,['name','enabled','oval'],'分区');
  return {...named(input,'分区 '+(index+1)),...props,oval:flag(input.oval,false)};
}
// Secondary regions split one candidate budget. Disabled zones return
// their own share to the main region, without shifting the other shares.
export function remainingShare(zones=[]){
  return Math.round((100-zones.reduce((sum,p)=>sum+p.share,0))*1e8)/1e8;
}
export function landCover(input){
  const botanical=isBranchingTree(input?.kind);
  const specs=botanical?{...COVER_FIELDS,...GROWTH_FIELDS}:COVER_FIELDS;
  const props=checked(input,specs,['kind','color','accent','barkColor','oval','name','enabled','respect','zones',...(botanical?['leafStyle']:[])],'覆盖层');
  if(botanical){
    const style=input.leafStyle===undefined?(input.kind==='evergreen'?'pine':'oak'):input.leafStyle;
    if(typeof style!=='string'||!Object.hasOwn(LEAF_FORMS,style))throw Error('请选择有效的叶片形态。');
    props.leafStyle=style;
  }
  const {kind}=input;
  if(typeof kind!=='string'||!Object.hasOwn(GROWTH,kind))throw Error('请选择有效的生长类型。');
  if(props.minY>props.maxY)throw Error('覆盖层最低标高高于最高标高。');
  const zones=list(input.zones===undefined?[]:input.zones,0,LAND_LIMITS.zones,'分区').map(coverZone);
  if(remainingShare(zones)<0)throw Error('同层分区的占比合计应不超过 100%。');
  if(zones.some(z=>props.size*z.scale>120))throw Error('分区倍率与覆盖层高度的乘积超过 120 米。');
  return {...named(input,GROWTH[kind]),kind,...props,...(zones.length&&{zones}),oval:flag(input.oval,false),respect:flag(input.respect,true),
    color:color(input.color,'#566837'),accent:color(input.accent,'#aeb361'),barkColor:color(input.barkColor,'#594433')};
}
// A kind switch changes only the prototype. All scatter, placement,
// exclusion, growth and colour edits still belong to the same layer.
export function changeCoverKind(layer,kind){
  if(kind===layer.kind)return layer;
  const next={...layer,kind};
  if(isBranchingTree(kind)){
    next.leafStyle=kind==='evergreen'?'pine':'oak';
    for(const [field,spec] of Object.entries(GROWTH_FIELDS))next[field]??=spec[4];
  }else{
    delete next.leafStyle;
    for(const field of Object.keys(GROWTH_FIELDS))delete next[field];
  }
  return next;
}

// Explicit, reversible migration; opening an old file never changes it.
export function growCover(layer){
  const kind=layer.kind==='blade'?'meadow':layer.kind==='spire'?'evergreen':layer.kind==='crown'?'deciduous':null;
  return kind?changeCoverKind(layer,kind):layer;
}
function landPad(p){
  const props=checked(p,PAD_FIELDS,['name','enabled','level','clear','oval'],'整地');
  return {...named(p,'场地'),...props,level:flag(p.level,true),clear:flag(p.clear,true),oval:flag(p.oval,false)};
}
function landPath(p,index){
  const props=checked(p,PATH_FIELDS,['id','name','enabled','clear','color','points','paint'],'地表笔划');
  const points=list(p.points,2,64,'地表路径').map(pair=>list(pair,2,2,'XZ 坐标').map(v=>num(v,-1000,1000,'XZ')));
  const id=p.id===undefined?'stroke-'+(index+1):p.id;
  if(!partId(id))throw Error('地表路径 ID 请使用字母、数字、短横线或下划线。');
  return {id,paint:flag(p.paint,true),...named(p,'地表笔划'),...props,clear:flag(p.clear,true),color:color(p.color,'#856a4c'),points};
}
export function normalizeLand(input={}){
  const t=checked(input,LAND_FIELDS,['heights','rock','snow','snowColor','pads','paths','layers'],'地形');
  const {axis}=LAND_LIMITS,grid=input.heights===undefined?[[0,0,0],[0,0,0],[0,0,0]]:input.heights;
  const heights=list(grid,2,axis,'高程行').map(row=>list(row,2,axis,'高程列').map(h=>num(h,-500,500,'高程')));
  if(heights.some(row=>row.length!==heights[0].length))throw Error('高程网格每行列数应相同。');
  const entries=(key,label,fn)=>list(input[key]===undefined?[]:input[key],0,LAND_LIMITS[key],label).map(fn);
  const paths=entries('paths','路径',landPath);
  if(new Set(paths.map(p=>p.id)).size!==paths.length)throw Error('地表路径 ID 重复。');
  if(paths.reduce((n,p)=>n+p.points.length-1,0)>LAND_LIMITS.segments)throw Error('地表路径总段数超限。');
  return {...t,heights,rock:color(input.rock,'#756f67'),snow:flag(input.snow,false),snowColor:color(input.snowColor,'#f1f6fb'),
    pads:entries('pads','场地',landPad),paths,layers:entries('layers','覆盖层',landCover)};
}
export function landSteps(width,t){
  const k=t.resolution/Math.max(width,t.length);
  return [Math.max(8,Math.round(width*k)),Math.max(8,Math.round(t.length*k))];
}
export function landBudget(objects,measure){
  let samples=0,attempts=0,triangles=0,tiles=0,groups=0;
  for(const o of objects){
    if(o.type!=='terrain')continue;
    const t=o.terrain,[nx,nz]=landSteps(o.shape,t);
    tiles++;samples+=(nx+1)*(nz+1);triangles+=2*nx*nz;
    for(const layer of t.layers){
      if(!layer.enabled)continue;
      groups++;attempts+=layer.count;triangles+=layer.count*COVER_COST[layer.kind][layer.detail-1];
    }
  }
  const stats={samples,attempts,triangles,tiles,groups};
  // Validate hard allocation ceilings before running any optional
  // placement pass. Only a triangle estimate can be refined by masks.
  for(const key of ['tiles','groups','samples','attempts','triangles']){
    if(key==='triangles'&&triangles>LAND_LIMITS.triangles&&measure){
      stats.candidateTriangles=triangles;
      const fit=measure(objects);
      stats.triangles=fit.triangles;
      stats.placed=fit.placed;
    }
    const v=stats[key];
    if(v<=LAND_LIMITS[key])continue;
    const label={samples:'网格顶点',attempts:'投放量',triangles:'三角面预估',tiles:'地形块',groups:'覆盖层'}[key];
    throw Error('地形预算超限：'+label+' '+v+' / '+LAND_LIMITS[key]+'。请减少细分、覆盖精度或投放数量。');
  }
  return tiles?{landscape:stats}:{};
}
