// Optional in-browser ML models (lazy-loaded from CDN on first use):
//  • Whisper speech-to-text with word timestamps (captions, filler-word removal)
//  • Background matting for photo cutouts
// Every caller has a non-ML fallback so the editor keeps working offline.
import { canvas, clamp } from '../core/util.js';
import { reportDownload, repoCached } from './offline.js';

const TRANSFORMERS = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';
let tf = null; const pipes = {};

// ── accelerator: WebGPU first, WASM (CPU) fallback ───────────────────
// Vision / speech models run on the GPU when the browser has WebGPU (5–20× faster), with float or
// 4-bit weights; on the CPU (WASM) they use int8 weights, which is also what the offline pack saves.
const DEV_KEY = 'fluxcut.aiDevice';
export const aiDevicePref = () => { try { return localStorage.getItem(DEV_KEY) || 'auto'; } catch { return 'auto'; } };
export const setAiDevicePref = (v) => { try { localStorage.setItem(DEV_KEY, v); } catch {} for (const k of Object.keys(pipes)) if (!k.endsWith(':' + v)) releasePipelines([k]); };
let gpuInfo;
/** { ok, f16 } — is WebGPU usable here (adapter found), and does it do 16-bit floats? */
export async function webgpuInfo() {
  if (gpuInfo) return gpuInfo;
  try { const ad = navigator.gpu && (await navigator.gpu.requestAdapter()); gpuInfo = { ok: !!ad, f16: !!ad?.features?.has?.('shader-f16'), name: ad?.info?.description || ad?.info?.vendor || '' }; }
  catch { gpuInfo = { ok: false, f16: false }; }
  return gpuInfo;
}
const gpuFailed = new Set();
/** Weights of a precision in transformers.js's browser cache (so the GPU path also works offline)? */
async function variantCached(repo, re) {
  try { if (!('caches' in self)) return false; const keys = await (await caches.open('transformers-cache')).keys(); return keys.some((k) => k.url.includes('/' + repo + '/') && re.test(k.url)); } catch { return false; }
}
/** Which device a model should run on: 'webgpu' or 'wasm'. */
export async function pickDevice(model, { gpu = true } = {}) {
  const pref = aiDevicePref();
  if (!gpu || pref === 'wasm' || gpuFailed.has(model)) return 'wasm';
  if (!(await webgpuInfo()).ok) return 'wasm';
  if (pref !== 'webgpu' && typeof navigator !== 'undefined' && navigator.onLine === false && !(await variantCached(model, /\/onnx\/[^/]*(?<!_quantized|_int8|_uint8)\.onnx/))) return 'wasm';
  return 'webgpu';
}
/** GPU weight precision per task. Whisper: float encoder + 4-bit decoder (the documented fast combo). */
async function gpuDtype(task, model, wanted) {
  if (wanted && typeof wanted === 'object') return wanted;
  const { f16 } = await webgpuInfo();
  if (task === 'automatic-speech-recognition') return /large|medium/.test(model) ? { encoder_model: f16 ? 'fp16' : 'q4', decoder_model_merged: 'q4' } : { encoder_model: 'fp32', decoder_model_merged: 'q4' };
  return wanted || 'fp32';
}
const progressFn = (onStatus) => (p) => { reportDownload(p); if (p.status === 'progress' && p.total) onStatus(`Downloading ${p.file}: ${Math.round((p.loaded / p.total) * 100)}%`); };

/** Any transformers.js pipeline, created once and cached (model files are cached by the browser).
 *  gpu: true → WebGPU when available (falls back to WASM if the GPU path fails). */
export async function getPipeline(task, model, { dtype = 'q8', gpu = false, gpuDtype: gd, onStatus = () => {} } = {}) {
  const { pipeline } = await lib();
  const device = await pickDevice(model, { gpu });
  const key = task + ':' + model + ':' + device;
  if (!pipes[key]) {
    onStatus(`Downloading ${model.split('/').pop()} (first run only)…`);
    const opts = { device, dtype: device === 'webgpu' ? await gpuDtype(task, model, gd) : dtype, progress_callback: progressFn(onStatus) };
    pipes[key] = pipeline(task, model, opts).catch((e) => {
      delete pipes[key];
      if (device !== 'webgpu') throw e;
      console.warn(`WebGPU failed for ${model}, using the CPU instead`, e); gpuFailed.add(model);
      return getPipeline(task, model, { dtype, gpu: false, onStatus });
    });
  }
  return pipes[key];
}
/** Load a model class (SAM, CLIP…) with the same GPU-first policy. Returns { model, device }. */
export async function loadModel(Cls, model, { dtype = 'q8', gpu = true, gpuDtype: gd, onStatus = () => {} } = {}) {
  const T = await lib(); const device = await pickDevice(model, { gpu });
  const key = 'model:' + Cls + ':' + model + ':' + device;
  if (!pipes[key]) {
    onStatus(`Downloading ${model.split('/').pop()} (first run only)…`);
    pipes[key] = T[Cls].from_pretrained(model, { device, dtype: device === 'webgpu' ? await gpuDtype('', model, gd) : dtype, progress_callback: progressFn(onStatus) })
      .catch((e) => { delete pipes[key]; if (device !== 'webgpu') throw e; console.warn(`WebGPU failed for ${model}, using the CPU`, e); gpuFailed.add(model); return loadModel(Cls, model, { dtype, gpu: false, onStatus }); });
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
export const transformers = () => lib();

/** Decode → mono 16 kHz Float32Array for [from, to] seconds of an AudioBuffer. */
export async function toMono16k(buffer, from = 0, to = buffer.duration) {
  const dur = Math.max(0.1, to - from);
  const ctx = new OfflineAudioContext(1, Math.ceil(dur * 16000), 16000);
  const src = ctx.createBufferSource(); src.buffer = buffer; src.connect(ctx.destination); src.start(0, from, dur);
  const out = await ctx.startRendering();
  return out.getChannelData(0);
}

// ── speech model choice ──────────────────────────────────────────────
export const WHISPER_MODELS = {
  'Xenova/whisper-tiny.en': { name: 'Tiny · English · fastest', mb: 41 },
  'Xenova/whisper-base.en': { name: 'Base · English · better', mb: 77 },
  'Xenova/whisper-tiny': { name: 'Tiny · 99 languages', mb: 41 },
  'onnx-community/whisper-base': { name: 'Base · 99 languages', mb: 80 },
  'onnx-community/whisper-small': { name: 'Small · 99 languages · accurate', mb: 250 },
  'onnx-community/whisper-large-v3-turbo': { name: 'Large v3 Turbo · 99 languages · best (needs WebGPU)', mb: 870, gpu: true },
};
const WKEY = 'fluxcut.whisperModel', WDEF = 'Xenova/whisper-tiny.en';
/** The speech model picked in AI → Speech model (used whenever a caller doesn't name one). */
export const whisperModel = () => { try { const m = localStorage.getItem(WKEY); return m && WHISPER_MODELS[m] ? m : WDEF; } catch { return WDEF; } };
export const setWhisperModel = (m) => { try { if (WHISPER_MODELS[m]) localStorage.setItem(WKEY, m); } catch {} };
/** Cache key part for transcripts: the default model keeps the historic key. */
export const whisperCacheTag = (model) => model || (whisperModel() === WDEF ? 'default' : whisperModel());

/** Whisper transcription → [{text, start, end}] (seconds relative to `from`). */
export async function transcribe(buffer, { from = 0, to, model, language, task, device, onStatus = () => {} } = {}) {
  model ||= whisperModel();
  if (WHISPER_MODELS[model]?.gpu && !(await webgpuInfo()).ok) { onStatus('No WebGPU on this device — using Whisper small instead of large'); model = 'onnx-community/whisper-small'; }
  // English-only model not saved but the 99-language one is (e.g. offline): use that one in English
  if (model.endsWith('.en') && !(await repoCached(model)) && (await repoCached(model.slice(0, -3)))) { model = model.slice(0, -3); language ||= 'en'; }
  onStatus('Loading the speech model…');
  const asr = await getPipeline('automatic-speech-recognition', model, { dtype: 'q8', gpu: device !== 'wasm', onStatus });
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
    const bg = await getPipeline('background-removal', 'Xenova/modnet', { dtype: 'fp32', gpu: true, onStatus: (m) => onStatus(m.replace(/^Downloading modnet/, 'Downloading matting model')) });
    onStatus('Segmenting subject…');
    const src = canvas(img.naturalWidth || img.width, img.naturalHeight || img.height); src.getContext('2d').drawImage(img, 0, 0);
    const raw = RawImage.fromCanvas ? await RawImage.fromCanvas(src) : await RawImage.fromURL(src.toDataURL());
    const out = await bg(raw);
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
