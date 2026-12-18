// Audio engine: per-clip source → stem split → denoise → gain curve (envelope × fades ×
// crossfades) → pan → track bus (gain/pan/mute/solo, analyser) → master → meters / out.
// The same graph builder drives realtime playback and OfflineAudioContext export.
import { val } from '../core/keyframes.js';
import { dbToGain, gainToDb, clamp } from '../core/util.js';
import { trackClips, clipEnd, srcTime, clipHasAudio, prevAdjacent, nextAdjacent, projectDuration } from '../core/model.js';
import { buildAfx, ensureWorklets } from './audiofx.js';
import { runtime } from './media.js';
import { segment, loadSegment, SEG, prefetchProject } from './longmedia.js';
import { audioView } from '../core/compound.js';

const CURVE_RATE = 100; // gain-curve samples per second

/** Linear gain multiplier for a clip at clip-local time (envelope × fades × crossfade). */
export function clipGainAt(project, clip, local) {
  let g = dbToGain(val(clip.props.volume, local));
  const A = clip.audio;
  const pw = (u) => (A.fadeCurve === 'linear' ? u : Math.sin((clamp(u, 0, 1) * Math.PI) / 2));
  if (A.fadeIn > 0 && local < A.fadeIn) g *= pw(local / A.fadeIn);
  if (A.fadeOut > 0 && local > clip.duration - A.fadeOut) g *= pw((clip.duration - local) / A.fadeOut);
  // constant-power crossfade with neighbours (transitionIn on this clip / next clip)
  const tin = clip.transitionIn?.duration || 0;
  if (tin > 0 && prevAdjacent(project, clip)) { const u = (local + tin / 2) / tin; if (u < 1) g *= Math.sin((clamp(u, 0, 1) * Math.PI) / 2); }
  const nx = nextAdjacent(project, clip);
  if (nx) { const d = nx.transitionIn.duration, u = (local - (clip.duration - d / 2)) / d; if (u > 0) g *= Math.cos((clamp(u, 0, 1) * Math.PI) / 2); }
  return g;
}

/** Window [from,to] in clip-local time during which the clip sounds (extended by crossfades). */
function audibleWindow(project, clip) {
  let from = 0, to = clip.duration;
  if (clip.transitionIn?.duration && prevAdjacent(project, clip)) from = -clip.transitionIn.duration / 2;
  const nx = nextAdjacent(project, clip); if (nx) to += nx.transitionIn.duration / 2;
  return [from, to];
}

function stemChain(ctx, input, stem) {
  if (!stem || stem === 'full') return input;
  const split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2);
  const up = ctx.createGain(); up.channelCount = 2; up.channelCountMode = 'explicit'; up.channelInterpretation = 'speakers';
  input.connect(up); up.connect(split);
  const L = ctx.createGain(), R = ctx.createGain();
  split.connect(L, 0); split.connect(R, 1);
  const out = ctx.createGain();
  if (stem === 'vocals') {
    const mid = ctx.createGain(); mid.gain.value = 0.5; L.connect(mid); R.connect(mid);
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 140;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 7000;
    const pk = ctx.createBiquadFilter(); pk.type = 'peaking'; pk.frequency.value = 2500; pk.gain.value = 4; pk.Q.value = 0.8;
    mid.connect(hp).connect(lp).connect(pk); pk.connect(merge, 0, 0); pk.connect(merge, 0, 1); merge.connect(out);
  } else if (stem === 'music') {
    const inv = ctx.createGain(); inv.gain.value = -1; R.connect(inv);
    const side = ctx.createGain(); side.gain.value = 0.9; L.connect(side); inv.connect(side);
    const mid = ctx.createGain(); mid.gain.value = 0.5; L.connect(mid); R.connect(mid);
    const lo = ctx.createBiquadFilter(); lo.type = 'lowpass'; lo.frequency.value = 160; mid.connect(lo);
    const notch = ctx.createBiquadFilter(); notch.type = 'peaking'; notch.frequency.value = 2200; notch.gain.value = -9; notch.Q.value = 0.6; mid.connect(notch);
    const sum = ctx.createGain(); sum.gain.value = 0.8; side.connect(sum); lo.connect(sum); notch.connect(sum);
    const sideR = ctx.createGain(); sideR.gain.value = -1; side.connect(sideR);
    const sumR = ctx.createGain(); sumR.gain.value = 0.8; sideR.connect(sumR); lo.connect(sumR); notch.connect(sumR);
    sum.connect(merge, 0, 0); sumR.connect(merge, 0, 1); merge.connect(out);
  } else { // sfx / ambience: transient-rich highs + side
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 3500;
    const m = ctx.createGain(); m.gain.value = 0.7; L.connect(m); R.connect(m); m.connect(hp);
    hp.connect(merge, 0, 0); hp.connect(merge, 0, 1); merge.connect(out);
  }
  return out;
}

function denoiseChain(ctx, input, amt) {
  if (!amt) return input;
  const a = amt / 100;
  const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 40 + 110 * a;
  const hum = ctx.createBiquadFilter(); hum.type = 'notch'; hum.frequency.value = 60; hum.Q.value = 12;
  const hum2 = ctx.createBiquadFilter(); hum2.type = 'notch'; hum2.frequency.value = 50; hum2.Q.value = 12;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 16000 - 8500 * a;
  const hiss = ctx.createBiquadFilter(); hiss.type = 'highshelf'; hiss.frequency.value = 6000; hiss.gain.value = -10 * a;
  input.connect(hp).connect(hum).connect(hum2).connect(lp).connect(hiss);
  return hiss;
}

// ── 5.1 surround ─────────────────────────────────────────────────────
// Channel order L, R, C, LFE, Ls, Rs (WAV / AAC / Web Audio). Each track (or the bus it goes to) is placed with a preset.
export const SURROUND = { front: 'Front (L / R)', center: 'Centre (dialogue)', wide: 'All around (front + rear)', rear: 'Rear (surround L / R)', lfe: 'Subwoofer (LFE)' };
export const BUS_SURROUND = { dialogue: 'center', music: 'wide', sfx: 'front' };
/** Gains from stereo L / R into the 6 channels for a placement. → [[fromL, fromR, toChannel, gain]] */
export function surroundMap(mode) {
  const h = Math.SQRT1_2;
  switch (mode) {
    case 'center': return [[1, 0, 2, 0.5], [0, 1, 2, 0.5]];
    case 'wide': return [[1, 0, 0, h], [0, 1, 1, h], [1, 0, 4, h], [0, 1, 5, h]];
    case 'rear': return [[1, 0, 4, 1], [0, 1, 5, 1]];
    case 'lfe': return [[1, 0, 3, 0.5], [0, 1, 3, 0.5]];
    default: return [[1, 0, 0, 1], [0, 1, 1, 1]];
  }
}
function place51(ctx, node, mode, out) {
  const st = ctx.createGain(); st.channelCount = 2; st.channelCountMode = 'explicit'; st.channelInterpretation = 'speakers'; // mono → L = R
  if (mode === 'lfe') { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 120; node.connect(lp).connect(st); } else node.connect(st);
  const sp = ctx.createChannelSplitter(2), mg = ctx.createChannelMerger(6); st.connect(sp);
  for (const [l, , ch, g] of surroundMap(mode)) { const gn = ctx.createGain(); gn.gain.value = g; sp.connect(gn, l ? 0 : 1); gn.connect(mg, 0, ch); }
  mg.connect(out);
}
/**
 * The master safety limiter: a hard compressor at the ceiling, followed by a gain that takes back the "makeup gain" every
 * browser's DynamicsCompressorNode adds by itself (0.6 × the gain it takes off a full-scale signal), which would otherwise
 * push peaks above the ceiling. Returns the output node; `.input` is where to connect.
 */
export function limiterNode(ctx, ceiling = -1.5, ratio = 20) {
  const lim = ctx.createDynamicsCompressor(); lim.threshold.value = ceiling ?? -1.5; lim.knee.value = 0; lim.ratio.value = ratio; lim.attack.value = 0.001; lim.release.value = 0.12;
  const back = ctx.createGain(); back.gain.value = dbToGain(limiterMakeupDb(ceiling ?? -1.5, ratio) * -1);
  lim.connect(back); back.input = lim; return back;
}
/** The makeup gain (dB) a DynamicsCompressorNode adds with this threshold and ratio (no knee). */
export const limiterMakeupDb = (threshold, ratio = 20) => 0.6 * -threshold * (1 - 1 / ratio);
/** A view of the project that plays only one stem: tracks routed to bus `stem` ('other' = not routed), no master limiter. */
export function stemView(project, stem) {
  return { ...project, tracks: project.tracks.map((t) => ({ ...t, solo: false, muted: t.muted || (t.bus || 'other') !== stem })), master: { ...project.master, limiter: false } };
}
/** Stems that have sound in them: bus ids plus 'other'. */
export function stemsOf(project) {
  const used = new Set();
  for (const c of Object.values(project.clips)) {
    const t = project.tracks.find((x) => x.id === c.trackId); if (!t || t.muted) continue;
    if (c.type === 'audio' || (c.type === 'video' && !c.audio?.detached && !c.audio?.muted && project.assets[c.assetId]?.hasAudio)) used.add(t.bus || 'other');
  }
  return ['dialogue', 'music', 'sfx', 'other'].filter((s) => used.has(s));
}

/** Build the bus graph (tracks + master) on any BaseAudioContext. With a 6-channel destination it mixes 5.1. */
export function buildBuses(ctx, project, destination, t0 = 0, when = 0, tEnd = null) {
  if (destination.channelCount === 6 && destination.maxChannelCount >= 6) return buildBuses51(ctx, project, destination, t0, when, tEnd);
  // timeline-time keyframes on track / bus / master effects run from t0 (at context time `when`) to tEnd
  const S = tEnd == null ? null : { t0, startAt: when, dur: Math.max(0, tEnd - t0) };
  const master = ctx.createGain(); master.gain.value = dbToGain(project.master.gainDb);
  const mOut = buildAfx(ctx, master, project.master.fx, S);
  if (project.master.limiter !== false) { // brick-wall-ish safety limiter (true-peak headroom)
    mOut.connect(limiterNode(ctx, project.master.ceiling)).connect(destination);
  } else mOut.connect(destination);
  // submix buses (Dialogue / Music / SFX): tracks routed to one go through its effects and fader
  const subs = new Map();
  for (const [bid, b] of Object.entries(project.buses || {})) {
    const input = ctx.createGain(), g = ctx.createGain(); g.gain.value = b.muted ? 0 : dbToGain(b.gainDb || 0);
    buildAfx(ctx, input, b.fx, S).connect(g).connect(master);
    subs.set(bid, { input, g, b });
  }
  const anySolo = project.tracks.some((t) => t.kind === 'audio' && t.solo);
  const buses = new Map();
  for (const t of project.tracks) {
    const input = ctx.createGain(), g = ctx.createGain(), p = ctx.createStereoPanner();
    g.gain.value = trackGain(t, anySolo, project);
    p.pan.value = clamp(t.pan / 100, -1, 1);
    buildAfx(ctx, input, t.fx, S).connect(g);
    g.connect(p).connect(subs.get(t.bus)?.input || master);
    buses.set(t.id, { input, g, p, t });
  }
  return { master, buses, subs };
}
function buildBuses51(ctx, project, destination, t0, when, tEnd) {
  const S = tEnd == null ? null : { t0, startAt: when, dur: Math.max(0, tEnd - t0) };
  const master = ctx.createGain(); master.channelCount = 6; master.channelCountMode = 'explicit'; master.channelInterpretation = 'discrete';
  master.gain.value = dbToGain(project.master.gainDb);
  destination.channelCountMode = 'explicit'; destination.channelInterpretation = 'discrete';
  if (project.master.limiter !== false) { // one limiter per channel (the compressor node itself is stereo-only)
    const sp = ctx.createChannelSplitter(6), mg = ctx.createChannelMerger(6); master.connect(sp);
    for (let ch = 0; ch < 6; ch++) { const lim = limiterNode(ctx, project.master.ceiling); sp.connect(lim.input, ch); lim.connect(mg, 0, ch); }
    mg.connect(destination);
  } else master.connect(destination);
  const subs = new Map();
  for (const [bid, b] of Object.entries(project.buses || {})) {
    const input = ctx.createGain(), g = ctx.createGain(); g.gain.value = b.muted ? 0 : dbToGain(b.gainDb || 0);
    buildAfx(ctx, input, b.fx, S).connect(g);
    place51(ctx, g, b.surround || BUS_SURROUND[bid] || 'front', master);
    subs.set(bid, { input, g, b });
  }
  const anySolo = project.tracks.some((t) => t.kind === 'audio' && t.solo);
  const buses = new Map();
  for (const t of project.tracks) {
    const input = ctx.createGain(), g = ctx.createGain(), p = ctx.createStereoPanner();
    g.gain.value = trackGain(t, anySolo, project); p.pan.value = clamp(t.pan / 100, -1, 1);
    buildAfx(ctx, input, t.fx, S).connect(g); g.connect(p);
    const sub = subs.get(t.bus);
    if (sub) p.connect(sub.input); else place51(ctx, p, t.surround || 'front', master);
    buses.set(t.id, { input, g, p, t });
  }
  return { master, buses, subs };
}
function trackGain(t, anySolo, project) {
  if (t.kind !== 'audio') { // video tracks carry embedded audio
    const audioSolo = anySolo; return t.muted || audioSolo ? 0 : dbToGain(t.gainDb || 0);
  }
  if (t.muted || (anySolo && !t.solo)) return 0;
  return dbToGain(t.gainDb);
}

/** Voice cleanup: high-pass → split-band de-esser → warmth/presence EQ → leveling compressor. */
export function voiceChain(ctx, input, v) {
  if (!v || !v.enabled) return input;
  const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = v.hp ?? 80; hp.Q.value = 0.7;
  input.connect(hp);
  let node = hp;
  if ((v.deess ?? 50) > 0) { // split-band de-esser: compress only the sibilance band
    const lo = ctx.createBiquadFilter(); lo.type = 'lowpass'; lo.frequency.value = 5200; lo.Q.value = 0.5;
    const hi = ctx.createBiquadFilter(); hi.type = 'highpass'; hi.frequency.value = 5200; hi.Q.value = 0.5;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -12 - (v.deess ?? 50) * 0.3; comp.ratio.value = 8; comp.knee.value = 4; comp.attack.value = 0.002; comp.release.value = 0.08;
    const sum = ctx.createGain(); node.connect(lo).connect(sum); node.connect(hi).connect(comp).connect(sum); node = sum;
  }
  const warm = ctx.createBiquadFilter(); warm.type = 'lowshelf'; warm.frequency.value = 220; warm.gain.value = v.warmth ?? 1;
  const pres = ctx.createBiquadFilter(); pres.type = 'peaking'; pres.frequency.value = 3200; pres.Q.value = 0.9; pres.gain.value = v.presence ?? 3;
  node.connect(warm).connect(pres); node = pres;
  const amt = (v.comp ?? 50) / 100;
  if (amt > 0) {
    const c = ctx.createDynamicsCompressor(); c.threshold.value = -12 - 22 * amt; c.ratio.value = 2 + 3 * amt; c.knee.value = 8; c.attack.value = 0.006; c.release.value = 0.18;
    const mk = ctx.createGain(); mk.gain.value = Math.pow(10, (amt * 7) / 20); node.connect(c).connect(mk); node = mk;
  }
  return node;
}

// ── voice changer (CapCut-style voice filters) ─────────────────────────
export const VOICE_FX = {
  chipmunk: { label: '🐿 Chipmunk', semis: 7 }, high: { label: '🎈 High voice', semis: 4 }, deep: { label: '🐻 Deep voice', semis: -5 },
  monster: { label: '👹 Monster', semis: -8, drive: 0.5, verb: 0.25 }, robot: { label: '🤖 Robot', ring: 55 }, droid: { label: '👾 Cute droid', semis: 5, ring: 90 },
  telephone: { label: '📞 Telephone', band: [350, 3200], drive: 0.25 }, megaphone: { label: '📢 PA announcer', band: [500, 2800], drive: 0.7 },
  radio: { label: '📻 Retro radio', band: [400, 4200], drive: 0.35 }, cheapMic: { label: '🎙 Cheap mic', band: [700, 3000], drive: 0.6 },
  echo: { label: '🔁 Echo', echo: 0.32 }, hall: { label: '⛪ Big hall', verb: 0.55 }, underwater: { label: '🌊 Underwater', lowpass: 520, wobble: true },
  vibrato: { label: '〰 Wobble', vibrato: true },
};
function shaper(ctx, amt) { const ws = ctx.createWaveShaper(), n = 1024, c = new Float32Array(n), k = amt * 60 + 1; for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = ((1 + k) * x) / (1 + k * Math.abs(x)); } ws.curve = c; ws.oversample = '2x'; return ws; }
const irCache = new WeakMap();
function reverbIR(ctx, secs = 2.4) { let ir = irCache.get(ctx); if (ir) return ir; const n = Math.floor(ctx.sampleRate * secs); ir = ctx.createBuffer(2, n, ctx.sampleRate); for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3); } irCache.set(ctx, ir); return ir; }
/** Delay-line pitch shifter (two crossfaded, ramping delays). semis: semitones up (+) or down (−). */
function pitchShift(ctx, input, semis, sources, at, dur) {
  const ratio = Math.pow(2, semis / 12), up = ratio > 1, mult = Math.min(1, Math.abs(ratio - 1) * 2);
  const bufT = 0.1, fadeT = 0.05, sr = ctx.sampleRate, l1 = Math.floor(bufT * sr), l2 = Math.floor((bufT - 2 * fadeT) * sr), len = l1 + l2;
  const ramp = ctx.createBuffer(1, len, sr), rp = ramp.getChannelData(0);
  for (let i = 0; i < l1; i++) rp[i] = up ? (l1 - i) / len : i / l1;
  const fade = ctx.createBuffer(1, len, sr), fp = fade.getChannelData(0), fl = Math.floor(fadeT * sr);
  for (let i = 0; i < l1; i++) fp[i] = i < fl ? Math.sqrt(i / fl) : i >= l1 - fl ? Math.sqrt(1 - (i - (l1 - fl)) / fl) : 1;
  const out = ctx.createGain(), t0 = Math.max(at, ctx.currentTime), t1 = t0 + bufT - fadeT;
  for (const st of [t0, t1]) {
    const mod = ctx.createBufferSource(); mod.buffer = ramp; mod.loop = true;
    const mg = ctx.createGain(); mg.gain.value = 0.5 * bufT * mult; const d = ctx.createDelay(1); d.delayTime.value = 0;
    mod.connect(mg).connect(d.delayTime);
    const fd = ctx.createBufferSource(); fd.buffer = fade; fd.loop = true; const mix = ctx.createGain(); mix.gain.value = 0; fd.connect(mix.gain);
    input.connect(d).connect(mix).connect(out);
    for (const s of [mod, fd]) { s.start(st); s.stop(t0 + dur + 1); sources.push(s); }
  }
  return out;
}
/** Apply a voice filter by name. Extra oscillators/loops are added to `sources` so they stop with playback. */
export function voiceFx(ctx, input, name, sources = [], at = 0, dur = 1) {
  const V = VOICE_FX[name]; if (!V) return input;
  let node = input;
  if (V.semis) node = pitchShift(ctx, node, V.semis, sources, at, dur);
  if (V.band) { const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = V.band[0]; const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = V.band[1]; const pk = ctx.createBiquadFilter(); pk.type = 'peaking'; pk.frequency.value = (V.band[0] + V.band[1]) / 2; pk.gain.value = 6; node.connect(hp).connect(lp).connect(pk); node = pk; }
  if (V.drive) { const ws = shaper(ctx, V.drive), g = ctx.createGain(); g.gain.value = 0.7; node.connect(ws).connect(g); node = g; }
  if (V.ring) { const rm = ctx.createGain(); rm.gain.value = 0; const osc = ctx.createOscillator(); osc.type = 'sine'; osc.frequency.value = V.ring; osc.connect(rm.gain); const t0 = Math.max(at, ctx.currentTime); osc.start(t0); osc.stop(t0 + dur + 1); sources.push(osc); const mix = ctx.createGain(); node.connect(rm).connect(mix); const dry = ctx.createGain(); dry.gain.value = 0.25; node.connect(dry).connect(mix); node = mix; }
  if (V.lowpass) { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = V.lowpass; lp.Q.value = 4; if (V.wobble) { const o = ctx.createOscillator(); o.frequency.value = 0.7; const og = ctx.createGain(); og.gain.value = 180; o.connect(og).connect(lp.frequency); const t0 = Math.max(at, ctx.currentTime); o.start(t0); o.stop(t0 + dur + 1); sources.push(o); } node.connect(lp); node = lp; }
  if (V.vibrato) { const d = ctx.createDelay(0.05); d.delayTime.value = 0.006; const o = ctx.createOscillator(); o.frequency.value = 6; const og = ctx.createGain(); og.gain.value = 0.003; o.connect(og).connect(d.delayTime); const t0 = Math.max(at, ctx.currentTime); o.start(t0); o.stop(t0 + dur + 1); sources.push(o); node.connect(d); node = d; }
  if (V.echo) { const d = ctx.createDelay(2); d.delayTime.value = V.echo; const fb = ctx.createGain(); fb.gain.value = 0.42; const wet = ctx.createGain(); wet.gain.value = 0.5; const mix = ctx.createGain(); node.connect(mix); node.connect(d); d.connect(fb).connect(d); d.connect(wet).connect(mix); node = mix; }
  if (V.verb) { const cv = ctx.createConvolver(); cv.buffer = reverbIR(ctx); const wet = ctx.createGain(); wet.gain.value = V.verb; const mix = ctx.createGain(); node.connect(mix); node.connect(cv).connect(wet).connect(mix); node = mix; }
  const lim = ctx.createDynamicsCompressor(); lim.threshold.value = -4; lim.knee.value = 2; lim.ratio.value = 14; lim.attack.value = 0.003; lim.release.value = 0.12; // keep it from clipping
  node.connect(lim);
  return lim;
}

/**
 * Schedule every audible clip from timeline time t0. `when` = ctx time of t0.
 * Long recordings (asset.large) stream 10 s decoded segments instead of one huge buffer;
 * `live` (realtime) schedules a rolling window and returns pumps to extend it.
 */
export function scheduleClips(ctx, project, buses, t0, when, tEnd = Infinity, live = null) {
  project = audioView(project); // compound clips' inner audio + multicam audio angle
  const sources = [];
  for (const tr of project.tracks) {
    const bus = buses.get(tr.id); if (!bus) continue;
    for (const clip of trackClips(project, tr.id)) {
      if (!clipHasAudio(project, clip) || clip.audio.muted || clip.enabled === false) continue;
      const a = project.assets[clip.assetId]; const r = runtime(clip.assetId);
      const large = !!(a?.large && r && !r.audio && r.blob);
      if (!r || (!r.audio && !large)) continue;
      if (large && clip.reverse) continue; // reverse playback of streamed audio isn't supported
      const [w0, w1] = audibleWindow(project, clip);
      const cs = clip.start + w0, ce = clip.start + w1;
      if (ce <= t0 || cs >= tEnd) continue;
      const startLocal = Math.max(w0, t0 - clip.start);
      const endLocal = Math.min(w1, tEnd - clip.start);
      if (endLocal <= startLocal) continue;
      const sp = clip.props.speed;
      const constSpeed = !sp.k || !sp.k.length;
      const rate = Math.max(0.0625, Math.abs(val(sp, startLocal)));
      // per-clip chain: input → stems → denoise → voice → gain curve → pan → track bus
      const inp = ctx.createGain();
      let node = stemChain(ctx, inp, clip.audio.stem);
      node = denoiseChain(ctx, node, clip.audio.denoise);
      node = voiceChain(ctx, node, clip.audio.voice);
      node = voiceFx(ctx, node, clip.audio.vfx, sources, when + (clip.start + startLocal - t0), endLocal - startLocal);
      const startAt = when + (clip.start + startLocal - t0);
      const dur = endLocal - startLocal;
      node = buildAfx(ctx, node, clip.audio.fx, { t0: startLocal, startAt, dur }); // clip effect stack (clip-local keyframes)
      const g = ctx.createGain(); const pan = ctx.createStereoPanner();
      node.connect(g).connect(pan).connect(bus.input || bus.g);
      const n = Math.max(2, Math.ceil(dur * CURVE_RATE));
      const curve = new Float32Array(n);
      for (let i = 0; i < n; i++) curve[i] = clipGainAt(project, clip, startLocal + (i / (n - 1)) * dur);
      g.gain.value = curve[0];
      try { g.gain.setValueCurveAtTime(curve, Math.max(startAt, ctx.currentTime), dur); } catch { g.gain.value = curve[0]; }
      const pk = clip.props.pan;
      pan.pan.value = clamp(val(pk, startLocal) / 100, -1, 1);
      if (pk.k && pk.k.length) {
        const pc = new Float32Array(n); for (let i = 0; i < n; i++) pc[i] = clamp(val(pk, startLocal + (i / (n - 1)) * dur) / 100, -1, 1);
        try { pan.pan.setValueCurveAtTime(pc, Math.max(startAt, ctx.currentTime), dur); } catch {}
      }
      if (large) { scheduleLarge(ctx, clip, a, inp, t0, when, startLocal, endLocal, rate, sources, live); continue; }
      const src = ctx.createBufferSource(); src.buffer = clip.reverse ? reversedBuffer(r, ctx) : r.audio;
      src.playbackRate.value = rate;
      if (!constSpeed) {
        const m = Math.max(2, Math.ceil(dur * 50));
        const rc = new Float32Array(m);
        for (let i = 0; i < m; i++) rc[i] = Math.max(0.0625, Math.abs(val(sp, startLocal + (i / (m - 1)) * dur)));
        try { src.playbackRate.setValueCurveAtTime(rc, startAt, dur); } catch {}
      }
      src.connect(inp);
      let offset = srcTime(clip, Math.max(0, startLocal));
      if (startLocal < 0) offset = Math.max(0, clip.in + startLocal * rate);
      if (clip.reverse) offset = r.audio.duration - offset;
      offset = clamp(offset, 0, r.audio.duration - 0.001);
      src.start(Math.max(startAt, ctx.currentTime), offset, dur * rate + 0.05);
      sources.push(src);
    }
  }
  return sources;
}

/** Streamed segments for long recordings (constant speed). */
function scheduleLarge(ctx, clip, asset, inp, t0, when, startLocal, endLocal, rate, sources, live) {
  const s0 = startLocal < 0 ? Math.max(0, clip.in + startLocal * rate) : srcTime(clip, startLocal);
  const s1 = s0 + (endLocal - startLocal) * rate;
  let k = Math.floor(s0 / SEG); const kEnd = Math.floor(Math.max(s0, s1 - 1e-6) / SEG);
  const pump = (horizonTl) => {
    while (k <= kEnd) {
      const segStart = k * SEG; const a0 = Math.max(s0, segStart), a1 = Math.min(s1, segStart + SEG);
      const tl = clip.start + startLocal + (a0 - s0) / rate;
      if (tl > horizonTl) return;
      const kk = k++; if (a1 <= a0) continue;
      const at = when + (tl - t0);
      const play = (buf) => {
        if (!buf || live?.dead) return;
        let st = at, off = a0 - segStart, du = a1 - a0; const now = ctx.currentTime;
        if (live && st < now) { const late = (now - st) * rate; off += late; du -= late; st = now; }
        if (du <= 0.004 || off >= buf.duration) return;
        const src = ctx.createBufferSource(); src.buffer = buf; src.playbackRate.value = rate; src.connect(inp);
        src.start(st, off, Math.min(du, buf.duration - off)); sources.push(src);
      };
      const buf = segment(asset, kk);
      if (buf) play(buf); else if (live) loadSegment(asset, kk).then(play);
    }
  };
  if (live) { pump(t0 + 25); live.pumps.push(pump); } else pump(Infinity);
}

function reversedBuffer(r, ctx) {
  if (r.reversed) return r.reversed;
  const a = r.audio, b = new AudioBuffer({ length: a.length, numberOfChannels: a.numberOfChannels, sampleRate: a.sampleRate });
  for (let c = 0; c < a.numberOfChannels; c++) { const s = a.getChannelData(c), d = b.getChannelData(c); for (let i = 0, n = s.length; i < n; i++) d[i] = s[n - 1 - i]; }
  r.reversed = b; return b;
}

// ── realtime engine ──────────────────────────────────────────────────
class AudioEngine {
  constructor() { this.ctx = null; this.sources = []; this.buses = null; }
  ensure() {
    if (this.ctx) return this.ctx;
    const ctx = (this.ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' }));
    this.out = ctx.createGain(); this.out.connect(ctx.destination);
    // meters: L/R peak + K-weighted loudness
    this.split = ctx.createChannelSplitter(2);
    this.anL = ctx.createAnalyser(); this.anR = ctx.createAnalyser(); this.anL.fftSize = this.anR.fftSize = 2048;
    this.out.connect(this.split); this.split.connect(this.anL, 0); this.split.connect(this.anR, 1);
    const shelf = ctx.createBiquadFilter(); shelf.type = 'highshelf'; shelf.frequency.value = 1500; shelf.gain.value = 4;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 38; hp.Q.value = 0.5;
    this.anK = ctx.createAnalyser(); this.anK.fftSize = 4096;
    this.out.connect(shelf).connect(hp).connect(this.anK);
    this.exportDest = null; this.lufsHist = []; this.integrated = [];
    this.bufL = new Float32Array(2048); this.bufR = new Float32Array(2048); this.bufK = new Float32Array(4096);
    this.peakHold = [{ v: -60, t: 0 }, { v: -60, t: 0 }];
    return ctx;
  }
  async resume() { this.ensure(); await ensureWorklets(this.ctx); if (this.ctx.state !== 'running') await this.ctx.resume().catch(() => {}); }
  start(project, t0) {
    this.stop(); const ctx = this.ensure();
    this.project = project;
    const when = ctx.currentTime + 0.06;
    this.buses = buildBuses(ctx, project, this.out, t0, when, Math.max(t0 + 1, projectDuration(project)));
    this.trackAnalysers = new Map();
    for (const [id, b] of this.buses.buses) { const an = ctx.createAnalyser(); an.fftSize = 1024; b.p.connect(an); this.trackAnalysers.set(id, an); }
    for (const [id, b] of this.buses.subs) { const an = ctx.createAnalyser(); an.fftSize = 1024; b.g.connect(an); this.trackAnalysers.set('bus:' + id, an); }
    this.live = { dead: false, pumps: [] };
    this.sources = scheduleClips(ctx, project, this.buses.buses, t0, when, Infinity, this.live);
    this.t0 = t0; this.when = when; this.integrated = [];
    if (this.live.pumps.length) { const live = this.live; this.pumpTimer = setInterval(() => { const tl = t0 + (ctx.currentTime - when); for (const p of live.pumps) p(tl + 25); }, 1000); }
    return when;
  }
  stop() {
    if (this.live) this.live.dead = true; clearInterval(this.pumpTimer);
    for (const s of this.sources) { try { s.stop(); } catch {} try { s.disconnect(); } catch {} }
    this.sources = [];
    if (this.buses) { try { this.buses.master.disconnect(); } catch {} this.buses = null; }
  }
  /** Live mixer updates without rescheduling. */
  updateBuses(project) {
    if (!this.buses) return;
    const anySolo = project.tracks.some((t) => t.kind === 'audio' && t.solo);
    for (const t of project.tracks) {
      const b = this.buses.buses.get(t.id); if (!b) continue;
      b.g.gain.setTargetAtTime(trackGain(t, anySolo, project), this.ctx.currentTime, 0.015);
      b.p.pan.setTargetAtTime(clamp(t.pan / 100, -1, 1), this.ctx.currentTime, 0.015);
    }
    for (const [bid, b] of this.buses.subs || []) { const bb = project.buses?.[bid]; if (bb) b.g.gain.setTargetAtTime(bb.muted ? 0 : dbToGain(bb.gainDb || 0), this.ctx.currentTime, 0.015); }
    this.buses.master.gain.setTargetAtTime(dbToGain(project.master.gainDb), this.ctx.currentTime, 0.015);
  }
  /** Audio scrubbing: a short grain of every audible clip at timeline time t (raw clip audio, no effects). */
  scrub(project, t) {
    if (this.sources.length) return;
    if (!this.ctx && !(navigator.userActivation?.hasBeenActive)) return; // no audio before the first click/key
    const ctx = this.ensure(); if (ctx.state !== 'running') ctx.resume().catch(() => {});
    const now = performance.now(); if (now - (this._scrubAt || 0) < 45) return; this._scrubAt = now;
    const P = audioView(project), anySolo = P.tracks.some((x) => x.kind === 'audio' && x.solo), len = 0.085, at = ctx.currentTime + 0.01, mg = dbToGain(P.master?.gainDb || 0);
    for (const tr of P.tracks) {
      const tg = trackGain(tr, anySolo, P); if (tg <= 0) continue;
      for (const clip of trackClips(P, tr.id)) {
        if (t < clip.start || t >= clipEnd(clip) || clip.reverse || clip.enabled === false || clip.audio.muted || !clipHasAudio(P, clip)) continue;
        const r = runtime(clip.assetId); if (!r?.audio) continue;
        const local = t - clip.start, off = clamp(srcTime(clip, local), 0, r.audio.duration - 0.02), v = clipGainAt(P, clip, local) * tg * mg;
        const src = ctx.createBufferSource(), g = ctx.createGain(); src.buffer = r.audio;
        g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(v, at + 0.008); g.gain.setValueAtTime(v, at + len - 0.02); g.gain.linearRampToValueAtTime(0, at + len);
        src.connect(g).connect(this.out); src.start(at, off, len); src.onended = () => { try { g.disconnect(); } catch {} };
      }
    }
  }
  meters() {
    if (!this.ctx) return null;
    const pk = (an, buf) => { an.getFloatTimeDomainData(buf); let m = 0; for (let i = 0; i < buf.length; i++) { const v = Math.abs(buf[i]); if (v > m) m = v; } return gainToDb(m); };
    const L = pk(this.anL, this.bufL), R = pk(this.anR, this.bufR);
    this.anK.getFloatTimeDomainData(this.bufK);
    let ms = 0; for (let i = 0; i < this.bufK.length; i++) ms += this.bufK[i] * this.bufK[i]; ms /= this.bufK.length;
    const now = performance.now();
    this.lufsHist.push({ t: now, ms }); while (this.lufsHist.length && now - this.lufsHist[0].t > 3000) this.lufsHist.shift();
    const mom = this.lufsHist.filter((x) => now - x.t < 400);
    const lufs = (arr) => { if (!arr.length) return -70; const m = arr.reduce((a, b) => a + b.ms, 0) / arr.length; return m > 0 ? -0.691 + 10 * Math.log10(m * 2) : -70; };
    const M = lufs(mom), S = lufs(this.lufsHist);
    if (M > -70) this.integrated.push(ms);
    const I = this.integrated.length ? -0.691 + 10 * Math.log10(Math.max(1e-12, (this.integrated.reduce((a, b) => a + b, 0) / this.integrated.length) * 2)) : -70;
    for (const [i, v] of [L, R].entries()) { const h = this.peakHold[i]; if (v > h.v || now - h.t > 1500) { h.v = v; h.t = now; } }
    const tracks = {};
    if (this.trackAnalysers) { const buf = new Float32Array(1024); for (const [id, an] of this.trackAnalysers) tracks[id] = pk(an, buf); }
    return { L, R, holdL: this.peakHold[0].v, holdR: this.peakHold[1].v, momentary: M, shortTerm: S, integrated: I, tracks };
  }
  /** MediaStream of the master bus (for MediaRecorder export fallback). */
  stream() { this.ensure(); if (!this.exportDest) { this.exportDest = this.ctx.createMediaStreamDestination(); this.out.connect(this.exportDest); } return this.exportDest.stream; }
}
export const audio = new AudioEngine();

/** Offline mixdown of [t0, t1] → AudioBuffer. opts: { channels: 2 | 6 (5.1), stem: bus id | 'other' } */
export async function renderMix(project, t0, t1, sampleRate = 48000, opts = {}) {
  if (opts.stem) project = stemView(project, opts.stem);
  await prefetchProject(audioView(project), t0, t1);
  const len = Math.max(1, Math.ceil((t1 - t0) * sampleRate));
  const ctx = new OfflineAudioContext(opts.channels === 6 ? 6 : 2, len, sampleRate);
  await ensureWorklets(ctx);
  const { buses } = buildBuses(ctx, project, ctx.destination, t0, 0, t1);
  scheduleClips(ctx, project, buses, t0, 0, t1);
  return ctx.startRendering();
}

/** RMS envelope of a decoded buffer (for analysis/ducking). */
export function rmsEnvelope(buffer, hop = 0.02) {
  const sr = buffer.sampleRate, n = Math.floor(buffer.duration / hop), win = Math.floor(sr * hop);
  const chs = [...Array(buffer.numberOfChannels)].map((_, i) => buffer.getChannelData(i));
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0; const o = i * win;
    for (let j = 0; j < win; j += 2) { let v = 0; for (const c of chs) v += c[o + j] || 0; v /= chs.length; s += v * v; }
    out[i] = Math.sqrt(s / (win / 2));
  }
  return { hop, rms: out };
}
export { clipEnd };
