// Stateless VMD sampler. Every pose starts from bind space, so playback,
// reverse scrubbing, random frame reads and shutter samples agree.
import { Vector3 as V, Quaternion as Q, Euler, MathUtils } from 'three';
import { motionReader } from './retarget.js';
import { trackName,hasGrant } from '../core/mmd-format.js';

const clamp=MathUtils.clamp;
function before(keys,f){
  let lo=0,hi=keys.length;
  while(lo+1<hi){
    const mid=(lo+hi)>>>1;
    if(keys[mid].frame<=f)lo=mid;
    else hi=mid;
  }
  return lo;
}
// The four VMD curves for the interval live on the destination key.
// Solve Bx(s)=u first. Using By(u) makes planted feet slide.
const cubic=(s,a,b)=>s*(3*a+s*(3*b-6*a+s*(1+3*a-3*b)));
export function bezierWeight(u,x1,y1,x2,y2){
  if(u<=0||u>=1||x1===y1&&x2===y2)return u;
  const a=Math.min(127,x1)/127,b=Math.min(127,x2)/127;
  let lo=0,hi=1,t=u;
  for(let i=0;i<13;i++){
    const x=cubic(t,a,b)-u;
    if(Math.abs(x)<1e-6)break;
    if(x>0)hi=t;else lo=t;
    const derivative=3*a+t*(6*b-12*a+t*(3+9*a-9*b));
    const next=derivative>1e-6?t-x/derivative:-1;
    t=next>lo&&next<hi?next:(lo+hi)*.5;
  }
  return cubic(t,Math.min(127,y1)/127,Math.min(127,y2)/127);
}
// A half-twist must advance from 89° to 91° when the source crosses
// 180°. Slerping from identity on each frame instead snaps to -89°.
// Unwrap against the previous KEY, not the previous displayed pose, so
// jumps and backwards scrubbing give exactly the same result.
const tau=2*Math.PI;
const unwrap=(angle,ref)=>angle+tau*Math.round((ref-angle)/tau);
function twistTrack(a,keys){
  let last=0;
  const angles=keys.map(({quaternion:[x,y,z,w]})=>{
    const v=a.x*x+a.y*y+a.z*z;
    return last=unwrap(2*Math.atan2(v,w),last);
  });
  return {a,keys,angles,angle:0};
}
const weight=(u,c,i)=>bezierWeight(u,c[i],c[i+4],c[i+8],c[i+12]);
function sampleBone(keys,f,p,q,work){
  const i=before(keys,f),a=keys[i],b=keys[i+1];
  p.fromArray(a.position);q.fromArray(a.quaternion);
  if(!b||f<=a.frame)return;
  const u=(f-a.frame)/(b.frame-a.frame),c=b.curve;
  for(let k=0;k<3;k++)if(a.position[k]!==b.position[k])
    p.setComponent(k,a.position[k]+(b.position[k]-a.position[k])*weight(u,c,k));
  q.slerp(work.fromArray(b.quaternion),weight(u,c,3));
}
export function expressionAt(keys,f){
  const i=before(keys,f),a=keys[i],b=keys[i+1];
  return !b||f<=a.frame?a.weight:MathUtils.lerp(a.weight,b.weight,(f-a.frame)/(b.frame-a.frame));
}

export function bindMotion(model,vmd,name='VMD'){
  const bones=new Map(),morphs=new Map();
  model.bones.forEach((b,i)=>{const n=trackName(b.name);if(!bones.has(n))bones.set(n,i);});
  model.morphs.forEach((m,i)=>{const n=trackName(m.name);if(!morphs.has(n))morphs.set(n,i);});
  const tracks=[],expressions=[],missing=[],fold=[],inactive=[];
  function fallback(name,keys){
    if(!keys.some(k=>k.position.some(Boolean)||Math.abs(k.quaternion[3])<.99999999)){
      if(keys.length>1)inactive.push(name);
      return;
    }
    let target,tip;
    const twist=/^([左右])(腕|手)(捩|捻)$/.exec(name);
    if(twist){
      const side=twist[1],upper=twist[2]==='腕';
      target=bones.get(side+(upper?'腕':'ひじ'));tip=bones.get(side+(upper?'ひじ':'手首'));
      if(tip===undefined)return;
    }else if(name==='グルーブ')target=bones.get('センター');
    else if(name==='両目'){
      // Only use a suffixed eye control if two other eye bones inherit it.
      const matches=model.bones.flatMap((b,i)=>trackName(b.name).startsWith(name)&&
        model.bones.filter(x=>x.grant?.source===i&&/[左右]目/.test(x.name)).length>=2?[i]:[]);
      if(matches.length===1)target=matches[0];
    }
    if(target===undefined||target===tip)return;
    const axis=tip===undefined?null:new V(...model.bones[tip].position).sub(new V(...model.bones[target].position)).normalize().toArray();
    fold.push({name,bone:target,axis,keys});
    last=Math.max(last,keys.at(-1).frame);
  }
  let animated=0,matched=0,last=0;
  for(const [key,keys] of vmd.tracks){
    const bone=bones.get(key);
    if(keys.length>1){
      animated++;
      if(bone===undefined)missing.push(key);
      else matched++;
    }
    if(bone===undefined){fallback(key,keys);continue;}
    if(keys.length===1&&keys[0].position.every(n=>n===0)&&Math.abs(keys[0].quaternion[3])>.99999999)continue;
    tracks.push({bone,keys});
    last=Math.max(last,keys.at(-1).frame);
  }
  for(const [key,keys] of vmd.expressions){
    const id=morphs.get(key),m=model.morphs[id];
    // Do not drive material visibility or substitute costume/texture layers
    // from motion data. Only supported positional / skeletal deltas are used.
    if(!m||![0,1,2].includes(m.type)||!keys.some(k=>k.weight!==0))continue;
    expressions.push({id,keys});
    last=Math.max(last,keys.at(-1).frame);
  }
  if(!tracks.length&&!expressions.length)throw Error(vmd.cameras.length?
    '这是镜头 VMD，请选择含骨骼动作的 VMD。':'没有可匹配的骨骼或表情，请检查模型与动作。');
  let travel=null,max=0;
  for(const track of tracks){
    const a=track.keys[0].position,b=track.keys.at(-1).position;
    const length=Math.hypot(a[0]-b[0],a[2]-b[2]);
    if(length>max&&!model.ik.some(c=>c.target===track.bone)){max=length;travel=track;}
  }
  const toggles=model.ik.map(c=>{
    const keys=vmd.toggles.get(trackName(model.bones[c.target].name));
    if(keys||tracks.some(t=>t.bone===c.target))return keys;
    // Do not double-drive a keyed FK limb with a parallel, unkeyed IK
    // helper. An explicit VMD IK switch or target always has priority.
    const parallel=tracks.some(t=>c.links.some(link=>model.bones[t.bone].grant?.source===link.index));
    return parallel?[{frame:0,enabled:false}]:undefined;
  });
  return {name,tracks,expressions,toggles,travel,fold,duration:(last+1)/30,last,
    stats:{animated,matched,expressions:expressions.length,keys:vmd.count,missing,inactive,
      remapped:fold.map(({name,bone})=>({from:name,to:model.bones[bone].name}))}};
}

// Fold only supported morphs. Bounded traversal also handles hostile cyclic
// group references without expanding a sparse mesh into dozens of full ones.
export function activeMorphs(model,clip){
  const result=new Set();
  function visit(id){
    const m=model.morphs[id];
    if(!m||result.has(id)||![0,1,2].includes(m.type))return;
    result.add(id);
    if(m.type===0)for(const k of m.items)visit(k.id);
  }
  for(const t of clip?.expressions||[])visit(t.id);
  return [...result].filter(i=>model.morphs[i].type===1);
}

export function createPoseSolver(model,clip){
  if(clip?.take){
    const base=createPoseSolver(model,null),reset=base.sample;
    const mapped=motionReader(model,clip.rig,clip.take);
    base.sample=(seconds,inPlace=false)=>{reset(0);mapped(base,seconds,inPlace);};
    return base;
  }
  const {bones,order,ik}=model;
  const rest=bones.map(b=>{
    const p=new V().fromArray(b.position);
    return b.parent<0?p:p.sub(new V().fromArray(bones[b.parent].position));
  });
  const local=rest.map(v=>v.clone()),rotation=bones.map(()=>new Q());
  const position=bones.map(()=>new V()),orientation=bones.map(()=>new Q());
  const scratch=new V(),from=new V(),toward=new V(),axis=new V(),inv=new Q(),delta=new Q(),euler=new Euler();
  const morphWeights=new Float32Array(model.morphs.length);
  const children=bones.map(()=>[]);
  const axes=[],twists=new Map();
  const tracks=new Map(clip?.tracks.map(t=>[t.bone,t.keys]));
  for(let i=0;i<bones.length;i++){
    if(!bones[i].axis)continue;
    const a=new V().fromArray(bones[i].axis);
    if(a.lengthSq()<1e-12)continue;
    axes.push([i,a.normalize()]);
    if(tracks.has(i))twists.set(i,twistTrack(a,tracks.get(i)));
  }
  for(const id of order)if(bones[id].parent>=0)children[bones[id].parent].push(id);
  function update(id){
    const parent=bones[id].parent;
    position[id].copy(local[id]);orientation[id].copy(rotation[id]);
    if(parent>=0){
      position[id].applyQuaternion(orientation[parent]).add(position[parent]);
      orientation[id].premultiply(orientation[parent]);
    }
  }
  function branch(id){
    update(id);
    for(const child of children[id])branch(child);
  }
  // PMX deform layers are significant: the D-leg and twist bones inherit
  // the solved IK rotations, not the raw FK keys.
  const steps=[],activeIK=new Set();
  for(const id of order)if(hasGrant(bones[id],id,bones))steps.push({id,layer:bones[id].layer});
  for(let i=0;i<ik.length;i++)steps.push({id:ik[i].target,layer:bones[ik[i].target].layer,chain:ik[i],index:i});
  steps.sort((a,b)=>a.layer-b.layer||a.id-b.id);
  function inherit(id){
    const {source,rotation:turn,translation,ratio}=bones[id].grant;
    if(turn){
      const twist=twists.get(source);
      if(twist&&!Number.isInteger(ratio))delta.setFromAxisAngle(twist.a,twist.angle*ratio);
      else delta.identity().slerp(rotation[source],ratio);
      rotation[id].multiply(delta).normalize();
    }
    if(translation)local[id].addScaledVector(scratch.copy(local[source]).sub(rest[source]),ratio);
    branch(id);
  }
  function hinge(chain,goal=position[chain.target]){
    if(chain.links.length!==2)return false;
    const [knee,hip]=chain.links,k=knee.index,h=hip.index;
    if(!knee.min||knee.min[1]||knee.min[2]||knee.max[1]||knee.max[2]||
       hip.min||bones[k].parent!==h||bones[chain.effector].parent!==k)return false;
    const a=local[k],b=local[chain.effector];
    const A=a.y*b.y+a.z*b.z,B=a.z*b.y-a.y*b.z;
    const r=Math.hypot(A,B);
    if(r<1e-9)return false;
    // Solve the one-axis hinge by the cosine law, retaining off-axis
    // bind offsets. CCD alone converges very slowly near a straight leg.
    toward.subVectors(goal,position[h]).applyQuaternion(inv.copy(orientation[h]).invert());
    const d=(toward.lengthSq()-a.lengthSq()-b.lengthSq())*.5-a.x*b.x;
    const theta=Math.atan2(B,A)+(knee.max[0]<=0?-1:1)*Math.acos(clamp(d/r,-1,1));
    rotation[k].setFromAxisAngle(axis.set(1,0,0),clamp(theta,knee.min[0],knee.max[0]));
    from.copy(b).applyQuaternion(rotation[k]).add(a);
    if(from.lengthSq()>1e-10&&toward.lengthSq()>1e-10){
      delta.setFromUnitVectors(from.normalize(),toward.normalize());
      rotation[h].multiply(delta).normalize();
    }
    branch(h);return true;
  }
  function solve(chain){
    if(chain.links.length===2&&hinge(chain))return;
    const {effector,target}=chain;
    for(let i=0;i<chain.iterations;i++){
      let moved=false;
      for(const link of chain.links){
        const joint=link.index;
        inv.copy(orientation[joint]).invert();
        from.subVectors(position[effector],position[joint]).applyQuaternion(inv).normalize();
        toward.subVectors(position[target],position[joint]).applyQuaternion(inv).normalize();
        const angle=Math.min(chain.angle,Math.acos(clamp(from.dot(toward),-1,1)));
        if(angle<1e-6||axis.crossVectors(from,toward).lengthSq()<1e-14)continue;
        const q=rotation[joint];
        q.multiply(delta.setFromAxisAngle(axis.normalize(),angle)).normalize();
        if(link.min){
          euler.setFromQuaternion(q);
          q.setFromEuler(euler.set(clamp(euler.x,link.min[0],link.max[0]),
            clamp(euler.y,link.min[1],link.max[1]),clamp(euler.z,link.min[2],link.max[2])));
        }
        branch(joint);moved=true;
      }
      if(!moved||position[target].distanceToSquared(position[effector])<1e-9)break;
    }
  }
  let budget;
  function morph(id,w,depth=0){
    const m=model.morphs[id];
    if(!m||!w||depth>10||--budget<0)return;
    if(m.type===0){
      for(const item of m.items){
        if(budget<=0)break;
        morph(item.id,w*item.weight,depth+1);
      }
    }else if(m.type===1)morphWeights[id]+=w;
    else if(m.type===2)for(const item of m.items){
      if(!bones[item.id])continue;
      local[item.id].addScaledVector(scratch.fromArray(item.position),w);
      rotation[item.id].multiply(delta.identity().slerp(inv.fromArray(item.quaternion),w));
    }
  }
  function sample(seconds,inPlace=false){
    const frame=clamp(seconds*30,0,clip?.last||0);
    for(let i=0;i<bones.length;i++){local[i].copy(rest[i]);rotation[i].identity();}
    morphWeights.fill(0);
    if(clip){
      for(const {bone,keys} of clip.tracks){
        sampleBone(keys,frame,local[bone],rotation[bone],delta);
        local[bone].add(rest[bone]);
      }
      // Apply only the missing channels, leaving all source keys intact.
      // A twist is mapped to the receiving segment's own bind axis.
      for(const {bone,keys,axis:a} of clip.fold||[]){
        sampleBone(keys,frame,scratch,delta,inv);
        if(a){
          const sign=Math.sign(a[0]*delta.x+a[1]*delta.y+a[2]*delta.z);
          const angle=2*Math.atan2(sign*Math.hypot(delta.x,delta.y,delta.z),delta.w);
          delta.setFromAxisAngle(axis.fromArray(a),angle);
        }else local[bone].add(scratch);
        rotation[bone].multiply(delta).normalize();
      }
      if(inPlace&&clip.travel){
        const keys=clip.travel.keys;
        const x=keys[0],y=keys.at(-1);
        const t=clamp((frame-x.frame)/Math.max(1,y.frame-x.frame),0,1);
        // Remove only net travel. Feet and center must stay in the same
        // frame, so translate the common roots, not individual IK goals.
        for(const id of order)if(bones[id].parent===-1){
          local[id].x-=(y.position[0]-x.position[0])*t;
          local[id].z-=(y.position[2]-x.position[2])*t;
        }
      }
      budget=32768;
      for(const t of clip.expressions)morph(t.id,expressionAt(t.keys,frame));
      // PMX fixed-axis bones often carry forearm twists. Extract their
      // twist before evaluating any partial-rotation grants; do not change
      // the source VMD keys or approximate a twist as a free ball joint.
      for(const [id,a] of axes){
        const q=rotation[id],v=a.x*q.x+a.y*q.y+a.z*q.z;
        const twist=twists.get(id);
        if(twist)twist.angle=unwrap(2*Math.atan2(v,q.w),twist.angles[before(twist.keys,frame)]);
        q.set(a.x*v,a.y*v,a.z*v,q.w).normalize();
      }
    }
    for(const i of order)update(i);
    activeIK.clear();
    if(!clip)return;
    for(const op of steps){
      if(!op.chain){inherit(op.id);continue;}
      const keys=clip.toggles[op.index],key=keys?.[before(keys,frame)];
      if(!key||key.frame>frame||key.enabled){activeIK.add(op.chain.target);solve(op.chain);}
    }
  }
  return {sample,position,orientation,local,rotation,morphWeights,branch,update,hinge,activeIK};
}
