import { blankModel, normalizeModelingRecipe } from './modeling-recipe.js';
import { documentScope } from './studio-session.js';
import { sceneLinks } from './scene-links.js';
import { editWorld, worldLayers } from './world-layers.js';

// A source project is read-only. Importing is a graph operation, not loading
// the source scene and then attempting to reconstruct the destination.
export const LAYER_LABELS={sky:'天空与云',surface:'地表与水面',ridges:'远山',skyline:'天际线',foliage:'前景',lighting:'主光与补光',transport:'日光与空气'};
const layerFields={
  sky:[['sky','zenith','horizonColor','sunTint','cloudTint','solarRadius','cloudScale','cloudLight'],['atmosphere','sunX','sunY','clouds','wind','glow','backdrop','turbidity','skyRadiance','cloudBase','cloudDepth','cloudMass','cloudDetail']],
  surface:[['surface','level','waterTint','waterBody','waterMirror'],['waves']],
  ridges:[['ridges','heading','ridgeDistance','valleyOffset','ridgeTint'],['mountains','seed','haze']],
  skyline:[['skyline','heading','cityDistance','cityHeight','cityTint'],['lights','seed']],
  foliage:[['foliage'],['branch']],
  // Light response is portable. Spatial probe bounds, geometry, camera,
  // exact illuminant direction and the luminaires are separate decisions.
  transport:[[],['pipeline','daylight','skyVisibility','skyBend','bouncedSun','bounceCache','bounceOcclusion','bounceLength','leafLight','sunTemperature',
    'cloudCast','mistCast','groundDamp','dampRise','rainWear','lichen','airLight','airForward','airDensity','airCurve','airBanks','airSky','airStart','airReach',
    'airHeight','airLevel','airRipple','airScale','airSpeed','softness','occlusion','reflectionGain']],
  lighting:[[],['environment','lightAngle','sunTilt','shadowSpan','shadowLead','cloudShade','shadeSize','shadeBias','shadeShift','lightPower','fillPower','rimPower','sunX','sunY','exposure']]
};
const check=(ok,msg)=>{if(!ok)throw Error(msg);};
// A static bake is a read-only view of the current frame. Unlike taking
// editable objects it must *not* append a route, anchor or terrain just
// because the selected object uses it. Resolve transforms on the full set.
export function meshSelection(model,only=null,origin=null){
  const ids=only==null?null:Array.isArray(only)?only:[only];
  if(ids&&(!ids.length||new Set(ids).size!==ids.length))throw Error('请指定不重复的可见部件。');
  const visible=model.objects.filter(o=>o.visible);
  if(ids)for(const id of ids)if(!visible.some(o=>o.id===id))throw Error('部件不存在或已隐藏：'+id);
  const include=ids?visible.filter(o=>ids.includes(o.id)):visible;
  if(!include.length)throw Error('请先选择一个可见部件。');
  const anchor=origin??(Array.isArray(only)?'base':ids?'center':'world');
  if(!['base','world','center'].includes(anchor))throw Error('请选择底部中心、原点或几何中心。');
  return {include,anchor};
}
export function readPartsSource(doc){
  check(doc?.format==='particle-model-studio-project'&&doc.schemaVersion===1&&documentScope(doc)==='modeling',
    '请选择独立建模工程（.pms）。底片与粒子图谱请使用效果库。');
  return normalizeModelingRecipe(doc.modeling);
}
function choose(all,requested,label){
  check(Array.isArray(requested)&&requested.every(id=>all.some(item=>item.id===id))&&new Set(requested).size===requested.length,
    label+'编号无效或重复。');
  return new Set(requested);
}
export function selectionGraph(source,{ids=[],lights=[],volumes=[],layers=[]}={}){
  const objects=choose(source.objects,ids,'部件'),fixtures=choose(source.fixtures||[],lights,'灯具');
  const fog=choose(source.volumes||[],volumes,'雾体');
  check(Array.isArray(layers)&&layers.every(k=>Object.hasOwn(LAYER_LABELS,k))&&new Set(layers).size===layers.length,'环境分层无效。');
  const components=new Set(),assets=new Set(),required=new Map();
  const links=sceneLinks(source);
  function collect(ref){
    const {target,to,from}=ref;
    if(target==='component')components.add(to);
    if(target==='asset')assets.add(to);
    if(target!=='object'||objects.has(to))return;
    required.set(to,from);objects.add(to);
  }
  for(const ref of links)if(ref.source==='light'&&fixtures.has(ref.from))collect(ref);
  // Set iteration includes newly discovered guides and handles (transitive).
  for(const id of objects)for(const ref of links)if(ref.source==='object'&&ref.from===id)collect(ref);
  return {objects,fixtures,fog,components,assets,required,layers};
}
function allocate(list,used,limit=80){
  const map=new Map();
  for(const key of list){
    let value=key,i=1;
    while(used.has(value)){
      const suffix='-'+(++i);
      value=key.slice(0,limit-suffix.length)+suffix;
    }
    used.add(value);map.set(key,value);
  }
  return map;
}
const idsOf=(items=[])=>new Set(items.map(item=>item.id));
function translate(vector,offset){
  return vector.map((v,k)=>{
    const w=v+offset[k];
    check(Number.isFinite(w)&&Math.abs(w)<=500,'偏移后的坐标超出 ±500 米。');
    return w;
  });
}
function importTable(base,source,selected,reuse,avoid=[]){
  const result=(base||[]).slice(),mapping=new Map(),used=new Set([...idsOf(result),...avoid]);
  for(const item of source||[]){
    if(!selected.has(item.id))continue;
    const previous=result.find(row=>reuse(row,item));
    if(previous){mapping.set(item.id,previous.id);continue;}
    const id=allocate([item.id],used).get(item.id);
    mapping.set(item.id,id);
    result.push({...item,id});
  }
  return {result,mapping};
}
export function takeParts(destination,source,options={},reservedAssets=[]){
  const base=destination||blankModel('orbit');
  const {objects,fixtures,fog,components,assets,required,layers}=selectionGraph(source,options);
  check(objects.size+fixtures.size+fog.size+layers.length>0,'请至少选一个部件、灯具、雾体或环境层。');
  const offset=options.offset??[0,0,0];
  check(Array.isArray(offset)&&offset.length===3&&offset.every(v=>Number.isFinite(v)&&Math.abs(v)<=1000),'偏移需要三个有限坐标。');
  const objectMap=allocate(objects,idsOf(base.objects));
  const fixtureMap=allocate(fixtures,idsOf(base.fixtures));
  const volumeMap=allocate(fog,idsOf(base.volumes));
  const defs=importTable(base.components,source.components,components,
    (a,b)=>a.name===b.name&&JSON.stringify({...a,id:b.id})===JSON.stringify(b));
  const files=importTable(base.assets,source.assets,assets,(a,b)=>a.dataUrl===b.dataUrl,reservedAssets);
  const imported=source.objects.filter(o=>objects.has(o.id)).map(o=>{
    const item=structuredClone(o);
    item.id=objectMap.get(o.id);
    if(item.asset)item.asset=files.mapping.get(item.asset);
    if(item.source)item.source=defs.mapping.get(item.source);
    // A tracked object's position is an offset from its guide, not an
    // absolute coordinate. Moving both would translate the mesh twice.
    if(item.motion?.track)item.motion.track=objectMap.get(item.motion.track);
    else if(item.along){
      item.along.track=objectMap.get(item.along.track);
      if(item.along.align==='span')item.along.level+=offset[1];
    }else{
      if(item.scatter?.tile){
        item.scatter.tile=objectMap.get(item.scatter.tile);
        item.position=translate(item.position,[offset[0],0,offset[2]]);
      }else item.position=translate(item.position,offset);
      if(item.motion)item.motion.to=translate(item.motion.to,offset);
    }
    if(item.buoy)item.buoy.water=objectMap.get(item.buoy.water);
    for(const h of item.sim?.handles||[])h.target=objectMap.get(h.target);
    return item;
  });
  const lamps=(source.fixtures||[]).filter(l=>fixtures.has(l.id)).map(l=>({
    ...l,id:fixtureMap.get(l.id),position:translate(l.position,offset),
    ...(l.target&&{target:translate(l.target,offset)}),...(l.gobo&&{gobo:objectMap.get(l.gobo)})
  }));
  const mist=(source.volumes||[]).filter(v=>fog.has(v.id)).map(v=>({
    ...v,id:volumeMap.get(v.id),position:translate(v.position,offset)
  }));
  const preferred=options.ids?.map(id=>objectMap.get(id))||[];
  const next={...base,objects:[...base.objects,...imported],
    components:defs.result,assets:files.result,fixtures:[...(base.fixtures||[]),...lamps],
    volumes:[...(base.volumes||[]),...mist],
    selected:preferred.find(id=>imported.find(o=>o.id===id)?.visible)||preferred[0]||base.selected};
  if(layers.length){
    const world=editWorld(next),donor=worldLayers(source);
    for(const name of layers){
      const [layerKeys,sceneKeys]=layerFields[name];
      for(const k of layerKeys)world[k]=donor[k];
      for(const k of sceneKeys)next[k]=source[k];
    }
  }
  // Validate definitions, frame controls, budgets and all cross-references
  // as a single candidate. Neither input is modified on failure.
  const scene=normalizeModelingRecipe(next);
  const ids=Object.fromEntries(objectMap);
  const report={objects:imported.length,dependencies:[...required.keys()],ids,lights:lamps.length,volumes:mist.length,
    addedAssets:files.result.length-(base.assets?.length||0),addedComponents:defs.result.length-(base.components?.length||0),
    renamed:[...objectMap].filter(([a,b])=>a!==b).length,layers};
  return {scene,report};
}
