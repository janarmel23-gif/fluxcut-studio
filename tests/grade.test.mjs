// Node-based color grading: graph editing, compile order, mattes, Canvas vs WGSL coverage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './helpers/dom.mjs';
installDom();
const G = await import('../js/engine/grade.js');
const { GPU_FX, clipRoute } = await import('../js/engine/gpu/plan.js');
const { packEffect } = await import('../js/engine/gpu/compositor.js');
const W = await import('../js/engine/gpu/wgsl.js');
const { newClip } = await import('../js/core/model.js');

test('a new grade is one corrector between in and out', () => {
  const g = G.newGrade();
  assert.equal(g.nodes.length, 1); assert.deepEqual(g.edges, [['in', g.nodes[0].id]]); assert.equal(g.out, g.nodes[0].id);
  assert.equal(G.compileGrade(g).steps.length, 1);
});
test('serial nodes take over the outputs; compile order follows the links', () => {
  let g = G.newGrade(); const a = g.nodes[0].id;
  const r = G.addSerial(g, a, 'lut'); g = r.grade;
  assert.equal(g.out, r.id); assert.deepEqual(G.compileGrade(g).steps.map((s) => s.id), [a, r.id]);
  const r2 = G.addSerial(g, a, 'cst'); g = r2.grade; // inserted between a and the LUT
  assert.deepEqual(G.compileGrade(g).steps.map((s) => s.kind), ['corrector', 'cst', 'lut']);
});
test('parallel and layer nodes: siblings fed by the same input, mixed after', () => {
  let g = G.newGrade(); const a = g.nodes[0].id;
  const r = G.addParallel(g, a); g = r.grade;
  const mix = g.nodes.find((n) => n.kind === 'parallel');
  assert.equal(g.out, mix.id);
  assert.deepEqual(g.edges.filter((e) => e[1] === mix.id).map((e) => e[0]).sort(), [a, r.id].sort());
  assert.ok(g.edges.some((e) => e[0] === 'in' && e[1] === r.id), 'sibling grades the clip picture');
  const steps = G.compileGrade(g).steps; assert.equal(steps.at(-1).kind, 'parallel'); assert.equal(steps.at(-1).inputs.length, 2);
  const l = G.addParallel(G.newGrade(), null, 'layer').grade; assert.ok(l.nodes.some((n) => n.kind === 'layer'));
});
test('connect refuses loops, swaps single inputs; remove reconnects around the node', () => {
  let g = G.newGrade(); const a = g.nodes[0].id; const b = G.addSerial(g, a).id; g = G.addSerial(g, a).grade;
  const r = G.addSerial(g, g.out); g = r.grade; const c = r.id;
  assert.equal(G.connect(g, c, a), null, 'loop');
  const g2 = G.connect(g, 'in', c); assert.deepEqual(g2.edges.filter((e) => e[1] === c), [['in', c]], 'single input replaced');
  const g3 = G.removeNode(g, G.compileGrade(g).steps[1].id);
  assert.equal(G.compileGrade(g3).steps.length, 2); void b;
});
test('nodes cut off from the clip are skipped, never drawn with a missing picture', () => {
  let g = G.addParallel(G.newGrade(), null).grade; const a = g.nodes[0].id;
  g = G.disconnect(g, 'in', a); // a has no input now; the parallel mixer still has the sibling
  const c = G.compileGrade(g); assert.ok(c);
  assert.ok(!c.steps.some((s) => s.id === a)); assert.equal(c.steps.at(-1).inputs.length, 1);
  const lone = G.newGrade(); assert.equal(G.compileGrade(G.disconnect(lone, 'in', lone.nodes[0].id)), null);
});
test('corrector ops: only what is changed; every grade op runs on the GPU', () => {
  const n = { kind: 'corrector', params: G.defaultParams('corrector') };
  assert.deepEqual(G.nodeOps(n), []);
  n.params.gainAmt = 20; n.params.contrast = 10; n.params.blur = 2;
  assert.deepEqual(G.nodeOps(n).map((o) => o.type), ['wheels', 'color', 'blur']);
  for (const kind of ['lut', 'cst', 'grain']) for (const o of G.nodeOps({ kind, params: G.defaultParams(kind) })) {
    assert.ok(G.GPU_GRADE_OPS.has(o.type), o.type);
    const ps = packEffect(o.type, o.p, o.data, 1); assert.ok(ps, o.type);
    for (const p of ps) assert.ok(W.fxShader(p.name), p.name);
  }
  assert.ok(W.fxShader('nodeMix') && W.fxShader('matteMix') && W.fxShader('blurH'));
  assert.ok(GPU_FX.has('gaussianBlur'));
});
test('halation keeps a graded clip on the Canvas path; plain grades stay on the GPU', () => {
  const c = newClip('video'); c.grade = G.newGrade(); c.grade.nodes[0].params.contrast = 20;
  assert.equal(clipRoute(c), 'gpu');
  c.grade = G.addSerial(c.grade, null, 'grain').grade; c.grade.nodes.at(-1).params.halation = 50;
  assert.equal(clipRoute(c), 'cpu');
});
test('mattes: window and qualifier', () => {
  const n = { mask: { shape: 'ellipse', x: 50, y: 50, w: 40, h: 40, rotation: 0, feather: 0 } };
  const M = G.matteParams(n);
  assert.equal(G.matteAt(M, 0.5, 0.5, 0.5, 0.5, 0.5, 100, 100), 1, 'centre');
  assert.equal(G.matteAt(M, 0.5, 0.5, 0.5, 0.95, 0.5, 100, 100), 0, 'outside');
  n.mask.invert = true; assert.equal(G.matteAt(G.matteParams(n), 0.5, 0.5, 0.5, 0.95, 0.5, 100, 100), 1, 'inverted');
  const q = { qualifier: { on: true, hue: 0, hueWidth: 30, satMin: 20, satMax: 100, lumMin: 5, lumMax: 95, softness: 0 } };
  const Q = G.matteParams(q);
  assert.ok(G.matteAt(Q, 0.9, 0.1, 0.1, 0, 0, 1, 1) > 0.99, 'red is picked');
  assert.ok(G.matteAt(Q, 0.1, 0.1, 0.9, 0, 0, 1, 1) < 0.01, 'blue is not');
  assert.ok(G.matteAt(Q, 0.5, 0.5, 0.5, 0, 0, 1, 1) < 0.01, 'grey is not (no saturation)');
  assert.ok(G.hasMatte(q) && G.hasMatte(n) && !G.hasMatte({}));
});
test('grades survive JSON (saved projects) and old clips without a grade are untouched', () => {
  const c = newClip('image'); assert.equal(G.hasGrade(c), false);
  c.grade = G.addParallel(G.newGrade(), null).grade;
  const back = JSON.parse(JSON.stringify(c)); assert.deepEqual(G.compileGrade(back.grade).steps.map((s) => s.id), G.compileGrade(c.grade).steps.map((s) => s.id));
});
