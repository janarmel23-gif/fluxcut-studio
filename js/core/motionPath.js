// Create an Animation (v2.3, like Canva): drag a layer around the picture while the video plays and its path and
// speed are recorded. The raw pointer samples are thinned to a few keyframes that still follow the path and the
// timing (time-aware Ramer–Douglas–Peucker), then written as ordinary Position X / Y keyframes.
import { addKey } from './keyframes.js';

/** Where segment a→b says the layer is at time t (straight line, constant speed). */
const at = (a, b, t) => { const f = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0; return [a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f]; };

/**
 * Keep the fewest samples whose straight, constant-speed segments stay within tol px of every recorded point
 * at its own time, so both the shape of the path and changes of speed survive.
 * @param {{t:number,x:number,y:number}[]} s samples in time order @param {number} tol px
 */
export function simplifyPath(s, tol = 2) {
  if (s.length <= 2) return s.slice();
  const keep = new Uint8Array(s.length); keep[0] = keep[s.length - 1] = 1;
  const stack = [[0, s.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop(); let worst = -1, wi = -1;
    for (let k = i + 1; k < j; k++) { const [x, y] = at(s[i], s[j], s[k].t), d = Math.hypot(s[k].x - x, s[k].y - y); if (d > worst) { worst = d; wi = k; } }
    if (worst > tol) { keep[wi] = 1; stack.push([i, wi], [wi, j]); }
  }
  return s.filter((_, k) => keep[k]);
}

/** Lock a drag to its main direction (Shift: straight lines). */
export function straighten(dx, dy) { return Math.abs(dx) >= Math.abs(dy) ? [dx, 0] : [0, dy]; }

/**
 * Write a recorded path on a clip (inside a commit). Keys of Position X / Y inside the recorded time range are
 * replaced; keys before and after it stay. Times are timeline seconds.
 * @param {any} clip @param {{t:number,x:number,y:number}[]} samples @param {{x:any,y:any}} orig the props before recording
 */
export function applyMotion(clip, samples, orig, tol = 2) {
  const pts = simplifyPath(samples, tol); if (!pts.length) return 0;
  const l0 = pts[0].t - clip.start, l1 = pts[pts.length - 1].t - clip.start, eps = 1e-4;
  const r3 = (v) => Math.round(v * 1000) / 1000, r1 = (v) => Math.round(v * 10) / 10;
  for (const k of ['x', 'y']) {
    const o = orig[k]; const p = { v: o.v, k: (o.k || []).filter((q) => q.t < l0 - eps || q.t > l1 + eps).map((q) => ({ ...q })) };
    if (o.expr) p.expr = o.expr;
    for (const q of pts) addKey(p, r3(q.t - clip.start), r1(q[k]), 'linear');
    p.k.sort((a, b) => a.t - b.t);
    clip.props[k] = p;
  }
  return pts.length;
}

// ── editing a path on the picture (v2.5) ─────────────────────────────
const EPS = 1 / 240;
/** Times (clip-local s) that have a Position X or Y keyframe: the points of the path. */
export function pathKeyTimes(clip) {
  const ts = [...(clip.props.x?.k || []), ...(clip.props.y?.k || [])].map((k) => k.t).sort((a, b) => a - b);
  return ts.filter((t, i) => i === 0 || t - ts[i - 1] > EPS);
}
/** Move the path point at time t to (x, y): sets (or adds) the X and Y keys there. */
export function movePathKey(clip, t, x, y) {
  for (const [k, v] of [['x', x], ['y', y]]) {
    const pr = clip.props[k]; const key = pr.k.find((q) => Math.abs(q.t - t) <= EPS);
    if (key) key.v = v; else { addKey(pr, t, v, 'linear'); pr.k.sort((a, b) => a.t - b.t); }
  }
}
/** Remove the path point at time t (its X and Y keys); with one point left the layer stays where that point is. */
export function removePathKey(clip, t) {
  for (const k of ['x', 'y']) {
    const pr = clip.props[k], gone = pr.k.find((q) => Math.abs(q.t - t) <= EPS); if (!gone) continue;
    pr.k = pr.k.filter((q) => q !== gone);
    if (pr.k.length === 1) { pr.v = pr.k[0].v; pr.k = []; } // one key left: hold that value
    else if (!pr.k.length) pr.v = gone.v; // it was the only key: stay where it was
  }
}
/** Points along the path for drawing: [{t, x, y}] sampled n times over the clip. */
export function samplePath(clip, valFn, n = 80) {
  const out = []; for (let i = 0; i <= n; i++) { const t = (clip.duration * i) / n; out.push({ t, x: valFn(clip.props.x, t), y: valFn(clip.props.y, t) }); }
  return out;
}
