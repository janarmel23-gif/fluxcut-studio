// Pen (Bézier) masks. Each clip can carry a stack of shapes in normalised source coordinates
// (0–1 of the clip's own frame, so masks move with the clip's transform). Shapes combine top to
// bottom with add / subtract / intersect, and each has feather, expansion, opacity and invert.
// A shape can be animated with path keyframes, and a tracker can move it with the subject.
import { scratch, clamp, uid } from '../core/util.js';
import { srcTime } from '../core/model.js';

export const MASK_MODES = { add: 'Add', subtract: 'Subtract', intersect: 'Intersect' };
const K = 0.5523; // circle-from-Béziers handle length

export function newMask(pts = [], o = {}) {
  return { id: uid('msk'), name: o.name || 'Mask', mode: o.mode || 'add', pts, closed: o.closed ?? pts.length > 2, feather: o.feather ?? 6, expand: 0, opacity: 100, invert: false, enabled: true, keys: null, track: null };
}
export function ellipsePts(cx, cy, rx, ry) {
  return [
    { x: cx, y: cy - ry, ix: -rx * K, iy: 0, ox: rx * K, oy: 0 }, { x: cx + rx, y: cy, ix: 0, iy: -ry * K, ox: 0, oy: ry * K },
    { x: cx, y: cy + ry, ix: rx * K, iy: 0, ox: -rx * K, oy: 0 }, { x: cx - rx, y: cy, ix: 0, iy: ry * K, ox: 0, oy: -ry * K },
  ];
}
export function rectPts(x0, y0, x1, y1) { return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => ({ x, y, ix: 0, iy: 0, ox: 0, oy: 0 })); }

const lerp = (a, b, u) => a + (b - a) * u;
function lerpPts(A, B, u) {
  if (!B || A.length !== B.length) return A;
  return A.map((p, i) => { const q = B[i]; return { x: lerp(p.x, q.x, u), y: lerp(p.y, q.y, u), ix: lerp(p.ix || 0, q.ix || 0, u), iy: lerp(p.iy || 0, q.iy || 0, u), ox: lerp(p.ox || 0, q.ox || 0, u), oy: lerp(p.oy || 0, q.oy || 0, u) }; });
}
/** Path keyframes: [{ t (clip-local), pts }], smooth-stepped between keys. */
function keyed(keys, t) {
  if (t <= keys[0].t) return keys[0].pts;
  const last = keys[keys.length - 1]; if (t >= last.t) return last.pts;
  let i = 0; while (i < keys.length - 2 && keys[i + 1].t < t) i++;
  const a = keys[i], b = keys[i + 1], u = clamp((t - a.t) / Math.max(1e-6, b.t - a.t), 0, 1);
  return lerpPts(a.pts, b.pts, u * u * (3 - 2 * u));
}
/** Tracker offset at source time st (track.pts = [{t,x,y}] in source seconds, normalised centre). */
export function trackAt(track, st) {
  const P = track?.pts; if (!P?.length) return null;
  if (st <= P[0].t) return P[0]; if (st >= P[P.length - 1].t) return P[P.length - 1];
  let lo = 0, hi = P.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (P[m].t <= st) lo = m; else hi = m; }
  const a = P[lo], b = P[hi], u = (st - a.t) / Math.max(1e-6, b.t - a.t);
  return { x: lerp(a.x, b.x, u), y: lerp(a.y, b.y, u) };
}
/** The shape of mask m at clip-local time (keyframes first, then tracking). */
export function maskPoints(m, clip, local) {
  let pts = m.keys?.length ? keyed(m.keys, local) : m.pts;
  if (m.track?.pts?.length && clip) {
    const a = trackAt(m.track, m.track.t0 ?? m.track.pts[0].t), b = trackAt(m.track, srcTime(clip, local));
    if (a && b) { const dx = b.x - a.x, dy = b.y - a.y; if (dx || dy) pts = pts.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })); }
  }
  return pts;
}
export function maskBounds(pts) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return { x0, y0, x1, y1 };
}
/** Trace a Bézier path; map(x,y) → canvas px. */
export function tracePath(ctx, pts, closed, map) {
  if (!pts.length) return;
  ctx.beginPath(); const s = map(pts[0].x, pts[0].y); ctx.moveTo(s[0], s[1]);
  const n = pts.length, end = closed ? n : n - 1;
  for (let i = 1; i <= end; i++) {
    const a = pts[i - 1], b = pts[i % n];
    const c1 = map(a.x + (a.ox || 0), a.y + (a.oy || 0)), c2 = map(b.x + (b.ix || 0), b.y + (b.iy || 0)), e = map(b.x, b.y);
    ctx.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], e[0], e[1]);
  }
  if (closed) ctx.closePath();
}
export const hasMasks = (clip) => !!clip.masks?.some((m) => m.enabled !== false && m.closed && m.pts?.length > 2);

/** Cut canvas c (the clip's processed frame) down to its mask stack. pxScale = canvas px per source px. */
export function applyMasks(c, clip, local, map, pxScale = 1) {
  const list = clip.masks.filter((m) => m.enabled !== false && m.closed && m.pts?.length > 2);
  if (!list.length) return;
  const W = c.width, H = c.height;
  const acc = scratch('maskAcc', W, H), ax = acc._ctx;
  if (list[0].mode !== 'add') { ax.fillStyle = '#fff'; ax.fillRect(0, 0, W, H); }
  for (const m of list) {
    const one = scratch('maskOne', W, H), ox = one._ctx;
    const f = Math.max(0, m.feather || 0) * pxScale;
    if (f > 0.3) ox.filter = `blur(${(f / 2).toFixed(2)}px)`;
    tracePath(ox, maskPoints(m, clip, local), true, map);
    ox.fillStyle = '#fff'; ox.fill();
    const e = (m.expand || 0) * pxScale;
    if (Math.abs(e) > 0.3) { ox.lineWidth = Math.abs(e) * 2; ox.lineJoin = 'round'; ox.strokeStyle = '#fff'; if (e < 0) ox.globalCompositeOperation = 'destination-out'; ox.stroke(); ox.globalCompositeOperation = 'source-over'; }
    ox.filter = 'none';
    if (m.invert) { ox.globalCompositeOperation = 'xor'; ox.fillStyle = '#fff'; ox.fillRect(0, 0, W, H); ox.globalCompositeOperation = 'source-over'; }
    ax.globalAlpha = clamp((m.opacity ?? 100) / 100, 0, 1);
    ax.globalCompositeOperation = m.mode === 'subtract' ? 'destination-out' : m.mode === 'intersect' ? 'destination-in' : 'source-over';
    ax.drawImage(one, 0, 0);
    ax.globalAlpha = 1; ax.globalCompositeOperation = 'source-over';
  }
  const ctx = c._ctx || c.getContext('2d');
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'destination-in'; ctx.drawImage(acc, 0, 0); ctx.restore();
}
