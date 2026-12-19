import { Quaternion,Vector3 as V, Vector4 } from 'three';
import {isUnder} from './rig-map.js';

const HAIR=1,SLEEVE=2,DRAPE=3,TRIM=4;
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
const quantile=(v,q)=>v.length?v.sort((x,y)=>x-y)[Math.floor(q*(v.length-1))]:0;
function dynamicIslands(model){
  const {bones,bodies=[],constraints=[]}=model;
  const owner=bones.map(()=>-1);
  for(const b of bodies)if(b.type&&b.boneIndex>=0)owner[b.boneIndex]=b.boneIndex;
  if(!bodies.length)for(let i=0;i<bones.length;i++){
    if(/skirt|sleeve|hair|strand|ribbon|cape|drape|ponytail|cloth|裙|发束|髪|スカート|袖|リボン/i.test(bones[i].name))owner[i]=i;
  }
  function root(i){
    while(i>=0&&owner[i]!==i)i=owner[i];
    return i;
  }
  function connect(a,b){
    if(a<0||b<0)return;
    const x=root(a),y=root(b);
    if(x!==y&&x>=0&&y>=0)owner[y]=x;
  }
  for(const c of constraints)connect(bodies[c.rigidBodyIndex1].boneIndex,bodies[c.rigidBodyIndex2].boneIndex);
  for(const id of model.order){
    const parent=bones[id].parent;
    if(parent>=0&&owner[parent]>=0){
      if(owner[id]<0)owner[id]=root(parent);
      else connect(parent,id);
    }
  }
  const groups=new Map();
  for(let id=0;id<bones.length;id++){
    const k=root(id);if(k<0)continue;
    if(!groups.has(k))groups.set(k,{drivers:new Set(),members:[],lo:new V(Infinity,Infinity,Infinity),hi:new V(-Infinity,-Infinity,-Infinity)});
    const group=groups.get(k),p=new V(...bones[id].position);
    group.members.push(id);group.lo.min(p);group.hi.max(p);
    const parent=bones[id].parent;
    if(parent>=0&&owner[parent]<0)group.drivers.add(parent);
  }
  for(const c of constraints){
    let a=bodies[c.rigidBodyIndex1],b=bodies[c.rigidBodyIndex2];
    if(a.type)[a,b]=[b,a];
    if(a.type||!b.type||a.boneIndex<0||b.boneIndex<0)continue;
    groups.get(root(b.boneIndex))?.drivers.add(a.boneIndex);
  }
  return [...groups.values()];
}

const center=(p,a,b)=>p[a].clone().lerp(p[b],.5);
export function contactPlan(model,rig){
  if(!rig||!model.positions||!model.weights||!model.joints)return null;
  const {bones,positions,weights,joints}=model,{height:h,limbs}=rig;
  const rest=bones.map(b=>new V(...b.position));
  const legs=limbs.filter(l=>l.leg),arms=limbs.filter(l=>!l.leg);
  if(legs.length!==2)return null;
  const hips=center(rest,legs[0].start,legs[1].start);
  let pelvis=bones[legs[0].start].parent;
  while(pelvis>=0&&!isUnder(bones,legs[1].start,pelvis))pelvis=bones[pelvis].parent;
  if(pelvis<0)pelvis=rig.named.hips;
  const groups=dynamicIslands(model);
  if(!groups.length)return null;
  const categories=new Uint8Array(bones.length);
  for(const {members,drivers,lo,hi} of groups){
    const chain=[...drivers,...members];
    const below=id=>id>=0&&chain.some(i=>isUnder(bones,i,id));
    const hair=below(rig.named.head)||members.some(i=>/hair|髪|ponytail|发束/i.test(bones[i].name));
    const arm=arms.some(l=>below(l.start));
    const wraps=lo.y<hips.y&&hi.y>=hips.y-h*.06&&lo.x<hips.x-h*.03&&hi.x>hips.x+h*.03;
    const kind=hair?HAIR:arm?SLEEVE:wraps?DRAPE:TRIM;
    for(const id of members)categories[id]=kind;
  }
  const tags=new Int16Array(bones.length).fill(-1),segments=[];
  function limbSection(l,from,to,r0,r1){
    tags[from]=segments.length;
    segments.push({l,from,to,r0:r0*h,r1:r1*h,near:[],far:[]});
  }
  for(const l of [...arms,...legs]){
    limbSection(l,l.start,l.mid,l.leg?.05:.019,l.leg?.036:.015);
    limbSection(l,l.mid,l.end,l.leg?.035:.017,l.leg?.022:.012);
    if(!l.leg){
      const id=l.end;tags[id]=segments.length;
      const outward=rest[l.end].clone().sub(rest[l.mid]).setLength(h*.06);
      segments.push({l,from:id,to:id,offset:outward,r0:h*.013,r1:h*.018,near:[],far:[]});
    }
  }
  for(const id of model.order){
    if(tags[id]>=0)continue;
    const b=bones[id];
    if(b.grant&&tags[b.grant.source]>=0)tags[id]=tags[b.grant.source];
    else if(b.parent>=0)tags[id]=tags[b.parent];
  }
  // Skin samples provide a torso/outerwear envelope even if no collision
  // body has been authored at that location. Build the fit once in bind
  // space, independently of material names, indices and body proportions.
  const skirt=Array.from({length:20},()=>[]);
  const shell=new Map(),trunk=rig.named.chest>=0?rig.named.chest:pelvis;
  const shoulderY=arms.length===2?center(rest,arms[0].start,arms[1].start).y:hips.y+h*.28;
  const response=new Float32Array(positions.length/3*4),counts=[0,0,0,0,0];
  const seam=new Float32Array(response.length);
  const bindGap=new Float32Array(positions.length/3);
  const backing=new Int32Array(positions.length/3).fill(-1);
  const p=new V(),v=new V(),axis=new V();
  for(let n=0;n<positions.length/3;n++){
    if(model.visibleVertices&&!model.visibleVertices[n])continue;
    let soft=0,kind=0,peak=0,tag=-1,driver=-1;
    for(let j=n*4;j<n*4+4;j++){
      const b=joints[j],w=weights[j];if(!w)continue;
      if(categories[b]){soft+=w;if(!kind||w>=.5)kind=categories[b];}
      if(w>peak){peak=w;tag=tags[b];driver=b;}
    }
    p.fromArray(positions,n*3);
    if(tag>=0&&soft<.02){
      const s=segments[tag];
      v.subVectors(p,rest[s.from]);
      if(s.offset)axis.copy(s.offset);else axis.subVectors(rest[s.to],rest[s.from]);
      const t=v.dot(axis)/Math.max(1e-10,axis.lengthSq());
      const radius=v.addScaledVector(axis,-t).length();
      if(t>=.025&&t<=.975&&radius<h*(s.l.leg?.083:.038))
        (t<.5?s.near:s.far).push(radius);
    }
    if(kind===DRAPE&&soft>.15&&Math.abs(p.y-hips.y)<h*.075){
      const angle=Math.atan2(p.z-hips.z,p.x-hips.x);
      skirt[Math.round(angle*10/Math.PI+20)%20].push(Math.hypot(p.x-hips.x,p.z-hips.z)/h);
    }
    if(tag<0&&(!kind||kind===TRIM||kind===DRAPE)&&pelvis>=0){
      const y=(p.y-hips.y)/h,r=Math.hypot(p.x-hips.x,p.z-hips.z);
      if(y>-.125&&p.y<shoulderY&&r>.05*h&&r<h*(kind===DRAPE?.182:.145)){
        const sector=Math.floor(Math.atan2(p.z-hips.z,p.x-hips.x)*4/Math.PI+8)%8;
        const layer=Math.floor(y/.068);
        const key=layer*8+sector;
        let group=shell.get(key);
        if(!group){group=[];shell.set(key,group);}
        group.push({pos:p.clone(),r});
      }
    }
    if(soft<.015&&tag<0)backing[n]=driver;
    if(soft<.015||!kind)continue;
    // Surface metadata is separate from skin indices and weights. A smooth
    // transition to the sewn edge prevents a tear at partially bound rows.
    const pin=kind===DRAPE?clamp((hips.y+h*.06-p.y)/(h*.055),.025,1):1;
    const w=clamp(soft*2,0,1)*pin;
    v.subVectors(p,hips);v.y=0;
    if(v.lengthSq()<1e-12)v.z=1;
    v.setLength(w).toArray(response,n*4);
    response[n*4+3]=kind;counts[kind]++;
    if(kind===HAIR){
      // The bottom row of a fringe can already sit inside the shoulder
      // proxy in the bind pose. It is not an error to push out every frame.
      const dx=arms.length===2?(rest[arms[0].start].x+rest[arms[1].start].x)*.5:hips.x;
      const dz=arms.length===2?(rest[arms[0].start].z+rest[arms[1].start].z)*.5:hips.z;
      axis.set(dx-hips.x,shoulderY-hips.y,dz-hips.z);
      v.subVectors(p,hips);
      v.addScaledVector(axis,-clamp(v.dot(axis)/Math.max(1e-12,axis.lengthSq()),0,1));
      bindGap[n]=v.length();
    }
    if(kind===SLEEVE){
      // Garment edges sewn around an arm must stay on their original
      // side. The closest point alone becomes ambiguous inside a capsule.
      let best=Infinity,k=-1;
      for(let i=0;i<arms.length*3;i++){
        const s=segments[i];
        if(s.offset)continue;
        axis.subVectors(rest[s.to],rest[s.from]);
        v.subVectors(p,rest[s.from]);
        v.addScaledVector(axis,-clamp(v.dot(axis)/Math.max(1e-12,axis.lengthSq()),0,1));
        const d=v.lengthSq();
        if(d<best&&d>h*h*.000001){
          best=d;k=i;
          v.normalize().toArray(seam,n*4);
        }
      }
      if(k>=0){seam[4*n+3]=k+2;bindGap[n]=Math.sqrt(best);}
    }
  }
  if(!counts.some(Boolean))return null;
  for(const s of segments){
    const fit=(a,prior)=>a.length>=10?clamp(quantile(a,.9)+h*.001,prior*.6,prior*1.36):prior;
    s.r0=fit(s.near,s.r0);s.r1=fit(s.far,s.r1);
    delete s.near;delete s.far;
  }
  const hull=[];
  for(const group of shell.values()){
    if(group.length<12)continue;
    const crest=quantile(group.map(p=>p.r),.87);
    const place=new V();let n=0;
    for(const {pos,r} of group)if(r>=crest-h*.012){place.add(pos);n++;}
    if(!n)continue;
    place.multiplyScalar(1/n);
    const bone=place.y>hips.y+(shoulderY-hips.y)*.49?trunk:pelvis;
    const offset=place.sub(rest[bone]);
    if(bones[bone].orientation)offset.applyQuaternion(new Quaternion(...bones[bone].orientation).invert());
    hull.push({bone,offset,at:new V()});
  }
  for(const seg of segments)if(seg.offset){
    const direction=seg.offset.clone().normalize();
    const reach=[];
    for(let j=0;j<bones.length;j++)if(isUnder(bones,j,seg.from)){
      const d=rest[j].distanceTo(rest[seg.from]);
      if(d>h*.045&&d<h*.117)reach.push({j,d});
    }
    seg.fingers=reach.sort((a,b)=>b.d-a.d).slice(0,6).map(o=>o.j);
    seg.offset=direction.multiplyScalar(h*.076);
    if(bones[seg.from].orientation)seg.offset.applyQuaternion(new Quaternion(...bones[seg.from].orientation).invert());
  }
  const radii=skirt.map(rows=>rows.length>3?clamp(quantile(rows,.88),.089,.17):.107);
  const hem=radii.map((x,i)=>.5*x+.25*radii[(i+19)%20]+.25*radii[(i+1)%20]);
  // Use the fitted limb scale for the sleeve field. A body-sized grid
  // would blend corrections across the inside and outside of a narrow cuff.
  const cells=new Float32Array(counts.length).fill(h*.015);
  const limbRadii=segments.filter(s=>!s.l.leg&&!s.offset).flatMap(s=>[s.r0,s.r1]);
  cells[SLEEVE]=clamp(quantile(limbRadii,.5)*.4,h*.0055,h*.009);
  return {height:h,cells,backing,response,counts,segments,hem,hull,seam,bindGap,arms,legs,head:rig.named.head,pelvis,firstLeg:arms.length*3};
}

function fingertip(segment,p,q,out){
  out.set(0,0,0);
  if(!segment.fingers.length)return out.copy(segment.offset).applyQuaternion(q[segment.from]);
  for(const i of segment.fingers)out.add(p[i]);
  return out.multiplyScalar(1/segment.fingers.length).sub(p[segment.from]).multiplyScalar(1.08);
}

// Capsule coordinates are in bind-model space after skinning. Depth,
// colour and the CPU (selection / static export / particles) share them.
export function contactField(plan){
  const {segments,arms,legs,head,height:h,pelvis,firstLeg}=plan;
  const count=segments.length+2;
  const start=Array.from({length:count},()=>new Vector4());
  const end=start.map(v=>v.clone());
  const basis=new Quaternion();
  let active=false,turns;
  const radial=new V();
  const copy=(v,p,r)=>v.set(p.x,p.y,p.z,r);
  const bounds=new Float32Array(count*6);
  const offset=new V(),lower=new V(),upper=new V(),push=new V();
  const axes=start.map(()=>new V()),spanSq=new Float64Array(count);
  function update(pose,enabled){
    active=enabled;
    if(!enabled)return;
    const p=pose.position,q=pose.orientation;
    turns=q;
    if(pelvis>=0)basis.copy(q[pelvis]);else basis.identity();
    for(let i=0;i<segments.length;i++){
      const s=segments[i];
      copy(start[i+2],p[s.from],s.r0);
      copy(end[i+2],s.offset?fingertip(s,p,q,offset).add(p[s.from]):p[s.to],s.r1);
    }
    lower.copy(p[legs[0].start]).lerp(p[legs[1].start],.5);
    if(arms.length===2)upper.copy(p[arms[0].start]).lerp(p[arms[1].start],.5);
    else if(head>=0)upper.copy(lower).lerp(p[head],.75);
    else upper.copy(lower);
    copy(start[0],lower,h*.064);copy(end[0],upper,h*.066);
    if(head>=0){
      copy(start[1],p[head],h*.052);
      copy(end[1],offset.set(0,h*.044,0).applyQuaternion(q[head]).add(p[head]),h*.068);
    }else{start[1].set(0,0,0,0);end[1].set(0,0,0,0);}
    for(let k=0;k<count;k++){
      const a=start[k],b=end[k],margin=Math.max(a.w,b.w)*2.05,i=6*k;
      const axis=axes[k].set(b.x-a.x,b.y-a.y,b.z-a.z);
      spanSq[k]=Math.max(1e-12,axis.lengthSq());
      bounds[i]=Math.min(a.x,b.x)-margin;bounds[i+1]=Math.max(a.x,b.x)+margin;
      bounds[i+2]=Math.min(a.y,b.y)-margin;bounds[i+3]=Math.max(a.y,b.y)+margin;
      bounds[i+4]=Math.min(a.z,b.z)-margin;bounds[i+5]=Math.max(a.z,b.z)+margin;
    }
  }
  function project(i,point,passCount=2){
    const meta=plan.response,idx=i*4,kind=meta[idx+3];
    if(!kind||!active)return point;
    const w=push.set(meta[idx],meta[idx+1],meta[idx+2]).length();
    const {x:px,y:py,z:pz}=push.multiplyScalar(1/w).applyQuaternion(basis);
    let x=point.x,y=point.y,z=point.z;
    const begin=kind===SLEEVE||kind===HAIR?0:2;
    const limbRadius=kind===HAIR?1.98:kind===DRAPE?1.3:kind===SLEEVE?1.5:1.75;
    const bodyRadius=kind===HAIR?1.22:kind===DRAPE?1.27:1;
    for(let pass=0;pass<passCount;pass++){
      const beforeX=x,beforeY=y,beforeZ=z;
      for(let s=begin;s<count;s++){
        if(s===1&&kind!==SLEEVE)continue;
        const wrap=kind===DRAPE&&s>=2+firstLeg&&(s-2-firstLeg)%2===0;
        const k=s*6;
        if(!wrap&&(x<bounds[k]||x>bounds[k+1]||
           y<bounds[k+2]||y>bounds[k+3]||z<bounds[k+4]||z>bounds[k+5]))continue;
        const a=start[s],b=end[s];
        if(a.w<=0)continue;
        const axis=axes[s];
        let ax=x-a.x,ay=y-a.y,az=z-a.z;
        const u=(ax*axis.x+ay*axis.y+az*axis.z)/spanSq[s],t=clamp(u,0,1);
        ax-=axis.x*t;ay-=axis.y*t;az-=axis.z*t;
        const armPart=s>=2&&s<2+firstLeg;
        // Free trim spans a coarser cell than a cuff. Keep sewn edges
        // bounded by their authored separation rather than inflating them.
        const factor=armPart?limbRadius:bodyRadius;
        let r=(a.w+(b.w-a.w)*t)*factor;
        if(s===0&&kind===HAIR)r=Math.min(r,plan.bindGap[i]+h*.009);
        if(armPart&&kind===SLEEVE&&s===plan.seam[idx+3])r=Math.min(r,plan.bindGap[i]);
        if(armPart&&kind===DRAPE){
          const d=ax*px+ay*py+az*pz,span=ax*ax+ay*ay+az*az-d*d;
          if(span<r*r&&d<r*1.8){
            const target=-Math.sqrt(Math.max(0,r*r-span));
            const fade=clamp((r*1.8-d)/r,0,1)*clamp((r*r-span)/(r*r*.32),0,1);
            if(d>target){
              const step=(target-d)*fade*w;
              x+=px*step;y+=py*step;z+=pz*step;
            }
          }
        }else if(armPart&&kind===SLEEVE&&s===plan.seam[idx+3]){
          radial.fromArray(plan.seam,idx).applyQuaternion(turns[segments[s-2].from]);
          const d=ax*radial.x+ay*radial.y+az*radial.z;
          if(d<r){
            const step=Math.min(h*.026,r-d)*w;
            x+=radial.x*step;y+=radial.y*step;z+=radial.z*step;
          }
        }else if(wrap){
          // Open panels are not a closed cylinder. A patch above the hip,
          // past the knee or already far from this thigh must not be pulled
          // across the whole body by the opposite leg.
          const d=ax*px+ay*py+az*pz;
          if(d<r){
            const endFalloff=clamp(1-Math.max(-u,u-1,0)*6,0,1);
            const lateral=clamp((h*.2-Math.sqrt(ax*ax+ay*ay+az*az))/(h*.075),0,1);
            const step=Math.min(h*.07,r-d)*w*lateral*endFalloff;
            x+=px*step;y+=py*step;z+=pz*step;
          }
        }else{
          const d=ax*ax+ay*ay+az*az;
          if(d>=r*r)continue;
          if(d>1e-12){
            const step=w*(r/Math.sqrt(d)-1);
            x+=ax*step;y+=ay*step;z+=az*step;
          }else{
            const step=w*r;
            x+=px*step;y+=py*step;z+=pz*step;
          }
        }
      }
      // A second identical projection cannot introduce a correction.
      if(x===beforeX&&y===beforeY&&z===beforeZ)break;
    }
    point.x=x;point.y=y;point.z=z;
    return point;
  }
  const capsules={start,end,basis,axes,spanSq,bounds};
  return {plan,update,project,rotation:id=>turns[id],capsules:()=>active?capsules:null};
}

// Solve hand contacts at the limb, rather than trying to push an entire
// garment out of the way of a wrist which has gone through the torso.
// Fit the wrist and finger clearance in continuous torso space. On a deep
// crossing, the capsule normal may reverse; blend it out at the centre.
export function protectArms(plan,pose,move){
  const {height:h,legs,arms,head,counts}=plan;
  if(arms.length!==2)return;
  const p=pose.position,q=pose.orientation;
  const hips=center(p,legs[0].start,legs[1].start),shoulders=center(p,arms[0].start,arms[1].start);
  const neck=shoulders.clone().lerp(hips,.12);
  const axis=new V(),d=new V(),position=new V(),deflect=new V(),n=new V();
  const zones=[[hips,neck,.075,.072]];
  if(head>=0)zones.push([p[head],new V(0,.054*h,0).applyQuaternion(q[head]).add(p[head]),.075,.077]);
  const localHem=new V(),basis=q[plan.pelvis]||new Quaternion(),inverse=basis.clone().invert();
  const guardHem=(v,r)=>{
    const d=localHem.subVectors(v,hips).applyQuaternion(inverse).divideScalar(h);
    if(d.y<-.2||d.y>.139)return;
    const radial=Math.hypot(d.x,d.z);
    if(radial>.25||radial<1e-5)return;
    const index=Math.atan2(d.z,d.x)*10/Math.PI+20,j=Math.floor(index),t=index-j;
    const width=(1-t)*plan.hem[j%20]+t*plan.hem[(j+1)%20];
    const clearance=width+r-radial;
    if(clearance<=0)return;
    const w=clamp((.137-d.y)/.087,0,1)*clamp((d.y+.195)/.105,0,1);
    d.y=0;
    v.addScaledVector(d.applyQuaternion(basis),h*w*clearance/Math.max(.052,radial));
  };
  for(const {start,mid,end} of legs)zones.push([p[start],p[mid],.049,.037],[p[mid],p[end],.034,.022]);
  for(const cap of plan.hull)cap.at.copy(cap.offset).applyQuaternion(q[cap.bone]).add(p[cap.bone]);
  function correct(v,r){
    deflect.set(0,0,0);
    for(const [a,b,r0,r1] of zones){
      axis.subVectors(b,a);d.subVectors(v,a).add(deflect);
      const y=clamp(d.dot(axis)/Math.max(1e-10,axis.lengthSq()),0,1);
      d.addScaledVector(axis,-y);
      const dist=d.length(),radius=(r0+(r1-r0)*y+r)*h;
      if(dist<radius)deflect.addScaledVector(d,(radius-dist)/Math.max(dist,radius*.54));
    }
    // Local protrusions push along the *outer* hull normal. Never pull
    // the hand into a concavity between isolated fitted samples.
    const radius=(r+.012)*h;
    n.set(0,0,0);
    for(const cap of plan.hull){
      const dist=d.subVectors(v,cap.at).add(deflect).lengthSq();
      if(dist>=radius*radius)continue;
      axis.subVectors(cap.at,hips);
      const y=position.subVectors(neck,hips);
      axis.addScaledVector(y,-clamp(axis.dot(y)/Math.max(1e-12,y.lengthSq()),0,1));
      n.addScaledVector(axis.normalize(),(radius-Math.sqrt(dist)));
    }
    return deflect.add(n.clampLength(0,h*.027));
  }
  for(const limb of arms){
    const {mid,end}=limb,goal=p[end].clone(),elbow=p[mid].clone();
    const tip=fingertip(plan.segments.find(s=>s.from===end),p,q,new V());
    const touch=new V();
    for(let k=0;k<2;k++){
      goal.addScaledVector(correct(goal,.024),.84);
      if(counts[DRAPE]){
        guardHem(goal,.039);
        touch.copy(goal).addScaledVector(tip,.79);
        guardHem(touch,.04);
        goal.lerp(touch.addScaledVector(tip,-.79),.72);
      }
      goal.addScaledVector(correct(touch.copy(goal).addScaledVector(tip,.8),.027),.82);
      elbow.addScaledVector(correct(elbow,.024),.75);
      const push=correct(touch.copy(elbow).lerp(goal,.55),.02);
      goal.addScaledVector(push,.49);elbow.addScaledVector(push,.63);
    }
    goal.sub(p[end]).clampLength(0,h*(counts[DRAPE]?.14:.079)).add(p[end]);
    elbow.sub(p[mid]).clampLength(0,h*.044).add(p[mid]);
    if(goal.distanceToSquared(p[end])+elbow.distanceToSquared(p[mid])>1e-10)move(limb,goal,elbow);
  }
}

export function applyClearance(plan,pose,track,time,move){
  if(!track)return protectArms(plan,pose,move);
  const {rate,count,data}=track;
  const t=Math.min(count-1,Math.max(0,time*rate));
  const first=Math.floor(t)*12,last=Math.ceil(t)*12;
  const offset=new V();
  const point=(joint,at)=>new V().fromArray(data,first+at)
    .lerp(offset.fromArray(data,last+at),t%1).add(pose.position[joint]);
  for(const [j,l] of plan.arms.entries()){
    const hand=point(l.end,j*6),elbow=point(l.mid,j*6+3);
    if(hand.distanceToSquared(pose.position[l.end])+elbow.distanceToSquared(pose.position[l.mid])>1e-10)move(l,hand,elbow);
  }
}
