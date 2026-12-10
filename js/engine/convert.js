// Optional on-device converter for videos the browser can't play (ProRes, DNxHR, CineForm, MXF, AVI, MPEG-2, WMV…).
// Runs FFmpeg compiled to WebAssembly in a worker (convertWorker.js). FFmpeg (GPL-2.0-or-later, ffmpeg.wasm) is
// downloaded from jsDelivr only when the person asks for a conversion; the service worker then keeps it for offline use.
const CORE = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/umd/';
export const CONVERTER_MB = 31;

/** Camera RAW video: no browser and no FFmpeg build can decode these. */
export const RAW_VIDEO = /\.(r3d|braw|ari|arx|crm|nev|mcraw|cine)$/i;
/** Containers / codecs a browser usually can't play but FFmpeg can (MOV and MKV only when they fail to load). */
export const CONVERTIBLE = /\.(mov|mxf|avi|mts|m2ts|ts|mpg|mpeg|m2v|vob|wmv|asf|flv|dv|mkv|mp4|m4v|3gp|ogv|webm|y4m|gxf)$/i;
export const needsConverterExt = (name) => /\.(mxf|avi|mts|m2ts|ts|mpg|mpeg|m2v|vob|wmv|asf|flv|dv|y4m|gxf)$/i.test(name || '');

/** FFmpeg arguments: H.264 (≤ 1920 px wide unless fullRes) + AAC, fast-start MP4. {in} is replaced by the source path. */
export function convertArgs({ fullRes = false } = {}) {
  const scale = fullRes ? 'scale=trunc(iw/2)*2:trunc(ih/2)*2' : "scale='min(1920,iw)':-2:flags=bicubic";
  return ['-hide_banner', '-i', '{in}', '-map', '0:v:0', '-map', '0:a:0?', '-vf', `${scale},format=yuv420p`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', fullRes ? '16' : '18', '-g', '30', '-c:a', 'aac', '-b:a', '192k', '-ac', '2',
    '-movflags', '+faststart', '/out.mp4'];
}
export const convertedName = (name) => `${String(name).replace(/\.[^.]+$/, '')} (converted).mp4`;

/** Convert a File. Resolves to a new File (MP4). onProgress(0–1, text). Abort with signal. */
export function convertFile(file, { fullRes = false, onProgress = () => {}, signal } = {}) {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./convertWorker.js', import.meta.url));
    const stop = () => { w.terminate(); reject(new DOMException('Conversion cancelled', 'AbortError')); };
    if (signal) { if (signal.aborted) return stop(); signal.addEventListener('abort', stop, { once: true }); }
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'status') onProgress(null, m.text);
      else if (m.type === 'progress') onProgress(m.value, `Converting ${Math.round(m.value * 100)}%`);
      else if (m.type === 'done') { w.terminate(); signal?.removeEventListener('abort', stop); resolve(new File([m.data], convertedName(file.name), { type: 'video/mp4' })); }
      else if (m.type === 'error') { w.terminate(); signal?.removeEventListener('abort', stop); const err = new Error(friendly(m.message)); err.log = m.log; reject(err); }
    };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message || 'The converter could not start (offline? the first run needs the internet)')); };
    w.postMessage({ type: 'convert', coreURL: CORE + 'ffmpeg-core.js', wasmURL: CORE + 'ffmpeg-core.wasm', file, args: convertArgs({ fullRes }) });
  });
}
function friendly(msg) {
  if (/NetworkError|Failed to fetch|importScripts|load/i.test(msg)) return 'Could not download the converter. Connect to the internet once, then try again';
  if (/matches no streams|does not contain any stream/i.test(msg)) return 'This file has no video picture FluxCut can find. If it is only sound, rename it to .m4a or .wav and import it again';
  if (/memory|OOM|Cannot enlarge/i.test(msg)) return 'This file is too big to convert in the browser. Split it, or convert it with a desktop app (HandBrake, Shutter Encoder)';
  return msg;
}
