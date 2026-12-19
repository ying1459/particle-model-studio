import {Quaternion,Vector3,Matrix4,MathUtils} from 'three';
import {encode,decode64} from '../core/motion-package.js';
import {ends,boneRoles,fingers,directionOffset,stride,normalizeTake} from '../core/rig-motion.js';
import {worldRotation,shift,propagate} from './rig-adjust.js';
import {isUnder} from './rig-map.js';

const V=Vector3,Q=Quaternion;
function common(model,a,b){
  for(let i=a;i>=0;i=model.bones[i].parent)if(isUnder(model.bones,b,i))return i;
  return -1;
}
const text=name=>name.normalize('NFKC').toLowerCase().split(':').pop().replace(/[^a-z0-9\u3040-\u30ff\u3400-\u9fff]/gu,'');
const fingerNames=[['thumb','親指','拇指'],['index','人指','人差指','食指'],['middle','中指'],['ring','薬指','無名指'],['pinky','little','小指']];

export function skeletonRoles(model,rig){
  if(!rig||ends.some(name=>!rig.limbs.some(l=>l.label===name)))
    throw Error('骨骼映射需要能识别双臂、双腿和髋部的绑定角色。');
  const limbs=ends.map(name=>rig.limbs.find(l=>l.label===name));
  const pelvis=common(model,limbs[0].start,limbs[1].start);
  const thorax=common(model,limbs[2].start,limbs[3].start);
  const chest=rig.named.chest>=0?rig.named.chest:thorax;
  if(pelvis<0||chest<0||pelvis===chest)throw Error('未找到可独立驱动的髋部与躯干。');
  const ids={pelvis,chest,neck:rig.named.neck,head:rig.named.head};
  // Measure lateral direction from both pairs of limb roots, not from
  // a file format's default front axis (a rig can be exported sideways).
  const lateral=new V();
  for(let i=0;i<4;i+=2){
    const d=new V(...model.bones[limbs[i].start].position).sub(new V(...model.bones[limbs[i+1].start].position));
    d.y=0;if(d.lengthSq()>1e-10)lateral.add(d.normalize());
  }
  const yaw=lateral.lengthSq()>.01?-Math.atan2(lateral.z,lateral.x):rig.leftSign<0?Math.PI:0;
  const axis=new Q().setFromAxisAngle(new V(0,1,0),yaw);
  for(const l of limbs){
    ids[l.label+'Base']=l.start;ids[l.label+'Mid']=l.mid;ids[l.label]=l.end;
    if(l.leg)continue;
    const left=l.side==='left',side=left?'左':'右',abbr=left?'l':'r';
    ids[l.side+'Shoulder']=rig.named[l.side].shoulder;
    const family=model.bones.flatMap((b,id)=>isUnder(model.bones,id,l.end)?[{name:text(b.name),id}]:[]);
    for(let i=0;i<fingers.length;i++)for(let n=1;n<=3;n++){
      const choice=family.find(({name})=>fingerNames[i].some(word=>{
        const number=word.charCodeAt(0)>127&&i===0?n-1:n;
        if(name===side+word+number)return true;
        return [word,'f'+word].some(w=>[String(n),'0'+n].some(k=>
          name.endsWith(w+k+abbr)||name.endsWith(l.side+'hand'+w+k)||name===abbr+w+k||name===l.side+w+k));
      }));
      if(choice)ids[l.side+'-'+fingers[i]+n]=choice.id;
    }
  }
  const rest=model.bones.map(b=>new V(...b.position)),base=model.bones.map(b=>b.orientation?new Q().fromArray(b.orientation):new Q());
  const center=rest[limbs[0].start].clone().lerp(rest[limbs[1].start],.5);
  const span=limbs.slice(0,2).reduce((n,l)=>n+rest[l.start].distanceTo(rest[l.mid])+rest[l.mid].distanceTo(rest[l.end]),0)*.5;
  if(!(span>1e-6))throw Error('腿部骨长无效。');
  const order=new Map(model.order.map((id,i)=>[id,i]));
  const nodes=boneRoles.flatMap((role,k)=>ids[role]>=0?[{role,id:ids[role],at:3+k*4,finger:role.includes('-'),k}]:[])
    .sort((a,b)=>order.get(a.id)-order.get(b.id));
  const palms=limbs.slice(2).map(({side,end})=>{
    // Wrist, index and little MCP define an anatomical hand frame.
    // Local bone axes and thumb naming vary too much to serve as a basis.
    const index=rest[ids[side+'-index1']],pinky=rest[ids[side+'-pinky1']];
    if(!index||!pinky)return null;
    const forward=index.clone().lerp(pinky,.5).sub(rest[end]).normalize();
    const normal=forward.clone().cross(index.clone().sub(pinky));
    if(normal.length()<span*.002)return null;
    normal.normalize();
    const across=normal.clone().cross(forward);
    return new Q().setFromRotationMatrix(new Matrix4().makeBasis(across,normal,forward)).normalize();
  });
  return {nodes,ids,limbs,span,axis,inverse:axis.clone().invert(),center,rest,base,palms};
}

export function mappingSummary(model,rig,take){
  const map=skeletonRoles(model,rig);
  const targets=new Map(map.nodes.map(n=>[n.role,model.bones[n.id].name]));
  const matched=[],unmatched=[];
  boneRoles.forEach((role,k)=>{
    if(take.present[k]!=='1')return;
    if(targets.has(role))matched.push({role,from:take.sourceBones?.[k],to:targets.get(role)});else unmatched.push(role);
  });
  return {matched,unmatched,limbCount:map.limbs.length,
    guessed:[...map.limbs.filter(l=>l.via==='geometry').map(l=>l.label),...(rig.guessed||[])],holds:take.holds?.length||0,
    palms:map.palms.filter((p,i)=>p&&take.palms?.[i]).length};
}

// Store motion in a canonical Y-up, left-positive basis. Transfer unit
// directions and bind-relative rotations, never local Euler XYZ values.
// Each character supplies its own bone lengths and bind axes at playback.
export function motionWriter(model,rig,{name,fps,frames}){
  const {nodes,limbs,span,axis,inverse,center,base,rest,palms}=skeletonRoles(model,rig);
  const sourceBones=boneRoles.map(()=>'');
  for(const {k,id} of nodes)sourceBones[k]=String(model.bones[id].name||'').slice(0,128);
  const feet=[new Float32Array(frames*2),new Float32Array(frames*2)];
  const data=new Float32Array(frames*stride),present=boneRoles.map(()=>0);
  const v=new V(),q=new Q(),temp=new Q();
  function write(i,pose){
    const offset=stride*i,p=pose.position,r=pose.orientation;
    v.copy(p[limbs[0].start]).lerp(p[limbs[1].start],.5).sub(center).applyQuaternion(inverse).multiplyScalar(1/span).toArray(data,offset);
    for(const {at,id,finger,k} of nodes){
      present[k]=1;
      if(finger){
        const parent=model.bones[id].parent;
        q.copy(r[id]).multiply(temp.copy(base[id]).invert());
        if(parent>=0)q.premultiply(temp.copy(r[parent]).invert()).premultiply(base[parent]);
      }else q.copy(r[id]).multiply(temp.copy(base[id]).invert());
      q.premultiply(inverse).multiply(axis).normalize().toArray(data,offset+at);
    }
    for(let l=0;l<limbs.length;l++){
      const {start,mid,end}=limbs[l],at=offset+directionOffset+l*6;
      v.subVectors(p[mid],p[start]).normalize().applyQuaternion(inverse).toArray(data,at);
      v.subVectors(p[end],p[mid]).normalize().applyQuaternion(inverse).toArray(data,at+3);
      if(l<2){
        data[offset+stride-2+l]=(p[end].y-rest[end].y)/span;
        feet[l][2*i]=p[end].x/span;
        feet[l][2*i+1]=p[end].z/span;
      }
    }
  }
  return {write,finish:()=>normalizeTake({version:1,id:crypto.randomUUID(),name,fps,frames,
    inPlace:false,sourceBones,palms:palms.map(q=>q&&inverse.clone().multiply(q).toArray()),
    holds:detectHolds(data,feet,frames,fps),
    present:present.join(''),data:encode(new Uint8Array(data.buffer))})};
}

// Only a stationary low foot marks support. Runs of deliberate horizontal
// travel (e.g. dance glides) and airborne motion keep their original path.
function detectHolds(data,feet,frames,fps){
  const result=[];
  for(const [side,path] of feet.entries()){
    let start=-1;
    for(let i=0;i<=frames;i++){
      const low=i<frames&&data[(i+1)*stride-2+side]<.022;
      const still=start<0||Math.hypot(path[i*2]-path[start*2],path[i*2+1]-path[start*2+1])<.007;
      const slow=!i||i<frames&&Math.hypot(path[i*2]-path[i*2-2],path[i*2+1]-path[i*2-1])*fps<.1;
      if(start>=0&&(!low||!still||!slow)){
        if(i-start>=Math.max(4,Math.round(.105*fps)))result.push([side,start,i-1]);
        start=-1;
      }
      if(start===-1&&low&&slow)start=i;
    }
  }
  return result;
}

// Lock to the target's own predicted footprint at the middle of a stand,
// not the source's absolute foot position. This preserves pelvis width,
// shin/thigh ratio, and the original location in a completely different set.
function footLocks(map,take,samples){
  if(!take.holds?.length)return null;
  const {axis,inverse,limbs,span,rest,center}=map;
  const tracks=[new Array(take.frames),new Array(take.frames)];
  for(const [k,first,last] of take.holds){
    const ref=(first+last)>>1,u=ref*stride,{start,mid,end}=limbs[k];
    const j=u+directionOffset+k*6;
    const torso=axis.clone().multiply(new Q().fromArray(samples,u+3).normalize()).multiply(inverse);
    const at=rest[start].clone().sub(center).applyQuaternion(torso).add(center)
      .addScaledVector(new V().fromArray(samples,u).applyQuaternion(axis),span)
      .addScaledVector(new V().fromArray(samples,j).applyQuaternion(axis),rest[start].distanceTo(rest[mid]))
      .addScaledVector(new V().fromArray(samples,j+3).applyQuaternion(axis),rest[mid].distanceTo(rest[end]));
    const ease=Math.min(.08*take.fps,(last-first)*.35);
    for(let i=first;i<=last;i++){
      const d=Math.min(first?i-first:Infinity,last===take.frames-1?Infinity:last-i);
      tracks[k][i]={at,weight:MathUtils.smoothstep(d,0,ease)};
    }
  }
  return tracks;
}

export function transferredMotion(take){
  const {fps,frames,data}=normalizeTake(take);
  const bytes=decode64(data);
  if(bytes.byteLength!==frames*stride*4)throw Error('动作片段长度不完整。');
  const samples=new Float32Array(bytes.buffer,bytes.byteOffset,frames*stride);
  for(const n of samples)if(!Number.isFinite(n)||Math.abs(n)>10000)throw Error('动作片段含异常数值。');
  return {samples,fps,frames,duration:frames/fps,present:take.present};
}

export function motionReader(model,rig,take){
  const {samples,fps,frames,present}=transferredMotion(take);
  const map=skeletonRoles(model,rig);
  const {nodes,ids,limbs,span,axis,inverse,center,base,rest}=map;
  const locks=footLocks(map,take,samples);
  const targets=[{},{}];
  const palms=map.palms.map((q,k)=>{
    if(!q||!take.palms?.[k])return null;
    const from=axis.clone().multiply(new Q().fromArray(take.palms[k]).normalize());
    const change=q.clone().multiply(from.invert());
    return {change,back:change.clone().invert()};
  });
  const turn=new Q(),other=new Q(),adjust=new Q(),v=new V(),w=new V(),direction=new V();
  const grants=model.order.filter(i=>model.bones[i].grant?.source>=0);
  const parts=new Map();
  for(const [i,{start,mid,end}] of limbs.entries()){
    parts.set(start,{at:directionOffset+i*6,to:mid});
    parts.set(mid,{at:directionOffset+i*6+3,to:end});
  }
  const before=new Map(),stance=[0,0];
  return (pose,seconds,inPlace=false)=>{
    const time=Math.min(frames-1,Math.max(0,seconds*fps)),a=Math.floor(time)*stride;
    const b=Math.min(a+stride,samples.length-stride),u=time%1;
    function read(out,at){
      out.fromArray(samples,a+at);
      return u?out.lerp(w.fromArray(samples,b+at),u):out;
    }
    before.clear();
    const carried=new Map();
    for(const {id,k,at,role,finger} of nodes){
      if(present[k]!=='1')continue;
      turn.fromArray(samples,a+at).normalize();
      if(u)turn.slerp(other.fromArray(samples,b+at).normalize(),u);
      turn.premultiply(axis).multiply(inverse);
      const parent=model.bones[id].parent;
      const palm=palms[role.startsWith('left')?0:1];
      if(finger){
        if(palm)turn.premultiply(palm.change).multiply(palm.back);
        if(parent>=0)turn.premultiply(other.copy(base[parent]).invert()).premultiply(pose.orientation[parent]);
        turn.multiply(base[id]);
      }else{
        const seg=parts.get(id);
        if(seg){
          read(direction,seg.at).applyQuaternion(axis);
          v.subVectors(rest[seg.to],rest[id]).normalize().applyQuaternion(turn);
          if(direction.lengthSq()>1e-8&&v.lengthSq()>.5)turn.premultiply(adjust.setFromUnitVectors(v,direction.normalize()));
          if(role.endsWith('HandMid'))carried.set(role.slice(0,-3),adjust.clone());
        }else if(role.endsWith('Hand')&&palm)turn.multiply(palm.back);
        else if(carried.has(role))turn.premultiply(carried.get(role));
        turn.multiply(base[id]);
      }
      if(grants.length)before.set(id,pose.rotation[id].clone());
      worldRotation(model,pose,id,turn);
    }
    read(v,0);
    if(inPlace&&frames>1){
      w.fromArray(samples,(frames-1)*stride).sub(direction.fromArray(samples,0));w.y=0;
      v.addScaledVector(w,-time/(frames-1));
    }
    v.applyQuaternion(axis).multiplyScalar(span).add(center);
    const p=pose.position;
    v.sub(w.copy(p[limbs[0].start]).lerp(p[limbs[1].start],.5));
    const root=rig.named.hips;
    const drive=root>=0&&isUnder(model.bones,ids.pelvis,root)?root:ids.pelvis;
    shift(model,pose,drive,v);
    if(grants.length)propagate(model,pose,before,grants);
    for(let i=0;i<2;i++)stance[i]=span*((1-u)*samples[a+stride-2+i]+u*samples[b+stride-2+i]);
    pose.stance=stance;
    pose.footLocks=null;
    if(locks&&!inPlace){
      for(const [k,track] of locks.entries()){
        const left=track[Math.floor(time)],right=track[Math.ceil(time)];
        const target=targets[k],at=(left||right)?.at;
        target.x=at?.x||0;target.z=at?.z||0;
        target.weight=MathUtils.lerp(left?.weight||0,right?.weight||0,u);
      }
      pose.footLocks=targets;
    }
  };
}
