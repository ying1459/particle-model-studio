// A small accessible menu bar. Commands are supplied by the editor so menu,
// keyboard and existing controls always operate on the same project state.
export function createWorkspaceMenu(root, groups, onError = console.error) {
  let opened = null;
  const entries = [];
  root.setAttribute('role', 'menubar');
  function close(restoreFocus = false) {
    if (!opened) return;
    opened.popup.hidden = true;
    opened.trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus) opened.trigger.focus();
    opened = null;
  }
  function open(entry, focus = false) {
    close();
    for (const { item, button } of entry.items) {
      button.disabled = item.enabled ? !item.enabled() : false;
      if (item.checked) button.setAttribute('aria-checked', String(Boolean(item.checked())));
    }
    entry.popup.hidden = false;
    entry.trigger.setAttribute('aria-expanded', 'true');
    opened = entry;
    if (focus) entry.items.find(({ button }) => !button.disabled)?.button.focus();
  }
  for (const group of groups) {
    const container = document.createElement('div');
    container.className = 'workspace-menu-group';
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'workspace-menu-trigger';
    trigger.textContent = group.label;
    trigger.id = `workspace-menu-${group.id}`;
    trigger.setAttribute('role', 'menuitem');
    trigger.setAttribute('aria-haspopup', 'menu');
    trigger.setAttribute('aria-expanded', 'false');
    const popup = document.createElement('div');
    popup.className = 'workspace-menu-popup';
    popup.id = `${trigger.id}-popup`;
    popup.hidden = true;
    popup.setAttribute('role', 'menu');
    popup.setAttribute('aria-labelledby', trigger.id);
    trigger.setAttribute('aria-controls', popup.id);
    const entry = { trigger, popup, items: [] };
    for (const item of group.items) {
      if (!item) {
        const divider = document.createElement('hr');
        divider.setAttribute('role', 'separator');
        popup.append(divider);
        continue;
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.command = item.id;
      button.setAttribute('role', item.checked ? 'menuitemcheckbox' : 'menuitem');
      const label = document.createElement('span');
      label.textContent = item.label;
      const shortcut = document.createElement('kbd');
      shortcut.textContent = item.shortcut || '';
      button.append(label, shortcut);
      button.addEventListener('click', async () => {
        close(true);
        try { await item.run(); } catch (error) { onError(error); }
      });
      entry.items.push({ item, button });
      popup.append(button);
    }
    trigger.addEventListener('click', () => opened === entry ? close() : open(entry));
    trigger.addEventListener('pointerenter', () => { if (opened && opened !== entry) open(entry); });
    container.append(trigger, popup);
    root.append(container);
    entries.push(entry);
  }
  root.addEventListener('keydown', (event) => {
    const entry = entries.find((item) => item.trigger === event.target || item.popup.contains(event.target));
    if (!entry) return;
    const buttons = entry.items.map((item) => item.button).filter((button) => !button.disabled);
    const index = buttons.indexOf(event.target);
    if (event.key === 'Escape') close(true);
    else if (event.key === 'Tab') { close(); return; }
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const next = entries[(entries.indexOf(entry) + (event.key === 'ArrowRight' ? 1 : -1) + entries.length) % entries.length];
      if (opened) open(next, true); else next.trigger.focus();
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      if (!opened) open(entry, true);
      else {
        const target = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
          : (index + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length;
        buttons[target]?.focus();
      }
    } else return;
    event.preventDefault();
    event.stopPropagation();
  });
  document.addEventListener('pointerdown', (event) => { if (!root.contains(event.target)) close(); });
  document.addEventListener('focusin', (event) => { if (!root.contains(event.target)) close(); });
  window.addEventListener('blur', () => close());
  return { close };
}
