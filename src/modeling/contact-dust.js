import { contactField } from './contact-shaders.js';
import { grainFlight } from './grain-flight.js';

// A surface is not an emitter nozzle. Preserve its actual shading at the
// fracture, then transport grains, laminae and a few specular facets together.
// Every tracer has a different clock. Its rest point and the recorded
// release impulse stay fixed from detachment to dissipation.
export const dustVertex=contactField+`
uniform vec4 uContactFlow,uPatina;
uniform float uPrint,uPrintLight;
uniform mat4 uContactLens;
uniform vec3 uContactGrain;
uniform vec2 uContactDensity;
#ifdef CONTACT_SENSOR
  uniform sampler2D uFirst,uFar,uRadiance;
  uniform mat4 uCameraToHome,uRay;
#else
  uniform float uRestArea;
  attribute vec4 aTint;
  attribute vec3 aNormal;
#endif
attribute float aSeed;
varying vec3 vFlux;
varying vec4 vFacet;
varying vec2 vGrain;
const float TAU=6.2831853;
${grainFlight}
vec3 random3(float s){
  vec3 p=fract(vec3(s)*vec3(.1031,.11369,.13787));
  p+=dot(p,p.yxz+19.19);
  return fract((p.xxy+p.yzz)*p.zyx);
}
void main(){
  gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=1.;
  vFlux=vec3(0.);vFacet=vec4(0.);vGrain=vec2(0.);
  vec3 home,source;
  float area,edgeWeight=0.;
  vec3 a=random3(289.2*aSeed+6.);
  vec3 b=random3(821.71*aSeed+.31);
  vec3 c=random3(109.1*aSeed+48.);
  float life=uFlight.y*(.57+.43*c.z);
  // Compute the birth stamp directly from the cycle index. Subtracting
  // two advancing clocks can otherwise flicker across a history boundary.
  float born=life*(floor(a.y+uContactClock/life)-a.y);
  float age=max(0.,uContactClock-born);
  float f=age/life;
  int i=birthSlot(born);
  vec4 site=texelFetch(uHistory,ivec2(i,0),0);
  if(site.w<=.016)return;
  #ifdef CONTACT_SENSOR
    // A fixed R2 sequence is stratified across this birth's visible
    // footprint. Subsequent brush motion has no effect on its sampling.
    vec4 region=texelFetch(uHistory,ivec2(i,2),0);
    if(min(region.z,region.w)<=0.)return;
    uvec2 bits=(uint(gl_VertexID)+1u)*uvec2(3242174889u,2447445414u);
    vec2 uv=region.xy+region.zw*(vec2(bits)*(1./4294967296.));
    ivec2 dims=textureSize(uFirst,0);
    ivec2 texel=min(ivec2(uv*vec2(dims)),dims-1);
    vec4 sampleHit=texelFetch(uFirst,texel,0);
    float rayZ=sampleHit.w;
    if(rayZ<=0.||rayZ>=65500.||texelFetch(uFar,texel,0).w<=rayZ*1.00001)return;
    vec3 dir=normalize((uRay*vec4(uv*2.-1.,0.,1.)).xyz);
    home=(uCameraToHome*vec4(dir*rayZ,1.)).xyz;
    source=texture2D(uRadiance,uv).rgb;
    // Neighbouring ray distances mark silhouettes, eave edges and the
    // voids between a grille's individual slats. Never add detail in sky.
    float heightDelta=0.;
    for(int k=0;k<4;k++){
      ivec2 delta=k<2?ivec2(k*2-1,0):ivec2(0,k*2-5);
      float z=texelFetch(uFirst,clamp(texel+delta,ivec2(0),dims-1),0).w;
      heightDelta=max(heightDelta,abs(z-rayZ));
    }
    edgeWeight=smoothstep(.007,.075,heightDelta/uContactBody.x);
    area=uFlight.x*region.z*region.w;
  #else
    if(aTint.a<.004)return;
    home=position;
    source=aTint.rgb*(.15+.76*max(.0,dot(aNormal,normalize(uContactAxis+uContactTear.xyz))));
    edgeWeight=pow(1.-abs(dot(aNormal,uContactAxis)),2.);
    // For a free camera use the projected area per barycentric site.
    // The determinant and inverse-transpose cancel the normal-axis scale
    // even on non-uniformly scaled instances.
    vec3 eyeHome=(modelViewMatrix*vec4(home,1.)).xyz;
    if(eyeHome.z>=-.001)return;
    float pixels=540.*projectionMatrix[1][1]/(-eyeHome.z);
    vec3 surfaceNormal=normalMatrix*aNormal;
    float incident=abs(dot(surfaceNormal,normalize(eyeHome)));
    float jacobian=abs(determinant(mat3(modelViewMatrix)))*max(incident,.085*length(surfaceNormal));
    area=uRestArea*jacobian*pixels*pixels;
  #endif
  vec4 hit,launch;
  if(!originAt(i,site,home,hit,launch))return;
  float pressure=contactEnergyAt(home,hit,born);
  if(pressure<.086)return;
  vec3 u=normalize(cross(uContactTear.xyz,uContactAxis));
  vec3 v=normalize(cross(uContactAxis,u));
  vec2 wind=uContactFold.xy;
  float stayInside=1.;
  // Steer by this patch's actual projected centre, never by the frame
  // coordinates of a displaced speck. An optional inward turn leaves room
  // for the ink to unfold when the touched surface is close to the edge.
  if(uContactFold.z>0.){
    vec3 origin=home-hit.xyz*uContactBody.x;
    vec4 clip=uContactLens*vec4(origin,1.);
    vec2 center=clip.xy/max(clip.w,.0001);
    float inward=uContactFold.z*smoothstep(.18,.566,sign(wind.x)*center.x);
    float angle=acos(clamp(wind.x,-1.,1.));
    angle=mix(angle,3.14159265-angle,inward);
    float slope=1.-.71*uContactFold.z*smoothstep(.18,.79,sign(wind.y)*center.y);
    wind=normalize(vec2(cos(angle),sin(angle)*slope*(wind.y<0.?-1.:1.)));
    // Attenuate the whole fold continuously, rather than clamping escaped
    // points to a straight line along the border. Use the main lens in all
    // passes so the reflection carries exactly the same motion.
    vec4 up=uContactLens*vec4(v*uContactBody.x,0.);
    float projected=abs(up.y-center.y*up.w)/max(.0001,clip.w);
    float room=(1.-sign(wind.y)*center.y)/max(.00001,projected);
    float need=1.02+uContactFold.w*.58+uContactFlow.x*(abs(wind.y)+.09);
    float reach=smoothstep(.31,1.17,room/need);
    stayInside=mix(1.,mix(.46,1.,reach),uContactFold.z);
  }
  vec3 dx=u*wind.x+v*wind.y;
  vec3 dy=v*wind.x-u*wind.y;
  vec3 dz=uContactAxis;
  vec3 q=vec3(dot(hit.xyz,dx),dot(hit.xyz,dy),dot(hit.xyz,dz));
  float r=uContactBody.x;
  vec3 place=vec3(dot(home,dx),dot(home,dy),dot(home,dz))/r;
  vec3 impulse=vec3(dot(launch.xyz,dx),dot(launch.xyz,dy),dot(launch.xyz,dz))*uFlight.z;
  float time=uContactClock*(.47+.72*uContactFlow.w);
  float coherence=uPatina.w;
  float flake=smoothstep(1.-uPatina.z,1.0001,c.y);
  float grainWind=1.18*sqrt(uContactFlow.w);
  vec4 tissue=windAt(place*vec3(2.4,3.7,2.1)+vec3(0.,-.92,.67)*born);
  vec4 detailAir=windAt(place*vec3(6.3,8.4,6.8)-vec3(.68,.33,.18)*born);
  float packet=smoothstep(-.17,.33,tissue.w+.47*detailAir.w+.163*tissue.y);
  float rim=smoothstep(.18,.36,pressure)*(1.-smoothstep(.42,.88,pressure));
  float staying=1.-smoothstep(.0,.04,a.z-.29*uContactGrain.y);
  float individual=step(a.x,mix(.98,.11,coherence));
  float spread=uContactFold.w*(.77+.42*individual);
  float ratio=mix(1.,.36+.39*c.x,staying);
  float gas=mix(.92+.19*packet,.53+.65*b.y,individual);
  float pulse=1.02-.14*launch.w;
  float passage=uContactFlow.x;
  float rate=.89*passage*grainWind*gas*ratio*pulse/(.25+.85*uContactDensity.x);
  if(uPatina.x>0.)rate*=.27+.93*(1.+floor(b.y*uPatina.x))/uPatina.x;
  vec3 kick=vec3(.54,.05,.32)+.36*q+.24*tissue.xyz*spread;
  kick.xy+=uContactFlow.y*vec2(-q.y,q.x)*1.86;
  kick+=(b-.5)*spread*mix(.13,1.73,individual);
  kick.z=max(.1,kick.z);
  vec3 velocity=rate*kick+impulse*(.36+.78*individual);
  float drag=mix(8.6,2.17,clamp(flake*.76+.41*individual,0.,1.));
  float fall=.83*flake*individual+.25*flake-.16*packet;
  vec3 p=advect(place,q,velocity,age,life,rate,born,drag,spread,wind.yx,fall);
  vec3 delta=(p.x*dx+p.y*dy+p.z*dz)*stayInside;
  vec3 pos=home+r*(delta+dz*(.006+.034*smoothstep(.0,.12,f)));
  vec4 eye=modelViewMatrix*vec4(pos,1.);
  if(eye.z>=-.001)return;
  gl_Position=projectionMatrix*eye;
  float mag=clamp(uContactSheen.w/1080.,.48,3.);
  float grain=uContactSheen.x;
  float lit=dot(source,vec3(.2126,.7152,.0722));
  float pigment=smoothstep(.032,.47,lit);
  float glint=pow(max(0.,sin(time*(1.7+b.z)+TAU*a.y+3.1*f)),9.)*pow(c.z,8.);
  float diffuse=step(b.x,.18)*smoothstep(.11,.63,f);
  float size=grain*(1.03+.91*b.y+.93*pow(b.z,11.)+flake*1.4+diffuse*6.7+edgeWeight*.42);
  float depth=clamp(length((modelViewMatrix*vec4(home,1.)).xyz)/(-eye.z),.6,2.);
  float extent=clamp(size*mag*depth,1.15,28.);
  gl_PointSize=extent;
  float angle=TAU*a.x+age*(.21+c.y*1.92)+f*2.;
  vFacet=vec4(cos(angle),sin(angle),flake,diffuse);
  float envelope=smoothstep(.14,.41,pressure)*min(1.,uContactBody.z*1.06);
  float stream=smoothstep(.0,.071,f)*(1.-smoothstep(.52,1.,f));
  float detail=clamp(edgeWeight*.93+pigment*.44+smoothstep(.5,3.,lit),0.,1.);
  float strength=stream*envelope*mix(.43,1.69,rim);
  strength*=mix(1.,.09+2.39*packet*packet,coherence);
  float coverage=clamp(area,.012,32.);
  float alpha=strength*coverage*1.26;
  alpha*=.27+detail*1.85;
  alpha*=mix(1.,.02,diffuse)*min(1.,mag*size/extent);
  #ifndef CONTACT_SENSOR
    alpha*=aTint.a;
  #endif
  float bright=smoothstep(.49,.94,.86*b.y+.22*f);
  float ink=clamp(uContactDensity.y*(1.-pigment)*(.16+.76*a.x),0.,1.);
  vec3 silver=mix(uContactEcho,uContactFire,bright);
  vec3 albedo=min(source,vec3(3.));
  vec3 scatter=silver*(.037+.39*bright+glint*4.8);
  float cloak=clamp(uPatina.y*(1.-.51*smoothstep(.015,.58,f)),0.,1.);
  vec3 radiance=mix(scatter,albedo,cloak);
  radiance+=uContactFire*(.017+1.34*glint)*f+uContactFire*(.055+edgeWeight*.29)*staying;
  vFlux=radiance*mix(1.,.03,ink)*uContactSheen.y;
  vGrain=vec2(alpha,clamp(.48+.56*a.x,.41,1.));
  if(uPrint<0.){
    // Ink is deposited, not lit. Occluding rims carry more carbon than
    // a bright plane. Dilute grains conserve their mass as they spread.
    float liquid=step(b.x,.68)*smoothstep(.013,.091,f)*(1.-individual);
    float clot=flake*pow(b.z,16.)*(1.-staying);
    float tone=mix(1.-pigment,.12+.88*pigment,uPrintLight);
    float key=mix(.62,clamp(.081+.73*edgeWeight+.5*tone,.08,1.),uPatina.y);
    float density=1.09*uContactDensity.y*strength*coverage*key;
    float parcelSize=grain*(1.19+1.22*b.y+1.39*pow(b.z,9.)+clot*2.8);
    float diffusion=1.+liquid*(1.38+1.49*c.y+.81*f);
    #ifndef CONTACT_SENSOR
      // Large sparse surface sites must not turn into opaque, glowing
      // discs. Spread wet ink gently and shoulder its optical mass.
      diffusion*=clamp(pow(coverage,.24),1.,1.68);
      density/=1.+.124*coverage;
    #endif
    float width=clamp(parcelSize*depth*mag*diffusion,1.15,49.);
    gl_PointSize=width;
    float strengthAtSource=.61+.49*smoothstep(.17,1.23,length(p));
    float trace=mix(1.01*strengthAtSource,.16+1.39*edgeWeight,staying);
    float dose=density*trace*pow(parcelSize*mag/width,2.);
    dose*=mix(stayInside,1.,staying);
    dose*=mix(1.31,1.84,individual)*mix(1.,1.64,clot);
    #ifndef CONTACT_SENSOR
      dose*=aTint.a;
    #endif
    vFlux=vec3((1.-liquid)*dose,liquid*dose,dose*clot);
    vGrain=vec2(1.,mix(.39+.52*a.x,.98,max(clot,liquid)));
    vFacet.zw=vec2(.65*flake*(1.-clot),max(clot,liquid));
  }
}`;
export const dustFragment=`
uniform sampler2D uSolidDepth;
uniform float uContactSoft,uPrint;
varying vec3 vFlux;
varying vec4 vFacet;
varying vec2 vGrain;
void main(){
  vec2 st=gl_PointCoord*2.-1.;
  vec2 p=vec2(dot(st,vFacet.xy),dot(st,vec2(-vFacet.y,vFacet.x)));
  p.y/=vGrain.y;
  float d=dot(p,p);
  float mask=exp(-d*3.71)*(1.-smoothstep(.65,1.,d));
  float edge=max(abs(p.y)*1.6,abs(p.x-.45*p.y));
  mask=mix(mask,1.-smoothstep(.37,.75,edge),vFacet.z*(1.-vFacet.w));
  if(uContactSoft>0.||uPrint<0.){
    float z=texelFetch(uSolidDepth,ivec2(gl_FragCoord.xy),0).r;
    mask*=smoothstep(0.,max(.00001,uContactSoft),z-1./gl_FragCoord.w);
  }
  if(uPrint<0.){
    gl_FragColor=vec4(vFlux*mask*(-uPrint),0.);
    return;
  }
  float alpha=(1.-uPrint)*(1.-exp(-vGrain.x*mask));
  gl_FragColor=vec4(vFlux*alpha,alpha);
}`;
