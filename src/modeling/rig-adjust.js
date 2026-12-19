import {Vector3 as V,Quaternion as Q,MathUtils} from 'three';
import {poseOffsets,poseClip} from '../core/pose-keys.js';
import {footSupport,soleGap,supportPlane} from './rig-ground.js';
import {isUnder} from './rig-map.js';
import {applyClearance} from './rig-contact.js';

const Y=new V(0,1,0),eps=1e-10;
export function worldRotation(model,pose,id,q){
  const parent=model.bones[id].parent;
  pose.rotation[id].copy(q);
  if(parent>=0)pose.rotation[id].premultiply(pose.orientation[parent].clone().invert());
  pose.rotation[id].normalize();pose.branch(id);
}
export function shift(model,pose,id,amount){
  const parent=model.bones[id].parent;
  if(parent>=0){
    amount.applyQuaternion(pose.orientation[parent].clone().invert());
    if(pose.scale)amount.divide(pose.scale[parent]);
  }
  pose.local[id].add(amount);pose.branch(id);
}
function align(model,pose,id,a,b){
  if(a.lengthSq()<eps||b.lengthSq()<eps)return;
  const turn=new Q().setFromUnitVectors(a.normalize(),b.normalize());
  worldRotation(model,pose,id,turn.multiply(pose.orientation[id]));
}
function relativeTurn(model,pose,id){
  const q=pose.orientation[id].clone(),base=model.bones[id].orientation;
  return base?q.multiply(new Q().fromArray(base).invert()):q;
}
function project(v,axis){return v.addScaledVector(axis,-v.dot(axis));}

// Solve in the current, possibly animated pose. The actual world lengths
// include intermediate twist joints, bind rotations and imported scale.
export function reach(model,pose,rig,limb,target,pole){
  const {start,mid,end,chain}=limb;
  const p=pose.position,origin=p[start],axis=target.clone().sub(origin);
  const l1=p[mid].distanceTo(origin),l2=p[end].distanceTo(p[mid]);
  if(l1<1e-8||l2<1e-8||axis.lengthSq()<eps)return;
  const d=MathUtils.clamp(axis.length(),Math.abs(l1-l2)+1e-7,l1+l2);
  axis.normalize();
  const old=p[end].clone(),orientation=pose.orientation[end].clone();
  const goal=origin.clone().addScaledVector(axis,d);
  if(!pole&&old.distanceToSquared(goal)<1e-14)return;
  const bend=project((pole||p[mid]).clone().sub(origin),axis);
  const current=old.clone().sub(origin).normalize();
  const preferred=project(p[mid].clone().sub(origin),current);
  if(!pole&&preferred.lengthSq()>l1*l1*.0004){
    bend.copy(preferred).applyQuaternion(new Q().setFromUnitVectors(current,axis));
  }else if(!pole||bend.lengthSq()<eps){
    const side=limb.leg?1:-1;
    bend.set(-Math.sin(rig.angle||0)*side,0,(rig.angle==null?rig.leftSign:Math.cos(rig.angle))*side);
    if(rig.named.hips>=0)bend.applyQuaternion(relativeTurn(model,pose,rig.named.hips));
    project(bend,axis);
  }
  if(bend.lengthSq()<eps)project(bend.copy(Math.abs(axis.y)<.9?Y:new V(1,0,0)),axis);
  bend.normalize();
  const a=(l1*l1-l2*l2+d*d)/(2*d),b=Math.sqrt(Math.max(0,l1*l1-a*a));
  const hinge=chain&&pose.hinge?.(chain,goal);
  if(!hinge){
    const elbow=origin.clone().addScaledVector(axis,a).addScaledVector(bend,b);
    align(model,pose,start,p[mid].clone().sub(origin),elbow.sub(origin));
    align(model,pose,mid,p[end].clone().sub(p[mid]),goal.clone().sub(p[mid]));
  }else if(pole&&b>l1*.01){
    const oldBend=project(p[mid].clone().sub(origin),axis).normalize();
    const angle=Math.atan2(oldBend.clone().cross(bend).dot(axis),oldBend.dot(bend));
    worldRotation(model,pose,start,new Q().setFromAxisAngle(axis,angle).multiply(pose.orientation[start]));
  }
  // Keep the authored hand/foot orientation; avoid twisting the wrist or
  // rolling the foot when the requested end position changes.
  worldRotation(model,pose,end,orientation);
  if(chain&&!isUnder(model.bones,chain.target,start)){
    shift(model,pose,chain.target,p[end].clone().sub(p[chain.target]));
  }
}

// Contact is a soft nudge, not an authored end-effector target. Rotate
// the whole arm first, then steer the forearm. Fully extending a two-bone
// IK solve here would snap the elbow straight on the next frame.
export function guideArm(model,pose,limb,goal,pole){
  const {start,mid,end}=limb,p=pose.position;
  const keep=pose.orientation[end].clone();
  const original=p[mid].clone(),direction=p[end].clone().sub(p[start]);
  const intent=goal.clone().sub(p[start]);
  if(direction.lengthSq()<eps||intent.lengthSq()<eps)return;
  const turn=new Q().setFromUnitVectors(direction.normalize(),intent.normalize());
  const weight=Math.min(.82,.43/Math.max(1e-5,turn.angleTo(new Q())));
  const move=new Q().slerp(turn,weight);
  const startToMid=original.clone().sub(p[start]);
  const toward=startToMid.clone().applyQuaternion(move).addScaledVector(pole.clone().sub(original),.44);
  align(model,pose,start,startToMid,toward);
  const next=p[end].clone().sub(p[mid]),rest=goal.clone().sub(p[mid]);
  if(rest.lengthSq()>eps&&next.lengthSq()>eps){
    turn.setFromUnitVectors(next.normalize(),rest.normalize());
    move.identity().slerp(turn,Math.min(.9,.4/Math.max(1e-5,turn.angleTo(new Q()))));
    worldRotation(model,pose,mid,move.multiply(pose.orientation[mid]));
  }
  worldRotation(model,pose,end,keep);
}

// Only propagate differences. Re-applying a grant on top of the sampled
// pose would double the original rotation, particularly on PMX D-legs.
export function propagate(model,pose,before,grants){
  for(const id of grants){
    const {source,ratio,rotation}=model.bones[id].grant;
    if(!rotation||!before.has(source))continue;
    const from=before.get(source),to=pose.rotation[source];
    if(Math.abs(from.dot(to))>1-1e-14)continue;
    if(!before.has(id))before.set(id,pose.rotation[id].clone());
    const q=new Q().slerp(from,ratio).invert().multiply(new Q().slerp(to,ratio));
    pose.rotation[id].multiply(q).normalize();pose.branch(id);
  }
}
// Some ornaments are authored as world roots, attached only by joints.
// Carry their *solved* pose with their moving driver when a correction is
// applied. This is a frame conversion; it never adds a bone or a parent.
function loosePins(model){
  const pins=new Map();
  for(const joint of model.constraints||[]){
    let a=model.bodies[joint.rigidBodyIndex1],b=model.bodies[joint.rigidBodyIndex2];
    if(a.type)[a,b]=[b,a];
    const driver=a.boneIndex,id=b.boneIndex;
    if(a.type||b.type!==1||id<0||driver<0||pins.has(id)||isUnder(model.bones,id,driver))continue;
    if(joint.translationLimitation1.some(Boolean)||joint.translationLimitation2.some(Boolean))continue;
    pins.set(id,{driver,id,offset:new V(),angle:new Q()});
  }
  return [...pins.values()];
}
export function rigAdjustments(model,rig,contact=null,track=null){
  const pins=loosePins(model),inverse=new Q();
  const legs=rig.limbs.filter(l=>l.leg);
  for(const limb of legs){
    limb.sole??=footSupport(model,rig,limb);
    if(limb.chain&&limb.ext>=0){
      const toe=model.ik?.find(c=>c.effector===limb.ext&&c.links.length===1&&c.links[0].index===limb.end&&
        model.bones[c.target].parent===limb.chain.target);
      if(toe)limb.toeDriver=toe.target;
    }
  }
  const grants=model.order.filter(i=>model.bones[i].grant?.source>=0);
  const h=rig.height,hips=rig.named.hips;
  const floorStats={grounded:0,shift:0,clearance:null};
  function apply(pose,o,scene,seconds,placement,phase=seconds){
    const offsets=poseOffsets(o.poseKeys,poseClip(o),seconds);
    const ground=legs.length?supportPlane(scene,o,placement,rig):null;
    const p=pose.position;
    // A small contact skin covers interpolation between the sampled sole
    // extrema and adjacent terrain triangles. Relative to height, not metres.
    const skin=h*.0004;
    floorStats.grounded=0;floorStats.shift=0;floorStats.clearance=null;
    const protect=contact&&o.contacts!==false;
    if(!ground&&!offsets&&!protect)return false;
    for(const {id,driver,offset,angle} of pins){
      inverse.copy(pose.orientation[driver]).invert();
      offset.subVectors(p[id],p[driver]).applyQuaternion(inverse);
      angle.copy(inverse).multiply(pose.orientation[id]);
    }
    const plans=new Map(),before=new Map();
    let lift=0,drop=0,changed=false;
    const hip=offsets?.hips?new V(...offsets.hips).multiplyScalar(h):new V();
    for(const l of legs){
      const {start,mid,end,chain}=l;
      const goal=p[end].clone();
      const control=chain&&!pose.stance&&(!pose.activeIK||pose.activeIK.has(chain.target))?p[chain.target]:null;
      if(ground){
        const pin=pose.footLocks?.[l.side==='left'?0:1];
        if(pin?.weight){
          const dx=pin.x-goal.x,dz=pin.z-goal.z;
          const w=pin.weight*Math.min(1,h*.026/Math.max(Math.hypot(dx,dz),eps));
          goal.x+=w*dx;goal.z+=w*dz;
        }
        const gap=soleGap(l,pose,goal,ground);
        if(Number.isFinite(gap)){
          const rest=model.bones[end].position[1]-rig.pivot[1];
          const floor=control?ground(control.x,control.z):null;
          const intended=pose.stance?.[l.side==='left'?0:1]??(floor!=null?control.y-floor-rest:gap);
          // Only shorten a gap at a planted target. A raised foot and a
          // jump are not errors. A penetrating sole always needs lifting.
          const plant=1-MathUtils.smoothstep(intended,h*.002,h*.022);
          if(control&&l.toeDriver!==undefined&&pose.activeIK?.has(l.toeDriver)){
            // A single toe target leaves the ankle's axial roll undefined.
            // Near the floor use the authored IK frame to resolve excessive
            // roll, preserving both toe direction and small intentional tilts.
            const rollLock=1-MathUtils.smoothstep(intended,h*.006,h*.045);
            const toe=new V(...model.bones[l.ext].position).sub(new V(...model.bones[end].position));
            const aim=p[l.ext].clone().sub(p[end]),anchor=pose.orientation[chain.target];
            if(rollLock&&toe.lengthSq()>eps&&aim.lengthSq()>eps){
              const desired=new Q().setFromUnitVectors(toe.applyQuaternion(anchor).normalize(),aim.normalize()).multiply(anchor);
              const turn=pose.orientation[end].clone(),delta=turn.angleTo(desired);
              if(delta>.095){
                before.set(end,pose.rotation[end].clone());
                worldRotation(model,pose,end,turn.slerp(desired,rollLock*(1-.095/delta)));
                changed=true;
              }
            }
          }
          if(plant>0&&control){
            goal.x=MathUtils.lerp(goal.x,control.x,plant);
            goal.z=MathUtils.lerp(goal.z,control.z,plant);
          }
          const separation=soleGap(l,pose,goal,ground);
          if(Number.isFinite(separation))goal.y-=Math.min(separation-skin,(separation-skin)*plant);
          if(plant>0||gap<0)floorStats.grounded++;
        }
      }
      if(offsets?.[l.label])goal.addScaledVector(new V(...offsets[l.label]),h);
      if(ground){
        const separation=soleGap(l,pose,goal,ground);
        if(separation<skin)goal.y+=skin-separation;
      }
      plans.set(l,goal);
      if(ground&&hips>=0&&isUnder(model.bones,start,hips)&&!offsets?.[l.label]){
        const reach=p[start].distanceTo(p[mid])+p[mid].distanceTo(p[end]);
        const span=p[start].clone().add(hip).sub(goal);
        const y=Math.sqrt(Math.max(0,reach*reach-span.x*span.x-span.z*span.z));
        if(span.y>y&&y>reach*.4)drop=Math.max(drop,span.y-y);
        if(-span.y>y)lift=Math.max(lift,-span.y-y);
      }
    }
    if(hips>=0){
      const dy=MathUtils.clamp(lift-drop,-h*.12,h*.12);
      hip.y+=dy;floorStats.shift=hip.y;
      if(hip.lengthSq()>1e-14){shift(model,pose,hips,hip);changed=true;}
    }
    for(const l of rig.limbs){
      const {start,mid,end}=l;
      const delta=offsets?.[l.label],bend=offsets?.[l.bend];
      let goal=plans.get(l);
      if(!goal&&!delta&&!bend)continue;
      if(!goal)goal=p[end].clone().addScaledVector(new V(...(delta||[0,0,0])),h);
      const pole=bend?p[mid].clone().addScaledVector(new V(...bend),h):null;
      if(!pole&&goal.distanceToSquared(p[end])<1e-14)continue;
      if(pole&&!delta&&!l.leg)goal.addScaledVector(new V(...bend),h*.5);
      for(const id of [start,mid,end])if(!before.has(id))before.set(id,pose.rotation[id].clone());
      reach(model,pose,rig,l,goal,pole);
      changed=true;
    }
    if(protect)applyClearance(contact,pose,track,phase,(l,goal,pole)=>{
      if(offsets?.[l.label]||offsets?.[l.bend])return;
      for(const id of [l.start,l.mid,l.end])if(!before.has(id))before.set(id,pose.rotation[id].clone());
      guideArm(model,pose,l,goal,pole);changed=true;
    });
    const head=rig.named.head;
    if(head>=0&&offsets?.head){
      const q=relativeTurn(model,pose,head),toward=new V(0,h*.08,0).applyQuaternion(q);
      before.set(head,pose.rotation[head].clone());
      const delta=new V(...offsets.head).multiplyScalar(h).clampLength(0,h*.075);
      align(model,pose,head,toward.clone(),toward.add(delta));
      changed=true;
    }
    if(changed&&grants.length)propagate(model,pose,before,grants);
    if(changed)for(const {id,driver,offset,angle} of pins){
      const rotation=pose.orientation[driver];
      shift(model,pose,id,offset.applyQuaternion(rotation).add(p[driver]).sub(p[id]));
      worldRotation(model,pose,id,angle.premultiply(rotation));
    }
    if(ground)for(const l of legs){
      const d=soleGap(l,pose,p[l.end],ground);
      if(Number.isFinite(d))floorStats.clearance=Math.min(floorStats.clearance??Infinity,d);
    }
    return changed;
  }
  return {apply,floorStats};
}

export function rigHandles(rig,pose,frame,model){
  const rotation=i=>model?relativeTurn(model,pose,i):pose.orientation[i];
  return {rig,pose,frame,points(){
    return Object.entries(rig.moves).map(([point,id])=>{
      const at=pose.position[id].clone();
      if(point==='head')at.add(new V(0,rig.height*.055,0).applyQuaternion(rotation(id)));
      const limb=rig.limbs.find(l=>l.label===point);
      let edge;
      if(limb?.leg){
        if(limb.ext>=0)edge=pose.position[limb.ext].clone();
        else edge=at.clone().add(new V(-Math.sin(rig.angle||0)*rig.height*.06,-rig.height*.025,
          (rig.angle==null?rig.leftSign:Math.cos(rig.angle))*rig.height*.06).applyQuaternion(rotation(id)));
      }
      return {point,at,edge};
    });
  }};
}
