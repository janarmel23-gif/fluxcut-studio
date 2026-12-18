// Central store: project (undoable) + ui state (not undoable) + patch-based history.
// A shadow copy of the project (as of the last history entry) lets every commit record only what
// changed: forward/reverse patches instead of a full snapshot per step (see history.js).
import { Emitter } from './util.js';
import { newProject } from './model.js';
import { diff, applyPatch, clone, patchBytes } from './history.js';

const MAX_HISTORY = 500;

class Store extends Emitter {
  constructor() {
    super();
    this.project = newProject();
    this._shadow = clone(this.project);
    this.undoStack = []; // [{label, fwd, rev, at}]
    this.redoStack = [];
    this._gesture = null;
    /** @type {AbortSignal|null} set by the AI Agent while it runs a step */
    this.stopSignal = null;
    /** @type {{before:(p:any)=>any, after:(p:any, b:any)=>void}[]} */ this._hooks = [];
    this.ui = {
      time: 0, playing: false, tool: 'select', snapping: true, magnetic: false, linkedSelection: true,
      selection: new Set(), selectedKey: null, selectedTrack: null, selectedMarker: null,
      pxPerSec: 60, scrollX: 0, previewScale: 0.5, viewerZoom: 0, safeZones: false, workspace: 'edit',
      graphProp: null, showEnvelopes: true, loop: false, dirty: false,
    };
  }

  /** Replace the whole project (open/new). Clears history. */
  load(project) {
    this.project = project; this._shadow = clone(project);
    this.undoStack = []; this.redoStack = [];
    this.ui.selection.clear(); this.ui.time = 0; this.ui.graphProp = null;
    this.emit('project', { reset: true }); this.emit('history'); this.emit('selection'); this.emit('time');
  }

  /** Changes made outside commit() (e.g. media metadata filled in after loading) join the baseline
   *  silently, so undo never reverts them. */
  _absorb() { const { fwd } = diff(this._shadow, this.project); if (fwd.length) applyPatch(this._shadow, fwd); }
  /** Put the project back to the shadow copy in place (failed commit, cancelled drag). */
  _revert() { const { rev } = diff(this._shadow, this.project); if (rev.length) applyPatch(this.project, rev); return rev.length > 0; }
  _record(label) {
    const { fwd, rev } = diff(this._shadow, this.project);
    applyPatch(this._shadow, fwd);
    this.undoStack.push({ label, fwd, rev, at: Date.now() });
    if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift();
    this.redoStack = [];
  }

  /** Rules that run around every edit (e.g. connected clips follow their main clip). */
  addCommitHook(hk) { this._hooks.push(hk); }
  _apply(fn) {
    const pre = this._hooks.map((hk) => hk.before(this.project));
    fn(this.project);
    this._hooks.forEach((hk, i) => hk.after(this.project, pre[i]));
  }

  /** Undoable mutation. fn(project) mutates in place. */
  commit(label, fn) {
    // v2.8: the AI Agent's Stop — once its signal is aborted, the step's next edit stops it (nothing half-applied)
    if (this.stopSignal?.aborted) throw Object.assign(new Error('Stopped. What is done stays on the timeline.'), { stopped: true });
    if (this._gesture) { this._apply(fn); this._gesture.changed = true; this._changed(); return; }
    this._absorb();
    try { this._apply(fn); } catch (e) { this._revert(); console.error(e); throw e; }
    this._record(label);
    this._changed();
    this.emit('history');
  }

  /** Coalesce many mutations (e.g. a drag) into one history entry. */
  beginGesture(label) {
    if (this._gesture) return;
    this._absorb();
    this._gesture = { label, changed: false };
  }
  endGesture() {
    const g = this._gesture; this._gesture = null;
    if (!g || !g.changed) return;
    this._record(g.label);
    this.emit('history'); this.emit('project', { final: true });
  }
  cancelGesture() {
    const g = this._gesture; this._gesture = null;
    if (g && g.changed && this._revert()) this._changed();
  }
  get inGesture() { return !!this._gesture; }

  undo() {
    if (this._gesture) this.endGesture();
    const e = this.undoStack.pop(); if (!e) return;
    this._absorb();
    applyPatch(this.project, e.rev); applyPatch(this._shadow, e.rev);
    this.redoStack.push(e); this._afterRestore();
  }
  redo() {
    const e = this.redoStack.pop(); if (!e) return;
    this._absorb();
    applyPatch(this.project, e.fwd); applyPatch(this._shadow, e.fwd);
    this.undoStack.push(e); this._afterRestore();
  }
  jumpTo(index) { // index into undoStack: restore state *before* entry index
    while (this.undoStack.length > index) this.undo();
  }
  /** Approximate memory used by the history (bytes). */
  historyBytes() { let n = 0; for (const e of [...this.undoStack, ...this.redoStack]) n += (e.bytes ??= patchBytes(e.fwd) + patchBytes(e.rev)); return n; }
  _afterRestore() {
    for (const id of [...this.ui.selection]) if (!this.project.clips[id]) this.ui.selection.delete(id);
    this._changed(); this.emit('history'); this.emit('selection');
  }
  _changed() {
    this.project.updatedAt = this._shadow.updatedAt = Date.now(); this.ui.dirty = true;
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
if (typeof window !== 'undefined') window.__store = store; // handy for debugging in devtools
