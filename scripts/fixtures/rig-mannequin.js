// Test-only articulated mannequin. No models, texture files or actions
// from the user's projects enter the test suite.
import * as T from 'three';
import {mergeGeometries} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {GLTFExporter} from 'three/examples/jsm/exporters/GLTFExporter.js';
export function mannequin({names='mixamo',scale=1,legs=.48,extra=true}={}){
  const nodes=[],shapes=[];
  function joint(name,parent,x,y,z){
    const bone=new T.Bone();bone.name=names==='plain'?'Joint_'+nodes.length:'mixamorig'+name;
    bone.position.set(x,y,z).multiplyScalar(scale);
    if(parent)parent.add(bone);
    nodes.push(bone);return bone;
  }
  function box(bone,x,y,z,w,h,d,color){
    const center=bone.getWorldPosition(new T.Vector3()).add(new T.Vector3(x,y,z).multiplyScalar(scale));
    const g=new T.BoxGeometry(scale*w,scale*h,scale*d);g.translate(...center.toArray());
    const count=g.attributes.position.count,palette=new Uint16Array(count*4),weights=new Float32Array(count*4);
    const colors=new Float32Array(count*3),c=new T.Color(color);
    for(let i=0;i<count;i++){palette[4*i]=nodes.indexOf(bone);weights[i*4]=1;c.toArray(colors,3*i);}
    g.setAttribute('skinIndex',new T.BufferAttribute(palette,4));
    g.setAttribute('skinWeight',new T.BufferAttribute(weights,4));
    g.setAttribute('color',new T.BufferAttribute(colors,3));shapes.push(g);
  }
  const base=joint('Hips',null,0,legs*2+.1,0);
  const chest=joint('Spine2',base,0,.28,0);
  const neck=joint('Neck',chest,0,.26,0),head=joint('Head',neck,0,.08,0);
  box(base,0,.02,0,.34,.18,.18,'#1e4955');
  box(chest,0,0,0,.37,.39,.19,'#36aa96');
  box(head,0,.066,0,.225,.245,.213,'#dedbd0');
  box(head,0,.07,.105,.18,.055,.035,'#23394d');
  for(const sign of [1,-1]){
    const side=sign>0?'Left':'Right';
    const thigh=joint(side+'UpLeg',base,sign*.11,0,0);
    const knee=joint(side+'Leg',thigh,0,-legs,.022),foot=joint(side+'Foot',knee,0,-legs,-.022);
    joint(side+'ToeBase',foot,0,-.04,.15);
    box(thigh,0,-legs/2,0,.143,legs*.9,.15,'#415971');
    box(knee,0,-legs/2,0,.114,legs*.91,.12,'#4881a5');
    box(foot,0,-.041,.053,.151,.118,.26,'#dea74d');
    const arm=joint(side+'Arm',chest,.235*sign,.155,0);
    const spacer=extra?joint(side+'Roll',arm,.12*sign,0,0):arm;
    const elbow=joint(side+'ForeArm',spacer,(extra?.16:.28)*sign,0,-.01),wrist=joint(side+'Hand',elbow,.275*sign,0,.01);
    box(arm,sign*.13,0,0,.278,.13,.14,'#2a726a');
    box(elbow,sign*.139,0,0,.245,.111,.118,'#72b8b6');
    box(wrist,sign*.07,0,0,.16,.11,.123,'#dea74d');
  }
  const mesh=new T.SkinnedMesh(mergeGeometries(shapes),new T.MeshStandardMaterial({vertexColors:true}));
  for(const g of shapes)g.dispose();
  mesh.name='TestMannequin';mesh.add(base);mesh.updateMatrixWorld(true);
  mesh.bind(new T.Skeleton(nodes));mesh.updateMatrixWorld(true);
  const q=t=>new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),t).toArray();
  const clip=new T.AnimationClip('Sway',2,[new T.QuaternionKeyframeTrack(chest.name+'.quaternion',[0,1,2],[...q(0),...q(.24),...q(0)])]);
  return {mesh,clip};
}
export async function mannequinFile(options={}){
  const prev=globalThis.FileReader;
  if(!prev)globalThis.FileReader=class{
    async readAsArrayBuffer(b){this.result=await b.arrayBuffer();this.onloadend?.();}
  };
  const {mesh,clip}=mannequin(options);
  try{
    return Buffer.from(await new GLTFExporter().parseAsync(mesh,{binary:true,animations:[clip],trs:true}));
  }finally{
    mesh.geometry.dispose();mesh.material.dispose();mesh.skeleton.dispose();
    if(!prev)delete globalThis.FileReader;
  }
}
