// v2.5: editable motion paths, animated charts, translations of the new tools, What's new.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installDom } from './helpers/dom.mjs';
installDom();
const { newClip } = await import('../js/core/model.js');
const { P, addKey, val } = await import('../js/core/keyframes.js');
const MP = await import('../js/core/motionPath.js');
const CH = await import('../js/engine/charts.js');
const { parseCommand } = await import('../js/ai/command.js');
const { APP_VERSION } = await import('../js/core/version.js');
const { NEWS } = await import('../js/ui/whatsNew.js');

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);
test('version is 2.x', () => { assert.match(APP_VERSION, /^2\./); assert.ok(NEWS.some((n) => n[0] === '2.5')); });

function pathClip() { const c = newClip('image', { duration: 4 }); c.props.x = P(0); addKey(c.props.x, 0, 0); addKey(c.props.x, 2, 200); c.props.y = P(0); addKey(c.props.y, 1, 50); return c; }
test('path points are the union of the X and Y key times', () => { assert.deepEqual(MP.pathKeyTimes(pathClip()), [0, 1, 2]); });
test('moving a path point sets both keys at that time (adding the missing one)', () => {
  const c = pathClip(); MP.movePathKey(c, 1, -40, 90);
  near(val(c.props.x, 1), -40); near(val(c.props.y, 1), 90); assert.equal(c.props.x.k.length, 3);
  assert.deepEqual(c.props.x.k.map((k) => k.t), [0, 1, 2]);
});
test('removing points; the last one becomes a still position', () => {
  const c = pathClip(); MP.removePathKey(c, 1); assert.equal(c.props.y.k.length, 0); near(c.props.y.v, 50);
  MP.removePathKey(c, 0); assert.equal(c.props.x.k.length, 0); near(c.props.x.v, 200);
  const s = MP.samplePath(pathClip(), val, 4); assert.equal(s.length, 5); near(s[2].x, 200);
});

test('chart table parsing: commas, tabs, colons, thousands, decimals, percent', () => {
  const r = CH.parseTable('Jan, 12\nFeb\t19.5\nMarch: 1,200\nQ4 = 7%\n\nno number here\nApril 3');
  assert.deepEqual(r.labels, ['Jan', 'Feb', 'March', 'Q4', 'April']); assert.deepEqual(r.values, [12, 19.5, 1200, 7, 3]);
  assert.equal(CH.tableText({ labels: ['a', 'b'], values: [1, 2] }), 'a, 1\nb, 2');
});
test('chart axis, numbers and grow-in timing', () => {
  assert.equal(CH.niceMax(31), 50); assert.equal(CH.niceMax(9), 10); assert.equal(CH.niceMax(180), 200); assert.equal(CH.niceMax(0.24), 0.25); assert.equal(CH.niceMax(0), 1);
  assert.equal(CH.fmtValue(1200, { prefix: '$', suffix: '' }), '$1,200'); assert.equal(CH.fmtValue(7.25, { suffix: '%' }), '7.3%');
  assert.equal(CH.itemProgress(0, 2, 0, 5), 0); assert.equal(CH.itemProgress(5, 2, 4, 5), 1);
  assert.ok(CH.itemProgress(0.6, 2, 0, 5) > CH.itemProgress(0.6, 2, 4, 5)); // later bars start later
  assert.equal(CH.itemProgress(0, 0, 3, 5), 1); // no animation
});
test('drawChart runs for every chart type', () => {
  const calls = []; const ctx = new Proxy({}, { get: (_, k) => (k === 'roundRect' ? undefined : (...a) => { calls.push(k); }), set: () => true });
  for (const type of Object.keys(CH.CHART_TYPES)) CH.drawChart(ctx, { ...CH.defaultChart(), type }, 800, 450, 0.7, 1);
  assert.ok(calls.includes('fill') && calls.includes('fillText'));
});
test('Ask AI opens the chart editor', () => {
  for (const s of ['add a bar chart', 'make a pie chart of our sales', 'add a graph']) assert.equal(parseCommand(s)[0].cmd?.id, 'chart', s);
  assert.equal(parseCommand('add captions')[0].cmd?.id, 'captions');
});

test('translations: valid, nothing empty, the new tools in Tagalog and Spanish', () => {
  const tl = JSON.parse(readFileSync(new URL('../locales/tl.json', import.meta.url), 'utf8')), es = JSON.parse(readFileSync(new URL('../locales/es.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(tl).sort(), Object.keys(es).sort());
  for (const [k, v] of [...Object.entries(tl), ...Object.entries(es)]) assert.ok(typeof v === 'string' && v.trim(), k);
  for (const k of ['Split', 'Animate', 'Magic Enhance', '📐 Frames', '📊 Chart', '🎞 Scenes', 'Edit chart', '✏ Draw', 'More', '5 · The clip toolbar', "✨ What's new"]) { assert.ok(tl[k], `tl: ${k}`); assert.ok(es[k], `es: ${k}`); }
  assert.equal(tl['Split'], 'Hatiin'); assert.equal(es['Animate'], 'Animar');
});
