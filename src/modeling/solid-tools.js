import { makeCourses } from './courses.js';
import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { beveledSolid } from './bevel-solid.js';
import { pathBounds } from '../core/profile-path.js';
import { sampleRail } from '../core/scene-motion.js';
import { regionData } from '../core/form-tools.js';

const vec=point=>new THREE.Vector3(...point);
const plane=loop=>loop.map(([x,y])=>new THREE.Vector2(x,y));
const radians=THREE.MathUtils.degToRad;

// A profile is a union of islands. Keep the rings intact until cap
// triangulation, including the rings nested inside a void.
function railFrames(o){
  const coords=sampleRail(o).map(vec);
  const lengths=[0];
  for(let i=1;i<coords.length;i++)lengths.push(lengths.at(-1)+coords[i].distanceTo(coords[i-1]));
  const worldUp=new THREE.Vector3(0,1,0);
  let right,previous;
  return coords.map((center,i)=>{
    const before=i?center.clone().sub(coords[i-1]).normalize():null;
    const after=i+1<coords.length?coords[i+1].clone().sub(center).normalize():null;
    const tangent=before&&after?before.clone().add(after).normalize():(after||before).clone();
    if(tangent.lengthSq()<.01)tangent.copy(after||before);
    if(!previous) {
      const reference=Math.abs(tangent.y)>.985?new THREE.Vector3(0,0,1):worldUp;
      right=reference.clone().cross(tangent).normalize();
    } else {
      // Minimal rotation (parallel transport), not a Frenet normal that flips
      // at inflections. Retain the frame across vertical and S-shaped runs.
      right.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(previous,tangent));
      right.addScaledVector(tangent,-right.dot(tangent)).normalize();
    }
    if(o.frame==='level'&&Math.abs(tangent.y)<.998){
      const flat=worldUp.clone().cross(tangent).normalize();
      right.copy(flat);
    }
    previous=tangent;
    const t=lengths[i]/lengths.at(-1);
    const x=right.clone().applyAxisAngle(tangent,radians(o.twist)*t);
    const y=tangent.clone().cross(x).normalize();
    const scale=o.shape*THREE.MathUtils.lerp(1,o.endScale,t);
    const corner=!o.smooth&&before&&after?after.clone().sub(before).normalize():null;
    const miter=corner?Math.min(3,1/Math.max(.01,tangent.dot(after)))-1:0;
    return ([u,v])=>{
      const offset=x.clone().multiplyScalar(u*scale).addScaledVector(y,v*scale);
      if(corner)offset.addScaledVector(corner,miter*corner.dot(offset));
      return offset.add(center);
    };
  });
}

function turnFrames(degrees) {
  const count=Math.max(6,Math.ceil(degrees/4));
  return Array.from({length:count+1},(_,i)=>{
    const a=i===count&&degrees===360?0:radians(degrees)*i/count;
    return ([r,y])=>new THREE.Vector3(Math.cos(a)*Math.max(0,r),y,-Math.sin(a)*Math.max(0,r));
  });
}

// Same strip generator for transported sections and revolutions. Weld by
// location for shading only. Skip zero-area faces on the axis of rotation.
function skin({outer,holes},frames,revolve,closeEnds) {
  const rings=[outer,...holes];
  const cap=THREE.ShapeUtils.triangulateShape(plane(outer),holes.map(plane));
  const all=rings.flat(),verts=[],uv=[];
  const box=pathBounds(rings);
  // Sweep UVs lock longitudinal details (joins, piping, trim) to travelled
  // metres and normalized section height, including on an inclined turn.
  let travel=0,last;
  const ringAt=frame=>{
    const center=frame([0,0]);
    if(last)travel+=last.distanceTo(center);
    last=center;
    return all.map(q=>{
      const p=frame(q);
      p.formU=travel;p.formV=(q[1]-box.min[1])/Math.max(.000001,box.height);
      return p;
    });
  };
  const ab=new THREE.Vector3(),ac=new THREE.Vector3();
  function tri(a,b,c,flip){
    if(ab.subVectors(b,a).cross(ac.subVectors(c,a)).lengthSq()<1e-26)return;
    for(const p of flip?[a,c,b]:[a,b,c]){
      verts.push(p.x,p.y,p.z);uv.push(p.formU,p.formV);
    }
  }
  let prior=ringAt(frames[0]);
  if(closeEnds)for(const [a,b,c] of cap)tri(prior[a],prior[b],prior[c],!revolve);
  for(let i=1;i<frames.length;i++){
    const next=ringAt(frames[i]);
    let base=0;
    for(const ring of rings){
      for(let k=0;k<ring.length;k++){
        const a=base+k,b=base+(k+1)%ring.length;
        tri(prior[a],prior[b],next[b],revolve);
        tri(prior[a],next[b],next[a],revolve);
      }
      base+=ring.length;
    }
    prior=next;
  }
  if(closeEnds)for(const [a,b,c] of cap)tri(prior[a],prior[b],prior[c],revolve);
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(verts,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  return toCreasedNormals(g,Math.PI*.29);
}

export function buildSolid(o){
  const regions=regionData(o);
  if(o.type==='extrude'){
    const base=beveledSolid(o,regions);
    const result=o.courses?makeCourses(o,regions,base):base;
    // Affine lean measured from local y=0. Scaling height later need not
    // move the top in depth, so a component can change pitch about a sill.
    if(o.rake)result.applyMatrix4(new THREE.Matrix4().set(
      1,0,0,0, 0,1,0,0, 0,o.rake,1,0, 0,0,0,1));
    return result;
  }
  const turn=o.type==='revolve';
  const frames=turn?turnFrames(o.shape):railFrames(o);
  const chunks=regions.map(region=>skin(region,frames,turn,!turn||o.shape<360));
  if(chunks.length===1)return chunks[0];
  const geometry=mergeGeometries(chunks);
  for(const g of chunks)g.dispose();
  return geometry;
}
