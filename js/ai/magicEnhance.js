// ✨ Magic Enhance (v2.1): one click that looks at a video or photo and fixes what it finds, using the
// editor's own effects so every part stays visible and adjustable afterwards:
//   • light: exposure, contrast and white balance (Auto color), plus shadow lift for dark / low-light shots
//   • noise: measured on the real pixels; video gets motion-adaptive temporal denoise, both get edge-aware clean-up
//   • detail: real resolution and compression blocks (engine/quality.js) → Enhance clean-up, upscale and sharpening
// The plan is kept on the clip (clip.magic), so the Strength slider rescales it instantly without looking again,
// and Remove takes exactly these effects off. Runs on this device; no download.
import { clamp } from '../core/util.js';
import { store } from '../core/store.js';
import { srcTime } from '../core/model.js';
import { applyPlan } from '../core/magicPlan.js';
import { ensureRuntime } from '../engine/media.js';
import { grabFrame } from '../engine/bake.js';
import { analyzeClip } from '../engine/quality.js';
import { clipStats, autoParams } from './vision.js';
export { scalePlan, applyPlan, setMagicStrength, removeMagic } from '../core/magicPlan.js';

// ── pure helpers (tested in Node) ────────────────────────────────────
/**
 * Noise level (σ, in 0–255 luma steps) of a grey image, after Immerkær (1996): a Laplacian-difference kernel
 * cancels smooth picture content, leaving noise. Only the flatter half of the picture is used, so edges and
 * texture don't count as noise.
 * @param {Float32Array|number[]} g luma 0–255, row-major @param {number} w @param {number} h
 */
export function noiseSigma(g, w, h) {
  if (w < 8 || h < 8) return 0;
  const n = (w - 2) * (h - 2), lap = new Float32Array(n), grad = new Float32Array(n);
  let k = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++, k++) {
    const i = y * w + x;
    const a = g[i - w - 1], b = g[i - w], c = g[i - w + 1], d = g[i - 1], e = g[i], f = g[i + 1], gg = g[i + w - 1], hh = g[i + w], ii = g[i + w + 1];
    lap[k] = Math.abs(a - 2 * b + c - 2 * d + 4 * e - 2 * f + gg - 2 * hh + ii);
    grad[k] = Math.abs(f - d) + Math.abs(hh - b);
  }
  const sorted = Float32Array.from(grad).sort(), cut = sorted[Math.floor(n * 0.5)];
  let s = 0, m = 0;
  for (let j = 0; j < n; j++) if (grad[j] <= cut) { s += lap[j]; m++; }
  return m ? (Math.sqrt(Math.PI / 2) * s) / (6 * m) : 0;
}

/**
 * What to do, from the measurements. stats: clipStats (luma median / spread / colour); q: quality.analyzeClip;
 * sigma: noise σ; video: is it a video. Returns the full-strength plan and a readable report.
 */
export function planEnhance(stats, q, sigma, video) {
  const color = autoParams(stats);
  const report = [];
  // low light: lift the shadows as well as the exposure (exposure alone would clip the bright parts first)
  const low = stats.med < 0.22;
  if (low) {
    color.shadows = Math.round(clamp((0.22 - stats.med) * 260, 12, 55));
    color.blacks = Math.round(clamp((0.22 - stats.med) * 60, 0, 12));
    report.push(`Low light: brightened ${color.exposure > 0 ? '+' : ''}${color.exposure} stops and lifted the shadows`);
  } else if (Math.abs(color.exposure) >= 0.2) report.push(`Exposure ${color.exposure > 0 ? '+' : ''}${color.exposure} stops`);
  if (stats.hi > 0.97 && color.exposure > 0) { color.highlights = -Math.round(clamp((stats.hi - 0.95) * 600, 8, 30)); }
  // brightening amplifies noise: judge the noise as it will look after the exposure change
  const eff = sigma * Math.pow(2, Math.max(0, color.exposure)) * (low ? 1.25 : 1);
  // white balance read from a dark or grainy picture is unreliable: correct it only part of the way
  if (low || eff >= 4) { color.temperature = Math.round(clamp(color.temperature * 0.5, -20, 20)); color.tint = Math.round(clamp(color.tint * 0.5, -15, 15)); }
  if (Math.abs(color.temperature) >= 8 || Math.abs(color.tint) >= 8) report.push(`White balance ${color.temperature > 0 ? 'warmed' : color.temperature < 0 ? 'cooled' : 'corrected'}`);
  if (color.saturation > 104) report.push('Livelier colour');
  const level = eff < 2 ? 'clean' : eff < 4 ? 'light' : eff < 7 ? 'medium' : 'heavy';
  const denoise = video ? Math.round(clamp((eff - 1.6) * 13, 0, 85)) : 0;
  const spatial = Math.round(clamp((eff - 2) * (video ? 4 : 6), 0, video ? 60 : 85)); // video leans on the frame-to-frame part
  let clean = q.clean, detail = q.detail;
  if (eff >= 2) clean = Math.max(clean, Math.round(clamp(eff * 9, 20, 85)));
  if (eff >= 4) detail = Math.round(detail * (eff >= 7 ? 0.6 : 0.8)); // sharpening noise makes it worse
  if (level !== 'clean') report.push(`Noise ${level} → reduced${video ? ' (frame-to-frame and in each frame)' : ''}`);
  if (!q.sharp) report.push(`Detail: ${q.summary} → cleaned and sharpened`);
  if (!report.length) report.push('Already looks good: added a light touch');
  return { color, denoise, spatial, clean, detail, srcScale: q.srcScale, noise: +eff.toFixed(1), level, low, report };
}

// ── analysis on real frames ──────────────────────────────────────────
const CROP = 384; // native-resolution centre crop for the noise test (scaling would average the noise away)
async function noiseOf(c, a) {
  const frames = [];
  if (a.kind === 'image') { const r = await ensureRuntime(a); if (r?.img) frames.push(r.img); }
  else for (const q of [0.3, 0.7]) { const fr = await grabFrame(a, srcTime(c, Math.min(c.duration * q, Math.max(0, c.duration - 0.05)))).catch(() => null); if (fr) frames.push(fr); }
  const sig = [];
  for (const im of frames) {
    const iw = im.displayWidth || im.videoWidth || im.naturalWidth || im.width, ih = im.displayHeight || im.videoHeight || im.naturalHeight || im.height;
    if (!iw || !ih) continue;
    const w = Math.min(CROP, iw), h = Math.min(CROP, ih), cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const x = cv.getContext('2d', { willReadFrequently: true }); x.drawImage(im, (iw - w) / 2, (ih - h) / 2, w, h, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h).data, g = new Float32Array(w * h);
    for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
    sig.push(noiseSigma(g, w, h));
  }
  return sig.length ? sig.sort((p, q) => p - q)[Math.floor(sig.length / 2)] : 0;
}
const pictureClip = (id) => { const p = store.project, c = p.clips[id], a = c && p.assets[c.assetId]; if (!c || !a || (a.kind !== 'video' && a.kind !== 'image')) throw new Error('Select a video or photo clip'); return { c, a }; };

/** Look at a clip and work out its plan (no change to the project). */
export async function analyzeMagic(clipId) {
  const { c, a } = pictureClip(clipId);
  const [stats, q, sigma] = await Promise.all([clipStats(c), analyzeClip(clipId), noiseOf(c, a)]);
  return planEnhance(stats, q, sigma, a.kind === 'video');
}

/** ✨ Magic Enhance one clip. Returns the plan (report = what was done). */
export async function magicEnhance(clipId, { strength = 100 } = {}) {
  const plan = await analyzeMagic(clipId);
  store.commit('✨ Magic Enhance', (p) => { const cl = p.clips[clipId]; if (cl) applyPlan(cl, plan, strength); });
  return plan;
}
/** Magic Enhance every video / photo clip (or the given ones). */
export async function magicEnhanceAll(ids = null, { strength = 100, onProgress = () => {}, signal } = {}) {
  const p = store.project;
  const list = (ids?.length ? ids : Object.keys(p.clips)).map((id) => p.clips[id]).filter((c) => c && (c.type === 'video' || c.type === 'image') && p.assets[c.assetId]);
  let done = 0, failed = 0;
  for (let i = 0; i < list.length; i++) {
    if (signal?.aborted) break;
    onProgress(i / list.length, `Looking at clip ${i + 1} of ${list.length}: ${list[i].name}`);
    try { await magicEnhance(list[i].id, { strength }); done++; } catch { failed++; }
  }
  onProgress(1, 'Done');
  return { done, failed, total: list.length };
}
