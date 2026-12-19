import * as THREE from 'three';

// Capture exactly the resolved full-preview framebuffer, including grain,
// masks, wind, glass, depth of field and reflections, not a proxy scene.
// Keep GL's row order so playback requires neither a copy nor a flip.
export function previewPixels(renderer){
  let texture,material,screen,camera;
  const free=[],pending=[];
  // A PBO is an ordered snapshot, not a live reference to the canvas.
  // Keep at most one next frame on the GPU while retrieving its predecessor.
  function enqueue(){
    const gl=renderer.getContext(),length=gl.drawingBufferWidth*gl.drawingBufferHeight*4;
    if(renderer.getRenderTarget()||!length||gl.isContextLost()||pending.length>=2)throw Error('试播读回队列状态异常。');
    const slot=free.pop()||{pbo:gl.createBuffer(),capacity:0};
    if(!slot.pbo)throw Error('试播读回缓冲不可用。');
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER,slot.pbo);
    try{
      if(slot.capacity!==length){
        gl.bufferData(gl.PIXEL_PACK_BUFFER,length,gl.STREAM_READ);slot.capacity=length;
      }
      gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,0);
      slot.fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
      if(!slot.fence)throw Error('试播画面读回失败。');
      gl.flush();
      pending.push(slot);
    }catch(e){gl.deleteBuffer(slot.pbo);throw e;}
    finally{gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null);}
  }
  async function awaitFence(fence){
    const gl=renderer.getContext(),start=performance.now();
    for(;;){
      const status=gl.clientWaitSync(fence,0,0);
      if(status===gl.WAIT_FAILED||gl.isContextLost()||performance.now()-start>45000)
        throw Error('预览帧读取超时。');
      if(status!==gl.TIMEOUT_EXPIRED)return;
      await new Promise(r=>setTimeout(r,2));
    }
  }
  async function ready(){
    const slot=pending[0];
    if(slot){
      if(!slot.ready){await awaitFence(slot.fence);slot.ready=true;}
      return;
    }
    // Drain the last interactive/refinement pass before the first sample.
    const gl=renderer.getContext(),fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
    if(!fence)throw Error('显卡未就绪。');
    try{gl.flush();await awaitFence(fence);}
    finally{gl.deleteSync(fence);}
  }
  async function capture(out){
    if(!pending.length)enqueue();
    await ready();
    const gl=renderer.getContext(),slot=pending.shift();
    try{
      if(out.length!==slot.capacity)throw Error('试播尺寸已改变。');
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER,slot.pbo);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER,0,out);
      const error=gl.getError();
      if(error!==gl.NO_ERROR)throw Error('显卡读取预览帧失败：'+error);
      return out;
    }finally{
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null);gl.deleteSync(slot.fence);
      slot.ready=false;slot.fence=null;free.push(slot);
    }
  }
  function releaseCapture(){
    const gl=renderer.getContext();
    for(const slot of [...free,...pending]){
      if(slot.fence)gl.deleteSync(slot.fence);
      gl.deleteBuffer(slot.pbo);
    }
    pending.length=free.length=0;
  }
  function show(data,w,h){
    if(w*h*4!==data.length)throw Error('预览帧尺寸不匹配。');
    if(texture&&(texture.image.width!==w||texture.image.height!==h))dispose();
    if(!texture){
      texture=new THREE.DataTexture(data,w,h);
      material=new THREE.RawShaderMaterial({uniforms:{pixels:{value:texture}},glslVersion:THREE.GLSL3,
        depthTest:false,depthWrite:false,toneMapped:false,
        vertexShader:'in vec3 position;void main(){gl_Position=vec4(position.xy,0.,1.);}',
        fragmentShader:'precision highp float;uniform highp sampler2D pixels;out vec4 result;void main(){result=texelFetch(pixels,ivec2(gl_FragCoord.xy),0);}'});
      screen=new THREE.Mesh(new THREE.PlaneGeometry(2,2),material);
      screen.frustumCulled=false;
      camera=new THREE.Camera();
    }
    if(renderer.domElement.width!==w||renderer.domElement.height!==h)renderer.setSize(w,h,false);
    texture.image.data=data;texture.needsUpdate=true;
    renderer.setRenderTarget(null);
    renderer.render(screen,camera);
  }
  function dispose(){
    texture?.dispose();material?.dispose();screen?.geometry.dispose();
    releaseCapture();
    texture=screen=material=camera=null;
  }
  return {enqueue,ready,capture,releaseCapture,show,dispose};
}
