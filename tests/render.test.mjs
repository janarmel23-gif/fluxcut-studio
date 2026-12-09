// Golden-frame test: renders a small project (solids, a transition, a keyframed + blended + masked
// shape, a title) with a recording canvas and compares the display list with tests/golden/render.json.
// After an intended renderer change: UPDATE_GOLDEN=1 npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { installDom, fakeCanvas, resetLog, takeLog } from './helpers/dom.mjs';
installDom();
const { newProject, newClip, newEffect } = await import('../js/core/model.js');
const { P, addKey } = await import('../js/core/keyframes.js');
const { renderFrame } = await import('../js/engine/renderer.js');

const GOLDEN = new URL('./golden/render.json', import.meta.url);

function scene() {
  const p = newProject('golden');
  Object.assign(p.settings, { width: 320, height: 180, fps: 30, background: '#101018' });
  const T1 = p.tracks.find((t) => t.name === 'T1'), V2 = p.tracks.find((t) => t.name === 'V2'), V1 = p.tracks.find((t) => t.name === 'V1');
  const add = (c) => (p.clips[c.id] = c);
  add(newClip('solid', { trackId: V1.id, start: 0, duration: 2, color: '#203080' }));
  const b = add(newClip('solid', { trackId: V1.id, start: 2, duration: 2, color: '#a03020' })); b.transitionIn = { type: 'dissolve', duration: 1 };
  const s = add(newClip('shape', { trackId: V2.id, start: 0, duration: 4, shape: { kind: 'rect', fill: '#33cc99', w: 120, h: 60, radius: 8 } }));
  s.props.x = P(-80); addKey(s.props.x, 0, -80, 'linear'); addKey(s.props.x, 4, 80, 'linear');
  s.props.rotation = P(15); s.props.opacity = P(80); s.blend = 'screen';
  const blur = newEffect('gaussianBlur'); blur.params.radius = P(3); s.effects.push(blur);
  const mask = newEffect('mask'); s.effects.push(mask);
  add(newClip('text', { trackId: T1.id, start: 1, duration: 2, text: { content: 'Golden', size: 40, animIn: 'none', animOut: 'none' } }));
  return p;
}

test('golden frame display list', () => {
  const p = scene();
  resetLog();
  const out = fakeCanvas(320, 180);
  const frames = {};
  for (const t of [0.5, 1.6, 2.0, 3.5]) { renderFrame(out, p, t, { exact: true }); frames[t] = takeLog(); }
  const digest = createHash('sha256').update(JSON.stringify(frames)).digest('hex');
  // sanity: the compositor really drew things in the right order
  const f = frames[2.0].join('\n');
  assert.match(frames[0.5][0] ?? '', /setTransform|fillStyle/);
  assert.ok(frames[2.0].some((l) => l.includes('"screen"')), 'blend mode applied');
  assert.ok(f.includes('blur('), 'blur effect ran');
  if (process.env.UPDATE_GOLDEN || !existsSync(GOLDEN)) {
    mkdirSync(new URL('./golden/', import.meta.url), { recursive: true });
    writeFileSync(GOLDEN, JSON.stringify({ digest, frames }, null, 1));
    return;
  }
  const g = JSON.parse(readFileSync(GOLDEN, 'utf8'));
  if (g.digest !== digest) {
    for (const t of Object.keys(g.frames)) {
      const a = g.frames[t], b = frames[t] || []; const i = a.findIndex((l, k) => l !== b[k]);
      if (i >= 0 || a.length !== b.length) assert.fail(`frame t=${t} differs at op ${i}: expected ${a[i]} got ${b[i]} (UPDATE_GOLDEN=1 to accept)`);
    }
  }
  assert.equal(digest, g.digest);
});

test('transparent render skips the background fill', () => {
  const p = scene();
  resetLog();
  const out = fakeCanvas(320, 180);
  renderFrame(out, p, 0.5, { exact: true, transparent: true });
  const l = takeLog();
  assert.ok(!l.slice(0, 8).some((x) => x.includes('fillStyle="#101018"')), 'no background colour');
  assert.ok(l.slice(0, 8).some((x) => x.includes('clearRect')), 'cleared instead');
});
