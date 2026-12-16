import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { courseLayout } from '../core/cladding.js';
import { fittedRings } from './bevel-solid.js';

// The relief is part of the actor itself. Its cap, arrises, return and back
// are real triangles in the depth, light, picking, sampling and export paths.
export function makeCourses(o,regions,backing){
  const plan=courseLayout(o,regions),style=o.courses;
  const size=plan.faces*9;
  const pos=new Float32Array(size),norm=new Float32Array(size),uv=new Float32Array(size*2/3),paint=new Float32Array(size);
  const stone=new THREE.Color(o.color),second=new THREE.Color(style.accent);
  const mortar=new THREE.Color(style.jointColor),tone=new THREE.Color(),scratch=new THREE.Color();
  const n=new THREE.Vector3(),e1=n.clone(),e2=n.clone();
  const plane=.5*o.shape;
  let index=0;
  function triangle(a,b,c,light){
    e1.subVectors(b,a);e2.subVectors(c,a);n.crossVectors(e1,e2);
    if(n.lengthSq()<1e-22)return;
    n.normalize();
    scratch.copy(tone).multiplyScalar(light);
    scratch.r=Math.min(scratch.r,1);scratch.g=Math.min(scratch.g,1);scratch.b=Math.min(scratch.b,1);
    for(const p of [a,b,c]){
      if(index>=size)throw Error('铺砌三角面超过预估。');
      p.toArray(pos,index);n.toArray(norm,index);scratch.toArray(paint,index);
      uv[index*2/3]=p.x;uv[index*2/3+1]=p.y;index+=3;
    }
  }
  const vectors=ring=>ring.map(([x,y])=>new THREE.Vector2(x,y));
  function cap(points,coordinates,front){
    const [outer,...holes]=coordinates.map(vectors),all=points.flat();
    for(const [a,b,c] of THREE.ShapeUtils.triangulateShape(outer,holes)){
      if(front)triangle(all[a],all[b],all[c],1);
      else triangle(all[c],all[b],all[a],.55);
    }
  }
  for(const p of plan.cells){
    const {x0,y0,dw,dh}=p;
    const height=style.relief*(1+p.z*style.irregular*.45);
    const {rings,depth}=fittedRings(p,Math.min(style.chamfer*(1+.38*p.j*style.chip),height*.57,dw*.21,dh*.21));
    const tilt=style.irregular*height*.29;
    const fan=p.radius!==undefined;
    const tx=fan?-Math.sin(p.angle):1,ty=fan?Math.cos(p.angle):0;
    const top=(x,y)=>{
      const v=fan?(Math.hypot(x-x0,y-y0)-p.radius)/dh:(y-y0)/dh;
      const u=((x-x0)*tx+(y-y0)*ty)/dw-(fan?0:.5);
      return plane+Math.max(height*.19,height*(1-style.lap*v*.86)+tilt*(p.j*u+p.q*(v-.5)));
    };
    tone.copy(stone).lerp(second,p.a*style.variation).multiplyScalar(1+(p.c-.5)*style.variation*.95);
    const caps=[],backs=[];
    for(const ring of rings){
      const back=ring.points.map(([x,y])=>new THREE.Vector3(x,y,plane-Math.min(o.shape*.3,.007)));
      const edge=ring.points.map(([x,y])=>new THREE.Vector3(x,y,Math.max(plane+.0001,top(x,y)-depth)));
      const face=ring.cap.map(([x,y])=>new THREE.Vector3(x,y,top(x,y)));
      for(let i=0;i<face.length;i++){
        const j=(i+1)%face.length;
        triangle(back[i],back[j],edge[j],.59);triangle(back[i],edge[j],edge[i],.59);
        if(depth){
          const light=.84+.16*(i%3);
          triangle(edge[i],edge[j],face[j],light);triangle(edge[i],face[j],face[i],light);
        }
      }
      caps.push(face);backs.push(back);
    }
    cap(caps,rings.map(r=>r.cap),true);
    cap(backs,rings.map(r=>r.points),false);
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.BufferAttribute(pos.subarray(0,index),3));
  g.setAttribute('normal',new THREE.BufferAttribute(norm.subarray(0,index),3));
  g.setAttribute('color',new THREE.BufferAttribute(paint.subarray(0,index),3));
  g.setAttribute('uv',new THREE.BufferAttribute(uv.subarray(0,index*2/3),2));
  const color=new Float32Array(backing.attributes.position.count*3);
  for(let i=0;i<color.length;i+=3)mortar.toArray(color,i);
  backing.setAttribute('color',new THREE.BufferAttribute(color,3));
  const whole=mergeGeometries([backing,g]);
  whole.userData={...backing.userData,courseCount:plan.cells.length};
  g.dispose();backing.dispose();
  return whole;
}
