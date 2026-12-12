// Pro sections for the Inspector: pen masks (add / subtract / intersect, path keyframes, tracking),
// RGB + Hue-vs curves, colour qualifier with eyedropper, corner pin with 4-corner tracking, track matte,
// AI depth effects, AI cutout / magic mask, AI upscaling, motion blur and parenting / null objects.
import { h, clamp } from '../core/util.js';
import { store } from '../core/store.js';
import { setVal } from '../core/keyframes.js';
import { newEffect, isVisual } from '../core/model.js';
import { EFFECT_DEFS } from '../core/defs.js';
import { section, field, selectEl, colorInput, checkbox, rangeInput, toast, promptDlg } from './common.js';
import { MASK_MODES, newMask, ellipsePts, rectPts, maskPoints } from '../engine/masks.js';
import { CURVE_ROWS, HUE_ROWS, defaultCurves, curveFn } from '../engine/curves.js';
import { startPen, editMask, pickPoint } from './viewerTools.js';
import { runTask } from './aiDialogs.js';
import { CST_SOURCES, CST_TONEMAPS } from '../engine/colorspace.js';
import { srcTime } from '../core/model.js';

const vfx = () => import('../ai/vfx.js');
const pro = () => import('./proPanels.js');
export const MASK_COLORS = ['#f59e0b', '#22d3ee', '#a855f7', '#22c55e', '#ef4444', '#3b82f6'];
const liveClip = (id) => store.project.clips[id];
const localOf = (cl) => clamp(store.ui.time - cl.start, 0, cl.duration);

/** Part of the inspector signature: rebuild when these change. */
export function proSignature(c) {
  const me = store.ui.maskEdit?.clipId === c.id ? store.ui.maskEdit.maskId : '';
  return [(c.masks || []).map((m) => m.id + m.mode + (m.enabled !== false) + m.name + !!m.track + !!m.keys?.length).join(), me, c.motionBlur?.on ? 'mb' : '', c.parentId || '',
    Object.values(store.project.clips).filter((o) => o.parentId === c.id).length, c.effects.map((f) => (f.data?.track || '') + (f.data?.depthAssetId || '') + (f.data?.showMatte ? 'M' : '')).join(), store.ui.viewerTool === 'pin' ? 'pin' : ''].join('/');
}

// ── masks ────────────────────────────────────────────────────────────
export function masksPanel(c, R) {
  const masks = c.masks || [];
  const editing = store.ui.maskEdit?.clipId === c.id ? store.ui.maskEdit.maskId : null;
  const um = (label, maskId, fn) => store.commit(label, (p) => { const cl = p.clips[c.id], m = cl?.masks?.find((x) => x.id === maskId); if (m) fn(m, cl); });
  const add = (kind) => {
    let id;
    store.commit(`Add ${kind} mask`, (p) => {
      const cl = p.clips[c.id]; cl.masks ||= [];
      const pts = kind === 'ellipse' ? ellipsePts(0.5, 0.5, 0.28, 0.32) : rectPts(0.2, 0.2, 0.8, 0.8);
      const m = newMask(pts, { name: `${kind === 'ellipse' ? 'Ellipse' : 'Rectangle'} ${cl.masks.length + 1}` }); id = m.id; cl.masks.push(m);
    });
    editMask(c.id, id);
  };
  const list = h('div');
  masks.forEach((m, i) => {
    const on = editing === m.id;
    list.appendChild(h('div.mask-row' + (on ? '.on' : ''),
      h('span.mask-sw', { style: { background: MASK_COLORS[i % MASK_COLORS.length] } }),
      h('input', { type: 'checkbox', checked: m.enabled !== false, title: 'Enable this shape', onchange: (e) => um('Toggle mask', m.id, (mm) => (mm.enabled = e.target.checked)) }),
      h('span.nm', { title: on ? 'Stop editing' : 'Edit the points in the viewer', onclick: () => (on ? store.setUI({ viewerTool: null, maskEdit: null }) : editMask(c.id, m.id)) }, (m.track ? '🎯 ' : '') + (m.keys?.length ? '◆ ' : '') + m.name),
      selectEl(MASK_MODES, m.mode, (v) => um('Mask mode', m.id, (mm) => (mm.mode = v))),
      h('button.ibtn', { title: 'Delete shape', onclick: () => { store.commit('Delete mask', (p) => { const cl = p.clips[c.id]; cl.masks = cl.masks.filter((x) => x.id !== m.id); }); if (on) store.setUI({ viewerTool: null, maskEdit: null }); } }, '✕')));
    if (on) list.appendChild(maskProps(c, m, um, R));
  });
  return section(`Masks (${masks.length})`, [
    h('div.row.wrap', { style: { gap: '4px', marginBottom: '6px' } },
      h('button.btn.small', { onclick: () => add('ellipse') }, '◯ Ellipse'),
      h('button.btn.small', { onclick: () => add('rect') }, '▭ Rectangle'),
      h('button.btn.small' + (store.ui.viewerTool === 'pen' && !editing ? '.on' : ''), { title: 'Click points in the viewer; drag to curve; click the first point to close', onclick: () => startPen(c.id) }, '✒ Pen'),
      h('button.btn.small', { title: 'Click a person or object: AI masks it and follows it', onclick: () => aiMagicMask(c.id) }, '🪄 Magic mask')),
    list,
    masks.length ? h('div.small.faint', { style: { marginTop: '4px' } }, 'Shapes combine top → bottom. Pen: click to add · drag for curves · Alt+click deletes a point · click an edge to insert · Esc finishes.') : h('div.small.faint', 'Show only part of this clip: draw a shape, or let AI mask a subject.'),
  ], { key: 'masks' });
}
function maskProps(c, m, um, R) {
  const val = (k, d) => () => liveClip(c.id)?.masks?.find((x) => x.id === m.id)?.[k] ?? d;
  const row = (label, k, min, max, step, d, unit) => {
    const out = h('span.small.muted', { style: { minWidth: '44px', textAlign: 'right' } });
    const r = rangeInput(val(k, d)(), min, max, step, (v) => um(`Mask ${label.toLowerCase()}`, m.id, (mm) => (mm[k] = v)), `Mask ${label.toLowerCase()}`);
    const refresh = () => { const v = val(k, d)(); out.textContent = `${Math.round(v * 10) / 10}${unit}`; if (!store.inGesture) r.value = v; };
    R.push(refresh); refresh();
    return field(label, h('div.row', r, out));
  };
  const keyed = !!m.keys?.length;
  return h('div.mask-props',
    row('Feather', 'feather', 0, 250, 0.5, 6, 'px'), row('Expand', 'expand', -200, 200, 0.5, 0, 'px'), row('Opacity', 'opacity', 0, 100, 1, 100, '%'),
    h('div.row.wrap', { style: { gap: '10px', margin: '4px 0' } },
      checkbox('Invert', m.invert, (v) => um('Invert mask', m.id, (mm) => (mm.invert = v))),
      h('button.btn.small' + (keyed ? '.on' : ''), { title: keyed ? 'Remove the path animation (keeps the shape at the playhead)' : 'Animate the shape: edits at other times add path keyframes', onclick: () => um(keyed ? 'Remove mask animation' : 'Animate mask path', m.id, (mm, cl) => {
        const lt = localOf(cl);
        if (mm.keys?.length) { mm.pts = maskPoints({ ...mm, track: null }, cl, lt).map((q) => ({ ...q })); mm.keys = null; }
        else mm.keys = [{ t: +lt.toFixed(4), pts: mm.pts.map((q) => ({ ...q })) }];
      }) }, keyed ? '◆ Path animated' : '◇ Animate path')),
    h('div.row.wrap', { style: { gap: '4px' } },
      liveClip(c.id)?.type === 'video' ? h('button.btn.small', { title: 'Follow what the mask covers through the clip (on this device)', onclick: () => runTask('Mask tracking', ({ log, progress }) => vfx().then((v) => v.trackMask(c.id, m.id, { log, onProgress: progress }))) }, m.track ? '🎯 Re-track from playhead' : '🎯 Track mask') : null,
      m.track ? h('button.btn.small', { onclick: () => um('Clear mask tracking', m.id, (mm, cl) => { const lt = localOf(cl); const shown = maskPoints(mm, cl, lt), raw = maskPoints({ ...mm, track: null }, cl, lt); const dx = shown[0].x - raw[0].x, dy = shown[0].y - raw[0].y; mm.pts = mm.pts.map((q) => ({ ...q, x: q.x + dx, y: q.y + dy })); for (const k of mm.keys || []) k.pts = k.pts.map((q) => ({ ...q, x: q.x + dx, y: q.y + dy })); mm.track = null; }) }, 'Clear tracking') : null,
      h('button.btn.small', { onclick: async () => { const n = await promptDlg('Mask name', m.name); if (n) um('Rename mask', m.id, (mm) => (mm.name = n)); } }, 'Rename')));
}

// ── curves ───────────────────────────────────────────────────────────
const curveRow = new Map();
const ROW_LABELS = { master: 'Master', r: 'Red', g: 'Green', b: 'Blue', hueHue: 'Hue vs Hue', hueSat: 'Hue vs Sat', hueLum: 'Hue vs Luma', lumSat: 'Luma vs Sat' };
const ROW_COLORS = { master: '#e6e6ef', r: '#ff6b6b', g: '#4ade80', b: '#60a5fa', hueHue: '#e6e6ef', hueSat: '#e6e6ef', hueLum: '#e6e6ef', lumSat: '#e6e6ef' };
export function curvesEditor(c, fx, R) {
  let row = curveRow.get(fx.id) || 'master';
  const cv = h('canvas.curve-cv', { width: 600, height: 480 }); const x = cv.getContext('2d');
  const live = () => liveClip(c.id)?.effects.find((f) => f.id === fx.id);
  const curves = () => live()?.data.curves || defaultCurves();
  const pts = () => (curves()[row] || []).map((q) => q.slice());
  const isHue = () => HUE_ROWS.has(row);
  const write = (label, list) => store.commit(label, (p) => {
    const f = p.clips[c.id]?.effects.find((q) => q.id === fx.id); if (!f) return;
    f.data.curves ||= defaultCurves(); f.data.curves[row] = list.map(([a, b]) => [+a.toFixed(4), +b.toFixed(4)]).sort((a, b) => a[0] - b[0]);
  });
  const toC = (u, v) => [u * cv.width, (1 - v) * cv.height];
  const fromC = (sx, sy) => [clamp(sx / cv.width, 0, 1), clamp(1 - sy / cv.height, 0, 1)];
  const plot = (r, col, lw) => { const f = curveFn(r, curves()[r]); x.strokeStyle = col; x.lineWidth = lw; x.beginPath(); for (let i = 0; i <= 160; i++) { const u = i / 160, [sx, sy] = toC(u, clamp(f(u), 0, 1)); if (i) x.lineTo(sx, sy); else x.moveTo(sx, sy); } x.stroke(); };
  function draw() {
    const w = cv.width, hh = cv.height;
    x.fillStyle = '#0b0b10'; x.fillRect(0, 0, w, hh);
    x.strokeStyle = '#1f1f2b'; x.lineWidth = 1.5; x.beginPath(); for (let i = 1; i < 4; i++) { x.moveTo((i * w) / 4, 0); x.lineTo((i * w) / 4, hh); x.moveTo(0, (i * hh) / 4); x.lineTo(w, (i * hh) / 4); } x.stroke();
    x.setLineDash([8, 8]); x.strokeStyle = '#3a3a4c'; x.beginPath();
    if (isHue()) { x.moveTo(0, hh / 2); x.lineTo(w, hh / 2); } else { x.moveTo(0, hh); x.lineTo(w, 0); }
    x.stroke(); x.setLineDash([]);
    if (isHue()) {
      const g = x.createLinearGradient(0, 0, w, 0);
      if (row === 'lumSat') { g.addColorStop(0, '#000'); g.addColorStop(1, '#fff'); } else for (let i = 0; i <= 6; i++) g.addColorStop(i / 6, `hsl(${i * 60},90%,55%)`);
      x.fillStyle = g; x.fillRect(0, hh - 16, w, 16);
    } else for (const r of ['master', 'r', 'g', 'b']) if (r !== row) plot(r, ROW_COLORS[r] + '44', 2);
    plot(row, ROW_COLORS[row], 4);
    for (const [u, v] of pts()) { const [sx, sy] = toC(u, v); x.fillStyle = '#0b0b10'; x.strokeStyle = ROW_COLORS[row]; x.lineWidth = 3; x.beginPath(); x.arc(sx, sy, 10, 0, 7); x.fill(); x.stroke(); }
  }
  const evPos = (e) => { const r = cv.getBoundingClientRect(); return [((e.clientX - r.left) * cv.width) / r.width, ((e.clientY - r.top) * cv.height) / r.height]; };
  const nearest = (sx, sy, list = pts()) => { let best = -1, bd = 26 * 26; list.forEach(([u, v], i) => { const [a, b] = toC(u, v), d = (a - sx) ** 2 + (b - sy) ** 2; if (d < bd) { bd = d; best = i; } }); return best; };
  const canDelete = (list) => isHue() || list.length > 2;
  cv.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return; e.preventDefault();
    const [sx, sy] = evPos(e); const list = pts(); let i = nearest(sx, sy, list);
    store.beginGesture('Curves');
    if (i < 0) {
      const [u, v0] = fromC(sx, sy), f = curveFn(row, curves()[row]), on = Math.abs(toC(u, clamp(f(u), 0, 1))[1] - sy) < 36;
      const q = [u, on ? clamp(f(u), 0, 1) : v0]; list.push(q); list.sort((a, b) => a[0] - b[0]); i = list.indexOf(q); write('Curves', list); draw();
    }
    cv.setPointerCapture(e.pointerId);
    const mv = (ev) => {
      const [a, b] = evPos(ev); let [u, v] = fromC(a, b);
      const out = b < -40 || b > cv.height + 40 || a < -40 || a > cv.width + 40;
      const cur = list.slice();
      if (out && canDelete(list)) cur.splice(i, 1);
      else { const lo = i > 0 ? list[i - 1][0] + 0.005 : 0, hi = i < list.length - 1 ? list[i + 1][0] - 0.005 : 1; u = clamp(u, lo, hi); cur[i] = [u, v]; }
      write('Curves', cur); draw();
    };
    const up = () => { cv.removeEventListener('pointermove', mv); cv.removeEventListener('pointerup', up); cv.removeEventListener('pointercancel', up); store.endGesture(); draw(); };
    cv.addEventListener('pointermove', mv); cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  });
  const del = (e) => { e.preventDefault(); const [sx, sy] = evPos(e), list = pts(), i = nearest(sx, sy, list); if (i >= 0 && canDelete(list)) { list.splice(i, 1); write('Delete curve point', list); draw(); } };
  cv.addEventListener('dblclick', del); cv.addEventListener('contextmenu', del);
  const tabs = h('div.curve-tabs', CURVE_ROWS.map((r) => h('button' + (r === row ? '.on' : ''), { onclick: (e) => { row = r; curveRow.set(fx.id, r); for (const b of tabs.children) b.classList.toggle('on', b === e.currentTarget); draw(); } }, ROW_LABELS[r])));
  const eyedrop = async () => {
    const res = await pickPoint({ clipId: c.id, hint: isHue() ? 'Click the colour to adjust (skin, sky, foliage…)' : 'Click a tone to put a point on it' }); if (!res?.rgb) return;
    const [r8, g8, b8] = res.rgb, luma = (0.2126 * r8 + 0.7152 * g8 + 0.0722 * b8) / 255, [hue] = rgbToHsv(r8, g8, b8);
    const list = pts(), f = curveFn(row, curves()[row]);
    if (isHue() && row !== 'lumSat') {
      const near = (u) => list.some(([a]) => Math.min(Math.abs(a - u), 1 - Math.abs(a - u)) < 0.03);
      for (const u of [hue, (hue + 0.92) % 1, (hue + 0.08) % 1]) if (!near(u)) list.push([u, clamp(f(u), 0, 1)]);
    } else {
      const u = row === 'lumSat' || row === 'master' ? luma : { r: r8, g: g8, b: b8 }[row] / 255;
      if (!list.some(([a]) => Math.abs(a - u) < 0.02)) list.push([u, clamp(f(u), 0, 1)]);
    }
    write('Curve point from viewer', list); draw(); toast('Point added — drag it up or down', 'ok');
  };
  R.push(draw); draw();
  return h('div.curve-ed', tabs, cv,
    h('div.row.wrap', { style: { gap: '4px' } },
      h('button.btn.small', { onclick: eyedrop }, '🎯 Pick from viewer'),
      h('button.btn.small', { onclick: () => { write(`Reset ${ROW_LABELS[row]}`, defaultCurves()[row]); draw(); } }, `Reset ${ROW_LABELS[row]}`),
      h('button.btn.small', { onclick: () => { store.commit('Reset curves', (p) => { const f = p.clips[c.id]?.effects.find((q) => q.id === fx.id); if (f) f.data.curves = null; }); draw(); } }, 'Reset all')),
    h('div.small.faint', 'Click to add a point · drag it · double-click or drag it off to delete. Hue curves: middle line = unchanged.'));
}
export function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let hh = 0;
  if (d) hh = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [hh / 6, mx ? d / mx : 0, mx];
}

// ── colour qualifier ─────────────────────────────────────────────────
export function qualifierExtras(c, fx, upFx) {
  const pick = async () => {
    const r = await pickPoint({ clipId: c.id, hint: 'Click the colour to select (skin, sky, a shirt…)' }); if (!r?.rgb) return;
    const [hh, s] = rgbToHsv(...r.rgb), L = (0.2126 * r.rgb[0] + 0.7152 * r.rgb[1] + 0.0722 * r.rgb[2]) / 2.55;
    upFx('Pick qualifier colour', (f, cl) => {
      const lt = localOf(cl), set = (k, v) => setVal(f.params[k], lt, v);
      set('hue', Math.round(hh * 360)); set('hueWidth', 40); set('satMin', Math.max(0, Math.round(s * 100 - 30))); set('satMax', Math.min(100, Math.round(s * 100 + 40)));
      set('lumMin', Math.max(0, Math.round(L - 35))); set('lumMax', Math.min(100, Math.round(L + 35))); f.data.showMatte = true;
    });
    toast('Selected — white shows where the correction applies. Untick “Show matte” to see the result.', 'ok', 5000);
  };
  return h('div.row.wrap', { style: { gap: '8px', margin: '2px 0 6px' } },
    h('button.btn.small.primary', { onclick: pick }, '🎯 Pick colour in viewer'),
    checkbox('Show matte', fx.data.showMatte, (v) => upFx('Show matte', (f) => (f.data.showMatte = v))),
    checkbox('Invert', fx.data.invert, (v) => upFx('Invert selection', (f) => (f.data.invert = v))));
}

// ── corner pin ───────────────────────────────────────────────────────
export function cornerPinExtras(c, fx, upFx) {
  const on = store.ui.viewerTool === 'pin';
  return h('div',
    h('div.row.wrap', { style: { gap: '4px', margin: '2px 0 6px' } },
      h('button.btn.small' + (on ? '.on' : ''), { onclick: () => { store.select([c.id]); store.setUI({ viewerTool: on ? null : 'pin' }); } }, on ? '✓ Dragging corners in viewer' : '✥ Drag corners in viewer'),
      h('button.btn.small', { title: 'Follow a flat surface (screen, sign, wall) in the video under this clip and stick the corners to it', onclick: () => runTask('4-corner tracking', ({ log, progress }) => vfx().then((v) => v.trackCornerPin(c.id, fx.id, { log, onProgress: progress }))) }, '🎯 Track 4 corners'),
      h('button.btn.small', { onclick: () => upFx('Reset corners', (f) => { f.params = newEffect('cornerPin').params; }) }, 'Reset')),
    h('div.small.faint', 'Planar tracking: line the four corners up with a surface in the video below at the playhead, then Track. Each corner becomes keyframes.'));
}

// ── track matte ──────────────────────────────────────────────────────
export function trackMatteExtras(c, fx, upFx) {
  const p = store.project, me = p.tracks.findIndex((t) => t.id === c.trackId);
  const vis = p.tracks.filter((t) => t.kind !== 'audio' && t.id !== c.trackId);
  const opts = { '': '— pick the matte track —', ...Object.fromEntries(vis.map((t) => [t.id, `${t.name}${p.tracks.indexOf(t) < me ? ' (above)' : ' (below)'}`])) };
  return h('div',
    field('Matte track', selectEl(opts, fx.data.track || '', (v) => upFx('Matte track', (f) => (f.data.track = v || null)))),
    h('div.row', { style: { margin: '2px 0 4px' } }, checkbox('Hide the matte track in the output', fx.data.hideMatte !== false, (v) => upFx('Hide matte', (f) => (f.data.hideMatte = v)))),
    h('div.small.faint', 'Put a title, shape or video on the matte track: this clip shows only through it (alpha) or through its bright parts (luma).'));
}

// ── AI: depth, cutout, magic mask, upscale ───────────────────────────
export function depthExtras(c, fx, upFx) {
  const a = fx.data.depthAssetId && store.project.assets[fx.data.depthAssetId];
  return h('div',
    h('div.row.wrap', { style: { gap: '6px', margin: '2px 0 6px', alignItems: 'center' } },
      h('span.small' + (a ? '' : '.muted'), a ? '✓ Depth map ready' : 'Needs a depth map (made on this device)'),
      h('button.btn.small' + (a ? '' : '.primary'), { onclick: () => runDepth(c.id) }, a ? '↻ Recompute' : '🧠 Compute depth')),
    fx.type === 'depthFog' ? field('Fog colour', colorInput(fx.data.color || '#c8d2dc', (v) => upFx('Fog colour', (f) => (f.data.color = v)))) : null);
}
const runDepth = (clipId, add = null) => runTask('AI depth map', ({ log, progress, signal }) => vfx().then((v) => v.computeDepth(clipId, { add, log, onProgress: progress, signal })));
/** Add a depth effect; reuses the clip's depth map when it has one, otherwise computes it. */
export function addDepthEffect(clipId, type) {
  const c = liveClip(clipId); if (!c) return;
  const have = c.effects.find((f) => EFFECT_DEFS[f.type]?.depth && f.data.depthAssetId && store.project.assets[f.data.depthAssetId]);
  store.commit(`Add ${EFFECT_DEFS[type].name}`, (p) => { const f = newEffect(type); if (have) f.data.depthAssetId = have.data.depthAssetId; p.clips[clipId].effects.push(f); });
  if (have) { toast('Added — using this clip’s depth map', 'ok'); return null; }
  return runDepth(clipId);
}
export function cutoutExtras(c, fx, upFx) {
  const a = store.project.assets[c.assetId];
  return h('div',
    h('div.small.muted', fx.data.matteAssetId ? 'AI matte applied. Toggle the effect to compare; delete it to restore the original.' : 'No matte yet.'),
    h('div.row.wrap', { style: { gap: '4px', margin: '4px 0' } },
      a?.kind === 'video' || a?.kind === 'image' ? h('button.btn.small', { onclick: () => aiCutout(c.id) }, fx.data.matteAssetId ? '↻ Redo background removal' : '✂ Remove background') : null,
      h('button.btn.small', { onclick: () => aiMagicMask(c.id) }, '🪄 Magic mask: click the subject')),
    checkbox('Invert (keep background)', fx.data.invert, (v) => upFx('Invert cutout', (f) => (f.data.invert = v))));
}
export function aiCutout(clipId) {
  const c = liveClip(clipId), a = c && store.project.assets[c.assetId];
  if (a?.kind === 'image') return runTask('Remove background', ({ log }) => import('../ai/ai.js').then((m) => m.removeBackgroundFor(clipId, { log })));
  return runTask('AI video cutout', ({ log, progress, signal }) => vfx().then((v) => v.cutoutVideo(clipId, { log, onProgress: progress, signal })));
}
export async function aiMagicMask(clipId) {
  const r = await pickPoint({ clipId, hint: 'Click the person or object to mask (Esc to cancel)' }); if (!r) return null;
  const id = r.clipId || clipId;
  return runTask('Magic mask', ({ log, progress, signal }) => vfx().then((v) => v.magicMask(id, { u: r.u, v: r.v, t: r.t }, { log, onProgress: progress, signal })));
}
// ── Source color (HDR / camera log → normal video) ───────────────────
export function cstExtras(c, fx, upFx) {
  return h('div',
    fx.data.auto ? h('div.small.muted', { style: { margin: '2px 0 4px' } }, 'Detected: ' + fx.data.auto) : null,
    field('Footage is', selectEl(CST_SOURCES, fx.data.source, (v) => upFx('Source color', (f) => { f.data.source = v; f.data.auto = ''; }))),
    field('Highlights', selectEl(CST_TONEMAPS, fx.data.tonemap || 'filmic', (v) => upFx('Tone mapping', (f) => (f.data.tonemap = v)))));
}
/** Set what the footage was filmed in: adds, changes or removes the Color Space Transform (always first in the stack). */
export function setSourceColor(clipId, source) {
  store.commit('Source color', (p) => {
    const cl = p.clips[clipId]; if (!cl) return;
    const i = cl.effects.findIndex((e) => e.type === 'cst');
    if (source === 'rec709') { if (i >= 0) cl.effects.splice(i, 1); return; }
    if (i >= 0) { cl.effects[i].data.source = source; cl.effects[i].data.auto = ''; cl.effects[i].enabled = true; }
    else { const f = newEffect('cst'); f.data.source = source; cl.effects.unshift(f); }
  });
}
export async function checkFlat(clipId) {
  const c = liveClip(clipId), a = c && store.project.assets[c.assetId]; if (!a) return;
  const fx = c.effects.find((e) => e.type === 'cst' && e.enabled), hasCst = !!fx;
  const cst = fx ? { data: fx.data, params: Object.fromEntries(Object.entries(fx.params).map(([k, v]) => [k, v.v])) } : null;
  const f = await (await import('../engine/colorProbe.js')).frameFlatness(a, a.kind === 'video' ? srcTime(c, localOf(c)) : 0, cst);
  if (f == null) return toast(`${a.name} is offline: relink it first`, 'warn');
  if (hasCst) toast(f >= 0.45 ? 'Still flat after the transform: try another “Footage is” choice or raise Exposure' : 'Contrast looks right now', f >= 0.45 ? 'warn' : 'ok', 5000);
  else toast(f >= 0.45 ? 'This picture looks flat and grey. If it was filmed in log (Apple Log, S-Log3, V-Log, Canon Log) or HDR, pick that under “Footage is”.' : 'Contrast looks normal: no transform needed', f >= 0.45 ? 'warn' : 'ok', 7000);
}
export function colorPanel(c) {
  const a = store.project.assets[c.assetId]; if (!a || a.kind !== 'video') return null;
  const fx = c.effects.find((e) => e.type === 'cst');
  const info = [a.color?.label ? `File: ${a.color.label}` : 'No colour tags in the file', a.colorFix ? 'converted automatically' : ''].filter(Boolean).join(' · ');
  return section('🎨 Source color', [
    h('div.small.muted', { style: { marginBottom: '4px' } }, info),
    field('Footage is', selectEl({ rec709: 'Normal video (Rec.709)', ...Object.fromEntries(Object.entries(CST_SOURCES).filter(([k]) => k !== 'rec709')) }, fx ? fx.data.source : 'rec709', (v) => setSourceColor(c.id, v))),
    h('div.row.wrap', { style: { gap: '4px', marginTop: '4px' } },
      h('button.btn.small', { title: 'Looks at the frame under the playhead and tells you if it is flat (log or HDR)', onclick: () => checkFlat(c.id) }, '🔎 Looks washed out? Check')),
  ], { key: 'srccolor' });
}
// ── Enhance (fix pixelated) ──────────────────────────────────────────
const quality = () => import('../engine/quality.js');
export async function enhanceClip(clipId) {
  toast('Checking the picture quality…', 'info', 1500);
  try { const r = await (await quality()).autoEnhance(clipId); toast(`✨ Enhanced — ${r.summary}`, 'ok', 6000); return r; }
  catch (e) { toast(e.message || String(e), 'err', 5000); return null; }
}
export const enhanceAll = () => runTask('Enhance all pixelated clips', async ({ log, progress }) => {
  const r = await (await quality()).autoEnhanceAll({ onProgress: (f, m) => { progress(f); log(m); } });
  log(r.total ? `✓ Enhanced ${r.done} clip${r.done === 1 ? '' : 's'}${r.skipped ? `, ${r.skipped} already sharp` : ''}${r.failed ? `, ${r.failed} could not be read (offline?)` : ''}` : 'No video or picture clips in this project');
  return r;
});
export function enhanceExtras(c, fx) {
  return h('div',
    fx.data.auto ? h('div.small.muted', { style: { margin: '2px 0 4px' } }, 'Detected: ' + fx.data.auto) : null,
    h('div.row.wrap', { style: { gap: '4px', margin: '2px 0 6px' } },
      h('button.btn.small', { title: 'Look at the picture again and set the strength for it', onclick: () => enhanceClip(c.id) }, '↻ Auto-detect settings'),
      h('button.btn.small', { title: 'Slower, best for short clips and photos: AI redraws the detail', onclick: () => aiUpscale(c.id, 2) }, '🔍 AI upscale 2×')));
}
/** Inspector section for video / picture clips. */
export function enhancePanel(c) {
  const a = store.project.assets[c.assetId]; if (!a || (a.kind !== 'video' && a.kind !== 'image')) return null;
  const fx = c.effects.find((e) => e.type === 'enhance' && e.enabled);
  const b = (label, title, fn, primary) => h('button.btn.small' + (primary ? '.primary' : ''), { title, onclick: fn }, label);
  const mg = c.magic;
  return section('🔆 Enhance & upscale', [
    h('div.row.wrap', { style: { gap: '4px', marginBottom: '6px' } },
      b(mg ? '↻ Magic Enhance again' : '✨ Magic Enhance', 'One click: fixes light (incl. low light), white balance, noise and blur. Adds ordinary effects you can change.', () => import('./clipToolbar.js').then((m) => m.runMagic(c.id, mg?.strength ?? 100)), !mg),
      mg ? b('Remove', 'Take Magic Enhance off this clip', () => import('../core/magicPlan.js').then((m) => m.removeMagic(c.id))) : null),
    mg ? h('div', { style: { marginBottom: '6px' } }, h('ul.ctb-report', (mg.report || []).map((r) => h('li', r))),
      field('Strength', h('div.row', rangeInput(mg.strength ?? 100, 0, 150, 5, (v) => import('../core/magicPlan.js').then((m) => m.setMagicStrength(c.id, v)), 'Magic Enhance strength'), h('span.small.muted', `${mg.strength ?? 100} %`)))) : null,
    h('div.small.muted', { style: { marginBottom: '4px' } }, fx ? (fx.data.auto ? 'Enhanced — ' + fx.data.auto : 'Enhance is on (adjust it under Effects)') : 'Pixelated, blurry or low-resolution? Make it clearer for the preview and the export.'),
    h('div.row.wrap', { style: { gap: '4px' } },
      b(fx ? '↻ Re-check & enhance' : '✨ Enhance quality', 'Detects the real resolution and compression blocks, then cleans, upscales and sharpens. Instant; works on any length.', () => enhanceClip(c.id), !fx),
      b('🔍 AI upscale 2×', a.kind === 'video' ? 'AI redraws the detail (Swin2SR). Slow — up to 15 s of video at a time; needs WebGPU' : 'AI redraws the detail (Swin2SR) into a sharper, bigger photo', () => aiUpscale(c.id, 2)),
      a.kind === 'image' ? b('🔍 4×', 'Two passes of 2× AI upscaling', () => aiUpscale(c.id, 4)) : null),
  ], { key: 'enhance' });
}
export const aiUpscale = (clipId, factor) => runTask(`AI upscale ${factor}×`, ({ log, progress, signal }) => vfx().then((v) => v.upscaleClip(clipId, factor, { log, onProgress: progress, signal })));
export function aiVisualPanel(c) {
  const a = store.project.assets[c.assetId]; if (!a || (a.kind !== 'video' && a.kind !== 'image')) return null;
  const b = (label, title, fn) => h('button.btn.small', { title, onclick: fn }, label);
  return section('✨ AI Visual (on this device)', [
    h('div.row.wrap', { style: { gap: '4px' } },
      b('✂ Remove background', a.kind === 'video' ? 'Separate the subject from the background for the whole clip, no green screen' : 'Cut the subject out of this photo', () => aiCutout(c.id)),
      b('🪄 Magic mask', 'Click a person or object: AI masks it and follows it', () => aiMagicMask(c.id)),
      b('🌫 Portrait blur', 'Blur the background by distance (AI depth)', () => addDepthEffect(c.id, 'depthBlur')),
      b('🌁 Depth fog', 'Haze that thickens with distance (AI depth)', () => addDepthEffect(c.id, 'depthFog')),
      b('🧊 3D photo', 'Parallax camera move from a single shot (AI depth)', () => addDepthEffect(c.id, 'parallax')),
      ),
    h('div.small.faint', { style: { marginTop: '4px' } }, 'Models download once (cached for offline use). WebGPU makes them 5–20× faster.'),
  ], { key: 'aivis' });
}

// ── motion blur ──────────────────────────────────────────────────────
export function motionBlurPanel(c, R) {
  const mb = c.motionBlur || {};
  const um = (label, fn) => store.commit(label, (p) => { const cl = p.clips[c.id]; if (!cl) return; cl.motionBlur ||= { on: false, shutter: 180, samples: 8 }; fn(cl.motionBlur); });
  const out = h('span.small.muted', { style: { minWidth: '40px', textAlign: 'right' } });
  const sh = rangeInput(mb.shutter ?? 180, 1, 720, 1, (v) => um('Shutter angle', (m) => (m.shutter = v)), 'Shutter angle');
  R.push(() => { const v = liveClip(c.id)?.motionBlur?.shutter ?? 180; out.textContent = `${v}°`; if (!store.inGesture) sh.value = v; });
  out.textContent = `${mb.shutter ?? 180}°`;
  return section('Motion Blur', [
    h('div.row', checkbox('Blur real movement (keyframes, parenting, shake)', !!mb.on, (v) => um('Motion blur', (m) => (m.on = v)))),
    mb.on ? field('Shutter angle', h('div.row', sh, out)) : null,
    mb.on ? field('Quality', selectEl({ 4: 'Draft · 4 samples', 8: 'Good · 8', 16: 'High · 16', 32: 'Best · 32' }, String(mb.samples ?? 8), (v) => um('Motion blur quality', (m) => (m.samples = Number(v))))) : null,
    h('div.small.faint', '180° looks like film; 360° doubles the smear. Higher quality renders slower.'),
  ], { key: 'mblur' });
}

// ── parenting ────────────────────────────────────────────────────────
export function parentPanel(c) {
  const p = store.project, par = c.parentId && p.clips[c.parentId];
  const kids = Object.values(p.clips).filter((o) => o.parentId === c.id);
  const newNull = () => pro().then((m) => {
    const sel = store.selectedClips.filter((o) => isVisual(o) && o.type !== 'null' && o.type !== 'adjustment');
    const id = m.createNull(); for (const o of sel.length ? sel : [c]) m.setParent(o.id, id);
    store.select([id]); toast('Null object added — animate it to move every linked clip', 'ok', 4000);
  });
  return section('Parent & Null Objects', [
    par ? h('div.row', { style: { gap: '6px' } }, h('span.grow.small', '⛓ Follows ', h('b', par.name)),
      h('button.btn.small', { onclick: () => store.select([par.id]) }, 'Select parent'),
      h('button.btn.small', { onclick: () => pro().then((m) => m.setParent(c.id, null)) }, 'Unparent'))
      : h('div.row.wrap', { style: { gap: '4px' } },
        h('button.btn.small', { onclick: () => pro().then((m) => m.parentDialog(c.id)) }, '⛓ Parent to…'),
        c.type !== 'null' ? h('button.btn.small', { onclick: newNull }, '⊕ Null object for selection') : null),
    kids.length ? h('div.small.muted', { style: { marginTop: '4px' } }, `Controls ${kids.length} clip${kids.length > 1 ? 's' : ''}: ${kids.slice(0, 4).map((k) => k.name).join(', ')}${kids.length > 4 ? '…' : ''}`) : null,
    c.type === 'null' ? h('div.small.faint', { style: { marginTop: '4px' } }, 'Invisible in the output. Animate its position, rotation and scale to move everything parented to it.') : null,
  ], { key: 'parent' });
}
