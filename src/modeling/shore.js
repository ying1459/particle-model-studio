import * as THREE from 'three';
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
    float angle=max(0.,d.y);
    float sunDistance=length(d.xy-sun.xy)+max(0.,d.z);
    float halo=exp(-sunDistance*4.);
    vec3 horizon=tintScene(vec3(.856,.538,.326),vec3(.96,.49,.34),vec3(1.,.85,.64));
    vec3 upper=tintScene(vec3(.219,.264,.447),vec3(.06,.118,.262),vec3(.38,.64,.767));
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

const skyFragment=common+`
  void main(){
    vec3 d=normalize(positionW-cameraPosition);
    float angle=max(.0001,d.y);
    float solar=length(d-sun);
    vec3 c=atmosphere(d);
    float air=exp(-solar*3.55);
    // Two wind-driven sheets, in perspective, with independently lit rims.
    vec2 p=d.xz/(.09+angle);
    p=p*vec2(1.5,1.38)+seed*2.17;
    vec2 flow=vec2(speed*wind*.028,speed*wind*.006);
    vec2 v=p*1.04+vec2(0.,fbm(p+7.+flow)*.56)+flow;
    float field=.78*fbm(v*1.38)+.22*fbm(v*5.75+flow*.85);
    float cap=.732-.29*clouds;
    float mask=smoothstep(cap-.07,cap+.085,field);
    mask*=smoothstep(.006,.095,d.y)*smoothstep(.13,.51,clouds);
    float edge=smoothstep(cap-.08,cap+.06,field)-smoothstep(cap+.01,cap+.15,field);
    vec3 underneath=tintScene(vec3(.19,.174,.244),vec3(.07,.098,.18),vec3(.35,.446,.515));
    underneath+=vec3(.34,.215,.12)*air;
    underneath+=vec3(.255,.156,.082)*edge*air;
    c=mix(c,underneath,mask*(.86-.23*air));
    vec2 cirrus=p*vec2(1.18,5.45)+flow*.58;
    float veil=fbm(cirrus);
    c+=.16*vec3(1.,.89,.93)*(veil-.46)*smoothstep(.009,.129,d.y)*clouds;
    c+=.078*edge*vec3(1.,.807,.51)*air*smoothstep(.002,.08,d.y);
    float disc=1.-smoothstep(.0053,.008,solar);
    float bloom=.195*exp(-solar*55.)+.115*exp(-solar*16.)+.015/(1.+solar*9.);
    c+=vec3(1.,.87,.57)*bloom*glow*(1.-mood.x*.81)*(1.-mask*.85);
    c=min(c,.76)+.29*(1.-exp(-max(vec3(0.),c-.76)*3.5));
    c+=glow*vec3(.18,.115,.065)*exp(-solar*52.)*(1.-mood.x);
    c=mix(c,vec3(1.4,1.35,1.19),disc*(1.-mask*.72));
    vec3 radiated=linearize(c)*(1.+radiance);
    if(radiance>0.){
      radiated+=radiance*vec3(1.,.875,.68)*(.92*exp(-solar*6.)+3.4*exp(-solar*31.)+14.*disc)*(1.-mask*.65);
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
function terrain(seed) {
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
        const valley=Math.min(1.15,Math.pow(Math.abs(angle-.103+level*.003),.92)*2.47);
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
    gl_FragColor=vec4(linearize(c),1.);
  }`;

const lakeFragment=common+`
  uniform sampler2D reflection;
  uniform mat4 mirrorMatrix;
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
    float ripple=(f0*.36+f1*.36+f2*.244+f3*.13);
    float crinkle=(f0*.47+f1*.38+f2*.22+f3*.18)*waves;
    float bend=(longWave*.16+ripple)*waves;
    vec4 reflected=mirrorMatrix*vec4(positionW,1.);
    vec2 uv=reflected.xy/reflected.w*.5+.5;
    vec2 shift=vec2(.009*crinkle,.11*bend)*mix(1.12,.38,farMix);
    vec2 sampleUv=clamp(uv+shift,.002,.998);
    float diffusion=.004+.007*waves;
    vec3 bounce=texture2D(reflection,sampleUv).rgb*.56;
    bounce+=texture2D(reflection,sampleUv+vec2(.001,diffusion)).rgb*.22;
    bounce+=texture2D(reflection,sampleUv-vec2(.001,diffusion)).rgb*.22;
    vec3 refl=pow(max(vec3(0.),bounce),vec3(.4545));
    vec3 water=tintScene(vec3(.101,.117,.173),vec3(.038,.069,.126),vec3(.19,.292,.325));
    float fresnel=.17+.72*pow(1.-clamp(dir.y+.08*bend,0.,1.),3.);
    vec3 c=mix(water,refl,clamp(.72*fresnel+.215*farMix+.18*bend,.05,.78));
    c*=tintScene(vec3(1.,.88,.78),vec3(.87,.94,1.15),vec3(1.1,1.14,1.1));
    vec3 reflectionRay=reflect(-dir,vec3(0.,1.,0.));
    vec3 delta=reflectionRay-sun;
    float span=.011+waves*.012+max(0.,delta.y)*.083;
    float align=abs(delta.x+clamp(crinkle,-.3,.3)*span*.91);
    float alignZ=exp(-max(0.,delta.z)*22.);
    float beam=exp(-align/span)*alignZ;
    float tail=exp(-abs(delta.y)*4.6);
    float sunAbove=smoothstep(-.016,.035,sun.y);
    vec3 warm=tintScene(vec3(1.,.65,.35),vec3(.76,.312,.15),vec3(.96,.86,.66));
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
      gl_FragColor=vec4(linearize(c),1.);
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

export function createShore(scene) {
  const reflection = new THREE.WebGLRenderTarget(16,16, {depthBuffer:true});
  const mirror = new THREE.PerspectiveCamera();
  const tile=noiseTile(), mirrorMatrix=new THREE.Matrix4();
  const world=new THREE.Group();
  scene.add(world);
  const uniforms={
    sun:{ value:new THREE.Vector3() }, mood:{value:new THREE.Vector2()}, randomTile:{value:tile},
    resolution:{value:new THREE.Vector2()}, reflection:{value:reflection.texture}, mirrorMatrix:{value:mirrorMatrix}
  };
  for (const key of ['haze','wind','waves','clouds','glow','lights','seed','speed','radiance']) uniforms[key]={value:0};
  const sky=new THREE.Mesh(new THREE.SphereGeometry(1110,24,12),new THREE.ShaderMaterial({
    uniforms,vertexShader:worldVertex,fragmentShader:skyFragment,side:THREE.BackSide,depthWrite:false
  }));
  sky.renderOrder=-100;
  world.add(sky);
  const lake=new THREE.Mesh(new THREE.PlaneGeometry(1450,1450), new THREE.ShaderMaterial({
    uniforms,vertexShader:worldVertex,fragmentShader:lakeFragment
  }));
  lake.rotation.x=-Math.PI*.5;
  world.add(lake);
  let shore, slope, previous=0;
  return {
    update(recipe,seconds) {
      world.visible=recipe.environment;
      if (!world.visible) return;
      if ((!recipe.horizon||recipe.horizon==='lake')&&previous!==recipe.seed) {
        if (shore) disposeTree(shore);
        previous=recipe.seed;
        shore=new THREE.Group();
        slope=new THREE.Mesh(terrain(recipe.seed),new THREE.ShaderMaterial({
          side:THREE.DoubleSide,uniforms,
          vertexShader:'attribute vec3 ridge;varying vec3 ridgeInfo;varying vec3 landNormal;'+
            worldVertex.replace('positionW=p.xyz;', 'positionW=p.xyz;ridgeInfo=ridge;landNormal=normal;'),
          fragmentShader:landFragment
        }));
        shore.add(slope);
        waterfront(shore,recipe.seed,uniforms);
        world.add(shore);
      }
      lake.visible=recipe.horizon!=='sky';
      if(shore){
        shore.visible=!recipe.horizon||recipe.horizon==='lake';
        slope.scale.y=Math.max(.001,recipe.mountains);
        slope.visible=recipe.mountains>.001;
      }
      for(const key of ['haze','wind','waves','clouds','glow','lights','seed'])uniforms[key].value=recipe[key];
      uniforms.speed.value=seconds;
      uniforms.radiance.value=recipe.pipeline==='physical'?1.03:0;
      uniforms.sun.value.set(recipe.sunX,recipe.sunY,-1).normalize();
      uniforms.mood.value.set(recipe.atmosphere==='blue'?1:0,recipe.atmosphere==='mist'?1:0);
    },
    reflect(renderer,camera,width,height) {
      if(!world.visible||!lake.visible) return;
      mirror.copy(camera);
      const target=camera.getWorldDirection(new THREE.Vector3());
      target.y*=-1;
      mirror.position.y*=-1;
      mirror.up.set(0,-1,0);
      mirror.lookAt(target.add(mirror.position));
      mirror.updateMatrixWorld();
      mirrorMatrix.multiplyMatrices(mirror.projectionMatrix,mirror.matrixWorldInverse);
      const scale=Math.min(.67,1920/Math.max(width,height));
      reflection.setSize(Math.max(16,Math.round(width*scale)),Math.max(16,Math.round(height*scale)));
      uniforms.resolution.value.set(reflection.width,reflection.height);
      lake.visible=false;
      renderer.setRenderTarget(reflection);
      try { renderer.render(scene,mirror); }
      finally { lake.visible=true;renderer.setRenderTarget(null);uniforms.resolution.value.set(width,height); }
    },
    dispose() { disposeTree(world);tile.dispose();reflection.dispose(); }
  };
}
