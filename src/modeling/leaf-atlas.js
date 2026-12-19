// The shipped EZ-Tree leaf atlases are used at their authored dimensions,
// not fetched remotely. Share one GPU resource per shape, independent of
// how many layers, terrain tiles and branch variants reference the plant.
import * as T from 'three';
import {coverageMips} from './leaf-sprig.js';

const source={
  oak:new URL('../vendor/ez-tree/oak.png',import.meta.url),
  ash:new URL('../vendor/ez-tree/ash.png',import.meta.url),
  pine:new URL('../vendor/ez-tree/pine.png',import.meta.url)
};
const maps=new Map(),images=new Map();
let loading;
export function prepareLeaves(){
  if(typeof document==='undefined')return;
  // Only register the small bundled image sources. Do not allocate 16 MiB
  // of CPU mip levels for an empty scene, or block it on an optional map.
  return loading??=Promise.all(Object.entries(source).map(([id,url])=>new Promise(done=>{
    const image=new Image();
    image.onload=()=>{images.set(id,image);done();};
    image.onerror=()=>done();
    image.src=url.href;
  })));
}

export function leafAtlas(layer){
  const id=layer.leafStyle||(layer.kind==='evergreen'?'pine':'oak');
  if(id==='blade'||typeof document==='undefined')return;
  if(maps.has(id))return maps.get(id);
  const image=images.get(id);
  if(!image)throw Error('叶片材质读取失败：'+id);
  const w=image.naturalWidth,h=image.naturalHeight;
  const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.setTransform(1,0,0,-1,0,h);
  ctx.drawImage(image,0,0);
  const data=new Uint8Array(ctx.getImageData(0,0,w,h).data.buffer);
  canvas.width=canvas.height=1;
  const map=new T.DataTexture(data,w,h);
  map.name='EZ-Tree / '+id;
  map.colorSpace=T.SRGBColorSpace;
  map.anisotropy=4;
  const cut=id==='pine'?.315:.434;
  const entry={id,map:coverageMips(map,cut),cut,users:0};
  maps.set(id,entry);
  return entry;
}
export function attachAtlas(material,entry){
  if(!entry)return;
  entry.users++;
  function release(){
    material.removeEventListener('dispose',release);
    if(--entry.users===0){maps.delete(entry.id);entry.map.dispose();}
  }
  material.addEventListener('dispose',release);
}
