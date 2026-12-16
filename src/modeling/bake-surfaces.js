import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { weave,hasWeave } from './surfaces.js';
import { pigmentLattice } from './pigment-lattice.js';
import { patternProgram,getSurfacePattern } from './material-patterns.js';

// r164 emits the internal Three.js UV selector 'channel' in this one
// texture slot. Map it to glTF texCoord before serialization, including
// third-party meshes using a UV set other than the default (0).
export function portablePBR(){
  return {writeMaterial(_source,def){
    const tex=def.pbrMetallicRoughness?.metallicRoughnessTexture;
    if(!tex||!Object.hasOwn(tex,'channel'))return;
    if(Number.isInteger(tex.channel)&&tex.channel>=0)tex.texCoord??=tex.channel;
    delete tex.channel;
  }};
}

// glTF knows nothing about onBeforeCompile. Bake repeatable pigment and
// roughness (not lighting or reflections), using the original pattern shader.
// Projected materials use metres; angular ones unwrap at their hidden seam.
const fragmentShader=`
varying vec2 pt;
uniform vec3 pig;
uniform vec2 span;
${patternProgram.helpers}
vec3 studioSrgb(vec3 inputColor){
  vec3 c=clamp(inputColor,.0,1.);
  return mix(12.92*c,1.055*pow(c,vec3(1./2.4))-.055,step(vec3(.0031308),c));
}
void main(){
  vec2 q=pt*span;
  vec3 mLocal=vec3(q,0.),mRaw=vec3(q,0.),mAxis=vec3(0.,0.,1.);
  vec2 mUV=q;
  float mSeed=.5;
  if(uStyle.x==8||uStyle.x==9){
    float a=(pt.x-.5)*6.2831853;
    float h=2.*pt.y-1.;
    vec3 v=vec3(sin(a),0.,cos(a));
    v*=sqrt(max(.0,1.-h*h));v.y=h;
    mRaw=uPivot+(uStyle.x==8?v:vec3(sin(a),cos(a),0.));
  }
  vec4 diffuseColor=vec4(pig,1.);
  if(uStyle.x<0){
    vec2 vFormUv=pt;
    ${weave}
    gl_FragColor=vec4(studioSrgb(diffuseColor.rgb),.5);
    return;
  }
  ${patternProgram.surface}
  gl_FragColor=vec4(studioSrgb(diffuseColor.rgb),clamp(.5+roughShift-.16*moisture,0.,1.));
}`;

function sizeOf(p){
  const s=p.size;
  if(['segments','rubber'].includes(p.pattern))return [1,1];
  if(p.pattern==='foil')return [s,1];
  if(p.pattern==='timber')return p.axis==='x'?[20*s,4*s]:[4*s,20*s];
  return [s*4,s*4];
}

export function patternUV(raw,pattern,scale){
  const {p,data}=pattern,center=data.uPivot.value,[sx,sy]=sizeOf(p);
  const g=raw.index?raw.toNonIndexed():raw.clone();
  const {position:pos,normal,uv}=g.attributes;
  const values=new Float32Array(pos.count*2);
  const angular=p.pattern==='segments'||p.pattern==='rubber';
  const n=new THREE.Vector3(),v=new THREE.Vector3();
  for(let i=0;i<pos.count;i+=3){
    if(!angular){
      n.set(0,0,0);
      for(let j=0;j<3;j++)n.add(v.fromBufferAttribute(normal,i+j));
    }
    const x=Math.abs(n.x),y=Math.abs(n.y),z=Math.abs(n.z);
    for(let j=i;j<i+3;j++){
      v.fromBufferAttribute(pos,j);
      if(angular){
        v.sub(center);
        if(p.pattern==='segments')v.normalize();
        values[2*j]=.5+Math.atan2(v.x,p.pattern==='segments'?v.z:v.y)/(2*Math.PI);
        values[2*j+1]=p.pattern==='segments'?v.y*.5+.5:.5;
      }else if(p.pattern==='foil'&&uv){
        values[2*j]=uv.getX(j)/sx;values[2*j+1]=uv.getY(j);
      }else{
        v.multiply(scale);
        const horizontal=y>Math.max(x,z);
        values[2*j]=(!horizontal&&x>z?v.z:v.x)/sx;
        values[2*j+1]=(horizontal?v.z:v.y)/sy;
      }
    }
    if(angular){
      const a=values[2*i],b=values[2*i+2],c=values[2*i+4];
      if(Math.max(a,b,c)-Math.min(a,b,c)>.5)
        for(let j=i;j<i+3;j++)if(values[2*j]<.5)values[2*j]+=1;
      // A shared pole has no unique longitude. Give each cap triangle
      // its own local longitude rather than smearing a stripe across it.
      if(p.pattern==='segments')for(let j=0;j<3;j++){
        if(Math.abs(values[2*(i+j)+1]-.5)>.49999)
          values[2*(i+j)]=.5*(values[2*(i+(j+1)%3)]+values[2*(i+(j+2)%3)]);
      }
    }
  }
  // Keep per-stone pigments; their range is normalized against the swatch
  // in prepare(). A standard UV bake on its own would erase the mortar.
  if(!raw.userData.courseCount)g.deleteAttribute('color');
  g.setAttribute('uv',new THREE.BufferAttribute(values,2));
  return g;
}

function uniformColor(g){
  const a=g.attributes.color;
  if(!a)return new THREE.Color(1,1,1);
  if(a.itemSize!==3)return null;
  const c=new THREE.Color().fromBufferAttribute(a,0);
  for(let i=1;i<a.count;i++)if(a.getX(i)!==c.r||a.getY(i)!==c.g||a.getZ(i)!==c.b)return null;
  return c;
}

function texture(bytes,width,height,display,pattern){
  const tex=new THREE.DataTexture(bytes,width,height);
  if(display)tex.colorSpace=THREE.SRGBColorSpace;
  tex.name=pattern+(display?' / color':' / metallic-roughness');
  tex.magFilter=THREE.LinearFilter;tex.minFilter=THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps=true;
  tex.wrapS=THREE.RepeatWrapping;
  tex.wrapT=['segments','rubber','foil'].includes(pattern)?THREE.ClampToEdgeWrapping:THREE.RepeatWrapping;
  tex.needsUpdate=true;
  return tex;
}

export function createMaterialBake(renderer,selected=false){
  const geometries=new Map(),materials=new Map(),pigments=new WeakMap(),swatches=new Map();
  const camera=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  const uniforms={pig:{value:new THREE.Color()},span:{value:new THREE.Vector2()},
    uMineral:{value:pigmentLattice()},uPattern:{value:null},uSurface:{value:null},uStyle:{value:null},uTint:{value:null},uPivot:{value:null}};
  const quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
    vertexShader:'varying vec2 pt;void main(){pt=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader,uniforms,depthTest:false,depthWrite:false
  }));
  const target=new THREE.WebGLRenderTarget(4,4,{depthBuffer:false});
  const scene=new THREE.Scene();scene.add(quad);
  let pixels=0;
  const textileData={uStyle:{value:[-1,0]},uPattern:{value:new THREE.Vector4(1,0,0,0)},
    uSurface:{value:new THREE.Vector4()},uTint:{value:new THREE.Color()},uPivot:{value:new THREE.Vector3()}};
  function swatch(pattern,pigment) {
    const {p,data}=pattern;
    const key=JSON.stringify([pigment.toArray(),p]);
    if(swatches.has(key))return swatches.get(key);
    const angular=['segments','rubber'].includes(p.pattern);
    const max=selected?512:pixels>1700000?64:pixels>950000?128:256;
    const size=p.pattern==='fabric'?512:angular?Math.max(256,max):p.pattern==='metal'?Math.min(max,128):max;
    const w=size,h=p.pattern==='rubber'?4:p.pattern==='segments'?size/2:size;
    if(pixels+w*h>3600000)return null;
    pixels+=w*h;
    uniforms.pig.value.copy(pigment);
    uniforms.span.value.set(...sizeOf(p));
    for(const k of ['uPattern','uSurface','uStyle','uTint','uPivot'])uniforms[k].value=data[k].value;
    const previous=renderer.getRenderTarget();
    const bytes=new Uint8Array(w*h*4),mr=new Uint8Array(bytes.length);
    try{
      target.setSize(w,h);renderer.setRenderTarget(target);renderer.render(scene,camera);
      renderer.readRenderTargetPixels(target,0,0,w,h,bytes);
    }finally{renderer.setRenderTarget(previous);}
    const metal=Math.round(255*p.metalness);
    for(let i=0;i<bytes.length;i+=4){
      mr[i]=255;
      mr[i+1]=Math.min(255,Math.max(11,Math.round(bytes[i+3]+255*(p.roughness-.5))));
      mr[i+2]=metal;mr[i+3]=255;bytes[i+3]=255;
    }
    const result=[texture(bytes,w,h,true,p.pattern),texture(mr,w,h,false,p.pattern)];
    swatches.set(key,result);
    return result;
  }
  function prepare(copy,source,world){
    const raw=copy.geometry,material=copy.material;
    if(!material?.isMeshStandardMaterial||material.map||source.userData.helper)return;
    if(!pigments.has(raw))pigments.set(raw,uniformColor(raw));
    const pigment=pigments.get(raw);
    const pattern=getSurfacePattern(source.material)||(hasWeave(source.material)&&raw.attributes.uv?
      {p:{pattern:'fabric',size:.25,roughness:material.roughness,metalness:material.metalness},data:textileData}:null);
    const scale=new THREE.Vector3().setFromMatrixScale(world);
    const base=material.color.clone();
    if(pigment)base.multiply(pigment);
    let peak=0;
    if(!pigment&&pattern&&raw.userData.courseCount){
      for(const value of raw.attributes.color.array)peak=Math.max(peak,value);
    }
    const maps=pattern&&(pigment||peak)?swatch(pattern,base.clone().multiplyScalar(peak||1)):null;
    const geoKey=raw.uuid+(maps?':'+scale.toArray().map(v=>v.toFixed(5)).join('/'):'');
    let g=geometries.get(geoKey);
    if(!g){
      g=maps&&pattern.p.pattern!=='fabric'?patternUV(raw,pattern,scale):raw.clone();
      if(pigment)g.deleteAttribute('color');
      if(peak&&maps){
        const colors=g.attributes.color.array;
        for(let i=0;i<colors.length;i++)colors[i]/=peak;
      }
      if(!g.index&&g.attributes.position.count>=60)g=mergeVertices(g,1e-6);
      geometries.set(geoKey,g);
    }
    copy.geometry=g;
    const matKey=source.material.uuid+':'+base.toArray().join('/')+(maps?':map':'');
    let m=materials.get(matKey);
    if(!m){
      m=material.clone();m.vertexColors=!pigment;
      if(maps){
        m.color.set(0xffffff);m.map=maps[0];m.roughnessMap=m.metalnessMap=maps[1];
        m.roughness=m.metalness=1;
      }else m.color.copy(base);
      materials.set(matKey,m);
    }
    copy.material=m;
  }
  return {prepare,dispose(){
    target.dispose();quad.geometry.dispose();quad.material.dispose();
    for(const textures of swatches.values())for(const tex of textures)tex.dispose();
    for(const m of materials.values())m.dispose();
    for(const g of geometries.values())g.dispose();
  }};
}
