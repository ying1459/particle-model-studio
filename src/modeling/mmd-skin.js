// Spherical deform (SDEF). Blend rotations on the unit sphere and move
// about the PMX vertex's authored pivot instead of collapsing the elbow.
// Skins use detached bind space: world/shot scale is applied AFTER skinning.
import * as T from 'three';
import {rigidExpressionStream} from './skin-support.js';
import {solvedPalette} from './skin-palette.js';

const header=`
attribute vec4 pmsPivot;
attribute vec3 pmsLeft;
attribute vec3 pmsRight;
uniform highp sampler2D pmsRotations;
vec4 readRotation(float i) {
  int k=int(i);
  return texelFetch(pmsRotations,ivec2(k%64,k/64),0);
}
vec3 spinVertex(vec4 q,vec3 v) {
  return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v);
}
vec4 jointRotation() {
  vec4 a=readRotation(skinIndex.x),b=readRotation(skinIndex.y);
  float d=dot(a,b);
  if(d<0.) { b=-b;d=-d; }
  if(d>.9995)return normalize(mix(b,a,skinWeight.x));
  float t=acos(clamp(d,0.,1.));
  return (a*sin(t*skinWeight.x)+b*sin(t*skinWeight.y))/sin(t);
}
`;
// PMX 2.1 dual-quaternion blending. Align to a contributing bone, not
// necessarily joint 0 (padded zero weights occur in real assets).
const dualHeader=`
vec4 pmsProduct(vec4 a,vec4 b){
  return vec4(a.w*b.xyz+b.w*a.xyz+cross(a.xyz,b.xyz),a.w*b.w-dot(a.xyz,b.xyz));
}
void pmsBlend(inout vec4 realPart,inout vec4 dualPart,vec4 reference,vec4 q,vec3 t,float w){
  q*=dot(q,reference)<0.?-w:w;
  realPart+=q;
  dualPart+=pmsProduct(vec4(t,0.),q);
}
void pmsDual(out vec4 q,out vec3 translation,mat4 a,mat4 b,mat4 c,mat4 d){
  vec4 x=readRotation(skinIndex.x),y=readRotation(skinIndex.y),z=readRotation(skinIndex.z),w=readRotation(skinIndex.w);
  float high=max(max(skinWeight.x,skinWeight.y),max(skinWeight.z,skinWeight.w));
  vec4 ref=skinWeight.x==high?x:skinWeight.y==high?y:skinWeight.z==high?z:w;
  vec4 dual=vec4(0.);q=vec4(0.);
  pmsBlend(q,dual,ref,x,a[3].xyz,skinWeight.x);
  pmsBlend(q,dual,ref,y,b[3].xyz,skinWeight.y);
  pmsBlend(q,dual,ref,z,c[3].xyz,skinWeight.z);
  pmsBlend(q,dual,ref,w,d[3].xyz,skinWeight.w);
  float inv=inversesqrt(max(dot(q,q),1e-12));
  q*=inv;
  translation=pmsProduct(dual*inv,vec4(-q.xyz,q.w)).xyz;
}
`;
function patch(material,texture,dual){
  const original=material.onBeforeCompile;
  material.customProgramCacheKey=()=>dual?'pms-qdef-1':'pms-sdef-1';
  material.onBeforeCompile=function(shader,renderer){
    original.call(this,shader,renderer);
    shader.uniforms.pmsRotations={value:texture};
    shader.vertexShader=shader.vertexShader
      .replace('#include <skinning_pars_vertex>','#include <skinning_pars_vertex>\n'+header+(dual?dualHeader:''))
      .replace('#include <skinbase_vertex>',`#include <skinbase_vertex>
        vec4 pmsQ=vec4(0.,0.,0.,1.);
        ${dual?'vec3 pmsShift=vec3(0.);if(pmsPivot.w>1.5)pmsDual(pmsQ,pmsShift,boneMatX,boneMatY,boneMatZ,boneMatW);else':''}
        if(pmsPivot.w>.5)pmsQ=jointRotation();`)
      .replace('#include <skinnormal_vertex>',`if(pmsPivot.w>.5) {
          objectNormal=spinVertex(pmsQ,objectNormal);
        }else{
          #include <skinnormal_vertex>
        }`)
      .replace('#include <skinning_vertex>',`${dual?'if(pmsPivot.w>1.5){transformed=spinVertex(pmsQ,transformed)+pmsShift;}else ':''}if(pmsPivot.w>.5){
          transformed=spinVertex(pmsQ,transformed-pmsPivot.xyz)
            +(boneMatX*vec4(pmsLeft,1.)).xyz*skinWeight.x
            +(boneMatY*vec4(pmsRight,1.)).xyz*skinWeight.y;
        }else{
          #include <skinning_vertex>
        }`);
  };
}
export function skinSetup(mesh,model,pose){
  const bones=model.bones.map(b=>{const bone=new T.Bone();bone.name=b.name;return bone;});
  for(const id of model.order){
    const parent=model.bones[id].parent;
    if(parent>=0)bones[parent].add(bones[id]);
  }
  const inverse=model.bones.map(({position:[x,y,z]})=>new T.Matrix4().makeTranslation(-x,-y,-z));
  const skeleton=new T.Skeleton(bones,inverse);
  mesh.bindMode=T.DetachedBindMode;
  mesh.bind(skeleton,new T.Matrix4());
  const scale=new T.Vector3(1,1,1);
  // Detached PMX bones use an identity bind transform. Assemble the
  // deformation palette once per pose; the cage can sample thousands
  // of vertices without building three temporary matrices per vertex.
  // Keep Number precision until the final stream upload.
  const palette=bones.map(()=>new T.Matrix4());
  const {sdef,joints,weights}=model;
  function linear(i,point){
    const x=point.x,y=point.y,z=point.z;
    let u=0,v=0,w=0;
    for(let j=i*4;j<i*4+4;j++){
      const factor=weights[j];if(!factor)continue;
      const m=palette[joints[j]].elements;
      u+=(m[0]*x+m[4]*y+m[8]*z+m[12])*factor;
      v+=(m[1]*x+m[5]*y+m[9]*z+m[13])*factor;
      w+=(m[2]*x+m[6]*y+m[10]*z+m[14])*factor;
    }
    return point.set(u,v,w);
  }
  mesh.applyBoneTransform=linear;
  let texture,rotations;
  if(sdef){
    const rows=Math.ceil(bones.length/64);
    rotations=new Float32Array(rows*256);
    texture=new T.DataTexture(rotations,64,rows,T.RGBAFormat,T.FloatType);
    mesh.customDepthMaterial=new T.MeshDepthMaterial({depthPacking:T.RGBADepthPacking});
    mesh.customDistanceMaterial=new T.MeshDistanceMaterial();
    for(const mat of [...mesh.material,mesh.customDepthMaterial,mesh.customDistanceMaterial])patch(mat,texture,!!model.skinTypes?.[4]);
    // CPU hit tests, bounds, static snapshots and particle transfers use
    // the same pivot formula as the colour and depth passes.
    const q=new T.Quaternion(),v=new T.Vector3();
    const t=new T.Quaternion(),real=new T.Quaternion(),dual=new T.Quaternion(),term=new T.Quaternion();
    function blend(i,point){
      const {weights,joints}=model,at=i*4;
      let high=at;
      for(let k=at+1;k<at+4;k++)if(weights[k]>weights[high])high=k;
      const ref=pose.orientation[joints[high]];
      real.set(0,0,0,0);dual.set(0,0,0,0);
      for(let k=at;k<at+4;k++){
        if(!weights[k])continue;
        const id=joints[k],rot=pose.orientation[id];
        const w=rot.dot(ref)<0?-weights[k]:weights[k];
        const p=palette[id].elements;
        term.multiplyQuaternions(t.set(p[12],p[13],p[14],0),rot);
        real.x+=rot.x*w;real.y+=rot.y*w;real.z+=rot.z*w;real.w+=rot.w*w;
        dual.x+=term.x*w;dual.y+=term.y*w;dual.z+=term.z*w;dual.w+=term.w*w;
      }
      const inv=1/Math.max(real.length(),1e-6);
      real.normalize();
      point.applyQuaternion(real);
      dual.multiply(real.conjugate());
      return point.addScaledVector(v.set(dual.x,dual.y,dual.z),inv);
    }
    mesh.applyBoneTransform=function(i,point){
      if(!sdef.center[i*4+3])return linear(i,point);
      if(sdef.center[i*4+3]===2)return blend(i,point);
      const a=model.joints[i*4],b=model.joints[i*4+1],w=model.weights[i*4];
      q.copy(pose.orientation[a]).slerp(pose.orientation[b],1-w);
      point.sub(v.fromArray(sdef.center,i*4)).applyQuaternion(q);
      v.fromArray(sdef.left,i*3).applyMatrix4(palette[a]);
      point.addScaledVector(v,w);
      v.fromArray(sdef.right,i*3).applyMatrix4(palette[b]);
      return point.addScaledVector(v,1-w);
    };
  }
  return {
    update(){
      for(let i=0;i<bones.length;i++){
        const bone=bones[i];
        bone.position.copy(pose.local[i]);
        bone.quaternion.copy(pose.rotation[i]);
        bone.updateMatrix();
        bone.matrixWorld.compose(pose.position[i],pose.orientation[i],scale);
        bone.matrixWorldNeedsUpdate=false;
        palette[i].multiplyMatrices(bone.matrixWorld,inverse[i]);
        if(rotations)pose.orientation[i].toArray(rotations,i*4);
      }
      solvedPalette(skeleton,palette);
      if(texture)texture.needsUpdate=true;
    },
    dispose(){
      texture?.dispose();mesh.customDepthMaterial?.dispose();mesh.customDistanceMaterial?.dispose();
    }
  };
}

// Only stream pages touched by an active expression. This avoids expanding
// all PMX face shapes to V * morphCount texture layers for every character.
export function faceStream(model,attr,ids){
  // Positions stay attached to their real skin; only culling bounds are shared.
  if(!ids.length)return null;
  const prev=new Float32Array(ids.length);
  const chunk=512;
  const pages=new Uint8Array(Math.ceil(model.positions.length/(chunk*3)));
  const ranges=[];
  for(const id of ids)for(const i of model.morphs[id].ids)pages[Math.floor(i/chunk)]=1;
  for(let i=0;i<pages.length;i++){
    if(!pages[i])continue;
    const first=i;
    while(pages[i+1])i++;
    const start=first*chunk*3,end=Math.min((i+1)*chunk*3,attr.array.length);
    ranges.push({start,base:model.positions.subarray(start,end)});
  }
  attr.setUsage(T.StreamDrawUsage);
  const updateRadius=rigidExpressionStream(attr,model.positions,ranges);
  return weights=>{
    let changed=false;
    for(let i=0;i<ids.length;i++){
      const value=weights[ids[i]];
      if(prev[i]!==value){prev[i]=value;changed=true;}
    }
    if(!changed)return;
    attr.clearUpdateRanges();
    for(const {start,base} of ranges){
      attr.array.set(base,start);
      attr.addUpdateRange(start,base.length);
    }
    for(let i=0;i<ids.length;i++){
      const w=prev[i];if(!w)continue;
      const {ids:indices,values}=model.morphs[ids[i]];
      for(let j=0;j<indices.length;j++){
        const k=indices[j]*3,t=j*3;
        attr.array[k]+=w*values[t];attr.array[k+1]+=w*values[t+1];attr.array[k+2]+=w*values[t+2];
      }
    }
    attr.needsUpdate=true;
    updateRadius();
  };
}
