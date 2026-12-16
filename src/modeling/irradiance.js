import * as THREE from 'three';
import { worldLayers } from '../core/world-layers.js';
import { reflectorFor } from './material-patterns.js';

// A static incident-light probe for the actual project instead of the same
// product-studio cubemap on every object. Exclude all dynamic geometry and
// evaluate the sky at a fixed time to keep random-access renders repeatable.
const SKY_FACE=256;
export function createIrradiance(renderer,scene){
  let capture,probe,previous;
  function reset(){
    capture?.dispose();capture=probe=previous=null;
  }
  function update(model,parts,world,time,isolated){
    const solar=!!model.daylight;
    const layers=solar?worldLayers(model):null;
    if(isolated||model.pipeline!=='physical'||(solar?!['atmosphere','weather'].includes(layers.sky):!model.environment)||model.reflectionGain<=0) {
      if(!isolated&&capture)reset();
      return;
    }
    if(solar){
      const key=JSON.stringify(['day',layers.zenith,layers.horizonColor,layers.cloudTint,layers.cloudScale,
        layers.cloudLight,layers.solarRadius,model.sunTilt,model.lightAngle,model.sunTemperature,model.turbidity,
        model.lightPower,model.skyRadiance,model.cloudBase,model.cloudDepth,model.cloudMass,model.cloudDetail,
        model.clouds,model.glow,model.seed,model.probe]);
      if(previous!==key){
        if(!capture){
          capture=new THREE.WebGLCubeRenderTarget(SKY_FACE,{type:THREE.HalfFloatType});
          probe=new THREE.CubeCamera(.12,1200,capture);
        }
        probe.position.fromArray(model.probe||[0,1.72,0]);
        world.captureSky(renderer,probe);
        previous=key;
      }
      scene.environment=capture.texture;
      scene.environmentIntensity=model.reflectionGain;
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
      model.atmosphere,model.softness,model.probe,model.world,model.backdrop]);
    if(previous!==stamp){
      if(!capture){
        capture=new THREE.WebGLCubeRenderTarget(SKY_FACE,{type:THREE.HalfFloatType});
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
  // Only the mapping and dimensions enter a Three program key. Supply
  // that layout during link, never at draw time: waiting for six sky
  // renders and PMREM before starting all surface links serializes startup.
  function queueSolar(model,layers,content,camera){
    const prior=scene.environment;
    const lit=model.reflectionGain>0&&['weather','atmosphere'].includes(layers.sky);
    const layout=lit?new THREE.Texture({width:SKY_FACE*3,height:SKY_FACE*4},THREE.CubeUVReflectionMapping):null;
    try{
      scene.environment=layout;
      renderer.compile(content,camera,scene);
    }finally{
      scene.environment=prior;
      layout?.dispose();
    }
  }
  return {update,queueSolar,dispose:reset};
}
