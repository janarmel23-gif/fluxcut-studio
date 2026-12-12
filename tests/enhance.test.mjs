// v2.1 Enhance: noise measurement, the Magic Enhance plan (low light, noise, detail), strength scaling,
// applying / removing it on a clip, Studio Sound levelling, smooth motion and the Ask AI phrases.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './helpers/dom.mjs';
installDom();
const { store } = await import('../js/core/store.js');
const { newProject, newClip } = await import('../js/core/model.js');
const { noiseSigma, planEnhance } = await import('../js/ai/magicEnhance.js');
const { scalePlan, applyPlan, setMagicStrength, removeMagic } = await import('../js/core/magicPlan.js');
const { levelGain } = await import('../js/ai/studioSound.js');
const { parseCommand } = await import('../js/ai/command.js');
const { APP_VERSION } = await import('../js/core/version.js');

// seeded Gaussian noise
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function gauss(r) { const u = Math.max(1e-12, r()), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
function noisy(w, h, sigma, base = (x, y) => 120) { const r = rng(7), g = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) g[y * w + x] = base(x, y) + sigma * gauss(r); return g; }

test('version is 2.x', () => assert.match(APP_VERSION, /^2\./));

test('noiseSigma measures the noise level of a flat picture', () => {
  for (const s of [2, 5, 10]) { const m = noiseSigma(noisy(200, 200, s), 200, 200); assert.ok(Math.abs(m - s) / s < 0.25, `σ ${s} measured ${m.toFixed(2)}`); }
  assert.ok(noiseSigma(noisy(200, 200, 0), 200, 200) < 0.01);
});

test('noiseSigma is not fooled by picture edges and gradients', () => {
  const scene = (x, y) => (x < 100 ? 40 : 200) + y * 0.4; // a hard edge + a gradient, no noise
  assert.ok(noiseSigma(noisy(200, 200, 0, scene), 200, 200) < 0.5);
  const m = noiseSigma(noisy(200, 200, 4, scene), 200, 200);
  assert.ok(Math.abs(m - 4) < 1.2, `measured ${m}`);
});

const darkStats = { med: 0.08, lo: 0.01, hi: 0.6, mean: 0.1, sd: 0.08, r: 0.4, g: 0.4, b: 0.4, chroma: 0.12 };
const goodStats = { med: 0.46, lo: 0.04, hi: 0.95, mean: 0.46, sd: 0.22, r: 0.42, g: 0.42, b: 0.42, chroma: 0.25 };
const sharpQ = { clean: 15, detail: 25, sharp: true, srcScale: 1, summary: '1920×1080' };
const softQ = { clean: 55, detail: 50, sharp: false, srcScale: 2.2, summary: 'about 870×490 of real detail in a 1920×1080 file' };

test('low-light noisy video: brighter, shadows lifted, temporal + spatial denoise, gentler sharpening', () => {
  const p = planEnhance(darkStats, softQ, 3, true);
  assert.equal(p.low, true);
  assert.ok(p.color.exposure > 0.8 && p.color.shadows > 20, JSON.stringify(p.color));
  assert.ok(p.denoise > 30, `denoise ${p.denoise}`);
  assert.ok(p.clean >= softQ.clean && p.detail < softQ.detail);
  assert.ok(p.report.some((r) => r.startsWith('Low light')) && p.report.some((r) => r.startsWith('Noise')));
});

test('a noisy photo gets in-frame denoise (no frame-to-frame part) and only partial white balance', () => {
  const p = planEnhance({ ...darkStats, b: 0.2 }, sharpQ, 10, false);
  assert.equal(p.denoise, 0); assert.ok(p.spatial > 50, `spatial ${p.spatial}`);
  assert.ok(Math.abs(p.color.temperature) <= 20 && Math.abs(p.color.tint) <= 15);
});

test('a good, sharp, clean photo gets only a light touch and no temporal denoise', () => {
  const p = planEnhance(goodStats, sharpQ, 1, false);
  assert.equal(p.low, false); assert.equal(p.denoise, 0); assert.equal(p.spatial, 0); assert.equal(p.level, 'clean');
  assert.ok(Math.abs(p.color.exposure) < 0.2);
});

test('strength scales every change from "no change"', () => {
  const p = planEnhance(darkStats, softQ, 3, true);
  const z = scalePlan(p, 0);
  assert.equal(z.color.exposure, 0); assert.equal(z.color.shadows, 0); assert.equal(z.color.saturation, 100); assert.equal(z.denoise, 0); assert.equal(z.clean, 0);
  const half = scalePlan(p, 50); assert.ok(Math.abs(half.color.exposure - p.color.exposure / 2) < 0.011);
  assert.equal(scalePlan(p, 100).denoise, p.denoise);
});

test('apply → re-apply → strength → remove keeps the clip tidy and leaves its own effects', () => {
  const pr = newProject('m'); store.load(pr);
  pr.assets.a = { id: 'a', kind: 'video', name: 'v.mp4', duration: 10, width: 1920, height: 1080 };
  const c = newClip('video', { assetId: 'a', duration: 5 }); c.effects.push({ id: 'mine', type: 'vignette', enabled: true, params: {}, data: {} }); pr.clips[c.id] = c;
  const plan = planEnhance(darkStats, softQ, 3, true);
  store.commit('magic', (p) => applyPlan(p.clips[c.id], plan, 100));
  store.commit('magic again', (p) => applyPlan(p.clips[c.id], plan, 100));
  let cl = store.project.clips[c.id];
  assert.deepEqual(cl.effects.map((f) => f.type), ['denoiseFx', 'enhance', 'color', 'vignette']);
  setMagicStrength(c.id, 50); cl = store.project.clips[c.id];
  assert.equal(cl.magic.strength, 50); assert.ok(Math.abs(cl.effects[2].params.exposure.v - plan.color.exposure / 2) < 0.011);
  removeMagic(c.id); cl = store.project.clips[c.id];
  assert.deepEqual(cl.effects.map((f) => f.id), ['mine']); assert.equal(cl.magic, undefined);
  store.undo(); assert.equal(store.project.clips[c.id].effects.length, 4);
});

test('Studio Sound levelling gain', () => {
  assert.equal(levelGain(-26, -16), 10); assert.equal(levelGain(-10, -16), -6);
  assert.equal(levelGain(-60, -16), 18); assert.equal(levelGain(-Infinity), 0);
  assert.equal(levelGain(-30, -16, -4), 9); // peaks at -4 dBFS: at most +9 dB (−1 dBFS + 6 dB leveler headroom)
});

test('Ask AI understands enhance and studio sound requests', () => {
  for (const s of ['enhance the video', 'magic enhance', 'it is too dark', 'improve the quality', 'pagandahin']) assert.equal(parseCommand(s)[0]?.cmd?.id, 'magic', s);
  for (const s of ['studio sound', 'enhance my voice', 'podcast quality']) assert.equal(parseCommand(s)[0]?.cmd?.id, 'studio', s);
  const two = parseCommand('enhance the video then add captions'); assert.equal(two[0].cmd?.id, 'magic'); assert.ok(two[1].cmd);
});
