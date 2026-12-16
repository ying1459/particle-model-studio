import * as THREE from 'three';
import { aerialShader, airUniforms, updateAir } from './height-atmosphere.js';

const quadVertex='varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}';
const resolution=`
  varying vec2 v;
  uniform sampler2D uDepth;
  uniform vec2 uTexel,uClip;
  uniform mat4 uUnproject;
  float eyeDepth(vec2 uv){
    float d=texture2D(uDepth,uv).x;
    return uClip.x*uClip.y/max(.00001,uClip.y+d*(uClip.x-uClip.y));
  }
  vec3 pointAt(vec2 uv){
    // The half-resolution AO centres sit on full-size depth texel borders.
    // Fetch one exact texel and unproject its own centre; interpolated UVs at
    // those borders otherwise produce regularly spaced false occlusion bands.
    ivec2 size=textureSize(uDepth,0);
    ivec2 id=clamp(ivec2(floor(uv*vec2(size)+.0005)),ivec2(0),size-ivec2(1));
    vec2 centre=(vec2(id)+.5)/vec2(size);
    vec4 p=uUnproject*vec4(centre*2.-1.,texelFetch(uDepth,id,0).x*2.-1.,1.);
    return p.xyz/p.w;
  }
  float hash(vec2 p){return fract(52.982*fract(dot(p,vec2(.06711056,.00583715))));}
`;

// Screen-space visibility plus shadow-map integration *in the same light
// coordinates as the surfaces*. A roof, a tree or one moved shutter really
// changes the beam. No screen-space rays painted into the background.
const atmosphere=resolution+`
  #include <packing>
  uniform sampler2D uShadow;
  uniform mat4 uLightClip;
  uniform vec3 uSun;
  uniform vec2 uStrength;
  uniform float uLens;
  uniform ivec3 uOpticalTaps;
  uniform float uFilmPhase;
  float horizon(vec3 p,float random){
    float depth=-p.z;
    if(depth>115.)return 1.;
    vec3 dl=p-pointAt(v-vec2(uTexel.x,0.));
    vec3 dr=pointAt(v+vec2(uTexel.x,0.))-p;
    vec3 dd=p-pointAt(v-vec2(0.,uTexel.y));
    vec3 du=pointAt(v+vec2(0.,uTexel.y))-p;
    vec3 n=cross(abs(dl.z)<abs(dr.z)?dl:dr,abs(dd.z)<abs(du.z)?dd:du);
    if(dot(n,n)<1.e-20)return 1.;
    n=normalize(n);
    vec2 direction=vec2(cos(random*6.2831853),sin(random*6.2831853));
    float worldRange=clamp(depth*.118,.23,1.85);
    float pixelRange=clamp(uLens*worldRange/depth,5.,125.);
    float occ=0.;
    for(int i=0;i<uOpticalTaps.x;i++){
      float f=(float(i)+.68)/float(uOpticalTaps.x);
      vec2 uv=v+direction*uTexel*(2.+f*f*pixelRange);
      vec3 delta=pointAt(clamp(uv,0.,1.))-p;
      float d=length(delta);
      float similarity=max(dot(n,delta)-.004-.0011*depth,0.)/(d+.002);
      occ+=similarity*(1.-smoothstep(.1*worldRange,worldRange,d));
      direction=mat2(-.73737,.67549,-.67549,-.73737)*direction;
    }
    return clamp(exp(-.28*occ*uStrength.x*16./float(uOpticalTaps.x)),.17,1.);
  }
  float skyPath(vec3 p,float random){
    if(uStrength.y<=0.)return 0.;
    float end=min(length(p),34.);
    vec3 dir=normalize(p);
    vec3 a=(uLightClip*vec4(0.,0.,0.,1.)).xyz;
    vec3 span=(uLightClip*vec4(dir*end,0.)).xyz;
    float seen=0.;
    for(int i=0;i<uOpticalTaps.y;i++){
      vec3 q=a+span*((float(i)+random)/float(uOpticalTaps.y));
      if(q.x>.001&&q.x<.999&&q.y>.001&&q.y<.999&&q.z>0.&&q.z<1.){
        float dist=unpackRGBAToDepth(textureLod(uShadow,q.xy,0.));
        seen+=smoothstep(-.00055,.0006,dist-q.z);
      }
    }
    float forward=max(dot(dir,uSun),0.);
    float phase=.34+.55*pow(forward,3.)+1.6*pow(forward,24.);
    return uStrength.y*phase*seen/float(uOpticalTaps.y)*(1.-exp(-end*.016));
  }
  void main(){
    vec3 p=pointAt(v);
    float random=fract(uFilmPhase+hash(gl_FragCoord.xy));
    float contact=uStrength.x>0.?horizon(p,random):1.;
    gl_FragColor=vec4(contact,skyPath(p,random),-p.z,1.);
  }`;

// One diffuse screen-space bounce. Only lit pixels with a valid recovered
// surface and an unobstructed midpoint contribute, never the clear colour.
// This intentionally does not claim offscreen or multiple light transport.
const indirect=resolution+`
  uniform sampler2D uSource;
  uniform float uLens,uBounceReach;
  uniform ivec3 uOpticalTaps;
  uniform float uFilmPhase;
  void main(){
    vec3 p=pointAt(v);
    float d=-p.z;
    if(d<=0.||d>180.){gl_FragColor=vec4(0.);return;}
    vec3 left=p-pointAt(v-vec2(uTexel.x,0.)),right=pointAt(v+vec2(uTexel.x,0.))-p;
    vec3 lo=p-pointAt(v-vec2(0.,uTexel.y)),hi=pointAt(v+vec2(0.,uTexel.y))-p;
    vec3 n=normalize(cross(abs(left.z)<abs(right.z)?left:right,abs(lo.z)<abs(hi.z)?lo:hi));
    float radius=clamp(uLens*uBounceReach/d,2.,175.);
    float rand=fract(uFilmPhase+hash(gl_FragCoord.xy)),theta=rand*6.28318;
    vec2 stepDir=vec2(cos(theta),sin(theta));
    vec3 flux=vec3(0.);
    for(int i=0;i<uOpticalTaps.z;i++){
      float arc=(float(i)+rand)/float(uOpticalTaps.z);
      vec2 delta=stepDir*uTexel*(3.+radius*arc*arc);
      stepDir=mat2(-.73737,.67549,-.67549,-.73737)*stepDir;
      vec2 samplePos=v+delta;
      if(any(lessThan(samplePos,vec2(0.)))||any(greaterThan(samplePos,vec2(1.))))continue;
      vec3 q=pointAt(samplePos);
      float dist=length(p-q);
      if(dist<.001||dist>uBounceReach)continue;
      float hemi=max(0.,dot(n,(q-p)/dist)-.025);
      float mid=eyeDepth(v+.5*delta);
      float open=smoothstep(-.08,.02,mid+.5*(p.z+q.z)+.016*dist);
      vec3 rad=max(vec3(0.),textureLod(uSource,samplePos,0.).rgb);
      flux+=min(rad,vec3(4.6))*hemi*open*(1.-smoothstep(.03,1.,dist/uBounceReach));
    }
    gl_FragColor=vec4(flux/float(uOpticalTaps.z),d);
  }`;

const downsample=`
  varying vec2 v;
  uniform sampler2D uSource;
  uniform vec2 uOffset;
  uniform float uThreshold;
  vec3 gather(vec2 d){
    vec3 c=texture2D(uSource,v+d*uOffset).rgb;
    float peak=max(c.r,max(c.g,c.b));
    return min(vec3(10.),c)*smoothstep(uThreshold*.28-.001,uThreshold+.001,peak);
  }
  void main(){
    vec3 g=gather(vec2(0.))*.32;
    g+=.115*(gather(vec2(1.,1.))+gather(vec2(1.,-1.))+gather(vec2(-1.,1.))+gather(vec2(-1.,-1.)));
    g+=.055*(gather(vec2(2.,0.))+gather(vec2(-2.,0.))+gather(vec2(0.,2.))+gather(vec2(0.,-2.)));
    gl_FragColor=vec4(g,1.);
  }`;

const grade=resolution+aerialShader+`
  uniform vec4 uSkyField;
  #include <tonemapping_pars_fragment>
  uniform float uAgX,uHasMedium,uCalibrated,uFilmPass;
  uniform sampler2D uCurve;
  float measured(float radiance){
    float u=clamp((log2(max(3.814697e-6,radiance))+18.)/30.,0.,1.)*1023.;
    int i=int(u);
    return mix(texelFetch(uCurve,ivec2(i,0),0).r,texelFetch(uCurve,ivec2(min(i+1,1023),0),0).r,fract(u));
  }
  uniform sampler2D uMedium,uIndirect,uTransmission;
  uniform float uBounceStrength;
  uniform sampler2D uSource,uScatter,uBloom0,uBloom1,uBloom2;
  uniform vec4 uTone,uSplit;
  uniform vec3 uLight;
  uniform vec2 uFinish;
  uniform vec4 uSunDisc;
  uniform vec2 uIris;
  vec3 diffraction() {
    if(uSunDisc.z<=0.)return vec3(0.);
    vec2 d=(v-uSunDisc.xy)*vec2(uSunDisc.w,1.);
    float radius=length(d);
    if(radius>.422)return vec3(0.);
    // Integrate visible area at the real projected disc. Any opaque surface
    // between the camera and the sky can extinguish the star.
    float visible=0.;
    for(int j=0;j<13;j++){
      float k=float(j),theta=k*2.39996;
      vec2 offset=vec2(cos(theta)/uSunDisc.w,sin(theta))*sqrt(k)*.00163;
      visible+=smoothstep(340.,910.,eyeDepth(uSunDisc.xy+offset));
    }
    float a=atan(d.y,d.x)+.152;
    float spokes=exp(-abs(sin(4.*a))*radius*182.)*exp(-radius*17.);
    float fine=exp(-abs(cos(4.*a))*radius*352.)*exp(-radius*32.);
    float haze=exp(-radius*8.)*.147+exp(-radius*42.)*.91;
    float iris=1.-smoothstep(.0,.013,radius);
    return (haze+spokes*1.42+fine*.46+iris*4.3)*uSunDisc.z*visible/13.
      *vec3(1.,.681,.36)*(1.-smoothstep(.27,.422,radius));
  }
  vec3 lens(){
    vec3 c=texture2D(uSource,v).rgb;
    if(uIris.x<=0.)return c;
    float z=eyeDepth(v);
    float radius=min(.005,abs(1./z-1./uIris.y)*.013*uIris.x);
    if(radius<.14*uTexel.y)return c;
    float weight=1.;
    for(int i=0;i<9;i++){
      float k=float(i)+1.;
      float angle=k*2.39996;
      vec2 coord=v+sqrt(k)*.33333*radius*vec2(cos(angle)/uSunDisc.w,sin(angle));
      float w=smoothstep(.57*z,.96*z,eyeDepth(coord));
      c+=w*texture2D(uSource,coord).rgb;weight+=w;
    }
    return c/weight;
  }
  vec3 softTap(sampler2D src,vec2 span){
    return .2*(texture2D(src,v).rgb+texture2D(src,v+span).rgb+texture2D(src,v-span).rgb+
      texture2D(src,v+vec2(-span.x,span.y)).rgb+texture2D(src,v+vec2(span.x,-span.y)).rgb);
  }
  vec2 filteredLight(){
    float d=eyeDepth(v);
    vec2 total=vec2(0.);
    float weight=.00001;
    for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
      vec2 q=v+vec2(float(x),float(y))*uTexel*1.85;
      vec3 term=texture2D(uScatter,q).xyz;
      float w=1./(1.+abs(term.z-d)*27./max(.12,d));
      total+=w*term.xy;
      weight+=w;
    }
    return total/weight;
  }
  // Depth-aware reconstruction of *both* radiance and spectral
  // transmittance. A foreground twig must not borrow a distant cloud.
  vec3 integrateAir(vec3 source){
    float depth=eyeDepth(v);
    ivec2 size=textureSize(uTransmission,0);
    vec2 pixel=v*vec2(size)-.5;
    ivec2 center=ivec2(floor(pixel+.5));
    vec3 sum=vec3(0.);
    float weight=0.;
    for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){
      ivec2 id=clamp(center+ivec2(i,j),ivec2(0),size-ivec2(1));
      vec4 T=texelFetch(uTransmission,id,0);
      vec3 L=texelFetch(uMedium,id,0).rgb;
      vec2 delta=pixel-vec2(id);
      float gap=abs(T.w-depth)/max(.12,depth);
      float w=exp(-1.48*dot(delta,delta))/(1.+gap*gap*2500.);
      float ratio=clamp(depth/max(T.w,.01),.015,3.);
      vec3 through=pow(max(T.xyz,vec3(.00001)),vec3(ratio));
      L*=clamp((1.-through)/max(vec3(.00001),1.-T.xyz),vec3(.0),vec3(2.));
      sum+=w*(source*through+L);
      weight+=w;
    }
    return sum/max(.00000001,weight);
  }
  // Luminance-aware shoulder, preserving hue at highly reflective edges.
  vec3 develop(vec3 color){
    vec3 c=max(vec3(0.),color-.003);
    float peak=max(max(c.r,c.g),c.b);
    float shoulder=max(0.,peak-.56);
    float mapped=min(.56,peak)+.44*shoulder/(.44+shoulder);
    c*=mapped/max(.00001,peak);
    c=mix(c,vec3(mapped),.38*(1.-exp(-shoulder*.9)));
    c=pow(max(c,vec3(0.)),vec3(1./2.2));
    float l=dot(c,vec3(.2126,.7152,.0722));
    c=mix(vec3(l),c,uTone.z);
    c=.405*pow(max(c/.405,vec3(0.)),vec3(mix(1.,uTone.y,1.-smoothstep(.3,.87,l))));
    return c;
  }
  void main(){
    bool developed=uFilmPass>1.5;
    vec3 raw=developed?texture2D(uSource,v).rgb:lens();
    vec2 visibility=vec2(1.,0.);
    if(!developed&&uCalibrated<1.)visibility=filteredLight();
    vec3 scatter=visibility.y*(uLight*vec3(.52,.55,.62));
    vec3 blur=vec3(0.);
    if(uFinish.x>0.)blur=softTap(uBloom0,uTexel*2.)*.34+softTap(uBloom1,uTexel*5.3)*.37+softTap(uBloom2,uTexel*11.)*.29;
    if(uBounceStrength>.001){
      float z=eyeDepth(v);
      vec3 bounce=vec3(0.);
      float mass=.0001;
      for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
        vec4 sampleValue=texture2D(uIndirect,v+vec2(float(x),float(y))*uTexel*2.54);
        float w=1./(1.+abs(sampleValue.w-z)*58./max(.2,z));
        bounce+=sampleValue.rgb*w;mass+=w;
      }
      raw+=bounce/mass*min(vec3(1.),.28+sqrt(max(raw,vec3(.0))))*uBounceStrength;
    }
    vec3 c=raw;
    if(!developed&&uCalibrated<1.)c=(uSkyField.w>.5?raw*visibility.x:airPath(raw*visibility.x))+scatter+diffraction();
    if(uHasMedium>1.5)c=integrateAir(c);
    else if(uHasMedium>.5){
      vec4 mist=texture2D(uMedium,v);
      c=c*(1.-mist.w)+mist.rgb;
    }
    // The path-traced samples already include fog and indirect transport.
    c=mix(c,raw,uCalibrated);
    // A film sub-sample carries its own depth, occlusion, atmosphere
    // and lens pose. Accumulate HDR *before* bloom, grain and display.
    if(uFilmPass>.5&&!developed){gl_FragColor=vec4(max(c,vec3(0.)),1.);return;}
    c+=blur*(.133*uFinish.x);
    vec2 p=v-.5;c*=1.-uFinish.y*1.47*dot(p,p);
    c*=uTone.x*mix(vec3(1.),uTone.w>=0.?vec3(1.24,1.,.78):vec3(.8,.97,1.25),abs(uTone.w));
    if(uAgX>0.){
      vec3 film=pow(max(AgXToneMapping(c),vec3(0.)),vec3(1./2.2));
      float l=dot(film,vec3(.2126,.7152,.0722));
      if(uCalibrated>0.&&uTone.z<1.){
        float mono=measured(dot(c,vec3(.2126,.7152,.0722)));
        l=mix(l,mono,uCalibrated);
      }
      film=mix(vec3(l),film,uTone.z);
      film=.405*pow(max(film/.405,vec3(0.)),vec3(uTone.y));
      c=mix(develop(c),film,uAgX);
    }else c=develop(c);
    float luma=dot(c,vec3(.2126,.7152,.0722));
    float low=1.-smoothstep(.08,.56,luma),high=smoothstep(.38,.93,luma);
    // Operate on developed colors. Preserve luminance when splitting the
    // shadows and highlights, with no change to older shots at neutral.
    float balance=low*uSplit.x+high*uSplit.y;
    c+=vec3(.13,-.017,-.214)*balance*min(luma,.74);
    c+=uSplit.z*low;
    c+=.011*uSplit.w*(hash(gl_FragCoord.xy)-.5);
    gl_FragColor=vec4(clamp(c,0.,1.),1.);
  }`;

function target(filter=THREE.LinearFilter) {
  return new THREE.WebGLRenderTarget(8,8,{depthBuffer:false,type:THREE.HalfFloatType,minFilter:filter,magFilter:filter});
}
const pair=()=>({value:new THREE.Vector2()});
export function createInteriorOptics(daylight){
  const indirectBuffer=target(),occlusion=target(THREE.NearestFilter),bloom=[target(),target(),target()];
  const scene=new THREE.Scene(),ortho=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  const U={...daylight.uniforms,...airUniforms(),uFilmPass:{value:0},uOpticalTaps:{value:[16,24,22]},uSplit:{value:new THREE.Vector4()},uCurve:{value:null},uCalibrated:{value:0},uIndirect:{value:indirectBuffer.texture},uBounceReach:{value:1},uBounceStrength:{value:0},uAgX:{value:0},uMedium:{value:null},uTransmission:{value:null},uHasMedium:{value:0},toneMappingExposure:{value:1},
    uSunDisc:{value:new THREE.Vector4()},uIris:pair(),uClip:pair(),uTexel:pair(),uLens:{value:1},uStrength:pair(),uOffset:pair(),uFinish:pair(),uThreshold:{value:0},
    uSource:{value:null},uDepth:{value:null},uShadow:{value:null},uScatter:{value:occlusion.texture},
    uUnproject:{value:new THREE.Matrix4()},uLightClip:{value:new THREE.Matrix4()},uTone:{value:new THREE.Vector4()},
    uSun:{value:new THREE.Vector3()},uLight:{value:new THREE.Color()}
  };
  bloom.forEach((t,i)=>U['uBloom'+i]={value:t.texture});
  function shader(fragmentShader){
    return new THREE.ShaderMaterial({uniforms:U,vertexShader:quadVertex,fragmentShader,depthTest:false,depthWrite:false});
  }
  const indirectPass=shader(indirect),lightPass=shader(atmosphere),glarePass=shader(downsample),filmPass=shader(grade);
  const quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),lightPass);
  scene.add(quad);
  function queue(renderer,model){
    const previous=renderer.getRenderTarget();
    const compile=m=>{quad.material=m;renderer.compile(scene,ortho);};
    try{
      compile(lightPass);
      if(model.bounceLight>0)compile(indirectPass);
      if(model.bloom>0)compile(glarePass);
      renderer.setRenderTarget(null);
      compile(filmPass);
    }finally{renderer.setRenderTarget(previous);}
  }
  function draw(renderer,source,depth,camera,key,model,time=0,medium=null,projector=null,output=null,pass=0,live=false){
    U.uOpticalTaps.value=live?[10,14,12]:[16,24,22];
    U.uFilmPass.value=pass;
    U.uCalibrated.value=projector?model.rayLight:0;
    U.uCurve.value=projector?.curve||null;
    U.uHasMedium.value=medium?.transmission?2:medium?1:0;
    U.uTransmission.value=medium?.transmission||null;U.uMedium.value=medium?.scatter||medium;
    updateAir(U,camera,model,time);
    U.uAgX.value=model.agx||0;
    const {width,height}=source;
    U.uClip.value.set(camera.near,camera.far);
    U.uLens.value=.5*camera.projectionMatrix.elements[5]*height;
    U.uUnproject.value.copy(camera.projectionMatrixInverse);
    U.uDepth.value=depth;
    U.uTexel.value.set(1/width,1/height);
    U.uStrength.value.set(model.occlusion,model.environment&&!model.daylight&&key.shadow.map?model.shafts:0);
    U.uSun.value.subVectors(key.position,key.target.position).transformDirection(camera.matrixWorldInverse);
    const uv=U.uSun.value.clone().applyMatrix4(camera.projectionMatrix);
    const inFrame=(model.environment||model.daylight)&&U.uSun.value.z<0&&Math.abs(uv.x)<1&&Math.abs(uv.y)<1;
    U.uSunDisc.value.set(.5+.5*uv.x,.5+.5*uv.y,inFrame?model.diffraction:0,width/height);
    U.uIris.value.set(pass&&model.pupilMM?0:model.defocus,model.focusDistance);
    U.uLight.value.copy(key.color);
    U.uLightClip.value.multiplyMatrices(key.shadow.matrix,camera.matrixWorld);
    U.uShadow.value=key.shadow.map?.texture;
    U.uSplit.value.set(model.shadowTint||0,model.highlightTint||0,model.blackLevel||0,model.filmGrain??1);
    U.uTone.value.set(model.exposure,model.contrast,model.saturation,model.temperature);
    U.uFinish.value.set(pass===1?0:model.bloom,model.vignette);
    if(pass!==2&&U.uCalibrated.value<1){
      occlusion.setSize(Math.ceil(width/2),Math.ceil(height/2));
      quad.material=lightPass;renderer.setRenderTarget(occlusion);renderer.render(scene,ortho);
    }
    U.uBounceStrength.value=pass===2?0:(model.bounceLight||0)*(1.-U.uCalibrated.value);
    if(U.uBounceStrength.value>.001){
      U.uBounceReach.value=model.bounceReach;
      indirectBuffer.setSize(Math.ceil(width*.5),Math.ceil(height*.5));
      U.uSource.value=source.texture;
      quad.material=indirectPass;renderer.setRenderTarget(indirectBuffer);renderer.render(scene,ortho);
    }
    let prev=source;
    quad.material=glarePass;
    if(pass!==1&&model.bloom>0)for(const [i,t] of bloom.entries()){
      const size=i===0?4:2;
      t.setSize(Math.max(1,Math.ceil(prev.width/size)),Math.max(1,Math.ceil(prev.height/size)));
      U.uSource.value=prev.texture;
      U.uOffset.value.set(1.37/prev.width,1.37/prev.height);
      U.uThreshold.value=i===0?.83:0;
      renderer.setRenderTarget(t);renderer.render(scene,ortho);prev=t;
    }
    U.uSource.value=source.texture;
    quad.material=filmPass;renderer.setRenderTarget(output);renderer.render(scene,ortho);
  }
  return {draw,queue,dispose(){
    indirectPass.dispose();indirectBuffer.dispose();occlusion.dispose();bloom.forEach(t=>t.dispose());quad.geometry.dispose();
    for(const m of [lightPass,glarePass,filmPass])m.dispose();
  }};
}
