import * as T from 'three';

// A preview-only temporal resolve for static scenery under a moving camera.
// Deliberately not used on a character, simulation or touch effect: we don't
// have deforming motion vectors, and blending those would trail the subject.
export function historyAllowed(dt,w,h,previous){
  return !!previous&&previous.width===w&&previous.height===h&&
    Math.abs(dt)>1e-6&&Math.abs(dt)<.085;
}
const phases=[[1,-3],[-1,3],[5,1],[-5,-1],[3,5],[-3,-5],[7,-7],[-7,7]];
const vertexShader=`
varying vec2 v;
void main(){
  v=uv;
  gl_Position=vec4(position.xy,0.,1.);
}`;
const accumulate=`
uniform sampler2D uCurrent,uHistory,uDepth;
uniform mat4 uReproject;
uniform vec2 uTexel,uClip;
uniform float uValid;
varying vec2 v;
float distanceAt(float ndc){return uClip.y/min(-1.e-6,ndc+uClip.x);}
void main(){
  vec3 color=texture2D(uCurrent,v).rgb;
  float z=2.*texture2D(uDepth,v).r-1.;
  float depth=distanceAt(z);
  vec4 prev=uReproject*vec4(2.*v-1.,z,1.);
  vec2 st=.5+.5*prev.xy/max(.00001,prev.w);
  if(uValid<.5||prev.w<.00001||any(lessThan(st,vec2(0.)))||any(greaterThan(st,vec2(1.)))){
    gl_FragColor=vec4(color,depth);return;
  }
  vec4 history=texture2D(uHistory,st);
  float expected=distanceAt(prev.z/prev.w);
  float mismatch=abs(history.a-expected)/max(.1,expected);
  float confidence=1.-smoothstep(.012,.085,mismatch);
  // Clip old radiance to this pixel's visible neighbourhood. Depth alone
  // doesn't describe wind-blown alpha-tested leaves or animated clouds.
  vec3 mean=vec3(0.),square=vec3(0.);
  for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){
    vec3 tap=texture2D(uCurrent,v+vec2(float(i),float(j))*uTexel).rgb;
    mean+=tap;square+=tap*tap;
  }
  mean/=9.;
  vec3 spread=1.35*sqrt(max(square/9.-mean*mean,vec3(0.)))+.009;
  vec3 filtered=clamp(history.rgb,mean-spread,mean+spread);
  float change=length(filtered-history.rgb);
  float amount=mix(.83,.31,smoothstep(.04,.31,change));
  amount*=1.-smoothstep(.025,.10,length(st-v));
  vec3 spatial=mix(color,mean,.12*(1.-confidence));
  gl_FragColor=vec4(mix(spatial,filtered,amount*confidence),depth);
}`;
const show=`
uniform sampler2D uHistory;
varying vec2 v;
void main(){gl_FragColor=vec4(texture2D(uHistory,v).rgb,1.);}`;

export function createLiveResolve(){
  const frame=()=>new T.WebGLRenderTarget(2,2,{type:T.HalfFloatType,depthBuffer:false});
  let history=frame(),next=frame(),valid=false,stamp=0,count=0,phase=0;
  const current=new T.WebGLRenderTarget(2,2,{depthBuffer:false});
  const view=new T.PerspectiveCamera(),world=new T.Matrix4(),previous=new T.Matrix4();
  const scene=new T.Scene(),ortho=new T.OrthographicCamera(-1,1,1,-1,0,1);
  const uniforms={uCurrent:{value:current.texture},uDepth:{value:null},uHistory:{value:null},
    uReproject:{value:new T.Matrix4()},uTexel:{value:new T.Vector2()},uClip:{value:new T.Vector2()},uValid:{value:0}};
  const pass=fragmentShader=>new T.ShaderMaterial({uniforms,vertexShader,fragmentShader,depthWrite:false,depthTest:false});
  const mix=pass(accumulate),copy=pass(show);
  const quad=new T.Mesh(new T.PlaneGeometry(2,2),mix);
  scene.add(quad);
  function queue(renderer){
    const target=renderer.getRenderTarget();
    try{
      quad.material=mix;renderer.setRenderTarget(next);renderer.compile(scene,ortho);
      quad.material=copy;renderer.setRenderTarget(null);renderer.compile(scene,ortho);
    }finally{renderer.setRenderTarget(target);}
  }
  function reset(){valid=false;phase=count=0;}
  function begin(camera,w,h,time){
    if(!historyAllowed(time-stamp,w,h,history))reset();
    current.setSize(w,h);next.setSize(w,h);history.setSize(w,h);
    world.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    uniforms.uReproject.value.copy(world).invert().premultiply(previous);
    previous.copy(world);
    uniforms.uValid.value=valid?1:0;
    uniforms.uClip.value.set(camera.projectionMatrix.elements[10],camera.projectionMatrix.elements[14]);
    uniforms.uTexel.value.set(1/w,1/h);
    stamp=time;
    view.copy(camera,false);
    const [x,y]=phases[phase++%phases.length];
    view.projectionMatrix.elements[8]+=x/(8*w);
    view.projectionMatrix.elements[9]+=y/(8*h);
    view.projectionMatrixInverse.copy(view.projectionMatrix).invert();
    return view;
  }
  function draw(renderer,depth){
    uniforms.uHistory.value=valid?history.texture:null;
    uniforms.uDepth.value=depth;
    quad.material=mix;
    renderer.setRenderTarget(next);
    try{renderer.render(scene,ortho);}finally{renderer.setRenderTarget(null);}
    uniforms.uHistory.value=next.texture;
    quad.material=copy;
    renderer.render(scene,ortho);
    [next,history]=[history,next];
    valid=true;count++;
  }
  return {queue,current,view,begin,draw,reset,samples:()=>count,dispose(){
    for(const v of [history,next,current,mix,copy,quad.geometry])v.dispose();
  }};
}
