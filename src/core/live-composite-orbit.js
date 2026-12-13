import { seededRandom } from './live-composite-graph.js';

// Deterministic 2.5D emitter. Front/back samples share one seed and trajectory.
export function drawOrbit(record,p,time,width,height) {
  const {canvas,context:ctx}=record;if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
  const count=Math.round(p.count),key=`${p.seed}/${count}`;
  if(record.orbitKey!==key){const random=seededRandom(p.seed);record.orbitKey=key;record.orbitSamples=Array.from({length:count},()=>[random(),(random()+random()+random()-1.5),random(),random(),random(),random()]);}
  ctx.clearRect(0,0,width,height);
  const base=p.color.slice(1).match(/../g).map(x=>parseInt(x,16)),palette=Array.from({length:8},(_,i)=>`rgb(${base.map(v=>Math.round(v+(255-v)*i/10)).join(',')})`);
  const pose=(s,t)=>{const u=((s[0]+t*p.speed*.075)%1+1)%1,angle=u*p.turns*Math.PI*2-t*p.speed*.52+s[1]*.09+Math.sin(u*23-t*.4)*p.turbulence*.25,z=Math.sin(angle),r=p.radius*(.75+.25*Math.sin(u*Math.PI)+Math.sin(u*29+t*.5)*p.turbulence*.16);
    const spray=s[5]>.94?3.8:1,filament=s[3]>.68?Math.sin(u*37+t*.7)*p.turbulence*.015:0;
    return {u,z,x:(p.x+Math.cos(angle)*(r+filament)+s[1]*p.dispersion*(.4+s[3])*spray)*width,y:(p.y+(u-.5)*p.height+z*.025+(s[2]-.5)*p.dispersion*2*spray+Math.sin(u*32-t*.6)*p.turbulence*.008)*height};};
  for(let i=0;i<count;i++){
    const s=record.orbitSamples[i],a=pose(s,time);
    if((p.layer==='front'&&a.z<0)||(p.layer==='back'&&a.z>=0))continue;
    const taper=Math.pow(Math.sin(Math.PI*a.u),.6),depth=.65+.35*(a.z+1)/2,twinkle=.75+.25*Math.sin(time*2+s[4]*24);
    const alpha=p.opacity*taper*depth*twinkle*(.25+s[3]*.75);if(alpha<.015)continue;
    const size=p.size*height/1080*(.35+Math.pow(s[4],3)*1.2),b=pose(s,time-p.shutter);
    ctx.strokeStyle=ctx.fillStyle=palette[Math.min(7,Math.floor(s[5]*8))];ctx.globalAlpha=alpha*.6;
    if(Math.abs(a.u-b.u)<.05&&p.shutter){ctx.lineWidth=Math.max(.35,size);ctx.beginPath();ctx.moveTo(b.x,b.y);ctx.lineTo(a.x,a.y);ctx.stroke();}
    ctx.globalAlpha=alpha;ctx.beginPath();ctx.arc(a.x,a.y,Math.max(.2,size),0,Math.PI*2);ctx.fill();
    if(s[5]>.995&&twinkle>.91){ctx.globalAlpha=alpha*.35;ctx.lineWidth=.5*height/1080;ctx.beginPath();ctx.moveTo(a.x-size*4,a.y);ctx.lineTo(a.x+size*4,a.y);ctx.moveTo(a.x,a.y-size*4);ctx.lineTo(a.x,a.y+size*4);ctx.stroke();}
  }
  ctx.globalAlpha=1;record.texture.needsUpdate=true;return record.texture;
}
