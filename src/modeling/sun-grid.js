import * as THREE from 'three';
import { barrierSize } from './bounce-volume.js';
import { returnField } from './day-transport.js';

// A coarse, camera-independent irradiance volume for high-overdraw
// vegetation and live motion. It shares the reflective-sun source and the
// same three-level blocker test as the per-fragment estimator. Store all
// three directional moments in spare colour space beside the barrier
// volume. The sky-depth attachment underneath is never cleared or written.
export function gridLayout(tile){
  const x=16*barrierSize(tile),y=3*tile;
  for(const n of [64,48,32,24,16]){
    const columns=Math.floor((6*tile-x)/n);
    if(!columns)continue;
    const rows=Math.ceil(3*n/columns);
    if(rows*n<=tile)return {n,x,y,columns,width:columns*n,height:rows*n};
  }
}

const vertexShader='void main(){gl_Position=vec4(position.xy,0.,1.);}';
const integrate=returnField+`
  uniform vec4 uBounceGrid;
  layout(location=1) out highp vec4 bandG;
  layout(location=2) out highp vec4 bandB;
  vec4 encodeLobe(vec4 m){
    float e=sqrt(max(m.w,.0));
    return vec4(.5+.5*m.xyz/max(.0001,e),e);
  }
  void main(){
    float n=uBounceGrid.x;
    vec2 pixel=gl_FragCoord.xy;
    vec3 cell=vec3(mod(pixel,n),floor(pixel.x/n)+8.*floor(pixel.y/n)+.5);
    vec3 relative=(cell/n*2.-1.)/uSkyField.x;
    vec3 p=uSkyOrigin+relative,q=relative*uSunAxes;
    float radius=uReflectiveSun.z;
    vec2 dir=vec2(.70710678,.70710678);
    mat2 spiral=mat2(-.73736888,.67549029,-.67549029,-.73736888);
    vec4 R=vec4(0.),G=R,B=R;
    const float inv=1./48.;
    for(int i=0;i<48;i++){
      float t=(float(i)+.48)*inv;
      vec2 delta=dir*(t*radius);
      dir=spiral*dir;
      vec2 uv=(q.xy+delta)*uSkyField.x;
      if(max(abs(uv.x),abs(uv.y))>.996)continue;
      vec2 at=solarUv(uv,0.);
      float depth=textureLod(uDayDepth,at,0.).r;
      if(depth>.99999)continue;
      vec3 segment=uSunAxes*vec3(delta,(.5-depth)*3.4/uSkyField.x-q.z);
      float len=length(segment);
      if(len>radius*1.54||len<.0001)continue;
      vec3 ray=segment/len;
      vec4 info=reflector(at);
      vec3 face=readFieldNormal(info.a);
      float cosine=-dot(face,ray);
      if(cosine<=.0)continue;
      float path=returnVisibility(p,segment,ray,face);
      float disc=2.*radius*radius*t*inv;
      float transfer=min(.42,disc/(len*len+.86*disc))*cosine*path;
      vec3 flux=info.rgb*info.rgb*transfer*(1.-smoothstep(.57,1.54,len/radius));
      vec4 basis=vec4(ray,1.);
      R+=flux.r*basis;G+=flux.g*basis;B+=flux.b*basis;
    }
    gl_FragColor=encodeLobe(R);
    bandG=encodeLobe(G);
    bandB=encodeLobe(B);
  }
`;

const pack=`
  uniform ivec4 layoutInfo;
  uniform sampler2D R,G,B;
  void main(){
    int n=layoutInfo.x;
    ivec2 uv=ivec2(gl_FragCoord.xy)-layoutInfo.yz;
    int slot=uv.x/n+layoutInfo.w*(uv.y/n);
    int k=slot%n;
    ivec2 q=uv%n+ivec2(k%8,k/8)*n;
    if(slot<n)gl_FragColor=texelFetch(R,q,0);
    else if(slot<2*n)gl_FragColor=texelFetch(G,q,0);
    else gl_FragColor=texelFetch(B,q,0);
  }
`;

export function createSunGrid(renderer,U,tile){
  const layout=gridLayout(tile),mode=U.uBounceGrid.value;
  const scene=new THREE.Scene(),camera=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  const options={vertexShader,depthTest:false,depthWrite:false,blending:THREE.NoBlending,toneMapped:false};
  let scratch,gather,blit,panel,stamp,draws=0;
  function allocate(){
    const {n,x,y,columns}=layout;
    scratch=new THREE.WebGLRenderTarget(n*8,n*n/8,{count:3,depthBuffer:false,generateMipmaps:false,
      minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter});
    gather=new THREE.ShaderMaterial({...options,uniforms:U,fragmentShader:integrate});
    const [r,g,b]=scratch.textures;
    blit=new THREE.ShaderMaterial({...options,fragmentShader:pack,uniforms:{
      R:{value:r},G:{value:g},B:{value:b},layoutInfo:{value:[n,x,y,columns]}
    }});
    panel=new THREE.Mesh(new THREE.PlaneGeometry(2,2),gather);scene.add(panel);
  }
  function update(atlas,m,sunRevision,defer,live){
    mode.w=0;
    if(!layout||!m.bounceCache||m.bouncedSun<=.001)return;
    const {n,x,y,columns,width,height}=layout;
    const next=[sunRevision,m.bounceLength,U.uBarrier.value.x].join(':');
    if(next!==stamp&&!defer){
      if(!scratch)allocate();
      const original=renderer.getRenderTarget(),auto=renderer.autoClear,shadows=renderer.shadowMap.enabled;
      const scissor=renderer.getScissor(new THREE.Vector4()),enabled=renderer.getScissorTest();
      const viewport=renderer.getViewport(new THREE.Vector4());
      try{
        mode.set(n,x,columns,0);
        renderer.autoClear=false;renderer.shadowMap.enabled=false;
        panel.material=gather;
        renderer.setRenderTarget(scratch);
        renderer.render(scene,camera);
        panel.material=blit;
        renderer.setRenderTarget(atlas);
        renderer.setViewport(x,y,width,height);
        renderer.setScissor(x,y,width,height);renderer.setScissorTest(true);
        renderer.render(scene,camera);
        draws++;stamp=next;
      }finally{
        renderer.setRenderTarget(original);renderer.setViewport(viewport);renderer.setScissor(scissor);
        renderer.setScissorTest(enabled);renderer.autoClear=auto;renderer.shadowMap.enabled=shadows;
      }
    }
    if(stamp!=null)mode.w=live?2:m.bounceCache;
  }
  function dispose(){
    panel?.geometry.dispose();gather?.dispose();blit?.dispose();scratch?.dispose();
    if(panel)scene.remove(panel);
    panel=blit=gather=scratch=stamp=null;
    mode.set(0,0,0,0);
  }
  function queue(){
    if(!layout)return;
    if(!scratch)allocate();
    panel.material=gather;renderer.compile(scene,camera);
    panel.material=blit;renderer.compile(scene,camera);
  }
  return {queue,update,dispose,stats:()=>({builds:draws,mode:mode.w,cells:mode.w?layout.n:0})};
}
