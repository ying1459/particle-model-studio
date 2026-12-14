import * as THREE from 'three';

// Projected density from an actual plane and its embedded texture. Both
// occlusion and ordering follow the plane in camera and reflection views.
export function cloudSheet(mesh,settings){
  const map=mesh.material?.map;
  if(!map)return false;
  const energy=Number(mesh.userData.pmsMistEnergy);
  const m=new THREE.ShaderMaterial({
    side:THREE.DoubleSide,depthWrite:false,depthTest:true,transparent:true,
    uniforms:{uCard:{value:map},uColor:{value:new THREE.Color(settings.body)},
      uEnergy:{value:Math.min(12,Math.max(0,Number.isFinite(energy)?energy:1))*settings.inlay},
      uDensity:{value:settings.edge},uVeil:{value:settings.grain},uTime:{value:0}},
    vertexShader:`varying vec2 st;
    void main(){st=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec2 st;
    uniform sampler2D uCard;
    uniform vec3 uColor;
    uniform float uEnergy,uDensity,uVeil,uTime;
    void main(){
      vec2 uv=st;
      float time=uTime*.33;
      vec2 wind=vec2(sin(uv.y*11.+time)+.26*cos(uv.y*31.+time*2.4),
        cos(uv.x*15.+time*.65)+.22*sin(uv.x*34.-time));
      uv+=wind*.012*uVeil;
      vec4 tex=texture2D(uCard,clamp(uv,.0,1.));
      float gray=dot(tex.rgb,vec3(.2126,.7152,.0722));
      float modulate=mix(1.,.67+.36*wind.y+.17*wind.x,uVeil);
      float edge=min(min(uv.x,uv.y),min(1.-uv.x,1.-uv.y));
      float alpha=tex.a*modulate*uDensity*smoothstep(.0,.032,edge)*gray;
      gl_FragColor=vec4(uColor*(tex.rgb*.56+.14)*(uEnergy+.19),clamp(alpha,0.,1.));
    }`
  });
  mesh.material=m;
  mesh.castShadow=false;mesh.receiveShadow=false;
  mesh.renderOrder=4;
  mesh.userData.mediumCard=true;
  mesh.userData.exportMaterial=new THREE.MeshBasicMaterial({map,side:THREE.DoubleSide,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false});
  m.addEventListener('dispose',()=>mesh.userData.exportMaterial.dispose());
  return true;
}

// A thin, rough interface with a selectable body tint. Where the source
// network references a missing roughness file, supply spatial micro-variation
// rather than pretending a missing image has been recovered.
export function crystalline(opt,scale){
  const material=new THREE.MeshPhysicalMaterial({color:opt.body,
    metalness:opt.metalness,roughness:opt.roughness,side:THREE.DoubleSide,
    specularColor:new THREE.Color(opt.trim),clearcoat:Math.min(1,opt.edge),
    clearcoatRoughness:Math.max(.025,opt.roughness*.7),transparent:true,
    depthWrite:true,forceSinglePass:true});
  material.customProgramCacheKey=()=> 'optical-boundary-1';
  material.onBeforeCompile=shader=>{
    shader.uniforms.uInterface={value:new THREE.Vector4(opt.grain,opt.inlay,opt.edge,scale/opt.size)};
    shader.uniforms.uGrazing={value:new THREE.Color(opt.trim)};
    shader.vertexShader='varying vec3 vGrainPos;\n'+shader.vertexShader.replace(
      '#include <begin_vertex>','#include <begin_vertex>\n vGrainPos=position;');
    shader.fragmentShader='varying vec3 vGrainPos;uniform vec3 uGrazing;uniform vec4 uInterface;\n'+shader.fragmentShader
      .replace('#include <roughnessmap_fragment>',`
        #include <roughnessmap_fragment>
        vec3 micro=vGrainPos*uInterface.w;
        float grit=sin(micro.y*126.+sin(micro.z*7.))*sin(micro.x*103.+cos(micro.y*89.));
        roughnessFactor=clamp(roughnessFactor*(1.+uInterface.x*grit),.035,1.);
      `)
      .replace('#include <opaque_fragment>',`
        vec3 vEye=normalize(vViewPosition);
        float mu=clamp(dot(normal,vEye),0.,1.);
        float edge=pow(1.-mu,4.5);
        vec3 bounce=inverseTransformDirection(reflect(-vEye,normal),viewMatrix);
        float y=smoothstep(.17,.53,bounce.y);
        float lith=.008+.06*y+.23*smoothstep(.45,.69,bounce.y)*max(bounce.x*.65+.35,0.);
        // A glossy interface collects the broad sky strip on glancing
        // facets. Orienting the normal, not a screen gradient, moves the rim.
        float sheen=pow(smoothstep(.05,.86,bounce.y),4.);
        float polish=1.-smoothstep(.03,.53,roughnessFactor);
        // A sharp grazing interface resolves the silhouette even when most
        // transmitted light comes from a low-contrast environment.
        float band=pow(1.-mu,2.18)*(.13+1.33*polish);
        float glass=clamp(uInterface.y,0.,1.);
        vec3 reflectedSky=uGrazing*(lith*(.05+edge)+.09*sheen+.29*edge+band);
        outgoingLight*=mix(1.,.12,glass);
        outgoingLight+=reflectedSky*uInterface.z;
        diffuseColor.a=clamp(1.-.91*glass*(1.-smoothstep(.05,.65,edge+band*.5)),.08,1.);
        #include <opaque_fragment>`);
  };
  return material;
}
