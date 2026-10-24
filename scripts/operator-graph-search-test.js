import assert from 'node:assert/strict';
import test from 'node:test';
import { BUILTIN_OPERATOR_DEFINITIONS, createCreatorOperatorGraph } from '../src/core/operator-graph.js';
import { searchOperatorGraph } from '../src/ui/operator-graph-search.js';

test('search matches Chinese labels, English types, and node IDs without mutating the graph', () => {
  const graph = createCreatorOperatorGraph();
  const before = structuredClone(graph);
  for (const query of ['辉光', ' GLOW ', 'ｇｌｏｗ']) {
    const results = searchOperatorGraph(graph, query);
    assert.deepEqual(results.map((item) => [item.kind, item.type]), [['node', 'post.glow'], ['add', 'post.glow']]);
  }
  assert.equal(searchOperatorGraph(graph, 'multi-glow')[0].id, 'multi-glow');
  assert.deepEqual(graph, before);
});

test('search supports category tokens and preserves graph order before node library', () => {
  const graph = createCreatorOperatorGraph();
  const results = searchOperatorGraph(graph, '后期 glow');
  assert.equal(results.length, 2);
  assert.equal(results[0].kind, 'node');
  assert.equal(results[1].kind, 'add');
  assert.deepEqual(searchOperatorGraph(graph, 'not-a-node'), []);
});

test('empty search enumerates current nodes and all built-in types', () => {
  const graph = createCreatorOperatorGraph();
  const results = searchOperatorGraph(graph, '  ');
  assert.equal(results.length, graph.nodes.length + Object.keys(BUILTIN_OPERATOR_DEFINITIONS).length);
  assert.deepEqual(results.slice(0, graph.nodes.length).map((item) => item.id), graph.nodes.map((node) => node.id));
  assert.ok(results.every((item) => !('keywords' in item)));
});

test('search reflects external renames and tolerates absent graphs or unknown nodes', () => {
  const graph = createCreatorOperatorGraph();
  graph.nodes[0].label = '产品模型';
  assert.equal(searchOperatorGraph(graph, '产品模型')[0].id, graph.nodes[0].id);
  assert.ok(searchOperatorGraph(null, 'attractor').some((item) => item.kind === 'add'));
  assert.equal(searchOperatorGraph({ nodes: [{ id: 'custom', type: 'plugin.custom', label: '定制测试' }] }, '定制测试')[0].id, 'custom');
});
