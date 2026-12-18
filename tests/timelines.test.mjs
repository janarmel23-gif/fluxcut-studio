// Several timelines per project: switching, undo, nesting, export views, old projects.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './helpers/dom.mjs';
installDom();
const { store } = await import('../js/core/store.js');
const { newProject, newClip } = await import('../js/core/model.js');
const TL = await import('../js/core/timelines.js');
const { openCompound, closeCompound, rootProject } = await import('../js/core/compound.js');

let v1, clipA;
beforeEach(() => {
  const p = newProject(); v1 = p.tracks.find((t) => t.name === 'V1').id;
  const a = newClip('video', { trackId: v1, start: 0, duration: 4 }); p.clips[a.id] = a; clipA = a.id;
  store.load(p); store.ui.magnetic = false;
});
const S = () => store.project;

test('old projects read as one timeline called Main', () => {
  assert.deepEqual(TL.timelines().map((t) => t.name), ['Main']);
  assert.equal(TL.activeTimeline(), 'tl_main');
});
test('a new timeline opens empty with its own frame size; switching back keeps both edits', () => {
  const id = TL.newTimeline({ name: 'Vertical', aspect: '9:16' });
  assert.equal(TL.activeTimeline(), id); assert.equal(Object.keys(S().clips).length, 0);
  assert.deepEqual([S().settings.width, S().settings.height, S().settings.aspect], [1080, 1920, '9:16']);
  const v = S().tracks.find((t) => t.name === 'V1').id; const c = newClip('video', { trackId: v, start: 1, duration: 2 });
  store.commit('Add', (p) => { p.clips[c.id] = c; });
  TL.openTimeline('tl_main');
  assert.ok(S().clips[clipA]); assert.ok(!S().clips[c.id]); assert.equal(S().settings.width, 1920);
  TL.openTimeline(id);
  assert.ok(S().clips[c.id]); assert.equal(S().settings.aspect, '9:16');
  assert.deepEqual(TL.timelines().map((t) => t.name), ['Main', 'Vertical']);
});
test('undo across a switch restores the previous timeline', () => {
  TL.newTimeline({ name: 'B' });
  store.undo();
  assert.equal(TL.activeTimeline(), 'tl_main'); assert.ok(S().clips[clipA]);
});
test('nesting a timeline puts one clip in the open timeline that renders its content', () => {
  const id = TL.newTimeline({ name: 'Intro' });
  const v = S().tracks.find((t) => t.name === 'V1').id; const c = newClip('image', { trackId: v, start: 0, duration: 3 });
  store.commit('Add', (p) => { p.clips[c.id] = c; });
  TL.openTimeline('tl_main');
  const cid = TL.nestTimeline(id, 4);
  const n = S().clips[cid]; assert.equal(n.type, 'compound'); assert.equal(n.compoundId, id); assert.equal(n.duration, 3);
  assert.ok(S().compounds[id].clips[c.id], 'content reachable for the renderer');
  assert.deepEqual(TL.usedIn(id), ['Main']);
  assert.throws(() => TL.deleteTimeline(id), /nested/);
  // the nested timeline can't take Main back in (loop)
  TL.openTimeline(id); assert.throws(() => TL.nestTimeline('tl_main'), /inside itself/);
  // editing it in place (double-click) and coming back works too
  TL.openTimeline('tl_main'); assert.ok(openCompound(cid)); assert.ok(S().clips[c.id]); closeCompound(1);
  assert.ok(S().compounds[id].clips[c.id]);
});
test('timelineProject gives any timeline for export, with its own size', () => {
  const id = TL.newTimeline({ name: 'Square', aspect: '1:1' });
  TL.openTimeline('tl_main');
  const view = TL.timelineProject(S(), id);
  assert.equal(view.settings.width, 1080); assert.equal(view.settings.height, 1080); assert.equal(Object.keys(view.clips).length, 0);
  assert.ok(TL.timelineProject(S(), 'tl_main').clips[clipA]);
  assert.ok(S().settings.width === 1920, 'the open timeline is untouched');
});
test('duplicate makes independent copies with new ids; rename and delete', () => {
  const nid = TL.duplicateTimeline('tl_main');
  const copy = S().compounds[nid];
  assert.equal(Object.keys(copy.clips).length, 1); assert.ok(!copy.clips[clipA]);
  const cc = Object.values(copy.clips)[0]; assert.ok(copy.tracks.some((t) => t.id === cc.trackId));
  TL.renameTimeline(nid, 'Alt cut'); assert.equal(TL.timelineName(nid), 'Alt cut');
  assert.throws(() => TL.deleteTimeline('tl_main'), /another timeline/);
  TL.deleteTimeline(nid); assert.equal(TL.timelines().length, 1);
});
test('switching from inside a compound clip closes it first', () => {
  const id = TL.newTimeline({ name: 'X' }); TL.openTimeline('tl_main');
  const cid = TL.nestTimeline(id, 5); openCompound(cid);
  TL.openTimeline(id);
  assert.equal(TL.activeTimeline(), id); assert.ok(!S().nav?.length);
  assert.ok(rootProject(S()).compounds.tl_main.clips[clipA]);
});
test('projects with timelines survive save / load (JSON)', () => {
  const id = TL.newTimeline({ name: 'V', aspect: '9:16' });
  const back = JSON.parse(JSON.stringify(S())); store.load(back);
  assert.equal(TL.activeTimeline(), id); TL.openTimeline('tl_main'); assert.ok(S().clips[clipA]);
});
test('duplicating a timeline that is not open keeps its own shape (not the open one\'s)', () => {
  const vert = TL.newTimeline({ name: 'Vertical', aspect: '9:16' }); // now open, 9:16
  const nid = TL.duplicateTimeline('tl_main'); // Main is 16:9 and not open
  const copy = S().compounds[nid];
  assert.equal(copy.aspect, '16:9'); assert.equal(copy.width, 1920); assert.equal(copy.height, 1080);
  void vert;
});
