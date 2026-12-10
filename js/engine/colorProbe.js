// Finds out what colour a video really is: reads the colour tags of the file (HLG / PQ HDR) and looks at a frame
// to see whether it shows flat (log, or HDR the browser didn't convert). Sets asset.color and asset.colorFix:
// colorFix = the Color Space Transform source to add to new clips of that file, or null when it already looks right.
import { demuxerFor } from './longmedia.js';
import { ensureRuntime } from './media.js';
import { grabFrame } from './bake.js';
import { canvas } from '../core/util.js';
import { sourceFromCodes, flatness, CODE_NAMES, cstConfig, cstPixel } from './colorspace.js';

/** Flatness (0–1) of a frame at source time t; with a Color Space Transform (data, params), of the converted frame. */
export async function frameFlatness(asset, t, cst = null) {
  const fr = asset.kind === 'image' ? (await ensureRuntime(asset))?.img : await grabFrame(asset, t).catch(() => null);
  if (!fr) return null;
  const w = 160, iw = fr.displayWidth || fr.videoWidth || fr.naturalWidth || fr.width, ih = fr.displayHeight || fr.videoHeight || fr.naturalHeight || fr.height;
  if (!iw || !ih) return null;
  const c = canvas(w, Math.max(1, Math.round((ih * w) / iw))), x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(fr, 0, 0, c.width, c.height);
  const d = x.getImageData(0, 0, c.width, c.height).data;
  if (cst) { const k = cstConfig(cst.data, cst.params); for (let i = 0; i < d.length; i += 4) { const q = cstPixel(d[i] / 255, d[i + 1] / 255, d[i + 2] / 255, k); d[i] = q[0] * 255; d[i + 1] = q[1] * 255; d[i + 2] = q[2] * 255; } }
  return flatness(d);
}

/** Read the file's colour tags and decide whether new clips need a transform. Mutates and returns the asset. */
export async function probeAssetColor(asset) {
  if (asset.kind !== 'video') return asset;
  const r = await ensureRuntime(asset); if (!r?.blob) return asset;
  let codes = null;
  try { codes = (await demuxerFor(asset, r.blob))?.video?.color || null; } catch {}
  const source = sourceFromCodes(codes);
  asset.color = codes ? { ...codes, label: [CODE_NAMES.transfer[codes.transfer], CODE_NAMES.primaries[codes.primaries]].filter(Boolean).join(' · ') || 'tagged' } : { label: '' };
  asset.colorFix = null;
  if (source) { // HDR: only convert when the browser shows it flat (some browsers already tone-map HDR video)
    const f = await frameFlatness(asset, Math.min(1, (asset.duration || 2) / 2));
    asset.color.flat = f;
    if (f == null || f >= 0.45) asset.colorFix = source;
  }
  return asset;
}
