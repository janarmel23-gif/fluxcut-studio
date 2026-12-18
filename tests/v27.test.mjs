// v2.7 AI Agent: media report rules, checkpoints, AI history, timeline co-pilot, keyword captions, media folders,
// platform versions, the new editing styles and the Ask AI routes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './helpers/dom.mjs';
installDom();
globalThis.IntersectionObserver ||= class { observe() {} unobserve() {} disconnect() {} };
const { store } = await import('../js/core/store.js');
const { newProject, newClip, clipEnd } = await import('../js/core/model.js');
const { mainTrack } = await import('../js/core/connect.js');
const R = await import('../js/ai/mediaReport.js');
const CP = await import('../js/core/checkpoints.js');
const CO = await import('../js/ai/copilot.js');
const K = await import('../js/core/keywords.js');
const B = await import('../js/core/bins.js');
const PF = await import('../js/ui/platforms.js');
const { ED_STYLES, styleFromText, defaultSkills } = await import('../js/ai/editorSkills.js');
const { parseCommand } = await import('../js/ai/command.js');
const { planFromInstruction } = await import('../js/ui/agentPanel.js');
const { APP_VERSION } = await import('../js/core/version.js');
const { NEWS } = await import('../js/ui/whatsNew.js');
const { PANELS } = await import('../js/core/layout.js');

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);

test('version 2.7.0, What\'s new and the AI Agent panel', () => {
  assert.ok(+APP_VERSION.split('.')[1] >= 7); assert.ok(NEWS.some((n) => n[0] === '2.7'));
  assert.equal(PANELS[1], 'agent');
});

// ── media report ──
test('stretches: black / blurry runs of at least the minimum length', () => {
  const s = [0, 0.5, 1, 1.5, 2, 2.5, 3].map((t, i) => ({ t, bright: [0.5, 0.01, 0.01, 0.02, 0.5, 0.01, 0.01][i] }));
  assert.deepEqual(R.stretches(s, (q) => q.bright < 0.045), [[0.5, 2], [2.5, 3.5]]);
  assert.deepEqual(R.stretches(s, (q) => q.bright < 0.045, 1.2), [[0.5, 2]]);
});
test('duplicates: near-identical frame hashes group, different ones do not', () => {
  const g1 = Array.from({ length: 72 }, (_, i) => (i * 37) % 255), g2 = g1.map((v, i) => (i === 5 ? v + 1 : v)), g3 = g1.map((v) => 255 - v);
  const h1 = R.dHash(g1), h2 = R.dHash(g2), h3 = R.dHash(g3);
  assert.equal(h1.length, 16); assert.ok(R.hamming(h1, h2) <= 2); assert.ok(R.hamming(h1, h3) > 30);
  assert.deepEqual(R.duplicateGroups({ a: h1, b: h2, c: h3 }), [['a', 'b']]);
});
test('clipping: counts runs of full-scale samples, not single peaks', () => {
  const ch = new Float32Array(100); ch[10] = 1; ch.set([1, 1, 1, 1], 30); ch.set([-1, -1, -1], 60);
  assert.equal(R.countClipping(ch), 2);
});
test('roles: names first, then speech', () => {
  assert.equal(R.roleOf({ kind: 'image', name: 'Company LOGO.png' }), 'logo');
  assert.equal(R.roleOf({ kind: 'audio', name: 'whoosh.wav', duration: 1 }), 'sfx');
  assert.equal(R.roleOf({ kind: 'audio', name: 'narration take 2.m4a', duration: 90 }), 'voiceover');
  assert.equal(R.roleOf({ kind: 'audio', name: 'song.mp3', duration: 180 }), 'music');
  assert.equal(R.roleOf({ kind: 'video', name: 'drone shot.mp4', duration: 20 }), 'broll');
  assert.equal(R.roleOf({ kind: 'video', name: 'a.mp4', duration: 20 }), 'main'); // not analysed yet
  assert.equal(R.roleOf({ kind: 'video', name: 'a.mp4', duration: 20 }, null, { hasSpeechLike: true, speech: [[0, 15]] }), 'main');
  assert.equal(R.roleOf({ kind: 'video', name: 'a.mp4', duration: 20 }, null, { hasSpeechLike: false, speech: [] }), 'broll');
});

// ── checkpoints and history ──
test('checkpoint snapshot restores the edit and keeps media imported since', () => {
  const p = newProject('cp'); p.assets.a = { id: 'a', kind: 'video', name: 'a.mp4', videoAnalysis: { big: 1 } };
  const V = mainTrack(p), c = newClip('video', { assetId: 'a', trackId: V.id, start: 0, duration: 3 }); p.clips[c.id] = c;
  const snap = CP.snapshotOf(p); assert.equal(snap.assets.a.videoAnalysis, undefined); // analysis is not copied
  delete p.clips[c.id]; p.assets.b = { id: 'b', kind: 'image', name: 'b.jpg' };
  CP.applySnapshot(p, snap);
  assert.ok(p.clips[c.id]); assert.ok(p.assets.b); assert.deepEqual(p.assets.a.videoAnalysis, { big: 1 });
});
test('prune keeps the newest and drops automatic checkpoints first', () => {
  const list = Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, at: i, auto: i % 2 === 0 }));
  const out = CP.prune(list, 4);
  assert.equal(out.length, 4); assert.ok(out.every((c) => c.id !== 'c0' && c.id !== 'c2')); assert.equal(out[0].id, 'c5');
});
test('AI history is kept with the project, outside undo', () => {
  store.load(newProject('h'));
  const c = newClip('text', { trackId: store.project.tracks[0].id, start: 0, duration: 2 });
  CP.logAI('editor', 'Cut on the beat'); store.commit('add', (p) => { p.clips[c.id] = c; });
  store.undo(); assert.equal(CP.aiHistory().length, 1); assert.equal(CP.aiHistory()[0].who, 'editor');
  for (let i = 0; i < CP.MAX_HISTORY + 5; i++) CP.logAI('agent', `x${i}`);
  assert.equal(CP.aiHistory().length, CP.MAX_HISTORY);
});

// ── timeline co-pilot ──
test('clip references in plain words', () => {
  assert.deepEqual(CO.clipRef('remove the third clip'), { idx: 3 });
  assert.deepEqual(CO.clipRef('delete clip 2'), { idx: 2 });
  assert.deepEqual(CO.clipRef('shorten the 4th shot'), { idx: 4 });
  assert.deepEqual(CO.clipRef('shorten the introduction'), { idx: 1 });
  assert.deepEqual(CO.clipRef('trim the ending'), { last: 1 });
  assert.deepEqual(CO.clipRef('mute the second to last clip'), { last: 2 });
  assert.deepEqual(CO.clipRef('slow this clip down'), { here: true });
  assert.equal(CO.clipRef('add music'), null);
  assert.deepEqual(CO.amountOf('by 2 seconds'), { by: 2 }); assert.deepEqual(CO.amountOf('to 3.5 s'), { to: 3.5 });
});
test('co-pilot requests', () => {
  const P = CO.copilotParse;
  assert.equal(P('remove the third clip').action, 'remove');
  assert.deepEqual(P('move this clip after the introduction'), { action: 'move', ref: { here: true }, where: 'after', ref2: { idx: 1 } });
  assert.equal(P('move the last clip to the start').where, 'start');
  assert.deepEqual(P('shorten the introduction by 2 s'), { action: 'shorten', ref: { idx: 1 }, amount: { by: 2 } });
  assert.equal(P('swap the first and third clip').action, 'swap');
  assert.equal(P('add more b-roll').action, 'broll');
  assert.equal(P('synchronize the mp3 with the video').action, 'syncMusic');
  assert.equal(P('add a cinematic ending').action, 'ending');
  assert.equal(P('find the best scenes').action, 'best');
  assert.equal(P('remove blurry shots').action, 'unusable');
  assert.equal(P('play clip 2 at 2x speed').speed, 2);
  assert.deepEqual(P('make it brighter'), { action: 'look', ref: { it: true }, look: 'brighter' }); // v2.8: a follow-up (or the whole video)
  assert.equal(P('add captions'), null);
});
function storyline() {
  const p = newProject('co'); store.load(p); store.ui.magnetic = false;
  p.assets.img = { id: 'img', kind: 'image', name: 'a.jpg', width: 1600, height: 1200 };
  const V = mainTrack(p), T = p.tracks.find((t) => t.kind === 'text');
  const add = (type, track, start, dur, name) => { const c = newClip(type, { assetId: type === 'image' ? 'img' : undefined, trackId: track.id, start, duration: dur, name }); p.clips[c.id] = c; return c; };
  const s = [add('image', V, 0, 3, 's1'), add('image', V, 3, 2, 's2'), add('image', V, 5, 4, 's3'), add('image', V, 9, 3, 's4')];
  const t2 = add('text', T, 3.2, 1.5, 'title2');
  store.load(p); return { s, t2 };
}
test('resolve: the selection first (a title selects its shot), then the playhead', async () => {
  const { s, t2 } = storyline(); const shots = (await import('../js/core/scenes.js')).scenesOf(store.project);
  assert.equal(CO.resolve({ here: true }, shots, { selectedId: t2.id, time: 0 }), 1);
  assert.equal(CO.resolve({ here: true }, shots, { selectedId: null, time: 6 }), 2);
  assert.equal(CO.resolve({ last: 1 }, shots), 3); assert.equal(CO.resolve({ idx: 9 }, shots), -1);
  void s;
});
test('co-pilot edits the timeline: remove, move, shorten, swap (all undoable)', async () => {
  const { s, t2 } = storyline(); const c = () => store.project.clips;
  assert.match(await CO.copilotRun('remove the third clip'), /Removed shot 3/);
  assert.equal(c()[s[2].id], undefined); near(c()[s[3].id].start, 5);
  store.undo(); near(c()[s[3].id].start, 9);
  assert.match(await CO.copilotRun('move the last clip to the start'), /position 1/);
  near(c()[s[3].id].start, 0); near(c()[s[0].id].start, 3);
  store.undo();
  assert.match(await CO.copilotRun('shorten the second clip by 1 s'), /2\.0 s to 1\.0 s/);
  near(c()[s[1].id].duration, 1); near(c()[s[2].id].start, 4); near(c()[t2.id].start + c()[t2.id].duration, 4); // the title stays inside its shot
  store.undo();
  store.select([s[1].id]);
  assert.match(await CO.copilotRun('move this clip after the third clip'), /position 3/);
  near(c()[s[2].id].start, 3); near(c()[s[1].id].start, 7); near(c()[t2.id].start, 7.2); // the title went along
  store.undo();
  await CO.copilotRun('swap the first and last clip');
  near(c()[s[3].id].start, 0); near(clipEnd(c()[s[0].id]), 12);
  assert.match(await CO.copilotRun('make it brighter'), /^Brightened (shot \d|all \d+ shots)\.$/); // v2.8: looks work too
  await assert.rejects(CO.copilotRun('remove the ninth clip'), /4 shots/);
  assert.match(await CO.copilotRun('remove the first clip', { confirm: async () => false }), /Kept/);
});

test('removing or shortening a shot: music and adjustment layers end with the picture (one undo step)', async () => {
  const { s } = storyline(); const p = store.project;
  const A = p.tracks.find((t) => t.kind === 'audio'), FX = p.tracks[0];
  const music = newClip('audio', { trackId: A.id, start: 0, duration: 12, name: 'song' }); const adj = newClip('adjustment', { trackId: FX.id, start: 0, duration: 12 }); const short = newClip('audio', { trackId: A.id, start: 1, duration: 2, name: 'whoosh' });
  store.commit('add', (pp) => { pp.clips[music.id] = music; pp.clips[adj.id] = adj; pp.clips[short.id] = short; });
  const undoAt = store.undoStack.length, c = () => store.project.clips;
  assert.match(await CO.copilotRun('remove the third clip'), /music now ends with the picture/);
  near(CO.pictureEnd(store.project), 8); near(clipEnd(c()[music.id]), 8); near(clipEnd(c()[adj.id]), 8); near(c()[short.id].duration, 2);
  assert.ok(c()[music.id].audio.fadeOut >= 1.5);
  assert.equal(store.undoStack.length, undoAt + 1); store.undo(); near(clipEnd(c()[music.id]), 12); assert.ok(c()[s[2].id]);
  await CO.copilotRun('shorten the last clip by 1 s'); near(clipEnd(c()[music.id]), 11);
  store.undo(); await CO.copilotRun('lengthen the first clip by 1 s'); near(clipEnd(c()[music.id]), 12); // longer edit: music is not stretched
});

// ── keyword captions ──
test('caption keywords: numbers, names, emphasis and long words; never small words', () => {
  const w = 'we saved 50% on the amazing Boracay trip and it was unforgettable'.split(' ');
  const f = K.keywordFlags(w);
  const on = w.filter((_, i) => f[i]);
  assert.ok(on.includes('50%')); assert.ok(on.includes('Boracay'));
  assert.ok(!on.includes('the') && !on.includes('we') && !on.includes('it'));
  assert.ok(on.length <= Math.ceil(w.length / 3));
  assert.ok(K.isKeyword(['try', 'fluxcut', 'today'], 1, ['FluxCut']));
  assert.ok(!K.isKeyword(['Hello.', 'The', 'end'], 1)); // capital after a full stop is not a name
});

// ── media folders ──
test('folders inside folders: paths, descendants, delete moves things up', () => {
  const p = newProject('b'); p.assets.a = { id: 'a', kind: 'video', name: 'a.mp4' };
  const d1 = B.ensureBinPath(p, 'Trip/Day 1'), again = B.ensureBinPath(p, 'Trip\\Day 1'), trip = p.bins.find((b) => b.name === 'Trip').id;
  assert.equal(d1, again); assert.equal(p.bins.length, 2); assert.deepEqual(B.binPath(p.bins, d1), ['Trip', 'Day 1']);
  assert.ok(B.descendants(p.bins, trip).has(d1)); assert.equal(B.ensureBinPath(p, ''), null);
  p.assets.a.bin = d1; B.removeBin(p, d1); assert.equal(p.assets.a.bin, trip); assert.equal(p.bins.length, 1);
});
test('sort into folders by role, leaving media already in a folder', () => {
  const p = newProject('s');
  Object.assign(p.assets, { v: { id: 'v', kind: 'video', name: 'v.mp4' }, m: { id: 'm', kind: 'audio', name: 'song.mp3', duration: 200 }, x: { id: 'x', kind: 'audio', name: 'whoosh.wav', duration: 1 }, l: { id: 'l', kind: 'image', name: 'logo.png', bin: 'keep' } });
  const n = B.sortIntoFolders(p, (a) => R.roleOf(a));
  assert.equal(n, 3); const name = (id) => p.bins.find((b) => b.id === p.assets[id].bin)?.name;
  assert.equal(name('v'), B.SORT_FOLDERS.main); assert.equal(name('m'), B.SORT_FOLDERS.music); assert.equal(name('x'), B.SORT_FOLDERS.sfx); assert.equal(p.assets.l.bin, 'keep');
});

// ── platform versions ──
test('platform versions: same-shape platforms share one; cutting to length', () => {
  assert.deepEqual(PF.versionGroups(['youtube', 'shorts', 'tiktok', 'reels']), [['youtube'], ['shorts', 'tiktok'], ['reels']]);
  const p = newProject('pf'), V = mainTrack(p);
  const a = newClip('image', { trackId: V.id, start: 0, duration: 50 }), b = newClip('image', { trackId: V.id, start: 50, duration: 30 }), c = newClip('image', { trackId: V.id, start: 80, duration: 10 });
  Object.assign(p.clips, { [a.id]: a, [b.id]: b, [c.id]: c }); p.markers = [{ id: 'm', time: 70 }];
  PF.cutToLength(p, 60);
  assert.equal(p.clips[c.id], undefined); near(p.clips[b.id].duration, 10); assert.equal(p.markers.length, 0);
});

// ── styles and the agent's plan ──
test('Documentary, Podcast, Corporate and YouTube styles', () => {
  for (const k of ['documentary', 'podcast', 'corporate', 'youtube']) assert.ok(ED_STYLES[k], k);
  assert.equal(styleFromText('make a short documentary'), 'documentary');
  assert.equal(styleFromText('edit my podcast episode'), 'podcast');
  assert.equal(styleFromText('company onboarding video'), 'corporate');
  assert.equal(styleFromText('a youtube video'), 'youtube');
  assert.equal(styleFromText('cinematic travel film'), 'travel'); // earlier words still win
  assert.ok(defaultSkills('podcast').has('captions')); assert.ok(!defaultSkills('podcast').has('transitions'));
});
test('the agent plans before it edits: style, shape, length and steps', () => {
  const p = newProject('My Podcast'); store.load(p);
  p.assets.v = { id: 'v', kind: 'video', name: 'ep1.mp4', duration: 600, width: 1920, height: 1080 };
  const plan = planFromInstruction('edit my video into a 60 s vertical documentary with captions');
  assert.equal(plan.style, 'documentary'); assert.equal(plan.aspect, '9:16'); assert.equal(plan.dur, 60);
  assert.equal(plan.steps[0].id, 'cut'); assert.equal(plan.steps[1].id, 'clean');
  assert.ok(plan.steps.some((s) => s.id === 'captions'));
});

// ── Ask AI routes ──
test('Ask AI: agent commands and the co-pilot, without stealing older commands', () => {
  const id = (t) => parseCommand(t)[0].cmd?.id;
  assert.equal(id('analyze my media'), 'analyzemedia');
  assert.equal(id('make versions for every platform'), 'platforms');
  assert.equal(id('save a checkpoint'), 'checkpoint');
  assert.equal(id('restore a previous version'), 'restorecp');
  assert.equal(id('sort my media into folders'), 'sortmedia');
  assert.equal(id('remove the third clip'), 'copilot');
  assert.equal(id('shorten the introduction'), 'copilot');
  assert.notEqual(id('add captions in karaoke style'), 'copilot');
  assert.notEqual(id('mute the music'), 'copilot');
  assert.notEqual(id('auto edit a folder'), 'copilot');
});
