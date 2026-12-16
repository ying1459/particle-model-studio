import * as THREE from 'three';
import { pigmentGLSL,pigmentLattice } from './pigment-lattice.js';
import { PATTERNS } from '../core/scene-look.js';

// Material coordinates are object-locked and measured after instancing and
// scale. Resizing a wall creates more tiles instead of stretching one texture.
const varying=`
  uniform float uPartSeed;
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
  // Seeds belong to parts, not their animated translation.
  mSeed=uPartSeed;
  #ifdef USE_INSTANCING
    mSeed=fract(mSeed+float(gl_InstanceID)*.618033989);
  #endif
`;

const helpers=pigmentGLSL+`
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
  float pNoise(vec2 p){return scalarNoise(p);}
  float pFbm(vec2 p){return grainFbm(p);}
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
  }else if(uStyle.x==11||uStyle.x==12){
    // Stretcher bond and overlapping courses share one metre-space grid.
    // Clip the reveal in local space so matching side walls keep the same datum.
    bool slate=uStyle.x==12;
    vec2 plane=axis.x>axis.z?mLocal.zy:mLocal.xy;
    if(axis.y>.94)plane=mLocal.xz;
    if(uStyle.y==0)plane=plane.yx;
    vec2 q=plane/uPattern.x;
    float stain=pFbm(q*vec2(.42,.17)+mSeed*3.8);
    float soot=pFbm(q*vec2(1.9,.18)+stain*2.);
    float pore=pFbm(q*3.56+soot);
    float rawChip=pNoise(q*14.68);
    float grit=rawChip-.5+(pore-.51)*2.;
    q.y+=age*(slate?.062:.153)*(grit*.29+stain-.43);
    float row=floor(q.y);
    float rng=pHash(vec2(row,mSeed*46.8));
    q.x/=slate?1.37:1.63+rng*.82;
    q.x+=.5*mod(row,2.)+(slate?.08:.69)*rng+.022*grit*age;
    float cell=pHash(floor(q)+mSeed*41.8);
    vec2 tile=fract(q);
    vec2 edge=min(tile,1.-tile);
    float side=min(edge.x*(slate?1.37:2.),edge.y);
    float joint=.5*uPattern.y+.017*age*grit;
    float aa=clamp(.43*fwidth(q.y)+.21*fwidth(q.x),.001,.24);
    float seam=1.-smoothstep(joint-aa,joint+aa,side);
    float offset=smoothstep(joint,joint+(slate?.048:.136),side);
    float fade=1.-smoothstep(.3,1.34,length(fwidth(q)));
    float ageing=(stain-.48)*.91+(soot-.5)*.74+(pore-.5)*.69+(rawChip-.5)*.34;
    float tone=1.+variation*fade*(cell-.51)*(slate?1.33:1.04)+age*ageing;
    paint*=clamp(tone,.18,2.2);
    // Water works down joints and chips the block face. Keep the
    // vertical streaks independent of the running bond.
    float flow=pFbm(plane*vec2(4.6,.55)+stain*.48);
    float lime=pFbm(plane*.89+soot*.36);
    paint*=mix(1.,.75+.49*flow-.6*smoothstep(.59,.77,lime),age);
    paint=mix(paint,paint*vec3(.54,.59,.46),age*.8*smoothstep(.61,.81,.62*flow+stain*.52));
    float occlude=slate?1.-smoothstep(0.,.27,1.-tile.y):.5*(1.-offset);
    paint=mix(paint,uTint*(.69+.49*rawChip),.94*fade*seam);
    paint*=1.-fade*occlude*(slate?.69:.42);
    float moss=smoothstep(.62,.83,.76*stain+.44*(1.-pore));
    paint*=mix(vec3(1.),vec3(.6,.68,.36),moss*age);
    float scale=min(uPattern.x,.77);
    bump+=scale*fade*(slate?.045*(1.-tile.y)-.024*seam:.038*offset-.024*seam+.039*(cell-.46));
    bump+=scale*age*(grit*(slate?.006:.015)+.027*(pore-.5)+.02*(soot-.5));
    roughShift+=seam*.19+.16*(stain-.43)+.19*(cell-.5);
  }else if(uStyle.x==13){
    // Cylindrical grain. Use the supplied local axis, not an image-space
    // stripe; bark stays longitudinal after a log is rotated or instanced.
    vec3 p=mRaw-uPivot;
    vec2 w=uStyle.y==0?p.yz:uStyle.y==2?p.xy:p.zx;
    float across=uStyle.y==0?mLocal.x:uStyle.y==2?mLocal.z:mLocal.y;
    float cap=uStyle.y==0?axis.x:uStyle.y==2?axis.z:axis.y;
    float dir=atan(w.y,w.x)*.159154943;
    vec2 strip=vec2(dir*float(uPattern.z),across/uPattern.x+mSeed*4.);
    float split=pFbm(strip*vec2(.8,.16));
    float fiber=pFbm(strip*vec2(5.4,.42)+split*1.63);
    float bark=pFbm(strip*vec2(18.,1.87)+fiber*1.5);
    float pit=smoothstep(.54,.81,split+fiber*.36-.18);
    float lichen=pFbm(coords*3.65+fiber*.73+split+mSeed*5.1);
    float flake=pFbm(coords*20.3+lichen*1.58+micro*.65);
    // End grain shares the local axis of the bark. Radius, ring spacing
    // and checking follow the cut instead of a stack of perfect circles.
    vec2 end=w/max(uPattern.w,.0001);
    float heart=pFbm(end*vec2(5.3,4.18)+mSeed*17.);
    float radius=length(end)+.089*(heart-.48)+.036*(flake-.51);
    float years=radius*(8.+.94*float(uPattern.z))+heart*.54;
    float ringAA=1.-smoothstep(.21,.61,fwidth(years));
    float latewood=ringAA*pStripe(years,.143);
    float fissures=7.+floor(mSeed*8.);
    float rays=dir*fissures+.11*heart+.046*(flake-.5);
    float cracks=pStripe(rays,.022+.021*age)*smoothstep(.28,.76,radius+.69*(fiber-.49));
    float cambium=smoothstep(.739,.929,radius+(dirt-.44)*.18);
    vec3 cut=diffuseColor.rgb*vec3(1.98,1.59,1.28)*(1.55-.42*latewood+.46*(micro-.52)+.67*(heart-.55));
    cut=mix(cut,cut*vec3(.39,.356,.31),cambium)*max(.13,1.-age*.93*cracks);
    paint*=clamp(1.+variation*(fiber+split+bark-1.36)*1.31-pit*.59,.12,2.13);
    float mossEdge=.72*lichen+.43*flake+.17*split;
    paint=mix(paint,uTint*(.28+.58*flake+.66*bark),age*smoothstep(.59,.86,mossEdge));
    paint*=max(.28,1.+(flake-.5)*.67+(bark-.5)*.82);
    float exposed=smoothstep(.86,.94,cap);
    paint=mix(paint,cut,exposed);
    bump+=mix(.034*(bark-.5)+.029*(fiber-.5)-.025*pit+.032*(flake-.5)+.044*(lichen-.5),
      -.0019*latewood-.008*age*cracks+.004*(flake-.5)-.0061*cambium,exposed);
    roughShift+=(bark-.28)*.22;
  }else if(uStyle.x==14||uStyle.x==15){
    // Fractures and mineral growth run continuously under a piece's bevel.
    // No cartoon joint grid: breaks in a built surface come from geometry.
    bool slate=uStyle.x==15;
    vec2 plane=uStyle.y==0?xy.yx:xy;
    vec2 offset=vec2(mSeed*11.2,mSeed*4.17);
    vec2 q=plane+offset;
    float macro=pFbm(q*.242);
    float warp=pFbm(q*vec2(.69,.42)+macro*1.63);
    vec2 w=q+vec2(macro,warp)*.62;
    float rind=pFbm(w*2.93+offset);
    float bed=pFbm(w*vec2(1.76,slate?14.4:4.8)+rind*.84);
    float run=pFbm(q*vec2(5.24,.43)+warp*1.28+rind*.127);
    float dust=pNoise(q*38.+bed*1.41);
    float fleck=pNoise(q*87.61+rind);
    float medium=1.-smoothstep(.068,.46,length(fwidth(q)));
    float fine=1.-smoothstep(.012,.063,length(fwidth(q)));
    float grains=(dust-.5)*medium+(fleck-.5)*fine;
    float wash=macro*.36+warp*.45+run*.3;
    float wetEdge=smoothstep(.565,.776,wash+(rind-.48)*.12+grains*.12);
    float broken=abs(bed+.29*(warp-.5)+grains*.14-.44);
    float cut=(1.-smoothstep(.007,.032+min(fwidth(bed),.08),broken))*medium;
    float chip=smoothstep(.57,.77,rind-grains*.3+(run-.5)*.21);
    float vein=pFbm(vec2(w.x+bed*.07,w.y*5.3+rind*.87)*2.36);
    float lime=smoothstep(.616,.712,vein+.128*grains+.25*(macro-.53));
    float deposit=smoothstep(.581,.737,run+.66*(rind-.46)+.26*grains);
    float shade=(bed-.49)*.72+(rind-.49)*.88+(run-.5)*.91+.35*grains;
    float stain=1.-.61*wetEdge-.29*chip;
    paint*=max(.21,1.+variation*shade)*mix(1.,stain,age);
    vec3 crust=uTint*(.29+.59*bed+.57*rind+.41*grains);
    paint=mix(paint,crust,age*deposit*(.13+.79*wetEdge));
    paint+=age*max(paint,vec3(.027))*lime*(slate?.51:.86);
    paint*=max(.34,1.-cut*(slate?.36:.63)*age);
    float lamina=floor(bed*6.)*.16+bed*.11;
    float erosion=(slate?.038*(lamina-.47):.053*(rind-.46))+.022*(run-.51)+.017*(bed-.44);
    // A pixel mixing quartz and pores should get rougher, not alternate
    // between specular and crushed-black normals as the lens moves.
    float relief=1.-smoothstep(.028,.36,length(fwidth(q)));
    bump+=min(.75,uPattern.x)*(.0012*grains+.00049*lime+
      age*(.37*erosion-.00172*cut-.0036*chip+.0032*deposit)*mix(.36,1.,relief));
    roughShift+=.061*(1.-relief)+(rind-.46)*.24+.13*chip+.17*grains+age*(.23*deposit-.24*wetEdge);
    moisture*=.37+.63*wetEdge;
  }else if(uStyle.x==16){
    // Long fibres, a compressed knot and mineral leaching, not boards.
    vec2 v=uStyle.y==0?xy.yx:xy;
    v+=vec2(mSeed*3.82,mSeed*12.16);
    float dry=pFbm(v*vec2(1.4,.18));
    vec2 cell=v/vec2(1.52,4.17);
    vec2 id=floor(cell);
    vec2 delta=(fract(cell)-vec2(.36+.26*pHash(id),.27+.46*pHash(id-5.73)))*vec2(4.61,7.2);
    float k=dot(delta,delta);
    float knot=exp(-k*15.);
    float bow=.9*delta.x*exp(-k*2.17);
    vec2 fiber=vec2(v.x+bow+.49*(dry-.5),v.y);
    float band=pFbm(fiber*vec2(4.79,.34));
    float fissure=pFbm(fiber*vec2(21.,1.23)+band*.8);
    float furrow=smoothstep(.56,.72,fissure+(band-.54)*.39);
    float fine=1.-smoothstep(.023,.18,length(fwidth(v)));
    float cord=pNoise(fiber*vec2(81.,2.1)+band*2.3);
    float check=pNoise(fiber*vec2(7.82,.68)+band);
    float split=smoothstep(.655,.819,check+(fissure-.49)*.57);
    float flake=pFbm(v*2.+band*.71);
    float sun=smoothstep(.46,.8,dry-.18+flake*.38+.26*(cord-.5)*fine);
    float streak=.5+.5*cos(39.*fiber.x+band*5.28+exp(-k)*5.14);
    paint=mix(paint,uTint*(.53+.68*dry+.37*flake),sun*age*.78);
    paint*=clamp(1.+variation*(.76*(dry-.5)+.6*(band-.52)+.76*(fissure-.5)+fine*(.68*(cord-.5)+.41*(streak-.5))),.33,2.1);
    paint*=max(.1,1.-.67*knot-age*(.63*split+.44*furrow));
    roughShift+=age*(.23*split+.087*furrow+.18*sun);
    bump+=min(uPattern.x,.72)*(.017*(band-.5)+.008*fine*(cord-.5)-.014*furrow-.024*age*split-.015*knot);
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
  let radius=.68+o.shape;
  if(p.pattern==='bark'){
    const extent=mesh.geometry.boundingBox.getSize(new THREE.Vector3()).toArray();
    radius=.25*(extent[(axis+1)%3]+extent[(axis+2)%3]);
  }
  let id=31;
  for(const ch of o.id??'')id=Math.imul(id,16777619)^ch.charCodeAt(0);
  const data={
    uMineral:{value:pigmentLattice()},
    uPartSeed:{value:(id>>>0)/4294967296},
    uPivot:{value:mesh.geometry.boundingBox.getCenter(new THREE.Vector3())},
    uStyle:{value:[type,axis]},
    uPattern:{value:new THREE.Vector4(p.size,p.seam,p.divisions,radius)},
    uSurface:{value:new THREE.Vector4(p.wet,p.wear,p.variation,p.relief)},
    uTint:{value:new THREE.Color(p.accent)},uPlaneVP:{value:new THREE.Matrix4()},
    uPlaneMap:{value:null},uWetReady:{value:0}
  };
  finishes.set(m,{p,data});
  if(p.wet)reflectors.set(m,data);
  m.roughness=p.roughness;m.metalness=p.metalness;
  // Material choice is uniform across a draw. Reuse one compiled lighting
  // program when changing the tile, wood or paint instead of 30 variants.
  m.customProgramCacheKey=()=>'surface-v6';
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
