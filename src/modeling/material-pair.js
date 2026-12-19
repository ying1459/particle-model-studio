import * as T from 'three';

// glTF defines G = roughness, B = metalness. Only a linear, shared
// metallicRoughness map with no other consumer can use the two-channel
// view. Never touch colour, normal, opacity, occlusion or custom maps.
const rough=T.ShaderChunk.roughnessmap_fragment;
const metal=T.ShaderChunk.metalnessmap_fragment;
const supported=rough.includes('texelRoughness.g')&&metal.includes('texelMetalness.b');
const readRough=rough.replace('texelRoughness.g','texelRoughness.r');
const readMetal=metal.replace('texelMetalness.b','texelMetalness.g');
export function combinedSurface(mat){
  const src=mat?.roughnessMap;
  if(!supported||!mat?.isMeshStandardMaterial||!src||src!==mat.metalnessMap||
     src.type!==T.UnsignedByteType||src.format!==T.RGBAFormat||src.colorSpace!==T.NoColorSpace||
     src.internalFormat||src.isRenderTargetTexture||src.isDataTexture||src.isVideoTexture||src.isCanvasTexture||
     src.isCompressedTexture||src.flipY||src.premultiplyAlpha||!src.generateMipmaps||src.mipmaps.length||
     src.mapping!==T.UVMapping||!Number.isInteger(src.channel)||src.channel<0||src.channel>3||src.onUpdate||!src.image)return;
  const {width,height}=src.image;
  if(!(width*height>=1024*1024)||!Number.isInteger(width)||!Number.isInteger(height))return;
  for(const k of Object.keys(mat))if(k!=='roughnessMap'&&k!=='metalnessMap'&&mat[k]?.source===src.source)return;
  return src;
}

export function pairStorage(width,height){
  let size=0,levels=0;
  for(;;){
    size+=width*height*2;
    levels++;
    if(width===1&&height===1)return {size,levels};
    width=Math.max(1,width>>1);height=Math.max(1,height>>1);
  }
}

// Copy the actual native mip chain, not a new approximation of it. Sampling
// RGBA8.g/b as RG8.r/g is lossless, including small levels on NPOT textures.
// The transient upload is released before moving on to the next material.
function pairWriter(renderer){
  const gl=renderer.getContext(),scene=new T.Scene(),eye=new T.OrthographicCamera();
  const material=new T.ShaderMaterial({
    depthWrite:false,depthTest:false,toneMapped:false,blending:T.NoBlending,
    uniforms:{src:{value:null},level:{value:0}},
    vertexShader:'void main(){gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:`
      uniform highp sampler2D src;
      uniform int level;
      void main(){
        vec2 pair=texelFetch(src,ivec2(gl_FragCoord.xy),level).gb;
        gl_FragColor=vec4(pair,0.,1.);
      }`
  });
  const plane=new T.Mesh(new T.PlaneGeometry(2,2),material);
  plane.frustumCulled=false;scene.add(plane);
  function write(source){
    const {image,wrapS,wrapT,magFilter,minFilter,anisotropy}=source;
    const {width:w,height:h}=image;
    if(Math.max(w,h)>renderer.capabilities.maxTextureSize||gl.isContextLost())return;
    const {size,levels}=pairStorage(w,h);
    const target=new T.WebGLRenderTarget(w,h,{depthBuffer:false,format:T.RGFormat,type:T.UnsignedByteType,
      wrapS,wrapT,magFilter,minFilter,anisotropy,generateMipmaps:false});
    const map=target.texture;
    map.channel=source.channel;
    map.matrixAutoUpdate=false;
    map.mipmaps=Array.from({length:levels},(_,k)=>({width:Math.max(1,w>>k),height:Math.max(1,h>>k)}));
    const upload=new T.Texture(image,T.UVMapping,wrapS,wrapT,magFilter,minFilter,T.RGBAFormat,T.UnsignedByteType,anisotropy);
    upload.flipY=false;upload.unpackAlignment=source.unpackAlignment;upload.needsUpdate=true;
    const prior=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),level=renderer.getActiveMipmapLevel();
    const dither=gl.isEnabled(gl.DITHER),auto=renderer.shadowMap.autoUpdate,need=renderer.shadowMap.needsUpdate;
    let ok=false;
    try{
      gl.disable(gl.DITHER);
      renderer.shadowMap.autoUpdate=renderer.shadowMap.needsUpdate=false;
      material.uniforms.src.value=upload;
      for(let i=0;i<levels;i++){
        target.viewport.set(0,0,map.mipmaps[i].width,map.mipmaps[i].height);
        renderer.setRenderTarget(target,0,i);
        if(gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)return;
        material.uniforms.level.value=i;
        material.uniformsNeedUpdate=true;
        renderer.render(scene,eye);
      }
      ok=!gl.isContextLost();
      if(ok)return {target,size};
    }finally{
      material.uniforms.src.value=null;
      renderer.setRenderTarget(prior,face,level);
      renderer.shadowMap.autoUpdate=auto;renderer.shadowMap.needsUpdate=need;
      if(dither)gl.enable(gl.DITHER);
      upload.dispose();
      if(!ok)target.dispose();
    }
  }
  return {write,dispose(){plane.geometry.dispose();material.dispose();}};
}

// Install aliases only for a synchronous camera draw. Picking, GLB export,
// saving the project and other viewports continue to see the source texture.
export function materialPairs(renderer){
  let writer,invalid=true;
  const records=new Map(),bindings=new Map();
  function restore(){
    for(const [mat,b] of bindings){
      mat.roughnessMap=mat.metalnessMap=b.source;
      mat.customProgramCacheKey=b.key;mat.onBeforeCompile=b.compile;
    }
  }
  function clear(){
    for(const {target} of records.values())target?.dispose();
    for(const m of bindings.keys())m.needsUpdate=true;
    records.clear();bindings.clear();invalid=true;
  }
  function collect(parts){
    const next=new Map(),used=new Set(),owners=new Map(),seen=new Set();
    for(const part of parts.values()){
      if(!part.asset?.gltf)continue;
      part.group.traverse(node=>{
        if(!node.isMesh)return;
        for(const mat of [].concat(node.material||[])){
          if(!mat||seen.has(mat))continue;
          seen.add(mat);
          const pair=node.userData.studioAsset&&combinedSurface(mat);
          if(pair)next.set(mat,pair);
          // A second material can read the same image as e.g. occlusion.
          // Don't allocate an alias if the RGBA upload is still required.
          for(const texture of Object.values(mat)){
            if(!texture?.isTexture)continue;
            const key=texture.source,prior=owners.get(key);
            owners.set(key,texture===pair&&(!owners.has(key)||prior===pair)?pair:null);
          }
        }
      });
    }
    for(const [mat,texture] of next){
      if(owners.get(texture.source)===texture)used.add(texture);
      else next.delete(mat);
    }
    for(const [tex,entry] of records)if(!used.has(tex)||entry.version!==tex.version){
      entry.target?.dispose();records.delete(tex);
    }
    for(const [mat,b] of bindings)if(next.get(mat)!==b.source||!records.has(b.source)||
       b.compile!==mat.onBeforeCompile||b.key!==mat.customProgramCacheKey){
      bindings.delete(mat);mat.needsUpdate=true;
    }
    for(const [mat,source] of next){
      if(bindings.has(mat))continue;
      if(!records.has(source)){
        writer??=pairWriter(renderer);
        records.set(source,{version:source.version,...writer.write(source)});
      }
      const entry=records.get(source);
      if(!entry.target)continue;
      const compile=mat.onBeforeCompile,key=mat.customProgramCacheKey;
      bindings.set(mat,{source,compile,key,map:entry.target.texture,
        aliasKey(){return (key===T.Material.prototype.customProgramCacheKey?compile.toString():key.call(this))+'|linear-gb';},
        alias(shader,context){
          compile.call(this,shader,context);
          shader.fragmentShader=shader.fragmentShader
            .replace('#include <roughnessmap_fragment>',readRough)
            .replace('#include <metalnessmap_fragment>',readMetal);
        }});
      mat.needsUpdate=true;
    }
    invalid=false;
  }
  function begin(parts,steady){
    if(!steady||invalid)collect(parts);
    for(const [mat,b] of bindings){
      if(b.source.matrixAutoUpdate)b.source.updateMatrix();
      b.map.matrix.copy(b.source.matrix);
      mat.roughnessMap=mat.metalnessMap=b.map;
      mat.customProgramCacheKey=b.aliasKey;mat.onBeforeCompile=b.alias;
    }
  }
  renderer.domElement.addEventListener('webglcontextrestored',clear);
  return {begin,restore,stats(){
    let bytes=0,maps=0;
    for(const r of records.values())if(r.target){maps++;bytes+=r.size;}
    return {maps,bytes};
  },dispose(){
    renderer.domElement.removeEventListener('webglcontextrestored',clear);
    clear();writer?.dispose();
  }};
}
