import * as THREE from 'three';
import { reflectorFor } from './material-patterns.js';

// A static incident-light probe for the actual project instead of the same
// product-studio cubemap on every object. Exclude all dynamic geometry and
// evaluate the sky at a fixed time to keep random-access renders repeatable.
export function createIrradiance(renderer,scene){
  let capture,probe,previous;
  function reset(){
    capture?.dispose();capture=probe=previous=null;
  }
  function update(model,parts,world,time,isolated){
    if(isolated||model.pipeline!=='physical'||!model.environment||model.reflectionGain<=0) {
      if(!isolated&&capture)reset();
      return;
    }
    const movable=o=>o.motion||o.buoy||o.sim||o.surface||['walker','sailboat','skiff','lamp'].includes(o.type)
      ||(o.type==='asset'&&!!parts.get(o.id)?.asset?.gltf.animations[o.clip]);
    const steady=model.objects.filter(o=>o.visible&&!movable(o));
    // Replacing an asset under its old id or editing an invisible guide
    // must invalidate the static capture without serializing embedded bytes.
    const linked=steady.filter(o=>o.along||o.type==='asset').map(o=>parts.get(o.id)?.group.uuid);
    const stamp=JSON.stringify([steady,linked,model.components,model.fixtures,model.lightPower,model.fillPower,
      model.sunX,model.sunY,model.horizon,model.seed,model.clouds,model.glow,model.lights,model.haze,model.mountains,
      model.atmosphere,model.softness,model.probe]);
    if(previous!==stamp){
      if(!capture){
        capture=new THREE.WebGLCubeRenderTarget(256,{type:THREE.HalfFloatType});
        probe=new THREE.CubeCamera(.12,1200,capture);
      }
      const hidden=[];
      for(const o of model.objects) {
        const group=parts.get(o.id)?.group;
        if(group?.visible&&movable(o)){group.visible=false;hidden.push(group);}
        else if(group?.visible)group.traverse(node=>{
          const data=reflectorFor(node.material);
          if(data){data.uPlaneMap.value=null;data.uWetReady.value=0;}
        });
      }
      try {
        world.update(model,0);
        probe.position.fromArray(model.probe||[0,1.72,0]);
        // Use the stage's low neutral ambient in the capture. Keeping an
        // environment bound avoids a second set of no-IBL shader variants.
        scene.environmentIntensity=.035;
        probe.update(renderer,scene);
        previous=stamp;
      }finally{
        world.update(model,time);
        for(const group of hidden)group.visible=true;
        renderer.shadowMap.needsUpdate=true;
      }
    }
    scene.environment=capture.texture;
    scene.environmentIntensity=model.reflectionGain;
  }
  return {update,dispose:reset};
}
