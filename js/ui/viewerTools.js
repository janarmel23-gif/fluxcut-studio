// Tools drawn over the program monitor:
//  • Pen (P): draw / edit Bézier masks on the selected clip — click adds points, drag pulls handles,
//    click the first point to close, Alt+click deletes a point, click a segment to insert one
//  • Corner pin: drag the four corners of a Corner Pin effect straight in the viewer
//  • Motion paths: the selected clip's animated position as a dotted path; drag a keyframe dot to move it
//  • Point picker: one click returns a point on a clip (magic mask, qualifier eyedropper, tracking)
import { store } from '../core/store.js';
import { val, setVal } from '../core/keyframes.js';
import { clipEnd, isVisual } from '../core/model.js';
import { clipGeometry, clipMatrix, applyM, invertM } from '../engine/renderer.js';
import { maskPoints, newMask } from '../engine/masks.js';
import { toast } from './common.js';
import { draft, reviewStrokes } from './reviewPanel.js';

let api = null; // { toScreen, toProj, redraw, out }
export function initViewerTools(a) {
  api = a;
  document.addEventListener('keydown', (e) => {
    if (e.target.closest?.('input, textarea, select, [contenteditable]')) return;
    if (e.key === 'Escape' && (store.ui.viewerTool || store.ui.maskEdit)) {
      if (pick) { const p = pick; pick = null; p.resolve(null); }
      const me = store.ui.maskEdit, m = me && findMask(store.project, me);
      if (m && !m.closed && m.pts.length < 3) store.commit('Remove unfinished mask', (p) => { const c = p.clips[me.clipId]; c.masks = c.masks.filter((x) => x.id !== me.maskId); });
      store.setUI({ viewerTool: null, maskEdit: null }); e.stopPropagation();
    }
  }, true);
}
export const activeTool = () => store.ui.viewerTool || null;
export function setTool(tool, extra = {}) { store.setUI({ viewerTool: store.ui.viewerTool === tool && !extra.force ? null : tool, ...extra }); }

const envOf = (p) => ({ project: p, assets: p.assets, W: p.settings.width, H: p.settings.height, scale: 1, playing: false, beats: (p.markers || []).filter((m) => m.type === 'beat').map((m) => m.time) });
function liveClip(id) {
  const p = store.project, c = id ? p.clips[id] : store.primaryClip;
  if (!c || !isVisual(c) || c.type === 'adjustment') return null;
  const t = store.ui.time; if (t < c.start || t >= clipEnd(c)) return null;
  const tr = p.tracks.find((x) => x.id === c.trackId); return tr && !tr.hidden ? c : null;
}
/** Maps between a clip's normalised source frame (u, v ∈ 0–1), its Corner-Pin % space and project pixels. */
export function frameMap(c, t = store.ui.time, p = store.project) {
  const E = envOf(p), g = clipGeometry(c, t - c.start, E);
  const M = clipMatrix(c, t, E, g), Mi = invertM(M);
  const P0 = clipMatrix(c, t, E, { x: 0, y: 0, rot: 0, sx: 1, sy: 1, ax: 0, ay: 0 }); // parents only
  return {
    g, M, parent: P0, parentInv: invertM(P0),
    toProj: (u, v) => applyM(M, -g.w / 2 + u * g.w, -g.h / 2 + v * g.h),
    fromProj: (x, y) => { const [lx, ly] = applyM(Mi, x, y); return [(lx + g.w / 2) / g.w, (ly + g.h / 2) / g.h]; },
    pinToProj: (X, Y) => applyM(M, -g.cw / 2 + g.cx + (X / 100) * g.cw, -g.ch / 2 + g.cy + (Y / 100) * g.ch),
    projToPin: (x, y) => { const [lx, ly] = applyM(Mi, x, y); return [((lx + g.cw / 2 - g.cx) / g.cw) * 100, ((ly + g.ch / 2 - g.cy) / g.ch) * 100]; },
  };
}

// ── masks ────────────────────────────────────────────────────────────
const findMask = (p, me) => p.clips[me?.clipId]?.masks?.find((m) => m.id === me.maskId) || null;
function editing() { const me = store.ui.maskEdit; const c = me && store.project.clips[me.clipId]; const m = c && findMask(store.project, me); return m ? { c, m, me } : null; }
const fpsOf = () => store.project.settings.fps || 30;
/** Write edited base points (keyframed masks get a key at the playhead). */
function writePts(m, local, pts) {
  if (m.keys?.length) {
    const k = m.keys.find((x) => Math.abs(x.t - local) < 0.5 / fpsOf());
    if (k) k.pts = pts; else { m.keys.push({ t: local, pts }); m.keys.sort((a, b) => a.t - b.t); }
  } else m.pts = pts;
}
function maskState(c, m) {
  const local = store.ui.time - c.start;
  const shown = maskPoints(m, c, local), base = maskPoints({ ...m, track: null }, c, local);
  const off = shown.length && base.length ? [shown[0].x - base[0].x, shown[0].y - base[0].y] : [0, 0];
  return { local, shown, base: base.map((q) => ({ ix: 0, iy: 0, ox: 0, oy: 0, ...q })), off };
}

/** Start drawing a new pen mask on clip c (or the selected clip). */
export function startPen(clipId) {
  const c = liveClip(clipId);
  if (!c) { toast('Select a visual clip under the playhead, then use the pen'); return; }
  store.setUI({ viewerTool: 'pen', maskEdit: null, maskClip: c.id });
  toast('Pen: click to add points, drag to curve, click the first point to close (Esc to stop)', '', 5000);
}
export function editMask(clipId, maskId) { store.setUI({ viewerTool: 'pen', maskEdit: { clipId, maskId }, maskClip: clipId }); }

// ── point picker ─────────────────────────────────────────────────────
let pick = null;
/** One click in the viewer → { clipId, u, v, x, y, t, rgb:[r,g,b] } (or null on Esc). */
export function pickPoint({ clipId = null, hint = 'Click a point in the viewer (Esc to cancel)' } = {}) {
  if (pick) pick.resolve(null);
  toast(hint, '', 5000);
  return new Promise((resolve) => { pick = { clipId, resolve, prev: store.ui.viewerTool === 'pick' ? null : store.ui.viewerTool }; store.setUI({ viewerTool: 'pick' }); });
}

// ── drawing ──────────────────────────────────────────────────────────
const S = (pt) => api.toScreen(pt[0], pt[1]);
// review drawings: strokes in 0..1 of the frame
const normToScreen = ([u, v]) => { const s = store.project.settings; return api.toScreen((u - 0.5) * s.width, (v - 0.5) * s.height); };
function drawReview(x) {
  const strokes = reviewStrokes(store.ui.time); if (!strokes.length) return;
  const k = ((api.scale ? api.scale() : 1) * store.project.settings.height) / 540; // width is relative to the frame height
  x.save(); x.lineCap = 'round'; x.lineJoin = 'round';
  for (const st of strokes) {
    if (!st.pts.length) continue;
    x.strokeStyle = st.color; x.lineWidth = Math.max(1.5, st.width * k); x.beginPath();
    st.pts.forEach((q, i) => { const [sx, sy] = normToScreen(q); i ? x.lineTo(sx, sy) : x.moveTo(sx, sy); });
    if (st.pts.length === 1) { const [sx, sy] = normToScreen(st.pts[0]); x.lineTo(sx + 0.1, sy); }
    x.stroke();
  }
  x.restore();
}
function drawDown(sx, sy) {
  const s = store.project.settings, norm = (px, py) => { const [X, Y] = api.toProj(px, py); return [Math.round((X / s.width + 0.5) * 1e4) / 1e4, Math.round((Y / s.height + 0.5) * 1e4) / 1e4]; };
  const st = { color: draft.color, width: draft.width, pts: [norm(sx, sy)] }; draft.strokes.push(st); api.redraw();
  const R = api.stageRect();
  const mv = (ev) => { st.pts.push(norm(ev.clientX - R.left, ev.clientY - R.top)); api.redraw(); };
  const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); store.setUI({ reviewDraft: Date.now() }); };
  addEventListener('pointermove', mv); addEventListener('pointerup', up);
}
export function drawTools(x) {
  const tool = activeTool();
  drawReview(x);
  const c = liveClip(store.ui.maskEdit?.clipId || (tool === 'pen' ? store.ui.maskClip : null));
  if (c?.masks?.length || (tool === 'pen' && c)) drawMasks(x, c);
  const sel = liveClip();
  if (sel) { drawMotionPath(x, sel); if (tool === 'pin') drawPin(x, sel); }
  if (tool === 'draw') { x.save(); x.font = '12px Inter'; x.fillStyle = 'rgba(0,0,0,0.6)'; x.fillRect(8, 8, 300, 22); x.fillStyle = '#fff'; x.fillText('Draw on the frame for your comment · Esc to stop', 14, 23); x.restore(); }
  if (tool === 'pick' || tool === 'pen' || tool === 'pin') {
    const label = tool === 'pick' ? 'Click a point' : tool === 'pen' ? (editing() ? 'Pen: edit points · Esc to finish' : 'Pen: click to start a mask') : 'Corner pin: drag the corners';
    x.font = '600 11px Inter'; const w = x.measureText(label).width + 16;
    x.fillStyle = 'rgba(15,15,25,0.8)'; x.fillRect(10, 10, w, 22); x.fillStyle = '#fbbf24'; x.fillText(label, 18, 25);
  }
}
function drawMasks(x, c) {
  const fm = frameMap(c), ed = editing();
  for (const m of c.masks || []) {
    const isEd = ed && ed.m.id === m.id;
    const pts = maskPoints(m, c, store.ui.time - c.start); if (!pts.length) continue;
    x.save(); x.lineWidth = isEd ? 1.6 : 1; x.strokeStyle = m.enabled === false ? 'rgba(160,160,160,0.6)' : m.mode === 'subtract' ? '#f87171' : m.mode === 'intersect' ? '#60a5fa' : '#fbbf24';
    if (!isEd) x.setLineDash([5, 4]);
    x.beginPath(); const s0 = S(fm.toProj(pts[0].x, pts[0].y)); x.moveTo(...s0);
    const n = pts.length, end = m.closed ? n : n - 1;
    for (let i = 1; i <= end; i++) {
      const a = pts[i - 1], b = pts[i % n];
      x.bezierCurveTo(...S(fm.toProj(a.x + (a.ox || 0), a.y + (a.oy || 0))), ...S(fm.toProj(b.x + (b.ix || 0), b.y + (b.iy || 0))), ...S(fm.toProj(b.x, b.y)));
    }
    if (m.closed) x.closePath(); x.stroke(); x.restore();
    if (!isEd) continue;
    pts.forEach((q, i) => {
      const P = S(fm.toProj(q.x, q.y));
      for (const [hx, hy] of [[q.ix, q.iy], [q.ox, q.oy]]) {
        if (!hx && !hy) continue; const H = S(fm.toProj(q.x + hx, q.y + hy));
        x.strokeStyle = 'rgba(251,191,36,0.7)'; x.beginPath(); x.moveTo(...P); x.lineTo(...H); x.stroke();
        x.fillStyle = '#111'; x.beginPath(); x.arc(H[0], H[1], 3.5, 0, 7); x.fill(); x.stroke();
      }
      x.fillStyle = i === 0 && !m.closed ? '#fbbf24' : '#fff'; x.strokeStyle = '#b45309';
      const r = i === 0 && !m.closed ? 5 : 4; x.beginPath(); x.rect(P[0] - r, P[1] - r, r * 2, r * 2); x.fill(); x.stroke();
    });
  }
}
function pinOf(c) { return (c.effects || []).find((f) => f.type === 'cornerPin' && f.enabled); }
const PIN_KEYS = ['tl', 'tr', 'br', 'bl'];
function pinPts(c, fx) { const fm = frameMap(c), lt = store.ui.time - c.start; return { fm, pts: PIN_KEYS.map((k) => fm.pinToProj(val(fx.params[k + 'X'], lt), val(fx.params[k + 'Y'], lt))) }; }
function drawPin(x, c) {
  const fx = pinOf(c); if (!fx) return;
  const { pts } = pinPts(c, fx); const sp = pts.map(S);
  x.save(); x.strokeStyle = '#22d3ee'; x.lineWidth = 1.5; x.beginPath(); sp.forEach((q, i) => (i ? x.lineTo(...q) : x.moveTo(...q))); x.closePath(); x.stroke();
  sp.forEach((q, i) => { x.fillStyle = '#0e7490'; x.beginPath(); x.arc(q[0], q[1], 7, 0, 7); x.fill(); x.strokeStyle = '#fff'; x.stroke(); x.fillStyle = '#fff'; x.font = '700 9px Inter'; x.fillText(PIN_KEYS[i].toUpperCase(), q[0] - 6, q[1] + 3); });
  x.restore();
}
function posKeys(c) { const s = new Set(); for (const k of c.props.x.k || []) s.add(+k.t.toFixed(5)); for (const k of c.props.y.k || []) s.add(+k.t.toFixed(5)); return [...s].sort((a, b) => a - b); }
function pathPoint(c, lt) { const fm = frameMap(c, c.start + lt); return applyM(fm.parent, val(c.props.x, lt), val(c.props.y, lt)); }
function drawMotionPath(x, c) {
  if (store.ui.hidePaths || !(c.props.x.k?.length || c.props.y.k?.length)) return;
  const keys = posKeys(c); if (!keys.length) return;
  const n = Math.min(240, Math.max(24, Math.round(c.duration * 20)));
  x.save(); x.strokeStyle = 'rgba(139,124,246,0.9)'; x.lineWidth = 1.2; x.setLineDash([3, 3]); x.beginPath();
  for (let i = 0; i <= n; i++) { const q = S(pathPoint(c, (i / n) * c.duration)); i ? x.lineTo(...q) : x.moveTo(...q); }
  x.stroke(); x.setLineDash([]);
  for (let i = 0; i <= n; i += Math.max(1, Math.round(n / 40))) { const q = S(pathPoint(c, (i / n) * c.duration)); x.fillStyle = 'rgba(139,124,246,0.8)'; x.fillRect(q[0] - 1, q[1] - 1, 2, 2); }
  for (const t of keys) { const q = S(pathPoint(c, t)); x.fillStyle = Math.abs(t - (store.ui.time - c.start)) < 0.5 / fpsOf() ? '#fbbf24' : '#8b7cf6'; x.strokeStyle = '#fff'; x.beginPath(); x.arc(q[0], q[1], 5, 0, 7); x.fill(); x.stroke(); }
  x.restore();
}

// ── interaction ──────────────────────────────────────────────────────
const near = (a, b, r = 8) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= r;
/** Cursor for the hover position, or null to let the viewer decide. */
export function toolCursor(sx, sy) {
  const tool = activeTool();
  if (tool === 'pick' || tool === 'pen' || tool === 'draw') return 'crosshair';
  if (tool === 'pin') { const c = liveClip(), fx = c && pinOf(c); if (fx && pinPts(c, fx).pts.some((q) => near(S(q), [sx, sy], 9))) return 'move'; }
  const c = liveClip(); if (c && !store.ui.hidePaths && (c.props.x.k?.length || c.props.y.k?.length) && posKeys(c).some((t) => near(S(pathPoint(c, t)), [sx, sy], 7))) return 'pointer';
  return null;
}
/** Pointer down on the viewer. Returns true when a tool handled it. */
export function toolDown(e, sx, sy, stageRect) {
  const tool = activeTool();
  if (tool === 'pick') { pickDown(sx, sy); return true; }
  if (tool === 'draw') { drawDown(sx, sy); return true; }
  if (tool === 'pen') { penDown(e, sx, sy, stageRect); return true; }
  if (tool === 'pin' && pinDown(e, sx, sy, stageRect)) return true;
  if (pathDown(e, sx, sy, stageRect)) return true;
  return false;
}
function drag(stageRect, label, onMove) {
  store.beginGesture(label);
  const mv = (ev) => onMove(ev.clientX - stageRect.left, ev.clientY - stageRect.top, ev);
  const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); store.endGesture(); };
  addEventListener('pointermove', mv); addEventListener('pointerup', up);
}
function pickDown(sx, sy) {
  const P = api.toProj(sx, sy); const p = store.project;
  let c = pick?.clipId ? liveClip(pick.clipId) : null;
  if (!c) c = api.clipAt(sx, sy) || liveClip();
  let rgb = null;
  try { const out = api.out(); const r = out.getBoundingClientRect(), sr = api.stageRect(); const px = Math.round(((sx + sr.left - r.left) / r.width) * out.width), py = Math.round(((sy + sr.top - r.top) / r.height) * out.height); const d = out.getContext('2d').getImageData(Math.max(0, Math.min(out.width - 1, px)), Math.max(0, Math.min(out.height - 1, py)), 1, 1).data; rgb = [d[0], d[1], d[2]]; } catch {}
  const res = c ? (() => { const [u, v] = frameMap(c).fromProj(P[0], P[1]); return { clipId: c.id, u, v, x: P[0], y: P[1], t: store.ui.time, rgb }; })() : { clipId: null, u: null, v: null, x: P[0], y: P[1], t: store.ui.time, rgb };
  const pk = pick; pick = null; store.setUI({ viewerTool: pk?.prev || null });
  pk?.resolve(res);
  void p;
}
function penDown(e, sx, sy, R) {
  let ed = editing();
  const c = ed?.c || liveClip(store.ui.maskClip) || liveClip();
  if (!c) { toast('Select a visual clip under the playhead first'); return; }
  if (store.project.tracks.find((t) => t.id === c.trackId)?.locked) { toast('That track is locked'); return; }
  const fm = frameMap(c); const P = api.toProj(sx, sy); const [u, v] = fm.fromProj(P[0], P[1]);
  if (ed) {
    const { local, shown, base, off } = maskState(ed.c, ed.m);
    const SP = shown.map((q) => S(fm.toProj(q.x, q.y)));
    // handles
    for (let i = 0; i < shown.length; i++) for (const side of ['o', 'i']) {
      const q = shown[i]; const hx = q[side + 'x'] || 0, hy = q[side + 'y'] || 0; if (!hx && !hy) continue;
      if (near(S(fm.toProj(q.x + hx, q.y + hy)), [sx, sy], 6)) {
        drag(R, 'Edit mask handle', (mx, my, ev) => {
          const Q = api.toProj(mx, my); const [uu, vv] = fm.fromProj(Q[0], Q[1]); const dx = uu - q.x, dy = vv - q.y;
          store.commit('Edit mask handle', (p) => { const m = findMask(p, ed.me); const pts = structuredClone(base); pts[i][side + 'x'] = dx; pts[i][side + 'y'] = dy; if (!ev.altKey) { const o = side === 'o' ? 'i' : 'o'; pts[i][o + 'x'] = -dx; pts[i][o + 'y'] = -dy; } writePts(m, local, pts); });
        });
        return;
      }
    }
    // points
    const hit = SP.findIndex((q) => near(q, [sx, sy], 7));
    if (hit >= 0) {
      if (hit === 0 && !ed.m.closed && shown.length >= 3) { store.commit('Close mask', (p) => { findMask(p, ed.me).closed = true; }); toast('Mask closed — drag points or handles to refine, Esc to finish'); return; }
      if (e.altKey) { if (shown.length > 3 || !ed.m.closed) store.commit('Delete mask point', (p) => { const m = findMask(p, ed.me); const pts = structuredClone(base); pts.splice(hit, 1); writePts(m, local, pts); if (m.keys?.length) for (const k of m.keys) if (k.pts.length > pts.length) k.pts.splice(hit, 1); }); return; }
      const u0 = u, v0 = v, b0 = base[hit];
      drag(R, 'Move mask point', (mx, my) => {
        const Q = api.toProj(mx, my); const [uu, vv] = fm.fromProj(Q[0], Q[1]);
        store.commit('Move mask point', (p) => { const m = findMask(p, ed.me); const pts = structuredClone(base); pts[hit].x = b0.x + uu - u0; pts[hit].y = b0.y + vv - v0; writePts(m, local, pts); });
      });
      return;
    }
    // insert on a segment of a closed shape
    if (ed.m.closed) {
      const seg = nearestSegment(SP, [sx, sy]);
      if (seg && seg.d < 6) { store.commit('Add mask point', (p) => { const m = findMask(p, ed.me); const pts = structuredClone(base); pts.splice(seg.i + 1, 0, { x: u - off[0], y: v - off[1], ix: 0, iy: 0, ox: 0, oy: 0 }); writePts(m, local, pts); if (m.keys?.length) for (const k of m.keys) if (k.pts.length < pts.length) { const a = k.pts[seg.i], b = k.pts[(seg.i + 1) % k.pts.length]; k.pts.splice(seg.i + 1, 0, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, ix: 0, iy: 0, ox: 0, oy: 0 }); } }); return; }
      ed = null; // clicked away from a finished shape: start another one
    } else {
      const idx = base.length;
      store.commit('Add mask point', (p) => { const m = findMask(p, store.ui.maskEdit); const pts = structuredClone(base); pts.push({ x: u - off[0], y: v - off[1], ix: 0, iy: 0, ox: 0, oy: 0 }); writePts(m, local, pts); });
      dragHandle(R, fm, idx, u, v);
      return;
    }
  }
  // new mask
  const id = (() => { let mid; store.commit('Add mask', (p) => { const cl = p.clips[c.id]; cl.masks ||= []; const m = newMask([{ x: u, y: v, ix: 0, iy: 0, ox: 0, oy: 0 }], { name: `Mask ${cl.masks.length + 1}`, closed: false }); cl.masks.push(m); mid = m.id; }); return mid; })();
  store.setUI({ maskEdit: { clipId: c.id, maskId: id }, maskClip: c.id });
  dragHandle(R, fm, 0, u, v);
}
/** While the button is held after adding point i, dragging pulls symmetric handles out of it. */
function dragHandle(R, fm, i, u0, v0) {
  const me = store.ui.maskEdit; let moved = false;
  const mv = (ev) => {
    const Q = api.toProj(ev.clientX - R.left, ev.clientY - R.top); const [u, v] = fm.fromProj(Q[0], Q[1]);
    if (!moved && Math.hypot(u - u0, v - v0) < 0.004) return; moved = true;
    store.commit('Curve mask point', (p) => { const m = findMask(p, me); if (!m) return; const c = p.clips[me.clipId]; const { local, base } = maskState(c, m); const pts = structuredClone(base); if (!pts[i]) return; pts[i].ox = u - u0; pts[i].oy = v - v0; pts[i].ix = -(u - u0); pts[i].iy = -(v - v0); writePts(m, local, pts); });
  };
  store.beginGesture('Curve mask point');
  const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); store.endGesture(); };
  addEventListener('pointermove', mv); addEventListener('pointerup', up);
}
function nearestSegment(P, q) {
  let best = null;
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length], dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / L)); const d = Math.hypot(a[0] + dx * t - q[0], a[1] + dy * t - q[1]);
    if (!best || d < best.d) best = { i, d };
  }
  return best;
}
function pinDown(e, sx, sy, R) {
  const c = liveClip(), fx = c && pinOf(c); if (!fx) return false;
  const { fm, pts } = pinPts(c, fx); const i = pts.findIndex((q) => near(S(q), [sx, sy], 9)); if (i < 0) return false;
  const k = PIN_KEYS[i];
  drag(R, 'Move corner pin', (mx, my) => {
    const Q = api.toProj(mx, my); const [X, Y] = fm.projToPin(Q[0], Q[1]);
    store.commit('Move corner pin', (p) => { const cl = p.clips[c.id]; const f = cl.effects.find((x) => x.id === fx.id); const lt = store.ui.time - cl.start; setVal(f.params[k + 'X'], lt, Math.round(X * 10) / 10); setVal(f.params[k + 'Y'], lt, Math.round(Y * 10) / 10); });
  });
  return true;
}
function pathDown(e, sx, sy, R) {
  const c = liveClip(); if (!c || store.ui.hidePaths || !(c.props.x.k?.length || c.props.y.k?.length)) return false;
  const t = posKeys(c).find((kt) => near(S(pathPoint(c, kt)), [sx, sy], 7)); if (t == null) return false;
  store.setTime(c.start + t);
  const fm = frameMap(c, c.start + t);
  drag(R, 'Move position keyframe', (mx, my) => {
    const Q = api.toProj(mx, my); const [px, py] = applyM(fm.parentInv, Q[0], Q[1]);
    store.commit('Move position keyframe', (p) => {
      const cl = p.clips[c.id];
      for (const [prop, v] of [[cl.props.x, px], [cl.props.y, py]]) { const k = prop.k?.find((kk) => Math.abs(kk.t - t) < 1e-4); if (k) k.v = Math.round(v * 10) / 10; else if (!prop.k?.length) prop.v = Math.round(v * 10) / 10; }
    });
  });
  return true;
}
