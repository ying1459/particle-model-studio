import * as THREE from 'three';
import { VOLUME_LIMIT } from '../core/surface-response.js';

// One definition for sight rays and sun rays. The volume itself, the
// shadow across a surface, and its reflection travel at the same speed.
function noiseTexture(){
  const n=48,data=new Uint8Array(n*n*n*4);
  let seed=7121;
  for(let i=0;i<data.length;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;data[i]=seed>>>24;}
  const t=new THREE.Data3DTexture(data,n,n,n);
  t.minFilter=t.magFilter=THREE.LinearFilter;
  t.wrapS=t.wrapT=t.wrapR=THREE.RepeatWrapping;t.needsUpdate=true;
  return t;
}
export const volumeDensity=`
  uniform highp sampler3D uTurbulence;
  uniform float uClock;
  uniform mat4 uVolumes[${VOLUME_LIMIT}];
  uniform vec4 uParams[${VOLUME_LIMIT}],uMedia[${VOLUME_LIMIT}],uFogColor[${VOLUME_LIMIT}];
  uniform int uCount;
  vec4 noise3(vec3 p){return textureLod(uTurbulence,(p+.5)/48.,0.);}
  float cloud(vec3 p,vec3 local,vec4 prm,vec4 media,float detail){
    float shell=1.-dot(local,local);
    if(shell<.0)return 0.;
    float phase=uClock*media.x;
    vec3 at=(p-vec3(phase,phase*.24,0.))*prm.y+vec3(media.w);
    vec3 vortex=noise3(at*.81+phase*.23).rgb-.5;
    at+=vortex*prm.w*1.45;
    vec4 n=noise3(at);
    float m=.54*n.r+.28*noise3(2.12*at+n.rgb*.83).g+
        .13*noise3(4.32*at+vortex*1.3).b+.05*noise3(9.12*at).a;
    if(detail>.001){
      // A slower horizontal carrier with faster vertical detail. Shearing
      // world-space density, instead of a screen-space offset, preserves
      // parallax around a ridge and keeps the veil behind nearby solids.
      vec3 q=at*vec3(.84,2.4,.64)+vortex*1.36;
      vec3 w=noise3(q*1.19+vortex+.17*phase).rgb;
      q.y+=w.x*.74+.49*at.x;
      float grain=dot(w,vec3(.27,.19,.04))+.27*noise3(q*2.36+w).r+
        .16*noise3(q*5.34-w*2.2).g+.07*noise3(q*11.73).a;
      float lace=(m-.5)*1.17+(grain-.5)*1.13;
      m=mix(m,.455+lace,detail);
      shell+=detail*(.8*(w.y-.5)+.78*(grain-.5));
    }
    float clump=m+.087*shell+.46*(prm.z-.5);
    return prm.x*smoothstep(.024,.76,shell)*smoothstep(.433,.691,clump);
  }
`;

export function createDensity(){
  const vectors=()=>({value:Array.from({length:VOLUME_LIMIT},()=>new THREE.Vector4())});
  const U={uTurbulence:{value:noiseTexture()},uClock:{value:0},uCount:{value:0},
    uVolumes:{value:Array.from({length:VOLUME_LIMIT},()=>new THREE.Matrix4())},uParams:vectors(),uMedia:vectors(),uFogColor:vectors()};
  const pos=new THREE.Vector3(),size=pos.clone(),euler=new THREE.Euler(),quat=new THREE.Quaternion(),color=new THREE.Color();
  function update(model,time,camera){
    const list=(model.volumes||[]).filter(e=>e.enabled&&e.density>0);
    if(camera)list.sort((a,b)=>
      pos.fromArray(a.position).distanceToSquared(camera.position)-pos.fromArray(b.position).distanceToSquared(camera.position));
    U.uCount.value=list.length;U.uClock.value=time;
    for(const [i,o] of list.entries()){
      euler.set(...o.rotation.map(THREE.MathUtils.degToRad));
      U.uVolumes.value[i].compose(pos.fromArray(o.position),quat.setFromEuler(euler),size.fromArray(o.extent).multiplyScalar(.5)).invert();
      U.uParams.value[i].set(o.density,o.billow,o.cover,o.turbulence);
      U.uMedia.value[i].set(o.speed,o.phase,o.scatter,o.seed%47);
      U.uFogColor.value[i].set(...color.set(o.color).toArray(),o.wisps||0);
    }
  }
  return {uniforms:U,update,dispose(){U.uTurbulence.value.dispose();}};
}
