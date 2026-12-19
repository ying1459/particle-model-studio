// Only sampled semantic rotations, limb directions and normalized root
// displacements go into a transferred motion. No source skin or file path.
export const ends=['leftFoot','rightFoot','leftHand','rightHand'];
export const fingers=['thumb','index','middle','ring','pinky'];
export const fingerLabels=['left','right'].flatMap(side=>fingers.flatMap(f=>[1,2,3].map(n=>side+'-'+f+n)));
export const boneRoles=['pelvis','chest','neck','head','leftShoulder','rightShoulder',
  ...ends.flatMap(name=>[name+'Base',name+'Mid',name]),...fingerLabels];
export const directionOffset=3+4*boneRoles.length;
export const stride=directionOffset+6*ends.length+2;
export function normalizeTake(take){
  if(!take)return;
  const {version,frames,fps,data,id,present}=take;
  if(version!==1||typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(id)||
    !Number.isInteger(fps)||fps<1||fps>60||!Number.isInteger(frames)||frames<1||frames>120*fps||
    typeof present!=='string'||present.length!==boneRoles.length||/[^01]/.test(present)||
    typeof data!=='string'||data.length!==4*Math.ceil(frames*stride*4/3)||!/^[A-Za-z\d+/]+={0,2}$/.test(data))
    throw Error('骨骼映射片段格式或时长不正确。');
  const {sourceBones,palms,holds}=take;
  if(sourceBones&&(!Array.isArray(sourceBones)||sourceBones.length!==boneRoles.length||
     !sourceBones.every(s=>typeof s==='string'&&s.length<=128)))throw Error('源骨骼名称列表无效。');
  if(palms&&(!Array.isArray(palms)||palms.length!==2||!palms.every(q=>q===null||
     Array.isArray(q)&&q.length===4&&q.every(Number.isFinite)&&Math.abs(Math.hypot(...q)-1)<.001)))
    throw Error('掌心校准数据无效。');
  if(holds){
    const end=[-1,-1];
    if(!Array.isArray(holds)||holds.length>frames||!holds.every(k=>{
      if(!Array.isArray(k)||k.length!==3||!k.every(Number.isInteger))return false;
      const [side,a,b]=k;
      if((side!==0&&side!==1)||a<=end[side]||b<=a||b>=frames)return false;
      end[side]=b;return true;
    }))throw Error('落脚时间范围无效。');
  }
  return {version,frames,fps,id,present,name:String(take.name||'导入动作').slice(0,100),data,
    ...(sourceBones&&{sourceBones:sourceBones.slice()}),...(palms&&{palms:palms.map(v=>v?.slice()||null)}),
    ...(holds&&{holds:holds.map(a=>a.slice())}),...(typeof take.inPlace==='boolean'&&{inPlace:take.inPlace}),
    ...(take.off&&{off:true})};
}

const cn={pelvis:'骨盆',chest:'胸部',head:'头',neck:'颈',Shoulder:'肩',HandBase:'上臂',HandMid:'前臂',
  Hand:'手腕',FootBase:'大腿',FootMid:'膝',Foot:'脚踝',thumb:'拇指',index:'食指',middle:'中指',ring:'无名指',pinky:'小指'};
export function roleLabel(role){
  if(Object.hasOwn(cn,role))return cn[role];
  const [,side,key,n]=/^(left|right)-?([A-Za-z]+)([1-3]?)$/.exec(role)||[];
  return key&&Object.hasOwn(cn,key)?(side==='left'?'左':'右')+cn[key]+n:role;
}
export const inPlaceOf=o=>o.take&&!o.take.off?o.take.inPlace??o.inPlace:o.inPlace;
