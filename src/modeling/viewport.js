import {prepareLeaves} from './leaf-atlas.js';
import {receiverField} from './receiver-field.js';
import {reflectorFor} from './material-patterns.js';
import {solidVisibility} from './solid-visibility.js';
import {previewPixels} from './preview-pixels.js';
import {noteDevice} from './texture-device.js';
import * as THREE from 'three';
import {createSurfaceField} from './surface-radiance.js';
import {canTransferView,liveRoot,stageLimit,stageIdentity} from './stage-plan.js';
import {posePalettes} from './skin-palette.js';
import {shapeLayouts} from './morph-span.js';
import {materialPairs} from './material-pair.js';
import { previewCover } from './land-cover.js';
import { previewTerrain } from './terrain.js';
import { createLiveResolve } from './live-resolve.js';
import { createLiveSun } from './live-sun.js';
import './neural-assets.js';
import cageWasm from './cage.wasm?url&inline';
import {registerCage} from './cage-kernel.js';
import { createPoseGrab } from './pose-grab.js';
import { ViewNavigation } from './view-navigation.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { isolateActorLight } from './glb-actor.js';
import { shareStaticStreams,stableImageStreams } from './glb-streams.js';
import { sampleEntrance } from './entrance-pupil.js';
import { seedSequence, shutterSamples } from '../core/modeling-recipe.js';
import { createIrradiance } from './irradiance.js';
import { meshSelection } from '../core/scene-parts.js';
import { createVisibilityCheck } from './visibility-check.js';
import { createInkPress } from './ink-press.js';
import { windVolume } from './wind-volume.js';
import { createInteriorOptics } from './interior-optics.js';
import { createWaterMirrors } from './water-patch.js';
import { createWorldLayers } from './shore.js';
import { worldLayers, WORLD_DEFAULTS } from '../core/world-layers.js';
import { WORKPLANES, snapCoordinate } from '../core/draft-tools.js';
import { partBounds,frameBounds } from './part-bounds.js';
import { createDrawingView } from './drawing-view.js';
import { createWorkGrid } from './work-grid.js';
import { sampleShot } from '../core/shot-curves.js';
import { shotAt, linkTracks } from '../core/scene-motion.js';
import { createMaterialBake, portablePBR } from './bake-surfaces.js';
import { bakeActor } from './glb-actor.js';
import { buildObject, disposeTree, releasePart, measurePart } from './objects.js';
import { createDynamics, dynamicKey } from './dynamics.js';
import { createLocalVolumes } from './local-volumes.js';
import { createSurfaceResponse } from './surface-response.js';
import { cacheStatus } from '../core/light-cache.js';
import { createLightCache } from './light-cache.js';
import { partSignature } from './scene-instances.js';
import { createDayField } from './day-field.js';
import { createPenumbra } from './penumbra.js';

// Wait for the local leaf sources, not for a first animation or a camera bake.
await prepareLeaves();
registerCage(cageWasm);
import { createLightStage } from './light-stage.js';

// Foreground bokeh is generated locally once. Never included in a GLB or a
// construction view. The wind and dolly move it faster than the distant shore.
function willow() {
  const canvas=document.createElement('canvas');
  canvas.width=768;canvas.height=512;
  const ctx=canvas.getContext('2d'),random=seedSequence(8417);
  ctx.filter='blur(5px)';
  ctx.lineCap='round';
  ctx.strokeStyle='#fff';
  ctx.fillStyle='#fff';
  for(let j=0;j<4;j++) {
    ctx.beginPath();ctx.lineWidth=7+j*1.5;
    ctx.moveTo(0,14+j*6);ctx.bezierCurveTo(64,47,230,36+j*22,416+j*47,16-j*25);
    ctx.stroke();
  }
  for(let i=0;i<27;i++){
    const x0=87+random()*473,y0=23+Math.sin(x0*.007)*59+random()*25;
    const dx=14+random()*88,h=55+random()*234;
    const pos=t=>[x0+dx*t+11*Math.sin(t*5),y0+h*t];
    ctx.beginPath();ctx.lineWidth=random()*3+1.4;
    ctx.moveTo(x0,y0);
    for(let k=1;k<=9;k++)ctx.lineTo(...pos(k/9));
    ctx.stroke();
    for(let k=0;k<12;k++){
      const [x,y]=pos(random()), side=k%2?1:-1;
      ctx.beginPath();
      ctx.ellipse(x+side*8,y+14,3+random()*5,9+random()*18,-side*(.15+.48*random()),0,2*Math.PI);
      ctx.fill();
    }
  }
  const map=new THREE.CanvasTexture(canvas);
  return map;
}

function filmPass() {
  const scene=new THREE.Scene();
  const camera=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  let leaves;
  const uniforms={ image:{value:null},foliage:{value:null},opacity:{value:0},grade:{value:false},
    settings:{value:new THREE.Vector4()},resolution:{value:new THREE.Vector2()} };
  const material=new THREE.ShaderMaterial({
    uniforms,depthTest:false,depthWrite:false,
    vertexShader:`varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader:`varying vec2 v;uniform sampler2D image,foliage;
      uniform float opacity;uniform bool grade;uniform vec4 settings;uniform vec2 resolution;
      float hash(vec2 p){return fract(52.982*fract(dot(p,vec2(.06711056,.00583715))));}
      void main(){
        vec2 footprint=vec2(.68 / resolution.x,.7 / resolution.y)*clamp(resolution.x/1280.,1.,2.8);
        vec3 raw=texture2D(image,v).rgb;
        // Soft optical diffusion is strongest in distant mountains and lights,
        // not on object handles or the sharp foreground.
        if (grade) {
          vec3 blur=(texture2D(image,v+footprint).rgb+texture2D(image,v-footprint).rgb+
              texture2D(image,v+vec2(-footprint.x,footprint.y)).rgb+
              texture2D(image,v+vec2(footprint.x,-footprint.y)).rgb)*.25;
          raw=mix(raw,blur,.12+.43*smoothstep(.30,.62,v.y))+.05*max(vec3(0.),blur-.48);
          raw*=vec3(1.02,.969,.926);
        }
        vec3 c=pow(max(raw*settings.x,vec3(0.)),vec3(1./2.2));
        vec2 p=vec2(v.x,1.-v.y);
        if(opacity>0.){
          float wind=settings.z;
          vec2 q=(p+vec2(.041+settings.w,.02))*vec2(4.2,2.7);
          q.x+=.019*sin(wind*1.3+q.x*10.)*q.y+.024*sin(q.y*5.+wind*2.);
          q.y+=.013*sin(wind+q.x*7.);
          float a=texture2D(foliage,vec2(q.x,1.-q.y),1.35).a;
          float fade=(1.-smoothstep(.75,.99,q.x))*(1.-smoothstep(.8,.98,q.y));
          c=mix(c,vec3(.055,.058,.084),a*fade*opacity);
        }
        float vignette=dot(v-.5,v-.5);
        c*=1.-.49*vignette;
        c=vec3(.024,.023,.031)+smoothstep(vec3(-.018),vec3(1.34),c)*.26+c*.777;
        c+=.014*(hash(gl_FragCoord.xy+settings.y)-.5);
        gl_FragColor=vec4(clamp(c,0.,1.),1.);
      }`
  });
  const plane=new THREE.Mesh(new THREE.PlaneGeometry(2,2),material);
  scene.add(plane);
  return {
    draw(renderer, target, recipe, time, shot) {
      uniforms.image.value=target.texture;
      uniforms.resolution.value.set(target.width,target.height);
      const layers=worldLayers(recipe);
      uniforms.grade.value=shot&&layers.sky==='atmosphere';
      uniforms.opacity.value=shot&&layers.foliage?recipe.branch:0;
      if(uniforms.opacity.value>0)uniforms.foliage.value=leaves??=willow();
      uniforms.settings.value.set(recipe.exposure,Math.floor(time*recipe.fps),time*recipe.wind,
        recipe.travel*(time/recipe.duration-.5)*.022);
      renderer.setRenderTarget(null);
      renderer.render(scene,camera);
    },
    dispose(){leaves?.dispose();disposeTree(plane);}
  };
}

// Linear-light accumulation stays on the GPU. Only the finished frame crosses IPC.
function createAccumulator() {
  const buffer=new THREE.WebGLRenderTarget(16,16,{type:THREE.HalfFloatType,depthBuffer:false});
  const quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
    uniforms:{ source:{value:null}, weight:{value:.25}, blend:{value:1} },
    depthTest:false,depthWrite:false,transparent:true,blending:THREE.AdditiveBlending,
    vertexShader:'varying vec2 coord;void main(){coord=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:'varying vec2 coord;uniform sampler2D source;uniform float weight,blend;void main(){gl_FragColor=vec4(texture2D(source,coord).rgb*weight,blend);}'
  }));
  const scene=new THREE.Scene(),camera=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  scene.add(quad);
  return {
    buffer,
    accumulate(renderer,source,first,weight,running) {
      // A progressive view is always a correctly exposed running mean.
      // Files retain the additive HDR resolve; never use preview history.
      quad.material.blending=running?THREE.NormalBlending:THREE.AdditiveBlending;
      quad.material.uniforms.blend.value=running?weight:1;
      quad.material.uniforms.weight.value=running?1:weight;
      buffer.setSize(source.width,source.height);
      renderer.setRenderTarget(buffer);
      const clear=renderer.autoClear;
      renderer.autoClear=false;
      try {
        if(first) {
          const color=renderer.getClearColor(new THREE.Color()),alpha=renderer.getClearAlpha();
          renderer.setClearColor(0x000000,0);renderer.clear();
          renderer.setClearColor(color,alpha);
        }
        quad.material.uniforms.source.value=source.texture;
        renderer.render(scene,camera);
      } finally {
        renderer.setRenderTarget(null);
        renderer.autoClear=clear;
      }
    },
    dispose() {disposeTree(quad);buffer.dispose();}
  };
}

const deg=THREE.MathUtils.radToDeg;
export function createModelViewport(canvas, hooks={}) {
  const renderer=new THREE.WebGLRenderer({ canvas, alpha:false, powerPreference:'high-performance', preserveDrawingBuffer:false });
  noteDevice(renderer);
  const pixels=previewPixels(renderer);
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  renderer.setPixelRatio(1);
  const scene=new THREE.Scene();
  scene.background=new THREE.Color('#191f2a');
  const shot=new THREE.PerspectiveCamera(22,2,.08,1450);
  const orbit=new THREE.PerspectiveCamera(42,2,.04,1450);
  const controls=new ViewNavigation(orbit,canvas);
  controls.enabled=false;
  const gizmo=new TransformControls(orbit,canvas);
  gizmo.visible=false;
  gizmo.enabled=false;
  gizmo.setSize(.85);
  scene.add(gizmo);
  const visibility=solidVisibility(scene);
  const content=new THREE.Group();
  scene.add(content);
  const floor=new THREE.Mesh(new THREE.PlaneGeometry(420,420), new THREE.MeshStandardMaterial({
    color:0x484e58,roughness:.86
  }));
  floor.rotation.x=-Math.PI*.5;
  floor.position.y=-.003;
  floor.receiveShadow=true;
  const qa=createVisibilityCheck(renderer,scene,content,floor);
  const grid=createWorkGrid();
  let guide=null;
  scene.add(grid,floor);
  const hemi=new THREE.HemisphereLight(0xf1d7cb,0x897797,.66);
  const key=new THREE.DirectionalLight(0xffd1a1,2.6);
  key.castShadow=true;
  key.shadow.mapSize.set(2048,2048);
  key.shadow.camera.left=-19;key.shadow.camera.right=19;
  key.shadow.camera.top=10;key.shadow.camera.bottom=-10;
  key.shadow.camera.near=.5;key.shadow.camera.far=125;
  key.shadow.bias=-.00015;key.shadow.normalBias=.005;
  scene.add(hemi,key,key.target);
  const daylight=createDayField(renderer);
  const penumbra=createPenumbra(daylight);
  const receivers=receiverField(penumbra.gesture);
  const stage=createLightStage({renderer,scene,key,hemi,floor});
  penumbra.attach(floor);
  const world=createWorldLayers(scene,daylight);
  const waterMirrors=createWaterMirrors(scene);
  const irradiance=createIrradiance(renderer,scene);
  const post=filmPass();
  let accumulator,opticalLayer,optics,medium,lightCache,projector,inkPress,status='none',printDistance=1;
  let idleSurface, target=new THREE.WebGLRenderTarget(16,16,{type:THREE.HalfFloatType,depthBuffer:true,samples:2});
  const wire=new THREE.MeshBasicMaterial({wireframe:true,color:0x95bbb9});
  const ray=new THREE.Raycaster();
  const pointer=new THREE.Vector2();
  const parts=new Map();
  let dynamics,simKey,navigating=false,queuedSolar=false,liveFrame=false;
  let previous=null,lastCamera=shot,locked=false,manipulating=false,press=null;
  let detailLevel=0,steady=false,previousDocument=null,heavy=false,extraView=false,overlaySafe=true;
  const keepSamples=!renderer.extensions.has('WEBGL_multisampled_render_to_texture')&&!/OculusBrowser/i.test(globalThis.navigator?.userAgent||'');
  let shadowSnapshot=null,coverRevision=0,reusedShadow=false;
  let antialias=null,accumulating=false,transport=false,layeredSun=null;
  let field,reflected,workingSet,canTransfer;
  let stageMode=false,stageShown=false,primeStage=true,stageKey='',stageTag=0,stageReason='';
  const movingCasters=[];
  let lastStageTime,armedView=false;
  // Release GPU storage and the non-owning draw lists on replacement, not
  // just on window close. A mask from a released document must never come
  // back, even if the next assets happen to have the same editor IDs.
  function releaseStage(){
    field?.dispose();reflected?.dispose();layeredSun?.dispose();
    field=reflected=layeredSun=workingSet=null;
    movingCasters.length=0;stageKey='';lastStageTime=undefined;
    shadowSnapshot=null;receivers.release();
  }
  let showWire=false, showGrid=true,solo=false,initialized=false,selected='';
  const request=()=>hooks.redraw?.();
  const posing=()=>!guide&&!locked&&!!hooks.pose?.active(selected);
  const grab=createPoseGrab(canvas,{active:posing,camera:()=>lastCamera,
    handles:()=>parts.get(selected)?.handles,hooks:hooks.pose||{}});
  const drafting=createDrawingView(canvas,request);
  let wind;
  const air=()=>wind??=windVolume();
  const response=createSurfaceResponse(scene,canvas,request,air);
  controls.addEventListener('change',()=>{
    hooks.direction?.(orbit.matrixWorld.elements);
    request();
  });
  controls.addEventListener('start',()=>{navigating=true;});
  controls.addEventListener('end',()=>{
    if(navigating){navigating=false;request();}
    if (!locked && controls.enabled && !manipulating) hooks.orbit?.(pose());
  });
  gizmo.addEventListener('dragging-changed',e=>{
    manipulating=e.value;
    controls.enabled=!e.value&&!locked;
    if(e.value) { press=null;hooks.dragStart?.(); }
    else {hooks.dragEnd?.();request();}
  });
  gizmo.addEventListener('objectChange',()=>{
    if (!gizmo.object || locked) return;
    const object=gizmo.object;
    hooks.transform?.(object.userData.modelId,{
      position:object.position.toArray(),rotation:object.rotation.toArray().slice(0,3).map(deg),
      scale:object.scale.toArray().map(v=>Math.max(.03,Math.min(100,v)))
    });
    request();
  });
  function pose(){return controls.pose();}
  function setOrbit(value){
    controls.restore(value);initialized=true;
  }
  function defaultOrbit(model) {
    // A shot may be kilometres away from the world origin. Start an
    // uninitialised free view at the current shot, not the empty workbench.
    // An authored orbit is restored independently by the caller.
    if(model.view==='shot'&&model.objects.length&&model.camera?.keys?.length){
      const at=sampleShot(model,model.seconds,model.seconds).model;
      const focus=at.camera.follow&&at.objects.find(o=>o.id===at.camera.follow);
      const point=focus?.buoy?.release==='ballistic'?parts.get(focus.id)?.group.position.toArray():null;
      const frame=shotAt(at,model.seconds,point);
      if(at.filmRoll){
        const lens=new THREE.PerspectiveCamera();
        lens.position.fromArray(frame.position);lens.lookAt(...frame.target);
        lens.rotateZ(THREE.MathUtils.degToRad(at.filmRoll));
        frame.up=new THREE.Vector3(0,1,0).applyQuaternion(lens.quaternion).toArray();
      }
      return frame;
    }
    return !model.world&&model.environment ? {position:[-5.9,5.1,10.6],target:[-3.45,2,-.4]} :
      {position:[4.35,3.38,6.16],target:[0,.65,0],fov:32};
  }
  function focus(id,body=false) {return frameParts([id],orbit.aspect,body);}
  function frameParts(ids,aspect=orbit.aspect,body=false){
    const bounds=new THREE.Box3();
    for(const id of ids){
      const root=parts.get(id)?.group;
      if(root?.visible)bounds.union(partBounds(root,{body,fast:ids.length>1||!!parts.get(id)?.landscape}));
    }
    if(body&&!bounds.isEmpty())bounds.expandByScalar(.065*bounds.getSize(new THREE.Vector3()).y);
    const next=frameBounds(bounds,orbit.position,controls.target,orbit.fov,aspect,orbit.up);
    if(!next)return null;
    setOrbit({...next,up:orbit.up.toArray(),fov:orbit.fov});
    return pose();
  }
  function workPoint(x,y,plane,level,snap){
    if(!guide||lastCamera===shot)return null;
    const {u,v,n}=WORKPLANES[plane];
    ray.setFromCamera(pointer.set(x,y),lastCamera);
    const hit=ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3().setComponent(n,1),-level),new THREE.Vector3());
    if(!hit||hit.toArray().some(value=>!Number.isFinite(value)||Math.abs(value)>500))return null;
    return [snapCoordinate(hit.getComponent(u),snap),snapCoordinate(hit.getComponent(v),snap)];
  }
  function landHit(x,y){
    ray.setFromCamera(pointer.set(x,y),lastCamera);
    // Do not raycast every leaf in an instanced canopy when placing a
    // building. It must land on the editable surface under that canopy.
    const candidates=[];
    for(const part of parts.values())if(part.group.visible&&part.landscape){
      part.group.traverseVisible(node=>{if(node.userData.landMaterial)candidates.push(node);});
    }
    const hit=ray.intersectObjects(candidates,false)[0];
    if(!hit)return null;
    let root=hit.object;
    while(root&&!root.userData.modelId)root=root.parent;
    return root?{id:root.userData.modelId,at:[hit.point.x,hit.point.z].map(v=>+v.toFixed(6))}:null;
  }
  function worldBounds(id){
    const root=parts.get(id)?.group;
    if(!root)return null;
    const box=partBounds(root,{fast:!!parts.get(id)?.landscape});
    if(box.isEmpty())return null;
    return {min:box.min.toArray(),max:box.max.toArray()};
  }
  function dimensions(id){
    const box=worldBounds(id);
    return box?box.max.map((v,i)=>v-box.min[i]):null;
  }
  const down=e=>{if(!guide && !locked && !manipulating && e.button===0)press=[e.clientX,e.clientY];};
  const pick=e=>{
    if (response.pinning()||posing()){press=null;return;}
    const click=press;press=null;
    if (!click || e.button!==0 || locked || manipulating || Math.hypot(e.clientX-click[0],e.clientY-click[1])>4) return;
    const rect=canvas.getBoundingClientRect();
    pointer.set((e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2);
    ray.setFromCamera(pointer,lastCamera);
    const targets=[];
    content.traverseVisible(node=>{
      if(node.isMesh&&!node.userData.helper&&!node.userData.groundCover)targets.push(node);
    });
    const hit=ray.intersectObjects(targets,false)[0];
    if(!hit)return;
    let owner=hit.object;
    while(owner&&!owner.userData.modelId)owner=owner.parent;
    if (owner) hooks.select?.(owner.userData.modelId);
  };
  canvas.addEventListener('pointerdown',down);
  canvas.addEventListener('pointerup',pick);

  // The authored structure is stable across transport ticks and while a
  // limb is held. Revalidate on release, undo, scene edits or a new document.
  function sync(model, time, joints) {
    if(steady){
      for(const o of model.objects){
        const part=parts.get(o.id);
        if(o.motion||o.type==='walker'||o.sim||o.buoy||part.flex)part.setTransform(o,time,model.pace);
        const transformed=part.update(o,time,model,true,joints);
        if(part.asset&&!transformed)part.group.updateMatrixWorld(true);
      }
      dynamics?.apply(parts,time);
      world.update(model,time);
      return;
    }
    linkTracks(model);
    const valid=new Set(model.objects.map(o=>o.id));
    for(const [id,part] of parts) if(!valid.has(id)){
      if(gizmo.object===part.group)gizmo.detach();
      if(stageKey)releaseStage();
      response.detach(id);releasePart(part);parts.delete(id);
    }
    for (const o of model.objects) {
      let part=parts.get(o.id);
      const asset=o.asset ? hooks.asset?.(o.asset) : null;
      const signature=partSignature(o,model);
      if (part?.signature!==signature || part?.asset!==asset) {
        if (part) {
          if(gizmo.object===part.group)gizmo.detach();
          if(stageKey)releaseStage();
          response.detach(o.id);releasePart(part);
        }
        part=buildObject(o,asset,model);
        part.asset=asset;
        if(asset)isolateActorLight(part);
        penumbra.attach(part.group,o);
        content.add(part.group);
        parts.set(o.id,part);
        part.signature=signature;
      }
      if(!manipulating || gizmo.object!==part.group)part.setTransform(o,time,model.pace);
      const changed=part.update(o,time,model);
      if(changed&&part.landscape){
        if(stageKey)releaseStage();
        coverRevision++;penumbra.attach(part.group,o);
      }
      if(part.asset)part.group.updateMatrixWorld(true);
    }
    let cost=0;
    extraView=false;overlaySafe=keepSamples;
    for(const part of parts.values())if(part.group.visible){
      if(part.surface)extraView=true;
      if(part.landscape){cost+=part.landscape.faces;continue;}
      part.group.traverseVisible(node=>{
        // A light embedded in an imported model illuminates other roots
        // and cannot be treated as moving geometry alone.
        if(node.isLight)overlaySafe=false;
        if(!node.isMesh)return;
        const g=node.geometry;
        cost+=(node.isInstancedMesh?node.count:1)*(g.index||g.attributes.position).count/3;
        for(const mat of [].concat(node.material||[])){
          if(reflectorFor(mat))extraView=true;
          // Transmission may issue a separate camera pass. Never tag a
          // borrowed depth/stencil surface or alter a blend material's alpha.
          if(mat.stencilWrite||mat.transmission>0||mat.displacementMap||
              (mat.transparent&&node.receiveShadow&&!node.isSkinnedMesh))overlaySafe=false;
        }
      });
    }
    heavy=cost>900000;
    const nextKey=dynamicKey(model);
    if(nextKey!==simKey){
      dynamics=nextKey?createDynamics(model,parts):null;
      simKey=nextKey;
    }
    dynamics?.apply(parts,time);
    selected=model.selected;
    world.update(model,time);
    const next=parts.get(selected)?.group;
    if (next?.visible && gizmo.object!==next) gizmo.attach(next);
    if (!next?.visible && gizmo.object)gizmo.detach();
    if (!initialized) setOrbit(model.orbit || defaultOrbit(model));
  }

  // A translated camera can reuse the sun projection inside its guard
  // band. Moving characters are merged into the map separately each frame.
  // During staged playback the dynamic set includes every wind sector.
  function staticShadow(model,isolated,poseKey,staged=false){
    movingCasters.length=0;
    if(!liveFrame&&!poseKey||!heavy||!model.daylight||isolated||manipulating||model.fixtures?.length||
       model.objects.some(o=>o.visible&&(o.touch?.enabled||o.surface||o.sim||o.buoy))){
      shadowSnapshot=null;return false;
    }
    const fixed=[];
    for(const o of model.objects){
      if(!o.visible)continue;
      const part=parts.get(o.id);
      if(staged?liveRoot(o,part):poseKey&&o.id===selected||o.motion||part.flex||['walker','lamp','sailboat','skiff'].includes(o.type)||
          o.type==='asset'&&(part.asset?.clips?.[o.clip]||o.take&&!o.take.off||o.poseKeys?.length)){
        movingCasters.push(part.group);
      }else if(!staged)fixed.push([part.group.uuid,o.position,o.rotation,o.scale]);
    }
    if(!staged&&!fixed.length){movingCasters.length=0;shadowSnapshot=null;return false;}
    const shadow=key.shadow;
    const light=key.position.clone().sub(key.target.position);
    // A field ID already covers the projection, emitter, visible roots
    // and every static transform. Don't serialize the landscape twice.
    const stamp=staged?poseKey:JSON.stringify([poseKey,coverRevision,detailLevel,shadow.mapSize.x,shadow.camera.right,model.sunTilt,
      model.lightAngle,fixed,movingCasters.length>0]);
    if(shadow.map&&shadowSnapshot?.stamp===stamp&&light.distanceToSquared(shadowSnapshot.light)<1e-8&&
       key.target.position.distanceTo(shadowSnapshot.center)<shadow.camera.right*.12){
      if(movingCasters.length){
        key.target.position.copy(shadowSnapshot.center);
        key.position.copy(shadowSnapshot.sun);
      }
      return true;
    }
    shadowSnapshot={stamp,light,center:key.target.position.clone(),sun:key.position.clone()};
    return false;
  }

  const packedMaps=materialPairs(renderer);
  let shapeStats;
  function drawScene(frame,time,...params){
    // Dynamics can transform a root after its strain solve, so a solver
    // palette is only reusable on an otherwise stable live frame.
    const joints=steady&&stageMode&&!dynamics?new Map():null;
    sync(frame.model,time,joints);
    const layout=shapeLayouts(parts),palettes=posePalettes(parts,joints);
    shapeStats={palettes:palettes.count,views:layout.views,channels:layout.channels,weighted:layout.weighted};
    try{
      packedMaps.begin(parts,steady);
      return drawView(frame,time,...params);
    }finally{packedMaps.restore();palettes.end();layout.restore();}
  }
  function drawView({model,ambient,contact},time,width,height,output,offset=null,subject='',reuseShadow=false,queueOnly=false) {
    const isShot=output || model.view==='shot';
    status=cacheStatus(model);
    // The source rays are on a fixed sensor grid. Keep temporal shutter
    // sampling, but do not slide that grid across depth edges each subframe.
    const registered=isShot&&!subject&&status==='ready'&&Math.abs(width/height-model.width/model.height)<.012;
    if(registered)offset=null;
    const samples=offset||detailLevel>0 ? 0 : output && (model.quality==='fine'||registered&&model.quality==='cinema') ? 4 : 2;
    const cards=value=>{
      for(const o of model.objects)if(o.sculpt?.style==='sheet')parts.get(o.id).group.traverse(n=>{
        if(n.userData.mediumCard)n.material.uniforms.uTime.value=value;
      });
    };
    if(ambient!==time)cards(ambient);
    const inspectId=subject || selected;
    const isolation=(subject || (solo && !isShot)) && parts.get(inspectId)?.group.visible;
    if (subject && !isolation) throw Error('检查部件不存在或已隐藏。');
    const layers=worldLayers(model);
    let groundY=layers.level,subjectBox=null;
    daylight.uniforms.uFilmPhase.value=offset?.phase||0;
    world.size(width,height,offset?.phase??offset?.x??0,detailLevel);
    if (isolation) {
      for (const [id,part] of parts) part.group.visible=id===inspectId;
      const isolated=parts.get(inspectId).group;
      subjectBox=new THREE.Box3().setFromObject(isolated,true);
      const base=model.objects.find(o=>o.id===inspectId);
      groundY=['asset','walker'].includes(base?.type)?isolated.position.y:subjectBox.min.y;
      world.update({ environment:false },time);
    }
    floor.visible=layers.surface==='floor'||!!isolation;
    floor.position.y=groundY-.004;
    grid.setGuide(guide?.plane||'xz',guide?.level??groundY,guide?.snap);
    const following=model.camera?.follow&&model.objects.find(o=>o.id===model.camera.follow);
    const transform=shotAt(model,time,following?.buoy?.release==='ballistic'?parts.get(following.id).group.position.toArray():null);
    shot.position.fromArray(transform.position);
    shot.fov=transform.fov;
    shot.lookAt(...transform.target);
    if(model.filmRoll&&!subject)shot.rotateZ(THREE.MathUtils.degToRad(model.filmRoll));
    if (subject) {
      const center=subjectBox.getCenter(new THREE.Vector3()),size=subjectBox.getSize(new THREE.Vector3());
      const radius=Math.max(size.x*height/width,size.y,.1);
      shot.fov=26;
      shot.position.copy(center).add(new THREE.Vector3(.025,.035,radius*2.65+.48*size.z));
      shot.lookAt(center);
    }
    const flat=!isShot&&drafting.active();
    let camera=isShot?shot:flat?drafting.update(width,height):orbit;
    if (!output) lastCamera=camera;
    const physical=model.pipeline==='physical'&&!subject&&(!showWire||isShot);
    const tagged=!!(physical&&heavy&&!output&&!subject&&model.daylight&&overlaySafe&&!extraView&&
      model.objects.some(a=>a.visible&&(a.type==='asset'||liveRoot(a,parts.get(a.id)))));
    const size=width+'x'+height+'/'+samples+'/'+physical+'/'+tagged;
    if (previous!==size) {
      previous=size;canTransfer=undefined;
      if(idleSurface&&idleSurface!==target&&(idleSurface.width!==width||idleSurface.height!==height||!tagged)){
        idleSurface.dispose();idleSurface=null;
      }
      if(canvas.width!==width||canvas.height!==height)renderer.setSize(width,height,false);
      if (target.samples!==samples||!!target.depthTexture!==physical||target.stencilBuffer!==tagged) {
        target.dispose();
        target.stencilBuffer=tagged;
        target.resolveStencilBuffer=false;
        target.depthTexture=physical?new THREE.DepthTexture(width,height,tagged?THREE.UnsignedInt248Type:THREE.UnsignedIntType):null;
        if(tagged)target.depthTexture.format=THREE.DepthStencilFormat;
      }
      target.samples=samples;
      target.setSize(width,height);
    }
    if(camera===orbit){
      // Navigating a full terrain must not change shot clipping or the
      // authored camera; maintain precision on the longer orbit only.
      const radius=orbit.position.distanceTo(controls.target);
      orbit.near=Math.max(.001,Math.min(.04,radius/100),radius/5000);orbit.far=Math.max(1450,radius*2.5);
    }
    camera.aspect=width/height;
    if (offset) camera.setViewOffset(width,height,offset.x,offset.y,width,height);
    else if(camera.view?.enabled)camera.clearViewOffset();
    camera.updateProjectionMatrix();
    if(isShot&&!subject&&(model.filmShiftX||model.filmShiftY)){
      // Offset the optical centre, preserving vertical lines and stereo /
      // subpixel offsets. Invert the same projection for picking and haze.
      camera.projectionMatrix.elements[8]+=2*model.filmShiftX;
      camera.projectionMatrix.elements[9]+=2*model.filmShiftY;
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    }
    camera.updateMatrixWorld();
    const attention=subject?subjectBox.getCenter(new THREE.Vector3()):
      isShot?new THREE.Vector3().fromArray(transform.target):flat?drafting.target:controls.target;
    printDistance=camera.position.distanceTo(attention);
    // The centre of the physical lens, not one sample on its pupil,
    // anchors the directional shadow frustum.
    stage.light(model,!!isolation,camera,attention,liveFrame);
    if(isShot&&!subject&&offset){sampleEntrance(camera,offset,model.focusDistance);camera.updateMatrixWorld();}
    // Queue the material variants together before a synchronous draw asks
    // for their link results. The current HDR target and the final light rig
    // determine the shader keys. Do not issue speculative full-scene draws.
    if(!queuedSolar&&physical&&model.daylight&&!isolation&&content.children.length&&
        renderer.extensions.has('KHR_parallel_shader_compile')){
      const old=renderer.getRenderTarget();
      try{
        renderer.setRenderTarget(target);
        penumbra.gridReady(!!(model.bounceCache&&model.bouncedSun>.001&&daylight.stats().grid.cells));
        irradiance.queueSolar(model,layers,content,camera);
        world.queue(renderer,camera);
        daylight.queue(model,layers);
        if(model.volumes?.length||model.airDensity>0){
          medium??=createLocalVolumes(daylight);
          medium.queue(renderer);
        }
        optics??=createInteriorOptics(daylight);
        optics.queue(renderer,model);
        if(heavy){
          antialias??=createLiveResolve();antialias.queue(renderer);
          if(model.objects.some(o=>o.motion||o.type==='asset')){
            layeredSun??=createLiveSun(scene);layeredSun.queue(renderer,camera);receivers.queue(renderer);
            field??=createSurfaceField(daylight,penumbra,world);field.queue(renderer,camera,scene);
          }
        }
        queuedSolar=true;
      }finally{renderer.setRenderTarget(old);}
    }
    if(queueOnly)return;
    daylight.update(model,parts,key,physical&&!isolation,!output&&(manipulating||navigating),liveFrame);
    penumbra.gridReady(daylight.uniforms.uBounceGrid.value.w>.5);
    // All local mirrors have their own eye. Never use a single-lens
    // receiver cone for arbitrary additional cameras or physical output.
    const weatherView=physical&&heavy&&!output&&!offset&&!subject&&!isolation&&!registered&&
      !extraView&&overlaySafe?camera:null;
    // A free perspective can also be fixed while the student works on
    // a pose. Never borrow the shot's lighting or the orbit's last
    // projection during navigation, construction, solo or wire display.
    const editingOrbit=camera===orbit&&posing()&&hooks.pose.rolling?.()&&!showWire&&!guide;
    const candidate=stageMode&&tagged&&!flat&&!navigating&&!registered&&!isolation&&!manipulating;
    if(candidate)stageReason=stageLimit(model,layers,editingOrbit);
    const stationary=candidate&&!stageReason&&(canTransfer??=canTransferView(renderer,target));
    if(stageMode&&transport&&heavy&&!stationary&&!stageReason){
      stageReason=navigating||manipulating?'调整视角或物体后会重新判断':
        candidate?'此渲染设备未通过深度传输检查':'当前显示模式或材质需要保留完整绘制';
    }
    daylight.weather(model,layers,time,ambient,liveFrame,weatherView,transport&&stationary);
    penumbra.update(model,key,physical&&!isolation,ambient,liveFrame);
    controls.enabled=!locked&&!manipulating&&!isShot&&!flat;
    gizmo.enabled=!locked&&!isShot&&!guide&&!posing()&&!!gizmo.object;
    gizmo.visible=false;
    grid.visible=false;
    // Never use a fixed view's light on a changed set or an orbit camera.
    const fixed=physical&&registered;
    if(lightCache&&(!model.lightCache||lightCache.cache.surface!==model.lightCache.surface||
      lightCache.cache.behind!==model.lightCache.behind)){
      lightCache.dispose();lightCache=null;
    }
    if(fixed&&!lightCache)lightCache=createLightCache(model.lightCache);
    projector=fixed?lightCache:null;
    if(projector){
      projector.weight(model.rayLight);
      if(projector.needs(target)){
        cards(0);
        response.update(parts,model,camera,height,time,{output:true,disabled:true});
        renderer.shadowMap.autoUpdate=false;renderer.shadowMap.needsUpdate=true;
        irradiance.update(model,parts,world,time,false);
        waterMirrors.reflect(renderer,camera,width,height,parts,model,
          layers.surface==='water'?()=>world.reflect(renderer,camera,width,height,parts):null);
        projector.calibrate(renderer,camera,target,scene,parts.get(projector.cache.target).group);
        cards(ambient);
      }
    }
    response.update(parts,model,camera,height,contact,{output,projector,disabled:!!subject||!isShot&&(showWire||manipulating||!!guide)});
    // Refresh shadows only once; the reflection and direct views share them.
    renderer.shadowMap.autoUpdate=false;
    const editPose=tagged&&!flat&&!navigating&&grab.dragging()&&posing()&&!transport&&!liveFrame&&
      !model.wash&&!showWire&&!registered&&!isolation&&!model.fixtures?.length&&
      !model.objects.some(o=>o.touch?.enabled||o.surface||o.sim||o.buoy)&&parts.get(selected)?.handles;
    const poseKey=editPose?[selected,parts.get(selected).group.uuid,time,ambient,width,height,samples,isShot,showGrid,
      camera.matrixWorld.elements,camera.projectionMatrix.elements,key.position.toArray(),key.target.position.toArray(),
      model.lightPower,model.fillPower,model.turbidity,coverRevision].join(';'):'';
    workingSet=null;
    const eligible=stationary&&!editPose;
    // On open, allocate the light and vertex data while preparing the
    // actual first view. No future animation sample is ever requested.
    const priming=eligible&&!transport&&(primeStage||editingOrbit&&!armedView);
    armedView=!!(stationary&&editingOrbit);
    if(stageMode&&!transport&&!editPose)primeStage=false;
    let stamp='';
    if(eligible&&(transport||priming)){
      const identity=stageIdentity(model,parts,camera,key,width,height,samples,coverRevision);
      if(identity!==stageKey){stageTag++;stageKey=identity;}
      if(identity)stamp='field:'+stageTag;
      else stageReason='需要可独立更新的运动主体和静止环境';
    }
    reusedShadow=staticShadow(model,isolation,stamp||poseKey,!!stamp);
    let adjacent=false;
    if(stamp){
      // A wrap, cut or newly selected review interval can jump across
      // seconds of air and wind. Refresh every angular/sky interval once.
      if(Math.abs(time-lastStageTime)>Math.max(.12,1.5/model.fps))reusedShadow=false;
      adjacent=Math.abs(time-lastStageTime)<=1.5/model.fps;
      lastStageTime=time;
    }
    renderer.shadowMap.needsUpdate=!reuseShadow&&!reusedShadow;
    accumulating=!!(transport&&liveFrame&&heavy&&physical&&isShot&&!projector&&
      !model.wash&&model.daylight&&shadowSnapshot&&!movingCasters.length&&!subject&&!output);
    if(accumulating){
      antialias??=createLiveResolve();
      if(!steady||!reusedShadow)antialias.reset();
      camera=antialias.begin(camera,width,height,time);
    }else antialias?.reset();
    irradiance.update(model,parts,world,time,!!isolation);
    // Keep full geometry for the sky cache, all files, and settled views.
    // Thin grass by deterministic, spatially distributed instance prefixes;
    // retain every tree and its trunk even at the lowest interactive level.
    const restore=[];
    if(detailLevel)for(const part of parts.values()){
      if(!part.landscape||part.landscape.faces<150000)continue;
      part.group.traverseVisible(mesh=>{
        if(mesh.userData.landMaterial){
          const grid=previewTerrain(mesh.geometry);
          if(grid){restore.push(mesh,mesh.geometry,undefined);mesh.geometry=grid;}
          return;
        }
        const kind=mesh.userData.coverKind;
        if(!mesh.userData.groundCover||kind==='crag')return;
        const lod=previewCover(mesh.geometry);
        const grass=kind==='blade'||kind==='meadow'||kind==='bloom'||kind==='reed';
        const count=grass?Math.min(mesh.count,Math.max(28,Math.ceil(mesh.count*[1,.36,.22,.095][detailLevel]))):mesh.count;
        if(!lod&&count===mesh.count)return;
        restore.push(mesh,mesh.geometry,mesh.count);
        if(lod)mesh.geometry=lod;
        mesh.count=count;
      });
    }
    try{
      let region;
      if(movingCasters.length){
        layeredSun??=createLiveSun(scene);
        if(!stamp||!reusedShadow)content.updateMatrixWorld(true);
        else for(const root of movingCasters){
          // sync() resolved these world matrices before posePalettes.
          if(!steady||!parts.get(root.userData.modelId)?.asset)root.updateMatrixWorld(false);
        }
        if(reusedShadow&&poseKey)region=receivers.window(camera,key,poseKey,movingCasters);
        if(stamp){
          field??=createSurfaceField(daylight,penumbra,world);
          region={shadow:field.shadow(camera,key,movingCasters,reusedShadow)};
        }
        const wind=stamp?field.mobile(content,movingCasters,stamp,camera,width,height,model.wind):undefined;
        layeredSun.draw(renderer,key,camera,parts,movingCasters,reusedShadow,region?.shadow,wind,stamp,
          layers.surface==='water'?world.lake.position.y:null,adjacent);
      }
      const stable=transport&&steady&&reusedShadow&&!model.curves?.airTime&&
        Object.keys(model.curves||{}).every(k=>k==='focusDistance')?{movers:movingCasters,time}:null;
      const prepass=!!(physical&&model.daylight&&heavy&&!liveFrame&&!isolation&&!projector&&
        !showWire&&!output&&!model.objects.some(o=>o.touch?.enabled||o.surface));
      if(prepass&&!movingCasters.length&&renderer.shadowMap.needsUpdate){
        visibility.shadows.begin(key.shadow.camera,!model.wash&&!extraView&&!flat?camera:null,navigating?printDistance:0);
      }
      let hold;
      if(poseKey&&prepass&&movingCasters.length&&layeredSun.fixed()&&layers.surface==='water'){
        // Compute a fresh envelope after the shadow camera has settled.
        if(!reusedShadow)receivers.release();
        if(!region||!region.matrix.equals(key.shadow.matrix))
          region=receivers.window(camera,key,poseKey,movingCasters);
        if(region?.domain)hold=Object.assign(region,{light:key.shadow.matrix,extent:key.shadow.mapSize,
          bias:key.shadow.normalBias,filter:penumbra.responses.uStudioPenumbra.value});
      }
      if(stamp&&prepass&&movingCasters.length&&layeredSun.fixed()&&layers.surface==='water'){
        world.reflect(renderer,camera,width,height,parts,false,null,{mirror:visibility.mirror,
          surface:{key:stamp,draw(view,dst,mask){
            reflected??=createSurfaceField(daylight,penumbra,world,true);
            return reflected.draw(renderer,scene,content,world,view,mask,movingCasters,dst,
              stamp,key,layeredSun.staticLayer(),time,field.reflection(view));
          }}});
      }else if(!flat)waterMirrors.reflect(renderer,camera,width,height,parts,model,
        layers.surface==='water'&&!isolation?only=>world.reflect(renderer,camera,width,height,parts,liveFrame,stable,
          prepass&&only?{proof:visibility.water,mirror:visibility.mirror,target,held:poseKey,hold}:null):null);
      grid.visible=!isShot&&(showGrid||!!guide);
      gizmo.visible=gizmo.enabled;
      if (showWire && !isShot) {
        content.traverse(node=>{
          if (node.isMesh) {node.userData.solid=node.material;node.material=wire;}
        });
      }
      if(stamp&&movingCasters.length&&layeredSun.fixed()){
        receivers.release();
        field??=createSurfaceField(daylight,penumbra,world);
        const triangles=field.draw(renderer,scene,content,world,camera,visibility,movingCasters,target,stamp,key,
          layeredSun.staticLayer(),time,true,grid.visible?grid:null);
        if(transport){
          stageShown=true;workingSet=field.getBounds();
          return triangles;
        }
      }
      const opaque=(first=null)=>{
        renderer.setRenderTarget(target);
        let triangles;
        visibility.begin(camera,target,prepass,first,navigating?printDistance:0);
        try { triangles=response.render(renderer,camera,target,projector,physical?model.wash:0,output); }
        finally {
          triangles-=visibility.end();
          renderer.setRenderTarget(null);
          if(showWire && !isShot)content.traverse(node=>{
            if(node.userData.solid){node.material=node.userData.solid;delete node.userData.solid;}
          });
        }
        return triangles;
      };
      if(poseKey&&prepass&&movingCasters.length&&layeredSun.fixed()){
        if(!reusedShadow)receivers.release();
        return receivers.begin(renderer,scene,world,target,camera,key,poseKey,movingCasters,opaque,region);
      }
      receivers.release();
      return opaque();
    }finally{
      visibility.shadows.end();
      for(let i=0;i<restore.length;i+=3){
        restore[i].geometry=restore[i+1];
        if(restore[i+2]!==undefined)restore[i].count=restore[i+2];
      }
    }
  }

  // Only file opens ask for an asynchronous cold start. The export and
  // automation paths keep their explicit synchronous frame boundaries.
  async function prepareSun(recipe,width,height,progress){
    primeStage=true;
    if(queuedSolar||!renderer.extensions.has('KHR_parallel_shader_compile'))return;
    const frame=sampleShot(recipe,recipe.seconds,recipe.seconds);
    liveFrame=steady=transport=false;detailLevel=0;previousDocument=null;
    drawScene(frame,recipe.seconds,width,height,false,null,'',false,true);
    // Poll completion without reading locations or link logs. The first
    // normal draw still validates each program and uses the real targets.
    const list=(renderer.info.programs||[]).filter(p=>typeof p.isReady==='function');
    const end=performance.now()+16000;
    let last=-1;
    while(list.length&&performance.now()<end&&!renderer.getContext().isContextLost()){
      const count=list.filter(p=>p.isReady()).length;
      if(count!==last)progress(count,list.length);
      // Leave the tail linking while we build the first depth maps.
      if(list.length-count<=Math.min(3,Math.floor(.15*list.length)))break;
      last=count;
      await new Promise(resolve=>setTimeout(resolve,40));
    }
  }

  function mist(model,camera,ambient,width,height,output){
    if((projector&&model.rayLight>=1)||!(model.volumes?.length||model.daylight&&model.airDensity>0)||
        (solo&&model.view!=='shot'&&!output))return null;
    medium??=createLocalVolumes(daylight);
    return medium.render(renderer,model,target.depthTexture,camera,key,stage.brightestSpot(),ambient,width,height,output,liveFrame,receivers.tiles(),workingSet);
  }

  function render(document,time,width,height,options={}){
    if(!options.refine||options.output)return renderFrame(document,time,width,height,{...options,refine:null});
    const unshifted=shot.clone(),before=lastCamera;
    // A refocus pass has no MSAA or receiver stencil. Keep its small
    // scratch surface separate instead of destroying the active camera's
    // framebuffer and rebuilding it at the first tick after every pause.
    const active=target,lastSize=previous,transfer=canTransfer;
    const isolate=heavy&&active.stencilBuffer&&width*height*12<=32*1048576;
    if(isolate){
      idleSurface??=new THREE.WebGLRenderTarget(width,height,{type:THREE.HalfFloatType,
        depthBuffer:true,depthTexture:new THREE.DepthTexture(width,height,THREE.UnsignedIntType)});
      target=idleSurface;previous=null;
    }
    try{return renderFrame(document,time,width,height,options);}
    finally{
      if(isolate){target=active;previous=lastSize;canTransfer=transfer;}
      // Picking and camera-key authoring always see the actual optical axis.
      shot.copy(unshifted);lastCamera=before;
    }
  }
  function renderFrame(document,time,width,height,{output=false,subject='',ambient:clock=time,trial=null,live=false,level=0,continuous=false,playing=false,stage:useStage=false,refine=null}) {
    transport=playing;
    stageMode=!!useStage&&!output&&!subject&&!refine&&!live&&!level;
    stageShown=false;stageReason='';
    detailLevel=!output&&!subject&&!refine?(level||Number(live)):0;
    liveFrame=detailLevel>0;
    steady=(continuous||grab.dragging()&&posing())&&previousDocument===document&&!output&&!subject&&!refine&&!manipulating;
    previousDocument=output||subject?null:document;
    const frame=sampleShot(document,time,clock);
    if(!output&&frame.model.view==='orbit'&&drafting.active()){
      // No perspective-only water, lens pass or environmental bake in a
      // measuring elevation. The project and its output are unchanged.
      frame.model={...frame.model,pipeline:'classic',environment:false,backdrop:'#333d49',exposure:1,
        world:{...WORLD_DEFAULTS,surface:'none'},lightPower:2,fillPower:1,rimPower:.6,fixtures:[]};
    }
    const {model,ambient}=frame;
    const cinema=(output||!!refine)&&model.quality==='cinema';
    let triangles=0;
    const samples=cinema?shutterSamples(refine?{...model,filmSamples:refine.count,shutterAngle:0}:model,time):null;
    const integrate=cinema&&!subject&&model.pipeline==='physical'&&!model.wash&&
      (model.daylight||model.pupilMM>0)&&cacheStatus(model)!=='ready';
    response.beginFrame(samples?.length||1,output?trial:null);
    if (cinema) {
      accumulator ||= createAccumulator();
      if(integrate){
        opticalLayer??=new THREE.WebGLRenderTarget(16,16,{type:THREE.HalfFloatType,depthBuffer:false});
        opticalLayer.setSize(width,height);
        optics??=createInteriorOptics(daylight);
      }
      const locked=integrate&&model.daylight&&(refine||model.shutterAngle===0)&&
        !model.objects.some(o=>o.touch?.enabled);
      for(let i=refine?.index??0;i<(refine?refine.index+1:samples.length);i++){
        const offset=samples[i];
        const at=refine?frame:sampleShot(document,offset.time);
        triangles=drawScene(at,offset.time,width,height,true,offset,subject,locked&&i>0);
        if(integrate){
          const fog=mist(at.model,shot,at.ambient,width,height,true);
          optics.draw(renderer,target,target.depthTexture,shot,key,at.model,at.ambient,fog,null,opticalLayer,1);
        }
        accumulator.accumulate(renderer,integrate?opticalLayer:target,i===0,1/(refine?i+1:samples.length),!!refine);
      }
    } else {
      if(output||model.quality!=='cinema'||model.view!=='shot'||model.pipeline!=='physical'){
        if(accumulator){accumulator.dispose();accumulator=null;}
        if(opticalLayer){opticalLayer.dispose();opticalLayer=null;}
      }
      triangles=drawScene(frame,time,width,height,output,null,subject);
    }
    // Do not replace an already antialiased viewport with the first
    // isolated sample. Show the first resolved pass after the second draw.
    if(refine&&refine.index===0)return {width,height,time,triangles,samples:1,refining:true};
    const source=cinema?accumulator.buffer:target;
    if(model.pipeline==='physical'&&target.depthTexture&&!subject){
      optics??=createInteriorOptics(daylight);
      const camera=accumulating?antialias.view:output||model.view==='shot'?shot:orbit;
      const fog=integrate?null:mist(model,camera,ambient,width,height,output);
      if(model.wash>0){
        inkPress??=createInkPress(air);
        inkPress.film.setSize(width,height);
      }
      const destination=model.wash>0?inkPress.film:accumulating?antialias.current:null;
      optics.draw(renderer,source,target.depthTexture,camera,key,model,ambient,fog,projector,destination,integrate?2:0,liveFrame);
      if(accumulating)antialias.draw(renderer,target.depthTexture);
      if(model.wash>0)inkPress.draw(renderer,target.depthTexture,camera,model,projector,printDistance,response.pigment(),ambient,key,time);
    }else post.draw(renderer,source,model,time,!subject && (output || model.view==='shot'));
    return {width,height,time,triangles,...(stageShown?{stage:true}:transport&&stageReason?{stageReason}:{}),samples:refine?refine.index+1:samples?.length||1,
      ...(refine&&{refining:refine.index+1<refine.count}),...(liveFrame&&{live:true,level:detailLevel,reusedShadow}),...(accumulating&&{temporal:antialias.samples()})};
  }

  // Proof sheets can flag obvious framing errors without a second render.
  // These are projected bounds, not a claim that a subject is unoccluded.
  function coverage(ids) {
    const vp=new THREE.Matrix4().multiplyMatrices(shot.projectionMatrix,shot.matrixWorldInverse);
    const frustum=new THREE.Frustum().setFromProjectionMatrix(vp);
    const values=[];
    for(const id of ids) {
      const group=parts.get(id)?.group;
      if(!group?.visible)continue;
      const box=new THREE.Box3().setFromObject(group,true);
      if(!frustum.intersectsBox(box)){values.push({id,inside:false,height:0});continue;}
      const lo=box.min.toArray(),hi=box.max.toArray();
      const point=new THREE.Vector3();
      let l=1,r=-1,b=1,t=-1,partial=false;
      for(let j=0;j<8;j++) {
        point.fromArray(lo.map((n,k)=>j&(1<<k)?hi[k]:n));
        point.project(shot);
        if (point.z<-1||point.z>1)partial=true;
        l=Math.min(l,point.x);r=Math.max(r,point.x);
        b=Math.min(b,point.y);t=Math.max(t,point.y);
      }
      const height=Math.max(0,(Math.min(1,t)-Math.max(-1,b))*.5);
      values.push({id,inside:true,partial:partial||l< -1||r>1||b< -1||t>1,height:Number(height.toFixed(3))});
    }
    return values;
  }

  async function glb(model,only=null,origin=null) {
    const {include,anchor}=meshSelection(model,only,origin);
    sync(model,model.seconds);
    const group=new THREE.Group();
    group.name='Modeling';
    const count=include.length;
    const bake=createMaterialBake(renderer,!!only&&count===1);
    try {
      for(const obj of include){
        const copy=bakeActor(parts.get(obj.id).group,obj.type==='asset'?undefined:bake.prepare,obj.type==='asset');
        group.add(copy);
      }
      group.updateMatrixWorld(true);
      const pivot=new THREE.Vector3();
      if(anchor!=='world'){
        const bounds=new THREE.Box3().setFromObject(group,true);
        if(bounds.isEmpty())throw Error('选件没有可保存的网格。');
        bounds.getCenter(pivot);
        if(anchor==='base')pivot.y=bounds.min.y;
        // One shared offset preserves all relative transforms. Never
        // recenter each child independently or edit the live parent.
        for(const child of group.children)child.position.sub(pivot);
        group.updateMatrixWorld(true);
      }
      const {GLTFExporter}=await import('three/examples/jsm/exporters/GLTFExporter.js');
      const reuse=shareStaticStreams(group);
      const exporter=new GLTFExporter().register(portablePBR).register(stableImageStreams(reuse));
      const bytes=await exporter.parseAsync(group,{binary:true,onlyVisible:true,trs:true});
      const name=only?include[0].name+(count>1?'等'+count+'件':''):'建模场景';
      return {bytes,count,reuse,name,selection:{objects:include.map(o=>o.id),origin:anchor,pivot:pivot.toArray()}};
    }finally{bake.dispose();}
  }
  return {
    releaseStage,
    motionReady(){
      for(const part of parts.values())if(part.motionRig?.pending())return true;
      return false;
    },
    cancelGrab:grab.cancel,commitGrab:grab.commit,clearGrab:grab.clear,
    displayLimit:Math.min(renderer.capabilities.maxTextureSize,renderer.getContext().getParameter(renderer.getContext().MAX_RENDERBUFFER_SIZE)),
    pixels,workPoint,frameParts,landHit,prepareSun,heavy:()=>heavy,interacting:()=>navigating||manipulating||grab.dragging(),
    measureNew:measurePart,
    setGuide(value){
      guide=value;drafting.set(value,orbit,controls.target);press=null;
      gizmo.enabled=!guide&&!locked&&lastCamera===orbit&&!!gizmo.object;
      request();
    },
    projectWork(point){return new THREE.Vector3(...point).project(lastCamera).toArray();},
    proofHit:(x,y)=>response.pickForProof(parts,shot,x,y),
    landscape:id=>parts.get(id)?.landscape,
    align(axis,side){if(!guide&&!locked)controls.align(axis,side);},
    response,anchor:id=>parts.get(id)?.group.position.toArray(),visibility:id=>qa.check(shot,id),render,glb,focus,dimensions,worldBounds,pose,setOrbit,defaultOrbit,coverage,
    setLocked(value){locked=value;controls.enabled=!locked&&lastCamera===orbit;gizmo.enabled=controls.enabled&&!guide&&!!gizmo.object;},
    setMode(mode){gizmo.setMode(mode);request();},
    setWire(value){showWire=!!value;request();},
    setGrid(value){showGrid=!!value;request();},
    setIsolation(value){solo=!!value;request();},
    read(width,height) {
      const pixels=new Uint8Array(width*height*4);
      const gl=renderer.getContext();
      gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      return pixels;
    },
    stats(){return {shapeStats,materialPairs:packedMaps.stats(),surfaceField:field?.stats(),receivers:receivers.stats(),coverWindow:visibility.stats(),rigs:[...parts.values()].flatMap(p=>p.rigStats?[p.rigStats()]:[]),shadowLayers:layeredSun?.stats(),motion:[...parts.values()].flatMap(p=>p.motionRig?[p.motionRig.stats()]:[]),mirror:world.reflectionStats(),skyField:daylight.stats(),terrain:[...parts.values()].flatMap(p=>p.landscape?[p.landscape]:[]),lightCache:{status,active:!!projector},touch:response.stats(),dynamics:dynamics?.stats(),objects:parts.size,geometries:renderer.info.memory.geometries,textures:renderer.info.memory.textures,
      orbit:pose(),posePoints:grab.stats(),mode:gizmo.getMode(),wire:showWire,grid:showGrid,solo,orthographic:drafting.active() };},
    dispose(){
      canvas.removeEventListener('pointerdown',down);canvas.removeEventListener('pointerup',pick);
      lightCache?.dispose();response.dispose();drafting.dispose();grab.dispose();controls.dispose();gizmo.detach();gizmo.dispose();gizmo.removeFromParent();
      packedMaps.dispose();releaseStage();receivers.dispose();visibility.dispose();pixels.dispose();antialias?.dispose();daylight.dispose();stage.dispose();world.dispose();waterMirrors.dispose();irradiance.dispose();qa.dispose();medium?.dispose();inkPress?.dispose();wind?.dispose();optics?.dispose();post.dispose();accumulator?.dispose();opticalLayer?.dispose();idleSurface?.dispose();target.dispose();key.shadow.dispose();wire.dispose();
      parts.forEach(releasePart);parts.clear();
      disposeTree(content);disposeTree(floor);disposeTree(grid);renderer.dispose();
    }
  };
}
