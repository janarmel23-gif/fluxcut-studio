// Color curves math: monotone splines (no overshoot) for RGB curves, periodic splines for the
// Hue-vs curves, and the 256×8 lookup texture the GPU curves pass reads.
//   rows: 0 master · 1 red · 2 green · 3 blue · 4 hue→hue · 5 hue→sat · 6 hue→lum · 7 luma→sat
// RGB curves map input→output in 0..1. Hue-vs curves store 0.5 = "no change".

export const CURVE_ROWS = ['master', 'r', 'g', 'b', 'hueHue', 'hueSat', 'hueLum', 'lumSat'];
export const HUE_ROWS = new Set(['hueHue', 'hueSat', 'hueLum', 'lumSat']);
export const defaultCurves = () => ({ master: [[0, 0], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]], hueHue: [], hueSat: [], hueLum: [], lumSat: [] });

/** Fritsch–Carlson monotone cubic through points [[x,y],…] (sorted by x). Flat beyond the ends. */
export function monotone(pts) {
  const P = [...pts].sort((a, b) => a[0] - b[0]);
  const n = P.length;
  if (!n) return (x) => x;
  if (n === 1) return () => P[0][1];
  const xs = P.map((p) => p[0]), ys = P.map((p) => p[1]), d = [], m = new Array(n);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / Math.max(1e-9, xs[i + 1] - xs[i]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let lo = 0, hi = n - 2; while (lo < hi) { const k = (lo + hi + 1) >> 1; if (xs[k] <= x) lo = k; else hi = k - 1; }
    const i = lo, hh = xs[i + 1] - xs[i], t = (x - xs[i]) / hh, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * hh * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * hh * m[i + 1];
  };
}

/** Periodic curve over hue (x wraps at 1). Empty → constant 0.5 (no change). */
export function periodic(pts) {
  if (!pts.length) return () => 0.5;
  const P = [...pts].sort((a, b) => a[0] - b[0]);
  const ext = [...P.map(([x, y]) => [x - 1, y]), ...P, ...P.map(([x, y]) => [x + 1, y])];
  const f = monotone(ext);
  return (x) => f(((x % 1) + 1) % 1);
}

/** Linear (non-wrapping) curve that defaults to 0.5 (luma → sat). */
export function flatDefault(pts) { return pts.length ? monotone(pts) : () => 0.5; }

export function curveFn(row, pts) {
  if (row === 'hueHue' || row === 'hueSat' || row === 'hueLum') return periodic(pts || []);
  if (row === 'lumSat') return flatDefault(pts || []);
  return monotone(pts && pts.length ? pts : [[0, 0], [1, 1]]);
}

/** Is a curve set the identity (nothing to do)? */
export function isIdentity(c) {
  if (!c) return true;
  for (const r of ['master', 'r', 'g', 'b']) { const p = c[r]; if (p && !(p.length === 2 && p[0][0] === 0 && p[0][1] === 0 && p[1][0] === 1 && p[1][1] === 1) && p.length) return false; }
  return !['hueHue', 'hueSat', 'hueLum', 'lumSat'].some((r) => c[r]?.length);
}

/** 256 × 8 RGBA bytes (value in every channel) for the GPU pass. */
export function curveTable(c = defaultCurves()) {
  const out = new Uint8Array(256 * 8 * 4);
  CURVE_ROWS.forEach((row, ri) => {
    const f = curveFn(row, c[row]);
    for (let i = 0; i < 256; i++) {
      const v = Math.round(Math.max(0, Math.min(1, f(i / 255))) * 255), o = (ri * 256 + i) * 4;
      out[o] = out[o + 1] = out[o + 2] = v; out[o + 3] = 255;
    }
  });
  return out;
}
