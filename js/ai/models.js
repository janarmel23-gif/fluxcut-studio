// Optional in-browser ML models (lazy-loaded from CDN on first use):
//  • Whisper speech-to-text with word timestamps (captions, filler-word removal)
//  • Background matting for photo cutouts
// Every caller has a non-ML fallback so the editor keeps working offline.
import { canvas, clamp } from '../core/util.js';
import { reportDownload, repoCached } from './offline.js';

const TRANSFORMERS = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';
let tf = null; const pipes = {};

/** Any transformers.js pipeline, created once and cached (model files are cached by the browser). */
export async function getPipeline(task, model, { dtype = 'q8', onStatus = () => {} } = {}) {
  const { pipeline } = await lib(); const key = task + ':' + model;
  if (!pipes[key]) {
    onStatus(`Downloading ${model.split('/').pop()} (first run only)…`);
    pipes[key] = pipeline(task, model, { dtype, progress_callback: (p) => { reportDownload(p); if (p.status === 'progress' && p.total) onStatus(`Downloading ${p.file}: ${Math.round((p.loaded / p.total) * 100)}%`); } })
      .catch((e) => { delete pipes[key]; throw e; });
  }
  return pipes[key];
}

/** Load the AI runtime (transformers.js) without a model, e.g. to cache it for offline use. */
export const loadRuntime = () => lib();
export const pipelineKeys = () => Object.keys(pipes);
/** Free model sessions (default: all). They reload from the browser cache on next use. */
export async function releasePipelines(keys = Object.keys(pipes)) {
  for (const k of keys) { const p = pipes[k]; delete pipes[k]; try { const v = await p; await v?.dispose?.(); } catch {} }
}

async function lib() {
  if (tf) return tf;
  tf = await import(/* @vite-ignore */ TRANSFORMERS);
  tf.env.allowLocalModels = false;
  return tf;
}

/** Decode → mono 16 kHz Float32Array for [from, to] seconds of an AudioBuffer. */
export async function toMono16k(buffer, from = 0, to = buffer.duration) {
  const dur = Math.max(0.1, to - from);
  const ctx = new OfflineAudioContext(1, Math.ceil(dur * 16000), 16000);
  const src = ctx.createBufferSource(); src.buffer = buffer; src.connect(ctx.destination); src.start(0, from, dur);
  const out = await ctx.startRendering();
  return out.getChannelData(0);
}

/** Whisper transcription → [{text, start, end}] (seconds relative to `from`). */
export async function transcribe(buffer, { from = 0, to, model = 'Xenova/whisper-tiny.en', language, task, onStatus = () => {} } = {}) {
  const { pipeline } = await lib();
  // English-only model not saved but the 99-language one is (e.g. offline): use that one in English
  if (model.endsWith('.en') && !pipes['asr:' + model] && !(await repoCached(model)) && (await repoCached(model.slice(0, -3)))) { model = model.slice(0, -3); language ||= 'en'; }
  const key = 'asr:' + model;
  if (!pipes[key]) {
    onStatus('Downloading Whisper model (first run only)…');
    pipes[key] = await pipeline('automatic-speech-recognition', model, {
      dtype: 'q8',
      progress_callback: (p) => { reportDownload(p); if (p.status === 'progress' && p.total) onStatus(`Downloading ${p.file}: ${Math.round((p.loaded / p.total) * 100)}%`); },
    });
  }
  const asr = pipes[key];
  onStatus('Preparing audio…');
  const pcm = await toMono16k(buffer, from, to ?? buffer.duration);
  onStatus('Transcribing…');
  const opts = { chunk_length_s: 30, stride_length_s: 5 };
  if (!model.endsWith('.en')) { if (language) opts.language = language; opts.task = task || 'transcribe'; } // task 'translate' → English text from any language
  let res;
  try { res = await asr(pcm, { ...opts, return_timestamps: 'word' }); }
  catch (e) { console.warn('Word timestamps unavailable, falling back to segment timestamps', e); res = await asr(pcm, { ...opts, return_timestamps: true }); }
  const words = [];
  for (const ch of res.chunks || []) {
    const [s, e] = ch.timestamp; const txt = ch.text.trim(); if (!txt) continue;
    const parts = txt.split(/\s+/);
    if (parts.length === 1) words.push({ text: txt, start: s ?? 0, end: e ?? (s ?? 0) + 0.3 });
    else { const d = ((e ?? s + parts.length * 0.3) - s) / parts.length; parts.forEach((p, i) => words.push({ text: p, start: s + i * d, end: s + (i + 1) * d })); }
  }
  for (let i = 0; i < words.length; i++) { if (!(words[i].end > words[i].start)) words[i].end = words[i].start + 0.25; }
  return words;
}

/** Foreground matte for an image element → canvas (alpha = foreground). */
export async function removeBackground(img, { onStatus = () => {} } = {}) {
  try {
    const { pipeline, RawImage } = await lib();
    if (!pipes.bg) { onStatus('Downloading matting model (first run only)…'); pipes.bg = await pipeline('background-removal', 'Xenova/modnet', { dtype: 'fp32', progress_callback: (p) => { reportDownload(p); if (p.status === 'progress' && p.total) onStatus(`Downloading ${p.file}: ${Math.round((p.loaded / p.total) * 100)}%`); } }); }
    onStatus('Segmenting subject…');
    const src = canvas(img.naturalWidth || img.width, img.naturalHeight || img.height); src.getContext('2d').drawImage(img, 0, 0);
    const raw = RawImage.fromCanvas ? await RawImage.fromCanvas(src) : await RawImage.fromURL(src.toDataURL());
    const out = await pipes.bg(raw);
    const res = Array.isArray(out) ? out[0] : out;
    const c = res.toCanvas ? res.toCanvas() : null;
    if (!c) throw new Error('Unexpected matting output');
    const m = canvas(src.width, src.height); m.getContext('2d').drawImage(c, 0, 0, src.width, src.height);
    return { matte: m, method: 'MODNet (AI)' };
  } catch (e) {
    console.warn('AI matting unavailable, using heuristic matte', e);
    onStatus('AI model unavailable — using heuristic matte');
    return { matte: heuristicMatte(img), method: 'heuristic (border color model)' };
  }
}

/** Fallback: model the background from border pixels, flood-fill similar colors from the edges. */
export function heuristicMatte(img) {
  const W0 = img.naturalWidth || img.width, H0 = img.naturalHeight || img.height;
  const s = Math.min(1, 512 / Math.max(W0, H0)); const W = Math.max(8, Math.round(W0 * s)), H = Math.max(8, Math.round(H0 * s));
  const c = canvas(W, H), x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, W, H);
  const d = x.getImageData(0, 0, W, H).data;
  // border palette (k-means-lite: 4 buckets)
  const border = [];
  for (let i = 0; i < W; i++) { border.push(i, (H - 1) * W + i); } for (let j = 0; j < H; j++) { border.push(j * W, j * W + W - 1); }
  const pal = [];
  for (const idx of border.filter((_, i) => i % 7 === 0)) { const p = [d[idx * 4], d[idx * 4 + 1], d[idx * 4 + 2]]; if (!pal.some((q) => dist(p, q) < 40)) pal.push(p); if (pal.length > 6) break; }
  const isBg = (i) => pal.some((q) => dist([d[i * 4], d[i * 4 + 1], d[i * 4 + 2]], q) < 48);
  const bg = new Uint8Array(W * H); const stack = [];
  for (const i of border) if (isBg(i)) { bg[i] = 1; stack.push(i); }
  while (stack.length) {
    const i = stack.pop(), px = i % W, py = (i / W) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = px + dx, ny = py + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const j = ny * W + nx; if (bg[j]) continue;
      if (dist([d[i * 4], d[i * 4 + 1], d[i * 4 + 2]], [d[j * 4], d[j * 4 + 1], d[j * 4 + 2]]) < 26 || isBg(j)) { bg[j] = 1; stack.push(j); }
    }
  }
  const m = x.createImageData(W, H);
  for (let i = 0; i < W * H; i++) { m.data[i * 4] = m.data[i * 4 + 1] = m.data[i * 4 + 2] = 255; m.data[i * 4 + 3] = bg[i] ? 0 : 255; }
  x.putImageData(m, 0, 0);
  const out = canvas(W0, H0), ox = out.getContext('2d'); ox.filter = `blur(${clamp(1 / s, 1, 4)}px)`; ox.drawImage(c, 0, 0, W0, H0);
  return out;
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Simple diffusion inpainting for the cleanup brush: fills masked pixels from their surroundings. */
export function inpaint(srcCanvas, maskCanvas, iterations = 60) {
  const W = srcCanvas.width, H = srcCanvas.height;
  const sx = srcCanvas.getContext('2d', { willReadFrequently: true }), mx = maskCanvas.getContext('2d', { willReadFrequently: true });
  const img = sx.getImageData(0, 0, W, H), md = mx.getImageData(0, 0, W, H).data;
  const d = img.data; const mask = new Uint8Array(W * H); let x0 = W, y0 = H, x1 = 0, y1 = 0;
  for (let i = 0; i < W * H; i++) if (md[i * 4 + 3] > 20) { mask[i] = 1; const x = i % W, y = (i / W) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  if (x1 < x0) return null;
  x0 = Math.max(1, x0 - 2); y0 = Math.max(1, y0 - 2); x1 = Math.min(W - 2, x1 + 2); y1 = Math.min(H - 2, y1 + 2);
  // initialise holes with mean of boundary ring
  const f = new Float32Array(d.length); for (let i = 0; i < d.length; i++) f[i] = d[i];
  const mean = [0, 0, 0]; let cnt = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const i = y * W + x; if (mask[i]) continue; for (let ch = 0; ch < 3; ch++) mean[ch] += d[i * 4 + ch]; cnt++; }
  for (let i = 0; i < W * H; i++) if (mask[i]) for (let ch = 0; ch < 3; ch++) f[i * 4 + ch] = cnt ? mean[ch] / cnt : 128;
  iterations = Math.max(iterations, Math.min(600, Math.max(x1 - x0, y1 - y0) * 3));
  for (let it = 0; it < iterations; it++) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * W + x; if (!mask[i]) continue;
      for (let ch = 0; ch < 3; ch++) {
        const a = f[(i - 1) * 4 + ch], b = f[(i + 1) * 4 + ch], c = f[(i - W) * 4 + ch], e = f[(i + W) * 4 + ch];
        f[i * 4 + ch] = (a + b + c + e) / 4;
      }
      f[i * 4 + 3] = 255;
    }
  }
  const patch = canvas(W, H), px = patch.getContext('2d'); const pd = px.createImageData(W, H);
  for (let i = 0; i < W * H; i++) if (mask[i]) { const n = (Math.random() - 0.5) * 6; pd.data[i * 4] = f[i * 4] + n; pd.data[i * 4 + 1] = f[i * 4 + 1] + n; pd.data[i * 4 + 2] = f[i * 4 + 2] + n; pd.data[i * 4 + 3] = 255; }
  px.putImageData(pd, 0, 0);
  return patch;
}
