import * as THREE from 'three';
import { waterWindow,applyMirrorWindow } from './lake-window.js';
import {clearMirror} from './mirror-column.js';
import { clipWater,waterCamera,waterSheets,waterVertex,waterOptics } from './lake-radiance.js';
import { updateShade } from './weather-shade.js';
import { outdoorSky } from './day-atmosphere.js';
import { sunDirection,solarColor } from './day-field.js';
import { worldLayers } from '../core/world-layers.js';
import { seedSequence } from '../core/modeling-recipe.js';
import { disposeTree } from './objects.js';

// All atmosphere and water computations are shared by the shot, orbit view,
// PNG and video path. No image plates, downloads or baked video textures.
function noiseTile() {
  const rand=seedSequence(2843);
  const bytes=Uint8Array.from({ length:256*256 },()=>Math.floor(rand()*256));
  const map=new THREE.DataTexture(bytes,256,256,THREE.RedFormat);
  map.wrapS=map.wrapT=THREE.RepeatWrapping;
  map.minFilter=map.magFilter=THREE.LinearFilter;
  map.needsUpdate=true;
  return map;
}

const common = `
  varying vec3 positionW;
  uniform vec3 sun;
  uniform vec2 mood;
  uniform vec3 skyTop,skyEdge,waterTint,cloudTint,sunTint,ridgeTint,cityTint;
  uniform float solarRadius;
  uniform float skyKind,solarStrength;
  uniform vec4 worldOptics;
  uniform float clouds, haze, wind, waves, speed, seed, lights, glow, radiance;
  uniform sampler2D randomTile;
  float hash(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * .1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float n(vec2 p) {
    vec2 i=floor(p), f=fract(p);
    return texture2D(randomTile,(i+f*f*(3.-2.*f)+.5)/256.).r;
  }
  float fbm(vec2 p) {
    mat2 m=mat2(1.64,1.22,-1.22,1.64);
    float x=.49*n(p); p=m*p+17.;
    x+=.25*n(p); p=m*p+7.;
    x+=.14*n(p); p=m*p+14.;
    x+=.07*n(p); p=m*p+37.;
    return x+.05*n(p);
  }
  vec3 linearize(vec3 s) {return pow(max(vec3(0.),s),vec3(2.2));}
  vec3 tintScene(vec3 evening, vec3 night, vec3 morning) {
    return mix(mix(evening,night,mood.x),morning,mood.y);
  }
  vec3 atmosphere(vec3 d) {
    if(skyKind<1.5){
      float weight=1.-exp(-max(0.,d.y)*3.45);
      return pow(max(vec3(0.),mix(skyEdge,skyTop,weight)),vec3(1./2.2));
    }
    float angle=max(0.,d.y);
    float sunDistance=length(d.xy-sun.xy)+max(0.,d.z);
    float halo=exp(-sunDistance*4.);
    vec3 horizon=tintScene(vec3(.856,.538,.326),vec3(.96,.49,.34),vec3(1.,.85,.64));
    vec3 upper=tintScene(vec3(.219,.264,.447),vec3(.06,.118,.262),vec3(.38,.64,.767));
    if(skyKind>2.5){
      vec3 painted=mix(skyTop,skyEdge,exp(-angle*5.2));
      return pow(painted,vec3(.454545))+.27*sunTint*halo;
    }
    vec3 c=mix(upper,horizon,exp(-angle*6.6));
    c+=vec3(.245,.30,.154)*halo;
    c+=vec3(.064,.112,.123)*exp(-sunDistance*12.);
    c+=tintScene(vec3(.035,.008,.039),vec3(-.165,-.066,.013),vec3(.083,.123,.126));
    return c;
  }
`;
const worldVertex = `
  varying vec3 positionW;
  void main() {
    vec4 p=modelMatrix*vec4(position,1.);
    positionW=p.xyz;
    gl_Position=projectionMatrix*viewMatrix*p;
  }
`;

// Keep the radiance dome at optical infinity. In particular an oblique
// reflection clip plane must not cut a black line across reflected sky.
const skyVertex=`
  varying vec3 positionW;
  void main(){
    positionW=cameraPosition+position;
    vec4 clip=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);
    gl_Position=clip.xyww;
  }
`;
const skyFragment=common+outdoorSky+`
  void main(){
    vec3 d=normalize(positionW-cameraPosition);
    if(skyKind<1.5){gl_FragColor=vec4(linearize(atmosphere(d)),1.);return;}
    if(uSolarSky.w>.5){
      vec3 c=daylightSky(d);
      // Ground occupies the lower hemisphere of the open-sky probe.
      // Do not shine a second horizon upward through walls and roofs.
      if(uSkyProbe>.5)c=mix(vec3(.086,.076,.057),c,smoothstep(-.095,.081,d.y));
      gl_FragColor=vec4(c,1.);return;
    }
    float angle=max(.0001,d.y);
    float solar=length(d-sun);
    vec3 c=atmosphere(d);
    float air=exp(-solar*3.55);
    // Two wind-driven sheets, in perspective, with independently lit rims.
    vec2 p=d.xz/(.09+angle);
    p=p*vec2(1.5,1.38)/worldOptics.x+seed*2.17;
    vec2 flow=vec2(speed*wind*.028,speed*wind*.006);
    vec2 v=p*1.04+vec2(0.,fbm(p+7.+flow)*.56)+flow;
    float field=.78*fbm(v*1.38)+.22*fbm(v*5.75+flow*.85);
    float cap=.732-.29*clouds;
    float mask=smoothstep(cap-.07,cap+.085,field);
    mask*=smoothstep(.006,.095,d.y)*smoothstep(.13,.51,clouds);
    float edge=smoothstep(cap-.08,cap+.06,field)-smoothstep(cap+.01,cap+.15,field);
    vec3 underneath=tintScene(vec3(.19,.174,.244),vec3(.07,.098,.18),vec3(.35,.446,.515));
    if(skyKind>2.5)underneath=pow(cloudTint,vec3(.454545));
    underneath+=(skyKind>2.5?.32*sunTint:vec3(.34,.215,.12))*air;
    underneath+=vec3(.255,.156,.082)*edge*air;
    underneath*=worldOptics.y;
    c=mix(c,underneath,mask*(.86-.23*air));
    vec2 cirrus=p*vec2(1.18,5.45)+flow*.58;
    float veil=fbm(cirrus);
    c+=.16*vec3(1.,.89,.93)*(veil-.46)*smoothstep(.009,.129,d.y)*clouds;
    c+=.078*edge*vec3(1.,.807,.51)*air*smoothstep(.002,.08,d.y);
    float disc=1.-smoothstep(.0053*solarRadius,.008*solarRadius,solar);
    float bloom=.195*exp(-solar*55.)+.115*exp(-solar*16.)+.015/(1.+solar*9.);
    c+=vec3(1.,.87,.57)*bloom*glow*(1.-mood.x*.81)*(1.-mask*.85);
    c=min(c,.76)+.29*(1.-exp(-max(vec3(0.),c-.76)*3.5));
    c+=glow*vec3(.18,.115,.065)*exp(-solar*52.)*(1.-mood.x);
    c=mix(c,skyKind>2.5?pow(sunTint,vec3(.454545))*1.38:vec3(1.4,1.35,1.19),disc*(1.-mask*.72));
    vec3 radiated=linearize(c)*(1.+radiance);
    if(radiance>0.){
      radiated+=radiance*(skyKind>2.5?sunTint:vec3(1.,.875,.68))*(.92*exp(-solar*6.)+3.4*exp(-solar*31.)+14.*disc)*(1.-mask*.65);
    }
    gl_FragColor=vec4(radiated,1.);
  }`;

function ridgeValues(seed) {
  const rand=seedSequence(seed);
  const values=Float32Array.from({length:4096},rand);
  return x=>{
    const i=Math.floor(x),f=x-i,a=values[i&4095],b=values[(i+1)&4095];
    return a+(b-a)*f*f*(3-2*f);
  };
}

// Staggered, eroded strips of real terrain. Distant layers have a different
// scatter coefficient; changing the camera reveals the individual ridges.
function terrain(seed,valleyOffset) {
  const rand=ridgeValues(seed*7949);
  const vertices=[], attrs=[], indices=[];
  const rows=13,cols=1250;
  for(let level=0;level<5;level++){
    const depth=232+level*78;
    const origin=vertices.length/3;
    const noise=(x,z)=>{
      let f=1,a=.5,sum=0;
      for(let j=0;j<9;j++){
        const ridge=rand(x*f+level*131+j*11+z*.41);
        sum+=(1-Math.abs(2*ridge-1))*a;
        f*=2.086;a*=.52;
      }
      return sum;
    };
    for(let row=0;row<=rows;row++) {
      const v=row/rows;
      for(let i=0;i<=cols;i++){
        const angle=(i/cols-.5)*1.99;
        const d=depth-60*(1-v)+rand(angle*9+level*19)*10;
        const x=angle*(depth+24);
        const rock=noise(angle*4.3+v*.36,v*1.27);
        const valley=Math.min(1.15,Math.pow(Math.abs(angle-valleyOffset+level*.003),.92)*2.47);
        const hill=.008+level*.002+(rock-.46)*.015+valley*(.012+level*.012+rock*.019)+
          .006*Math.sin(angle*27+level*4)+.003*Math.sin(angle*54-level*2);
        const profile=Math.pow(v,.73)*(.96+.05*rand(i*.88+row));
        const y=-2+(depth+24)*hill*profile;
        vertices.push(x,y,-d);
        attrs.push(level/4,rock,v);
        if(row<rows&&i<cols){
          const j=origin+row*(cols+1)+i;
          indices.push(j,j+1,j+cols+1,j+1,j+cols+2,j+cols+1);
        }
      }
    }
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  geo.setAttribute('ridge',new THREE.Float32BufferAttribute(attrs,3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
const landFragment=common+`
  varying vec3 ridgeInfo;
  varying vec3 landNormal;
  void main(){
    vec3 d=normalize(positionW-cameraPosition);
    float angle=length((d-sun)*vec3(1.,.84,1.));
    float scatter=exp(-angle*5.65);
    float layer=ridgeInfo.x;
    float face=abs(dot(normalize(landNormal),normalize(vec3(sun.x*5.,.86,.49))));
    vec3 base=tintScene(vec3(.119,.108,.151),vec3(.046,.075,.14),vec3(.162,.24,.25));
    vec3 distant=tintScene(vec3(.42,.261,.28),vec3(.27,.242,.391),vec3(.64,.69,.694));
    vec3 c=mix(base,distant,pow(layer,1.24)*.87);
    vec3 mist=tintScene(vec3(.62,.39,.21),vec3(.216,.15,.196),vec3(.39,.35,.23));
    c+=mist*scatter*(.31+.4*layer)*(.51+haze);
    float mistLevel=fbm(positionW.xy*vec2(.012,.089)+wind*speed*.008);
    c+=.13*(mistLevel-.34)*vec3(1.,.83,.76)*(.4+layer);
    float detail=fbm(positionW.xy*vec2(.18,.27)+ridgeInfo.y*.11);
    c+=vec3(1.,.73,.59)*((detail-.45)*.064+(face-.55)*.011)*(1.-layer*.48);
    c+=vec3(.082,.062,.092)*haze*(1.+1.15*layer)*(1.-smoothstep(.002,.094,d.y));
    c=mix(c,atmosphere(d),clamp(haze*haze*.37*(.28+layer),0.,.62));
    gl_FragColor=vec4(linearize(c)*ridgeTint,1.);
  }`;

const lakeFragment=common+waterOptics+`
  uniform sampler2D reflection;
  uniform mat4 mirrorMatrix;
  uniform bool uTraceLake;
  uniform vec2 resolution;
  void main(){
    vec3 dir=normalize(cameraPosition-positionW);
    float distanceXZ=length(positionW.xz-cameraPosition.xz);
    float farMix=smoothstep(15.,180.,distanceXZ);
    float t=speed*wind;
    vec2 p=positionW.xz;
    // Long swells and crossing, much shorter wind ripples. Screen derivatives
    // suppress glitter aliasing at the horizon, including in 4K exports.
    vec2 big=p*vec2(.52,.95)+vec2(t*.13,t*.32);
    float longWave=n(big)-.5;
    vec2 t1=vec2(t*.58,-t*1.29),t2=vec2(-t*.46,t*1.82);
    vec2 q=p*vec2(2.5,4.8)+longWave*.74;
    float f0=n(q+t1)-.5;
    float f1=n(q*2.34+t2+f0*.5)-.5;
    float f2=n(q*vec2(4.38,5.8)-t1*1.28)-.5;
    float f3=n(q*vec2(8.2,14.)+t2*2.26)-.5;
    if(uSkyField.w>.5){
      vec2 px=fwidth(q);
      float coverage=max(px.x,px.y);
      f3*=1.-smoothstep(.21,1.37,coverage);
      f2*=1.-smoothstep(.39,2.1,coverage);
      f1*=1.-smoothstep(.74,3.8,coverage);
      f0*=1.-smoothstep(1.42,8.6,coverage);
      longWave*=1.-smoothstep(2.2,13.5,coverage);
    }
    float ripple=(f0*.36+f1*.36+f2*.244+f3*.13);
    float crinkle=(f0*.47+f1*.38+f2*.22+f3*.18)*waves;
    float bend=(longWave*.16+ripple)*waves;
    vec4 reflected=mirrorMatrix*vec4(positionW,1.);
    vec2 uv=reflected.xy/reflected.w*.5+.5;
    vec2 shift=vec2(.009*crinkle,.11*bend)*mix(1.12,.38,farMix);
    if(uSkyField.w>.5)shift*=vec2(1.87,1.36);
    vec2 sampleUv=clamp(uv+shift,.002,.998);
    float diffusion=.004+.007*waves;
    vec3 bounce=texture2D(reflection,sampleUv).rgb*.56;
    bounce+=texture2D(reflection,sampleUv+vec2(.001,diffusion)).rgb*.22;
    bounce+=texture2D(reflection,sampleUv-vec2(.001,diffusion)).rgb*.22;
    if(uSkyField.w>.5){
      gl_FragColor=vec4(lakeRadiance(dir,bounce,sampleUv,bend,ripple,longWave,f3),uTraceLake?0.:1.);
      return;
    }
    vec3 refl=pow(max(vec3(0.),bounce),vec3(.4545));
    vec3 water=tintScene(vec3(.101,.117,.173),vec3(.038,.069,.126),vec3(.19,.292,.325));
    float fresnel=.17+.72*pow(1.-clamp(dir.y+.08*bend,0.,1.),3.);
    water*=pow(waterTint,vec3(.4545));
    water=mix(water,pow(waterTint,vec3(.4545))*(1.+.25*ripple),worldOptics.z);
    vec3 c=mix(water,refl,min(.98,worldOptics.w*clamp(.72*fresnel+.215*farMix+.18*bend,.05,.78)));
    c*=tintScene(vec3(1.,.88,.78),vec3(.87,.94,1.15),vec3(1.1,1.14,1.1));
    vec3 reflectionRay=reflect(-dir,vec3(0.,1.,0.));
    vec3 delta=reflectionRay-sun;
    float span=.011+waves*.012+max(0.,delta.y)*.083;
    float align=abs(delta.x+clamp(crinkle,-.3,.3)*span*.91);
    float alignZ=exp(-max(0.,delta.z)*22.);
    float beam=exp(-align/span)*alignZ;
    float tail=exp(-abs(delta.y)*4.6)*solarStrength;
    float sunAbove=smoothstep(-.016,.035,sun.y);
    vec3 warm=tintScene(vec3(1.,.65,.35),vec3(.76,.312,.15),vec3(.96,.86,.66));
    if(skyKind>2.5)warm=sunTint;
    float glint=pow(max(0.,1.-abs(crinkle-.03)*2.38),5.);
    float crest=smoothstep(.108,.31,bend+f2*.133);
    float foam=glint*.49+crest*.85;
    c+=warm*(.131+.59*sunAbove)*tail*alignZ*(.105*exp(-align*4.)+.49*beam+foam*beam*.95);
    c+=warm*(.14+.27*sunAbove)*exp(-align*10.)*alignZ*(.46+crinkle*.78)*tail;
    c+=vec3(.062,.058,.067)*bend+vec3(.044,.038,.024)*f3*waves;
    c+=vec3(1.,.85,.61)*pow(beam,3.8)*glint*glow*.52*sunAbove*tail;
    c=mix(c,atmosphere(-dir),.27*smoothstep(195.,415.,distanceXZ));
    c=min(c,.69)+.345*(1.-exp(-max(vec3(0.),c-.69)*3.));
    gl_FragColor=vec4(linearize(c),1.);
  }`;

function waterfront(group,seed,uniforms) {
  const rand=seedSequence(seed*823);
  const skyline=[], lights=[], sizes=[];
  const rectangle=(x,y,z,w,h)=>{
    skyline.push(x,y,z,x+w,y,z,x,y+h,z,x+w,y+h,z,x,y+h,z,x+w,y,z);
  };
  for(let i=0;i<362;i++){
    const x=(rand()-.5)*245;
    const z=-172-rand()*9;
    const center=1-Math.min(1,Math.abs(x-22)/74);
    const w=.37+rand()*1.7,h=.36+rand()*1.18+center*rand()**3*1.77;
    rectangle(x,-.16,z,w,h);
    const rows=Math.floor(h/.38),cols=Math.ceil(w/.4);
    for(let j=0;j<rows;j++) for (let k=0;k<cols;k++) {
      if(rand()<.70)continue;
      lights.push(x+(k+.45)*w/cols,.19+j*.35,z+.54);
      sizes.push(.24+rand(),rand());
    }
    if(i%18===0){
      const high=h+rand()*1.9;
      rectangle(x,h-.25,z,.104,high-h+.25);
      lights.push(x,high,z);sizes.push(1.16,.7);
    }
  }
  rectangle(-245,-.18,-170,490,.38);
  const wall=new THREE.BufferGeometry();
  wall.setAttribute('position',new THREE.Float32BufferAttribute(skyline,3));
  group.add(new THREE.Mesh(wall,new THREE.ShaderMaterial({
    vertexShader:worldVertex, uniforms,side:THREE.DoubleSide,
    fragmentShader:common+`void main(){
      float a=length(normalize(positionW-cameraPosition)-sun);
      vec3 c=tintScene(vec3(.123,.11,.14),vec3(.027,.043,.09),vec3(.21,.263,.26));
      c+=vec3(.14,.095,.075)*exp(-a*5.)+.058*haze;
      gl_FragColor=vec4(linearize(c)*cityTint,1.);
    }`
  })));
  const lightGeo=new THREE.BufferGeometry();
  lightGeo.setAttribute('position',new THREE.Float32BufferAttribute(lights,3));
  lightGeo.setAttribute('size',new THREE.Float32BufferAttribute(sizes,2));
  const mat=new THREE.ShaderMaterial({uniforms,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,
    vertexShader:`attribute vec2 size;varying vec2 vSize;uniform vec2 resolution;
      void main(){vSize=size;vec4 view=modelViewMatrix*vec4(position,1.);
        gl_Position=projectionMatrix*view;gl_PointSize=clamp(resolution.y*1.21*size.x/-view.z,2.6,28.);
      }`,
    fragmentShader:`varying vec2 vSize;uniform float lights;
      void main(){float d=length(gl_PointCoord-.5)*2.;
        gl_FragColor=vec4(mix(vec3(1.,.52,.179),vec3(.462,.651,.96),smoothstep(.61,1.,vSize.y)),exp(-d*d*4.)*vSize.x*1.2*lights);
      }`
  });
  group.add(new THREE.Points(lightGeo,mat));
}

export function createWorldLayers(scene,day) {
  const reflection = new THREE.WebGLRenderTarget(16,16,{depthBuffer:true});
  const linearReflection=new THREE.WebGLRenderTarget(16,16,{type:THREE.HalfFloatType,depthBuffer:true,
    depthTexture:new THREE.DepthTexture(16,16,THREE.UnsignedIntType)});
  const mirror = new THREE.PerspectiveCamera();
  const tile=noiseTile(), mirrorMatrix=new THREE.Matrix4();
  const world=new THREE.Group();
  scene.add(world);
  const uniforms={
    ...day?.uniforms,uTraceLake:{value:false},
    uSkyNoise:day?.uniforms.uSkyNoise||{value:null},uCloudPhase:{value:0},uViewCloudSteps:{value:32},
    uReflectedDepth:{value:null},uReflectedInverse:{value:new THREE.Matrix4()},
    uWeatherShade:{value:new THREE.Vector4()},uWaterFalloff:{value:1},uWaterAir:{value:new THREE.Vector4()},uWaterSky:{value:new THREE.Color()},
    uSkyProbe:{value:0},uSolarSky:{value:new THREE.Vector4()},uCloudLayer:{value:new THREE.Vector4()},
    worldOptics:{value:new THREE.Vector4(1,1,0,1)},
    skyKind:{value:2},solarStrength:{value:1},skyTop:{value:new THREE.Color()},skyEdge:{value:new THREE.Color()},
    solarRadius:{value:1},
    ...Object.fromEntries(['waterTint','cloudTint','sunTint','cityTint','ridgeTint'].map(k=>[k,{value:new THREE.Color()}])),
    sun:{ value:new THREE.Vector3() }, mood:{value:new THREE.Vector2()}, randomTile:{value:tile},
    resolution:{value:new THREE.Vector2()}, reflection:{value:null}, mirrorMatrix:{value:mirrorMatrix}
  };
  for (const key of ['haze','wind','waves','clouds','glow','lights','seed','speed','radiance']) uniforms[key]={value:0};
  const sky=new THREE.Mesh(new THREE.SphereGeometry(1110,24,12),new THREE.ShaderMaterial({
    uniforms,vertexShader:skyVertex,fragmentShader:skyFragment,side:THREE.BackSide,depthWrite:false
  }));
  // Probe and visible dome share the exact same radiance code. Rendering
  // a separate sky-only scene avoids recapturing millions of terrain
  // triangles and reflecting the probe's own local occlusion twice.
  const skyScene=new THREE.Scene(),dome=new THREE.Mesh(sky.geometry,sky.material);
  skyScene.add(dome);
  sky.frustumCulled=dome.frustumCulled=false;
  sky.renderOrder=990;
  world.add(sky);
  const lake=new THREE.Mesh(waterSheets(),new THREE.ShaderMaterial({
    uniforms,vertexShader:waterVertex,fragmentShader:lakeFragment
  }));
  lake.rotation.x=-Math.PI*.5;
  lake.frustumCulled=false;
  lake.renderOrder=989;
  world.add(lake);
  // Build only requested layers. Enabling a skyline must not allocate a
  // mountain mesh or trigger an extra camera pass for an absent water plane.
  let city,slope,ridgeSeed,citySeed,lastMirror;
  const cachedMirror=new THREE.Matrix4(),clipMatrix=new THREE.Matrix4(),frustum=new THREE.Frustum();
  let cacheTime=-Infinity,cacheRect='',hits=0,waterLens,frozen;
  function movingInMirror(roots){
    frustum.setFromProjectionMatrix(clipMatrix.multiplyMatrices(mirror.projectionMatrix,mirror.matrixWorldInverse));
    for(const root of roots){
      let hit=false;
      root.traverseVisible(node=>{
        if(node.isMesh&&!hit&&frustum.intersectsObject(node))hit=true;
      });
      if(hit)return true;
    }
    return false;
  }
  return {
    root:world,lake,sky,reflectionStats:()=>lastMirror,
    queue(renderer,camera){
      if(sky.visible)renderer.compile(skyScene,camera);
      if(lake.visible)renderer.compile(lake,camera,scene);
    },
    update(recipe,seconds) {
      const layers=worldLayers(recipe);
      const ridge=layers.ridges&&recipe.mountains>.001;
      sky.visible=layers.sky!=='solid';
      lake.visible=layers.surface==='water';
      lastMirror=null;
      world.visible=sky.visible||lake.visible||layers.skyline||ridge;
      if (!world.visible) return;
      const ridgeKey=recipe.seed+':'+layers.valleyOffset;
      if(ridge&&ridgeSeed!==ridgeKey){
        if(slope)disposeTree(slope);
        ridgeSeed=ridgeKey;
        slope=new THREE.Mesh(terrain(recipe.seed,layers.valleyOffset),new THREE.ShaderMaterial({
          side:THREE.DoubleSide,uniforms,
          vertexShader:'attribute vec3 ridge;varying vec3 ridgeInfo;varying vec3 landNormal;'+
            worldVertex.replace('positionW=p.xyz;', 'positionW=p.xyz;ridgeInfo=ridge;landNormal=normal;'),
          fragmentShader:landFragment
        }));
        world.add(slope);
      }
      if(layers.skyline&&citySeed!==recipe.seed){
        if(city)disposeTree(city);
        citySeed=recipe.seed;
        city=new THREE.Group();
        waterfront(city,recipe.seed,uniforms);
        world.add(city);
      }
      if(slope){
        slope.visible=ridge;
        slope.rotation.y=THREE.MathUtils.degToRad(layers.heading);
        slope.position.y=layers.level;
        slope.scale.set(layers.ridgeDistance,Math.max(.001,recipe.mountains),layers.ridgeDistance);
      }
      if(city){
        city.visible=layers.skyline;
        city.rotation.y=THREE.MathUtils.degToRad(layers.heading);
        city.position.y=layers.level;
        city.scale.set(layers.cityDistance/172,layers.cityHeight,layers.cityDistance/172);
      }
      lake.position.y=layers.level;
      uniforms.skyKind.value=layers.sky==='weather'?3:layers.sky==='atmosphere'?2:layers.sky==='gradient'?1:0;
      uniforms.skyTop.value.set(layers.sky==='solid'?recipe.backdrop:layers.zenith);
      uniforms.skyEdge.value.set(layers.sky==='solid'?recipe.backdrop:layers.horizonColor);
      for(const key of ['waterTint','cloudTint','sunTint','cityTint','ridgeTint'])uniforms[key].value.set(layers[key]);
      uniforms.worldOptics.value.set(layers.cloudScale??1,layers.cloudLight??1,layers.waterBody??0,layers.waterMirror??1);
      uniforms.solarRadius.value=layers.solarRadius;
      uniforms.solarStrength.value=uniforms.skyKind.value>1?1:0;
      for(const key of ['haze','wind','waves','clouds','glow','lights','seed'])uniforms[key].value=recipe[key];
      uniforms.speed.value=seconds;
      uniforms.radiance.value=recipe.pipeline==='physical'?1.03:0;
      uniforms.uSolarSky.value.w=0;
      if(recipe.pipeline==='physical'&&recipe.daylight){
        uniforms.uSolarSky.value.set(recipe.turbidity,recipe.skyRadiance,recipe.lightPower,1);
        uniforms.uCloudLayer.value.set(recipe.cloudBase,recipe.cloudDepth,recipe.cloudMass,recipe.cloudDetail??.58);
        uniforms.sun.value.copy(sunDirection(recipe));
        uniforms.sunTint.value.copy(solarColor(recipe.sunTemperature));
        uniforms.uWaterAir.value.set(recipe.airDensity,recipe.airStart,recipe.airReach,recipe.airLevel);
        uniforms.uWaterSky.value.set(recipe.backdrop);
        uniforms.uWaterFalloff.value=1/recipe.airHeight;
        updateShade(uniforms.uWeatherShade,recipe,true,seconds);
      }else uniforms.sun.value.set(recipe.sunX,recipe.sunY,-1).normalize();
      uniforms.mood.value.set(recipe.atmosphere==='blue'?1:0,recipe.atmosphere==='mist'?1:0);
    },
    size(width,height,phase=0,level=0){
      uniforms.resolution.value.set(width,height);uniforms.uCloudPhase.value=phase;
      uniforms.uViewCloudSteps.value=[32,15,12,10][level]||32;
    },
    captureSky(renderer,probe){
      const time=uniforms.speed.value;
      const shadows=renderer.shadowMap.enabled;
      renderer.shadowMap.enabled=false;
      dome.position.copy(probe.position);
      uniforms.speed.value=0;uniforms.uSkyProbe.value=1;
      try{probe.update(renderer,skyScene);}
      finally{renderer.shadowMap.enabled=shadows;uniforms.uSkyProbe.value=0;uniforms.speed.value=time;}
    },
    reflect(renderer,camera,width,height,parts,live=false,stable=null,visibility=null) {
      const previous=frozen;
      frozen=null;
      if(!world.visible||!lake.visible) return;
      waterCamera(mirror,camera,lake.position.y);
      const solar=uniforms.uSolarSky.value.w>.5;
      const dst=solar?linearReflection:reflection;
      // Looking high enough, the finite mirror frustum can be completely
      // submerged. Only sky reflects in the distant surface in this case.
      const skyOnly=solar&&camera.position.y>lake.position.y+.0001&&!clipWater(mirror,lake.position.y);
      if(solar)uniforms.uReflectedInverse.value.copy(mirror.projectionMatrixInverse);
      mirrorMatrix.multiplyMatrices(mirror.projectionMatrix,mirror.matrixWorldInverse);
      const scale=Math.min(live?.42:.67,1920/Math.max(width,height));
      const w=Math.max(16,Math.round(width*scale)),h=Math.max(16,Math.round(height*scale));
      const packet=solar&&visibility?.surface;
      const held=packet&&waterLens?.key===packet.key;
      const occluders=[];
      if(!held&&solar&&parts)for(const part of parts.values()){
        if(part.landscape&&part.group.visible)part.group.traverseVisible(o=>{
          if(o.userData.landMaterial)occluders.push(o);
        });
      }
      const window=held?waterLens.window:solar?waterWindow(camera,lake.position.y,occluders,uniforms.waves.value,w,h):
        {x:0,y:0,width:w,height:h};
      waterLens=packet?{key:packet.key,window}:null;
      lastMirror={width:w,height:h,window,triangles:0};
      // A fully occluded frame may be the first one at a new resolution.
      // Never bind an unattached depth texture as a material sampler: it
      // can be allocated at its old size and break the next framebuffer.
      uniforms.reflection.value=uniforms.uReflectedDepth.value=null;
      if(!window){cacheTime=-Infinity;return;}
      if(!packet&&visibility?.proof.prepare(renderer,camera,visibility.target,occluders,lake,parts,visibility.held)){
        cacheTime=-Infinity;lastMirror.occluded=true;return;
      }
      const narrow=!packet&&visibility?.proof.crop(window,w,h,uniforms.waves.value);
      dst.setSize(w,h);
      dst.scissorTest=!!narrow;
      let crop=null;
      if(narrow){
        lastMirror.narrow=narrow;
        dst.scissor.set(narrow.x,narrow.y,narrow.width,narrow.height);
        crop={width:window.width,height:window.height,scissorTest:true,
          scissor:new THREE.Vector4(narrow.x-window.x,narrow.y-window.y,narrow.width,narrow.height)};
      }
      dst.viewport.set(window.x,window.y,window.width,window.height);
      if(packet){dst.scissorTest=true;dst.scissor.copy(dst.viewport);}
      applyMirrorWindow(mirror,window,dst.width,dst.height);
      uniforms.reflection.value=dst.texture;
      uniforms.uReflectedDepth.value=solar?dst.depthTexture:null;
      // In a paused gesture neither light nor wind advances. A displaced
      // hand can miss the reflected view but cast a shadow into it. Check
      // the whole sun column and only the view the water can actually see.
      const hold=solar&&!packet&&!live&&!skyOnly&&visibility?.hold;
      const rect=[w,h,window.x,window.y,window.width,window.height,...(crop?crop.scissor.toArray():[])].join('/');
      if(hold?.domain){
        hold.sealed=clearMirror(mirror,hold.light,hold,crop);
        if(hold.sealed&&previous?.key===hold.domain&&previous.rect===rect&&previous.matrix.equals(mirrorMatrix)){
          frozen=previous;dst.scissorTest=false;
          lastMirror.sealed=true;lastMirror.hits=++hits;return;
        }
      }
      // At a fixed lens the same narrow, distant reflection often sees
      // only scenery. Reuse it for at most 100 ms while sub-pixel wind
      // moves. The water shading, moving casters and any visible animation
      // still run every frame. Never carry data across cuts or edits.
      const fixed=stable&&solar&&live&&!skyOnly&&!movingInMirror(stable.movers);
      if(fixed&&cacheRect===rect&&cachedMirror.equals(mirrorMatrix)&&Math.abs(cacheTime-stable.time)<.1){
        lastMirror.reused=true;lastMirror.hits=++hits;
        return;
      }
      cacheTime=-Infinity;
      uniforms.resolution.value.set(dst.width,dst.height);
      lake.visible=false;
      renderer.setRenderTarget(dst);
      const shadows=renderer.shadowMap.enabled;
      if(skyOnly){
        renderer.shadowMap.enabled=false;
        skyScene.background=scene.background;dome.visible=sky.visible;
      }
      try {
        if(packet&&!skyOnly){
          lastMirror.triangles=packet.draw(mirror,dst,visibility.mirror);
          lastMirror.layered=true;
        }else{
          if(!skyOnly)visibility?.mirror.begin(mirror,crop);
          try{renderer.render(skyOnly?skyScene:scene,mirror);}
          finally{if(!skyOnly)visibility?.mirror.end();}
          lastMirror.triangles=renderer.info.render.triangles;
        }
        if(hold?.sealed){
          frozen={key:hold.domain,rect,matrix:mirrorMatrix.clone()};
          lastMirror.sealed=true;
        }
        if(fixed){
          cacheRect=rect;cacheTime=stable.time;cachedMirror.copy(mirrorMatrix);
          lastMirror.hits=hits;
        }
      }finally{
        if(skyOnly){skyScene.background=null;dome.visible=true;}
        renderer.shadowMap.enabled=shadows;dst.scissorTest=false;
        lake.visible=true;renderer.setRenderTarget(null);uniforms.resolution.value.set(width,height);
      }
    },
    dispose() { disposeTree(world);tile.dispose();reflection.dispose();linearReflection.dispose(); }
  };
}
