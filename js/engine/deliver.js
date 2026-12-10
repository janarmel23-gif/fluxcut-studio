// ProRes / DNxHR delivery: the timeline is exported at visually lossless quality (H.264; lossless PNG frames for
// ProRes 4444 with transparency), then the on-device converter (FFmpeg / ffmpeg.wasm, downloaded once) re-encodes it to a MOV.
import { exportVideo, exportImageSequence, exportAudio } from './export.js';
import { DELIVERY, DELIVERY_MAX_MB, deliveryArgs, deliveryMB, runFFmpeg } from './convert.js';

/** opts: everything exportVideo takes (project, width, height, fps, t0, t1, includeAudio…) + kind, alpha. → File (MOV) */
export async function exportDelivery({ kind, alpha = false, onProgress = () => {}, signal, includeAudio = true, ...rest }) {
  const d = DELIVERY[kind]; if (!d) throw new Error(`Unknown delivery codec ${kind}`);
  const mb = deliveryMB(kind, rest.width, rest.height, rest.fps, (rest.t1 ?? 0) - (rest.t0 ?? 0), includeAudio);
  if (rest.t1 != null && mb > DELIVERY_MAX_MB) throw new Error(`${d.name} at this size and length is about ${Math.round(mb)} MB — over the ${DELIVERY_MAX_MB} MB the browser converter can hold. Export a shorter range, a lighter codec (DNxHR LB, ProRes 422) or a smaller size`);
  const useAlpha = !!(alpha && d.alpha);
  let input;
  if (useAlpha) { // ProRes 4444 with transparency: lossless PNG frames + a WAV
    const parts = [];
    await exportImageSequence({ project: rest.project, width: rest.width, height: rest.height, fps: rest.fps, t0: rest.t0, t1: rest.t1, transparent: true, type: 'image/png', signal,
      onFrame: (b) => { parts.push(b); }, onProgress: (v, m) => onProgress((v || 0) * 0.5, `Rendering · ${m}`) });
    input = [new File(parts, 'frames.png', { type: 'image/png' })];
    if (includeAudio) input.push(new File([await exportAudio({ project: rest.project, format: 'wav', bits: 16, channels: 2, t0: rest.t0, t1: rest.t1, signal })], 'audio.wav', { type: 'audio/wav' }));
  } else {
    const inter = await exportVideo({ ...rest, format: 'mp4', codec: undefined, quality: 'best', rateControl: 'quality', alpha: false, includeAudio, audioBitrate: 320000, writable: null, signal,
      onProgress: (v, m) => onProgress((v || 0) * 0.6, `Rendering · ${m}`) });
    input = new File([inter], 'intermediate.mp4', { type: inter.type });
  }
  if (signal?.aborted) throw new Error('Export cancelled');
  onProgress(0.6, `Making ${d.name}…`);
  return runFFmpeg(input, deliveryArgs(kind, { alpha: useAlpha, audio: includeAudio, frames: useAlpha ? rest.fps : 0 }), { name: 'export.mov', type: 'video/quicktime', signal,
    onProgress: (v, m) => onProgress(0.6 + 0.4 * (v ?? 0), v == null ? m : `Making ${d.name} · ${Math.round(v * 100)}%`) });
}
