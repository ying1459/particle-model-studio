import * as T from 'three';
import {groundMaps} from './ground-images.js';

// Derive undergrowth from the roots actually accepted by the terrain
// sampler, not the rectangular placement zone or requested instance count.
// Accumulate in the original ground lattice only when that layer changes.
// Paths, cut slopes and rejected placements do not generate their own turf.
export function meadowField(groups,nx,nz,width,depth,out){
  out.fill(0);
  const sx=nx/width,sz=nz/depth,stride=nx+1;
  for(const group of groups)for(const mesh of group.children){
    if(mesh.userData.coverKind!=='meadow')continue;
    const m=mesh.instanceMatrix.array;
    for(let i=0;i<mesh.count*16;i+=16){
      const x=m[i+12]*sx+nx*.5,z=m[i+14]*sz+nz*.5;
      const radius=.58*Math.hypot(m[i+4],m[i+5],m[i+6]);
      const rx=Math.min(3,Math.max(1.26,radius*sx)),rz=Math.min(3,Math.max(1.26,radius*sz));
      const amplitude=Math.min(1.18,2.8*radius*radius*sx*sz/(rx*rz));
      const x0=Math.max(0,Math.ceil(x-rx)),x1=Math.min(nx,Math.floor(x+rx));
      const z0=Math.max(0,Math.ceil(z-rz)),z1=Math.min(nz,Math.floor(z+rz));
      for(let j=z0;j<=z1;j++){
        const dy=(z-j)/rz;
        for(let k=x0;k<=x1;k++){
          const dx=(x-k)/rx;
          const f=Math.max(0,1-dx*dx-dy*dy);
          out[j*stride+k]+=amplitude*f*f;
        }
      }
    }
  }
  for(let i=0;i<out.length;i++)out[i]=1-Math.exp(-1.16*out[i]);
}

// A terrain can be lit by two projected spotlights and area lights at
// once. Put both linear 2K maps on separate layers of a WebGL2 texture
// to stay inside the sampler limit without packing or reducing precision.
function swardData(images){
  const {naturalWidth:w,naturalHeight:h}=images[0];
  const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.translate(0,h);ctx.scale(1,-1);
  const data=new Uint8Array(w*h*4*images.length);
  images.forEach((image,i)=>{
    if(image.naturalWidth!==w||image.naturalHeight!==h)throw Error('草地材质尺寸不一致。');
    ctx.drawImage(image,0,0);
    data.set(ctx.getImageData(0,0,w,h).data,w*h*4*i);
  });
  canvas.width=canvas.height=1;
  const map=new T.DataArrayTexture(data,w,h,images.length);
  map.minFilter=T.LinearMipmapLinearFilter;map.magFilter=T.LinearFilter;
  map.generateMipmaps=true;
  return map;
}

// Share full-sized map triplets across tiles, variants and all scatter
// instances. Keep colours in sRGB; the normals and ARM are linear data.
const shared=new Map();
function acquire(kind,material){
  let entry=shared.get(kind);
  if(!entry){
    const images=groundMaps(kind);
    if(!images)throw Error('请先加载所选地表的本地纹理。');
    const maps=(kind==='sward'?[images[0],images.slice(1)]:images).map((image,i)=>{
      const t=Array.isArray(image)?swardData(image):new T.Texture(image);
      t.name='Ground / '+kind+' / '+['albedo',kind==='sward'?'normal & arm':'normal','arm'][i];
      t.wrapS=t.wrapT=T.RepeatWrapping;
      t.anisotropy=4;
      if(i===0)t.colorSpace=T.SRGBColorSpace;
      t.needsUpdate=true;
      return t;
    });
    shared.set(kind,entry={maps,users:0});
  }
  entry.users++;
  function release(){
    material.removeEventListener('dispose',release);
    if(--entry.users===0){
      shared.delete(kind);
      for(const map of entry.maps)map.dispose();
    }
  }
  material.addEventListener('dispose',release);
  return entry.maps;
}

const common=`
  uniform sampler2D uReliefTint,uReliefNormal,uReliefARM;
  uniform vec2 uRelief;
  // Derivatives build the frame in view space. No guessed tangent
  // direction on scaled, rotated or mirrored clumps of boulders.
  vec3 slopeDetail(vec2 uv,vec3 p,vec3 n,vec3 mapN){
    vec2 u=dFdx(uv),v=dFdy(uv);
    vec3 r=cross(dFdy(p),n),s=cross(n,dFdx(p));
    vec3 t=r*u.x+s*v.x,b=r*u.y+s*v.y;
    float inv=inversesqrt(max(max(dot(t,t),dot(b,b)),1.e-18));
    return inv*(t*mapN.x+b*mapN.y);
  }
  vec3 reliefPigment(vec3 color,vec3 albedo,vec3 neutral,float ao,float amount){
    // Retain the art-directed pigment and large-scale geology. The
    // photographed patches supply real albedo variation, not baked light.
    vec3 k=albedo/neutral;
    k=mix(k,vec3(dot(k,vec3(.24,.62,.14))),.36);
    k=3.65*k/(2.65+k);
    return color*mix(vec3(1.),(.13+1.03*ao)*k,amount);
  }
`;
const grassVary='varying float vSward;\n';
const grassData='#define MEADOW_GROUND\nuniform sampler2D uGrassTint; uniform highp sampler2DArray uGrassLinear;\n';
const rockVary='varying vec3 vOutcrop; varying vec3 vAxis; varying float vBoulder;\n';
const stone=`
  vec3 lobes=pow(abs(normalize(vAxis)),vec3(5.));
  lobes/=max(.001,lobes.x+lobes.y+lobes.z);
  vec3 origin=vOutcrop*uRelief.y;
  vec2 ux=origin.zy,uy=vec2(origin.x,-origin.z),uz=origin.xy;
  vec3 baseRock=texture2D(uReliefTint,ux).rgb*lobes.x+texture2D(uReliefTint,uy).rgb*lobes.y+texture2D(uReliefTint,uz).rgb*lobes.z;
  vec2 roughAO=texture2D(uReliefARM,ux).rg*lobes.x+texture2D(uReliefARM,uy).rg*lobes.y+texture2D(uReliefARM,uz).rg*lobes.z;
  vec3 slopeX=texture2D(uReliefNormal,ux).xyz*2.-1.;
  vec3 slopeY=texture2D(uReliefNormal,uy).xyz*2.-1.;
  vec3 slopeZ=texture2D(uReliefNormal,uz).xyz*2.-1.;
  float strength=uRelief.x;
  diffuseColor.rgb=reliefPigment(diffuseColor.rgb,baseRock,vec3(.165,.16,.106),roughAO.x,strength);
  roughnessFactor=mix(roughnessFactor,clamp(roughAO.g,.33,1.),strength);
`;
const soil=`
  #ifdef MEADOW_GROUND
    vec3 soilBase=diffuseColor.rgb;
    float soilRough=roughnessFactor;
  #endif
  vec2 soilUV=vec2(landPos.x,-landPos.z)*uRelief.y;
  // The same two projections and the same low-frequency blend are
  // used by all three maps. Avoid a straight repeating strip on paths.
  vec2 secondary=mat2(.913,.563,-.563,.913)*soilUV+vec2(.324,.543);
  float patchMix=smoothstep(.36,.72,mass*.65+veins*.35);
  vec3 roadColor=mix(texture2D(uReliefTint,soilUV).rgb,texture2D(uReliefTint,secondary).rgb,patchMix);
  vec2 roadARM=mix(texture2D(uReliefARM,soilUV).rg,texture2D(uReliefARM,secondary).rg,patchMix);
  vec3 slopeA=texture2D(uReliefNormal,soilUV).xyz*2.-1.;
  vec3 slopeB=texture2D(uReliefNormal,secondary).xyz*2.-1.;
  float strength=uRelief.x*(1.-frost)*(1.-.75*cliff)*mix(.74,1.,landCavity.z);
  diffuseColor.rgb=reliefPigment(diffuseColor.rgb,roadColor,vec3(.075,.043,.023),roadARM.r,strength);
  roughnessFactor=mix(roughnessFactor,clamp(roadARM.g,.34,1.),strength);
`;
const grass=`
  // Scan width is two metres. The planted cover breaks through the soil
  // unevenly; allow the edge of the trail to remain legible and keep the
  // original soil, snow and exposed-rock decisions of the terrain.
  vec2 turfUV=mat2(.971,-.517,.517,.971)*soilUV+vec2(.428,.574);
  vec3 grassTint=texture2D(uGrassTint,turfUV).rgb;
  vec2 grassARM=texture(uGrassLinear,vec3(turfUV,1.)).rg;
  vec3 slopeGrass=texture(uGrassLinear,vec3(turfUV,0.)).xyz*2.-1.;
  float turf=smoothstep(.015,.77,vSward*(1.-landCavity.z)*(.85+.37*grassARM.r+.23*(fleck-.5)));
  diffuseColor.rgb=mix(diffuseColor.rgb,reliefPigment(soilBase,grassTint,vec3(.333,.241,.112),grassARM.r,strength),turf);
  roughnessFactor=mix(roughnessFactor,mix(soilRough,clamp(grassARM.g,.33,1.),strength),turf);
`;
const normals=`
  vec3 gradRock=slopeDetail(ux,-vViewPosition,normal,slopeX)*lobes.x+
    slopeDetail(uy,-vViewPosition,normal,slopeY)*lobes.y+
    slopeDetail(uz,-vViewPosition,normal,slopeZ)*lobes.z;
  normal=normalize(normal+gradRock*strength*.91);
`;
const soilNormals=`
  vec3 gradSoil=mix(slopeDetail(soilUV,-vViewPosition,normal,slopeA),
    slopeDetail(secondary,-vViewPosition,normal,slopeB),patchMix);
  #ifdef MEADOW_GROUND
    gradSoil=mix(gradSoil,slopeDetail(turfUV,-vViewPosition,normal,slopeGrass),turf);
  #endif
  normal=normalize(normal+gradSoil*strength*.94);
`;

export function detailSurface(material,terrain,kind,sward=false){
  if(!(terrain?.microDetail>0))return;
  const rock=kind==='rock',before=material.onBeforeCompile,key=material.customProgramCacheKey();
  let maps,litter;
  material.customProgramCacheKey=()=>key+'|survey:'+kind+':'+sward;
  material.onBeforeCompile=(shader,renderer)=>{
    before.call(material,shader,renderer);
    maps??=acquire(kind,material);
    const [albedo,slope,arm]=maps;
    shader.uniforms.uRelief={value:new T.Vector2(terrain.microDetail,1/((rock?3:2.2)*terrain.textureScale))};
    shader.uniforms.uReliefTint={value:albedo};
    shader.uniforms.uReliefNormal={value:slope};
    shader.uniforms.uReliefARM={value:arm};
    if(sward){
      litter??=acquire('sward',material);
      shader.uniforms.uGrassTint={value:litter[0]};
      shader.uniforms.uGrassLinear={value:litter[1]};
      shader.vertexShader=grassVary+'attribute float grassRoots;\n'+shader.vertexShader
        .replace('#include <begin_vertex>','#include <begin_vertex>\nvSward=grassRoots;');
    }
    if(rock){
      shader.vertexShader=rockVary+shader.vertexShader.replace('#include <begin_vertex>',`
        #include <begin_vertex>
        vOutcrop=position;
        vAxis=normal;vBoulder=1.;
        #ifdef USE_INSTANCING
          vec3 radii=max(vec3(.0001),vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz)));
          vOutcrop=position*radii+mod(instanceMatrix[3].xyz,37.);
          vAxis/=radii;
          vBoulder=radii.y;
        #endif
      `);
    }
    const pigment=rock?stone:sward?soil+grass:soil;
    // Physical normals and the procedural rock relief share one height
    // budget; an 8 cm pebble must not get metre-scale cliff gradients.
    const base=rock?'h*=mix(1.,.046+.48*smoothstep(.036,1.5,vBoulder),strength);':
      'relief*=1.-.69*strength;';
    const gradient=rock?normals:soilNormals;
    shader.fragmentShader=(rock?rockVary:sward?grassVary+grassData:'')+common+shader.fragmentShader
      .replace('#include <metalnessmap_fragment>',pigment+'\n'+base+'\n#include <metalnessmap_fragment>')
      .replace('#include <emissivemap_fragment>',gradient+'\n#include <emissivemap_fragment>');
  };
}
