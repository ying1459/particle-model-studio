import test from 'node:test';
import assert from 'node:assert/strict';
import { bloomProfile, sceneBloom, prepareSnapshotBloom } from '../src/core/scene-bloom.js';

const visible={visible:true};
const bright={effectMode:'particles',modelVisibility:1,particleizeProgress:1,glowRadius:260,glowExposure:2};
const off={...bright,glowRadius:0,glowExposure:0};
const emission={effectMode:'emission',emissionGlow:1.8,emissionEnabled:true,emissionOpacity:1,emissionIntensity:1,emissionDistance:4};

test('shared bloom is selection-invariant and excludes hidden or zero-output sources',()=>{
  const records=[bright,emission,off].map((options,id)=>({id,options,snapshotRoot:visible}));
  const read=id=>{
    const {strength,radius,alpha}=sceneBloom(records[id].options,records,id);
    return {strength,radius,alpha};
  };
  assert.deepEqual(read(0),read(1));assert.deepEqual(read(1),read(2));
  assert.deepEqual([...sceneBloom(off,records,2).sources],[0,1]);
  records[0].hidden=true;
  assert.deepEqual(read(0),bloomProfile(emission));
  assert.deepEqual(read(2),read(0));
  records[1].hidden=true;
  assert.equal(sceneBloom(off,records,2),null);
  assert.equal(bloomProfile({...bright,modelVisibility:0}),null);
  assert.equal(bloomProfile({...emission,emissionOpacity:0}),null);
  assert.equal(bloomProfile(bright,{glowExposure:0}),null);
  assert.equal(bloomProfile({...bright,particleizeProgress:0}),null);
  assert(bloomProfile({effectMode:'image',imageSplatGlow:2,imageSplatOpacity:.8}).strength>0);
});

test('snapshot bloom saves and restores pass flags, depth masks, wake and point visibility',()=>{
  const material={uniforms:{uGlowPass:{value:0}},blending:1,transparent:false,depthWrite:true,depthTest:true};
  const cube={visible:true,isMesh:true,material:[{colorWrite:true},{colorWrite:false}]};
  const source={visible:true,isPoints:true,userData:{},material};
  const wake={visible:true,isPoints:true,userData:{sharedDissolveGeometry:true},material};
  const suppressed={visible:false,isPoints:true,userData:{},material};
  const nodes=[cube,source,wake,suppressed];
  const record={id:'a',snapshotRoot:{visible:true,traverse:fn=>nodes.forEach(fn)}};
  const baseline=structuredClone(nodes);
  const glow={blending:2,transparent:true,depthWrite:false,depthTest:false};
  const restore=prepareSnapshotBloom([record],new Set(['a']),{particles:glow});
  assert.equal(source.material.uniforms.uGlowPass.value,1);
  assert(!wake.visible&&source.visible&&!suppressed.visible);
  assert(cube.material.every(m=>!m.colorWrite));
  assert.equal(material.depthWrite,false);assert.equal(material.blending,2);
  restore();assert.deepEqual(nodes,baseline);
  const release=prepareSnapshotBloom([record],new Set(),{particles:glow});
  assert(!source.visible);release();assert.deepEqual(nodes,baseline);
});
