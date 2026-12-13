import * as THREE from 'three';

// Per-viewport filter, never mutate THREE.ShaderChunk. The blocker and
// receiver are in the same orthographic light space. Softness is an angular
// radius: a nearby contact stays sharp when the source widens.
const filter=`
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
uniform vec4 uStudioPenumbra;
float studioDepth(sampler2D map,vec2 uv) {
  return unpackRGBAToDepth(texture2D(map,uv));
}
float studioSun(sampler2D map,vec2 size,float bias,float radius,vec4 pos) {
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
  float a=6.283185*fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  vec2 v=vec2(cos(a),sin(a));
  const mat2 golden=mat2(-.73736888,.67549029,-.67549029,-.73736888);
  float separation=0.,samples=0.;
  vec2 reach=source.xy*source.z;
  for(int i=0;i<14;i++) {
    float u=float(i)/13.;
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
  for(int i=0;i<32;i++) {
    vec2 d=radiusUV*v*sqrt((float(i)+.5)*.03125);
    light+=step(p.z+dot(slope,d),studioDepth(map,p.xy+d));
    v=golden*v;
  }
  return light*.03125;
}
#endif
`;
const lights=THREE.ShaderChunk.lights_fragment_begin.replace(
  'getShadow( directionalShadowMap','studioSun( directionalShadowMap');
export function createPenumbra() {
  const attached=new WeakSet();
  const uniform={value:new THREE.Vector4()};
  function patch(material) {
    if(!material?.isMeshStandardMaterial||attached.has(material))return;
    const before=material.onBeforeCompile;
    const identity=material.customProgramCacheKey();
    material.customProgramCacheKey=()=>identity+'|area-sun-v1';
    material.onBeforeCompile=function(shader,renderer){
      before.call(this,shader,renderer);
      shader.uniforms.uStudioPenumbra=uniform;
      shader.fragmentShader=shader.fragmentShader.replace('#include <shadowmap_pars_fragment>',
        '#include <shadowmap_pars_fragment>\n'+filter).replace('#include <lights_fragment_begin>',lights);
    };
    material.needsUpdate=true;
    attached.add(material);
  }
  return {
    attach(group) {
      group.traverse(node=>{
        if(!node.receiveShadow)return;
        if(Array.isArray(node.material))node.material.forEach(patch);
        else patch(node.material);
      });
    },
    update(model,light,enabled) {
      const {camera:c,mapSize:size}=light.shadow;
      const w=c.right-c.left,h=c.top-c.bottom,depth=c.far-c.near;
      const angular=enabled?Math.tan(THREE.MathUtils.degToRad(model.softness||0)):0;
      const reach=Math.min(model.environment?8:2.3,w*.30);
      uniform.value.set(angular*depth/w,angular*depth/h,reach/depth,Math.min(.035,92/size.x));
    }
  };
}
