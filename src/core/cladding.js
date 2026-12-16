import { area,contains,pathBounds } from './profile-path.js';
import { rng } from './field-noise.js';

// A planar fabrication operation, not a facade template. The same shape
// can be a course of blocks, overlapping slate or irregular veneer.
export const COURSE_FIELDS={
  centerX:['圆心 X / 米',-500,500,.01,0],centerY:['圆心 Y / 米',-500,500,.01,0],
  width:['块宽 / 米',.02,16,.005,.54],height:['行高 / 米',.018,12,.002,.264],
  gap:['缝宽 / 米',0,.45,.001,.009],relief:['凸起 / 米',.001,1,.001,.053],
  chamfer:['磨边 / 米',0,.16,.001,.014],lap:['下沿翘起',0,1,.01,.12],
  staggering:['错缝比例',0,1,.01,.5],irregular:['块形差异',0,1,.01,.53],
  chip:['边角损耗',0,1,.01,.56],variation:['块间色差',0,1,.01,.54],
  loss:['缺损概率',0,.8,.01,0],seed:['排布种子',1,99999,1,96]
};
export const COURSE_LIMIT=6000;
const own=(o,k)=>Object.hasOwn(o,k);
export function courseSettings(data){
  if(!data||typeof data!=='object'||Array.isArray(data))throw Error('实体铺砌需要参数。');
  for(const k of Object.keys(data))if(!own(COURSE_FIELDS,k)&&!['enabled','jointColor','accent','bond'].includes(k))
    throw Error('未知铺砌参数：'+k);
  if('enabled' in data&&typeof data.enabled!=='boolean')throw Error('铺砌开关应为布尔值。');
  if(data.enabled===false)return null;
  const s={jointColor:data.jointColor??'#494743',accent:data.accent??'#938571'};
  for(const color of Object.values(s))if(typeof color!=='string'||!/^#[0-9a-f]{6}$/i.test(color))throw Error('请选择有效的砌块颜色。');
  s.bond=data.bond??'running';
  if(!['running','radial'].includes(s.bond))throw Error('请选择错缝排布或放射排布。');
  for(const [k,[name,lo,hi,step,init]] of Object.entries(COURSE_FIELDS)){
    const v=own(data,k)?data[k]:init;
    if(!Number.isFinite(v)||v<lo||v>hi||step===1&&!Number.isInteger(v))throw Error(name+' 范围为 '+lo+' – '+hi);
    s[k]=v;
  }
  if(s.gap>.39*Math.min(s.width,s.height))throw Error('缝宽过大，请减小间隙或增大砌块。');
  return s;
}
export function courseStart(regions){
  // Keep large panels editable on first enable. This only chooses unit
  // size; subsequent edits are never silently coarsened.
  const {width,height}=pathBounds(regions.map(r=>r.outer));
  const m=Math.max(1,Math.sqrt(width*height/199),width/850,height/405);
  return courseSettings({width:Math.min(16,+(.54*m).toFixed(3)),height:Math.min(12,+(.264*m).toFixed(3))});
}
function bounds(ring){
  let l=Infinity,b=l,r=-l,t=r;
  for(const [x,y] of ring){l=Math.min(x,l);r=Math.max(x,r);b=Math.min(y,b);t=Math.max(y,t);}
  return {l,r,b,t};
}
const edges=ring=>ring.map((a,i)=>{
  const b=ring[(i+1)%ring.length];
  return {a,b,box:bounds([a,b])};
});
const overlap=(a,b)=>a.l<=b.r&&a.r>=b.l&&a.b<=b.t&&a.t>=b.b;
const key=([x,y])=>Math.round(x*1e7)+','+Math.round(y*1e7);
const epsilon=1.e-9;
function splitSegments(source,clip,inside,emit){
  for(const {a:[x,y],b:[u,v],box} of source){
    const dx=u-x,dy=v-y,ts=[0,1];
    for(const e of clip){
      if(!overlap(box,e.box))continue;
      const [ax,ay]=e.a,[bx,by]=e.b;
      const sx=bx-ax,sy=by-ay,det=dx*sy-dy*sx;
      if(Math.abs(det)<1e-12)continue;
      const t=((ax-x)*sy-(ay-y)*sx)/det,p=((ax-x)*dy-(ay-y)*dx)/det;
      if(t>epsilon&&t<1-epsilon&&p>=-epsilon&&p<=1+epsilon)ts.push(t);
    }
    ts.sort((a,b)=>a-b);
    const at=t=>[x+dx*t,y+dy*t];
    for(let i=1;i<ts.length;i++){
      const t0=ts[i-1],t1=ts[i];
      if(t1-t0>epsilon&&inside(at((t0+t1)*.5)))emit(at(t0),at(t1));
    }
  }
}
// Both boundaries run with the solid to their left. Split at crossings
// before retaining the *inside* half-edges and assembling closed contours.
// In particular a pane wholly inside one block must remain a real hole.
function cutter({outer,holes}){
  const region= [{ring:outer,box:bounds(outer)},...holes.map(ring=>({ring,box:bounds(ring)}))];
  const border=region.flatMap(o=>edges(o.ring));
  const inside=p=>contains(outer,p)&&!holes.some(h=>contains(h,p));
  return ring=>{
    const box=bounds(ring),touch=border.filter(e=>overlap(box,e.box));
    if(!touch.length)return inside(ring[0])?[{outer:ring,holes:[]}]:[];
    const forward=new Map();
    function emit(a,b){
      const ka=key(a),kb=key(b);
      if(ka===kb)return;
      if(forward.get(kb)?.key===ka)forward.delete(kb);
      else forward.set(ka,{point:a,key:kb});
    }
    const sides=edges(ring);
    splitSegments(sides,touch,inside,emit);
    splitSegments(touch,sides,p=>contains(ring,p),emit);
    const positive=[],negative=[];
    while(forward.size){
      const start=forward.keys().next().value,path=[];
      let cursor=start;
      do{
        const next=forward.get(cursor);
        if(!next)break;
        path.push(next.point);forward.delete(cursor);cursor=next.key;
      }while(cursor!==start);
      if(cursor!==start||path.length<3)continue;
      const mass=area(path);
      if(mass>1e-8)positive.push({outer:path,holes:[]});
      else if(mass< -1e-8)negative.push(path);
    }
    for(const hole of negative){
      const owner=positive.find(p=>contains(p.outer,hole[0]));
      if(owner)owner.holes.push(hole);
    }
    return positive;
  };
}
// For a cut fan (a vault, a wheel or paving), start on the closest
// boundary. A tiny aperture in a large radius shouldn't have to fill its
// entire bounding disc. The returned sectors use the same exact clipping
// as running bond and keep their own pivot for the tread's inclination.
function fanRows(region,opt,random,visit,place,many){
  const {centerX:x,centerY:y}=opt;
  const signed=()=>random()*2-1;
  let low=contains(region.outer,[x,y])&&!region.holes.some(h=>contains(h,[x,y]))?0:Infinity,high=0;
  for(const ring of [region.outer,...region.holes])for(const {a:[u,v],b:[s,t]} of edges(ring)){
    const dx=s-u,dy=t-v;
    const m=Math.min(1,Math.max(0,((x-u)*dx+(y-v)*dy)/(dx*dx+dy*dy)));
    low=Math.min(low,Math.hypot(u-x+m*dx,v-y+m*dy));
    high=Math.max(high,Math.hypot(u-x,v-y));
  }
  let row=0;
  const tau=2*Math.PI,trim=opt.gap*.5+1.13e-6;
  for(let radius=low;radius<high-1.e-7;row++){
    const dh=opt.height*(1+.28*signed()*opt.irregular);
    const a=radius+trim,b=radius+dh-trim,mid=.5*(a+b);
    const count=Math.max(6,Math.round(tau*mid/opt.width));
    if(count>COURSE_LIMIT*2)many();
    const step=tau/count;
    const base=step*((row%2?opt.staggering:0)-.5);
    let from=base;
    for(let i=0;i<count;i++){
      visit();
      const to=base+step*(i+1+(i===count-1?0:signed()*.235*opt.irregular));
      const gap=Math.min(.39*(to-from),trim/mid);
      const initial=from+gap,end=to-gap;
      from=to;
      if(random()<opt.loss)continue;
      const dw=(end-initial)*mid;
      const cut=Math.min(dw,b-a)*opt.chip;
      const point=(r,angle)=>[x+r*Math.cos(angle),y+r*Math.sin(angle)];
      const wear=()=>cut*(.02+.2*random()**2);
      const u=wear(),v=wear(),w=wear(),k=wear();
      const steps=Math.max(1,Math.min(18,Math.ceil((end-initial)/.096)));
      const ring=[];
      const arc=(r,start,finish)=>{
        for(let j=0;j<=steps;j++)ring.push(point(r,start+(finish-start)*j/steps));
      };
      if(cut>0)ring.push(point(a+u,initial),point(b-v,initial));
      arc(b,initial+v/b,end-w/b);
      if(cut>0)ring.push(point(b-w,end),point(a+k,end));
      if(a>1e-4)arc(a,end-k/mid,initial+u/mid);
      else ring.push([x,y]);
      place(ring,{x0:x,y0:y,dw,dh,radius,angle:.5*(initial+end)});
    }
    radius+=dh;
  }
}
const cache=new Map();
let cached=0;
export function courseLayout(o,regions){
  const opt=o.courses;
  if(!opt)return null;
  const lookup=JSON.stringify([o.profile,o.detail,opt]);
  if(cache.has(lookup))return cache.get(lookup);
  const random=rng(opt.seed),signed=()=>random()*2-1;
  const cells=[];
  let faces=0,visited=0,cost=0;
  const many=()=>{throw Error('铺砌预算超限，请增加块宽、行高或简化轮廓。');};
  for(const r of regions){
    const {l,b,t,r:right}=bounds(r.outer),clip=cutter(r);
    const n=r.outer.length+r.holes.reduce((s,h)=>s+h.length,0);
    const visit=()=>{if(++visited>COURSE_LIMIT*2||(cost+=n)>4000000)many();};
    const place=(polygon,span)=>{
      const pieces=clip(polygon);
      const a=random(),c=random(),j=signed(),q=signed(),z=signed();
      for(const p of pieces){
        const corners=p.outer.length+p.holes.reduce((s,h)=>s+h.length,0);
        if(corners>384||cells.length>=COURSE_LIMIT)many();
        faces+=corners*6+4*p.holes.length;
        cells.push({...p,...span,a,c,j,q,z});
      }
    };
    if(opt.bond==='radial'){
      fanRows(r,opt,random,visit,place,many);
      continue;
    }
    if((t-b)/opt.height*(right-l)/opt.width>COURSE_LIMIT*1.4)many();
    const trim=opt.gap*.5+1.13e-6;
    let row=0;
    for(let y=b;y<t-1e-7;row++){
      const dh=opt.height*(1+opt.irregular*.29*signed());
      let x=l-(row%2?opt.staggering:0)*opt.width;
      for(;x<right-1.e-7;){
        visit();
        const dw=opt.width*(1+opt.irregular*.49*signed());
        const x0=x+trim,x1=x+dw-trim,y0=y+trim,y1=y+dh-trim;
        x+=dw;
        if(random()<opt.loss)continue;
        const chip=Math.min(x1-x0,y1-y0)*opt.chip;
        const wear=()=>Math.max(.000008,chip*(.026+random()**2*.34));
        const polygon=opt.chip<=.001?[[x0,y0],[x1,y0],[x1,y1],[x0,y1]]:
          [[x0+wear(),y0],[x1-wear(),y0],[x1,y0+wear()],[x1,y1-wear()],
           [x1-wear(),y1],[x0+wear(),y1],[x0,y1-wear()],[x0,y0+wear()]];
        place(polygon,{x0,y0,dw,dh});
      }
      y+=dh;
    }
  }
  if(!cells.length)throw Error('铺砌没有覆盖轮廓，请缩小间隙或减少缺损。');
  const plan={cells,faces};
  while(cache.size&&(cached+cells.length>24000||cache.size>=48)){
    const old=cache.keys().next().value;
    cached-=cache.get(old).cells.length;cache.delete(old);
  }
  cached+=cells.length;cache.set(lookup,plan);
  return plan;
}
