// The environment is independent of the object list and camera. Legacy
// documents are *read* through this adapter, not rewritten when opened.
export const SKY_TYPES={solid:'纯色',gradient:'渐变',weather:'自定云天',atmosphere:'大气天空'};
export const WORLD_SURFACES={none:'无',floor:'地台',water:'反射水面'};
export const WORLD_TOGGLES={ridges:'远山',skyline:'天际线',foliage:'近景枝叶'};
export const WORLD_COLORS={zenith:'天顶',horizonColor:'地平线',cloudTint:'云底',sunTint:'日光色',ridgeTint:'山体着色',cityTint:'建筑着色',waterTint:'水面着色'};
export const WORLD_FIELDS={
  cloudScale:['云层尺度',.1,8,.01,1],cloudLight:['云顶亮度',0,3,.01,1],
  waterBody:['水体透色',0,1,.01,0],waterMirror:['反射权重',0,1.8,.01,1],
  level:['地表高度 / 米',-100,100,.01],
  valleyOffset:['峰谷位置',-1,1,.001],solarRadius:['日轮大小',.1,6,.01],
  heading:['远景方位 / °',-180,180,1],
  ridgeDistance:['山体距离倍率',.25,1.6,.01],
  cityDistance:['建筑距离 / 米',24,520,.5],
  cityHeight:['建筑高度倍率',.1,25,.05]
};
export const WORLD_DEFAULTS=Object.freeze({
  sky:'solid',surface:'floor',ridges:false,skyline:false,foliage:false,
  zenith:'#314965',horizonColor:'#a5bdc8',waterTint:'#ffffff',
  cloudTint:'#484960',sunTint:'#ffdfaf',ridgeTint:'#ffffff',cityTint:'#ffffff',
  cloudScale:1,cloudLight:1,waterBody:0,waterMirror:1,
  valleyOffset:.103,solarRadius:1,level:0,heading:0,ridgeDistance:1,cityDistance:172,cityHeight:1
});
export function normalizeWorld(value){
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('环境图层格式无效。');
  const clean={...WORLD_DEFAULTS};
  for(const [k,v] of Object.entries(value)){
    const range=WORLD_FIELDS[k];
    const valid=Object.hasOwn(WORLD_DEFAULTS,k)&&(k==='sky'?typeof v==='string'&&Object.hasOwn(SKY_TYPES,v):
      k==='surface'?typeof v==='string'&&Object.hasOwn(WORLD_SURFACES,v):
      Object.hasOwn(WORLD_TOGGLES,k)?typeof v==='boolean':
      Object.hasOwn(WORLD_COLORS,k)?typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v):
      Number.isFinite(v)&&v>=range[1]&&v<=range[2]&&(range[3]!==1||Number.isInteger(v)));
    if(!valid)throw Error('未知或无效的环境图层参数：'+k.slice(0,60));
    clean[k]=v;
  }
  return clean;
}
export function worldLayers(model){
  if(model.world)return model.world;
  const outdoor=model.environment===true;
  const shore=outdoor&&(!model.horizon||model.horizon==='lake');
  return {...WORLD_DEFAULTS,sky:outdoor?'atmosphere':'solid',
    surface:outdoor?(model.horizon==='sky'?'none':'water'):(model.floor===false?'none':'floor'),
    ridges:shore,skyline:shore,foliage:outdoor&&model.branch>0};
}
export function cameraAim(model){
  return model.aimHeight??(model.environment?model.cameraHeight-model.distance*.021:.72);
}
// Only the first layer edit upgrades a legacy stage. Capture its implicit
// look-at height so changing its light cannot pan or tilt the shot.
export function editWorld(model,delta={}){
  const world=normalizeWorld({...worldLayers(model),...delta});
  model.aimHeight=cameraAim(model);
  model.world=world;
  model.floor=world.surface==='floor';
  return world;
}
// A legacy command may still request a specific horizon. Do not make every
// new sky opt into a shoreline, or every lighting change reset the floor.
export function applyWorldSettings(model,settings,patch){
  if(patch!==undefined)normalizeWorld(patch);
  if(!model.world&&patch===undefined)return;
  const changes={};
  if(settings.horizon!==undefined){
    const old=worldLayers({environment:true,horizon:settings.horizon});
    for(const key of ['sky','surface','ridges','skyline'])changes[key]=old[key];
  }
  if(settings.floor!==undefined){
    if(typeof settings.floor!=='boolean')throw Error('地台设置需要布尔值。');
    if(patch?.surface&&(patch.surface==='floor')!==settings.floor)throw Error('地表与地台设置冲突。');
    if(settings.floor)changes.surface='floor';
    else if((changes.surface||worldLayers(model).surface)==='floor')changes.surface='none';
  }
  if(patch!==undefined||Object.keys(changes).length)editWorld(model,{...changes,...patch});
}
