import * as THREE from 'three';
import { pigmentLattice } from './pigment-lattice.js';
import { climateEnabled,createExposureCapture } from './surface-climate.js';
import { createCloudShadow } from './cloud-shadow.js';
import { createSunGrid } from './sun-grid.js';
import { barrierSize,createBarrierCapture } from './bounce-volume.js';
import { atmosphereNoise } from './day-atmosphere.js';

// A camera-independent hemispherical visibility field and two reflective
// sun maps. Each sky direction gets the *actual* static geometry, including
// branches, holes, instancing and cutout foliage. One reusable viewport atlas;
// never serialized in the project and never a screenshot of the final shot.
export const skyDirections=24;
const across=6,down=7;
const V=THREE.Vector3;
const rad=Math.PI/180;
export function sunDirection(m){
  const tilt=m.sunTilt*rad,azimuth=m.lightAngle*rad;
  return new V(Math.cos(tilt)*Math.sin(azimuth),Math.sin(tilt),Math.cos(tilt)*Math.cos(azimuth));
}
export function sunVisibility(altitude){
  return THREE.MathUtils.smoothstep(altitude,-.27,.27);
}
export function solarColor(kelvin){
  // Approximate three spectral bands relative to a daylight white point.
  const values=[610,550,460].map(lambda=>Math.expm1(14387768/(lambda*6500))/Math.expm1(14387768/(lambda*kelvin)));
  return new THREE.Color().fromArray(values).multiplyScalar(1/Math.max(...values));
}
export function skyBasis(index,count){
  const a=2.39996322972865*index+.413,up=(index+.5)/count,r=Math.sqrt(1-up*up);
  return new V(Math.sin(a)*r,up,Math.cos(a)*r);
}

const vertexShader=`
varying vec3 vAlbedo;
varying vec2 vTexcoord;
varying vec3 vFace;
uniform vec3 probeTint;
uniform mat3 probeUV;
void main(){
  vTexcoord=(probeUV*vec3(uv,1.)).xy;
  vAlbedo=probeTint*color.rgb;
  #ifdef USE_INSTANCING_COLOR
    vAlbedo*=instanceColor.rgb;
  #endif
  #include <beginnormal_vertex>
  #include <defaultnormal_vertex>
  vFace=normalize(transformedNormal*mat3(viewMatrix));
  #include <begin_vertex>
  #include <project_vertex>
}`;
const fragmentShader=`
uniform float probeCutout;
uniform sampler2D probeMap;
varying vec3 vAlbedo;
varying vec2 vTexcoord;
varying vec3 vFace;
void main(){
  vec3 a=vAlbedo;
  if(probeCutout>=0.){
    vec4 p=texture2D(probeMap,vTexcoord);
    if(p.a<probeCutout)discard;
    a*=p.rgb;
  }
  // Octahedral normal in two four-bit channels; enough for a low-frequency
  // diffuse gather. Reflectance is square-root encoded in the remaining RGB.
  vec3 n=normalize(vFace)*(gl_FrontFacing?1.:-1.);
  n/=max(.00001,dot(abs(n),vec3(1.)));
  vec2 o=n.z<0.?(1.-abs(n.yx))*sign(n.xy+1.e-8):n.xy;
  vec2 q=floor(clamp(o*.5+.5,0.,1.)*15.+.5);
  gl_FragColor=vec4(sqrt(max(a,vec3(0.))),dot(q,vec2(1.,16.))/255.);
}`;

export function createDayField(renderer){
  const matrix=()=>new THREE.Matrix3();
  const camera=new THREE.OrthographicCamera(-1,1,1,-1,.1,4);
  const basis=Array.from({length:skyDirections},matrix),sunBasis=matrix();
  const center=new V(),up=new V(0,1,0),alt=new V(0,0,-1);
  const capture=new THREE.Scene();
  const U={
    uMineral:{value:pigmentLattice()},uSkyNoise:{value:null},uSkyAxes:{value:basis},uSunAxes:{value:sunBasis},uSkyOrigin:{value:center},
    uSkyField:{value:new THREE.Vector4()},uReflectiveSun:{value:new THREE.Vector4()},
    uDayDepth:{value:null},uDayAlbedo:{value:null},uBarrier:{value:new THREE.Vector3()},uBounceGrid:{value:new THREE.Vector4()},uDaySun:{value:new THREE.Color()},
    uFilmPhase:{value:0},uClimate:{value:new THREE.Vector4()},uBedLevel:{value:-10000},
    uCloudSlide:{value:new THREE.Vector2()},uDayWeather:{value:null},uWeatherBanks:{value:new THREE.Vector4()},
    uSkyBend:{value:0},uDayControls:{value:new THREE.Vector4()}
  };
  const weather=createCloudShadow(renderer,U);
  let atlas,stamp,sunKey,builds=0,updates=0,draws=0;
  let exposure,exposed=false,rainMaps=0,blockers,packed=false,blockerBuilds=0;
  const tileSize=Math.min(704,Math.floor(renderer.capabilities.maxTextureSize/down));
  const indirect=createSunGrid(renderer,U,tileSize);
  const needsBlockers=m=>m.bouncedSun>0&&m.bounceOcclusion>0&&barrierSize(tileSize)>0;
  const palette=new Map(),active=new Set();
  function trimPalette(){
    for(const [source,mat] of palette)if(!active.has(source)){
      mat.dispose();palette.delete(source);
    }
  }
  function allocate(){
    U.uSkyNoise.value=atmosphereNoise();
    const w=tileSize*across,h=tileSize*down;
    atlas=new THREE.WebGLRenderTarget(w,h,{
      minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,generateMipmaps:false,
      depthBuffer:true,depthTexture:new THREE.DepthTexture(w,h,THREE.UnsignedIntType)
    });
    atlas.texture.name='Daylight reflectance and octahedral normal';
    U.uDayAlbedo.value=atlas.texture;U.uDayDepth.value=atlas.depthTexture;
  }
  const identity=new THREE.Matrix3();
  function materialFor(m){
    active.add(m);
    if(m.map?.matrixAutoUpdate)m.map.updateMatrix();
    if(palette.has(m)){
      const mat=palette.get(m);
      mat.uniforms.probeUV.value.copy(m.map?.matrix||identity);
      mat.uniforms.probeMap.value=m.map||null;
      mat.uniforms.probeCutout.value=m.map?m.alphaTest||0:-1;
      if(m.color)mat.uniforms.probeTint.value=m.color;
      return mat;
    }
    const item=new THREE.ShaderMaterial({side:THREE.DoubleSide,vertexColors:true,
      uniforms:{probeUV:{value:matrix().copy(m.map?.matrix||identity)},probeTint:{value:m.color||new THREE.Color(1,1,1)},
        probeMap:{value:m.map||null},probeCutout:{value:m.map?m.alphaTest||0:-1}},
      vertexShader,fragmentShader,blending:THREE.NoBlending,toneMapped:false});
    item.visible=m.visible!==false&&!(m.transmission>.51||m.transparent&&m.opacity<.48);
    palette.set(m,item);
    return item;
  }
  function view(d,r,x,y,span,matrix){
    camera.position.copy(center).addScaledVector(d,r*1.8);
    camera.up.copy(Math.abs(d.y)>.998?alt:up);
    camera.lookAt(center);
    camera.left=-r;camera.right=r;camera.top=r;camera.bottom=-r;
    camera.near=.1*r;camera.far=3.5*r;
    camera.updateProjectionMatrix();camera.updateMatrixWorld(true);
    matrix.setFromMatrix4(camera.matrixWorld);
    renderer.setViewport(x*tileSize,y*tileSize,span*tileSize,span*tileSize);
    renderer.setScissor(x*tileSize,y*tileSize,span*tileSize,span*tileSize);
    renderer.clear(true,true,false);
    renderer.render(capture,camera);
    draws++;
  }
  function renderMaps(staticParts,m,near,far,dir,rebuild){
    const original=renderer.getRenderTarget(),viewport=renderer.getViewport(new THREE.Vector4());
    const scissor=renderer.getScissor(new THREE.Vector4()),enabled=renderer.getScissorTest();
    const clear=renderer.getClearColor(new THREE.Color()),alpha=renderer.getClearAlpha();
    const auto=renderer.autoClear,shadows=renderer.shadowMap.enabled;
    const materials=new Map(),hidden=[];
    active.clear();
    try{
      renderer.shadowMap.enabled=false;renderer.autoClear=false;
      renderer.setRenderTarget(atlas);renderer.setScissorTest(true);renderer.setClearColor(0,0);
      // A temporary non-owning view: do not reparent live transforms, call
      // clone() on user data, or disturb the editor hierarchy / gizmos.
      capture.children.push(...staticParts);
      for(const group of staticParts)group.traverseVisible(node=>{
        if(!node.isMesh||node.isSkinnedMesh||node.userData.helper||node.userData.mediumCard||
           ['blade','meadow','bloom','reed'].includes(node.userData.coverKind)){
          if(node.isMesh||node.isSprite||node.isLine||node.isPoints){hidden.push(node);node.visible=false;}
          return;
        }
        const src=node.material;
        if(!src||src.transparent&&src.opacity<.48){
          hidden.push(node);node.visible=false;return;
        }
        materials.set(node,src);
        node.material=Array.isArray(src)?src.map(materialFor):materialFor(src);
      });
      if(rebuild){
        for(let i=0;i<m.skySamples;i++)view(skyBasis(i,m.skySamples),near,i%across,Math.floor(i/across),1,basis[i]);
        builds++;exposed=false;packed=false;
      }
      if(needsBlockers(m)&&!packed){
        blockers??=createBarrierCapture(tileSize,U.uSkyAxes);
        blockers.capture(renderer,atlas,m.skySamples);
        blockerBuilds++;packed=true;
      }
      // MAX blend in the sky colour area only. Neither the depth taps nor
      // the bottom rows of the reflective sun maps are touched.
      if(climateEnabled(m)&&!exposed){
        exposure??=createExposureCapture();
        exposure.capture(renderer,materials,center,near,tileSize);
        rainMaps++;exposed=true;
      }
      view(dir,near,0,4,3,sunBasis);
      view(dir,far,3,4,3,sunBasis);updates++;
    }finally{
      for(const [mesh,material] of materials)mesh.material=material;
      for(const mesh of hidden)mesh.visible=true;
      capture.children.length=0;
      renderer.setRenderTarget(original);renderer.setViewport(viewport);renderer.setScissor(scissor);
      renderer.setScissorTest(enabled);renderer.setClearColor(clear,alpha);
      renderer.shadowMap.enabled=shadows;renderer.autoClear=auto;
      // Keep only the live capture variants: moving the sun is not a
      // reason to destroy and link the same depth shaders on every frame.
      trimPalette();active.clear();
    }
  }
  function reset(){
    active.clear();trimPalette();
    weather.dispose();indirect.dispose();
    exposure?.dispose();exposure=null;exposed=false;
    blockers?.dispose();blockers=null;packed=false;
    U.uBarrier.value.set(0,0,0);
    atlas?.dispose();atlas=stamp=sunKey=null;
    U.uSkyNoise.value?.dispose();U.uSkyNoise.value=null;
    U.uDayAlbedo.value=U.uDayDepth.value=null;U.uSkyField.value.set(0,0,0,0);
  }
  function update(m,parts,key,enabled,defer=false,live=false){
    if(!enabled||!m.daylight){
      U.uSkyField.value.w=0;
      if(!m.daylight&&atlas)reset();
      return;
    }
    if(!atlas)allocate();
    if(defer&&!stamp){U.uSkyField.value.w=0;return;}
    const near=m.skySpan*.5,far=Math.max(near,m.farSpan*.5);
    const dir=key.position.clone().sub(key.target.position).normalize();
    const sun=dir.toArray().map(v=>v.toFixed(6)).join(',');
    const origin=m.probe||[0,0,0];
    const steady=m.objects.filter(o=>o.visible&&!o.motion&&!o.sim&&!o.buoy&&!o.surface&&!o.touch?.enabled&&
      !['walker','sailboat','skiff','lamp'].includes(o.type)&&
      !(o.type==='asset'&&parts.get(o.id)?.asset?.clips[o.clip]));
    const roots=steady.map(o=>parts.get(o.id).group);
    const signature=JSON.stringify([m.skySamples,near,far,origin,steady.map((o,i)=>[roots[i].uuid,o.position,o.rotation,o.scale,o.terrain?.layers])]);
    if((stamp!==signature||sunKey!==sun||climateEnabled(m)&&!exposed||needsBlockers(m)&&!packed)&&!defer){
      center.fromArray(origin);
      renderMaps(roots,m,near,far,dir,stamp!==signature);
      stamp=signature;sunKey=sun;
    }
    U.uDaySun.value.copy(key.color).multiplyScalar(key.intensity);
    U.uSkyField.value.set(1/near,1/far,1/tileSize,m.skySamples);
    U.uReflectiveSun.value.set(m.skyVisibility,m.bouncedSun,m.bounceLength,m.leafLight);
    U.uBarrier.value.set(packed?m.bounceOcclusion:0,packed?blockers.n:0,3*tileSize);
    indirect.update(atlas,m,updates,defer,live);
    U.uSkyBend.value=m.skyBend??.84;
    if(exposed)U.uClimate.value.set(m.groundDamp,m.dampRise,m.rainWear,m.lichen);
    else U.uClimate.value.set(0,1,0,0);
    U.uDayControls.value.set(m.airLight,m.airForward,m.turbidity,m.skyRadiance);
  }
  function queue(m,layers){
    if(needsBlockers(m)){
      blockers??=createBarrierCapture(tileSize,U.uSkyAxes);
      blockers.queue(renderer);
    }
    if(m.bounceCache&&m.bouncedSun>0)indirect.queue();
    if(m.cloudCast>0&&m.clouds>.015&&['weather','atmosphere'].includes(layers.sky)||
      m.mistCast>0&&m.volumes?.some(v=>v.enabled&&v.density>0))weather.queue();
  }
  return {uniforms:U,queue,update,weather(m,world,time,ambient,live,lens,stage){
      U.uBedLevel.value=world.surface==='none'?-10000:world.level;
      weather.update(m,world,time,ambient,live,lens,stage);
    },dispose:reset,
    stats:()=>({active:U.uSkyField.value.w>0,builds,updates,draws,rainMaps,directions:U.uSkyField.value.w,
      grid:indirect.stats(),blockerBuilds,blockerCells:packed?blockers.n:0,weather:weather.stats(),resolution:atlas?[atlas.width,atlas.height]:null})};
}
