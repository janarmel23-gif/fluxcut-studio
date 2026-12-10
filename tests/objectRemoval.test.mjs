import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './helpers/dom.mjs';
installDom();
const O = await import('../js/ai/objectRemoval.js');

// textured background (so alignment has something to lock on), optionally panning; a red square moving right
const W = 160, H = 90;
const bg = (x, y) => [((x * 7) ^ (y * 13)) & 255, (x * 3 + y * 5) & 255, ((x * x + y * 3) >> 2) & 255];
function scene(n, { pan = 0 } = {}) {
  const crops = [], greys = [], boxes = [];
  for (let f = 0; f < n; f++) {
    const d = new Uint8ClampedArray(W * H * 4), g = new Float32Array(W * H);
    const ox = 20 + f * 4, oy = 30, s = 16; // object
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const inObj = x >= ox && x < ox + s && y >= oy && y < oy + s;
      const c = inObj ? [230, 20, 20] : bg(x + f * pan, y);
      const o = (y * W + x) * 4; d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 255;
      g[y * W + x] = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
    }
    crops.push(d); greys.push(g); boxes.push({ x: ox - 2, y: oy - 2, w: s + 4, h: s + 4 });
  }
  return { crops, greys, boxes };
}
const err = (r, box, f, pan) => { let e = 0, n = 0; for (let y = 0; y < box.h; y++) for (let x = 0; x < box.w; x++) { const k = y * box.w + x; if (r.hole[k]) continue; const b = bg(box.x + x + f * pan, box.y + y); for (let c = 0; c < 3; c++) e += Math.abs(r.rgba[k * 4 + c] - b[c]); n += 3; } return n ? e / n : Infinity; };

test('fills the object box with the real background from nearby frames', () => {
  const { crops, greys, boxes } = scene(30);
  const f = 15, r = O.fillFromNeighbours(f, crops, greys, boxes, W, H, { maxOff: 20 });
  const holes = r.hole.reduce((a, v) => a + v, 0);
  assert.equal(holes, 0, 'every pixel was seen in another frame');
  assert.ok(err(r, boxes[f], f, 0) < 1, `background recovered (err ${err(r, boxes[f], f, 0)})`);
  assert.ok(r.used >= 2);
});

test('camera pan: frames are aligned before borrowing', () => {
  const { crops, greys, boxes } = scene(30, { pan: 2 });
  const sh = O.ringShift(greys[15], greys[18], W, H, boxes[15]);
  assert.deepEqual([sh.dx, sh.dy], [-6, 0], 'b(x - 6) = a(x) when the background moved 2 px a frame for 3 frames');
  const r = O.fillFromNeighbours(15, crops, greys, boxes, W, H, { maxOff: 20 });
  assert.ok(err(r, boxes[15], 15, 2) < 2, `aligned fill (err ${err(r, boxes[15], 15, 2)})`);
});

test('an object that never moves leaves a hole for inpainting', () => {
  const { crops, greys } = scene(10); const still = Array.from({ length: 10 }, () => ({ x: 30, y: 28, w: 20, h: 20 }));
  const r = O.fillFromNeighbours(5, crops, greys, still, W, H);
  assert.equal(r.hole.reduce((a, v) => a + v, 0), 400);
});

test('helpers: offsets, median, boxes, extend plan', () => {
  assert.deepEqual(O.borrowOffsets(10), [3, -3, 5, -5, 8, -8]);
  assert.equal(O.median(Float32Array.from([5, 1, 9]), 3), 5);
  assert.equal(O.median(Float32Array.from([4, 1, 9, 2]), 4), 3);
  const b = O.boxAt({ x: 0.99, y: 0.5 }, 0.2, 0.2, 100, 100);
  assert.equal(b.x + b.w, 100, 'clamped inside the frame'); assert.equal(b.w, 29);
  assert.deepEqual(O.unionBox([{ x: 10, y: 10, w: 5, h: 5 }, { x: 40, y: 2, w: 5, h: 5 }], 3, 100, 100), { x: 7, y: 0, w: 41, h: 18 });
  const p = O.planExtend({ duration: 4, rate: 1, extra: 0.8 });
  assert.ok(Math.abs(p.rate - 1.2 / 2.0) < 1e-9); assert.equal(p.partial, false);
  const q = O.planExtend({ duration: 4, rate: 1, extra: 10 });
  assert.equal(q.rate, 0.35); assert.ok(q.partial); assert.ok(Math.abs(q.tail * 1 - q.rate * (q.tail + q.extra)) < 1e-9, 'source span kept');
  assert.equal(O.planExtend({ duration: 0.1, extra: 1 }), null);
});

test('Ask AI: remove object / smart extend', async () => {
  const { parseCommand } = await import('../js/ai/command.js');
  for (const [s, id] of [['remove the person walking by', 'removeobj'], ['erase the logo', 'removeobj'], ['get rid of the boom mic', 'removeobj'], ['extend this clip to fill the gap', 'extend'], ['smart extend the end by 1s', 'extend'], ['fit the music to 30s', 'remix'], ['remove silences', null]]) {
    const got = parseCommand(s)[0]?.cmd?.id ?? null;
    if (id) assert.equal(got, id, s); else assert.ok(!['removeobj', 'extend'].includes(got), s);
  }
});
