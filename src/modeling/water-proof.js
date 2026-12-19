import {getSurfacePattern} from './material-patterns.js';
import {ShaderMaterial,Vector4} from 'three';

// Project the visible water footprint into the reflected view. Water and
// mirror have opposite horizontal handedness. Include the maximum wave
// displacement, optical diffusion, clamp and bilinear sampling footprint.
export function reflectionCrop(window,width,height,waves,span){
  if(!span)return;
  const dx=Math.ceil(width*(.004+.012*waves))+3;
  const dy=Math.ceil(height*(.009+.117*waves))+3;
  const left=Math.max(window.x,Math.floor(width*(1-span.right))-dx);
  const right=Math.min(window.x+window.width,Math.ceil(width*(1-span.left))+dx);
  const bottom=Math.max(window.y,Math.floor(height*span.bottom)-dy);
  const top=Math.min(window.y+window.height,Math.ceil(height*span.top)+dy);
  if(right<=left||top<=bottom)return;
  if(right-left===window.width&&top-bottom===window.height)return;
  return {x:left,y:bottom,width:right-left,height:top-bottom};
}

// Reuse a visibility proof, never the reflection's colour. Use strips
// rather than a grid of individual occlusion queries: two linear sweeps
// of the actual sheets bound every passing MSAA sample, even a one-pixel
// opening. Test only immutable occluders. Never wait for a query.
export function waterProof(){
  let stamp='',gl,material,sheet,blocked=false,attempt=false,draws=0,hits=0,span;
  const land=new Set(),queries=[];
  const rect=new Vector4();
  function drop(){
    for(const {query} of queries)gl.deleteQuery(query);
    queries.length=0;
  }
  function poll(){
    if(!queries.length||!gl.getQueryParameter(queries.at(-1).query,gl.QUERY_RESULT_AVAILABLE))return;
    const lo=[1,1],hi=[0,0];
    for(const {query,axis,a,b} of queries){
      if(!gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE))return;
      if(gl.getQueryParameter(query,gl.QUERY_RESULT)){
        lo[axis]=Math.min(lo[axis],a);hi[axis]=Math.max(hi[axis],b);
      }
    }
    if(lo[0]>hi[0]&&lo[1]>hi[1])blocked=true;
    else if(lo[0]<hi[0]&&lo[1]<hi[1])span={left:lo[0],right:hi[0],bottom:lo[1],top:hi[1]};
    drop();
  }
  function prepare(renderer,camera,target,meshes,water,parts,held=''){
    const context=renderer.getContext();
    if(!meshes.length||!context.createQuery||context.isContextLost()||target.scissorTest){
      drop();span=null;stamp='';attempt=blocked=false;
      return false;
    }
    water.updateWorldMatrix(true,false);
    const state=[camera.projectionMatrix.elements,camera.matrixWorldInverse.elements,
      held,target.width,target.height,target.samples,water.matrixWorld.elements,water.geometry.id];
    const solids=meshes.slice();
    for(const part of parts.values()){
      if(!part.group.visible||part.flex||part.asset||part.surface)continue;
      part.group.traverseVisible(o=>{
        if(!o.isMesh||o.isSkinnedMesh||o.morphTargetInfluences?.length)return;
        if(o.userData.groundCover){
          if(!held&&o.userData.coverKind!=='crag')return;
        }else if(!getSurfacePattern(o.material))return;
        solids.push(o);
      });
    }
    for(const mesh of solids){
      mesh.updateWorldMatrix(true,false);
      const g=mesh.geometry;
      state.push(mesh.id,mesh.matrixWorld.elements,g.id,g.attributes.position.version,g.index?.version,
        g.drawRange.start,g.drawRange.count,mesh.material.id,mesh.material.version,
        mesh.instanceMatrix?.version,mesh.count,mesh.material.visible,mesh.material.opacity);
    }
    const key=state.join('/');
    if(key!==stamp||gl!==context){
      drop();attempt=blocked=false;stamp=key;gl=context;span=null;
      if(!held)return false;
    }
    poll();
    if(blocked){hits++;return true;}
    if(!attempt){
      sheet=water;
      for(const mesh of solids)land.add(mesh);
    }
    return false;
  }
  function issue(renderer,scene,camera){
    if(!sheet||attempt||gl.isContextLost())return;
    material??=new ShaderMaterial({
      vertexShader:sheet.material.vertexShader,uniforms:{uSolarSky:sheet.material.uniforms.uSolarSky},
      fragmentShader:'void main(){gl_FragColor=vec4(0.);}',side:sheet.material.side,
      colorWrite:false,depthWrite:false,toneMapped:false
    });
    const {width:w,height:h,scissor}=renderer.getRenderTarget();
    const type=gl.ANY_SAMPLES_PASSED;
    sheet.modelViewMatrix.multiplyMatrices(camera.matrixWorldInverse,sheet.matrixWorld);
    renderer.state.setScissorTest(true);attempt=true;
    try{
      for(let axis=0;axis<2;axis++){
        const length=axis?h:w,step=Math.max(1,Math.ceil(length/(axis?24:36)));
        for(let x=0;x<length;x+=step){
          const query=gl.createQuery();
          if(!query){drop();return;}
          const end=Math.min(x+step,length);
          queries.push({query,axis,a:x/length,b:end/length});
          renderer.state.scissor(axis?rect.set(0,x,w,end-x):rect.set(x,0,end-x,h));
          gl.beginQuery(type,query);
          try{
            renderer.renderBufferDirect(camera,scene,sheet.geometry,material,sheet,null);draws++;
          }finally{gl.endQuery(type);}
        }
      }
    }finally{
      renderer.state.scissor(scissor);renderer.state.setScissorTest(false);
    }
  }
  function end(){sheet=null;land.clear();}
  function dispose(){drop();end();material?.dispose();}
  return {prepare,land,issue,end,dispose,
    crop:(window,w,h,waves)=>reflectionCrop(window,w,h,waves,span),
    stats:()=>({draws,hits,blocked,span})};
}
