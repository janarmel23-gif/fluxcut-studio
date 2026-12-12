// Export: frame-accurate WebCodecs encode with offline audio mixdown.
//  • Video: H.264 / HEVC / AV1 in MP4, VP9 / VP8 / AV1 in WebM, quality presets, transparent WebM (VP9 alpha)
//  • Straight to disk with the File System Access API (no memory limit for long or 4K exports)
//  • Animated GIF, PNG image sequence (folder or ZIP, with alpha), audio only (WAV / M4A / Opus)
//  • MediaRecorder real-time fallback, still-image export
// Video frames come from the WebCodecs frame source (frames.js), so every frame is the exact one.
import { store } from '../core/store.js';
import { canvas, sleep, downloadBlob, clamp } from '../core/util.js';
import { pickHdrCodec, hdrColorSpace, hdrFrameMaker, patchHdrBoxes } from './hdr.js';
import { projectDuration, srcTime } from '../core/model.js';
import { rootProject } from '../core/compound.js';
import { renderFrame, activeVisualClips } from './renderer.js';
import { renderMix, audio, stemsOf } from './audio.js';
import { ensureRuntime, videoFor, seekExact } from './media.js';
import { frameAt, frameDuration } from './frames.js';
import { transport } from './playback.js';
import { GifWriter } from './gif.js';
import { ZipWriter } from './zip.js';
import { ensureProjectFonts } from '../core/fonts.js';

const MP4_MUXER = 'https://cdn.jsdelivr.net/npm/mp4-muxer@5.2.2/+esm';
const WEBM_MUXER = 'https://cdn.jsdelivr.net/npm/webm-muxer@5.1.4/+esm';
export const MUXERS = { mp4: MP4_MUXER, webm: WEBM_MUXER };

// ── fast waits (v2.4) ──────────────────────────────────────────────────
// Browsers slow timers right down in background tabs (setTimeout runs about once a second), so an export that
// waited with sleep() crawled whenever you switched tabs: about 12× slower. These waits use events instead.
let chan = null; const yq = [];
function channel() { // made on first use; never keeps Node (tests) running
  if (chan || typeof MessageChannel === 'undefined') return chan;
  chan = new MessageChannel(); chan.port1.onmessage = () => yq.shift()?.(); chan.port1.unref?.(); chan.port2.unref?.();
  return chan;
}
/** Let the page breathe (progress, Cancel) without a timer. */
export const yieldNow = () => { const c = channel(); return c ? new Promise((r) => { yq.push(r); c.port2.postMessage(0); }) : sleep(0); };
/** Resolve once the encoder has room (its 'dequeue' event; polling where the browser has no such event). */
export function encoderRoom(enc, max = 6) {
  if (enc.encodeQueueSize <= max || enc.state === 'closed') return Promise.resolve();
  if (!('ondequeue' in enc)) return (async () => { while (enc.encodeQueueSize > max && enc.state !== 'closed') await sleep(4); })();
  return new Promise((res) => {
    const done = () => { enc.removeEventListener('dequeue', h); clearTimeout(guard); res(); };
    const h = () => { if (enc.encodeQueueSize <= max || enc.state === 'closed') done(); };
    const guard = setTimeout(done, 5000); // never hang if the encoder dies quietly
    enc.addEventListener('dequeue', h);
  });
}
/** Progress text: frames, speed and time left. */
export function exportStatus(i, total, started, fps) {
  const el = (performance.now() - started) / 1000, rate = (i + 1) / Math.max(1e-3, el), left = (total - i - 1) / Math.max(1e-3, rate);
  const mmss = (s) => (s >= 60 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : `${Math.ceil(s)} s`);
  return `Frame ${i + 1}/${total} · ${rate.toFixed(0)} fps (${(rate / fps).toFixed(1)}× real time) · ${mmss(left)} left`;
}

export const canWebCodecs = () => typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
export const canSaveToDisk = () => typeof window !== 'undefined' && !!window.showSaveFilePicker;
export const canSaveToFolder = () => typeof window !== 'undefined' && !!window.showDirectoryPicker;

/** Video codecs per container (first that the browser can encode wins). */
export const VIDEO_CODECS = {
  h264: { name: 'H.264 (most compatible)', containers: ['mp4'], mux: { mp4: 'avc' } },
  hevc: { name: 'HEVC / H.265 (smaller files)', containers: ['mp4'], mux: { mp4: 'hevc' } },
  av1: { name: 'AV1 (smallest, newest)', containers: ['mp4', 'webm'], mux: { mp4: 'av1', webm: 'V_AV1' } },
  vp9: { name: 'VP9 (5K / 8K on any computer)', containers: ['webm', 'mp4'], mux: { webm: 'V_VP9', mp4: 'vp9' } },
  vp8: { name: 'VP8 (old browsers)', containers: ['webm'], mux: { webm: 'V_VP8' } },
};
/** Bits per pixel per frame for each quality step (H.264 scale; newer codecs need less). */
export const QUALITY = { draft: { name: 'Draft (small)', bpp: 0.05 }, standard: { name: 'Standard', bpp: 0.1 }, high: { name: 'High', bpp: 0.16 }, max: { name: 'Maximum', bpp: 0.26 }, best: { name: 'Best — visually lossless (largest files)', bpp: 0.4 } };
/**
 * Constant-quality levels (per-frame quantizer) for each quality step. Many graphics-card encoders ignore the
 * bitrate they are given (measured: asked 16 Mbps, got 5.5 → blocky snow and particles) but do obey a quantizer,
 * so FluxCut encodes at constant quality whenever the encoder supports it. Lower = better.
 */
const QUANT = {
  // best: measured ≥ 46 dB on the hardest frames of a snowy 1080p project (no visible difference); lower adds size, not detail
  h264: { key: 'avc', q: { draft: 30, standard: 26, high: 23, max: 19, best: 16 } },
  hevc: { key: 'hevc', q: { draft: 32, standard: 28, high: 25, max: 21, best: 18 } },
  av1: { key: 'av1', q: { draft: 60, standard: 52, high: 44, max: 32, best: 20 } },
  vp9: { key: 'vp9', q: { draft: 60, standard: 52, high: 44, max: 32, best: 20 } },
};
const CODEC_EFFICIENCY = { h264: 1, hevc: 0.62, av1: 0.55, vp9: 0.7, vp8: 1.1 };
export function suggestBitrate(width, height, fps, quality = 'standard', codec = 'h264') {
  return Math.round(width * height * fps * (QUALITY[quality]?.bpp || 0.08) * (CODEC_EFFICIENCY[codec] || 1));
}

function codecStrings(codec, width, height, quality) {
  const px = width * height, top = quality === 'max' || quality === 'best';
  switch (codec) {
    // Maximum/Best go past level 4.0's 25 Mbps limit, so they declare level 4.2 (62.5 Mbps) at 1080p
    case 'h264': return [px > 2560 * 1440 ? 'avc1.640033' : px > 1920 * 1088 ? 'avc1.640032' : top ? 'avc1.64002a' : 'avc1.640028', 'avc1.640028', 'avc1.4d0028', 'avc1.42e01f', 'avc1.640033'];
    case 'hevc': return px > 2048 * 1152 ? ['hvc1.1.6.L153.B0', 'hev1.1.6.L153.B0', 'hvc1.1.6.L150.B0'] : ['hvc1.1.6.L123.B0', 'hev1.1.6.L123.B0', 'hvc1.1.6.L120.B0', 'hvc1.1.6.L150.B0'];
    case 'av1': return px > 4096 * 2304 ? ['av01.0.16M.08', 'av01.0.17M.08'] : px > 2048 * 1152 ? ['av01.0.12M.08', 'av01.0.13M.08'] : px > 1280 * 720 ? ['av01.0.08M.08', 'av01.0.09M.08', 'av01.0.12M.08'] : ['av01.0.05M.08', 'av01.0.08M.08'];
    case 'vp9': return px > 4096 * 2176 ? ['vp09.00.51.08', 'vp09.00.60.08', 'vp09.00.61.08'] : px > 2048 * 1088 ? ['vp09.00.50.08', 'vp09.00.51.08'] : ['vp09.00.40.08', 'vp09.00.10.08', 'vp09.00.50.08'];
    case 'vp8': return ['vp8'];
  }
  return [];
}
/** Codec order when the user leaves the default: H.264 first, then codecs the CPU can encode up to 8K. */
const defaultOrder = (format) => (format === 'mp4' ? ['h264', 'av1', 'vp9'] : ['vp9', 'av1', 'vp8']);
/**
 * encoder: 'auto' — the graphics card's encoder when it works, otherwise the CPU (browser's choice);
 *          'cpu'  — software encoding only, so the export never depends on the GPU.
 */
async function pickVideoCodec(format, width, height, fps, bitrate, { codec, alpha = false, quality = 'standard', encoder = 'auto', rateControl = 'quality' } = {}) {
  const order = codec ? [codec] : defaultOrder(format);
  const accel = encoder === 'cpu' ? ['prefer-software'] : [undefined, 'prefer-software'];
  for (const k of order) for (const hw of accel) {
    for (const cs of codecStrings(k, width, height, quality)) {
      if (rateControl === 'quality' && QUANT[k]) { // constant quality first
        const qc = { codec: cs, width, height, framerate: fps, latencyMode: 'quality', bitrateMode: 'quantizer' };
        if (hw) qc.hardwareAcceleration = hw;
        if (k === 'h264') qc.avc = { format: 'avc' };
        if (k === 'hevc') qc.hevc = { format: 'hevc' };
        if (alpha) qc.alpha = 'keep';
        try { const s = await VideoEncoder.isConfigSupported(qc); if (s.supported) return { cfg: qc, codec: k, quant: { [QUANT[k].key]: { quantizer: QUANT[k].q[quality] ?? QUANT[k].q.high } } }; } catch {}
      }
      const cfg = { codec: cs, width, height, bitrate, framerate: fps, latencyMode: 'quality', bitrateMode: quality === 'max' ? 'constant' : 'variable' };
      if (hw) cfg.hardwareAcceleration = hw;
      if (k === 'h264') cfg.avc = { format: 'avc' };
      if (k === 'hevc') cfg.hevc = { format: 'hevc' };
      if (alpha) cfg.alpha = 'keep';
      try { const s = await VideoEncoder.isConfigSupported(cfg); if (s.supported) return { cfg, codec: k }; } catch {}
      if (cfg.bitrateMode === 'constant') { delete cfg.bitrateMode; try { const s = await VideoEncoder.isConfigSupported(cfg); if (s.supported) return { cfg, codec: k }; } catch {} }
    }
  }
  const name = codec ? VIDEO_CODECS[codec]?.name || codec : format.toUpperCase();
  throw new Error(alpha ? `This browser can't encode ${name} with transparency. Use “PNG sequence” for alpha instead.` : `This browser can't encode ${name} at ${width}×${height}${encoder === 'cpu' ? ' without the graphics card' : ''}. Try ${width * height > 4096 * 2304 ? 'VP9 or AV1' : 'H.264'} or a smaller size.`);
}
/** Which codec the default choice would really use at this size (null = none). */
export async function resolveCodec(format, width, height, fps, encoder = 'auto') {
  if (!canWebCodecs()) return null;
  try { return (await pickVideoCodec(format, width, height, fps, suggestBitrate(width, height, fps), { encoder })).codec; } catch { return null; }
}
/** Can this browser encode `codec` in `format` at this size (optionally with alpha)? */
export async function codecSupported(format, codec, width, height, fps, alpha = false, encoder = 'auto') {
  if (!canWebCodecs()) return false;
  try { await pickVideoCodec(format, width, height, fps, suggestBitrate(width, height, fps, 'standard', codec), { codec, alpha, encoder }); return true; } catch { return false; }
}
async function pickAudioCodec(format, bitrate = 192000, channels = 2) {
  const list = format === 'mp4' || format === 'm4a' ? [['mp4a.40.2', 'aac'], ['opus', 'opus']] : [['opus', 'A_OPUS']];
  if (typeof AudioEncoder === 'undefined') return null;
  for (const [codec, mux] of list) {
    const cfg = { codec, sampleRate: 48000, numberOfChannels: channels, bitrate };
    try { const s = await AudioEncoder.isConfigSupported(cfg); if (s.supported) return { cfg, mux }; } catch {}
  }
  return null;
}

/** Get every video frame needed at time t decoded (exact WebCodecs frames, <video> seek as fallback). */
async function prepareFrame(project, t) {
  const waits = [];
  for (const c of activeVisualClips(project, t)) {
    if (c.type === 'compound' || c.type === 'multicam') { const { prepareNested } = await import('../core/compound.js'); waits.push(prepareNested(project, c, t, prepareFrame)); continue; }
    for (const fx of c.effects || []) { // baked AI mattes / depth maps used by this clip's effects
      const aux = fx.enabled && project.assets[fx.data?.matteAssetId || fx.data?.depthAssetId]; if (!aux) continue;
      waits.push(ensureRuntime(aux).then(() => aux.kind === 'video' ? frameAt(aux, Math.max(0, srcTime(c, t - c.start) - (aux.srcOffset || 0))).catch(() => null) : null));
    }
    if (c.type !== 'video') continue;
    const a = project.assets[c.assetId]; if (!a) continue; const r = await ensureRuntime(a); if (!r.url) continue;
    const st = clamp(srcTime(c, t - c.start), 0, Math.max(0, (a.duration || 0) - 0.001));
    waits.push((async () => {
      const fr = await frameAt(a, st).catch(() => null);
      if (fr) {
        if (c.frameBlend && Math.abs(c.props.speed.v) < 0.99) { const fd = frameDuration(a.id) || 1 / (a.fps || 30); await frameAt(a, (Math.floor(st / fd) + 1) * fd + 1e-4).catch(() => null); }
        return;
      }
      const v = videoFor(c.id + '!x', a);
      if (v.readyState < 2) await new Promise((res) => { v.addEventListener('loadeddata', res, { once: true }); setTimeout(res, 3000); });
      await seekExact(v, st);
      if (c.frameBlend) { const fd = 1 / (a.fps || 30); const v2 = videoFor(c.id + ':fb!x', a); await seekExact(v2, (Math.floor(st / fd) + 1) * fd); }
    })());
  }
  await Promise.all(waits);
}

/** Freeze the timeline to export (always the main timeline, even while a compound clip is open). */
const snapshot = (project) => JSON.parse(JSON.stringify(rootProject(project || store.project)));

async function mixAudioInto(p, t0, t1, enc, signal, onProgress, channels = 2) {
  const WIN = t1 - t0 > 240 ? 60 : t1 - t0; let base = 0;
  if (channels === 6) { // 5.1: planar, six channels
    for (let w = t0; w < t1 - 1e-6; w += WIN) {
      if (signal?.aborted) throw new Error('Export cancelled');
      const we = Math.min(t1, w + WIN); onProgress?.(`Mixing 5.1 audio ${Math.round(w - t0)}s / ${Math.round(t1 - t0)}s…`, (w - t0) / (t1 - t0));
      const mix = await renderMix(p, w, we, 48000, { channels: 6 }); const N = 1024;
      for (let i = 0; i < mix.length; i += N) {
        const n = Math.min(N, mix.length - i), buf = new Float32Array(n * 6);
        for (let c = 0; c < 6; c++) buf.set(mix.getChannelData(Math.min(c, mix.numberOfChannels - 1)).subarray(i, i + n), c * n);
        const ad = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: n, numberOfChannels: 6, timestamp: Math.round(((base + i) / 48000) * 1e6), data: buf });
        enc(ad); ad.close();
      }
      base += mix.length; await yieldNow();
    }
    return;
  }
  for (let w = t0; w < t1 - 1e-6; w += WIN) {
    if (signal?.aborted) throw new Error('Export cancelled');
    const we = Math.min(t1, w + WIN); onProgress?.(`Mixing audio ${Math.round(w - t0)}s / ${Math.round(t1 - t0)}s…`, (w - t0) / (t1 - t0));
    const mix = await renderMix(p, w, we, 48000);
    const L = mix.getChannelData(0), R = mix.numberOfChannels > 1 ? mix.getChannelData(1) : L; const N = 1024;
    for (let i = 0; i < mix.length; i += N) {
      const n = Math.min(N, mix.length - i); const buf = new Float32Array(n * 2); buf.set(L.subarray(i, i + n), 0); buf.set(R.subarray(i, i + n), n);
      const ad = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(((base + i) / 48000) * 1e6), data: buf });
      enc(ad); ad.close();
    }
    base += mix.length; await yieldNow();
  }
}

/**
 * opts: { format: 'mp4'|'webm', codec?, quality?, width, height, fps, bitrate, audioBitrate?, alpha?, t0, t1,
 *         includeAudio, writable? (FileSystemWritableFileStream: write straight to disk), onProgress(f, msg), signal }
 * Returns a Blob, or null when it was written to `writable`.
 */
export async function exportVideo(opts) {
  try { return await exportVideoOnce(opts); }
  catch (e) {
    // the graphics card's encoder died mid-export (driver reset, GPU crash): start again on the CPU
    if (!e.encoderFailed || opts.encoder === 'cpu' || opts.signal?.aborted) throw e;
    console.warn('[export] hardware encoder failed, retrying with the CPU encoder:', e);
    opts.onProgress?.(0, 'Graphics encoder failed — exporting again on the CPU…');
    return exportVideoOnce({ ...opts, encoder: 'cpu' });
  }
}
async function exportVideoOnce(opts) {
  const p = snapshot(opts.project); // a frozen copy (or another project: batch export)
  const { format, width, height, fps, includeAudio = true, onProgress = () => {}, signal, alpha = false } = opts;
  // HDR files are finished in memory: their colour boxes are fixed before saving
  const hdrOut = opts.hdr && opts.hdr.transfer !== 'sdr' ? opts.writable || null : null;
  const writable = hdrOut ? null : opts.writable || null;
  const hdr = opts.hdr && opts.hdr.transfer !== 'sdr' ? opts.hdr : null; // { transfer: 'pq'|'hlg', boost }
  const t0 = opts.t0 ?? 0, t1 = opts.t1 ?? projectDuration(p);
  if (t1 - t0 <= 0) throw new Error('Nothing to export — the timeline is empty.');
  if (store.ui.playing) transport.pause();
  await ensureProjectFonts(p); // titles use their real font from the first frame
  for (const a of Object.values(p.assets)) await ensureRuntime(a);
  if (!canWebCodecs()) { if (writable) await writable.abort?.(); return exportRealtime({ ...opts, project: p }); }
  onProgress(0, 'Loading muxer…');
  let M, pick;
  const bitrate = opts.bitrate || suggestBitrate(width, height, fps, opts.quality, opts.codec || (format === 'mp4' ? 'h264' : 'vp9'));
  try {
    M = await import(/* @vite-ignore */ format === 'mp4' ? MP4_MUXER : WEBM_MUXER);
    if (hdr) {
      if (format !== 'mp4') throw new Error('HDR export needs MP4');
      pick = await pickHdrCodec(width, height, fps, Math.round(bitrate * 1.25), { prefer: opts.codec, encoder: opts.encoder });
      if (!pick) throw new Error(`This browser can't encode 10-bit HDR at ${width}×${height}. Choose SDR, or a smaller size`);
    } else pick = await pickVideoCodec(format, width, height, fps, bitrate, { codec: opts.codec, alpha: alpha && format === 'webm', quality: opts.quality || 'high', encoder: opts.encoder, rateControl: opts.rateControl || 'quality' });
  } catch (e) {
    if (opts.codec || alpha || hdr) throw e; // the user asked for this codec: say so instead of silently changing it
    console.warn('[export] WebCodecs path unavailable, falling back to real-time capture:', e);
    onProgress(0, 'Fast export unavailable — recording in real time…');
    if (writable) await writable.abort?.();
    return exportRealtime({ ...opts, project: p });
  }
  const { cfg: vcfg, codec } = pick;
  const acodec = includeAudio ? await pickAudioCodec(format, opts.audioBitrate || 192000) : null;
  const target = writable ? new M.FileSystemWritableFileStreamTarget(writable) : new M.ArrayBufferTarget();
  const vmux = VIDEO_CODECS[codec].mux[format];
  const muxCfg = { target, firstTimestampBehavior: 'offset', video: { codec: vmux, width, height, frameRate: fps } };
  if (alpha && format === 'webm') muxCfg.video.alpha = true;
  if (acodec) muxCfg.audio = { codec: acodec.mux, numberOfChannels: 2, sampleRate: 48000 };
  if (format === 'mp4') muxCfg.fastStart = writable ? false : 'in-memory';
  const muxer = new M.Muxer(muxCfg);
  let encErr = null;
  const hdrCS = hdr ? hdrColorSpace(hdr.transfer) : null; // written into the MP4 (colr) so players know it is HDR
  const venc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, hdrCS && meta?.decoderConfig ? { ...meta, decoderConfig: { ...meta.decoderConfig, colorSpace: hdrCS } } : meta), error: (e) => (encErr = e) });
  const makeHdr = hdr ? hdrFrameMaker(width, height, hdr) : null;
  venc.configure(vcfg);
  try {
    if (acodec) {
      onProgress(0.01, 'Mixing audio…');
      const aenc = new AudioEncoder({ output: (chunk, meta) => muxer.addAudioChunk(chunk, meta), error: (e) => (encErr = e) });
      aenc.configure(acodec.cfg);
      await mixAudioInto(p, t0, t1, (ad) => aenc.encode(ad), signal, (m) => onProgress(0.01, m));
      await aenc.flush(); aenc.close();
    }
    store.ui.exporting = true;
    const cv = canvas(width, height); const scale = width / p.settings.width;
    const total = Math.max(1, Math.round((t1 - t0) * fps)); const started = performance.now();
    const keyEvery = Math.max(1, Math.round(fps * (opts.keyInterval || 2)));
    // pipelined (v2.4): while frame i is rendered and encoded, the video frames for i + 1 are already being decoded
    let next = prepareFrame(p, t0);
    for (let i = 0; i < total; i++) {
      if (signal?.aborted) throw new Error('Export cancelled');
      if (encErr) throw encErr;
      const t = t0 + i / fps;
      await next;
      renderFrame(cv, p, t, { exact: true, scale, transparent: alpha });
      next = i + 1 < total ? prepareFrame(p, t0 + (i + 1) / fps).catch(() => {}) : null;
      const frame = makeHdr ? makeHdr(cv, Math.round((i * 1e6) / fps), Math.round(1e6 / fps)) : new VideoFrame(cv, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps), alpha: alpha ? 'keep' : 'discard' });
      venc.encode(frame, { keyFrame: i % keyEvery === 0, ...(pick.quant || {}) });
      frame.close();
      await encoderRoom(venc, 6);
      if (i % 5 === 0) { onProgress(0.02 + 0.97 * (i / total), exportStatus(i, total, started, fps)); await yieldNow(); }
    }
    await venc.flush(); venc.close();
    muxer.finalize();
    if (writable) { await writable.close(); onProgress(1, 'Saved to disk'); return null; }
  } catch (e) {
    try { if (venc.state !== 'closed') venc.close(); } catch {}
    const retry = encErr && opts.encoder !== 'cpu' && !signal?.aborted;
    if (retry) {
      const err = encErr instanceof Error ? encErr : new Error(String(encErr)); err.encoderFailed = true;
      if (writable) { try { await writable.truncate(0); await writable.seek(0); } catch { await writable.abort?.().catch(() => {}); throw e; } } // reuse the same file
      throw err;
    }
    if (writable) await writable.abort?.().catch(() => {});
    if (hdrOut && !retry) await hdrOut.abort?.().catch(() => {});
    throw e;
  } finally { store.ui.exporting = false; }
  onProgress(1, 'Done');
  if (hdr) {
    const u8 = new Uint8Array(target.buffer); patchHdrBoxes(u8, hdr.transfer);
    const blob = new Blob([u8], { type: 'video/mp4' });
    if (hdrOut) { await hdrOut.write(blob); await hdrOut.close(); onProgress(1, 'Saved to disk'); return null; }
    return blob;
  }
  return new Blob([target.buffer], { type: format === 'mp4' ? 'video/mp4' : 'video/webm' });
}

/** Ask where to save (File System Access). Returns a writable stream, or null if unsupported / cancelled. */
/**
 * “Save As” window (Chrome / Edge): the person picks the folder and file name. Call it straight from the click —
 * browsers only open it right after a user action. Returns a file handle, or null where the browser has no such
 * window (then the caller downloads instead). Throws { cancelled } when the person closes it.
 */
export async function pickSaveHandle(name, ext, mime) {
  if (!canSaveToDisk()) return null;
  try { return await window.showSaveFilePicker({ suggestedName: `${name}.${ext}`, types: [{ description: `${ext.toUpperCase()} file`, accept: { [mime]: ['.' + ext] } }] }); }
  catch (e) { if (e.name === 'AbortError') throw Object.assign(new Error('Save cancelled'), { cancelled: true }); console.warn('Save window unavailable, downloading instead', e); return null; }
}
/** Write a finished file (GIF, still, timeline) to a handle from pickSaveHandle. */
export async function writeBlobTo(handle, blob) { const w = await handle.createWritable(); try { await w.write(blob); await w.close(); } catch (e) { await w.abort?.().catch(() => {}); throw e; } }
export async function pickSaveFile(name, ext, mime) {
  if (!canSaveToDisk()) return null;
  try {
    const h = await window.showSaveFilePicker({ suggestedName: `${name}.${ext}`, types: [{ description: ext.toUpperCase(), accept: { [mime]: ['.' + ext] } }] });
    return await h.createWritable();
  } catch (e) { if (e.name === 'AbortError') throw Object.assign(new Error('Save cancelled'), { cancelled: true }); return null; }
}

/** Animated GIF. opts: { width, fps, t0, t1, dither, loop, transparent, onProgress, signal } */
export async function exportGif(opts) {
  const p = snapshot(opts.project);
  const t0 = opts.t0 ?? 0, t1 = opts.t1 ?? projectDuration(p), fps = clamp(opts.fps || 12, 2, 30);
  if (t1 - t0 <= 0) throw new Error('Nothing to export — the timeline is empty.');
  if (t1 - t0 > 60) throw new Error('GIFs are limited to 60 seconds — set In/Out points to export a part');
  const width = Math.round(clamp(opts.width || 480, 64, 1280) / 2) * 2, height = Math.round((width * p.settings.height) / p.settings.width / 2) * 2;
  if (store.ui.playing) transport.pause();
  await ensureProjectFonts(p); // titles use their real font from the first frame
  for (const a of Object.values(p.assets)) await ensureRuntime(a);
  const cv = canvas(width, height), x = cv.getContext('2d', { willReadFrequently: true }), scale = width / p.settings.width;
  const gif = new GifWriter(width, height, { loop: opts.loop ?? 0 });
  const total = Math.max(1, Math.round((t1 - t0) * fps));
  store.ui.exporting = true;
  try {
    for (let i = 0; i < total; i++) {
      if (opts.signal?.aborted) throw new Error('Export cancelled');
      const t = t0 + i / fps; await prepareFrame(p, t);
      renderFrame(cv, p, t, { exact: true, scale, transparent: !!opts.transparent });
      gif.addFrame(x.getImageData(0, 0, width, height).data, 1 / fps, { dither: opts.dither !== false, transparent: !!opts.transparent });
      if (i % 3 === 0) { opts.onProgress?.(i / total, `GIF frame ${i + 1}/${total}`); await yieldNow(); }
    }
  } finally { store.ui.exporting = false; }
  opts.onProgress?.(1, 'Done');
  return gif.finish();
}

/** PNG image sequence (with alpha). Into a folder (File System Access) or a ZIP download. */
export async function exportImageSequence(opts) {
  const p = snapshot(opts.project);
  const t0 = opts.t0 ?? 0, t1 = opts.t1 ?? projectDuration(p), fps = opts.fps || p.settings.fps;
  const { width, height, dir = null, transparent = true, type = 'image/png', name = 'frame' } = opts;
  const total = Math.max(1, Math.round((t1 - t0) * fps));
  if (!dir && !opts.onFrame && total > 900) throw new Error(`${total} frames is too many for a ZIP download — pick a folder instead (Chrome / Edge) or export a shorter range`);
  if (store.ui.playing) transport.pause();
  await ensureProjectFonts(p); // titles use their real font from the first frame
  for (const a of Object.values(p.assets)) await ensureRuntime(a);
  const cv = canvas(width, height), scale = width / p.settings.width; const zip = dir ? null : new ZipWriter();
  const ext = type === 'image/jpeg' ? 'jpg' : type === 'image/webp' ? 'webp' : 'png', digits = String(total).length < 5 ? 5 : String(total).length;
  store.ui.exporting = true;
  try {
    for (let i = 0; i < total; i++) {
      if (opts.signal?.aborted) throw new Error('Export cancelled');
      const t = t0 + i / fps; await prepareFrame(p, t);
      renderFrame(cv, p, t, { exact: true, scale, transparent: transparent && ext !== 'jpg' });
      const blob = await new Promise((res) => cv.toBlob(res, type, 0.95));
      const fn = `${name}_${String(i).padStart(digits, '0')}.${ext}`;
      if (opts.onFrame) await opts.onFrame(blob, i); // ProRes 4444: frames go straight to the converter
      else if (dir) { const fh = await dir.getFileHandle(fn, { create: true }); const w = await fh.createWritable(); await w.write(blob); await w.close(); }
      else await zip.add(fn, blob);
      if (i % 2 === 0) opts.onProgress?.(i / total, `Frame ${i + 1}/${total}`);
    }
  } finally { store.ui.exporting = false; }
  opts.onProgress?.(1, 'Done');
  return dir || opts.onFrame ? null : zip.finish();
}

/** WAV header: plain PCM for mono / stereo, WAVE_FORMAT_EXTENSIBLE with the 5.1 channel mask for more channels. */
export function wavHeader(frames, ch, bits, sr = 48000) {
  const bps = bits / 8, dataBytes = frames * ch * bps, ext = ch > 2, fmtLen = ext ? 40 : 16, size = 20 + fmtLen + 8;
  const v = new DataView(new ArrayBuffer(size)); const w4 = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w4(0, 'RIFF'); v.setUint32(4, size - 8 + dataBytes, true); w4(8, 'WAVE'); w4(12, 'fmt '); v.setUint32(16, fmtLen, true);
  v.setUint16(20, ext ? 0xfffe : 1, true); v.setUint16(22, ch, true); v.setUint32(24, sr, true); v.setUint32(28, sr * ch * bps, true); v.setUint16(32, ch * bps, true); v.setUint16(34, bits, true);
  if (ext) { // cbSize, valid bits, channel mask (FL FR FC LFE BL BR = 0x3F for 5.1), KSDATAFORMAT_SUBTYPE_PCM
    v.setUint16(36, 22, true); v.setUint16(38, bits, true); v.setUint32(40, ch === 6 ? 0x3f : (1 << ch) - 1, true);
    [0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71].forEach((b, i) => v.setUint8(44 + i, b));
  }
  w4(size - 8, 'data'); v.setUint32(size - 4, dataBytes, true);
  return v.buffer;
}
/** Interleave planar float channels into 16- or 24-bit PCM. */
export function pcmBytes(chans, n, bits) {
  const ch = chans.length, bps = bits / 8, buf = new DataView(new ArrayBuffer(n * ch * bps));
  for (let i = 0, o = 0; i < n; i++) for (let c = 0; c < ch; c++) {
    const v = Math.max(-1, Math.min(1, chans[c][i]));
    if (bits === 16) { buf.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true); o += 2; }
    else { const x = Math.round(v < 0 ? v * 0x800000 : v * 0x7fffff); buf.setUint8(o, x & 255); buf.setUint8(o + 1, (x >> 8) & 255); buf.setUint8(o + 2, (x >> 16) & 255); o += 3; }
  }
  return buf.buffer;
}
/** WAV writer for a mixdown streamed in windows (16 or 24 bit; stereo or 5.1; whole mix or one stem). */
async function exportWav(p, t0, t1, { bits = 24, channels = 2, stem = null, signal, onProgress, writable } = {}) {
  const sr = 48000, ch = channels === 6 ? 6 : 2, frames = Math.round((t1 - t0) * sr);
  const head = wavHeader(frames, ch, bits, sr);
  const parts = [head]; if (writable) await writable.write(head);
  const WIN = 60; let written = 0;
  for (let w = t0; w < t1 - 1e-6 && written < frames; w += WIN) {
    if (signal?.aborted) throw new Error('Export cancelled');
    onProgress?.((w - t0) / (t1 - t0), `Mixing ${Math.round(w - t0)}s / ${Math.round(t1 - t0)}s…`);
    const mix = await renderMix(p, w, Math.min(t1, w + WIN), sr, { channels: ch, stem });
    const chans = []; for (let c = 0; c < ch; c++) chans.push(mix.getChannelData(Math.min(c, mix.numberOfChannels - 1)));
    const n = Math.min(mix.length, frames - written), buf = pcmBytes(chans, n, bits);
    written += n;
    if (writable) await writable.write(buf); else parts.push(buf);
  }
  if (writable) { await writable.close(); return null; }
  return new Blob(parts, { type: 'audio/wav' });
}
const STEM_NAMES = { dialogue: 'Dialogue', music: 'Music', sfx: 'SFX', other: 'Other' };
/** One WAV per stem (Dialogue / Music / SFX buses, plus Other for tracks not routed to a bus), in a ZIP. */
export async function exportStems(opts) {
  const p = snapshot(opts.project);
  const t0 = opts.t0 ?? 0, t1 = opts.t1 ?? projectDuration(p);
  if (t1 - t0 <= 0) throw new Error('Nothing to export — the timeline is empty.');
  if (store.ui.playing) transport.pause();
  for (const a of Object.values(p.assets)) await ensureRuntime(a);
  const stems = stemsOf(p);
  if (!stems.length) throw new Error('No sound on the timeline');
  const { ZipWriter } = await import('./zip.js'); const zip = new ZipWriter();
  const base = (opts.name || p.name || 'mix').replace(/[^\w\- ]+/g, '').trim() || 'mix';
  for (let i = 0; i < stems.length; i++) {
    const s = stems[i];
    const blob = await exportWav(p, t0, t1, { bits: opts.bits || 24, channels: opts.channels, stem: s, signal: opts.signal, onProgress: (f, m) => opts.onProgress?.((i + f) / stems.length, `${STEM_NAMES[s]}: ${m}`) });
    await zip.add(`${base} - ${STEM_NAMES[s]}.wav`, blob);
  }
  opts.onProgress?.(1, 'Done');
  return { blob: zip.finish(), stems: stems.map((s) => STEM_NAMES[s]) };
}

/** Audio only. opts: { format: 'wav'|'m4a'|'opus', bits, bitrate, t0, t1, writable, onProgress(f,msg), signal } */
export async function exportAudio(opts) {
  const p = snapshot(opts.project);
  const t0 = opts.t0 ?? 0, t1 = opts.t1 ?? projectDuration(p);
  if (t1 - t0 <= 0) throw new Error('Nothing to export — the timeline is empty.');
  if (store.ui.playing) transport.pause();
  await ensureProjectFonts(p); // titles use their real font from the first frame
  for (const a of Object.values(p.assets)) await ensureRuntime(a);
  const prog = (f, m) => opts.onProgress?.(f, m);
  const ch = opts.channels === 6 ? 6 : 2;
  if (opts.format === 'wav') return exportWav(p, t0, t1, { bits: opts.bits || 24, channels: ch, signal: opts.signal, onProgress: prog, writable: opts.writable });
  const fmt = opts.format === 'opus' ? 'webm' : 'mp4';
  const acodec = await pickAudioCodec(opts.format === 'opus' ? 'webm' : 'm4a', opts.bitrate || (ch === 6 ? 384000 : 256000), ch);
  if (!acodec) throw new Error(ch === 6 ? 'This browser can’t encode 5.1 in this format — choose WAV for 5.1' : 'This browser has no audio encoder — choose WAV');
  const M = await import(/* @vite-ignore */ fmt === 'mp4' ? MP4_MUXER : WEBM_MUXER);
  const target = opts.writable ? new M.FileSystemWritableFileStreamTarget(opts.writable) : new M.ArrayBufferTarget();
  const muxer = new M.Muxer({ target, firstTimestampBehavior: 'offset', audio: { codec: acodec.mux, numberOfChannels: ch, sampleRate: 48000 }, ...(fmt === 'mp4' ? { fastStart: opts.writable ? false : 'in-memory' } : {}) });
  let err = null; const enc = new AudioEncoder({ output: (c, m) => muxer.addAudioChunk(c, m), error: (e) => (err = e) }); enc.configure(acodec.cfg);
  await mixAudioInto(p, t0, t1, (ad) => { if (err) throw err; enc.encode(ad); }, opts.signal, (m, f) => prog(f, m), ch);
  await enc.flush(); enc.close(); muxer.finalize();
  if (opts.writable) { await opts.writable.close(); return null; }
  prog(1, 'Done');
  return new Blob([target.buffer], { type: fmt === 'mp4' ? 'audio/mp4' : 'audio/webm' });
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

export async function exportStill({ width, height, type = 'image/png', quality = 0.92, t = store.ui.time, transparent = false }) {
  const p = store.project; const cv = canvas(width, height);
  await ensureProjectFonts(p);
  await prepareFrame(p, t);
  store.ui.exporting = true;
  try { renderFrame(cv, p, t, { exact: true, scale: width / p.settings.width, transparent }); } finally { store.ui.exporting = false; }
  return new Promise((res) => cv.toBlob(res, type, quality));
}
export { downloadBlob, prepareFrame };
