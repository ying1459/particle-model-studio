// Fixed-camera fallback for a light work surface and a covered pointing hand.
// Compare against several frames of THIS clip; the detector has no external
// templates or assumed coordinates. It deliberately declines low-contrast scenes.
const clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
function mean(a){return a.reduce((s,n)=>s+n,0)/a.length;}
const norm=(x,y)=>Math.hypot(x,y)||1;
function unit(x,y){const n=norm(x,y);return [x/n,y/n]}
function center(list){
  let x=0,y=0;
  for(const p of list){x+=p[0];y+=p[1];}
  return [x/(list.length||1),y/(list.length||1)];
}
function gray(bytes) {
  const l=new Uint8Array(bytes.length/4);
  for(let i=0;i<l.length;i++)l[i]=(bytes[i*4]*5+bytes[i*4+1]*9+bytes[i*4+2]*2)>>4;
  return l;
}
export function backdropFrame(bytes){return gray(bytes)}

export class ContourAssist {
  constructor(w,h,samples,bounds,side='auto'){
    this.w=w;this.h=h;
    const bg=this.bg=new Uint8Array(w*h),scratch=new Uint8Array(samples.length);
    for(let i=0;i<bg.length;i++){
      for(let j=0;j<samples.length;j++)scratch[j]=samples[j][i];
      scratch.sort();bg[i]=scratch[Math.floor(samples.length*.72)];
    }
    const rows=[],cols=[];
    for(let y=0;y<h;y++){
      let total=0,n=0;
      for(let x=Math.floor(w*.33);x<.67*w;x+=3){total+=bg[y*w+x];n++;}
      rows.push(total/n);
    }
    for(let x=0;x<w;x++){
      let total=0,n=0;
      for(let y=Math.floor(.24*h);y<.61*h;y+=3){total+=bg[y*w+x];n++;}
      cols.push(total/n);
    }
    const level=mean(rows.slice(Math.floor(h*.2),Math.floor(.59*h)));
    this.level=level;
    const extent=(v,d)=>{
      let i=v.length>>1;
      while(i>6&&i<v.length-7){
        if(v[i]<level*.77 || v[i+2*d]-v[i-2*d]<-21)break;
        i+=d;
      }
      return i-3*d;
    };
    const [x0,y0,x1,y1]=bounds;
    this.bounds=[Math.max(extent(cols,-1),Math.ceil(x0*w/1280)),Math.max(extent(rows,-1),Math.ceil(y0*h/720)),
      Math.min(extent(cols,1),Math.floor(x1*w/1280)),Math.min(extent(rows,1),Math.floor(y1*h/720))];
    this.side=side;
    this.binary=new Uint8Array(w*h);
    this.queue=new Int32Array(w*h);
  }

  // Convert the moving component to an ordered outline. A fixed vertex count
  // permits interpolation at the source frame rate without storing a mask movie.
  outline(l,points,tip,palm,k) {
    const {w,h,bg,queue}=this, length=w*h;
    this.buffers||=[new Uint8Array(length),new Uint8Array(length),new Uint32Array((w+1)*(h+1))];
    const [a,b,sums]=this.buffers;
    const [x0,y0,x1,y1]=this.bounds;
    const box=(src,dst,r,threshold)=>{
      let p=0,g=w+1;
      for(let y=0;y<h;y++){
        let acc=0;
        for(let x=0;x<w;x++){
          const i=p+y+1;acc+=src[p++];
          sums[i+g]=acc+sums[i];
        }
      }
      dst.fill(0);
      for(let y=Math.max(y0-5,r+1);y<Math.min(y1+5,h-r-1);y++){
        const t=(y-r)*g,bt=(y+r+1)*g;
        for(let x=Math.max(x0-5,r+1);x<Math.min(x1+5,w-r-1);x++){
          const l=x-r,z=x+r+1;
          dst[y*w+x]=+(sums[bt+z]+sums[t+l]-sums[t+z]-sums[bt+l]>=threshold);
        }
      }
    };
    a.fill(0);
    for(const [x,y] of points)a[y*w+x]=1;
    box(a,b,Math.max(7,Math.round(24*k)),3);
    for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
      const i=w*y+x;
      if(!b[i])continue;
      const gradient=Math.abs(4*l[i]-l[i-3]-l[i+3]-l[i-3*w]-l[i+3*w]);
      if(Math.abs(l[i]-bg[i])>13||gradient>23)a[i]=1;
    }
    // A small core over the palm closes highlights which match the paper.
    const rad=Math.min(31*k,norm(palm[0]-tip[0],palm[1]-tip[1])*.24);
    for(let y=Math.max(y0,Math.floor(palm[1]-rad));y<=Math.min(y1,palm[1]+rad);y++){
      for(let x=Math.max(x0,Math.floor(palm[0]-rad));x<=Math.min(x1,palm[0]+rad);x++)
        if((x-palm[0])**2+(y-palm[1])**2<rad*rad)a[y*w+x]=1;
    }
    box(a,b,1,4);
    const dilate=Math.max(2,Math.round(4*k));
    box(b,a,dilate,1);
    box(a,b,dilate-1,Math.ceil((2*dilate-1)**2*.90));
    const steps=[1,w+1,w,w-1,-1,-w-1,-w,-w+1];
    let seed=0,max=0;
    for(let i=0;i<length;i++){
      if(b[i]!==1)continue;
      let first=i,tail=1;queue[0]=i;b[i]=2;
      let closest=Infinity;
      for(let h=0;h<tail;h++){
        const q=queue[h],dx=q%w-tip[0],dy=((q/w)|0)-tip[1];
        closest=Math.min(closest,dx*dx+dy*dy);
        for(let k=0;k<8;k++){
          const next=q+steps[k];if(b[next]===1){queue[tail++]=next;b[next]=2;}
        }
      }
      const rating=tail/(1+closest/2400);
      if(rating>max){seed=first;max=rating;}
    }
    if(!seed||max<95)return null;
    const edge=[];
    let cur=seed,dir=4,near=0,dist=Infinity;
    do{
      let d=(dir+1)%8;
      while(d!==dir&&!b[cur+steps[d]])d=(d+1)%8;
      if(!b[cur+steps[d]])break;
      const x=cur%w,y=cur/w|0,ds=(x-tip[0])**2+(y-tip[1])**2;
      if(ds<dist){dist=ds;near=edge.length;}
      edge.push([x,y]);cur+=steps[d];dir=(d+(d%2===0?6:5))%8;
    }while(cur!==seed&&edge.length<5000);
    if(edge.length<22||edge.length>=5000)return null;
    const outline=[];
    for(let i=0;i<88;i++){
      const [x,y]=edge[(near+Math.round(i*edge.length/88))%edge.length];
      outline.push([x*1280/w,y*720/h]);
    }
    return outline;
  }

  detect(bytes,point){
    const {w,h,bg,binary:m,queue,level}=this;
    const [x0,y0,x1,y1]=this.bounds;
    if(level<122||x1-x0<48||y1-y0<48)return null;
    const l=gray(bytes),k=Math.min(w/768,h/432);
    m.fill(0);
    for(let y=y0;y<y1;y++){
      for(let x=x0;x<x1;x++){
        const i=y*w+x,d=bg[i]-l[i];
        // Prefer changed warm midtones and deep motion edges, not the pale
        // contact shadow, static texture or the painted horizon.
        if((d>22&&bytes[i*4]-bytes[i*4+2]>14&&l[i]<level-13)||(d>49&&l[i]<level*.708))m[i]=1;
      }
    }
    const points=[];
    for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
      const i=y*w+x;if(m[i]!==1)continue;
      let tail=1;
      queue[0]=i;m[i]=2;
      for(let head=0;head<tail;head++){
        const j=queue[head];
        for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
          const p=j+dx+w*dy;
          if(m[p]===1){queue[tail++]=p;m[p]=2;}
        }
      }
      if(tail<Math.max(12,38*k*k))continue;
      for(let j=0;j<tail;j+=2)points.push([queue[j]%w,(queue[j]/w)|0]);
    }
    const n=points.length;
    if(n<64*k*k||n>(x1-x0)*(y1-y0)*.136)return null;
    const centroid=center(points);
    if(this.side==='auto'){
      const low=center(points.filter(p=>p[1]>centroid[1]));
      this.side=(point?point[0]*w/1280:centroid[0])<low[0]?'right':'left';
    }
    const sign=this.side==='right'?1:-1;
    const score=([x,y])=>x*sign+.57*y;
    let low=Infinity;for(const p of points)low=Math.min(low,score(p));
    const far=points.filter(p=>score(p)<=low+4.4*k);
    const d=center(far);
    const close=points.filter(([x,y])=>Math.hypot(x-d[0],y-d[1])<30*k);
    if(close.length<9)return null;
    const c=center(close);
    let xx=0,yy=0,xy=0;
    for(const [x,y] of close){xx+=(x-c[0])**2;yy+=(y-c[1])**2;xy+=(x-c[0])*(y-c[1]);}
    let [dx,dy]=unit(d[0]-c[0],d[1]-c[1]);
    const theta=.5*Math.atan2(2*xy,xx-yy);
    let cx=Math.cos(theta),cy=Math.sin(theta);
    if(cx*dx+cy*dy<0){cx*=-1;cy*=-1;}
    const shape=Math.hypot(xx-yy,2*xy)/(xx+yy+1);
    if(shape>.15)[dx,dy]=unit(dx*.18+cx*.82,dy*.18+cy*.82);
    // Find the pale cap beyond the moving knuckle. Score a fan of narrow
    // strips, rewarding local contrast inside and clear space on both sides.
    const inHand=points.filter(([x,y])=>Math.hypot(x-d[0],y-d[1])<145*k);
    const palm=center(inHand);
    const vertical=(palm[1]-d[1])/k;
    let best=-Infinity,angle=0;
    const evidence=(u,v)=>{
      const x=Math.round(u),y=Math.round(v);
      if(x<3||y<3||x>=w-3||y>=h-3)return 0;
      const o=y*w+x;
      const contrast=Math.abs(l[o]-.25*(l[o-3]+l[o+3]+l[o-3*w]+l[o+3*w]));
      return clamp(Math.max((Math.abs(l[o]-bg[o])-4)/15,(contrast-1)/6),0,1);
    };
    for(let deg=-90;deg<=90;deg+=10){
      const a=deg*Math.PI/180,forward=-Math.cos(a)*sign,down=Math.sin(a);
      let inside=0,outside=0;
      for(let r=5;r<19;r+=2){
        const x=d[0]+forward*r*k,y=d[1]+down*r*k;
        for(let s=-4;s<=4;s+=2)inside+=evidence(x-down*s*k,y+forward*s*k);
        for(const z of [-12,12])outside+=evidence(x-down*z*k,y+forward*z*k);
      }
      const alignment=.068*Math.cos((Math.abs(deg)-55)*.038);
      let score=inside/35-.48*outside/14+alignment;
      score+=clamp((vertical-50)/9,0,1)*(.105-.255*deg/90);
      if(dy<-.74 && dx*sign<-.24 && deg<-10)score+=.12;
      if(Math.abs(dx)<.35 && dy<-.75 && deg>20)score+=.17;
      if(dx*sign<-.8 && dy>-.7 && vertical<48 && Math.abs(deg)<=20)score+=.06;
      if(score>best){best=score;angle=deg;}
    }
    angle=clamp(angle,-68,67);
    if(angle>12)angle=.46*angle+.54*48;
    else if(angle<-20)angle=.55*angle-.45*61;
    const reach=(angle>16?23.5:angle<-20?21:16)*k*clamp(.66+Math.sqrt(close.length/130)*.34,.86,1.11);
    const tip=[d[0]-Math.cos(angle*Math.PI/180)*sign*reach,d[1]+Math.sin(angle*Math.PI/180)*reach];
    const scale=p=>[clamp(p[0]/w,0,1)*1280,clamp(p[1]/h,0,1)*720];
    return {tip:scale(tip),palm:scale(palm),outline:this.outline(l,points,tip,palm,k),axis:[dx,dy],contrast:shape};
  }
}
