// Drawing layers (v2.3, like Canva's Draw): freehand pen and highlighter strokes on the video, kept as points so
// they stay sharp at any size and can be revealed stroke by stroke ("draw-on"). A drawing is a shape clip with
// shape = { kind: 'drawing', w, h, strokes: [{ tool, color, width, pts: [[x, y], …] }], reveal: seconds (0 = off) }.

export const PEN_COLORS = ['#ff3ea5', '#ffd400', '#22d3ee', '#34d399', '#ffffff', '#111111', '#ef4444', '#8b7dff'];
export const TOOLS = { pen: 'Pen', marker: 'Marker', highlighter: 'Highlighter' };

const segLen = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
/** Length of one stroke (px). */
export const strokeLength = (s) => { let L = 0; for (let i = 1; i < s.pts.length; i++) L += segLen(s.pts[i - 1], s.pts[i]); return L; };
/** Total length of all strokes. */
export const drawingLength = (strokes) => strokes.reduce((a, s) => a + strokeLength(s), 0);

/** How much of the drawing shows at clip time `local` (0–1): everything when reveal is off. */
export const revealAt = (shape, local) => (shape.reveal > 0 ? Math.max(0, Math.min(1, local / shape.reveal)) : 1);

function style(x, s, k) {
  x.lineCap = s.tool === 'highlighter' ? 'butt' : 'round'; x.lineJoin = 'round';
  x.strokeStyle = s.color || '#ff3ea5'; x.lineWidth = Math.max(0.5, (s.width || 8) * k);
  x.globalAlpha = s.tool === 'highlighter' ? 0.38 : s.tool === 'marker' ? 0.9 : 1;
}
/** Smooth path through points (midpoint quadratic curves), up to `upto` px along it. */
function path(x, pts, k, upto = Infinity) {
  x.beginPath(); x.moveTo(pts[0][0] * k, pts[0][1] * k);
  if (pts.length === 1) { x.lineTo(pts[0][0] * k + 0.01, pts[0][1] * k); return; }
  let L = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], d = segLen(a, b);
    if (L + d > upto) { const f = (upto - L) / Math.max(1e-6, d); x.lineTo((a[0] + (b[0] - a[0]) * f) * k, (a[1] + (b[1] - a[1]) * f) * k); return; }
    L += d;
    if (i < pts.length - 1) { const m = [(b[0] + pts[i + 1][0]) / 2, (b[1] + pts[i + 1][1]) / 2]; x.quadraticCurveTo(b[0] * k, b[1] * k, m[0] * k, m[1] * k); }
    else x.lineTo(b[0] * k, b[1] * k);
  }
}
/** Draw strokes at scale k, showing `progress` (0–1) of the total length in drawing order. */
export function drawStrokes(x, strokes, k = 1, progress = 1) {
  const total = progress >= 1 ? Infinity : drawingLength(strokes) * progress; let used = 0;
  for (const s of strokes) {
    if (!s.pts?.length) continue;
    const L = strokeLength(s); if (used >= total) break;
    x.save(); style(x, s, k);
    if (s.tool === 'highlighter') x.globalCompositeOperation = 'source-over';
    path(x, s.pts, k, total - used); x.stroke(); x.restore();
    used += L;
  }
}

/** Strokes (indices) passing within r px of point p: what the eraser takes away. */
export function strokesNear(strokes, p, r) {
  const out = [];
  strokes.forEach((s, i) => { const rr = r + (s.width || 8) / 2; if (s.pts.some((q, j) => { if (Math.hypot(q[0] - p[0], q[1] - p[1]) <= rr) return true; const n = s.pts[j + 1]; if (!n) return false; const dx = n[0] - q[0], dy = n[1] - q[1], l2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((p[0] - q[0]) * dx + (p[1] - q[1]) * dy) / l2)); return Math.hypot(q[0] + dx * t - p[0], q[1] + dy * t - p[1]) <= rr; })) out.push(i); });
  return out;
}
/** Thin a freehand stroke: drop points closer than `min` px to the last kept one. */
export function thinPoints(pts, min = 1.5) {
  if (pts.length < 3) return pts.slice();
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) if (segLen(out[out.length - 1], pts[i]) >= min) out.push(pts[i]);
  out.push(pts[pts.length - 1]); return out;
}
