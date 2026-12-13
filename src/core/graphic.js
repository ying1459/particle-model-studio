import { parseProfile, flattenPaths, pathBounds, serializeProfile } from './profile-path.js';
import { readSvgLayers } from './vector-import.js';

const invalid=detail=>{throw Error('矢量贴花：'+detail);};
function color(v){
  if(typeof v!=='string'||!/^#[a-fA-F0-9]{6}$/.test(v))invalid('请输入十六进制颜色。');
  return v;
}
function number(v,min,max){
  if(!Number.isFinite(v)||v<min||v>max)invalid('参数超出 '+min+'～'+max+'。');
  return v;
}
function keys(value,allowed){
  if(!value||typeof value!=='object'||Array.isArray(value))invalid('需提供图形对象。');
  for(const key of Object.keys(value))if(!allowed.includes(key))invalid('未知属性：'+key);
}

export function graphicData(input) {
  keys(input,['enabled','caption','ink','paper','aspect','plane','layers','textSize','textY','weight']);
  if(input.enabled===false)return null;
  const {caption='',plane='xy',layers=[]}=input;
  if(typeof caption!=='string'||caption.length>80||!['xy','xz','zy'].includes(plane))invalid('请检查标签与投影面。');
  if(!Array.isArray(layers)||layers.length>48||(!caption.trim()&&!layers.length))invalid('输入文字或提供 1～48 个矢量色层。');
  let cost=0;
  const shapes=layers.map(layer=>{
    keys(layer,['profile','fill','outline','stroke','count','angle']);
    const count=number(layer.count??1,1,64);
    if(!Number.isInteger(count))invalid('重复次数必须为整数。');
    const paths=parseProfile(layer.profile);
    const loops=flattenPaths(paths);
    if(loops.some(r=>r.length<3||r.some(p=>p.some(v=>Math.abs(v)>500))))invalid('色层轮廓无效。');
    cost+=count*loops.reduce((n,l)=>n+l.length,0);
    if(cost>50000)invalid('重复过密，请简化轮廓。');
    return {profile:serializeProfile(paths),count,angle:number(layer.angle??0,-360,360),
      fill:color(layer.fill??'#ffffff'),outline:color(layer.outline??'#211c18'),stroke:number(layer.stroke??0,0,.4)};
  });
  return {caption,ink:color(input.ink??'#e9dfc3'),paper:color(input.paper??'#295959'),
    aspect:number(input.aspect??1,.1,10),textSize:number(input.textSize??.46,.025,1),
    textY:number(input.textY??0,-.5,.5),weight:number(input.weight??650,100,950),plane,layers:shapes};
}
export function graphicFromSvg(text) {
  const source=readSvgLayers(text,2);
  const bounds=pathBounds(flattenPaths(source.flatMap(l=>l.paths)));
  const aspect=Math.max(.1,Math.min(10,bounds.width/bounds.height));
  const scale=Math.min(1,2/aspect/bounds.height);
  const layers=source.map(({paths,fill})=>{
    for(const loop of paths)for(const cmd of loop)
      cmd.points=cmd.points.map(([x,y])=>[x*scale,(y-bounds.height/2)*scale]);
    return {profile:serializeProfile(paths),fill};
  });
  return graphicData({layers,aspect,paper:'#f6f0e1'});
}
