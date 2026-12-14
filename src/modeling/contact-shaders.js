import { CONTACTS } from '../core/surface-response.js';

// The beauty pass, shadow pass and both moving layers see exactly the same
// rest-space field. Discard never changes the triangles used to hit-test.
export const contactField=`
uniform vec4 uContactSites[${CONTACTS}];
uniform int uContactCount;
uniform bool uContactSilk,uContactDust;
uniform vec4 uContactTear,uContactFold;
#ifdef CONTACT_WEAVE
  uniform vec2 uContactCrests[${CONTACTS}];
#endif
uniform vec4 uContactBody;
uniform vec3 uContactAxis,uContactFire,uContactEcho;
uniform float uContactClock;
uniform vec4 uContactSheen;
float contactHash(vec3 p){
  p=fract(p*.1031);p+=dot(p,p.yxz+33.33);
  return fract((p.x+p.y)*p.z);
}
float contactNoise(vec3 p){
  vec3 i=floor(p);vec3 r=fract(p);r=r*r*(3.-2.*r);
  vec3 e=vec3(1.,0.,0.);
  return mix(mix(mix(contactHash(i),contactHash(i+e.xyy),r.x),mix(contactHash(i+e.yxy),contactHash(i+e.xxy),r.x),r.y),
             mix(mix(contactHash(i+e.yyx),contactHash(i+e.xyx),r.x),mix(contactHash(i+e.yxx),contactHash(i+e.xxx),r.x),r.y),r.z);
}
vec4 contactSample(vec3 p,out vec2 front){
  front=vec2(0.);
  vec3 delta=vec3(0.);
  float weight=0.,sum=0.;
  for(int i=0;i<${CONTACTS};i++){
    if(i>=uContactCount)break;
    vec4 site=uContactSites[i];
    vec3 d=(p-site.xyz)/uContactBody.x;
    vec3 scaled=d+(uContactBody.y-1.)*dot(uContactAxis,d)*uContactAxis;
    float w=site.w*max(0.,1.-dot(scaled,scaled));
    weight=max(weight,w);
    float f=w*w*w*w;
    delta+=d*f;sum+=f;
    #ifdef CONTACT_WEAVE
      front+=f*uContactCrests[i];
    #endif
  }
  front/=max(1.e-7,sum);
  return vec4(delta/max(1.e-7,sum),weight);
}
vec4 contactAt(vec3 p){
  vec2 unused;
  return contactSample(p,unused);
}
float contactEnergyAt(vec3 p,vec4 fieldSample,float time){
  vec3 q=p/uContactBody.x;
  if(uContactDust){
    vec3 a=normalize(cross(uContactTear.xyz,uContactAxis));
    vec3 b=normalize(cross(uContactAxis,a));
    vec2 d=vec2(dot(fieldSample.xyz,a),dot(fieldSample.xyz,b));
    vec2 wind=uContactFold.xy;
    float x=dot(d,wind),y=dot(d,vec2(-wind.y,wind.x));
    // Faults belong to the rest material, not to a moving cursor stamp.
    // A broad shear breaks the round footprint. The last two scales eat
    // into the exposed edge instead of dithering a disc of solid faces.
    float crack=contactNoise(q*vec3(2.6,2.1,2.8)+8.)-.5;
    q.y+=crack*.17+q.x*.09;
    float plume=contactNoise(q*vec3(3.5,8.4,4.1)+crack*.67)-.5;
    float crust=contactNoise(q*vec3(10.,23.,12.)+plume*1.17)-.5;
    float chip=contactNoise(q*vec3(39.,51.,42.)+crust*.67)-.5;
    float fold=y-.29*x+.12*sin(3.*x)-crack*.28;
    vec2 face=vec2(dot(q,a),dot(q,b));
    float across=dot(face,vec2(-wind.y,wind.x));
    vec3 fibers=vec3(dot(face,wind),across+.16*plume+.21*crack,dot(q,uContactAxis));
    float split=contactNoise(fibers*vec3(2.7,15.3,2.1))-.5;
    float base=fieldSample.w*max(0.,1.-uContactTear.w*(.79*fold*fold-.12*x));
    float edgeTime=contactNoise(fibers*vec3(3.5,6.2,2.4)+time*vec3(-.57,.31,.22))-.5;
    float grain=(crack*.72+plume*.61+crust*.42+chip*.28+split*.72*uContactTear.w+.21*edgeTime)*uContactBody.w;
    return clamp(base+min(1.,base*4.)*grain*(1.15-.54*base),0.,1.);
  }
  if(uContactSilk){
    // Pull the fracture across the material grain, not along the entire
    // circumference of a sphere. This can only REDUCE the hit footprint.
    vec3 side=normalize(cross(uContactTear.xyz,uContactAxis));
    vec3 down=normalize(cross(uContactAxis,side));
    vec2 d=vec2(dot(fieldSample.xyz,side),dot(fieldSample.xyz,down));
    vec2 along=uContactFold.xy;
    float x=dot(d,along),y=dot(d,vec2(-along.y,along.x));
    float band=y-.21*x-.076*sin(3.7*x+1.39*fieldSample.z);
    float cut=clamp(uContactTear.w*(1.42*band*band+.09*x),0.,1.);
    float core=fieldSample.w*(1.-cut);
    // Fine strata follow the part even when the viewer moves.
    float bend=contactNoise(q*vec3(2.2,3.6,2.3))-.5;
    q.y+=.12*bend+.13*q.x;
    float fault=contactNoise(q*vec3(2.5,11.,3.6)+6.1)-.5;
    float fiber=contactNoise(q*vec3(4.4,48.,7.3)+bend*2.1)-.5;
    float grain=contactNoise(q*29.+fault*2.3)-.5;
    float breakup=(.69*bend+.86*fault+.39*fiber+.37*grain)*uContactBody.w;
    float striation=contactNoise(q*vec3(1.35,29.,2.6)+fault*1.36)-.5;
    breakup+=uContactTear.w*uContactBody.w*striation*.51;
    return clamp(core+breakup*min(1.,core*4.)*(1.04-.46*core),0.,1.);
  }
  float clumps=contactNoise(q*4.7+9.)-.5;
  float flecks=contactNoise(q*18.+clumps*1.7)-.5;
  float breaker=(clumps*.88+flecks*.42)*uContactBody.w;
  return clamp(fieldSample.w+breaker*min(1.,fieldSample.w*3.7),0.,1.);
}
float contactEnergy(vec3 p,vec4 fieldSample){
  return contactEnergyAt(p,fieldSample,uContactClock);
}
`;

export function installErosion(material,shared,shadow=false){
  const before=material.onBeforeCompile;
  const key=material.customProgramCacheKey();
  material.customProgramCacheKey=()=>key+':contact-10:'+Number(shadow);
  material.onBeforeCompile=function(shader,renderer){
    before.call(this,shader,renderer);
    Object.assign(shader.uniforms,shared);
    shader.vertexShader='uniform mat4 uContactLocal;varying vec3 vContactHome;\n'+shader.vertexShader.replace(
      '#include <project_vertex>',`
      vec4 homePoint=vec4(transformed,1.);
      #ifdef USE_BATCHING
        homePoint=batchingMatrix*homePoint;
      #endif
      #ifdef USE_INSTANCING
        homePoint=instanceMatrix*homePoint;
      #endif
      vContactHome=(uContactLocal*modelMatrix*homePoint).xyz;
      #include <project_vertex>`);
    shader.fragmentShader='varying vec3 vContactHome;\n'+contactField+shader.fragmentShader.replace(
      '#include <alphatest_fragment>',`
      #include <alphatest_fragment>
      vec3 contactGlow=vec3(0.);
      if(uContactCount>0){
        vec4 cl=contactAt(vContactHome);
        if(cl.w>.0001){
          vec3 cell=vContactHome/uContactBody.x;
          float energy=contactEnergy(vContactHome,cl);
          float dust=contactHash(floor(cell*252.));
          if(uContactDust){
            float split=smoothstep(.255,.41,energy);
            if(dust<uContactBody.z*split)discard;
            float crease=smoothstep(.14,.34,energy)*(1.-smoothstep(.39,.54,energy));
            float deposit=contactNoise(cell*vec3(9.,25.,12.));
            contactGlow=uContactFire*uContactSheen.y*crease*(.033+.24*deposit*deposit);
          }else if(uContactSilk){
            float fibre=contactNoise(cell*vec3(33.,111.,61.));
            float dissolve=smoothstep(.19,.43,energy+.11*(fibre-.5));
            if(dust<uContactBody.z*dissolve)discard;
            float rim=smoothstep(.08,.4,energy)*(1.-smoothstep(.43,.71,energy));
            float gleam=contactNoise(cell*vec3(3.6,16.,4.2)+vec3(uContactClock*.28,0.,0.));
            vec3 hue=mix(uContactEcho,uContactFire,smoothstep(.16,.53,gleam));
            contactGlow=hue*rim*(.02+pow(gleam,4.)*.41+.35*smoothstep(.22,.34,energy))*uContactSheen.y;
          }else{
            float erosion=uContactBody.z*smoothstep(.09,.62,energy);
            if(dust<erosion)discard;
            float spark=smoothstep(.865,1.,dust);
            float stratum=contactNoise(cell*6.+vec3(uContactClock*.14,0.,0.));
            float heat=smoothstep(.01,.41,energy)*(.06+spark*2.18);
            contactGlow=mix(uContactEcho,uContactFire,smoothstep(.23,.66,stratum))*heat*uContactSheen.y;
          }
        }
      }`);
    if(!shadow)shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',
      'outgoingLight+=contactGlow;\n#include <opaque_fragment>');
  };
}

export const grainVertex=contactField+`
uniform vec4 uContactFlow;
uniform vec3 uContactUp,uContactWake;
attribute vec4 aTint;
attribute vec3 aNormal;
attribute float aSeed;
#ifdef CONTACT_LINES
  attribute vec3 aHome;
#endif
varying vec3 vEnergy;
varying float vSlope;
varying vec2 vVector;
vec3 spin(vec3 src,vec3 axis,float angle){
  float co=cos(angle),si=sin(angle);
  return co*src+si*cross(axis,src)+(1.-co)*axis*dot(src,axis);
}
vec3 path(vec3 rel,vec3 normal,vec3 h,float u,float tick,float az,float travel){
  vec3 axis=uContactAxis;
  vec3 side=normalize(cross(uContactUp,axis));
  vec3 up=normalize(cross(axis,side));
  vec3 plane=vec3(dot(rel,side),dot(rel,up),dot(rel,axis));
  float cycle=tick+plane.y*2.9+plane.x*1.31+plane.z*.96;
  float orbit=tick*.45;
  // Two counterpoised streams peel away from distinct regions. Their
  // phase comes from rest coordinates, so adjacent eaves remain legible.
  float band=plane.y*.8+plane.x*.48+.15*sin(plane.z*2.+tick*.41);
  float branch=band+.065*(h.z-.5)>=0.?1.:-1.;
  float offset=sin(plane.y*5.+plane.x*3.+plane.z*1.8+tick*.42);
  float phase=az*u+orbit+.52*offset;
  vec3 curl=spin(rel,axis,az*u*(.69+.13*sin(cycle)));
  float arc=phase+.33*sin(tick*.71)+.31*abs(band)+.27*plane.z;
  float altitude=sin(arc)*.72+.19*cos(arc*2.);
  vec3 transport=(side*(1.37*cos(arc)+.32*sin(arc))+up*altitude)*branch;
  transport+=.31*axis*(.8+sin(arc*1.13+branch*.7));
  float brush=smoothstep(.04,.86,u);
  float roll=smoothstep(.02,.84,u);
  float gap=(.46+.39*travel+.055*h.y);
  vec3 twist=transport*(.58+.33*roll)*gap;
  vec3 drift=up*uContactFlow.z*(.42+.73*travel)+uContactWake*(.55+.62*travel);
  vec3 ribbon=twist+(normal*.145+axis*(.25+.16*sin(phase*1.5)))*roll;
  vec3 flake=(h-.5)*(.025+.34*travel*travel);
  vec3 advection=side*cos(plane.y*4.+cycle)*.076+up*sin(plane.x*5.-tick*.76)*.07;
  vec3 translated=rel+(curl-rel)*.69;
  translated=mix(translated,.26*curl+uContactFlow.x*ribbon,brush*.9);
  return translated-rel+u*((flake+advection+normal*.06)*uContactFlow.x+drift);
}
void main(){
  #ifdef CONTACT_LINES
    vec3 rest=aHome;
  #else
    vec3 rest=position;
  #endif
  vEnergy=vec3(0.);vSlope=1.;vVector=vec2(1.,0.);
  vec4 exposure=contactAt(rest);
  if(exposure.w<.003||aTint.a<.002){
    gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=1.;return;
  }
  float energy=contactEnergy(rest,exposure);
  vec3 h=fract(vec3(aSeed*113.31,aSeed*307.71,aSeed*1573.91));
  float tick=uContactClock*uContactFlow.w;
  float travel=pow(h.x,3.3);
  float mobility=mix(.027,1.13,smoothstep(.26,.95,h.x));
  float amp=smoothstep(.018,.84,energy);
  float age=amp*mobility;
  float az=6.283185*uContactFlow.y*(.79+.12*h.x+.09*h.z);
  float glow=mix(.58,2.85,travel);
  float phase=6.283*h.y+tick*2.35;
  float grade=.51+.38*sin(exposure.y*4.4+exposure.x*3.2+tick*.2)+.38*(h.z-.5);
  vec3 scatterColor=mix(uContactEcho,uContactFire,smoothstep(.18,.52,grade));
  vec3 light=mix(aTint.rgb*.86,scatterColor,.49+.51*smoothstep(.14,.82,h.x));
  light=mix(light,vec3(1.,.94,.84),.74*step(.964,h.y));
  float power=smoothstep(.012,.5,energy)*(.64+.36*sin(phase)*sin(phase))*aTint.a*uContactSheen.y;
  vec3 normal=aNormal;
  if(dot(normal,uContactAxis)<0.)normal=-normal;
  #ifdef CONTACT_LINES
    age=amp*(.93+.26*travel);
    float s=position.x;
    float start=.085+.39*(.5+.5*sin(tick+h.y*5.4));
    float here=age*mix(start,1.,s);
    float shape=sin(3.14159*s);
    vEnergy=light*power*shape*uContactSheen.z*(.075+.23*travel);
  #else
    float here=age;
    // Let the former wall read as a void. Low-mobility grains pick out
    // emerging edges, while the higher-energy strands carry most of the light.
    float dust=mix(.16,1.,smoothstep(.17,.93,h.x));
    vEnergy=light*power*glow*dust;
  #endif
  float metres=uContactBody.x;
  vec3 pos=rest+metres*path(exposure.xyz,normal,h,here,tick,az,travel);
  pos+=uContactAxis*metres*(.002+amp*.011);
  vec4 eye=modelViewMatrix*vec4(pos,1.);
  gl_Position=projectionMatrix*eye;
  #ifndef CONTACT_LINES
    float pix=uContactSheen.w*.5*projectionMatrix[1][1]*metres/max(.001,-eye.z);
    float spark=pow(h.y,17.);
    float base=clamp(.68*pix/102.+.32*uContactSheen.w/900.,.48,3.5);
    float size=base*uContactSheen.x*(1.08+1.25*h.z+spark*3.7)*mix(.72,1.,dust);
    float streak=.025*pix*age*(.28+h.z*.72);
    gl_PointSize=clamp(size+streak,1.,30.);
    vSlope=clamp(size/gl_PointSize,.19,1.);
    vec3 prior=path(exposure.xyz,normal,h,here*.93,tick-.014,az,travel);
    vec3 change=mat3(modelViewMatrix)*(pos-rest-metres*prior);
    vVector=normalize(vec2(.00001+change.x,-change.y));
  #endif
}`;
export const grainFragment=`
uniform sampler2D uSolidDepth;
uniform float uContactSoft;
varying vec3 vEnergy;
varying float vSlope;
varying vec2 vVector;
void main(){
  float fade=1.;
  if(uContactSoft>0.){
    float sceneZ=texelFetch(uSolidDepth,ivec2(gl_FragCoord.xy),0).r;
    float separation=sceneZ-1./gl_FragCoord.w;
    fade=smoothstep(.0,uContactSoft,separation);
  }
  #ifdef CONTACT_LINES
    gl_FragColor=vec4(vEnergy,fade);
  #else
    vec2 p=gl_PointCoord*2.-1.;
    vec2 q=vec2(dot(vVector,p),dot(vec2(-vVector.y,vVector.x),p)/vSlope);
    float d=dot(q,q);
    float alpha=(exp(-d*4.35)*1.57+.21*exp(-d*1.86))*(1.-smoothstep(.61,1.35,d));
    gl_FragColor=vec4(vEnergy,alpha*fade);
  #endif
}`;
