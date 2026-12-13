import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeCompositeParams, normalizeCompositeGraph, compileCompositeGraph } from '../src/core/live-composite-graph.js';
import {
  normalizeWaterGesture, waterScoreTime, waterSourceTime, waterSample, palmSample,
  waterStroke, EXAMPLE_WATER_GESTURE as sample
} from '../src/core/water-gesture.js';

function scene() {
  return {
    nodes: [{id:'plate',type:'media'}, {id:'hand',type:'media'}, {id:'water',type:'waterbrush'},
      {id:'mix',type:'merge'}, {id:'output',type:'output'}],
    edges: [{from:'plate',to:'water',port:'background'}, {from:'hand',to:'water',port:'mask'},
      {from:'plate',to:'mix',port:'background'}, {from:'water',to:'mix',port:'foreground'},
      {from:'mix',to:'output',port:'image'}]
  };
}

test('water project stores numeric gesture samples rather than coercing them to strings', () => {
  const graph=normalizeCompositeGraph(scene()), water=graph.nodes[2].params;
  assert.deepEqual(water.gesture,sample);
  const json=JSON.stringify(water.gesture);
  assert(json.length>160);
  assert.deepEqual(normalizeCompositeParams('waterbrush',{gesture:json}).gesture,water.gesture);
  assert.equal(normalizeCompositeParams('mask').channel,'alpha');
  assert.equal(normalizeCompositeParams('mask',{channel:'luma'}).channel,'luma');
  water.gesture.tip[0][0]+=1;
  assert.notEqual(water.gesture.tip[0][0],sample.tip[0][0]);
  assert.equal(normalizeCompositeParams('waterbrush',{depth:12}).depth,1.5);
});
test('only water inputs are optional; backplate and matte are evaluated before a connected brush',()=>{
  const graph=scene();
  const plan=compileCompositeGraph(graph,'water');
  assert.deepEqual(plan.order.map(n=>n.id),['plate','hand','water']);
  const disconnected={nodes:graph.nodes,edges:graph.edges.filter(e=>e.to!=='water')};
  assert.deepEqual(compileCompositeGraph(disconnected,'water').order.map(n=>n.id),['water']);
  assert.throws(()=>compileCompositeGraph({nodes:graph.nodes,edges:[]}),/尚未连接/);
  graph.edges[0].from='mix';
  assert.throws(()=>compileCompositeGraph(graph),/循环/);
});
test('gesture rejects malformed data, singular tracking, missing samples and ambiguous timing',()=>{
  for(const invalid of [
    {fps:0},{fps:Infinity},{tip:[[0,0]]},{tip:[['1',2],[3,4]]},{tip:new Array(14402).fill([2,3])},
    {plane:[[0,0,0,0]]},{palm:[[1,2,3],[1,4,5]]},{bounds:[400,20,0,70]},
    {orbit:[0,0,-1,0]}, {cues:[...sample.cues].reverse()}, {cues:[]}
  ])assert.throws(()=>normalizeWaterGesture({...sample,...invalid}));
  assert.throws(()=>normalizeWaterGesture('{invalid'));
});
test('subframe sampling and cue retiming hold endpoints and do not depend on playback direction',()=>{
  const g=normalizeWaterGesture({fps:10, tipStart:10,tip:[[10,20],[20,40],[30,44]],
    plane:[[1,0,0,0],[1,0,10,20]],palm:[[0,13,32],[3,25,50]],cues:sample.cues});
  assert.deepEqual(waterSample(g,'tip',1.05),[15,30]);
  assert.deepEqual(waterSample(g,'tip',65),[30,44]);
  assert.deepEqual(waterSample(g,'plane',.05),[1,0,5,10]);
  assert.deepEqual(palmSample(g,1.5),[19,41]);
  assert.deepEqual(waterSample(g,'tip',-1),[10,20]);
  for(const t of [-2,22.3,26.42,35.09,46.7,71,74]){
    assert(Math.abs(waterScoreTime(g,waterSourceTime(g,t))-t)<1e-6);
  }
});
test('arc-length lookup preserves birth order through a long pause and a reversal',()=>{
  const track=normalizeWaterGesture({fps:30,tip:[[104,52],[104,52],[104,52],[204,80],[116,50]]});
  const stroke=waterStroke(track);
  assert.equal(stroke.data.length,2048*4);
  assert.equal(stroke.at(0),0);
  assert.equal(stroke.at(60),stroke.length);
  assert(stroke.at(1/30)<stroke.at(2/30));
  assert(stroke.data.every(Number.isFinite));
  for(let i=6;i<stroke.data.length;i+=4)assert(stroke.data[i]>=stroke.data[i-4]);
  assert.deepEqual(stroke.data,waterStroke(track).data);
});
