import * as T from 'three';
import {fieldGLSL} from './day-transport.js';
import {fixedDaylight} from './penumbra.js';
import {hillHorizon} from './lake-window.js';
import {sweptIndices} from './cover-window.js';

// A transfer sample per original grass or leaf vertex. Keep every direction, the
// four blocker tests and bent sky of the authored physical material.
// Wind keeps blade normals and the daylight probe is world locked.
function skyVariant(original,texture,start,count,bits){
  const mat=original.clone();
  mat.customProgramCacheKey=()=>original.customProgramCacheKey()+'|sky-moments';
  mat.onBeforeCompile=function(shader,renderer){
    original.onBeforeCompile.call(this,shader,renderer);
    shader.uniforms.uBladeSky={value:texture};
    shader.uniforms.uBladeSpan={value:[start,count,(1<<bits)-1,bits]};
    shader.fragmentShader=shader.fragmentShader.replace('uniform int uSurfaceOutput;','const int uSurfaceOutput=0;');
    shader.vertexShader=shader.vertexShader.replace('uniform bool uWindReference;','const bool uWindReference=false;');
    bindBladeSky(shader);
  };
  return mat;
}
function bindBladeSky(shader){
  const v='varying highp vec4 vBladeSky;\n';
  shader.vertexShader=v+'uniform highp sampler2D uBladeSky;uniform ivec4 uBladeSpan;\n'+
    shader.vertexShader.replace('#include <project_vertex>',`
      #include <project_vertex>
      int k=uBladeSpan.x+gl_InstanceID*uBladeSpan.y+gl_VertexID;
      vBladeSky=texelFetch(uBladeSky,ivec2(k&uBladeSpan.z,k>>uBladeSpan.w),0);
    `);
  shader.fragmentShader=v+fixedDaylight(shader.fragmentShader).replace(
    'dayAccess=domeVisibility(surfaceP,surfaceN,bent);',`
      dayAccess=vBladeSky.a;bent=normalize(vBladeSky.xyz);
    `);
}

const vertexShader=`
  attribute mat4 plant;
  varying vec4 sky;
  uniform highp sampler2D uDayDepth;
  uniform vec4 uSkyField,uReflectiveSun;
  uniform vec3 uSkyOrigin;
  uniform float uSkyBend;
  uniform mat3 uSkyAxes[24];
  uniform ivec4 slot;uniform int skyRows;
  const float uLeaf=.67;
  const int uDomeStride=1;
  ${fieldGLSL.slice(fieldGLSL.indexOf('float domeDepth('),fieldGLSL.indexOf('vec3 gatherSun('))}
  void main(){
    mat3 basis=mat3(plant);
    vec3 n=normal/vec3(dot(basis[0],basis[0]),dot(basis[1],basis[1]),dot(basis[2],basis[2]));
    n=normalize(normalMatrix*(basis*n));
    vec3 worldN=normalize(n*mat3(viewMatrix));
    vec3 worldP=(modelMatrix*(plant*vec4(position,1.))).xyz;
    vec3 bent;
    float access=domeVisibility(worldP,worldN,bent);
    sky=vec4(bent,access);
    int k=slot.x+gl_InstanceID*slot.y+gl_VertexID;
    vec2 uv=(vec2(k&(slot.z-1),k>>slot.w)+.5)/vec2(slot.z,skyRows);
    gl_Position=vec4(uv*2.-1.,0.,1.);
    gl_PointSize=1.;
  }
`;
const fragmentShader='varying vec4 sky;void main(){gl_FragColor=sky;}';

function gather(view,land,sources,wind){
  const clip=new T.Matrix4().multiplyMatrices(view.projectionMatrix,view.matrixWorldInverse);
  const terrain=hillHorizon(view,land,192,108);
  const sets=new Map();
  let count=0;
  for(const src of sources){
    const mat=src.material,g=src.geometry;
    const ids=sweptIndices(src,clip,terrain,wind);
    if(ids&&!ids.length)continue;
    let group=sets.get(mat);
    if(!group){
      group={src,chunks:[],size:0};
      sets.set(mat,group);
    }else if(group.src.geometry!==g||!group.src.matrixWorld.equals(src.matrixWorld))return;
    const n=ids?ids.length:src.count;
    group.chunks.push({src,ids,n});
    group.size+=n;
    count+=n*g.attributes.position.count;
  }
  return {sets,count};
}

export function bladeSky(day){
  const pass=new T.Scene(),slot={value:[0,0,0,0]},skyRows={value:1};
  pass.matrixWorldAutoUpdate=false;
  const material=new T.ShaderMaterial({uniforms:{...day.uniforms,slot,skyRows},vertexShader,fragmentShader,
    toneMapped:false,depthTest:false,depthWrite:false,blending:T.NoBlending});
  const tile=new T.WebGLRenderTarget(1,1,{depthBuffer:false,type:T.HalfFloatType,
    minFilter:T.NearestFilter,magFilter:T.NearestFilter});
  const slots=[];
  let meshes,count=0;
  function reset(){
    for(const mesh of slots){mesh.dispose();mesh.material.dispose();}
    for(const point of pass.children)point.geometry.dispose();
    pass.clear();slots.length=0;meshes=null;count=0;
  }
  function build(renderer,view,land,sources,wind){
    reset();
    const data=gather(view,land,sources,wind);
    if(!data?.count||data.count*8>128*1048576)return;
    // Integer remainder/division in a multi-million-vertex shader is not
    // free. Pack the same number of probes into power-of-two scanlines.
    const bits=Math.max(5,Math.ceil(Math.log2(data.count)*.5));
    const width=1<<bits,height=Math.ceil(data.count/width);
    if(width>renderer.capabilities.maxTextureSize)return;
    skyRows.value=height;
    meshes=[];count=data.count;
    tile.setSize(width,height);
    let start=0;
    for(const [mat,{src,chunks,size}] of data.sets){
      const g=src.geometry;
      const mesh=new T.InstancedMesh(g,skyVariant(mat,tile.texture,start,g.attributes.position.count,bits),size);
      const colors=src.instanceColor?new T.InstancedBufferAttribute(new Float32Array(size*3),3):null;
      mesh.instanceColor=colors;
      // Coherent front-to-back order, unchanged matrices and pigment.
      const eye=new T.Matrix4().multiplyMatrices(view.matrixWorldInverse,src.matrixWorld).elements;
      const rank=new Float64Array(size),index=new Uint32Array(size),matrix=mesh.instanceMatrix.array;
      let o=0;
      for(const {src:batch,ids,n} of chunks){
        const values=batch.instanceMatrix.array;
        for(let i=0;i<n;i++,o++){
          const at=16*(ids?ids[i]:i)+12;
          rank[o]=-(values[at]*eye[2]+values[at+1]*eye[6]+values[at+2]*eye[10]+eye[14]);
          index[o]=o;
        }
      }
      index.sort((i,j)=>rank[i]-rank[j]);
      mesh.renderOrder=2+Math.max(0,rank[index[size>>1]]);
      const remap=new Uint32Array(size);
      for(let i=0;i<size;i++)remap[index[i]]=i;
      o=0;
      for(const {src:batch,ids,n} of chunks){
        const values=batch.instanceMatrix.array,tint=batch.instanceColor?.array;
        for(let i=0;i<n;i++,o++){
          const id=ids?ids[i]:i,k=remap[o];
          for(let j=0;j<16;j++)matrix[16*k+j]=values[16*id+j];
          if(colors)for(let j=0;j<3;j++)colors.array[3*k+j]=tint[3*id+j];
        }
      }
      // Opaque blades already run near to far. Alpha-cut canopies need
      // their original UV/depth prepass before the daylight material.
      mesh.userData={...src.userData,orderedCover:!src.material.map};
      mesh.receiveShadow=src.receiveShadow;
      mesh.customDepthMaterial=src.customDepthMaterial;
      mesh.matrixWorld.copy(src.matrixWorld);
      mesh.matrixAutoUpdate=mesh.matrixWorldAutoUpdate=mesh.frustumCulled=false;
      meshes.push(mesh);
      const vertices=g.attributes.position.count,at=start;
      start+=vertices*size;
      slots.push(mesh);
      const geo=new T.InstancedBufferGeometry();
      geo.instanceCount=size;
      geo.setAttribute('position',new T.BufferAttribute(g.attributes.position.array,3));
      geo.setAttribute('normal',new T.BufferAttribute(g.attributes.normal.array,3));
      geo.setAttribute('plant',mesh.instanceMatrix);
      const point=new T.Points(geo,material);
      point.matrixWorld.copy(src.matrixWorld);
      point.frustumCulled=false;
      point.onBeforeRender=()=>{
        slot.value[0]=at;slot.value[1]=vertices;slot.value[2]=width;slot.value[3]=bits;material.uniformsNeedUpdate=true;
      };
      pass.add(point);
    }
    const original=renderer.getRenderTarget();
    renderer.setRenderTarget(tile);
    try{renderer.render(pass,view);}finally{renderer.setRenderTarget(original);}
  }
  return {build,instances:()=>meshes,stats:()=>({samples:count,batches:slots.length}),dispose(){reset();tile.dispose();material.dispose();}};
}
