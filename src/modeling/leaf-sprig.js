import * as THREE from 'three';
import { rng } from '../core/elevation.js';

// A plain box mip of a cutout either swallows the gaps or erases the stem.
// Filter colour in associated alpha, then restore the original *area* above
// the cut at each usable scale. Never feed the corrected alpha into the next
// level. The original RGBA image stays available for interchange (glTF).
export function coverageMips(map,cut){
  const threshold=Math.round(cut*255);
  let {width:w,height:h,data}=map.image;
  let hits=0;
  for(let i=3;i<data.length;i+=4)if(data[i]>=threshold)hits++;
  const fraction=Math.min(1,hits/(w*h)*1.103),hist=new Uint32Array(256);
  const mip=[map.image];
  while(w>1||h>1){
    const nx=Math.max(1,w>>1),ny=Math.max(1,h>>1);
    const raw=new Uint8Array(nx*ny*4),out=new Uint8Array(raw.length);
    hist.fill(0);
    for(let j=0,k=0;j<ny;j++)for(let i=0;i<nx;i++,k+=4){
      const p=8*(j*w+i),u=w>1?4:0,v=h>1?4*w:0;
      const a=data[p+3],b=data[p+u+3],c=data[p+v+3],d=data[p+u+v+3];
      const sum=a+b+c+d;
      for(let l=0;l<3;l++){
        const m=p+l;
        out[k+l]=raw[k+l]=sum?Math.round((data[m]*a+data[m+u]*b+data[m+v]*c+data[m+u+v]*d)/sum):data[m];
      }
      hist[raw[k+3]=(sum+2)>>2]++;
    }
    let cutAt=255,n=0;
    const target=Math.max(1,Math.round(fraction*nx*ny));
    while(cutAt>1&&(n+=hist[cutAt])<target)cutAt--;
    // Very small footprints cannot encode the outline, and abruptly losing
    // all subpixel branches leaves a ridge of bare trunks. Approach a stable
    // test value at the last two mips; the rasterizer samples the silhouette.
    const gain=Math.min(2.8,Math.max(.43,(threshold+2)/cutAt));
    for(let k=3;k<raw.length;k+=4)out[k]=Math.min(255,Math.round(raw[k]*gain));
    if(nx===1&&ny===1&&hits>0)out[3]=threshold+1;
    mip.push({width:nx,height:ny,data:out});
    data=raw;w=nx;h=ny;
  }
  map.mipmaps=mip;map.generateMipmaps=false;
  map.magFilter=THREE.LinearFilter;map.minFilter=THREE.LinearMipmapLinearFilter;
  map.needsUpdate=true;
  return map;
}

// A terminal spray, never a whole tree or a billboard. Construct each
// fork first, then attach short fan-shaped needles or pinnate leaflets.
// The empty spaces between shoots matter as much as the pigment.
export function sprig(seed,needles,cut){
  const random=rng(seed),n=256,pix=new Uint8Array(n*n*4);
  for(let i=0;i<pix.length;i+=4){pix[i]=173;pix[i+1]=178;pix[i+2]=153;}
  function stroke(x,y,ex,ey,r,tip,tone,warmth,blade=false){
    const dx=ex-x,dy=ey-y,inv=1/Math.max(.0001,dx*dx+dy*dy);
    const bound=Math.max(tip,r)+.67;
    const left=Math.max(0,Math.floor(Math.min(x,ex)-bound)),right=Math.min(n-1,Math.ceil(Math.max(x,ex)+bound));
    const top=Math.max(0,Math.floor(Math.min(y,ey)-bound)),end=Math.min(n-1,Math.ceil(Math.max(y,ey)+bound));
    for(let j=top;j<=end;j++)for(let i=left;i<=right;i++){
      const t=Math.max(0,Math.min(1,((i-x)*dx+(j-y)*dy)*inv));
      const radius=blade?tip+r*4*t*(1-t):r+(tip-r)*t;
      const dist=(i-x-t*dx)**2+(j-y-t*dy)**2;
      if(dist>(radius+.55)**2)continue;
      const a=Math.min(1,radius+.55-Math.sqrt(dist));
      const k=4*(j*n+i),l=255*tone*(.89+.12*t+(blade?Math.sign((i-x)*dy-(j-y)*dx)*.124:0));
      const alpha=1-a;
      pix[k]=Math.min(255,Math.round(l*warmth*a+alpha*pix[k]));
      pix[k+1]=Math.min(255,Math.round(l*a+alpha*pix[k+1]));
      pix[k+2]=Math.min(255,Math.round(l*(1.57-.7*warmth)*a+alpha*pix[k+2]));
      pix[k+3]=Math.round(a*255+alpha*pix[k+3]);
    }
  }
  const yaw=(random()-.5)*22,stem=y=>127.5+Math.sin(y*.019)*8+y*yaw/n;
  const trunk=needles?246:235;
  for(let y=0;y<trunk;y+=12)stroke(stem(y),y,stem(y+12),y+12,3.85-y*.0115,3.71-y*.0115,.43+y*.001,1.19);
  function frond(x,y,dx,dy,count,l){
    const bend=(random()-.5)*.32;
    const u=t=>x+t*dx+dy*bend*t*(1-t),v=t=>y+t*dy-dx*bend*t*(1-t);
    for(let k=0;k<3;k++)stroke(u(k/3),v(k/3),u((k+1)/3),v((k+1)/3),1.69-k*.39,1.3-k*.39,.492,1.18);
    const dir=Math.atan2(dy,dx),hue=.56+random()*.36;
    for(let j=0;j<count;j++){
      const f=(j+.75*random()+.18)/count;
      const sign=j%2?1:-1;
      const a=dir+sign*(.72+.83*random())*(1-.57*f*f);
      const length=l*(.28+.57*random()+.32*(1-f*f));
      const tone=hue*(.72+random()*.5+.12*f);
      const x0=u(f),y0=v(f);
      const x1=x0+Math.cos(a)*length,y1=y0+Math.sin(a)*length;
      if(needles){
        stroke(x0,y0,x1,y1,.86+1.15*random(),.18,tone,.88+.19*random());
      }else{
        const x2=x0+(x1-x0)*.26,y2=y0+(y1-y0)*.26;
        stroke(x0,y0,x2,y2,.86,.68,.51,1.12);
        stroke(x2,y2,x1,y1,2.6+random()*2.74,.46,tone,.84+.25*random(),true);
      }
    }
  }
  const branches=needles?21:14;
  for(let j=0;j<branches;j++){
    const f=(j+.54*random())/branches;
    const y=8+209*f,x=stem(y),side=j%2?1:-1;
    const spread=needles?(1-.91*f)**.66:Math.sin(Math.PI*(.15+.73*f))**.64;
    const dx=side*spread*(64+random()*37);
    const dy=Math.min(238-y,17+random()*39+f*19);
    frond(x,y,dx,dy,needles?28:15,(needles?19:25)*(1-.32*f));
    if(needles&&j<15){
      const t=.32+.34*random();
      frond(x+dx*t,y+dy*t,.41*dx,dy*.3+(j%3?19:-17),14,13);
    }
  }
  frond(stem(208),208,yaw*.49,37,16,15);
  const map=new THREE.DataTexture(pix,n,n);
  map.name='GrowthMask';
  return coverageMips(map,cut);
}
