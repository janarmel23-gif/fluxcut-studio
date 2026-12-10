// Magnetic timeline: connected clips follow the main-storyline clip they sit on.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './helpers/dom.mjs';
installDom();
const { store } = await import('../js/core/store.js');
const { newProject, newClip } = await import('../js/core/model.js');
const ops = await import('../js/core/ops.js');
const C = await import('../js/core/connect.js');

let P1, P2, V2, V1, A1;
function setup(magnetic = true) {
  const p = newProject();
  V2 = p.tracks.find((t) => t.name === 'V2').id; V1 = p.tracks.find((t) => t.name === 'V1').id; A1 = p.tracks.find((t) => t.name === 'A1').id;
  const a = newClip('video', { trackId: V1, start: 0, duration: 5 }), b = newClip('video', { trackId: V1, start: 5, duration: 5 });
  p.clips[a.id] = a; p.clips[b.id] = b; P1 = a.id; P2 = b.id;
  store.load(p); store.ui.magnetic = magnetic; store.ui.snapping = false;
}
const clip = (id) => store.project.clips[id];
function addOn(track, start, duration = 2, type = 'video') {
  const c = newClip(type, { trackId: track, start, duration }); store.commit('Add', (p) => { p.clips[c.id] = c; }); return c.id;
}
beforeEach(() => setup(true));

test('the bottom video track is the main storyline', () => {
  assert.equal(C.mainTrack(store.project).id, V1);
  assert.equal(C.primaryAt(store.project, 6).id, P2);
});
test('in Magnetic mode a clip placed on another track connects to the clip under it', () => {
  const b = addOn(V2, 6), m = addOn(A1, 1, 3, 'audio');
  assert.equal(clip(b).connectedTo, P2); assert.equal(clip(b).connOffset, 1);
  assert.equal(clip(m).connectedTo, P1);
});
test('moving the main clip carries its connected clips; undo puts them back', () => {
  const b = addOn(V2, 6);
  store.commit('Move', (p) => { p.clips[P2].start = 12; });
  assert.equal(clip(b).start, 13);
  store.undo(); assert.equal(clip(P2).start, 5); assert.equal(clip(b).start, 6);
});
test('ripple delete closes the gap and connected clips ride along', () => {
  const b = addOn(V2, 6);
  store.select([P1]); ops.deleteSelected(true);
  assert.equal(clip(P2).start, 0); assert.equal(clip(b).start, 1); assert.equal(clip(b).trackId, V2);
});
test('a live drag (one gesture) follows on every step', () => {
  const b = addOn(V2, 7);
  store.beginGesture('Move clips');
  for (const s of [6, 8, 9.5]) store.commit('Move clips', (p) => { p.clips[P2].start = s; });
  store.endGesture();
  assert.equal(clip(b).start, 11.5);
  store.undo(); assert.equal(clip(b).start, 7);
});
test('split: the connection moves to the half the clip sits on', () => {
  const b = addOn(V2, 8.5);
  store.setTime(7); store.select([P2]); ops.splitAt(7);
  const right = Object.values(store.project.clips).find((c) => c.trackId === V1 && c.start === 7);
  assert.ok(right); assert.equal(clip(b).connectedTo, right.id); assert.equal(clip(b).start, 8.5);
});
test('head trim keeps connected clips on the same source frame', () => {
  const b = addOn(V2, 8);
  store.commit('Trim', (p) => { const c = p.clips[P2]; c.start += 1; c.in += 1; c.duration -= 1; });
  assert.equal(clip(b).start, 8);
});
test('moving the connected clip itself reconnects it to the clip under its new start', () => {
  const b = addOn(V2, 6);
  store.commit('Move', (p) => { p.clips[b].start = 2; });
  assert.equal(clip(b).connectedTo, P1); assert.equal(clip(b).connOffset, 2);
});
test('deleting the main clip lifts its connected clips off (they stay put)', () => {
  const b = addOn(V2, 6);
  store.select([P2]); ops.deleteSelected(false);
  assert.equal(clip(b).connectedTo, null); assert.equal(clip(b).start, 6);
});
test('Standard mode never moves anything, and places clips unconnected', () => {
  const b = addOn(V2, 6); // connected while magnetic
  store.ui.magnetic = false;
  const free = addOn(V2, 1);
  store.commit('Move', (p) => { p.clips[P2].start = 12; });
  assert.equal(clip(b).start, 6); assert.equal(clip(free).connectedTo ?? null, null);
});
test('Connect / Disconnect from the clip menu', () => {
  setup(false); const b = addOn(V2, 6);
  store.select([b]); assert.equal(C.connectSelected(true), 1); assert.equal(clip(b).connectedTo, P2);
  assert.equal(C.connectSelected(false), 1); assert.equal(clip(b).connectedTo, null);
});
test('old projects are untouched by edits in Standard mode', () => {
  setup(false); const b = addOn(V2, 6);
  store.commit('Rename', (p) => { p.clips[P1].name = 'x'; });
  assert.equal('connectedTo' in clip(b) ? clip(b).connectedTo : null, null);
});
