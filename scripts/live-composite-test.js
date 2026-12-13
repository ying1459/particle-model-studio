import test from 'node:test';
import assert from 'node:assert/strict';
import { COMPOSITE_NODES, createCompositeGraph, compileCompositeGraph, normalizeCompositeGraph, normalizeCompositeParams, compositeMediaTime, seededRandom } from '../src/core/live-composite-graph.js';
import { decodeCompositePng } from '../electron/live-composite-export.js';
import { normalizeTrack, normalizePolygon, sampleTrack } from '../src/core/live-composite-tracking.js';

test('planar track validates matrices and interpolates normalized translations',()=>{
  const a=[1,0,0,0,1,0,0,0,1],b=[1,0,.2,0,1,.1,0,0,1],track=normalizeTrack({fps:2,frames:[a,b]});
  assert.deepEqual(sampleTrack(track,-1),a);assert.equal(sampleTrack(track,.25)[2],.1);assert.deepEqual(sampleTrack(track,100),b);
  assert.throws(()=>normalizeTrack({fps:30,frames:[[0,0,0,0,0,0,0,0,0]]}));assert.throws(()=>normalizeTrack({fps:NaN,frames:[a]}));assert.throws(()=>normalizeTrack('{not json}'));
});
test('polygon and track data round-trip through graph normalization without code execution',()=>{
  assert.throws(()=>normalizePolygon([[0,0],[1,1]]));assert.throws(()=>normalizePolygon([[0,0],[1,1],[NaN,0]]));
  const points=[[.1,.2],[.6,.2],[.4,.8]],params=normalizeCompositeParams('polygon',{points:JSON.stringify(points)});assert.deepEqual(params.points,points);
  const node={id:'roto',type:'polygon',params,position:{x:-2,y:0}};assert.deepEqual(normalizeCompositeGraph({nodes:[node],edges:[]}).nodes[0].params.points,points);
});

test('all 14 starter nodes execute in dependency order',()=>{
  const plan=compileCompositeGraph(createCompositeGraph());assert.equal(plan.order.length,14);
  const ids=plan.order.map(n=>n.id);for(const edge of plan.graph.edges)assert(ids.indexOf(edge.from)<ids.indexOf(edge.to));
  assert.equal(ids.at(-1),'output');
});
test('selected layer preview excludes background and unrelated emitter',()=>{
  const plan=compileCompositeGraph(createCompositeGraph(),'glow');assert.deepEqual(plan.order.map(n=>n.id),['overlay','key','matte','transform','particle-grade','glow']);
});
test('graph validates cycles, duplicate inputs, node types, and disconnections',()=>{
  const graph=createCompositeGraph();graph.edges.push({from:'output',to:'overlay',port:'image'});assert.throws(()=>compileCompositeGraph(graph),/端口/);
  const cycle=createCompositeGraph();cycle.edges=cycle.edges.filter(e=>e.to!=='key');cycle.edges.push({from:'matte',to:'key',port:'image'});assert.throws(()=>compileCompositeGraph(cycle),/循环/);
  const duplicate=createCompositeGraph();duplicate.edges.push({...duplicate.edges[0]});assert.throws(()=>compileCompositeGraph(duplicate),/一条线/);
  const disconnected=createCompositeGraph();disconnected.edges.pop();assert.throws(()=>compileCompositeGraph(disconnected),/尚未连接/);
  const unknown=createCompositeGraph();unknown.nodes[0].type='made-up';assert.throws(()=>normalizeCompositeGraph(unknown),/无效节点/);
});
test('unbounded node coordinates survive normalization and parameters remain finite',()=>{
  const graph=createCompositeGraph();graph.nodes[0].position={x:-100000,y:300000};const original=structuredClone(graph),normalized=normalizeCompositeGraph(graph);assert.deepEqual(normalized.nodes[0].position,graph.nodes[0].position);assert.deepEqual(graph,original);
  for(const [type,def] of Object.entries(COMPOSITE_NODES)){const input=Object.fromEntries(Object.entries(def.fields).filter(([,f])=>!['track','polygon','gesture'].includes(f.kind)).map(([k])=>[k,NaN]));const params=normalizeCompositeParams(type,input);for(const [key,field] of Object.entries(def.fields))if(field.kind==='number')assert(Number.isFinite(params[key]));}
});
test('media time handles offset, speed, hold, and loop',()=>{
  assert.equal(compositeMediaTime(2,{speed:2,offset:1,loop:'hold'},10),5);
  assert.equal(compositeMediaTime(8,{speed:2,offset:0,loop:'loop'},5),1);
  assert.equal(compositeMediaTime(8,{speed:1,offset:0,loop:'hold'},5),4.999);
});
test('procedural particle seeds are deterministic and independently reproducible',()=>{
  const a=seededRandom(42),b=seededRandom(42),c=seededRandom(43);assert.deepEqual(Array.from({length:20},a),Array.from({length:20},b));assert.notEqual(a(),c());
});
test('export rejects malformed image payloads',()=>{
  assert.throws(()=>decodeCompositePng('data:text/plain;base64,aGVsbG8='));assert.throws(()=>decodeCompositePng('data:image/png;base64,aGVsbG8='));
});
