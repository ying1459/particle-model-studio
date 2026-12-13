import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyDroppedFile,planFileDrop} from '../src/core/file-drop.js';
test('classifies project, model, media, world and splats case-insensitively',()=>{
  for(const [name,kind] of [['工程.PMS','project'],['模型.GLB','model'],['图.PNG','image'],['a.MOV','video'],['a.EXR','world'],['a.PLY','splat'],['notes.txt','unsupported']])assert.equal(classifyDroppedFile({name}),kind);
  assert.equal(classifyDroppedFile({name:'fake.glb',isDirectory:true}),'directory');
});
test('project drops are exclusive to protect newly imported assets',()=>{
  assert.equal(planFileDrop([{name:'scene.pms'}]).mode,'project');
  assert.throws(()=>planFileDrop([{name:'scene.pms'},{name:'a.glb'}]),/单独/);
  assert.throws(()=>planFileDrop([{name:'scene.pms'},{name:'other.pms'}]),/单独/);
});
test('multiple models retain order; unsupported files and directories are explicit',()=>{
  const p=planFileDrop([{name:'a.glb'},{name:'folder',isDirectory:true},{name:'b.obj'},{name:'notes.txt'}]);
  assert.deepEqual(p.accepted.map(e=>e.index),[0,2]);assert.deepEqual(p.rejected.map(e=>e.kind),['directory','unsupported']);
  assert.throws(()=>planFileDrop(Array.from({length:33},()=>({name:'a.glb'}))),/32/);
});
test('specialized targets and single 3D image slot are respected',()=>{
  assert.equal(planFileDrop([{name:'a.glb'},{name:'a.hdr'}],{zone:'world'}).accepted.length,1);
  assert.throws(()=>planFileDrop([{name:'a.obj'},{name:'b.obj'}],{zone:'morph'}),/一个/);
  assert.throws(()=>planFileDrop([{name:'a.png'},{name:'b.jpg'}]),/实景合成/);
  assert.equal(planFileDrop([{name:'a.png'},{name:'b.jpg'}],{workspace:'composite'}).accepted.length,2);
});

test('only the modeling stage treats a single JSON as a recipe for preflight',()=>{
  const plan=[{name:'镜头.JSON'}];
  assert.equal(planFileDrop(plan,{workspace:'modeling'}).mode,'shot-plan');
  assert.equal(planFileDrop(plan).accepted.length,0);
  assert.throws(()=>planFileDrop([...plan,{name:'a.glb'}],{workspace:'modeling'}),/单独/);
});
