import {BufferAttribute,StreamDrawUsage,MeshDepthMaterial,MeshDistanceMaterial,RGBADepthPacking,Vector3} from 'three';
import {correctionBounds} from './skin-support.js';
import {updateDisplacements} from './deform-upload.js';
import {contactCage} from './contact-cage.js';
import {contactField} from './rig-contact.js';

// Never replace the original skin stream. The same small post-skin delta
// is used in the camera, shadows, picking, snapshots and particle transfers.
function patch(material){
  const base=material.onBeforeCompile,key=material.customProgramCacheKey();
  material.customProgramCacheKey=()=>key+'-contact-v1';
  material.onBeforeCompile=function(shader,renderer){
    base.call(this,shader,renderer);
    shader.vertexShader=shader.vertexShader
      .replace('#include <common>','#include <common>\nattribute vec3 pmsContactDelta;')
      .replace('#include <project_vertex>','transformed+=pmsContactDelta;\n#include <project_vertex>');
  };
}

export function attachContacts(mesh,model,plan){
  if(!plan)return null;
  const field=contactField(plan),cage=contactCage(model,plan);
  const attr=new BufferAttribute(cage.out,3).setUsage(StreamDrawUsage);
  mesh.geometry.setAttribute('pmsContactDelta',attr);
  mesh.customDepthMaterial??=new MeshDepthMaterial({depthPacking:RGBADepthPacking});
  mesh.customDistanceMaterial??=new MeshDistanceMaterial();
  for(const m of new Set([...[].concat(mesh.material),mesh.customDepthMaterial,mesh.customDistanceMaterial]))patch(m);
  const apply=mesh.applyBoneTransform.bind(mesh),v=new Vector3();
  mesh.applyBoneTransform=(i,point)=>apply(i,point).add(v.fromArray(cage.out,i*3));
  const positions=mesh.geometry.attributes.position.array;
  const read=(i,p)=>apply(i,p.set(positions[3*i],positions[3*i+1],positions[3*i+2]));
  let active=false;
  return {
    update(pose,enabled){
      if(!enabled&&!active)return;
      active=!!enabled;
      if(active){field.update(pose,true);cage.solve(field,read);}
      else cage.out.fill(0);
      updateDisplacements(attr,cage.ranges);
      correctionBounds(attr,cage.bounds,active);
    },
    stats:()=>({active,kernel:cage.fast?'wasm':'js',nodes:cage.nodes.length,vertices:cage.items.length})
  };
}
