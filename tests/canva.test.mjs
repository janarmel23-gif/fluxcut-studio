// v2.2 Canva-style features: frames & grids, scenes (storyboard), templates.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './helpers/dom.mjs';
installDom();
const { store } = await import('../js/core/store.js');
const { newProject, newClip, trackClips, clipEnd } = await import('../js/core/model.js');
const F = await import('../js/core/frames.js');
const SC = await import('../js/core/scenes.js');
const TP = await import('../js/core/templates.js');
const { clipRoute } = await import('../js/engine/gpu/plan.js');
const { mainTrack } = await import('../js/core/connect.js');
const { APP_VERSION } = await import('../js/core/version.js');

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);
function fresh() {
  const p = newProject('c'); store.load(p); store.ui.magnetic = false;
  p.assets.img = { id: 'img', kind: 'image', name: 'a.jpg', width: 1600, height: 1200 };
  p.assets.img2 = { id: 'img2', kind: 'image', name: 'b.jpg', width: 1200, height: 1600 };
  p.assets.vid = { id: 'vid', kind: 'video', name: 'v.mp4', duration: 3, width: 1920, height: 1080, hasAudio: true };
  return p;
}

test('version is 2.x', () => assert.match(APP_VERSION, /^2\./));

test('coverRect: the picture always covers the frame; slide stays inside the overflow', () => {
  const r = F.coverRect(16 / 9, 400, 400); near(r.h, 400); near(r.w, 400 * 16 / 9); near(r.x, 0);
  const s = F.coverRect(16 / 9, 400, 400, 1, 1, 0); near(s.x, (r.w - 400) / 2); // slid fully right: the left edge meets the frame
  const t = F.coverRect(1, 300, 200, 2, 0, -1); near(t.w, 600); near(t.h, 600); near(t.y, -(600 - 200) / 2);
  const tall = F.coverRect(0.5, 400, 300); near(tall.w, 400); near(tall.h, 800);
});

test('layoutBoxes: cells stay inside the frame with even gaps', () => {
  const W = 1920, H = 1080, b = F.layoutBoxes('grid4', W, H, 20);
  assert.equal(b.length, 4);
  for (const x of b) { assert.ok(x.x - x.w / 2 >= -W / 2 + 19 && x.x + x.w / 2 <= W / 2 - 19, 'inside horizontally'); assert.ok(x.y - x.h / 2 >= -H / 2 + 19 && x.y + x.h / 2 <= H / 2 - 19); }
  near(b[1].x - b[1].w / 2 - (b[0].x + b[0].w / 2), 20, 1); // gap between neighbours
  for (const k of Object.keys(F.LAYOUTS)) assert.ok(F.layoutBoxes(k, 1080, 1920).length >= 1, k);
});

test('insertLayout: background + one frame per cell, grouped, filled in order, rest empty', () => {
  const p = fresh();
  const ids = F.insertLayout('grid4', { at: 2, duration: 4, assetIds: ['img', 'vid'] });
  const clips = ids.map((id) => store.project.clips[id]);
  assert.equal(clips.length, 5);
  assert.equal(clips[0].type, 'solid'); assert.equal(clips[0].frame, undefined);
  const frames = clips.filter((c) => c.frame);
  assert.deepEqual(frames.map((c) => c.type), ['image', 'video', 'solid', 'solid']);
  assert.equal(frames[1].duration, 3); // a video frame is not longer than the video
  assert.equal(F.emptyFrames().length, 2);
  assert.equal(new Set(clips.map((c) => c.groupId)).size, 1);
  assert.equal(new Set(clips.map((c) => c.trackId)).size, 5); // overlapping in time → their own tracks
  assert.equal(clipRoute(frames[0]), 'cpu');
  void p;
});

test('fill and re-shape a frame; turn a plain clip into a framed one and back', () => {
  fresh();
  const [id] = F.insertLayout('full', { shape: 'circle', background: null, size: [500, 500] });
  let c = store.project.clips[id];
  assert.equal(c.frame.placeholder, true); assert.equal(c.frame.w, 500); assert.equal(c.frame.shape, 'circle');
  assert.ok(F.fillFrame(id, 'img2')); c = store.project.clips[id];
  assert.equal(c.type, 'image'); assert.equal(c.assetId, 'img2'); assert.equal(c.frame.placeholder, false); assert.equal(c.solid, undefined);
  F.setFrameShape(id, 'heart'); assert.equal(store.project.clips[id].frame.shape, 'heart');
  const plain = newClip('image', { assetId: 'img', trackId: store.project.tracks[0].id, start: 10, duration: 3 }); store.commit('add', (p) => (p.clips[plain.id] = plain));
  F.setFrameShape(plain.id, 'rounded'); assert.ok(store.project.clips[plain.id].frame);
  F.setFrameShape(plain.id, 'none'); assert.equal(store.project.clips[plain.id].frame, undefined);
  store.undo(); assert.ok(store.project.clips[plain.id].frame);
});

function storyline() {
  const p = fresh(); const V1 = mainTrack(p), T = p.tracks.find((t) => t.kind !== 'audio' && t.id !== V1.id), A = p.tracks.find((t) => t.kind === 'audio');
  const add = (o) => { const c = newClip(o.type || 'image', { assetId: 'img', trackId: o.track.id, start: o.start, duration: o.dur, name: o.name }); p.clips[c.id] = c; return c; };
  const s1 = add({ track: V1, start: 0, dur: 3, name: 's1' }), s2 = add({ track: V1, start: 3, dur: 2, name: 's2' }), s3 = add({ track: V1, start: 5, dur: 4, name: 's3' });
  const title2 = add({ type: 'text', track: T, start: 3.2, dur: 1.5, name: 'title2' });
  const music = add({ type: 'audio', track: A, start: 0, dur: 9, name: 'music' });
  return { p, s1, s2, s3, title2, music };
}

test('scenes: one per main-track clip; overlays inside belong, long music does not', () => {
  const { s2, title2 } = storyline();
  const list = SC.scenesOf(store.project);
  assert.equal(list.length, 3);
  assert.deepEqual(list[1].members.map((c) => c.id), [title2.id]);
  assert.equal(list[0].members.length, 0);
  assert.equal(list[1].id, s2.id);
});

test('move a scene: it takes its overlays along, the others close up, music stays', () => {
  const { s1, s2, s3, title2, music } = storyline();
  assert.ok(SC.moveScene(1, 2)); const c = store.project.clips;
  near(c[s1.id].start, 0); near(c[s3.id].start, 3); near(c[s2.id].start, 7); near(c[title2.id].start, 7.2); near(c[music.id].start, 0);
  store.undo(); near(store.project.clips[s2.id].start, 3);
});

test('duplicate and delete a scene ripple the clips after it', () => {
  const { s2, s3, music } = storyline();
  const id = SC.duplicateScene(1); const c = store.project.clips;
  near(c[id].start, 5); near(c[s3.id].start, 7); near(c[music.id].start, 0);
  assert.equal(SC.scenesOf(store.project).length, 4); assert.equal(SC.scenesOf(store.project)[2].members.length, 1);
  SC.deleteScene(1); assert.equal(store.project.clips[s2.id], undefined); near(store.project.clips[id].start, 3);
  const nid = SC.addScene(); near(store.project.clips[nid].start, clipEnd(SC.scenesOf(store.project).at(-2).main));
});

test('templates: set the frame size on an empty project, add scenes, fill frames in order', () => {
  fresh();
  const r = TP.applyTemplate('story', { assetIds: ['img', 'img2'] });
  const p = store.project;
  assert.equal(p.settings.aspect, '9:16'); assert.equal(p.settings.width, 1080);
  assert.equal(r.scenes, 3); assert.equal(r.frames, 4); assert.equal(r.empty, 2);
  const mains = trackClips(p, mainTrack(p).id); assert.equal(mains.length, 3);
  near(mains[1].start, 3); assert.equal(mains[1].transitionIn?.type, 'dissolve');
  assert.ok(Object.values(p.clips).some((c) => c.type === 'text' && c.text.content === 'NEW DROP'));
  for (const T of TP.TEMPLATES) for (const S of T.scenes) { const { boxes } = TP.sceneBoxes(S, 1920, 1080); if (S.layout) assert.ok(boxes.length >= 1, T.key); }
  store.undo(); assert.equal(Object.keys(store.project.clips).length, 0);
});

test('a second template is added after the end of the timeline', () => {
  fresh(); TP.applyTemplate('beforeafter'); const end1 = Math.max(...Object.values(store.project.clips).map(clipEnd));
  TP.applyTemplate('birthday');
  const mains = trackClips(store.project, mainTrack(store.project).id); near(mains[1].start, end1);
  assert.equal(store.project.settings.aspect, '16:9');
});
