// Motion-compensated frame interpolation for smooth slow motion ("Optical flow" frame blending).
// 1) Dense motion between two decoded frames: coarse-to-fine block matching on small grey copies
//    (2-level pyramid, sub-pixel refinement, median-filtered vectors). Runs in a few ms per pair.
// 2) The GPU warps frame A forward and frame B backward along the motion to the in-between time and
//    blends them (gl.js › gpuInterp). Falls back to a plain cross-fade when WebGL isn't available.
import { gpuInterp } from './gl.js';

const FW = 192; // analysis width (fine level)
const flowCache = new Map(); // key → { flow, fw, fh, range }

function grey(img, w, h) {
  const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data, g = new Float32Array(w * h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
  return g;
}
function half(g, w, h) {
  const W = w >> 1, H = h >> 1, o = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = 2 * y * w + 2 * x; o[y * W + x] = (g[i] + g[i + 1] + g[i + w] + g[i + w + 1]) / 4; }
  return o;
}
function sad(A, B, w, h, x, y, dx, dy, bs, best) {
  let s = 0;
  for (let j = 0; j < bs; j++) {
    const ya = y + j, yb = ya + dy; if (yb < 0 || yb >= h) { s += 255 * bs; if (s >= best) return s; continue; }
    const oa = ya * w, ob = yb * w;
    for (let i = 0; i < bs; i++) { const xa = x + i, xb = xa + dx; s += xb < 0 || xb >= w ? 255 : Math.abs(A[oa + xa] - B[ob + xb]); }
    if (s >= best) return s;
  }
  return s;
}
/** Block motion A→B. guess: optional coarser field (vectors in this level's px). */
function blockFlow(A, B, w, h, bs, R, guess, gw, gh) {
  const bw = Math.ceil(w / bs), bh = Math.ceil(h / bs), f = new Float32Array(bw * bh * 2);
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    const x = Math.min(bx * bs, w - bs), y = Math.min(by * bs, h - bs);
    let gx = 0, gy = 0;
    if (guess) { const ix = Math.min(gw - 1, (bx * gw / bw) | 0), iy = Math.min(gh - 1, (by * gh / bh) | 0); gx = Math.round(guess[(iy * gw + ix) * 2] * 2); gy = Math.round(guess[(iy * gw + ix) * 2 + 1] * 2); }
    let best = sad(A, B, w, h, x, y, gx, gy, bs, Infinity), bdx = gx, bdy = gy;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      if (!dx && !dy) continue;
      const s = sad(A, B, w, h, x, y, gx + dx, gy + dy, bs, best);
      if (s < best || (s === best && Math.abs(gx + dx) + Math.abs(gy + dy) < Math.abs(bdx) + Math.abs(bdy))) { best = s; bdx = gx + dx; bdy = gy + dy; }
    }
    // sub-pixel: parabola through neighbouring costs
    const c0 = best, cl = sad(A, B, w, h, x, y, bdx - 1, bdy, bs, Infinity), cr = sad(A, B, w, h, x, y, bdx + 1, bdy, bs, Infinity);
    const cu = sad(A, B, w, h, x, y, bdx, bdy - 1, bs, Infinity), cd = sad(A, B, w, h, x, y, bdx, bdy + 1, bs, Infinity);
    const sx = cl + cr - 2 * c0, sy = cu + cd - 2 * c0;
    f[(by * bw + bx) * 2] = bdx + (sx > 0 ? Math.max(-0.5, Math.min(0.5, (cl - cr) / (2 * sx))) : 0);
    f[(by * bw + bx) * 2 + 1] = bdy + (sy > 0 ? Math.max(-0.5, Math.min(0.5, (cu - cd) / (2 * sy))) : 0);
  }
  return { f, bw, bh };
}
function median3(f, bw, bh) {
  const o = new Float32Array(f.length), xs = [], ys = [];
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    xs.length = ys.length = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const xx = Math.min(bw - 1, Math.max(0, x + i)), yy = Math.min(bh - 1, Math.max(0, y + j)); xs.push(f[(yy * bw + xx) * 2]); ys.push(f[(yy * bw + xx) * 2 + 1]); }
    xs.sort((a, b) => a - b); ys.sort((a, b) => a - b); o[(y * bw + x) * 2] = xs[4]; o[(y * bw + x) * 2 + 1] = ys[4];
  }
  return o;
}

/** Motion field between two frames (normalised units: fraction of width/height per frame). */
export function computeFlow(imgA, imgB) {
  const w = FW, h = Math.max(16, Math.round((FW * (imgA.height || 9)) / (imgA.width || 16)) & ~1);
  const A = grey(imgA, w, h), B = grey(imgB, w, h);
  const A2 = half(A, w, h), B2 = half(B, w, h);
  const c = blockFlow(A2, B2, w >> 1, h >> 1, 6, 6, null);
  const cm = median3(c.f, c.bw, c.bh);
  const fine = blockFlow(A, B, w, h, 8, 2, cm, c.bw, c.bh);
  const f = median3(fine.f, fine.bw, fine.bh);
  for (let i = 0; i < f.length; i += 2) { f[i] /= w; f[i + 1] /= h; }
  return { flow: f, fw: fine.bw, fh: fine.bh };
}

/** In-between frame at `frac` (0 = A, 1 = B). key identifies the frame pair (flow is reused across fracs). */
export function interpolate(imgA, imgB, frac, key) {
  try {
    let F = flowCache.get(key);
    if (!F) { F = computeFlow(imgA, imgB); flowCache.set(key, F); if (flowCache.size > 8) flowCache.delete(flowCache.keys().next().value); }
    return gpuInterp(imgA, imgB, F.flow, F.fw, F.fh, frac);
  } catch (e) { console.warn('Optical flow failed', e); return null; }
}
