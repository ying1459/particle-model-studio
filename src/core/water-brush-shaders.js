// GLSL shared by the live workbench, frame exporter and transparent-layer previews.
export const waterVertex = `// Particle positions are analytical in score time. Seeking, scrubbing and offline
// export therefore produce the same frame without replaying an accumulation buffer.
uniform float uT, uSeed, uScale, uArc, uStart, uHead, uTrail, uWidth, uCurl, uMist, uRipple, uSwell, uSpeed;
uniform vec2 uTip, uTap1, uTap2, uTap3, uPalm, uMetric;
uniform vec4 uOrbit, uPlane, uBounds;
uniform sampler2D uPath;
uniform float uDepth,uContact;
uniform int uFree;
uniform vec4 uSea;
varying vec4 vLight;
varying vec2 vGlass;

const float PI = 3.14159265359;
const float TAU = 6.28318530718;
vec4 R, S, H;
float T, pull, release;
vec4 rnd(uint x) {
  uvec4 v = uvec4(x) * uvec4(1597334677u,3812015801u,2798796415u,197830471u);
  v = ((v >> 16u) ^ v) * 0x7feb352du;
  v = ((v >> 15u) ^ v) * 0x846ca68bu;
  return vec4((v >> 16u) ^ v) * (1. / 4294967296.);
}
vec2 dir(float t){return vec2(cos(t),sin(t));}
vec2 perp(vec2 d){return vec2(-d.y,d.x);}
vec2 rotate(vec2 v,float a) {vec2 d=dir(a);return v*d.x+perp(v)*d.y;}
float sq(float x){return x*x;}
float bell(float x){return exp(-x*x);}
float gate(float x,float y,float a,float b){return smoothstep(x,y,T)*(1.-smoothstep(a,b,T));}
vec2 cubic(vec2 a,vec2 b,vec2 c,vec2 d,float f) {
  float m=1.-f;
  return m*m*m*a+3.*f*m*(m*b+f*c)+f*f*f*d;
}
// Nested shears preserve coherent streamlines, even when a sheet has rolled
// over itself. The higher-frequency term is advected by the lower one.
vec2 drift(vec2 p,float t,float depth) {
  vec2 q=p*.026+vec2(-.82,.32)*t+depth*vec2(1.42,-1.16);
  vec2 f=sin(q.yx+vec2(1.7,-1.)*sin(q*.74+vec2(.71,-.89)*t));
  vec2 g=sin(q.yx*2.17+2.3*f+vec2(.35,-.41)*t);
  return f*6.2+g*2.95+1.36*sin(q*4.4+g*1.8+vec2(.75,.42)*t);
}
vec2 eddy(vec2 p,vec2 center,float radius,float amount) {
  vec2 d=p-center;return center+rotate(d,amount*exp(-dot(d,d)/sq(radius)));
}
vec4 stroke(float s){
  return texture2D(uPath,vec2((clamp(s/uArc,0.,1.)*2047.+.5)/2048.,.5));
}
vec2 tangent(float s) {
  vec2 v=stroke(s+8.).xy-stroke(s-8.).xy;
  return v/max(.01,length(v));
}

vec2 contract(vec2 p,float power) {
  vec2 d=p-uPalm;
  float w=pull*(1.-release)*power;
  // Wind lines into the closing hand, then roll back out along the beach.
  return uPalm+rotate(d*(1.-w*.81),w*(.37+.0016*length(d)));
}
// Position the gesture in a 3D volume above its tracked contact plane. Positive
// Z points toward the viewer. A tap is anchored to the actual fingertip; only
// particles departing from it receive the perspective expansion.
void put(vec2 p,vec2 anchor,float z,float weight,float hue,float shine,float spray) {
  if(weight<.0006)return;
  float flying=smoothstep(.46,.89,z);
  float macro=step(.997,H.x)*spray;
  z+=macro*.16;
  z=mix(.39,z,uDepth);
  float lens=1./(1.-.329*clamp(z,-.35,1.33));
#ifdef NON_SQUARE_PLATE
  p=anchor+(p-anchor)*(.875*lens)*uMetric;
#else
  p=anchor+(p-anchor)*(.875*lens);
#endif
  vec2 d=min(p-uBounds.xy,uBounds.zw-p);
  float margin=mix(0.,18.,flying)*uDepth;
  float edge=smoothstep(-margin,29.,min(d.x,d.y));
  weight*=edge*mix(1.,uMist,spray);
  if(weight<.0006)return;
  vec2 screen=p*uPlane.x+perp(p)*uPlane.y+uPlane.zw;
  // Carry the deviating depth with the camera, not with the glove.
  screen+=(z-.24)*.32*((uPlane.x-1.)*vec2(625.,322.)+uPlane.zw);
  gl_Position=vec4(screen*vec2(1./640.,-1./360.)+vec2(-1.,1.),0.,1.);
  float twinkle=.5+.5*cos(T*(2.34+2.7*H.w)+H.x*TAU);
  float spark=step(.982-.018*spray,H.z)*pow(twinkle,3.7);
  float diameter=mix(1.22,2.46,H.y)*.88*lens+spray*.23+spark*.92;
  diameter+=macro*(1.68+3.85*H.y)*lens;
  float px=diameter*uScale;
  gl_PointSize=max(px,1.55);
  float mass=weight*sq(px/gl_PointSize)*mix(.82,1.16,twinkle);
  vLight=mass*vec4(1.,clamp(hue,.0,1.),shine,(2.3+2.1*spray)*spark);
  vGlass=vec2(z,macro);
}

void nib() {
  float pre=gate(22.36,23.45,26.12,26.88);
  float flow=gate(26.10,27.08,43.64,44.27);
  float squeeze=max(bell((T-24.2)/.29),bell((T-25.60)/.26));
  float v=R.y*2.-1.,a=R.x*TAU+T*1.86+.74*v;
  float plume=smoothstep(.61,.92,R.z);
  float radius=(26.+3.7*sin(a*2.+T*.68+v*1.7)+v*4.+sin(a*4.-T*1.58)*1.76)*(1.-.27*squeeze);
  radius+=plume*(7.+sq(S.y)*29.)*(1.-squeeze);
  radius+=5.34*sin(a*2.-T+v*2.43)+.82*sin(5.*a+1.82*T);
  vec2 pos=uTip+dir(a)*radius*mix(.76,1.,uWidth);
  pos+=(S.zw-.5)*(1.24+plume*9.);
  pos+=drift(pos,T*1.45,v*.34)*(.17+.32*plume)*uCurl;
  float energy=(pre*(.18+.37*squeeze)+flow*.31)*(.42+.68*sq(sin(a+v*.75+.92*T)));
  float z=.51+.27*sin(a+.43*T)+.28*plume*S.x;
  put(pos,uTip,z,energy*(.82-.14*plume),.58+.41*sin(a+v+T),1.14+.92*squeeze,plume);
}
void tap(int id) {
  int group=id%3;
  float start=group==0?24.2:group==1?25.60:26.60;
  float age=T-start;
  if(age<-.77||age>2.48)return;
  vec2 origin=group==0?uTap1:group==1?uTap2:uTap3;
  float fade=smoothstep(-.77,-.23,age)*(1.-smoothstep(.36,2.47,age));
  float q=max(0.,age),v=R.y*2.-1.,a=R.x*TAU+age*1.27+.48*v;
  float spray=step(.59,R.z);
  float radial=1.-exp(-q*2.48);
  float radius=17.+(1.-smoothstep(-.74,-.04,age))*(42.+63.*S.x);
  radius+=radial*(76.+float(group)*12.+v*11.+7.*sin(4.*a+q*2.));
  radius+=v*(8.+6.*sin(2.*a+v*2.-T*4.));
  radius+=spray*radial*(60.*S.z-25.+14.*sin(a*5.+q));
  vec2 delta=dir(a)*radius*vec2(1.,mix(.92,.61,radial));
  delta.y-=radial*(1.-radial)*spray*155.*S.x;
  delta.y+=spray*22.*q*q;
  vec2 center=mix(uTip,origin,smoothstep(-.26,.02,age));
  vec2 p=center+delta*(group==2?.57:1.);
  p+=drift(p,T,v)*(.33+radial*.75)*uCurl;
  p+=(S.yw-.5)*(2.+spray*10.);
  float z=.36+.32*sin(a)+spray*(.26+.32*S.x)*sin(radial*PI);
  put(p,center,z,fade*(.48+.81*radial)*(group==2?.54:1.)*(.46+.59*sq(cos(2.*a+v))),.5+.36*sin(a+v),1.01+.84*radial,spray);
}
void wake() {
  float s0=R.x*uArc;
  vec4 birth=stroke(s0);
  float age=T-birth.z;
  if(age<0. || age>uTrail || birth.w<.5 || birth.z<26.12 || birth.z>44.13)return;
  float age01=age/uTrail;
  float life=(1.-smoothstep(.31,1.,age01))*smoothstep(26.12,26.78,birth.z);
  life*=1.-smoothstep(43.57,45.27,T);
  float taper=smoothstep(-4.,102.,s0-uStart);
  life*=taper;
  float v=2.*R.y-1.,spray=step(.82,R.z);
  float filament=step(.43,R.z)*(1.-spray);
  float lane=v+.038*sin(19.83*v+.21*T)+.021*sin(33.9*v+.17*T);
  float s=s0+min(max(0.,uHead-s0)*.78,age*(16.+7.*lane+6.*sin(s0*.008-.6*T+lane)));
  vec2 axis=tangent(s), n=perp(axis);
  vec2 p=stroke(s).xy;
  float wave=smoothstep(33.42,34.6,birth.z);
  float opening=smoothstep(.0,.67,age);
  float w=uWidth*(.34+.66*opening)*(.9+.46*age01+.38*wave)*mix(.4,1.,taper);
  float ph=.0105*s-1.19*T;
  float turn=.66*ph+.89*sin(.68*ph+.46*T)+lane*2.12;
  float beat=sin(turn+sin(1.37*ph+.31*T+lane*1.8)*.47);
  float twist=cos(1.18*ph+.44*T+lane*2.38+beat*1.35);
  float radius=20.+12.*sin(.79*ph+1.13*T+lane)+6.*sin(.49*ph+1.9*lane);
  float side=radius*beat+lane*6.6+twist*5.4+smoothstep(.1,.9,age)*sin(6.8*ph+lane*11.+T)*1.5;
  vec2 variance=S.xy+S.zw-1.;
  p+=(n*side+axis*(6.4*twist+3.1*beat))*w;
  p+=variance*w*(2.33+spray*(24.+age*2.9)-filament*1.3);
  p+=drift(p,T*.82,lane*.45)*uCurl*w*(.29+age*.077);
  // Re-suspend the painted circumference into the outer skin of a volume.
  float loop=smoothstep(28.17,28.83,birth.z)*(1.-smoothstep(33.2,34.14,birth.z));
  vec2 c=uOrbit.xy;
  vec2 d=(stroke(s).xy-c)/uOrbit.zw;
  float spin=smoothstep(.16,2.38,age)*(.08+.128*age+lane*.152);
  float a=atan(d.y,d.x)+spin;
  float lat=.82*sin(a-.39*T)+.29*sin(2.*a+.67*T+lane*.53);
  float surface=.968-.134*sq(lat)-.0056*side+.024*twist+.031*sin(2.*a-.49*T+lane*.48);
  float shell=mix(length(d),surface,.76*smoothstep(.25,1.24,age));
  vec2 orbD=dir(a)*shell;
  vec2 orbit=c+uOrbit.zw*orbD+drift(c+orbD*uOrbit.zw,.76*T,lane*.42)*uCurl*(.48+.13*age);
  orbit+=variance*w*(1.85+spray*(21.+age*2.89)-filament*.87);
  float melt=smoothstep(34.29,38.95,T);
  orbit.y=mix(orbit.y,367.+17.*beat+.24*(orbit.y-c.y),melt);
  orbit+=melt*variance*32.;
  life*=1.-melt*.84*loop;
  orbit.x+=melt*(37.+23.*lane);
  p=mix(p,orbit,loop*smoothstep(.03,.59,age));
  float lead=1.-smoothstep(28.16,28.93,birth.z);
  life*=1.-smoothstep(29.44,31.76,T)*lead;
  life*=1.-.86*smoothstep(34.7,37.8,T)*loop;
  p=eddy(p,mix(c,vec2(619.,409.),wave)+vec2(-27.,-26.),74.,.81*uCurl*smoothstep(.39,3.,age));
  p.y+=spray*age*(4.1*S.w-2.);
  float z=mix(.46+.23*cos(turn)+.16*twist,.421+.316*lat+.111*cos(turn),loop);
  z=mix(.38,z,opening)+spray*(S.x-.27)*.32;
  float silk=.44+1.38*pow(abs(beat),5.)+.47*filament;
  float intensity=life*(.62+.49*sq(twist))*(1.-spray*.25)*(.84+.51*filament);
  intensity*=mix(1.,.91,smoothstep(34.,39.45,T));
  put(p,mix(stroke(s).xy,c,loop),z,intensity*(.72-.14*spray+.19*wave),.43+.24*lane+.37*twist-.17*loop,silk,spray);
}

vec3 rotateX(vec3 v,float a){v.yz=rotate(v.yz,a);return v;}
vec3 rotateY(vec3 v,float a){v.xz=rotate(v.xz,a);return v;}
void shell(){
  float fade=gate(30.61,32.98,34.72,37.96);
  float v=R.y*2.-1.,t=T-31.83;
  float spray=step(.85,R.z);
  float fine=step(.48,R.z)*(1.-spray);
  float lane=v+.064*sin(19.6*v+.52*t)*fine+.026*sin(43.2*v+.64*t);
  float u=R.x;
  vec3 p;
  float hue,shine,weight;
  if(R.w>.735){
    // A breathing, sparse skin with a gently lit shoulder at grazing angles.
    float a=u*TAU+.32*t+.71*lane;
    float lat=lane*1.22+.154*sin(3.*a+.23*t+lane*2.34);
    p=vec3(dir(a)*cos(lat),sin(lat));
    p=rotateX(p,.41+.29*sin(.73*t));
    p=rotateY(p,.37*cos(.71*t));
    p*=.94+.017*sin(4.*a+.37*t);
    weight=(.087+.69*pow(1.-abs(p.z),4.))*(.57+.39*cos(a*3.+lat*4.));
    hue=.27+.24*lane;
    shine=1.018+.48*cos(2.*a+lane*2.08);
  }else if(R.w<.43){
    // A tightly folded stream traverses the near face and sweeps into the core.
    float s=fract(u+t*(.127+.013*lane));
    float a=s*4.56-2.74+lane*.094;
    float phi=lane*2.18+sin(1.77*a+.82*t)*1.18+.54*t;
    float w=sin(phi+.82*sin(a*2.68+.81*t+lane));
    float r=.835-.37*s+.169*w+.048*cos(4.88*a+phi);
    p=vec3(dir(a)*r,.18*w+.071*cos(phi*2.+2.*a));
    p=rotateX(p,1.19+.31*sin(.57*t));
    p=rotateY(p,.12+.46*sin(.49*t));
    p.xy=rotate(p.xy,.74-.27*sin(.49*t));
    p.y+=.22*sin(a*1.49-.69*t+lane*.95)+.083*sin(a*3.68+lane*2.16);
    weight=(.51+.31*sq(sin(phi))+.27*abs(lane))*smoothstep(.0,.21,s)*(1.-smoothstep(.69,1.,s));
    hue=.28+.23*lane+.31*w;
    shine=.76+1.04*sq(w)+.38*sin(3.76*a+1.43*phi);
  }else{
    // A rolling second veil curving away from the fingertip at depth.
    float s=fract(u+.151*t+.036*lane);
    float a=-2.65+s*5.49+.17*sin(7.*s-.45*t+lane*2.);
    float ribbon=sin(3.7*lane+1.44*sin(6.68*s+t)+1.37*t);
    float r=.93-.54*s+.141*ribbon+.09*sin(11.27*s+1.6*lane-.84*t);
    p=vec3(dir(a)*r,.2*cos(3.*a+lane*1.3+.5*t));
    p=rotateX(p,-1.36+.32*sin(1.21*t)-.1*lane);
    p=rotateY(p,.46*sin(t*.83));
    p.y+=.18*lane+.24*sin(7.*s+.81*t+1.29*lane)+.075*ribbon;
    p.xy=rotate(p.xy,-.49+.41*cos(.64*t));
    weight=(.41+.32*sq(ribbon))*smoothstep(0.,.24,s)*(1.-smoothstep(.7,1.,s));
    hue=.46+.32*ribbon;
    shine=.66+.78*sq(ribbon)+.34*lane;
  }
  p/=pow(1.+pow(length(p)*1.01,14.),1./14.);
  vec2 q=uOrbit.xy+p.xy*uOrbit.zw;
  q+=drift(q,T*.75,lane*.36)*uCurl*(1.08-step(.735,R.w)*.83);
  q+=(S.xy+S.zw-1.)*(2.01-fine*.89+spray*27.);
  float melt=smoothstep(33.94,37.55,T);
  q.y=mix(q.y,363.+69.*sin(.006*q.x-.86*T+lane),.94*melt);
  q.x+=melt*(67.+41.*lane);
  put(q,uOrbit.xy,.407+.441*p.z+spray*(S.z-.5)*.41,fade*weight*(.87-.22*spray),hue,shine,spray);
}

void ripples(){
  float i=floor(4.*R.z);
  float age=T-44.16-.391*i+.02*sin(2.*TAU*R.x);
  if(age<=0.)return;
  float envelope=smoothstep(.0,.3,age)*(1.-smoothstep(47.55,48.32,T));
  float v=2.*R.y-1.,spray=step(.79,R.w);
  float lane=v+.061*sin(v*12.+.92*T);
  float heading=R.x*TAU+.47*T+.18*lane+i*.31;
  float drain=smoothstep(46.12+.078*sin(2.*heading+.2*i),47.08+.035*i,T);
  float a=heading+drain*(2.031+.23*lane+.18*i)+release*1.63;
  float phi=3.*a+.81*T+.64*i+lane*1.63;
  float height=sin(phi+1.33*sin(2.*a-T+.34*i));
  float extent=min(2.12,age);
  float front=27.+196.*extent-16.*sq(extent);
  float focus=58.+11.*i+13.*sin(2.*a-T*1.97)+16.*v;
  float r=mix(front,focus,drain);
  r+=release*(153.+44.*i+24.*sin(3.*a+lane+T));
  float side=8.1*lane+5.7*sin(lane*2.33+height+.37*phi);
  r+=side*(.97+.51*drain)+(5.6*height+1.89*sin(a*9.+1.71*height+T))*uCurl;
  r+=spray*(S.z-.5)*(42.+37.*drain);
  float tilt=mix(.932+.018*i,.65+.31*sin(.7*i+T*1.53),drain);
  vec3 d=rotateX(vec3(dir(a)*r,(5.2+drain*15.)*height+5.*cos(phi)),tilt);
  d.xy=rotate(d.xy,-.084+drain*(.21*i+.71*(T-46.65)));
  float z=.436+d.z/439.+.061*cos(phi)+drain*(.1+.17*sin(a-.54*T+.78*i));
  z+=spray*(.36*S.x-.121);
  vec2 c=uPalm+drain*vec2(-23.,-3.);
  vec2 pos=c+d.xy+uCurl*(.31+.74*drain)*drift(c+d.xy,T*.72,lane*.49);
  pos=eddy(pos,c+vec2(-60.,-53.),72.,drain*uCurl*1.53);
  pos+=(S.xy+S.zw-1.)*(1.73+spray*19.+drain*5.);
  float arc=.22+.94*sq(cos(2.*a+.79*i+.62*T+.69*height));
  float shine=.79+.5*height+.32*lane+.28*sq(cos(a*3.+.81*T));
  float light=(1.-.51*drain)*1.14*arc*(.96-.34*spray);
  light*=1.-.75*smoothstep(1.31,1.92,age)*(1.-drain);
  light*=1.-.54*smoothstep(46.91,47.71,T);
  light*=1.-.44*drain;
  put(pos,c,z,uRipple*envelope*light,.54+.24*lane+.23*height-.15*drain,shine,spray);
}

// Capillary draw between thumb and index. During the catch, the outer wave
// fronts unwind into this moving sink rather than crossing as rigid orbits.
void catchStream(){
  float k=gate(46.28,47.06,47.71,48.24);
  if(k<.001)return;
  float v=2.*R.y-1.,spray=step(.77,R.z);
  float f=fract(R.x-(T-46.5)*(.64+.134*v));
  float close=smoothstep(46.26,47.12,T);
  float a=3.02+f*4.05+.53*v-(T-47.1)*1.22;
  float fold=sin(7.*f+3.26*v+T*1.57);
  float crest=sin(14.*f+fold*2.+v*2.54+.81*T);
  float r=15.+f*(142.-52.*close)+v*(5.+13.*f)+fold*6.9+crest*2.15;
  vec2 c=uPalm+vec2(-58.,8.);
  vec2 p=c+rotate(dir(a)*vec2(r,r*.89),-.21);
  p+=f*vec2(42.,-21.)+uCurl*drift(p,T,v)*.57;
  p+=(S.xy+S.zw-1.)*(2.2+spray*(7.+24.*f));
  float z=.89-f*.55+.141*sin(1.7*a+v)+spray*.26*(S.y-.44);
  float w=k*smoothstep(0.,.21,f)*(1.-smoothstep(.44,1.,f))*(.57+.35*sq(crest));
  put(p,c,z,w*uRipple*(1.-.52*spray),.55+.34*fold,.87+.59*crest,spray);
}

// Ebb and flow in stabilized canvas space. The shoreline moves in three bands:
// the painted edge of the breaker, a returning swash, and a receding plane.
float tideEnergy(){
  float palm=smoothstep(43.63,44.96,T);
  float fist=smoothstep(45.91,46.94,T);
  return 1.-palm*(.926+.072*fist)*(1.-smoothstep(47.62,49.06,T));
}
float clockSea(){return (T-37.75)*uSpeed*.62;}
float tideLift(){return uSwell*(.31+.69*smoothstep(39.6,44.1,T))*(1.+.13*bell((T-48.7)/.98));}
// A free stroke is born in footage time. Its wake does not depend on the
// timing of the demonstration sequence and never bridges a detection gap.
void freeInk(int id) {
  if(id<15000) {
    if (uContact<=.001) return;
    float v=R.y*2.-1., a=R.x*TAU+T*1.73+.96*v;
    float spray=smoothstep(.66,.94,R.z),spin=sin(a*3.+T+v*2.);
    float r=(13.+7.*v+3.4*spin+spray*22.*S.x)*uWidth;
    vec2 p=uTip+dir(a)*r+drift(uTip+dir(a)*r,T,v*.47)*uCurl*.32*uWidth;
    put(p,uTip,.43+.24*sin(a)+spray*S.z*.34,uContact*(.157+.09*spin),.53+.34*spin,1.03+.37*v,spray);
    return;
  }
  float s=R.x*uArc;
  vec4 birth=stroke(s);
  float age=T-birth.z;
  if(age<0.||age>uTrail||birth.w<.5||s>uHead+1.)return;
  float progress=age/uTrail, v=R.y*2.-1., spray=step(.82,R.z);
  float carried=s+min(max(0.,uHead-s)*.78,age*(11.+6.1*v));
  vec4 carriedSample=stroke(carried);
  if(carriedSample.w<.5)return;
  vec2 p=carriedSample.xy,axis=tangent(carried);
  float phi=.022*carried-1.23*T;
  float turn=.71*phi+sin(.72*phi+.59*T)+v*2.13;
  float roll=sin(turn+.57*sin(1.26*phi+v*1.83));
  float curl=cos(1.31*phi+.4*T+2.28*v+roll);
  float width=uWidth*(.32+.68*smoothstep(0.,.54,age))*(1.+.69*progress);
  float ribbon=roll*(14.+7.*sin(.87*phi+T+v))+6.*v+curl*4.2;
  p+=width*(perp(axis)*ribbon+axis*curl*5.61);
  p+=width*drift(p,T*.82,v*.35)*(.32+age*.12)*uCurl;
  p+=(S.xy+S.zw-1.)*width*(1.51+spray*(18.+age*2.4));
  float life=(1.-smoothstep(.22,1.,progress))*smoothstep(0.,.062,age);
  float density=clamp(uArc/2850.,.018,1.6);
  put(p,birth.xy,.46+.24*cos(turn)+.12*curl+spray*.24*S.w,
      density*life*(.61+.32*curl*curl)*(1.-.28*spray),.46+.31*curl+.13*v,.56+.92*pow(abs(roll),5.),spray);
}

void tidePoint(vec2 p,vec2 center,float z,float weight,float hue,float shine,float spray,float strength){
  vec2 scale=uSea.xy;
  put(contract(p*scale+uSea.zw,strength),center*scale+uSea.zw,z,weight,hue,shine,spray);
}
void shore(){
  float t=clockSea(),v=2.*R.y-1.,spray=step(.8,R.z);
  float u=fract(R.x-t*(.054+.008*v));
  float crest=R.w;
  float reveal,weight,hue,shine,z;
  vec2 p;
  float f=5.3*u+t*.24;
  float press=sin(2.16*f+1.84*v+1.39*sin(f*1.53-.59*t+v));
  float roll=sin(3.94*f+t*.73+1.73*press+v*3.44);
  float crossFlow=sin(1.62*f-t*.74+v*1.7+.41*roll);
  if(crest<.37){
    p=cubic(vec2(264.,292.),vec2(409.,321.),vec2(509.,371.),vec2(713.,344.),u);
    p.y+=v*(5.+14.*u)+uSwell*(7.1*press+3.1*roll+7.7*crossFlow);
    p.x+=uSwell*(9.*roll+9.*crossFlow);
    reveal=smoothstep(38.5+3.7*(1.-u),40.8+3.85*(1.-u),T);
    weight=(.42+.32*u)*(.71+.49*sq(press));
    hue=.64+.23*v;
    shine=.82+.4*press;
    z=.114+.11*press+.13*u;
  }else if(crest<.83) {
    p=cubic(vec2(346.,386.),vec2(471.,481.),vec2(773.,444.),vec2(991.,526.),u);
    float band=step(.681,crest);
    p.y-=band*(39.+16.*sin(.71*t+u*6.78));
    p.y+=v*(7.+8.*band+4.*crossFlow)+uSwell*(6.6*press+2.25*roll+8.4*crossFlow);
    p.x+=uSwell*(12.*press+5.1*crossFlow)+7.*v;
    p.y-=6.23*sin(6.*u+t*1.48);
    reveal=smoothstep(35.43+abs(u-.45)*8.68,37.62+abs(u-.45)*9.73,T);
    reveal*=mix(smoothstep(38.92,42.3,T),1.,smoothstep(.19,.5,u));
    weight=(.49-.15*band)*(.51+.49*sq(roll));
    hue=.55+.34*crossFlow;
    shine=.77+.4*roll;
    z=.39+.093*press+.113*v-.17*band;
  }else{
    p=vec2(231.+817.*u,292.+v*19.+6.*sin(u*7.3+.56*t));
    p.y+=uSwell*(5.7*press+1.87*roll+4.78*crossFlow);
    p.x+=uSwell*(16.*press+9.*crossFlow);
    reveal=smoothstep(40.1,44.,T);
    weight=.27;
    hue=.46+.26*press;
    shine=.64+.45*roll;
    z=.092+.042*press;
  }
  p+=drift(p,t*.82,v*.46)*uCurl*(.66+.38*spray);
  p+=(S.xy+S.zw-1.)*(2.12+spray*18.7);
  p=eddy(p,vec2(450.+12.*sin(t),374.+17.*cos(t)),52.,uCurl*(1.14+.62*cos(t)));
  p=eddy(p,vec2(772.+26.*cos(t*.78),441.),64.,uCurl*(-.56+.33*sin(t)));
  float end=smoothstep(.02,.24,u)*(1.-smoothstep(.75,1.,u));
  float opacity=reveal*end*tideEnergy();
  z+=spray*(.34*S.z-.08);
  tidePoint(p,vec2(632.,369.),z,weight*opacity*(1.-.26*spray),hue,shine,spray,.62);
}

// Steepening crest: rotate a lifted surface about its lip. Advect the small
// eddies after the roll so material stays continuous across the breaking face.
vec2 ridge(float u,float layer,float t){
  float lift=tideLift();
  float sway=sin(.93*t-.44*layer+.51*sin(.57*t));
  float move=cos(.74*t+.72*layer);
  float x=977.-628.*u;
  float shoulder=bell((u-.538+.037*sway)/(.203+.025*move));
  float top=146.+16.*sway+12.*cos(9.*u-.36*t);
  float h=lift*shoulder*top*(1.-.69*layer);
  x-=h*(.173+.112*move);
  float y=393.+74.*layer-67.*u-22.*sin(1.58*PI*u)+18.*cos(1.2*PI*u+layer*1.55);
  y-=h;
  float orbit=1.04+.43*sin(.62*t);
  vec2 c=vec2(579.+28.*sin(.77*t),312.-8.*cos(1.32*t));
  vec2 p=eddy(vec2(x,y),c,97.,-lift*orbit*(1.75-.38*layer));
  p=eddy(p,c+vec2(-29.,-16.),45.,-.79*lift*cos(.69*t));
  return p;
}
void breaker(){
  float t=clockSea(),v=R.y;
  float foam=step(.805,R.z),spray=step(.92,R.z);
  float u=fract(R.x+t*(.063+.012*v+.009*foam));
  float reveal=smoothstep(37.65+5.8*u,40.9+5.18*u,T);
  float lift=tideLift();
  float age=fract(S.x+t*(.93+.28*S.z));
  float j=v+.052*sin(11.73*v+.49*t+sin(9.*u+2.14*v-.73*t))+.016*cos(24.4*v-1.19*t+11.*u);
  j=mix(j,.068*v,foam);
  float f=7.5*u-1.33*t;
  float fold=sin(1.48*f+4.3*j+1.13*sin(.86*f+3.17*j+t));
  float fine=sin(f*2.41+1.43*fold+j*7.16+1.86*t);
  float small=sin(f*5.36+1.25*fine+9.41*j+1.37*t);
  vec2 p=ridge(u,j,t);
  p+=vec2(17.*fold+9.*fine+2.7*small,8.5*fold+5.7*fine+2.53*small)*lift;
  p+=drift(p,t*.78,j*.83)*uCurl*1.15;
  float peak=bell((u-.622)/.194);
  p+=drift(p*2.89,-t*1.44,j)*uCurl*(.27+.34*peak);
  p=eddy(p,vec2(729.-26.*cos(t),337.+11.*sin(t)),57.,uCurl*(.92+.61*sin(t*1.13)));
  p+=(S.xy+S.zw-1.)*(1.63+4.3*foam);
  float z=.226+.089*j+lift*(.115*fold+.229*peak+.058*fine);
  if(foam>.5){
    // Small irregular showers. The particles lose their upwards velocity,
    // arc over the crest, and fall back into the body of the wave.
    float hop=.5+.5*cos(29.*u-1.86*t+2.14*sin(17.*u-.74*t));
    float span=peak*lift*(.29+.77*hop)*(.57+.63*S.w);
    float eject=4.*age*(1.-age);
    float wind=sin(18.*u-.97*t);
    p.x+=span*age*(-43.-47.*S.z+38.*wind);
    p.y+=span*(-eject*(23.+spray*48.)+48.*age*age);
    p+=(S.yz-.5)*(9.+span*eject*(13.+27.*spray));
    z+=eject*(.15+.26*S.y)*peak;
    reveal*=smoothstep(.0,.18,age)*(1.-smoothstep(.73,1.,age));
  }
  float end=smoothstep(.007,.31,u)*(1.-smoothstep(.65,.988,u));
  float charging=.64+.36*sq(cos(3.53*f+.28*t+fine*1.25));
  float cell=(.62+.26*sq(fold)+.24*sq(small)+.24*foam)*charging;
  float weight=reveal*end*tideEnergy()*cell;
  float hue=.33+.32*j+.26*fine+.17*foam;
  float shine=.76+.36*small+.24*fold+.53*foam+.27*peak;
  tidePoint(p,vec2(620.,338.),z,weight,hue,shine,spray,.71);
}

// A broad, receding water plane. Its depth controls parallax and contact with
// the foreground. Smooth, interfering swell trains carry the sunlit patches.
void undertow(){
  float t=clockSea(),v=fract(R.y+t*(.077+.012*S.x));
  float spray=step(.836,R.z);
  float u=fract(R.x-.029*t);
  float lift=tideLift();
  float x=279.+716.*u;
  float swash=436.+80.*u-54.*bell(u/.27);
  float y=mix(278.,swash,pow(v,1.28));
  float phase=(.0063*x+.39*sin(t*.52))*TAU+.71*t;
  float k=(v-.24*u)*TAU*2.25-1.66*t+.68*sin(.51*phase);
  float w=sin(k+.87*sin(1.73*k+phase*.47));
  float fold=sin(2.34*k+.35*phase+1.21*w+.96*t);
  float cap=bell((u-.53)/.235)*bell((v-.52)/.28);
  vec2 pos=vec2(x,y)+lift*vec2(22.*w+11.*fold,10.8*w+4.4*fold);
  pos.y-=lift*cap*(41.+15.*sin(.74*t));
  pos=eddy(pos,vec2(571.+33.*cos(t*.68),335.+16.*sin(t)),92.,-1.54*lift);
  pos+=drift(pos,t*.72,v)*uCurl*(.52+v*.42);
  pos+=(S.xy+S.zw-1.)*(1.97+spray*14.);
  float z=.057+.31*v+.09*w+.14*cap+.04*fold;
  float light=.62+.38*sq(fold)+.15*w;
  float reveal=smoothstep(37.72+abs(u-.63)*8.7,42.11+abs(u-.63)*5.38,T);
  float edge=smoothstep(.0,.24,u)*(1.-smoothstep(.73,1.,u))*smoothstep(.01,.17,v)*(1.-smoothstep(.78,1.,v));
  float weight=edge*reveal*tideEnergy()*light*(.55-.29*spray);
  tidePoint(pos,vec2(640.,367.),z,weight,.56+.21*w+.14*v,.56+.36*fold,spray,.64);
}

// Vertex spans correspond to the cohorts in WATER_COHORTS.
void main(){
  gl_Position=vec4(3.,3.,0.,1.);gl_PointSize=1.;vLight=vec4(0.);vGlass=vec2(0.);
  int id=gl_VertexID;
  uint s=uint(id)+uint(uSeed)*95171u;
  R=rnd(s);S=rnd(s+651523u);H=rnd(s+1615853u);
  T=uT+(S.w-.5)*.009;
  pull=smoothstep(46.16,47.21,T);
  release=smoothstep(47.62,48.83,T);
  if(uFree==1){freeInk(id);return;}
  if(id<15000)nib();
  else if(id<56000)tap(id);
  else if(id<294000)wake();
  else if(id<484000)shell();
  else if(id<593000)ripples();
  else if(id<632000)catchStream();
  else if(id<775000)shore();
  else if(id<1035000)breaker();
  else undertow();
}`;

export const waterFragment = `varying vec4 vLight;
varying vec2 vGlass;
layout(location=0) out vec4 backLayer;
layout(location=1) out vec4 waterLayer;
layout(location=2) out vec4 frontLayer;

void main() {
  vec2 d=gl_PointCoord*2.-1.;
  float r2=dot(d,d);
  float spot=exp(-4.42*r2)*(1.-smoothstep(.64,1.,r2));
  float pearl=exp(-4.31*r2)*(1.-smoothstep(.73,1.,r2));
  vec4 flux=vLight*vec4(spot,spot,spot,pearl);
  if(vGlass.y>.5) {
    float contour=exp(-32.*(r2-.52)*(r2-.52));
    float eye=exp(-16.*dot(d+vec2(.28,.29),d+vec2(.28,.29)));
    float lens=(1.-smoothstep(.46,.97,r2));
    flux=vLight*(.14+.78*contour)*lens;
    flux.b+=vLight.r*max(.0,.65*d.y)*contour;
    flux.a+=vLight.r*(2.14*eye+.18*contour);
  }
  float farWeight=1.-smoothstep(.13,.39,vGlass.x);
  float nearWeight=smoothstep(.631,.817,vGlass.x);
  backLayer=flux*farWeight;
  waterLayer=flux*(1.-farWeight-nearWeight);
  frontLayer=flux*nearWeight;
}`;

export const waterPasses = {
  waterPack: `uniform sampler2D uFront;
void main() {
  vec4 back=texture2D(uImage,vUv),mid=texture2D(uOther,vUv),front=texture2D(uFront,vUv);
  gl_FragColor=vec4(back.r,mid.r,front.r,back.b+mid.b+front.b);
}`,
  waterSmooth: `uniform vec2 uStep;
void main() {
  // Symmetric bilinear taps give a normalized Gaussian with no energy drift.
  vec4 c=.227027*texture2D(uImage,vUv);
  c+=.316216*(texture2D(uImage,vUv+1.384615*uStep)+texture2D(uImage,vUv-1.384615*uStep));
  c+=.070270*(texture2D(uImage,vUv+3.230769*uStep)+texture2D(uImage,vUv-3.230769*uStep));
  gl_FragColor=c;
}`,
  repairMask: `uniform float uLuma,uCrop;uniform vec4 uPlane,uBounds;
    void main(){
      vec4 base=texture2D(uImage,vUv),edit=texture2D(uOther,vUv);
      float m=base.a*mix(1.,dot(base.rgb,vec3(.2126,.7152,.0722)),uLuma);
      m=mix(m,edit.r,edit.a);
      if(uCrop>.5){
        vec2 p=vec2(vUv.x*1280.,(1.-vUv.y)*720.)-uPlane.zw;
        p=vec2(dot(p,uPlane.xy),dot(p,vec2(-uPlane.y,uPlane.x)))/dot(uPlane.xy,uPlane.xy);
        vec2 d=min(p-uBounds.xy,uBounds.zw-p);
        m*=smoothstep(0.,4.,min(d.x,d.y));
      }
      gl_FragColor=vec4(1.,1.,1.,m);
    }`,
  waterResolve: `uniform sampler2D uFront, uNear, uHalo, uHoldout, uPlate;
uniform vec3 uDeep,uCrest;
uniform float uStrength,uGlint,uOver,uCaustics,uWrap,uLuma,uHand;
uniform vec4 uPlane,uBounds;
uniform vec2 uCursor,uPalmCenter;
uniform float uCursorPower,uTime,uBloom,uClip;
const vec2 px=vec2(1./1280.,1./720.);

vec4 over(vec4 a,vec4 b) {return b+(1.-b.a)*a;}
vec4 pigment(vec3 c,float alpha) {return vec4(c*alpha,alpha);}
float holdout(vec2 uv){
  vec4 m=texture2D(uHoldout,uv);
  return m.a*mix(1.,dot(m.rgb,vec3(.2126,.7152,.0722)),uLuma);
}
// A broad, translucent body with a narrow sun-facing highlight. Use a soft
// shoulder so even thousands of overlapping particles do not burn a white line.
vec4 light(vec4 source,float density,float slope,float z,float power,vec3 paper,float sun){
  float x=source.r;
  float bead=source.a*uGlint;
  float optical=log(1.+1.31*x)+.24*min(1.63*x,density)+.94*bead;
  float alpha=1.-exp(-uStrength*power*optical);
  if(alpha<.0003)return vec4(0.);
  float hue=clamp((source.g+.001)/(x+.002),0.,1.);
  float silk=clamp(source.b/(x+.003),0.,2.24);
  float body=smoothstep(.04,1.75,density);
  float ray=clamp((x-.71*density)/(.42+x),0.,1.);
  float edge=clamp(slope/(.21+density),-1.,1.);
  vec3 ocean=mix(uDeep,uCrest,smoothstep(.07,1.,hue+.091*z));
  vec3 blue=mix(ocean,vec3(.086,.53,.85),.15);
  vec3 tint=mix(vec3(.38,.82,.93),blue,smoothstep(.0,.57,x+.13*density));
  tint=mix(tint,uDeep,(.37+.17*(1.-hue))*body*(1.-ray));
  tint=mix(tint,uCrest,clamp(.42*ray+.22*edge,0.,.72));
  tint=mix(tint,vec3(.68,.87,.96),.11*(1.-z));
  tint=mix(tint,paper,.19+.068*(1.-ray));
  float facing=smoothstep(.01,.57,edge);
  float ridge=clamp(.69*ray+.88*facing+.64*(silk-.76),.0,1.42);
  float sheen=uGlint*ridge*(1.-exp(-1.52*x))*(.32+.56*body)*(.46+1.76*sun);
  float glint=1.-exp(-1.38*bead-sheen);
  vec3 foam=mix(vec3(.81,.94,1.),vec3(.96,1.,.987),.31+.6*hue);
  tint=mix(tint,foam,glint);
  float spark=1.-exp(-bead*1.73-.23*sheen*sheen);
  tint=mix(tint,vec3(1.,1.,.993),spark);
  return pigment(tint,alpha);
}
// Caustic lines converge and open out as the local liquid normal changes.
float refraction(vec2 coord) {
  vec2 p=coord*.048+vec2(.23,.36)*uTime;
  vec2 field=p+.71*sin(p.yx*1.54+vec2(.68,-.59)*uTime+sin(p*.91));
  float k=sin(field.x+sin(field.y*1.31))+.81*cos(field.y-.56*sin(p.x*1.35+uTime));
  return exp(-21.*k*k);
}
// Project a localized source into the exposure range of the actual plate.
// The pre-multiplied amount carries only light; it cannot grey an empty pixel.
vec4 radiance(vec4 a,vec3 energy) {
  vec3 e=clamp(energy,0.,1.);
  float k=max(max(e.r,e.g),e.b);
  a.rgb=min(vec3(1.),a.rgb+e);
  a.a=max(max(max(a.r,a.g),a.b),a.a+(1.-a.a)*k);
  return a;
}
void main(){
  vec4 back=texture2D(uImage,vUv), current=texture2D(uOther,vUv), front=texture2D(uFront,vUv);
  vec4 focus=texture2D(uNear,vUv), halo=texture2D(uHalo,vUv);
  vec4 slope=texture2D(uNear,vUv+vec2(1.1,-1.3)*px)-texture2D(uNear,vUv-vec2(1.1,-1.3)*px);
  float occlusion=holdout(vUv);
  vec2 pos=vec2(vUv.x*1280.,(1.-vUv.y)*720.)-uPlane.zw;
  pos=vec2(dot(pos,uPlane.xy),dot(pos,vec2(-uPlane.y,uPlane.x)))/dot(uPlane.xy,uPlane.xy);
  vec2 d=min(pos-uBounds.xy,uBounds.zw-pos);
  float canvas=smoothstep(0.,17.,min(d.x,d.y));
  float amount=clamp(uStrength,0.,1.);
  // Refracted caustic streaks project down and right on the paper; their
  // offset is larger for a layer which is physically farther from the canvas.
  float caustic=texture2D(uNear,vUv+px*vec2(-3.,6.)).r*.44+
    texture2D(uNear,vUv+px*vec2(-8.,15.)).g+
    texture2D(uNear,vUv+px*vec2(-15.,25.)).b;
  float projected=refraction(pos+vec2(slope.r,slope.g)*1.28);
  float white=(1.-exp(-.82*caustic))*(.19+.45*projected)*uCaustics;
  float energy=1.-exp(-.47*halo.a-.096*focus.a);
  float luminous=amount*canvas*(.21*energy+white*.83);
  vec4 water=pigment(mix(vec3(.55,.95,1.),vec3(.95,1.,1.),clamp(white*2.1,0.,1.)),luminous);
  vec2 delta=px*vec2(slope.r-slope.g,slope.g+slope.b)*3.5;
  vec4 base=texture2D(uPlate,vUv+clamp(delta,-5.*px,5.*px));
  vec3 paper=mix(vec3(.59,.85,1.),base.rgb,base.a);
  float sun=.5+.5*sin(.071*pos.x+.042*pos.y-.91*uTime+1.59*sin(.024*pos.x-.015*pos.y-.41*uTime));
  sun=smoothstep(.27,.96,sun)*(.61+.39*sin(.113*pos.y+.92*uTime));
  water=over(water,light(back,focus.r,slope.r,.0,.79,paper,sun));
  water=over(water,light(current,focus.g,slope.g,.53,1.02,paper,sun));
  float lip=1.-.25*(holdout(vUv+px*vec2(8.,0.))+holdout(vUv-px*vec2(8.,0.))+
                     holdout(vUv+px*vec2(0.,8.))+holdout(vUv-px*vec2(0.,8.)));
  float reflected=uWrap*amount*occlusion*(.43*energy+.23*(1.-exp(-.91*focus.a)))*(.32+1.68*lip);
  vec4 reflectedHand=pigment(mix(vec3(.31,.83,1.),vec3(.79,.98,1.),clamp(lip,0.,1.)),reflected);
  water=water*(1.-occlusion)+reflectedHand;
  float frontPower=mix(1., uOver*uHand,occlusion);
  water=over(water,light(front,focus.b,slope.b,1.,frontPower,paper,sun));
  // Keep the baked reticle legible even where a near-side strand crosses it.
  float r=length(pos-uCursor);
  float pulse=exp(-pow(abs(uTime-24.20)*4.,2.))+exp(-pow(abs(uTime-25.60)*4.3,2.));
  float nib=uCursorPower*(.33+pulse*.68)*exp(-.0014*r*r);
  float wrapLight=1.-occlusion*(1.-.57*uWrap*uHand);
  float line=1.-exp(-.43*focus.a);
  float local=(.096*line+.094*energy)*canvas*wrapLight;
  float flash=1.-exp(-1.07*(back.a+current.a+front.a));
  float pickup=exp(-pow(abs(uTime-47.3)*2.41,2.))*exp(-.00062*dot(pos-uPalmCenter,pos-uPalmCenter));
  float brightness=amount*uBloom*(local*(.64+.4*sun)+.44*nib+.31*pickup+.25*flash*wrapLight);
  water=radiance(water,vec3(.64,.94,1.)*brightness);
  float hud=max(1.-smoothstep(2.2,4.3,r),1.-smoothstep(1.5,4.3,abs(r-18.3)));
  water*=1.-uCursorPower*hud;
  water*=mix(1.,canvas,uClip);
  gl_FragColor=water.a<.00196?vec4(0.):vec4(water.rgb/water.a,water.a);
}`
};
