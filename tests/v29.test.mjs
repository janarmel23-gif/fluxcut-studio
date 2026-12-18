// v2.8 Smarter Agent and v2.9 Ready to Publish: media pick, the wider co-pilot (looks, text, fades, ranges, content,
// follow-ups, undo), editing by what is said, Stop mid-step, storyboard music, export check, voice text, compare
// parts, recipes and the Ask AI routes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './helpers/dom.mjs';
installDom();
globalThis.IntersectionObserver ||= class { observe() {} unobserve() {} disconnect() {} };
const { store } = await import('../js/core/store.js');
const { newProject, newClip, clipEnd, newTrack } = await import('../js/core/model.js');
const { mainTrack } = await import('../js/core/connect.js');
const CO = await import('../js/ai/copilot.js');
const FIND = await import('../js/ai/copilotFind.js');
const MP = await import('../js/ai/mediaPick.js');
const PRE = await import('../js/engine/preflight.js');
const CP = await import('../js/core/checkpoints.js');
const SC = await import('../js/core/scenes.js');
const { cleanTranscript } = await import('../js/ai/voiceInput.js');
const { parseCommand } = await import('../js/ai/command.js');
const { planFromInstruction, recipeFromPlan, planFromRecipe } = await import('../js/ui/agentPanel.js');
const { APP_VERSION, RELEASE_NAME } = await import('../js/core/version.js');
const { NEWS } = await import('../js/ui/whatsNew.js');

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);
const P = CO.copilotParse;
/** Four shots 0–3, 3–5, 5–9, 9–12 (s1…s4), a title over shot 2 and, optionally, music 0–12. */
function storyline({ music = false } = {}) {
  const p = newProject('v29'); store.load(p); store.ui.magnetic = false; CO.copilotMemo.clear();
  p.assets.img = { id: 'img', kind: 'image', name: 'a.jpg', width: 1600, height: 1200 };
  const V = mainTrack(p), T = p.tracks.find((t) => t.kind === 'text'), A = p.tracks.find((t) => t.kind === 'audio');
  const add = (type, track, start, dur, name) => { const c = newClip(type, { assetId: type === 'image' ? 'img' : undefined, trackId: track.id, start, duration: dur, name }); p.clips[c.id] = c; return c; };
  const s = [add('image', V, 0, 3, 's1'), add('image', V, 3, 2, 's2'), add('image', V, 5, 4, 's3'), add('image', V, 9, 3, 's4')];
  const t2 = add('text', T, 3.2, 1.5, 'title2'); t2.text.content = 'Old';
  const m = music ? add('audio', A, 0, 12, 'song') : null;
  store.load(p); return { s, t2, m, c: () => store.project.clips };
}

test('version 2.9.0 “Ready to Publish”, with 2.8 and 2.9 in What’s new', () => {
  assert.equal(APP_VERSION, '2.9.0'); assert.equal(RELEASE_NAME, 'Ready to Publish');
  assert.equal(NEWS[0][0], '2.9'); assert.equal(NEWS[1][0], '2.8');
});

// ── 2.8 · media pick ──
test('topic: the subject of a request, without the edit words', () => {
  assert.equal(MP.topicOf('edit my wedding video into a 60 s documentary'), 'wedding');
  assert.equal(MP.topicOf('make a vertical reel of our Boracay trip'), 'boracay trip');
  assert.equal(MP.topicOf('edit my video'), '');
  assert.ok(MP.mentions('Wedding_Ceremony_01.mp4', 'wedding')); assert.ok(MP.mentions('the cakes', 'cake')); assert.ok(!MP.mentions('parking.mp4', 'wedding'));
});
function mediaProject() {
  const p = newProject('pick');
  const a = (id, kind, name, extra = {}) => (p.assets[id] = { id, kind, name, duration: kind === 'image' ? 0 : 10, ...extra });
  a('w', 'video', 'ceremony.mp4'); a('c', 'image', 'cake.jpg'); a('k', 'video', 'parking.mp4'); a('d', 'video', 'ceremony copy.mp4'); a('b', 'video', 'dark.mp4');
  a('s', 'audio', 'song.mp3', { duration: 180 }); a('x', 'audio', 'whoosh.wav', { duration: 1 }); a('l', 'image', 'logo.png');
  const report = { items: [{ id: 'd', dupOf: 'w', flags: ['duplicate'], duration: 10 }, { id: 'b', black: [[0, 9]], flags: ['black'], duration: 10 }, { id: 's', role: 'music', bpm: 120 }, { id: 'x', role: 'sfx' }, { id: 'l', role: 'logo', flags: [] }, { id: 'w', scenes: 3, flags: [], duration: 10 }] };
  return { p, report };
}
test('media pick: use / skip with a reason for every file (content scorer injected)', async () => {
  const { p, report } = mediaProject();
  const sim = { w: 0.31, c: 0.30, k: 0.17, d: 0.31, b: 0.1, l: 0.1 };
  const r = await MP.scoreMedia('edit my wedding video', { p, report, scorer: () => async (a) => sim[a.id] });
  const by = Object.fromEntries(r.items.map((x) => [x.id, x]));
  assert.equal(r.topic, 'wedding');
  assert.ok(by.w.use && /looks like “wedding”/.test(by.w.why) && /3 scenes/.test(by.w.why));
  assert.ok(by.c.use);
  assert.ok(!by.k.use && /doesn’t look like/.test(by.k.why));
  assert.ok(!by.d.use && /duplicate of ceremony\.mp4/.test(by.d.why));
  assert.ok(!by.b.use && /mostly black/.test(by.b.why));
  assert.ok(by.s.use && /120 BPM/.test(by.s.why)); assert.ok(!by.x.use && /sound effect/.test(by.x.why)); assert.ok(!by.l.use && /logo/.test(by.l.why));
  assert.equal(MP.pickSummary(r), 'Will use 3 · will skip 5');
});
test('media pick: a name match keeps a file the picture model misses; no model → quality only, said honestly', async () => {
  const { p, report } = mediaProject(); p.assets.k.name = 'wedding parking.mp4';
  const r = await MP.scoreMedia('edit my wedding video', { p, report, scorer: () => async (a) => (a.id === 'w' ? 0.31 : 0.12) });
  assert.ok(r.items.find((x) => x.id === 'k').use);
  const r2 = await MP.scoreMedia('edit my wedding video', { p, report, scorer: () => { throw new Error('offline'); } });
  assert.match(r2.note, /Couldn’t use the image model \(offline\)/); assert.ok(r2.items.find((x) => x.id === 'c').use);
  const r3 = await MP.scoreMedia('edit my video', { p, report, content: false }); assert.match(r3.note, /No subject/);
});
test('media pick never skips every picture', async () => {
  const { p, report } = mediaProject();
  const r = await MP.scoreMedia('edit my volcano video', { p, report, scorer: () => async () => 0.1 });
  assert.equal(r.items.filter((x) => x.use && (x.kind === 'video' || x.kind === 'image')).length, 2);
});

// ── 2.8 · co-pilot phrases ──
test('co-pilot understands looks, text, fades, ranges, content, footage choice, follow-ups and undo', () => {
  assert.deepEqual(P('make the third clip warmer'), { action: 'look', ref: { idx: 3 }, look: 'warmer' });
  assert.deepEqual(P('black and white on this clip'), { action: 'look', ref: { here: true }, look: 'bw' });
  assert.deepEqual(P('add a zoom to clip 2'), { action: 'look', ref: { idx: 2 }, look: 'zoom' });
  assert.deepEqual(P('remove the effects from clip 3'), { action: 'look', ref: { idx: 3 }, look: 'reset', only: null });
  assert.deepEqual(P('change the text on clip 4 to Happy Birthday Mia'), { action: 'text', ref: { idx: 4 }, value: 'Happy Birthday Mia' });
  assert.deepEqual(P('make the intro louder'), { action: 'louder', ref: { idx: 1 } });
  assert.deepEqual(P('fade out the ending'), { action: 'fade', ref: { last: 1 }, which: 'out' });
  assert.deepEqual(P('cut from 0:10 to 0:15'), { action: 'cutRange', range: { a: 10, b: 15 } });
  assert.deepEqual(P('delete the first 3 seconds'), { action: 'cutRange', range: { a: 0, b: 3 } });
  assert.deepEqual(P('trim the last 2 seconds'), { action: 'cutRange', range: { fromEnd: 2 } });
  assert.deepEqual(P('speed up 1:00–1:20'), { action: 'speedRange', range: { a: 60, b: 80 }, speed: 2 });
  assert.deepEqual(P('remove the beach shot'), { action: 'remove', ref: { content: 'beach' } });
  assert.deepEqual(P('move the shot of the dog to the end'), { action: 'move', ref: { content: 'dog' }, where: 'end', ref2: null });
  assert.deepEqual(P('delete the part where she says hello'), { action: 'remove', ref: { said: 'hello' } });
  assert.deepEqual(P('use only the wedding clips'), { action: 'useOnly', topic: 'wedding' });
  assert.deepEqual(P("don't use the blurry ones"), { action: 'unusable' });
  assert.deepEqual(P('skip the parking lot clips'), { action: 'dontUse', topic: 'parking lot' });
  assert.deepEqual(P('make it shorter'), { action: 'shorten', ref: { it: true }, amount: null });
  assert.deepEqual(P('make the video shorter by 10 s'), { action: 'shorten', ref: { all: true }, amount: { by: 10 } });
  assert.deepEqual(P('undo that'), { action: 'undo' });
  assert.equal(P('the third clip is nice'), null);
  assert.equal(P('add a cinematic ending').action, 'ending'); // 2.7 still works
});
test('resolve: “it” is the clip just edited, else the selection, else the whole video', () => {
  const { s } = storyline(); const shots = SC.scenesOf(store.project);
  assert.equal(CO.resolve({ it: true }, shots, {}), CO.WHOLE);
  assert.equal(CO.resolve({ it: true }, shots, { selectedId: s[2].id }), 2);
  assert.equal(CO.resolve({ it: true }, shots, { selectedId: s[2].id, memoId: s[1].id }), 1);
  assert.equal(CO.resolve({ all: true }, shots, {}), CO.WHOLE);
});

// ── 2.8 · co-pilot edits ──
test('looks on one clip, on the whole video, and removing them (one undo step each)', async () => {
  const { s, c } = storyline(); const n0 = store.undoStack.length;
  assert.equal(await CO.copilotRun('make the third clip warmer'), 'Warmed up shot 3.');
  assert.equal(c()[s[2].id].effects.find((f) => f.type === 'color').params.temperature.v, 20);
  await CO.copilotRun('black and white on clip 2'); assert.ok(c()[s[1].id].effects.some((f) => f.type === 'bwFx'));
  assert.equal(await CO.copilotRun('make my video brighter'), 'Brightened all 4 shots.');
  assert.ok(s.every((x) => c()[x.id].effects.find((f) => f.type === 'color').params.brightness.v === 12));
  assert.match(await CO.copilotRun('remove the effects from clip 2'), /Removed the looks and effects from shot 2/);
  const e2 = c()[s[1].id].effects; assert.ok(!e2.some((f) => f.type === 'bwFx')); assert.equal(e2.find((f) => f.type === 'color').params.brightness.v, 0);
  assert.equal(store.undoStack.length, n0 + 4);
  assert.match(await CO.copilotRun('undo that'), /^Undid “Remove looks”/); assert.ok(c()[s[1].id].effects.some((f) => f.type === 'bwFx'));
});
test('follow-ups: “make it shorter” after an edit means that clip; with no context, the whole video', async () => {
  const { s, t2, m, c } = storyline({ music: true });
  const T = store.project.tracks.find((t) => t.kind === 'text'), end = newClip('text', { trackId: T.id, start: 10, duration: 2 }); // over the last shot, not inside it
  store.commit('end title', (p) => { p.clips[end.id] = end; p.clips[end.id].start = 8; p.clips[end.id].duration = 3; });
  assert.match(await CO.copilotRun('make it shorter'), /whole video from 12\.0 s to 9\.6 s/);
  near(clipEnd(c()[s[3].id]), 9.6); near(c()[s[1].id].duration, 1.6); assert.ok(c()[s[0].id].start === 0);
  near(c()[t2.id].start, 2.4 + 0.16); near(c()[end.id].start, 6.4); near(clipEnd(c()[end.id]), 8.8); near(clipEnd(c()[m.id]), 9.6); // titles move with the shots; music ends with them
  store.undo();
  await CO.copilotRun('lengthen clip 2 by 1 s'); near(c()[s[1].id].duration, 3);
  assert.match(await CO.copilotRun('make it shorter by 0.5 s'), /shot 2 from 3\.0 s to 2\.5 s/);
});
test('text, fades and volume on a named clip', async () => {
  const { s, t2, c } = storyline();
  assert.match(await CO.copilotRun('change the text on clip 2 to “Happy Birthday Mia”'), /now says “Happy Birthday Mia”/);
  assert.equal(c()[t2.id].text.content, 'Happy Birthday Mia');
  assert.match(await CO.copilotRun('change the text on clip 1 to Hi'), /has no text/);
  assert.match(await CO.copilotRun('fade out the ending'), /^Shot 4 now fades out/);
  assert.equal(c()[s[3].id].effects.find((f) => f.type === 'animOut').data.style, 'fade');
});
test('cut a time range: every track ripples, the music keeps playing (shortened, not split)', async () => {
  const { s, t2, m, c } = storyline({ music: true }); const n0 = store.undoStack.length;
  assert.match(await CO.copilotRun('cut from 0:04 to 0:06'), /Cut 0:04\.0–0:06\.0 out \(2\.0 s\)/);
  near(clipEnd(c()[s[1].id]), 4); near(clipEnd(c()[t2.id]), 4); near(c()[s[2].id].duration, 3); near(c()[s[3].id].start, 7);
  near(c()[m.id].duration, 10); assert.equal(Object.values(c()).filter((x) => x.type === 'audio').length, 1);
  assert.equal(store.undoStack.length, n0 + 1);
  store.undo(); await CO.copilotRun('delete the last 2 seconds'); near(SC.pictureEnd(store.project), 10); near(clipEnd(c()[m.id]), 10);
});
test('clips by content and by speech (finders injected); two matches → it asks', async () => {
  const { s, c } = storyline();
  const finder = { ...FIND, contentFinder: async () => [{ i: 2, score: 0.3, by: 'picture' }, { i: 0, score: 0.22, by: 'picture' }] };
  assert.match(await CO.copilotRun('remove the beach shot', { finder }), /Removed shot 3 \(“s3”\)/); assert.ok(!c()[s[2].id]);
  const { s: s2, c: c2 } = storyline();
  const tie = { ...FIND, contentFinder: async () => [{ i: 1, score: 0.3, by: 'picture' }, { i: 3, score: 0.295, by: 'picture' }] };
  assert.match(await CO.copilotRun('remove the beach shot', { finder: tie }), /More than one shot fits “beach”: shot 2 \(“s2”\), shot 4 \(“s4”\)\. Which one\? Say e\.g\. “remove shot 2”/);
  assert.equal(Object.keys(c2()).length, 5);
  const said = { ...FIND, saidFinder: async () => [{ start: 6, end: 6.4, sentStart: 5.5, sentEnd: 7, text: 'Hello everyone.' }] };
  assert.match(await CO.copilotRun('move the clip where she says hello to the end', { finder: said }), /Moved shot 3 to position 4/);
  assert.match(await CO.copilotRun('delete the part where she says hello', { finder: said }), /Cut “Hello everyone\.” \(0:05\.4–0:07\.2, 1\.8 s\)/);
  near(SC.pictureEnd(store.project), 12 - 1.75); assert.ok(s2);
});
test('use only / don’t use: on the timeline, or on the plan’s media list when a plan is waiting', async () => {
  const { c } = storyline();
  const finder = { ...FIND, contentFinder: async () => [{ i: 0, score: 0.3, by: 'picture' }, { i: 2, score: 0.29, by: 'picture' }, { i: 1, score: 0.15, by: 'picture' }, { i: 3, score: 0.1, by: 'picture' }] };
  assert.match(await CO.copilotRun('use only the wedding clips', { finder }), /Removed 2 shot\(s\): 2, 4\. 2 left\./);
  assert.deepEqual(SC.scenesOf(store.project).map((x) => x.main.name), ['s1', 's3']); assert.ok(c());
  const plan = { media: { items: [{ id: 'w', kind: 'video', use: true }, { id: 'k', kind: 'video', use: true }] } }; let told = 0;
  const { p } = mediaProject(); store.load(p); store.project.assets.w.name = 'wedding.mp4';
  const msg = await CO.copilotRun('use only the wedding clips', { plan, onPlan: () => told++, finder });
  assert.match(msg, /will use 1, will skip 1/); assert.equal(told, 1); assert.deepEqual(plan.media.items.map((x) => x.use), [true, false]);
});

// ── 2.9 · editing by what is said ──
const W = (arr) => arr.map(([text, start, end]) => ({ text, start, end }));
test('transcript helpers: phrases with their sentence, sentences, ums and pauses, keep-about ranges', () => {
  const words = W([['So', 0, 0.2], ['um', 0.3, 0.5], ['we', 0.6, 0.8], ['went', 0.8, 1], ['to', 1, 1.1], ['the', 1.1, 1.2], ['beach.', 1.2, 1.6], ['The', 3.2, 3.4], ['food', 3.4, 3.7], ['was', 3.7, 3.9], ['good.', 3.9, 4.3], ['Thank', 4.5, 4.7], ['you.', 4.7, 5]]);
  const hits = FIND.findPhrase(words, 'thank you'); assert.equal(hits.length, 1); near(hits[0].sentStart, 4.5); assert.equal(hits[0].text, 'Thank you.');
  assert.deepEqual(FIND.sentencesOf(words).map((x) => x.text), ['So um we went to the beach.', 'The food was good.', 'Thank you.']);
  const f = FIND.fillerRanges(words); assert.equal(f.length, 2); near(f[0][0], 0.27); near(f[1][0], 1.85); near(f[1][1], 2.95);
  const k = FIND.keepAboutRanges(words, 'beach', 6); assert.equal(k.kept.length, 1); near(k.cut[0][0], 1.8); near(k.cut[0][1], 6);
  assert.deepEqual(FIND.mergeRanges([[2, 3], [0, 1], [0.9, 1.5]]), [[0, 1.5], [2, 3]]);
  assert.deepEqual(FIND.pickOne([{ i: 1, score: 1, by: 'name' }]), { i: 1 }); assert.deepEqual(FIND.pickOne([{ i: 0, score: 0.1, by: 'picture' }]), { none: true });
  assert.deepEqual(FIND.matching([{ i: 0, score: 0.3 }, { i: 1, score: 0.28 }, { i: 2, score: 0.2 }]), [0, 1]);
});
test('remove the ums and long pauses / cut everything after a line / keep only the parts about … (transcript injected)', async () => {
  const words = W([['Hi', 0.2, 0.4], ['um', 0.5, 0.7], ['welcome.', 0.8, 1.2], ['Our', 3, 3.2], ['trip', 3.2, 3.5], ['was', 3.5, 3.7], ['fun.', 3.7, 4], ['Thank', 6, 6.3], ['you.', 6.3, 6.6]]);
  const finder = { ...FIND, transcriptWords: async () => words };
  assert.match(P('remove the ums and long pauses').action, /fillers/);
  storyline({ music: true });
  assert.match(await CO.copilotRun('remove the ums and long pauses', { finder }), /Cut 3 bit\(s\) of ums and long pauses/);
  assert.ok(SC.pictureEnd(store.project) < 12);
  storyline({ music: true });
  assert.match(await CO.copilotRun('cut everything after she says thank you', { finder }), /Cut 0:06\.8–0:12\.0/);
  near(SC.pictureEnd(store.project), 6.8);
  storyline();
  assert.match(await CO.copilotRun('keep only the parts about the trip', { finder }), /Kept 1 part\(s\) about “trip”/);
  near(SC.pictureEnd(store.project), 4.2 - 2.85, 1e-6);
  storyline();
  assert.match(await CO.copilotRun('keep only the parts about volcanoes', { finder }), /Nothing said mentions/);
});

// ── 2.8 · Stop mid-step, storyboard music ──
test('Stop: once the agent’s signal is aborted, the next edit throws and changes nothing', () => {
  const { s, c } = storyline(); const ac = new AbortController(); store.stopSignal = ac.signal;
  store.commit('ok', (p) => { p.clips[s[0].id].name = 'x'; }); ac.abort();
  assert.throws(() => store.commit('no', (p) => { p.clips[s[0].id].name = 'y'; }), /Stopped/);
  store.stopSignal = null; assert.equal(c()[s[0].id].name, 'x');
});
test('deleting a scene (Storyboard) ends the music with the picture, in the same undo step', () => {
  const { m, c } = storyline({ music: true }); const n0 = store.undoStack.length;
  SC.deleteScene(1); near(clipEnd(c()[m.id]), 10); assert.ok(c()[m.id].audio.fadeOut >= 1.5);
  assert.equal(store.undoStack.length, n0 + 1); store.undo(); near(clipEnd(c()[m.id]), 12);
});
test('rippleCut leaves locked tracks alone and keeps linked sound split with its video', () => {
  const p = newProject('rc'); const V = mainTrack(p), A = p.tracks.find((t) => t.kind === 'audio'), L = newTrack('text', 'Locked'); L.locked = true; p.tracks.unshift(L);
  const v = newClip('video', { trackId: V.id, start: 0, duration: 10 }); v.linkId = 'k'; const a = newClip('audio', { trackId: A.id, start: 0, duration: 10 }); a.linkId = 'k';
  const t = newClip('text', { trackId: L.id, start: 8, duration: 1 }); for (const x of [v, a, t]) p.clips[x.id] = x;
  CO.rippleCut(p, 2, 4);
  const pieces = Object.values(p.clips).filter((x) => x.linkId === 'k'); assert.equal(pieces.length, 4);
  near(Math.max(...pieces.map(clipEnd)), 8); near(p.clips[t.id].start, 8);
});

// ── 2.9 · export check ──
function checkProject({ vertical = false } = {}) {
  const p = newProject('chk'); if (vertical) Object.assign(p.settings, { width: 1080, height: 1920 });
  const V = mainTrack(p), A = p.tracks.find((t) => t.kind === 'audio'), T = p.tracks.find((t) => t.kind === 'text');
  p.assets.img = { id: 'img', kind: 'image', name: 'a.jpg' };
  const add = (type, tr, start, dur, o = {}) => { const c = newClip(type, { assetId: type === 'image' ? 'img' : undefined, trackId: tr.id, start, duration: dur }); Object.assign(c, o); p.clips[c.id] = c; return c; };
  const a = add('image', V, 0, 4), flash = add('image', V, 4, 0.03), b = add('image', V, 6, 4);
  const music = add('audio', A, 0, 14);
  const big = add('text', T, 0, 2); big.text.content = 'Edge'; big.props.y.v = p.settings.height / 2 - 40;
  const tiny = add('text', T, 2, 2); tiny.text.content = 'tiny'; tiny.text.size = 14;
  store.load(p); return { p, a, flash, b, music, big, tiny };
}
test('export check: gaps, flash frames, sound past the end, text outside the safe area or too small, offline files', () => {
  const { p, flash, big, tiny } = checkProject();
  const ids = PRE.staticChecks(p, { offline: [{ id: 'img', name: 'a.jpg' }] }).map((i) => i.id);
  assert.ok(ids.includes('gap:4.03')); assert.ok(ids.includes(`flash:${flash.id}`)); assert.ok(ids.includes('tail'));
  assert.ok(ids.includes(`safe:${big.id}`)); assert.ok(ids.includes(`small:${tiny.id}`)); assert.ok(ids.includes('offline:img'));
  assert.ok(!ids.includes(`small:${big.id}`));
  assert.equal(PRE.minTextPx(1920, 1080), 32);
});
test('export check on 9:16: text where the app buttons are; moveInside lifts it above them', () => {
  const { p, big } = checkProject({ vertical: true }); big.props.y.v = 700; // 1920 high: buttons cover the bottom 384 px
  const it = PRE.staticChecks(p).find((i) => i.id === `safe:${big.id}`); assert.match(it.text, /TikTok \/ Reels \/ Shorts show their buttons/);
  const { dy } = PRE.moveInside(it.fix.box, 1080, 1920); assert.ok(dy < 0); assert.ok(it.fix.box.y1 + dy <= 1920 / 2 - 1920 * 0.2 + 1e-6);
  // a wide centred title across the right-hand buttons moves up, still centred; one too wide for any room gets smaller
  const wide = PRE.moveInside({ x0: -435, x1: 435, y0: -86, y1: -1 }, 1080, 1920); assert.equal(wide.dx, 0); near(-1 + wide.dy, -288); assert.equal(wide.shrink, 1);
  const huge = PRE.moveInside({ x0: -600, x1: 600, y0: -50, y1: 50 }, 1080, 1920); assert.ok(huge.shrink < 0.82);
});
test('export check fixes: close the gap, end the sound with the picture, move text in, bigger text (one undo step each)', async () => {
  const { a, b, music, big, tiny } = checkProject(); const c = () => store.project.clips;
  const issues = PRE.staticChecks(store.project), get = (id) => issues.find((i) => i.id.startsWith(id));
  assert.match(await PRE.applyFix(get('gap')), /Closed the gap/); near(c()[b.id].start, 4.03);
  assert.match(await PRE.applyFix(get('gap')), /Already closed/);
  await PRE.applyFix(get('tail')); near(clipEnd(c()[music.id]), SC.pictureEnd(store.project));
  await PRE.applyFix(get(`safe:${big.id}`)); assert.ok(PRE.textBox(c()[big.id]).y1 <= store.project.settings.height * 0.45 + 1e-6);
  await PRE.applyFix(get(`small:${tiny.id}`)); assert.equal(c()[tiny.id].text.size, 32);
  assert.ok(a);
  assert.ok(!PRE.staticChecks(store.project).some((i) => i.id.startsWith('gap') || i.id === 'tail' || i.id.startsWith('safe') || i.id.startsWith('small')));
});
test('export check: loudness and peaks against the platform; black for more than 1 s (a 1 s fade is fine)', async () => {
  const p = newProject('snd');
  const s1 = await PRE.soundChecks(p, { target: 'youtube', measure: async () => ({ integrated: -22.5, peakDb: -0.1 }) });
  assert.deepEqual(s1.issues.map((i) => i.id), ['peaks', 'loud']); assert.match(s1.issues[1].text, /-22\.5 LUFS: quieter than YouTube/);
  const s2 = await PRE.soundChecks(p, { target: 'podcast', measure: async () => ({ integrated: -16.4, peakDb: -1.5 }) }); assert.equal(s2.issues.length, 0);
  const s3 = await PRE.soundChecks(p, { measure: async () => ({ integrated: -Infinity, peakDb: -Infinity }) }); assert.equal(s3.issues[0].id, 'silent');
  const { p: q } = checkProject();
  const black = await PRE.pictureChecks(q, { luma: async (t) => (t > 2 && t < 3.6 ? 2 : t > 7.9 && t < 8.9 ? 0 : 120) });
  assert.equal(black.length, 1); near(black[0].at, 2); assert.match(black[0].text, /Black picture for 1\.5 s at 0:02\.0/);
});

// ── 2.9 · voice, compare parts, recipes, routes ──
test('voice: Whisper output is tidied into a request', () => {
  assert.equal(cleanTranscript(' Make the third clip warmer . [BLANK_AUDIO] '), 'Make the third clip warmer');
  assert.equal(cleanTranscript('(music) remove the beach shot.'), 'remove the beach shot');
});
test('compare: take only the music or the titles from a checkpoint; another timeline is refused', () => {
  const { t2, m, c } = storyline({ music: true }); const snap = CP.snapshotOf(store.project);
  store.commit('change', (p) => { delete p.clips[m.id]; p.clips[t2.id].text.content = 'New'; });
  const view = CP.projectAt(store.project, snap); assert.ok(view.clips[m.id]); assert.ok(!c()[m.id]); // a copy only
  store.commit('take music', (p) => CP.applyParts(p, snap, ['music'])); assert.ok(c()[m.id]); assert.equal(c()[t2.id].text.content, 'New');
  store.commit('take titles', (p) => CP.applyParts(p, snap, ['titles'])); assert.equal(c()[t2.id].text.content, 'Old');
  assert.throws(() => CP.applyParts(structuredClone(store.project), { ...snap, activeTimeline: 'other' }, ['music']), /another timeline/);
});
test('recipes: a plan saved and made again keeps its style, shape, length and steps; the agent ends with the export check', () => {
  storyline();
  const plan = planFromInstruction('edit my video into a 30 s vertical documentary'); assert.equal(plan.steps.at(-1).id, 'check');
  plan.steps.find((s) => s.id === 'clean').off = true;
  const r = recipeFromPlan(plan, 'My doc'); assert.equal(r.name, 'My doc'); assert.ok(!r.steps.includes('clean'));
  const again = planFromRecipe(r); assert.equal(again.style, plan.style); assert.equal(again.aspect, '9:16'); assert.equal(String(again.dur), '30');
  assert.ok(again.steps.find((s) => s.id === 'clean').off); assert.ok(!again.steps.find((s) => s.id === 'cut').off); assert.equal(again.recipe, 'My doc');
});
test('Ask AI routes: export check, compare versions, and the new co-pilot requests', () => {
  assert.equal(parseCommand('check my video before export')[0].cmd.id, 'exportcheck');
  assert.equal(parseCommand('compare versions')[0].cmd.id, 'compareversions');
  assert.equal(parseCommand('make the third clip warmer')[0].cmd.id, 'copilot');
  assert.equal(parseCommand('cut from 0:10 to 0:15')[0].cmd.id, 'copilot');
});

test('the master limiter takes back the makeup gain browsers add, so quiet sound passes unchanged', async () => {
  const A = await import('../js/engine/audio.js');
  assert.ok(Math.abs(A.limiterMakeupDb(-2) - 1.14) < 1e-9); assert.ok(Math.abs(A.limiterMakeupDb(-1.5) - 0.855) < 1e-9);
  const nodes = []; const node = (kind) => { const n = { kind, gain: { value: 1 }, threshold: { value: 0 }, knee: { value: 0 }, ratio: { value: 0 }, attack: { value: 0 }, release: { value: 0 }, connect(x) { nodes.push([kind, x.kind]); return x; } }; return n; };
  const out = A.limiterNode({ createDynamicsCompressor: () => node('comp'), createGain: () => node('gain') }, -2);
  assert.equal(out.input.kind, 'comp'); assert.equal(out.input.threshold.value, -2); assert.deepEqual(nodes, [['comp', 'gain']]);
  assert.ok(Math.abs(20 * Math.log10(out.gain.value) + 1.14) < 1e-6);
});
