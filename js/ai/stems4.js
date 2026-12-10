// AI stem separation into 4 parts: drums, bass, other (instruments) and vocals, with HT-Demucs (MIT, Rouard,
// Massa & Défossez 2023) exported to ONNX (huggingface.co/adowu/htdemucs-onnx, MIT). The model (166 MB) is
// downloaded once when asked and kept in the browser's cache. It runs on the CPU (WebAssembly) in a background
// worker, so the editor stays usable: tested, onnxruntime-web 1.22's WebGPU backend can't load this model, and its
// graph optimizer runs out of memory on it, so optimization is off (about 4× the clip's length on a laptop). Audio goes in as 7.8 s stereo chunks at 44.1 kHz with 25% overlap,
// blended back with linear cross-fades. Each stem becomes a WAV asset and a clip on a new track.
import { store } from '../core/store.js';
import { uid } from '../core/util.js';
import { newClip, newTrack, clipHasAudio } from '../core/model.js';
import { importFile, runtime } from '../engine/media.js';
import { wavFromBuffer } from './sfx.js';

export const MODEL = { url: 'https://huggingface.co/adowu/htdemucs-onnx/resolve/main/htdemucs_fp16weights.onnx', bytes: 166e6, name: 'HT-Demucs (4 stems)' };
const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/';
export const SR = 44100, N = 343980, OVERLAP = Math.floor(N / 4), STRIDE = N - OVERLAP;
export const STEMS = ['drums', 'bass', 'other', 'vocals'];
const STEM_NAMES = { drums: 'Drums', bass: 'Bass', other: 'Instruments', vocals: 'Vocals' };
const CACHE = 'fc-models';

// ── pure parts (tested) ──────────────────────────────────────────────
/** Chunk start positions for n samples. */
export function chunkStarts(n, size = N, stride = STRIDE) { const s = [0]; while (s[s.length - 1] + size < n) s.push(s[s.length - 1] + stride); return s; }
/** Cross-fade window: linear ramps over the overlap at both ends. */
export function makeWindow(size = N, overlap = OVERLAP) {
  const w = new Float32Array(size).fill(1);
  for (let i = 0; i < overlap; i++) { const r = overlap > 1 ? i / (overlap - 1) : 1; w[i] = r; w[size - 1 - i] = r; }
  return w;
}
/** Separate stereo audio with run(chunk[2*size]) → Float32Array(4*2*size) (stems × channels × samples).
 *  @returns {Promise<Float32Array[][]>} out[stem][channel] */
export async function separate(L, R, run, { size = N, overlap = OVERLAP, onProgress = () => {}, signal } = {}) {
  const n = L.length, stride = size - overlap, win = makeWindow(size, overlap), starts = chunkStarts(n, size, stride);
  const out = STEMS.map(() => [new Float32Array(n), new Float32Array(n)]), wsum = new Float32Array(n);
  for (let ci = 0; ci < starts.length; ci++) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const s0 = starts[ci], m = Math.min(size, n - s0);
    const buf = new Float32Array(2 * size); // fresh each time: the worker takes ownership of what it is given
    buf.set(L.subarray(s0, s0 + m), 0); buf.set(R.subarray(s0, s0 + m), size);
    const y = await run(buf);
    // first / last chunk: no fade at the outer edge
    for (let i = 0; i < m; i++) {
      const w = (ci === 0 && i < overlap) || (ci === starts.length - 1 && i >= size - overlap) ? 1 : win[i];
      wsum[s0 + i] += w;
      for (let s = 0; s < 4; s++) for (let c = 0; c < 2; c++) out[s][c][s0 + i] += w * y[(s * 2 + c) * size + i];
    }
    onProgress((ci + 1) / starts.length);
  }
  for (let i = 0; i < n; i++) { const k = 1 / Math.max(wsum[i], 1e-8); for (let s = 0; s < 4; s++) { out[s][0][i] *= k; out[s][1][i] *= k; } }
  return out;
}

// ── model ────────────────────────────────────────────────────────────
export async function modelCached() { try { return !!(await (await caches.open(CACHE)).match(MODEL.url)); } catch { return false; } }
export async function forgetModel() { try { await (await caches.open(CACHE)).delete(MODEL.url); } catch {} sess = null; }
async function modelBytes(onStatus, signal) {
  let cache = null; try { cache = await caches.open(CACHE); const hit = await cache.match(MODEL.url); if (hit) return new Uint8Array(await hit.arrayBuffer()); } catch {}
  const res = await fetch(MODEL.url, { signal }); if (!res.ok) throw new Error(`Model download failed (${res.status})`);
  const total = +res.headers.get('content-length') || MODEL.bytes, rd = res.body.getReader(), parts = []; let got = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; onStatus(`Downloading the stem model… ${Math.round(got / 1e6)} / ${Math.round(total / 1e6)} MB`, got / total); }
  const bytes = new Uint8Array(got); let o = 0; for (const p of parts) { bytes.set(p, o); o += p.length; }
  try { await cache?.put(MODEL.url, new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } })); } catch {}
  return bytes;
}
let sess = null, ortMod = null;
async function session(onStatus, signal) {
  if (sess) return sess;
  const bytes = await modelBytes(onStatus, signal);
  onStatus('Starting the stem model…');
  if (!ortMod) {
    ortMod = await import(/* @vite-ignore */ ORT + 'ort.wasm.min.mjs');
    ortMod.env.wasm.wasmPaths = ORT;
    ortMod.env.wasm.proxy = true; // inference in a worker: must be set before the first session
  }
  sess = { s: await ortMod.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'disabled' }), on: 'CPU' };
  return sess;
}

/** The clip's sound (as it plays: in point, speed) at 44.1 kHz stereo. */
async function clipAudio(c) {
  const buf = runtime(c.assetId)?.audio; if (!buf) throw new Error('This clip’s sound is still loading: try again in a moment');
  const sp = Math.max(0.01, Math.abs(c.props.speed.v || 1)), srcDur = Math.min(buf.duration - c.in, c.duration * sp);
  const len = Math.max(1, Math.ceil(srcDur * SR)), off = new OfflineAudioContext(2, len, SR);
  const s = off.createBufferSource(); s.buffer = buf; s.connect(off.destination); s.start(0, c.in, srcDur);
  return off.startRendering();
}

/** Split a clip into drums / bass / instruments / vocals on four new audio tracks (one undo step). */
export async function stems4(clipId, { onStatus = () => {}, signal } = {}) {
  const p0 = store.project, c = p0.clips[clipId];
  if (!c || !clipHasAudio(p0, c)) throw new Error('Select a clip with sound');
  const { s, on } = await session(onStatus, signal);
  const mix = await clipAudio(c);
  onStatus(`Separating on ${on}… 0%`, 0);
  const t0 = performance.now();
  const parts = await separate(mix.getChannelData(0), mix.getChannelData(1), async (chunk) => {
    const r = await s.run({ mix: new ortMod.Tensor('float32', chunk, [1, 2, N]) });
    return /** @type {Float32Array} */ (r.stems.data);
  }, { signal, onProgress: (f) => { const left = ((performance.now() - t0) / 1000) * (1 - f) / Math.max(f, 1e-6); onStatus(`Separating on ${on}… ${Math.round(f * 100)}%${f < 1 ? ` · about ${left < 90 ? Math.ceil(left / 5) * 5 + ' s' : Math.ceil(left / 60) + ' min'} left` : ''}`, f); } });
  onStatus('Saving the stems…', 1);
  const assets = [];
  for (const [i, name] of STEMS.entries()) {
    const ab = new AudioBuffer({ length: mix.length, numberOfChannels: 2, sampleRate: SR });
    ab.copyToChannel(parts[i][0], 0); ab.copyToChannel(parts[i][1], 1);
    assets.push(await importFile(new File([wavFromBuffer(ab)], `${c.name} · ${STEM_NAMES[name]}.wav`, { type: 'audio/wav' }), { meta: { stemOf: c.assetId, stem: name } }));
  }
  const gid = uid('grp'); const ids = [];
  store.commit('AI stems (4)', (p) => {
    const src = p.clips[clipId]; if (!src) return;
    if (src.type === 'video') src.audio.detached = true; else src.audio.muted = true;
    STEMS.forEach((name, i) => {
      const a = assets[i]; p.assets[a.id] = a;
      const tr = newTrack('audio', STEM_NAMES[name].slice(0, 5).toUpperCase()); p.tracks.push(tr);
      const n = newClip('audio', { assetId: a.id, trackId: tr.id, start: src.start, duration: src.duration, in: 0, name: `${src.name} · ${STEM_NAMES[name]}` });
      n.props.speed = structuredClone(src.props.speed); n.reverse = src.reverse; n.groupId = gid; n.audio.stem = null;
      p.clips[n.id] = n; ids.push(n.id);
    });
  });
  store.select(ids);
  return { ids, seconds: (performance.now() - t0) / 1000, on };
}
