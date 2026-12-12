// v2.0: real 3D layers (projection, mesh mapping, GPU routing) and the quick edits
// (ripple trim to playhead, select forward, punch-in, transition to every cut, volume / fades).
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './helpers/dom.mjs';
installDom();
const { store } = await import('../js/core/store.js');
const { newProject, newClip, trackClips } = await import('../js/core/model.js');
const { P, addKey } = await import('../js/core/keyframes.js');
const ops = await import('../js/core/ops.js');
const { mapper3D, triAffine, has3D, cameraDistance } = await import('../js/core/space3d.js');
const { clipRoute } = await import('../js/engine/gpu/plan.js');
const { APP_VERSION } = await import('../js/core/version.js');

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);
const geo = (o = {}) => ({ x: 0, y: 0, z: 0, rot: 0, rx: 0, ry: 0, sx: 1, sy: 1, ax: 0, ay: 0, ...o });

test('version is 2.x', () => assert.match(APP_VERSION, /^2\./));

test('3D mapper equals the 2D transform when flat', () => {
  const g = geo({ x: 40, y: -20, rot: 30, sx: 1.5, sy: 1.5, ax: 10, ay: 5 });
  const m = mapper3D(g, 1920, 1080);
  const r = (30 * Math.PI) / 180, u = 100, v = 50, X = (u - 10) * 1.5, Y = (v - 5) * 1.5;
  const [x, y, k] = m(u, v);
  near(k, 1); near(x, X * Math.cos(r) - Y * Math.sin(r) + 40); near(y, X * Math.sin(r) + Y * Math.cos(r) - 20);
});

test('turning around Y foreshortens: the far edge gets smaller, the near edge bigger', () => {
  const m = mapper3D(geo({ ry: 40 }), 1920, 1080);
  const [, yR, kR] = m(500, 300), [, yL, kL] = m(-500, 300);
  assert.ok(kR < 1 && kL > 1, `right side recedes (${kR}), left comes closer (${kL})`);
  assert.ok(Math.abs(yR) < Math.abs(yL));
});

test('depth: positive z moves away (smaller), at the camera distance it halves', () => {
  const D = cameraDistance(1920, 1080);
  const [x] = mapper3D(geo({ z: D }), 1920, 1080)(200, 0);
  near(x, 100, 1e-9);
});

test('triAffine maps the three source corners exactly', () => {
  const m = triAffine(0, 0, 10, 0, 0, 10, 5, 5, 25, 8, 3, 30);
  const ap = (s, t) => [m[0] * s + m[2] * t + m[4], m[1] * s + m[3] * t + m[5]];
  assert.deepEqual(ap(0, 0).map(Math.round), [5, 5]); assert.deepEqual(ap(10, 0).map(Math.round), [25, 8]); assert.deepEqual(ap(0, 10).map(Math.round), [3, 30]);
});

test('has3D: props or a 3D animation; 3D clips take the Canvas path on WebGPU', () => {
  const c = newClip('image', { duration: 5 });
  assert.equal(has3D(c), false); assert.equal(clipRoute(c), 'gpu');
  c.props.rotY = P(20); assert.equal(has3D(c), true); assert.equal(clipRoute(c), 'cpu');
  const d = newClip('image', { duration: 5 }); d.props.z = P(0); addKey(d.props.z, 0, 0); addKey(d.props.z, 2, 500);
  assert.equal(has3D(d), true);
  const e = newClip('image', { duration: 5 }); e.effects.push({ id: 'f', type: 'animIn', enabled: true, params: { dur: P(0.6) }, data: { style: 'cubeTurn' } });
  assert.equal(has3D(e), true);
});

function setup() {
  const p = newProject('v2'); store.load(p); store.ui.magnetic = false;
  p.assets.a = { id: 'a', kind: 'video', name: 'v.mp4', duration: 60, width: 1920, height: 1080, hasAudio: true };
  const V1 = p.tracks.find((t) => t.name === 'V1');
  const add = (start, duration, inPt = 0) => { const c = newClip('video', { assetId: 'a', trackId: V1.id, start, duration, in: inPt }); p.clips[c.id] = c; return c; };
  return { p, V1, add };
}

test('ripple trim start to playhead: cuts the head, keeps the slot, pulls later clips left', () => {
  const { p, V1, add } = setup(); const a = add(0, 10), b = add(10, 5);
  store.select([a.id]); store.setTime(4);
  assert.equal(ops.trimToPlayhead('start'), 1);
  const [A, B] = trackClips(store.project, V1.id);
  near(A.start, 0); near(A.duration, 6); near(A.in, 4); near(B.start, 6);
  near(store.ui.time, 0);
  store.undo(); near(store.project.clips[a.id].duration, 10); near(store.project.clips[b.id].start, 10);
});

test('ripple trim end to playhead: cuts the tail, later clips follow', () => {
  const { V1, add } = setup(); const a = add(0, 10); add(10, 5);
  store.select([a.id]); store.setTime(7);
  ops.trimToPlayhead('end');
  const [A, B] = trackClips(store.project, V1.id); near(A.duration, 7); near(B.start, 7);
});

test('trim to playhead does nothing when no clip is under the playhead', () => {
  const { add } = setup(); add(0, 2); store.clearSelection(); store.setTime(5);
  assert.equal(ops.trimToPlayhead('start'), 0);
});

test('select clips after / before the playhead', () => {
  const { add } = setup(); add(0, 3); const b = add(3, 3), c = add(6, 3);
  store.setTime(3); assert.equal(ops.selectFromPlayhead(1), 2); assert.ok(store.ui.selection.has(b.id) && store.ui.selection.has(c.id));
  assert.equal(ops.selectFromPlayhead(-1), 1);
});

test('punch in toggles 115 % and back; jump-cut zoom hits every second clip', () => {
  const { add } = setup(); const a = add(0, 3), b = add(3, 3), c = add(6, 3);
  ops.punchIn([a.id]); near(store.project.clips[a.id].props.scaleX.v, 115);
  ops.punchIn([a.id]); near(store.project.clips[a.id].props.scaleX.v, 100);
  assert.equal(ops.punchAlternate(), 1);
  near(store.project.clips[b.id].props.scaleX.v, 115); near(store.project.clips[c.id].props.scaleX.v, 100);
});

test("copy a clip's transition onto every cut", () => {
  const { add } = setup(); add(0, 3); const b = add(3, 3), c = add(6, 3), d = add(9, 3);
  store.select([b.id]); ops.setTransition('dissolve', 0.5, [b.id]); store.select([b.id]);
  assert.equal(ops.transitionToAll(), 2);
  assert.equal(store.project.clips[c.id].transitionIn.type, 'dissolve'); assert.equal(store.project.clips[d.id].transitionIn.type, 'dissolve');
});

test('volume, mute and fades on clips with sound; keyframed volume gets a key', () => {
  const { add } = setup(); const a = add(0, 4);
  store.select([a.id]); store.setTime(1);
  ops.setVolume(-6); near(store.project.clips[a.id].props.volume.v, -6);
  ops.setMuted(true); assert.equal(store.project.clips[a.id].audio.muted, true);
  ops.setFade('in', 1); ops.setFade('out', 9); near(store.project.clips[a.id].audio.fadeIn, 1); near(store.project.clips[a.id].audio.fadeOut, 2); // at most half the clip
  store.commit('key', (p) => { addKey(p.clips[a.id].props.volume, 0, 0); addKey(p.clips[a.id].props.volume, 3, 0); });
  store.setTime(2); ops.setVolume(-12);
  const k = store.project.clips[a.id].props.volume.k.find((x) => Math.abs(x.t - 2) < 1e-6); assert.ok(k && k.v === -12);
});
