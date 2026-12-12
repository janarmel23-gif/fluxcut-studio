// v2.3: Create an Animation (motion paths), Draw, Magic Write, Translate the design, device Mockups.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './helpers/dom.mjs';
installDom();
const { store } = await import('../js/core/store.js');
const { newProject, newClip } = await import('../js/core/model.js');
const { P, addKey, val } = await import('../js/core/keyframes.js');
const MP = await import('../js/core/motionPath.js');
const DR = await import('../js/engine/drawing.js');
const MW = await import('../js/ai/magicWrite.js');
const TD = await import('../js/ai/translateDesign.js');
const F = await import('../js/core/frames.js');
const { parseCommand } = await import('../js/ai/command.js');
const { APP_VERSION } = await import('../js/core/version.js');

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);
test('version is 2.x', () => assert.match(APP_VERSION, /^2\./));

test('simplifyPath: a straight steady drag becomes two keys; a stop and a corner are kept', () => {
  const line = Array.from({ length: 31 }, (_, i) => ({ t: i / 30, x: i * 10, y: 0 }));
  assert.equal(MP.simplifyPath(line, 1).length, 2);
  // same straight line, but the hand waits half-way: speed change must survive
  const pause = [...line.slice(0, 16), ...Array.from({ length: 15 }, (_, i) => ({ t: 16 / 30 + i / 30, x: 150, y: 0 })), ...line.slice(16).map((q) => ({ ...q, t: q.t + 0.5 }))];
  assert.ok(MP.simplifyPath(pause, 1).length >= 3);
  const corner = [...Array.from({ length: 11 }, (_, i) => ({ t: i / 10, x: i * 10, y: 0 })), ...Array.from({ length: 10 }, (_, i) => ({ t: 1 + (i + 1) / 10, x: 100, y: (i + 1) * 10 }))];
  const k = MP.simplifyPath(corner, 1); assert.equal(k.length, 3); assert.deepEqual([k[1].x, k[1].y], [100, 0]);
  assert.deepEqual(MP.straighten(30, 5), [30, 0]); assert.deepEqual(MP.straighten(3, -40), [0, -40]);
});

test('applyMotion writes Position keys in clip time and keeps keys outside the recording', () => {
  const c = newClip('image', { start: 10, duration: 10 });
  c.props.x = P(0); addKey(c.props.x, 1, 5); addKey(c.props.x, 9, 50);
  const orig = { x: structuredClone(c.props.x), y: structuredClone(c.props.y) };
  const samples = [{ t: 12, x: 0, y: 0 }, { t: 13, x: 100, y: 50 }, { t: 14, x: 200, y: 100 }];
  const n = MP.applyMotion(c, samples, orig);
  assert.equal(n, 2);
  assert.deepEqual(c.props.x.k.map((k) => k.t), [1, 2, 4, 9]);
  near(val(c.props.x, 3), 100); near(val(c.props.y, 3), 50);
});

test('drawing: lengths, reveal, eraser hit test, thinning', () => {
  const s = { tool: 'pen', width: 10, pts: [[0, 0], [30, 40], [30, 100]] };
  near(DR.strokeLength(s), 110); near(DR.drawingLength([s, s]), 220);
  near(DR.revealAt({ reveal: 2 }, 1), 0.5); near(DR.revealAt({ reveal: 0 }, 0), 1);
  assert.deepEqual(DR.strokesNear([s, { tool: 'pen', width: 4, pts: [[500, 500]] }], [15, 20], 3), [0]); // on the segment between two points
  assert.deepEqual(DR.strokesNear([s], [200, 200], 3), []);
  const many = Array.from({ length: 100 }, (_, i) => [i * 0.3, 0]);
  const thin = DR.thinPoints(many, 1.5); assert.ok(thin.length < 30); assert.deepEqual(thin[0], [0, 0]); assert.deepEqual(thin.at(-1), many.at(-1));
});

test('Magic Write (built-in): topic, five different options, tones and Tagalog', async () => {
  assert.equal(MW.topicOf('make a title about our beach trip to Palawan'), 'beach trip to Palawan');
  assert.equal(MW.topicOf('write "Mabuhay Café" opening'), 'Mabuhay Café');
  const o = MW.writeRules('coffee shop opening', { kind: 'title', tone: 'bold' });
  assert.equal(o.length, 5); assert.equal(new Set(o).size, 5); assert.ok(o.some((x) => x.includes('COFFEE SHOP OPENING')));
  const tl = MW.writeRules('kaarawan ni Lola', { kind: 'caption', lang: 'tl', n: 3 }); assert.equal(tl.length, 3); assert.ok(tl.every((x) => /kaarawan ni lola/i.test(x)));
  assert.notDeepEqual(MW.writeRules('a', { seed: 1 }), MW.writeRules('a', { seed: 2 }));
  const r = await MW.magicWrite('travel vlog', { kind: 'hook', provider: 'rules' }); assert.equal(r.provider, 'built-in'); assert.equal(r.options.length, 5);
});

test('Translate design: collects titles and captions; caption words keep their time span', () => {
  const p = newProject('t'); store.load(p);
  const a = newClip('text', { text: { content: 'Hello\nWorld' } }), b = newClip('caption', { duration: 4 }); b.caption.words = [{ text: 'good', start: 0, end: 0.5 }, { text: 'morning', start: 0.5, end: 1.2 }];
  p.clips[a.id] = a; p.clips[b.id] = b;
  const items = TD.designTexts(p);
  assert.deepEqual(items.find((i) => i.clipId === a.id).lines, ['Hello', 'World']); assert.deepEqual(items.find((i) => i.caption).lines, ['good morning']);
  const w = TD.respreadWords(b.caption.words, 'magandang umaga po');
  assert.equal(w.length, 3); near(w[0].start, 0); near(w.at(-1).end, 1.2); assert.equal(w[1].text, 'umaga');
});

test('device mockups: the screen fits the frame; setDevice / remove; insertMockup is one undo step', () => {
  const p = newProject('m'); store.load(p); p.assets.img = { id: 'img', kind: 'image', name: 'a.jpg', width: 1000, height: 2000 };
  for (const k of Object.keys(F.DEVICES)) { const b = F.deviceBox(k, 1920, 1080); assert.ok(b.w <= 1920 * 0.8 && b.h <= 1080, k); near(b.w / b.h, F.DEVICES[k].aspect, 0.02); }
  const id = F.insertMockup('phone', { assetId: 'img' }); const c = store.project.clips[id];
  assert.equal(c.frame.device, 'phone'); assert.equal(c.type, 'image'); assert.equal(store.undoStack.at(-1).label, 'Add Phone mockup');
  F.setDevice(id, 'laptop', { color: 'light' }); assert.equal(store.project.clips[id].frame.device, 'laptop'); assert.equal(store.project.clips[id].frame.deviceColor, 'light');
  F.setDevice(id, null); assert.equal(store.project.clips[id].frame.device, undefined);
  store.undo(); store.undo(); store.undo(); assert.equal(Object.keys(store.project.clips).length, 0);
});

test('Ask AI: write, draw, mockup, translate the design', () => {
  assert.equal(parseCommand('write a title about our beach trip')[0].cmd?.id, 'magicwrite');
  assert.equal(parseCommand('draw on the video')[0].cmd?.id, 'draw');
  assert.equal(parseCommand('put it in a laptop mockup')[0].cmd?.id, 'mockup');
  assert.equal(parseCommand('translate the whole design to spanish')[0].cmd?.id, 'translatedesign');
  assert.equal(parseCommand('translate the captions to tagalog')[0].cmd?.id, 'translate');
});
