import * as THREE from 'three';
import { graphicMap } from './graphic-map.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

let initializedLTC=false;
// Keep the set generic. Geometry and materials are independent of the lighting
// recipe: the same subject can be reviewed, relit or staged outdoors unchanged.
export function createLightStage({renderer,scene,key,hemi,floor}) {
  const fixtures=new THREE.Group();
  scene.add(fixtures);
  let fixtureKey;
  function clearLights(){
    for(const light of fixtures.children)if(light.isSpotLight) {
      light.map?.dispose();light.shadow.dispose();
    }
    fixtures.clear();
  }
  function setFixtures(model,isolated){
    fixtures.visible=!isolated;
    if(isolated)return;
    const entries=model.fixtures||[];
    const slides=entries.map(l=>l.gobo?model.objects.find(o=>o.id===l.gobo)?.graphic:null);
    const signature=JSON.stringify([entries,slides]);
    if(fixtureKey===signature)return;
    fixtureKey=signature;clearLights();
    for(const [i,l] of entries.entries()){
      if(!l.visible)continue;
      if(l.kind==='panel'&&!initializedLTC){RectAreaLightUniformsLib.init();initializedLTC=true;}
      const lamp=l.kind==='point'?new THREE.PointLight(l.color,l.power,l.range,2):
        l.kind==='spot'?new THREE.SpotLight(l.color,l.power,l.range,l.angle*Math.PI/180,l.penumbra,2):
        new THREE.RectAreaLight(l.color,l.power,l.width,l.height);
      lamp.position.fromArray(l.position);
      if(l.kind==='panel')lamp.lookAt(...l.target);
      if(l.kind==='spot'){
        lamp.target.position.fromArray(l.target);fixtures.add(lamp.target);
        lamp.castShadow=true;
        const res=l.power>500?2048:1024;
        lamp.shadow.mapSize.set(res,res);lamp.shadow.bias=-.000065;
        lamp.shadow.camera.near=Math.min(.45,l.range*.05);
        lamp.shadow.normalBias=.004;
        if(slides[i])lamp.map=graphicMap(slides[i]);
      }
      fixtures.add(lamp);
    }
  }
  const rim=new THREE.DirectionalLight(0xd3e9ff,0);
  scene.add(rim,rim.target);
  const backdrop=new THREE.Color('#526272');
  const falloff={value:5};
  let environment=null;
  const shadow=key.shadow.camera;
  // Fade the floor into the same linear-light background at grazing angles.
  // Unlike global scene fog this never dissolves a distant animated subject.
  floor.material.onBeforeCompile=shader=>{
    shader.uniforms.uStudioHorizon={value:backdrop};
    shader.uniforms.uStudioRange=falloff;
    shader.fragmentShader='uniform vec3 uStudioHorizon;uniform float uStudioRange;\n'+
      shader.fragmentShader.replace('#include <opaque_fragment>',`
        float fade=smoothstep(.98,2.55,length(vViewPosition)/uStudioRange);
        outgoingLight=mix(outgoingLight,uStudioHorizon,fade);
        #include <opaque_fragment>`);
  };
  function fitShadow(x,y) {
    if(shadow.right===x&&shadow.top===y)return;
    Object.assign(shadow,{left:-x,right:x,top:y,bottom:-y});
    shadow.updateProjectionMatrix();
  }
  function ensureEnvironment() {
    if(environment)return;
    const room=new RoomEnvironment();
    const pmrem=new THREE.PMREMGenerator(renderer);
    try{environment=pmrem.fromScene(room,.035);}
    finally{room.dispose();pmrem.dispose();}
  }
  function light(model,isolated,camera,attention) {
    setFixtures(model,isolated);
    const physical=model.pipeline==='physical'&&!isolated;
    const size=physical?4096:2048;
    if(key.shadow.mapSize.width!==size){
      key.shadow.map?.dispose();key.shadow.map=null;
      key.shadow.mapSize.set(size,size);
    }
    key.shadow.bias=physical?-.000052:-.00015;
    if (model.environment&&!isolated) {
      const open=model.horizon&&model.horizon!=='lake';
      if(open||physical){ensureEnvironment();scene.environment=environment.texture;scene.environmentIntensity=physical?.13*model.reflectionGain:.21*model.fillPower;}
      else scene.environment=null;
      scene.background=null;
      rim.intensity=0;
      key.target.position.set(0,open?4:0,0);
      if(open)fitShadow(25,22);else fitShadow(19,10);
      key.shadow.normalBias=physical?.0018:.005;
      const night=model.atmosphere==='blue',morning=model.atmosphere==='mist';
      hemi.color.set(night?0x82a2ec:morning?0xf3f5e8:0xe2d0df);
      hemi.groundColor.set(physical?0xadb0a6:0x897797);
      hemi.intensity=open?model.fillPower:night?.46:morning?1.04:.58;
      key.color.set(night?0x859cde:morning?0xffedde:0xffb075);
      key.position.set(model.sunX*55,Math.max(7,model.sunY*60),-55);
      if(physical&&morning)key.color.set(0xffe1bb);
      if(open){
        key.position.set(model.sunX,Math.max(.065,model.sunY),-1).normalize().multiplyScalar(55).add(key.target.position);
      }
      key.intensity=open?model.lightPower:night?1.02:morning?3.65:3.3;
      return;
    }
    ensureEnvironment();
    scene.environment=environment.texture;
    const span=Math.max(.6,camera.position.distanceTo(attention));
    const azimuth=THREE.MathUtils.degToRad(isolated?39:model.lightAngle);
    const sin=Math.sin(azimuth),cos=Math.cos(azimuth);
    backdrop.set(isolated?'#4b5869':model.backdrop);
    scene.background=backdrop;
    scene.environmentIntensity=isolated?.47:(.18+.21*model.fillPower)*(physical?model.reflectionGain:1);
    falloff.value=span;
    floor.position.x=attention.x;floor.position.z=attention.z;
    floor.material.color.copy(backdrop).multiplyScalar(.57);
    hemi.color.set(0xe8f0ff);
    hemi.groundColor.set(0x897797);
    hemi.intensity=isolated?1.58:model.fillPower;
    key.color.set('#fff2df');
    if(isolated||model.sunTilt==null||model.sunTilt===50.52754)key.position.copy(attention).add(new THREE.Vector3(14*sin,17,14*cos));
    else{
      const tilt=THREE.MathUtils.degToRad(model.sunTilt);
      const direction=new THREE.Vector3(Math.cos(tilt)*sin,Math.sin(tilt),Math.cos(tilt)*cos);
      key.position.copy(attention).addScaledVector(direction,Math.max(Math.hypot(14,17),span*1.25));
    }
    key.target.position.copy(attention);
    key.intensity=isolated?2.8:model.lightPower;
    rim.target.position.copy(attention);
    rim.position.copy(attention).add(new THREE.Vector3(-8*sin,3,-9*cos));
    rim.intensity=isolated?1.6:model.rimPower;
    const range=THREE.MathUtils.clamp(span*.9,1.6,32);
    fitShadow(range,range);
    key.shadow.normalBias=Math.min(.005,range*.00055);
  }
  const brightestSpot=()=>fixtures.children.reduce((a,l)=>l.isSpotLight&&l.intensity>(a?.intensity||0)?l:a,null);
  return {light,brightestSpot,dispose(){environment?.dispose();clearLights();scene.remove(rim,rim.target,fixtures);}};
}
