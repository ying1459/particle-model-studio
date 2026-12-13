const fold = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[\s_·-]+/g, '');

export function rankCommands(items, query, recent = []) {
  const tokens = String(query).trim().split(/\s+/).map(fold).filter(Boolean);
  return items.map((item, index) => {
    const label = fold(item.label), group = fold(item.group);
    const keywords = fold([item.alias, item.id, item.shortcut].filter(Boolean).join(' '));
    const parts = tokens.map(word => label === word ? 12 : label.startsWith(word) ? 9 :
      label.includes(word) ? 7 : keywords.includes(word) ? 5 : group.includes(word) ? 3 : 0);
    const rank = recent.indexOf(item.id);
    const score = parts.reduce((sum, part) => sum + part, 0) + (rank === -1 ? 0 : 1 / (1 + rank));
    return { item, index, score: parts.includes(0) ? -1 : score };
  }).filter(match => match.score >= 0)
    .sort((a,b) => b.score - a.score || a.index - b.index).map(match => match.item);
}

export function rememberCommand(ids, id, limit = 6) {
  return [id, ...ids.filter(value => value !== id)].slice(0, limit);
}
