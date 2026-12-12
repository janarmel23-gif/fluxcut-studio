// v2.4 faster rendering: timer-free waits for export, the export speed readout, and the still-image render cache.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './helpers/dom.mjs';
installDom();
const E = await import('../js/engine/export.js');
const R = await import('../js/engine/renderer.js');
const { newClip, newEffect } = await import('../js/core/model.js');
const { P, addKey } = await import('../js/core/keyframes.js');
const { APP_VERSION } = await import('../js/core/version.js');

test('version is 2.4.0', () => assert.equal(APP_VERSION, '2.4.0'));

test('yieldNow resolves in order without timers', async () => {
  const seen = []; await Promise.all([1, 2, 3].map(async (n) => { await E.yieldNow(); seen.push(n); }));
  assert.deepEqual(seen, [1, 2, 3]);
});

test('encoderRoom waits for the encoder dequeue event, and returns at once when there is room', async () => {
  const ev = new EventTarget(); const enc = Object.assign(ev, { encodeQueueSize: 9, state: 'configured', ondequeue: null });
  let done = false; const w = E.encoderRoom(enc, 6).then(() => (done = true));
  await E.yieldNow(); assert.equal(done, false);
  enc.encodeQueueSize = 7; enc.dispatchEvent(new Event('dequeue')); await E.yieldNow(); assert.equal(done, false);
  enc.encodeQueueSize = 5; enc.dispatchEvent(new Event('dequeue')); await w; assert.equal(done, true);
  const free = Object.assign(new EventTarget(), { encodeQueueSize: 2, state: 'configured', ondequeue: null });
  await E.encoderRoom(free, 6); // no wait
});

test('export status shows frames, speed and time left', () => {
  const started = performance.now() - 2000; // 60 frames in 2 s = 30 fps at 30 fps = 1× real time
  const s = E.exportStatus(59, 300, started, 30);
  assert.match(s, /^Frame 60\/300 · 3\d fps \(1\.\d× real time\) · \d+ s left$/);
  assert.match(E.exportStatus(9, 20000, performance.now() - 1000, 30), /\d+:\d\d left$/);
});

test('still cache: photos with time-independent effects get a key; animated or video clips do not', () => {
  const c = newClip('image', { assetId: 'a', duration: 5 }); const fx = newEffect('color'); fx.params.exposure = P(1); const dn = newEffect('denoiseFx');
  const k1 = R.stillKey(c, [fx, dn], 0.5, 1600, 1067, false); assert.ok(k1);
  assert.equal(R.stillKey(c, [fx, dn], 0.5, 1600, 1067, false), k1);
  fx.params.exposure = P(0.5); assert.notEqual(R.stillKey(c, [fx, dn], 0.5, 1600, 1067, false), k1); // a changed value is a new picture
  assert.notEqual(R.stillKey(c, [fx], 0.25, 1600, 1067, false), R.stillKey(c, [fx], 0.5, 1600, 1067, false)); // other resolution
  addKey(fx.params.exposure, 0, 0); addKey(fx.params.exposure, 2, 1); assert.equal(R.stillKey(c, [fx], 0.5, 1600, 1067, false), null); // keyframed
  assert.equal(R.stillKey(c, [newEffect('grain')], 0.5, 1600, 1067, false), null); // grain moves every frame
  assert.equal(R.stillKey(newClip('video', { assetId: 'v' }), [newEffect('color')], 0.5, 1920, 1080, false), null);
});
