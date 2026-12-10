// Picture-quality check for one clip, and one-click Enhance.
// It looks at a real frame and works out three things:
//  • how much real detail it has (a 1080p file made from a 480p source only holds ~480p of detail),
//  • whether it shows compression blocks (8×8 grid seams),
//  • how much it is enlarged on the output.
// From those it sets the Enhance effect (clean-up strength, detail, and the spread of its filters).
import { canvas, clamp } from '../core/util.js';
import { store } from '../core/store.js';
import { newEffect, srcTime } from '../core/model.js';
import { P } from '../core/keyframes.js';
import { ensureRuntime } from './media.js';
import { grabFrame } from './bake.js';
import { clipGeometry } from './renderer.js';

const W0 = 1280; // analysis width (enough to judge; bigger files are judged on a downscaled copy)

function lumaOf(cv) {
  const d = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cv.width, cv.height).data, y = new Float32Array(cv.width * cv.height);
  for (let i = 0, k = 0; k < y.length; i += 4, k++) y[k] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  return y;
}
const draw = (src, w, h) => { const c = canvas(w, h), x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, w, h); return c; };

/**
 * Largest shrink factor the frame survives almost unchanged → the real detail is (width / factor).
 * Judged only on the most textured 32 px tiles (lettering, edges, foliage): smooth skies and gradients survive any
 * shrink, so averaging over them would call a sharp picture blurry. A frame with no texture at all counts as sharp.
 */
export function detailFactor(base) {
  const w = base.width, h = base.height, ref = lumaOf(base), T = 32, tiles = [];
  for (let ty = 0; ty + T <= h; ty += T) for (let tx = 0; tx + T <= w; tx += T) {
    let g = 0; for (let y = ty; y < ty + T; y++) for (let x = tx + 1; x < tx + T; x++) g += Math.abs(ref[y * w + x] - ref[y * w + x - 1]);
    tiles.push({ tx, ty, g: g / (T * (T - 1)) });
  }
  tiles.sort((a, b) => b.g - a.g);
  const sel = tiles.slice(0, Math.max(8, Math.round(tiles.length * 0.15))).filter((t) => t.g > 1.5);
  if (!sel.length) return 1;
  let best = 1;
  for (const f of [1.25, 1.5, 2, 2.5, 3, 4]) {
    const rec = lumaOf(draw(draw(base, Math.max(16, Math.round(w / f)), Math.max(9, Math.round(h / f))), w, h)); let se = 0, n = 0;
    for (const t of sel) for (let y = t.ty; y < t.ty + T; y++) for (let x = t.tx; x < t.tx + T; x++) { const e = rec[y * w + x] - ref[y * w + x]; se += e * e; n++; }
    if (10 * Math.log10(65025 / Math.max(se / n, 1e-6)) >= 33) best = f; else break;
  }
  return best;
}
/**
 * Compression-block score: luma steps on the 8-pixel grid vs. elsewhere (≈1 clean, ≥ 1.1 blocky). Needs some
 * texture and a real excess on the grid, so smooth gradients (tiny steps everywhere) don't read as blocky.
 */
export function blockiness(cv) {
  const y = lumaOf(cv), w = cv.width, h = cv.height; let on = 0, no = 0, off = 0, nf = 0;
  for (let r = 0; r < h; r++) for (let x = 1; x < w; x++) { const d = Math.abs(y[r * w + x] - y[r * w + x - 1]); if (x % 8 === 0) { on += d; no++; } else { off += d; nf++; } }
  for (let r = 1; r < h; r++) for (let x = 0; x < w; x++) { const d = Math.abs(y[r * w + x] - y[(r - 1) * w + x]); if (r % 8 === 0) { on += d; no++; } else { off += d; nf++; } }
  if (!no || !nf) return 1;
  on /= no; off /= nf;
  return off >= 0.6 && on - off >= 0.12 ? on / off : 1;
}
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

/** Analyse a video or image clip. Returns sizes, scores and the suggested Enhance settings. */
export async function analyzeClip(clipId, p = store.project) {
  const c = p.clips[clipId], a = c && p.assets[c.assetId];
  if (!a || (a.kind !== 'video' && a.kind !== 'image')) throw new Error('Pick a video or picture clip');
  // pictures: the image; videos: three frames (¼, ½, ¾ through the clip), median of each score
  const frames = [];
  if (a.kind === 'image') { const r = await ensureRuntime(a); if (r?.img) frames.push(r.img); }
  else for (const q of [0.25, 0.5, 0.75]) { const fr = await grabFrame(a, srcTime(c, Math.min(c.duration * q, Math.max(0, c.duration - 0.05)))).catch(() => null); if (fr) frames.push(fr); }
  if (!frames.length) throw new Error(`${a.name} is offline — relink it first`);
  const img = frames[0];
  const aw = img.displayWidth || img.videoWidth || img.naturalWidth || img.width || a.width, ah = img.displayHeight || img.videoHeight || img.naturalHeight || img.height || a.height;
  if (!aw || !ah) throw new Error('Could not read this clip’s picture');
  // native-size copy (capped) for the block test, analysis-size copy for the detail test
  const nw = Math.min(aw, 1920), bw = Math.min(aw, W0), bs = [], fs = [];
  for (const im of frames) {
    const nat = draw(im, nw, Math.round((ah * nw) / aw)); bs.push(blockiness(nat));
    fs.push(detailFactor(nw === bw ? nat : draw(im, bw, Math.round((ah * bw) / aw))));
  }
  const blocky = median(bs), f = median(fs);
  const effW = f > 1 ? Math.round(bw / f) : aw, effH = Math.round((ah * effW) / aw);
  const env = { project: p, assets: p.assets, W: p.settings.width, H: p.settings.height, scale: 1, playing: false, beats: [] };
  const g = clipGeometry(c, Math.min(c.duration / 2, 1), env);
  const outScale = Math.max(Math.abs(g.sx), Math.abs(g.sy)) * (g.w || aw) / aw; // output px per file px
  const srcScale = aw / effW, enl = srcScale * outScale;                         // output px per px of real detail
  const lowBits = a.kind === 'video' && a.size && a.duration > 0 && a.fps ? (a.size * 8) / (a.duration * effW * effH * a.fps) < 0.06 : false;
  const sharp = enl < 1.15 && blocky < 1.1 && !lowBits;
  const clean = sharp ? 15 : Math.round(clamp(25 + (blocky - 1) * 150 + (enl > 1.3 ? 20 : 0) + (enl > 2 ? 10 : 0) + (lowBits ? 10 : 0), 15, 85));
  const detail = sharp ? 25 : Math.round(clamp(35 + 12 * Math.log2(Math.max(1, enl)), 30, 70));
  let outW = Math.round(aw * outScale), outH = Math.round((ah * outW) / aw);
  if (Math.abs(outW - env.W) <= 3 && Math.abs(outH - env.H) <= 3) { outW = env.W; outH = env.H; } // fills the frame
  const bits = [];
  bits.push(effW < aw * 0.92 ? `about ${effW}×${effH} of real detail in a ${aw}×${ah} file` : `${aw}×${ah}`);
  if (outScale > 1.05) bits.push(`enlarged to ${outW}×${outH}`);
  if (blocky >= 1.1 || lowBits) bits.push('compression blocks');
  const summary = sharp ? `Already sharp (${aw}×${ah}) — added a light touch` : bits.join(', ');
  return { aw, ah, effW, effH, outW, outH, blocky: +blocky.toFixed(2), srcScale: +srcScale.toFixed(2), outScale: +outScale.toFixed(2), sharp, clean, detail, summary };
}

/** Add (or update) the Enhance effect on a clip with the analysed settings. Returns the analysis. */
export async function autoEnhance(clipId, r = null) {
  r ||= await analyzeClip(clipId);
  store.commit('Enhance quality', (p) => {
    const cl = p.clips[clipId]; if (!cl) return;
    let fx = cl.effects.find((e) => e.type === 'enhance');
    if (!fx) { fx = newEffect('enhance'); cl.effects.unshift(fx); } // first, so colour effects work on the cleaned picture
    fx.enabled = true; fx.params.clean = P(r.clean); fx.params.detail = P(r.detail);
    fx.data.srcScale = r.srcScale; fx.data.auto = r.summary;
  });
  return r;
}

/** Enhance every video/picture clip that needs it. Returns { done, skipped, failed }. */
export async function autoEnhanceAll({ onProgress = () => {} } = {}) {
  const p = store.project, ids = Object.values(p.clips).filter((c) => (c.type === 'video' || c.type === 'image') && p.assets[c.assetId]).map((c) => c.id);
  let done = 0, skipped = 0, failed = 0;
  for (let i = 0; i < ids.length; i++) {
    onProgress(i / ids.length, `Checking clip ${i + 1} of ${ids.length}…`);
    try { const r = await analyzeClip(ids[i]); if (r.sharp) { skipped++; continue; } await autoEnhance(ids[i], r); done++; } catch { failed++; }
  }
  onProgress(1, 'Done');
  return { done, skipped, failed, total: ids.length };
}
