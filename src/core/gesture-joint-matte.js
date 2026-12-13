import * as THREE from 'three';
import { plateToScreen } from './gesture-authoring.js';
import { palmSample } from './water-gesture.js';

// A no-model fallback for clips with a tracked hand but no supplied holdout.
// The matte is built from timestamped joints, never from the cursor sprite.
export function handAt(samples,time) {
  if(!samples?.length || time<samples[0][0]-.085 || time>samples.at(-1)[0]+.085)return null;
  let i=0,j=samples.length-1;
  while(j-i>1){const m=(i+j)>>1;if(samples[m][0]<=time)i=m;else j=m;}
  const a=samples[i],b=samples[j],dur=b[0]-a[0];
  if(dur>.275 && Math.min(Math.abs(a[0]-time),Math.abs(b[0]-time))>.08)return null;
  const t=!dur?0:dur>.275?(time-a[0]>dur*.5?1:0):Math.min(1,Math.max(0,(time-a[0])/dur));
  return a.slice(1).map((v,k)=>v+(b[k+1]-v)*t);
}
export class JointMatte {
  constructor(){
    this.canvas=document.createElement('canvas');
    this.canvas.width=1280;this.canvas.height=720;
    this.ctx=this.canvas.getContext('2d');
    this.texture=new THREE.CanvasTexture(this.canvas);
    this.texture.generateMipmaps=false;
    this.texture.magFilter=this.texture.minFilter=THREE.LinearFilter;
  }
  render(hand,m){
    const c=this.ctx;
    c.clearRect(0,0,1280,720);
    if(hand.length===176){
      c.beginPath();
      for(let i=0;i<hand.length;i+=2){
        const p=plateToScreen([hand[i],hand[i+1]],m);
        if(i===0)c.moveTo(...p);else c.lineTo(...p);
      }
      c.closePath();c.fillStyle=c.strokeStyle='white';c.lineJoin='round';c.lineWidth=1.5;c.fill();c.stroke();
      this.texture.needsUpdate=true;return this.texture;
    }
    const p=Array.from({length:21},(_,i)=>plateToScreen([hand[2*i],hand[2*i+1]],m));
    const radius=Math.hypot(p[5][0]-p[17][0],p[5][1]-p[17][1]);
    const size=Math.max(4,Math.min(410,Math.max(radius,.56*Math.hypot(p[0][0]-p[9][0],p[0][1]-p[9][1]))));
    c.fillStyle=c.strokeStyle='#fff';c.lineJoin=c.lineCap='round';
    function line(ids,width,fill=false){
      c.beginPath();
      for(const [j,id] of ids.entries()){const q=Array.isArray(id)?id:p[id];if(j)c.lineTo(...q);else c.moveTo(...q);}
      c.lineWidth=size*width;
      if(fill){c.closePath();c.fill();}
      c.stroke();
    }
    line([0,1,2,5,9,13,17],.26,true);
    for(const [i,width] of [[1,.235],[5,.19],[9,.196],[13,.188],[17,.17]]){
      line([i,i+1,i+2,i+3],width);
    }
    const v=[p[0][0]-p[9][0],p[0][1]-p[9][1]];
    line([0,[p[0][0]+v[0]*1.36,p[0][1]+v[1]*1.36]],.65);
    this.texture.needsUpdate=true;
    return this.texture;
  }
  dispose(){this.texture.dispose();}
}

// White covers the water, black restores it, transparent leaves the existing
// mask untouched. Apply in drawing order so a later stroke can correct an earlier one.
export class RepairMatte extends JointMatte {
  paint(strokes,track,t,m,sx,sy){
    const c=this.ctx;
    c.clearRect(0,0,1280,720);
    c.save();c.scale(sx,sy);
    c.lineCap=c.lineJoin='round';
    for(const s of strokes){
      const delta=[0,0];
      if(s.follow){
        const old=palmSample(track,s.time),now=palmSample(track,t);
        delta[0]=now[0]-old[0];delta[1]=now[1]-old[1];
      }
      const p=([x,y])=>{
        const q=plateToScreen([x+delta[0],y+delta[1]],m);
        return [q[0]/sx,q[1]/sy];
      };
      c.strokeStyle=c.fillStyle=s.action==='cover'?'#fff':'#000';
      c.lineWidth=2*s.radius;
      c.beginPath();
      if(s.points.length===1){c.arc(...p(s.points[0]),s.radius,0,Math.PI*2);c.fill();}
      else {
        c.moveTo(...p(s.points[0]));
        for(let i=1;i<s.points.length;i++)c.lineTo(...p(s.points[i]));
        c.stroke();
      }
    }
    c.restore();
    this.texture.needsUpdate=true;
    return this.texture;
  }
}
