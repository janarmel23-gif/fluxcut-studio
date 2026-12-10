// 4-stem separation: chunking and overlap-add (the model is mocked; the real one runs in the browser).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './helpers/dom.mjs';
installDom();
const S = await import('../js/ai/stems4.js');

test('model contract: 7.8 s stereo chunks at 44.1 kHz, 25% overlap, stem order', () => {
  assert.equal(S.N, 343980); assert.equal(S.SR, 44100); assert.equal(S.OVERLAP, 85995); assert.equal(S.STRIDE, 257985);
  assert.deepEqual(S.STEMS, ['drums', 'bass', 'other', 'vocals']);
});
test('chunks cover the whole song', () => {
  for (const n of [1, 1000, S.N, S.N + 1, 5 * S.N + 17]) {
    const st = S.chunkStarts(n); assert.equal(st[0], 0);
    assert.ok(st.at(-1) + S.N >= n, `covers ${n}`); assert.ok(st.length === 1 || st.at(-2) + S.N < n, 'no extra chunk');
    for (let i = 1; i < st.length; i++) assert.equal(st[i] - st[i - 1], S.STRIDE);
  }
  const w = S.makeWindow(100, 25); assert.equal(w[0], 0); assert.equal(w[24], 1); assert.equal(w[50], 1); assert.equal(w[99], 0);
});
// a fake "model" that gives each stem a fixed share of the input: the stems must add back up to the mix
const share = [0.1, 0.2, 0.3, 0.4];
const fake = (size) => async (buf) => { const y = new Float32Array(8 * size); for (let s = 0; s < 4; s++) for (let c = 0; c < 2; c++) for (let i = 0; i < size; i++) y[(s * 2 + c) * size + i] = share[s] * buf[c * size + i]; return y; };
test('overlap-add puts every chunk back seamlessly (stems sum to the mix)', async () => {
  const size = 4000, overlap = 1000, n = 4000 * 3 + 777, L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) { L[i] = 0.5 * Math.sin(i * 0.01) + (i % 400 < 5 ? 0.4 : 0); R[i] = 0.3 * Math.sin(i * 0.37); }
  let calls = 0; const prog = [];
  const out = await S.separate(L, R, async (b) => { calls++; return fake(size)(b); }, { size, overlap, onProgress: (f) => prog.push(f) });
  assert.equal(calls, S.chunkStarts(n, size, size - overlap).length); assert.equal(prog.at(-1), 1);
  let err = 0, sig = 0;
  for (let i = 0; i < n; i++) { const sum = out[0][0][i] + out[1][0][i] + out[2][0][i] + out[3][0][i]; err += (sum - L[i]) ** 2; sig += L[i] ** 2; }
  const db = 10 * Math.log10(err / sig + 1e-30); assert.ok(db < -40, `residual ${db.toFixed(1)} dB`);
  for (let i = 0; i < n; i += 997) assert.ok(Math.abs(out[3][1][i] - 0.4 * R[i]) < 1e-5, 'each stem keeps its share');
});
test('short clips (shorter than one chunk) and cancelling', async () => {
  const L = new Float32Array(300).fill(0.5), R = new Float32Array(300).fill(-0.5);
  const out = await S.separate(L, R, fake(1000), { size: 1000, overlap: 250 });
  assert.ok(Math.abs(out[1][0][299] - 0.1) < 1e-6 && Math.abs(out[1][1][0] + 0.1) < 1e-6);
  const ac = new AbortController(); ac.abort();
  await assert.rejects(S.separate(L, R, fake(1000), { size: 1000, overlap: 250, signal: ac.signal }), /Cancelled/);
});
