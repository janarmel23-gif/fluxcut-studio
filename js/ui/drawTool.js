// ✏ Draw (v2.3, like Canva's Draw tool): pen, marker and highlighter strokes straight on the picture, an eraser,
// colours and sizes, and "draw-on" (the strokes appear as if being drawn). Strokes go into a drawing layer at the
// playhead (a shape clip, see engine/drawing.js), each stroke one undo step. Esc or Done finishes.
import { h, clamp } from '../core/util.js';
import { store } from '../core/store.js';
import { newClip, clipEnd } from '../core/model.js';
import { overlayTrack } from '../core/ops.js';
import { clipMatrix, invertM, applyM } from '../engine/renderer.js';
import { PEN_COLORS, TOOLS, thinPoints, strokesNear, drawStrokes } from '../engine/drawing.js';
import { viewerAPI } from './viewer.js';
import { toast } from './common.js';

const st = { tool: 'pen', color: PEN_COLORS[0], width: 10, clipId: null, ui: null };
export const drawing = () => !!st.ui;

const envOf = (p) => ({ project: p, assets: p.assets, W: p.settings.width, H: p.settings.height, scale: 1, playing: false, beats: [] });
/** The drawing layer to draw into: the selected one, else a new one at the playhead (until the end of the clip under it). */
function target() {
  const p = store.project, sel = store.primaryClip;
  if (sel?.type === 'shape' && sel.shape?.kind === 'drawing' && store.ui.time >= sel.start && store.ui.time < clipEnd(sel)) return sel.id;
  const t = store.ui.time, under = Object.values(p.clips).filter((c) => c.start <= t && clipEnd(c) > t && (c.type === 'video' || c.type === 'image'));
  const dur = Math.max(1, under.length ? Math.max(...under.map(clipEnd)) - t : 5);
  let id = null;
  store.commit('Add drawing', (pp) => {
    const W = pp.settings.width, H = pp.settings.height, tr = overlayTrack(pp, t, dur, 'video');
    const c = newClip('shape', { trackId: tr.id, start: t, duration: dur, name: 'Drawing', shape: { kind: 'drawing', w: W, h: H, strokes: [], reveal: 0, v: 0, fill: 'none', stroke: '#000000', strokeWidth: 0 } });
    pp.clips[c.id] = c; id = c.id;
  });
  st.created = id;
  return id;
}
/** Project px → the drawing's own px (undoing its position / scale / rotation). */
function toShape(c, px, py) {
  const p = store.project, M = clipMatrix(c, store.ui.time, envOf(p)); const [lx, ly] = applyM(invertM(M), px, py);
  return [Math.round((lx + c.shape.w / 2) * 10) / 10, Math.round((ly + c.shape.h / 2) * 10) / 10];
}

/** Start drawing (toggle). */
export function openDraw() {
  if (st.ui) { closeDraw(); return; }
  const stage = viewerAPI.stage(); if (!stage) return;
  st.clipId = target(); store.select([st.clipId]);
  const live = h('canvas.draw-live'), capture = h('div.draw-capture', live);
  const sw = (c) => h('button.dp-sw' + (c === st.color ? '.on' : ''), { title: c, style: { background: c }, onclick: (e) => { st.color = c; pal.querySelectorAll('.dp-sw').forEach((b) => b.classList.toggle('on', b === e.currentTarget)); } });
  const toolBtn = (k, n, ic) => h('button.dp-tool' + (st.tool === k ? '.on' : ''), { title: n, 'data-k': k, onclick: () => { st.tool = k; pal.querySelectorAll('.dp-tool').forEach((b) => b.classList.toggle('on', b.dataset.k === k)); if (k === 'highlighter' && st.width < 20) setW(28); } }, ic);
  const wIn = h('input', { type: 'range', min: '2', max: '60', step: '1', 'aria-label': 'Size' }); wIn.value = String(st.width);
  const wOut = h('span', String(st.width)); const setW = (v) => { st.width = v; wIn.value = String(v); wOut.textContent = String(v); };
  wIn.addEventListener('input', () => setW(Number(wIn.value)));
  const cur = () => store.project.clips[st.clipId];
  const reveal = h('button.dp-tool', { title: 'Draw-on: the strokes appear one by one, as if being drawn (1.5 s)', onclick: () => {
    const c = cur(); if (!c) return; const on = !(c.shape.reveal > 0);
    store.commit(on ? 'Draw-on animation' : 'No draw-on', (p) => { const cl = p.clips[st.clipId]; cl.shape.reveal = on ? 1.5 : 0; cl.shape.v = (cl.shape.v || 0) + 1; });
    reveal.classList.toggle('on', on);
  } }, '✍');
  reveal.classList.toggle('on', (cur()?.shape.reveal || 0) > 0);
  const pal = h('div.draw-pal', { role: 'toolbar', 'aria-label': 'Draw' },
    toolBtn('pen', TOOLS.pen + ' (P)', '✒'), toolBtn('marker', TOOLS.marker, '🖍'), toolBtn('highlighter', TOOLS.highlighter, '▬'), toolBtn('eraser', 'Eraser: removes whole strokes', '⌫'),
    h('i.dp-sep'), ...PEN_COLORS.map(sw),
    h('input.dp-cust', { type: 'color', title: 'Any colour', value: st.color, oninput: (e) => { st.color = e.target.value; } }),
    h('i.dp-sep'), h('label.dp-w', 'Size', wIn, wOut), reveal,
    h('button.dp-tool', { title: 'Undo the last stroke (Ctrl+Z)', onclick: () => store.undo() }, '↶'),
    h('button.dp-done', { onclick: closeDraw }, 'Done'));
  for (const ev of ['pointerdown', 'wheel', 'dblclick']) pal.addEventListener(ev, (e) => e.stopPropagation());
  stage.append(capture, pal);
  st.ui = { capture, pal, live };
  const fit = () => { const r = stage.getBoundingClientRect(); live.width = r.width * devicePixelRatio; live.height = r.height * devicePixelRatio; live.style.width = r.width + 'px'; live.style.height = r.height + 'px'; };
  fit(); st.ui.ro = new ResizeObserver(fit); st.ui.ro.observe(stage);
  capture.addEventListener('pointerdown', down);
  st.ui.key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeDraw(); } };
  addEventListener('keydown', st.ui.key, true);
  toast('✏ Draw on the picture. Esc or Done when finished', '', 2500);
}

function down(e) {
  if (e.button !== 0) return; e.preventDefault(); e.stopPropagation();
  const c = store.project.clips[st.clipId]; if (!c) { closeDraw(); return; }
  const capture = st.ui.capture; try { capture.setPointerCapture?.(e.pointerId); } catch {} // keeps the stroke going if the pointer leaves the picture
  if (st.tool === 'eraser') {
    store.beginGesture('Erase strokes');
    const erase = (ev) => { const cl = store.project.clips[st.clipId]; const [px, py] = viewerAPI.fromClient(ev.clientX, ev.clientY), q = toShape(cl, px, py), hit = strokesNear(cl.shape.strokes, q, 12 / Math.max(0.05, viewerAPI.scale()));
      if (hit.length) store.commit('Erase strokes', (p) => { const s = p.clips[st.clipId].shape; s.strokes = s.strokes.filter((_, i) => !hit.includes(i)); s.v = (s.v || 0) + 1; }); };
    erase(e);
    const up = () => { capture.removeEventListener('pointermove', erase); removeEventListener('pointerup', up); store.endGesture(); };
    capture.addEventListener('pointermove', erase); addEventListener('pointerup', up); return;
  }
  const pts = [], screen = [], x = st.ui.live.getContext('2d'), dpr = devicePixelRatio, k = viewerAPI.scale();
  const r = viewerAPI.stage().getBoundingClientRect();
  const add = (ev) => {
    const [px, py] = viewerAPI.fromClient(ev.clientX, ev.clientY); pts.push(toShape(store.project.clips[st.clipId], px, py)); screen.push([ev.clientX - r.left, ev.clientY - r.top]);
    x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, x.canvas.width, x.canvas.height);
    drawStrokes(x, [{ tool: st.tool, color: st.color, width: st.width * k, pts: screen }], 1, 1);
  };
  add(e);
  const mv = (ev) => { const list = ev.getCoalescedEvents?.(); for (const ce of list?.length ? list : [ev]) add(ce); }; // every pointer sample, for smooth fast strokes
  const up = () => {
    capture.removeEventListener('pointermove', mv); removeEventListener('pointerup', up);
    x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, x.canvas.width, x.canvas.height);
    const stroke = { tool: st.tool, color: st.color, width: st.width, pts: thinPoints(pts, 1.2) };
    store.commit('Draw stroke', (p) => { const s = p.clips[st.clipId]?.shape; if (!s) return; s.strokes = [...(s.strokes || []), stroke]; s.v = (s.v || 0) + 1; });
  };
  capture.addEventListener('pointermove', mv); addEventListener('pointerup', up);
}

/** Leave drawing; an empty new drawing layer is removed again. */
export function closeDraw() {
  if (!st.ui) return;
  const { capture, pal, ro, key } = st.ui; capture.remove(); pal.remove(); ro?.disconnect(); removeEventListener('keydown', key, true);
  st.ui = null;
  const c = store.project.clips[st.clipId];
  if (c && !c.shape.strokes?.length && st.created === st.clipId) { if (store.undoStack.at(-1)?.label === 'Add drawing') store.undo(); else store.commit('Remove empty drawing', (p) => { delete p.clips[st.clipId]; }); }
  st.created = null; viewerAPI.redraw();
}
export const clampW = (v) => clamp(v, 2, 60);
