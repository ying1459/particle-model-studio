import { parseProfile, serializeProfile, flattenPaths, pathBounds, profileRegions } from './profile-path.js';

// A geometry reader, not a browser. No DOM, scripts, external references, CSS,
// entities or path-dependent file access in the desktop/CLI/project loader.
const identity=[1,0,0,1,0,0];
const mul=([a,b,c,d,e,f],[g,h,i,j,k,l])=>[a*g+c*h,b*g+d*h,a*i+c*j,b*i+d*j,a*k+c*l+e,b*k+d*l+f];
const apply=([a,b,c,d,e,f],[x,y])=>[a*x+c*y+e,b*x+d*y+f];
function numbers(text) {
  if(typeof text!=='string')throw Error('缺少 SVG 坐标。');
  const values=text.trim().split(/[\s,]+/).map(Number);
  if(!values.every(Number.isFinite))throw Error('请使用无单位 SVG 坐标。');
  return values;
}
function transform(value=''){
  let matrix=identity;
  const rest=value.replace(/([A-Za-z]+)\s*\(([^()]*)\)/g,(_,name,args)=>{
    const list=numbers(args),[a,b,c]=list;
    const rad=a*Math.PI/180,co=Math.cos(rad),si=Math.sin(rad);
    let m;
    if(name==='matrix'&&list.length===6)m=list;
    if(name==='scale'&&list.length<=2)m=[a,0,0,b??a,0,0];
    if(name==='translate'&&list.length<=2)m=[1,0,0,1,a,b??0];
    if(name==='rotate'&&(list.length===1||list.length===3))
      m=[co,si,-si,co,(b||0)*(1-co)+(c||0)*si,(c||0)*(1-co)-(b||0)*si];
    if(name==='skewX'&&list.length===1)m=[1,0,Math.tan(rad),1,0,0];
    if(name==='skewY'&&list.length===1)m=[1,Math.tan(rad),0,1,0,0];
    if(!m)throw Error('不支持的 SVG 变换：'+name);
    matrix=mul(matrix,m);
    return '';
  });
  if(rest.replace(/[\s,]/g,''))throw Error('SVG 变换格式错误。');
  return matrix;
}
function pathFor(tag,p) {
  if(tag==='path')return p.d;
  if(tag==='polygon'||tag==='polyline'){
    const pts=numbers(p.points);
    if(pts.length%2)throw Error('多边形需要成对的坐标。');
    if(tag==='polyline'&&(pts[0]!==pts.at(-2)||pts[1]!==pts.at(-1)))throw Error('请先把开放折线转换为闭合轮廓。');
    return 'M'+pts.join(' ')+'Z';
  }
  function val(k,def=0){return p[k]==null?def:Number(p[k].replace(/px$/,''));}
  if(tag==='rect') {
    const x=val('x'),y=val('y'),w=val('width'),h=val('height');
    const a=Math.min(w/2,val('rx',val('ry'))),b=Math.min(h/2,val('ry',val('rx')));
    if(!(w>0&&h>0))throw Error('矩形宽和高必须为正数。');
    if(!a||!b)return ['M',x,y,'h',w,'v',h,'h',-w,'Z'].join(' ');
    const arc='a '+a+' '+b+' 0 0 1 ';
    return ['M',x+a,y,'h',w-2*a,arc,a,b,'v',h-2*b,arc,-a,b,'h',-w+2*a,arc,-a,-b,'v',-h+2*b,arc,a,-b,'Z'].join(' ');
  }
  if(tag==='circle'||tag==='ellipse'){
    const x=val('cx'),y=val('cy'),a=val('rx',val('r')),b=val('ry',val('r'));
    if(!(a>0&&b>0))throw Error('请检查圆的半径。');
    const arc='A '+a+' '+b+' 0 1 1 ';
    return ['M',x+a,y,arc,x-a,y,arc,x+a,y,'Z'].join(' ');
  }
  throw Error('请先将 '+tag+' 转成路径。这里只读取 SVG 填充轮廓。');
}

export function readSvgLayers(source,width=2) {
  if(typeof source!=='string'||source.length>262144||!(Number.isFinite(width)&&width>=.005&&width<=100))
    throw Error('SVG 最多 256 KiB，成形宽度 0.005～100 米。');
  const xml=source.trim().replace(/^<\?xml[^?]*\?>/i,'').replace(/<!--[\s\S]*?-->/g,'')
    .replace(/<(title|desc|metadata)\b[^>]*>[^<]*<\/\1\s*>/gi,'');
  if(!/^\s*<svg\b/.test(xml)||/<!|<\?|&|(?:\bon\w+|href|style|clip-path|mask|filter)\s*=|url\s*\(/i.test(xml))
    throw Error('请导出纯几何 SVG，不含脚本、样式、引用或滤镜。');
  const paths=[],stack=[],layers=[];
  let seen=false;
  const extra=xml.replace(/<\s*(\/?)\s*([A-Za-z][\w-]*)([^<>]*)>/g,(_,end,tag,raw)=>{
    if(end) {
      if(stack.pop()?.tag!==tag||raw.trim())throw Error('SVG 元素未正确闭合。');
      return '';
    }
    if(stack.length>24||(!stack.length&&(seen||tag!=='svg'))||(seen&&tag==='svg'))
      throw Error('请使用单层 SVG 根节点。');
    seen=true;
    const p=Object.create(null),empty=/\/\s*$/.test(raw);
    const left=raw.replace(/\/\s*$/,'').replace(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,(match,key,a,b)=>{
      p[key]=a??b;return '';
    });
    if(left.trim())throw Error('SVG 属性格式有误。');
    const matrix=mul(stack.at(-1)?.matrix||identity,transform(p.transform));
    const fill=p.fill||stack.at(-1)?.fill||'#000000';
    if(tag!=='svg'&&tag!=='g'){
      const short=fill.replace(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i,'#$1$1$2$2$3$3');
      const layer={paths:[],fill:/^#[a-f0-9]{6}$/i.test(short)?short:'#000000'};
      layers.push(layer);
      if(p.fill==='none')throw Error('SVG 描边请先转为填充轮廓。');
      for(const loop of parseProfile(pathFor(tag,p))){
        if(paths.length>=32)throw Error('单件最多 32 条子轮廓。');
        for(const cmd of loop)cmd.points=cmd.points.map(point=>apply(matrix,point));
        paths.push(loop);layer.paths.push(loop);
      }
    }
    if(!empty)stack.push({tag,matrix,fill});
    return '';
  });
  if(extra.trim()||stack.length||!paths.length)throw Error('未读取到完整的 SVG 轮廓。');
  const bounds=pathBounds(flattenPaths(paths,10)),k=width/bounds.width;
  if(!Number.isFinite(k)||!(k>0))throw Error('SVG 轮廓的水平宽度无效。');
  const mid=bounds.min[0]+bounds.width/2;
  for(const loop of paths)for(const cmd of loop)cmd.points=cmd.points.map(([x,y])=>[(x-mid)*k,(bounds.max[1]-y)*k]);
  return layers;
}

export function readSvg(source,width=2){
  const paths=readSvgLayers(source,width).flatMap(layer=>layer.paths);
  const profile=serializeProfile(paths);
  profileRegions(profile);
  return profile;
}
export function exportSvg(profile) {
  const paths=parseProfile(profile);
  const {min,max,width,height}=pathBounds(flattenPaths(paths));
  const margin=Math.max(width,height)*.02;
  for(const loop of paths)for(const command of loop)command.points=command.points.map(([x,y])=>[x,-y]);
  const box=[min[0]-margin,-max[1]-margin,width+2*margin,height+2*margin].join(' ');
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="'+box+'"><path fill-rule="evenodd" d="'+serializeProfile(paths)+'"/></svg>\n';
}
