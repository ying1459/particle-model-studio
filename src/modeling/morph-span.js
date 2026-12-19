import * as T from 'three';

// glTF stores additive shape offsets in model space, BEFORE skinning.
// Re-evaluating a fixed expression in every vertex of the primary,
// shadow and mirror passes is unnecessary. Share the original draw
// ranges, UVs, indices and ALL skin inputs. Do not modify the source
// buffers, weight array, shapes or animator. Animated tracks keep the
// original Three path and re-enter it immediately when a weight changes.
const constant=new WeakSet(),layouts=new WeakMap();
export function constantShapes(mesh){constant.add(mesh);}

function disposeView(record){
  // Only our new attributes belong to the view.
  record.view.index=null;record.view.attributes=record.own;
  record.view.dispose();
}
export function releaseShapeLayout(mesh){
  const record=layouts.get(mesh);
  if(!record)return;
  disposeView(record);layouts.delete(mesh);
}

function attributeVersion(attr){return attr.isInterleavedBufferAttribute?attr.data.version:attr.version;}
function changed(record,source,weights){
  if(!record||record.source!==source||record.weights.length!==weights.length)return true;
  for(let i=0;i<weights.length;i++)if(record.weights[i]!==weights[i])return true;
  for(const {name,base,version,targets,active} of record.inputs){
    if(source.attributes[name]!==base||attributeVersion(base)!==version||source.morphAttributes[name]!==targets)return true;
    for(let j=0;j<active.length;j+=3){
      const a=targets[active[j]];
      if(a!==active[j+1]||attributeVersion(a)!==active[j+2])return true;
    }
  }
  return false;
}

function layout(mesh,g,weights){
  let record=layouts.get(mesh);
  if(changed(record,g,weights)){
    releaseShapeLayout(mesh);
    const own={},inputs=[];
    for(const name of ['position','normal','color']){
      const targets=g.morphAttributes[name],base=g.attributes[name];
      if(!targets)continue;
      if(!base||base.itemSize>4||targets.length!==weights.length)return;
      const active=[];
      for(let j=0;j<weights.length;j++){
        if(weights[j]===0)continue;
        const attr=targets[j];
        if(!attr||attr.count!==base.count||attr.itemSize!==base.itemSize||!Number.isFinite(weights[j]))return;
        active.push(j,attr,attributeVersion(attr));
      }
      if(!active.length)continue;
      const n=base.itemSize,values=new Float32Array(base.count*n);
      for(let i=0,k=0;i<base.count;i++)for(let c=0;c<n;c++)values[k++]=base.getComponent(i,c);
      // Round at the same storage boundaries as the GPU's float inputs.
      // In particular, don't re-order weights or normalize vertex normals.
      for(let j=0;j<active.length;j+=3){
        const w=Math.fround(weights[active[j]]),attr=active[j+1];
        for(let i=0,k=0;i<base.count;i++)for(let c=0;c<n;c++,k++){
          values[k]+=Math.fround(Math.fround(attr.getComponent(i,c))*w);
        }
      }
      own[name]=new T.BufferAttribute(values,n);
      inputs.push({name,base,version:attributeVersion(base),targets,active});
    }
    const view=new T.BufferGeometry();
    view.name=g.name;view.userData=g.userData;
    if(own.position){
      view.setAttribute('position',own.position);view.computeBoundingBox();view.computeBoundingSphere();
    }else{view.boundingBox=g.boundingBox;view.boundingSphere=g.boundingSphere;}
    record={source:g,weights:weights.slice(),view,inputs,own};
    layouts.set(mesh,record);
  }
  const {view}=record;
  view.index=g.index;view.attributes={...g.attributes,...record.own};
  view.groups=g.groups;view.drawRange=g.drawRange;
  return view;
}
export function shapeLayouts(parts){
  let views=0,channels=0,weighted=0;
  const bindings=[];
  function restore(){
    for(let i=0;i<bindings.length;i+=2)bindings[i].geometry=bindings[i+1];
  }
  try{
    for(const part of parts.values()){
      if(!part.asset||part.asset.mmd||!part.group.visible)continue;
      part.group.traverseVisible(mesh=>{
        const weights=mesh.morphTargetInfluences,g=mesh.geometry;
        if(!constant.has(mesh)||!weights?.length||!g?.morphTargetsRelative)return;
        const result=layout(mesh,g,weights);
        if(!result)return;
        bindings.push(mesh,g);mesh.geometry=result;
        views++;channels+=weights.length;
        for(const k of weights)if(k!==0)weighted++;
      });
    }
    return {views,channels,weighted,restore};
  }catch(e){restore();throw e;}
}

// A mesh can have hundreds of authored expressions but only a few active
// channels in one pose. Walk exactly the non-empty span, in file order.
// Zero is tested exactly: no epsilon, top-k or replacement of skin weights.
export function morphSpan(weights,range){
  let first=0,end=weights.length;
  while(end>0&&weights[end-1]===0)end--;
  while(first<end&&weights[first]===0)first++;
  range[0]=first;range[1]=end;
  return range;
}

const stages=['morphtarget_vertex','morphnormal_vertex','morphcolor_vertex'].map(name=>[
  '#include <'+name+'>',
  T.ShaderChunk[name].replace('int i = 0; i < MORPHTARGETS_COUNT;',
    'int i = pmsShapeSpan.x; i < pmsShapeSpan.y;')
]);

export function bindMorphSpan(mesh){
  if(mesh.isInstancedMesh||mesh.userData.studioModified||!(mesh.morphTargetInfluences?.length>=8))return;
  const span={value:new Int32Array(2)};
  const scan=()=>morphSpan(mesh.morphTargetInfluences,span.value);
  scan();
  for(const key of ['onBeforeRender','onBeforeShadow']){
    const prior=mesh[key];
    mesh[key]=function(...args){scan();prior.apply(this,args);};
  }
  if(!mesh.userData.studioRigMaterial){
    mesh.userData.studioRigMaterial=true;
    mesh.material=Array.isArray(mesh.material)?mesh.material.map(m=>m.clone()):mesh.material.clone();
  }
  mesh.customDepthMaterial??=new T.MeshDepthMaterial({depthPacking:T.RGBADepthPacking});
  mesh.customDistanceMaterial??=new T.MeshDistanceMaterial();
  for(const mat of new Set([...[].concat(mesh.material),mesh.customDepthMaterial,mesh.customDistanceMaterial])){
    const setup=mat.onBeforeCompile,id=mat.customProgramCacheKey();
    mat.customProgramCacheKey=()=>id+'|span';
    mat.onBeforeCompile=function(shader,renderer){
      setup.call(this,shader,renderer);
      shader.uniforms.pmsShapeSpan=span;
      shader.vertexShader='uniform ivec2 pmsShapeSpan;\n'+shader.vertexShader;
      for(const [at,code] of stages)shader.vertexShader=shader.vertexShader.replace(at,code);
    };
  }
}
