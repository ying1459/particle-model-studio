import * as THREE from 'three';
import './neural-assets.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { seedSequence, shutterSamples } from '../core/modeling-recipe.js';
import { createIrradiance } from './irradiance.js';
import { createVisibilityCheck } from './visibility-check.js';
import { createInkPress } from './ink-press.js';
import { windVolume } from './wind-volume.js';
import { createInteriorOptics } from './interior-optics.js';
import { createWaterMirrors } from './water-patch.js';
import { createShore } from './shore.js';
import { sampleShot } from '../core/shot-curves.js';
import { shotAt, linkTracks } from '../core/scene-motion.js';
import { createMaterialBake, portablePBR } from './bake-surfaces.js';
import { bakeActor } from './glb-actor.js';
import { buildObject, disposeTree, releasePart } from './objects.js';
import { createDynamics, dynamicKey } from './dynamics.js';
import { createLocalVolumes } from './local-volumes.js';
import { createSurfaceResponse } from './surface-response.js';
import { cacheStatus } from '../core/light-cache.js';
import { createLightCache } from './light-cache.js';
import { partSignature } from './scene-instances.js';
import { createPenumbra } from './penumbra.js';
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
  const leaves=willow();
  const uniforms={ image:{value:null},foliage:{value:leaves},opacity:{value:0},
    settings:{value:new THREE.Vector4()},resolution:{value:new THREE.Vector2()} };
  const material=new THREE.ShaderMaterial({
    uniforms,depthTest:false,depthWrite:false,
    vertexShader:`varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader:`varying vec2 v;uniform sampler2D image,foliage;
      uniform float opacity;uniform vec4 settings;uniform vec2 resolution;
      float hash(vec2 p){return fract(52.982*fract(dot(p,vec2(.06711056,.00583715))));}
      void main(){
        vec2 footprint=vec2(.68 / resolution.x,.7 / resolution.y)*clamp(resolution.x/1280.,1.,2.8);
        vec3 raw=texture2D(image,v).rgb;
        // Soft optical diffusion is strongest in distant mountains and lights,
        // not on object handles or the sharp foreground.
        if (opacity>=0.) {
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
      uniforms.opacity.value=shot && recipe.environment ? recipe.branch : -1;
      uniforms.settings.value.set(recipe.exposure,Math.floor(time*recipe.fps),time*recipe.wind,
        recipe.travel*(time/recipe.duration-.5)*.022);
      renderer.setRenderTarget(null);
      renderer.render(scene,camera);
    },
    dispose(){leaves.dispose();disposeTree(plane);}
  };
}

// Linear-light accumulation stays on the GPU. Only the finished frame crosses IPC.
function createAccumulator() {
  const buffer=new THREE.WebGLRenderTarget(16,16,{type:THREE.HalfFloatType,depthBuffer:false});
  const quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
    uniforms:{ source:{value:null} },
    depthTest:false,depthWrite:false,transparent:true,blending:THREE.AdditiveBlending,
    vertexShader:'varying vec2 coord;void main(){coord=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:'varying vec2 coord;uniform sampler2D source;void main(){gl_FragColor=vec4(texture2D(source,coord).rgb*.25,1.);}'
  }));
  const scene=new THREE.Scene(),camera=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  scene.add(quad);
  return {
    buffer,
    accumulate(renderer,source,first) {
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
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  renderer.setPixelRatio(1);
  const scene=new THREE.Scene();
  scene.background=new THREE.Color('#191f2a');
  const shot=new THREE.PerspectiveCamera(22,2,.08,1450);
  const orbit=new THREE.PerspectiveCamera(42,2,.04,1450);
  const controls=new OrbitControls(orbit,canvas);
  controls.minDistance=.45;controls.maxDistance=220;
  controls.maxPolarAngle=Math.PI*.497;
  controls.enableDamping=false;
  controls.enabled=false;
  const gizmo=new TransformControls(orbit,canvas);
  gizmo.visible=false;
  gizmo.enabled=false;
  gizmo.setSize(.85);
  scene.add(gizmo);
  const content=new THREE.Group();
  scene.add(content);
  const floor=new THREE.Mesh(new THREE.PlaneGeometry(420,420), new THREE.MeshStandardMaterial({
    color:0x484e58,roughness:.86
  }));
  floor.rotation.x=-Math.PI*.5;
  floor.position.y=-.003;
  floor.receiveShadow=true;
  const qa=createVisibilityCheck(renderer,scene,content,floor);
  const grid=new THREE.GridHelper(48,48,0x9baec1,0x5e6f7d);
  grid.position.y=.003;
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
  const penumbra=createPenumbra();
  const stage=createLightStage({renderer,scene,key,hemi,floor});
  penumbra.attach(floor);
  const world=createShore(scene);
  const waterMirrors=createWaterMirrors(scene);
  const irradiance=createIrradiance(renderer,scene);
  const post=filmPass();
  let accumulator,optics,medium,lightCache,projector,inkPress,status='none',printDistance=1;
  const target=new THREE.WebGLRenderTarget(16,16,{type:THREE.HalfFloatType,depthBuffer:true,samples:2});
  const wire=new THREE.MeshBasicMaterial({wireframe:true,color:0x95bbb9});
  const ray=new THREE.Raycaster();
  const pointer=new THREE.Vector2();
  const parts=new Map();
  let dynamics,simKey;
  let previous=null,lastCamera=shot,locked=false,manipulating=false,press=null;
  let showWire=false, showGrid=true,solo=false,initialized=false,selected='';
  const request=()=>hooks.redraw?.();
  let wind;
  const air=()=>wind??=windVolume();
  const response=createSurfaceResponse(scene,canvas,request,air);
  controls.addEventListener('change',request);
  controls.addEventListener('end',()=>{
    if (!locked && controls.enabled && !manipulating) hooks.orbit?.(pose());
  });
  gizmo.addEventListener('dragging-changed',e=>{
    manipulating=e.value;
    controls.enabled=!e.value&&!locked;
    if(e.value) { press=null;hooks.dragStart?.(); }
    else hooks.dragEnd?.();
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
  function pose() {return {position:orbit.position.toArray(),target:controls.target.toArray()};}
  function setOrbit(value) {
    orbit.position.fromArray(value.position);controls.target.fromArray(value.target);
    controls.update();initialized=true;
  }
  function defaultOrbit(model) {
    return model.environment ? {position:[-5.9,5.1,10.6],target:[-3.45,2,-.4]} :
      {position:[3.25,2.69,4.6],target:[0,.65,0]};
  }
  function focus(id) {
    const node=parts.get(id);
    if(!node || !node.group.visible) return;
    const bounds=new THREE.Box3().setFromObject(node.group,true);
    const center=bounds.getCenter(new THREE.Vector3());
    const size=bounds.getSize(new THREE.Vector3());
    const offset=orbit.position.clone().sub(controls.target).normalize();
    const distance=Math.max(1.2,Math.max(size.x/Math.min(orbit.aspect,1.95),size.y,size.z*.71)*1.94);
    setOrbit({target:center.toArray(),position:center.clone().addScaledVector(offset,distance).toArray()});
    return pose();
  }
  function worldBounds(id){
    const root=parts.get(id)?.group;
    if(!root)return null;
    const box=new THREE.Box3().setFromObject(root,true);
    if(box.isEmpty())return null;
    return {min:box.min.toArray(),max:box.max.toArray()};
  }
  function dimensions(id){
    const box=worldBounds(id);
    return box?box.max.map((v,i)=>v-box.min[i]):null;
  }
  const down=e=>{if(!locked && !manipulating && e.button===0)press=[e.clientX,e.clientY];};
  const pick=e=>{
    if (response.pinning()){press=null;return;}
    if (!press || locked || manipulating || Math.hypot(e.clientX-press[0],e.clientY-press[1])>4) return;
    press=null;
    const rect=canvas.getBoundingClientRect();
    pointer.set((e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2);
    ray.setFromCamera(pointer,lastCamera);
    const hit=ray.intersectObjects(content.children.filter(node=>node.visible),true)
      .find(item=>item.object.isMesh && !item.object.userData.helper);
    if(!hit)return;
    let owner=hit.object;
    while(owner&&!owner.userData.modelId)owner=owner.parent;
    if (owner) hooks.select?.(owner.userData.modelId);
  };
  canvas.addEventListener('pointerdown',down);
  canvas.addEventListener('pointerup',pick);

  function sync(model, time) {
    linkTracks(model);
    const valid=new Set(model.objects.map(o=>o.id));
    for(const [id,part] of parts) if(!valid.has(id)){
      if(gizmo.object===part.group)gizmo.detach();
      response.detach(id);releasePart(part);parts.delete(id);
    }
    for (const o of model.objects) {
      let part=parts.get(o.id);
      const asset=o.asset ? hooks.asset?.(o.asset) : null;
      const signature=partSignature(o,model);
      if (part?.signature!==signature || part?.asset!==asset) {
        if (part) {
          if(gizmo.object===part.group)gizmo.detach();
          response.detach(o.id);releasePart(part);
        }
        part=buildObject(o,asset,model);
        part.asset=asset;
        if(!asset||o.sculpt?.enabled)penumbra.attach(part.group);
        content.add(part.group);
        parts.set(o.id,part);
        part.signature=signature;
      }
      if(!manipulating || gizmo.object!==part.group)part.setTransform(o,time,model.pace);
      part.update(o,time,model);
      if(part.asset)part.group.updateMatrixWorld(true);
    }
    const nextKey=dynamicKey(model);
    if(nextKey!==simKey){
      dynamics=nextKey?createDynamics(model,parts):null;
      simKey=nextKey;
    }
    dynamics?.apply(parts,time);
    selected=model.selected;
    world.update(model,time);
    floor.visible=!model.environment;
    const next=parts.get(selected)?.group;
    if (next?.visible && gizmo.object!==next) gizmo.attach(next);
    if (!next?.visible && gizmo.object)gizmo.detach();
    if (!initialized) setOrbit(model.orbit || defaultOrbit(model));
  }

  function drawScene({model,ambient,contact},time,width,height,output,offset=null,subject='') {
    const isShot=output || model.view==='shot';
    status=cacheStatus(model);
    // The source rays are on a fixed sensor grid. Keep temporal shutter
    // sampling, but do not slide that grid across depth edges each subframe.
    const registered=isShot&&!subject&&status==='ready'&&Math.abs(width/height-model.width/model.height)<.012;
    if(registered)offset=null;
    const samples=offset ? 0 : output && (model.quality==='fine'||registered&&model.quality==='cinema') ? 4 : 2;
    sync(model,time);
    const cards=value=>{
      for(const o of model.objects)if(o.sculpt?.style==='sheet')parts.get(o.id).group.traverse(n=>{
        if(n.userData.mediumCard)n.material.uniforms.uTime.value=value;
      });
    };
    if(ambient!==time)cards(ambient);
    const inspectId=subject || selected;
    const isolation=(subject || (solo && !isShot)) && parts.get(inspectId)?.group.visible;
    if (subject && !isolation) throw Error('检查部件不存在或已隐藏。');
    let groundY=0,subjectBox=null;
    if (isolation) {
      for (const [id,part] of parts) part.group.visible=id===inspectId;
      const isolated=parts.get(inspectId).group;
      subjectBox=new THREE.Box3().setFromObject(isolated,true);
      const base=model.objects.find(o=>o.id===inspectId);
      groundY=['asset','walker'].includes(base?.type)?isolated.position.y:subjectBox.min.y;
      world.update({ environment:false },time);
    }
    floor.visible=(!model.environment&&model.floor!==false)||!!isolation;
    floor.position.y=groundY-.004;
    grid.position.y=groundY+.002;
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
    const camera=isShot?shot:orbit;
    if (!output) lastCamera=camera;
    const physical=model.pipeline==='physical'&&!subject&&(!showWire||isShot);
    const size=width+'x'+height+'/'+samples+'/'+physical;
    if (previous!==size) {
      previous=size;
      renderer.setSize(width,height,false);
      if (target.samples!==samples||!!target.depthTexture!==physical) {
        target.dispose();
        target.depthTexture=physical?new THREE.DepthTexture(width,height,THREE.UnsignedIntType):null;
      }
      target.samples=samples;
      target.setSize(width,height);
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
      isShot?new THREE.Vector3().fromArray(transform.target):controls.target;
    printDistance=camera.position.distanceTo(attention);
    stage.light(model,!!isolation,camera,attention);
    penumbra.update(model,key,physical&&!isolation);
    controls.enabled=!locked&&!manipulating&&!isShot;
    gizmo.enabled=!locked&&!isShot&&!!gizmo.object;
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
          model.environment?()=>world.reflect(renderer,camera,width,height):null);
        projector.calibrate(renderer,camera,target,scene,parts.get(projector.cache.target).group);
        cards(ambient);
      }
    }
    response.update(parts,model,camera,height,contact,{output,projector,disabled:!!subject||!isShot&&(showWire||manipulating)});
    // Refresh shadows only once; the reflection and direct views share them.
    renderer.shadowMap.autoUpdate=false;
    renderer.shadowMap.needsUpdate=true;
    irradiance.update(model,parts,world,time,!!isolation);
    waterMirrors.reflect(renderer,camera,width,height,parts,model,
      model.environment&&!isolation?()=>world.reflect(renderer,camera,width,height):null);
    grid.visible=!isShot&&showGrid;
    gizmo.visible=gizmo.enabled;
    if (showWire && !isShot) {
      content.traverse(node=>{
        if (node.isMesh) {node.userData.solid=node.material;node.material=wire;}
      });
    }
    renderer.setRenderTarget(target);
    let triangles;
    try { triangles=response.render(renderer,camera,target,projector,physical?model.wash:0,output); }
    finally {
      renderer.setRenderTarget(null);
      if(showWire && !isShot)content.traverse(node=>{
        if(node.userData.solid){node.material=node.userData.solid;delete node.userData.solid;}
      });
    }
    return triangles;
  }

  function render(document,time,width,height,{output=false,subject='',ambient:clock=time}={}) {
    const frame=sampleShot(document,time,clock);
    const {model,ambient}=frame;
    const cinema=output&&model.quality==='cinema';
    let triangles=0;
    response.beginFrame(cinema?4:1);
    if (cinema) {
      accumulator ||= createAccumulator();
      for (const [i,offset] of shutterSamples(model,time).entries()) {
        triangles=drawScene(sampleShot(document,offset.time),offset.time,width,height,true,offset,subject);
        accumulator.accumulate(renderer,target,i===0);
      }
    } else {
      if (accumulator) {accumulator.dispose();accumulator=null;}
      triangles=drawScene(frame,time,width,height,output,null,subject);
    }
    const source=cinema?accumulator.buffer:target;
    if(model.pipeline==='physical'&&target.depthTexture&&!subject){
      optics??=createInteriorOptics();
      const camera=output||model.view==='shot'?shot:orbit;
      let fog=null;
      if((!projector||model.rayLight<1)&&model.volumes?.length&&!(solo&&model.view!=='shot'&&!output)){
        medium??=createLocalVolumes();
        fog=medium.render(renderer,model,target.depthTexture,camera,key,stage.brightestSpot(),ambient,width,height,output);
      }
      if(model.wash>0){
        inkPress??=createInkPress(air);
        inkPress.film.setSize(width,height);
      }
      optics.draw(renderer,source,target.depthTexture,camera,key,model,ambient,fog,projector,model.wash>0?inkPress.film:null);
      if(model.wash>0)inkPress.draw(renderer,target.depthTexture,camera,model,projector,printDistance,response.pigment(),ambient,key,time);
    }else post.draw(renderer,source,model,time,!subject && (output || model.view==='shot'));
    return {width,height,time,triangles,samples:cinema?4:1};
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

  async function glb(model,only=null) {
    sync(model,model.seconds);
    const group=new THREE.Group();
    group.name='Modeling';
    const include=model.objects.filter(o=>o.visible&&(!only||o.id===only));
    if (!include.length) throw Error('请先选择一个可见部件。');
    const count=include.length;
    const bake=createMaterialBake(renderer,!!only);
    try {
      for(const obj of include){
        const copy=bakeActor(parts.get(obj.id).group,obj.type==='asset'?undefined:bake.prepare);
        group.add(copy);
      }
      if (only) {
        const center=new THREE.Box3().setFromObject(group).getCenter(new THREE.Vector3());
        group.children[0].position.sub(center);
      }
      group.updateMatrixWorld(true);
      const {GLTFExporter}=await import('three/examples/jsm/exporters/GLTFExporter.js');
      const exporter=new GLTFExporter().register(portablePBR);
      const bytes=await exporter.parseAsync(group,{binary:true,onlyVisible:true,trs:true});
      return { bytes, count, name:only ? include[0].name : '建模场景' };
    }finally{bake.dispose();}
  }
  return {
    response,anchor:id=>parts.get(id)?.group.position.toArray(),visibility:id=>qa.check(shot,id),render,glb,focus,dimensions,worldBounds,pose,setOrbit,defaultOrbit,coverage,
    setLocked(value){locked=value;controls.enabled=!locked&&lastCamera===orbit;gizmo.enabled=controls.enabled&&!!gizmo.object;},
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
    stats(){return { lightCache:{status,active:!!projector},touch:response.stats(),dynamics:dynamics?.stats(),objects:parts.size,geometries:renderer.info.memory.geometries,textures:renderer.info.memory.textures,
      mode:gizmo.getMode(),wire:showWire,grid:showGrid,solo };},
    dispose(){
      canvas.removeEventListener('pointerdown',down);canvas.removeEventListener('pointerup',pick);
      lightCache?.dispose();response.dispose();controls.dispose();gizmo.detach();gizmo.dispose();gizmo.removeFromParent();
      stage.dispose();world.dispose();waterMirrors.dispose();irradiance.dispose();qa.dispose();medium?.dispose();inkPress?.dispose();wind?.dispose();optics?.dispose();post.dispose();accumulator?.dispose();target.dispose();key.shadow.dispose();wire.dispose();
      parts.forEach(releasePart);parts.clear();
      disposeTree(content);disposeTree(floor);disposeTree(grid);renderer.dispose();
    }
  };
}
