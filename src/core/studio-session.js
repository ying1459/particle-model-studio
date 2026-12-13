// Project identity follows the serialized contents, not the active tab.
// A full scene can contain a standalone composition as a sub-document.
export function documentScope(document) {
  if (document?.modeling?.standalone === true && !document.operatorGraph && !document.liveComposite) return 'modeling';
  return document?.liveComposite?.standalone === true && !document?.operatorGraph &&
    !document?.scene?.particleSource && !document?.scene?.model && !document?.scene?.sceneModels?.models?.length
    ? 'gesture' : 'scene';
}

// Revisions are restored by undo, not incremented by camera playback or by
// selection. Saving a snapshot must never mark later edits as saved.
export class StudioSession {
  constructor() {
    this.serial = 0;
    this.reset();
  }
  reset(scope = 'scene', name = '', linked = false) {
    this.generation = ++this.serial;
    this.current = { scene: 0, graph: 0, composite: 0, modeling: 0 };
    this.saved = { scene: { ...this.current }, gesture: { ...this.current }, modeling: { ...this.current } };
    this.names = { scene: '', gesture: '', modeling: '', [scope]: name };
    this.linked = linked ? scope : null;
  }
  revision(domain) { return this.current[domain]; }
  edit(domain, revision = ++this.serial) {
    this.current[domain] = revision;
    return revision;
  }
  newComposition(name = '') {
    this.names.gesture = name;
    this.generation = ++this.serial;
    this.linked = null;
    this.edit('composite');
  }
  resetScene(scope, name, linked) {
    const model = { current:this.current.modeling, saved:this.saved.modeling.modeling, name:this.names.modeling };
    this.reset(scope, name, linked);
    this.current.modeling = model.current;
    this.saved.modeling.modeling = model.saved;
    this.names.modeling = model.name;
  }
  openModel(name, linked) {
    this.generation = ++this.serial;
    this.names.modeling = name;
    this.linked = linked ? 'modeling' : null;
    this.saved.modeling.modeling = this.edit('modeling');
  }
  dirty(scope) {
    const keys = scope === 'modeling' ? ['modeling'] : scope === 'gesture' ? ['composite'] : ['scene', 'graph', 'composite'];
    return keys.some(key => this.saved[scope][key] !== this.current[key]);
  }
  ticket(scope, saveAs = false) {
    return { scope, generation: this.generation, stamp: { ...this.current }, saveAs: saveAs || this.linked !== scope };
  }
  savedTicket(ticket, name) {
    if (ticket.generation !== this.generation) return false;
    this.linked = ticket.scope;
    this.names[ticket.scope] = name;
    this.saved[ticket.scope] = ticket.stamp;
    return true;
  }
  backup() {
    return structuredClone({ current: this.current, saved: this.saved, names: this.names });
  }
  restore(backup) {
    // Electron's last save target may have changed while the backup was parked.
    const model = { current:this.current.modeling, saved:this.saved.modeling.modeling, name:this.names.modeling };
    this.reset();
    Object.assign(this, structuredClone(backup));
    this.current.modeling = model.current;
    this.saved.modeling.modeling = model.saved;
    this.names.modeling = model.name;
  }
}
