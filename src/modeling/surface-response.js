import * as THREE from 'three';
import { EMISSION_TICKS } from '../core/grain-history.js';
import { createContactField, CONTACTS } from '../core/surface-response.js';
import { shotAt } from '../core/scene-motion.js';
import { createContactPicker, rigid } from './mesh-contact.js';
import { surfaceSeeds, streamGeometry, takeBounds } from './surface-seeds.js';
import { projectEmissions } from './contact-footprint.js';
import { dustFragment,dustVertex } from './contact-dust.js';
import { createStrands } from './contact-strands.js';
import { createImprint } from './contact-imprint.js';
import { weaveVertex, weaveFragment } from './contact-weave.js';
import { installErosion, grainFragment, grainVertex } from './contact-shaders.js';

const white=new THREE.Color(0xffffff);
function contactSurface(scene,root,settings,getWind){
  const live=createContactField(),tape=createContactField();
  const cloud=new THREE.Group();
  const shared={
    uSolidDepth:{value:null},uContactSoft:{value:0},
    uContactDust:{value:false},uPrint:{value:0},uPrintLight:{value:0},uRestArea:{value:1},uPatina:{value:new THREE.Vector4()},
    uHistory:{value:null},uFlight:{value:new THREE.Vector3()},uWind:{value:null},
    uCameraToHome:{value:new THREE.Matrix4()},uRay:{value:new THREE.Matrix4()},
    uFirst:{value:null},uFar:{value:null},uRadiance:{value:null},
    uContactSilk:{value:false},uContactCrests:{value:new Float32Array(2*CONTACTS)},uContactDensity:{value:new THREE.Vector2()},
    uContactTear:{value:new THREE.Vector4()},
    uContactFold:{value:new THREE.Vector4()},uContactGrain:{value:new THREE.Vector3()},
    uContactSites:{value:Array.from({length:CONTACTS},()=>new THREE.Vector4())},
    uContactLocal:{value:new THREE.Matrix4()},uContactLens:{value:new THREE.Matrix4()},
    uContactCount:{value:0},uContactClock:{value:0},
    uContactWake:{value:new THREE.Vector3()},
    uContactAxis:{value:new THREE.Vector3()},uContactUp:{value:new THREE.Vector3()},
    uContactFire:{value:new THREE.Color()},uContactEcho:{value:new THREE.Color()},
    uContactBody:{value:new THREE.Vector4()},uContactFlow:{value:new THREE.Vector4()},uContactSheen:{value:new THREE.Vector4()}
  };
  let displayed=null,warmed=null,focusBounds=null,focused=null;
  let area=0,faces=0,soft=0,samples,grains,ribbons,strands,imprint,sensor,motion;
  const originals=new Map(),copies=new Map();
  function customize(original){
    if(!copies.has(original)){
      const m=original.clone();
      m.onBeforeCompile=original.onBeforeCompile;
      m.customProgramCacheKey=original.customProgramCacheKey;
      installErosion(m,shared);
      copies.set(original,m);
    }
    return copies.get(original);
  }
  const depth=new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking});
  installErosion(depth,shared,true);
  const radial=new THREE.MeshDistanceMaterial();
  installErosion(radial,shared,true);
  function makeShader(lines,silk,dust=false,projected=false){
    const defines=dust?{CONTACT_WEAVE:1,...(projected&&{CONTACT_SENSOR:1})}:
      silk?{CONTACT_WEAVE:1,...(lines&&{CONTACT_STRANDS:1})}:lines?{CONTACT_LINES:1}:{};
    return new THREE.ShaderMaterial({uniforms:shared,defines,
      vertexShader:dust?dustVertex:silk?weaveVertex:grainVertex,
      fragmentShader:dust?dustFragment:silk?weaveFragment:grainFragment,
      side:silk&&lines?THREE.DoubleSide:THREE.FrontSide,forceSinglePass:true,
      depthTest:true,depthWrite:false,transparent:true,
      blending:silk||dust?THREE.CustomBlending:THREE.AdditiveBlending,
      blendSrc:THREE.OneFactor,blendDst:THREE.OneMinusSrcAlphaFactor,blendEquation:THREE.AddEquation});
  }
  function transport(mode){
    if(grains&&motion===mode)return;
    if(grains){
      // Switching transport preserves all home buffers and the hit index.
      for(const item of [grains,ribbons,sensor])if(item){
        cloud.remove(item);item.material.dispose();
        if(item===ribbons)item.geometry.dispose();
      }
      ribbons=sensor=strands=null;
    }
    motion=mode;
    const silk=mode==='silk',dust=mode==='dust';
    shared.uContactSilk.value=silk;shared.uContactDust.value=dust;
    grains=new THREE.Points(samples.geometry,makeShader(false,silk,dust));
    if(dust){
      sensor=new THREE.Points(samples.geometry,makeShader(false,false,true,true));
    }else{
      strands=silk?createStrands(samples):null;
      const material=makeShader(true,silk);
      ribbons=silk?new THREE.Mesh(strands.geometry,material):
        new THREE.LineSegments(streamGeometry(samples.geometry),material);
    }
    for(const item of [grains,ribbons,sensor])if(item){
      item.renderOrder=item===grains&&silk?19:18;item.frustumCulled=false;cloud.add(item);
    }
  }
  function traceEdges(options){
    const trace=!!strands&&options.imprint>0&&options.erosion>0;
    if(trace&&!imprint){
      imprint=createImprint(root,samples,shared);
      imprint.frustumCulled=false;imprint.renderOrder=17;
      cloud.add(imprint);
    }
    if(imprint)imprint.visible=trace;
  }
  function prepare(){
    if(samples)return;
    samples=surfaceSeeds(root,settings.count,settings.seed);
    area=samples.area;faces=samples.faces;
    transport(settings.motion);
    traceEdges(settings);
    cloud.visible=false;
    cloud.matrixAutoUpdate=false;
    scene.add(cloud);
    root.traverse(mesh=>{
      if(!rigid(mesh))return;
      originals.set(mesh,[mesh.material,mesh.customDepthMaterial,mesh.customDistanceMaterial]);
      mesh.material=Array.isArray(mesh.material)?mesh.material.map(customize):customize(mesh.material);
      mesh.customDepthMaterial=depth;
      mesh.customDistanceMaterial=radial;
    });
  }
  function set(camera,height,options,field,clock,projector,model){
    displayed=field;
    const n=field?.nodes.length||0;
    const history=options.motion==='dust'?field?.history:null;
    cloud.visible=options.motion==='dust'?!!history?.active:n>0;
    soft=cloud.visible?options.softness*options.radius*root.matrixWorld.getMaxScaleOnAxis()*.42:0;
    shared.uContactCount.value=n;
    if(samples&&motion!==options.motion)transport(options.motion);
    if(!n&&!cloud.visible)return;
    const inv=shared.uContactLocal.value.copy(root.matrixWorld).invert();
    cloud.matrix.copy(root.matrixWorld);cloud.matrixWorldNeedsUpdate=true;
    if(ribbons)ribbons.visible=options.threads>.001;
    traceEdges(options);
    const axis=shared.uContactAxis.value;
    camera.getWorldDirection(axis).negate().transformDirection(inv);
    shared.uContactUp.value.setFromMatrixColumn(camera.matrixWorld,1).transformDirection(inv);
    for(const [i,item] of field.nodes.entries()){
      shared.uContactSites.value[i].set(...item.p,Math.min(1,item.x));
      shared.uContactCrests.value[2*i]=item.front.x;
      shared.uContactCrests.value[2*i+1]=item.elapsed;
    }
    if(strands||sensor){
      const angle=options.bearing*Math.PI/180;
      // Supply the same main-lens basis to the mirror and beauty passes.
      shared.uContactLens.value.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(root.matrixWorld);
      const density=options.count*options.radius*options.radius/area;
      const gain=THREE.MathUtils.clamp(Math.pow(460/density,.68),.06,2.6);
      shared.uContactFold.value.set(Math.cos(angle),Math.sin(angle),sensor?options.framing:options.balance,options.breadth);
      const up=shared.uContactUp.value;
      shared.uContactTear.value.set(up.x,up.y,up.z,options.tear);
      shared.uContactGrain.value.set(gain,options.imprint,options.eddy);
      if(sensor&&history){
        shared.uWind.value=getWind();
        let texture=shared.uHistory.value;
        if(!texture){
          texture=new THREE.DataTexture(new Float32Array(EMISSION_TICKS*12),EMISSION_TICKS,3,THREE.RGBAFormat,THREE.FloatType);
          shared.uHistory.value=texture;
        }
        texture.image.data.set(history.data);
        texture.needsUpdate=true;
        shared.uFlight.value.set(1080*1080*camera.aspect/options.count,options.lifetime,options.inertia);
        const rays=projector?.rays;
        let emitter=samples;
        if(!rays&&field===tape&&model.curves?.touchTime&&model.camera?.keys?.length){
          const box=takeBounds(options,axis);
          if(box&&(!focusBounds||!box.equals(focusBounds))){
            focused?.geometry.dispose();
            focused=surfaceSeeds(root,settings.count,settings.seed,box);
            focusBounds=box;
          }
          if(box&&focused)emitter=focused;
        }
        grains.geometry=emitter.geometry;
        shared.uRestArea.value=emitter.area/options.count;
        grains.visible=!rays;
        sensor.visible=!!rays;
        shared.uPatina.value.set(options.strata,options.inheritance,options.shards,options.cohesion);
        if(rays){
          projectEmissions(texture.image.data,shared.uContactLens.value,axis,options.radius,options.depth);
          shared.uFirst.value=rays.front;shared.uFar.value=rays.back;
          shared.uRadiance.value=rays.radiance;
          shared.uRay.value.copy(camera.projectionMatrixInverse);
          shared.uCameraToHome.value.multiplyMatrices(inv,camera.matrixWorld);
        }
      }else if(strands)strands.gather(shared.uContactSites.value,n,axis,options.radius,options.depth);
      shared.uContactDensity.value.set(sensor?options.unfold:strands?.gain??1,options.ink);
    }
    shared.uContactWake.value.set(...field.wake.map(s=>s.x)).multiplyScalar(options.inertia);
    shared.uContactClock.value=history?field.clock:clock;
    const wash=sensor&&model.pipeline==='physical'?model.wash:0;
    shared.uPrintLight.value=wash>0?model.washBlack*model.washRelief:0;
    shared.uContactFire.value.set(options.fire).lerp(white,wash);
    shared.uContactEcho.value.set(options.echo).lerp(white,wash);
    shared.uContactBody.value.set(options.radius,1/options.depth,options.erosion,options.noise);
    shared.uContactFlow.value.set(options.scatter,options.twist,options.lift,options.flow);
    const gain=THREE.MathUtils.lerp(options.glow,.27*options.ink,wash);
    shared.uContactSheen.value.set(options.size,gain,options.threads,height);
  }
  function warm(renderer,camera,projected){
    const points=projected?sensor:grains;
    if(!sensor||!points||points===warmed)return;
    // Queue the selected transport while the rest of the scene is still
    // loading, rather than blocking input when its first grain appears.
    shared.uWind.value=getWind();
    renderer.compile(points,camera,scene.parent||scene);
    renderer.compile(points,camera,scene);
    warmed=points;
  }
  function dispose(){
    for(const [mesh,entry] of originals){
      [mesh.material,mesh.customDepthMaterial,mesh.customDistanceMaterial]=entry;
    }
    originals.clear();
    for(const m of copies.values())m.dispose();
    copies.clear();depth.dispose();radial.dispose();shared.uHistory.value?.dispose();
    for(const child of cloud.children){
      child.material.dispose();
      if(child!==grains&&child!==sensor)child.geometry.dispose();
    }
    samples?.geometry.dispose();focused?.geometry.dispose();
    cloud.removeFromParent();
  }
  return {root,count:settings.count,seed:settings.seed,prepare,dispose,live,tape,set,warm,
    get soft(){return soft;},get active(){return cloud.visible;},get dust(){return motion==='dust';},
    printing(value,visible){shared.uPrint.value=value;cloud.visible=visible;},
    setDepth(texture){
      shared.uSolidDepth.value=texture;
      shared.uContactSoft.value=texture?soft:0;
    },
    describe:()=>({area,faces,samples:settings.count,focusedArea:grains?.geometry===focused?.geometry?focused?.area:undefined,active:cloud.visible,sites:shared.uContactCount.value,
      motion,airborne:!!displayed?.history?.active,age:displayed?.clock??0,projected:cloud.visible&&sensor?.visible?settings.count:0,
      strands:cloud.visible&&ribbons?.visible&&strands?strands.geometry.instanceCount:0,
      coverage:cloud.visible&&strands?strands.mass:0,
      creases:imprint?imprint.geometry.attributes.position.count/2:0,
      energy:Math.max(0,...(displayed?.nodes||[]).map(n=>n.x))})};
}

// Only the modeling canvas owns live input. No window-wide pointer tracking,
// timeline mutation, DOM overlay, or screen-space swap of the original model.
export function createSurfaceResponse(scene,canvas,request,getWind){
  const surfaces=new Map(),picker=createContactPicker();
  const overlay=new THREE.Scene();
  scene.add(overlay);
  let depthCopy=null,deposit=null,printed=false,exposureWeight=1;
  const xy=new THREE.Vector2();
  const opening=new THREE.PerspectiveCamera();
  // A remapped take can hang in mid-air while the real lens moves. Lock
  // its basis to the first recorded view: only the final projection moves.
  function transportBasis(model,lens){
    if(!model.curves?.touchTime||!model.camera?.keys?.length)return lens;
    const view=shotAt(model,0);
    opening.position.fromArray(view.position);opening.lookAt(...view.target);
    if(model.filmRoll)opening.rotateZ(THREE.MathUtils.degToRad(model.filmRoll));
    opening.fov=view.fov;opening.aspect=lens.aspect;opening.updateProjectionMatrix();
    opening.projectionMatrix.elements[8]+=2*model.filmShiftX;
    opening.projectionMatrix.elements[9]+=2*model.filmShiftY;
    opening.updateMatrixWorld(true);
    return opening;
  }
  const abort=new AbortController();
  let lastTime=0,point=null,lastHit=null,moving=false,inFlight=false,playhead=0;
  let needed=false,force=false,recording=false,prime=false;
  let pinId='',pinned=null,snapPoint=null,previousHit=null,audition=null;
  // Session-only audition. Never becomes a track or an export input.
  function pin(id=''){
    pinId=id;snapPoint=null;
    pinned=id&&previousHit?.id===id?previousHit:null;
    release();request();
  }
  const bind=(el,type,fn)=>el.addEventListener(type,fn,{signal:abort.signal});
  function release(){
    if(!point&&!force)return;
    point=null;force=false;lastHit=null;
    request();
  }
  function sample(e){
    if(!needed)return;
    if(e.pointerType==='mouse'&&e.buttons)return release();
    const box=canvas.getBoundingClientRect();
    if(!(box.width&&box.height))return;
    point=[(e.clientX-box.left)/box.width*2-1,1-2*(e.clientY-box.top)/box.height];
    force=false;
    request();
  }
  bind(canvas,'pointerenter',sample);
  bind(canvas,'pointermove',sample);
  bind(canvas,'pointerdown',e=>{
    if(pinId&&e.button===0){
      const rect=canvas.getBoundingClientRect();
      if(rect.width>0&&rect.height>0){
        snapPoint=[(e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2];
        request();
      }
    }else if(e.pointerType==='touch')sample(e);
    else release();
  });
  bind(canvas,'pointerup',e=>e.pointerType==='touch'?release():sample(e));
  for(const name of ['pointerleave','pointercancel'])bind(canvas,name,release);
  bind(window,'blur',release);
  bind(document,'visibilitychange',()=>{if(document.hidden)release();});
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)');
  bind(reduced,'change',()=>{if(reduced.matches)release();request();});
  function detach(id){
    if(previousHit?.id===id)previousHit=null;
    const s=surfaces.get(id);
    if(!s)return;
    s.dispose();surfaces.delete(id);picker.clear();
    if(!surfaces.size)release();
  }
  function reset(){
    pinId='';pinned=snapPoint=previousHit=null;
    point=lastHit=null;inFlight=force=recording=false;lastTime=playhead=0;
    for(const s of surfaces.values())s.live.clear();
    picker.clear();
  }
  function update(parts,model,camera,height,time,{output,disabled,projector}){
    const enabled=model.objects.filter(o=>o.touch?.enabled);
    const ids=new Set(enabled.map(o=>o.id));
    for(const id of surfaces.keys())if(!ids.has(id))detach(id);
    if(!output&&pinId&&(!ids.has(pinId)||pinId!==model.selected||model.view!=='shot'))pin();
    needed=ids.size>0;
    if(!needed){inFlight=false;return;}
    const now=performance.now()*.001;
    const dt=lastTime?Math.min(.25,Math.max(0,now-lastTime)):1/60;
    if(!output)lastTime=now;
    const liveEnabled=!output&&!disabled&&(!reduced.matches||force||recording||!!pinId);
    for(const {id,touch} of enabled){
      const part=parts.get(id),s=surfaces.get(id);
      if(s&&(s.root!==part.group||s.count!==touch.count||s.seed!==touch.seed))detach(id);
      if(!surfaces.has(id)){
        surfaces.set(id,contactSurface(overlay,part.group,touch,getWind));
        prime=true;
      }
      if(part.group.visible){
        part.group.updateWorldMatrix(true,true);
        surfaces.get(id).prepare();
      }
    }
    if(prime&&liveEnabled){
      picker.prepare(parts);
      prime=false;
    }
    if(liveEnabled&&(snapPoint||!pinId&&point)){
      for(const part of parts.values())if(part.group.visible)part.group.updateWorldMatrix(true,true);
      const hit=picker.hit(parts,camera,xy.fromArray(snapPoint||point));
      lastHit=hit&&ids.has(hit.id)?hit:null;
      if(lastHit)previousHit=lastHit;
      if(pinId&&lastHit?.id===pinId)pinned=lastHit;
      snapPoint=null;
    }else if(!output)lastHit=null;
    if(liveEnabled&&pinId)lastHit=pinned;
    let active=false;
    if(!output&&liveEnabled)playhead+=moving?dt:0;
    for(const o of enabled){
      const s=surfaces.get(o.id),opt=o.touch;
      const plate=projector?.cache.target===o.id?projector:null;
      const visible=s.root.visible&&!disabled;
      const hit=liveEnabled&&lastHit?.id===o.id?lastHit.point:null;
      if(!output){
        if(liveEnabled&&visible)s.live.step(hit,hit&&!s.live.active?Math.min(dt,.03):dt,opt);
        else s.live.clear();
        active||=s.live.active;
      }
      if(visible&&liveEnabled&&s.live.active)s.set(camera,height,opt,s.live,playhead,plate,model);
      else if(visible&&output&&audition?.id===o.id){
        // A temporary contact uses the actual picked surface but is never
        // recorded on the component or applied to another object's clock.
        const sample={...opt,track:[{time:0,point:audition.point}]};
        s.tape.replay(audition.seconds,sample);
        s.set(camera,height,sample,s.tape,audition.seconds,plate,model);
      }else if(visible&&opt.track?.length&&!recording&&(output||model.view==='shot'&&!point)){
        s.tape.replay(time,opt);
        const basis=opt.motion==='dust'&&!plate?transportBasis(model,camera):camera;
        s.set(basis,height,opt,s.tape,time,plate,model);
      }else s.set(camera,height,opt,null,time);
    }
    if(!output){
      moving=active;
      inFlight=active||!!lastHit;
      if(!active)playhead=0;
    }
  }
  // Mirrors still see the particles. In the main view optionally resolve
  // solid depth first. A separate *linear* texture avoids reading and
  // writing the very same depth attachment (undefined in WebGL).
  function render(renderer,camera,target,lightCache,wash=0,output=false){
    if(!output)for(const [id,s] of surfaces){
      if(s.root.visible)s.warm(renderer,camera,id===lightCache?.cache.target&&!!lightCache?.rays);
    }
    const pigment=wash>0&&target.depthTexture?[...surfaces.values()].filter(s=>s.active&&s.dust):[];
    const traditional=pigment.length?[...surfaces.values()].filter(s=>s.active&&!s.dust):[];
    let separate=!!pigment.length,active=false;
    for(const s of surfaces.values()){
      separate||=!!target.depthTexture&&s.soft>0;
      active||=s.active;
    }
    const autoClear=renderer.autoClear;
    try{
      overlay.visible=!separate&&!lightCache;
      renderer.render(scene,camera);
      const triangles=renderer.info.render.triangles;
      if(lightCache)lightCache.apply(renderer,camera,target);
      if(!active||!separate&&!lightCache)return triangles;
      if(separate){
        if(!depthCopy)depthCopy=createDepthCopy();
        const linear=depthCopy.resolve(renderer,camera,target);
        for(const surface of surfaces.values())surface.setDepth(linear);
      }
      overlay.visible=true;
      if(pigment.length){
        // Deposit mass into separate channels, before tone mapping. Manual
        // testing against the resolved solid depth keeps the back occluded.
        deposit??=new THREE.WebGLRenderTarget(1,1,{depthBuffer:false,type:THREE.HalfFloatType,
          generateMipmaps:true,minFilter:THREE.LinearMipmapLinearFilter});
        deposit.setSize(target.width,target.height);
        const color=renderer.getClearColor(new THREE.Color()),alpha=renderer.getClearAlpha();
        try{
          renderer.autoClear=false;
          for(const s of traditional)s.printing(0,false);
          for(const s of pigment)s.printing(-exposureWeight,true);
          renderer.setRenderTarget(deposit);
          // All shutter samples share a single optical exposure. Clear on
          // the first non-empty subframe, not at each temporal sample.
          if(!printed){renderer.setClearColor(0,0);renderer.clear();}
          renderer.render(overlay,camera);
          printed=true;
        }finally{
          renderer.setClearColor(color,alpha);
          for(const s of traditional)s.printing(0,true);
          for(const s of pigment)s.printing(wash,wash<1);
        }
      }
      renderer.setRenderTarget(target);
      renderer.autoClear=false;
      if(!pigment.length||traditional.length||wash<1)renderer.render(overlay,camera);
      return triangles;
    }finally{
      renderer.autoClear=autoClear;overlay.visible=true;
      for(const s of pigment)s.printing(0,true);
      if(separate)for(const surface of surfaces.values())surface.setDepth(null);
    }
  }
  return {update,render,detach,reset,release,pin,pinning:()=>pinId,
    pickForProof(parts,camera,x,y){return picker.hit(parts,camera,xy.set(x,y));},
    beginFrame(samples,trial=null){audition=trial;printed=false;exposureWeight=1/samples;},
    pigment:()=>printed?deposit.texture:null,
    record(on){recording=on;pin();for(const s of surfaces.values())s.live.clear();request();},
    preview(on){if(on&&needed){force=true;point=[0,0];request();}else release();},
    hit:()=>lastHit,animating:()=>inFlight,
    stats:()=>({enabled:needed,animating:inFlight,hit:lastHit,pin:pinId,picker:picker.stats(),
      targets:Array.from(surfaces,([id,s])=>({id,...s.describe()}))}),
    dispose(){abort.abort();for(const id of surfaces.keys())detach(id);picker.clear();depthCopy?.dispose();deposit?.dispose();overlay.removeFromParent();}
  };
}

function createDepthCopy(){
  const buffer=new THREE.WebGLRenderTarget(2,2,{type:THREE.FloatType,format:THREE.RedFormat,depthBuffer:false,
    minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter});
  const view=new THREE.Scene(),ortho=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  const uniforms={uDepth:{value:null},uLimits:{value:new THREE.Vector2()}};
  const quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
    uniforms,depthTest:false,depthWrite:false,
    vertexShader:'void main(){gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:`uniform sampler2D uDepth;
    uniform vec2 uLimits;
    void main(){
      float d=texelFetch(uDepth,ivec2(gl_FragCoord.xy),0).x;
      float linear=uLimits.x*uLimits.y/(uLimits.y+d*(uLimits.x-uLimits.y));
      gl_FragColor=vec4(linear,0.,0.,1.);
    }`
  }));
  view.add(quad);
  return {
    resolve(renderer,camera,target){
      buffer.setSize(target.width,target.height);uniforms.uDepth.value=target.depthTexture;
      uniforms.uLimits.value.set(camera.near,camera.far);
      renderer.setRenderTarget(buffer);renderer.render(view,ortho);
      return buffer.texture;
    },
    dispose(){quad.material.dispose();quad.geometry.dispose();buffer.dispose();}
  };
}
