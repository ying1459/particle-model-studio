import test from 'node:test';
import assert from 'node:assert/strict';
import { blankModel } from '../src/core/modeling-recipe.js';
import { applyShotPlan } from '../src/core/shot-director.js';
import { readLightTable,lightSweep,lightAxes,lightDelta,lightVariant,lightWarnings,LIGHT_TABLE_BYTES } from '../src/core/light-study.js';

const outdoor=()=>applyShotPlan(blankModel(),{world:{sky:'weather'},set:{pipeline:'physical',daylight:1}});
test('light tables round trip CLI reports without trusting tone measurements',()=>{
  const sets=[{lightAngle:35.25,probe:[0,0,1]}, {}, {skyVisibility:0,sunTemperature:3670}];
  const report=sets.map((set,i)=>({index:i+1,set,tone:{mean:42}}));
  assert.deepEqual(readLightTable('\uFEFF'+JSON.stringify(sets)),sets);
  assert.deepEqual(readLightTable(JSON.stringify(report)),sets);
  assert.throws(()=>readLightTable(JSON.stringify(report.reverse())));
  assert.throws(()=>readLightTable(JSON.stringify([{},report[1]])));
  assert.throws(()=>readLightTable(' '.repeat(LIGHT_TABLE_BYTES)+'[{},{}]'));
  for(const text of ['{}','[]','[{}]','[null,{}]','[{"width":240},{}]','[{"__proto__":{}},{}]','[{"skyVisibility":9},{}]',
      '[{"sunTemperature":3984.3},{}]','[{"objects":[]},{}]','[{"index":1,"set":{},"file":"x"},{"index":2,"set":{}}]',
      '[{"index":1,"set":{}},{"index":2,"set":{"width":128}}]',JSON.stringify(Array(10).fill({}))])assert.throws(()=>readLightTable(text),text);
});
test('single-axis brackets retain L1, respect min/max, avoid duplicate values and use shared preview ranges',()=>{
  const scene=outdoor(),original=structuredClone(scene);
  const axes=lightAxes(scene);
  const temp=axes.find(a=>a.key==='sunTemperature');
  assert(temp&&!axes.some(a=>a.key==='sunX'||a.key==='mistCast'));
  assert(!lightAxes(blankModel()).some(a=>a.key==='sunTemperature'));
  for(const a of [...axes,...lightAxes(blankModel())]){
    for(const n of [3,5,8]){
      const table=lightSweep(a,a.start,a.end,n);
      assert.equal(table.length,n+1);
      assert.deepEqual(table[0],{});
      assert.equal(new Set([a.value,...table.slice(1).map(t=>t[a.key])]).size,n+1);
      assert.deepEqual(readLightTable(JSON.stringify(table)),table);
    }
  }
  assert.deepEqual(scene,original);
  assert.throws(()=>lightSweep(temp,2200,2201,3));
  assert.throws(()=>lightSweep(temp,2199,3800,3));
  assert.throws(()=>lightSweep(temp,2200.5,6600,3));
  assert.throws(()=>lightSweep(temp,2200,6500,9));
  assert.throws(()=>lightSweep(temp,3800,3800,3));
  assert.throws(()=>lightSweep(temp,NaN,4800,3));
});
test('brackets preserve curves, geometry and independent world layers across preview and apply',()=>{
  const scene=applyShotPlan(outdoor(),{curves:{lightAngle:[{time:0,value:12},{time:1,value:39}]},objects:[{type:'box',id:'a'}]});
  const original=structuredClone(scene);
  assert(!lightAxes(scene).some(a=>a.key==='lightAngle'));
  const delta={lightAngle:85,exposure:1.24,horizon:'sky',sunTemperature:5650};
  const {changes,skipped}=lightDelta(scene,delta);
  assert.deepEqual(skipped,['lightAngle']);
  assert.match(lightWarnings(scene,[{},delta])[0],/^L2 .*lightAngle/);
  assert(!Object.hasOwn(changes,'lightAngle'));
  const preview=lightVariant(scene,delta);
  assert.equal(preview.objects,scene.objects);
  const applied=applyShotPlan(scene,{set:changes});
  for(const k of ['exposure','sunTemperature','world','curves','lightAngle'])assert.deepEqual(preview[k],applied[k]);
  assert.deepEqual(lightDelta(applied,changes).changes,{});
  assert.deepEqual(original,scene);
});
