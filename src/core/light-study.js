import { validateAutomationRequest } from './studio-automation.js';
import { ENV_FIELDS, STAGE_FIELDS } from './modeling-recipe.js';
import { LENS_FIELDS } from './scene-look.js';
import { AIR_FIELDS } from './surface-response.js';
import { worldLayers, applyWorldSettings } from './world-layers.js';

// Input and output of director --looks share the same editable data. Reports
// carry readings from a different scene; never reuse the readings or a bitmap.
export const LIGHT_TABLE_BYTES=128*1024;
export function readLightTable(text){
  if(typeof text!=='string'||new TextEncoder().encode(text).length>LIGHT_TABLE_BYTES)throw Error('试光表上限为 128 KiB。');
  let rows;
  try{rows=JSON.parse(text.replace(/^\uFEFF/,''));}catch{throw Error('请打开 JSON 试光表或 looks.json 报告。');}
  if(!Array.isArray(rows)||rows.length<2||rows.length>9)throw Error('试光表需要 2～9 组布光参数。');
  if(rows.some(r=>r&&Object.hasOwn(r,'set'))){
    rows=rows.map((row,i)=>{
      if(!row||row.index!==i+1||!Object.hasOwn(row,'set')||Object.keys(row).some(k=>!['index','set','tone'].includes(k)))
        throw Error('试光报告第 '+(i+1)+' 项无效，请保留原有顺序、序号和 set。');
      return row.set;
    });
  }
  return validateAutomationRequest('scene_preview',{looks:rows}).looks;
}

const fields={...ENV_FIELDS,...LENS_FIELDS,...AIR_FIELDS,...STAGE_FIELDS};
const label={lightAngle:'方位角 / °',sunTilt:'仰角 / °',lightPower:'直射强度',fillPower:'天光强度'};
export const lightLabel=k=>label[k]||fields[k]?.[0]||k;
const rounded=n=>Number(n.toFixed(7));
// Offer only meaningful variables for this lighting rig. An animated field
// belongs to its curve, not a hidden constant under the curve.
export function lightAxes(scene){
  const physical=scene.pipeline==='physical',day=physical&&scene.daylight;
  const sky=['weather','atmosphere'].includes(worldLayers(scene).sky);
  const axes=[];
  const add=(key,radius)=>{
    if(scene.curves?.[key]?.length||!Number.isFinite(scene[key]))return;
    const [,min,max,step]=fields[key],value=scene[key];
    axes.push({key,label:day?lightLabel(key):fields[key][0],min,max,step,value,
      start:rounded(Math.max(min,value-radius)),end:rounded(Math.min(max,value+radius))});
  };
  if(day){
    add('sunTemperature',2150);add('sunTilt',25);add('lightAngle',71);
    add('skyVisibility',.35);add('bouncedSun',1.2);
    if(sky){add('cloudCast',.5);add('turbidity',4);add('skyRadiance',.91);}
    if(scene.volumes?.length)add('mistCast',.5);
    add('groundDamp',.65);add('rainWear',.5);
  }else if(scene.environment){
    add('sunX',.86);add('sunY',.42);
  }else{
    add('lightAngle',80);add('rimPower',1.5);
  }
  if(!scene.environment||day||scene.world||scene.horizon&&scene.horizon!=='lake'){
    add('lightPower',2.4);add('fillPower',1.1);
  }
  if(sky)add('clouds',.44);
  add('airDensity',Math.max(.006,scene.airDensity*.78));
  if(physical){add('softness',1.2);add('contrast',.27);}
  add('exposure',.43);
  return axes;
}

export function lightSweep(axis,start,end,count){
  if(!axis||![3,5,8].includes(count))throw Error('请选择试光变量和档数。');
  const {min,max,key,step,value}=axis;
  if(!Number.isFinite(start)||!Number.isFinite(end)||start<min||end>max||start>=end||
    step===1&&(!Number.isInteger(start)||!Number.isInteger(end)))
    throw Error('请填写 '+min+'～'+max+' 内递增的'+(step===1?'整数':'')+'范围。');
  const samples=n=>Array.from({length:n},(_,i)=>{
    const v=start+(end-start)*i/(n-1);
    return step===1?Math.round(v):rounded(v);
  });
  // Retain L1 for the live scene. If an equally spaced bracket lands on
  // the live value, redivide once instead of drawing it twice.
  let values=samples(count);
  if(values.includes(value)){
    values=samples(count+1);
    let closest=0;
    for(let i=1;i<values.length;i++)if(Math.abs(values[i]-value)<Math.abs(values[closest]-value))closest=i;
    values.splice(closest,1);
  }
  if(new Set([value,...values]).size!==count+1)throw Error('范围太窄，请扩大范围或减少档数。');
  const looks=[{},...values.map(n=>({[key]:n}))];
  return validateAutomationRequest('scene_preview',{looks}).looks;
}

export function lightDelta(scene,set){
  const changes={},skipped=[];
  for(const [k,v] of Object.entries(set)){
    if(scene.curves?.[k]?.length){skipped.push(k);continue;}
    if(Object.is(v,scene[k])||Array.isArray(v)&&Array.isArray(scene[k])&&v.every((n,i)=>n===scene[k][i]))continue;
    changes[k]=v;
  }
  return {changes,skipped};
}

export function lightWarnings(scene,sets){
  if(!scene.curves)return [];
  return sets.flatMap((set,i)=>{
    const {skipped}=lightDelta(scene,set);
    return skipped.length?['L'+(i+1)+' 保留动画曲线，略过 '+skipped.join('、')+'。']:[];
  });
}

// A light study must use the same world override semantics as scene_apply.
// Keep geometry, actors and sky caches shared, and the original immutable.
export function lightVariant(scene,set){
  const {changes}=lightDelta(scene,set);
  const variant={...scene};
  applyWorldSettings(variant,changes);
  return Object.assign(variant,changes);
}
