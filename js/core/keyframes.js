// @ts-check
// Animatable properties: { v: number, k: [{ t, v, ease, bz:[x1,y1,x2,y2] }] }
// t is clip-local seconds. Segment easing is defined by the LEFT keyframe.

export const EASES = {
  linear: [0, 0, 1, 1],
  easeIn: [0.42, 0, 1, 1],
  easeOut: [0, 0, 0.58, 1],
  easeInOut: [0.42, 0, 0.58, 1],
  backOut: [0.34, 1.56, 0.64, 1],
  hold: null,
};

/** @typedef {import('../../types/fluxcut').AnimProp} AnimProp */
/** @type {(v: number) => AnimProp} */
export const P = (v) => ({ v, k: [] });

/** Solve cubic-bezier timing function (CSS semantics) for progress u in [0,1]. */
export function cubicBezier(x1, y1, x2, y2, u) {
  if (u <= 0) return 0; if (u >= 1) return 1;
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (s) => ((ax * s + bx) * s + cx) * s;
  const dx = (s) => (3 * ax * s + 2 * bx) * s + cx;
  let s = u;
  for (let i = 0; i < 8; i++) { const e = sx(s) - u; const d = dx(s); if (Math.abs(e) < 1e-5) break; if (Math.abs(d) < 1e-6) break; s -= e / d; }
  if (s < 0 || s > 1 || Math.abs(sx(s) - u) > 1e-3) { // bisection fallback
    let a = 0, b = 1; s = u;
    for (let i = 0; i < 30; i++) { const x = sx(s); if (Math.abs(x - u) < 1e-5) break; if (x < u) a = s; else b = s; s = (a + b) / 2; }
  }
  return ((ay * s + by) * s + cy) * s;
}

export function keyBz(key) {
  if (key.ease === 'bezier' && key.bz) return key.bz;
  return EASES[key.ease] || EASES.linear;
}

/** @type {((prop: any, t: number, base: number) => number) | null} */
let exprHook = null;
/** Expressions (core/expr.js) are evaluated through this hook, installed by engine/exprEnv.js. */
export const setExprHook = (fn) => { exprHook = fn; };
/** Evaluate a property (number, or animatable object) at local time t, expression included. */
/** @param {AnimProp} prop @param {number} t @returns {number} */
export function val(prop, t) {
  if (prop == null) return 0;
  if (typeof prop !== 'object') return prop;
  if (prop.expr && exprHook) return exprHook(prop, t, baseVal(prop, t));
  return baseVal(prop, t);
}
/** The keyframed value only (no expression). @param {AnimProp} prop @param {number} t @returns {number} */
export function baseVal(prop, t) {
  if (prop == null) return 0;
  if (typeof prop !== 'object') return prop;
  const k = prop.k;
  if (!k || k.length === 0) return prop.v;
  if (t <= k[0].t) return k[0].v;
  const last = k[k.length - 1];
  if (t >= last.t) return last.v;
  let i = 0; while (i < k.length - 1 && k[i + 1].t < t) i++;
  const a = k[i], b = k[i + 1];
  if (a.ease === 'hold') return a.v;
  const span = b.t - a.t; if (span <= 0) return b.v;
  const u = (t - a.t) / span;
  const bz = keyBz(a);
  return a.v + (b.v - a.v) * cubicBezier(bz[0], bz[1], bz[2], bz[3], u);
}

export const isAnimated = (prop) => !!(prop && typeof prop === 'object' && prop.k && prop.k.length);

/** Set a value at time t: writes a keyframe if animated, else sets the static value. */
export function setVal(prop, t, v, eps = 1 / 120) {
  if (!isAnimated(prop)) { prop.v = v; return; }
  const ex = prop.k.find((kk) => Math.abs(kk.t - t) < eps);
  if (ex) ex.v = v; else addKey(prop, t, v);
}

export function addKey(prop, t, v = val(prop, t), ease = 'linear') {
  prop.k ||= [];
  const ex = prop.k.find((kk) => Math.abs(kk.t - t) < 1 / 240);
  if (ex) { ex.v = v; return ex; }
  const key = { t, v, ease };
  prop.k.push(key); prop.k.sort((a, b) => a.t - b.t);
  return key;
}
export function removeKeyAt(prop, t, eps = 1 / 120) {
  if (!prop.k) return false;
  const i = prop.k.findIndex((kk) => Math.abs(kk.t - t) < eps);
  if (i < 0) return false;
  if (prop.k.length === 1) prop.v = prop.k[0].v;
  prop.k.splice(i, 1); return true;
}
export function toggleAnimation(prop, t) {
  if (isAnimated(prop)) { prop.v = val(prop, t); prop.k = []; }
  else { prop.k = [{ t, v: prop.v, ease: 'linear' }]; }
}
export function keyAt(prop, t, eps = 1 / 120) { return prop?.k?.find((kk) => Math.abs(kk.t - t) < eps) || null; }
export function nextKeyTime(prop, t) { return prop?.k?.find((kk) => kk.t > t + 1e-4)?.t ?? null; }
export function prevKeyTime(prop, t) { const ks = prop?.k?.filter((kk) => kk.t < t - 1e-4); return ks?.length ? ks[ks.length - 1].t : null; }
export function shiftKeys(prop, dt) { if (prop?.k) prop.k.forEach((kk) => (kk.t += dt)); }
