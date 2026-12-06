// ITU-R BS.1770-4 / EBU R128 loudness: K-weighted, gated integrated loudness (LUFS),
// max momentary / short-term, loudness range (LRA) and sample peak — measured on the
// real master mix in bounded windows so hour-long timelines don't blow memory.
import { store } from '../core/store.js';
import { projectDuration } from '../core/model.js';
import { renderMix } from './audio.js';

export const LOUDNESS_TARGETS = {
  youtube: { label: 'YouTube / Spotify (-14 LUFS)', lufs: -14, peak: -1 },
  podcast: { label: 'Podcast / Apple (-16 LUFS)', lufs: -16, peak: -1 },
  tiktok: { label: 'Shorts / TikTok / Reels (-14 LUFS)', lufs: -14, peak: -1 },
  twitch: { label: 'Twitch stream VOD (-16 LUFS)', lufs: -16, peak: -1 },
  broadcast: { label: 'Broadcast EBU R128 (-23 LUFS)', lufs: -23, peak: -1 },
};

function biquad(type, fc, Q, G, fs) {
  const w0 = (2 * Math.PI * fc) / fs, cs = Math.cos(w0), alpha = Math.sin(w0) / (2 * Q);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'shelf') {
    const A = Math.pow(10, G / 40), sa = 2 * Math.sqrt(A) * alpha;
    b0 = A * ((A + 1) + (A - 1) * cs + sa); b1 = -2 * A * ((A - 1) + (A + 1) * cs); b2 = A * ((A + 1) + (A - 1) * cs - sa);
    a0 = (A + 1) - (A - 1) * cs + sa; a1 = 2 * ((A - 1) - (A + 1) * cs); a2 = (A + 1) - (A - 1) * cs - sa;
  } else { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = (1 + cs) / 2; a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha; }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0, x1: 0, x2: 0, y1: 0, y2: 0 };
}
const run = (f, x) => { const y = f.b0 * x + f.b1 * f.x1 + f.b2 * f.x2 - f.a1 * f.y1 - f.a2 * f.y2; f.x2 = f.x1; f.x1 = x; f.y2 = f.y1; f.y1 = y; return y; };
const toLufs = (e) => (e > 0 ? -0.691 + 10 * Math.log10(e) : -Infinity);

/** Streaming meter: push(channels[]) repeatedly, then result(). */
export class LoudnessMeter {
  constructor(sampleRate = 48000, channels = 2) {
    this.sr = sampleRate; this.sub = Math.round(sampleRate * 0.1); // 100 ms sub-blocks
    this.f = [...Array(channels)].map(() => [biquad('shelf', 1681.97, 0.7072, 3.9998, sampleRate), biquad('hp', 38.135, 0.5003, 0, sampleRate)]);
    this.acc = 0; this.n = 0; this.subs = []; this.peak = 0;
  }
  push(chs) {
    const len = chs[0].length;
    for (let i = 0; i < len; i++) {
      let e = 0;
      for (let c = 0; c < chs.length; c++) { const x = chs[c][i]; const ax = x < 0 ? -x : x; if (ax > this.peak) this.peak = ax; const y = run(this.f[c][1], run(this.f[c][0], x)); e += y * y; }
      this.acc += e; if (++this.n === this.sub) { this.subs.push(this.acc / this.sub); this.acc = 0; this.n = 0; }
    }
  }
  result() {
    const s = this.subs; const blocks = (k) => { const out = []; for (let i = k - 1; i < s.length; i++) { let e = 0; for (let j = i - k + 1; j <= i; j++) e += s[j]; out.push(e / k); } return out; };
    const m = blocks(4), st = blocks(30);
    const gated = (arr, rel) => { const a = arr.filter((e) => toLufs(e) > -70); if (!a.length) return []; const g = toLufs(a.reduce((x, y) => x + y, 0) / a.length) + rel; return a.filter((e) => toLufs(e) > g); };
    const gi = gated(m, -10); const integrated = gi.length ? toLufs(gi.reduce((x, y) => x + y, 0) / gi.length) : -Infinity;
    const sg = gated(st, -20).map(toLufs).sort((a, b) => a - b);
    const lra = sg.length > 2 ? sg[Math.floor(sg.length * 0.95) - 1] - sg[Math.floor(sg.length * 0.1)] : 0;
    return {
      integrated, lra, peakDb: this.peak > 0 ? 20 * Math.log10(this.peak) : -Infinity,
      momentaryMax: m.length ? Math.max(...m.map(toLufs)) : -Infinity, shortTermMax: st.length ? Math.max(...st.map(toLufs)) : -Infinity,
      shortTerm: st.filter((_, i) => i % 10 === 0).map(toLufs), // 1 value / s for graphs
    };
  }
}

/** Measure the project's master mix. */
export async function measureLoudness(project = store.project, { t0 = 0, t1 = projectDuration(project), onProgress = () => {}, signal, sampleRate = 48000 } = {}) {
  if (t1 - t0 <= 0) throw new Error('Timeline is empty');
  const meter = new LoudnessMeter(sampleRate, 2); const WIN = 60;
  for (let w = t0; w < t1 - 1e-6; w += WIN) {
    if (signal?.aborted) throw new Error('Cancelled');
    onProgress((w - t0) / (t1 - t0), `Measuring loudness ${Math.round(w - t0)}s / ${Math.round(t1 - t0)}s…`);
    const buf = await renderMix(project, w, Math.min(t1, w + WIN), sampleRate);
    meter.push([buf.getChannelData(0), buf.numberOfChannels > 1 ? buf.getChannelData(1) : buf.getChannelData(0)]);
  }
  onProgress(1, 'Done'); return meter.result();
}

/** Set master gain so integrated loudness hits `target` LUFS (limiter keeps peaks under the ceiling). */
export async function normalizeLoudness(target = -14, { ceiling = -1, onProgress = () => {}, signal, project } = {}) {
  const pr = project || store.project; const ownProject = !!project;
  let res = await measureLoudness(pr, { onProgress: (f, m) => onProgress(f * 0.5, m), signal });
  if (!isFinite(res.integrated)) throw new Error('Mix is silent — nothing to normalize');
  const apply = (fn) => { if (ownProject) fn(pr); else store.commit(`Normalize to ${target} LUFS`, fn); };
  const g0 = pr.master.gainDb || 0; let gain = g0 + (target - res.integrated);
  apply((p) => { p.master.gainDb = Math.max(-30, Math.min(24, gain)); p.master.limiter = true; p.master.ceiling = ceiling - 1; }); // DynamicsCompressor overshoots ~1 dB → aim lower
  // the limiter eats some loudness when boosting a peaky mix → one corrective pass
  const pr2 = ownProject ? pr : store.project;
  res = await measureLoudness(pr2, { onProgress: (f, m) => onProgress(0.5 + f * 0.5, m), signal });
  if (isFinite(res.integrated) && Math.abs(res.integrated - target) > 0.5) { gain = pr2.master.gainDb + (target - res.integrated); apply((p) => { p.master.gainDb = Math.max(-30, Math.min(24, gain)); }); }
  return { before: g0, after: (ownProject ? pr : store.project).master.gainDb, measured: res };
}

export const VOICE_PRESETS = {
  off: { label: 'Off', v: null },
  natural: { label: 'Natural voice', v: { enabled: true, hp: 70, deess: 30, warmth: 1, presence: 2, comp: 35 } },
  tutorial: { label: 'Tutorial / voice-over', v: { enabled: true, hp: 85, deess: 50, warmth: 1.5, presence: 3, comp: 55 } },
  gaming: { label: 'Gaming mic (punchy)', v: { enabled: true, hp: 100, deess: 55, warmth: 2, presence: 4, comp: 70 } },
  podcast: { label: 'Podcast broadcast', v: { enabled: true, hp: 80, deess: 45, warmth: 2.5, presence: 3, comp: 65 } },
};
/** One-click voice cleanup: noise reduction + EQ/de-esser/compressor on selected (or all dialogue) clips. */
export function applyVoicePreset(key, ids, { denoise = 35 } = {}) {
  const pr = VOICE_PRESETS[key]; if (!pr) return 0; let n = 0;
  store.commit(`Voice: ${pr.label}`, (p) => {
    const list = (ids?.length ? ids.map((id) => p.clips[id]) : Object.values(p.clips)).filter((c) => c && (c.type === 'audio' || c.type === 'video') && c.audio.stem !== 'music' && !p.assets[c.assetId]?.sfx);
    for (const c of list) { c.audio.voice = pr.v ? structuredClone(pr.v) : null; if (pr.v) c.audio.denoise = Math.max(c.audio.denoise || 0, denoise); n++; }
  });
  return n;
}
export const fmtLufs = (v) => (isFinite(v) ? `${v.toFixed(1)}` : '–∞');
