// Export: frame-accurate WebCodecs encode (H.264/AAC MP4 or VP9/Opus WebM) with
// offline audio mixdown; MediaRecorder real-time fallback; still-image export.
import { store } from '../core/store.js';
import { canvas, sleep, downloadBlob, clamp } from '../core/util.js';
import { projectDuration, srcTime } from '../core/model.js';
import { renderFrame, activeVisualClips } from './renderer.js';
import { renderMix, audio } from './audio.js';
import { ensureRuntime, videoFor, seekExact } from './media.js';
import { transport } from './playback.js';

const MP4_MUXER = 'https://cdn.jsdelivr.net/npm/mp4-muxer@5.2.2/+esm';
const WEBM_MUXER = 'https://cdn.jsdelivr.net/npm/webm-muxer@5.1.4/+esm';
export const MUXERS = { mp4: MP4_MUXER, webm: WEBM_MUXER };

export const canWebCodecs = () => typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';

async function pickVideoCodec(format, width, height, fps, bitrate) {
  const px = width * height;
  const list = format === 'mp4'
    ? [px > 2560 * 1440 ? 'avc1.640033' : px > 1920 * 1088 ? 'avc1.640032' : 'avc1.640028', 'avc1.4d0028', 'avc1.42e01f', 'avc1.640033']
    : ['vp09.00.40.08', 'vp09.00.10.08', 'vp8'];
  for (const codec of list) {
    const cfg = { codec, width, height, bitrate, framerate: fps, latencyMode: 'quality' };
    if (format === 'mp4') cfg.avc = { format: 'avc' };
    try { const s = await VideoEncoder.isConfigSupported(cfg); if (s.supported) return cfg; } catch {}
  }
  throw new Error(`No ${format.toUpperCase()} video encoder available in this browser for ${width}×${height}`);
}
async function pickAudioCodec(format) {
  const list = format === 'mp4' ? [['mp4a.40.2', 'aac'], ['opus', 'opus']] : [['opus', 'A_OPUS']];
  if (typeof AudioEncoder === 'undefined') return null;
  for (const [codec, mux] of list) {
    const cfg = { codec, sampleRate: 48000, numberOfChannels: 2, bitrate: 192000 };
    try { const s = await AudioEncoder.isConfigSupported(cfg); if (s.supported) return { cfg, mux }; } catch {}
  }
  return null;
}

async function prepareFrame(project, t) {
  const waits = [];
  for (const c of activeVisualClips(project, t)) {
    if (c.type !== 'video') continue;
    const a = project.assets[c.assetId]; const r = await ensureRuntime(a); if (!r.url) continue;
    const st = clamp(srcTime(c, t - c.start), 0, a.duration - 0.001);
    const v = videoFor(c.id + '!x', a);
    if (v.readyState < 2) await new Promise((res) => { v.addEventListener('loadeddata', res, { once: true }); setTimeout(res, 3000); });
    waits.push(seekExact(v, st));
    if (c.frameBlend) { const v2 = videoFor(c.id + ':fb!x', a); waits.push(seekExact(v2, (Math.floor(st * 30) + 1) / 30)); }
  }
  await Promise.all(waits);
}

/**
 * opts: { format: 'mp4'|'webm', width, height, fps, bitrate, t0, t1, includeAudio, onProgress(f, msg), signal }
 */
export async function exportVideo(opts) {
  const p = JSON.parse(JSON.stringify(opts.project || store.project)); // freeze a snapshot (or another project: batch export)
  const { format, width, height, fps, bitrate, includeAudio = true, onProgress = () => {}, signal } = opts;
  const t0 = opts.t0 ?? 0, t1 = opts.t1 ?? projectDuration(p);
  if (t1 - t0 <= 0) throw new Error('Nothing to export — the timeline is empty.');
  if (store.ui.playing) transport.pause();
  for (const a of Object.values(p.assets)) await ensureRuntime(a);
  if (!canWebCodecs()) return exportRealtime(opts);
  onProgress(0, 'Loading muxer…');
  let M, vcfg;
  try {
    M = await import(/* @vite-ignore */ format === 'mp4' ? MP4_MUXER : WEBM_MUXER);
    vcfg = await pickVideoCodec(format, width, height, fps, bitrate);
  } catch (e) {
    // Offline (muxer CDN unreachable) or no matching encoder → real-time capture fallback.
    console.warn('[export] WebCodecs path unavailable, falling back to real-time capture:', e);
    onProgress(0, 'Fast export unavailable — recording in real time…');
    return exportRealtime(opts);
  }
  const acodec = includeAudio ? await pickAudioCodec(format) : null;
  const target = new M.ArrayBufferTarget();
  const muxCfg = {
    target, firstTimestampBehavior: 'offset',
    video: format === 'mp4' ? { codec: 'avc', width, height, frameRate: fps } : { codec: vcfg.codec.startsWith('vp8') ? 'V_VP8' : 'V_VP9', width, height, frameRate: fps },
  };
  if (acodec) muxCfg.audio = { codec: acodec.mux, numberOfChannels: 2, sampleRate: 48000 };
  if (format === 'mp4') muxCfg.fastStart = 'in-memory';
  const muxer = new M.Muxer(muxCfg);
  let encErr = null;
  const venc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => (encErr = e) });
  venc.configure(vcfg);
  // audio first (offline mixdown)
  if (acodec) {
    onProgress(0.01, 'Mixing audio…');
    const aenc = new AudioEncoder({ output: (chunk, meta) => muxer.addAudioChunk(chunk, meta), error: (e) => (encErr = e) });
    aenc.configure(acodec.cfg);
    // windowed offline mixdown keeps memory bounded for long timelines / long recordings
    const WIN = t1 - t0 > 240 ? 60 : t1 - t0; let base = 0;
    for (let w = t0; w < t1 - 1e-6; w += WIN) {
      if (signal?.aborted) throw new Error('Export cancelled');
      const we = Math.min(t1, w + WIN); onProgress(0.01, `Mixing audio ${Math.round(w - t0)}s / ${Math.round(t1 - t0)}s…`);
      const mix = await renderMix(p, w, we, 48000);
      const L = mix.getChannelData(0), R = mix.numberOfChannels > 1 ? mix.getChannelData(1) : L; const N = 1024;
      for (let i = 0; i < mix.length; i += N) {
        const n = Math.min(N, mix.length - i); const buf = new Float32Array(n * 2); buf.set(L.subarray(i, i + n), 0); buf.set(R.subarray(i, i + n), n);
        const ad = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(((base + i) / 48000) * 1e6), data: buf });
        aenc.encode(ad); ad.close();
      }
      base += mix.length; while (aenc.encodeQueueSize > 64) await sleep(2);
    }
    await aenc.flush(); aenc.close();
  }
  // video frames
  store.ui.exporting = true;
  const cv = canvas(width, height); const scale = width / p.settings.width;
  const total = Math.max(1, Math.round((t1 - t0) * fps)); const started = performance.now();
  try {
    for (let i = 0; i < total; i++) {
      if (signal?.aborted) throw new Error('Export cancelled');
      if (encErr) throw encErr;
      const t = t0 + i / fps;
      await prepareFrame(p, t);
      renderFrame(cv, p, t, { exact: true, scale });
      const frame = new VideoFrame(cv, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
      venc.encode(frame, { keyFrame: i % Math.round(fps * 2) === 0 });
      frame.close();
      while (venc.encodeQueueSize > 6) await sleep(4);
      if (i % 5 === 0) { const el = (performance.now() - started) / 1000; const eta = (el / (i + 1)) * (total - i - 1); onProgress(0.02 + 0.97 * (i / total), `Frame ${i + 1}/${total} · ETA ${Math.ceil(eta)}s`); await sleep(0); }
    }
    await venc.flush(); venc.close();
  } finally { store.ui.exporting = false; }
  muxer.finalize();
  onProgress(1, 'Done');
  return new Blob([target.buffer], { type: format === 'mp4' ? 'video/mp4' : 'video/webm' });
}

/** Real-time fallback (browsers without WebCodecs). */
async function exportRealtime({ format, width, height, fps, bitrate, t0 = 0, t1, includeAudio = true, onProgress = () => {}, signal }) {
  t1 = t1 ?? projectDuration(store.project);
  const cv = canvas(width, height); const stream = cv.captureStream(fps);
  if (includeAudio) for (const tr of audio.stream().getAudioTracks()) stream.addTrack(tr);
  const mime = [format === 'mp4' ? 'video/mp4;codecs=avc1' : '', 'video/webm;codecs=vp9,opus', 'video/webm'].find((m) => m && MediaRecorder.isTypeSupported(m)) || '';
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitrate });
  const chunks = []; rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise((res) => (rec.onstop = res));
  store.setTime(t0); await sleep(300);
  rec.start(250); await transport.play(1);
  const scale = width / store.project.settings.width;
  await new Promise((res) => {
    const tick = () => {
      if (signal?.aborted || !store.ui.playing || store.ui.time >= t1) { res(); return; }
      renderFrame(cv, store.project, store.ui.time, { playing: true, scale });
      onProgress((store.ui.time - t0) / (t1 - t0), `Recording in real time… ${(store.ui.time - t0).toFixed(1)}s`);
      requestAnimationFrame(tick);
    };
    tick();
  });
  transport.pause(); rec.stop(); await done;
  if (signal?.aborted) throw new Error('Export cancelled');
  return new Blob(chunks, { type: mime.split(';')[0] || 'video/webm' });
}

export async function exportStill({ width, height, type = 'image/png', quality = 0.92, t = store.ui.time }) {
  const p = store.project; const cv = canvas(width, height);
  await prepareFrame(p, t);
  store.ui.exporting = true;
  try { renderFrame(cv, p, t, { exact: true, scale: width / p.settings.width }); } finally { store.ui.exporting = false; }
  return new Promise((res) => cv.toBlob(res, type, quality));
}
export { downloadBlob };
