import * as THREE from 'three';
import { actorAt } from '../core/scene-motion.js';

// World transform of the rigid mount. The solver keeps free masses in world
// coordinates, so moving a pinned actor drags only its actual attachments.
export function poseMatrix(o,t,pace){
  const pose=actorAt(o,t,pace),r=o.rotation.map(THREE.MathUtils.degToRad);
  r[1]+=pose.yaw;r[2]+=pose.roll||0;
  return new THREE.Matrix4().compose(new THREE.Vector3(...pose.position),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)),new THREE.Vector3(...o.scale));
}
export function makeCollider(o,group){
  const box=new THREE.Box3();
  // new static design sources live under one rigid mount. Count shared local
  // geometry once, without applying the current time transform a second time.
  group.traverse(node=>{
    if(!node.isMesh)return;
    if(!node.geometry.boundingBox)node.geometry.computeBoundingBox();
    box.union(node.geometry.boundingBox.clone().applyMatrix4(node.matrix));
  });
  const size=box.getSize(new THREE.Vector3()).multiply(new THREE.Vector3(...o.scale)).multiplyScalar(.5);
  const half=size.toArray(),center=box.getCenter(new THREE.Vector3());
  const radius=Math.max(...half);
  function at(t,pace){
    const transform=poseMatrix(o,t,pace),rotation=new THREE.Matrix4().extractRotation(transform).elements;
    const origin=center.clone().applyMatrix4(transform).toArray();
    const extent=o.collider==='sphere'?radius:
      Math.abs(rotation[1])*half[0]+Math.abs(rotation[5])*half[1]+Math.abs(rotation[9])*half[2];
    return {id:o.id,origin,half,radius,extent,rotation,kind:o.collider,...(o.buoy&&{bounds:box.clone().applyMatrix4(transform)})};
  }
  return {id:o.id,at,o};
}

export function contactFrame(collider,t,dt,pace){
  const now=collider.at(t,pace),prev=collider.at(Math.max(0,t-dt),pace);
  now.velocity=now.origin.map((x,i)=>(x-prev.origin[i])/dt);
  now.previous=prev.origin;return now;
}

function push(body,a,u,v,w,d,velocity){
  const {x,normals,speed}=body;
  x[a]+=u*d;x[a+1]+=v*d;x[a+2]+=w*d;
  normals[a]=u;normals[a+1]=v;normals[a+2]=w;
  speed[a]=velocity?.[0]||0;speed[a+1]=velocity?.[1]||0;speed[a+2]=velocity?.[2]||0;
}
function sphere(body,w,b,pad,sweep){
  const r=b.radius+pad,r2=r*r,{x,start}=body;
  const [u,v,z]=b.origin;
  for(let a=0;a<x.length;a+=3)if(w[a/3]){
    let dx=x[a]-u,dy=x[a+1]-v,dz=x[a+2]-z;
    const d2=dx*dx+dy*dy+dz*dz;
    if(sweep){
      // Test the relative segment, including movement of the obstacle.
      const ox=start[a]-b.previous[0],oy=start[a+1]-b.previous[1],oz=start[a+2]-b.previous[2];
      const sx=dx-ox,sy=dy-oy,sz=dz-oz;
      const aa=sx*sx+sy*sy+sz*sz,bb=ox*sx+oy*sy+oz*sz,cc=ox*ox+oy*oy+oz*oz-r2;
      const disc=bb*bb-aa*cc;
      if(cc>=-1e-8&&bb<0&&aa>.04*r2&&disc>=0) {
        const time=Math.max(0,(-bb-Math.sqrt(disc))/aa);
        if(time<=1){
          const nx=(ox+sx*time)/r,ny=(oy+sy*time)/r,nz=(oz+sz*time)/r;
          const depth=r-dx*nx-dy*ny-dz*nz;
          if(depth>0){push(body,a,nx,ny,nz,depth,b.velocity);continue;}
        }
      }
    }
    if(d2>r2)continue;
    const l=Math.sqrt(d2);
    if(l<1e-10)push(body,a,0,1,0,r,b.velocity);
    else push(body,a,dx/l,dy/l,dz/l,r-l,b.velocity);
  }
}

function box(body,w,b,pad){
  const {x}=body;
  const [u,v,z]=b.origin,m=b.rotation,h=b.half;
  for(let i=0;i<x.length;i+=3)if(w[i/3]){
    const dx=x[i]-u,dy=x[i+1]-v,dz=x[i+2]-z;
    let best=Infinity,axis=0,sign=1;
    for(let j=0;j<3;j++){
      const k=4*j,q=dx*m[k]+dy*m[k+1]+dz*m[k+2];
      const d=h[j]+pad-Math.abs(q);
      if(d<best){best=d;axis=k;sign=q<0?-1:1;}
      if(d<=0)break;
    }
    if(best>0)push(body,i,m[axis]*sign,m[axis+1]*sign,m[axis+2]*sign,best,b.velocity);
  }
}
export function contacts(body,colliders,first){
  const {w,x,o}=body,pad=o.sim.thickness,floor=o.sim.floor+pad;
  for(const b of colliders) {
    if(b.kind==='sphere')sphere(body,w,b,pad,first);
    else box(body,w,b,pad);
  }
  for(let i=0;i<x.length;i+=3)if(w[i/3]&&x[i+1]<floor)push(body,i,0,1,0,floor-x[i+1]);
}
export function finishVelocities(body,dt) {
  const {x,start,velocity,normalDrag=0,normals,speed,o}=body;
  const slide=1-o.sim.friction,rest=o.type==='cushion'?.16:normalDrag;
  let touched=0;
  for(let i=0;i<x.length;i+=3) {
    const ux=(x[i]-start[i])/dt,uy=(x[i+1]-start[i+1])/dt,uz=(x[i+2]-start[i+2])/dt;
    const nx=normals[i],ny=normals[i+1],nz=normals[i+2];
    let vx=ux,vy=uy,vz=uz;
    if(nx||ny||nz){
      touched++;
      const dx=ux-speed[i],dy=uy-speed[i+1],dz=uz-speed[i+2];
      const inward=dx*nx+dy*ny+dz*nz;
      const impact=(velocity[i]-speed[i])*nx+(velocity[i+1]-speed[i+1])*ny+(velocity[i+2]-speed[i+2])*nz;
      const rebound=Math.max(0,inward,impact<-.35?-impact*rest:0)-slide*inward;
      vx=speed[i]+slide*dx+nx*rebound;
      vy=speed[i+1]+slide*dy+ny*rebound;
      vz=speed[i+2]+slide*dz+nz*rebound;
    }
    const mag=vx*vx+vy*vy+vz*vz;
    const k=mag>3600?60/Math.sqrt(mag):1;
    velocity[i]=k*vx;velocity[i+1]=k*vy;velocity[i+2]=k*vz;
  }
  body.contacts=touched;
}

// Spatial hash for non-adjacent sample contacts. This is intentionally a
// vertex approximation rather than a claim of continuous triangle contact.
export function separate(body) {
  const {x,w,rows,o}=body;
  const gap=Math.min(rows.mean*.8,Math.max(o.sim.thickness*2,rows.mean*.45));
  const cells=new Map(),r2=gap*gap;
  const hash=(x,y,z)=>Math.imul(x,73856093)^Math.imul(y,19349663)^Math.imul(z,83492791);
  for(let i=0;i<w.length;i++){
    const a=3*i,cx=Math.floor(x[a]/gap),cy=Math.floor(x[a+1]/gap),cz=Math.floor(x[a+2]/gap);
    for(let u=cx-1;u<=cx+1;u++)for(let v=cy-1;v<=cy+1;v++)for(let z=cz-1;z<=cz+1;z++){
      const list=cells.get(hash(u,v,z));
      if(!list)continue;
      for(const j of list){
        const b=j*3,dx=x[a]-x[b],dy=x[a+1]-x[b+1],dz=x[a+2]-x[b+2],d2=dx*dx+dy*dy+dz*dz;
        if(d2>=r2||d2<1e-16||!(w[i]+w[j])||rows.neighbors[i].includes(j))continue;
        const d=Math.sqrt(d2),f=(gap-d)/(d*(w[i]+w[j])),m=f*w[i],n=f*w[j];
        x[a]+=m*dx;x[a+1]+=m*dy;x[a+2]+=m*dz;
        x[b]-=n*dx;x[b+1]-=n*dy;x[b+2]-=n*dz;
      }
    }
    const k=hash(cx,cy,cz);
    if(!cells.has(k))cells.set(k,[]);
    cells.get(k).push(i);
  }
}
