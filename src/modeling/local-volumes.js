import * as THREE from 'three';
import { VOLUME_LIMIT } from '../core/surface-response.js';

// Local media are integrated to the nearest opaque surface in camera space.
// The same spot/sun shadow maps used for the walls attenuate in-scattering.
function noiseTexture(){
  const n=48,data=new Uint8Array(n*n*n*4);
  let seed=7121;
  for(let i=0;i<data.length;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;data[i]=seed>>>24;}
  const t=new THREE.Data3DTexture(data,n,n,n);
  t.minFilter=t.magFilter=THREE.LinearFilter;
  t.wrapS=t.wrapT=t.wrapR=THREE.RepeatWrapping;t.needsUpdate=true;
  return t;
}
const shader=`
  #include <packing>
  uniform highp sampler3D uTurbulence;
  uniform sampler2D uSpotDepth,uKeyDepth,uDepth;
  uniform mat4 uViewToScene,uInverse,uSpotClip,uKeyClip;
  uniform vec4 uBeam,uSource,uKey;
  uniform vec3 uLamp,uSkyFill,uBeamAxis;
  uniform float uSoft,uClock;
  uniform mat4 uVolumes[${VOLUME_LIMIT}];
  uniform vec4 uParams[${VOLUME_LIMIT}],uMedia[${VOLUME_LIMIT}],uFogColor[${VOLUME_LIMIT}];
  uniform int uCount,uSteps;
  varying vec2 v;
  float henyey(float mu,float g){
    float q=1.+g*g-2.*g*mu;
    return (1.-g*g)/max(.006,q*sqrt(q));
  }
  float visibilityAt(sampler2D image,mat4 light,vec3 p){
    vec4 h=light*vec4(p,1.);
    vec3 uv=h.xyz/max(.00001,h.w);
    if(any(lessThan(uv,vec3(0.)))||any(greaterThan(uv,vec3(1.))))return 1.;
    float d=unpackRGBAToDepth(texture2D(image,uv.xy));
    return smoothstep(-.0008,.0001,d-uv.z);
  }
  vec3 illumination(vec3 p,vec3 direction,float anisotropy){
    vec3 total=uSkyFill;
    if(uKey.w>0.){
      float shadow=visibilityAt(uKeyDepth,uKeyClip,p);
      total+=vec3(.98,.98,1.)*shadow*uKey.w*henyey(dot(direction,uKey.xyz),anisotropy)*.105;
    }
    if(uBeam.w>0.){
      vec3 offset=uBeam.xyz-p;
      float dd=max(.02,dot(offset,offset));
      vec3 toward=offset*inversesqrt(dd);
      float gate=smoothstep(uSource.x,uSource.y,dot(toward,uBeamAxis));
      if(gate>.001){
        float shade=visibilityAt(uSpotDepth,uSpotClip,p);
        float cone=gate*uBeam.w*pow(clamp(1.-dd*dd*uSoft,0.,1.),2.)/dd;
        total+=uLamp*cone*(.016+.064*shade)*henyey(dot(direction,toward),anisotropy);
      }
    }
    return total;
  }
  vec4 noise3(vec3 p){return texture(uTurbulence,(p+.5)/48.);}
  float cloud(vec3 p,vec3 local,vec4 prm,vec4 media){
    float shell=1.-dot(local,local);
    if(shell<.0)return 0.;
    float phase=uClock*media.x;
    vec3 at=(p-vec3(phase,phase*.24,0.))*prm.y+vec3(media.w);
    vec3 vortex=noise3(at*.81+phase*.23).rgb-.5;
    at+=vortex*prm.w*1.45;
    vec4 n=noise3(at);
    float m=.54*n.r+.28*noise3(2.12*at+n.rgb*.83).g+
        .13*noise3(4.32*at+vortex*1.3).b+.05*noise3(9.12*at).a;
    float clump=m+.087*shell+.46*(prm.z-.5);
    return prm.x*smoothstep(.024,.76,shell)*smoothstep(.433,.691,clump);
  }
  void main(){
    vec4 q=uInverse*vec4(v*2.-1.,texture2D(uDepth,v).x*2.-1.,1.);
    vec3 end=q.xyz/q.w;
    float surface=length(end);
    vec3 direction=normalize(mat3(uViewToScene)*end);
    vec3 eye=uViewToScene[3].xyz;
    // Interleave quadrature origins to avoid regular slices at grazing angles.
    float jitter=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
    vec3 L=vec3(0.);
    float T=1.;
    for(int i=0;i<${VOLUME_LIMIT};i++){
      if(i>=uCount||T<.007)break;
      mat4 worldToVolume=uVolumes[i];
      vec3 ro=(worldToVolume*vec4(eye,1.)).xyz;
      vec3 rd=mat3(worldToVolume)*direction;
      vec3 rcp=1./mix(rd,vec3(1.e-6),lessThan(abs(rd),vec3(.000001)));
      vec3 a=(-1.-ro)*rcp,b=(1.-ro)*rcp;
      vec3 lo=min(a,b),hi=max(a,b);
      float first=max(0.,max(max(lo.x,lo.y),lo.z));
      float last=min(surface,min(min(hi.x,hi.y),hi.z));
      if(first>=last)continue;
      vec4 prm=uParams[i],media=uMedia[i];
      float stepT=(last-first)/float(uSteps);
      float t=first+jitter*stepT;
      for(int j=0;j<48;j++){
        if(j>=uSteps||T<.007)break;
        vec3 p=eye+direction*t;
        vec3 local=ro+rd*t;
        float rho=cloud(p,local,prm,media);
        if(rho>.0005){
          float ratio=exp(-stepT*rho);
          vec3 irradiance=illumination(p,direction,media.y);
          float inside=exp(-.14*rho*max(0.,1.-dot(local,local)));
          L+=T*(1.-ratio)*irradiance*inside*uFogColor[i].rgb*media.z;
          T*=ratio;
        }
        t+=stepT;
      }
    }
    gl_FragColor=vec4(L,1.-T);
  }`;

export function createLocalVolumes(){
  const buffer=new THREE.WebGLRenderTarget(2,2,{type:THREE.HalfFloatType,depthBuffer:false});
  const quadScene=new THREE.Scene(),ortho=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  const vec=()=>({value:new THREE.Vector3()}),four=()=>({value:new THREE.Vector4()});
  const mat=()=>({value:new THREE.Matrix4()});
  const vectors=()=>({value:Array.from({length:VOLUME_LIMIT},()=>new THREE.Vector4())});
  const U={uTurbulence:{value:noiseTexture()},uSpotDepth:{value:null},uKeyDepth:{value:null},uDepth:{value:null},
    uViewToScene:mat(),uInverse:mat(),uSpotClip:mat(),uKeyClip:mat(),
    uBeam:four(),uKey:four(),uSource:four(),uBeamAxis:vec(),uSkyFill:vec(),uLamp:vec(),
    uSoft:{value:0},uClock:{value:0},uCount:{value:0},uSteps:{value:0},
    uVolumes:{value:Array.from({length:VOLUME_LIMIT},()=>new THREE.Matrix4())},uParams:vectors(),uMedia:vectors(),uFogColor:vectors()};
  const quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
    uniforms:U,depthTest:false,depthWrite:false,
    vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}',fragmentShader:shader
  }));
  quadScene.add(quad);
  const pos=new THREE.Vector3(),size=pos.clone(),euler=new THREE.Euler(),quat=new THREE.Quaternion(),color=new THREE.Color();
  function render(renderer,model,depth,camera,key,spot,time,width,height,output){
    buffer.setSize(Math.ceil(width*.55),Math.ceil(height*.55));
    const list=model.volumes.filter(e=>e.enabled&&e.density>0).sort((a,b)=>
      pos.fromArray(a.position).distanceToSquared(camera.position)-pos.fromArray(b.position).distanceToSquared(camera.position));
    U.uCount.value=list.length;U.uClock.value=time;U.uSteps.value=output?40:18;
    for(const [i,o] of list.entries()){
      euler.set(...o.rotation.map(THREE.MathUtils.degToRad));
      U.uVolumes.value[i].compose(pos.fromArray(o.position),quat.setFromEuler(euler),size.fromArray(o.extent).multiplyScalar(.5)).invert();
      U.uParams.value[i].set(o.density,o.billow,o.cover,o.turbulence);
      U.uMedia.value[i].set(o.speed,o.phase,o.scatter,o.seed%47);
      U.uFogColor.value[i].set(...color.set(o.color).toArray(),1);
    }
    U.uDepth.value=depth;
    U.uViewToScene.value.copy(camera.matrixWorld);U.uInverse.value.copy(camera.projectionMatrixInverse);
    U.uSkyFill.value.setScalar(.076+.38*model.fillPower);
    U.uKey.value.set(...pos.subVectors(key.position,key.target.position).normalize().toArray(),key.shadow.map?key.intensity:0);
    U.uKeyClip.value.copy(key.shadow.matrix);
    U.uKeyDepth.value=key.shadow.map?.texture;
    U.uBeam.value.set(0,0,0,0);
    if(spot?.shadow.map){
      U.uSpotClip.value.copy(spot.shadow.matrix);
      U.uSpotDepth.value=spot.shadow.map.texture;
      U.uBeam.value.set(...spot.position.toArray(),spot.intensity);
      U.uBeamAxis.value.subVectors(spot.position,spot.target.position).normalize();
      U.uLamp.value.set(...spot.color.toArray());
      U.uSource.value.set(Math.cos(spot.angle),Math.cos(spot.angle*(1-spot.penumbra))+.00001,0,0);
      U.uSoft.value=spot.distance>0?spot.distance**-4:0;
    }
    renderer.setRenderTarget(buffer);
    try{renderer.render(quadScene,ortho);}finally{renderer.setRenderTarget(null);}
    return buffer.texture;
  }
  function dispose(){quad.geometry.dispose();quad.material.dispose();U.uTurbulence.value.dispose();buffer.dispose();}
  return {render,dispose};
}
