import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './helpers/dom.mjs';
installDom();
const { diff, applyPatch, clone } = await import('../js/core/history.js');
const { store } = await import('../js/core/store.js');
const { newProject, newClip } = await import('../js/core/model.js');

test('diff/applyPatch round-trips nested edits, adds, deletes and array resizes', () => {
  const a = { n: 1, s: 'x', o: { k: [1, 2, 3], deep: { z: true } }, gone: 5, arr: [{ id: 1 }, { id: 2 }] };
  const b = clone(a); b.n = 2; b.o.k.push(4); b.o.deep.z = false; delete b.gone; b.added = { q: [1] }; b.arr[1].id = 9;
  const { fwd, rev } = diff(a, b);
  const a2 = applyPatch(clone(a), fwd); assert.deepEqual(a2, b);
  const b2 = applyPatch(clone(b), rev); assert.deepEqual(b2, a);
  assert.ok(fwd.length <= 6, 'only changed paths are recorded');
});

test('NaN and identical values produce no ops; patches are copied, not aliased', () => {
  const a = { x: NaN, y: [1, 2], z: { w: 1 } };
  assert.equal(diff(a, clone(a)).fwd.length, 0);
  const b = { ...clone(a), z: { w: 2 } }; const { fwd } = diff(a, b);
  const t1 = applyPatch(clone(a), fwd); t1.z.w = 99;
  const t2 = applyPatch(clone(a), fwd); assert.equal(t2.z.w, 2, 'applying a patch twice gives fresh copies');
});

test('store commit / undo / redo with patches', () => {
  const p = newProject('t'); store.load(p);
  const tr = p.tracks.find((t) => t.kind === 'video');
  let id;
  store.commit('Add clip', (pp) => { const c = newClip('solid', { trackId: tr.id, start: 1, duration: 2 }); pp.clips[c.id] = c; id = c.id; });
  store.commit('Move', (pp) => { pp.clips[id].start = 3; });
  assert.equal(store.project.clips[id].start, 3);
  store.undo(); assert.equal(store.project.clips[id].start, 1);
  store.undo(); assert.equal(store.project.clips[id], undefined);
  store.redo(); store.redo(); assert.equal(store.project.clips[id].start, 3);
  assert.equal(store.project, p, 'undo/redo patch the project in place');
  const e = store.undoStack.at(-1); assert.ok(!('snap' in e) && e.fwd.length === 1, 'entries hold small patches');
});

test('changes made outside commit() are never undone', () => {
  const p = newProject('t2'); store.load(p);
  p.assets.a1 = { id: 'a1', kind: 'video', name: 'x.mp4' };
  store.commit('Rename', (pp) => { pp.name = 'renamed'; });
  p.assets.a1.duration = 12.5; // e.g. metadata filled in after load
  store.undo();
  assert.equal(store.project.name, 't2');
  assert.equal(store.project.assets.a1.duration, 12.5);
});

test('failed commits roll back; gestures coalesce and cancel', () => {
  const p = newProject('t3'); store.load(p);
  assert.throws(() => store.commit('Bad', (pp) => { pp.name = 'half'; throw new Error('boom'); }));
  assert.equal(store.project.name, 't3'); assert.equal(store.undoStack.length, 0);
  store.beginGesture('Drag'); for (let i = 1; i <= 5; i++) store.commit('step', (pp) => { pp.settings.fps = 30 + i; }); store.endGesture();
  assert.equal(store.undoStack.length, 1); assert.equal(store.project.settings.fps, 35);
  store.undo(); assert.equal(store.project.settings.fps, 30);
  store.beginGesture('Drag 2'); store.commit('x', (pp) => { pp.settings.fps = 60; }); store.cancelGesture();
  assert.equal(store.project.settings.fps, 30); assert.equal(store.undoStack.length, 0);
});
