import * as THREE from 'three';

// A vector surface is equally usable as printed matter, a luminous pane,
// or the slide in a projector. Profiles stay editable in metres in the .pms.
export function artworkCanvas(data,edge=1024) {
  const canvas=document.createElement('canvas'),ratio=data.aspect;
  canvas.width=Math.round(Math.min(1,ratio)*edge);
  canvas.height=Math.round(Math.min(1,1/ratio)*edge);
  const w=canvas.width,h=canvas.height;
  const ctx=canvas.getContext('2d',{alpha:false});
  ctx.fillStyle=data.paper;ctx.fillRect(0,0,w,h);
  ctx.translate(w*.5,h*.5);
  ctx.save();ctx.scale(w/2,-w/2);ctx.lineJoin='round';ctx.lineCap='round';
  for(const layer of data.layers) {
    const path=new Path2D(layer.profile);
    ctx.save();ctx.rotate(layer.angle*Math.PI/180);
    ctx.fillStyle=layer.fill;ctx.strokeStyle=layer.outline;
    ctx.lineWidth=layer.stroke||.001;
    for(let i=0;i<layer.count;i++){
      ctx.fill(path,'evenodd');
      if(layer.stroke>0)ctx.stroke(path);
      ctx.rotate(Math.PI*2/layer.count);
    }
    ctx.restore();
  }
  ctx.restore();
  if(data.caption){
    ctx.fillStyle=data.ink;ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.font=data.weight+' '+Math.max(1,h*data.textSize)+'px "Segoe UI","Microsoft YaHei UI",sans-serif';
    ctx.fillText(data.caption,0,h*data.textY,w*.91);
  }
  return canvas;
}
export function graphicMap(data) {
  const map=new THREE.CanvasTexture(artworkCanvas(data,data.layers.length?1024:512));
  map.colorSpace=THREE.SRGBColorSpace;map.anisotropy=4;
  map.name='VectorGraphic';return map;
}
export function projectGraphic(mesh,o) {
  if(!o.graphic)return;
  const g=mesh.geometry;
  g.computeBoundingBox();
  const coords={xy:['x','y'],xz:['x','z'],zy:['z','y']}[o.graphic.plane];
  const origin=g.boundingBox.min,size=g.boundingBox.getSize(new THREE.Vector3());
  const uv=new Float32Array(g.attributes.position.count*2);
  const p=new THREE.Vector3();
  for(let i=0;i<uv.length;i+=2){
    p.fromBufferAttribute(g.attributes.position,i/2);
    for(let j=0;j<2;j++){
      const axis=coords[j];
      let f=(p[axis]-origin[axis])/Math.max(.000001,size[axis]);
      if(axis==='z')f=1-f;
      uv[i+j]=f;
    }
  }
  g.setAttribute('uv',new THREE.BufferAttribute(uv,2));
  // Geometry-only inspection (Node/CLI tests) has no drawing surface; the
  // desktop and web renderer always realize the map from the stored paths.
  if(typeof document==='undefined')return;
  const map=graphicMap(o.graphic);
  mesh.material.map=map;
  if(o.finish==='luminous'){mesh.material.emissiveMap=map;mesh.castShadow=false;}
}
