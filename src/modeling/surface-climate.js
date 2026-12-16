import * as THREE from 'three';

// The hemispherical atlas needs depth only in its first four rows. Reuse
// the otherwise idle colour channels there, without a new sampler. MAX over
// four monotone ramps gives 1020 height intervals in an RGBA8 target.
export const climateEnabled=m=>!!(m.rainWear||m.groundDamp||m.lichen);

export function createExposureCapture(){
  const scene=new THREE.Scene(),camera=new THREE.OrthographicCamera();
  const center={value:new THREE.Vector3()},inv={value:0};
  const mat=new THREE.ShaderMaterial({
    uniforms:{center,inv},transparent:true,side:THREE.DoubleSide,forceSinglePass:true,
    depthTest:false,depthWrite:false,toneMapped:false,
    blending:THREE.CustomBlending,blendEquation:THREE.MaxEquation,blendSrc:THREE.OneFactor,blendDst:THREE.OneFactor,
    vertexShader:`
      uniform vec3 center;
      uniform float inv;
      varying float elevation;
      void main(){
        vec4 p=vec4(position,1.);
        #ifdef USE_INSTANCING
          p=instanceMatrix*p;
        #endif
        vec3 r=((modelMatrix*p).xyz-center)*inv;
        elevation=r.y;
        gl_Position=vec4(r.xz,0.,1.);
      }
    `,
    fragmentShader:`
      varying float elevation;
      void main(){
        vec4 s=vec4(2.+elevation*2.)-vec4(0.,1.,2.,3.);
        gl_FragColor=clamp(s,0.,1.);
      }
    `
  });
  scene.overrideMaterial=mat;
  // Terrain forms the substrate. Only solid geometry is a rain catcher:
  // no sky, helpers, decorative billboards or animated grass.
  function capture(renderer,originals,origin,radius,unit){
    const n=unit*3;
    center.value.copy(origin);inv.value=1/radius;
    camera.position.copy(origin);camera.position.y+=radius*3;
    camera.up.set(0,0,-1);camera.lookAt(origin);
    Object.assign(camera,{left:-radius,right:radius,bottom:-radius,top:radius,near:.001,far:radius*5});
    camera.updateProjectionMatrix();camera.updateMatrixWorld();
    const solid=[];
    const draw=x=>{
      renderer.setViewport(x,0,n,n);renderer.setScissor(x,0,n,n);
      // The live sky depth must survive both the clear and the MAX draw.
      renderer.clear(true,false,false);
      if(scene.children.length)renderer.render(scene,camera);
    };
    try{
      for(const [node,material] of originals){
        if(node.userData.groundCover)continue;
        if([].concat(material).some(m=>!m.visible||m.transparent||m.alphaTest>0||m.transmission>.1||!m.depthWrite))continue;
        if(node.userData.landMaterial)scene.children.push(node);
        else solid.push(node);
      }
      draw(0);
      scene.children.length=0;
      scene.children.push(...solid);
      draw(n);
    }finally{scene.children.length=0;}
  }
  return {capture,dispose:()=>mat.dispose()};
}

export const climateGLSL=`
  uniform vec4 uClimate;
  uniform float uBedLevel,uCatchment;
  // Interpolate coverage separately from height at the end of a roof or
  // the edge of a tile. A missing texel is not a zero-altitude mountain.
  vec2 exposureTap(vec2 p,float tile){
    float h=.25*dot(textureLod(uDayAlbedo,vec2(.5*(p.x+tile),3.*p.y/7.),0.),vec4(1.));
    return vec2(h,step(.0004,h));
  }
  vec2 exposureHeight(vec2 loc,float tile){
    float stepUV=uSkyField.z/3.;
    vec2 grid=loc/stepUV-.5,w=fract(grid);
    vec2 base=(floor(grid)+.5)*stepUV,t=vec2(stepUV,0.);
    vec2 a=mix(exposureTap(base,tile),exposureTap(base+t.xy,tile),w.x);
    vec2 b=mix(exposureTap(base+t.yx,tile),exposureTap(base+t.xx,tile),w.x);
    vec2 sampleH=mix(a,b,w.y);
    return vec2(uSkyOrigin.y+(2.*sampleH.x/max(.00001,sampleH.y)-1.)/uSkyField.x,sampleH.y);
  }
  float weatherPigment(vec2 p){return textureLod(uMineral,(p+.0625)/64.,0.).g;}
  void attenuateExposure(inout vec3 base,inout float roughness,float metal,vec3 N){
    if(uSkyField.w<.5||uClimate.x+uClimate.z+uClimate.w<=0.)return;
    vec3 p=outsidePoint();
    vec3 cell=(p-uSkyOrigin)*uSkyField.x;
    float margin=max(max(abs(cell.x),abs(cell.z)),abs(cell.y));
    if(margin>.973)return;
    vec3 n=normalize(N*mat3(viewMatrix));
    vec2 uv=cell.xz*.5+.5;
    vec2 soil=exposureHeight(uv,0.);
    float ground=uCatchment>.5?mix(uBedLevel,max(soil.x,uBedLevel),smoothstep(.014,.65,soil.y)):uBedLevel;
    vec2 shift=n.xz*(.062*uSkyField.x+1.12*uSkyField.z);
    vec2 roof=exposureHeight(uv+shift,1.);
    float sheltered=smoothstep(.13,.43,roof.x-p.y)*roof.y;
    float wall=1.-smoothstep(.17,.84,abs(n.y));
    // Continuous in metres across block boundaries. Drips run downward;
    // lichen needs both humid shelter and some open sky.
    vec2 plan=p.xz+p.y*vec2(.53,-.67);
    float broad=weatherPigment(plan*.98);
    float patches=weatherPigment(plan*3.14+.74*broad);
    float dust=weatherPigment(plan*26.11+patches*.73);
    vec2 seam=vec2(dot(p.xz,vec2(.857,.476)),p.y);
    float tracks=weatherPigment(seam*vec2(8.3,.42)+.31*patches);
    float weather=.48*broad+.34*patches+.27*dust;
    float run=smoothstep(.419,.744,tracks+.36*(patches-.5)+.21*(dust-.5));
    float damp=1.-smoothstep(.012,uClimate.y,max(0.,p.y-ground)*max(.34,1.+1.73*(weather-.51)));
    float absorb=(1.-smoothstep(.32,.973,margin))*(1.-.86*metal)*smoothstep(.12,.61,roughness);
    float drip=wall*run*(.46+.38*(1.-sheltered)+.16*patches);
    float grime=absorb*uClimate.z*(.72*drip+.46*sheltered*smoothstep(.41,.76,weather));
    float wet=absorb*uClimate.x*damp*(.59+.41*patches);
    float moss=smoothstep(.554,.74,weather+.148*max(damp,sheltered)+.123*run-.074);
    moss*=absorb*uClimate.w*clamp(.27+damp*.69+.37*sheltered+.32*max(.0,n.y),0.,1.);
    base*=max(vec3(.195),vec3(1.)-grime*vec3(.62,.67,.71)-wet*vec3(.65,.61,.59));
    vec3 filaments=vec3(.036,.044,.018)*(.47+.81*dust+1.61*patches);
    base=mix(base,filaments+.14*base,moss);
    roughness=clamp(roughness+.066*grime-.223*wet+.127*moss,.04,1.);
  }
`;
