import * as THREE from 'three';
import { applyPattern } from './material-patterns.js';

// Design coordinates stay with the rest surface. No screen-space texture
// projected on the actor and no dependence on an image service.
const grain=`
  vec3 f = vLocalForm * vec3(1.7, 6.2, 19.0);
  float dark = sin(0.8*f.x + sin(0.16*f.z) + .3*sin(f.y));
  float line = sin(f.z + 0.55*f.y + 1.4*dark + 0.8*sin(f.x*.8));
  float pores = sin(f.z*9.33 + 2.0*dark + sin(f.x*1.7));
  float mask = 1.0 - smoothstep(0.25,2.0,fwidth(f.z));
  diffuseColor.rgb *= 0.9 + mask*(.075*line + .07*dark + .028*pores);
`;
export const weave=`
  vec2 thread = vFormUv * vec2(458.,481.);
  float mask = 1.0 - smoothstep(.12,.5,max(fwidth(thread.x),fwidth(thread.y)));
  vec2 rib = .5+.5*cos(6.2831853*thread);
  float warp = step(1.,mod(floor(thread.x)+floor(thread.y),2.));
  float fiber = mix(rib.x,rib.y,warp);
  diffuseColor.rgb *= 0.942+mask*(fiber-.52)*.21;
  vec2 hem=abs(vFormUv-vec2(.5));
  float selvedge = smoothstep(.486,.49,max(hem.x,hem.y));
  float hemWidth=max(hem.x,hem.y);
  float edgeAA=clamp(fwidth(hemWidth),0.0001,0.008);
  float stitch=1.-smoothstep(.001,.001+edgeAA,abs(hemWidth-.482));
  diffuseColor.rgb*=1.-selvedge*.24;
  diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.69,.384,.189),.68*stitch);
`;

const woven=new WeakSet();
export const hasWeave=material=>woven.has(material);
function decorate(material,key,code) {
  if(!code)return;
  material.customProgramCacheKey=()=>key;
  material.onBeforeCompile=shader=>{
    const extra='varying vec3 vLocalForm;varying vec2 vFormUv;\n';
    shader.vertexShader=extra+shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\nvLocalForm=position; vFormUv=uv;');
    shader.fragmentShader=extra+shader.fragmentShader.replace('#include <color_fragment>',
      '#include <color_fragment>\n'+code);
  };
}
export function paintGeometry(g,color){
  if(g.userData.courseCount&&g.hasAttribute('color'))return g;
  const c=new THREE.Color(color);
  const colors=new Float32Array(g.attributes.position.count*3);
  for(let i=0;i<colors.length;i+=3)c.toArray(colors,i);
  g.setAttribute('color',new THREE.BufferAttribute(colors,3));
  return g;
}

export function finishSurface(mesh,o) {
  const key=o.finish||(o.type==='cloth'?'linen':null);
  const m=mesh.material;
  if(!m?.isMeshStandardMaterial)return;
  if(o.type==='cloth')m.side=THREE.DoubleSide;
  const pair={matte:[.93,.01],glaze:[.17,.09],brushed:[.38,.79],mirror:[.13,.94],wood:[.55,.015]}[key];
  if(pair)[m.roughness,m.metalness]=pair;
  if(key==='wood')decorate(m,'grain-v1',grain);
  if(key==='glass'){
    m.transparent=true;m.opacity=.24;m.depthWrite=false;m.roughness=.13;m.metalness=.17;
    m.side=THREE.DoubleSide;m.forceSinglePass=true;mesh.castShadow=false;
    m.customProgramCacheKey=()=>'glazing-v1';
    m.onBeforeCompile=shader=>{
      shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
        float edge=pow(1.-abs(dot(normalize(normal),normalize(vViewPosition))),3.);
        diffuseColor.a=clamp(0.1+0.36*edge,0.08,0.75);
        outgoingLight+=vec3(.18,.22,.26)*edge;
        #include <opaque_fragment>`);
    };
  }
  if(key==='luminous') {
    m.emissive.set(o.color);m.emissiveIntensity=1.6;
    mesh.castShadow=false;
  }
  if(key==='silk'||key==='linen'){
    const silk=key==='silk';
    const fabric=new THREE.MeshPhysicalMaterial({
      vertexColors:m.vertexColors,color:m.color,side:m.side,roughness:silk?.493:.87,
      metalness:0,sheen:silk?.77:.64,sheenRoughness:silk?.466:.7,
      sheenColor:new THREE.Color(o.color).lerp(new THREE.Color(0xffede0),.34).multiplyScalar(.68)
    });
    if(o.type==='cloth'){decorate(fabric,'woven-v1',weave);woven.add(fabric);}
    mesh.material=fabric;m.dispose();
  }
  applyPattern(mesh,o);
}
