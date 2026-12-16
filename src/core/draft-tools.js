// Plane sketches compile to ordinary native parts. Neither the renderer nor
// project files need a new mesh type, and agents can use the same construction.
export const DRAFT_TOOLS={box:'长方体',cylinder:'圆柱',extrude:'轮廓拉伸',sweep:'路径扫掠'};
export const WORKPLANES={
  xz:{label:'XZ · 水平',u:0,v:2,n:1,rotation:[-90,0,0],axis:[0,0,0]},
  xy:{label:'XY · 正面',u:0,v:1,n:2,rotation:[0,0,0],axis:[90,0,0]},
  zy:{label:'ZY · 侧面',u:2,v:1,n:0,rotation:[0,90,0],axis:[0,0,-90]}
};
const clean=n=>Number(n.toFixed(6));
const check=(ok,message)=>{if(!ok)throw Error(message);};
const valid=(n,min,max)=>Number.isFinite(n)&&n>=min&&n<=max;
export function planePoint(plane,u,v,h){
  const axes=WORKPLANES[plane],out=[0,0,0];
  out[axes.u]=u;out[axes.v]=v;out[axes.n]=h;
  return out;
}
export function snapCoordinate(number,interval){
  return clean(interval>0?Math.round(number/interval)*interval:number);
}
export function draftPart(input){
  check(input&&Object.hasOwn(DRAFT_TOOLS,input.kind),'请选择一种绘制工具。');
  const {id,kind,points,plane='xz',level=0,height=1,radius=.045,smooth=true}=input;
  check(typeof id==='string'&&/^[\w-]{1,80}$/.test(id),'请给新部件一个有效编号。');
  check(Object.hasOwn(WORKPLANES,plane)&&valid(level,-500,500),'工作面或高度无效。');
  check(valid(height,.04,60)&&valid(radius,.002,20)&&typeof smooth==='boolean','绘制尺寸超出范围。');
  const pair=kind==='box'||kind==='cylinder';
  check(Array.isArray(points)&&points.length>=(kind==='extrude'?3:2)&&points.length<=(pair?2:96),
    pair?'请拖出底面。':kind==='extrude'?'闭合轮廓至少需要三个点。':'路径至少需要两个点。');
  const pts=points.map(p=>{
    check(Array.isArray(p)&&p.length===2&&p.every(x=>valid(x,-500,500)),'工作面坐标需在 ±500 米内。');
    return p.map(clean);
  });
  const pt=(u,v,h=level)=>planePoint(plane,u,v,h);
  const uv=WORKPLANES[plane],obj={id,type:kind};
  for(const key of ['name','color','finish','visible'])if(input[key]!==undefined)obj[key]=input[key];
  const [[a,b],[c,d]]=pts;
  if(kind==='sweep'){
    obj.position=pt(a,b);obj.shape=radius;obj.smooth=smooth;
    obj.rail=pts.map(([u,v])=>pt(clean(u-a),clean(v-b),0));
    check(obj.rail.every(p=>p.every(x=>Math.abs(x)<=500)),'路径相对起点超过 500 米。');
    return obj;
  }
  check(level+height<=500,'高度超过场景范围。');
  if(kind==='cylinder'){
    const diameter=clean(2*Math.hypot(c-a,d-b));
    check(valid(diameter,.03,100),'请从圆心拖出有效半径（0.015–50 米）。');
    return {...obj,shape:.5,position:pt(a,b),rotation:uv.axis.slice(),scale:[diameter,height/1.24,diameter]};
  }
  const us=pts.map(p=>p[0]),vs=pts.map(p=>p[1]);
  const midX=clean((Math.min(...us)+Math.max(...us))/2),midY=clean((Math.min(...vs)+Math.max(...vs))/2);
  obj.position=pt(midX,midY,clean(level+height/2));
  if(kind==='box'){
    const w=clean(Math.abs(c-a)),l=clean(Math.abs(d-b));
    check(valid(w,.03,100)&&valid(l,.03,100),'底面长宽需在 0.03 到 100 米之间。');
    return {...obj,anchor:'center',shape:0,scale:pt(w,l,height)};
  }
  // Extrusion is centred along local +Z. Orient the profile so each
  // authored vertex stays at its exact world position on all three planes.
  const coords=pts.map(([u,v])=>[clean((u-midX)*(plane==='zy'?-1:1)),clean((v-midY)*(plane==='xz'?-1:1))]);
  obj.profile=coords.map(([x,y],i)=>(i?'L':'M')+x+' '+y).join('')+'Z';
  obj.shape=height;obj.bevel=0;obj.rotation=uv.rotation.slice();
  return obj;
}
