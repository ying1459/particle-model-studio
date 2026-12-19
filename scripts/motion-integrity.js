// Check the submitted PMX, not a hand-listed part count or FPS alone.
// Materials with base alpha zero are authored layers, not omissions.
import assert from 'node:assert/strict';
import { isMotionData,decodeMotion } from '../src/core/motion-package.js';
import { readPmx,hasGrant } from '../src/core/mmd-format.js';

export function checkRigSource(asset){
  const pack=decodeMotion(asset.dataUrl);
  assert.equal(pack.hidden.length,0,'Full rig test requires an unfiltered PMX (no material overrides)');
  const m=readPmx(pack.pmx);
  const opaque=m.materials.filter(mat=>mat.count&&mat.diffuse[3]>0);
  const images=new Set(opaque.filter(mat=>mat.map>=0).map(mat=>mat.map));
  for(const index of images)assert(pack.images.some(item=>item.index===index),'Missing PMX diffuse texture '+index);
  const visible=opaque.reduce((n,mat)=>n+mat.count,0)/3;
  return {
    vertices:m.positions.length/3,sourceTriangles:m.indices.length/3,
    baseTriangles:visible,triangles:visible,filteredMaterials:0,
    materials:m.materials.length,bones:m.bones.length,ik:m.ik.length,
    grants:m.bones.filter(hasGrant).length,grantRecords:m.bones.filter(b=>b.grant).length,
    sdef:m.skinTypes[3],qdef:m.skinTypes[4],
    textures:images.size,missing:0,bodies:m.bodies.length,constraints:m.constraints.length,
    channels:new Set(m.bodies.filter(b=>b.type&&b.boneIndex>=0).map(b=>b.boneIndex)).size
  };
}

export function checkFullRigs(scene,stats){
  const sources=new Map();
  const runs=[...stats];
  for(const part of scene.objects){
    const asset=scene.assets.find(a=>a.id===part.asset);
    if(part.visible===false||!asset||!isMotionData(asset.dataUrl))continue;
    if(!sources.has(asset.id))sources.set(asset.id,checkRigSource(asset));
    const {channels,...expected}=sources.get(asset.id);
    const id=runs.findIndex(rig=>Object.entries(expected).every(([k,n])=>rig[k]===n));
    assert.notEqual(id,-1,'Displayed rig does not match the embedded PMX: '+JSON.stringify(expected));
    const [rig]=runs.splice(id,1);
    if(channels&&expected.constraints&&part.secondary!==false&&rig.clip){
      assert.equal(rig.physics?.channels,channels,'Dynamic bone channel count changed');
    }
  }
  assert(sources.size,'No visible PMX actor');
  assert.equal(runs.length,0,'Unexpected PMX actors');
}
