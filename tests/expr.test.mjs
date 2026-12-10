// Expressions (safe formula language) and title templates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './helpers/dom.mjs';
installDom();
const { compileExpr, evalExpr, ExprError, EXPR_PRESETS, noise1 } = await import('../js/core/expr.js');
const { val, P } = await import('../js/core/keyframes.js');
const E = await import('../js/engine/exprEnv.js');
const { store } = await import('../js/core/store.js');
const { newProject, newClip } = await import('../js/core/model.js');
const T = await import('../js/core/titleTemplates.js');

const ev = (s, c = {}) => evalExpr(s, { value: 10, time: 0, local: 0, seed: 1, ...c });
test('precedence, unary, power, ternary, booleans', () => {
  assert.equal(ev('1 + 2 * 3'), 7); assert.equal(ev('(1 + 2) * 3'), 9); assert.equal(ev('-2 ^ 2'), 4); assert.equal(ev('2 ^ 3 ^ 2'), 512);
  assert.equal(ev('10 - 4 - 3'), 3); assert.equal(ev('7 % 4'), 3); assert.equal(ev('value > 5 ? 1 : 2'), 1); assert.equal(ev('1 < 2 && 3 >= 3'), 1);
  assert.equal(ev('!0 + !5'), 1); assert.equal(ev('1 == 1 || 0'), 1); assert.equal(ev('0 ? 1 : 0 ? 2 : 3'), 3);
  assert.equal(ev('max(1, value, 3) + min(4, 2)'), 12); assert.equal(ev('clamp(15, 0, 12)'), 12); assert.equal(ev('linear(5, 0, 10, 0, 100)'), 50);
  assert.equal(ev('round(PI, 2)'), 3.14); assert.equal(ev('mod(-1, 3)'), 2); assert.equal(ev('1.5e2'), 150);
});
test('refuses anything outside the language, with readable messages', () => {
  for (const bad of ['alert(1)', 'value.constructor', 'this', 'x[0]', 'window', '"a"', 'value = 3', '1 +', '(1', 'sin()', 'sin(1, 2)', '1 2', '', 'a => 1', '`x`', 'value;1'])
    assert.throws(() => compileExpr(bad), ExprError, bad);
  assert.throws(() => compileExpr('foo + 1'), /Unknown name “foo”/);
  assert.throws(() => compileExpr('clamp(1, 2)'), /clamp\(\) takes 3 values/);
  assert.throws(() => ev('1 / 0'), /isn’t a number/);
  assert.throws(() => compileExpr('('.repeat(80) + '1' + ')'.repeat(80)), /nested too deeply|too long/);
});
test('wiggle and random are smooth, bounded and repeatable for a seed', () => {
  const a = ev('wiggle(2, 30)', { time: 1.234, seed: 7 }), b = ev('wiggle(2, 30)', { time: 1.234, seed: 7 }), c = ev('wiggle(2, 30)', { time: 1.234, seed: 8 });
  assert.equal(a, b); assert.notEqual(a, c); assert.ok(Math.abs(a) <= 30);
  const d = ev('wiggle(2, 30)', { time: 1.2345, seed: 7 }); assert.ok(Math.abs(a - d) < 0.5, 'smooth');
  assert.equal(ev('random(3)', { seed: 2 }), ev('random(3)', { seed: 2 })); assert.ok(ev('random(3)') >= 0 && ev('random(3)') < 1);
  for (let x = 0; x < 20; x += 0.37) assert.ok(Math.abs(noise1(x, 3)) <= 1);
});
test('every preset compiles', () => { for (const p of EXPR_PRESETS) assert.doesNotThrow(() => compileExpr(p.expr), p.name); });

function project() {
  const p = newProject(); const v1 = p.tracks.find((t) => t.name === 'V1').id, a1 = p.tracks.find((t) => t.name === 'A1').id;
  const c = newClip('text', { trackId: p.tracks[0].id, start: 10, duration: 5, text: { content: 'Hi', color: '#fff', size: 100 } });
  const m = newClip('audio', { trackId: a1, assetId: 'song', start: 0, duration: 30 });
  p.assets.song = { id: 'song', kind: 'audio', name: 'song', hasAudio: true, duration: 30 };
  p.clips[c.id] = c; p.clips[m.id] = m; void v1;
  p.markers = [{ id: 'b1', time: 12, type: 'beat' }, { id: 'b2', time: 13, type: 'beat' }];
  return { p, c };
}
test('val() runs the expression on top of the keyframes, in the clip’s time', () => {
  const { p, c } = project(); const pr = P(100); pr.expr = 'value + 10 * local'; c.props.opacity = pr;
  E.exprScope(p, c);
  assert.equal(val(pr, 2), 120);
  pr.expr = 'time'; assert.equal(val(pr, 2), 12, 'timeline time');
  pr.expr = 'index * 1000 + duration'; assert.equal(val(pr, 0), 1005);
  pr.expr = 'valueAt(0) + fps'; pr.k = [{ t: 0, v: 0, ease: 'linear' }, { t: 4, v: 40, ease: 'linear' }]; assert.equal(val(pr, 2), 30);
});
test('errors fall back to the keyframed value and are kept for the Inspector', () => {
  const { p, c } = project(); const pr = P(50); pr.expr = 'value +'; c.props.opacity = pr; E.exprScope(p, c);
  assert.equal(val(pr, 1), 50); assert.match(E.exprErrors.get(pr), /end/);
  pr.expr = 'value * 2'; assert.equal(val(pr, 1), 100); assert.equal(E.exprErrors.get(pr), undefined);
});
test('beat pulses on beat markers; audio / bass follow the sound under the playhead', () => {
  const { p, c } = project(); const pr = P(1); c.props.scaleX = pr; E.exprScope(p, c);
  pr.expr = 'beat'; assert.equal(val(pr, 2), 1); assert.ok(val(pr, 2.5) < 0.05); assert.equal(val(pr, 1), 0, 'before the first beat');
  pr.expr = 'beatIndex'; assert.equal(val(pr, 3.5), 2);
  const n = 30 * E.ENV_RATE, env = { rms: new Float32Array(n), bass: new Float32Array(n), mid: new Float32Array(n), high: new Float32Array(n) };
  env.rms[11 * E.ENV_RATE] = 0.8; env.bass[11 * E.ENV_RATE] = 0.5; E._setEnvelope('song', env);
  pr.expr = 'audio + bass'; assert.ok(Math.abs(val(pr, 1) - 1.3) < 1e-6); assert.equal(val(pr, 2), 0);
});
test('loudness envelope: a loud bass tone reads as bass, a hiss as high', () => {
  const sr = 8000, len = sr * 2, d = new Float32Array(len);
  for (let i = 0; i < sr; i++) d[i] = 0.8 * Math.sin((2 * Math.PI * 60 * i) / sr);
  for (let i = sr; i < len; i++) d[i] = 0.3 * Math.sin((2 * Math.PI * 3500 * i) / sr);
  const env = E.computeEnvelope({ sampleRate: sr, numberOfChannels: 1, length: len, getChannelData: () => d });
  const at = (a, s) => a[Math.floor(s * E.ENV_RATE)];
  assert.ok(at(env.bass, 0.5) > 0.8 && at(env.high, 0.5) < 0.2, 'bass part');
  assert.ok(at(env.high, 1.5) > 0.8 && at(env.bass, 1.5) < 0.2, 'hiss part');
});
test('expressions survive save / load', () => {
  const { c } = project(); c.props.rotation.expr = 'value + 90 * local'; c.props.rotation.seed = 42;
  const back = JSON.parse(JSON.stringify(c)); assert.equal(back.props.rotation.expr, 'value + 90 * local'); assert.equal(back.props.rotation.seed, 42);
});

test('title templates: save fields, insert with new words, length and frame size', () => {
  const { p, c } = project(); store.load(p);
  const box = newClip('shape', { trackId: p.tracks[1].id, start: 10, duration: 5, shape: { kind: 'rect', fill: '#ff0000', w: 400, h: 100 } });
  c.props.x.v = 100; c.props.opacity.k = [{ t: 0, v: 0, ease: 'linear' }, { t: 1, v: 100, ease: 'linear' }];
  store.commit('Add', (pp) => { pp.clips[box.id] = box; pp.clips[c.id] = c; });
  assert.ok(!T.templatable(Object.values(store.project.clips).find((x) => x.type === 'audio')));
  const all = T.candidateFields([c, box]); assert.deepEqual(all.map((f) => f.key), ['text', 'color', 'fill']);
  const tpl = T.makeTitleTemplate('Lower third', [store.project.clips[c.id], store.project.clips[box.id]]);
  assert.equal(tpl.layers.length, 2); assert.equal(tpl.duration, 5); assert.equal(tpl.layers[0].clip.type, 'shape', 'bottom layer first');
  assert.ok(T.saveTitleTemplate(tpl)); assert.equal(T.savedTitleTemplates()[0].name, 'Lower third');
  const textLayer = tpl.layers.findIndex((l) => l.clip.type === 'text');
  const out = T.templateLayers(tpl, { [`${textLayer}:text`]: 'Jane Doe', [`${textLayer}:color`]: '#00ff00' }, 20, 10, 1080, 1920);
  const tx = out.find((l) => l.clip.type === 'text').clip;
  assert.equal(tx.text.content, 'Jane Doe'); assert.equal(tx.text.color, '#00ff00'); assert.equal(tx.start, 20); assert.equal(tx.duration, 10);
  assert.equal(tx.props.opacity.k[1].t, 2, 'keyframes stretch with the length');
  assert.equal(tx.props.x.v, 100 * (1080 / 1920)); assert.equal(tx.text.size, Math.round(100 * (1080 / 1920)));
  const id = T.insertTitleTemplate(T.savedTitleTemplates()[0], { [`${textLayer}:text`]: 'Inserted' }, 5, 3);
  const ins = store.project.clips[id]; assert.equal(ins.text.content, 'Inserted'); assert.ok(ins.groupId);
  assert.ok(Object.values(store.project.clips).some((x) => x.type === 'shape' && x.groupId === ins.groupId && x.start === 3));
  T.deleteTitleTemplate(tpl.id); assert.equal(T.savedTitleTemplates().length, 0);
});
