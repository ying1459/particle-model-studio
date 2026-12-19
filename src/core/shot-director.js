import { fitDaylight,daylightSummary,checkDayFit } from './day-fit.js';
import { COURSE_FIELDS,COURSE_LIMIT } from './cladding.js';
import { landChanges } from './elevation.js';
import { LAND_FIELDS, PAD_FIELDS, PATH_FIELDS, COVER_FIELDS, GROWTH_FIELDS, LEAF_FORMS, ZONE_FIELDS, GROWTH, LAND_LIMITS } from './landform.js';
import {
  CURVE_FIELDS, MODEL_LIMIT, MODEL_PRESETS, MODEL_TYPES, MODEL_SIZES, validModelSize, ENV_FIELDS, SHOT_FIELDS, SHAPE_FIELDS, STAGE_FIELDS, MODEL_FINISHES, STAGE_LOOKS, SKIES, relight,
  makeModelObject, modelingPreset, blankModel, AIM_FIELD, normalizeModelingRecipe
} from './modeling-recipe.js';
import { VOLUME_FIELDS, VOLUME_LIMIT, AIR_FIELDS, SCULPT_FIELDS, SCULPT_STYLES, SCULPT_COLORS, TOUCH_FIELDS, TOUCH_MOTIONS, TOUCH_COLORS, TRACK_LIMIT, TOUCH_BUDGET } from './surface-response.js';
import { LENS_FIELDS, PATTERNS, MATERIAL_FIELDS, STUDIO_PIPELINES } from './scene-look.js';
import { SCATTER_FIELDS, formKeys, checkFormEdit, FORM_LIMITS, STATIC_TYPES, FORM_TYPES, ANCHORS, SIM_FIELDS, SURFACE_FIELDS, DEFAULT_RAIL, DEFAULT_PROFILE } from './form-tools.js';
import { verifyBudget, KIT_FORMAT } from './assembly-kit.js';
import { actorAt, shotAt } from './scene-motion.js';
import { applyWorldSettings, worldLayers, WORLD_DEFAULTS, WORLD_FIELDS, SKY_TYPES, WORLD_SURFACES, WORLD_TOGGLES, WORLD_COLORS } from './world-layers.js';
import { DRAFT_TOOLS, WORKPLANES, draftPart } from './draft-tools.js';
import { placeParts, ALIGNMENT } from './placement.js';
import { unpackParts } from '../modeling/unpack.js';
import { sceneLinks } from './scene-links.js';
import { COMPOSITIONS, composeShot, retimeShot } from './shot-composition.js';
import { sceneTimeline } from './studio-transport.js';

export function sceneCatalog() {
  const fields = specs => Object.fromEntries(Object.entries(specs).map(([key,[label,min,max,step]])=>
    [key,{label,min,max,step}]));
  return {
    version:1,
    support:'Check a feature separately: scene_catalog({support:"GI"}) or director.js --support GI. A near match is not full support.',
    axes:'metres, Y up, +X forward for built-in actors. Euler rotation in degrees. Time in seconds. Frame 1 is time 0.',
    start:{blank:true},
    bounce:'Physical daylight: bouncedSun sets one-bounce strength, bounceLength is metres. bounceOcclusion 0..1 checks the path against a static occupancy field. bounceCache 0=per surface sample, 1=hybrid (use light grid for foliage and fast playback), 2=trilinear grid. Tighten skySpan for small obstacles. No recursive bounce.',
    dayFit:{help:'One-shot fit for outdoor receiver coverage after place/compose. dayFit:{} uses the camera frustum at its target. dayFit:{subject:"id",margin:1.24} uses measured bounds. Enables physical + daylight, sets probe, skySpan, farSpan, shadowSpan, shadowLead; no scene or light style is loaded.'},
    place:{sides:ALIGNMENT,help:'Ordered, one-shot placement by measured bounds at the selected frame. E.g. place:[{id:"block",side:"ground"},{id:"part",reference:"block",side:"above",gap:.1}]. Optional size:[x,y,z] sets local dimensions in metres before positioning. Not a persistent constraint.'},
    unpack:'{id} separates a static assembly, array or compatible drawing into editable native parts. {id,copy:3} extracts just the 3rd member of a linear array. Rejects shear and linked or animated targets. Old drawing finishes and minor irregularities are approximated.',
    draw:{tools:DRAFT_TOOLS,planes:Object.keys(WORKPLANES),help:'draw:[{id,kind,plane:"xz"|"xy"|"zy",points:[[u,v],...],level,height,radius,smooth}]. New IDs only. Use objects with matching IDs for materials, arrays or motions on the same draw call. Metres along plane axes; level sets elevation, height extrudes along the positive normal. Box corners, cylinder centre and rim, extrude outline or sweep path. Edit results as native objects.'},
    world:{defaults:WORLD_DEFAULTS,sky:SKY_TYPES,surface:WORLD_SURFACES,toggles:WORLD_TOGGLES,colors:WORLD_COLORS,fields:fields(WORLD_FIELDS),
      help:'Patch world independently of geometry and camera. For physical outdoor light use set:{pipeline:"physical",daylight:1,lightAngle:-55,sunTilt:31} and optionally world:{sky:"weather"}. With daylight:0, environment:true for basic sun, false for studio lighting. Legacy templates are opt-in only.'},
    templates:Object.entries(MODEL_PRESETS).map(([id,label])=>({id,label,legacy:true,
      objects:modelingPreset(id).objects.map(o=>({id:o.id,type:o.type}))})),
    objects:Object.entries(MODEL_TYPES).map(([type,label])=>{
      const [parameter,min,max,step,initial]=SHAPE_FIELDS[type];
      return {type,label,shape:{parameter,min,max,step,initial}};
    }),
    settings:fields({...ENV_FIELDS,aimHeight:AIM_FIELD,...SHOT_FIELDS,...STAGE_FIELDS,...LENS_FIELDS,...AIR_FIELDS}), sizes:MODEL_SIZES, limit:MODEL_LIMIT,
    looks:{...SKIES,...Object.fromEntries(Object.entries(STAGE_LOOKS).map(([id,entry])=>[id,entry.label]))},
    finishes:MODEL_FINISHES,
    volumes:{fields:fields(VOLUME_FIELDS),limit:VOLUME_LIMIT,help:'Physical pipeline only. volumes:[{id,position,extent,rotation,color,density,cover}]. extent full lengths in metres; removeVolumes:[id]. Depth clipped and lit in 3D.'},
    curves:{fields:fields(CURVE_FIELDS),help:'curves:{field:[{time,value}]} in seconds, 1 to 48 keys in increasing order. Two keys interpolate linearly, matching values hold, reversals ease. touchTime controls recorded contacts only, airTime the ink atmosphere independently. [] removes one field.'},
    inkWash:'set:{pipeline:"physical",wash:1,washBlack:1} for white ink on black; washBlack:0 for dark ink on paper. wash:0 restores the lens. washShade models cast and contact shadows in white ink. washClouds>0 enables depth-integrated mist; washHeight is world Y and washSpan a size in metres. washSilk shapes wisps, washWind is degrees in XZ, washDrift advances the air and water. washHills:0 keeps native terrain only. Use dust on rigid objects to deposit their eroded surfaces as pigment.',
    touch:{fields:fields(TOUCH_FIELDS),motions:TOUCH_MOTIONS,colors:TOUCH_COLORS,maxSamples:TOUCH_BUDGET,maxKeys:TRACK_LIMIT,
      help:'objects[].touch on rigid parts. Set motion:dust for continuous shedding while held. The source closes over release; grains in flight retain their birth position and impulse for lifetime seconds at most. Tune flow, eddy, cohesion, shards, inheritance, ink and strata. Use motion:silk for flowing strands (bearing, breadth, balance, unfold, imprint); vortex keeps compact orbits. Set enabled:false to park. The live cursor hits the actual surface; radius is part-local metres. Optional track:[{time,point:[x,y,z]},{time}] in part space. A single point holds until the next key. Omit point for release; [] clears. Allow lifetime and about two release times for the tail. Physical pipeline for height fog and night sky.'},
    sculpt:{fields:fields(SCULPT_FIELDS),colors:SCULPT_COLORS,styles:SCULPT_STYLES,
      help:'objects[].sculpt is a non-destructive normal / surface modifier on static GLB. angle degrees, weight 0..1. structure uses bounds of imported sections; strata uses slope and height.'},
    forge:{
      version:1,pipeline:STUDIO_PIPELINES,fixtures:'Up to 8 light sources. Patch fixtures:[{id,kind:panel|point|spot,position,target,width,height,color,power,range,visible}]. removeFixtures:[id]. Optional kelvin:1500..12000 overrides lamp color; 0 restores color. No visible geometry. Panel and spot face target. Spot: optional gobo (object ID with graphic), angle, penumbra.',
      graphic:'On box/extrude: {aspect,plane:xy|xz|zy,paper,caption,ink,layers:[{profile,fill,stroke,outline,count,angle}]}. Horizontal range -1..1, +Y up. Print on the mesh or reference its ID from a spot projector.',
      courses:{fields:fields(COURSE_FIELDS),limit:COURSE_LIMIT,help:'Optional on extrude: courses:{width,height,gap,relief,chamfer,lap,chip,seed,accent,jointColor}. For arches and pavements add bond:radial with centerX,centerY in profile coordinates. Per-unit 3D cladding on local +Z, metres pre-scale. Respects holes. enabled:false removes.'},
      pbr:{patterns:PATTERNS,fields:fields(MATERIAL_FIELDS),units:'size in metres; accent=#rrggbb; axis=x|y|z; enabled:false restores finish'},empty:{blank:true},limits:FORM_LIMITS,static:STATIC_TYPES,
      profile:'SVG path d, in metres Y up. M/L/H/V/A/Q/T/C/S/Z, even-odd holes. extrude: shape=depth along Z, bevel in m, rake=dz/dy shear before actor scale; revolve: x=radius, y=height, shape=degrees; sweep: shape multiplies XY profile along rail, smooth/twist/endScale, frame=transport|level (ramps or open channels).',
      inputs:FORM_TYPES.map(type=>({type,profile:DEFAULT_PROFILE[type],...(type==='sweep'&&{rail:DEFAULT_RAIL})})),
      along:'Even arc-length instances: {track:sweepId,count,start:0,end:1,align:none|yaw|tangent|span,level:0,tints:[#rrggbb]}. Object position is a world offset from the path. span fits each upright between the guide + offset and world Y=level (supports below, hangers above). Empty track detaches.',
      scatter:{...fields(SCATTER_FIELDS),help:'Clones distributed inside +/-spread [x,y,z] in metres; tints:[#rrggbb]. Use enabled:false to remove.'},
      buoy:'{water:id,draft:0..1,rock:0..3,drift:0..2,release:follow|ballistic} ballistic applies gravity, drag and immersion at route exit to a centered, uniformly scaled sphere with a sphere collider. Follow floats an object or scatter on a water field. Empty water ID detaches.',
      repeat:'Up to two local modifiers [{count,step:[x,y,z],axis,angle,pivot:[x,y,z]}]. Linear, radial or helical. Empty [] clears.',
      components:{file:KIT_FORMAT,definition:'components:[{id,name,parts:[...static objects],controls:[{key,label,min,max,value,targets:[{part,field,factor,offset,round,reciprocal}]}]}]',instance:'{id,type:"assembly",source:componentId,params:[{key,value}]}',patch:'Use the same component ID to replace its definition across every instance. Patch instance params by key; [] resets.'},
      dynamics:{cloth:'shape=width, XY hangs down from top centre; sim.pin and wind vector. sim.handles:[{target:rigidId,u,v,radius}] moves independent UV patches with a target relative to its frame 1 pose, u/v from upper-left. Rotate X by -90 to drop a sheet. solver xpbd or nedo assisted (<=324 vertices).',cushion:'shape=radius, origin at base. sim.pressure sets volume ratio.',pin:ANCHORS,sim:fields(SIM_FIELDS),collider:'sphere or box proxy on static shapes; follows motion. off clears.',water:'Horizontal XZ plane. shape=width. surface.impulses:[{time,x,z,strength}] in local metres or use moving colliders.',surface:fields(SURFACE_FIELDS)}
    },
    terrain:{fields:fields(LAND_FIELDS),limits:LAND_LIMITS,cover:fields(COVER_FIELDS),branching:fields(GROWTH_FIELDS),leafStyles:LEAF_FORMS,zone:fields(ZONE_FIELDS),kinds:GROWTH,pad:fields(PAD_FIELDS),path:fields(PATH_FIELDS),
      help:'objects:[{id:"slope",type:"terrain",shape:24,color:"#778456",terrain:{length:20,heights:[[0,1,2],[0,2,1],[0,0,0]]}}]. Shape is X width. Heights in local metres, rows -Z to +Z, columns -X to +X. Surface: rock, snow (bool), snowColor. layers:[{kind, count, color, accent, oval, respect}] scatter on mesh; detail 1–4 (use 4 sparingly at close range), trees also accept barkColor, leafSize, breakup and crownBias; deciduous and evergreen grow EZ-Tree skeletons with forkAngle, branchDensity, sinuosity, upturn and leafStyle (oak, ash, pine, blade); windAngle=degrees in local XZ; width/length 0 inherit tile. Optional layer.zones:[{name,x,z,width,length,oval,angle,share,scale,feather,enabled}]: split the same count by percent (sum <=100); remainder goes to the main region. Disabled shares fall back to the main region. pads:[{x,z,width,length,height,level,clear,oval}] flatten/exclude. paths:[{id,points:[[x,z],...],width,cut,color,clear,paint}]. Drape arbitrary parts or assemblies with along:{track:tileId,path:strokeId,offset:metres,align:"tangent",count,seed,spin,size}. For unstructured scatter add scatter.tile:tileId; world XZ, Y is height above that tile. Full lists replace. To change one entry use terrain.patchLayers or patchPads by unique name, patchPaths by id; op:edit (default), add or remove. terrain.stamps:[{tool:raise|lower|smooth|level,x,z,radius,strength,level}] in local XZ metres; radius in grid cells. place side:terrain with reference:tileId drops a part at its own XZ or at:[worldX,worldZ].'},
    output:'Use set.width and set.height as a pair. Even dimensions 128–3840 × 128–2160. fps=1..60, duration=.25..120 s. quality=standard|fine|cinema. Use videoDetail:true for fixed-QP, no-B MP4 at increased bitrate. Cinema: filmSamples 4..32; sensorAA 0..1 filters leaf and wire shimmer in the sample pattern; shutterAngle 0..360 degrees (0 freezes exposure); physical cinema: pupilMM is aperture diameter, focusDistance in metres. Zero pupil keeps screen defocus. retime:true scales existing camera and object paths when changing duration.',
    compose:{styles:COMPOSITIONS,help:'Optional instead of camera. Set subject to a visible ID, fill to a fraction 0.15..0.95. Generates editable camera keys from measured geometry. angle, tilt and orbit arc in degrees.'},
    motion:'position = start; motion.to = absolute endpoint. bend = sideways metres. start/end in seconds, spin in degrees. ease=gravity uses downhill timing; roll:true spins a sphere with anchor=center by its travelled distance. Or motion.track is a static sweep ID, position becomes a world offset; clear track with an empty string. Set motion.enabled=false to remove.',
    camera:'camera.ease=spline passes intermediate keys without stopping; camera.keys: [{time,position,target,fov}], follow: optional object ID for relative camera travel. Empty keys and follow clear the track.',
    example:{blank:true,world:{sky:'gradient'},set:{duration:4},draw:[{id:'object',kind:'extrude',points:[[-1,-.7],[1,-.7],[.7,.8],[-.45,.5]],height:.8,finish:'glaze'}],compose:{subject:'object',style:'push'}}
  };
}

// Minimal reproducible deltas keep a template with one changed actor small.
// Embedded GLBs stay inside .pms. For those, omit template so links resolve
// against the already-open project and never put media in the clipboard.
export function compactShotPlan(recipe) {
  const {schemaVersion,preset,seconds,objects,selected,camera,view,orbit,assets,lightCache,components,fixtures,volumes,curves,world,...values}=recipe;
  const linked=objects.some(o=>o.type==='asset');
  const base=modelingPreset(preset);
  const delta=(target,source)=>Object.fromEntries(Object.entries(target)
    .filter(([key,value])=>JSON.stringify(source[key])!==JSON.stringify(value)));
  const set=linked ? values : delta(values,base);
  if(set.width||set.height)Object.assign(set,{width:values.width,height:values.height});
  const remove=base.objects.filter(o=>!objects.some(item=>item.id===o.id)).map(o=>o.id);
  const patches=[];
  for(const object of objects) {
    if(linked){patches.push(object);continue;}
    const prior=base.objects.find(o=>o.id===object.id&&o.type===object.type);
    const defaults=prior||makeModelObject(object.type,object.id,object.type==='assembly'?{source:object.source}:{});
    const change=delta(object,defaults);
    if(!prior||Object.keys(change).length)patches.push({id:object.id,...(!prior&&{type:object.type}),...(object.source&&{source:object.source}),...change});
  }
  const frame=sceneTimeline(values.duration,values.fps).frameAt(seconds);
  return {
    ...(!linked&&(preset?{template:preset}:{blank:true})),
    ...(world&&(linked||preset||JSON.stringify(world)!==JSON.stringify(base.world))&&{world:linked||preset?world:delta(world,base.world)}),
    ...(Object.keys(set).length&&{set}),...(!linked&&remove.length&&{remove}),
    ...(curves&&{curves}),...(volumes&&{volumes}),...(fixtures&&{fixtures}),...(components&&{components}),...(patches.length&&{objects:patches}),...(camera&&{camera}),
    ...(selected&&(linked||selected!==base.selected)&&{select:selected}),
    ...(frame!==1&&{frame})
  };
}

// Export a native project as a reusable component library and a small shot
// file. Keep individual component members sparse and human-editable.
export function splitShotSource(recipe){
  if(recipe.objects.some(o=>o.type==='asset'))throw Error('含外部模型的镜头请保留 .pms 底稿，用 --project + 差量继续编辑。');
  const {components=[],...plan}=compactShotPlan(recipe);
  const defs=components.map(d=>({...d,parts:d.parts.map(o=>{
    const defaults=makeModelObject(o.type,o.id);
    const result={id:o.id,type:o.type};
    for(const [k,v] of Object.entries(o))if(JSON.stringify(v)!==JSON.stringify(defaults[k]))result[k]=v;
    return result;
  })}));
  return {plan,components:defs};
}

function assertFields(data,allowed,where) {
  if(!data||typeof data!=='object'||Array.isArray(data))throw Error(where+' 必须为对象。');
  for (const key of Object.keys(data)) if (!Object.hasOwn(allowed,key))throw Error(where+' 包含未知字段：'+key);
}

export function sceneSummary(model, frames=[1]) {
  const grid=sceneTimeline(model.duration,model.fps);
  const warnings=[];
  const used=new Set();
  if (!model.objects.some(o=>o.visible))warnings.push('场景暂无可见部件。');
  for (const item of model.objects) {
    if (!item.visible)continue;
    const route=actorAt(item,model.duration*.5,model.pace);
    if (item.motion?.end>model.duration)warnings.push(item.name+' 的运动终点超出镜头时长。');
    if (item.type==='walker' && (route.average??route.speed)>1.9)warnings.push(item.name+' 的行走速度偏快，请延长运动时间或缩短距离。');
    if (item.type==='asset')used.add(item.asset);
  }
  if(Object.values(model.curves||{}).some(keys=>keys.at(-1).time>model.duration))
    warnings.push('有曲线关键帧位于成片结束之后。');
  if (model.camera?.keys.some(k=>k.time>model.duration))warnings.push('有机位位于成片结束之后。');
  const samples=frames.map(frame=>{
    const time=grid.timeAt(frame),camera=shotAt(model,time);
    return {frame:grid.frameAt(time),time,camera,
      subjects:model.objects.filter(o=>o.visible&&(o.motion||o.type==='walker'||o.type==='asset')).map(o=>({
        id:o.id,position:actorAt(o,time,model.pace).position
      }))};
  });
  const daylight=daylightSummary(model);
  if(model.pupilMM&&(model.pipeline!=='physical'||model.quality!=='cinema'))warnings.push('入瞳采样只在光影增强 + 电影输出下生效。');
  if(model.pupilMM&&model.lightCache&&model.rayLight>0)warnings.push('使用固定机位光照缓存时，将保持原片入瞳。');
  if(daylight&&model.cloudCast&&(!['weather','atmosphere'].includes(worldLayers(model).sky)||model.clouds<=.015))
    warnings.push('云层投影需要带云天空和非零云量。');
  if(daylight&&model.mistCast&&!model.volumes?.some(v=>v.enabled&&v.density>0))
    warnings.push('雾体投影需要启用有密度的局部雾体。');
  if(daylight&&model.farSpan<model.skySpan)warnings.push('远影范围小于天光区域，实际按天光范围计算。');
  if(model.daylight&&model.pipeline!=='physical')warnings.push('标准渲染未启用日光传输，请切换光影增强。');
  return { ...(daylight&&{daylight}),frames:grid.frames,actors:model.objects.length,links:sceneLinks(model),assetCount:used.size,warnings,samples,
    build:verifyBudget(model,makeModelObject) };
}

// Construct the complete next recipe before touching the renderer. Sparse updates
// are by stable ID, so renaming or sorting a part cannot retarget an edit.
export function applyShotPlan(current,plan={},measure,measurePart) {
  assertFields(plan,{dayFit:1,place:1,unpack:1,world:1,draw:1,curves:1,volumes:1,removeVolumes:1,fixtures:1,removeFixtures:1,blank:1,components:1,removeComponents:1,template:1,look:1,set:1,objects:1,remove:1,select:1,frame:1,camera:1,compose:1,retime:1,dryRun:1,revision:1},'镜头指令');
  if(plan.blank&&plan.template)throw Error('空白工程与场景样板请二选一。');
  const base=plan.blank?blankModel():plan.template?modelingPreset(plan.template):current;
  if(!base)throw Error('需要指定空白工程、样板或现有建模工程。');
  const {assets=[],lightCache,...model}=base;
  const next=structuredClone(model);
  if(lightCache&&!plan.template)next.lightCache=lightCache;
  if (assets.length && !plan.template)next.assets=assets.slice();
  if(plan.volumes||plan.removeVolumes){
    const list=new Map((next.volumes||[]).map(item=>[item.id,item]));
    const seen=new Set();
    for(const id of plan.removeVolumes||[]){
      if(!list.delete(id))throw Error('找不到雾体：'+id);
      seen.add(id);
    }
    for(const item of plan.volumes||[]){
      if(seen.has(item.id))throw Error('雾体编辑重复：'+item.id);
      list.set(item.id,{...list.get(item.id),...item});seen.add(item.id);
    }
    next.volumes=Array.from(list.values());
  }
  if(plan.fixtures||plan.removeFixtures){
    const lights=new Map((next.fixtures||[]).map(l=>[l.id,l])),changed=new Set();
    for(const key of plan.removeFixtures||[]){
      if(!lights.delete(key))throw Error('找不到灯具：'+key);
      changed.add(key);
    }
    for(const lamp of plan.fixtures||[]){
      if(changed.has(lamp.id))throw Error('灯具编辑重复：'+lamp.id);
      lights.set(lamp.id,{...lights.get(lamp.id),...lamp});changed.add(lamp.id);
    }
    next.fixtures=[...lights.values()];
  }
  if(plan.components||plan.removeComponents) {
    const defs=new Map((next.components||[]).map(d=>[d.id,d]));
    const changed=new Set();
    for(const id of plan.removeComponents||[]){
      if(!defs.delete(id))throw Error('组件不存在：'+id);
      changed.add(id);
    }
    for(const d of plan.components||[]){
      if(changed.has(d.id))throw Error('组件 ID 重复或与移除列表冲突。');
      defs.set(d.id,d);changed.add(d.id);
    }
    next.components=[...defs.values()];
  }
  if (plan.look)relight(next,plan.look);
  const settings=plan.set||{};
  assertFields(settings,{...ENV_FIELDS,aimHeight:1,...SHOT_FIELDS,...STAGE_FIELDS,...LENS_FIELDS,...AIR_FIELDS,pipeline:1,probe:1,atmosphere:1,backdrop:1,width:1,height:1,fps:1,duration:1,muteScore:1,hardware:1,videoDetail:1,quality:1,environment:1,horizon:1,floor:1},'场景参数');
  if (plan.retime) {
    if (!Number.isFinite(settings.duration))throw Error('等比伸缩需要指定时长。');
    retimeShot(next,settings.duration);
  }
  if(plan.curves!==undefined){
    assertFields(plan.curves,CURVE_FIELDS,'镜头曲线');
    next.curves={...next.curves,...plan.curves};
  }
  applyWorldSettings(next,settings,plan.world);
  Object.assign(next,settings);
  // Older compact plans can omit one unchanged dimension for a stock frame.
  const partial=('width' in settings)!==('height' in settings);
  const stock=MODEL_SIZES.some(([w,h])=>w===next.width&&h===next.height);
  if(!validModelSize(next.width,next.height)||(partial&&!stock))throw Error('请同时指定偶数宽高（128–3840 × 128–2160）。');
  const removals=new Set(plan.remove||[]),seen=new Set();
  for(const id of removals)if(!next.objects.some(o=>o.id===id))throw Error('删除目标不存在：'+id);
  next.objects=next.objects.filter(o=>!removals.has(o.id));
  const drawings=new Map();
  for(const input of plan.draw||[]){
    if(removals.has(input.id)||next.objects.some(o=>o.id===input.id))throw Error('绘制编号已被使用：'+input.id);
    const part=draftPart(input);
    drawings.set(part.id,part.type);
    next.objects.push(makeModelObject(part.type,part.id,part));
  }
  for(const edit of plan.objects||[]){
    if(drawings.has(edit.id)&&edit.type!==undefined&&drawings.get(edit.id)!==edit.type)
      throw Error('同一次编辑中请保留所绘部件的类型：'+edit.id);
    assertFields(edit,{id:1,type:1,terrain:1,name:1,position:1,rotation:1,scale:1,color:1,finish:1,visible:1,shape:1,variant:1,motion:1,
      touch:1,sculpt:1,asset:1,clip:1,rate:1,stride:1,inPlace:1,secondary:1,bag:1,...Object.fromEntries(formKeys.map(k=>[k,1]))},'部件');
    const id=edit.id;
    if(!id||seen.has(id)||removals.has(id))throw Error('部件 ID 缺失、重复或同时删除：'+id);
    seen.add(id);
    const index=next.objects.findIndex(o=>o.id===id);
    const previous=next.objects[index];
    const type=edit.type??previous?.type;
    if(!Object.hasOwn(MODEL_TYPES,type))throw Error('新部件需要有效的类型：'+id);
    if('terrain' in edit&&type!=='terrain')throw Error('地形参数仅适用于地形。');
    if(type==='terrain'&&edit.finish&&edit.finish!=='native')throw Error('地形请使用分层岩土材质。');
    checkFormEdit(type,edit);
    const changes={...edit};
    if(previous?.type===type){
      if(edit.pbr&&(!edit.pbr.pattern||edit.pbr.pattern===previous.pbr?.pattern))changes.pbr={...previous.pbr,...edit.pbr};
      for(const key of ['courses','terrain','sim','surface','scatter','buoy','along','graphic','sculpt','touch'])if(edit[key])changes[key]={...previous[key],...edit[key]};
      if(edit.along?.track&&edit.along.track!==previous.along?.track&&!edit.along.path){
        delete changes.along.path;delete changes.along.offset;
      }
      if(edit.params?.length&&(!edit.source||edit.source===previous.source)){
        const keys=new Set(edit.params.map(p=>p.key));
        changes.params=[...(previous.params||[]).filter(p=>!keys.has(p.key)),...edit.params];
      }else if(edit.source&&edit.source!==previous.source&&!edit.params)changes.params=[];
    }
    if (edit.motion) {
      assertFields(edit.motion,{track:1,enabled:1,to:1,start:1,end:1,bend:1,spin:1,face:1,ease:1,roll:1},'运动路线');
      changes.motion={end:next.duration,...previous?.motion,...edit.motion};
    }
    if (type==='asset'&&('finish' in changes))throw Error('GLB 保留自带材质。');
    if(type==='asset'&&!(changes.asset||previous?.asset))throw Error('请使用 scene-import 导入 GLB。');
    if(type==='walker' && edit.stride!==undefined && (edit.stride<.56 || edit.stride>1.36))throw Error('行人的双步距离需在 0.56～1.36 米之间。');
    if(type!=='walker' && edit.bag!==undefined) throw Error('背包选项仅适用于行人。');
    if(!['walker','asset'].includes(type) && edit.stride!==undefined)throw Error('步幅选项仅适用于行人或 GLB。');
    if(type!=='asset' && ['asset','clip','rate','inPlace','secondary'].some(k=>Object.hasOwn(edit,k)))throw Error('动画片段设置只适用于 GLB 或 PMX 部件。');
    if (edit.shape!==undefined) {
      const [,min,max,step]=SHAPE_FIELDS[type];
      if (!Number.isFinite(edit.shape)||edit.shape<min||edit.shape>max||(step===1&&!Number.isInteger(edit.shape))) {
        throw Error(id+' 的形态值超出范围：'+min+'～'+max);
      }
    }
    if(changes.terrain&&['stamps','patchLayers','patchPads','patchPaths'].some(k=>k in changes.terrain)){
      changes.terrain=landChanges(changes.terrain,edit.shape??(previous?.type===type?previous.shape:SHAPE_FIELDS.terrain[4]));
    }
    const updated=makeModelObject(type,id,{...(previous?.type===type?previous:{}),...changes});
    if (index>=0)next.objects[index]=updated;
    else next.objects.push(updated);
  }
  if (plan.compose) {
    if(plan.camera)throw Error('自动取景与手动机位请二选一。');
    delete next.camera;
  }
  if (plan.camera) {
    assertFields(plan.camera,{follow:1,ease:1,keys:1},'机位');
    next.camera={...next.camera,...plan.camera};
  }
  if(plan.select&&!next.objects.some(o=>o.id===plan.select))throw Error('选择目标不存在：'+plan.select);
  next.selected=plan.select||next.selected;
  let result=normalizeModelingRecipe(next);
  if(plan.unpack)result=unpackParts(result,plan.unpack);
  for(const [key,value] of Object.entries(settings)) {
    if(JSON.stringify(result[key])!==JSON.stringify(value))throw Error('不合法的场景参数：'+key);
  }
  const grid=sceneTimeline(result.duration,result.fps);
  if(plan.frame!=null&&(!Number.isInteger(plan.frame)||plan.frame<1||plan.frame>grid.frames))throw Error('帧号超出镜头范围。');
  result.seconds=plan.frame==null?grid.snap(result.seconds):grid.timeAt(plan.frame);
  if(plan.place){
    placeParts(result,plan.place,measurePart);
    result=normalizeModelingRecipe(result);
  }
  if(plan.compose)result.camera=composeShot(result,plan.compose,measure);
  if(plan.dayFit!==undefined){
    checkDayFit(result,plan.dayFit,settings);
    Object.assign(result,fitDaylight(result,plan.dayFit,measurePart));
  }
  result.view='shot';
  return result;
}
