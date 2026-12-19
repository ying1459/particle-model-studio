import * as T from 'three';
import {visitSupport} from './skin-support.js';

const vertexShader='void main(){gl_Position=vec4(position.xy,0.,1.);}';
const fragmentShader=`
  uniform sampler2D frame;
  uniform int blockSize;
  uniform vec4 screen;
  void main(){
    ivec2 o=ivec2(gl_FragCoord.xy)*blockSize;
    if(all(lessThanEqual(vec2(o),screen.zw))&&all(greaterThanEqual(vec2(o+blockSize),screen.xy))){
      gl_FragColor=vec4(1.);return;
    }
    ivec2 cap=textureSize(frame,0)-1;
    float a=1.;
    for(int y=0;y<blockSize;y++)for(int x=0;x<blockSize;x++){
      a=min(a,texelFetch(frame,min(cap,o+ivec2(x,y)),0).a);
    }
    gl_FragColor=vec4(a<.99?1.:0.);
  }
`;
function region(){
  return {minX:Infinity,maxX:-Infinity,minY:Infinity,maxY:-Infinity};
}
function extend(d,x,y){
  d.minX=Math.min(d.minX,x);d.maxX=Math.max(d.maxX,x);
  d.minY=Math.min(d.minY,y);d.maxY=Math.max(d.maxY,y);
}
function pad(box,x,y=x){
  box.minX-=x;box.maxX+=x;box.minY-=y;box.maxY+=y;
}
function contains(a,b){
  return b.minX>=a.minX&&b.maxX<=a.maxX&&b.minY>=a.minY&&b.maxY<=a.maxY;
}
const eye=new T.Matrix4(),light=new T.Matrix4();
export function coverage(camera,sun,movers,all=false){
  const world=all?new T.Box3():null;
  const screen=region(),shadow=region(),rigid=[];
  const projection=new T.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
  let valid=true;
  for(const root of movers)root.traverseVisible(o=>{
    if(!valid||!o.isMesh)return;
    if(o.isInstancedMesh||o.isBatchedMesh){valid=false;return;}
    if(!all&&!o.isSkinnedMesh&&!o.morphTargetInfluences?.length){
      // A rig can carry scenery (a floor, set or backdrop) in the very
      // same asset. Keep it drawn, with all shadows; a rigid attachment
      // that moves invalidates the field before we reuse any pixel.
      const g=o.geometry;
      rigid.push(o.id,o.matrixWorld.elements,g.id,g.attributes.position.version,
        g.index?.version,g.drawRange.start,g.drawRange.count,o.material?.version);
      return;
    }
    const a=eye.multiplyMatrices(projection,o.matrixWorld).elements;
    const b=light.multiplyMatrices(sun.shadow.matrix,o.matrixWorld).elements;
    const m=o.matrixWorld.elements;
    const include=(x,y,z)=>{
      if(world){
        const i=m[0]*x+m[4]*y+m[8]*z+m[12],
          j=m[1]*x+m[5]*y+m[9]*z+m[13],k=m[2]*x+m[6]*y+m[10]*z+m[14];
        const {min,max}=world;
        min.x=Math.min(min.x,i);min.y=Math.min(min.y,j);min.z=Math.min(min.z,k);
        max.x=Math.max(max.x,i);max.y=Math.max(max.y,j);max.z=Math.max(max.z,k);
      }
      const w=a[3]*x+a[7]*y+a[11]*z+a[15];
      if(!(w>camera.near)){valid=false;return;}
      const u=(a[0]*x+a[4]*y+a[8]*z+a[12])/w;
      const v=(a[1]*x+a[5]*y+a[9]*z+a[13])/w;
      extend(screen,u,v);
      extend(shadow,b[0]*x+b[4]*y+b[8]*z+b[12],b[1]*x+b[5]*y+b[9]*z+b[13]);
    };
    if(!visitSupport(o,include,all))valid=false;
  });
  if(valid&&Number.isFinite(screen.minX+screen.minY+shadow.minX+shadow.minY))return {screen,shadow,world,rigid:rigid.join(';')};
}

// A summed-area table of the live tiles. A static instanced plant may
// be omitted only if its entire wind-swept box misses every active tile.
export function tileMask(w,h,data){
  const nx=Math.ceil(w/16),ny=Math.ceil(h/16),stride=nx+1;
  const counts=new Uint32Array(stride*(ny+1));
  let minX=nx,maxX=0,minY=ny,maxY=0;
  for(let y=0,p=0;y<ny;y++){
    let row=0;
    for(let x=0;x<nx;x++,p+=4){
      if(data[p]){
        minX=Math.min(minX,x);maxX=Math.max(maxX,x+1);
        minY=Math.min(minY,y);maxY=Math.max(maxY,y+1);
        row++;
      }
      const i=(y+1)*stride+x+1;
      counts[i]=counts[i-stride]+row;
    }
  }
  const limit=(v,n)=>Math.max(0,Math.min(n,v));
  const hidden=(left,bottom,right,top)=>{
    const x0=limit(Math.floor((left+1)*w/32-.13),nx),x1=limit(Math.ceil((right+1)*w/32+.13),nx);
    const y0=limit(Math.floor((bottom+1)*h/32-.13),ny)*stride,y1=limit(Math.ceil((top+1)*h/32+.13),ny)*stride;
    return counts[y1+x1]-counts[y1+x0]-counts[y0+x1]+counts[y0+x0]===0;
  };
  const x=Math.max(0,minX*16-3),y=Math.max(0,minY*16-3);
  const width=Math.min(maxX*16+3,w)-x,height=Math.min(maxY*16+3,h)-y;
  if(width<=0||height<=0)return null;
  return {x,y,width,height,hidden,area:counts.at(-1)/(nx*ny)};
}

export function receiverField(gesture){
  const scan=new T.ShaderMaterial({vertexShader,fragmentShader,uniforms:{frame:{value:null},screen:{value:new T.Vector4()},blockSize:{value:16}},
    toneMapped:false,blending:T.NoBlending,depthWrite:false,depthTest:false});
  const wipe=new T.ShaderMaterial({
    vertexShader:'void main(){gl_Position=vec4(position.xy,1.,1.);}',
    fragmentShader:`
      uniform sampler2D tiles;
      uniform vec3 clearColor;
      void main(){
        if(texelFetch(tiles,ivec2(gl_FragCoord.xy)/16,0).r<.5)discard;
        gl_FragColor=vec4(clearColor,1.);
      }`,
    uniforms:{tiles:{value:null},clearColor:{value:new T.Color()}},
    depthTest:true,depthWrite:true,depthFunc:T.AlwaysDepth,stencilWrite:true,stencilRef:1,
    stencilFunc:T.AlwaysStencilFunc,stencilZPass:T.ReplaceStencilOp,blending:T.NoBlending,toneMapped:false
  });
  const plane=new T.Mesh(new T.PlaneGeometry(2,2),scan);
  const camera=new T.OrthographicCamera(-1,1,1,-1,0,1),quad=new T.Scene();
  quad.add(plane);
  const mask=new T.WebGLRenderTarget(1,1,{depthBuffer:false});
  let key='',bounds,frames=0,builds=0,ms=0,extra=0,extent,part;
  const clip=new T.Vector4();
  let pbo,gl,fence,partial=null;
  const sparse={reset,hidden:null};
  const cancel=()=>{
    if(fence)gl.deleteSync(fence);
    fence=null;
    sparse.hidden=null;part=undefined;
    partial=null;
  };
  function query(renderer,target){
    const {width:w,height:h}=target;
    const nx=Math.ceil(w/16),ny=Math.ceil(h/16);
    mask.setSize(nx,ny);
    clip.set(0,0,w,h);
    const screen=bounds.screen;
    const l=Math.floor((screen.minX+1)*w*.5),r=Math.ceil((screen.maxX+1)*w*.5);
    const b=Math.floor((screen.minY+1)*h*.5),t=Math.ceil((screen.maxY+1)*h*.5);
    extent=[l,b,r,t];
    scan.uniforms.screen.value.set(l-3,b-3,r+3,t+3);
    wipe.uniforms.tiles.value=mask.texture;
    const previous=renderer.getRenderTarget();
    gl=renderer.getContext();
    try{
      scan.uniforms.frame.value=target.texture;
      renderer.setRenderTarget(mask);renderer.render(quad,camera);
      // A readback may span several frames. The stencil works immediately;
      // CPU instance culling is optional and never waits for the GPU.
      pbo??=gl.createBuffer();
      if(!pbo)return;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER,pbo);
      gl.bufferData(gl.PIXEL_PACK_BUFFER,nx*ny*4,gl.STREAM_READ);
      gl.readPixels(0,0,nx,ny,gl.RGBA,gl.UNSIGNED_BYTE,0);
      fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
    }finally{
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null);
      renderer.setRenderTarget(previous);scan.uniforms.frame.value=null;
    }
  }
  function poll(target){
    if(!fence)return;
    const status=gl.clientWaitSync(fence,0,0);
    if(status===gl.TIMEOUT_EXPIRED)return;
    gl.deleteSync(fence);fence=null;
    if(status===gl.WAIT_FAILED)return;
    const data=new Uint8Array(mask.width*mask.height*4);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER,pbo);
    try{gl.getBufferSubData(gl.PIXEL_PACK_BUFFER,0,data);}
    finally{gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null);}
    const coverageTest=tileMask(target.width,target.height,data);
    if(coverageTest){
      const {x,y,width,height,area,hidden}=coverageTest;
      sparse.hidden=hidden;part=area;
      clip.set(x,y,width,height);
    }
  }
  function reset(renderer){
    renderer.renderBufferDirect(camera,null,plane.geometry,wipe,plane,null);
    const stencil=renderer.state.buffers.stencil;
    stencil.setTest(true);
    stencil.setFunc(T.EqualStencilFunc,1,255);
    stencil.setOp(T.KeepStencilOp,T.KeepStencilOp,T.KeepStencilOp);
    stencil.setLocked(true);
  }
  function measure(view,sun,movers){
    const start=performance.now();
    const current=coverage(view,sun,movers);
    ms+=performance.now()-start;frames++;
    return current;
  }
  function fits(stamp,current){
    return !!(stamp&&key===stamp&&current&&current.rigid===bounds.rigid&&
      contains(bounds.screen,current.screen)&&contains(bounds.shadow,current.shadow));
  }
  // The original envelope includes both the old pose and all subsequent
  // poses in this gesture. If it is exceeded, the *whole* sun map must
  // be restored before any view (including the lake) reads the light.
  function window(view,sun,stamp,movers){
    if(!stamp)return;
    const current=measure(view,sun,movers);
    const shadow=fits(stamp,current)?bounds.shadow:null;
    const domain=shadow||current&&{...current.shadow};
    if(domain&&!shadow)pad(domain,.0025);
    return {current,shadow,domain,matrix:sun.shadow.matrix.clone()};
  }
  function begin(renderer,scene,world,target,view,sun,stamp,movers,opaque,checked){
    partial=null;
    if(checked&&!checked.matrix.equals(sun.shadow.matrix)){release();checked=null;}
    const current=checked?checked.current:measure(view,sun,movers);
    if(!current){release();return opaque();}
    if(!fits(stamp,current)||bounds.sealed!==!!checked?.sealed){
      release();builds++;bounds=current;
      pad(bounds.screen,Math.max(.019,(current.screen.maxX-current.screen.minX)*.165),
        Math.max(.019,(current.screen.maxY-current.screen.minY)*.085));
      if(checked?.domain)bounds.shadow=checked.domain;
      else pad(bounds.shadow,.0025);
      bounds.sealed=!!checked?.sealed;
      const {minX,minY,maxX,maxY}=bounds.shadow;
      gesture.value.set(minX,minY,maxX,maxY);
      const water=world.lake.material.uniforms.uTraceLake;
      water.value=!bounds.sealed;
      let n;
      try{n=opaque();}
      finally{gesture.value.set(1,1,0,0);water.value=false;}
      const st=performance.now();
      query(renderer,target);extra+=performance.now()-st;
      key=stamp;
      return n;
    }
    poll(target);partial=mask.texture;
    target.scissor.copy(clip);
    target.scissorTest=true;
    const back=scene.background,auto=renderer.autoClear;
    wipe.uniforms.clearColor.value.copy(back?.isColor?back:renderer.getClearColor(new T.Color()));
    renderer.autoClear=false;scene.background=null;
    try{return opaque(sparse);}
    finally{
      const stencil=renderer.state.buffers.stencil;
      stencil.setLocked(false);stencil.setTest(false);
      scene.background=back;renderer.autoClear=auto;
      target.scissorTest=false;target.scissor.set(0,0,target.width,target.height);
    }
  }
  function release(){key='';cancel();}
  return {begin,release,window,tiles:()=>partial,stats:()=>({frames,builds,active:!!key,clip:clip.toArray(),extent,part,ms:ms/Math.max(1,frames),stall:extra/Math.max(1,builds)}),
    queue(renderer){renderer.compile(quad,camera);plane.material=wipe;renderer.compile(quad,camera);plane.material=scan;},
    dispose(){release();if(pbo)gl.deleteBuffer(pbo);wipe.dispose();scan.dispose();mask.dispose();plane.geometry.dispose();}};
}
