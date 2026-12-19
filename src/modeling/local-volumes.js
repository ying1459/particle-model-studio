import * as THREE from 'three';
import { solarAir } from './day-atmosphere.js';
import { updateShade } from './weather-shade.js';
import { airUniforms,updateAir } from './height-atmosphere.js';
import { VOLUME_LIMIT } from '../core/surface-response.js';

import { createDensity, volumeDensity } from './volume-density.js';

// Local media are integrated to the nearest opaque surface in camera space.
// The same spot/sun shadow maps used for the walls attenuate in-scattering.
const media=volumeDensity+`
  #include <packing>
  uniform sampler2D uSpotDepth,uKeyDepth,uDepth;
  uniform mat4 uViewToScene,uInverse,uSpotClip,uKeyClip;
  uniform vec4 uBeam,uSource,uKey;
  uniform vec3 uLamp,uSkyFill,uBeamAxis;
  uniform float uSoft;
  uniform int uSteps;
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
  vec3 spotRadiance(vec3 p,vec3 direction,float anisotropy);
  vec3 illumination(vec3 p,vec3 direction,float anisotropy){
    vec3 total=uSkyFill;
    if(uKey.w>0.){
      float shadow=visibilityAt(uKeyDepth,uKeyClip,p);
      total+=vec3(.98,.98,1.)*shadow*uKey.w*henyey(dot(direction,uKey.xyz),anisotropy)*.105;
    }
    return total+spotRadiance(p,direction,anisotropy);
  }
  vec3 spotRadiance(vec3 p,vec3 direction,float anisotropy){
    vec3 total=vec3(0.);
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
`;
const shader=media+`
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
        float rho=cloud(p,local,prm,media,uFogColor[i].w);
        if(rho>.0005){
          float ratio=exp(-stepT*rho);
          vec3 irradiance=illumination(p,direction,media.y);
          float inside=exp(-.14*rho*max(0.,1.-dot(local,local)));
          float detail=uFogColor[i].w;
          if(detail>.001){
            float shade=noise3((p+uKey.xyz*2.3)*prm.y+media.w).r;
            inside*=mix(1.,.69+.51*shade,detail);
          }
          L+=T*(1.-ratio)*irradiance*inside*uFogColor[i].rgb*media.z;
          T*=ratio;
        }
        t+=stepT;
      }
    }
    gl_FragColor=vec4(L,1.-T);
  }`;

export function createLocalVolumes(daylight){
  const daylightBuffer=new THREE.WebGLRenderTarget(2,2,{count:2,type:THREE.HalfFloatType,depthBuffer:false});
  const buffer=new THREE.WebGLRenderTarget(2,2,{type:THREE.HalfFloatType,depthBuffer:false});
  const quadScene=new THREE.Scene(),ortho=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  const vec=()=>({value:new THREE.Vector3()}),four=()=>({value:new THREE.Vector4()});
  const mat=()=>({value:new THREE.Matrix4()});
  const density=createDensity();
  const U={...daylight?.uniforms,...airUniforms(),uFar:{value:1},uWeatherShade:four(),...density.uniforms,uSpotDepth:{value:null},uKeyDepth:{value:null},uDepth:{value:null},
    uViewToScene:mat(),uInverse:mat(),uSpotClip:mat(),uKeyClip:mat(),
    uBeam:four(),uKey:four(),uSource:four(),uBeamAxis:vec(),uSkyFill:vec(),uLamp:vec(),
    uWorkTiles:{value:null},uEdit:{value:false},uSoft:{value:0},uSteps:{value:0}};
  const quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
    uniforms:U,depthTest:false,depthWrite:false,
    vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}',fragmentShader:shader
  }));
  const classic=quad.material;
  const sunlit=new THREE.ShaderMaterial({uniforms:U,depthTest:false,depthWrite:false,
    vertexShader:classic.vertexShader,fragmentShader:media+solarAir});
  quadScene.add(quad);
  const pos=new THREE.Vector3();
  function render(renderer,model,depth,camera,key,spot,time,width,height,output,live=false,tiles=null,work=null){
    const solar=!!model.daylight&&U.uSkyField?.value.w>0;
    const dst=solar?daylightBuffer:buffer;
    const scale=solar?(output?(width>2500?.74:.84):live?.42:.55):.55;
    dst.setSize(Math.ceil(width*scale),Math.ceil(height*scale));
    quad.material=solar?sunlit:classic;
    density.update(model,time,solar?null:camera);
    U.uSteps.value=output?40:18;
    if(solar){
      updateAir(U,camera,model,time);
      updateShade(U.uWeatherShade,model,true,time);
      U.uFar.value=camera.far;
      U.uSteps.value=output?31:live?12:17;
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
    renderer.setRenderTarget(dst);
    // In the physical path the cloud and sky illumination fields are
    // fixed over an edit. Only the end of the camera ray can move.
    const auto=renderer.autoClear;
    U.uEdit.value=!!(solar&&tiles&&!spot);
    U.uWorkTiles.value=U.uEdit.value?tiles:null;
    if(U.uEdit.value)renderer.autoClear=false;
    try{
      if(work&&solar&&!spot){
        renderer.autoClear=false;
        const {width:w,height:h}=dst;
        const n=(work.phase+5)%10,start=Math.floor(w*n/10),end=Math.floor(w*(n+1)/10);
        const rect=(x,y,r,t)=>{
          if(r<=x||t<=y)return;
          dst.scissor.set(x,y,r-x,t-y);dst.scissorTest=true;
          renderer.setRenderTarget(dst);renderer.render(quadScene,ortho);
        };
        rect(start,0,end,h);
        const x=Math.max(0,Math.floor((work.minX+1)*w*.5)-3),r=Math.min(w,Math.ceil((work.maxX+1)*w*.5)+3);
        const y=Math.max(0,Math.floor((work.minY+1)*h*.5)-3),t=Math.min(h,Math.ceil((work.maxY+1)*h*.5)+3);
        if(x<start||r>end)rect(x,y,r,t);
      }else renderer.render(quadScene,ortho);
    }finally{
      dst.scissorTest=false;dst.scissor.set(0,0,dst.width,dst.height);
      renderer.autoClear=auto;renderer.setRenderTarget(null);
    }
    return solar?{scatter:dst.texture,transmission:dst.textures[1]}:dst.texture;
  }
  function dispose(){quad.geometry.dispose();classic.dispose();sunlit.dispose();density.dispose();buffer.dispose();daylightBuffer.dispose();}
  function queue(renderer){
    quad.material=sunlit;
    renderer.compile(quadScene,ortho);
  }
  return {render,queue,dispose};
}
