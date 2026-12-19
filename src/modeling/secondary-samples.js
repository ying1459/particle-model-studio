import { Quaternion,Vector3 } from 'three';
import { jointProjection } from './mmd-joints.js';
import { createPoseSolver } from './mmd-pose.js';

// Choose a kinematic reference by graph distance, not names or an assumed
// bone hierarchy. Independent roots can consequently share a moving frame.
export function motionReferences(model,ids){
  const {bodies,constraints}=model,adj=bodies.map(()=>[]),queue=[];
  const ref=bodies.map((b,i)=>{
    if(!b.type&&b.boneIndex>=0){queue.push(i);return b.boneIndex;}
    return -1;
  });
  for(const {rigidBodyIndex1:i,rigidBodyIndex2:j} of constraints){
    adj[i].push(j);adj[j].push(i);
  }
  for(const i of queue)for(const next of adj[i])if(ref[next]<0&&bodies[next].type){
    ref[next]=ref[i];queue.push(next);
  }
  const dynamic=new Map();
  for(const [i,b] of bodies.entries())if(b.type)dynamic.set(b.boneIndex,{frame:ref[i],damping:b.rotationDamping});
  return ids.map(i=>dynamic.get(i));
}

// Offline, symmetric anti-alias filter in each attachment's local frame.
// The integrator sees the original velocities; VMD, IK and root motion
// are never low-pass filtered. Look-ahead is bounded and independent of
// clip length. Re-project after filtering to close loops and enforce pins.
export function secondarySamples(model,clip,ids,{rate,frames,block,height},emit){
  const references=motionReferences(model,ids);
  const radius=Math.ceil(rate*.1),span=2*radius+1,stride=ids.length*7;
  const samples=Array.from({length:span},()=>new Float32Array(stride));
  const kernels=references.map(({damping})=>{
    const sigma=rate*(.025+.015*Math.max(0,Math.min(1,damping)));
    return Float32Array.from({length:span},(_,k)=>Math.exp(-.5*((k-radius)/sigma)**2));
  });
  const solver=jointProjection(model),output=createPoseSolver(model,clip);
  const inv=new Quaternion(),r=new Quaternion(),arm=new Vector3();
  const neighbors=Array(span);
  let index=0,start=0,peak=0,slice;
  function write(){
    if(index===start)slice=new Float32Array(Math.min(block,frames-start)*stride);
    const {local,rotation,orientation,position}=output;
    output.sample(index/rate);
    for(let d=-radius;d<=radius;d++)neighbors[d+radius]=samples[Math.max(0,Math.min(frames-1,index+d))%span];
    for(let k=0;k<ids.length;k++){
      const id=ids[k],j=k*7,ref=references[k].frame;
      let x=0,y=0,z=0,a=0,b=0,c=0,w=0,total=0;
      const kernel=kernels[k];
      for(let m=0;m<span;m++){
        const s=neighbors[m],weight=kernel[m];
        x+=s[j]*weight;y+=s[j+1]*weight;z+=s[j+2]*weight;total+=weight;
        a+=s[j+3]*weight;b+=s[j+4]*weight;c+=s[j+5]*weight;w+=s[j+6]*weight;
      }
      arm.set(x/total,y/total,z/total);r.set(a,b,c,w).normalize();
      if(ref>=0){
        arm.applyQuaternion(orientation[ref]).add(position[ref]);
        r.premultiply(orientation[ref]);
      }
      // Save the original local translation for the additive cache.
      local[id].toArray(slice,(index-start)*stride+j);
      position[id].copy(arm);orientation[id].copy(r);
    }
    for(const id of ids){
      const parent=model.bones[id].parent;
      rotation[id].copy(orientation[id]);local[id].copy(position[id]);
      if(parent>=0){
        inv.copy(orientation[parent]).invert();
        rotation[id].premultiply(inv);local[id].sub(position[parent]).applyQuaternion(inv);
      }
    }
    solver.correct(output,16);
    for(let k=0;k<ids.length;k++){
      const id=ids[k],j=(index-start)*stride+k*7;
      arm.fromArray(slice,j).sub(local[id]).negate();
      const d=arm.length();
      if(!(d<height*2&&rotation[id].lengthSq()>.5&&rotation[id].lengthSq()<1.5))throw Error('物理解算出现异常，已保留原始动作。');
      peak=Math.max(peak,d);
      arm.toArray(slice,j);rotation[id].toArray(slice,j+3);
    }
    index++;
    if(index-start===block||index===frames){
      emit({start,count:index-start,slice,peak});
      start=index;
    }
  }
  return (t,{position,orientation})=>{
    const sample=samples[t%span],previous=t&&samples[(t-1)%span];
    for(let k=0;k<ids.length;k++){
      const id=ids[k],ref=references[k].frame;
      arm.copy(position[id]);r.copy(orientation[id]);
      if(ref>=0){
        inv.copy(orientation[ref]).invert();
        arm.sub(position[ref]).applyQuaternion(inv);r.premultiply(inv);
      }
      // Unwrap once along time. Choosing a hemisphere independently at
      // every window centre would pop when a neighbour crosses half a turn.
      const j=k*7+3;
      if(previous&&r.x*previous[j]+r.y*previous[j+1]+r.z*previous[j+2]+r.w*previous[j+3]<0)
        r.set(-r.x,-r.y,-r.z,-r.w);
      arm.toArray(sample,k*7);r.toArray(sample,j);
    }
    if(t>=radius)write();
    if(t===frames-1)while(index<frames)write();
  };
}
