// Calibrated in scene metres, independent of the camera or viewport size.
export const STUDIO_PIPELINES={classic:'标准',physical:'光影增强'};
export const LENS_FIELDS={
  softness:['主光半径 / °',0,8,.01,1.25],occlusion:['接触阴影',0,2,.01,1.1],shafts:['空气散射',0,2,.01,.46],bloom:['高光扩散',0,2,.01,.46],
  contrast:['反差',.6,1.6,.01,1.04],temperature:['冷暖',-1,1,.01,0],
  saturation:['饱和',0,1.6,.01,1],vignette:['边缘压暗',0,1,.01,.32],
  diffraction:['镜头星芒',0,2,.01,.66],defocus:['景深',0,2,.01,.32],focusDistance:['焦距 / 米',.05,180,.05,9],
  reflectionGain:['环境反射',0,2,.01,.85]
};
export const lensDefaults=Object.fromEntries(Object.entries(LENS_FIELDS).map(([key,v])=>[key,v[4]]));
export const PATTERNS={
  solid:'无纹理',ceramic:'釉面砖',plaster:'灰泥',terrazzo:'细石',timber:'木板',metal:'拉丝',
  panels:'肋板',stripe:'织带',segments:'分色瓣片',rubber:'环形分色',foil:'搪瓷镶边'
};
export const MATERIAL_FIELDS={
  size:['纹理间距 / 米',.005,30,.005,.24],roughness:['粗糙度',.025,1,.005,.52],
  metalness:['金属度',0,1,.01,.03],wet:['湿润',0,1,.01,0],relief:['凹凸',0,2,.01,.72],
  wear:['使用痕迹',0,1,.01,.32],variation:['色差',0,1,.01,.24],
  divisions:['分色段数',2,48,1,8],seam:['缝隙比',0,.22,.001,.025]
};
const ice='#e8e3d7';
const presets={
  ceramic:[.22,.04,'#756c60',.25],plaster:[.93,0,'#a79e8d',.9],terrazzo:[.49,0,'#aba79e',.5],
  timber:[.5,.025,'#4a2d18',.138],metal:[.32,.86,'#877762',.09],panels:[.5,.4,'#483931',.16],
  stripe:[.78,.01,ice,.11],segments:[.196,.05,ice,.1],rubber:[.245,.02,ice,.13],foil:[.23,.115,ice,.2]
};
export function materialSettings(p={}) {
  if(!p||typeof p!=='object'||Array.isArray(p))throw Error('表面设置无效。');
  for(const k of Object.keys(p))if(!['pattern','accent','axis','enabled'].includes(k)&&!Object.hasOwn(MATERIAL_FIELDS,k))throw Error('未知的表面属性：'+k);
  if(p.enabled===false)return null;
  const pattern=p.pattern??'solid';
  if(!Object.hasOwn(PATTERNS,pattern))throw Error('请选择有效纹理。');
  const [roughness,metalness,accent,size]=presets[pattern]||[.48,.02,ice,.25];
  const a={pattern,axis:p.axis||'y',accent:p.accent??accent};
  if(!['x','y','z'].includes(a.axis)||typeof a.accent!=='string'||!/^#[a-fA-F0-9]{6}$/.test(a.accent))throw Error('请使用有效的材质方向或辅色。');
  const values={roughness,metalness,size,...p};
  for(const [k,[label,min,max,step,fallback]] of Object.entries(MATERIAL_FIELDS)) {
    const n=values[k]===undefined?fallback:values[k];
    if(!Number.isFinite(n)||n<min||n>max||step===1&&!Number.isInteger(n))throw Error(label+' 需要 '+min+'～'+max+'。');
    a[k]=n;
  }
  return a;
}
export function normalizeFixtures(data) {
  if(!Array.isArray(data)||data.length>8)throw Error('每个工程最多 8 盏局部灯。');
  const ids=new Set();
  let spots=0;
  const number=(x,lo,hi)=>{
    if(!Number.isFinite(x)||x<lo||x>hi)throw Error('局部灯参数需要 '+lo+'～'+hi+'。');return x;
  };
  function point(p){
    if(!Array.isArray(p)||p.length!==3)throw Error('请给灯具指定三维坐标。');
    return p.map(n=>number(n,-500,500));
  }
  return data.map(l=>{
    if(!l||typeof l.id!=='string'||!/^[\w-]{1,80}$/.test(l.id)||ids.has(l.id))throw Error('灯具 ID 无效或重复。');
    ids.add(l.id);
    for(const key of Object.keys(l))if(!['id','kind','position','target','name','power','width','height','color','range','visible','angle','gobo','penumbra'].includes(key))throw Error('未知灯光设置：'+key);
    const kind=l.kind??'panel',color=l.color??'#fff1db';
    if(!['panel','point','spot'].includes(kind)||typeof color!=='string'||!/^#[0-9a-f]{6}$/i.test(color))throw Error('请检查局部灯类型和颜色。');
    const position=point(l.position??[0,3,1]),target=point(l.target??[0,0,0]);
    if(kind==='spot'&&++spots>2)throw Error('局部灯中最多 2 盏聚光灯。');
    if(l.gobo&&(kind!=='spot'||typeof l.gobo!=='string'||!/^[\w-]{1,80}$/.test(l.gobo)))throw Error('投影片需要聚光灯和有效的贴花部件 ID。');
    if(kind!=='point'&&position.every((v,i)=>Math.abs(v-target[i])<.001))throw Error('面光源朝向需要与位置分开。');
    return {id:l.id,kind,name:String(l.name||(kind==='panel'?'面光源':kind==='spot'?'投影灯':'点光源')).slice(0,40)||l.id,position,target,
      power:number(l.power??(kind==='panel'?3:12),0,50000),width:number(l.width??2,.02,100),height:number(l.height??1,.02,100),
      ...(kind==='spot'&&{angle:number(l.angle??32,2,84),penumbra:number(l.penumbra??.12,0,1),gobo:l.gobo||''}),
      range:number(l.range??10,.05,200),color,visible:l.visible!==false};
  });
}

export const supportsSurface=o=>!['assembly','water','asset','grove'].includes(o.type);
