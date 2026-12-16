import { Box3,Color,Matrix4,Vector3 } from 'three';

// Surface sampling of EXT_mesh_gpu_instancing without expanding an
// instance x triangle table. For a triangle's area vector v and linear
// transform M, its world area is |cofactor(M) v|. The triangle inequality
// gives a separable proposal sum_j |v_j| |cofactor(M)_j|. Draw an instance
// and axis, then a triangle, then accept by the exact area ratio. Rejection
// returns all the way to mesh selection to keep ordinary meshes unbiased.
function choose(table,random){
  const x=random()*table[table.length-1];
  let lo=0,hi=table.length-1;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(table[mid]<=x)lo=mid+1;else hi=mid;
  }
  return lo;
}
export function weightedMesh(list,x){
  let lo=0,hi=list.length-1;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(list[mid].cumulative<x)lo=mid+1;else hi=mid;
  }
  return list[lo];
}

// geometry is the already de-indexed, posed prototype, in local space.
export function instanceDistribution(mesh,geometry){
  const pos=geometry.attributes.position;
  const faces=pos.count/3;
  if(!Number.isInteger(faces)||geometry.index)throw Error('实例采样需要完整的独立三角面。');
  const projections=Array.from({length:3},()=>new Float64Array(faces));
  const x=new Vector3(),y=new Vector3(),z=new Vector3();
  const a=x.clone(),b=x.clone(),c=x.clone(),v=x.clone(),world=x.clone();
  const matrix=new Matrix4(),color=new Color();
  const areaVector=i=>{
    x.fromBufferAttribute(pos,3*i);
    y.fromBufferAttribute(pos,3*i+1).sub(x);
    z.fromBufferAttribute(pos,3*i+2).sub(x);
    v.crossVectors(y,z).multiplyScalar(.5);
  };
  function transform(instance){
    mesh.getMatrixAt(instance,matrix);
    matrix.premultiply(mesh.matrixWorld);
  }
  function basis(){
    x.setFromMatrixColumn(matrix,0);
    y.setFromMatrixColumn(matrix,1);
    z.setFromMatrixColumn(matrix,2);
    a.crossVectors(y,z);b.crossVectors(z,x);c.crossVectors(x,y);
  }
  for(let i=0;i<faces;i++){
    areaVector(i);
    for(let j=0;j<3;j++){
      const table=projections[j];
      table[i]=(i?table[i-1]:0)+Math.abs(v.getComponent(j));
    }
  }
  const weights=new Float64Array(mesh.count*3);
  const bounds=new Box3(),part=new Box3();
  if(!geometry.boundingBox)geometry.computeBoundingBox();
  let area=0,id=0;
  for(let i=0;i<mesh.count;i++){
    transform(i);basis();
    weights[3*i]=(area+=a.length()*projections[0][faces-1]);
    weights[3*i+1]=(area+=b.length()*projections[1][faces-1]);
    weights[3*i+2]=(area+=c.length()*projections[2][faces-1]);
    if(weights[3*i+2]>(weights[3*i-1]||0))bounds.union(part.copy(geometry.boundingBox).applyMatrix4(matrix));
  }
  function select(random=Math.random,force=false){
    const pair=choose(weights,random);
    id=Math.floor(pair/3);
    const face=choose(projections[pair%3],random);
    transform(id);basis();areaVector(face);
    world.copy(a).multiplyScalar(v.x).addScaledVector(b,v.y).addScaledVector(c,v.z);
    const limit=Math.abs(v.x)*a.length()+Math.abs(v.y)*b.length()+Math.abs(v.z)*c.length();
    if(!force&&world.length()<=limit*random())return -1;
    return face;
  }
  function place(p,normal,tint){
    p.applyMatrix4(matrix);
    normal.copy(world).normalize();
    if(mesh.instanceColor)tint.multiply(color.fromBufferAttribute(mesh.instanceColor,id));
  }
  return {area,box:bounds,select,place,faces,vertexCount:pos.count*mesh.count,
    key:face=>id*faces+face,
    vertexAt(i,target){
      transform(Math.floor(i/pos.count));
      return target.fromBufferAttribute(pos,i%pos.count).applyMatrix4(matrix);
    }};
}

// Keep just one triangle of scratch space per animated instance group.
// Reconstruct from the current parent and instance transforms rather than
// storing a giant deformed vertex buffer for every copy.
export function instancePose(mesh,indices){
  const values=new Float32Array(9),p=new Vector3(),matrix=new Matrix4();
  const faces=indices.length/3;
  return (key,center,scale)=>{
    const id=Math.floor(key/faces),first=(key-id*faces)*3;
    mesh.getMatrixAt(id,matrix);
    matrix.premultiply(mesh.matrixWorld);
    for(let j=0;j<3;j++){
      mesh.getVertexPosition(indices[first+j],p);
      p.applyMatrix4(matrix).sub(center).multiplyScalar(scale).toArray(values,3*j);
    }
    return values;
  };
}

export const cutoutMap=`
  // A source cutout is geometry, not global model opacity. Retain the
  // silhouette when texture tint is disabled or the solid is fading.
  #ifdef USE_MAP
    vec4 ink=texture2D(map,vMapUv);
    if(ink.a<uSourceCut)discard;
    diffuseColor.rgb*=mix(vec3(1.),ink.rgb,uSourceTint);
  #endif
  diffuseColor.a=opacity;
`;

export function preserveCutout(material,source,showColor){
  const t=Number(source.userData?.baseAlphaTest??source.alphaTest);
  const test=Number.isFinite(t)?Math.min(1,Math.max(t,0)):0;
  const tint={value:showColor?1:0};
  material.userData.baseAlphaTest=test;
  material.userData.mapTint=tint;
  const before=material.onBeforeCompile;
  const key=material.customProgramCacheKey();
  material.customProgramCacheKey=()=>key+'|coverage:1';
  material.onBeforeCompile=function(shader,renderer){
    before.call(this,shader,renderer);
    shader.uniforms.uSourceCut={value:test};
    shader.uniforms.uSourceTint=tint;
    shader.fragmentShader='uniform float uSourceCut,uSourceTint;\n'+
      shader.fragmentShader.replace('#include <map_fragment>',cutoutMap);
  };
}
