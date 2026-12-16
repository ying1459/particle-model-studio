import * as THREE from 'three';
import { VOLUME_LIMIT } from '../core/surface-response.js';
import { skyDensity } from './day-atmosphere.js';
import { createDensity,volumeDensity } from './volume-density.js';

// Deep transmittance in sun space, not a multiply over the final image.
// One sampler serves land, water, the mirror and the participating medium.
// The top tile integrates the weather layer; the lower pair contains six
// cumulative optical depths of the finite fog banks, fitted *per light ray*.
const fragment=`
  varying vec2 v;
  uniform mat3 uSunAxes;
  uniform vec3 uSkyOrigin;
  uniform vec4 uSkyField,uWeatherBanks,worldOptics;
  uniform float clouds,seed,wind,speed;
  uniform int uCloudSteps,uBankSteps;
`+skyDensity+volumeDensity+`
  vec4 weatherColumn(vec3 p,vec3 sun){
    float height=sun.y;
    if(height<.024||uWeatherBanks.x<=0.)return vec4(0.);
    float stride=.001*uCloudLayer.y/height;
    vec3 q=.001*(p+sun*((uCloudLayer.x-p.y)/height));
    float freq=cloudFrequency();
    q=q*freq+skyDrift();
    vec3 delta=sun*(freq*stride);
    vec4 tau=vec4(0.);
    float inv=1./float(uCloudSteps);
    for(int j=0;j<uCloudSteps;j++){
      float h=(float(j)+.5)*inv;
      float k=cloudShape(q+h*delta,h,true);
      tau+=k*step(vec4(0.,.25,.5,.75),vec4(h));
    }
    return min(vec4(18.),tau*(inv*stride*uCloudLayer.z*4.12));
  }
  vec2 boundsOf(int i,vec3 p,vec3 sun){
    vec3 ro=(uVolumes[i]*vec4(p,1.)).xyz;
    vec3 rd=mat3(uVolumes[i])*sun;
    float q=dot(rd,rd),h=dot(rd,ro);
    float det=h*h-q*(dot(ro,ro)-1.);
    if(det<=0.)return vec2(0.);
    float s=sqrt(det);
    return vec2(-h-s,-h+s)/q;
  }
  vec4 banks(vec3 p,vec3 sun,float tile){
    if(uWeatherBanks.y<=0.)return vec4(0.);
    float lo=1.e8,hi=-1.e8;
    for(int i=0;i<${VOLUME_LIMIT};i++){
      if(i>=uCount)break;
      vec2 cut=boundsOf(i,p,sun);
      if(cut.x>=cut.y)continue;
      lo=min(lo,cut.x);hi=max(hi,cut.y);
    }
    if(hi-lo<=.00001)return vec4(0.);
    vec3 knots=lo+(hi-lo)/6.*(vec3(0.,1.,2.)+tile*3.);
    vec3 tau=vec3(0.);
    float total=0.;
    for(int i=0;i<${VOLUME_LIMIT};i++){
      if(i>=uCount)break;
      vec2 cut=boundsOf(i,p,sun);
      if(cut.x>=cut.y)continue;
      float ds=(cut.y-cut.x)/float(uBankSteps);
      for(int j=0;j<uBankSteps;j++){
        float top=cut.x+(float(j)+1.)*ds;
        vec3 at=p+sun*(top-.5*ds);
        vec3 local=(uVolumes[i]*vec4(at,1.)).xyz;
        float d=ds*cloud(at,local,uParams[i],uMedia[i],uFogColor[i].w);
        total+=d;
        tau+=d*clamp((top-knots)/ds,0.,1.);
      }
    }
    // Store distance times weight. Hardware filtering across the edge of
    // a cloud must not mix the height of an empty texel into the profile.
    float depth=mix(lo,hi,tile)*uSkyField.y;
    return vec4(min(vec3(18.),tau),clamp(depth*min(18.,total),-60000.,60000.));
  }
  void main(){
    float tile=floor(3.*v.y);
    vec2 axis=vec2(v.x,v.y*3.-tile)*2.-1.;
    vec3 origin=uSkyOrigin+uSunAxes*vec3(axis/uSkyField.y,0.);
    vec3 sun=uSunAxes[2];
    if(tile>1.5)gl_FragColor=weatherColumn(origin,sun);
    else gl_FragColor=banks(origin,sun,tile);
  }
`;

// Time enters the key only if it changes a carrier. A still at 16 sensor
// samples and a camera orbit through static air both reuse one projection.
export function weatherKey(model,world,sky,local,time,ambient){
  return JSON.stringify([
    sky?[world.cloudScale,model.cloudBase,model.cloudDepth,model.cloudMass,model.cloudDetail,
      model.clouds,model.seed,model.wind*time]:null,
    local?[model.volumes,model.volumes.some(l=>l.enabled&&l.speed&&l.density)?ambient:0]:null
  ]);
}
export function createCloudShadow(renderer,day){
  const strength=day.uWeatherBanks.value;
  const scene=new THREE.Scene(),camera=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  const edge=Math.min(448,Math.floor(renderer.capabilities.maxTextureSize/3));
  const scalar=()=>({value:0});
  let texture,density,quad,U,hash,draws=0;
  function build(){
    texture=new THREE.WebGLRenderTarget(edge,edge*3,{type:THREE.HalfFloatType,depthBuffer:false});
    texture.texture.name='Weather • transmittance';
    density=createDensity();
    U={...density.uniforms,uSkyField:day.uSkyField,uSunAxes:day.uSunAxes,uSkyOrigin:day.uSkyOrigin,
      uWeatherBanks:day.uWeatherBanks,uSkyNoise:day.uSkyNoise,
      uCloudLayer:{value:new THREE.Vector4()},worldOptics:{value:new THREE.Vector4()},
      clouds:scalar(),seed:scalar(),speed:scalar(),wind:scalar(),uCloudSteps:{value:32},uBankSteps:{value:12}};
    const mat=new THREE.ShaderMaterial({uniforms:U,depthTest:false,depthWrite:false,blending:THREE.NoBlending,
      vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}',fragmentShader:fragment});
    quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),mat);
    scene.add(quad);
  }
  function update(m,world,time,ambient,live){
    const active=day.uSkyField.value.w>0;
    const sky=active&&m.cloudCast>0&&m.clouds>.015&&['weather','atmosphere'].includes(world.sky);
    const local=active&&m.mistCast>0&&!!m.volumes?.some(o=>o.enabled&&o.density>0);
    strength.set(sky?m.cloudCast:0,local?m.mistCast:0,m.cloudBase,m.cloudDepth);
    if(!(sky||local))return;
    if(!texture)build();
    const size=live?Math.ceil(edge/2):edge;
    const key=JSON.stringify([size,weatherKey(m,world,sky,local,time,ambient),day.uSkyOrigin.value.toArray(),
      day.uSunAxes.value.elements,day.uSkyField.value.y]);
    if(hash!==key){
      texture.setSize(size,size*3);
      U.uCloudSteps.value=live?16:32;U.uBankSteps.value=live?8:12;
      U.worldOptics.value.x=world.cloudScale;
      U.uCloudLayer.value.set(m.cloudBase,m.cloudDepth,m.cloudMass,m.cloudDetail);
      U.clouds.value=m.clouds;U.seed.value=m.seed;U.speed.value=time;U.wind.value=m.wind;
      density.update(m,ambient);
      const previous=renderer.getRenderTarget(),shadow=renderer.shadowMap.enabled;
      try{
        renderer.shadowMap.enabled=false;
        renderer.setRenderTarget(texture);
        renderer.render(scene,camera);
        hash=key;draws++;
      }finally{
        renderer.setRenderTarget(previous);
        renderer.shadowMap.enabled=shadow;
      }
    }
    day.uDayWeather.value=texture.texture;
  }
  function dispose(){
    if(quad){quad.geometry.dispose();quad.material.dispose();scene.remove(quad);}
    density?.dispose();texture?.dispose();
    density=quad=texture=U=hash=null;
    day.uDayWeather.value=null;strength.set(0,0,0,0);
  }
  function queue(){
    if(!texture)build();
    renderer.compile(scene,camera);
  }
  return {queue,update,dispose,stats(){return {draws,sky:strength.x,local:strength.y,size:texture?.width||0};}};
}
