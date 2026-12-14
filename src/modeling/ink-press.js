import * as THREE from 'three';
import { cloudLookup,createCloudBank } from './ink-clouds.js';

// A two-stage print of the *current* lens. No imported paper, matte, sky,
// camera identifiers or object names. The first plate separates values by
// depth; the second lets pigment settle into a fixed, fibrous substrate.
const vertexShader=`
varying vec2 v;
void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}`;

const paper=`
varying vec2 v;
uniform sampler2D uFilm,uFibres;
uniform vec4 uStyle;
uniform float uBlack,uRelief;
uniform vec2 uVapor;
uniform vec3 uPaper;
uniform vec2 uStep;
vec4 noise4(vec2 p){return texture2D(uFibres,(p+.5)/512.)-.5;}
float rice(vec2 p){return noise4(p).r;}
float washNoise(vec2 p){
  const mat2 m=mat2(.83,.56,-.56,.83);
  return .53*rice(p)+.27*rice(2.17*m*p+283.)+.14*rice(4.31*m*m*p)+.08*rice(8.93*m*m*m*p+181.);
}
float gray(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
float valueAt(vec2 p){return gray(texture2D(uFilm,p).rgb);}
`;

const separate=paper+cloudLookup+`
uniform sampler2D uDepth,uFirst,uSecond;
uniform mat4 uInv,uWorld;
uniform vec4 uSpace;
uniform vec2 uSurface;

// Horizon at infinity: evaluate strata along the camera ray, not UV.
// Scumbled rock faces, lost edges in mist and a few dark axe-cut marks.
uniform vec4 uHills;
uniform float uHasSea,uShade;
float crag(vec2 p,float n){
  vec2 q=vec2(p.x+.34*p.y,p.y)*vec2(1.,.42);
  q.x+=.027*rice(q*vec2(18.,9.))+.009*rice(q*54.);
  float chisel=.62*rice(q*vec2(54.,17.)+n)+.27*rice(q*vec2(139.,48.)-n)+.11*rice(q*339.);
  float vein=1.-smoothstep(.0,.054,abs(chisel+.085));
  return .62*chisel+.23*vein+.22*rice(q*vec2(21.,17.));
}
float escarpment(vec2 p,float id,float fold,float cloud){
  vec2 a=vec2(p.x*4.3+id*7.47,id*83.4);
  float bank=rice(a)+.44*rice(a*1.96+3.3)+.19*rice(a*5.3);
  float saddle=smoothstep(-.27,.36,bank);
  float slope=smoothstep(.08,.38,saddle)*.037;
  float stone=crag(p,id*1.445);
  float cut=crag(p*vec2(2.31,1.34)+fold*.019,id*23.8);
  float height=.12*saddle+slope-.079+.058*rice(a*2.43)+.04*rice(a*8.2)
      +.012*rice(a*21.)+.007*rice(a*55.)+.004*rice(a*156.);
  float below=height-p.y+stone*.003+fold*.003;
  float sculpt=0.;
  if(uShade*uBlack>0.){
    // Soft, interrupted clefts respect the angle of each distant slope.
    float drift=washNoise(p*vec2(34.,22.)+id);
    vec2 wall=vec2(p.x+.23*p.y+stone*.023+drift*.033,p.y);
    float vein=rice(wall*vec2(79.,22.)+id);
    float split=rice(wall*vec2(227.,44.)+vein*.45+id);
    float light=smoothstep(-.21,.34,vein+.47*split+.77*stone+drift);
    float crest=below+.008*vein+.0048*split-.003;
    float band=smoothstep(-.002,.002,crest+.0025*cut);
    float foot=smoothstep(-.084,.04,p.y+.041*fold-.045*cloud);
    float side=clamp(.51+.69*light+.51*stone-.56*cloud+.52*cut,.04,1.46);
    float edge=exp(-abs(crest)*182.)*(.34+.64*light);
    float rock=(.21+.72*side)*exp(-max(.0,crest)*6.2);
    sculpt=(band*rock+edge*.31)*foot;
  }
  float band=smoothstep(-.0017,.0017,below);
  float edge=exp(-abs(below)*480.);
  float track=1.-smoothstep(.01,.164,below-.012*cloud);
  float ridge=rice(vec2(29.*p.x+9.*p.y+id+stone*.22,7.2*p.y));
  float pigment=.19+.7*track+.65*stone+.42*fold-.66*cloud+.35*ridge+.32*cut;
  float ink=max(.0,band*pigment+.43*edge)*smoothstep(-.101,.038,p.y+.058*fold-.061*cloud);
  return mix(ink,sculpt,uShade*uBlack*uRelief);
}
float hills(vec3 dir,float fold,float streak){
  float a=atan(dir.x,-dir.z)-uHills.y;
  vec2 p=vec2(atan(sin(a),cos(a)),asin(clamp(dir.y,-1.,1.))-uHills.z);
  float cloud=washNoise(vec2(p.x*8.,p.y*39.)+fold*.31)+.37*streak;
  float far=escarpment(p+vec2(.032,-.039),3.,fold,cloud);
  float mid=escarpment(p*1.42+vec2(.072,.041),2.,fold,cloud);
  float near=escarpment(p*1.75+vec2(-.075,.097),1.,fold,cloud);
  float strata=(.116*far+.197*mid+.27*near)*uHills.x;
  return strata*(1.-smoothstep(2.88,3.14,abs(p.x)));
}
float distanceAt(vec2 p){
  float d=texture2D(uDepth,p).r;
  return uSpace.x*uSpace.y/(uSpace.y+d*(uSpace.x-uSpace.y));
}
#include <packing>
uniform sampler2D uShadow;
uniform mat4 uLightClip;
uniform float uHasLight;
uniform vec3 uDay;
// Rebuild the front normal without crossing a silhouette. A stencil around
// each hit gives the roofs, screen doors and underside different ink values.
vec3 wallNormal(vec3 dir,float z){
  vec2 x=vec2(uStep.x,0.),y=vec2(0.,uStep.y);
  float l=z-distanceAt(v-x),r=distanceAt(v+x)-z;
  float b=z-distanceAt(v-y),t=distanceAt(v+y)-z;
  vec3 dx=vec3(2.*z*uInv[0][0]*x.x,0.,0.)+dir*(abs(l)<abs(r)?l:r);
  vec3 dy=vec3(0.,2.*z*uInv[1][1]*y.y,0.)+dir*(abs(b)<abs(t)?b:t);
  vec3 n=cross(dx,dy);
  if(dot(n,n)<1.e-18)return uWorld[2].xyz;
  return mat3(uWorld)*normalize(n);
}
float sunlight(vec3 pos,vec3 normal){
  if(uHasLight<.5)return 1.;
  vec3 q=(uLightClip*vec4(pos,1.)).xyz;
  if(any(lessThan(q,vec3(.001)))||any(greaterThan(q,vec3(.999))))return 1.;
  float soft=.00017+.00026*(1.-max(.0,dot(normal,uDay)));
  float total=0.;
  vec2 size=1./vec2(textureSize(uShadow,0));
  vec2 arc=vec2(.69,-.09);
  for(int k=0;k<11;k++){
    float z=unpackRGBAToDepth(texture2D(uShadow,q.xy+arc*sqrt(1.+float(k))*size));
    total+=smoothstep(-soft,.00006,z-q.z);
    arc=mat2(-.73737,.67549,-.67549,-.73737)*arc;
  }
  return total/11.;
}
// Short-range occlusion in view space. Reject large jumps in depth so
// the ink in a distant valley cannot cast a halo on a foreground eave.
float recess(vec3 dir,vec3 n,float z){
  vec3 normal=n*mat3(uWorld);
  vec2 ray=vec2(.91,.42);
  float occ=0.;
  float reach=clamp(.006*uSpace.z/(z*uInv[1][1]),.006,.019);
  for(int i=0;i<9;i++){
    vec2 offset=ray*reach*vec2(uStep.x/uStep.y,1.)*(.13+.105*float(i));
    float depth=distanceAt(v+offset);
    vec3 d=(depth-z)*dir+vec3(2.*offset*depth*vec2(uInv[0][0],uInv[1][1]),0.);
    float len=length(d);
    float value=max(.0,dot(normal,d)/max(.00001,len)-.06);
    occ+=value*(1.-smoothstep(.002,.018,len/z));
    ray=mat2(-.73737,.67549,-.67549,-.73737)*ray;
  }
  return clamp(occ*.24,0.,.76);
}
vec2 relief(vec3 w,vec3 dir,float z,float lum){
  vec3 normal=wallNormal(dir,z);
  float open=sunlight(w,normal);
  float cavity=recess(dir,normal,z);
  float face=max(.0,dot(normal,uDay));
  vec3 grazing=normalize(mat3(uWorld)*vec3(.76,.61,.22));
  float side=.5+.5*dot(normal,grazing);
  float lit=smoothstep(.082,.92,lum);
  float exposure=.046+.78*pow(lit,1.14);
  float reflected=exposure*(.29+.52*side+.19*face);
  float direct=(.071+.295*lit+.381*face)*(.52+.48*lit);
  float value=.014+.46*reflected+direct*open+.26*lit*lit*side;
  value*=(.92+.08*side)*(1.-.76*cavity);
  value-=.68*max(.0,value-.66);
  float accent=(.304+.49*open+.28*face)*(.49+.51*side);
  return vec2(clamp(value,.015,.925),clamp(accent*(1.-.54*cavity),.06,1.));
}
// The simulated surface has gravity waves; add the shorter ripples that
// a vertex grid cannot resolve. Locate each impact in world space on the
// very same plane. Only reflected rays refract and take a broken crest.
uniform int uImpactCount;
uniform vec4 uImpact[24];
uniform float uSpread;
vec3 capillary(vec3 w,float ripple,float streak){
  vec3 eye=uWorld[3].xyz;
  vec3 result=vec3(0.);
  vec3 p=eye+(w-eye)*((uSurface.x-eye.y)/(w.y-eye.y));
  for(int i=0;i<24;i++){
    if(i>=uImpactCount)break;
    vec4 impulse=uImpact[i];
    vec2 d=p.xz-impulse.xy;
    float r=length(d),t=impulse.z;
    float radius=uSpread*t;
    float wavelength=.128+.032*t;
    float wave=(r-radius)/wavelength+.069*streak+.054*ripple;
    float crest=1.-smoothstep(.05,.88,wave);
    float envelope=exp(-abs(wave)*.61)*crest*(1.-smoothstep(2.2,5.,t));
    float power=clamp(sqrt(impulse.w*5.3),0.,1.)*smoothstep(0.,.047,t)*envelope/(.95+.62*r);
    vec3 local=vec3(d.x,0.,d.y)*mat3(uWorld)/max(.002,r);
    float phase=6.2831853*wave+2.1*t;
    result.xy+=local.xy*power*sin(phase);
    result.z+=power*(pow(.5+.5*cos(phase),4.)-.17);
  }
  return result;
}
float fracture(vec2 p,float l,float z){
  float dx=distanceAt(p);
  float dy=valueAt(p);
  return max(smoothstep(.001,.018,(dx-z)/z),smoothstep(.03,.42,abs(l-dy))*.78);
}
void main(){
  vec2 px=gl_FragCoord.xy*(1080.*uStep.y);
  vec3 ray=(uInv*vec4(v*2.-1.,0.,1.)).xyz;
  float z=distanceAt(v);
  vec3 eye=ray*(z/-ray.z);
  vec3 w=(uWorld*vec4(eye,1.)).xyz;
  float dist=z/uSpace.z;
  float depth=length(eye);
  float h=w.y-uSurface.x;
  float sky=smoothstep(.89,.995,z/uSpace.y);
  float mirror=uSurface.y*(1.-smoothstep(.013,.046+z*z*.000007,abs(h)));
  float subject=1.-smoothstep(1.08,1.58,dist);
  if(uSpace.w>.5){
    float first=texture2D(uFirst,v).a;
    float second=texture2D(uSecond,v).a;
    subject=step(first*1.00001,second)*(1.-smoothstep(second*.998,second*.99996,depth));
  }
  float l=valueAt(v);
  float local=gray(textureLod(uFilm,v,3.15).rgb);
  float lum=clamp(l+.72*(l-local),0.,1.);
  float left=fracture(v-vec2(uStep.x,0.),l,z);
  float right=fracture(v+vec2(uStep.x,0.),l,z);
  float down=fracture(v-vec2(0.,uStep.y),l,z);
  float up=fracture(v+vec2(0.,uStep.y),l,z);
  float sx=max(right,.86*left),sy=max(up,.78*down);
  float line=max(sx,sy);
  vec2 wind=vec2(px.x,px.y*2.73)*.0029;
  vec2 shift=vec2(uVapor.x*.069,.083*sin(uVapor.x*.41));
  float fold=washNoise(wind);
  float mist=washNoise(wind*1.85+fold*1.63+110.+shift);
  float streak=washNoise(px*vec2(.0016,.039)+.67*mist+shift*2.31);
  float pool=washNoise(px*.022+vec2(fold*.17,fold*.6));
  float space=uStyle.w;
  float level=h/max(.001,uSpace.z);
  float horizon=level+uSurface.y*(.063*fold+.054*mist+.021*streak);
  // Heights and the reflection plane remain in world space. A distant
  // rock can fade out low in the mist, never overprint the eaves.
  float rising=mix(1.,smoothstep(-.053,.081,horizon+.05-.1*space),uSurface.y);
  float light=uBlack*uRelief;
  float positive=.021+.93*pow(smoothstep(.018,.824,lum),.91);
  float dry=mix(1.-smoothstep(.059,.83,lum),positive,light);
  float mass=.111+.862*dry;
  mass+=(.17*pool+.106*streak+.15*mist)*(1.-.41*light);
  mass*=uStyle.y;
  mass=mix(mass,.49+.49*(1.-exp(-max(0.,mass-.49)*2.47)),smoothstep(.49,.58,mass));
  float feet=level+.015*fold+.031*mist+.013*streak;
  float afloat=smoothstep(-.009,.057,feet+.051-.083*space);
  float veil=mix(1.,.012+.988*afloat,uSurface.y);
  float shade=uShade*light;
  float outline=1.;
  if(shade>0.&&subject>.0&&max(sky,mirror)<1.){
    vec2 tone=relief(w,ray/(-ray.z),z,lum);
    mass=mix(mass,tone.x*uStyle.y,shade);
    outline=mix(1.,tone.y,shade);
  }
  float building=clamp(mass,0.,.98)*veil;
  float far=1.-smoothstep(1.,3.7,dist);
  float cuts=crag(px*.00071,47.);
  float cliff=mix(.275,.73,far);
  cliff*=1.-.42*space;
  cliff*=.95+.89*fold+.7*pool+.84*cuts+.41*mist+.32*streak;
  cliff*=mix(.16+.84*sqrt(max(0.,1.-l)),.56+.48*lum,light);
  cliff*=rising*rising;
  cliff+=.38*max(0.,1.-dist)*dry;
  float rock=1.-smoothstep(1.08,1.37,dist);
  cliff=mix(cliff,.043+.65*dry+.24*cuts+.27*pool,rock);
  // Break a mechanically uniform outline into broad, dilute fills and
  // occasional dry, slanted strokes. Preserve each physical relief edge.
  float bristle=washNoise(vec2(px.x-.38*px.y,px.y)*vec2(.193,.014)+pool*.69);
  float grain=clamp(.39+.78*bristle+.68*pool+.65*fold,0.,1.);
  building*=1.-uPaper.y*(.119*(grain-.37)+.09*down*grain);
  cliff*=1.+uPaper.y*(.24*bristle+.32*pool);
  float deposit=mix(cliff,building,subject);
  float pen=mix(.14*rising+.28*rock,veil,subject)*line*uStyle.z;
  pen*=clamp(.79+.46*grain+.22*bristle,.46,1.22);
  float bank=uSurface.y*rock*(1.-subject)*(1.-smoothstep(-.01,.04,level));
  deposit*=1.-.78*bank;
  pen*=1.-.84*bank;
  pen*=mix(1.,.65+.35*smoothstep(.19,.78,lum),light);
  float ripples=washNoise(px*vec2(.035,.241)+vec2(.18*mist,streak)+vec2(-.29,.11)*uVapor.x);
  vec2 offset=(vec2(ripples,streak)*vec2(.026,.0048)+vec2(.012*mist,0.));
  vec3 ring=vec3(0.);
  if(mirror>.001&&uImpactCount>0&&abs(w.y-uWorld[3].y)>.0001){
    ring=capillary(w,ripples,streak);
    offset+=.126*ring.xy;
    l=mix(l,valueAt(v+offset),smoothstep(.0,.072,length(ring.xy)));
  }
  float reflection=valueAt(v+offset);
  float broken=smoothstep(-.32,.12,streak+ripples*.69+.23*fold);
  float water=.018+.43*smoothstep(.22,.84,reflection)+.29*(1.-smoothstep(.052,.23,reflection));
  float moonlit=mix(l,reflection,.36)+.11*ripples;
  water=mix(water,.018+.52*smoothstep(.139,.81,moonlit),light);
  water+=ring.z*max(.0,.23+.37*moonlit+.21*ripples+.22*streak);
  water*=mix(.17+1.21*broken,.36+.79*broken,light);
  water*=1.-smoothstep(1.04,1.52,dist);
  water*=smoothstep(.47,.91,dist)*(1.-space*.23)*uHills.w;
  deposit=mix(deposit,water,mirror)*(1.-sky);
  float beyond=max(sky,mirror*smoothstep(1.26,2.29,dist));
  beyond=max(beyond,(1.-rising)*smoothstep(1.49,2.37,dist)*(1.-subject));
  if(uHills.x>.0&&beyond>0.){
    vec3 dir=normalize(mat3(uWorld)*eye);
    float ink=hills(dir,fold,streak);
    deposit+=ink*beyond;
  }
  if(uBlack>0.){
    // Keep the true value structure of mist, reflections and rim light;
    // don't turn brighter fog into a black stripe on a lit wall.
    float clouds=smoothstep(.246,.94,local);
    float transmittance=(1.-subject)*(1.-mirror);
    float cloud=clouds*(.34+.19*fold+.19*streak)*transmittance;
    float ground=exp(-abs(feet-.018)*26.)*uSurface.y;
    float veilInk=max(.0,.047+.076*mist+.13*streak+.057*fold);
    float vapor=veilInk*ground*smoothstep(.51,.98,dist)*(1.-smoothstep(1.47,2.61,dist));
    float dissolve=clamp(space*1.19*ground,0.,1.);
    deposit+=light*(cloud+vapor)*uVapor.y*(1.-deposit);
    deposit=mix(deposit,max(0.,deposit-.14*pen),dissolve*.62);
  }
  pen*=(1.-max(sky,mirror))*outline;
  if(uHasSea>.5){
    vec2 atmosphere=readAtmosphere(v,z);
    float scatter=atmosphere.x;
    deposit=deposit*atmosphere.y+scatter;
    pen*=atmosphere.y;
  }
  float footing=(1.-smoothstep(.01,.085,feet))*uSurface.y*(1.-sky);
  gl_FragColor=vec4(clamp(deposit,0.,1.),min(1.,pen),subject*(1.-max(sky,mirror)),footing);
}`;

const lay=paper+`
uniform sampler2D uValues,uDeposit;
void main(){
  vec2 px=gl_FragCoord.xy*(1080.*uStep.y);
  float bleed=uPaper.x;
  vec4 fibres=noise4(px*.83);
  vec4 tuft=noise4(px*.31);
  vec4 speck=noise4(px*.098);
  float brush=washNoise(vec2(px.x-.31*px.y,px.y)*vec2(.019,.091));
  vec2 irregular=.6*fibres.xy+.49*tuft.xy+.63*speck.xy+.73*noise4(px*.041).xy;
  vec2 q=v+irregular*bleed*uStep;
  vec4 base=texture2D(uValues,q);
  vec4 middle=textureLod(uValues,q+bleed*irregular*uStep*.67,1.35);
  vec4 wide=textureLod(uValues,q+bleed*irregular*uStep*2.13,3.);
  float detail=mix(1.,.62,base.b);
  float moisture=clamp(bleed*(.54+brush+.27*tuft.w),0.,1.);
  float body=mix(base.r,middle.r,moisture*.36*detail);
  body=mix(body,wide.r,.187*detail*moisture);
  float drag=clamp(.98+.59*brush+.49*tuft.z+.47*fibres.x,0.,1.31);
  float edge=(.75*base.g+.14*middle.g+.11*wide.g)*drag;
  float pressure=clamp(body+edge*(1.-body*.79),0.,1.);
  // Borrow light from nearby forms, not a fixed fog stripe. Lower ends
  // of thin supports disappear into the same pool that carries their echo.
  vec2 flow=vec2(.043,.015)*uVapor.x;
  float clouds=washNoise(px*vec2(.0039,.017)+flow);
  float billow=washNoise(px*vec2(.0081,.031)-flow+.96*clouds+.18*brush);
  float wisps=washNoise(px*vec2(.0021,.039)+flow+.61*billow+vec2(clouds));
  vec2 veilShift=vec2(.036*clouds,.024+.019*billow+.009*wisps);
  vec4 high=textureLod(uValues,q+veilShift,5.56);
  vec4 deep=textureLod(uValues,q-veilShift,5.15);
  float hollow=(1.-smoothstep(.0,.19,deep.b))*(1.-smoothstep(.02,.42,wide.b));
  pressure*=1.-.91*base.a*hollow*base.b;
  float fog=clamp(.55+.67*clouds+1.63*billow+1.03*wisps,0.,1.);
  float drift=(high.r+.58*deep.r)*mix(high.a,deep.a,.66)*fog;
  // Soft ink in the wake of the brush; the quiet paper between strokes
  // remains empty. Do not create a screen-space contour on the sky.
  float diffuse=max(0.,wide.r-body);
  float wetRim=exp(-abs(wide.r-.25)*7.)*diffuse;
  pressure+=max(0.,(.23*diffuse+.24*wetRim)*moisture*(1.-pressure));
  pressure+=uVapor.y*drift*(.94-pressure)*.93;
  pressure+=uBlack*bleed*.032*(high.r+.8*deep.r)*(1.-pressure);
  if(uPaper.z>.5){
    vec3 dust=texture2D(uDeposit,v+irregular*uStep*.19).rgb;
    vec3 veil=textureLod(uDeposit,q+irregular*uStep*bleed,1.7).rgb;
    vec3 plume=textureLod(uDeposit,q+irregular*uStep*bleed*3.1,3.15).rgb;
    float dry=1.31*dust.x+.97*dust.z;
    float wet=mix(dust.y,veil.y,.13*bleed);
    float wick=bleed*(.12*veil.r+.26*veil.g+.14*plume.r+.41*plume.g);
    float rim=smoothstep(.001,.104,veil.g-dust.g);
    float wetEdge=.27*rim*exp(-5.1*wet);
    float suspended=pow(max(.0,wet),.86);
    float load=dry+2.17*suspended+wick+wetEdge;
    float charge=1.-exp(-max(0.,load)*(.89+.41*brush+.4*tuft.y+.35*fibres.x));
    pressure+=charge*(.955-pressure*.94);
  }
  float grain=uPaper.y*(.025*fibres.w+.017*tuft.y+.015*speck.x+.02*brush);
  float paper=mix(.954,.982,uBlack)+grain+uPaper.y*.042*washNoise(px*.005);
  float tooth=.69*fibres.z+.42*tuft.x+.41*brush+.34*speck.y;
  float ink=pressure+uPaper.y*tooth*(pressure*(1.-pressure)*.52+.065*pressure);
  float value=paper*(1.-.982*clamp(ink,0.,1.));
  value=mix(value,1.-value,uBlack);
  gl_FragColor=vec4(mix(texture2D(uFilm,v).rgb,vec3(value),uStyle.x),1.);
}`;

function pulp(){
  let seed=93577;
  const data=new Uint8Array(512*512*4);
  for(let i=0;i<data.length;i++){
    seed=Math.imul(1664525,seed)+1013904223|0;
    data[i]=seed>>>24;
  }
  const t=new THREE.DataTexture(data,512,512,THREE.RGBAFormat);
  t.wrapS=t.wrapT=THREE.RepeatWrapping;
  t.minFilter=t.magFilter=THREE.LinearFilter;t.needsUpdate=true;
  return t;
}

function sheet(mip=false){
  return new THREE.WebGLRenderTarget(1,1,{depthBuffer:false,
    generateMipmaps:mip,minFilter:mip?THREE.LinearMipmapLinearFilter:THREE.LinearFilter});
}

export function createInkPress(wind){
  let clouds;
  const film=sheet(true),values=sheet(true),fibres=pulp();
  const scene=new THREE.Scene(),ortho=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  const U={uFilm:{value:film.texture},uValues:{value:values.texture},uFibres:{value:fibres},
    uCloudClip:{value:new THREE.Vector2()},uMistA:{value:null},uMistB:{value:null},uMistC:{value:null},uMistD:{value:null},
    uShadow:{value:null},uDay:{value:new THREE.Vector3()},uLightClip:{value:new THREE.Matrix4()},
    uImpactCount:{value:0},uSpread:{value:0},uImpact:{value:Array.from({length:24},()=>new THREE.Vector4())},
    uHasLight:{value:0},uShade:{value:0},uHasSea:{value:0},
    uDeposit:{value:null},uDepth:{value:null},uFirst:{value:null},uSecond:{value:null},
    uInv:{value:new THREE.Matrix4()},uWorld:{value:new THREE.Matrix4()},
    uStep:{value:new THREE.Vector2()},uSpace:{value:new THREE.Vector4()},uSurface:{value:new THREE.Vector2()},
    uVapor:{value:new THREE.Vector2()},uHills:{value:new THREE.Vector4()},uStyle:{value:new THREE.Vector4()},uBlack:{value:0},uRelief:{value:0},uPaper:{value:new THREE.Vector3()}};
  const make=fragmentShader=>new THREE.ShaderMaterial({
    uniforms:U,vertexShader,fragmentShader,depthTest:false,depthWrite:false
  });
  const mix=make(separate),paint=make(lay);
  const quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),mix);
  scene.add(quad);
  function draw(renderer,depth,camera,model,projector,distance,deposit,time,light,playhead=time){
    const {width,height}=film;
    const water=model.objects.find(o=>o.visible&&o.type==='water');
    const rays=projector?.rays;
    U.uImpactCount.value=0;
    if(water?.surface?.impulses.length){
      const [x,,z]=water.position,[sx,,sz]=water.scale;
      const a=THREE.MathUtils.degToRad(water.rotation[1]),c=Math.cos(a),s=Math.sin(a);
      U.uSpread.value=.58*(.9+1.2*water.surface.speed);
      for(const hit of water.surface.impulses){
        const age=playhead-hit.time;
        if(age<=0||age>=5||!hit.strength)continue;
        const u=hit.x*sx,v=hit.z*sz;
        U.uImpact.value[U.uImpactCount.value++].set(x+c*u+s*v,z-s*u+c*v,age,hit.strength);
      }
    }
    values.setSize(width,height);
    U.uDepth.value=depth;
    U.uFirst.value=rays?.front||null;U.uSecond.value=rays?.back||null;
    U.uInv.value.copy(camera.projectionMatrixInverse);
    U.uWorld.value.copy(camera.matrixWorld);
    U.uSpace.value.set(camera.near,camera.far,model.washPlane||Math.max(.01,distance),rays?1:0);
    U.uSurface.value.set(water?.position[1]??0,water?1:0);
    U.uStep.value.set(1/width,1/height);
    U.uBlack.value=model.washBlack;
    U.uShadow.value=light.shadow.map?.texture||null;
    U.uLightClip.value.copy(light.shadow.matrix);
    U.uHasLight.value=U.uShadow.value?1:0;
    U.uDay.value.subVectors(light.position,light.target.position).normalize();
    U.uShade.value=model.washShade;
    U.uRelief.value=model.washRelief;
    U.uStyle.value.set(model.wash,model.washKey,model.washEdge,model.washSpace);
    U.uHills.value.set(model.washHills,THREE.MathUtils.degToRad(model.washAzimuth),
      THREE.MathUtils.degToRad(model.washRise),model.washWater);
    U.uVapor.value.set(time*model.washDrift,model.washVeil);
    U.uDeposit.value=deposit;
    U.uPaper.value.set(model.washBleed,model.washPaper,deposit?1:0);
    U.uHasSea.value=model.washClouds>0?1:0;
    if(U.uHasSea.value){
      clouds??=createCloudBank(wind,U);
      clouds.draw(renderer,model,camera,width,height,time);
    }
    quad.material=mix;renderer.setRenderTarget(values);renderer.render(scene,ortho);
    quad.material=paint;renderer.setRenderTarget(null);renderer.render(scene,ortho);
  }
  return {film,draw,dispose(){
    clouds?.dispose();
    for(const o of [quad.geometry,mix,paint,film,values,fibres])o.dispose();
    scene.clear();
  }};
}
