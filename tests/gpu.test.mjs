// WebGPU renderer: routing, matrix and blend math, and shader / effect coverage (GPU-free parts; the pixel
// parity check against the Canvas renderer runs in the browser: gpuParity() in engine/gpu/index.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './helpers/dom.mjs';
installDom();
const G = await import('../js/engine/gpu/plan.js');
const W = await import('../js/engine/gpu/wgsl.js');
const { EFFECT_DEFS, TRANSITIONS, BLEND_MODES } = await import('../js/core/defs.js');
const { newClip, newEffect } = await import('../js/core/model.js');
const { packEffect } = await import('../js/engine/gpu/compositor.js');
const { evalParams } = await import('../js/engine/renderer.js');

test('every GPU effect is a real effect with a shader, and packs its params', () => {
  for (const k of G.GPU_FX) {
    assert.ok(EFFECT_DEFS[k], k);
    const fx = newEffect(k), passes = packEffect(k, evalParams(fx, 0), fx.data, 1);
    assert.ok(Array.isArray(passes), k);
    for (const p of passes) { assert.ok(W.fxShader(p.name), `${k} → ${p.name}`); assert.ok(p.f.length <= 48 && p.f.every(Number.isFinite), `${k} params`); }
  }
  assert.equal(packEffect('gaussianBlur', {}, {}), null, 'unported effects say so');
});
test('every GPU transition exists and has a shader case', () => {
  const ids = new Set(Array.isArray(TRANSITIONS) ? TRANSITIONS.map((t) => t.id || t) : Object.keys(TRANSITIONS));
  for (const k of G.GPU_TRANSITIONS) { assert.ok(ids.has(k), k); assert.ok(k in W.TRANSITION_CODE, k); }
});
test('every blend mode has a GPU code', () => { for (const k of Object.keys(BLEND_MODES)) assert.ok(k in G.BLEND_CODE, k); });

test('clip routing: plain and ported effects on the GPU, the rest on Canvas', () => {
  const c = newClip('video'); assert.equal(G.clipRoute(c), 'gpu');
  c.effects.push(newEffect('color'), newEffect('vignette'), newEffect('cameraShake')); assert.equal(G.clipRoute(c), 'gpu');
  c.effects.push(newEffect('gaussianBlur')); assert.equal(G.clipRoute(c), 'cpu');
  c.effects.at(-1).enabled = false; assert.equal(G.clipRoute(c), 'gpu', 'disabled effects do not count');
  const m = newClip('image'); m.masks = [{ closed: true, pts: [[0, 0], [1, 0], [1, 1]] }]; assert.equal(G.clipRoute(m), 'cpu');
  const b = newClip('image'); b.motionBlur = { on: true }; assert.equal(G.clipRoute(b), 'cpu');
  const a = newClip('text'); const anim = newEffect('animIn'); anim.data.style = 'glitch'; a.effects.push(anim); assert.equal(G.clipRoute(a), 'cpu', 'pixel animations');
  anim.data.style = 'slideLeft'; assert.equal(G.clipRoute(a), 'gpu');
  assert.equal(G.clipRoute(newClip('compound')), 'cpu');
  const off = newClip('video'); off.enabled = false; assert.equal(G.clipRoute(off), 'skip');
  const adj = newClip('adjustment'); adj.effects.push(newEffect('color')); assert.equal(G.clipRoute(adj), 'gpu');
  adj.effects.push(newEffect('gaussianBlur')); assert.equal(G.clipRoute(adj), 'cpu');
});
test('renderer preference', () => {
  assert.equal(G.useGpu('auto', true), true); assert.equal(G.useGpu('webgpu', true), true);
  assert.equal(G.useGpu('compatible', true), false); assert.equal(G.useGpu('auto', false), false);
});

test('ndcMatrix places project px exactly where the Canvas transform does', () => {
  // 1920×1080 project shown at half size in a 960×540 canvas; clip moved +100,+50 and rotated 90°
  const r = Math.PI / 2, m = [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 100, 50];
  const M = G.ndcMatrix(m, 0.5, 960, 540);
  const canvasPx = (x, y) => [(m[0] * x + m[2] * y + m[4]) * 0.5 + 480, (m[1] * x + m[3] * y + m[5]) * 0.5 + 270];
  for (const [x, y] of [[0, 0], [200, 0], [0, 100], [-300, 75]]) {
    const [nx, ny] = G.applyNdc(M, x, y), [px, py] = canvasPx(x, y);
    assert.ok(Math.abs((nx + 1) / 2 * 960 - px) < 1e-3 && Math.abs((1 - ny) / 2 * 540 - py) < 1e-3, `${x},${y}`);
  }
  const off = G.ndcMatrix([1, 0, 0, 1, 0, 0], 1, 100, 100, 0, 0); // output-px quads (full-frame layers)
  const close = (p, q) => p.every((v, i) => Math.abs(v - q[i]) < 1e-6);
  assert.ok(close(G.applyNdc(off, 0, 0), [-1, 1])); assert.ok(close(G.applyNdc(off, 100, 100), [1, -1]));
});

test('blend math follows the W3C compositing spec', () => {
  const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
  assert.ok(near(G.compositePixel(0, [1, 0, 0], 0.5, [0, 0, 1, 1]), [0.5, 0, 0.5, 1]), 'normal over opaque');
  assert.ok(near(G.compositePixel(1, [0.5, 0.5, 0.5], 1, [0.8, 0.4, 0.2, 1]), [0.4, 0.2, 0.1, 1]), 'multiply');
  assert.ok(near(G.compositePixel(2, [0.5, 0.5, 0.5], 1, [0.5, 0, 1, 1]), [0.75, 0.5, 1, 1]), 'screen');
  assert.ok(near(G.compositePixel(10, [0.2, 0.9, 0.5], 1, [0.5, 0.5, 0.5, 1]), [0.3, 0.4, 0, 1]), 'difference');
  assert.ok(near(G.compositePixel(99, [0.6, 0.6, 0.6], 1, [0.6, 0.2, 0, 1]), [1, 0.8, 0.6, 1]), 'add clamps');
  assert.ok(near(G.compositePixel(1, [0.5, 0.5, 0.5], 1, [0, 0, 0, 0]), [0.5, 0.5, 0.5, 1]), 'blend over nothing = the layer');
  assert.equal(G.blendChannel(3, 0.25, 0.8), G.blendChannel(8, 0.8, 0.25), 'overlay = hard light swapped');
});
