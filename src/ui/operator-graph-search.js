import { BUILTIN_OPERATOR_DEFINITIONS } from '../core/operator-graph.js';
import { operatorCategoryLabel, operatorNodeLabel } from './operator-graph-localization.js';

function normalize(value) {
  return String(value || '').normalize('NFKC').toLowerCase().trim();
}

// A fresh index keeps project edits and renamed nodes visible without a stale cache.
export function searchOperatorGraph(graph, query, options = {}) {
  const definitions = options.definitions || BUILTIN_OPERATOR_DEFINITIONS;
  const tokens = normalize(query).split(/\s+/).filter(Boolean);
  const entries = [];
  for (const node of graph?.nodes || []) {
    const definition = definitions[node.type];
    entries.push({
      kind: 'node', id: node.id, type: node.type,
      label: operatorNodeLabel(node.type, node.label || definition?.label),
      detail: `定位已有节点 · ${node.id}`,
      keywords: [node.id, node.label, node.type, definition?.label, definition?.category,
        operatorCategoryLabel(definition?.category)].join(' ')
    });
  }
  for (const definition of Object.values(definitions)) {
    entries.push({
      kind: 'add', id: definition.type, type: definition.type,
      label: operatorNodeLabel(definition.type, definition.label),
      detail: `添加节点 · ${operatorCategoryLabel(definition.category)}`,
      keywords: [definition.type, definition.label, definition.category,
        operatorCategoryLabel(definition.category)].join(' ')
    });
  }
  return entries.filter((entry) => {
    const text = normalize(`${entry.label} ${entry.keywords}`);
    return tokens.every((token) => text.includes(token));
  }).map(({ keywords, ...entry }) => entry);
}
