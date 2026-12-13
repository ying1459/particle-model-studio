// Each object contributes via its own glow uniforms. The shared post filter
// covers all visible sources, not whichever object currently has the gizmo.
const clamp=(v,min,max)=>Math.min(max,Math.max(min,v));
const shape=n=>1-Math.exp(-Math.pow(Math.max(Number(n)||0,0),1.08)*.68);

export function bloomProfile(o,overrides={}) {
  if(o.effectMode==='image'){
    if(!(o.imageSplatGlow>0&&o.imageSplatOpacity>0))return null;
    const n=shape(o.imageSplatGlow);
    return {
      radius:clamp(1+n*24+(o.imageSplatScatter||0)*.45,.8,38),
      strength:clamp(.26+n*1.38,.26,1.9),alpha:clamp(.005+n*.18,.005,.2)
    };
  }
  if(!((o.modelVisibility??1)>.001))return null;
  if(o.effectMode==='emission'){
    if(!o.emissionEnabled||!(o.emissionGlow>0&&o.emissionOpacity>0)||
      !(o.emissionIntensity>0||o.breakAmount*o.breakProgress>0))return null;
    const n=shape(o.emissionGlow);
    return {
      radius:clamp(1.1+n*30+(o.emissionDistance||0)*.55,.85,48),
      strength:clamp(.24+n*1.28,.24,1.65),alpha:clamp(.004+n*.16,.004,.18)
    };
  }
  const exposure=Number(overrides.glowExposure??o.glowExposure);
  const radius=Number(overrides.glowRadius??o.glowRadius);
  if(!((overrides.particleizeProgress??o.particleizeProgress)>.02&&exposure>0&&radius>0))return null;
  const n=shape(exposure);
  return {
    radius:clamp(.55+Math.pow(radius,.82)*.34,.35,84),
    strength:clamp(.18+n*1.5,.18,1.85),alpha:clamp(.006+n*.2,.006,.22)
  };
}

export function sceneBloom(active,records,activeId,overrides) {
  const hidden=active?.effectMode!=='image'&&records.some(r=>r.id===activeId&&r.hidden);
  const primary=active&&!hidden?bloomProfile(active,overrides):null;
  const sources=new Set();
  const result={active:!!primary,sources,radius:0,strength:0,alpha:0};
  function include(profile){
    result.radius=Math.max(result.radius,profile.radius);
    result.strength=Math.max(result.strength,profile.strength);
    result.alpha=Math.max(result.alpha,profile.alpha);
  }
  if(primary)include(primary);
  for(const record of records){
    if(record.id===activeId||record.hidden||!record.snapshotRoot?.visible)continue;
    const profile=bloomProfile(record.options);
    if(!profile)continue;
    sources.add(record.id);include(profile);
  }
  return result.strength>0?result:null;
}

// The stored point material is already the same shader as the active source.
// Switch pass flags in place, with no duplicate geometry or per-frame clones.
// A visible non-emissive solid still participates in the depth mask.
export function prepareSnapshotBloom(records,sources,materials) {
  const undo=[];
  const set=(object,key,value)=>{
    const old=object[key];
    if(value===old)return;
    undo.push([object,key,old]);object[key]=value;
  };
  for(const record of records){
    if(!record.snapshotRoot?.visible)continue;
    record.snapshotRoot.traverse(node=>{
      if(!node.visible)return;
      if(node.isMesh){
        for(const mat of [].concat(node.material||[]))set(mat,'colorWrite',false);
        return;
      }
      if(!node.isPoints)return;
      const m=node.material;
      if(node.userData.sharedDissolveGeometry||!sources.has(record.id)||!m?.uniforms?.uGlowPass){
        set(node,'visible',false);return;
      }
      const glow=m.uniforms.uEmissionEnabled?materials.emission:materials.particles;
      set(m.uniforms.uGlowPass,'value',1);
      for(const key of ['blending','depthWrite','depthTest','transparent'])set(m,key,glow[key]);
    });
  }
  return ()=>{
    for(let i=undo.length-1;i>=0;i--){
      const [object,key,value]=undo[i];object[key]=value;
    }
  };
}
