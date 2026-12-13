import { actorAt } from '../core/scene-motion.js';
import { DT } from './constraints.js';

const bound=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
// Submerged spherical cap volume, divided by the sphere's full volume.
// d is cap depth divided by the diameter. No prescribed bobbing keyframes.
const fraction=d=>d*d*(3-2*d);
export function releasedSphere(o,field,water,pace) {
  const radius=.57*o.scale[1],release=o.motion?.end||0;
  const a=water.rotation[1]*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
  const [wx,wy,wz]=water.position;
  const halfX=water.shape*water.scale[0]/2,halfZ=water.surface.length*water.scale[2]/2;
  const density=Math.max(.02,fraction(o.buoy.draft));
  const onPath=t=>actorAt(o,Math.max(0,Math.min(t,release)),pace).position;
  const state={center:onPath(0),last:onPath(0),velocity:[0,0,0],immersion:0,free:false,impact:null,spin:0,lastSpin:0};
  function advance(frame,t){
    const dt=Math.min(DT,Math.max(0,t-release));
    state.last=state.center.slice();state.lastSpin=state.spin;
    if(dt<=1e-10){
      state.center=frame.origin.slice();
      frame.guided=true;
      return;
    }
    if(!state.free) {
      state.free=true;
      const span=Math.max(.0001,Math.min(DT,release));
      state.center=onPath(release);
      const prev=onPath(release-span);
      state.velocity=state.center.map((n,k)=>bound((n-prev[k])/span,-32,32));
    }
    const [x,y,z]=state.center;
    let [vx,vy,vz]=state.velocity;
    // Sample the previous solved field, not the displacement created by the
    // current impact. Keep the mechanical integrator stable under fast waves.
    const sample=field.sample(x,z);
    const level=sample?wy+bound(sample.height-wy,-radius*.26,radius*.26):wy;
    const d=sample?bound((level+radius-y)/(2*radius),0,1):0;
    const submerged=fraction(d);
    const lift=bound(submerged/density,0,5);
    vy+=9.81*(lift-1)*dt;
    if(sample&&d>0) {
      vx-=2.46*lift*dt*bound(sample.gx,-.36,.36);
      vz-=2.46*lift*dt*bound(sample.gz,-.36,.36);
    }
    const resistance=Math.sqrt(submerged);
    const slow=Math.exp(-dt*(.066+resistance*(3.9+.74*Math.hypot(vx,vz))));
    vx*=slow;vz*=slow;vy*=Math.exp(-dt*(.031+7.3*resistance));
    let X=x+vx*dt,Y=y+vy*dt,Z=z+vz*dt;
    // Side-wall response uses local tank coordinates, even after a yaw.
    if(sample&&Y-radius<wy) {
      const u=c*(X-wx)-s*(Z-wz),v=s*(X-wx)+c*(Z-wz);
      let du=c*vx-s*vz,dv=s*vx+c*vz;
      const rx=Math.max(.001,halfX-radius),rz=Math.max(.001,halfZ-radius);
      const U=bound(u,-rx,rx),V=bound(v,-rz,rz);
      if(u!==U)du*=-.38;if(v!==V)dv*=-.38;
      X=wx+U*c+V*s;Z=wz-U*s+V*c;vx=c*du+s*dv;vz=-s*du+c*dv;
    }
    const bed=(sample?wy-water.surface.depth:0)+radius;
    if(Y<bed){Y=bed;vy=Math.abs(vy)*.25;vx*=.97;vz*=.97;}
    if(sample&&state.impact===null&&state.last[1]-radius>wy&&Y-radius<=wy){
      const f=bound((state.last[1]-radius-wy)/(state.last[1]-Y),0,1);
      state.impact=t-DT+DT*f;
    }
    state.center=[X,Y,Z];state.velocity=[vx,vy,vz];state.immersion=d;
    state.spin-=Math.hypot(vx,vz)*dt/radius;
    frame.origin=state.center;frame.velocity=state.velocity;frame.previous=state.last;
    frame.guided=false;
  }
  function apply(part,alpha,packing){
    if(!state.free||!part)return;
    const p=state.center.map((v,k)=>state.last[k]+alpha*(v-state.last[k]));
    part.group.position.fromArray(p);
    if(o.motion?.roll)part.group.rotation.z+=state.lastSpin+(state.spin-state.lastSpin)*alpha;
    if(p[1]<wy+radius*1.6)packing?.reserve(p[0],p[2],radius);
  }
  return {advance,apply,state,save:()=>structuredClone(state),restore:saved=>Object.assign(state,structuredClone(saved)),
    stats:()=>({id:o.id,release,impact:state.impact,center:state.center.slice(),velocity:state.velocity.slice(),immersion:state.immersion})};
}
