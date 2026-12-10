import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installDom } from './helpers/dom.mjs';
installDom();
const F = await import('../js/engine/fxPack.js');
const { EFFECT_DEFS, TRANSITIONS, TRANSITION_GROUPS } = await import('../js/core/defs.js');
const X = await import('../js/core/clipExtras.js');

test('every pack effect is registered, and every registered pack effect runs', () => {
  for (const k of F.PACK_FX) { assert.ok(EFFECT_DEFS[k], k); assert.ok(EFFECT_DEFS[k].name && EFFECT_DEFS[k].cat, k); }
  for (const [k, d] of Object.entries(EFFECT_DEFS)) if (['Light', 'Lens & blur', 'Time', 'Layer', 'Portrait'].includes(d.cat)) assert.ok(F.PACK_FX.has(k), k);
  for (const [k, d] of Object.entries(EFFECT_DEFS)) for (const [pk, p] of Object.entries(d.params)) assert.ok(p.min <= p.def && p.def <= p.max, `${k}.${pk}`);
});
test('every transition has a mixer case and a group', () => {
  const src = readFileSync(new URL('../js/engine/transitions.js', import.meta.url), 'utf8');
  const grouped = new Set(TRANSITION_GROUPS.flatMap(([, ks]) => ks));
  for (const k of Object.keys(TRANSITIONS)) { if (k !== 'dissolve') assert.ok(src.includes(`case '${k}'`), `mixer for ${k}`); assert.ok(grouped.has(k), `group for ${k}`); }
});

test('lens distortion, posterize time, skin, flicker', () => {
  const [bx, by] = F.distortSample(0.5, 0, 0.3); assert.ok(bx > 0.5 && by === 0, 'barrel samples further out');
  const [px] = F.distortSample(0.5, 0, -0.3); assert.ok(px < 0.5);
  assert.deepEqual(F.distortSample(0, 0, 0.5), [0, 0]);
  assert.equal(F.heldTime(1.13, 8), 1.125); assert.equal(F.heldTime(1.125, 8), 1.125); assert.equal(F.heldTime(0.99, 1), 0);
  assert.ok(F.skinScore(224, 172, 140) > 0.8, 'light skin'); assert.ok(F.skinScore(141, 85, 36) > 0.5, 'dark skin');
  assert.equal(F.skinScore(40, 120, 220), 0, 'sky'); assert.equal(F.skinScore(60, 160, 60), 0, 'grass');
  assert.equal(F.deflickerGain(100, 100), 1); assert.ok(Math.abs(F.deflickerGain(100, 80) - 1.25) < 1e-9); assert.equal(F.deflickerGain(100, 10), 1.6);
});
test('visualizer spectrum finds the tone', () => {
  const N = 1024, sr = 48000, f = 1000, s = Float32Array.from({ length: N }, (_, i) => 0.8 * Math.sin((2 * Math.PI * f * i) / sr));
  const bars = F.spectrumBars(s, 24, sr);
  const top = bars.indexOf(Math.max(...bars)), lo = 40 * Math.pow(16000 / 40, top / 24), hi = 40 * Math.pow(16000 / 40, (top + 1) / 24);
  assert.ok(lo <= f * 1.15 && hi >= f * 0.85, `loudest bar ${lo.toFixed(0)}–${hi.toFixed(0)} Hz`);
  assert.ok(bars[top] > 0.8); assert.ok(bars[0] < bars[top] - 0.3);
  assert.ok(F.spectrumBars(new Float32Array(N), 8).every((v) => v === 0), 'silence = flat');
});
test('countdown text', () => {
  assert.equal(F.countdownText(9.2, 'seconds'), '10'); assert.equal(F.countdownText(0, 'seconds'), '0');
  assert.equal(F.countdownText(75, 'mmss'), '1:15'); assert.equal(F.countdownText(3725, 'hhmmss'), '01:02:05'); assert.equal(F.countdownText(2.25, 'tenths'), '2.3');
});

const proj = () => ({ tracks: [{ id: 'v1' }, { id: 'v2' }], clips: {
  a: { id: 'a', type: 'video', trackId: 'v1', start: 0, duration: 4, assetId: 'A', in: 1, name: 'Take 1', effects: [] },
  b: { id: 'b', type: 'video', trackId: 'v2', start: 0, duration: 4, assetId: 'B', in: 3, name: 'Take 2', effects: [{ type: 'color' }] },
  c: { id: 'c', type: 'video', trackId: 'v1', start: 9, duration: 2, assetId: 'C', in: 0, name: 'Take 3', effects: [] },
  s: { id: 's', type: 'audio', trackId: 'v1', start: 0, duration: 2, assetId: 'S', in: 0, effects: [] } } });
test('auditions: takes share one slot and cycle', () => {
  const p = proj(); const m = X.makeAudition(p, ['c', 'b', 'a']);
  assert.equal(m.id, 'a'); assert.equal(m.takes.length, 3); assert.ok(!p.clips.b && !p.clips.c);
  assert.equal(X.nextTake(p, 'a'), 1); assert.equal(m.assetId, 'B'); assert.equal(m.in, 3); assert.equal(m.effects.length, 1); assert.equal(m.start, 0); assert.equal(m.duration, 4, 'slot unchanged');
  m.in = 3.5; // edit take 2
  X.nextTake(p, 'a'); assert.equal(m.assetId, 'C');
  X.nextTake(p, 'a'); assert.equal(m.assetId, 'A'); assert.equal(m.effects.length, 0);
  X.nextTake(p, 'a', -1); X.nextTake(p, 'a', -1); assert.equal(m.assetId, 'B'); assert.equal(m.in, 3.5, 'edits to a take are kept');
  X.finishAudition(p, 'a'); assert.equal(m.takes, undefined); assert.equal(m.assetId, 'B');
  assert.throws(() => X.makeAudition(proj(), ['a', 's']), /same kind/);
  assert.throws(() => X.makeAudition(proj(), ['a']), /two or more/);
});
test('labels and before/after copy', () => {
  const p = proj(); assert.equal(X.setLabel(p, ['a', 'b', 'zz'], 'green'), 2); assert.equal(p.clips.a.label, 'green');
  X.setLabel(p, ['a'], null); assert.equal(p.clips.a.label, undefined); X.setLabel(p, ['b'], 'nope'); assert.equal(p.clips.b.label, undefined);
  p.clips.a.effects = [{ type: 'cst', data: { auto: 'hlg' } }, { type: 'glowFx', data: {} }];
  const q = X.withoutEffects(p);
  assert.deepEqual(q.clips.a.effects.map((f) => f.type), ['cst'], 'the automatic HDR conversion stays'); assert.equal(q.clips.b.effects.length, 0);
  assert.equal(p.clips.a.effects.length, 2, 'original untouched'); assert.equal(q.clips.c, p.clips.c);
});

test('Ask AI: any effect or transition by name', async () => {
  const { parseCommand, effectIn, transIn } = await import('../js/ai/command.js');
  for (const [s, k] of [['add lens flare', 'lensFlareFx'], ['apply tilt-shift', 'tiltShiftFx'], ['add a drop shadow', 'dropShadowFx'], ['add glow', 'glowFx'], ['use skin smoothing', 'skinSmoothFx'], ['add echo', 'echoFx']]) {
    assert.equal(parseCommand(s)[0]?.cmd?.id, 'effect', s); assert.equal(effectIn(s), k, s);
  }
  assert.notEqual(parseCommand('add chill music 60s')[0]?.cmd?.id, 'effect');
  assert.notEqual(parseCommand('add captions')[0]?.cmd?.id, 'effect');
  assert.equal(transIn('add page curl transitions'), 'pageCurl'); assert.equal(transIn('add morph cut transitions'), 'morphCut'); assert.equal(transIn('add cube spin transitions'), 'cubeSpin'); assert.equal(transIn('add dissolve transitions'), 'dissolve');
});
