import * as THREE from 'three';
import { floatOnWater, surfaceSpacing, waterTransform } from './buoyancy.js';
import { releasedSphere } from './immersed-sphere.js';
import { surfaceField } from './surface-field.js';
import { FABRICS, clothRows } from '../core/form-tools.js';
import { flexGeometry, anchorMask } from './flexible-mesh.js';
import { poseMatrix, makeCollider, contactFrame, contacts, finishVelocities, separate } from './contact.js';
import { DT, HZ, constraints, updateFaces, detectTears, projectRows, learnedIteration,
  enclosedVolume, projectVolume, aerodynamicForces } from './constraints.js';

export function dynamicKey(model){
  const actors=model.objects.filter(o=>o.visible&&(o.collider||o.buoy||o.sim||o.surface));
  const grips=new Set(actors.flatMap(o=>o.sim?.handles?.map(h=>h.target)||[]));
  const tracks=new Set(model.objects.filter(o=>grips.has(o.id)||actors.includes(o)).map(o=>o.motion?.track).filter(Boolean));
  const wet=actors.some(o=>o.buoy);
  const participants=model.objects.filter(o=>grips.has(o.id)||tracks.has(o.id)||o.visible&&
    (o.collider||o.buoy||o.type==='sweep'&&wet||o.sim||o.surface));
  if(!participants.length)return '';
  return JSON.stringify([model.pace,participants.map(({name,finish,color,...o})=>o)]);
}
function restPoints(positions,matrix){
  const data=Float64Array.from(positions);
  new THREE.BufferAttribute(data,3).applyMatrix4(matrix);
  return data;
}

// An attachment follows the target's change of pose from its bind frame.
// The authored fabric stays in place when a handle is linked, even if its
// controlling object is a hidden rig marker at a different origin.
function attachments(o,scene,w){
  if(!o.sim.handles?.length)return [];
  const nx=o.sim.resolution,ny=clothRows(o);
  const used=new Set();
  return o.sim.handles.map(h=>{
    const target=scene.objects.find(p=>p.id===h.target);
    const inverse=poseMatrix(target,0,scene.pace).invert(),indices=[];
    const nearest=Math.round(h.v*ny)*(nx+1)+Math.round(h.u*nx);
    for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
      const idx=j*(nx+1)+i;
      if(used.has(idx)||(idx!==nearest&&Math.hypot(i/nx-h.u,j/ny-h.v)>h.radius))continue;
      w[idx]=0;used.add(idx);indices.push(3*idx);
    }
    return {target,inverse,indices};
  });
}
function makeBody(o,scene){
  const pace=scene.pace;
  const geometry=flexGeometry(o);
  const local=geometry.attributes.position.array;
  const origin=restPoints(local,poseMatrix(o,0,pace));
  const faces=Uint16Array.from(geometry.index.array);
  geometry.dispose();
  const mask=anchorMask(o);
  const w=mask.length===origin.length/3?mask.map(v=>1-v):new Uint8Array(origin.length/3).fill(1);
  const handles=attachments(o,scene,w);
  const rows=constraints(o,origin,faces,w);
  const buffer=()=>new Float64Array(origin.length);
  const body={o,local,handles,origin,x:origin.slice(),start:origin.slice(),draw:origin.slice(),velocity:buffer(),speed:buffer(),
    air:buffer(),normals:buffer(),gradient:buffer(),inertial:buffer(),contacts:0,rows,w};
  if(o.type==='cushion'){
    const rest=enclosedVolume(origin,faces);
    body.volume={rest,target:rest*o.sim.pressure,alpha:Math.pow(Math.abs(rest),4/3)*.0003,lambda:0};
  }
  return body;
}

function advance(body,frame,t,pace){
  const {o,w,x,local,start,rows,velocity,air,volume,normals,inertial}=body,s=o.sim;
  const matrix=poseMatrix(o,t,pace).elements,drag=Math.exp(-DT*s.damping);
  start.set(x);
  normals.fill(0);rows.lambda.fill(0);
  if(volume)volume.lambda=0;
  aerodynamicForces(x,velocity,rows.faces,s.wind,t,s.gust,air);
  for(let i=0;i<x.length;i+=3){
    if(!w[i/3]){
      for(let k=0;k<3;k++)x[i+k]=matrix[k]*local[i]+matrix[k+4]*local[i+1]+matrix[k+8]*local[i+2]+matrix[k+12];
      continue;
    }
    x[i]+=DT*drag*velocity[i]+DT*DT*air[i];
    x[i+1]+=DT*drag*velocity[i+1]+DT*DT*(air[i+1]-s.gravity);
    x[i+2]+=DT*drag*velocity[i+2]+DT*DT*air[i+2];
  }
  for(const {target,inverse,indices} of body.handles){
    const m=poseMatrix(target,t,pace).multiply(inverse).elements,rest=body.origin;
    for(const i of indices)for(let k=0;k<3;k++)
      x[i+k]=m[k]*rest[i]+m[k+4]*rest[i+1]+m[k+8]*rest[i+2]+m[k+12];
  }
  inertial.set(x);
  contacts(body,frame,true);
  detectTears(rows,x);
  if(rows.neural) {
    // Learn a warm start on the actual elastic residual, then project hard
    // limits and contacts. Keep history through time, including on a seek.
    learnedIteration(rows,x,inertial,w);
    contacts(body,frame,false);
  }
  for(let pass=0;pass<s.iterations;pass++){
    projectRows(rows,x,w,pass&1);
    if(volume)projectVolume(body);
    if(s.self&&(pass===1||pass===s.iterations-1))separate(body);
    contacts(body,frame,false);
  }
  finishVelocities(body,DT);
  if(!x.every(Number.isFinite))throw Error(o.name+' 模拟数值溢出，请减小形变或碰撞速度。');
}

function saveState(body){
  const {rows,x,start,velocity,contacts}=body;
  const {state,predictions,accepted,energySaved}=rows.neural||{};
  return {x:x.slice(),start:start.slice(),velocity:velocity.slice(),contacts,cuts:rows.cuts,
    broken:rows.cuts?rows.broken.slice():null,neural:state?{state:structuredClone(state),predictions,accepted,energySaved}:null};
}
function restoreState(body,snap){
  body.x.set(snap.x);body.start.set(snap.start);body.velocity.set(snap.velocity);
  body.contacts=snap.contacts;
  const {rows}=body;rows.cuts=snap.cuts;
  if(snap.broken)rows.broken.set(snap.broken);else rows.broken.fill(0);
  updateFaces(rows);
  if(rows.neural)Object.assign(rows.neural,structuredClone(snap.neural));
}
function telemetry(body){
  const {rows,volume,x,w,contacts,o}=body;
  const {neural}=rows;
  const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity];
  let fixed=0,strain=0;
  for(let i=0;i<w.length;i++){
    if(!w[i])fixed++;
    for(let k=0;k<3;k++) {
      const n=x[i*3+k];low[k]=Math.min(low[k],n);high[k]=Math.max(high[k],n);
    }
  }
  for(let i=0;i<rows.count;i++)if(!rows.broken[i]&&!rows.type[i]){
    const a=rows.starts[i],b=rows.ends[i];
    const d=Math.hypot(x[a]-x[b],x[a+1]-x[b+1],x[a+2]-x[b+2]);
    const value=Math.abs(d/rows.rest[i]-1);
    strain=Math.max(value,strain);
  }
  return {id:o.id,solver:neural?'nedo+xpbd':'xpbd',vertices:w.length,pinned:fixed,contacts,
    initialCorrection:body.initialCorrection??0,cuts:rows.cuts,triangles:rows.faces.length/3,min:low,max:high,maxStrain:strain,
    ...(volume&&{volumeRatio:enclosedVolume(x,rows.triangles)/volume.rest}),
    ...(neural&&{predictions:neural.predictions,accepted:neural.accepted,energySaved:neural.energySaved})};
}

// Fixed ticks are absolute, independent of render cadence, frame rate and
// shutter subsamples. Bounded checkpoints support proof-sheet random access,
// reverse scrubbing and video output in the very same editor session.
export function createDynamics(model,parts=new Map()) {
  const objects=model.objects.filter(o=>o.visible);
  const bodies=objects.filter(o=>FABRICS.includes(o.type)).map(o=>makeBody(o,model));
  const obstacles=objects.filter(o=>o.collider).map(o=>makeCollider(o,parts.get(o.id).group));
  const water=objects.filter(o=>o.type==='water').map(surfaceField);
  const packers=new Map(objects.filter(o=>o.surface).map(o=>[o.id,surfaceSpacing(objects,o)]));
  const free=new Map();
  for(const {o} of obstacles)if(o.buoy?.release==='ballistic'){
    const field=water.find(s=>s.state.id===o.buoy.water);
    if(field)free.set(o.id,releasedSphere(o,field,objects.find(w=>w.id===o.buoy.water),model.pace));
  }
  let interpolant=1;
  const followers=objects.filter(o=>o.buoy&&!free.has(o.id)).sort((a,b)=>Number(!!b.collider)-Number(!!a.collider));
  const movingContact=bodies.length&&obstacles.some(c=>c.o.buoy)&&water.length;
  const mounted=new Map();
  if(bodies.length){
    const initial=obstacles.map(c=>contactFrame(c,0,DT,model.pace));
    if(movingContact)floatContacts(initial,0);
    for(const body of bodies){
      contacts(body,initial,false);
      if(!body.normals.some(n=>n!==0))continue;
      // Initial overlap is a placement correction, not an impulse. Relax at
      // rest so a cloth started in a box does not launch out on frame two.
      for(let i=0;i<20;i++){
        body.rows.lambda.fill(0);
        projectRows(body.rows,body.x,body.w,i&1);
        contacts(body,initial,false);
      }
      let adjustment=0;
      for(let i=0;i<body.x.length;i++)adjustment=Math.max(adjustment,Math.abs(body.x[i]-body.origin[i]));
      body.initialCorrection=adjustment;
      body.start.set(body.x);body.draw.set(body.x);
    }
  }
  const snapshot=()=>({bodies:bodies.map(saveState),water:water.map(w=>w.save()),mounted:new Map(mounted),free:[...free.values()].map(ball=>ball.save())});
  function floatContacts(frame,t) {
    for(const field of water)field.at(t,1);
    for(const packer of packers.values())packer.clear();
    for(let i=0;i<obstacles.length;i++){
      const {o}=obstacles[i],b=frame[i];
      if(!o.buoy||free.has(o.id))continue;
      const field=water.find(s=>s.state.id===o.buoy.water);
      const pose=waterTransform(o,t,field,packers.get(o.buoy.water),b.bounds);
      if(pose){
        const center=new THREE.Vector3(...b.origin).applyMatrix4(pose).toArray();
        b.previous=mounted.get(o.id)||center.slice();
        b.origin=center;b.velocity=center.map((v,j)=>(v-b.previous[j])/DT);
        const rot=new THREE.Matrix4().extractRotation(pose);
        b.rotation=rot.multiply(new THREE.Matrix4().fromArray(b.rotation)).elements;
      }
      mounted.set(o.id,b.origin);
    }
  }
  const checkpoints=new Map([[0,snapshot()]]);
  let tick=0;
  function seek(seconds){
    const exact=Math.max(0,Math.min(120,seconds))*HZ;
    const target=Math.ceil(exact-1e-8);
    if(!bodies.length&&!water.length){tick=target;return;}
    if(target<tick||target>tick+HZ) {
      let chosen=0;
      for(const step of checkpoints.keys())if(step<=target&&step>chosen)chosen=step;
      if(tick>target||chosen>tick){
        const snap=checkpoints.get(chosen);
        bodies.forEach((body,i)=>restoreState(body,snap.bodies[i]));
        water.forEach((field,i)=>field.restore(snap.water[i]));
        [...free.values()].forEach((ball,i)=>ball.restore(snap.free[i]));
        mounted.clear();for(const [id,p] of snap.mounted)mounted.set(id,p);
        tick=chosen;
      }
    }
    while(tick<target) {
      const t=(tick+1)*DT;
      const frame=obstacles.map(c=>contactFrame(c,t,DT,model.pace));
      if(free.size){
        for(const field of water)field.at(t-DT,1);
        for(let i=0;i<frame.length;i++)free.get(frame[i].id)?.advance(frame[i],t);
      }
      for(const field of water)field.advance(t,frame);
      if(movingContact)floatContacts(frame,t);
      for(const body of bodies)advance(body,frame,t,model.pace);
      tick++;
      if(tick%HZ===0&&!checkpoints.has(tick)){
        if(checkpoints.size>=33)checkpoints.delete([...checkpoints.keys()][1]);
        checkpoints.set(tick,snapshot());
      }
    }
    const alpha=tick?Math.min(1,Math.max(0,exact-(tick-1))):1;
    interpolant=alpha;
    for(const field of water)field.at(seconds,alpha);
    for(const {x,start,draw} of bodies) {
      if(alpha===1)draw.set(x);
      else for(let i=0;i<x.length;i++)draw[i]=start[i]+alpha*(x[i]-start[i]);
    }
  }
  return {
    bodies,water,obstacles,seek,
    apply(parts,seconds){
      seek(seconds);
      for(const {state} of water)parts.get(state.id)?.surface?.draw(state,seconds,model);
      for(const packer of packers.values())packer.clear();
      for(const [id,ball] of free){
        const o=objects.find(p=>p.id===id);
        ball.apply(parts.get(id),interpolant,packers.get(o.buoy.water));
      }
      for(const o of followers)floatOnWater(parts.get(o.id),o,water.find(s=>s.state.id===o.buoy.water),seconds,packers.get(o.buoy.water));
      for(const body of bodies)parts.get(body.o.id)?.flex?.draw(body.draw,body.rows.faces);
    },
    stats(){return {hz:HZ,tick,checkpoints:checkpoints.size,obstacles:obstacles.length,released:[...free.values()].map(ball=>ball.stats()),bodies:bodies.map(telemetry),water:water.map(s=>s.stats())};}
  };
}
