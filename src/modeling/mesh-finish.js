import * as THREE from 'three';
import { cloudSheet, crystalline } from './optical-surfaces.js';
import { weightedGeometry } from './weighted-normals.js';

// No filename, collection label, face ID or UV convention is required. The
// partition can come from a static import, or a GLB with one primitive/part.
function partitions(mesh){
  const n=mesh.geometry.attributes.position.count;
  const ends=mesh.userData.pmsSectionEnds;
  if(Array.isArray(ends)&&ends.length<=60000&&ends.at(-1)===n&&
    ends.every((v,i)=>Number.isInteger(v)&&v>(ends[i-1]||0)))return ends;
  return [n];
}
function sectionRole(x,y,z,n){
  const span=Math.max(x,z),thin=Math.min(x,z);
  // shell, trim, inclined cap, inlay. Thresholds are proportions of the
  // user-defined module, not absolute sizes or regions of an example model.
  if((n>=440&&span>.35&&y>.055)||(span>.39&&n>=245&&y>span*.32&&thin<span*.52))return 2;
  if(span>.155&&y>.16&&y<1.18&&thin<.135&&span<1.14&&n<=75&&span>thin*2)return 3;
  if((thin>.22&&y>.29&&span>.48)||(span>1.25&&y>.22&&thin>.08))return 0;
  if(span>.65&&thin>.3&&y<.092)return 2;
  return 1;
}

function labelMesh(node,built,options,scale){
  const src=node.geometry.attributes.position,g=built.geometry,p=g.attributes.position;
  const codes=new Float32Array(src.count),values=new Float32Array(src.count);
  const lo=new THREE.Vector3(),hi=lo.clone(),v=lo.clone();
  let start=0;
  for(const end of partitions(node)){
    lo.setScalar(Infinity);hi.setScalar(-Infinity);
    for(let i=start;i<end;i++){v.fromBufferAttribute(src,i);lo.min(v);hi.max(v);}
    v.subVectors(hi,lo).multiplyScalar(scale/options.size);
    const role=sectionRole(v.x,v.y,v.z,end-start);
    const seed=Math.sin(lo.x*123.421+lo.y*229.11+lo.z*98.1)*14752.19;
    codes.fill(role,start,end);values.fill(seed-Math.floor(seed),start,end);start=end;
  }
  const colors=new Float32Array(p.count*3),tags=new Float32Array(p.count*3);
  const palette=[options.body,options.trim,options.cap,options.window].map(v=>new THREE.Color(v));
  const base=new THREE.Color(),norm=g.attributes.normal;
  for(let i=0;i<p.count;i++){
    const orig=built.sourceVertex[i],rnd=values[orig],role=options.style==='structure'?codes[orig]:0;
    base.copy(palette[role]);
    if(options.style==='strata'){
      const y=norm.getY(i);
      base.lerp(palette[1],Math.max(0,Math.min(.77,(p.getY(i)*scale/options.size+.7)*.35)));
      base.lerp(palette[2],.78*Math.pow(Math.max(0,y),2.5));
    }
    if(role===3)base.multiplyScalar(.13);
    base.multiplyScalar(1+(.62*rnd-.31)*options.grain).toArray(colors,3*i);
    tags[i*3]=role;tags[i*3+1]=rnd;tags[i*3+2]=built.bend[i];
  }
  g.setAttribute('color',new THREE.BufferAttribute(colors,3));
  g.setAttribute('_studioBand',new THREE.BufferAttribute(tags,3));
}

const fragment=`
varying vec3 vStonePos;
varying vec3 vStudioBand;
uniform vec4 uFinishLayer;
uniform vec3 uInset,uRidge;
float stHash(vec3 p){
  p=fract(p*.1031);p+=dot(p,p.yzx+33.33);
  return fract((p.x+p.y)*p.z);
}
float stNoise(vec3 p){
  vec3 i=floor(p);vec3 r=fract(p);r=r*r*(3.-2.*r);
  vec3 e=vec3(1.,0.,0.);
  return mix(mix(mix(stHash(i),stHash(i+e.xyy),r.x),mix(stHash(i+e.yxy),stHash(i+e.xxy),r.x),r.y),
             mix(mix(stHash(i+e.yyx),stHash(i+e.xyx),r.x),mix(stHash(i+e.yxx),stHash(i+e.xxx),r.x),r.y),r.z);
}
`;
const layers=`
  vec3 stP=vStonePos*uFinishLayer.x;
  float fleck=stNoise(stP*92.);
  float stPatch=stNoise(stP*5.2);
  float salt=stNoise(stP*27.+stPatch*1.5);
  float age=(.36*fleck+.32*salt+.32*stPatch);
  float bright=uFinishLayer.z*vStudioBand.z*(.035+.18*smoothstep(.47,.88,age));
  float panel=step(2.5,vStudioBand.x);
  float gate=0.;
  #ifdef STUDIO_STRATA
    float strata=stNoise(stP*vec3(2.3,18.,2.3)+salt*.65+stPatch*1.25);
    float cracks=stNoise(stP*vec3(18.,4.,16.)+stPatch*1.75);
    age=age*.54+strata*.28+cracks*.18;
    diffuseColor.rgb*=.84+.65*smoothstep(.29,.68,age);
    bright*=.055;
  #else
    vec2 grid=vec2((stP.x+stP.z)*18.,stP.y*13.);
    vec2 gridWidth=max(fwidth(grid),vec2(.001));
    vec2 pane=abs(fract(grid+.5)-.5);
    float shutter=step(.29,vStudioBand.y);
    vec2 lit=smoothstep(vec2(.056)-gridWidth*.5,vec2(.089)+gridWidth*.5,pane);
    gate=panel*lit.x*lit.y*shutter*(.38+.73*vStudioBand.y);
  #endif
  diffuseColor.rgb*=mix(1.,.56+.92*age,uFinishLayer.y);
  diffuseColor.rgb=mix(diffuseColor.rgb,uRidge,min(.45,bright));
  totalEmissiveRadiance+=uInset*gate*uFinishLayer.w*(.66+.45*age);
`;
function materialFor(opt,scale){
  const m=new THREE.MeshStandardMaterial({vertexColors:true,side:THREE.DoubleSide,
    roughness:opt.roughness,metalness:opt.metalness});
  m.name='Relief / '+opt.style;
  if(opt.style==='strata')m.defines={...m.defines,STUDIO_STRATA:1};
  m.customProgramCacheKey=()=> 'surface-layer-2';
  m.onBeforeCompile=shader=>{
    shader.uniforms.uFinishLayer={value:new THREE.Vector4(scale/opt.size,opt.grain,opt.edge,opt.inlay)};
    shader.uniforms.uRidge={value:new THREE.Color(opt.edgeTint)};
    shader.uniforms.uInset={value:new THREE.Color(opt.window)};
    shader.vertexShader='attribute vec3 _studioBand;varying vec3 vStudioBand;varying vec3 vStonePos;\n'+shader.vertexShader.replace(
      '#include <begin_vertex>','#include <begin_vertex>\n vStonePos=position;vStudioBand=_studioBand;');
    shader.fragmentShader=fragment+shader.fragmentShader.replace('#include <color_fragment>','#include <color_fragment>\n'+layers);
  };
  return m;
}

export function finishImportedMesh(node,opt,scale){
  if(!opt?.enabled||!node.isMesh||node.isSkinnedMesh||node.morphTargetInfluences?.length)return;
  if(opt.style==='sheet'&&cloudSheet(node,opt))return;
  const built=weightedGeometry(node.geometry,opt.angle,opt.weight);
  if(opt.style==='crystal'){
    node.material=crystalline(opt,scale);
  }else if(opt.style!=='source'){
    labelMesh(node,built,opt,scale);
    node.material=materialFor(opt,scale);
  }else{
    const copy=m=>{const s=m.clone();s.flatShading=false;return s;};
    node.material=Array.isArray(node.material)?node.material.map(copy):copy(node.material);
  }
  node.geometry=built.geometry;
  node.userData.studioModified=true;
}
