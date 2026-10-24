import { searchOperatorGraph } from './operator-graph-search.js';

export function createOperatorGraphSearchBox(actions) {
  const root = document.createElement('div');
  root.className = 'operator-graph-searchbar';
  const field = document.createElement('div');
  field.className = 'operator-graph-search-field';
  const input = document.createElement('input');
  input.id = 'operatorGraphSearch';
  input.type = 'search';
  input.placeholder = '搜索节点名称 / 类型…';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-label', '搜索或添加节点');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', 'operatorGraphSearchResults');
  const results = document.createElement('div');
  results.id = 'operatorGraphSearchResults';
  results.className = 'operator-graph-search-results';
  results.setAttribute('role', 'listbox');
  results.setAttribute('aria-label', '节点搜索结果');
  results.hidden = true;
  const hint = document.createElement('span');
  hint.className = 'operator-graph-search-hint';
  hint.textContent = '/ 搜索 · ↑↓ 选择 · Enter 定位或添加 · Esc 关闭';
  const announcement = document.createElement('span');
  announcement.className = 'operator-graph-search-count';
  announcement.setAttribute('role', 'status');
  field.append(input, results);
  root.append(field, hint, announcement);
  let matches = [];
  let activeIndex = 0;

  function close() {
    results.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    announcement.textContent = '';
  }

  function selectIndex(index) {
    activeIndex = index;
    [...results.querySelectorAll('[role="option"]')].forEach((option, i) => {
      option.setAttribute('aria-selected', String(i === index));
      if (i === index) {
        input.setAttribute('aria-activedescendant', option.id);
        option.scrollIntoView({ block: 'nearest' });
      }
    });
    if (!matches.length) input.removeAttribute('aria-activedescendant');
  }

  function choose(index) {
    const match = matches[index];
    if (!match) return;
    close();
    input.value = '';
    actions.onChoose(match);
  }

  function render() {
    matches = searchOperatorGraph(actions.getGraph(), input.value);
    results.replaceChildren();
    matches.forEach((match, index) => {
      const option = document.createElement('button');
      option.type = 'button';
      option.tabIndex = -1;
      option.id = `operatorGraphSearchResult-${index}`;
      option.setAttribute('role', 'option');
      option.dataset.kind = match.kind;
      const label = document.createElement('strong');
      label.textContent = match.label;
      const detail = document.createElement('small');
      detail.textContent = match.detail;
      option.append(label, detail);
      option.addEventListener('pointerdown', (event) => event.preventDefault());
      option.addEventListener('click', () => choose(index));
      results.append(option);
    });
    if (!matches.length) {
      const empty = document.createElement('p');
      empty.textContent = '没有匹配节点，试试“辉光”、glow 或节点 ID。';
      results.append(empty);
    }
    results.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    announcement.textContent = `${matches.length} 个结果`;
    selectIndex(0);
  }

  input.addEventListener('focus', render);
  input.addEventListener('input', render);
  input.addEventListener('click', () => { if (results.hidden) render(); });
  input.addEventListener('blur', close);
  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      actions.onClose();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      if (results.hidden) render();
      else if (matches.length) selectIndex((activeIndex + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length);
    } else if (event.key === 'Enter' && !results.hidden) {
      event.preventDefault();
      event.stopPropagation();
      choose(activeIndex);
    }
  });
  return { root, close, open() { input.focus(); input.select(); render(); } };
}
