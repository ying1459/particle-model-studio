import * as THREE from 'three';
import { PATTERNS } from '../core/scene-look.js';

// Material coordinates are object-locked and measured after instancing and
// scale. Resizing a wall creates more tiles instead of stretching one texture.
const varying=`
  varying vec3 mLocal;
  varying vec3 mRaw;
  varying vec3 mAxis;
  varying vec3 mWorld;
  varying vec2 mUV;
  varying float mSeed;
`;
const vertex=`
  mat4 placement=modelMatrix;
  #ifdef USE_INSTANCING
    placement*=instanceMatrix;
  #endif
  mWorld=(placement*vec4(position,1.)).xyz;
  mRaw=position;
  mAxis=normal;
  mUV=uv;
  mLocal=position*vec3(length(placement[0].xyz),length(placement[1].xyz),length(placement[2].xyz));
  mSeed=fract(dot(placement[3].xyz,vec3(19.53,7.91,3.164)));
`;

const helpers=`
  uniform ivec2 uStyle;
  uniform vec3 uTint,uPivot;
  uniform vec4 uPattern;
  uniform vec4 uSurface;
  uniform sampler2D uPlaneMap;
  uniform mat4 uPlaneVP;
  uniform float uWetReady;
  float pHash(vec2 p){
    vec3 k=fract(p.xyx*vec3(.1031,.103,.0973));
    k+=dot(k,k.yzx+33.33);
    return fract((k.x+k.y)*k.z);
  }
  float pNoise(vec2 p){
    vec2 f=fract(p);f=f*f*(3.-2.*f);
    vec2 i=floor(p);
    return mix(mix(pHash(i),pHash(i+vec2(1,0)),f.x),mix(pHash(i+vec2(0,1)),pHash(i+vec2(1,1)),f.x),f.y);
  }
  float pFbm(vec2 p){
    mat2 r=mat2(1.54,1.291,-1.291,1.54);
    float v=.48*pNoise(p);p=r*p;
    v+=.27*pNoise(p);p=r*p;
    v+=.155*pNoise(p);p=r*p;
    return v+.095*pNoise(p);
  }
  float pStripe(float t,float width){
    float aa=clamp(fwidth(t)*.52,.0001,.38);
    return 1.-smoothstep(width-aa,width+aa,abs(fract(t+.5)-.5));
  }
  vec3 pBump(vec3 n,vec3 p,float h){
    vec3 a=dFdx(p),b=dFdy(p);
    vec3 r=cross(b,n),s=cross(n,a);
    float d=dot(a,r);
    vec3 grad=sign(d)*(dFdx(h)*r+dFdy(h)*s);
    return normalize(max(abs(d),1.e-12)*n-grad);
  }
`;
const surface=`
  vec3 axis=abs(mAxis);
  vec2 coords=axis.y>max(axis.x,axis.z)?mLocal.xz:axis.x>axis.z?mLocal.zy:mLocal.xy;
  vec2 xy=coords/uPattern.x;
  vec2 f=fract(xy);
  float variation=uSurface.z,age=uSurface.y;
  float dirt=pFbm(coords*vec2(3.2,2.6)+mSeed*6.);
  float micro=pNoise(coords*186.3);
  float closeUp=1.-smoothstep(.025,.14,length(fwidth(coords)));
  float seed=pHash(floor(xy)+mSeed*10.);
  float moisture=smoothstep(.35,.72,dirt+.085*(micro-.5))*uSurface.x;
  float bump=(micro-.5)*.00019*closeUp;
  float roughShift=age*(dirt-.5)*.17+closeUp*(micro-.5)*.04;
  vec3 paint=diffuseColor.rgb;
  paint*=1.+(mSeed-.5)*.15*variation+age*(dirt-.5)*.37;
  if (uStyle.x == 1){
    float grout=max(pStripe(xy.x,.5*uPattern.y),pStripe(xy.y,.5*uPattern.y));
    float bevel=max(pStripe(xy.x,1.1*uPattern.y),pStripe(xy.y,1.1*uPattern.y));
    float tone=1.+(seed-.5)*.78*variation;
    float pore=pFbm(xy*5.1);
    paint*=tone*(.92+age*(.31*pore-.055));
    paint=mix(paint,uTint*(.58+dirt*.44),grout*.94);
    roughShift+=grout*.51+(seed-.5)*.085;
    bump+=clamp(uPattern.x,.08,.36)*(.0025*(pore-.5)+.0012*(dirt-.5)-.0035*bevel-.005*grout);
  }else if (uStyle.x == 2){
    float grain=pFbm(xy*9.);
    float pores=pNoise(xy*74.);
    paint*=1.+(.74*grain-.37)*variation+closeUp*.18*(pores-.5);
    paint=mix(paint,uTint,age*.27*smoothstep(.56,.8,pFbm(xy*1.34)));
    bump+=.0032*(grain-.5)+.00076*closeUp*(pores-.5);
    roughShift+=.09*(grain-.5);
  }else if (uStyle.x == 3){
    float chips=pNoise(xy*34.2);
    float grain=pNoise(xy*62.);
    paint=mix(paint,uTint,smoothstep(.54,.73,chips)*.5);
    paint*=.83+.25*grain+.17*smoothstep(.68,.83,grain);
    bump+=.00074*closeUp*(chips+grain-1.);
  }else if (uStyle.x == 4){
    vec2 board=xy;
    if(uStyle.y==0){
      board=board.yx;
    }
    float id=floor(board.x);
    float join=pStripe(board.x,.5*uPattern.y);
    float end=pStripe(board.y*.05+pHash(vec2(id,1.)),.015*uPattern.y);
    float gap=max(join,end);
    float cut=pHash(vec2(id,floor(board.y*.05+pHash(vec2(id,1.)))));
    float swirl=pFbm(vec2(board.x*2.6,board.y*.17)+cut*26.);
    float grain=pNoise(vec2(board.x*38.+swirl*4.,board.y*.64));
    float strands=pNoise(vec2(board.x*121.+swirl*3.,board.y*1.7));
    float ring=.5+.5*sin(32.*swirl+board.x*13.);
    paint*=.81+.09*ring+.18*grain+.1*strands+(cut-.5)*variation;
    paint=mix(paint,uTint,age*.42*smoothstep(.58,.78,swirl));
    paint*=1.-.78*gap;
    roughShift+=.15*gap+(grain-.5)*.1;
    bump+=.00062*(grain-.5)+.00028*(strands-.5)-.002*gap;
  }else if (uStyle.x == 5){
    float brush=pNoise(xy*vec2(79.,.72));
    paint*=.92+.16*brush;
    roughShift+=.12*(brush-.5);
    bump+=.00004*(brush-.5)*closeUp;
  }else if (uStyle.x == 6){
    float rib=pStripe(xy.x,.043);
    float seam=pStripe(xy.x+.045,.018);
    paint*=1.-.41*rib+.134*seam;
    bump+=.004*seam-.003*rib;
    roughShift+=.15*rib;
  }else if (uStyle.x == 7){
    float u=xy.x;
    if(uStyle.y==0){
      u=xy.y;
    }
    float border=pStripe(.5*u,.247);
    paint=mix(paint,uTint,border);
    bump+=closeUp*.00025*(micro-.5);
  }else if (uStyle.x == 8){
    vec3 pv=normalize(mRaw-uPivot);
    float phase=atan(pv.x,pv.z)*.1591549431*uPattern.z;
    paint=mix(paint,uTint,pStripe(.5*phase,.246));
    float cap=smoothstep(.939,.946,abs(pv.y));
    paint=mix(paint,uTint,cap);
    float stitch=max(pStripe(phase,.014),1.-smoothstep(.002,.005,abs(abs(pv.y)-.942)));
    bump-=stitch*.002;
    paint*=1.-stitch*.27;
  }else if (uStyle.x == 9){
    float phase=atan(mRaw.x,(mRaw.y-uPivot.y))*.1591549431*uPattern.z;
    paint=mix(paint,uTint,pStripe(phase,.136));
    bump-=pStripe(phase+.5,.008)*.001;
  }else if (uStyle.x == 10){
    float rim=smoothstep(.884,.896,mUV.y);
    float weld=pStripe(mUV.x/uPattern.x,uPattern.y*.33);
    paint=mix(paint,uTint,rim);
    paint*=1.-.415*weld;
    bump-=weld*.003;
    roughShift+=weld*.155;
  }
  diffuseColor.rgb=paint*(1.-moisture*.18);
`;
const sheen=`
  if(uSurface.x>0.&&uWetReady>.5) {
    vec3 worldNormal=inverseTransformDirection(normal,viewMatrix);
    if(worldNormal.y>.62){
      vec4 p=uPlaneVP*vec4(mWorld,1.);
      vec2 mirrorUv=.5+.5*p.xy/p.w;
      vec2 perturb=(worldNormal.xz+vec2(dirt-.5,micro-.5)*.07)*.038;
      vec2 origin=clamp(mirrorUv+perturb,.01,.99);
      vec2 blur=vec2(.002,.007)*roughnessFactor*2.;
      vec3 reflectance=texture2D(uPlaneMap,origin).rgb*.52;
      reflectance+=.24*texture2D(uPlaneMap,origin+blur).rgb;
      reflectance+=.24*texture2D(uPlaneMap,origin-blur).rgb;
      float facing=max(dot(normalize(vViewPosition),normal),0.);
      float fresnel=.055+.62*pow(1.-facing,3.5);
      outgoingLight=mix(outgoingLight,reflectance,clamp((.37*uSurface.x+.72*moisture)*fresnel,0.,.78));
    }
  }
`;

// Keep renderer-only objects out of material.userData (serialized by glTF).
const reflectors=new WeakMap(),finishes=new WeakMap();
export const getSurfacePattern=material=>finishes.get(material);
// Export and the live renderer use the very same pigment / roughness code.
export const patternProgram={helpers,surface};
export function reflectorFor(material){return reflectors.get(material);}
export function applyPattern(mesh,o){
  const p=o.pbr;
  if(!p)return;
  const m=mesh.material;
  if(!m.isMeshStandardMaterial)return;
  const type=Object.keys(PATTERNS).indexOf(p.pattern);
  const axis='xyz'.indexOf(p.axis);
  mesh.geometry.computeBoundingBox();
  const data={
    uPivot:{value:mesh.geometry.boundingBox.getCenter(new THREE.Vector3())},
    uStyle:{value:[type,axis]},
    uPattern:{value:new THREE.Vector4(p.size,p.seam,p.divisions,.68+o.shape)},
    uSurface:{value:new THREE.Vector4(p.wet,p.wear,p.variation,p.relief)},
    uTint:{value:new THREE.Color(p.accent)},uPlaneVP:{value:new THREE.Matrix4()},
    uPlaneMap:{value:null},uWetReady:{value:0}
  };
  finishes.set(m,{p,data});
  if(p.wet)reflectors.set(m,data);
  m.roughness=p.roughness;m.metalness=p.metalness;
  // Material choice is uniform across a draw. Reuse one compiled lighting
  // program when changing the tile, wood or paint instead of 30 variants.
  m.customProgramCacheKey=()=>'surface-v2';
  m.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,data);
    shader.vertexShader=varying+shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n'+vertex);
    shader.fragmentShader=varying+helpers+shader.fragmentShader
        .replace('#include <color_fragment>','#include <color_fragment>\n'+surface)
        .replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
          roughnessFactor=clamp(roughnessFactor+roughShift-.16*moisture,.043,1.);`)
        .replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
          normal=pBump(normal,-vViewPosition,bump*uSurface.w);`)
        .replace('#include <opaque_fragment>',sheen+'\n#include <opaque_fragment>');
  };
}
