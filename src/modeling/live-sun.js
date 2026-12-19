import * as T from 'three';
import {windSectors} from './wind-sectors.js';

// Static and animated casters share the exact same orthographic projection.
// The static pass stays resident; the live pass starts with its packed
// shadow AND depth, then rasterizes the moving parts using their own skin,
// alpha and custom depth shaders. No readback, per-frame texture upload,
// extra directional light or changes to any material in the project.
export function createLiveSun(main){
  const surface=new T.WebGLRenderTarget(1,1,{depthBuffer:false});
  const pass=new T.Scene(),roots=new T.Group();
  const matrix=new T.Matrix4();
  const layer=new T.ShaderMaterial({
    side:T.DoubleSide,
    uniforms:{sun:{value:null}},depthTest:true,depthWrite:true,
    vertexShader:`void main(){gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader:`
      #include <packing>
      uniform sampler2D sun;
      void main(){
        vec4 packedDepth=texelFetch(sun,ivec2(gl_FragCoord.xy),0);
        gl_FragColor=packedDepth;
        gl_FragDepth=unpackRGBAToDepth(packedDepth);
      }`
  });
  const plane=new T.BufferGeometry();
  plane.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3));
  const material=new T.MeshBasicMaterial({side:T.DoubleSide});
  const base=new T.Mesh(plane,material);
  base.frustumCulled=false;base.castShadow=true;base.customDepthMaterial=layer;
  let aligned=false,stamp='',fieldKey='',cache=null,source,plants,anchor,packets,stripe,scanned,builds=0,draws=0,copies=0,regions=0,scans=0;
  const sample=map=>{source=map;layer.uniforms.sun.value=map.texture;};
  function releaseWind(){
    packets?.dispose();packets=null;fieldKey='';scanned=stripe=null;
    plants?.dispose();plants=null;
    anchor?.dispose();anchor=null;
  }
  // Remember the exact light transport at the field's epoch. Both
  // visibility queries will start at the same subpixel, so projection
  // rounding on fine foliage cannot create false highlights or self-shadow.
  function remember(renderer,from){
    const last=renderer.getRenderTarget(),gl=renderer.getContext();
    anchor??=new T.WebGLRenderTarget(from.width,from.height,{
      minFilter:from.texture.minFilter,magFilter:from.texture.magFilter,depthBuffer:false});
    renderer.setRenderTarget(anchor);
    const read=renderer.properties.get(from).__webglFramebuffer;
    const write=renderer.properties.get(anchor).__webglFramebuffer;
    try{
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER,read);
      gl.blitFramebuffer(0,0,from.width,from.height,0,0,from.width,from.height,gl.COLOR_BUFFER_BIT,gl.NEAREST);
    }finally{gl.bindFramebuffer(gl.READ_FRAMEBUFFER,write);renderer.setRenderTarget(last);}
  }
  const rect=(dst,x,y,w,h,draw)=>{
    const old=dst.scissor.clone(),active=dst.scissorTest;
    dst.scissor.set(x,y,w,h);dst.scissorTest=true;
    try{draw();}finally{dst.scissor.copy(old);dst.scissorTest=active;}
  };
  // Both maps are single-sampled and have identical depth formats. Copy
  // the real depth attachment, not a value reconstructed from packed RGBA.
  // The fragment fallback also works on backends hiding their FBOs.
  base.onBeforeShadow=renderer=>{
    const gl=renderer.getContext(),dst=renderer.getRenderTarget();
    const read=renderer.properties.get(source).__webglFramebuffer;
    const write=dst&&renderer.properties.get(dst).__webglFramebuffer;
    plane.setDrawRange(0,3);
    if(!gl.blitFramebuffer||!read||!write||read===write||source.samples||dst.samples||
        Array.isArray(read)||Array.isArray(write)||source.width!==dst.width||source.height!==dst.height)return;
    const {x,y,z:w,w:h}=dst.scissorTest?dst.scissor:{x:0,y:0,z:source.width,w:source.height};
    // setRenderTarget binds both sides in this pass. Restore both
    // rather than leaving read state attached to the previous light.
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,read);
    try{
      if(stripe&&dst.scissorTest){
        // Only the camera samples this stripe. The character pass below
        // restores both attachments everywhere its geometry can rasterize.
        // Never clear (or copy 24-bit Z for) the rest of the light map.
        const a=stripe.x,b=a+stripe.width;
        gl.disable(gl.SCISSOR_TEST);
        try{gl.blitFramebuffer(a,0,b,dst.height,a,0,b,dst.height,gl.COLOR_BUFFER_BIT,gl.NEAREST);}
        finally{gl.enable(gl.SCISSOR_TEST);}
        copies++;
      }
      gl.blitFramebuffer(x,y,x+w,y+h,x,y,x+w,y+h,gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT,gl.NEAREST);
      plane.setDrawRange(0,0);
      copies++;
    }finally{gl.bindFramebuffer(gl.READ_FRAMEBUFFER,write);}
  };
  // Use a non-owning list exactly for the duration of a shadow pass. The
  // empty scene keeps the renderer's normal render state stack active, but
  // doesn't also draw the entire shadow set into a dummy colour buffer.
  function draw(renderer,light,camera,parts,movers,reuse,region,wind=[],key='',water=null,adjacent=false){
    const previous=renderer.getRenderTarget();
    const shadow=light.shadow;
    renderer.setRenderTarget(surface);
    // Keep the primary rig's light counts. Otherwise the first frame of
    // animation would compile another set of depth-material variants.
    pass.children=main.children.filter(node=>node.isLight);
    renderer.shadowMap.needsUpdate=false;
    const moving=new Set(movers);
    const background=[];
    for(const part of parts.values())if(part.group.visible&&!moving.has(part.group))background.push(part.group);
    light.updateMatrixWorld(true);light.target.updateMatrixWorld(true);
    const render=objects=>{
      roots.children=objects;
      renderer.shadowMap.needsUpdate=true;
      renderer.shadowMap.render([light],roots,camera);
    };
    pass.onAfterRender=()=>{
      const resident=key&&key===stamp&&cache&&cache.width===shadow.mapSize.width;
      if(!resident&&(!aligned||!reuse||!cache||cache.width!==shadow.mapSize.width)){
        stamp='';
        // A held-foot edit uses a different, fully evaluated static pass.
        // Its cache may replace the base Z map, but never the immutable
        // reference associated with an existing playback light field.
        if((key&&fieldKey!==key)||(cache&&cache.width!==shadow.mapSize.width))releaseWind();
        if(cache&&cache.width!==shadow.mapSize.width){cache.dispose();cache=null;}
        const active=shadow.map;
        shadow.map=cache;
        try{
          for(const patch of wind)patch.castShadow=false;
          try{render(background);}
          finally{for(const patch of wind)patch.castShadow=true;}
          cache=shadow.map;matrix.copy(shadow.matrix);builds++;stamp=key;
        }finally{shadow.map=active;}
      }
      scanned=stripe=null;sample(cache);
      // Separate clean foliage from the animated rig. Refresh one native
      // light-space interval and copy it to the working map before restoring
      // the union of the two poses. No previous character shadow can stick.
      if(wind.length){
        const active=shadow.map;
        shadow.map=plants;
        let lane;
        try{
          if(!plants){
            // Build today's complete map from its actual angular batches.
            // The first animation cycle must not allocate and upload
            // hundreds of new instance buffers over twelve separate frames.
            packets=windSectors(shadow.camera,wind,cache.width,12,[],camera,water);
            plants=shadow.map=cache.clone();
            for(const band of packets.lanes){
              rect(plants,band.x,0,band.width,plants.height,()=>render([base,...band.meshes]));
            }
            remember(renderer,plants);fieldKey=key;
          }else if(!reuse&&!(adjacent&&resident&&aligned)){
            // A settled camera overwrites only the working map. If its
            // next sample is adjacent the independent wind map is still
            // valid: advance one sector, but restore the ENTIRE live map.
            render([base,...wind]);
            plants=shadow.map;
          }else{
            lane=scanned=packets.lanes[scans++%packets.lanes.length];
            rect(plants,lane.x,0,lane.width,plants.height,()=>render([base,...lane.meshes]));
          }
        }finally{shadow.map=active;}
        sample(plants);
        if(lane&&region&&active){
          const read=renderer.properties.get(plants).__webglFramebuffer;
          const write=renderer.properties.get(active).__webglFramebuffer;
          if(read&&write&&read!==write&&!Array.isArray(read)&&!Array.isArray(write)&&!plants.samples&&!active.samples&&
              plants.width===active.width&&plants.height===active.height)stripe=lane;
          else rect(active,lane.x,0,lane.width,active.height,()=>render([base]));
        }
      }
      // Three applies the target's scissor before clearing. The union
      // includes positions vacated by the last pose, not only new casters.
      const dst=shadow.map;
      if(region&&reuse&&dst&&!dst.scissorTest&&matrix.equals(shadow.matrix)&&
          renderer.shadowMap.type!==T.VSMShadowMap){
        const {width:w,height:h}=dst,save=dst.scissor.clone();
        const x=Math.max(0,Math.floor(region.minX*w)-3),y=Math.max(0,Math.floor(region.minY*h)-3);
        const right=Math.min(w,Math.ceil(region.maxX*w)+3),top=Math.min(h,Math.ceil(region.maxY*h)+3);
        if(right>x&&top>y){
          dst.scissor.set(x,y,right-x,top-y);
          dst.scissorTest=true;regions++;
        }
        try{render([base,...movers]);}
        finally{dst.scissor.copy(save);dst.scissorTest=false;}
      }else render([base,...movers]);
      // A moved light would require a different static projection. Never
      // publish a mismatched pair if a future light rig changes mid-pass.
      aligned=matrix.equals(shadow.matrix);
      if(!aligned){
        stamp='';
        render([...background,...movers]);
      }
      stripe=null;draws++;
    };
    try{renderer.render(pass,camera);}
    finally{
      pass.onAfterRender=T.Scene.prototype.onAfterRender;
      roots.children=[];pass.children=[];
      renderer.setRenderTarget(previous);
    }
  }
  function queue(renderer,camera){
    const scene=new T.Scene();
    scene.add(new T.Mesh(plane,layer));
    renderer.compile(scene,camera,main);
  }
  return {draw,queue,fixed:()=>aligned&&!!cache,staticLayer:()=>({base:anchor||cache,shade:plants,lane:scanned}),stats:()=>({builds,draws,copies,regions,scans}),dispose(){
    releaseWind();
    surface.dispose();cache?.dispose();plane.dispose();material.dispose();layer.dispose();
  }};
}
