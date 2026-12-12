// Real 3D layers: a clip can turn around its X and Y axes and move in depth (Z), seen through a
// perspective camera. Props rotX / rotY / z are keyframeable like any other (they are created on first
// use, so older projects load unchanged). The Canvas renderer draws a 3D clip as a finely divided mesh
// (each cell an affine-mapped triangle pair), which gives true perspective without WebGL; the WebGPU
// path hands 3D clips to the Canvas renderer, so both look the same.
import { deg2rad } from './util.js';

export const KEYS_3D = ['rotX', 'rotY', 'z'];
/** One-click poses: [name, tilt X°, turn Y°, depth]. */
export const PRESETS_3D = [['Flat', 0, 0, 0], ['Tilt back', 35, 0, 0], ['Turn left', 0, 35, 0], ['Turn right', 0, -35, 0], ['Floor', 62, 0, 200], ['Wall left', 0, 60, 150], ['Wall right', 0, -60, 150], ['Far away', 0, 0, 1600]];
/** Clip animations (In / Out / Combo) that move in 3D. */
export const ANIM_3D = new Set(['flipX', 'flipY', 'turn3d', 'swingDoor', 'tumble', 'cubeTurn', 'foldIn', 'spin3d', 'zoom3d', 'tilt3d', 'carousel3d',
  'flipLoop', 'swing3d', 'float3d', 'orbit3d', 'spinY3d', 'rock3d']);

const live = (p) => !!p && (Math.abs(p.v || 0) > 1e-6 || p.k?.length > 0 || !!p.expr);
/** True when the clip has any 3D rotation / depth, or a 3D animation. */
export function has3D(clip) {
  const P = clip.props;
  if (P && (live(P.rotX) || live(P.rotY) || live(P.z))) return true;
  for (const f of clip.effects || []) if (f.enabled && (f.type === 'animIn' || f.type === 'animOut' || f.type === 'combo') && ANIM_3D.has(f.data?.style)) return true;
  return false;
}
/** Camera distance in project px (about a 50 mm lens, like a standard 3D camera). */
export const cameraDistance = (W, H, persp = 100) => 1.4 * Math.max(W, H) * (100 / Math.max(10, persp));

/**
 * Point mapper for a 3D clip: clip-local px (the same space drawImage uses) → project px around the frame centre.
 * g: clipGeometry (x, y, z, rot, rx, ry, sx, sy, ax, ay). Order: scale → spin (Z) → tilt (X) → turn (Y) → move → perspective.
 * Without rotation and depth the result equals the 2D transform exactly.
 */
export function mapper3D(g, W, H, persp) {
  const D = cameraDistance(W, H, persp);
  const rz = deg2rad(g.rot || 0), rx = deg2rad(g.rx || 0), ry = deg2rad(g.ry || 0);
  const cz = Math.cos(rz), sz = Math.sin(rz), cx = Math.cos(rx), sx = Math.sin(rx), cy = Math.cos(ry), sy = Math.sin(ry);
  return (u, v) => {
    const X = (u - g.ax) * g.sx, Y = (v - g.ay) * g.sy;
    const x1 = X * cz - Y * sz, y1 = X * sz + Y * cz;          // spin in the picture plane (like ctx.rotate)
    const y2 = y1 * cx, z2 = -y1 * sx;                         // tilt around the horizontal axis (+ = top edge away)
    const x3 = x1 * cy - z2 * sy, z3 = x1 * sy + z2 * cy;      // turn around the vertical axis (+ = right edge away), as in CSS
    const k = D / Math.max(D * 0.04, D + z3 + (g.z || 0));     // + z = further from the camera
    return [(x3 + g.x) * k, (y2 + g.y) * k, k];
  };
}

/** Affine [a,b,c,d,e,f] taking source triangle (s,t) onto destination triangle (x,y). */
export function triAffine(s0, t0, s1, t1, s2, t2, x0, y0, x1, y1, x2, y2) {
  const den = (s1 - s0) * (t2 - t0) - (s2 - s0) * (t1 - t0);
  if (Math.abs(den) < 1e-9) return null;
  const a = ((x1 - x0) * (t2 - t0) - (x2 - x0) * (t1 - t0)) / den;
  const c = ((x2 - x0) * (s1 - s0) - (x1 - x0) * (s2 - s0)) / den;
  const b = ((y1 - y0) * (t2 - t0) - (y2 - y0) * (t1 - t0)) / den;
  const d = ((y2 - y0) * (s1 - s0) - (y1 - y0) * (s2 - s0)) / den;
  return [a, b, c, d, x0 - a * s0 - c * t0, y0 - b * s0 - d * t0];
}

/**
 * Draw img's rect (ix, iy, iW, iH) onto ctx through a point mapper, as an n×n mesh of triangles.
 * ctx must already carry the frame placement (scale, centre, parents). map(u, v) → [x, y] in that space.
 * (u, v) spans the destination rect (dx, dy, dw, dh) in clip-local px.
 */
export function drawMesh(ctx, img, ix, iy, iW, iH, dx, dy, dw, dh, map, n = 10, seam = 0.9) {
  const P = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) P.push(map(dx + (dw * i) / n, dy + (dh * j) / n));
  const at = (i, j) => P[j * (n + 1) + i];
  const sAt = (i) => ix + (iW * i) / n, tAt = (j) => iy + (iH * j) / n;
  const base = ctx.getTransform();
  // seams: grow each triangle a little (in screen px) so neighbours overlap instead of leaving hairlines
  const px = seam / Math.max(1e-6, Math.sqrt(Math.abs(base.a * base.d - base.b * base.c)));
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const s0 = sAt(i), s1 = sAt(i + 1), t0 = tAt(j), t1 = tAt(j + 1);
    const A = at(i, j), B = at(i + 1, j), C = at(i + 1, j + 1), D = at(i, j + 1);
    for (const [p0, p1, p2, q] of [[A, B, D, [s0, t0, s1, t0, s0, t1]], [B, C, D, [s1, t0, s1, t1, s0, t1]]]) {
      const m = triAffine(q[0], q[1], q[2], q[3], q[4], q[5], p0[0], p0[1], p1[0], p1[1], p2[0], p2[1]); if (!m) continue;
      // scale about the incentre so every edge moves out by the same px (thin cells included)
      const a = Math.hypot(p1[0] - p2[0], p1[1] - p2[1]), b = Math.hypot(p0[0] - p2[0], p0[1] - p2[1]), c = Math.hypot(p0[0] - p1[0], p0[1] - p1[1]), per = a + b + c;
      const area = Math.abs((p1[0] - p0[0]) * (p2[1] - p0[1]) - (p2[0] - p0[0]) * (p1[1] - p0[1])) / 2;
      if (per < 1e-9 || area < 1e-9) continue;
      const Ix = (a * p0[0] + b * p1[0] + c * p2[0]) / per, Iy = (a * p0[1] + b * p1[1] + c * p2[1]) / per, r = (2 * area) / per;
      const f = Math.min(4, 1 + px / r);
      const grow = (p) => [Ix + (p[0] - Ix) * f, Iy + (p[1] - Iy) * f];
      const g0 = grow(p0), g1 = grow(p1), g2 = grow(p2);
      ctx.save();
      ctx.beginPath(); ctx.moveTo(g0[0], g0[1]); ctx.lineTo(g1[0], g1[1]); ctx.lineTo(g2[0], g2[1]); ctx.closePath(); ctx.clip();
      ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
      // only this cell of the source (plus a small margin for the grown edges) is read
      const mx = Math.min(3, iW / n), my = Math.min(3, iH / n);
      const ax = Math.max(ix, s0 - mx), ay = Math.max(iy, t0 - my), bx = Math.min(ix + iW, s1 + mx), by = Math.min(iy + iH, t1 + my);
      if (bx > ax && by > ay) ctx.drawImage(img, ax, ay, bx - ax, by - ay, ax, ay, bx - ax, by - ay);
      ctx.restore();
    }
  }
}
