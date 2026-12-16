import { terrainSampler,sampledLattice,coverSamples } from '../core/elevation.js';

const rad=Math.PI/180;
const ink='#7cf3d4',amber='#ffc675',paper='#edf5fb';
const clamp=(n,l,h)=>Math.min(h,Math.max(l,n));
const fmt=n=>String(+n.toFixed(2));
const rgb=c=>[1,3,5].map(i=>parseInt(c.slice(i,i+2),16));

// Editor-only topographic relief. A low-resolution shaded index map is
// regenerated on edits, not on every pointer event. The readout and mesh use
// the exact triangulated sampler, irrespective of the map's display scale.
export function createLandMap(canvas,read,scene,info,report){
  const ctx=canvas.getContext('2d');
  const relief=document.createElement('canvas');
  let lastGround='',lastLayer='',samplePoints=[],metrics=null,lattice=null;
  let box,field,low,high,frame=0,dirty=true,hover=null,zoom=1,panX=0,panY=0,panning=null;
  const project=(x,z)=>[box.l+(x/box.w+.5)*box.dx,box.t+(z/box.d+.5)*box.dy];
  const unproject=(x,z)=>[((x-box.l)/box.dx-.5)*box.w,((z-box.t)/box.dy-.5)*box.d];
  function terrain(o){
    field=terrainSampler(o);
    const t=o.terrain,base=rgb(o.color),stone=rgb(t.rock),white=rgb(t.snowColor);
    const nx=relief.width=Math.max(28,Math.round(Math.min(580,box.dx*.57))),nz=relief.height=Math.max(28,Math.round(Math.min(580,box.dy*.57)));
    const surface=relief.getContext('2d'),image=surface.createImageData(nx,nz);
    const points=new Float32Array(nx*nz);
    low=Infinity;high=-Infinity;
    for(let j=0,k=0;j<nz;j++)for(let i=0;i<nx;i++,k++){
      const h=field.point((i/(nx-1)-.5)*o.shape,(j/(nz-1)-.5)*t.length);
      points[k]=h;low=Math.min(low,h);high=Math.max(high,h);
    }
    const span=Math.max(.01,high-low);
    const step=10**Math.floor(Math.log10(span/8));
    const spacing=Math.max(.01,[1,2,5,10].find(n=>n*step>=span/10)*step||step*10);
    const ice=Math.cos(t.snowSlope*rad),cliff=Math.cos(t.cliff*rad);
    for(let j=0,k=0;j<nz;j++)for(let i=0;i<nx;i++,k++){
      const h=points[k],a=i?points[k-1]:h,b=j?points[k-nx]:h;
      const dx=(h-a)*nx/o.shape,dz=(h-b)*nz/t.length;
      const y=1/Math.sqrt(1+dx*dx+dz*dz);
      const tint=t.snow&&h>t.snowLine&&y>ice?white:y<cliff?stone:base;
      const e=(h-low)/span;
      let light=(.72+.41*clamp((dx+dz)*y,-1,1))*(.65+.42*e);
      if(span>.03&&(Math.floor(h/spacing)!==Math.floor(a/spacing)||Math.floor(h/spacing)!==Math.floor(b/spacing)))light+=.21;
      const m=4*k;
      image.data[m]=tint[0]*light+10;image.data[m+1]=tint[1]*light+16;image.data[m+2]=tint[2]*light+21;
      image.data[m+3]=255;
    }
    surface.putImageData(image,0,0);dirty=false;
  }
  function dot(x,y,r,color,edge='#0a111b'){
    ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();
    if(edge){ctx.lineWidth=1.1;ctx.strokeStyle=edge;ctx.stroke();}
  }
  function text(x,y,s,color=paper){
    ctx.lineWidth=3;ctx.strokeStyle='#101820d9';ctx.strokeText(s,x,y);
    ctx.fillStyle=color;ctx.fillText(s,x,y);
  }
  function region(p,active,color){
    if(!p.enabled&&!active)return;
    const w=(p.width||box.w)*.5,d=(p.length||box.d)*.5;
    ctx.save();
    ctx.translate(...project(p.x,p.z));ctx.scale(box.dx/box.w,box.dy/box.d);ctx.rotate(-p.angle*rad);
    ctx.beginPath();
    if(p.oval)ctx.ellipse(0,0,w,d,0,0,Math.PI*2);else ctx.rect(-w,-d,2*w,2*d);
    ctx.restore();
    ctx.strokeStyle=active?color:color+'88';ctx.lineWidth=active?2:1;
    ctx.fillStyle=color+(active?'22':'0a');ctx.fill();ctx.stroke();
    const [x,z]=project(p.x,p.z);
    if(active){dot(x,z,5,color);text(x+10,z-7,p.name,color);}
  }
  // A first click, resize or a second stroke after zoom can precede the
  // next RAF. Resolve the same inexpensive transform for paint and input;
  // never require a synchronous terrain bake for a pointer hit.
  function layout(o,w,h){
    const t=o.terrain;
    const ratio=clamp(o.shape/t.length,.32,3.4);
    const dx=Math.max(5,Math.min(w-74,(h-54)*ratio))*zoom,dy=dx/ratio;
    panX=clamp(panX,-dx*.48,dx*.48);panY=clamp(panY,-dy*.48,dy*.48);
    box={l:(w-dx)/2+panX,t:(h-dy)/2+panY,dx,dy,w:o.shape,d:t.length};
  }
  function draw(){
    frame=0;
    const {draft:o,tab,index,cell,tool,radius,point,sculpting}=read();
    const coarse=sculpting&&o.terrain.erosion>0&&o.terrain.resolution>112;
    const t=o.terrain,w=canvas.clientWidth,h=canvas.clientHeight;
    if(w<120||h<90)return;
    const scale=Math.min(2,devicePixelRatio||1);
    if(canvas.width!==Math.round(w*scale)||canvas.height!==Math.round(h*scale)){
      canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);dirty=true;
    }
    ctx.setTransform(scale,0,0,scale,0,0);
    ctx.clearRect(0,0,w,h);ctx.font='11px Consolas,"Microsoft YaHei",sans-serif';ctx.textBaseline='middle';
    layout(o,w,h);
    const {l,t:top,dx,dy}=box;
    if(dirty){
      const {layers,...shape}=t;
      const ground=JSON.stringify([o.shape,o.color,shape]);
      if(lastGround!==ground){
        lastGround=ground;lattice=null;lastLayer='';
      }
      terrain(coarse?{...o,terrain:{...t,resolution:112}}:o);
      const selection=tab==='layers'&&layers[index]?.enabled?layers[index]:null;
      const layerKey=selection?JSON.stringify(selection):'';
      if(lastLayer!==layerKey){
        lastLayer=layerKey;samplePoints=[];metrics=null;
        if(selection){
          lattice??=sampledLattice(field);
          metrics=coverSamples(o,selection,field,lattice,(_i,x,_y,z)=>{
            if(samplePoints.length<1300)samplePoints.push([x,z]);
          });
        }
      }
      report(metrics);
    }
    ctx.drawImage(relief,l,top,dx,dy);
    ctx.strokeStyle='#536571';ctx.lineWidth=1;ctx.strokeRect(l,top,dx,dy);
    const rows=t.heights.length,cols=t.heights[0].length;
    ctx.fillStyle='#a0b2c1';
    for(let i=0;i<=4;i++){
      const x=l+i*dx/4,z=top+(4-i)*dy/4;
      if(i%2===0||dx>290){ctx.textAlign='center';ctx.fillText(fmt((i/4-.5)*o.shape),x,top-12);}
      if(i%2===0||dy>150){ctx.textAlign='right';ctx.fillText(fmt((.5-i/4)*t.length),l-8,z);}
    }
    ctx.textAlign='left';
    ctx.fillText('+X',l+dx+8,top);
    ctx.fillText('+Z',l-20,top+dy+14);
    ctx.save();ctx.beginPath();ctx.rect(l-5,top-5,dx+10,dy+10);ctx.clip();
    for(const [i,p] of t.pads.entries())region(p,tab==='pads'&&index===i,amber);
    if(tab==='layers')for(const [i,p] of t.layers.entries())if(i!==index)region(p,false,ink);
    for(const [i,p] of t.paths.entries()){
      const active=tab==='paths'&&i===index;
      if(!p.enabled&&!active)continue;
      ctx.beginPath();p.points.forEach((xz,j)=>ctx[j?'lineTo':'moveTo'](...project(...xz)));
      ctx.lineJoin=ctx.lineCap='round';
      ctx.lineWidth=Math.max(1.25,p.width*dx/o.shape);ctx.strokeStyle=p.paint?p.color:'#b4d4e199';ctx.stroke();
      ctx.lineWidth=active?2:1;ctx.strokeStyle=active?ink:'#ffd28c9c';ctx.stroke();
      if(active)for(const [k,xz] of p.points.entries()){
        const [x,z]=project(...xz);dot(x,z,point===k?5:3.7,point===k?amber:ink);text(x+6,z-9,String(k+1));
      }
    }
    // Existing origins are alignment guides only; this is never a render layer.
    const a=o.rotation[1]*rad,c=Math.cos(a),s=Math.sin(a);
    if(!o.rotation[0]&&!o.rotation[2])for(const p of scene.objects){
      if(!p.visible||p.along||p.motion?.track||p.type==='terrain')continue;
      const x=p.position[0]-o.position[0],z=p.position[2]-o.position[2];
      const [i,j]=project((x*c-z*s)/o.scale[0],(x*s+z*c)/o.scale[2]);
      dot(i,j,2.5,'#e3ebff');
    }
    if(tab==='layers'&&t.layers[index]){
      if(metrics){
        ctx.fillStyle='#a3f8cbca';
        const size=metrics.placed>300?1.75:3.3;
        for(const pos of samplePoints){
          const [x,z]=project(...pos);ctx.fillRect(x-size/2,z-size/2,size,size);
        }
      }
      const areas=[t.layers[index],...(t.layers[index].zones||[])];
      for(const [i,a] of areas.entries())if(i!==point)region(a,false,ink);
      region(areas[point]||areas[0],true,point?amber:ink);
    }
    if(tab==='heights'){
      const stepX=dx/(cols-1),stepZ=dy/(rows-1);
      ctx.strokeStyle='#def3ff44';ctx.lineWidth=.7;
      for(let i=0;i<cols;i++){
        const x=l+stepX*i;ctx.beginPath();ctx.moveTo(x,top);ctx.lineTo(x,top+dy);ctx.stroke();
      }
      for(let j=0;j<rows;j++){
        const z=top+stepZ*j;ctx.beginPath();ctx.moveTo(l,z);ctx.lineTo(l+dx,z);ctx.stroke();
        for(let i=0;i<cols;i++){
          const x=l+stepX*i,active=cell[0]===i&&cell[1]===j;
          dot(x,z,active?5:Math.min(3,stepZ*.19,stepX*.19),active?amber:'#c6ebdfdc');
          if(active||stepX>54&&stepZ>31)text(x+(i===cols-1?-32:6),z+(j===0?13:-11),fmt(t.heights[j][i]),active?amber:paper);
        }
      }
      if(hover&&tool!=='point'){
        const [x,z]=project(...hover);
        ctx.lineWidth=1.4;ctx.beginPath();ctx.ellipse(x,z,stepX*radius,stepZ*radius,0,0,Math.PI*2);
        ctx.strokeStyle=tool==='lower'?'#ffb296':ink;ctx.stroke();ctx.fillStyle='#95ffe019';ctx.fill();
      }
    }
    ctx.restore();
    const y=hover?field.sample(...hover):null;
    info.title='滚轮缩放 · 中键或 Alt 拖动平移 · 双击中键复位';
    info.textContent=(coarse?'水蚀预览 · 松开精算  ':'')+Math.round(zoom*100)+'%   '+(y===null?'高程范围  '+fmt(low)+' … '+fmt(high)+' m':'X '+fmt(hover[0])+'    Y '+fmt(y)+'    Z '+fmt(hover[1])+' m');
  }
  function update(rebuild=false){
    dirty||=rebuild;
    if(!frame)frame=requestAnimationFrame(draw);
  }
  const reset=()=>{zoom=1;panX=panY=0;update(true);};
  canvas.onwheel=e=>{
    if(panning||e.buttons)return;
    e.preventDefault();
    const prior=zoom,bounds=canvas.getBoundingClientRect();
    zoom=clamp(zoom*Math.exp(-e.deltaY*.0018),1,8);
    if(zoom<=1)return reset();
    const x=e.clientX-bounds.left-bounds.width/2,z=e.clientY-bounds.top-bounds.height/2;
    panX=x-(x-panX)*zoom/prior;panY=z-(z-panY)*zoom/prior;
    update(true);
  };
  let last=0;
  canvas.addEventListener('pointerdown',e=>{
    if(e.button!==1&&!(e.altKey&&e.button===0))return;
    e.preventDefault();e.stopImmediatePropagation();
    if(e.button===1&&e.timeStamp-last<300){last=0;return reset();}
    last=e.timeStamp;
    panning=[e.clientX-panX,e.clientY-panY];canvas.setPointerCapture(e.pointerId);
    canvas.style.cursor='grabbing';
  });
  canvas.addEventListener('pointermove',e=>{
    if(!panning)return;
    e.stopImmediatePropagation();panX=e.clientX-panning[0];panY=e.clientY-panning[1];
    update();
  });
  canvas.addEventListener('lostpointercapture',()=>{panning=null;canvas.style.cursor='';});
  const observer=new ResizeObserver(()=>update(true));observer.observe(canvas);
  update(true);
  return {
    update,reset,
    position(event,allow=false){
      const r=canvas.getBoundingClientRect(),w=canvas.clientWidth,h=canvas.clientHeight;
      if(w<120||h<90||!r.width||!r.height)return null;
      layout(read().draft,w,h);
      const [x,z]=unproject((event.clientX-r.left)*w/r.width,(event.clientY-r.top)*h/r.height);
      if(!allow&&(Math.abs(x)>box.w*.5+4*box.w/box.dx||Math.abs(z)>box.d*.5+4*box.d/box.dy))return null;
      return [clamp(x,-box.w/2,box.w/2),clamp(z,-box.d/2,box.d/2)];
    },
    dist(xz,p){return Math.hypot((xz[0]-p[0])*box.dx/box.w,(xz[1]-p[1])*box.dy/box.d);},
    hover(p){hover=p;update();},
    destroy(){observer.disconnect();cancelAnimationFrame(frame);}
  };
}
