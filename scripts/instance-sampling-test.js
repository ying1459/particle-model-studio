import { test } from 'node:test';
import { bakeActor } from '../src/modeling/glb-actor.js';
import assert from 'node:assert/strict';
import { Box3,BufferGeometry,Color,Float32BufferAttribute,Group,InstancedMesh,Matrix4,MeshBasicMaterial,Vector3 } from 'three';
import { instanceDistribution,instancePose,weightedMesh,preserveCutout } from '../src/modeling/instance-sampling.js';
import { seedSequence } from '../src/core/modeling-recipe.js';

const close=(x,y,e=1e-6)=>assert(Math.abs(x-y)<=e,x+' ≠ '+y);
function fixture(){
  const geometry=new BufferGeometry().setAttribute('position',new Float32BufferAttribute([
    0,0,0, 1,0,0, 0,1,0,
    0,0,1, 0,1,1, 1,0,2
  ],3));
  const mesh=new InstancedMesh(geometry,new MeshBasicMaterial(),3);
  mesh.setColorAt(0,new Color(.2,.35,.4));mesh.setColorAt(1,new Color(.86,.43,.7));
  mesh.setMatrixAt(0,new Matrix4().makeTranslation(-5,0,0));
  mesh.setMatrixAt(1,new Matrix4().makeRotationY(.91).scale(new Vector3(1.7,2.33,.43)).setPosition(6,2,1));
  mesh.setMatrixAt(2,new Matrix4().makeScale(0,0,0).setPosition(12,12,12));
  const root=new Group();root.add(mesh);
  root.position.set(4,2.1,-12);root.rotation.y=.35;root.scale.set(.7,1,1.5);root.updateMatrixWorld();
  return {geometry,mesh,root};
}
function tri(mesh,id,f){
  const m=new Matrix4();
  mesh.getMatrixAt(id,m);m.premultiply(mesh.matrixWorld);
  return [0,1,2].map(i=>new Vector3().fromBufferAttribute(mesh.geometry.attributes.position,3*f+i).applyMatrix4(m));
}
test('area-weighted instance sampling respects sheared parent transforms, vertex tints and normal direction',()=>{
  const {mesh,geometry}=fixture(),random=seedSequence(999);
  const sampler=instanceDistribution(mesh,geometry);
  const expected=[],counts=Array(5).fill(0);
  for(const id of [0,1])for(const face of [0,1]){
    const [a,b,c]=tri(mesh,id,face);
    expected.push(b.sub(a).cross(c.sub(a)).length()*.5);
  }
  expected.push(2.85);
  const total=expected.reduce((a,b)=>a+b,0);
  const list=[{cumulative:sampler.area/(sampler.area+2.85)},{cumulative:1}];
  const p=new Vector3(),normal=p.clone(),color=new Color();
  for(let i=0;i<75000;){
    const entry=weightedMesh(list,random());
    if(entry===list[1]){counts[4]++;i++;continue;}
    const f=sampler.select(random);
    if(f<0)continue;
    const key=sampler.key(f);
    assert(key<4);counts[key]++;
    p.fromBufferAttribute(geometry.attributes.position,f*3);
    color.setRGB(.5,.5,.5);sampler.place(p,normal,color);
    if(i%141===0){
      const [a,b,c]=tri(mesh,Math.floor(key/2),f);
      close(p.distanceTo(a),0);close(normal.distanceTo(b.sub(a).cross(c.sub(a)).normalize()),0);
      close(color.r,key<2?.1:.43);
      assert(sampler.box.containsPoint(p));
    }
    i++;
  }
  for(let i=0;i<5;i++)close(counts[i]/75000,expected[i]/total,.008);
  close(sampler.vertexAt(9,p).distanceTo(tri(mesh,1,1)[0]),0);
  assert(sampler.vertexCount===18&&sampler.box instanceof Box3);
});
test('baking an imported batch retains instance colour and nested parent shear without expanding the instances',()=>{
  const {mesh,root}=fixture();
  const group=new Group();root.add(group);
  group.rotation.y=.623;group.scale.set(2,.71,1.24);group.position.x=.68;
  group.add(mesh);mesh.rotation.x=.47;mesh.position.y=1.72;
  root.updateMatrixWorld(true);
  const folded=bakeActor(root,undefined,true);
  folded.updateMatrixWorld(true);
  const copies=[];folded.traverse(o=>{if(o.isMesh)copies.push(o);});
  assert.equal(copies.length,1);const [out]=copies;
  assert(out.isInstancedMesh&&out.count===3);
  assert.notEqual(out,mesh);assert.deepEqual(out.instanceColor.array,mesh.instanceColor.array);
  tri(mesh,1,0).forEach((point,i)=>close(point.distanceTo(tri(out,1,0)[i]),0));
  assert.equal(mesh.parent,group);
});
test('animation bindings retain the selected instance on a later parent pose',()=>{
  const {mesh,root}=fixture();
  const pose=instancePose(mesh,Uint32Array.of(0,1,2,3,4,5));
  const center=new Vector3(1,2,3);
  for(const y of [-.2,1.43,0]){
    root.rotation.y=y;root.updateMatrixWorld();
    const result=pose(3,center,.66);
    tri(mesh,1,1).forEach((v,i)=>close(v.sub(center).multiplyScalar(.66).distanceTo(new Vector3().fromArray(result,i*3)),0));
  }
});
test('mesh selection thresholds, degenerate instances and explicit alpha cutouts stay independent from opacity',()=>{
  const list=Array.from({length:331},(_,i)=>({cumulative:(i+1)/331}));
  for(const value of [0,.0004,.16,.44,1,1.01,...list.map(x=>x.cumulative)])
    assert.equal(weightedMesh(list,value),list.find(m=>value<=m.cumulative)??list.at(-1));
  const {geometry,mesh}=fixture();
  mesh.count=0;assert.equal(instanceDistribution(mesh,geometry).area,0);
  const mat=new MeshBasicMaterial();
  preserveCutout(mat,{alphaTest:.48},false);
  const shader={uniforms:{},fragmentShader:'#include <map_fragment>'};
  mat.onBeforeCompile(shader);
  assert.equal(shader.uniforms.uSourceCut.value,.48);
  assert.equal(shader.uniforms.uSourceTint.value,0);
  mat.userData.mapTint.value=1;assert.equal(shader.uniforms.uSourceTint.value,1);
  assert.match(shader.fragmentShader,/discard/);
});
