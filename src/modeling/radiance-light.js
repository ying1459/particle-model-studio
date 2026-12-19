import {weatherGLSL} from './weather-shade.js';
import {shadowFilterGLSL,fixedDaylight} from './penumbra.js';

// Camera-space transport at the original HDR sensor pitch. Always gather
// from the surface data, never the previous displayed or graded frame.
const receivers=fixedDaylight(`
  #include <packing>
  #define USE_SHADOWMAP
  #define SHADOWMAP_TYPE_PCF_SOFT
  #include <shadowmap_pars_fragment>
  uniform highp sampler2D radiance,zField,keyTerm,swing,detail,dome;
  uniform highp sampler2D staticSun,currentSun;
  uniform mat4 inverseLens,viewToWorld,lightClip;
  uniform vec4 shadowData,sunRegion,viewRect;
  uniform vec4 carrierA,carrierB;
  uniform highp sampler2D pulse;
  uniform float uFilmPhase;
  uniform vec3 uSkyOrigin;
  uniform mat3 uSunAxes;
  uniform vec4 uSkyField,uStudioPenumbra,uGesture;
  uniform ivec3 uSunTaps;
  uniform int uDomeStride;
  const float uLeaf=0.;
  void watchReceiver(vec2 centre,vec2 radius){}
  ${shadowFilterGLSL}
  vec3 unfold(vec2 o){
    vec3 n=vec3(o,1.-abs(o.x)-abs(o.y));
    if(n.z<0.)n.xy=(1.-abs(n.yx))*sign(n.xy+1.e-8);
    return normalize(n);
  }
  vec3 positionAt(float depth){
    vec2 local=(gl_FragCoord.xy-viewRect.xy)/viewRect.zw;
    vec4 eye=inverseLens*vec4(local*2.-1.,depth*2.-1.,1.);
    return mat3(viewToWorld)*(eye.xyz/eye.w)+viewToWorld[3].xyz;
  }
  vec2 lighting(vec4 h){
    return vec2(localSun(staticSun,shadowData.xy,shadowData.z,1.,h),
                localSun(currentSun,shadowData.xy,shadowData.z,1.,h));
  }
`);
export const canopyGLSL=receivers+`
  uniform vec2 uLane;
  void main(){
    ivec2 p=ivec2(gl_FragCoord.xy);
    vec3 pos=positionAt(texelFetch(zField,p,0).x);
    vec3 normal=unfold(texelFetch(detail,p,0).xy);
    vec4 h=lightClip*vec4(pos+normal*shadowData.w,1.);
    if(h.x<uLane.x||h.x>uLane.y)discard;
    gl_FragColor=vec4(lighting(h),0.,1.);
  }
`;

// A moving silhouette also covers pixels that belonged to the sky or
// to a more distant object at rest. Find the closest plausible incoming
// carrier once, without extending a branch across a nearer stone edge.
export const perimeterGLSL=`
  uniform highp sampler2D swing,zField;
  uniform vec4 viewRect;
  void main(){
    ivec2 p=ivec2(gl_FragCoord.xy);
    gl_FragColor=vec4(0.);
    vec2 at=texelFetch(swing,p,0).xy;
    if(dot(at,at)>1.e-9)return;
    float z=texelFetch(zField,p,0).x;
    float best=0.;
    for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){
      ivec2 q=p+ivec2(x,y);
      if(any(lessThan(q,ivec2(viewRect.xy)))||any(greaterThanEqual(q,ivec2(viewRect.xy+viewRect.zw))))continue;
      vec2 axis=texelFetch(swing,q,0).xy*viewRect.zw/1024.;
      float speed=dot(axis,axis);
      if(speed<1.e-6)continue;
      vec2 delta=vec2(x,y);
      float range=dot(delta,delta);
      float along=dot(axis,delta);
      float score=along*along/(range*range*(speed+.002));
      if(score<=best||texelFetch(zField,q,0).x>z)continue;
      best=score;
      gl_FragColor.r=float((x+2)+5*(y+2)+1)/255.;
    }
  }
`;

export const transportGLSL=receivers+`
  uniform highp sampler2D canopy,perimeter;
  uniform bool useCanopy;
  ${weatherGLSL}
  vec2 swayAt(ivec2 p){
    vec4 wave=texelFetch(swing,p,0);
    float span=dot(wave.xy,wave.xy);
    if(span<1.e-9)return vec2(0.);
    vec4 a=vec4(wave.zw,texelFetch(detail,p,0).zw);
    vec4 b=texelFetch(pulse,p,0);
    return wave.xy*(inversesqrt(span)*(dot(carrierA,a)+dot(carrierB,b))/1024.);
  }
  // Cardinal reconstruction on the ungraded radiance. A bilinear fetch
  // softens fine branches every time they pass a half-pixel. Combine the
  // two positive weights on each axis, leaving nine filtered taps. Static
  // surfaces take the original texel, and there is never temporal feedback.
  vec4 cardinal(vec2 uv,vec2 pixel){
    vec2 t=uv/pixel-.5;
    vec2 cell=floor(t),f=fract(t),g=1.-f;
    const float k=.90;
    vec2 a=-k*f*g*g,d=-k*g*f*f;
    vec2 mid=1.-a-d;
    vec2 c=f*(k+f*(3.-2.*k+(k-2.)*f));
    vec2 p0=(cell-.5)*pixel,p1=(cell+.5+c/mid)*pixel,p2=(cell+2.5)*pixel;
    vec4 row0=a.x*textureLod(radiance,p0,0.)+mid.x*textureLod(radiance,vec2(p1.x,p0.y),0.)+d.x*textureLod(radiance,vec2(p2.x,p0.y),0.);
    vec4 row1=a.x*textureLod(radiance,vec2(p0.x,p1.y),0.)+mid.x*textureLod(radiance,p1,0.)+d.x*textureLod(radiance,vec2(p2.x,p1.y),0.);
    vec4 row2=a.x*textureLod(radiance,vec2(p0.x,p2.y),0.)+mid.x*textureLod(radiance,vec2(p1.x,p2.y),0.)+d.x*textureLod(radiance,p2,0.);
    vec4 fit=a.y*row0+mid.y*row1+d.y*row2;
    // Keep the reconstructed coverage in its physical range, not the
    // shaded RGB under it (which may be greater than one in a sunny shot).
    return vec4(max(fit.rgb,vec3(0.)),clamp(fit.a,0.,1.));
  }
  void main(){
    ivec2 p=ivec2(gl_FragCoord.xy);
    vec2 pixel=1./vec2(textureSize(radiance,0));
    vec2 here=gl_FragCoord.xy*pixel;
    vec2 offset=swayAt(p)*viewRect.zw;
    int code=int(texelFetch(perimeter,p,0).x*255.+.5)-1;
    if(code>=0){
      ivec2 side=ivec2(code%5,code/5)-ivec2(2);
      vec2 candidate=swayAt(p+side)*viewRect.zw;
      vec2 toward=here-candidate*pixel;
      vec2 incoming=textureLod(swing,toward,0.).xy;
      if(dot(candidate,vec2(side))<0.&&dot(incoming,incoming)>1.e-8&&textureLod(zField,toward,0.).x<=texelFetch(zField,p,0).x)
        offset=candidate;
    }
    bool moving=dot(offset,offset)>1.e-6;
    vec2 uv=here-offset*pixel;
    vec4 lit=moving?cardinal(uv,pixel):texelFetch(radiance,p,0);
    float depth=textureLod(zField,uv,0.).r;
    gl_FragDepth=depth;
    vec3 color=lit.rgb;
    if(lit.a<.9999){
      vec4 behind=texelFetch(dome,p,0);
      if(behind.a<.5){
        vec4 sky=textureLod(dome,uv,0.);
        behind.rgb=sky.rgb/max(sky.a,.001);
      }
      color+=behind.rgb*(1.-lit.a);
    }
    vec4 direct=textureLod(keyTerm,uv,0.);
    if(direct.a>1.e-5&&any(greaterThan(direct.rgb,vec3(1.e-6)))){
      vec3 pos=positionAt(depth);
      float weather=shadeAt(pos,uSunAxes[2]);
      float coverage=moving?textureLod(radiance,uv,0.).a:lit.a;
      float oldWeather=direct.a/max(.00001,coverage);
      vec2 sun=vec2(1.);
      vec3 where=(lightClip*vec4(pos,1.)).xyz;
      vec2 gap=max(sunRegion.xy-where.xy,where.xy-sunRegion.zw);
      if(all(lessThanEqual(gap,vec2(.045)))){
        vec3 normal=unfold(textureLod(detail,uv,0.).xy);
        vec4 h=lightClip*vec4(pos+normal*shadowData.w,1.);
        sun=lighting(h);
      }else if(useCanopy)sun=textureLod(canopy,uv,0.).xy;
      color+=direct.rgb*(sun.y*weather-sun.x*oldWeather);
    }
    gl_FragColor=vec4(max(color,vec3(0.)),1.);
  }
`;
