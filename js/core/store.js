// Central store: project (undoable) + ui state (not undoable) + snapshot history.
import { Emitter } from './util.js';
import { newProject } from './model.js';

const MAX_HISTORY = 200;

class Store extends Emitter {
  constructor() {
    super();
    this.project = newProject();
    this.undoStack = []; // [{label, snap}]
    this.redoStack = [];
    this._gesture = null;
    this.ui = {
      time: 0, playing: false, tool: 'select', snapping: true, magnetic: false, linkedSelection: true,
      selection: new Set(), selectedKey: null, selectedTrack: null, selectedMarker: null,
      pxPerSec: 60, scrollX: 0, previewScale: 0.5, viewerZoom: 0, safeZones: false, workspace: 'edit',
      graphProp: null, showEnvelopes: true, loop: false, dirty: false,
    };
  }

  /** Replace the whole project (open/new). Clears history. */
  load(project) {
    this.project = project;
    this.undoStack = []; this.redoStack = [];
    this.ui.selection.clear(); this.ui.time = 0; this.ui.graphProp = null;
    this.emit('project', { reset: true }); this.emit('history'); this.emit('selection'); this.emit('time');
  }

  /** Undoable mutation. fn(project) mutates in place. */
  commit(label, fn) {
    if (this._gesture) { fn(this.project); this._gesture.changed = true; this._changed(); return; }
    const snap = JSON.stringify(this.project);
    try { fn(this.project); } catch (e) { this.project = JSON.parse(snap); console.error(e); throw e; }
    this.undoStack.push({ label, snap });
    if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift();
    this.redoStack = [];
    this._changed();
    this.emit('history');
  }

  /** Coalesce many mutations (e.g. a drag) into one history entry. */
  beginGesture(label) {
    if (this._gesture) return;
    this._gesture = { label, snap: JSON.stringify(this.project), changed: false };
  }
  endGesture() {
    const g = this._gesture; this._gesture = null;
    if (!g || !g.changed) return;
    this.undoStack.push({ label: g.label, snap: g.snap });
    if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift();
    this.redoStack = [];
    this.emit('history'); this.emit('project', { final: true });
  }
  cancelGesture() {
    const g = this._gesture; this._gesture = null;
    if (g && g.changed) { this.project = JSON.parse(g.snap); this._changed(); }
  }
  get inGesture() { return !!this._gesture; }

  undo() {
    if (this._gesture) this.endGesture();
    const e = this.undoStack.pop(); if (!e) return;
    this.redoStack.push({ label: e.label, snap: JSON.stringify(this.project) });
    this.project = JSON.parse(e.snap); this._afterRestore();
  }
  redo() {
    const e = this.redoStack.pop(); if (!e) return;
    this.undoStack.push({ label: e.label, snap: JSON.stringify(this.project) });
    this.project = JSON.parse(e.snap); this._afterRestore();
  }
  jumpTo(index) { // index into undoStack: restore state *before* entry index
    while (this.undoStack.length > index) this.undo();
  }
  _afterRestore() {
    for (const id of [...this.ui.selection]) if (!this.project.clips[id]) this.ui.selection.delete(id);
    this._changed(); this.emit('history'); this.emit('selection');
  }
  _changed() {
    this.project.updatedAt = Date.now(); this.ui.dirty = true;
    this.emit('project', {});
  }

  // ── ui helpers ──
  setTime(t, src) {
    const fps = this.project.settings.fps;
    this.ui.time = Math.max(0, t);
    if (!this.ui.playing) this.ui.time = Math.round(this.ui.time * fps) / fps;
    this.emit('time', src);
  }
  select(ids, additive = false) {
    if (!additive) this.ui.selection.clear();
    for (const id of ids) this.ui.selection.add(id);
    if (this.ui.linkedSelection) {
      for (const id of [...this.ui.selection]) {
        const c = this.project.clips[id]; if (!c) continue;
        for (const o of Object.values(this.project.clips)) {
          if ((c.linkId && o.linkId === c.linkId) || (c.groupId && o.groupId === c.groupId)) this.ui.selection.add(o.id);
        }
      }
    }
    this.ui.selectedKey = null;
    this.emit('selection');
  }
  toggleSelect(id) {
    if (this.ui.selection.has(id)) { this.ui.selection.delete(id); this.emit('selection'); } else this.select([id], true);
  }
  clearSelection() { this.ui.selection.clear(); this.ui.selectedKey = null; this.emit('selection'); }
  get selectedClips() { return [...this.ui.selection].map((id) => this.project.clips[id]).filter(Boolean); }
  get primaryClip() { const s = this.selectedClips; return s.find((c) => c.type !== 'audio') || s[0] || null; }
  setUI(patch) { Object.assign(this.ui, patch); this.emit('ui', patch); }
}

export const store = new Store();
window.__store = store; // handy for debugging in devtools
