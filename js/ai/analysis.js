// Media analysis (runs locally): loudness/silence, onsets, tempo & beat grid,
// shot boundaries, motion/sharpness/brightness interest scores, saliency centroid for reframing.
import { runtime, ensureRuntime, seekExact } from '../engine/media.js';
import { rmsEnvelope } from '../engine/audio.js';
import { canvas, clamp, gainToDb } from '../core/util.js';

/** Audio analysis → { hop, rms[], silences:[[s,e]], speech:[[s,e]], onsets[], bpm, beats[] } */
export async function analyzeAudio(asset, opts = {}) {
  const r = await ensureRuntime(asset); if (!r.audio) return null;
  const { hop, rms } = rmsEnvelope(r.audio, 0.02);
  const db = Array.from(rms, (v) => gainToDb(v));
  const sorted = [...db].filter((x) => x > -100).sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.1)] ?? -60, peak = sorted[Math.floor(sorted.length * 0.95)] ?? -10;
  const thr = opts.thresholdDb ?? Math.max(floor + 8, peak - 28);
  const minSil = opts.minSilence ?? 0.45;
  const silences = [], speech = [];
  let s = null;
  for (let i = 0; i <= db.length; i++) {
    const quiet = i < db.length && db[i] < thr;
    if (quiet && s == null) s = i; else if (!quiet && s != null) { if ((i - s) * hop >= minSil) silences.push([s * hop, i * hop]); s = null; }
  }
  let last = 0; for (const [a, b] of silences) { if (a - last > 0.05) speech.push([last, a]); last = b; } if (r.audio.duration - last > 0.05) speech.push([last, r.audio.duration]);
  // onset envelope: half-wave rectified energy flux on a low-passed + full band mix
  const flux = new Float32Array(rms.length);
  for (let i = 1; i < rms.length; i++) flux[i] = Math.max(0, rms[i] - rms[i - 1]);
  const mean = (arr, a, b) => { let s2 = 0; for (let i = a; i < b; i++) s2 += arr[i]; return s2 / Math.max(1, b - a); };
  const onsets = [];
  for (let i = 2; i < flux.length - 2; i++) {
    const local = mean(flux, Math.max(0, i - 15), Math.min(flux.length, i + 15));
    if (flux[i] > local * 1.8 && flux[i] >= flux[i - 1] && flux[i] >= flux[i + 1] && flux[i] > 0.004) { if (!onsets.length || i * hop - onsets[onsets.length - 1] > 0.1) onsets.push(i * hop); }
  }
  // tempo via autocorrelation of flux (60–180 BPM)
  let bestLag = 0, best = -1;
  const minLag = Math.round(60 / 180 / hop), maxLag = Math.round(60 / 60 / hop);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let acc = 0; for (let i = 0; i + lag < flux.length; i++) acc += flux[i] * flux[i + lag];
    const w = 1 - Math.abs(60 / (lag * hop) - 120) / 240; acc *= 0.8 + 0.2 * w; // mild prior toward 120
    if (acc > best) { best = acc; bestLag = lag; }
  }
  const period = bestLag * hop, bpm = period ? Math.round(600 / period) / 10 : 0;
  // phase: choose offset maximizing onset alignment
  let bestOff = 0, bestScore = -1;
  if (period) for (let off = 0; off < period; off += hop) {
    let sc = 0; for (let t = off; t < r.audio.duration; t += period) { const i = Math.round(t / hop); sc += flux[i] || 0; }
    if (sc > bestScore) { bestScore = sc; bestOff = off; }
  }
  const beats = []; if (period) for (let t = bestOff; t < r.audio.duration; t += period) beats.push(Math.round(t * 1000) / 1000);
  return { hop, rms: Array.from(rms, (v) => Math.round(v * 10000) / 10000), thr, silences, speech, onsets, bpm, beats, duration: r.audio.duration, hasSpeechLike: speech.length > 2 };
}

/** Video analysis → samples [{t, motion, bright, sharp, cx, cy}], shots:[[s,e]], score per shot */
export async function analyzeVideo(asset, onProgress = () => {}) {
  const r = await ensureRuntime(asset); if (!r.url) return null;
  const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.src = r.url;
  await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = rej; });
  // recorder WebM files report an unknown length (NaN / Infinity) until played through: use the length found at import
  const D = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : asset.duration;
  if (!(D > 0) || !Number.isFinite(D)) return null;
  const W = 64, H = Math.max(16, Math.round((64 * v.videoHeight) / v.videoWidth));
  const c = canvas(W, H), x = c.getContext('2d', { willReadFrequently: true });
  const step = clamp(D / 120, 0.25, 1);
  const samples = []; let prev = null;
  let faceDet = null; try { if ('FaceDetector' in window) faceDet = new window.FaceDetector({ fastMode: true, maxDetectedFaces: 1 }); } catch {}
  for (let t = 0.05; t < D; t += step) {
    await seekExact(v, t);
    x.drawImage(v, 0, 0, W, H);
    const d = x.getImageData(0, 0, W, H).data;
    const lum = new Float32Array(W * H);
    let br = 0; for (let i = 0; i < W * H; i++) { lum[i] = (0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]) / 255; br += lum[i]; }
    br /= W * H;
    let motion = 0, sharp = 0, sx = 0, sy = 0, sw = 0;
    for (let yy = 1; yy < H - 1; yy++) for (let xx = 1; xx < W - 1; xx++) {
      const i = yy * W + xx;
      const lap = Math.abs(4 * lum[i] - lum[i - 1] - lum[i + 1] - lum[i - W] - lum[i + W]);
      sharp += lap;
      const m = prev ? Math.abs(lum[i] - prev[i]) : 0; motion += m;
      // saliency: motion + edges + center-ish skin-like warmth
      const r8 = d[i * 4], g8 = d[i * 4 + 1], b8 = d[i * 4 + 2];
      const skin = r8 > 95 && g8 > 40 && b8 > 20 && r8 > g8 && r8 > b8 && r8 - Math.min(g8, b8) > 15 ? 0.6 : 0;
      const w = m * 4 + lap * 2 + skin * 0.15;
      sx += xx * w; sy += yy * w; sw += w;
    }
    const n = (W - 2) * (H - 2);
    let cx = sw > 0 ? sx / sw / W : 0.5, cy = sw > 0 ? sy / sw / H : 0.5;
    if (faceDet) { try { const f = await faceDet.detect(c); if (f[0]) { const b = f[0].boundingBox; cx = (b.x + b.width / 2) / W; cy = (b.y + b.height / 2) / H; } } catch { faceDet = null; } }
    samples.push({ t: Math.round(t * 100) / 100, motion: motion / n, bright: br, sharp: sharp / n, cx, cy });
    prev = lum;
    onProgress(t / D);
  }
  v.removeAttribute('src'); v.load();
  // shot boundaries: motion spikes vs local median
  const shots = []; let s0 = 0;
  for (let i = 1; i < samples.length; i++) {
    const loc = samples.slice(Math.max(0, i - 6), i).map((s) => s.motion).sort((a, b) => a - b);
    const med = loc[Math.floor(loc.length / 2)] || 0;
    if (samples[i].motion > Math.max(0.09, med * 3.2)) { shots.push([s0, samples[i].t]); s0 = samples[i].t; }
  }
  shots.push([s0, D]);
  const scoreRange = (a, b) => {
    const ss = samples.filter((s) => s.t >= a && s.t < b); if (!ss.length) return 0;
    const m = ss.reduce((q, s) => q + s.motion, 0) / ss.length, sh = ss.reduce((q, s) => q + s.sharp, 0) / ss.length, bri = ss.reduce((q, s) => q + s.bright, 0) / ss.length;
    return m * 6 + sh * 8 + (1 - Math.abs(bri - 0.5) * 1.6) * 0.4;
  };
  return { samples, shots: shots.map(([a, b]) => ({ s: a, e: b, score: scoreRange(a, b) })), duration: D, width: v.videoWidth, height: v.videoHeight, scoreRange: null };
}

export function scoreSegment(analysis, a, b) {
  const ss = analysis.samples.filter((s) => s.t >= a && s.t < b); if (!ss.length) return 0;
  const m = ss.reduce((q, s) => q + s.motion, 0) / ss.length, sh = ss.reduce((q, s) => q + s.sharp, 0) / ss.length, bri = ss.reduce((q, s) => q + s.bright, 0) / ss.length;
  return m * 6 + sh * 8 + (1 - Math.abs(bri - 0.5) * 1.6) * 0.4;
}

/** Ensure cached analyses on the asset (stored in project → persisted). */
export async function getAnalysis(store, asset, kind, onProgress) {
  const key = kind === 'audio' ? 'audioAnalysis' : 'videoAnalysis';
  const ok = (r) => r && (kind === 'audio' || (r.shots?.length && r.shots.every((s) => Number.isFinite(s.e)) && r.samples?.length)); // redo broken old video analyses
  if (ok(asset[key])) return asset[key];
  const res = kind === 'audio' ? await analyzeAudio(asset) : await analyzeVideo(asset, onProgress);
  if (res) { if (kind === 'audio') delete res.rms; asset[key] = res; store.project.assets[asset.id] && (store.project.assets[asset.id][key] = res); }
  return res;
}
export { runtime };
