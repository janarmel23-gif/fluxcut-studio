// Speed ramps, split, trim and ripple behaviour of the editing core.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './helpers/dom.mjs';
installDom();
const { store } = await import('../js/core/store.js');
const { newProject, newClip, srcTime, srcSpan, trackClips, clipEnd, maxDuration } = await import('../js/core/model.js');
const { P, addKey } = await import('../js/core/keyframes.js');
const ops = await import('../js/core/ops.js');

const near = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);
function setup() {
  const p = newProject('edit'); store.load(p); store.ui.magnetic = false;
  const asset = { id: 'a_vid', kind: 'video', name: 'v.mp4', duration: 60, width: 1920, height: 1080, hasAudio: true };
  p.assets[asset.id] = asset;
  const V1 = p.tracks.find((t) => t.name === 'V1');
  return { p, asset, V1 };
}
const addVid = (p, V1, start, duration, inPt = 0) => { const c = newClip('video', { assetId: 'a_vid', trackId: V1.id, start, duration, in: inPt }); p.clips[c.id] = c; return c; };

test('constant speed maps local → source linearly, reverse runs backwards', () => {
  const { p, V1 } = setup(); const c = addVid(p, V1, 0, 10, 5);
  c.props.speed = P(2); near(srcTime(c, 3), 11); near(srcSpan(c), 20);
  c.reverse = true; near(srcTime(c, 0), 5 + 20); near(srcTime(c, 10), 5);
});

test('keyframed speed ramp integrates speed over time', () => {
  const { p, V1 } = setup(); const c = addVid(p, V1, 0, 4, 0);
  c.props.speed = P(1); addKey(c.props.speed, 0, 1, 'linear'); addKey(c.props.speed, 4, 3, 'linear');
  // speed(t) = 1 + t/2 → ∫0..T = T + T²/4
  for (const T of [1, 2, 3, 4]) near(srcTime(c, T), T + (T * T) / 4, 0.01);
  near(srcSpan(c), 8, 0.01);
  near(maxDuration(c, p.assets.a_vid), (60 - 0) / 2, 0.05); // average speed 2 over the ramp
});

test('split at playhead keeps source continuity and timing', () => {
  const { p, V1 } = setup(); const c = addVid(p, V1, 2, 10, 4); c.props.speed = P(1.5);
  const r = ops.splitClipAt(p, c, 6);
  near(c.duration, 4); near(r.start, 6); near(r.duration, 6);
  near(r.in, srcTime({ ...c, duration: 10 }, 4)); // right half starts where the left half ends in the source
  near(r.in, 4 + 4 * 1.5);
  assert.equal(r.transitionIn, null);
  assert.equal(ops.splitClipAt(p, c, 2.0005), null, 'no zero-length split at the edges');
});

test('overwrite trims and splits clips underneath', () => {
  const { p, V1 } = setup(); const base = addVid(p, V1, 0, 10, 0);
  const top = addVid(p, V1, 3, 2, 20); ops.resolveOverlap(p, top);
  const cs = trackClips(p, V1.id);
  assert.equal(cs.length, 3);
  near(cs[0].duration, 3); near(cs[1].start, 3); near(cs[2].start, 5); near(cs[2].in, 5); near(clipEnd(cs[2]), 10);
  assert.equal(cs[0].id, base.id);
});

test('ripple delete closes the gap; plain delete leaves it', () => {
  const { p, V1 } = setup(); const a = addVid(p, V1, 0, 2), b = addVid(p, V1, 2, 3), c = addVid(p, V1, 5, 1);
  store.select([b.id]); ops.deleteSelected(true);
  near(store.project.clips[c.id].start, 2); assert.equal(store.project.clips[b.id], undefined);
  store.undo(); near(store.project.clips[c.id].start, 5); assert.ok(store.project.clips[b.id]);
  store.select([b.id]); ops.deleteSelected(false); near(store.project.clips[c.id].start, 5);
  void a;
});

test('ripple delete gap pulls later clips left on that track only', () => {
  const { p, V1 } = setup(); const V2 = p.tracks.find((t) => t.name === 'V2');
  addVid(p, V1, 0, 2); const b = addVid(p, V1, 5, 2); const o = newClip('solid', { trackId: V2.id, start: 6, duration: 1 }); p.clips[o.id] = o;
  ops.rippleDeleteGap(V1.id, 3);
  near(store.project.clips[b.id].start, 2); near(store.project.clips[o.id].start, 6);
});

test('trim head via overlap keeps keyframes anchored to content', () => {
  const { p, V1 } = setup(); const c = addVid(p, V1, 0, 10, 0); addKey(c.props.opacity, 6, 50);
  const top = addVid(p, V1, 0, 4, 30); ops.resolveOverlap(p, top);
  const rest = trackClips(p, V1.id).find((x) => x.id === c.id);
  near(rest.start, 4); near(rest.in, 4); near(rest.props.opacity.k[0].t, 2); // was at local 6 → now local 2
});
