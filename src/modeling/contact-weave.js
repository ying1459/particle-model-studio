import { contactField } from './contact-shaders.js';

// Advection in the part's rest space. Each sheet is parameterised by a
// continuous transverse coordinate (lane) and the age of the particle.
// Neighbouring trajectories fold together. The compression between them,
// rather than a glowing solid tube, generates the caustic edges.
export const weaveVertex=contactField+`
uniform vec3 uContactUp,uContactWake;
uniform vec4 uContactFlow;
uniform vec3 uContactGrain;
uniform vec2 uContactDensity;
uniform mat4 uContactLens;
attribute vec4 aTint;
#ifdef CONTACT_STRANDS
  attribute vec4 aRoot;
#else
  attribute float aSeed;
  attribute vec3 aNormal;
#endif
varying vec3 vEnergy;
varying vec2 vShape,vVector;
varying float vAbsorb;
#ifndef CONTACT_STRANDS
  varying vec2 vFlash;
  varying vec2 vChip;
#endif

// Basis and launch parameters are invariant for all evaluations at one root.
vec3 ux,uy,uz,rnd,local;
float t,branch,lane,lengthR,share,spread,roll,clockPhase,headroom,sheetId,over;
void launch(vec3 rel,float seed,vec3 center,float elapsed){
  uz=uContactAxis;
  vec3 right=normalize(cross(uContactUp,uz));
  vec3 up=normalize(cross(uz,right));
  ux=right*uContactFold.x+up*uContactFold.y;
  uy=up*uContactFold.x-right*uContactFold.y;
  local=vec3(dot(rel,ux),dot(rel,uy),dot(rel,uz));
  rnd=fract(vec3(seed*197.31,seed*397.71,seed*1553.91));
  // On release the carrier holds its phase while each grain retracts
  // along its own flow map, rather than continuing to fly out as it fades.
  t=(uContactClock-.9*elapsed)*uContactFlow.w;
  vec4 lens=uContactLens*vec4(center,1.);
  float side=dot(lens.xy,uContactFold.xy)/max(.001,lens.w);
  float edge=dot(lens.xy,vec2(-uContactFold.y,uContactFold.x))/max(.001,lens.w);
  headroom=1.-.64*smoothstep(-.05,.79,edge*sign(uContactFlow.z));
  float wind=mix(uContactFold.z,-.96*sign(side),smoothstep(.09,.85,abs(side))*(1.-pow(abs(uContactFold.z),5.)));
  // Branch choice does not change as the contact moves across the frame;
  // only the lengths exchange weight. Bias +/-1 locks a single direction.
  branch=step(.5-.5*pow(abs(uContactFold.z),4.)*sign(uContactFold.z),rnd.y)*2.-1.;
  share=clamp(.5+.56*wind*branch,0.,1.);
  float offset=fract(seed*853.51)*2.-1.;
  // Trace families correspond to neighbouring parts of the touched surface.
  // They exchange depth at a crossing. Missed by either sheet, a small
  // number of lifted fragments drift independently in the surrounding air.
  sheetId=smoothstep(-.38,.24,local.y+.37*local.x*branch+.19*local.z+.2*offset+.062*sin(7.*local.z));
  over=sheetId-.5;
  lane=clamp(.72*local.y+.18*local.x*branch+.12*local.z+.54*offset-.41*over,-1.4,1.4);
  spread=uContactFold.w;
  lengthR=uContactFlow.x*mix(1.06,4.15,share)*(.94+.04*rnd.z+.045*lane+.14*over);
  roll=uContactFlow.y*6.283185;
  clockPhase=t*.86+.24*sin(t*.43)+.62*branch;
}
// A radius-dependent rotation has unit Jacobian determinant. Compose a
// pair of oppositely spinning vortices to stretch the sheet without the
// grain/noise discontinuities of independent random accelerations.
vec2 turn(vec2 p,vec2 center,float falloff,float angle){
  vec2 d=p-center;
  float a=angle*exp(-dot(d,d)*falloff);
  return center+cos(a)*d+sin(a)*vec2(-d.y,d.x);
}
vec3 flowAt(vec3 rel,float s){
  float a=clamp(s,0.,1.08);
  float open=1.-exp(-5.*a);
  float arc=sin(3.141593*min(a,1.));
  float phi=clockPhase-a*3.3;
  float lace=.085*sin(lane*9.2+phi*.78)+.036*sin(lane*18.-phi);
  float pleat=lane+.58*lace;
  float twist=roll*(a*1.3+.12)+pleat*1.51-.64*sin(phi*.72)+branch+over*1.06;
  float ripple=.15*sin(phi*.93)+.2*cos(phi*1.2+pleat*2.);
  float wave=5.61*a+.64*sin(phi*.95)*arc+1.4*pleat*arc+over*1.01;
  float width=(.36*open+.49*arc)*(1.+ripple+.15*sin(twist));
  float drape=width*(sin(twist)*pleat+.85*lace+.26*cos(twist*1.16));
  float run=a+.033*arc*cos(4.6*a+phi*.16);
  float rise=.103*(sin(wave)-sin(over*1.01)*(1.-a))+.025*arc*sin(a*9.+1.6+phi*.46);
  float fan=.14*over*arc*cos(5.9*a-.35+sin(phi*.81))+.105*over*open;
  float x=run+.068*spread*width*pleat*cos(twist);
  float y=a*uContactFlow.z*(.85+.16*lane)+spread*(rise*(share*1.86-.82)+.186*drape+fan);
  float z=(.18+.084*sin(wave*.62+phi*.73))*open+.1*arc+spread*(width*pleat*.115*cos(twist)+over*arc*.145*sin(5.9*a-.35+sin(phi*.81)));
  float spin=smoothstep(.0,.23,a)*uContactGrain.z;
  float direction=share*1.42-.53;
  float stage=clockPhase*.73+over*.8;
  vec2 sheet=vec2(x,y);
  vec2 hub=vec2(.34+.049*sin(stage),.3*uContactFlow.z+.112*direction+.039*cos(stage));
  sheet=turn(sheet,hub,37.,spin*direction*(1.76+.58*sin(stage))*(.86+.71*over));
  hub=vec2(.661+.049*cos(stage*.73),.56*uContactFlow.z-.075*direction+.064*sin(stage));
  sheet=turn(sheet,hub,29.,-spin*direction*(1.31+.48*cos(stage))*(.84-.56*over));
  // Advection on successively shorter scales breaks the repeated parallel
  // lines, without burning a separate curl-noise volume for every object.
  float f=.31*spin;
  sheet.y+=f*.019*sin(sheet.x*28.+2.7*sheet.y-stage*2.7);
  sheet.x+=f*.014*sin(sheet.y*37.+5.*sheet.x+stage*1.6);
  sheet.y+=f*.004*sin(sheet.x*61.+7.*sheet.y+stage*2.8);
  vec3 drift=lengthR*(ux*sheet.x*branch+uy*sheet.y*headroom+uz*z);
  drift+=uz*uContactFlow.x*(1.-exp(-9.*a))*.29;
  float melt=.96*(1.-exp(-6.*a));
  vec3 offset=(rnd-.5)*(.033+1.78*pow(rnd.z,8.)+.51*a*a);
  return drift-rel*melt+open*(offset*spread*uContactFlow.x+uContactWake*(.34+.75*a));
}
void main(){
  #ifdef CONTACT_STRANDS
    vec3 rest=aRoot.xyz;
    float seed=aRoot.w;
  #else
    vec3 rest=position;
    float seed=aSeed;
  #endif
  vEnergy=vec3(0.);vShape=vec2(0.);vVector=vec2(1.,0.);
  gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=1.;
  vAbsorb=0.;
  #ifndef CONTACT_STRANDS
    vFlash=vec2(1.,0.);vChip=vec2(0.);
  #endif
  vec2 crest;
  vec4 contact=contactSample(rest,crest);
  if(contact.w<.005||aTint.a<.002)return;
  float pressure=contactEnergy(rest,contact);
  if(pressure<.017)return;
  float front=crest.x;
  float returning=smoothstep(.0,.18,crest.y);
  launch(contact.xyz,seed,rest-uContactBody.x*contact.xyz,crest.y);
  float release=smoothstep(.044,.64-.29*returning,pressure);
  float gate=smoothstep(.018,.47-.19*returning,pressure)*aTint.a*uContactSheen.y*uContactDensity.x;
  float span=pow(clamp(front,0.,1.),.91+.26*returning)*(.26+.77*release);
  float grade=over*.86+(share-.43)*.58+.13*sin(lane*8.+branch)+lane*.15;
  float hot=smoothstep(-.18,.22,grade);
  vec3 dye=mix(uContactEcho,uContactFire,hot);
  float sparks=pow(fract(seed*126.351),9.);
  float ink=(1.-smoothstep(.02,.87,hot))*uContactDensity.y;
  float clarity=smoothstep(.0,.21,front);
  float tick=t*(.21+rnd.z*.12);
  float u,lit;
  #ifdef CONTACT_STRANDS
    float fraction=position.x;
    float start=.001+.114*rnd.x*rnd.x+.041*(.5+.5*sin(rnd.z*32.+t))*rnd.x;
    float end=mix(.49,1.04,fract(seed*68.63));
    u=span*mix(start,end,fraction);
    float ripple=.5+.5*cos(15.*u+3.*lane-6.283*tick+branch*4.);
    float ends=smoothstep(.0,.053,fraction)*(1.-smoothstep(.59,1.,fraction));
    float core=.047+.12*pow(ripple,2.)+.16*pow(ripple,6.);
    float comb=.765+.235*sin(42.*u+lane*3.1-6.3*tick);
    float pulse=exp(-150.*(fraction-.74+.24*returning)*(fraction-.74+.24*returning))*(1.-front);
    lit=gate*uContactSheen.z*ends*core*(.34+1.38*sparks)*(.18+.82*release)*comb;
    lit*=smoothstep(.045,.43,front)*(.5+share*.64)*(1.-smoothstep(.68,.92,rnd.z))*(1.+pulse*1.21);
    // Stratify the pigment at the creases; reserve bright gold for the
    // fine edges of the sheet, not every single trajectory.
    float blaze=smoothstep(.59,.91,ripple)*smoothstep(.31,.7,hot);
    vEnergy=mix(dye,uContactFire,.17*sparks)*lit*(.67+.32*hot+blaze*.94);
    // Keep the origin legible: darker washes are carried into the folds
    // before they accumulate optical depth over the surface.
    vAbsorb=lit*ink*6.6*(.21+.79*smoothstep(.025,.295,u));
    vEnergy*=exp(-ink*3.3)*(.68+.59*smoothstep(.04,.24,u));
  #else
    float phase=fract(seed*73.32+tick);
    float lock=step(rnd.x,.065);
    float trail=pow(phase,1.29)*(.86+.23*rnd.z);
    float chip=smoothstep(.888,.99,fract(seed*839.15))*(1.-lock);
    u=span*mix(trail*(1.-.83*chip),.002+.012*phase,lock);
    chip*=smoothstep(.03,.39,front)*(1.-smoothstep(.065,.26,u));
    vChip=vec2(chip,.5+.5*sin(t*1.98+seed*28.9));
    float cycle=smoothstep(.0,.084,phase)*(1.-smoothstep(.72,1.,phase));
    float glint=pow(max(0.,.5+.5*sin(t*4.28+61.*rnd.x+lane)),8.)*sparks;
    float mica=pow(fract(338.53*seed),16.);
    float facing=abs(dot(aNormal,uz));
    float rim=1.-smoothstep(.0,.62,facing);
    lit=gate*mix((.18+sparks*.97+glint*5.5)*cycle*smoothstep(.025,.34,front)*(.16+.84*release)*(.32+.99*share),
                  (.21+.71*rim+.28*sparks)*uContactGrain.y,lock)*uContactGrain.x;
    dye=mix(dye,vec3(1.,.84,.56),min(1.,glint*.6+mica*.72));
    vAbsorb=lit*ink*(1.42-1.24*mica)*(1.-lock)*smoothstep(.01,.22,u);
    float peel=1.21*smoothstep(.03,.27,u)+.16*(1.-clarity);
    lit*=exp(-ink*1.78*(1.-lock))*(1.+3.35*mica)*(1.-.58*smoothstep(.79,.985,rnd.z))*mix(.49+peel*.69,.67,lock);
    vEnergy=mix(dye,mix(aTint.rgb,dye,.69),lock)*lit;
    vEnergy+=chip*gate*.32*cycle*mix(aTint.rgb,uContactFire,.52)*pow(vChip.y,3.)*uContactGrain.x;
    vAbsorb+=chip*gate*.11*cycle*ink;
  #endif
  float m=uContactBody.x;
  vec3 pos=rest+m*flowAt(contact.xyz,u);
  pos+=uz*m*(.003+.034*release)*smoothstep(0.,.24,front);
  vec4 eye=modelViewMatrix*vec4(pos,1.);
  if(eye.z>=-.0001)return;
  gl_Position=projectionMatrix*eye;
  float pix=uContactSheen.w*.5*projectionMatrix[1][1]*m/(-eye.z);
  float scale=clamp(.58*pix/116.+.42*uContactSheen.w/1080.,.45,3.);
  vec3 velocity=mat3(modelViewMatrix)*(flowAt(contact.xyz,u+.002)-flowAt(contact.xyz,u));
  vec2 tangent=velocity.xy-velocity.z*eye.xy/eye.z;
  tangent/=max(1.e-8,length(tangent));
  #ifdef CONTACT_STRANDS
    float veil=pow(1.-rnd.z,2.6);
    float width=(.164+.084*rnd.x+.16*sparks+veil*10.4)*scale*uContactSheen.x;
    float density=mix(1.,.082,smoothstep(0.,.19,veil));
    vEnergy*=density;vAbsorb*=density;
    float support=max(1.34,width*2.37);
    vec2 side=vec2(-tangent.y,tangent.x)*position.y*support;
    side.x*=projectionMatrix[0][0]/projectionMatrix[1][1];
    gl_Position.xy+=side*(2.*gl_Position.w/uContactSheen.w);
    vShape=vec2(position.y,support/max(.56,width));
    vEnergy*=min(1.,width/.56);vAbsorb*=min(1.,width/.56);
  #else
    float core=scale*uContactSheen.x*(1.38+.52*rnd.x+.91*sparks+1.92*glint+mica*2.4);
    core*=1.+chip*(.87+.77*vChip.y);
    float streak=min(12.,pix*length(velocity)*.87)*(1.-lock)*release;
    float star=smoothstep(.74,1.,mica)*pow(max(0.,sin(t*3.1+lane*12.2+seed*29.)),10.)*(1.-lock);
    float baseSize=clamp(core+streak,1.42,32.);
    vFlash=vec2(1.+star*4.4,star);
    gl_PointSize=min(64.,baseSize*vFlash.x);vFlash.x=gl_PointSize/baseSize;
    vVector=vec2(tangent.x,-tangent.y);
    vShape=vec2(clamp(core/baseSize,.14,1.),glint);
  #endif
}`;

export const weaveFragment=`
uniform sampler2D uSolidDepth;
uniform float uContactSoft;
varying vec3 vEnergy;
varying vec2 vShape,vVector;
varying float vAbsorb;
#ifndef CONTACT_STRANDS
  varying vec2 vFlash;
  varying vec2 vChip;
#endif
void main(){
  float alpha=1.;
  if(uContactSoft>0.){
    float sceneZ=texelFetch(uSolidDepth,ivec2(gl_FragCoord.xy),0).r;
    alpha=smoothstep(.0,uContactSoft,sceneZ-1./gl_FragCoord.w);
  }
  #ifdef CONTACT_STRANDS
    float d=vShape.x*vShape.y;
    alpha*=exp(-d*d*1.22)*(1.-smoothstep(.76,1.,abs(vShape.x)));
  #else
    vec2 q=(gl_PointCoord*2.-1.)*vFlash.x;
    vec2 p=vec2(dot(q,vVector),dot(q,vec2(-vVector.y,vVector.x))/vShape.x);
    float d=dot(p,p);
    float glint=exp(-19.*abs(q.x*q.y)-dot(q,q)*.42)*vFlash.y;
    float sprite=(exp(-d*4.)*1.67+.19*exp(-d*2.))*(1.-smoothstep(.68,1.,d));
    if(vChip.x>.001){
      float ax=abs(p.x+p.y*.55);
      float ay=abs(p.y)/(.24+.56*vChip.y);
      float foil=1.-smoothstep(.46,.84,max(ax,ay));
      sprite=mix(sprite,foil,vChip.x);
    }
    alpha*=min(1.8,sprite+glint);
  #endif
  // Emission and Beer-Lambert extinction on the same path. Transparent
  // negative space never writes black; a zero-ink brush is purely additive.
  gl_FragColor=vec4(vEnergy*alpha,1.-exp(-vAbsorb*alpha));
}`;
