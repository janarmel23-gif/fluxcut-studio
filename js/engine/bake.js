// Bake a per-frame process (AI matte, magic mask, depth map, upscale…) over a range of a video into a new
// video asset. Frames come from the exact WebCodecs frame source (frames.js) with a <video> seek fallback;
// the result is encoded with WebCodecs (H.264 MP4, VP8 WebM fallback) and imported as an internal asset.
// Its frame for source time st sits at st − srcOffset (srcOffset = t0), which is how the renderer reads it.
import { canvas, sleep } from '../core/util.js';
import { importFile, ensureRuntime, videoFor, seekExact } from './media.js';
import { frameAt } from './frames.js';
import { MUXERS } from './export.js';

export const canBake = () => typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';

/**
 * process(src, t, i, { W, H }) → canvas / image drawn into the W×H output frame (awaited).
 * Returns the imported asset (meta: srcOffset, bakedFrom, bakeKind, bakeFps).
 */
export async function bakeVideo(asset, { t0 = 0, t1 = asset.duration, fps = 12, width = 512, process, name, kind = 'baked', internal = true, onProgress = () => {}, signal } = {}) {
  if (!canBake()) throw new Error('This needs WebCodecs video encoding (Chrome or Edge)');
  if (!(t1 > t0)) throw new Error('Nothing to process in that range');
  const r = await ensureRuntime(asset); if (!r?.url) throw new Error(`${asset.name} is offline — reconnect the file first`);
  const sw = asset.width || 1280, sh = asset.height || 720;
  const W = Math.max(16, Math.round(width / 2) * 2), H = Math.max(16, Math.round((W * sh) / sw / 2) * 2);
  let fmt = null, cfg = null;
  for (const [f, codec] of [['mp4', 'avc1.640028'], ['mp4', 'avc1.4d0028'], ['mp4', 'avc1.42e01f'], ['webm', 'vp8']]) {
    const c = { codec, width: W, height: H, bitrate: Math.round(W * H * fps * 0.22), framerate: fps, latencyMode: 'quality' };
    if (f === 'mp4') c.avc = { format: 'avc' };
    if ((await VideoEncoder.isConfigSupported(c).catch(() => ({}))).supported) { fmt = f; cfg = c; break; }
  }
  if (!cfg) throw new Error(`No video encoder for ${W}×${H} in this browser`);
  const M = await import(/* @vite-ignore */ MUXERS[fmt]);
  const target = new M.ArrayBufferTarget();
  const muxer = new M.Muxer({ target, video: fmt === 'mp4' ? { codec: 'avc', width: W, height: H, frameRate: fps } : { codec: 'V_VP8', width: W, height: H, frameRate: fps }, ...(fmt === 'mp4' ? { fastStart: 'in-memory' } : {}), firstTimestampBehavior: 'offset' });
  let err = null;
  const enc = new VideoEncoder({ output: (ch, meta) => muxer.addVideoChunk(ch, meta), error: (e) => (err = e) });
  enc.configure(cfg);
  const out = canvas(W, H), ox = out.getContext('2d');
  const total = Math.max(1, Math.round((t1 - t0) * fps)); const started = performance.now();
  try {
    for (let i = 0; i < total; i++) {
      if (signal?.aborted) throw new Error('Cancelled');
      if (err) throw err;
      const t = Math.min(t1 - 1e-3, t0 + i / fps);
      const src = await grabFrame(asset, t);
      const res = await process(src, t, i, { W, H });
      ox.globalCompositeOperation = 'copy'; ox.drawImage(res, 0, 0, W, H); ox.globalCompositeOperation = 'source-over';
      const vf = new VideoFrame(out, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
      enc.encode(vf, { keyFrame: i % Math.max(1, Math.round(fps * 2)) === 0 }); vf.close();
      while (enc.encodeQueueSize > 4) await sleep(2);
      const el = (performance.now() - started) / 1000, eta = (el / (i + 1)) * (total - i - 1);
      onProgress((i + 1) / total, `${name || asset.name}: frame ${i + 1}/${total} · ${eta > 90 ? Math.round(eta / 60) + ' min' : Math.ceil(eta) + ' s'} left`);
      if (i % 2 === 0) await sleep(0);
    }
    await enc.flush(); enc.close(); muxer.finalize();
  } catch (e) { try { if (enc.state !== 'closed') enc.close(); } catch {} throw e; }
  const file = new File([target.buffer], `${(name || asset.name).replace(/\.[^.]+$/, '')} (${kind}).${fmt}`, { type: fmt === 'mp4' ? 'video/mp4' : 'video/webm' });
  return importFile(file, { internal, meta: { srcOffset: t0, bakedFrom: asset.id, bakeKind: kind, bakeFps: fps } });
}

/** Exact frame of a video at source time t (WebCodecs), falling back to a seeked <video>. */
export async function grabFrame(asset, t) {
  const fr = await frameAt(asset, t).catch(() => null); if (fr) return fr;
  const v = videoFor(`bake:${asset.id}!x`, asset);
  if (v.readyState < 2) await new Promise((res) => { v.addEventListener('loadeddata', res, { once: true }); setTimeout(res, 4000); });
  await seekExact(v, t); return v;
}

/** Grey matte (white = keep) from a canvas whose alpha is the matte. */
export function alphaToGrey(src, W = src.width, H = src.height) {
  const g = canvas(W, H), x = g.getContext('2d');
  x.drawImage(src, 0, 0, W, H);
  x.globalCompositeOperation = 'source-in'; x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
  x.globalCompositeOperation = 'destination-over'; x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
  x.globalCompositeOperation = 'source-over';
  return g;
}
