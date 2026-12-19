import { Object3D,Bone,Vector3,Quaternion,Euler } from 'three';
import { MMDPhysics } from 'three/examples/jsm/animation/MMDPhysics.js';
import { createPoseSolver } from './mmd-pose.js';
import { jointProjection } from './mmd-joints.js';
import { secondarySamples } from './secondary-samples.js';

// The worker owns one complete Bullet world. Terminating the worker releases
// its WASM heap, broadphase, constraints and JS wrappers in a single step.
// There are no Bullet handles in the real-time viewport or project file.
export function dynamicsPlan(model){
  const {bodies,bones,constraints}=model;
  // A dynamic body can hang from a single kinematic anchor. It does
  // not need a second dynamic neighbour to influence the skinned mesh.
  const ids=new Set();
  const params=bodies.map(b=>{
    const base=bones[b.boneIndex]?.position;
    if(b.type&&base)ids.add(b.boneIndex);
    return {...b,position:b.position.map((n,k)=>n-(base?.[k]||0))};
  });
  // Two bone-controlled bodies have no dynamic DOF; keep their original
  // PMX joint records, but do not submit a singular equation to Bullet.
  const joints=constraints.filter(c=>params[c.rigidBodyIndex1].type||params[c.rigidBodyIndex2].type);
  const indices=model.order.filter(id=>ids.has(id));
  return {indices,params,joints};
}

export function* dynamicsSteps(model,clip,{rate=60,frames,height,block=24},emit){
  const {indices,params,joints}=dynamicsPlan(model);
  if(!indices.length)return;
  if(params.length>1024||joints.length>4096)throw Error('超过实时物理缓存预算。');
  const rig=new Object3D();
  const bones=model.bones.map(()=>new Bone());
  const pose=createPoseSolver(model,null);
  for(const i of model.order){
    const b=bones[i];
    b.position.copy(pose.local[i]);
    (bones[model.bones[i].parent]||rig).add(b);
  }
  rig.skeleton={bones};
  const substeps=Math.max(1,Math.round(120/rate));
  const delta=1/(substeps*rate);
  const physics=new MMDPhysics(rig,params,joints,{unitStep:delta,maxStepNum:1});
  const animation=createPoseSolver(model,clip);
  const projection=jointProjection(model);
  const anchors=jointProjection(model,{anchorsOnly:true});
  const solver=rigidFrames(physics,model,params,delta);
  animation.sample(0);anchors.correct(animation);solver.reset(animation);
  animation.sample(0);
  for(let i=1;i<=40;i++)solver.step(animation,pose,projection,i%substeps===0);
  const sample=secondarySamples(model,clip,indices,{rate,frames,block,height},emit);
  for(let i=0;i<frames;i++){
    // Move kinematic drivers at the integrator's own step, not in jumps.
    if(i)for(let sub=1;sub<=substeps;sub++){
      animation.sample(((i-1)*substeps+sub)*delta);
      solver.step(animation,pose,projection,sub===substeps);
    }
    sample(i,pose);
    yield i;
  }
}

// Read and feed corrected world transforms in the PMX body's own frame.
// The stock helper reads bones in body order, which is not necessarily
// parent order. A child must use this step's parent, never last step's.
function rigidFrames(physics,model,params,dt){
  const {Ammo}=globalThis;
  // Do not turn overlap recovery into a large rebound velocity.
  const info=physics.world.getSolverInfo();
  info.set_m_splitImpulse(true);
  info.set_m_splitImpulsePenetrationThreshold(-1e-4);
  const controls=[],dynamic=[],byBone=[];
  for(const [k,body] of physics.bodies.entries()){
    const p=params[k],i=p.boneIndex;
    if(i<0)continue;
    const q=new Quaternion().setFromEuler(new Euler(...p.rotation));
    const link={i,body:body.body,type:p.type,offset:new Vector3(...p.position),q,inverse:q.clone().invert(),
      previous:new Vector3(),rotation:new Quaternion()};
    if(!p.type)controls.push(link);
    else{dynamic.push(link);byBone[i]=link;}
  }
  const tr=new Ammo.btTransform(),r=new Ammo.btQuaternion(0,0,0,1),v=new Ammo.btVector3(0,0,0);
  const w=new Quaternion(),p=new Vector3(),diff=new Vector3(),change=new Quaternion(),inv=new Quaternion();
  function write(link,source,init=false){
    const {i,body,previous,rotation}=link;
    w.copy(source.orientation[i]).multiply(link.q);
    p.copy(link.offset).applyQuaternion(source.orientation[i]).add(source.position[i]);
    v.setValue(p.x,p.y,p.z);r.setValue(w.x,w.y,w.z,w.w);
    tr.setOrigin(v);tr.setRotation(r);
    body.setCenterOfMassTransform(tr);
    if(!link.type||init)body.getMotionState().setWorldTransform(tr);
    if(link.type&&!init){
      // Consistent velocity feedback keeps a tiny, fast-moving body
      // from accumulating impulses against an already corrected pin.
      diff.subVectors(p,previous).multiplyScalar(1/dt);
      v.setValue(diff.x,diff.y,diff.z);
      body.setLinearVelocity(v);
      change.copy(rotation).invert().premultiply(w).normalize();
      const length=Math.hypot(change.x,change.y,change.z);
      const s=(change.w<0?-2:2)*Math.atan2(length,Math.abs(change.w))/(dt*Math.max(1e-10,length));
      v.setValue(change.x*s,change.y*s,change.z*s);
      body.setAngularVelocity(v);
    }
    previous.copy(p);rotation.copy(w);
  }
  function read(target,animation){
    for(const i of model.order){
      const link=byBone[i];
      target.local[i].copy(animation.local[i]);
      if(!link){
        target.rotation[i].copy(animation.rotation[i]);
        target.update(i);
        continue;
      }
      const t=link.body.getCenterOfMassTransform(),x=t.getOrigin(),q=t.getRotation();
      const orientation=target.orientation[i],position=target.position[i],parent=model.bones[i].parent;
      orientation.set(q.x(),q.y(),q.z(),q.w()).multiply(link.inverse).normalize();
      position.set(x.x(),x.y(),x.z()).sub(diff.copy(link.offset).applyQuaternion(orientation));
      target.rotation[i].copy(orientation);
      if(parent>=0){
        inv.copy(target.orientation[parent]).invert();
        target.rotation[i].premultiply(inv);
        if(link.type===1)target.local[i].subVectors(position,target.position[parent]).applyQuaternion(inv);
      }else if(link.type===1)target.local[i].copy(position);
      if(link.type===2)target.update(i);
    }
  }
  return {
    reset(source){for(const link of [...controls,...dynamic])write(link,source,true);},
    step(animation,target,projection,output){
      for(const link of controls)write(link,animation);
      physics.world.stepSimulation(dt,0,dt);
      read(target,animation);
      // Project each integrator step, tighten only at a cache sample.
      // Islands stop as soon as they converge, well before the ceiling.
      projection.correct(target,output?80:5);
      for(const link of dynamic)write(link,target);
    }
  };
}
