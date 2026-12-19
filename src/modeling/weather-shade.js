import { latticeUniform } from './pigment-lattice.js';

// One travelling cover field for opaque shading and sun shafts.
export function updateShade(uniform,model,enabled,time){
  uniform.value.set(enabled?model.cloudShade||0:0,model.shadeSize||55,
    model.shadeBias??.5,(model.shadeShift||0)+time*(model.airSpeed||0));
}
export const weatherGLSL=latticeUniform+`
uniform vec4 uWeatherShade,uWeatherBanks;
uniform vec2 uCloudSlide;
uniform highp sampler2D uDayWeather;
float profileAt(vec4 tau,float x){
  if(x<1.)return mix(tau.x,tau.y,x);
  if(x<2.)return mix(tau.y,tau.z,x-1.);
  return mix(tau.z,tau.w,x-2.);
}
float atmosphericLight(vec3 p){
  if(uSkyField.w<=0.||uWeatherBanks.x+uWeatherBanks.y<=0.)return 1.;
  vec3 q=(p-uSkyOrigin)*uSunAxes*uSkyField.y;
  float edge=max(abs(q.x),abs(q.y));
  if(edge>=.999)return 1.;
  vec2 uv=(q.xy+.999999)*vec2(.5,.16666667);
  float result=1.;
  if(uWeatherBanks.x>0.){
    // Preserve the native coordinate expression for stopped and output
    // samples. Adding even a zero uniform changed the driver's floating
    // point evaluation order and broke otherwise identical frame hashes.
    vec4 t;
    if(uCloudSlide.x==0.&&uCloudSlide.y==0.)t=textureLod(uDayWeather,uv+vec2(0.,2./3.),0.);
    else t=textureLod(uDayWeather,uv+vec2(0.,2./3.)+uCloudSlide,0.);
    float f=4.*clamp((p.y-uWeatherBanks.z)/uWeatherBanks.w,.0,1.);
    float tau=f<3.?profileAt(t,f):mix(t.w,0.,f-3.);
    result*=mix(1.,exp(-tau),uWeatherBanks.x);
  }
  if(uWeatherBanks.y>0.){
    vec4 a=textureLod(uDayWeather,uv,0.);
    if(a.r>.0001){
      vec4 b=textureLod(uDayWeather,uv+vec2(0.,1./3.),0.);
      float t=6.*clamp((q.z*a.x-a.w)/max(.000001,b.w-a.w),0.,1.);
      float tau=t<3.?profileAt(vec4(a.rgb,b.x),t):profileAt(vec4(b.rgb,0.),t-3.);
      result*=mix(1.,exp(-tau),uWeatherBanks.y);
    }
  }
  return mix(result,1.,smoothstep(.913,.995,edge));
}
float shadeNoise(vec2 p){
  vec2 f=fract(p);
  return textureLod(uMineral,(floor(p)+f*f*(3.-2.*f)+.5)/512.,0.).b;
}
// Project a world-space cloud field along the key. Highlights stay lit on
// the same side of the cloud when the camera (or the mirror) moves.
float shadeAt(vec3 p,vec3 ray){
  float incoming=atmosphericLight(p);
  if(uWeatherShade.x<=0.)return incoming;
  vec2 uv=(p.xz-p.y*ray.xz/max(.1,abs(ray.y))-vec2(uWeatherShade.w,0.))/uWeatherShade.y;
  vec2 q=uv+vec2(3.61,12.17);
  mat2 r=mat2(1.74,1.14,-1.14,1.74);
  float n=.62*shadeNoise(q);
  q=r*q+13.14;n+=.24*shadeNoise(q);
  q=r*q+21.87;n+=.10*shadeNoise(q);
  n+=.04*shadeNoise(r*q);
  return incoming*(1.-uWeatherShade.x*smoothstep(.86-uWeatherShade.z*.75,1.07-uWeatherShade.z*.75,n));
}
`;
