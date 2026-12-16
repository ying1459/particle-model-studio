import { BufferGeometry } from 'three';

// The glTF exporter already reuses the same BufferAttribute by identity.
// Component instances can have different UVs or pigments while retaining
// byte-identical positions, normals or indices. Share only those streams.
// Bytes (including signed zero), semantic, stride and type must all agree.
function words(array){
  const {buffer,byteOffset,byteLength}=array;
  return (byteOffset|byteLength)&3?
    new Uint8Array(buffer,byteOffset,byteLength):new Uint32Array(buffer,byteOffset,byteLength/4);
}
function same(a,b){
  if(a.length!==b.length)return false;
  for(let j=0;j<a.length;j++)if(a[j]!==b[j])return false;
  return true;
}
function hash(values){
  let h=2166136261;
  for(let i=0;i<values.length;i++)h=Math.imul(h^values[i],16777619);
  return h>>>0;
}
// PNG encoders finish in arbitrary order. Repack the image-only tail in
// the order materials first requested their images so the same desktop
// and batch bake can be compared byte-for-byte. Keep image identities,
// MIME types, samplers, transforms and geometry references untouched.
export function orderImageViews(writer,stats){
  const {images,bufferViews:views,accessors=[]}=writer.json;
  const buffers=writer.buffers;
  if(!images?.length||!views||views.length!==buffers.length)return;
  const first=views.length-images.length,slots=new Set();
  // This hook is specific to the single-buffer GLB exporter. If a later
  // serializer interleaves geometry and images or shares views itself,
  // leave its already valid layout alone.
  if(first<0||accessors.some(a=>a.bufferView>=first||a.sparse))return;
  for(const {bufferView:i} of images){
    const v=views[i],b=buffers[i];
    if(!Number.isInteger(i)||i<first||slots.has(i)||!v||v.buffer!==0||v.target||
       !(b instanceof ArrayBuffer)||b.byteLength!==v.byteLength||v.byteLength%4)return;
    slots.add(i);
  }
  const records=images.map(image=>({image,view:views[image.bufferView],buffer:buffers[image.bufferView]}));
  const kept=new Map();
  let offset=views[first].byteOffset||0,shared=0,saved=0;
  buffers.length=views.length=first;
  for(const {image,view,buffer} of records){
    const data=words(new Uint8Array(buffer)),key=image.mimeType+':'+data.length+':'+hash(data);
    const entries=kept.get(key)||[];
    const match=entries.find(entry=>same(entry.data,data));
    if(match){
      shared++;saved+=buffer.byteLength;
      image.bufferView=match.index;
    }else{
      image.bufferView=views.length;
      views.push({...view,byteOffset:offset});buffers.push(buffer);
      offset+=buffer.byteLength;
      if(entries.length<8){entries.push({data,index:image.bufferView});kept.set(key,entries);}
    }
  }
  writer.byteOffset=offset;
  Object.assign(stats,{images:images.length,sharedImages:shared,reusedImageBytes:saved});
}
export function stableImageStreams(stats){
  return writer=>({afterParse(){
    if(writer.options?.binary&&Array.isArray(writer.pending)){
      const ready=Promise.all(writer.pending.slice());
      writer.pending.push(ready.then(()=>orderImageViews(writer,stats)));
    }
  }});
}

export function shareStaticStreams(exportGroup){
  const pool=new Map(),geometries=new Map(),remap=new Map();
  let streams=0,shared=0,reusedBytes=0;
  function intern(semantic,attr){
    if(!attr||attr.isInterleavedBufferAttribute||attr.isInstancedBufferAttribute||
       !ArrayBuffer.isView(attr.array)||attr.array.byteLength<32)return attr;
    const existing=remap.get(attr);
    if(existing?.semantic===semantic)return existing.attribute;
    const data=words(attr.array);
    const id=[semantic,attr.array.constructor.name,attr.itemSize,attr.count,attr.normalized,attr.isFloat16BufferAttribute,hash(data)].join(':');
    const matches=pool.get(id)||[];
    const ref=matches.find(t=>same(t.data,data))?.attr;
    streams++;
    if(ref){
      shared++;
      reusedBytes+=attr.array.byteLength;
      remap.set(attr,{semantic,attribute:ref});
      return ref;
    }
    // A hash is an index, never proof. Bound collision probing for very
    // large scenes and fall back to distinct buffers when in doubt.
    if(matches.length<8){matches.push({attr,data});pool.set(id,matches);}
    remap.set(attr,{semantic,attribute:attr});
    return attr;
  }
  exportGroup.traverse(node=>{
    const g=node.geometry;
    if(!node.isMesh||!g||Object.values(g.morphAttributes).some(a=>a.length))return;
    if(geometries.has(g)){node.geometry=geometries.get(g);return;}
    const attrs=Object.entries(g.attributes).map(([k,v])=>[k,intern(k,v)]);
    const index=intern('index',g.index);
    if(index===g.index&&attrs.every(([k,a])=>g.attributes[k]===a)){
      geometries.set(g,g);return;
    }
    // The snapshot may borrow an imported or live viewport geometry. Never
    // assign into that object, even while saving a single selected part.
    const wrapper=new BufferGeometry();
    wrapper.name=g.name;wrapper.userData=g.userData;
    for(const [k,v] of attrs)wrapper.setAttribute(k,v);
    if(index)wrapper.setIndex(index);
    for(const group of g.groups)wrapper.addGroup(group.start,group.count,group.materialIndex);
    wrapper.setDrawRange(g.drawRange.start,g.drawRange.count);
    geometries.set(g,wrapper);
    node.geometry=wrapper;
  });
  return {streams,shared,reusedBytes};
}
