import { Download, X } from 'lucide';
import { button } from './studio-controls.js';
import { sceneLinks } from '../core/scene-links.js';
import { sceneTimeline } from '../core/studio-transport.js';
import { sampleShot, curveAt } from '../core/shot-curves.js';
import { measuredLandBudget } from '../core/elevation.js';
import { MODEL_TYPES,CURVE_FIELDS } from '../core/modeling-recipe.js';
import { TOUCH_MOTIONS } from '../core/surface-response.js';
import { cacheStatus } from '../core/light-cache.js';
import { shotAt } from '../core/scene-motion.js';
import './shot-flow.css';

const ns='http://www.w3.org/2000/svg';
const num=v=>typeof v==='number'?String(+v.toFixed(3)):'–';
const group=v=>v.toLocaleString('en-US');
const color={model:'#67c6fa',light:'#e1b477',lens:'#aa9cf8',air:'#6fcbc4',touch:'#f294a0',ink:'#95cfa5',out:'#d4e0eb'};
function add(root,type,attr={},label){
  const el=document.createElementNS(ns,type);
  for(const [k,v] of Object.entries(attr))el.setAttribute(k,String(v));
  if(label!=null)el.textContent=String(label);
  root.append(el);return el;
}
function label(root,x,y,value,size=15,fill='#c2d2dd',style={}){
  return add(root,'text',{x,y,'font-size':size,fill,...style},value);
}
const end={'text-anchor':'end','font-family':'Consolas, monospace'};
const title={'font-weight':'600'};
const cut=(s,n=14)=>String(s).length>n?String(s).slice(0,n-1)+'…':s;

// A read-only projection of the current shot. No synthetic operator graph,
// no baked example data and no extra state in a saved project.
function subject(m){
  const parts=m.objects.filter(o=>o.visible),sources=parts.filter(o=>o.touch?.enabled);
  return sources.find(x=>x.id===m.selected)||sources[0]||parts.find(x=>x.id===m.selected)||parts[0];
}
function diagram(scene,plate,stats,jump){
  const {model:m,contact,ambient}=sampleShot(scene,scene.seconds);
  const grid=sceneTimeline(m.duration,m.fps),frame=grid.frameAt(m.seconds);
  const parts=m.objects.filter(o=>o.visible),owner=subject(m);
  const t=owner?.touch?.enabled?owner.touch:null;
  const tiles=parts.filter(p=>p.terrain),land=measuredLandBudget(tiles).landscape;
  const measured=tiles.map(tile=>stats?.terrain?.find(v=>v.id===tile.id));
  const metrics=measured.every(Boolean);
  const definition=m.components?.find(d=>d.id===owner?.source);
  const target=stats?.touch?.targets.find(x=>x.id===owner?.id);
  const camera=shotAt(m,m.seconds),curves=Object.entries(m.curves||{});
  const print=m.pipeline==='physical'&&m.wash>0,solar=m.pipeline==='physical'&&!!m.daylight;
  const dust=t?.motion==='dust',registered=cacheStatus(m)==='ready';
  const root=document.createElementNS(ns,'svg');
  root.setAttribute('viewBox','0 0 1800 876');
  root.setAttribute('font-family','Segoe UI, Microsoft YaHei UI, sans-serif');
  root.setAttribute('aria-label','当前镜头的信号与参数关系');
  const defs=add(root,'defs'),dots=add(defs,'pattern',{id:'sfDots',width:21,height:21,patternUnits:'userSpaceOnUse'});
  add(dots,'circle',{cx:1,cy:1,r:1,fill:'#233241'});
  add(root,'rect',{width:1800,height:876,fill:'#0a0f16'});
  add(root,'rect',{width:1800,height:876,fill:'url(#sfDots)'});
  const cables=add(root,'g',{fill:'none'}),nodes=new Map(),links=[];
  const column=[32,350,668,986,1304],width=239;
  const headings=['场景输入','空间与时间','表面与介质','镜头合成','输出监看'];
  headings.forEach((s,i)=>{
    const x=column[i];
    label(root,x,35,'0'+(i+1),15,'#668499',endFont());
    label(root,x+34,35,s,17,'#d1dce6',title);
    add(root,'path',{d:'M'+x+' 49 h'+(i===4?462:width),stroke:'#2d3e4c'});
  });
  function endFont(){return {'font-family':'Consolas, monospace'};}
  function box(id,col,row,kind,name,lines,tab){
    const x=column[col],y=72+row*194,h=151,w=width,tint=color[kind];
    const g=add(root,'g',{transform:'translate('+x+' '+y+')','data-flow':id,tabindex:0,role:'button','aria-label':name});
    if(jump)add(g,'title',{},'打开「'+name+'」对应的面板');
    const node={x,y,w,h,g,tint};nodes.set(id,node);
    add(g,'rect',{width:w,height:h,rx:8,fill:'#111b26',stroke:'#344559','stroke-width':1.4});
    add(g,'path',{d:'M8 0 H231 Q239 0 239 8 V39 H0 V8 Q0 0 8 0',fill:tint,'fill-opacity':.115});
    add(g,'rect',{x:13,y:13,width:11,height:11,rx:2,fill:tint});
    label(g,34,26,name,16.8,tint,title);
    label(g,w-12,26,String(nodes.size).padStart(2,'0'),14,'#8296aa',end);
    lines.forEach(([key,v],i)=>{
      label(g,15,66+i*32,key,14,'#90a5b9');
      label(g,w-14,66+i*32,cut(v,15),15,'#e2ebf3',{'text-anchor':'end'});
    });
    if(!jump)return;
    const open=()=>jump(tab);
    g.addEventListener('click',open);
    g.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open();}});
  }
  function link(a,b){if(nodes.has(a)&&nodes.has(b))links.push([a,b]);}
  const tab='objects',touch='touch',light='light',shot='shot';
  box('assets',0,0,'model','场景部件',[['可见',parts.length+' / '+m.objects.length],['内嵌 GLB',m.assets?.length||0],['直接引用',sceneLinks(m).length]],tab);
  box('lights',0,1,'light','光源组',[['灯具',m.fixtures?.filter(v=>v.visible).length||0],['主光',num(m.lightPower)],['补光',num(m.fillPower)]],light);
  box('clock',0,2,'lens','镜头时间轴',[['当前帧',frame+' / '+grid.frames],['时长',num(m.duration)+' s'],['采样',m.fps+' fps']],shot);
  box('camera',0,3,'lens','摄影机',[['视角',num(camera.fov)+'°'],['机位关键帧',m.camera?.keys?.length||0],['插值',m.camera?.ease||'–']],shot);
  box('mesh',1,0,'model','主体几何',[['部件',cut(owner?.name||'空场景',11)],['类型',MODEL_TYPES[owner?.type]||'–'],definition?['构件数',definition.parts.length]:['主体三角面',target?group(target.faces):'–']],tab);
  box('sun',1,1,'light',solar?'日光传输':'受光与投影',[['主光方位',num(m.lightAngle)+'°'],['主光仰角',num(m.sunTilt)+'°'],solar?['静态天光',m.skySamples+' 向']:['固定光照',registered?'双层缓存':'实时']],light);
  if(t)box('take',1,2,'touch','表面触点',[['作用半径',num(t.radius)+' m'],['轨迹记录',t.track?.length||0],['感应时间',num(contact)+' s']],touch);
  box('airtime',1,3,'air','大气时间',[['源时间',num(ambient)+' s'],...(solar?
    [['漂移',num(m.airSpeed)+' m/s'],['前向散射',num(m.airForward)]]:
    [['烟水流速',num(m.washDrift)],['云流方位',num(m.washWind)+'°']])],shot);
  if(land&&!t){
    const pads=tiles.reduce((n,o)=>n+o.terrain.pads.filter(p=>p.enabled).length,0);
    const paths=tiles.reduce((n,o)=>n+o.terrain.paths.length,0);
    const rows=parts.filter(p=>p.along?.path);
    box('height',1,2,'air','高程与整地',[['地形块',tiles.length],['高程面顶点',group(land.samples)],['整地区',pads]],'land');
    box('trace',2,1,'model','地表路径',[['路径数',paths],['贴坡阵列',rows.length],['沿线放置',group(rows.reduce((n,o)=>n+o.along.count,0))]],'land');
    box('cover',2,2,'ink','覆盖与避让',[['启用覆盖层',land.groups],['投放上限',group(land.attempts)],['实际生成',metrics?group(measured.reduce((n,t)=>n+t.placed,0)):'–']],'land');
    box('weather',3,1.1,'air','日照与风场',[['积雪表面',tiles.filter(t=>t.terrain.snow).length],['云影强度',num(m.cloudShade)],['风速',num(m.wind)]],light);
  }
  if(definition){
    const slots=definition.parts.filter(p=>p.visible&&p.pbr);
    const laid=definition.parts.filter(p=>p.visible&&p.courses);
    box('surface',2,0,'model','组件表面',[['定义',definition.name],['程序材质',slots.length],laid.length?
      ['实体铺砌',laid.length+' 件']:['纹理种类',new Set(slots.map(p=>p.pbr.pattern)).size]],'form');
  }else box('surface',2,0,'model','材质与表面',[['表面',owner?.sculpt?.style||owner?.finish||'原材质'],['粗糙度',num(owner?.sculpt?.roughness??owner?.pbr?.roughness)],['金属度',num(owner?.sculpt?.metalness??owner?.pbr?.metalness)]],owner?.type==='asset'?'form':tab);
  if(t){
    box('erosion',2,1,'touch','局部消散',[['深度',num(t.erosion)],['剥离响应',num(t.attack)+' s'],['表面复原',num(t.release)+' s']],touch);
    box('grains',2,2,'touch',dust?'离面颗粒':TOUCH_MOTIONS[t.motion].split(' · ')[0],[['采样预算',group(t.count)],['气流',num(t.flow)],[dust?'最长寿命':'惯性',dust?num(t.lifetime)+' s':num(t.inertia)]],touch);
  }
  box('air',2,3,'air',print?'体积云海':'场景雾体',print?[['云底高度',num(m.washHeight)+' m'],['云海浓度',num(m.washClouds)],['云丝',num(m.washSilk)]]:[['雾体数',m.volumes?.length||0],['高度雾',+m.airDensity.toFixed(5)],['雾层高度',num(m.airHeight)+' m']],light);
  box('scene',3,0,'light','镜头光影',[['管线',m.pipeline==='physical'?'光影增强':'标准'],['曝光',num(m.exposure)],['接触阴影',num(m.occlusion)]],light);
  if(t)box('wind',3,1.1,'touch',dust?'风场输运':'轨迹与流向',[['流向',num(t.bearing)+'°'],['回流涡度',num(t.eddy)],['随流凝聚',num(t.cohesion)]],touch);
  box('finish',3,2.36,'ink',print?m.washBlack?'玄底白墨':'素纸浓墨':'成片调色',print?[['主体着墨',num(m.washKey)],['明暗塑形',num(m.washShade)],['湿笔洇化',num(m.washBleed)]]:[['饱和度',num(m.saturation)],['反差',num(m.contrast)],['暗角',num(m.vignette)]],light);
  const x=column[4],w=462;
  add(root,'rect',{x,y:87,width:w,height:373,rx:8,stroke:'#456053',fill:'#111b24'});
  label(root,x+16,117,'当前渲染帧',17,color.ink,title);
  label(root,x+w-15,117,'F'+String(frame).padStart(4,'0'),16,color.ink,end);
  add(root,'rect',{x:x+1,y:134,width:w-2,height:259,fill:'#000'});
  add(root,'image',{x:x+1,y:134,width:w-2,height:259,href:plate.dataUrl,preserveAspectRatio:'xMidYMid meet'});
  label(root,x+14,432,m.width+' × '+m.height+'   /   '+m.fps+' fps',16,'#c3d8e8',endFont());
  label(root,x+w-14,432,num(m.seconds)+' s',16,'#d8e6f1',end);
  nodes.set('out',{x,y:87,h:373,w,tint:color.ink});
  add(root,'rect',{x,y:490,width:w,height:309,rx:8,fill:'#101924',stroke:'#324151'});
  if(!curves.length&&land&&metrics){
    label(root,x+16,520,'地形构成',17,color.ink,title);
    label(root,x+w-16,520,group(measured.reduce((s,r)=>s+r.faces,0))+' 面',15,'#9dceb5',end);
    const peak=Math.max(1,...measured.map(p=>p.faces));
    measured.slice(0,4).forEach((p,i)=>{
      const y=554+i*64;
      label(root,x+16,y,cut(tiles[i].name,13),15,'#d3e0eb');
      label(root,x+w-16,y,'覆盖 '+group(p.placed)+' 件',14,'#accabc',end);
      const len=(w-32)*p.faces/peak;
      add(root,'rect',{x:x+16,y:y+12,width:w-32,height:7,rx:3,fill:'#23313d'});
      add(root,'rect',{x:x+16,y:y+12,width:len,height:7,rx:3,fill:color.ink});
      add(root,'rect',{x:x+16,y:y+12,width:len*p.groundFaces/p.faces,height:7,rx:3,fill:color.model});
    });
    label(root,x+16,779,'蓝 · 地表    绿 · 覆盖    /    '+(tiles.length>4?'显示前 4 块':'可见部件几何面数'),13,'#8faabd');
  }else{
  label(root,x+16,520,'时间曲线',17,color.lens,title);
  label(root,x+w-16,520,curves.length>4?'前 4 轨 / 共 '+curves.length+' 轨':curves.length+' 轨',15,'#b2a3e0',end);
  const tracks=curves.slice(0,4);
  if(!tracks.length)label(root,x+20,588,'当前镜头未添加时间或光影曲线',16,'#91a4ba');
  tracks.forEach(([k,keys],idx)=>{
    const c=k==='touchTime'?color.touch:k==='airTime'?color.air:color.lens;
    const y=541+idx*62,a=x+158,b=x+w-20;
    const vals=keys.map(p=>p.value),lo=Math.min(...vals),hi=Math.max(...vals);
    label(root,x+16,y+19,CURVE_FIELDS[k][0].split(' /')[0],14,c);
    label(root,x+16,y+41,num(curveAt(keys,m.seconds)),15,'#dce6ee',endFont());
    const Y=v=>y+44-35*((v-lo)/(hi-lo||1));
    add(root,'path',{d:'M'+a+' '+(y+46)+'H'+b,stroke:'#324356'});
    const points=Array.from({length:120},(_,i)=>[a+(b-a)*i/119,Y(curveAt(keys,m.duration*i/119))]);
    add(root,'polyline',{points:points.map(p=>p.join(',')).join(' '),stroke:c,'stroke-width':2,fill:'none'});
    for(const key of keys)if(key.time<=m.duration)add(root,'circle',{cx:a+(b-a)*key.time/m.duration,cy:Y(key.value),r:3,fill:c});
    const at=a+(b-a)*m.seconds/m.duration;
    add(root,'path',{d:'M'+at+' '+(y+3)+'v48',stroke:'#e6eeff','stroke-width':1.1});
    add(root,'circle',{cx:at,cy:Y(curveAt(keys,m.seconds)),r:4,fill:'#fff'});
  });
  }
  for(const pair of [['assets','height'],['height','trace'],['height','cover'],['trace','weather'],['cover','weather'],['sun','weather'],['weather','finish'],['assets','mesh'],['lights','sun'],['clock','camera'],['clock','take'],['clock','airtime'],['camera','sun'],['mesh','surface'],['mesh','erosion'],['take','erosion'],['take','grains'],['erosion','grains'],['airtime','air'],['surface','scene'],['sun','scene'],['erosion','scene'],['grains','wind'],['wind','finish'],['scene','finish'],['air','finish'],['finish','out']])link(...pair);
  const port=(x,y,c)=>add(root,'circle',{cx:x,cy:y,r:5,fill:'#0c121b',stroke:c,'stroke-width':2.5});
  for(const pair of links){
    const [i,j]=pair,a=nodes.get(i),b=nodes.get(j),c=a.tint;
    const slot=(k,h)=>{const list=links.filter(e=>e[k]===pair[k]);return h*(list.indexOf(pair)+1)/(list.length+1);};
    const p=add(cables,'path',{stroke:c,opacity:.77,'stroke-width':2.15});
    if(a.x===b.x){
      const from=a.y+a.h,to=b.y,ax=a.x+a.w*.67,bx=b.x+b.w*.67;
      if(to-from>100){
        const side=a.x+a.w+27,mid=a.x+a.w-25;
        p.setAttribute('d','M'+mid+' '+from+' q0 18 18 18 H'+(side-12)+' q12 0 12 12 V'+(to-30)+' q0 12 -12 12 H'+(mid+14)+' q-14 0 -14 18');
        port(mid,from,c);port(mid,to,c);
      }else{
        p.setAttribute('d','M'+ax+' '+from+'V'+to);port(ax,from,c);port(bx,to,c);
      }
    }else{
      const ax=a.x+a.w,bx=b.x,ay=a.y+slot(0,a.h),by=b.y+slot(1,b.h),gap=(bx-ax)*.61;
      const d=bx-ax>200
        ?'M'+ax+' '+ay+' C'+(ax+46)+' '+ay+' '+(ax+18)+' 245 '+(ax+66)+' 245 H'+(bx-66)+' C'+(bx-18)+' 245 '+(bx-46)+' '+by+' '+bx+' '+by
        :'M'+ax+' '+ay+' C'+(ax+gap)+' '+ay+' '+(bx-gap)+' '+by+' '+bx+' '+by;
      p.setAttribute('d',d);
      port(ax,ay,c);port(bx,by,c);
    }
  }
  label(root,32,848,'部件与渲染关系    /    '+nodes.size+' 个节点    ·    '+links.length+' 条连接',15,'#97aabf');
  label(root,1765,848,jump?'点击节点定位参数    ·    关系只读':'镜头参数与渲染关系    ·    静态快照',15,'#97aabf',{'text-anchor':'end'});
  return root;
}

async function diagramPng(svg){
  svg.setAttribute('width','3600');svg.setAttribute('height','1752');
  const url=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml'}));
  try{
    const image=new Image();image.src=url;await image.decode();
    const canvas=document.createElement('canvas');canvas.width=3600;canvas.height=1752;
    canvas.getContext('2d').drawImage(image,0,0);
    return canvas.toDataURL('image/png');
  }finally{URL.revokeObjectURL(url);}
}
export function renderFlowPng(model,plate,stats){
  return diagramPng(diagram(model,plate,stats,null));
}

export function createShotFlow({host,inspect,current,select,panel}){
  const dialog=document.createElement('dialog');dialog.className='shot-flow';
  const bar=document.createElement('header'),heading=document.createElement('strong');
  heading.textContent='镜头节点';bar.append(heading);
  const desc=document.createElement('span');bar.append(desc);
  const stage=document.createElement('div');stage.className='shot-flow-map';
  const close=()=>dialog.close();
  const save=button('flow-save','导出节点布局为 PNG',async()=>{
    const svg=stage.firstElementChild.cloneNode(true);
    svg.lastElementChild.textContent='镜头参数与渲染关系    ·    静态快照';
    const a=document.createElement('a');a.download='镜头节点.png';a.href=await diagramPng(svg);a.click();
  },Download,'导出节点图');
  bar.append(save,button('flow-exit','关闭镜头节点',close,X));
  dialog.append(bar,stage);document.body.append(dialog);
  dialog.onclose=()=>stage.replaceChildren();
  return {async open(){
    if(dialog.open)return;
    const scene=current();
    const aspect=scene.width/scene.height;
    const plate=await inspect({width:Math.round(Math.min(960,960*aspect))});
    const owner=subject(scene);
    desc.textContent=(owner?.name||'场景')+'   /   '+scene.duration+' 秒    ·    '+scene.fps+' fps';
    stage.replaceChildren(diagram(scene,plate,host.stats(),tab=>{
      close();
      if(tab==='land'){
        const tile=owner?.terrain?owner:scene.objects.find(o=>o.visible&&o.terrain);
        if(tile)select(tile.id,true);
        panel('form');return;
      }
      if(owner&&['objects','touch','form'].includes(tab))select(owner.id,true);
      panel(tab);
    }));
    dialog.showModal();
  },dispose(){dialog.remove();}};
}
