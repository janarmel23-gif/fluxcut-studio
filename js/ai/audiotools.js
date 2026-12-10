// Built-in audio AI — pure algorithms, no downloads, works offline:
//  • Audio auto-sync: lines up a separate mic / phone recording with the camera audio (onset cross-correlation)
//  • Music maker: royalty-free background music generated on this device (mood, tempo, length)
//  • Auto sound design: whooshes on transitions & zooms, pops on titles, dings on chapters, impacts on shakes
import { store } from '../core/store.js';
import { uid, clamp, sleep } from '../core/util.js';
import { P } from '../core/keyframes.js';
import { newClip, newTrack, trackClips, clipEnd, srcSpan, clipHasAudio, isVisual, projectDuration } from '../core/model.js';
import { importFile } from '../engine/media.js';
import { wavFromBuffer, sfxAsset } from './sfx.js';
import { sourceAudio, makeFFT } from './voice.js';

/** An audio track named `name` (or `name 2`, `name 3`…) that is free over [start, start+dur]. */
export function freeAudioTrack(p, name, start, dur) {
  for (let i = 1; i < 12; i++) {
    const nm = i === 1 ? name : `${name} ${i}`; let t = p.tracks.find((x) => x.kind === 'audio' && x.name === nm);
    if (!t) { t = newTrack('audio', nm); p.tracks.push(t); return t; }
    if (!t.locked && !trackClips(p, t.id).some((c) => c.start < start + dur - 1e-4 && clipEnd(c) > start + 1e-4)) return t;
  }
  const t = newTrack('audio', name + ' +'); p.tracks.push(t); return t;
}

// ── auto-sync ────────────────────────────────────────────────────────
const ENV = 100; // envelope frames per second
async function onsetEnvelope(asset, a, b) {
  const src = await sourceAudio(asset, a, b); const ch = src.channels, hop = Math.max(1, Math.round(src.sampleRate / ENV));
  const n = Math.floor(ch[0].length / hop); const e = new Float32Array(n); let prev = null;
  for (let i = 0; i < n; i++) {
    let s = 0; const o = i * hop;
    for (let j = 0; j < hop; j++) { const v = ch[1] ? (ch[0][o + j] + ch[1][o + j]) * 0.5 : ch[0][o + j]; s += v * v; }
    const l = Math.log10(s / hop + 1e-9); e[i] = prev == null ? 0 : Math.max(0, l - prev); prev = l;
  }
  let m = 0; for (const v of e) m += v; m /= n || 1; let sd = 0; for (const v of e) sd += (v - m) ** 2; sd = Math.sqrt(sd / (n || 1)) || 1;
  for (let i = 0; i < n; i++) e[i] = (e[i] - m) / sd;
  return { env: e, start: src.start };
}
/** Best lag k (frames) so that b[t] ≈ a[t + k], with a confidence ratio. */
function bestLag(a, b) {
  let N = 1; while (N < a.length + b.length) N <<= 1;
  const fft = makeFFT(N), ar = new Float32Array(N), ai = new Float32Array(N), br = new Float32Array(N), bi = new Float32Array(N);
  ar.set(a); br.set(b); fft(ar, ai); fft(br, bi);
  for (let k = 0; k < N; k++) { const r = ar[k] * br[k] + ai[k] * bi[k], im = ai[k] * br[k] - ar[k] * bi[k]; ar[k] = r; ai[k] = im; }
  fft(ar, ai, true);
  let best = -Infinity, bk = 0;
  const score = (k) => ar[k < 0 ? N + k : k];
  for (let k = -(b.length - 1); k < a.length; k++) { const v = score(k); if (v > best) { best = v; bk = k; } }
  let second = -Infinity; for (let k = -(b.length - 1); k < a.length; k++) if (Math.abs(k - bk) > 25) second = Math.max(second, score(k));
  return { lag: bk, confidence: second > 0 ? best / second : 9 };
}

/** Sync selected clips to a reference (the camera clip). Returns [{name, offset, confidence}]. */
export async function syncAudio(clipIds, { muteReference = false, link = true, log = () => {} } = {}) {
  const p = store.project;
  const clips = clipIds.map((id) => p.clips[id]).filter((c) => c && clipHasAudio(p, c));
  if (clips.length < 2) throw new Error('Select the camera clip AND the separate audio/mic clip(s) to sync (2 or more clips with sound)');
  const ref = clips.find((c) => c.type === 'video') || clips[0]; const targets = clips.filter((c) => c !== ref && !(c.linkId && c.linkId === ref.linkId && c.assetId === ref.assetId));
  if (!targets.length) throw new Error('Pick a second clip with its own audio recording');
  const refA = p.assets[ref.assetId]; const refRate = Math.max(0.01, ref.props.speed.v);
  log(`Listening to ${ref.name}…`);
  const R = await onsetEnvelope(refA, ref.in, ref.in + Math.min(srcSpan(ref), 300));
  const results = []; const moves = [];
  for (const t of targets) {
    const a = p.assets[t.assetId]; log(`Matching ${t.name}…`);
    const T = await onsetEnvelope(a, 0, Math.min(a.duration || 600, 600));
    const { lag, confidence } = bestLag(R.env, T.env);
    const refSrc = R.start + lag / ENV;                         // reference source time that lines up with T.start
    const rate = Math.max(0.01, t.props.speed.v);
    const tl = ref.start + (refSrc - ref.in) / refRate;          // timeline time of target source T.start
    let start = tl - (t.in - T.start) / rate, cutIn = 0;
    if (start < 0) { cutIn = -start; start = 0; }
    moves.push({ id: t.id, start, cutIn, rate });
    results.push({ name: t.name, offset: start - t.start, confidence });
    log(`${t.name}: ${(start - t.start >= 0 ? '+' : '')}${(start - t.start).toFixed(2)} s ${confidence < 1.15 ? '(low confidence — check by ear)' : '✓'}`);
    await sleep(0);
  }
  store.commit('Auto-sync audio', (pp) => {
    const linkId = link ? (pp.clips[ref.id].linkId || uid('lnk')) : null;
    if (linkId) pp.clips[ref.id].linkId = linkId;
    for (const m of moves) {
      const c = pp.clips[m.id]; if (!c) continue;
      if (m.cutIn) { c.in += m.cutIn * m.rate; c.duration = Math.max(0.1, c.duration - m.cutIn); }
      c.start = m.start; if (linkId) c.linkId = linkId;
      const others = trackClips(pp, c.trackId).filter((o) => o.id !== c.id && o.start < clipEnd(c) && clipEnd(o) > c.start);
      if (others.length) c.trackId = freeAudioTrack(pp, c.type === 'audio' ? 'MIC' : 'V-SYNC', c.start, c.duration).id;
    }
    if (muteReference) pp.clips[ref.id].audio.muted = true;
  });
  return results;
}

// ── music maker ──────────────────────────────────────────────────────
export const MOODS = {
  upbeat: { name: 'Upbeat pop', bpm: 118, minor: false, prog: [0, 4, 5, 3], drums: 'pop', lead: 'pluck', bass: 'eighths' },
  chill: { name: 'Chill lo-fi', bpm: 82, minor: false, prog: [1, 4, 0, 5], sevenths: true, drums: 'lofi', lead: 'keys', bass: 'lofi', crackle: true, swing: 0.18 },
  gaming: { name: 'Gaming / EDM hype', bpm: 128, minor: true, prog: [0, 5, 2, 6], drums: 'edm', lead: 'saw', bass: 'offbeat', sidechain: true },
  epic: { name: 'Epic cinematic', bpm: 88, minor: true, prog: [0, 5, 2, 6], drums: 'epic', lead: 'strings', bass: 'long' },
  corporate: { name: 'Corporate / tutorial', bpm: 106, minor: false, prog: [0, 5, 3, 4], drums: 'light', lead: 'pluck', bass: 'quarters' },
  suspense: { name: 'Suspense / mystery', bpm: 70, minor: true, prog: [0, 0, 5, 4], drums: 'pulse', lead: 'none', bass: 'pulse', drone: true },
  happy: { name: 'Happy acoustic', bpm: 100, minor: false, prog: [0, 3, 4, 0], drums: 'light', lead: 'keys', bass: 'quarters' },
};
const MAJ = [0, 2, 4, 5, 7, 9, 11], MIN = [0, 2, 3, 5, 7, 8, 10];
const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
const rngOf = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

/** Render a royalty-free music bed → { asset, clipId, bpm }. */
export async function makeMusic({ mood = 'upbeat', seconds, bpm, key = 0, seed = Date.now() % 100000, at = 0, beatMarkers = true, log = () => {} } = {}) {
  const M = MOODS[mood] || MOODS.upbeat; bpm = clamp(bpm || M.bpm, 50, 180);
  seconds = clamp(seconds || Math.max(30, Math.ceil(projectDuration(store.project))) || 60, 5, 600);
  const sr = 44100, beat = 60 / bpm, bar = beat * 4, step = beat / 4, bars = Math.max(2, Math.ceil(seconds / bar));
  const len = Math.ceil(seconds * sr) + sr; const ctx = new OfflineAudioContext(2, len, sr); const rnd = rngOf(seed);
  log(`Composing ${M.name} · ${bpm} BPM · ${Math.round(seconds)} s…`);
  // buses
  const master = ctx.createGain(); master.gain.value = 0.9;
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 3; comp.attack.value = 0.01; comp.release.value = 0.2;
  master.connect(comp).connect(ctx.destination);
  const rev = ctx.createConvolver(); const ir = ctx.createBuffer(2, sr * 2.4, sr);
  for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = (rnd() * 2 - 1) * Math.pow(1 - i / d.length, 3.2); }
  rev.buffer = ir; const revGain = ctx.createGain(); revGain.gain.value = mood === 'epic' || mood === 'suspense' ? 0.45 : 0.25; rev.connect(revGain).connect(master);
  const drums = ctx.createGain(); drums.connect(master);
  const music = ctx.createGain(); music.connect(master); const send = ctx.createGain(); send.gain.value = 0.6; music.connect(send).connect(rev);
  const noise = ctx.createBuffer(1, sr, sr); { const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = rnd() * 2 - 1; }
  const env = (g, t, a, peak, d, sus = 0.0001) => { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(Math.max(0.0001, sus), t + a + d); };
  const osc = (type, f, t, dur, out, { gain = 0.2, a = 0.005, d = dur, detune = 0, filter, q = 0.7, fEnv } = {}) => {
    const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = detune; const g = ctx.createGain(); env(g, t, a, gain, d);
    let node = o; if (filter) { const bq = ctx.createBiquadFilter(); bq.type = 'lowpass'; bq.frequency.setValueAtTime(fEnv ? fEnv[0] : filter, t); if (fEnv) bq.frequency.exponentialRampToValueAtTime(fEnv[1], t + d); bq.Q.value = q; o.connect(bq); node = bq; }
    node.connect(g).connect(out); o.start(t); o.stop(t + a + d + 0.05);
  };
  const noiseHit = (t, out, { type = 'highpass', f = 7000, q = 0.7, gain = 0.2, d = 0.05 } = {}) => {
    const s = ctx.createBufferSource(); s.buffer = noise; const bq = ctx.createBiquadFilter(); bq.type = type; bq.frequency.value = f; bq.Q.value = q; const g = ctx.createGain(); env(g, t, 0.002, gain, d);
    s.connect(bq).connect(g).connect(out); s.start(t, rnd() * 0.5); s.stop(t + d + 0.05);
  };
  const kick = (t, g = 0.95, low = 45) => { const o = ctx.createOscillator(); o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(low, t + 0.12); const a = ctx.createGain(); env(a, t, 0.003, g, 0.42); o.connect(a).connect(drums); o.start(t); o.stop(t + 0.5); };
  const snare = (t, g = 0.5) => { noiseHit(t, drums, { type: 'bandpass', f: 1800, q: 0.6, gain: g, d: 0.18 }); osc('triangle', 190, t, 0.1, drums, { gain: g * 0.5 }); };
  const clap = (t, g = 0.45) => { for (let i = 0; i < 3; i++) noiseHit(t + i * 0.011, drums, { type: 'bandpass', f: 1300, q: 0.9, gain: g * (i === 2 ? 1 : 0.6), d: i === 2 ? 0.16 : 0.02 }); };
  const hat = (t, g = 0.12, open = false) => noiseHit(t, drums, { gain: g, d: open ? 0.22 : 0.04 });
  // harmony
  const scale = M.minor ? MIN : MAJ; const root = (M.minor ? 57 : 60) + (key | 0);
  const deg = (d, oct = 0) => root + scale[((d % 7) + 7) % 7] + 12 * (Math.floor(d / 7) + oct);
  const chord = (d) => [deg(d), deg(d + 2), deg(d + 4), ...(M.sevenths ? [deg(d + 6)] : [])];
  // sidechain pump on the music bus
  const pump = (t) => { if (!M.sidechain) return; music.gain.setValueAtTime(0.3, t); music.gain.linearRampToValueAtTime(1, t + beat * 0.6); };
  const intro = bars >= 12 ? 4 : bars >= 6 ? 2 : 0, outro = bars >= 8 ? 2 : 0;
  let motif = [0, 2, 4, 2]; const melodyFor = () => { motif = motif.map((x) => clamp(x + Math.round((rnd() - 0.5) * 3), -2, 7)); return motif; };
  for (let b = 0; b < bars; b++) {
    const t0 = b * bar; const d = M.prog[b % M.prog.length]; const ch = chord(d); const sec = b < intro ? 'intro' : b >= bars - outro ? 'outro' : ((b - intro) % 12) >= 8 ? 'break' : 'main';
    const full = sec === 'main', drumsOn = sec === 'main' || (sec === 'outro' && M.drums !== 'epic');
    // pad / strings / drone
    for (const m of ch) for (const det of [-8, 8]) osc(M.lead === 'strings' ? 'sawtooth' : 'sawtooth', hz(m), t0, bar, music, { gain: M.drone ? 0.03 : 0.035, a: M.lead === 'strings' ? 0.6 : 0.3, d: bar * 0.95, detune: det, filter: M.lead === 'strings' ? 1800 : 1200 });
    if (M.drone) osc('sine', hz(deg(0, -2)), t0, bar, music, { gain: 0.18, a: 0.8, d: bar });
    // bass
    const bn = hz(deg(d, -1)), bassOut = music;
    if (b >= intro || M.bass === 'pulse') {
      if (M.bass === 'eighths' || M.bass === 'pulse') for (let i = 0; i < 8; i++) osc(M.bass === 'pulse' ? 'square' : 'sawtooth', bn, t0 + i * beat / 2, beat / 2, bassOut, { gain: M.bass === 'pulse' ? 0.09 : 0.22, d: beat * 0.45, filter: 520 });
      else if (M.bass === 'offbeat') for (let i = 0; i < 4; i++) osc('sawtooth', bn, t0 + i * beat + beat / 2, beat / 2, bassOut, { gain: 0.26, d: beat * 0.42, filter: 700, fEnv: [1400, 300] });
      else if (M.bass === 'quarters') for (let i = 0; i < 4; i++) osc('triangle', bn, t0 + i * beat, beat, bassOut, { gain: 0.3, d: beat * 0.9 });
      else if (M.bass === 'lofi') for (const s of [0, 6, 10]) osc('sine', bn, t0 + s * step + (s % 4 === 2 ? (M.swing || 0) * step : 0), beat, bassOut, { gain: 0.42, d: beat * 1.2 });
      else osc('sawtooth', bn, t0, bar, bassOut, { gain: 0.2, a: 0.05, d: bar * 0.95, filter: 380 });
    }
    // lead
    if (M.lead === 'pluck' && b >= intro) { const notes = [...ch, ch[1] + 12]; for (let i = 0; i < 8; i++) osc('square', hz(notes[i % notes.length] + 12), t0 + i * beat / 2, beat / 2, music, { gain: 0.055, d: 0.28, filter: 3200, fEnv: [3200, 600] }); }
    if (M.lead === 'keys') for (const s of [0, 6, 10]) for (const m of ch) { const t = t0 + s * step + (s % 4 === 2 ? (M.swing || 0) * step : 0); osc('sine', hz(m + 12), t, beat, music, { gain: 0.05, d: 0.9 }); osc('triangle', hz(m + 24), t, beat, music, { gain: 0.012, d: 0.4 }); }
    if (M.lead === 'saw' && (full || sec === 'break')) { const mel = melodyFor(); const rhythm = [0, 3, 6, 10, 12, 14]; rhythm.forEach((s, i) => { const m = deg(d + mel[i % mel.length], 1); for (const det of [-10, 0, 10]) osc('sawtooth', hz(m), t0 + s * step, step * 2, music, { gain: 0.03, d: step * 1.8, detune: det, filter: 3500 }); }); }
    if (M.lead === 'strings' && b >= intro) { const mel = melodyFor(); [0, 8].forEach((s, i) => osc('sawtooth', hz(deg(d + mel[i] + 2, 1)), t0 + s * step, beat * 2, music, { gain: 0.05, a: 0.25, d: beat * 1.9, filter: 2400 })); }
    // drums
    for (let s = 0; s < 16; s++) {
      const t = t0 + s * step + (M.swing && s % 2 === 1 ? M.swing * step : 0);
      if (s % 4 === 0) pump(t);
      if (!drumsOn) { if (M.drums === 'epic' && sec !== 'intro' && s % 8 === 0) kick(t, 0.8, 38); continue; }
      switch (M.drums) {
        case 'pop': if (s === 0 || s === 8 || (s === 10 && b % 2)) kick(t); if (s === 4 || s === 12) clap(t, 0.4); if (s % 2 === 0) hat(t, 0.1); break;
        case 'lofi': if (s === 0 || s === 7 || s === 10) kick(t, 0.8); if (s === 4 || s === 12) snare(t, 0.32); if (s % 2 === 0) hat(t, 0.06); break;
        case 'edm': if (s % 4 === 0) kick(t); if (s === 4 || s === 12) clap(t, 0.5); if (s % 4 === 2) hat(t, 0.14, true); else hat(t, 0.05); break;
        case 'epic': if ([0, 3, 6, 8, 11, 14].includes(s)) kick(t, 0.9, 36); if (s === 12 && b % 2) snare(t, 0.6); break;
        case 'light': if (s === 0 || s === 8) kick(t, 0.7); if (s === 4 || s === 12) snare(t, 0.22); hat(t, 0.04); break;
        case 'pulse': if (s === 0) kick(t, 0.6, 40); if (s % 2 === 0) hat(t, 0.025); break;
      }
    }
    if (b % 8 === 7 && full && M.drums !== 'pulse') for (let s = 12; s < 16; s++) snare(t0 + s * step, 0.18 + (s - 12) * 0.08); // fill
    if (b % 8 === 0 && b > 0 && full) noiseHit(t0, drums, { type: 'highpass', f: 4000, gain: 0.12, d: 1.6 }); // crash
  }
  if (M.crackle) for (let t = 0; t < seconds; t += 0.05 + rnd() * 0.25) noiseHit(t, master, { type: 'highpass', f: 2500, gain: 0.02 + rnd() * 0.03, d: 0.004 });
  // fades
  master.gain.setValueAtTime(0.0001, 0); master.gain.exponentialRampToValueAtTime(0.9, 0.4);
  const fo = Math.min(seconds * 0.25, outro ? bar * 2 : 3); master.gain.setValueAtTime(0.9, Math.max(0.5, seconds - fo)); master.gain.linearRampToValueAtTime(0.0001, seconds);
  const out = await ctx.startRendering();
  const trimmed = new AudioBuffer({ length: Math.ceil(seconds * sr), numberOfChannels: 2, sampleRate: sr }); for (let c = 0; c < 2; c++) trimmed.copyToChannel(out.getChannelData(c).subarray(0, trimmed.length), c);
  const n = Object.values(store.project.assets).filter((a) => a.music).length + 1;
  const asset = await importFile(new File([wavFromBuffer(trimmed)], `Music ${n} – ${M.name} ${bpm}bpm.wav`, { type: 'audio/wav' }), { meta: { music: { mood, bpm, seed } } });
  let clipId;
  store.commit('Add generated music', (p) => {
    p.assets[asset.id] = asset;
    const tr = freeAudioTrack(p, 'Music', at, asset.duration);
    const c = newClip('audio', { assetId: asset.id, trackId: tr.id, start: at, duration: asset.duration, name: asset.name.replace(/\.wav$/, '') }); c.props.volume = P(-8); c.audio.fadeOut = Math.min(2, asset.duration / 4);
    p.clips[c.id] = c; clipId = c.id;
    if (beatMarkers) { p.markers = p.markers.filter((m) => m.type !== 'beat'); for (let t = 0; t < asset.duration - 0.01; t += beat) p.markers.push({ id: uid('mk'), time: Math.round((at + t) * 1000) / 1000, type: 'beat', label: '', color: '#22d3ee' }); }
  });
  log(`✓ ${Math.round(asset.duration)} s of ${M.name} added on the Music track (royalty-free, made on this device)`);
  return { asset, clipId, bpm };
}

// ── auto sound design ────────────────────────────────────────────────
export async function autoSoundDesign({ transitions = true, titles = true, zooms = true, impacts = true, chapters = true, cuts = true, level = 0, log = () => {} } = {}) {
  const p = store.project; const ev = [];
  for (const c of Object.values(p.clips)) {
    const tr = p.tracks.find((t) => t.id === c.trackId); if (!tr || tr.hidden || c.autoSfx) continue;
    if (transitions && c.transitionIn && isVisual(c)) ev.push({ t: c.start - Math.min(0.3, c.transitionIn.duration / 2), kind: 'whoosh', vol: -9 });
    if (titles && c.type === 'text' && !/^CC/.test(tr.name) && c.duration >= 0.6) ev.push({ t: c.start, kind: 'pop', vol: -10 });
    if (zooms && isVisual(c) && c.props.scaleX.k?.length > 1) { const ks = c.props.scaleX.k; for (let i = 1; i < ks.length; i++) if (ks[i].v > ks[i - 1].v * 1.12 && ks[i].t - ks[i - 1].t < 1.6) ev.push({ t: c.start + ks[i - 1].t, kind: 'whoosh', vol: -13 }); }
    if (impacts) for (const fx of c.effects) if (fx.enabled && fx.type === 'cameraShake') ev.push({ t: c.start, kind: 'impact', vol: -7 });
  }
  if (chapters) for (const m of p.markers) if (m.type === 'chapter' && m.time > 0.5) ev.push({ t: m.time, kind: 'ding', vol: -12 });
  if (cuts) { // soft whoosh on hard cuts between different shots (not on jump cuts inside one recording)
    const main = p.tracks.filter((t) => t.kind === 'video' && !t.hidden).slice(-1)[0]; let lastCut = -9;
    const cs = main ? trackClips(p, main.id).filter((c) => !c.autoSfx).sort((x, y) => x.start - y.start) : [];
    for (let i = 1; i < cs.length; i++) { const x = cs[i - 1], y = cs[i]; if (y.transitionIn || x.assetId === y.assetId || Math.abs(clipEnd(x) - y.start) > 0.05 || y.start - lastCut < 2) continue; lastCut = y.start; ev.push({ t: y.start - 0.15, kind: 'whoosh', vol: -17 }); }
  }
  ev.sort((a, b) => a.t - b.t); const last = {}; const keep = [];
  for (const e of ev) { e.t = Math.max(0, e.t); if (last[e.kind] != null && e.t - last[e.kind] < 0.4) continue; last[e.kind] = e.t; keep.push(e); }
  if (!keep.length) throw new Error('Nothing to add sounds to yet. Add cuts between shots, transitions, titles, zooms or chapters first');
  const assets = {}; for (const k of new Set(keep.map((e) => e.kind))) assets[k] = await sfxAsset(k);
  store.commit('Auto sound design', (pp) => {
    for (const c of Object.values(pp.clips)) if (c.autoSfx) delete pp.clips[c.id]; // re-runnable
    for (const e of keep) {
      const a = assets[e.kind]; const dur = Math.max(0.05, a.duration || 0.5); const tr = freeAudioTrack(pp, 'SFX', e.t, dur);
      const c = newClip('audio', { assetId: a.id, trackId: tr.id, start: e.t, duration: dur, name: a.name.replace(/^SFX – |\.wav$/g, '') }); c.props.volume = P(e.vol + level); c.autoSfx = true; pp.clips[c.id] = c;
    }
  });
  const counts = keep.reduce((o, e) => ((o[e.kind] = (o[e.kind] || 0) + 1), o), {});
  log(`✓ Sound design: ${Object.entries(counts).map(([k, n]) => `${n} ${k}`).join(', ')}`);
  return keep.length;
}

// ── Music remix to length ─────────────────────────────────────────────
// Makes a song exactly T seconds long without a hard cut: whole bars are removed from the middle (or a middle
// section is looped) so the edit lands on the beat, the intro and the real ending stay, and any leftover is
// trimmed with a fade-out. Joins get 20 ms fades. Pure planner (tested) + the edit on the timeline.
const JOIN = 0.02;
/** D = song length, T = wanted length, beat info { bpm, beats }. → [{ in, dur, fadeIn, fadeOut }] with Σ dur = T. */
export function planRemix(D, T, { bpm = 0, beats = [] } = {}) {
  if (!(D > 0) || !(T > 0)) return [];
  const diffs = []; for (let i = 1; i < beats.length; i++) diffs.push(beats[i] - beats[i - 1]);
  diffs.sort((a, b) => a - b);
  const beat = bpm > 30 ? 60 / bpm : diffs.length > 3 ? diffs[diffs.length >> 1] : 0.5;
  const bar = beat * 4, phase = beats.length ? beats[0] % bar : 0;
  const snap = (t) => phase + Math.round((t - phase) / bar) * bar;
  const endFade = (r) => (r > 1e-3 ? Math.min(3, Math.max(0.5, T * 0.08)) : 0);
  if (Math.abs(T - D) < 1e-3) return [{ in: 0, dur: D, fadeIn: 0, fadeOut: 0 }];
  if (T < D) {
    const cut = D - T, k = Math.floor(cut / bar + 1e-6), cutK = k * bar, r = cut - cutK;
    if (k === 0 || T < bar * 2) return [{ in: 0, dur: T, fadeIn: 0, fadeOut: endFade(1) }]; // too short to edit inside: fade the end
    let a = snap((D - cutK) / 2);
    a = Math.min(Math.max(a, phase + bar), D - cutK - bar);
    if (a <= 0) return [{ in: 0, dur: T, fadeIn: 0, fadeOut: endFade(1) }];
    const b = a + cutK;
    return [{ in: 0, dur: a, fadeIn: 0, fadeOut: JOIN }, { in: b, dur: D - b - r, fadeIn: JOIN, fadeOut: endFade(r) }];
  }
  // longer: loop a middle section of up to 8 bars (at most half the song) as often as needed
  const add = T - D;
  let bars = Math.max(1, Math.min(8, Math.floor((D * 0.5) / bar)));
  if (bars * bar > D - 2 * bar) bars = Math.floor((D - 2 * bar) / bar);
  const L = bars * bar;
  if (!(L > 0) || L >= D) { // song shorter than two bars: repeat it whole
    const segs = []; let left = T;
    while (left > 1e-6) { const d = Math.min(D, left); segs.push({ in: 0, dur: d, fadeIn: segs.length ? JOIN : 0, fadeOut: JOIN }); left -= d; }
    segs[segs.length - 1].fadeOut = endFade(1); return segs;
  }
  // loop [a, b); the tail after b is at least one bar, so the < 1 bar overshoot can be faded off the real ending
  const hiA = D - L - bar, onBar = (t) => phase + Math.floor((t - phase) / bar + 1e-9) * bar;
  let a = Math.min(Math.max(snap(D * 0.35), phase), hiA); if (onBar(a) >= 0) a = onBar(a); const b = a + L;
  const n = Math.floor(add / L + 1e-9), k = Math.ceil((add - n * L) / bar - 1e-9), extra = Math.min(L, k * bar), r = D + n * L + extra - T;
  const segs = [{ in: 0, dur: b, fadeIn: 0, fadeOut: JOIN }];
  for (let i = 0; i < n; i++) segs.push({ in: a, dur: L, fadeIn: JOIN, fadeOut: JOIN });
  if (extra > 1e-6) segs.push({ in: a, dur: extra, fadeIn: JOIN, fadeOut: JOIN }); // part of the loop: whole bars from its start
  segs.push({ in: b, dur: D - b - r, fadeIn: JOIN, fadeOut: endFade(r) });
  return segs.filter((s) => s.dur > 1e-4);
}

/** Remix a music clip on the timeline to `target` seconds (replaces it with the planned pieces). */
export async function remixMusic(clipId, target, { log = () => {} } = {}) {
  const p0 = store.project, c = p0.clips[clipId], a = c && p0.assets[c.assetId];
  if (!c || !a || !clipHasAudio(p0, c)) throw new Error('Select a music clip first');
  if (Math.abs((c.props.speed.v || 1) - 1) > 1e-3 || c.props.speed.k?.length) throw new Error('Set the clip back to 100% speed first');
  const D = (a.duration || c.duration) - 0; if (!(target > 1)) throw new Error('Pick a length of at least 1 second');
  const { getAnalysis } = await import('./analysis.js');
  log('Finding the beat…');
  const made = a.music?.bpm; // music made here: the tempo (and the first beat at 0) are known exactly
  const an = made ? null : await getAnalysis(store, a, 'audio').catch(() => null);
  const bpm = made || an?.bpm || 0;
  const segs = planRemix(D, target, made ? { bpm, beats: [0] } : { bpm, beats: an?.beats || [] });
  if (!segs.length) throw new Error('Could not plan this song');
  store.commit(`Fit music to ${target.toFixed(1)} s`, (p) => {
    const orig = p.clips[clipId]; delete p.clips[clipId];
    const busy = Object.values(p.clips).some((x) => x.trackId === orig.trackId && x.start < orig.start + target && x.start + x.duration > orig.start);
    const trackId = busy ? freeAudioTrack(p, 'Music', orig.start, target).id : orig.trackId;
    let t = orig.start; const group = uid('grp');
    for (const s of segs) {
      const n = structuredClone(orig); n.id = uid('clp'); n.trackId = trackId; n.start = t; n.in = s.in; n.duration = s.dur; n.groupId = group; n.linkId = null;
      n.audio = { ...n.audio, fadeIn: s.fadeIn, fadeOut: s.fadeOut }; n.remix = { of: a.id, target };
      if (n.props.volume.k?.length) n.props.volume.k = []; // a volume envelope belongs to the old timing
      p.clips[n.id] = n; t += s.dur;
    }
  });
  const joins = segs.length - 1;
  log(`✓ ${a.name}: ${D.toFixed(1)} s → ${target.toFixed(1)} s${joins ? `, ${joins} edit${joins === 1 ? '' : 's'} on the beat` : ', faded out'}${bpm ? ` (${Math.round(bpm)} BPM)` : ''}`);
  return segs;
}
