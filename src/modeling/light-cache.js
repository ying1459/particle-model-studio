import * as THREE from 'three';
import { unzlibSync } from 'three/addons/libs/fflate.module.js';

// Bounded decompression. R,G,B are scene-linear radiance; A is the ray
// length in metres, including the "no hit" sentinel. Never upload NaNs.
export function unpackRadiance(encoded,width,height){
  const n=width*height;
  if(!Number.isInteger(n)||n<1||n>3840*2160)throw Error('光照采样数无效。');
  const input=atob(encoded),compressed=new Uint8Array(input.length);
  for(let i=0;i<input.length;i++)compressed[i]=input.charCodeAt(i);
  const planes=unzlibSync(compressed,{out:new Uint8Array(n*8+1)});
  if(planes.length!==8*n)throw Error('原光照层长度与镜头分辨率不符。');
  let lo=1,hi=0;
  for(let from=0;from<planes.length;from+=5552){
    const end=Math.min(planes.length,from+5552);
    for(let i=from;i<end;i++){lo+=planes[i];hi+=lo;}
    lo%=65521;hi%=65521;
  }
  if(new DataView(compressed.buffer).getUint32(compressed.length-4)!==hi*65536+lo)
    throw Error('光照缓存校验不符，请重新烘焙。');
  const data=new Uint16Array(n*4);
  for(let c=0;c<4;c++)for(let i=0,base=2*c*n;i<n;i++){
    const v=planes[i+base]+(planes[i+base+n]<<8);
    if(v>0x7bff)throw Error('原光照采样中含无效数值。');
    data[i*4+c]=v;
  }
  return data;
}
function atlas(encoded,w,h){
  const texture=new THREE.DataTexture(unpackRadiance(encoded,w,h),w,h,THREE.RGBAFormat,THREE.HalfFloatType);
  texture.minFilter=texture.magFilter=THREE.LinearFilter;
  texture.needsUpdate=true;
  return texture;
}

const vertex=`
varying vec2 v;
void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}`;

const ray=`
varying vec2 v;
uniform sampler2D uScene,uDepth;
uniform mat4 uInvLens;
float distanceAt(vec2 uv){
  float d=texture2D(uDepth,uv).r;
  if(d>.9999995)return 65504.;
  vec4 p=uInvLens*vec4(uv*2.-1.,2.*d-1.,1.);
  return length(p.xyz)/max(1.e-7,p.w);
}`;

const capture=ray+`
void main(){gl_FragColor=vec4(texture2D(uScene,v).rgb,distanceAt(v));}`;

// Compare real first hits, not a cursor-shaped mask. A newly revealed wall
// between the two known depths has no baked lighting: shade it natively.
// The lighting ratio is applied to the CURRENT raster signal, retaining
// changing shadows, reflections, animated media cards and erosion highlights.
const transfer=ray+`
uniform sampler2D uLit,uRear,uHome,uEmpty;
uniform float uMix;
float matched(float a,float b){
  return 1.-smoothstep(.00007,.00031,abs(a-b)/max(.002,b));
}
vec3 shade(vec3 live,vec4 ref,sampler2D field){
  vec4 probe=texture2D(field,v);
  ivec2 dims=textureSize(field,0);
  float rayZ=texelFetch(field,clamp(ivec2(v*vec2(dims)),ivec2(0),dims-1),0).a;
  float rel=abs(rayZ-ref.w)/max(.01,ref.w);
  // A transmissive surface can be skipped by Cycles' Z pass. The raster
  // reference disambiguates such pixels and antialiased depth boundaries.
  float support=1.-smoothstep(.002,.06,rel);
  vec3 transmittance=clamp((probe.rgb+.022)/(ref.rgb+.022),vec3(.14),vec3(3.5));
  vec3 change=live-ref.rgb;
  // Removing light attenuates the existing radiance rather than
  // subtracting a moving cloud's raster colour from a dark ray in the cache.
  vec3 lost=clamp(-change/(ref.rgb+.045),vec3(0.),vec3(1.));
  return probe.rgb*(1.-.49*lost)+max(change,vec3(0.))*mix(vec3(.29),transmittance,support);
}
void main(){
  vec4 home=texture2D(uHome,v);
  vec4 rear=texture2D(uEmpty,v);
  vec3 raw=texture2D(uScene,v).rgb;
  float hit=distanceAt(v);
  float atSurface=matched(hit,home.a);
  float atRear=matched(hit,rear.a)*(1.-atSurface);
  vec3 value=raw*(1.-atSurface-atRear);
  if(atSurface>.0001)value+=shade(raw,home,uLit)*atSurface;
  if(atRear>.0001)value+=shade(raw,rear,uRear)*atRear;
  gl_FragColor=vec4(mix(raw,value,uMix),1.);
}`;
const resolve=`
uniform sampler2D uResult;
varying vec2 v;
void main(){gl_FragColor=texture2D(uResult,v);}`;

const target=(type=THREE.FloatType)=>new THREE.WebGLRenderTarget(1,1,{
  type,depthBuffer:false,minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter
});
export function createLightCache(cache){
  const {width,height}=cache;
  const lit=atlas(cache.surface,width,height),rear=atlas(cache.behind,width,height);
  const curve=new THREE.DataTexture(Float32Array.from(cache.transfer,n=>n/65535),1024,1,THREE.RedFormat,THREE.FloatType);
  curve.needsUpdate=true;
  const home=target(),empty=target(),tmp=target(THREE.HalfFloatType);
  const ortho=new THREE.OrthographicCamera(-1,1,1,-1,0,1),pass=new THREE.Scene();
  const uniforms={uScene:{value:null},uDepth:{value:null},uInvLens:{value:new THREE.Matrix4()},
    uLit:{value:lit},uRear:{value:rear},uHome:{value:home.texture},uEmpty:{value:empty.texture},
    uResult:{value:tmp.texture},uMix:{value:1}};
  const make=fragmentShader=>new THREE.ShaderMaterial({
    vertexShader:vertex,fragmentShader,uniforms,depthTest:false,depthWrite:false
  });
  const a=make(capture),b=make(transfer),c=make(resolve);
  const quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),a);
  pass.add(quad);
  let key='';
  const tag=t=>t.width+'x'+t.height+'@'+t.samples;
  function input(camera,t){
    uniforms.uScene.value=t.texture;uniforms.uDepth.value=t.depthTexture;
    uniforms.uInvLens.value.copy(camera.projectionMatrixInverse);
  }
  function calibrate(renderer,camera,t,scene,subject){
    const save=subject.visible;
    try{
      input(camera,t);
      for(const layer of [home,empty]){
        subject.visible=layer===home&&save;
        layer.setSize(t.width,t.height);
        renderer.setRenderTarget(t);renderer.render(scene,camera);
        quad.material=a;
        renderer.setRenderTarget(layer);renderer.render(pass,ortho);
      }
      tmp.setSize(t.width,t.height);
      key=tag(t);
    }finally{
      subject.visible=save;
      renderer.setRenderTarget(t);
    }
  }
  function apply(renderer,camera,t){
    const clear=renderer.autoClear;
    try{
      input(camera,t);
      quad.material=b;
      renderer.setRenderTarget(tmp);renderer.render(pass,ortho);
      // Preserve solid depth for the live displaced grains and their veils.
      renderer.autoClear=false;
      quad.material=c;
      renderer.setRenderTarget(t);renderer.render(pass,ortho);
    }finally{renderer.autoClear=clear;}
  }
  // All coordinates are relative to the calibrated sensor. The two depth
  // layers identify which opaque first hits belong to the selected part.
  const rays={front:home.texture,back:empty.texture,radiance:lit};
  return {cache,curve,rays,calibrate,apply,needs:t=>tag(t)!==key,
    weight(gain){uniforms.uMix.value=gain;},
    dispose(){
      for(const item of [a,b,c,quad.geometry,home,empty,tmp,lit,rear,curve])item.dispose();
      pass.clear();
    }};
}
