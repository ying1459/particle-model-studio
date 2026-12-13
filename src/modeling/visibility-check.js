import * as THREE from 'three';

// The bounding rectangle alone cannot distinguish a visible actor from one
// behind a railing. Rasterize the subject once and retain its depth, then
// cover nearer pixels with the rest of the opaque furniture. Only for QA, not
// the playback or movie path. No object names, materials or poses are edited.
export function createVisibilityCheck(renderer,scene,content,floor) {
  const target=new THREE.WebGLRenderTarget(16,16,{depthBuffer:true});
  const mask=new THREE.MeshBasicMaterial({side:THREE.DoubleSide,color:0xffffff});
  const opaque=new THREE.MeshBasicMaterial({side:THREE.DoubleSide,color:0});
  let pixels;
  function count() {
    renderer.readRenderTargetPixels(target,0,0,target.width,target.height,pixels);
    let present=0;
    for(let i=0;i<pixels.length;i+=4)if(pixels[i]>120)present++;
    return present;
  }
  function check(camera,id) {
    const subject=content.children.find(g=>g.visible&&g.userData.modelId===id);
    if(!subject)return null;
    const w=Math.round(480*Math.min(1,camera.aspect)),h=Math.round(480/Math.max(1,camera.aspect));
    target.setSize(w,h);
    if(!pixels||pixels.length!==w*h*4)pixels=new Uint8Array(w*h*4);
    const backup={background:scene.background,material:scene.overrideMaterial,target:renderer.getRenderTarget(),clear:renderer.autoClear,
      color:renderer.getClearColor(new THREE.Color()),alpha:renderer.getClearAlpha()};
    const saved=[];
    function hide(o){if(o.visible){saved.push(o);o.visible=false;}}
    try{
      scene.background=null;renderer.setClearColor(0x000000,1);
      for(const child of scene.children)if(child!==content&&child!==floor)hide(child);
      const ground=floor.visible;hide(floor);
      const others=content.children.filter(g=>g.visible&&g!==subject);
      for(const g of others)hide(g);
      content.traverse(node=>{if(node.userData.helper||node.isPoints||node.isSprite||node.isLine)hide(node);});
      scene.overrideMaterial=mask;
      renderer.autoClear=true;renderer.setRenderTarget(target);renderer.render(scene,camera);
      const projected=count();
      if(!projected)return {id,projected:0,visible:0,ratio:null};
      hide(subject);floor.visible=ground;
      for(const g of others){
        g.visible=true;
        g.traverseVisible(node=>{if(node.isMesh&&node.material?.transparent&&!node.material.depthWrite)hide(node);});
      }
      scene.overrideMaterial=opaque;renderer.autoClear=false;
      renderer.render(scene,camera);
      const visible=count();
      return {id,projected,visible,ratio:Number((visible/projected).toFixed(4))};
    }finally{
      for(const node of saved)node.visible=true;
      renderer.setRenderTarget(backup.target);renderer.autoClear=backup.clear;
      renderer.setClearColor(backup.color,backup.alpha);scene.background=backup.background;scene.overrideMaterial=backup.material;
    }
  }
  return {check,dispose(){mask.dispose();opaque.dispose();target.dispose();}};
}
