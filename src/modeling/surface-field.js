import { DT } from './constraints.js';

export function gridSize(o) {
  const {length}=o.surface;
  const target=Math.max(.053,Math.max(o.shape,length)/148);
  return [Math.max(12,Math.ceil(o.shape/target)),Math.max(12,Math.ceil(length/target))];
}

// Bounded damped wave equation on a rectangular grid with reflecting (zero
// normal derivative) edges. The CFL bound uses both spacings, including after
// a non-uniform scale. Impacts transfer one way from colliders to the water.
export function surfaceField(o) {
  const [nx,ny]=gridSize(o),stride=nx+1,total=stride*(ny+1);
  const state={id:o.id,prev:new Float32Array(total),cur:new Float32Array(total),next:new Float32Array(total),
    draw:new Float32Array(total),spray:[],impacts:0};
  const [sx,sy,sz]=o.scale,[ox,oy,oz]=o.position;
  const width=o.shape,length=o.surface.length,dx=width*sx/nx,dz=length*sz/ny;
  const theta=o.rotation[1]*Math.PI/180,co=Math.cos(theta),si=Math.sin(theta);
  const ds=Math.min(DT*(.9+1.2*o.surface.speed),.89/Math.hypot(1/dx,1/dz));
  const kx=(ds/dx)**2,kz=(ds/dz)**2,drag=Math.exp(-DT*.84);
  const events=o.surface.impulses;
  const impulses=new Float32Array(total);
  function excite(x,z,power,radius,t,foam,vx=0,vz=0) {
    if(Math.abs(x)>width/2||Math.abs(z)>length/2||!power)return;
    const u=(x/width+.5)*nx,v=(z/length+.5)*ny;
    const r=Math.max(Math.min(dx,dz)*1.2,radius);
    const spanX=Math.ceil(r*2/dx)+1,spanZ=Math.ceil(r*2/dz)+1;
    for(let y=Math.max(0,Math.floor(v)-spanZ);y<=Math.min(ny,v+spanZ);y++) {
      for(let i=Math.max(0,Math.floor(u)-spanX);i<=Math.min(nx,u+spanX);i++) {
        const d2=(((i-u)*dx)**2+((y-v)*dz)**2)/(r*r);
        // Balanced displacement: positive rim, depressed core, no DC drift.
        const force=(1-2*d2)*Math.exp(-2*d2);
        impulses[y*stride+i]-=.073*power*force/sy;
      }
    }
    if(foam){
      state.impacts++;
      state.spray.push({x,z,power,radius:r,t,vx,vz});
      if(state.spray.length>10)state.spray.shift();
    }
  }
  function advance(t,colliders) {
    const {prev,cur,next}=state;
    impulses.fill(0);
    for(const hit of events)if(hit.time<=t+1e-8&&(hit.time>t-DT+1e-8||(hit.time===0&&t===DT)))
      excite(hit.x,hit.z,hit.strength,.22+.13*hit.strength,t,true);
    for(const b of colliders) {
      if(b.guided)continue;
      const depth=oy-b.origin[1]+b.extent,last=oy-b.previous[1]+b.extent;
      if((depth<0&&last<0)||(depth>2*b.extent&&last>2*b.extent))continue;
      const entry=depth>=0&&last<0;
      const vx=b.origin[0]-ox,vz=b.origin[2]-oz;
      const x=(co*vx-si*vz)/sx,z=(si*vx+co*vz)/sz;
      const speed=Math.hypot(...b.velocity);
      const strength=entry?Math.min(3,.32+.38*speed):Math.min(.13,.027*speed);
      const speedLimit=Math.min(1,6/Math.max(1e-4,speed));
      const dx=(co*b.velocity[0]-si*b.velocity[2])*speedLimit;
      const dz=(si*b.velocity[0]+co*b.velocity[2])*speedLimit;
      excite(x,z,strength,b.radius*.92,t,entry,dx,dz);
    }
    for(let y=0;y<=ny;y++)for(let i=0;i<=nx;i++){
      const k=y*stride+i,h=cur[k];
      const l=cur[i?k-1:k],r=cur[i<nx?k+1:k];
      const up=cur[y?k-stride:k],down=cur[y<ny?k+stride:k];
      const value=h+impulses[k]+(h-prev[k])*drag+kx*(l+r-2*h)+kz*(up+down-2*h)-h*.00015;
      next[k]=Math.max(-.48/sy,Math.min(.48/sy,value));
    }
    state.prev=cur;state.cur=next;state.next=prev;
    if(state.spray.length&&t-state.spray[0].t>1.4)state.spray=state.spray.filter(s=>t-s.t<1.4);
  }
  function at(t,alpha) {
    const {draw,cur,prev}=state;
    for(let y=0;y<=ny;y++)for(let i=0;i<=nx;i++){
      const k=y*stride+i,x=i*dx,z=y*dz;
      const seconds=t*o.surface.speed;
      const ambient=(.009*Math.sin(x*2.37+z*.853+seconds*2.38)+.0058*Math.sin(z*3.14-x*1.49-seconds*2.53)+
        .0036*Math.sin(z*4.77+x*3.05+seconds*3.05))*o.surface.waves;
      draw[k]=prev[k]+alpha*(cur[k]-prev[k])+ambient/sy;
    }
  }
  function sample(x,z) {
    const u=((x-ox)*co-(z-oz)*si)/dx+nx/2,v=((x-ox)*si+(z-oz)*co)/dz+ny/2;
    if(u<0||u>nx||v<0||v>ny)return null;
    const i=Math.min(nx-1,Math.floor(u)),j=Math.min(ny-1,Math.floor(v));
    const k=j*stride+i,a=u-i,b=v-j,h=state.draw;
    const east=(1-b)*(h[k+1]-h[k])+b*(h[k+1+stride]-h[k+stride]);
    const north=(1-a)*(h[k+stride]-h[k])+a*(h[k+stride+1]-h[k+1]);
    const y=(1-b)*h[k]+b*h[k+stride]+a*east;
    return {height:oy+y*sy,gx:sy*(east*co/dx+north*si/dz),gz:sy*(north*co/dz-east*si/dx)};
  }
  return {
    state,advance,at,sample,
    save(){return {cur:state.cur.slice(),prev:state.prev.slice(),spray:state.spray.slice(),impacts:state.impacts};},
    restore(saved){
      state.cur.set(saved.cur);state.prev.set(saved.prev);
      state.spray=saved.spray.slice();state.impacts=saved.impacts;
    },
    stats(){
      let peak=0;
      for(const h of state.cur)peak=Math.max(peak,Math.abs(h)*sy);
      return {id:o.id,cells:[nx,ny],impacts:state.impacts,peak};
    }
  };
}
