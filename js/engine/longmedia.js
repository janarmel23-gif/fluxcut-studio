// Long-recording support: on-demand audio segments (no full decode of multi-hour files),
// resumable background analysis (worker + chunked IndexedDB cache), and edit proxies.
import { openDemuxer, decodeAudioRange, videoDecoderConfig } from './demux.js';
import * as storage from '../core/storage.js';
import { Emitter, canvas, sleep } from '../core/util.js';
import { srcTime, clipHasAudio, trackClips } from '../core/model.js';
import { AudioFeatures, VideoFeatures, ROIFeatures, ScreenActivity, HOP, PEAK_RATE, VW, VH, RW, RH, SW, SH } from '../ai/features.js';
import { runtime, ensureRuntime, seekExact } from './media.js';

export const LARGE_BYTES = 350e6, LARGE_SECONDS = 20 * 60;
export const longEvents = new Emitter();
const dms = new Map();

/** Demuxer for an asset (cached). */
export async function demuxerFor(asset, blob) {
  if (!dms.has(asset.id)) dms.set(asset.id, (async () => { if (blob) return openDemuxer(blob); const r = await ensureRuntime(asset); if (!r.blob) throw new Error('Media offline'); return openDemuxer(r.blob); })());
  try { return await dms.get(asset.id); } catch (e) { dms.delete(asset.id); throw e; }
}
export function forgetDemuxer(id) { dms.delete(id); }

// ── audio segments ───────────────────────────────────────────────────
export const SEG = 10;
const segCache = new Map(), segPending = new Map(); const SEG_MAX = 36;
export function segment(asset, k) { const e = segCache.get(asset.id + ':' + k); if (e) { e.last = performance.now(); return e.buf; } return null; }
export function loadSegment(asset, k) {
  const key = asset.id + ':' + k;
  if (segCache.has(key)) return Promise.resolve(segCache.get(key).buf);
  if (segPending.has(key)) return segPending.get(key);
  const p = (async () => {
    const dm = await demuxerFor(asset); if (!dm.audio) return null;
    const t0 = k * SEG, t1 = Math.min((k + 1) * SEG, dm.duration || asset.duration || Infinity); if (!(t1 > t0)) return null;
    const { sampleRate, channels } = await decodeAudioRange(dm, t0, t1);
    const buf = new AudioBuffer({ length: channels[0].length, numberOfChannels: channels.length, sampleRate });
    channels.forEach((c, i) => buf.copyToChannel(c, i));
    segCache.set(key, { buf, last: performance.now() }); evictSegs(); return buf;
  })().catch((e) => { console.warn('segment decode failed', e); return null; }).finally(() => segPending.delete(key));
  segPending.set(key, p); return p;
}
function evictSegs() { if (segCache.size <= SEG_MAX) return; const arr = [...segCache.entries()].sort((a, b) => a[1].last - b[1].last); for (let i = 0; i < arr.length - SEG_MAX; i++) segCache.delete(arr[i][0]); }
export async function prefetchSource(asset, s0, s1) { const ps = []; for (let k = Math.max(0, Math.floor(s0 / SEG)); k <= Math.floor(Math.max(s0, s1 - 1e-6) / SEG); k++) ps.push(loadSegment(asset, k)); await Promise.all(ps); }
/** Ensure all large-asset audio needed for timeline [t0, t1] is decoded (offline export). */
export async function prefetchProject(project, t0, t1) {
  const jobs = [];
  for (const tr of project.tracks) for (const c of trackClips(project, tr.id)) {
    const a = project.assets[c.assetId]; if (!a?.large || !clipHasAudio(project, c)) continue;
    const a0 = Math.max(0, t0 - c.start - 1), a1 = Math.min(c.duration, t1 - c.start + 1); if (a1 <= a0) continue;
    jobs.push(prefetchSource(a, srcTime(c, a0), srcTime(c, a1)));
  }
  await Promise.all(jobs);
}

// ── analysis (resumable) ─────────────────────────────────────────────
export const ANALYSIS_VERSION = 4;
const jobs = new Map(); // key → { promise, worker, progress, until, cancel }
const keyOf = (asset, mode) => `${asset.id}:${mode}`;
const AUD = ['rms', 'low', 'voice', 'high', 'pitch', 'flux', 'peaksMin', 'peaksMax', 'voice40'], VID = ['t', 'motion', 'scene', 'bright', 'flash', 'cx', 'cy', 'colorful'];
export const analysisJob = (asset, mode = 'highlight') => jobs.get(keyOf(asset, mode)) || null;

/** Merge cached chunks → { header, audio, video, roi, thumbs, maps, screen } (or null). */
export async function loadAnalysis(asset, mode = 'highlight') {
  const key = keyOf(asset, mode); const header = await storage.getAnalysisHeader(key);
  if (!header || header.version !== ANALYSIS_VERSION) return null;
  const chunks = await storage.getAnalysisChunks(key);
  const audio = {}, video = {}; for (const k of AUD) audio[k] = []; for (const k of VID) video[k] = [];
  const roi = (header.rois || []).map(() => ({ t: [], change: [], novelty: [] })); const thumbs = [];
  for (const ch of chunks) {
    if (ch.audio) for (const k of AUD) if (ch.audio[k]) for (const v of ch.audio[k]) audio[k].push(v);
    if (ch.video) for (const k of VID) if (ch.video[k]) for (const v of ch.video[k]) video[k].push(v);
    (ch.roi || []).forEach((r, i) => { if (roi[i]) for (const k of ['t', 'change', 'novelty']) for (const v of r[k]) roi[i][k].push(v); });
    if (ch.thumbs) thumbs.push(...ch.thumbs);
  }
  for (const k of AUD) audio[k] = Float32Array.from(audio[k]);
  for (const k of VID) video[k] = Float64Array.from(video[k]);
  return { header, done: !!header.done, until: header.until || 0, t0: 0, hop: HOP, audio, video, roi, thumbs, maps: header.maps || null, screen: header.screen || null, caps: header.caps || {} };
}

/** Start or resume analysis. Resolves with the merged analysis. */
export function runAnalysis(asset, { mode = 'highlight', rois = [], videoMode, restart = false, onProgress = () => {} } = {}) {
  const key = keyOf(asset, mode);
  if (jobs.has(key)) { const j = jobs.get(key); j.listeners.push(onProgress); return j.promise; }
  const job = { listeners: [onProgress], progress: 0, cancelled: false };
  const emit = (f, msg) => { job.progress = f; job.msg = msg; for (const l of job.listeners) l(f, msg); longEvents.emit('progress', { assetId: asset.id, mode, f, msg }); };
  job.promise = (async () => {
    let header = await storage.getAnalysisHeader(key);
    const sig = JSON.stringify(rois || []);
    if (restart || !header || header.version !== ANALYSIS_VERSION || (header.roiSig || '[]') !== sig) { await storage.deleteAnalysis(key); header = null; }
    if (header?.done) { emit(1, 'Cached'); return finish(); }
    header ||= { version: ANALYSIS_VERSION, mode, rois, roiSig: sig, until: 0, chunks: 0, done: false, startedAt: Date.now() };
    await storage.putAnalysisHeader(key, header);
    const r = await ensureRuntime(asset); if (!r.blob) throw new Error('Media is offline — reconnect it in the Media bin first.');
    emit(header.until && asset.duration ? header.until / asset.duration : 0.001, header.until ? `Resuming from ${fmt(header.until)}…` : 'Starting analysis…');
    let ok = false;
    if (typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined') {
      try { await workerPass(asset, r.blob, header, key, { mode, rois, videoMode }, job, emit); ok = true; }
      catch (e) { if (job.cancelled) throw e; console.warn('[analysis] worker pass failed → fallback', e); emit(job.progress, `Fast path unavailable (${e.message}) — using compatibility mode…`); }
    }
    if (!ok) { await storage.deleteAnalysis(key); header = { version: ANALYSIS_VERSION, mode, rois, roiSig: sig, until: 0, chunks: 0, done: false }; await fallbackPass(asset, r, header, key, { mode, rois }, job, emit); }
    return finish();
  })().finally(() => jobs.delete(key));
  const finish = async () => { const res = await loadAnalysis(asset, mode); if (res) applyRuntime(asset, res); emit(1, 'Done'); return res; };
  jobs.set(key, job);
  job.cancel = () => { job.cancelled = true; job.worker?.postMessage({ type: 'cancel' }); };
  return job.promise;
}
export function cancelAnalysis(asset, mode = 'highlight') { jobs.get(keyOf(asset, mode))?.cancel(); }
const fmt = (t) => { const m = Math.floor(t / 60), s = Math.floor(t % 60); return `${m}:${String(s).padStart(2, '0')}`; };

function workerPass(asset, blob, header, key, { mode, rois, videoMode }, job, emit) {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('../ai/analysisWorker.js', import.meta.url), { type: 'module' }); job.worker = w;
    let chain = Promise.resolve();
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'progress') emit(m.f, `Analyzing ${fmt(m.t)} / ${fmt(asset.duration || 0)}`);
      else if (m.type === 'caps') { header.caps = { audio: m.audio, video: m.video, videoMode: m.videoMode }; if (!m.video && mode === 'screen') { w.terminate(); reject(new Error('video codec not decodable')); } }
      else if (m.type === 'chunk') chain = chain.then(async () => {
        const idx = header.chunks++;
        const pack = (o, keys) => o && Object.fromEntries(keys.filter((k) => o[k]).map((k) => [k, Float32Array.from(o[k])]));
        await storage.putAnalysisChunk(key, idx, { until: m.until, audio: pack(m.audio, AUD), video: m.video && Object.fromEntries(VID.map((k) => [k, Float64Array.from(m.video[k] || [])])), roi: m.roi, thumbs: m.thumbs });
        header.until = m.until; await storage.putAnalysisHeader(key, header);
        if (m.audio?.peaksMin?.length) longEvents.emit('chunk', { assetId: asset.id, mode });
      });
      else if (m.type === 'done') chain.then(async () => { header.done = true; header.maps = m.maps; header.screen = m.screen; header.finishedAt = Date.now(); await storage.putAnalysisHeader(key, header); w.terminate(); resolve(); });
      else if (m.type === 'cancelled') chain.then(() => { w.terminate(); reject(new Error('Analysis paused — run again to resume')); });
      else if (m.type === 'error') { w.terminate(); reject(new Error(m.message)); }
    };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message || 'worker failed to start')); };
    w.postMessage({ type: 'analyze', job: { blob, mode, t0: header.until || 0, rois, videoMode, duration: asset.duration } });
  });
}

/** Compatibility analysis on the main thread (no WebCodecs / unsupported codec). */
async function fallbackPass(asset, r, header, key, { mode, rois }, job, emit) {
  const out = { audio: null, video: null, roi: null, thumbs: [] }; let maps = null, screen = null;
  if (mode !== 'screen' && r.audio) {
    emit(0.02, 'Analyzing audio…');
    const af = new AudioFeatures(0); const chs = [...Array(r.audio.numberOfChannels)].map((_, i) => r.audio.getChannelData(i)); const step = r.audio.sampleRate * 20;
    for (let i = 0; i < chs[0].length; i += step) { af.push(chs.map((c) => c.subarray(i, i + step)), r.audio.sampleRate); if (job.cancelled) throw new Error('Analysis paused'); await sleep(0); }
    out.audio = af.take();
  }
  const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.src = r.proxyUrl || r.url;
  await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('Cannot decode this video in the browser')); });
  const dur = v.duration || asset.duration || 0;
  const step = mode === 'screen' ? 0.5 : Math.min(3, Math.max(0.5, dur / 900));
  const c = canvas(VW, VH), cx = c.getContext('2d', { willReadFrequently: true });
  const rc = canvas(RW, RH), rx = rc.getContext('2d', { willReadFrequently: true });
  const sc = canvas(SW, SH), sx = sc.getContext('2d', { willReadFrequently: true });
  const vf = new VideoFeatures(), rf = new ROIFeatures(rois), sa = mode === 'screen' ? new ScreenActivity() : null;
  const thumbEvery = dur > 1200 ? 10 : 3; let nextThumb = 0;
  for (let t = 0.05; t < dur; t += step) {
    if (job.cancelled) throw new Error('Analysis paused');
    await seekExact(v, t);
    if (sa) { sx.drawImage(v, 0, 0, SW, SH); const d = sx.getImageData(0, 0, SW, SH).data; const g = new Uint8Array(SW * SH); for (let i = 0; i < g.length; i++) g[i] = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8; sa.push(g, t); }
    else {
      cx.drawImage(v, 0, 0, VW, VH); vf.push(cx.getImageData(0, 0, VW, VH).data, t, { gopStart: true });
      rois.forEach((ro, i) => { rx.drawImage(v, ro.x * v.videoWidth, ro.y * v.videoHeight, ro.w * v.videoWidth, ro.h * v.videoHeight, 0, 0, RW, RH); rf.push(i, rx.getImageData(0, 0, RW, RH).data, t); });
      await seekExact(v, t + 1 / 15); cx.drawImage(v, 0, 0, VW, VH); vf.push(cx.getImageData(0, 0, VW, VH).data, t + 1 / 15, { gopStart: false });
    }
    if (t >= nextThumb) { nextThumb += thumbEvery; const tc = canvas(192, Math.round((192 * v.videoHeight) / v.videoWidth) || 108); tc.getContext('2d').drawImage(v, 0, 0, tc.width, tc.height); out.thumbs.push({ t, blob: await new Promise((res) => tc.toBlob(res, 'image/jpeg', 0.7)) }); }
    emit(t / dur, `Analyzing (compatibility mode) ${fmt(t)} / ${fmt(dur)}`);
  }
  v.removeAttribute('src'); v.load();
  if (sa) screen = sa.finish(); else { out.video = vf.take(); out.roi = rf.take(); maps = vf.maps(); }
  const pack = (o) => o && Object.fromEntries(Object.entries(o).map(([k, a]) => [k, Float32Array.from(a)]));
  await storage.putAnalysisChunk(key, 0, { until: dur, audio: pack(out.audio), video: out.video && Object.fromEntries(Object.entries(out.video).map(([k, a]) => [k, Float64Array.from(a)])), roi: out.roi, thumbs: out.thumbs });
  Object.assign(header, { until: dur, chunks: 1, done: true, maps, screen, caps: { audio: !!out.audio, video: true, videoMode: 'seek' } });
  await storage.putAnalysisHeader(key, header);
}

/** Use analysis output for runtime visuals (waveform peaks + dense filmstrip for long media). */
export async function applyRuntime(asset, res) {
  const r = runtime(asset.id); if (!r) return;
  if (res.audio?.peaksMin?.length && (!r.audio || asset.large)) r.peaks = { rate: PEAK_RATE, min: res.audio.peaksMin, max: res.audio.peaksMax };
  if (asset.large && res.thumbs?.length && !r.denseThumbs) {
    r.denseThumbs = true; const step = Math.max(1, Math.ceil(res.thumbs.length / 360)); const list = [];
    for (let i = 0; i < res.thumbs.length; i += step) { try { list.push({ t: res.thumbs[i].t, c: await createImageBitmap(res.thumbs[i].blob) }); } catch {} }
    if (list.length) { r.thumbs = list; r.poster ||= list[0].c; }
  }
  longEvents.emit('applied', { assetId: asset.id });
}
/** On project open: restore cached peaks/thumbs for long media. */
export async function restoreCached(asset) {
  if (asset.kind !== 'video' && asset.kind !== 'audio') return;
  const res = await loadAnalysis(asset, 'highlight').catch(() => null); if (res) applyRuntime(asset, res);
}

// ── proxies ──────────────────────────────────────────────────────────
const MP4_MUXER = 'https://cdn.jsdelivr.net/npm/mp4-muxer@5.2.2/+esm';
const WEBM_MUXER = 'https://cdn.jsdelivr.net/npm/webm-muxer@5.1.4/+esm';
/** Transcode a low-res, all-intra-ish (1 s GOP) edit proxy. Video only; audio stays on the original. */
export async function makeProxy(asset, { height = 540, fps = 30, onProgress = () => {}, signal } = {}) {
  if (typeof VideoEncoder === 'undefined') throw new Error('Proxy creation needs WebCodecs (Chrome / Edge)');
  const dm = await demuxerFor(asset); const dcfg = await videoDecoderConfig(dm); if (!dcfg) throw new Error(`Video codec ${dm.video?.codec || '?'} is not decodable here`);
  const sw = dm.video.width, sh = dm.video.height; const H = Math.min(height, sh) & ~1, W = Math.round((sw * H) / sh / 2) * 2;
  let fmtName = 'mp4', ecfg = null;
  for (const [f, codec] of [['mp4', 'avc1.42e01f'], ['mp4', 'avc1.4d401f'], ['webm', 'vp8']]) {
    const c = { codec, width: W, height: H, bitrate: Math.round(W * H * fps * 0.12), framerate: fps, latencyMode: 'realtime' }; if (f === 'mp4') c.avc = { format: 'avc' };
    if ((await VideoEncoder.isConfigSupported(c).catch(() => ({}))).supported) { fmtName = f; ecfg = c; break; }
  }
  if (!ecfg) throw new Error('No proxy encoder available');
  const M = await import(/* @vite-ignore */ fmtName === 'mp4' ? MP4_MUXER : WEBM_MUXER);
  const target = new M.ArrayBufferTarget();
  const muxer = new M.Muxer({ target, video: fmtName === 'mp4' ? { codec: 'avc', width: W, height: H, frameRate: fps } : { codec: 'V_VP8', width: W, height: H, frameRate: fps }, ...(fmtName === 'mp4' ? { fastStart: 'in-memory' } : {}), firstTimestampBehavior: 'offset' });
  let err = null; const enc = new VideoEncoder({ output: (ch, meta) => muxer.addVideoChunk(ch, meta), error: (e) => (err = e) }); enc.configure(ecfg);
  const cv = new OffscreenCanvas(W, H), cx = cv.getContext('2d'); let nextT = 0, n = 0;
  const dec = new VideoDecoder({ output: (fr) => {
    const t = fr.timestamp / 1e6;
    if (t + 1e-4 >= nextT) { nextT = Math.max(nextT + 1 / fps, t); cx.drawImage(fr, 0, 0, W, H); const vf = new VideoFrame(cv, { timestamp: Math.round(t * 1e6), duration: Math.round(1e6 / fps) }); enc.encode(vf, { keyFrame: n % fps === 0 }); vf.close(); n++; }
    fr.close();
  }, error: (e) => (err = e) });
  dec.configure(dcfg); const dur = dm.duration || asset.duration || 1; let last = 0;
  for await (const pk of dm.read({ audio: false, video: true })) {
    if (signal?.aborted) { try { dec.close(); enc.close(); } catch {} throw new Error('Proxy cancelled'); }
    if (err) throw err;
    dec.decode(new EncodedVideoChunk({ type: pk.key ? 'key' : 'delta', timestamp: Math.round(pk.ts * 1e6), data: pk.data }));
    while (dec.decodeQueueSize > 8 || enc.encodeQueueSize > 8) await sleep(1);
    if (performance.now() - last > 300) { last = performance.now(); onProgress(Math.min(0.99, pk.ts / dur), `Proxy ${fmt(pk.ts)} / ${fmt(dur)}`); }
  }
  await dec.flush(); await enc.flush(); dec.close(); enc.close(); muxer.finalize();
  const blob = new File([target.buffer], `${asset.name}.proxy.${fmtName}`, { type: fmtName === 'mp4' ? 'video/mp4' : 'video/webm' });
  const pid = asset.id + '~proxy'; await storage.putMedia(pid, blob);
  const r = runtime(asset.id); if (r) { if (r.proxyUrl) URL.revokeObjectURL(r.proxyUrl); r.proxyUrl = URL.createObjectURL(blob); }
  onProgress(1, 'Proxy ready');
  return { proxyId: pid, width: W, height: H };
}
export async function loadProxy(asset) {
  if (!asset.proxyId) return; const r = runtime(asset.id); if (!r || r.proxyUrl) return;
  const b = await storage.getMedia(asset.proxyId).catch(() => null); if (b instanceof Blob) r.proxyUrl = URL.createObjectURL(b);
}
