import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

// Original tiny two-joint mesh. Keeps the round-trip test independent of any
// model, asset server, private user files or third-party character download.
export async function animatedFixture() {
  const previous=globalThis.FileReader;
  if(!previous)globalThis.FileReader=class {
    async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend?.();}
  };
  const g=new THREE.BoxGeometry(.31,1,.23,1,6,1);
  g.translate(0,.5,0);
  const positions=g.attributes.position,indices=[],weights=[];
  for(let i=0;i<positions.count;i++){
    const weight=Math.min(1,Math.max(0,(positions.getY(i)-.29)/.31));
    indices.push(0,1,0,0);weights.push(1-weight,weight,0,0);
  }
  g.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(indices,4));
  g.setAttribute('skinWeight',new THREE.Float32BufferAttribute(weights,4));
  const mesh=new THREE.SkinnedMesh(g,new THREE.MeshStandardMaterial({color:0xe07938}));
  const base=new THREE.Bone(),joint=new THREE.Bone();
  mesh.name='Body';base.name='Base';joint.name='Pivot';
  joint.position.y=.44;
  mesh.add(base);base.add(joint);
  mesh.bind(new THREE.Skeleton([base,joint]));
  const key=angle=>new THREE.Quaternion().setFromEuler(new THREE.Euler(0,0,angle)).toArray();
  const clips=[1,-1].map((dir,i)=>new THREE.AnimationClip(i?'Reverse':'Turn',1,[
    new THREE.VectorKeyframeTrack('Base.position',[0,.5,1],[0,0,0,.46,.05,0,.92,0,0]),
    new THREE.QuaternionKeyframeTrack('Pivot.quaternion',[0,.5,1],[...key(0),...key(dir*.86),...key(0)])
  ]));
  try{
    return Buffer.from(await new GLTFExporter().parseAsync(mesh,{binary:true,animations:clips,trs:true}));
  }finally{
    mesh.geometry.dispose();mesh.material.dispose();mesh.skeleton.dispose();
    if(!previous)delete globalThis.FileReader;
  }
}
