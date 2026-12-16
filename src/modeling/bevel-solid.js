import * as THREE from 'three';
import { area, contains, inspectLoops } from '../core/profile-path.js';

// All contours have solid material on the left. Move a cap inwards on that
// side, expanding its holes. Ear clipping must use *these* cap vertices: the
// diagonals of the original polygon can cross an expanded opening.
const smoothLimit=Math.cos(Math.PI*.24);
function ringInfo(points){
  const normals=points.map(([x,y],i)=>{
    const [u,v]=points[(i+1)%points.length],d=Math.hypot(u-x,v-y);
    return [(v-y)/d,(x-u)/d];
  });
  const corners=normals.map(([x,y],i)=>{
    const [u,v]=normals[(i+points.length-1)%points.length];
    const cos=x*u+y*v,len=Math.hypot(x+u,y+v);
    const amount=Math.min(1/Math.max(1e-12,1+cos),2.6/Math.max(1e-12,len));
    return {inset:[-(x+u)*amount,-(y+v)*amount],smooth:cos>smoothLimit?[(x+u)/len,(y+v)/len]:null};
  });
  return {points,normals,corners,cap:[]};
}
function setCaps(rings,d){
  for(const ring of rings){
    const {points,corners}=ring;
    ring.cap=points.map(([x,y],i)=>[x+corners[i].inset[0]*d,y+corners[i].inset[1]*d]);
    if(!d)continue;
    if(area(ring.cap)*area(points)<=0)return false;
    for(let i=0;i<points.length;i++){
      const j=(i+1)%points.length,[a,b]=points[i],[c,e]=points[j];
      const [x,y]=ring.cap[i],[u,v]=ring.cap[j];
      if((u-x)*(c-a)+(v-y)*(e-b)<.035*((c-a)**2+(e-b)**2))return false;
    }
  }
  if(d){
    try{inspectLoops(rings.map(r=>r.cap));}catch{return false;}
    // A narrow rim can invert *completely*: the new contours no longer
    // intersect, yet a growing hole now surrounds what should be its parent.
    for(const a of rings)for(const b of rings){
      if(a!==b&&contains(a.points,b.points[0])!==contains(a.cap,b.cap[0]))return false;
    }
  }
  return true;
}

// Reuse the same inward-offset / hole-expansion guard on each piece of
// relief. Slivers cut by an opening may have substantially less room.
export function fittedRings(region,depth) {
  const rings=[region.outer,...region.holes].map(ringInfo);
  let d=depth;
  for(let i=0;!setCaps(rings,d);i++)d=i>=4?0:d*.49;
  return {rings,depth:d};
}

export function beveledSolid(o,regions) {
  const shapes=regions.map(r=>[r.outer,...r.holes].map(ringInfo)),rings=shapes.flat();
  const half=.5*o.shape;
  let d=Math.min(o.bevel,half*.96);
  for(let attempt=0;!setCaps(rings,d);attempt++)d=attempt>=12?0:d*.6;
  const vertices=[],normals=[],uv=[];
  function add(x,y,z,a,b,c){
    vertices.push(x,y,z);normals.push(a,b,c);uv.push(x,y);
  }
  for(const shape of shapes){
    const [outer,...holes]=shape.map(r=>r.cap.map(([x,y])=>new THREE.Vector2(x,y)));
    const face=shape.flatMap(r=>r.cap);
    const caps=THREE.ShapeUtils.triangulateShape(outer,holes);
    for(const [a,b,c] of caps){
      for(const i of [a,b,c])add(...face[i],half,0,0,1);
      for(const i of [c,b,a])add(...face[i],-half,0,0,-1);
    }
  }
  const levels=[];
  const steps=d?3:0;
  for(const sign of [-1,1])for(let i=0;i<=steps;i++){
    const t=steps?(sign<0?i:steps-i)/steps:1,angle=t*Math.PI*.5;
    const axis=t===1?0:Math.cos(angle),wall=t===0?0:Math.sin(angle);
    levels.push({inset:d*(1-wall),z:sign*(half-d*(1-axis)),wall,axis:sign*axis});
  }
  for(const {points,corners,normals:out} of rings) {
    for(let i=0;i<points.length;i++){
      const j=(i+1)%points.length;
      const emit=(k,level)=>{
        const n=corners[k].smooth||out[i],dir=corners[k].inset;
        add(points[k][0]+dir[0]*level.inset,points[k][1]+dir[1]*level.inset,level.z,
            n[0]*level.wall,n[1]*level.wall,level.axis);
      };
      for(let s=1;s<levels.length;s++){
        const a=levels[s-1],b=levels[s];
        emit(i,a);emit(j,a);emit(j,b);
        emit(i,a);emit(j,b);emit(i,b);
      }
    }
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  g.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.userData.effectiveBevel=d;
  return g;
}
