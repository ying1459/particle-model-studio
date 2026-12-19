import { barrierGLSL } from './bounce-volume.js';

// Shared ground/air sun lookup. The sky box is world locked; changing the
// camera or a mirror does not cause its virtual sun and silhouettes to swim.
export const sunDepthGLSL=`
uniform highp sampler2D uDayDepth;
uniform float uFilmPhase;
uniform mat3 uSunAxes;
uniform vec3 uSkyOrigin,uDaySun;
uniform vec4 uSkyField,uDayControls;
vec2 solarUv(vec2 p,float farLayer){
  return (vec2(3.*farLayer,4.)+clamp(p*.5+.5,.0003,.9997)*3.)/vec2(6.,7.);
}
float solarShadow(vec3 p,float radiusInv,float farLayer,float offset){
  vec3 q=(p-uSkyOrigin)*uSunAxes*radiusInv;
  if(max(abs(q.x),abs(q.y))>.997||abs(q.z)>1.69)return 1.;
  float z=textureLod(uDayDepth,solarUv(q.xy,farLayer),0.).r;
  float gap=.5-q.z/3.4-z;
  return 1.-smoothstep(offset,offset+.00027,gap);
}
`;
export const returnField=sunDepthGLSL+`
uniform sampler2D uDayAlbedo;
uniform vec4 uReflectiveSun;
${barrierGLSL}
vec3 readFieldNormal(float packedValue){
  float code=floor(packedValue*255.+.5);
  vec2 o=vec2(mod(code,16.),floor(code/16.))/7.5-1.;
  vec3 n=vec3(o,1.-abs(o.x)-abs(o.y));
  if(n.z<0.)n.xy=(1.-abs(n.yx))*sign(n.xy+1.e-8);
  return normalize(n);
}
// Keep the encoded normal discrete even though the cache in another
// region of this texture uses linear interpolation.
vec4 reflector(vec2 uv){
  return texelFetch(uDayAlbedo,ivec2(uv*vec2(textureSize(uDayAlbedo,0))),0);
}
`;
export const fieldGLSL=returnField+`
uniform mat3 uSkyAxes[24];
uniform float uSkyBend;
const float uLeaf=STUDIO_LEAF;
uniform ivec3 uSunTaps;
uniform int uDomeStride;
float shadeAt(vec3 p,vec3 ray);
uniform vec4 uBounceGrid; // cell count, X offset, tile columns, active mode
vec4 readBand(vec3 index,float band){
  float n=uBounceGrid.x;
  float k=floor(index.z)+band*n;
  vec2 a=vec2(uBounceGrid.y,uBarrier.z)+index.xy;
  vec2 uv0=a+n*vec2(mod(k,uBounceGrid.z),floor(k/uBounceGrid.z));
  vec2 uv1=a+n*vec2(mod(k+1.,uBounceGrid.z),floor((k+1.)/uBounceGrid.z));
  vec2 pixel=1./vec2(textureSize(uDayAlbedo,0));
  vec4 sampleA=textureLod(uDayAlbedo,uv0*pixel,0.);
  vec4 sampleB=textureLod(uDayAlbedo,uv1*pixel,0.);
  vec4 m=mix(sampleA,sampleB,fract(index.z));
  // Weighted first moment, with one independently steered lobe per
  // colour. Low directional certainty tends to the isotropic integral.
  return vec4((m.xyz*2.-1.)*m.w,m.w*m.w);
}
float directionalReturn(vec4 m,vec3 n){
  return max(.0,dot(n,m.xyz))+.25*max(.0,m.w-length(m.xyz));
}
vec3 cachedReturn(vec3 p,vec3 n){
  float cells=uBounceGrid.x;
  vec3 q=(p-uSkyOrigin)*uSkyField.x;
  float edge=max(abs(q.x),max(abs(q.y),abs(q.z)));
  if(edge>=1.)return vec3(0.);
  vec3 c=clamp((.5+.5*q)*cells+n*.47,vec3(.5001),vec3(cells-.5001));
  c.z-=.5;
  vec4 r=readBand(c,0.),g=readBand(c,1.),b=readBand(c,2.);
  vec3 flux=vec3(directionalReturn(r,n),directionalReturn(g,n),directionalReturn(b,n));
  // Keep animated cloud shadows out of the static cache. Approximate
  // the dominant source on the stored lobe, never a screen-space lookup.
  vec4 mean=r+g+b;
  vec3 source=p+mean.xyz*(.4*uReflectiveSun.z/max(.00001,mean.w));
  float cover=shadeAt(source,uSunAxes[2]);
  return uDaySun*min(flux,vec3(.39))*uReflectiveSun.y*cover*(1.-smoothstep(.88,1.,edge));
}
vec3 outsidePoint(){
  return cameraPosition-vViewPosition*mat3(viewMatrix);
}
float distantSun(vec3 p,vec3 n){
  float size=uSkyField.y;
  vec3 q=(p-uSkyOrigin+n*(.59*uSkyField.z/size))*uSunAxes*size;
  if(max(abs(q.x),abs(q.y))>.997||abs(q.z)>1.69)return 1.;
  vec2 px=q.xy*.5/uSkyField.z*3.-.5;
  vec2 w=fract(px),st=(floor(px)+.5)*uSkyField.z*(2./3.);
  vec2 radius=vec2(uSkyField.z*(2./3.),0.);
  float depth=.5-q.z/3.4;
  vec4 tap=vec4(
    textureLod(uDayDepth,solarUv(st,1.),0.).r,
    textureLod(uDayDepth,solarUv(st+radius,1.),0.).r,
    textureLod(uDayDepth,solarUv(st+radius.yx,1.),0.).r,
    textureLod(uDayDepth,solarUv(st+radius.xx,1.),0.).r);
  tap=smoothstep(depth-.00022,depth-.000035,tap);
  return mix(mix(tap.x,tap.y,w.x),mix(tap.z,tap.w,w.x),w.y);
}
// Each texel stores an independent blocker. Fetch the exact neighbours
// with integer offsets and evaluate the four visibility tests together.
float domeDepth(ivec2 p){return texelFetch(uDayDepth,p,0).r;}
float domeVisibility(vec3 p,vec3 n,out vec3 bent){
  bent=n;
  vec3 q=(p-uSkyOrigin)*uSkyField.x;
  float margin=max(max(abs(q.x),abs(q.y)),abs(q.z));
  if(margin>=1.23||uReflectiveSun.x<.001)return 1.;
  vec3 r=q+n*(1.65*uSkyField.z);
  int tile=textureSize(uDayDepth,0).x/6;
  float available=0.,total=0.;
  vec3 toward=vec3(0.),openDome=vec3(0.);
  // The atlas directions follow a golden spiral from horizon to zenith.
  // Decimate in elevation, never truncate to a low strip of sky. Use a
  // fixed subset in world space so a camera move cannot reshuffle shadows.
  int stride=max(1,uSkyField.w>=16.?uDomeStride:(uSkyField.w>=9.?min(2,uDomeStride):1));
  for(int j=stride/2;j<int(uSkyField.w);j+=stride){
    mat3 m=uSkyAxes[j];
    vec3 view=r*m;
    float dotSun=max(0.,dot(m[2],n));
    // A small non-directional portion models multiple scattering and
    // stabilizes narrow surfaces facing mostly down into the ground.
    float weight=.055+dotSun*(.65+.65*m[2].y);
    float lit=1.;
    if(max(abs(view.x),abs(view.y))<.997){
      vec2 pixel=(view.xy*.5+.5)/uSkyField.z-.5;
      vec2 f=fract(pixel);
      ivec2 base=ivec2(j%6,j/6)*tile+ivec2(floor(pixel));
      float eps=uSkyField.z*(.42+1.43*(1.-dotSun));
      if(uDomeStride>1&&uLeaf>0.){
        float hit=domeDepth(base+ivec2(step(vec2(.5),f)));
        lit=1.-smoothstep(eps,eps+.0021,(.5-hit)*3.4-view.z);
      }else{
        vec4 hit=vec4(domeDepth(base),domeDepth(base+ivec2(1,0)),
          domeDepth(base+ivec2(0,1)),domeDepth(base+ivec2(1)));
        vec4 vis=1.-smoothstep(eps,eps+.0021,(.5-hit)*3.4-view.z);
        lit=mix(mix(vis.x,vis.y,f.x),mix(vis.z,vis.w,f.x),f.y);
      }
    }
    total+=weight;available+=lit*weight;
    toward+=m[2]*(lit*weight);openDome+=m[2]*weight;
  }
  float visibility=available/max(.001,total);
  float influence=uReflectiveSun.x*(1.-smoothstep(.78,1.23,margin));
  // Change only the direction of diffuse sky sampling, not the geometric
  // normal, direct sun, nor a polished surface's specular direction. Subtract
  // the unobstructed moment so open surfaces do not tip toward the zenith.
  vec3 moment=toward/max(.0001,available)-openDome/max(.0001,total);
  vec3 side=moment-n*dot(moment,n);
  bent=normalize(n+side*(1.58*uSkyBend*influence*smoothstep(.015,.14,visibility)));
  return mix(1.,.065+.935*visibility,influence);
}
// A one-bounce reflective shadow map. Reconstruct the actual emitting
// point from light-space depth; gather the irradiance of nearby sunlit
// patches, with source and receiver cosines and a finite support radius.
vec3 gatherSun(vec3 p,vec3 n){
  if(uReflectiveSun.y<=.001)return vec3(0.);
  #ifdef CROWN_GRID
    return cachedReturn(p,n);
  #else
  if(uBounceGrid.w>1.5||(uBounceGrid.w>.5&&uLeaf>0.))return cachedReturn(p,n);
  vec3 q=(p-uSkyOrigin)*uSunAxes;
  vec3 normalSun=n*uSunAxes;
  if(max(abs(q.x),abs(q.y))*uSkyField.x>1.21)return vec3(0.);
  float radius=uReflectiveSun.z;
  vec3 energy=vec3(0.);
  // Avoid rotating the spiral by its own golden step every sample.
  // Otherwise twelve exposures revisit only a few azimuths and the
  // return of a thin wall forms bands instead of a soft gradient.
  float micro=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
  float angle0=.786+6.283185*fract(uFilmPhase*31.)+.21*micro;
  float sub=fract(.54+uFilmPhase*11.+.69*micro);
  vec2 direction=vec2(cos(angle0),sin(angle0));
  mat2 golden=mat2(-.737369,.67549,-.67549,-.737369);
  float inv=1./float(uSunTaps.z);
  for(int i=0;i<uSunTaps.z;i++){
    float t=(float(i)+.075+.85*sub)*inv;
    vec2 delta=direction*(radius*t);
    vec2 uv=(q.xy+delta)*uSkyField.x;
    direction=golden*direction;
    if(max(abs(uv.x),abs(uv.y))>.996)continue;
    vec2 at=solarUv(uv,0.);
    float z=textureLod(uDayDepth,at,0.).r;
    if(z>.99999)continue;
    vec3 d=vec3(delta,(.5-z)*3.4/uSkyField.x-q.z);
    float d2=max(.00001,dot(d,d)),len=sqrt(d2);
    float cosA=dot(normalSun,d)/len;
    if(len>radius*1.54||cosA<.055)continue;
    vec4 info=reflector(at);
    vec3 face=readFieldNormal(info.a);
    vec3 segment=uSunAxes*d;
    float cosB=-dot(face,segment)/len;
    if(cosB<=0.)continue;
    // The receiving point may be in shade while the source is in sun
    // (or vice versa). Test the path between them, then the actual
    // emitter's solar path, not a second copy of receiver visibility.
    float path=returnVisibility(p,segment,n,face);
    if(path<=.001)continue;
    float sourceLight=shadeAt(p+segment,uSunAxes[2])*path;
    float disc=radius*radius*t*2.*inv;
    float angle=min(.42,disc/(d2+.86*disc));
    energy+=info.rgb*info.rgb*angle*sourceLight*(1.-smoothstep(.57,1.54,len/radius))*cosA*cosB;
  }
  return uDaySun*min(energy,vec3(.39))*uReflectiveSun.y;
  #endif
}
`;
export const receiverGLSL=`
  float dayAccess=1.;
  vec3 daySkyNormal=geometryNormal;
  if(uSkyField.w>0.){
    vec3 surfaceN=normalize(geometryNormal*mat3(viewMatrix));
    vec3 surfaceP=outsidePoint();
    vec3 bent;
    dayAccess=domeVisibility(surfaceP,surfaceN,bent);
    daySkyNormal=mat3(viewMatrix)*bent;
    vec3 sunlight=gatherSun(surfaceP,surfaceN);
    irradiance=irradiance*dayAccess+sunlight;
  }
`;
export const indirectGLSL=`
  if(uSkyField.w>0.){
    #if defined(RE_IndirectSpecular)
      iblIrradiance*=dayAccess;
      radiance*=mix(.39,1.,dayAccess);
    #endif
  }
`;
export const transmittedGLSL=`
  if(uSkyField.w>0.&&uLeaf>0.){
    float forward=pow(saturate(dot(-directLight.direction,geometryViewDir)),3.);
    float lit=saturate(dot(-geometryNormal,directLight.direction)*.76+.31);
    float scale=(.074+.298*forward)*lit+.009;
    reflectedLight.directDiffuse+=directLight.color*material.diffuseColor*scale*vec3(.96,1.09,.75)*uLeaf*uReflectiveSun.w;
  }
`;
