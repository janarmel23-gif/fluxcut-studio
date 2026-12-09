// Audio effect stacks for clips, tracks and submix buses (Dialogue / Music / SFX):
// parametric EQ, compressor, noise gate (AudioWorklet), reverb, delay, limiter, de-esser, saturation.
// Numeric parameters are keyframeable ({v, k}); clip effects use clip-local time, track and bus effects
// use timeline time. The same builders run in realtime playback and in the offline mixdown.
import { val } from '../core/keyframes.js';
import { dbToGain, clamp, uid } from '../core/util.js';

const p = (label, min, max, step, def, extra = {}) => ({ label, min, max, step, def, ...extra });
export const AFX_DEFS = {
  eq: {
    name: 'Parametric EQ', icon: '〰',
    params: {
      hp: p('High-pass Hz', 10, 600, 1, 10), lowFreq: p('Low shelf Hz', 30, 600, 1, 120), lowGain: p('Low shelf dB', -18, 18, 0.1, 0),
      midFreq: p('Mid Hz', 150, 9000, 1, 1200), midGain: p('Mid dB', -18, 18, 0.1, 0), midQ: p('Mid width (Q)', 0.2, 10, 0.05, 1),
      highFreq: p('High shelf Hz', 1500, 18000, 10, 8000), highGain: p('High shelf dB', -18, 18, 0.1, 0), lp: p('Low-pass Hz', 1000, 22000, 10, 22000),
    },
  },
  compressor: {
    name: 'Compressor', icon: '▤',
    params: { threshold: p('Threshold dB', -60, 0, 0.5, -20), ratio: p('Ratio', 1, 20, 0.1, 3), attack: p('Attack ms', 0.1, 200, 0.1, 8), release: p('Release ms', 10, 1000, 1, 180), knee: p('Knee dB', 0, 30, 0.5, 6), makeup: p('Make-up dB', 0, 24, 0.1, 3) },
  },
  gate: {
    name: 'Noise Gate', icon: '⊓',
    params: { threshold: p('Threshold dB', -90, 0, 0.5, -48), range: p('Reduction dB', 0, 80, 1, 30), attack: p('Attack ms', 0.1, 50, 0.1, 2), hold: p('Hold ms', 0, 500, 1, 60), release: p('Release ms', 5, 1000, 1, 150) },
  },
  deesser: {
    name: 'De-esser', icon: 'ś',
    params: { freq: p('Frequency Hz', 3000, 11000, 10, 6500), threshold: p('Threshold dB', -60, 0, 0.5, -30), amount: p('Reduction ratio', 1, 20, 0.1, 6) },
  },
  saturation: {
    name: 'Saturation / Warmth', icon: '♨',
    params: { drive: p('Drive %', 0, 100, 1, 25), tone: p('Tone Hz', 1000, 18000, 10, 9000), mix: p('Mix %', 0, 100, 1, 60) },
  },
  delay: {
    name: 'Delay / Echo', icon: '⋯',
    params: { time: p('Time ms', 10, 2000, 1, 340), feedback: p('Feedback %', 0, 95, 1, 35), tone: p('Tone Hz', 500, 16000, 10, 5000), mix: p('Mix %', 0, 100, 1, 25) },
  },
  reverb: {
    name: 'Reverb', icon: '◌',
    params: { size: p('Room size s', 0.2, 8, 0.1, 2, { anim: false }), predelay: p('Pre-delay ms', 0, 250, 1, 18), tone: p('Tone Hz', 800, 16000, 10, 6500), mix: p('Mix %', 0, 100, 1, 22) },
  },
  limiter: {
    name: 'Limiter', icon: '⊤',
    params: { gain: p('Input gain dB', 0, 24, 0.1, 0), ceiling: p('Ceiling dB', -12, 0, 0.1, -1), release: p('Release ms', 10, 1000, 1, 90) },
  },
};
export const AFX_PRESETS = {
  podcast: { name: '🎙 Podcast voice', chain: [['gate', { threshold: -50, range: 18 }], ['eq', { hp: 80, lowGain: -2, midFreq: 3200, midGain: 2.5, midQ: 0.9, highGain: 2 }], ['deesser', {}], ['compressor', { threshold: -22, ratio: 3.5, makeup: 4 }], ['limiter', { ceiling: -1 }]] },
  dialog: { name: '🎬 Film dialogue', chain: [['eq', { hp: 70, midFreq: 250, midGain: -2, midQ: 1.2, highGain: 1.5 }], ['compressor', { threshold: -24, ratio: 2.5, makeup: 2.5 }]] },
  phone: { name: '📞 Telephone', chain: [['eq', { hp: 380, lp: 3400, midFreq: 1700, midGain: 6, midQ: 1.4 }], ['saturation', { drive: 45, mix: 70 }]] },
  music: { name: '🎵 Music under voice', chain: [['eq', { midFreq: 2500, midGain: -4, midQ: 0.7 }], ['compressor', { threshold: -18, ratio: 2, makeup: 0 }]] },
  hall: { name: '🏛 Big hall', chain: [['reverb', { size: 4.5, predelay: 35, mix: 32 }]] },
  echo: { name: '🗻 Canyon echo', chain: [['delay', { time: 520, feedback: 45, mix: 32 }]] },
  master: { name: '📢 Loud & clean master', chain: [['eq', { hp: 28 }], ['compressor', { threshold: -16, ratio: 2, attack: 25, release: 250, makeup: 2 }], ['limiter', { gain: 3, ceiling: -1 }]] },
};
export const BUS_DEFS = { dialogue: 'Dialogue', music: 'Music', sfx: 'SFX' };

export function newAudioFx(type, values = {}) {
  const def = AFX_DEFS[type]; if (!def) throw new Error('Unknown audio effect ' + type);
  return { id: uid('afx'), type, enabled: true, params: Object.fromEntries(Object.entries(def.params).map(([k, d]) => [k, { v: values[k] ?? d.def, k: [] }])) };
}
export function ensureBuses(project) {
  project.buses ||= {};
  for (const [id, name] of Object.entries(BUS_DEFS)) project.buses[id] ||= { name, gainDb: 0, muted: false, fx: [] };
  return project.buses;
}
const active = (list) => (list || []).filter((f) => f.enabled !== false && AFX_DEFS[f.type]);
export const hasAfx = (list) => active(list).length > 0;

// ── noise gate worklet ───────────────────────────────────────────────
const GATE_SRC = `class FcGate extends AudioWorkletProcessor {
  static get parameterDescriptors() { return [{ name: 'threshold', defaultValue: -48 }, { name: 'range', defaultValue: 30 }, { name: 'attack', defaultValue: 2 }, { name: 'hold', defaultValue: 60 }, { name: 'release', defaultValue: 150 }]; }
  constructor() { super(); this.env = 0; this.g = 1; this.hold = 0; }
  process(inputs, outputs, P) {
    const inp = inputs[0], out = outputs[0]; if (!inp || !inp.length) return true;
    const n = inp[0].length, sr = sampleRate, at = (k, i) => (P[k].length > 1 ? P[k][i] : P[k][0]);
    const dec = Math.exp(-1 / (sr * 0.01));
    for (let i = 0; i < n; i++) {
      let pk = 0; for (let c = 0; c < inp.length; c++) { const v = Math.abs(inp[c][i]); if (v > pk) pk = v; }
      this.env = pk > this.env ? pk : this.env * dec;
      const thr = Math.pow(10, at('threshold', i) / 20), floor = Math.pow(10, -at('range', i) / 20);
      let target = floor;
      if (this.env >= thr) { target = 1; this.hold = at('hold', i) * sr / 1000; } else if (this.hold > 0) { target = 1; this.hold--; }
      const ms = target > this.g ? at('attack', i) : at('release', i);
      const coef = Math.exp(-1 / (sr * Math.max(0.0001, ms / 1000)));
      this.g = target + (this.g - target) * coef;
      for (let c = 0; c < out.length; c++) out[c][i] = (inp[c] || inp[0])[i] * this.g;
    }
    return true;
  }
}
registerProcessor('fc-gate', FcGate);`;
const worklets = new WeakMap();
let gateUrl = null;
/** Load the worklet processors into a context (realtime or offline). Safe to call repeatedly. */
export function ensureWorklets(ctx) {
  if (!ctx?.audioWorklet) return Promise.resolve(false);
  if (!worklets.has(ctx)) {
    gateUrl ||= URL.createObjectURL(new Blob([GATE_SRC], { type: 'application/javascript' }));
    const st = { ready: false };
    st.promise = ctx.audioWorklet.addModule(gateUrl).then(() => (st.ready = true)).catch((e) => { console.warn('Noise gate unavailable', e); return false; });
    worklets.set(ctx, st);
  }
  return worklets.get(ctx).promise;
}
const workletReady = (ctx) => !!worklets.get(ctx)?.ready;

// ── parameter driving (static value or keyframe curve) ───────────────
/** S = { t0 (owner time at startAt), startAt (context time), dur (seconds) } */
function drive(ctx, param, prop, map, S) {
  if (!param) return;
  const at = (t) => { const v = map(val(prop, t)); return Number.isFinite(v) ? v : param.defaultValue; };
  const v0 = at(S?.t0 ?? 0);
  try { param.value = v0; } catch {}
  if (!S || !prop?.k?.length || !(S.dur > 0.02)) return;
  const n = clamp(Math.ceil(S.dur * 40), 2, 6000), c = new Float32Array(n);
  for (let i = 0; i < n; i++) c[i] = at(S.t0 + (i / (n - 1)) * S.dur);
  try { param.cancelScheduledValues(0); param.setValueCurveAtTime(c, Math.max(S.startAt, ctx.currentTime), S.dur); } catch {}
}
const ms = (x) => x / 1000, pct = (x) => x / 100, id = (x) => x;
const irCache = new Map();
function impulse(ctx, secs) {
  const key = ctx.sampleRate + ':' + secs.toFixed(1); let ir = irCache.get(key);
  if (ir && ir.ctx === ctx) return ir.buf;
  const n = Math.max(256, Math.floor(ctx.sampleRate * secs)), buf = ctx.createBuffer(2, n, ctx.sampleRate);
  let seed = 1234567;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1; // deterministic: same render every export
  for (let ch = 0; ch < 2; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < n; i++) d[i] = rnd() * Math.pow(1 - i / n, 2.6); }
  irCache.set(key, { ctx, buf }); if (irCache.size > 24) irCache.delete(irCache.keys().next().value);
  return buf;
}
function softClip(ctx, drive) {
  const ws = ctx.createWaveShaper(), n = 2048, c = new Float32Array(n), k = 1 + drive * 0.12;
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(k * x) / Math.tanh(k); }
  ws.curve = c; ws.oversample = '2x'; return ws;
}
function mixer(ctx, input, wetNode, mixProp, S) { // dry/wet: returns the summed output
  const out = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain();
  input.connect(dry).connect(out); wetNode.connect(wet).connect(out);
  drive(ctx, wet.gain, mixProp, pct, S); drive(ctx, dry.gain, mixProp, (m) => 1 - pct(m) * 0.5, S);
  return out;
}

const BUILD = {
  eq(ctx, input, P, S) {
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.Q.value = 0.707;
    const lo = ctx.createBiquadFilter(); lo.type = 'lowshelf';
    const mid = ctx.createBiquadFilter(); mid.type = 'peaking';
    const hi = ctx.createBiquadFilter(); hi.type = 'highshelf';
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.707;
    const ny = ctx.sampleRate / 2 - 100;
    drive(ctx, hp.frequency, P.hp, (f) => clamp(f, 10, ny), S);
    drive(ctx, lo.frequency, P.lowFreq, id, S); drive(ctx, lo.gain, P.lowGain, id, S);
    drive(ctx, mid.frequency, P.midFreq, id, S); drive(ctx, mid.gain, P.midGain, id, S); drive(ctx, mid.Q, P.midQ, id, S);
    drive(ctx, hi.frequency, P.highFreq, (f) => clamp(f, 100, ny), S); drive(ctx, hi.gain, P.highGain, id, S);
    drive(ctx, lp.frequency, P.lp, (f) => clamp(f, 100, ny), S);
    input.connect(hp).connect(lo).connect(mid).connect(hi).connect(lp);
    return lp;
  },
  compressor(ctx, input, P, S) {
    const c = ctx.createDynamicsCompressor(), mk = ctx.createGain();
    drive(ctx, c.threshold, P.threshold, id, S); drive(ctx, c.ratio, P.ratio, id, S); drive(ctx, c.attack, P.attack, ms, S); drive(ctx, c.release, P.release, ms, S); drive(ctx, c.knee, P.knee, id, S);
    drive(ctx, mk.gain, P.makeup, dbToGain, S);
    input.connect(c).connect(mk); return mk;
  },
  gate(ctx, input, P, S) {
    if (!workletReady(ctx)) return input; // first run before the worklet loaded: pass through
    const g = new AudioWorkletNode(ctx, 'fc-gate', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
    for (const k of ['threshold', 'range', 'attack', 'hold', 'release']) drive(ctx, g.parameters.get(k), P[k], id, S);
    input.connect(g); return g;
  },
  deesser(ctx, input, P, S) { // split band: compress only the sibilance band
    const lowpass = ctx.createBiquadFilter(); lowpass.type = 'lowpass'; lowpass.Q.value = 0.6;
    const highpass = ctx.createBiquadFilter(); highpass.type = 'highpass'; highpass.Q.value = 0.6;
    const c = ctx.createDynamicsCompressor(); c.knee.value = 4; c.attack.value = 0.002; c.release.value = 0.08;
    drive(ctx, lowpass.frequency, P.freq, id, S); drive(ctx, highpass.frequency, P.freq, id, S);
    drive(ctx, c.threshold, P.threshold, id, S); drive(ctx, c.ratio, P.amount, id, S);
    const out = ctx.createGain();
    input.connect(lowpass).connect(out); input.connect(highpass).connect(c).connect(out);
    return out;
  },
  saturation(ctx, input, P, S) {
    const pre = ctx.createGain(); drive(ctx, pre.gain, P.drive, (d) => 1 + d / 40, S);
    const ws = softClip(ctx, val(P.drive, S?.t0 ?? 0)), tone = ctx.createBiquadFilter(); tone.type = 'lowpass'; drive(ctx, tone.frequency, P.tone, id, S);
    const post = ctx.createGain(); drive(ctx, post.gain, P.drive, (d) => 1 / (1 + d / 60), S);
    input.connect(pre).connect(ws).connect(tone).connect(post);
    return mixer(ctx, input, post, P.mix, S);
  },
  delay(ctx, input, P, S) {
    const d = ctx.createDelay(2.5), fb = ctx.createGain(), tone = ctx.createBiquadFilter(); tone.type = 'lowpass';
    drive(ctx, d.delayTime, P.time, ms, S); drive(ctx, fb.gain, P.feedback, pct, S); drive(ctx, tone.frequency, P.tone, id, S);
    input.connect(d); d.connect(tone).connect(fb).connect(d);
    return mixer(ctx, input, tone, P.mix, S);
  },
  reverb(ctx, input, P, S) {
    const pre = ctx.createDelay(0.5), conv = ctx.createConvolver(), tone = ctx.createBiquadFilter(); tone.type = 'lowpass';
    conv.buffer = impulse(ctx, clamp(val(P.size, S?.t0 ?? 0), 0.2, 8));
    drive(ctx, pre.delayTime, P.predelay, ms, S); drive(ctx, tone.frequency, P.tone, id, S);
    input.connect(pre).connect(conv).connect(tone);
    return mixer(ctx, input, tone, P.mix, S);
  },
  limiter(ctx, input, P, S) {
    const g = ctx.createGain(), c = ctx.createDynamicsCompressor();
    c.knee.value = 0; c.ratio.value = 20; c.attack.value = 0.001;
    drive(ctx, g.gain, P.gain, dbToGain, S); drive(ctx, c.threshold, P.ceiling, id, S); drive(ctx, c.release, P.release, ms, S);
    input.connect(g).connect(c); return c;
  },
};

/** Chain the enabled effects of a stack after `input`; returns the last node (input itself when empty). */
export function buildAfx(ctx, input, list, S) {
  let node = input;
  for (const fx of active(list)) {
    try { node = BUILD[fx.type](ctx, node, fx.params, S) || node; } catch (e) { console.warn('Audio effect failed', fx.type, e); }
  }
  return node;
}

/** EQ magnitude response (dB) at the given frequencies, for drawing the curve. */
let eqCtx = null;
export function eqResponse(params, t, freqs) {
  eqCtx ||= new OfflineAudioContext(1, 128, 48000);
  const f32 = Float32Array.from(freqs), mag = new Float32Array(freqs.length), ph = new Float32Array(freqs.length), total = new Float32Array(freqs.length).fill(1);
  const mk = (type, f, g, q) => { const b = eqCtx.createBiquadFilter(); b.type = type; b.frequency.value = f; if (g != null) b.gain.value = g; if (q != null) b.Q.value = q; b.getFrequencyResponse(f32, mag, ph); for (let i = 0; i < mag.length; i++) total[i] *= mag[i]; };
  const v = (k) => val(params[k], t);
  mk('highpass', Math.max(10, v('hp')), null, 0.707); mk('lowshelf', v('lowFreq'), v('lowGain')); mk('peaking', v('midFreq'), v('midGain'), v('midQ')); mk('highshelf', v('highFreq'), v('highGain')); mk('lowpass', Math.min(23900, v('lp')), null, 0.707);
  return Array.from(total, (m) => 20 * Math.log10(Math.max(1e-6, m)));
}
