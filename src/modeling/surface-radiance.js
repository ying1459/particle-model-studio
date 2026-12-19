import * as T from 'three';
import {movingCanopies} from './cover-window.js';
import {solidVisibility} from './solid-visibility.js';
import {bladeSky} from './blade-sky.js';
import {coverage} from './receiver-field.js';
import {signal,withResponse} from './radiance-write.js';
import {transportGLSL,canopyGLSL,perimeterGLSL} from './radiance-light.js';

export function createSurfaceField(day,penumbra,world,mirror=false){
  const depth=new T.DepthTexture(1,1,mirror?T.UnsignedIntType:T.UnsignedInt248Type);
  if(!mirror)depth.format=T.DepthStencilFormat;
  const field=new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,depthBuffer:true,stencilBuffer:!mirror,depthTexture:depth});
  const layers=[field,...Array.from({length:4},()=>new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,depthBuffer:false}))];
  // Use the real MSAA (or mirror) surface as scratch. Only the resolved
  // radiometric attributes have to stay resident. Keeping four extra
  // multisample colour and depth attachments exhausted smaller GPUs.
  function transfer(renderer,from,to){
    const gl=renderer.getContext();
    renderer.setRenderTarget(to);
    const read=renderer.properties.get(from).__webglFramebuffer;
    const write=renderer.properties.get(to).__webglFramebuffer;
    if(!read||!write||read===write||Array.isArray(read)||Array.isArray(write))throw Error('当前后端不支持光场传输。');
    const {x,y,z:w,w:h}=from.viewport;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,read);
    try{
      gl.blitFramebuffer(x,y,x+w,y+h,x,y,x+w,y+h,
        gl.COLOR_BUFFER_BIT|(to.depthTexture?gl.DEPTH_BUFFER_BIT:0),gl.NEAREST);
    }finally{gl.bindFramebuffer(gl.READ_FRAMEBUFFER,write);}
  }
  const dome=new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,depthBuffer:false});
  const foliage=new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,format:T.RGFormat,depthBuffer:false});
  const edge=new T.WebGLRenderTarget(1,1,{format:T.RedFormat,depthBuffer:false,
    minFilter:T.NearestFilter,magFilter:T.NearestFilter});
  const live=new T.Scene(),skyPass=new T.Scene();
  const [radiance,keyTerm,swing,detail,pulse]=layers.map(t=>t.texture);
  const horizon=world.sky.material;
  const sky=new T.Mesh(world.sky.geometry,new T.ShaderMaterial({
    side:horizon.side,depthWrite:false,depthTest:false,
    uniforms:{...horizon.uniforms,coverageAtlas:{value:radiance}},
    vertexShader:horizon.vertexShader,
    fragmentShader:'uniform highp sampler2D coverageAtlas;\n'+horizon.fragmentShader.replace('void main(){',
      'void main(){ if(texelFetch(coverageAtlas,ivec2(gl_FragCoord.xy),0).a>.9999)discard;')
  }));
  sky.frustumCulled=false;skyPass.add(sky);
  const matrix=()=>({value:new T.Matrix4()}),vector=()=>({value:new T.Vector4()});
  const U={...day.uniforms,...penumbra.responses,radiance:{value:radiance},zField:{value:field.depthTexture},
    keyTerm:{value:keyTerm},swing:{value:swing},detail:{value:detail},dome:{value:dome.texture},
    perimeter:{value:edge.texture},useCanopy:{value:false},canopy:{value:foliage.texture},uLane:{value:new T.Vector2()},
    staticSun:{value:null},currentSun:{value:null},sunRegion:vector(),viewRect:vector(),shadowData:vector(),
    pulse:{value:pulse},carrierA:vector(),carrierB:vector(),inverseLens:matrix(),viewToWorld:matrix(),lightClip:matrix()};
  const fill=new T.ShaderMaterial({
    uniforms:U,depthTest:true,depthFunc:T.AlwaysDepth,depthWrite:true,toneMapped:false,blending:T.NoBlending,
    vertexShader:'void main(){gl_Position=vec4(position.xy,0.,1.);}',fragmentShader:transportGLSL
  });
  const plane=new T.Mesh(new T.PlaneGeometry(2,2),fill);
  const bg=new T.Group();bg.renderOrder=-9000000;bg.add(plane);plane.frustumCulled=false;
  const sunlight=new T.ShaderMaterial({uniforms:U,toneMapped:false,depthTest:false,depthWrite:false,
    blending:T.NoBlending,vertexShader:fill.vertexShader,fragmentShader:canopyGLSL});
  const boundary=new T.ShaderMaterial({uniforms:U,toneMapped:false,depthTest:false,depthWrite:false,
    blending:T.NoBlending,vertexShader:fill.vertexShader,fragmentShader:perimeterGLSL});
  const outline=new T.Scene(),rim=new T.Mesh(plane.geometry,boundary);
  rim.frustumCulled=false;outline.add(rim);
  const illumination=new T.Scene(),caster=new T.Mesh(plane.geometry,sunlight);
  caster.frustumCulled=false;illumination.add(caster);
  const grass=[],wind=[],land=[],prepass=solidVisibility(live),blades=bladeSky(day);
  const warm=live.children.slice();
  const behind={land,reset(){}};
  let key='',builds=0,frames=0,tris=0;
  let prior,active,sweep=null,phase=0;
  let canopies=0,strength;
  function mobile(content,movers,stamp,camera,width,height,amplitude){
    if(key!==stamp){
      strength=amplitude;
      wind.length=grass.length=land.length=0;
      for(const root of content.children)if(!movers.includes(root))root.traverseVisible(node=>{
        if(node.userData.landMaterial)land.push(node);
        if(node.isInstancedMesh&&node.userData.groundCover&&node.customDepthMaterial){
          if(node.castShadow)wind.push(node);
          if(['meadow','reed','blade','bloom'].includes(node.userData.coverKind))grass.push(node);
        }
      });
      if(!mirror){
        const ground=new Set(grass);
        const branches=movingCanopies(camera,wind.filter(n=>!ground.has(n)),land,width,height,amplitude);
        canopies=branches.length;
        grass.push(...branches);
      }
    }
    return wind;
  }
  function shadow(view,light,movers,reuse){
    active=coverage(view,light,movers,true);
    const old=prior;
    prior=active;
    sweep=null;
    if(active&&old&&reuse&&old.rigid===active.rigid&&!active.rigid){
      const a=old.screen,b=active.screen;
      sweep={minX:Math.min(a.minX,b.minX),minY:Math.min(a.minY,b.minY),
        maxX:Math.max(a.maxX,b.maxX),maxY:Math.max(a.maxY,b.maxY),phase:phase++%10};
    }
    if(old&&reuse&&active&&old.rigid===active.rigid){
      const a=old.shadow,b=active.shadow;
      return {minX:Math.min(a.minX,b.minX),minY:Math.min(a.minY,b.minY),
        maxX:Math.max(a.maxX,b.maxX),maxY:Math.max(a.maxY,b.maxY)};
    }
  }
  const frustum=new T.Frustum(),reflectedClip=new T.Matrix4();
  let reflections=0,reflectionBodies=0;
  function reflection(view){
    reflections++;
    const test=active?.world;
    if(!test||frustum.setFromProjectionMatrix(reflectedClip.multiplyMatrices(view.projectionMatrix,view.matrixWorldInverse)).intersectsBox(test)){
      reflectionBodies++;return true;
    }
    return false;
  }
  function draw(renderer,main,content,world,view,visibility,movers,dst,stamp,light,{base:baseSun,shade,lane},time,subject=true,guide=null){
    const initial=stamp!==key;
    const {shadow}=light;
    if(stamp!==key){
      builds++;
      if(!mirror)blades.build(renderer,view,land,grass,strength);
      const keep=content.children,back=main.background,backWorld=world.root.visible,activeSun=shadow.map;
      const clear=renderer.getClearColor(new T.Color()),alpha=renderer.getClearAlpha();
      for(const layer of [...layers,dome,foliage,edge]){
        layer.setSize(dst.width,dst.height);layer.viewport.copy(dst.viewport);
        layer.scissorTest=mirror;layer.scissor.copy(dst.viewport);
      }
      content.children=keep.filter(o=>!movers.includes(o));
      for(const node of grass)node.visible=false;
      // A drafting grid is transparent and must remain live, depth
      // tested against the animated subject, not written into five layers.
      if(guide)guide.visible=false;
      world.root.visible=false;main.background=null;renderer.setClearColor(0,0);
      shadow.map=baseSun;
      const before=signal.value;
      try{
        // The built-in floor is a direct child of the scene. Give it
        // the same response channels as authored land or asset meshes.
        withResponse([...content.children,...main.children.filter(n=>n.visible&&n.isMesh)],()=>{
          for(let i=0;i<layers.length;i++){
            signal.value=i;
            if(mirror)visibility.begin(view,null);else visibility.begin(view,dst,true);
            try{
              renderer.setRenderTarget(dst);renderer.render(main,view);
              transfer(renderer,dst,layers[i]);
              tris=renderer.info.render.triangles;
            }finally{tris-=visibility.end()||0;}
          }
        });
        U.viewRect.value.copy(dst.viewport);
        renderer.setRenderTarget(edge);renderer.render(outline,view);
        key=stamp;
      }finally{
        signal.value=before;
        for(const node of grass)node.visible=true;
        if(guide)guide.visible=true;
        content.children=keep;world.root.visible=backWorld;shadow.map=activeSun;main.background=back;
        renderer.setRenderTarget(null);renderer.setClearColor(clear,alpha);
      }
    }
    const a=time*1.84;
    U.carrierA.value.set(.71*Math.cos(a),-.71*Math.sin(a),.46*Math.cos(a*1.42),-.46*Math.sin(a*1.42));
    U.carrierB.value.set(.24*Math.cos(a*2.63),-.24*Math.sin(a*2.63),Math.cos(a*4.27),Math.sin(a*4.27));
    U.viewRect.value.copy(dst.viewport);
    U.staticSun.value=baseSun.texture;U.currentSun.value=shadow.map.texture;
    U.lightClip.value.copy(shadow.matrix);
    U.shadowData.value.set(shadow.mapSize.x,shadow.mapSize.y,shadow.bias,shadow.normalBias);
    U.inverseLens.value.copy(view.projectionMatrixInverse);
    U.viewToWorld.value.copy(view.matrixWorld);
    U.useCanopy.value=!!shade&&!mirror;
    if(U.useCanopy.value){
      // A foliage sector can change only the receivers whose filter disks
      // meet it. Retain all other exact PCSS values in the anchor's space.
      const {x,z,w}=U.uStudioPenumbra.value,margin=Math.max(x*z,w)+4/shade.width;
      if(lane&&!initial)U.uLane.value.set(lane.x/shade.width-margin,(lane.x+lane.width)/shade.width+margin);
      else U.uLane.value.set(-1e20,1e20);
      const clear=renderer.autoClear;
      U.currentSun.value=shade.texture;
      renderer.setRenderTarget(foliage);renderer.autoClear=false;
      try{renderer.render(illumination,view);}
      finally{renderer.autoClear=clear;renderer.setRenderTarget(null);U.currentSun.value=shadow.map.texture;}
    }
    if(active&&!active.rigid){
      const b=active.shadow;
      U.sunRegion.value.set(b.minX,b.minY,b.maxX,b.maxY);
    }else U.sunRegion.value.set(0,0,1,1);
    if(main.background?.isColor){
      if(initial){
        const clear=renderer.getClearColor(new T.Color()),alpha=renderer.getClearAlpha();
        renderer.setRenderTarget(dome);
        try{renderer.setClearColor(main.background,1);renderer.clear(true,false,false);}
        finally{renderer.setClearColor(clear,alpha);renderer.setRenderTarget(null);}
      }
    }else{
      if(mirror)dome.scissorTest=true;
      if(sweep&&!mirror){
        // Rows concentrate the entire visible sky in one expensive tick.
        // Column packets span all depths on every tick, including the horizon.
        const n=sweep.phase,w=dome.width,x=Math.floor(n*w/10);
        dome.scissor.set(x,0,Math.floor((n+1)*w/10)-x,dome.height);
        dome.scissorTest=true;
      }
      renderer.setRenderTarget(dome);
      try{renderer.render(skyPass,view);}finally{dome.scissorTest=false;renderer.setRenderTarget(null);}
    }
    live.environment=main.environment;
    live.environmentIntensity=main.environmentIntensity;
    live.environmentRotation.copy(main.environmentRotation);
    live.children=[bg,...warm,...main.children.filter(o=>o.isLight),...(subject?movers:[]),...(blades.instances()||grass)];
    if(!mirror&&world.root.visible&&world.lake.visible)live.children.push(world.lake);
    if(guide){guide.updateMatrixWorld(true);live.children.push(guide);}
    live.matrixWorldAutoUpdate=false;
    prepass.begin(view,dst,true,behind);
    try{
      renderer.setRenderTarget(dst);renderer.render(live,view);frames++;
      return renderer.info.render.triangles;
    }finally{prepass.end();live.children=warm;live.environment=null;renderer.setRenderTarget(null);}
  }
  function queue(renderer,view,main){
    renderer.compile(outline,view);
    renderer.compile(illumination,view);
    renderer.compile(bg,view,main);
    renderer.compile(skyPass,view);
  }
  return {draw,queue,shadow,reflection,mobile,getBounds:()=>sweep,reset(){key='';prior=null;},stats:()=>({frames,builds,tris,reflections,reflectionBodies,batches:grass.length,canopies,windBatches:wind.length,blades:blades.stats()}),dispose(){
    boundary.dispose();edge.dispose();sunlight.dispose();foliage.dispose();blades.dispose();prepass.dispose();sky.material.dispose();dome.dispose();for(const layer of layers)layer.dispose();fill.dispose();plane.geometry.dispose();
  }};
}
