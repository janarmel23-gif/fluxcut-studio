// v2.6 AI team: folder planning, titles from folder names, who does what, result lines, Ask AI.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './helpers/dom.mjs';
installDom();
// the AI Editor skills load the theme picker, which watches cards with IntersectionObserver (not in Node)
globalThis.IntersectionObserver ||= class { observe() {} unobserve() {} disconnect() {} };
const T = await import('../js/ai/agentTeam.js');
const { parseCommand } = await import('../js/ai/command.js');
const { APP_VERSION } = await import('../js/core/version.js');
const { NEWS } = await import('../js/ui/whatsNew.js');

const vid = (w = 1920, h = 1080, d = 8, name = 'v.mp4') => ({ kind: 'video', width: w, height: h, duration: d, name });
const pic = (w = 1600, h = 1200, name = 'p.jpg') => ({ kind: 'image', width: w, height: h, name });
const mus = (d = 120) => ({ kind: 'audio', duration: d, name: 'song.mp3' });

test('2.6 is in What\'s new', () => { assert.match(APP_VERSION, /^2\./); assert.ok(NEWS.some((n) => n[0] === '2.6')); });

test('titles from folder names', () => {
  assert.equal(T.titleFromFolder('2026_12_boracay-trip (final)'), 'Boracay Trip');
  assert.equal(T.titleFromFolder('family_birthday_party'), 'Family Birthday Party');
  assert.equal(T.titleFromFolder('New folder'), '');
  assert.equal(T.titleFromFolder('IMG_2026 raw footage'), 'Img');
});

test('style from the folder name first, then from what is in it', () => {
  assert.equal(T.planFolder([vid(), mus()], { folderName: 'Our Wedding Day' }).style, 'wedding');
  assert.equal(T.planFolder([pic(), pic(), pic(), vid()], { folderName: 'stuff' }).style, 'memories');
  const vertical = T.planFolder([vid(1080, 1920), vid(1080, 1920), pic(1080, 1350)], { folderName: 'clips' });
  assert.equal(vertical.style, 'tiktok'); assert.equal(vertical.aspect, '9:16');
  assert.equal(T.planFolder([vid(1920, 1080, 300)], { folderName: 'x' }).style, 'vlog');
  assert.equal(T.planFolder(Array.from({ length: 7 }, () => vid()).concat(mus()), { folderName: 'x' }).style, 'music');
  assert.equal(T.planFolder([vid(), pic()], { folderName: 'x' }).style, 'cinematic');
  const forced = T.planFolder([vid()], { folderName: 'birthday', style: 'promo', aspect: '1:1', dur: 30 });
  assert.deepEqual([forced.style, forced.aspect, forced.dur], ['promo', '1:1', 30]);
});

test('length follows the media and the song; music is the longest audio over 20 s', () => {
  const p = T.planFolder([vid(1920, 1080, 30), vid(1920, 1080, 30), pic(), mus(12), mus(95)], { folderName: 'x' });
  assert.equal(p.music.duration, 95); assert.equal(p.dur, 19); // 8 + 8 + 3
  assert.equal(p.counts.audio, 2); assert.ok(p.why.length >= 1);
  assert.equal(T.planFolder([pic()], { folderName: 'x' }).dur, 10); // never shorter than 10 s
});

test('the work is split between the agents by skill', () => {
  const w = T.agentWork('tiktok', { captions: true });
  assert.ok(w.editor.includes('pace') && w.editor.includes('transitions'));
  assert.ok(w.colorist.includes('autoColor') && w.colorist.includes('grade'));
  assert.ok(w.sound.includes('sfx') && w.titles.includes('captions'));
  const all = Object.values(w).flat(); assert.equal(new Set(all).size, all.length); // nobody does the same job twice
  assert.ok(!T.agentWork('music').titles.includes('endCard'));
  assert.equal(Object.keys(T.AGENTS).length, 5);
});

test('result lines come from the skill note, not progress messages', () => {
  assert.equal(T.noteOf(['Reading colors: a.mp4', '🌈 Shot colour matching: 3 shot(s) colour-matched\n   ↳ why: …']), '3 shot(s) colour-matched');
  assert.equal(T.noteOf(['Reading colors: a.mp4']), null);
});

test('Ask AI starts the AI team for a folder', () => {
  for (const s of ['auto edit a folder', 'edit my folder with the ai team', 'let the agents edit it']) assert.equal(parseCommand(s)[0].cmd?.id, 'folderedit', s);
  assert.equal(parseCommand('auto edit')[0].cmd?.id, 'autoedit');
});
