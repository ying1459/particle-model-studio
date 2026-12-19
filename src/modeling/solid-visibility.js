import * as T from 'three';
import {waterProof} from './water-proof.js';
import {coverWindow,shadowWindow} from './cover-window.js';
import {getSurfacePattern} from './material-patterns.js';

// Shade a mountain/forest pixel only after its nearer opaque occluders
// have populated depth. Use the same view, MSAA samples, wind deformation,
// alpha cutouts, and draw ranges. Never share depth across frames or cameras.
export function solidVisibility(scene){
  const marker=new T.Mesh(new T.BufferGeometry(),new T.MeshBasicMaterial({colorWrite:false,depthWrite:false}));
  marker.geometry.setAttribute('position',new T.Float32BufferAttribute([],3));
  marker.frustumCulled=false;marker.visible=false;
  marker.renderOrder=-1000000;
  const early=new T.Group();early.renderOrder=-1000000;early.add(marker);scene.add(early);
  const sun=new T.Mesh(marker.geometry.clone(),marker.material);
  sun.frustumCulled=sun.visible=false;
  early.add(sun);
  const shadows=shadowWindow(sun);
  const pool=new Map(),cutouts=new WeakMap(),cover=coverWindow(marker);
  const readOnly=new Set(),other=new Set(),water=waterProof(),mirror=mirrorVisibility(scene,submit,restoreDepth);
  let passTarget=null,passView=null,submitted=0,before,motion=0;
  function visibilityMaterial(object,material){
    if(object.userData.orderedCover)return;
    if(!material?.isMeshStandardMaterial||material.depthWrite===false||material.depthTest===false||
      material.depthFunc!==T.LessEqualDepth||material.transparent||material.transmission||material.alphaHash||
      material.clippingPlanes?.length||material.wireframe||material.polygonOffset||material.displacementMap||
      material.alphaToCoverage||material.alphaMap||material.stencilWrite||
      (material.vertexColors&&object.geometry?.attributes.color?.itemSize===4)||
      !object.isMesh||material.opacity<1)return;
    const asset=object.userData.studioAsset;
    if(!asset&&object.morphTargetInfluences?.length)return;
    const cover=object.userData.groundCover;
    const actor=object.isSkinnedMesh&&object.userData.studioBody;
    if(!cover&&!object.userData.landMaterial&&!getSurfacePattern(material)&&!actor&&!asset)return;
    const source=(cover||actor||asset)&&object.customDepthMaterial;
    if(!source&&material.alphaTest>0)return;
    let depth=source?cutouts.get(material):pool.get(material.side);
    if(!depth){
      depth=new T.MeshDepthMaterial({colorWrite:false,side:material.side,depthPacking:T.RGBADepthPacking,
        // Bias away from the camera, not toward it. The exact colour pass
        // subsequently writes unbiased depth for optics and picking.
        polygonOffset:true,polygonOffsetFactor:0,polygonOffsetUnits:1});
      if(source){
        depth.onBeforeCompile=source.onBeforeCompile;
        depth.customProgramCacheKey=source.customProgramCacheKey;
        depth.map=material.map;depth.alphaTest=material.alphaTest;
        cutouts.set(material,depth);
        material.addEventListener('dispose',()=>depth.dispose());
      }else pool.set(material.side,depth);
    }
    return depth;
  }
  marker.onBeforeRender=(renderer,world,camera)=>{
    if(world!==scene||camera!==passView||renderer.getRenderTarget()!==passTarget||world.overrideMaterial||readOnly.size)return;
    before?.reset(renderer);
    const list=renderer.renderLists.get(scene,0);
    if(list.transmissive.length)return;
    const land=before?.land?.slice()||[];
    for(const {object,material} of list.opaque)if(object.userData.landMaterial&&visibilityMaterial(object,material))land.push(object);
    cover.begin(camera,land,passTarget,before?.hidden,motion);
    submitted+=submit(renderer,camera,list,cover,true);
  };
  // A stencil/scissor limits fragments, not draw calls. Test ordinary
  // rigid props against the actual work window, not the complete camera.
  // Keep the original projection and the frame's sorted render list.
  const clipped=new Map(),frustum=new T.Frustum(),crop=new T.Matrix4(),local=new T.Matrix4();
  let skipped=0;
  function outside(o){
    if(!o.frustumCulled||!o.isMesh||o.isSkinnedMesh||o.isBatchedMesh||o.morphTargetInfluences?.length||
       o.userData.studioAsset||o.userData.studioBody||o.userData.groundCover||Array.isArray(o.material)||
       !o.material?.isMeshStandardMaterial||o.material.displacementMap)return false;
    const sphere=o.isInstancedMesh?o.boundingSphere:o.geometry?.boundingSphere;
    if(!sphere||!Number.isFinite(sphere.radius)||sphere.radius<0)return false;
    // Transform the clip planes, not the radius. This also bounds a
    // stretched mesh below several non-uniformly scaled parents.
    local.multiplyMatrices(crop,o.matrixWorld);
    frustum.setFromProjectionMatrix(local);
    return frustum.planes.some(p=>p.distanceToPoint(sphere.center)<-sphere.radius-.003);
  }
  function skip(o){
    clipped.set(o,o.layers.mask);
    o.layers.mask=0;skipped++;
  }
  function submit(renderer,camera,list,domain,primary){
    const start=renderer.info.render.triangles;
    const window=primary&&before?.hidden&&passTarget?.scissorTest;
    if(window){
      const {width:w,height:h,scissor:r}=passTarget,u=r.z+8,v=r.w+8;
      crop.set(w/u,0,0,(w-r.z-2*r.x)/u,
        0,h/v,0,(h-r.w-2*r.y)/v,0,0,1,0,0,0,0,1)
        .multiply(camera.projectionMatrix).multiply(camera.matrixWorldInverse);
    }
    const draw=item=>{
      const {object,material,geometry,group}=item;
      if(window){
        if(clipped.has(object))return;
        if(outside(object)){skip(object);return;}
      }
      const depth=visibilityMaterial(object,material);
      // The editor's own instanced vegetation and rocks have identical
      // positions and alpha tests in the two draws, including wind. Write
      // their final depth once. Keep ordinary materials and actors biased:
      // they may share a buffer or use a different vertex program.
      const exact=depth&&object.userData.groundCover&&object.isInstancedMesh;
      if(!exact)other.add(material);
      if(!depth)return;
      depth.polygonOffset=!exact;
      if(object.userData.groundCover){
        domain.apply(object);
        if(window&&object.isInstancedMesh&&!object.count){skip(object);return;}
      }
      object.modelViewMatrix.multiplyMatrices(camera.matrixWorldInverse,object.matrixWorld);
      object.normalMatrix.getNormalMatrix(object.modelViewMatrix);
      object.onBeforeRender(renderer,scene,camera,geometry,depth,group);
      try{renderer.renderBufferDirect(camera,scene,geometry,depth,object,group);}
      finally{object.onAfterRender(renderer,scene,camera,geometry,depth,group);}
      if(exact)readOnly.add(material);
    };
    if(primary&&water.land.size&&!before){
      for(const item of list.opaque)if(water.land.has(item.object))draw(item);
      water.issue(renderer,scene,camera);
      for(const item of list.opaque)if(!water.land.has(item.object))draw(item);
    }else for(const item of list.opaque)draw(item);
    // Never turn off writes if the same material also has a draw that
    // was not covered. Keep LessEqual (including coplanar ties).
    for(const material of other)readOnly.delete(material);
    for(const material of readOnly)material.depthWrite=false;
    return renderer.info.render.triangles-start;
  }
  function restoreDepth(){
    for(const material of readOnly)material.depthWrite=true;
    readOnly.clear();other.clear();
    for(const [o,mask] of clipped)o.layers.mask=mask;
    clipped.clear();
  }
  return {
    begin(camera,target,enabled,first,distance=0){
      before=first;motion=distance;skipped=0;
      passTarget=target;passView=camera;submitted=0;marker.visible=enabled;
    },
    water,mirror,shadows,stats:()=>({...cover.stats(),skipped,shadows:shadows.stats(),water:water.stats(),mirror:mirror.stats()}),
    end(){
      restoreDepth();
      before=null;water.end();cover.end();marker.visible=false;passTarget=passView=null;return submitted;
    },
    dispose(){
      shadows.dispose();sun.geometry.dispose();mirror.dispose();water.dispose();cover.dispose();early.removeFromParent();marker.geometry.dispose();marker.material.dispose();
      for(const depth of pool.values())depth.dispose();
    }
  };
}

// Reflection lenses use a different frustum (cropped, oblique near
// plane). Compact complete wind envelopes for that lens independently.
function mirrorVisibility(scene,submit,restoreDepth){
  const marker=new T.Mesh(new T.BufferGeometry(),new T.MeshBasicMaterial({colorWrite:false,depthWrite:false}));
  marker.geometry.setAttribute('position',new T.Float32BufferAttribute([],3));
  marker.frustumCulled=marker.visible=false;
  marker.renderOrder=-1000001;
  const early=new T.Group();early.renderOrder=-1000001;early.add(marker);scene.add(early);
  const cover=coverWindow(marker);
  let view=null,crop=null;
  marker.onBeforeRender=(renderer,world,camera)=>{
    if(world!==scene||camera!==view||world.overrideMaterial)return;
    const list=renderer.renderLists.get(scene,0);
    if(list.transmissive.length)return;
    cover.begin(camera,[],crop);
    submit(renderer,camera,list,cover,false);
  };
  return {
    begin(camera,region){view=camera;crop=region;marker.visible=true;},
    end(){restoreDepth();cover.end();marker.visible=false;view=null;},stats:cover.stats,
    dispose(){cover.dispose();early.removeFromParent();marker.geometry.dispose();marker.material.dispose();}
  };
}
