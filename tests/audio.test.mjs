import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './helpers/dom.mjs';
installDom();
const { surroundMap, stemView, stemsOf, SURROUND } = await import('../js/engine/audio.js');
const { wavHeader, pcmBytes } = await import('../js/engine/export.js');
const { planRemix } = await import('../js/ai/audiotools.js');
const { parseCommand } = await import('../js/ai/command.js');

test('5.1 placements send sound to the right channels', () => {
  const chans = (m) => [...new Set(surroundMap(m).map((r) => r[2]))].sort();
  assert.deepEqual(chans('front'), [0, 1]);
  assert.deepEqual(chans('center'), [2]);
  assert.deepEqual(chans('wide'), [0, 1, 4, 5]);
  assert.deepEqual(chans('rear'), [4, 5]);
  assert.deepEqual(chans('lfe'), [3]);
  // equal power: front energy for one side = 1 in every placement but centre / LFE (which sum both sides)
  for (const m of ['front', 'wide', 'rear']) { const e = surroundMap(m).filter((r) => r[0]).reduce((a, r) => a + r[3] ** 2, 0); assert.ok(Math.abs(e - 1) < 1e-9, m); }
  assert.deepEqual(Object.keys(SURROUND).sort(), ['center', 'front', 'lfe', 'rear', 'wide']);
});

const proj = () => ({
  name: 'x', master: { gainDb: 0, limiter: true, fx: [] }, buses: { dialogue: {}, music: {}, sfx: {} },
  tracks: [{ id: 'v', kind: 'video' }, { id: 'a1', kind: 'audio', bus: 'dialogue' }, { id: 'a2', kind: 'audio', bus: 'music', solo: true }, { id: 'a3', kind: 'audio' }],
  assets: { cam: { hasAudio: true }, m: {} },
  clips: { c1: { type: 'video', trackId: 'v', assetId: 'cam', audio: {} }, c2: { type: 'audio', trackId: 'a1', audio: {} }, c3: { type: 'audio', trackId: 'a2', audio: {} } },
});
test('stems: each stem keeps only its own tracks, no solo, no limiter', () => {
  const p = proj();
  assert.deepEqual(stemsOf(p), ['dialogue', 'music', 'other']); // a3 has no clips → no SFX / nothing extra
  const d = stemView(p, 'dialogue');
  assert.deepEqual(d.tracks.map((t) => !!t.muted), [true, false, true, true]);
  assert.ok(d.tracks.every((t) => !t.solo));
  assert.equal(d.master.limiter, false);
  const o = stemView(p, 'other');
  assert.deepEqual(o.tracks.map((t) => !!t.muted), [false, true, true, false]);
  assert.equal(p.master.limiter, true, 'original untouched');
});

test('WAV headers: stereo PCM and 5.1 WAVE_FORMAT_EXTENSIBLE', () => {
  const st = new DataView(wavHeader(48000, 2, 24));
  assert.equal(st.byteLength, 44); assert.equal(st.getUint16(20, true), 1); assert.equal(st.getUint16(22, true), 2);
  assert.equal(st.getUint32(40, true), 48000 * 2 * 3);
  const s6 = new DataView(wavHeader(1000, 6, 16));
  assert.equal(s6.byteLength, 68); assert.equal(s6.getUint16(20, true), 0xfffe); assert.equal(s6.getUint16(22, true), 6);
  assert.equal(s6.getUint32(40, true), 0x3f, 'channel mask L R C LFE Ls Rs');
  assert.equal(s6.getUint32(4, true), 60 + 1000 * 6 * 2);
  assert.equal(String.fromCharCode(...new Uint8Array(s6.buffer, 60, 4)), 'data');
  assert.equal(s6.getUint32(64, true), 1000 * 6 * 2);
});

test('PCM interleaves channels in order', () => {
  const chans = [0, 1, 2, 3, 4, 5].map((c) => Float32Array.from([c / 10, -c / 10]));
  const v = new DataView(pcmBytes(chans, 2, 16));
  assert.equal(v.byteLength, 2 * 6 * 2);
  for (let c = 0; c < 6; c++) assert.equal(v.getInt16(c * 2, true), Math.trunc(Math.fround(c / 10) * 0x7fff));
  assert.ok(v.getInt16(12 + 10, true) < 0);
  const v24 = new Uint8Array(pcmBytes([Float32Array.from([1]), Float32Array.from([-1])], 1, 24));
  assert.deepEqual([...v24], [0xff, 0xff, 0x7f, 0x00, 0x00, 0x80]);
});

const sum = (s) => s.reduce((a, x) => a + x.dur, 0);
test('music remix: exact length, cuts on bar lines, keeps the ending', () => {
  const beats = Array.from({ length: 400 }, (_, i) => 0.25 + i * 0.5); // 120 BPM, first beat at 0.25 s → bars of 2 s
  for (const T of [30, 45.3, 60, 90, 117.7]) {
    const segs = planRemix(120, T, { bpm: 120, beats });
    assert.ok(Math.abs(sum(segs) - T) < 1 / 60, `T=${T}: ${sum(segs)}`);
    if (segs.length > 1) {
      const cutIn = segs[0].dur, cutOut = segs[1].in;
      assert.ok(Math.abs(((cutIn - 0.25) / 2) - Math.round((cutIn - 0.25) / 2)) < 1e-6, 'edit on a bar line');
      assert.ok(Math.abs(((cutOut - cutIn) / 2) - Math.round((cutOut - cutIn) / 2)) < 1e-6, 'whole bars removed');
      assert.ok(segs[0].fadeOut > 0 && segs[1].fadeIn > 0, 'joins are crossfaded');
    }
  }
  const exact = planRemix(120, 60, { bpm: 120, beats });
  assert.equal(exact[exact.length - 1].fadeOut, 0, 'whole bars only → real ending, no fade');
  assert.ok(Math.abs(exact[exact.length - 1].in + exact[exact.length - 1].dur - 120) < 1e-6);
});
test('music remix: longer by looping, tiny songs, no beat info', () => {
  const beats = Array.from({ length: 60 }, (_, i) => i * 0.5);
  for (const T of [40, 75.5, 200]) {
    const segs = planRemix(30, T, { bpm: 120, beats });
    assert.ok(Math.abs(sum(segs) - T) < 1 / 60, `T=${T}`);
    assert.ok(segs.length >= 3);
    assert.ok(segs.every((s) => s.in >= 0 && s.in + s.dur <= 30 + 1e-6));
  }
  assert.ok(Math.abs(sum(planRemix(3, 10)) - 10) < 1e-6);
  assert.ok(Math.abs(sum(planRemix(100, 20)) - 20) < 1e-6);
  assert.equal(planRemix(10, 3).length, 1, 'too short to edit inside → one faded piece');
  assert.deepEqual(planRemix(0, 5), []);
});

test('Ask AI understands “fit the music”', () => {
  for (const s of ['fit the music to 30s', 'remix the song to 1:00', 'make the music fit the video']) assert.equal(parseCommand(s)[0]?.cmd?.id, "remix", s);
});
