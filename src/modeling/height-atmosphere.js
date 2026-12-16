import * as THREE from 'three';

// Optical depth through a vertically exponential medium. This is the same
// closed form evaluated per pixel below, with a finite horizontal limit.
export function heightOpticalDepth(y0,y1,length,base,height,density){
  if(!(length>0&&density>0&&height>0))return 0;
  const z=Math.abs(y1-y0)/height;
  const peak=density*Math.exp((base-Math.min(y0,y1))/height);
  return peak*length*(z<1e-5?1-.5*z:-Math.expm1(-z)/z);
}
export const airUniforms=()=>({
  uAirProfile:{value:new THREE.Vector2()},uAirSpan:{value:new THREE.Vector3()},
  uEyeToWorld:{value:new THREE.Matrix4()},
  uMist:{value:new THREE.Vector4()},uAir:{value:new THREE.Vector4()},
  uSky:{value:new THREE.Color()},uSkyMode:{value:0},
  uDisc:{value:new THREE.Vector4()},uMoonGain:{value:0}
});
export function updateAir(u,camera,model,time){
  const rad=Math.PI/180,yaw=model.moonYaw*rad,angle=model.moonElevation*rad;
  u.uEyeToWorld.value.copy(camera.matrixWorld);
  u.uAirProfile.value.set(model.airCurve??1,model.airBanks||0);
  u.uAirSpan.value.set(model.airStart??0,model.airReach??250,model.airSky??1);
  u.uMist.value.set(model.airDensity,model.airLevel,model.airHeight,model.airRipple);
  u.uAir.value.set(model.airScale,time*model.airSpeed,model.skyDepth,model.nightStars);
  u.uDisc.value.set(Math.sin(yaw)*Math.cos(angle),Math.sin(angle),-Math.cos(yaw)*Math.cos(angle),
    2*Math.sin(model.moonRadius*rad*.5));
  u.uMoonGain.value=model.moonPower;
  u.uSkyMode.value=model.environment?0:1;
  u.uSky.value.set(model.backdrop);
}

export const aerialShader=`
  uniform mat4 uEyeToWorld;
  uniform vec3 uAirSpan;
  uniform vec2 uAirProfile;
  uniform vec4 uMist,uAir,uDisc;
  uniform vec3 uSky;
  uniform float uSkyMode,uMoonGain;
  float airHash(vec2 p){
    vec3 p3=fract(vec3(p.xyx)*vec3(.1031,.1099,.0983));
    p3+=dot(p3,p3.yzx+33.33);
    return fract((p3.x+p3.y)*p3.z);
  }
  float airNoise(vec2 p) {
    vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
    return mix(mix(airHash(i),airHash(i+vec2(1,0)),f.x),
               mix(airHash(i+vec2(0,1)),airHash(i+vec2(1,1)),f.x),f.y);
  }
  float airFractal(vec2 p) {
    float x=0.,a=.515;
    for(int j=0;j<5;j++){
      x+=a*airNoise(p);a*=.5;p=mat2(1.61,1.25,-1.25,1.61)*p+vec2(11.2,4.6);
    }
    return x;
  }
  vec3 astral(vec3 d,vec3 haze,float sunset){
    float alt=d.y;
    vec2 uv=vec2(atan(d.x,-d.z),asin(clamp(alt,-1.,1.)));
    float storm=airFractal(uv*vec2(4.,17.)+vec2(uAir.y*.065,8.));
    float sheet=airFractal(uv*vec2(8.,39.)+storm*1.34+vec2(uAir.y*.097,4.));
    float vapor=smoothstep(.36,.8,storm*.35+.65*sheet);
    float dome=exp(-max(0.,alt)*7.6);
    vec3 horizon=mix(haze*1.27,vec3(.39,.24,.15),.34*sunset);
    vec3 night=mix(uSky*vec3(.19,.28,.46),horizon,dome);
    night+=vapor*vec3(.022,.029,.036)*(.48+dome);
    night*=1.-.34*smoothstep(.51,.94,sheet);
    if(uAir.w>.001){
      vec2 p=uv*232.;
      vec2 id=floor(p),s=fract(p)-.5;
      float a=airHash(id+3.45),b=airHash(id+12.35);
      float r=length(s-.65*(vec2(a,b)-.5));
      float star=smoothstep(1.-uAir.w*.085,1.,airHash(id))*exp(-r*r*mix(190.,30.,a*a));
      night+=vec3(.74,.87,1.)*star*mix(.125,1.32,b*b)*(1.-vapor)*smoothstep(-.03,.11,alt);
    }
    if(uDisc.w>.00001){
      float x=distance(d,uDisc.xyz)/uDisc.w;
      float fw=max(fwidth(x),.002);
      vec3 tint=vec3(1.,.81,.56);
      float veil=1.-.73*vapor;
      night+=uMoonGain*veil*(tint*(.087*exp(-max(x-1.,0.)*1.5)+.034*exp(-x*.26))+
                   vec3(.25,.4,.5)*(.046*exp(-x*x*.19)));
      if(x<1.+fw){
        vec2 st=(d.xy-uDisc.xy)/uDisc.w;
        float maria=airFractal(st*3.2+airFractal(st*1.87)*1.1);
        float dust=airFractal(st*31.);
        float face=.81+.31*smoothstep(.34,.6,maria)+.19*dust-.14*x*x;
        vec3 moon=tint*face*uMoonGain*(1.-vapor*.77);
        night=mix(night,moon,1.-smoothstep(1.-fw,1.+fw,x));
      }
    }
    return mix(uSky,night,uAir.z);
  }
  vec3 airPath(vec3 raw){
    if(uMist.x<=0.&&uAir.z<=0.)return raw;
    vec3 eye=(uUnproject*vec4(v*2.-1.,1.,1.)).xyz;
    vec3 d=normalize(mat3(uEyeToWorld)*eye);
    vec3 origin=uEyeToWorld[3].xyz;
    float depth=eyeDepth(v);
    bool farSky=depth>=uClip.y*.97;
    float endT=clamp(depth*length(eye)/max(.0001,-eye.z)-uAirSpan.x,0.,uAirSpan.y);
    origin+=d*uAirSpan.x;
    float moonFalloff=uDisc.w>.00001?exp(-distance(d,uDisc.xyz)*4.):0.;
    vec3 haze=mix(uSky*vec3(1.8,2.12,2.29)+vec3(.012,.029,.033),vec3(.37,.24,.156),.35*moonFalloff*uMoonGain);
    vec3 extra=vec3(0.);
    if(farSky&&uSkyMode>.5&&uAir.z>0.){
      extra=max(vec3(0.),raw-uSky);
      raw=astral(d,haze,moonFalloff);
    }
    if(uMist.x<=0.)return raw+extra;
    float h=uMist.z;
    float t=clamp((origin.y-uMist.y)/max(.001,-d.y),0.,min(endT,12.*uAir.x));
    vec2 plane=(origin.xz+d.xz*t+vec2(uAir.y,0.))/uAir.x;
    float mass=airFractal(plane*1.28+vec2(2.3,15.2));
    float wisp=airFractal(plane*3.75+mass*1.65+vec2(1.3+uAir.y*.13,.8));
    float fluff=(mass-.49)*1.38+(wisp-.5)*.67;
    float softness=smoothstep(-.024,.084,-d.y);
    fluff*=softness;
    float base=uMist.y+h*fluff*3.38*uMist.w;
    float finish=origin.y+d.y*endT;
    float z=abs(finish-origin.y)/h;
    float peak=uMist.x*exp(clamp((base-min(origin.y,finish))/h,-24.,12.));
    float optical=peak*endT*(z<.0001?1.-z*.5:(1.-exp(-z))/max(.00001,z));
    // A unit-power ramp is the physical integral. A higher power keeps
    // shallow subjects clear. Vary the optical path in world space so that
    // near ridges do not turn into a single unbroken wall of blue.
    if(uAirProfile.x!=1.)optical*=pow(max(.00001,endT*.01),uAirProfile.x-1.);
    if(uAirProfile.y>0.&&!farSky){
      vec3 at=origin+d*endT;
      vec2 uv=(at.xz+vec2(at.y*.33,at.y*.7)-vec2(uAir.y,0.))/uAir.x;
      float banks=airFractal(uv*1.37+vec2(7.36,8.17));
      float filaments=airFractal(uv*4.1+banks*1.14+vec2(2.7,3.4));
      float patchiness=1.96*(banks-.49)+.9*(filaments-.52);
      float amount=uAirProfile.y*smoothstep(0.,36.,endT);
      optical*=exp(amount*2.25*patchiness);
      haze*=max(.32,1.+amount*.68*patchiness);
    }
    float opacity=(1.-exp(-min(16.,optical)))*(farSky?uAirSpan.z:1.);
    float brightness=clamp(1.+fluff*uMist.w*.94,.36,1.75);
    haze*=brightness*(.58+.45*smoothstep(-.34,.02,d.y));
    return mix(raw,haze,opacity)+extra*(1.-opacity*.75);
  }
`;
