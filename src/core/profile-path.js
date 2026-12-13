// A deliberately small, non-executable geometry interchange. Same code runs in
// the CLI, main process, renderer and sketch editor. Studio coordinates: +Y up.
const EPS=1e-8;
const tau=Math.PI*2;
const ends={M:2,L:2,H:1,V:1,Q:4,T:2,C:6,S:4,A:7};
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const cross=([x,y],[u,v],[a,b])=>(u-x)*(b-y)-(v-y)*(a-x);
export const roundCoord=n=>Number(n.toFixed(6));
export const area=points=>points.reduce((sum,[x,y],i)=>{
  const [u,v]=points[(i+1)%points.length];return sum+x*v-y*u;
},0)*.5;
export const pathData=loops=>loops.map(points=>'M'+points.map(p=>p.map(roundCoord).join(' ')).join('L')+'Z').join(' ');
export const pathBounds=loops=>{
  const min=[Infinity,Infinity],max=[-Infinity,-Infinity];
  for(const loop of loops)for(const pt of loop)for(let i=0;i<2;i++) {
    min[i]=Math.min(min[i],pt[i]);max[i]=Math.max(max[i],pt[i]);
  }
  return {min,max,width:max[0]-min[0],height:max[1]-min[1]};
};

// Convert endpoint arcs to cubic spans no larger than a quarter turn. This
// leaves handles editable, including after a non-uniform SVG transform.
function arc(start,[rx,ry,angle,large,sweep,x,y]) {
  if(![0,1].includes(large)||![0,1].includes(sweep))throw Error('圆弧标志应为 0 或 1。');
  if(distance(start,[x,y])<EPS)return [];
  rx=Math.abs(rx);ry=Math.abs(ry);
  if(rx<EPS||ry<EPS)return [{op:'L',points:[[x,y]]}];
  const rad=angle*Math.PI/180,c=Math.cos(rad),s=Math.sin(rad);
  const dx=(start[0]-x)/2,dy=(start[1]-y)/2;
  const u=c*dx+s*dy,v=c*dy-s*dx;
  const scale=Math.max(1,Math.hypot(u/rx,v/ry));
  rx*=scale;ry*=scale;
  const sum=(u/rx)**2+(v/ry)**2;
  const f=(large===sweep?-1:1)*Math.sqrt(Math.max(0,(1-sum)/sum));
  const a=f*rx*v/ry,b=-f*ry*u/rx;
  const at=(X,Y)=>[c*(a+rx*X)-s*(b+ry*Y)+x+dx,s*(a+rx*X)+c*(b+ry*Y)+y+dy];
  const t0=Math.atan2((v-b)/ry,(u-a)/rx);
  let span=Math.atan2((-v-b)/ry,(-u-a)/rx)-t0;
  if(sweep&&span<0)span+=tau;
  if(!sweep&&span>0)span-=tau;
  const count=Math.max(1,Math.ceil(Math.abs(span)*4/tau-1e-9)),d=span/count;
  const k=4/3*Math.tan(d/4),segments=[];
  for(let i=0;i<count;i++){
    const t=t0+d*i,l=t+d;
    const p=at(Math.cos(t)-k*Math.sin(t),Math.sin(t)+k*Math.cos(t));
    const q=at(Math.cos(l)+k*Math.sin(l),Math.sin(l)-k*Math.cos(l));
    segments.push({op:'C',points:[p,q,i+1===count?[x,y]:at(Math.cos(l),Math.sin(l))]});
  }
  return segments;
}

// Each contour starts at M, ends implicitly at the first point. M, L, Q and
// C are also the edit representation; no tessellation when just moving a grip.
export function parseProfile(d) {
  if(typeof d!=='string'||!d.length||d.length>24576)throw Error('轮廓路径需要 1～24576 个字符。');
  const re=/([a-zA-Z]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/gy;
  const skip=/[\s,]*/gy;
  let i=0,cmd='',pos=[0,0],loop=null,prior='',handle=null,n=0;
  const paths=[];
  function gap(){skip.lastIndex=i;skip.exec(d);i=skip.lastIndex;}
  function read(flag){
    gap();
    if(flag&&/[01]/.test(d[i]))return Number(d[i++]);
    re.lastIndex=i;
    const match=re.exec(d),value=Number(match?.[1]);
    if(!Number.isFinite(value)||Math.abs(value)>1e7)throw Error('轮廓坐标无效，位置 '+(i+1)+'。');
    i=re.lastIndex;
    return value;
  }
  while(i<d.length){
    gap();if(i===d.length)break;
    if(/[a-z]/i.test(d[i]))cmd=d[i++];
    if(!cmd||++n>1024)throw Error('路径指令缺失或超过 1024 段。');
    const op=cmd.toUpperCase(),rel=cmd!==op;
    if(op==='Z'){
      if(!loop)throw Error('路径闭合前需先指定起点。');
      pos=loop[0].points[0];loop=null;cmd='';prior='';continue;
    }
    if(!Object.hasOwn(ends,op)||(!loop&&op!=='M'))throw Error('路径应从 M 开始，只支持 SVG 轮廓指令。');
    const values=Array.from({length:ends[op]},(_,j)=>read(op==='A'&&(j===3||j===4)));
    const pt=j=>[values[j]+(rel?pos[0]:0),values[j+1]+(rel?pos[1]:0)];
    const reflect=kind=>kind.includes(prior)&&prior&&handle?pos.map((v,j)=>2*v-handle[j]):pos.slice();
    const to=op==='H'?[values[0]+(rel?pos[0]:0),pos[1]]:op==='V'?[pos[0],values[0]+(rel?pos[1]:0)]:pt(values.length-2);
    if(op==='M'){
      if(paths.length>=32)throw Error('单件最多 32 条子轮廓。');
      loop=[{op,points:[to]}];paths.push(loop);cmd=rel?'l':'L';
    }else if(op==='A')loop.push(...arc(pos,[...values.slice(0,5),...to]));
    else if(op==='Q'||op==='T') {
      handle=op==='T'?reflect('QT'):pt(0);
      loop.push({op:'Q',points:[handle,to]});
    }else if(op==='C'||op==='S'){
      const first=op==='S'?reflect('CS'):pt(0);
      handle=op==='S'?pt(0):pt(2);
      loop.push({op:'C',points:[first,handle,to]});
    }else if(distance(pos,to)>EPS)loop.push({op:'L',points:[to]});
    prior=op;pos=to;
  }
  if(!paths.length)throw Error('请绘制轮廓。');
  return paths;
}
export const serializeProfile=paths=>paths.map(loop=>loop.map(({op,points})=>
  op+points.map(p=>p.map(roundCoord).join(' ')).join(' ')).join('')+'Z').join(' ');

export function flattenPaths(paths,steps=10) {
  let count=0;
  if(!Number.isInteger(steps)||steps<2||steps>48)throw Error('曲线分段应为 2～48。');
  return paths.map(path=>{
    const loop=[];
    for(const {op,points} of path) {
      const a=loop.at(-1),b=points[0],c=points[1],d=points[2];
      const divisions=op==='Q'||op==='C'?steps:1;
      for(let j=1;j<=divisions;j++){
        if(++count>1024)throw Error('轮廓采样超过 1024 点，请简化路径或减少曲线分段。');
        const t=j/divisions,s=1-t;
        const p=j===divisions?points.at(-1).slice():[0,1].map(i=>op==='Q'?
          s*s*a[i]+2*s*t*b[i]+t*t*c[i]:
          s**3*a[i]+3*s*s*t*b[i]+3*s*t*t*c[i]+t**3*d[i]);
        if(!loop.length||distance(loop.at(-1),p)>EPS)loop.push(p);
      }
    }
    if(loop.length>1&&distance(loop[0],loop.at(-1))<EPS)loop.pop();
    return loop;
  });
}

export function contains(loop,[x,y]){
  let inside=false;
  for(let i=0,j=loop.length-1;i<loop.length;j=i++){
    const [u,v]=loop[j],[a,b]=loop[i];
    if((v>y)!==(b>y)&&x<(a-u)*(y-v)/(b-v)+u)inside=!inside;
  }
  return inside;
}
export function inspectLoops(loops) {
  const edges=[];
  for(const loop of loops) {
    if(loop.length<3)throw Error('轮廓至少需要 3 个不同的点。');
    for(let i=0;i<loop.length;i++) {
      const a=loop[i],b=loop[(i+1)%loop.length],c=loop[(i+2)%loop.length];
      if(a.some(v=>!Number.isFinite(v)||Math.abs(v)>500))throw Error('轮廓坐标应在 ±500 米内。');
      if(Math.abs(cross(a,b,c))<1e-12&&(b[0]-a[0])*(c[0]-b[0])+(b[1]-a[1])*(c[1]-b[1])<0)
        throw Error('轮廓在相邻拐点处折返，请移动或移除重叠的点。');
      edges.push({a,b,l:Math.min(a[0],b[0]),r:Math.max(a[0],b[0]),lo:Math.min(a[1],b[1]),hi:Math.max(a[1],b[1])});
    }
  }
  edges.sort((a,b)=>a.l-b.l);
  for(let i=0;i<edges.length;i++){
    const {a,b,r,lo,hi}=edges[i];
    for(let j=i+1;j<edges.length&&edges[j].l<=r+EPS;j++){
      const {a:c,b:d,lo:v,hi:w}=edges[j];
      if(w<lo-EPS||v>hi+EPS||b===c||a===d)continue;
      if(cross(a,b,c)*cross(a,b,d)<=0&&cross(c,d,a)*cross(c,d,b)<=0)
        throw Error('轮廓有相交或相切的边。请分开外框和孔洞，或拆成独立部件。');
    }
  }
  if(loops.some(l=>Math.abs(area(l))<1e-8))throw Error('轮廓面积过小。');
}

// Even/odd nesting, not winding order, decides which rings form holes. Return
// outer rings CCW and holes CW, used by all three solid builders and the editor.
export function profileRegions(d,steps=10){
  const loops=flattenPaths(parseProfile(d),steps);
  inspectLoops(loops);
  const byArea=loops.sort((a,b)=>Math.abs(area(b))-Math.abs(area(a)));
  const regions=[],tree=[];
  for(const loop of byArea) {
    const parent=tree.findLast(it=>contains(it.loop,loop[0]));
    const hole=!!parent&&!parent.hole;
    if((area(loop)>0)===hole)loop.reverse();
    const region=hole?parent.region:{outer:loop,holes:[]};
    if(hole)region.holes.push(loop);else regions.push(region);
    tree.push({region,loop,hole});
  }
  return regions;
}
