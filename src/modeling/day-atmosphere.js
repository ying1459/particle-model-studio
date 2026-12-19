import * as THREE from 'three';
import { VOLUME_LIMIT } from '../core/surface-response.js';
import { weatherGLSL } from './weather-shade.js';
import { sunDepthGLSL } from './day-transport.js';

// A small periodic stationary random field. Sampling the same volume in
// metres is what makes wisps travel through space rather than with the lens.
export function atmosphereNoise(){
  const size=64,data=new Uint8Array(size**3*4);
  let n=0x1a3bda10;
  for(let i=0;i<data.length;i++){
    n=(Math.imul(1664525,n)+1013904223)>>>0;
    data[i]=n>>>24;
  }
  // The fourth channel is a toroidal cellular distance field. Splat
  // distances in a bounded neighbourhood rather than testing 27 neighbours
  // for every texel. RGB retains the exact same random field as before.
  const cell=8,mask=size-1;
  for(let i=3;i<data.length;i+=4)data[i]=0;
  for(let z=0;z<size;z+=cell)for(let y=0;y<size;y+=cell)for(let x=0;x<size;x+=cell){
    const i=4*((z*size+y)*size+x);
    const cx=x+cell*data[i]/256,cy=y+cell*data[i+1]/256,cz=z+cell*data[i+2]/256;
    for(let k=Math.ceil(cz-cell);k<=cz+cell;k++)for(let j=Math.ceil(cy-cell);j<=cy+cell;j++){
      const yz=(k-cz)**2+(j-cy)**2;
      if(yz>=cell*cell)continue;
      const offset=((k&mask)*size+(j&mask))*size;
      for(let l=Math.ceil(cx-cell);l<=cx+cell;l++){
        const p=(offset+(l&mask))*4+3;
        const v=255-255*Math.sqrt(yz+(l-cx)**2)/cell;
        if(v>data[p])data[p]=Math.round(v);
      }
    }
  }
  const tex=new THREE.Data3DTexture(data,size,size,size);
  tex.minFilter=tex.magFilter=THREE.LinearFilter;
  tex.wrapS=tex.wrapT=tex.wrapR=THREE.RepeatWrapping;
  tex.needsUpdate=true;
  return tex;
}
const shared=`
  uniform highp sampler3D uSkyNoise;
  vec3 vaporNoise(vec3 p){
    vec3 t=fract(p);
    return textureLod(uSkyNoise,(floor(p)+t*t*(3.-2.*t)+.5)/64.,0.).rgb;
  }
  float hazePhase(float mu,float g){
    float d=max(.001,1.+g*g-2.*mu*g);
    return (1.-g*g)*.07957747/(d*sqrt(d));
  }
`;

// RGB-band approximation of single scattering through concentric air
// shells. Kilometres internally; the scene and its cloud base use metres.
export const skyDensity=shared+`
  uniform vec4 uCloudLayer;
  float cellEdge(vec3 p){
    return textureLod(uSkyNoise,(p+.5)/64.,0.).a;
  }

  float cloudFrequency(){return 1./max(.16,worldOptics.x*1.98);}
  vec3 skyDrift(){return vec3(seed*.137-speed*wind*.017,seed*.276,seed*.318-speed*wind*.006);}
  float cloudShape(vec3 p,float level,bool cameraRay){
    // Horizontal weather systems and broken, scalloped edges at different scales.
    // Oblique octave frames prevent horizontal terracing as a grazing
    // ray crosses nearly parallel Z lattice slices.
    vec3 r=p*vec3(1.27,1.84,1.27);
    r.xz=mat2(.813878,.581035,-.581035,.813878)*r.xz;
    r.yz=mat2(.946043,-.324042,.324042,.946043)*r.yz;
    vec3 w=vaporNoise(r*.63+vec3(0.,0.,17.));
    r+=(w-.5)*.84;
    vec3 base=vaporNoise(r);
    vec3 b=vaporNoise(2.23*r.yzx+base*.55);
    float mass=.48*base.r+.27*b.g+.14*vaporNoise(4.67*r-b).b+
      .075*vaporNoise(9.41*r+base+w).r+.035*vaporNoise(19.4*r+vec3(7.)).b;
    float profile=smoothstep(.0,.147,level)*(1.-smoothstep(.44+.28*w.x,1.,level));
    float field=mass+.11*(w.r-.5)-(.827-.485*clouds);
    float contrast=uCloudLayer.w;
    if(contrast>.001){
      // Billows are round at the top; near the base the same cells tear
      // holes in the cloud. Sun rays see the same large-scale silhouette.
      vec3 p0=r*vec3(23.,21.,23.)+w*6.6+b*1.48;
      float ridge=cellEdge(p0);
      float ragged=cellEdge(2.81*p0.zxy+base*4.35);
      float detail=.148*(ridge-.47)+.12*(ragged-.47);
      if(cameraRay){
        vec3 q=7.27*p0.yzx+b*4.1+ridge*1.68;
        float curl=cellEdge(q);
        detail+=.078*(curl-.48)+.047*(cellEdge(q.zxy*2.42+curl*2.)-.48);
      }
      field+=contrast*(detail*mix(-.712,1.,smoothstep(.06,.53,level))-.013);
    }
    return max(0.,field+.112*profile-.085)*profile*(1.+1.28*contrast);
  }
`;

export const outdoorSky=skyDensity+`
  uniform vec4 uSolarSky;
  uniform float uCloudPhase,uSkyProbe;
  uniform int uViewCloudSteps;
  vec3 spectralSky(vec3 ray){
    const float R=6371.;
    float h0=max(0.,cameraPosition.y*.001);
    float y=max(.004,ray.y);
    float mu=clamp(dot(ray,sun),-1.,1.);
    float rayPhase=.0596831*(1.+mu*mu);
    float sunH=max(.042,sun.y);
    float miePhase=hazePhase(mu,.79);
    float turb=uSolarSky.x;
    vec3 beta=vec3(.0058,.01352,.0331);
    float aerosol=.0029+.0037*turb;
    float top=R+76.,radius=R+h0,proj=radius*y;
    float end=sqrt(proj*proj+top*top-radius*radius)-proj;
    vec3 light=vec3(0.);
    vec2 depth=vec2(0.);
    for(int i=0;i<12;i++){
      float a=float(i)/12.,b=float(i+1)/12.;
      float mid=.5*end*(a*a+b*b),len=end*(b*b-a*a);
      float h=h0+mid*y+mid*mid*(1.-y*y)/(2.*radius);
      vec2 gas=exp(-h/vec2(8.,1.24));
      vec2 section=gas*len;
      vec2 toSun=gas*vec2(8.,1.24)/max(.045,sunH+mid*mu/radius);
      vec2 optical=depth+.5*section+toSun;
      vec3 trans=exp(-beta*optical.x-aerosol*optical.y-.00022*optical.x);
      light+=trans*(beta*section.x*rayPhase+vec3(aerosol*section.y*miePhase*.91));
      depth+=section;
    }
    vec3 hue=mix(skyTop,skyEdge,exp(-y*5.4));
    vec3 ambient=hue*(.16+.064*turb);
    vec3 sky=light*mix(vec3(1.),sunTint,.46)*max(7.,uSolarSky.z*3.96);
    return (sky+ambient)*uSolarSky.y;
  }
  vec3 daylightSky(vec3 d){
    vec3 base=spectralSky(d);
    float elevation=max(.01,d.y);
    vec3 eye=cameraPosition*.001;
    float low=uCloudLayer.x*.001;
    float span=uCloudLayer.y*.001;
    float first=clamp((low-eye.y)/elevation,0.,39.);
    float last=clamp((low+span-eye.y)/elevation,0.,39.);
    float mu=clamp(dot(d,sun),-1.,1.);
    float phase=.83+2.53*hazePhase(mu,.61);
    float T=1.;
    vec3 color=vec3(0.);
    if(d.y>.012&&clouds>.015&&first<last){
      int count=uSkyProbe>.5?32:uViewCloudSteps;
      float stride=(last-first)/float(count);
      float j=.03+.94*fract(hash(gl_FragCoord.xy)+(uSkyProbe>.5?.0:uCloudPhase));
      vec3 drift=skyDrift();
      float freq=cloudFrequency();
      for(int i=0;i<32;i++){
        if(i>=count)break;
        float t=first+(float(i)+j)*stride;
        vec3 p=eye+d*t;
        float level=(p.y-low)/span;
        vec3 q=p*freq+drift;
        float density=cloudShape(q,level,true);
        if(density>.0001){
          float L=min(1.22,(1.-level)*span/max(.073,sun.y));
          float h=L*sun.y/span;
          vec3 v=sun*L*freq;
          float a=cloudShape(q+v*.082,level+.082*h,false);
          float b=cloudShape(q+v*.314,level+.314*h,false);
          float c=cloudShape(q+v*.708,level+.708*h,false);
          float depth=uCloudLayer.z*L*4.12*(.065*density+.177*a+.262*b+.496*c);
          float visibility=exp(-depth);
          // A broad daylight component remains after the narrow direct
          // lobe is shadowed. Influence fades with the integrated depth,
          // not a fixed uniform gray mixed over the render.
          float soft=.363*exp(-.33*depth)+.129*exp(-.076*depth);
          float edge=1.-exp(-density*9.81);
          vec3 ambient=cloudTint*(.238+.37*level+.084*edge)+.172*base;
          vec3 lit=ambient+(.811*visibility+soft)*sunTint*phase*(.175+.157*uSolarSky.z);
          float haze=1.-exp(-t*(.036+.011*uSolarSky.x));
          vec3 value=mix(lit*worldOptics.y*uSolarSky.y,base,haze);
          float k=exp(-density*stride*uCloudLayer.z*4.12);
          color+=T*(1.-k)*value;T*=k;
          if(T<.012)break;
        }
      }
    }
    float r=length(sun-d);
    float disc=1.-smoothstep(.0042*solarRadius,.0051*solarRadius,r);
    float glare=.34*exp(-r*14.)+.66*exp(-r*70.);
    base+=sunTint*glow*(glare+disc*7.8)*uSolarSky.z;
    float dusk=mix(.006,1.,smoothstep(-.238,.008,sun.y));
    return dusk*mix(skyEdge*uSolarSky.y,color+T*base,smoothstep(-.043,.038,d.y));
  }
`;

// Radiance integral on the camera-to-fragment segment. The same light-space
// depths used by opaque surfaces stop the solar term of the suspended dust.
// The transmittance is spectral, and the optional density variations live in
// scene space so orbit/animation/export sample the same moving air.
export const solarAir=shared+sunDepthGLSL+weatherGLSL+`
  float mediumVisibility(vec3 p){
    vec3 q=(p-uSkyOrigin)*uSunAxes;
    float edge=max(max(abs(q.x),abs(q.y)),abs(q.z)*.65)*uSkyField.x;
    if(edge>=.97)return solarShadow(p,uSkyField.y,1.,.00008);
    float localShade=solarShadow(p,uSkyField.x,0.,.00011);
    if(edge<=.79)return localShade;
    return mix(localShade,solarShadow(p,uSkyField.y,1.,.00008),smoothstep(.79,.97,edge));
  }
  uniform vec3 uAirSpan;
  uniform vec2 uAirProfile;
  uniform vec4 uMist,uAir;
  uniform vec3 uSky;
  uniform float uFar;
  layout(location=1) out highp vec4 through;
  float airExtinction(vec3 p,float dist){
    float y=clamp((uMist.y-p.y)/uMist.z,-8.,5.);
    float enter=uAirSpan.x>.001?mix(.012,1.,smoothstep(uAirSpan.x*.655,uAirSpan.x*1.31,dist)):1.;
    float ramp=pow(max(.025,(dist-uAirSpan.x)*.01),uAirProfile.x-1.)*uAirProfile.x;
    float rho=uMist.x*exp(y)*enter*clamp(ramp,.05,5.);
    if(uAirProfile.y>0.||uMist.w>0.){
      vec3 q=(p-vec3(uAir.y,0.,0.))/uAir.x;
      q.y*=2.51;
      vec3 cell=vaporNoise(q+vec3(12.,21.,9.));
      float roll=.66*cell.g+.242*vaporNoise(q*2.7+cell*.67).x+.098*vaporNoise(q*6.8).b;
      rho*=exp(clamp((roll-.51)*(3.71*uAirProfile.y+1.28*uMist.w),-3.,2.4));
    }
    return rho;
  }
  // Coarse optical thickness from the illuminated surface to this point.
  // Probe the *same moving carrier*; adding independent animated dark
  // noise to the colour makes the volume look like an overlaid sticker.
  float vaporShade(vec3 pos,vec3 local,vec3 toSun,vec4 prm,vec4 data){
    float q=dot(toSun,toSun),b=dot(local,toSun);
    float len=(sqrt(max(.0,b*b+q*(1.-dot(local,local))))-b)/max(1e-12,q);
    float phase=uClock*data.x;
    vec3 start=(pos-vec3(phase,phase*.24,0.))*prm.y+vec3(data.w);
    float optical=0.;
    for(int s=0;s<3;s++){
      float u=len*(float(s)+.33)/3.;
      vec3 here=local+u*toSun;
      vec3 p=start+u*prm.y*uSunAxes[2];
      p+=(noise3(p*.81+phase*.23).rgb-.5)*prm.w*1.45;
      vec4 n=noise3(p);
      float m=.54*n.r+.28*noise3(2.12*p+n.rgb*.83).g+.09;
      float shell=1.-dot(here,here);
      optical+=smoothstep(.024,.76,shell)*smoothstep(.433,.691,m+.087*shell+.46*(prm.z-.5));
    }
    return exp(-optical*prm.x*len*.33333);
  }
  uniform sampler2D uWorkTiles;
  uniform bool uEdit;
  void main(){
    if(uEdit&&texelFetch(uWorkTiles,ivec2(v*vec2(textureSize(uDepth,0)))/16,0).r<.5)discard;
    vec4 q=uInverse*vec4(v*2.-1.,texture2D(uDepth,v).x*2.-1.,1.);
    vec3 endpoint=q.xyz/q.w;
    float surface=length(endpoint);
    vec3 direction=normalize(mat3(uViewToScene)*endpoint);
    vec3 eye=uViewToScene[3].xyz;
    float atmospheric=-endpoint.z>uFar*.978?uAirSpan.z:1.;
    float airEnd=uMist.x>0.&&atmospheric>0.?min(surface,uAirSpan.x+uAirSpan.y):0.;
    float last=airEnd;
    // Compact the ray's actual intersections. Independent integration in
    // object order would jump when the camera passes two overlapping banks.
    vec2 cuts[${VOLUME_LIMIT}];
    int indices[${VOLUME_LIMIT}];
    int count=0;
    for(int i=0;i<${VOLUME_LIMIT};i++){
      if(i>=uCount)break;
      vec3 ro=(uVolumes[i]*vec4(eye,1.)).xyz;
      vec3 rd=mat3(uVolumes[i])*direction;
      float r=dot(rd,rd),h=dot(rd,ro);
      float det=h*h-r*(dot(ro,ro)-1.);
      if(det<=.0)continue;
      float lo=max(.0,(-h-sqrt(det))/r);
      float hi=min(surface,(-h+sqrt(det))/r);
      if(hi-lo<.0001)continue;
      indices[count]=i;
      cuts[count]=vec2(lo,hi);
      count++;last=max(last,hi);
    }
    vec3 T=vec3(1.),L=vec3(0.);
    vec3 sunDir=uSunAxes[2];
    float mu=clamp(dot(direction,sunDir),-1.,1.);
    float g=uDayControls.y;
    float phase=.27*.0596831*(1.+mu*mu)+.73*hazePhase(mu,g);
    vec3 daylight=uDaySun*phase*uDayControls.x;
    vec3 sky=(uSky*vec3(1.05,1.23,1.41)+vec3(.024,.031,.043))*(.96+.16*mu);
    vec3 tint=mix(vec3(.703,.914,1.184),vec3(1.),clamp(uDayControls.z*.071,0.,1.));
    float jitter=.112+.776*fract(uFilmPhase+52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
    float detail=min(float(uSteps),floor((176.-float(uSteps))/float(max(1,count)))-2.);
    float t=0.;
    for(int j=0;j<192;j++){
      if(t>=last||max(T.r,max(T.g,T.b))<.003)break;
      float next=last;
      if(t<airEnd)next=min(airEnd,t+airEnd/float(uSteps));
      bool inside=false;
      for(int k=0;k<${VOLUME_LIMIT};k++){
        if(k>=count)break;
        vec2 interval=cuts[k];
        if(t<interval.x)next=min(next,interval.x);
        else if(t<interval.y){
          next=min(next,min(interval.y,t+(interval.y-interval.x)/detail));
          inside=true;
        }
      }
      float ds=next-t,dist=t+jitter*ds;
      if(t>=airEnd&&!inside){t=next;continue;}
      vec3 pos=eye+direction*dist;
      float ext=t<airEnd?airExtinction(pos,dist)*atmospheric:0.;
      float vis=mediumVisibility(pos);
      float direct=vis*shadeAt(pos,sunDir);
      vec3 sigma=tint*ext;
      vec3 source=sigma*(sky*(.62+.38*vis)+daylight*direct);
      if(inside)for(int k=0;k<${VOLUME_LIMIT};k++){
        if(k>=count)break;
        if(dist<cuts[k].x||dist>cuts[k].y)continue;
        int i=indices[k];
        vec4 prm=uParams[i],data=uMedia[i];
        vec3 local=(uVolumes[i]*vec4(pos,1.)).xyz;
        float rho=cloud(pos,local,prm,data,uFogColor[i].a);
        if(rho<.00003)continue;
        vec3 shadowRay=mat3(uVolumes[i])*sunDir;
        float transmission=uWeatherBanks.y>=.999?1.:
          mix(vaporShade(pos,local,shadowRay,prm,data),1.,uWeatherBanks.y);
        vec3 sunlit=uDaySun*(direct*(.18+.82*transmission)*hazePhase(mu,data.y));
        vec3 bounce=uSkyFill*vec3(.85,.97,1.12)*(.75+.42*transmission);
        vec3 scatter=spotRadiance(pos,direction,data.y)+sunlit+bounce;
        sigma+=vec3(rho);
        source+=rho*uFogColor[i].rgb*data.z*scatter;
      }
      vec3 stepT=exp(-sigma*ds);
      L+=T*(1.-stepT)*source/max(vec3(1.e-7),sigma);
      T*=stepT;
      t=next;
    }
    gl_FragColor=vec4(L,1.);
    through=vec4(T,-endpoint.z);
  }
`;
