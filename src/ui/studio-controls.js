import { createElement, Pin, PinOff, ChevronDown } from 'lucide';

export function icon(shape, size = 16) {
  const svg = createElement(shape);
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('aria-hidden', 'true');
  return svg;
}

export function button(name, title, run, shape, visibleText = '') {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'studio-button';
  el.dataset.studioAction = name;
  el.title = title;
  el.setAttribute('aria-label', title);
  if (shape) el.append(icon(shape));
  if (visibleText) el.append(visibleText);
  el.addEventListener('click', run);
  return el;
}

export function readIds(key) {
  try {
    const items = JSON.parse(localStorage.getItem('pms.' + key) || '[]');
    return Array.isArray(items) ? [...new Set(items.filter(id => typeof id === 'string'))].slice(0, 6) : [];
  } catch { return []; }
}

export function writeIds(key, ids) {
  try { localStorage.setItem('pms.' + key, JSON.stringify(ids)); } catch { /* preferences are optional */ }
}

// Keep the original controls in their original sections. Mirrored sliders
// dispatch through exactly the same keyframe, range, rebuild and undo handlers.
export function createStudioControls({ properties, reveal, announce, stage }) {
  const pins = document.createElement('section');
  pins.className = 'studio-pins';
  const header = document.createElement('div');
  const rows = document.createElement('div');
  rows.id = 'studioPinnedRows';
  const toggle = button('toggle-pins', '展开或收起常用参数', () => {
    rows.hidden = !rows.hidden;
    toggle.setAttribute('aria-expanded', String(!rows.hidden));
    writeIds('pins-folded', rows.hidden ? ['yes'] : []);
  }, ChevronDown);
  toggle.setAttribute('aria-controls', rows.id);
  rows.hidden = readIds('pins-folded').length > 0;
  toggle.setAttribute('aria-expanded', String(!rows.hidden));
  const title = document.createElement('span');
  toggle.append(title);
  header.append(toggle);
  pins.append(header, rows);
  properties.querySelector('.workspace-property-tabs').after(pins);

  const records = new Map();
  let pinned = readIds('pins');
  const bound = new Set();
  const mirrors = [];
  const limit = 6;

  function collect() {
    for (const range of properties.querySelectorAll('.workspace-property-page input[type=range][id]')) {
      const row = range.closest('.pf-field, label');
      const caption = row?.querySelector(':scope > span, :scope > label');
      const number = row?.querySelector('input[type=number]');
      const page = range.closest('.workspace-property-page')?.dataset.propertyPage;
      if (!row || !caption || !number || !page) continue;
      const id = range.id;
      const label = caption.textContent.trim();
      const group = properties.querySelector('[data-property-tab="' + page + '"] .workspace-property-tab-label')?.textContent || page;
      const section = row.dataset.pfSection;
      records.set(id, { id, range, number, label, group, page, section, row });
      if (bound.has(range)) continue;
      bound.add(range);
      caption.title = label + ' · 右键固定到常用参数';
      row.addEventListener('contextmenu', e => {
        if (e.target.closest('input[type=number],button')) return;
        e.preventDefault();
        togglePin(id);
      });
    }
  }
  function focusParameter(id) {
    const record = records.get(id);
    if (!record) return;
    const { range, page, section } = record;
    reveal(page);
    if (section) properties.querySelector('.pf-editor [data-section="' + section + '"]')?.click();
    for (let node = range.parentElement; node && node !== properties; node = node.parentElement) {
      if (node.tagName === 'DETAILS') node.open = true;
    }
    requestAnimationFrame(() => {
      record.row.scrollIntoView({ block: 'center', inline: 'nearest' });
      if (!range.disabled) range.focus({ preventScroll: true });
      record.row.classList.add('studio-revealed');
      setTimeout(() => record.row.classList.remove('studio-revealed'), 1500);
      if (range.disabled) announce('此参数当前未启用，请先打开对应效果');
    });
  }
  function togglePin(id) {
    const record = records.get(id);
    if (!record) return;
    if (pinned.includes(id)) pinned = pinned.filter(item => item !== id);
    else {
      if (pinned.length >= limit) return announce('常用参数已满 6 项，请先取消一项固定');
      pinned.push(id);
      if (rows.hidden) toggle.click();
    }
    writeIds('pins', pinned);
    render();
    announce((pinned.includes(id) ? '已固定：' : '已取消固定：') + record.label);
  }
  function mirror(source, name) {
    const input = document.createElement('input');
    input.type = source.type;
    input.setAttribute('aria-label', '常用 · ' + name + (input.type === 'range' ? '滑杆' : '数值'));
    input.addEventListener('pointerdown', () => {
      stage(source);
    });
    input.addEventListener('focus', () => stage(source));
    for (const kind of ['input','change']) input.addEventListener(kind, () => {
      if (source.disabled) return;
      if (input.value !== '') {
        source.value = input.value;
        source.dispatchEvent(new Event(kind, { bubbles: true }));
      }
      if (kind === 'change') input.value = source.value;
      sync();
    });
    mirrors.push({ input, source });
    return input;
  }
  function sync() {
    for (const { source, input } of mirrors) {
      if (input.disabled !== source.disabled) input.disabled = source.disabled;
      for (const key of ['min','max','step']) if (input[key] !== source[key]) input[key] = source[key];
      if (input !== document.activeElement && input.value !== source.value) input.value = source.value;
    }
  }
  function render() {
    collect();
    rows.replaceChildren();
    mirrors.length = 0;
    const free = document.body.classList.contains('free-particle-scene');
    for (const record of records.values()) {
      record.row.classList.toggle('studio-is-pinned', pinned.includes(record.id));
    }
    for (const id of pinned) {
      const record = records.get(id);
      if (!record || (record.section && !free)) continue;
      const row = document.createElement('div');
      row.className = 'studio-pin-row';
      row.dataset.pin = id;
      const link = button('locate', '定位到' + record.group + ' · ' + record.label,
        () => focusParameter(id), null, record.label);
      const unpin = button('unpin', '取消固定 · ' + record.label, () => togglePin(id), PinOff);
      row.append(link, mirror(record.range, record.label), mirror(record.number, record.label), unpin);
      rows.append(row);
    }
    title.textContent = '常用参数 · ' + rows.childElementCount;
    pins.hidden = !rows.childElementCount;
    sync();
  }
  function commands(isPinMode = false) {
    collect();
    const free = document.body.classList.contains('free-particle-scene');
    return [...records.values()].filter(item => !item.section || free || (isPinMode && pinned.includes(item.id)))
      .map(item => ({
        id: (isPinMode ? 'pin:' : 'find:') + item.id, alias: item.id,
        label: item.label, group: isPinMode && pinned.includes(item.id) ? '取消固定' : item.group,
        glyph: isPinMode && pinned.includes(item.id) ? PinOff : Pin,
        run: () => isPinMode ? togglePin(item.id) : focusParameter(item.id)
      }));
  }
  properties.addEventListener('input', sync);
  properties.addEventListener('change', sync);
  render();
  return { commands, render, sync };
}
