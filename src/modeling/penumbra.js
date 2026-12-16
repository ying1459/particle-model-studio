import * as THREE from 'three';
import { climateGLSL } from './surface-climate.js';
import { weatherGLSL,updateShade } from './weather-shade.js';
import { fieldGLSL,receiverGLSL,indirectGLSL,transmittedGLSL } from './day-transport.js';

// Per-viewport filter, never mutate THREE.ShaderChunk. The blocker and
// receiver are in the same orthographic light space. Softness is an angular
// radius: a nearby contact stays sharp when the source widens.
const filter=weatherGLSL+`
float skyOcclusion(vec3 eye,vec3 toward){
  return shadeAt(cameraPosition-eye*mat3(viewMatrix),toward*mat3(viewMatrix));
}
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
uniform vec4 uStudioPenumbra;
float studioDepth(sampler2D map,vec2 uv) {
  return unpackRGBAToDepth(textureLod(map,uv,0.));
}
float localSun(sampler2D map,vec2 size,float bias,float radius,vec4 pos) {
  vec4 source=uStudioPenumbra;
  if(source.x<=0.)return getShadow(map,size,bias,radius,pos);
  vec3 p=pos.xyz/pos.w;
  vec3 x=dFdx(p),y=dFdy(p);
  if(any(lessThan(p,vec3(0.)))||any(greaterThan(p,vec3(1.))))return 1.;
  // Account for the plane's local slope. A wide filter must not mistake
  // sloping floor texels for occluders or shift shadows off stair treads.
  float determinant=x.x*y.y-x.y*y.x;
  vec2 slope=abs(determinant)>1.e-14?vec2(x.z*y.y-x.y*y.z,x.x*y.z-x.z*y.x)/determinant:vec2(0.);
  slope=clamp(slope,-.88,.88);
  float depthBias=bias-.49*dot(abs(slope),1./size);
  p.z+=depthBias;
  float a=6.283185*fract(uFilmPhase+52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  vec2 v=vec2(cos(a),sin(a));
  const mat2 golden=mat2(-.73736888,.67549029,-.67549029,-.73736888);
  float separation=0.,samples=0.;
  vec2 reach=source.xy*source.z;
  for(int i=0;i<uSunTaps.x;i++) {
    float u=float(i)/float(uSunTaps.x-1);
    vec2 d=reach*v*(.055*u+.945*u*u);
    float diff=p.z+dot(slope,d)-studioDepth(map,p.xy+d);
    if(diff>0.){ separation+=diff; samples+=1.; }
    v=golden*v;
  }
  if(samples<.5)return getShadow(map,size,bias-depthBias,radius,vec4(p,1.));
  vec2 radiusUV=min(source.xy*(separation/samples),vec2(source.w)*vec2(1.,source.y/source.x));
  float span=radiusUV.x*size.x;
  if(span<.92)return getShadow(map,size,bias-depthBias,radius,vec4(p,1.));
  float light=0.;
  float inv=1./float(uSunTaps.y);
  for(int i=0;i<uSunTaps.y;i++) {
    vec2 d=radiusUV*v*sqrt((float(i)+.5)*inv);
    light+=step(p.z+dot(slope,d),studioDepth(map,p.xy+d));
    v=golden*v;
  }
  return light*inv;
}
float studioSun(sampler2D map,vec2 size,float bias,float radius,vec4 pos){
  float primary=localSun(map,size,bias,radius,pos);
  if(uSkyField.w<.5)return primary;
  vec3 clip=abs(2.*pos.xyz/pos.w-1.);
  float edge=max(max(clip.x,clip.y),clip.z);
  if(edge<.85)return primary;
  #ifdef FLAT_SHADED
  vec3 face=normalize(cross(dFdx(-vViewPosition),dFdy(-vViewPosition))*mat3(viewMatrix));
  #else
  vec3 face=normalize(vNormal*mat3(viewMatrix));
  #endif
  return mix(primary,distantSun(outsidePoint(),face),smoothstep(.85,.995,edge));
}
#endif
`;
const skyMaps=THREE.ShaderChunk.lights_fragment_maps
  .replace('getIBLIrradiance( geometryNormal )','getIBLIrradiance( daySkyNormal )');
const lights=THREE.ShaderChunk.lights_fragment_begin
  .replace(/(getShadow\( directionalShadowMap[^;]+;\s*#endif)/,
    '$1\n#if UNROLLED_LOOP_INDEX == 0\n'+transmittedGLSL+'\n#endif\n').replace(
  'getShadow( directionalShadowMap','studioSun( directionalShadowMap')
  .replace('getDirectionalLightInfo( directionalLight, directLight );',
    'getDirectionalLightInfo( directionalLight, directLight );\n#if UNROLLED_LOOP_INDEX == 0\n incidentCover=skyOcclusion(vViewPosition,directLight.direction); directLight.color*=incidentCover;\n#endif\n');
export function createPenumbra(day) {
  const attached=new WeakSet(),taps={value:[14,32,16]};
  const uniform={value:new THREE.Vector4()},cover={value:new THREE.Vector4()};
  function patch(material,kind,steady) {
    if(!material?.isMeshStandardMaterial||attached.has(material))return;
    const before=material.onBeforeCompile;
    const identity=material.customProgramCacheKey();
    const exposed=steady&&!material.isMeshPhysicalMaterial&&!['blade','bloom','reed','spire','crown'].includes(kind);
    material.customProgramCacheKey=()=>identity+'|area-sun-v3:'+exposed;
    material.onBeforeCompile=function(shader,renderer){
      before.call(this,shader,renderer);
      Object.assign(shader.uniforms,day.uniforms);
      shader.uniforms.uSunTaps=taps;
      if(exposed)shader.uniforms.uCatchment={value:kind==='terrain'?0:1};
      shader.uniforms.uLeaf={value:kind==='blade'||kind==='reed'?.74:['bloom','spire','crown'].includes(kind)?1:0};
      shader.uniforms.uStudioPenumbra=uniform;
      shader.uniforms.uWeatherShade=cover;
      shader.fragmentShader=shader.fragmentShader.replace('#include <shadowmap_pars_fragment>',
        '#include <shadowmap_pars_fragment>\n'+fieldGLSL+filter+(exposed?climateGLSL:''))
        .replace('#include <lights_physical_fragment>',(exposed?
          'attenuateExposure(diffuseColor.rgb,roughnessFactor,metalnessFactor,normal);\n':'')+'#include <lights_physical_fragment>')
        .replace('#include <lights_fragment_begin>','float incidentCover=1.;\n'+lights)
        .replace('#include <lights_fragment_maps>',receiverGLSL+'\n'+skyMaps)
        .replace('#include <lights_fragment_end>',indirectGLSL+'\n#include <lights_fragment_end>');
    };
    material.needsUpdate=true;
    attached.add(material);
  }
  return {
    attach(group,part) {
      const steady=!!part&&!part.motion&&!part.buoy&&!part.sim&&!part.surface&&
        !['walker','sailboat','skiff','lamp','cloth','cushion','asset'].includes(part.type);
      group.traverse(node=>{
        if(!node.receiveShadow)return;
        const kind=node.userData.landMaterial?'terrain':node.userData.coverKind;
        if(Array.isArray(node.material))node.material.forEach(m=>patch(m,kind,steady));
        else patch(node.material,kind,steady);
      });
    },
    update(model,light,enabled,time=0,live=false) {
      taps.value=live?[7,12,7]:[14,32,16];
      updateShade(cover,model,enabled,time);
      const {camera:c,mapSize:size}=light.shadow;
      const w=c.right-c.left,h=c.top-c.bottom,depth=c.far-c.near;
      const angular=enabled?Math.tan(THREE.MathUtils.degToRad(model.softness||0)):0;
      const reach=Math.min(model.environment?8:2.3,w*.30);
      uniform.value.set(angular*depth/w,angular*depth/h,reach/depth,Math.min(.035,92/size.x));
    }
  };
}
