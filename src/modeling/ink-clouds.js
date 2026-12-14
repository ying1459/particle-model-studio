import * as THREE from 'three';
import { sampleWind } from './wind-volume.js';

// Deep cloud pass. Record eight cumulative (luminance, transmittance)
// samples along each ray. Full-resolution depth selects a different
// sample on each side of even a one-pixel column or a freshly opened gap.
const volume=sampleWind+`
#include <packing>
in vec2 v;
layout(location=0) out vec4 vNear;
layout(location=1) out vec4 vMiddle;
layout(location=2) out vec4 vFar;
layout(location=3) out vec4 vBeyond;
uniform sampler2D uShadow;
uniform mat4 uInv,uWorld,uLightClip;
uniform vec4 uSea;
uniform vec3 uCloudFlow;
uniform vec2 uClip;
uniform float uHasLight,uSilk;
float visible(vec3 p){
  if(uHasLight<.5)return 1.;
  vec3 h=(uLightClip*vec4(p,1.)).xyz;
  if(any(lessThan(h,vec3(.001)))||any(greaterThan(h,vec3(.999))))return 1.;
  float z=unpackRGBAToDepth(texture(uShadow,h.xy));
  return smoothstep(-.003,.001,z-h.z);
}
float gaussian(float d){return exp(-d*d);}
// Thin sheets are folded in world space by the same wind that carries
// the denser banks. One layer passes through the supports, one can rise
// behind the subject. Dark gaps between them are as important as light.
float vapour(vec3 p,vec3 axis,float layer,vec4 slow,vec4 m,float t){
  float rear=smoothstep(.24,.84,layer);
  float along=dot(p,axis)-t*(.146-.077*rear);
  float across=dot(p.xz,vec2(-axis.z,axis.x));
  vec3 jet=vec3(along,p.y,across);
  vec4 roll=windAt(jet*vec3(.62,1.34,.91)+vec3(.0,-.026*t,2.));
  float ascent=.173+.482*rear+.124*roll.z+.079*slow.y+.094*m.w;
  float elevation=jet.y-ascent;
  float region=gaussian((layer+.61)/.47)+.81*gaussian((layer-1.31)/.54);
  if(abs(elevation)>.33||region<.003)return 0.;
  jet.y=elevation;
  vec4 curl=windAt(jet*vec3(1.38,6.1,1.89)+.53*roll.yxz+vec3(.0,.093*t,3.72));
  jet+=curl.xyz*vec3(.093,.053,.056);
  jet.y+=.022*slow.z;
  vec4 eddy=windAt(jet*vec3(2.5,13.,3.9)+.47*curl.xyz-vec3(.069*t,.0,.4));
  jet.y+=.028*eddy.w+.018*eddy.y;
  float trail=windAt(jet*vec3(2.32,34.,3.4)+.39*eddy.yzx).w;
  float fine=windAt(jet*vec3(6.,84.,6.6)-vec3(.16*t,0.,0.)+.44*eddy.yxz).w;
  float body=gaussian(jet.y/.079)*smoothstep(-.14,.348,roll.w+.67*curl.w+.39*slow.w+.21*m.x);
  float thread=gaussian(jet.y/.15)*smoothstep(.042,.51,trail+.4*fine+.42*eddy.w+.23*curl.y+.46*roll.w);
  return region*(.79*body+2.13*thread)*(.93+.39*fine+.53*curl.w+.34*m.y);
}
vec2 weather(vec3 p,float layer){
  // A shallow sea of billows, with faster filaments passing over it.
  // The wind advances the sampling coordinates, never the camera image.
  float t=uCloudFlow.z;
  vec3 axis=vec3(uCloudFlow.x,0.,uCloudFlow.y);
  vec3 domain=p-axis*(t*.091);
  vec4 slow=windAt(domain*vec3(.81,1.1,.85)+vec3(.7,.5,3.));
  vec3 eddy=domain+slow.xyz*.145;
  vec4 m=windAt(eddy*vec3(1.53,3.,1.73)+vec3(3.,-.04*t,1.));
  vec3 w=domain+(.17*m.xyz+.26*slow.xyz)*vec3(.81,.32,.76);
  float distance=smoothstep(-.21,1.09,layer);
  float floor=.023+.171*slow.w+.063*m.x;
  float lower=(p.y-floor-.086*distance)/(.094+.061*distance);
  float bank=gaussian(lower);
  float h=.274+.185*distance+.143*slow.z+.163*m.w;
  float plume=gaussian((p.y-h)/(.064+.063*distance));
  float lifted=p.y-.18-.17*slow.y-.067*m.y;
  float islet=gaussian((layer+.71)/.4)*gaussian(lifted/.068);
  float open=gaussian((layer+.07)/.88);
  // Long, folded tongues shear off the tops of the banks. Their
  // thickness and speed follow the air, not the material colour below.
  float bend=.29+.108*slow.z+.136*m.w;
  float liftedVeil=gaussian((p.y-bend)*6.1)*open;
  float fineCloud=uSilk>0.?vapour(p,axis,layer,slow,m,t)*uSilk:0.;
  if(bank+plume+islet+liftedVeil+fineCloud<.0002)return vec2(0.);
  vec4 b=windAt(w*vec3(3.71,7.5,3.49)-.06*t*axis+vec3(0.,-.137*t,0.));
  vec4 a=windAt(w*vec3(7.6,16.1,7.2)+.4*b.xyz-.136*t*axis);
  vec3 fine=w+.019*a.xyz+.018*b.xyz;
  float f=windAt(fine*vec3(17.,34.,18.)-axis*.31*t+vec3(.7,-.24*t,.2)).w;
  float g=windAt(fine*vec3(27.,71.,38.)-axis*.72*t).w;
  float wisps=b.w+.51*a.w+.29*f+.18*g;
  float cloud=m.w+.58*slow.w+.62*wisps+.139*b.y;
  float gradient=.16*m.y+.14*b.y+.118*a.y;
  vec3 jet=domain-axis*.072*t;
  jet.y+=.079*slow.z+.036*m.y+.019*b.x+.008*a.y;
  vec4 crest=windAt(jet*vec3(1.73,24.,1.87)+vec3(3.,.21*t,0.));
  float thread=windAt(jet*vec3(4.1,57.,3.7)+crest.yzx*.39-axis*t*.14).w;
  float ribbon=crest.w+.53*thread+.4*wisps+.29*slow.w;
  float volume=.083+1.51*smoothstep(-.13,.38,cloud);
  float density=bank*(volume+.43*smoothstep(.08,.49,ribbon));
  density+=plume*(.47+1.76*distance)*smoothstep(.027,.44,cloud+.21*wisps);
  density+=islet*1.03*smoothstep(.072,.463,cloud-.61*slow.w);
  density+=liftedVeil*(1.06+.72*distance)*smoothstep(.105,.57,ribbon);
  float silver=clamp(.53+.147*clamp(lower,-1.,1.)+.084*plume+.297*wisps+gradient+.25*ribbon,.12,1.);
  float mist=density/(1.+uSilk*(.42-.18*distance));
  float total=mist+fineCloud;
  return vec2(total,(silver*mist+fineCloud*clamp(.72+.33*wisps,.29,1.))/max(.00001,total));
}
void main(){
  vec3 eye=uWorld[3].xyz;
  vec3 r=(uInv*vec4(2.*v-1.,0.,1.)).xyz;
  vec3 dir=mat3(uWorld)*(r/(-r.z));
  float scale=uSea.y;
  float stepZ=uClip.y*.25;
  float gain=uSea.x*stepZ*length(dir)/scale;
  vec2 sum=vec2(0.,1.);
  for(int i=0;i<8;i++){
    for(int j=0;j<4;j++){
      float z=uClip.x+(float(i*4+j)+.5)*stepZ;
      vec3 pos=eye+dir*z;
      vec3 p=(pos-vec3(0.,uSea.z,0.))/scale;
      if(p.y<-.46||p.y>1.17)continue;
      float layer=(z-uSea.w)/scale;
      vec2 d=weather(p,layer);
      float weatherDepth=smoothstep(-1.7,-.43,layer)*(1.-smoothstep(1.41,2.28,layer));
      if(d.x>.001){
        float opacity=1.-exp(-gain*d.x*weatherDepth);
        float value=d.y*(.24+.76*visible(pos));
        sum.x+=sum.y*opacity*value;
        sum.y*=1.-opacity;
      }
    }
    if(i==0)vNear.xy=sum;
    if(i==1)vNear.zw=sum;
    if(i==2)vMiddle.xy=sum;
    if(i==3)vMiddle.zw=sum;
    if(i==4)vFar.xy=sum;
    if(i==5)vFar.zw=sum;
    if(i==6)vBeyond.xy=sum;
    if(i==7)vBeyond.zw=sum;
  }
}`;

export const cloudLookup=`
uniform sampler2D uMistA,uMistB,uMistC,uMistD;
uniform vec2 uCloudClip;
vec2 readAtmosphere(vec2 uv,float depth){
  float x=clamp((depth-uCloudClip.x)/max(.00001,uCloudClip.y),0.,8.);
  vec2 a=vec2(0.,1.);
  vec4 b=texture2D(uMistA,uv);
  vec4 c=texture2D(uMistB,uv);
  vec4 d=texture2D(uMistC,uv);
  vec4 e=texture2D(uMistD,uv);
  if(x<=1.)return mix(a,b.xy,x);
  if(x<=2.)return mix(b.xy,b.zw,x-1.);
  if(x<=3.)return mix(b.zw,c.xy,x-2.);
  if(x<=4.)return mix(c.xy,c.zw,x-3.);
  if(x<=5.)return mix(c.zw,d.xy,x-4.);
  if(x<=6.)return mix(d.xy,d.zw,x-5.);
  if(x<=7.)return mix(d.zw,e.xy,x-6.);
  return mix(e.xy,e.zw,x-7.);
}`;

export function createCloudBank(wind,u){
  const target=new THREE.WebGLRenderTarget(1,1,{
    depthBuffer:false,type:THREE.HalfFloatType,count:4
  });
  const camera=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  const scene=new THREE.Scene();
  const material=new THREE.ShaderMaterial({
    glslVersion:THREE.GLSL3,uniforms:{
      uWind:{value:wind()},uInv:u.uInv,uWorld:u.uWorld,uClip:u.uCloudClip,
      uLightClip:u.uLightClip,uShadow:u.uShadow,uHasLight:u.uHasLight,
      uSea:{value:new THREE.Vector4()},uSilk:{value:0},uCloudFlow:{value:new THREE.Vector3()}
    },depthTest:false,depthWrite:false,
    vertexShader:'out vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:volume
  });
  const plane=new THREE.PlaneGeometry(2,2);
  scene.add(new THREE.Mesh(plane,material));
  for(const [index,id] of ['uMistA','uMistB','uMistC','uMistD'].entries())u[id].value=target.textures[index];
  function draw(renderer,model,lens,width,height,time){
    const angle=THREE.MathUtils.degToRad(model.washWind);
    const s=model.washSpan,focus=u.uSpace.value.z;
    const start=Math.max(lens.near,focus-1.7*s);
    u.uCloudClip.value.set(start,(focus+2.3*s-start)/8);
    material.uniforms.uSilk.value=model.washSilk;
    material.uniforms.uSea.value.set(model.washClouds,s,model.washHeight,focus);
    material.uniforms.uCloudFlow.value.set(Math.cos(angle),Math.sin(angle),time*model.washDrift);
    target.setSize(Math.ceil(.41*width),Math.ceil(.41*height));
    renderer.setRenderTarget(target);renderer.render(scene,camera);
  }
  return {draw,dispose(){plane.dispose();material.dispose();target.dispose();scene.clear();}};
}
