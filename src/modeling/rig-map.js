import { Vector3 } from 'three';

const aliases={
  thigh:['足','大腿','腿','upleg','upperleg','thigh','hip'],
  shin:['ひざ','膝','小腿','膝盖','knee','calf','lowerleg','leg','shin'],
  foot:['足首','脚踝','脚','腳','foot','ankle'],
  toe:['つま先','足先','脚尖','toe','toebase','toes'],
  shoulder:['肩','锁骨','肩膀','shoulder','clavicle','collar'],
  arm:['腕','上腕','上臂','upperarm','arm','humerus'],
  forearm:['ひじ','肘','前腕','小臂','forearm','lowerarm','elbow'],
  hand:['手首','手','手腕','hand','wrist'],
};
const names={
  hips:['センター','hips','hip','pelvis','骨盆','腰','下半身'],
  head:['頭','头','头部','head'],
  neck:['首','颈','脖子','neck','neck1'],
  chest:['上半身2','upperchest','chest','spine2','spine03','胸椎','上半身','spine'],
};
const clean=name=>String(name||'').normalize('NFKC').toLowerCase().split(':').pop()
  .replace(/[^a-z0-9\u3040-\u30ff\u3400-\u9fff]/gu,'')
  .replace(/^(mixamorig\d*|bip\d*|jbip|bip001|def|rig(?!ht)|armature|valvebipedbip\d*)/,'');
const V=a=>new Vector3().fromArray(a);
export function isUnder(bones,child,parent){
  for(let i=child;i>=0;i=bones[i].parent)if(i===parent)return true;
  return false;
}

// Prioritize the actual PMX chain, then common labels. Geometry is a
// fallback for unlabeled humanoids, never a rewrite of the skeleton.
export function inferRig(model,height,pivot=[0,0,0]){
  const {bones,ik=[]}=model;
  if(!(height>0)||!bones.length)return null;
  const labels=bones.map(b=>clean(b.name)),ref=V(pivot);
  const pos=bones.map(b=>V(b.position).sub(ref).multiplyScalar(1/height));
  const usable=bones.map((b,i)=>b.joint!==false&&pos[i].length()<4);
  const direct=new Set();
  for(let i=0;i<(model.weights?.length||0);i++)if(model.weights[i]>0)direct.add(model.joints[i]);
  // Duplicate IK control chains often have the same normalized names
  // as the FK chain. Prefer the one that actually drives skinned children.
  const weighted=bones.map((_,i)=>Number(direct.has(i)));
  for(let k=model.order.length-1;k>=0;k--){
    const i=model.order[k],p=bones[i].parent;
    if(p>=0)weighted[p]+=weighted[i];
  }
  const find=choices=>{
    for(const name of choices){
      let best=-1;
      for(let i=0;i<labels.length;i++)if(usable[i]&&labels[i]===name&&
        (best<0||weighted[i]>weighted[best]))best=i;
      if(best>=0)return best;
    }
    return -1;
  };
  const named={};
  for(const [key,choices] of Object.entries(names))named[key]=find(choices);
  const sides=['left','right'];
  for(const side of sides){
    const tags=side==='left'?['左','left','l']:['右','right','r'];
    const group=named[side]={};
    for(const [key,choices] of Object.entries(aliases))
      group[key]=find(choices.flatMap(v=>tags.flatMap(t=>[t+v,v+t])));
  }
  // Estimate the horizontal body axis from paired joints. When every
  // name is anonymous, project the upper-body spread onto its principal
  // horizontal axis. Keep original transforms; only the search uses it.
  let angle=0,known=false;
  for(const key of ['arm','thigh','foot','hand']){
    const a=pos[named.left[key]],b=pos[named.right[key]];
    if(a&&b&&Math.hypot(a.x-b.x,a.z-b.z)>.02){
      angle=Math.atan2(a.z-b.z,a.x-b.x);known=true;break;
    }
  }
  if(!known){
    let xx=0,xz=0,zz=0;
    for(const [i,p] of pos.entries()){
      if(!usable[i]||p.y<.27||p.y>.94||Math.hypot(p.x,p.z)>.75)continue;
      xx+=p.x*p.x;zz+=p.z*p.z;xz+=p.x*p.z;
    }
    if(xx+zz>.1&&Math.hypot(xx-zz,2*xz)>.32*(xx+zz))angle=Math.atan2(2*xz,xx-zz)*.5;
  }
  const leftSign=Math.cos(angle)>=0?1:-1;
  const c=Math.cos(angle)*leftSign,s=Math.sin(angle)*leftSign;
  for(const p of pos){const x=c*p.x+s*p.z;p.z=c*p.z-s*p.x;p.x=x;}
  const skip=/(?:twist|roll|捩|補助|親|helper|end\d*$|ik$)/;
  function ancestors(i){
    const a=[];
    for(let j=bones[i].parent;j>=0&&a.length<5;j=bones[j].parent){
      if(!usable[j]||skip.test(labels[j]))continue;
      if(pos[j].distanceTo(pos[a.at(-1)??i])<.013)continue;
      a.push(j);
    }
    return a;
  }
  function fallback(side,leg){
    const sign=side==='left'?leftSign:-leftSign;
    let winner,score=Infinity;
    for(let end=0;end<bones.length;end++){
      const p=pos[end];
      if(!usable[end]||skip.test(labels[end])||p.x*sign<(leg?.006:.155)||
        p.y<(leg?-.08:.25)||p.y>(leg?.21:.97))continue;
      const list=ancestors(end);
      for(let u=0;u<list.length-1;u++)for(let v=u+1;v<list.length;v++){
        const mid=list[u],start=list[v],a=pos[start],b=pos[mid];
        const x=a.distanceTo(b),y=b.distanceTo(p);
        if(Math.min(x,y)<(leg?.102:.066)||Math.max(x,y)>(leg?.38:.28)||Math.min(x,y)/Math.max(x,y)<.46)continue;
        if(leg?(a.y<.39||a.y>.74||b.y<a.y*.26||b.y<.14||b.y>a.y-.08||b.y<p.y+.08||Math.abs(a.x)>.24)
            :(a.y<.54||a.y>.94||a.x*sign<.015||a.x*sign>.29||p.x*sign<=b.x*sign+.015||b.x*sign<=a.x*sign+.01))continue;
        const cost=Math.abs(x-y)+.1*(v-1)+(direct.size&&!direct.has(end)?.04:0)+
          (leg?Math.abs(a.y-.53)+Math.abs(b.y-.29)+Math.abs(p.y-.05)+Math.abs(a.x-p.x)*.5:
            Math.abs(a.y-.79)+Math.abs(a.x*sign-.1)+Math.abs(x-.16)+Math.abs(y-.14));
        if(cost<score){score=cost;winner={start,mid,end};}
      }
    }
    return winner;
  }
  const limbs=[],moves={},partNames=[];
  function limb(side,leg){
    const g=named[side],label=side+(leg?'Foot':'Hand'),bend=side+(leg?'Knee':'Elbow');
    let start=leg?g.thigh:g.arm,mid=leg?g.shin:g.forearm,end=leg?g.foot:g.hand;
    let via='names';
    const chain=ik.find(c=>c.links.length===2&&c.effector===end)||
      ik.find(c=>c.links.length===2&&c.links[0].index===mid&&(end<0||!weighted[end]))||
      (leg&&ik.find(c=>c.links.length===2&&pos[c.effector].y<.21&&pos[c.effector].x*leftSign*(side==='left'?1:-1)>.005));
    if(chain){start=chain.links[1].index;mid=chain.links[0].index;end=chain.effector;via='ik';}
    if(end<0||mid<0||start<0||!isUnder(bones,end,mid)||!isUnder(bones,mid,start)){
      const guess=fallback(side,leg);
      if(!guess)return;
      ({start,mid,end}=guess);via='geometry';
    }
    if(start===mid||end===mid||pos[start].distanceTo(pos[mid])<.005||pos[mid].distanceTo(pos[end])<.005||
       !isUnder(bones,end,mid)||!isUnder(bones,mid,start))return;
    const ext=leg?(g.toe>=0?g.toe:ik.find(c=>c.links[0]?.index===end)?.effector??-1):-1;
    const item={label,bend,side,leg,start,mid,end,ext,chain:chain?.effector===end?chain:null,via};
    limbs.push(item);moves[label]=end;moves[bend]=mid;partNames.push(label,bend);
  }
  for(const side of sides){limb(side,true);limb(side,false);}
  if(!limbs.length||limbs.every(l=>l.via==='geometry')&&limbs.length<2)return null;
  if(named.hips===-1&&limbs.length>=2){
    const legs=limbs.filter(l=>l.leg);
    if(legs.length===2){
      for(let i=bones[legs[0].start].parent;i>=0;i=bones[i].parent)if(isUnder(bones,legs[1].start,i)){
        if(pos[i].y>.25&&pos[i].y<.72)named.hips=i;
        break;
      }
    }
  }
  const guessed=[];
  const arms=limbs.filter(l=>!l.leg);
  if(arms.length===2){
    const [a,b]=arms.map(l=>l.start);
    let fork=bones[a].parent;
    while(fork>=0&&!isUnder(bones,b,fork))fork=bones[fork].parent;
    const shoulderY=(pos[a].y+pos[b].y)*.5;
    const neckBase=named.chest>=0?named.chest:fork;
    if(fork>=0&&usable[fork]&&pos[fork].y>.52&&pos[fork].y<.89&&fork!==named.hips){
      if(named.chest<0){named.chest=fork;guessed.push('chest');}
      if(named.head<0&&neckBase>=0){
        const candidates=[];
        const mid=pos[a].clone().lerp(pos[b],.5);
        for(const [i,p] of pos.entries()){
          if(!usable[i]||i===neckBase||skip.test(labels[i])||!isUnder(bones,i,neckBase)||
             isUnder(bones,i,a)||isUnder(bones,i,b)||p.y<Math.max(.81,shoulderY+.035)||p.y>1.02||
             Math.abs(p.x-mid.x)>.052||Math.abs(p.z-mid.z)>.115)continue;
          const score=Math.abs(p.y-.894)+Math.abs(p.x-mid.x)*2+Math.abs(p.z-mid.z)*.5-
            (direct.has(i)?.04:0)-Math.min(.03,weighted[i]*.001);
          candidates.push({i,score});
        }
        candidates.sort((a,b)=>a.score-b.score);
        const best=candidates[0];
        if(best&&(!candidates[1]||candidates[1].score-best.score>.006)){
          named.head=best.i;guessed.push('head');
        }
      }
      if(named.head>=0&&named.neck<0){
        const j=bones[named.head].parent;
        if(j>=0&&j!==neckBase&&usable[j]&&pos[j].y>shoulderY-.009&&pos[j].y<pos[named.head].y-.012){
          named.neck=j;guessed.push('neck');
        }
      }
    }
  }
  for(const m of ['hips','head'])if(named[m]>=0){moves[m]=named[m];partNames.push(m);}
  return {height,pivot,named,limbs,leftSign,angle,guessed,moves,partNames};
}

export function skinBounds(m,hidden=[]){
  const visible=new Uint8Array(m.positions.length/3),min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  for(const [idx,a] of m.materials.entries()){
    if(a.diffuse[3]<=0||hidden.includes(idx))continue;
    for(let i=a.start;i<a.start+a.count;i++){
      const j=m.indices[i];if(visible[j])continue;
      visible[j]=1;
      for(let k=0;k<3;k++){
        const x=m.positions[j*3+k];min[k]=Math.min(min[k],x);max[k]=Math.max(max[k],x);
      }
    }
  }
  m.visibleVertices=visible;
  return {height:max[1]-min[1],pivot:[(min[0]+max[0])/2,min[1],(min[2]+max[2])/2]};
}
