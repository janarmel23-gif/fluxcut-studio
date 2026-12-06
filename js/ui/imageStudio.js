// Image Studio: layered, non-destructive photo editor sharing the video compositor.
// Crop/rotate/flip, adjustments, text, shapes/stickers, blend modes, AI cutout, cleanup brush.
import { h, clamp, uid, canvas, deg2rad, downloadBlob, rafThrottle } from '../core/util.js';
import { store } from '../core/store.js';
import { val, setVal } from '../core/keyframes.js';
import { newClip, newEffect } from '../core/model.js';
import { renderLayers, clipGeometry, clearTextCache } from '../engine/renderer.js';
import { ensureRuntime, assetFromCanvas, mediaEvents, runtime } from '../engine/media.js';
import { inpaint } from '../ai/models.js';
import { removeBackgroundFor } from '../ai/ai.js';
import { BLEND_MODES, LUT_PRESETS, STICKERS, TEXT_PRESETS } from '../core/defs.js';
import { section, propRow, field, selectEl, toast, textInput, colorInput, numInput, modal } from './common.js';
import { addAssetClip } from '../core/ops.js';

let root, side, stage, cv, ovl, octx, docSel, toolBtns = {}, tool = 'move', selLayer = null, view = { s: 1, ox: 0, oy: 0 };
let brush = { size: 40, mask: null, painting: false }, cropAspect = 'free';
const doc = () => store.project.imageDocs[store.ui.docId];

export function initImageStudio(el, sideEl) {
  root = el; side = sideEl;
  cv = h('canvas'); ovl = h('canvas', { style: { pointerEvents: 'none' } }); octx = ovl.getContext('2d');
  stage = h('div.is-stage', cv, ovl);
  const tools = [['move', '⬉', 'Move / scale layers (V)'], ['crop', '⌗', 'Crop & straighten (C)'], ['text', '𝐓', 'Text (T)'], ['brush', '🩹', 'Cleanup brush (B)'], ['hand', '✋', 'Pan (H)']];
  const rail = h('div.is-tools', tools.map(([id, ic, tip]) => (toolBtns[id] = h('button.ibtn', { title: tip, onclick: () => setTool(id) }, ic))));
  docSel = h('select', { onchange: () => { store.ui.docId = docSel.value; selLayer = null; refreshAll(); } });
  const top = h('div.is-top',
    h('b', '🖼 Image Studio'), docSel,
    h('button.btn.small', { onclick: () => newBlankDoc() }, '+ Blank canvas'),
    h('span', { style: { flex: 1 } }),
    h('button.btn.small', { title: 'Rotate 90° left', onclick: () => updDoc('Rotate', (d) => (d.rotate90 = (d.rotate90 + 3) % 4)) }, '⟲'),
    h('button.btn.small', { title: 'Rotate 90° right', onclick: () => updDoc('Rotate', (d) => (d.rotate90 = (d.rotate90 + 1) % 4)) }, '⟳'),
    h('button.btn.small', { title: 'Flip horizontal', onclick: () => updDoc('Flip', (d) => (d.flipH = !d.flipH)) }, '⇋'),
    h('button.btn.small', { title: 'Flip vertical', onclick: () => updDoc('Flip', (d) => (d.flipV = !d.flipV)) }, '⇵'),
    h('button.btn.small', { onclick: () => exportDoc('image/png') }, '⬇ PNG'),
    h('button.btn.small', { onclick: () => exportDoc('image/jpeg') }, '⬇ JPG'),
    h('button.btn.small.primary', { title: 'Render to a new media asset (doc stays editable)', onclick: () => saveToBin(true) }, '➜ Timeline'));
  root.append(top, h('div.is-wrap', rail, stage));
  new ResizeObserver(() => refreshAll()).observe(stage);
  stage.addEventListener('pointerdown', onDown);
  stage.addEventListener('wheel', (e) => { e.preventDefault(); view.zoom = clamp((view.zoom || view.s) * (e.deltaY < 0 ? 1.12 : 1 / 1.12), 0.02, 16); refreshAll(); }, { passive: false });
  stage.addEventListener('dblclick', () => { view.zoom = 0; view.px = view.py = 0; refreshAll(); });
  store.on('project', () => {
    if (!document.body.classList.contains('ws-image')) return;
    const sg = sideSig();
    if (sg !== lastSig) refreshAll(); else { refreshers.forEach((r) => r()); draw(); }
  });
  mediaEvents.on('updated', () => draw());
  document.addEventListener('fc:editimage', (e) => openAsset(e.detail));
  document.addEventListener('keydown', (e) => {
    if (!document.body.classList.contains('ws-image') || e.target.closest('input,textarea,select')) return;
    const k = e.key.toLowerCase();
    if (k === 'v') setTool('move'); else if (k === 'c' && !e.ctrlKey) setTool('crop'); else if (k === 't') setTool('text'); else if (k === 'b') setTool('brush'); else if (k === 'h') setTool('hand');
    else if ((k === 'delete' || k === 'backspace') && selLayer) { updDoc('Delete layer', (d) => (d.layers = d.layers.filter((l) => l.id !== selLayer))); selLayer = null; }
    else return;
    e.stopPropagation(); e.preventDefault();
  }, true);
  setTool('move');
}

function setTool(t) { tool = t; for (const [k, b] of Object.entries(toolBtns)) b.classList.toggle('on', k === t); if (t !== 'brush') brush.mask = null; stage.style.cursor = { hand: 'grab', text: 'text', brush: 'crosshair', crop: 'default' }[t] || 'default'; refreshAll(); }
const updDoc = (label, fn) => { const id = store.ui.docId; store.commit(label, (p) => { const d = p.imageDocs[id]; if (d) fn(d, p); }); };
const updLayer = (label, fn) => { const id = selLayer; updDoc(label, (d, p) => { const l = d.layers.find((x) => x.id === id); if (l) fn(l, d, p); }); };

/** Open an image asset (or the doc that produced it) in the studio. */
export async function openAsset(assetId) {
  const p = store.project; const a = p.assets[assetId]; if (!a) return;
  let d = Object.values(p.imageDocs).find((x) => x.outputAssetId === assetId || x.sourceAssetId === assetId);
  if (!d) {
    await ensureRuntime(a);
    const id = uid('doc');
    store.commit('New image document', (pp) => {
      const base = newClip('image', { assetId, name: a.name, duration: 1 }); base.fit = 'none';
      pp.imageDocs[id] = { id, name: a.name.replace(/\.[^.]+$/, ''), width: a.width, height: a.height, crop: { x: 0, y: 0, w: a.width, h: a.height }, rotate90: 0, flipH: false, flipV: false, background: 'transparent', layers: [base], sourceAssetId: assetId, outputAssetId: null };
    });
    d = store.project.imageDocs[id];
  }
  store.ui.docId = d.id; selLayer = d.layers[0]?.id || null;
  document.dispatchEvent(new CustomEvent('fc:workspace', { detail: 'image' }));
  refreshAll();
}
function newBlankDoc() {
  const id = uid('doc'); const W = store.project.settings.width, H = store.project.settings.height;
  store.commit('New canvas', (p) => { p.imageDocs[id] = { id, name: `Canvas ${Object.keys(p.imageDocs).length + 1}`, width: W, height: H, crop: { x: 0, y: 0, w: W, h: H }, rotate90: 0, flipH: false, flipV: false, background: '#ffffff', layers: [], sourceAssetId: null, outputAssetId: null }; });
  store.ui.docId = id; selLayer = null; refreshAll();
}

// ── rendering ────────────────────────────────────────────────────────
function renderDocFull(d, scale = 1) {
  const c = canvas(d.width * scale, d.height * scale);
  renderLayers(c, d.layers, store.project.assets, d.width, d.height, { scale, background: d.background });
  return c;
}
/** Final output (crop → rotate → flip). */
export function renderDocOutput(d, scale = 1) {
  const full = renderDocFull(d, scale);
  const cw = d.crop.w * scale, ch = d.crop.h * scale; const rot = d.rotate90 % 2 === 1;
  const out = canvas(rot ? ch : cw, rot ? cw : ch); const x = out.getContext('2d');
  x.translate(out.width / 2, out.height / 2); x.rotate((d.rotate90 * Math.PI) / 2); x.scale(d.flipH ? -1 : 1, d.flipV ? -1 : 1);
  x.drawImage(full, d.crop.x * scale, d.crop.y * scale, cw, ch, -cw / 2, -ch / 2, cw, ch);
  return out;
}

const draw = rafThrottle(() => drawNow());
function refreshAll() { if (!root || root.classList.contains('hidden')) return; renderDocList(); renderSide(); drawNow(); }

function drawNow() {
  const d = doc(); const sw = stage.clientWidth, sh = stage.clientHeight; if (!sw) return;
  ovl.width = sw * devicePixelRatio; ovl.height = sh * devicePixelRatio; Object.assign(ovl.style, { left: 0, top: 0, width: sw + 'px', height: sh + 'px' });
  octx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0); octx.clearRect(0, 0, sw, sh);
  if (!d) { cv.width = 1; cv.height = 1; octx.fillStyle = '#777'; octx.font = '13px Inter'; octx.textAlign = 'center'; octx.fillText('Open a photo from the Media bin (⋯ → Edit in Image Studio), freeze a video frame, or create a blank canvas.', sw / 2, sh / 2); return; }
  const showFull = tool === 'crop';
  const ow = showFull ? d.width : (d.rotate90 % 2 ? d.crop.h : d.crop.w), oh = showFull ? d.height : (d.rotate90 % 2 ? d.crop.w : d.crop.h);
  const fit = Math.min((sw - 40) / ow, (sh - 40) / oh); const s = view.zoom || fit;
  view.s = s; view.ox = (sw - ow * s) / 2 + (view.px || 0); view.oy = (sh - oh * s) / 2 + (view.py || 0); view.full = showFull; view.ow = ow; view.oh = oh;
  const rs = Math.min(1, s * devicePixelRatio);
  const img = showFull ? renderDocFull(d, rs) : renderDocOutput(d, rs);
  cv.width = img.width; cv.height = img.height; cv.getContext('2d').drawImage(img, 0, 0);
  Object.assign(cv.style, { left: view.ox + 'px', top: view.oy + 'px', width: ow * s + 'px', height: oh * s + 'px', background: 'repeating-conic-gradient(#2a2a33 0 25%, #1c1c24 0 50%) 0 0/16px 16px' });
  if (showFull) { // crop overlay
    const c = d.crop; const x0 = view.ox + c.x * s, y0 = view.oy + c.y * s, w = c.w * s, hh = c.h * s;
    octx.fillStyle = 'rgba(0,0,0,0.55)'; octx.fillRect(view.ox, view.oy, ow * s, y0 - view.oy); octx.fillRect(view.ox, y0 + hh, ow * s, view.oy + oh * s - y0 - hh); octx.fillRect(view.ox, y0, x0 - view.ox, hh); octx.fillRect(x0 + w, y0, view.ox + ow * s - x0 - w, hh);
    octx.strokeStyle = '#fff'; octx.lineWidth = 1.5; octx.strokeRect(x0, y0, w, hh);
    octx.strokeStyle = 'rgba(255,255,255,0.35)'; octx.lineWidth = 1; for (let i = 1; i < 3; i++) { octx.beginPath(); octx.moveTo(x0 + (w * i) / 3, y0); octx.lineTo(x0 + (w * i) / 3, y0 + hh); octx.moveTo(x0, y0 + (hh * i) / 3); octx.lineTo(x0 + w, y0 + (hh * i) / 3); octx.stroke(); }
    octx.fillStyle = '#fff'; for (const [hx, hy] of [[x0, y0], [x0 + w, y0], [x0 + w, y0 + hh], [x0, y0 + hh]]) octx.fillRect(hx - 5, hy - 5, 10, 10);
    octx.fillStyle = '#fff'; octx.font = '11px Inter'; octx.fillText(`${Math.round(c.w)} × ${Math.round(c.h)}`, x0 + 6, y0 + 16);
    return;
  }
  if (brush.mask) { // mask lives in full-doc pixels → map through crop/rotate/flip like the output
    const c = d.crop;
    octx.save(); octx.beginPath(); octx.rect(view.ox, view.oy, ow * s, oh * s); octx.clip();
    octx.translate(view.ox + (ow * s) / 2, view.oy + (oh * s) / 2); octx.scale(s, s); octx.rotate((d.rotate90 * Math.PI) / 2); octx.scale(d.flipH ? -1 : 1, d.flipV ? -1 : 1);
    octx.translate(-(c.x + c.w / 2), -(c.y + c.h / 2));
    octx.globalAlpha = 0.45; octx.drawImage(brush.mask, 0, 0); octx.restore();
  }
  const L = d.layers.find((l) => l.id === selLayer);
  if (L && tool === 'move') {
    const q = layerQuad(d, L).map(([x, y]) => docToScreen(d, x, y));
    octx.strokeStyle = '#8b7cf6'; octx.lineWidth = 1.5; octx.beginPath(); q.forEach(([x, y], i) => (i ? octx.lineTo(x, y) : octx.moveTo(x, y))); octx.closePath(); octx.stroke();
    octx.fillStyle = '#fff'; for (const [x, y] of q) { octx.fillRect(x - 4, y - 4, 8, 8); }
  }
}

// coordinate mapping: doc px (origin top-left) ↔ screen
function docToScreen(d, x, y) {
  if (view.full) return [view.ox + x * view.s, view.oy + y * view.s];
  let u = x - d.crop.x - d.crop.w / 2, v = y - d.crop.y - d.crop.h / 2;
  if (d.flipH) u = -u; if (d.flipV) v = -v;
  const a = (d.rotate90 * Math.PI) / 2; const ru = u * Math.cos(a) - v * Math.sin(a), rv = u * Math.sin(a) + v * Math.cos(a);
  return [view.ox + (ru + view.ow / 2) * view.s, view.oy + (rv + view.oh / 2) * view.s];
}
function screenToDoc(d, sx, sy) {
  if (view.full) return [(sx - view.ox) / view.s, (sy - view.oy) / view.s];
  const ru = (sx - view.ox) / view.s - view.ow / 2, rv = (sy - view.oy) / view.s - view.oh / 2;
  const a = -(d.rotate90 * Math.PI) / 2; let u = ru * Math.cos(a) - rv * Math.sin(a), v = ru * Math.sin(a) + rv * Math.cos(a);
  if (d.flipH) u = -u; if (d.flipV) v = -v;
  return [u + d.crop.x + d.crop.w / 2, v + d.crop.y + d.crop.h / 2];
}
function layerGeom(d, L) { return clipGeometry(L, 0, { assets: store.project.assets, W: d.width, H: d.height, scale: 1, beats: [] }); }
function layerQuad(d, L) {
  const g = layerGeom(d, L); const cos = Math.cos(deg2rad(g.rot)), sin = Math.sin(deg2rad(g.rot));
  const m = (lx, ly) => { const X = (lx - g.ax) * g.sx, Y = (ly - g.ay) * g.sy; return [d.width / 2 + g.x + X * cos - Y * sin, d.height / 2 + g.y + X * sin + Y * cos]; };
  const x0 = -g.cw / 2 + g.cx, y0 = -g.ch / 2 + g.cy; return [m(x0, y0), m(x0 + g.cw, y0), m(x0 + g.cw, y0 + g.ch), m(x0, y0 + g.ch)];
}
function hitLayer(d, x, y) {
  for (let i = d.layers.length - 1; i >= 0; i--) {
    const L = d.layers[i]; if (L.hidden) continue; const g = layerGeom(d, L);
    const dx = x - d.width / 2 - g.x, dy = y - d.height / 2 - g.y, cos = Math.cos(deg2rad(g.rot)), sin = Math.sin(deg2rad(g.rot));
    const lx = (dx * cos + dy * sin) / g.sx + g.ax, ly = (-dx * sin + dy * cos) / g.sy + g.ay;
    if (Math.abs(lx - g.cx) <= g.cw / 2 && Math.abs(ly - g.cy) <= g.ch / 2) return L;
  }
  return null;
}

// ── interaction ──────────────────────────────────────────────────────
function onDown(e) {
  const d = doc(); if (!d) return;
  const r = stage.getBoundingClientRect(); const sx = e.clientX - r.left, sy = e.clientY - r.top;
  const [x, y] = screenToDoc(d, sx, sy);
  const drag = (mv, up) => { const m = (ev) => mv(ev, ...screenToDoc(d, ev.clientX - r.left, ev.clientY - r.top)); const u = (ev) => { removeEventListener('pointermove', m); removeEventListener('pointerup', u); up && up(ev); }; addEventListener('pointermove', m); addEventListener('pointerup', u); };
  if (tool === 'hand' || e.button === 1) { const p0 = { x: view.px || 0, y: view.py || 0 }, x0 = e.clientX, y0 = e.clientY; drag((ev) => { view.px = p0.x + ev.clientX - x0; view.py = p0.y + ev.clientY - y0; drawNow(); }); return; }
  if (tool === 'crop') {
    const c = { ...d.crop }; const tol = 10 / view.s;
    const corner = [[c.x, c.y], [c.x + c.w, c.y], [c.x + c.w, c.y + c.h], [c.x, c.y + c.h]].findIndex(([hx, hy]) => Math.abs(hx - x) < tol && Math.abs(hy - y) < tol);
    const ar = cropAspect === 'free' ? null : cropAspect === 'orig' ? d.width / d.height : (() => { const [a, b] = cropAspect.split(':').map(Number); return a / b; })();
    store.beginGesture('Crop');
    drag((ev, px, py) => {
      updDoc('Crop', (dd) => {
        let { x: cx, y: cy, w, h: hh } = c;
        if (corner < 0) { cx = clamp(c.x + px - x, 0, dd.width - c.w); cy = clamp(c.y + py - y, 0, dd.height - c.h); }
        else {
          const fx = corner === 0 || corner === 3 ? c.x + c.w : c.x, fy = corner < 2 ? c.y + c.h : c.y;
          let nx = clamp(px, 0, dd.width), ny = clamp(py, 0, dd.height);
          w = Math.max(16, Math.abs(nx - fx)); hh = Math.max(16, Math.abs(ny - fy));
          if (ar) { if (w / hh > ar) w = hh * ar; else hh = w / ar; }
          cx = nx < fx ? fx - w : fx; cy = ny < fy ? fy - hh : fy;
          cx = clamp(cx, 0, dd.width - w); cy = clamp(cy, 0, dd.height - hh);
        }
        dd.crop = { x: Math.round(cx), y: Math.round(cy), w: Math.round(w), h: Math.round(hh) };
      });
    }, () => store.endGesture());
    return;
  }
  if (tool === 'text') {
    const id = uid('clp');
    updDoc('Add text', (dd) => { const t = newClip('text', { name: 'Text', duration: 1, text: { ...structuredClone(TEXT_PRESETS.title.text), animIn: 'none', animOut: 'none', size: Math.round(dd.width / 12) } }); t.id = id; t.props.x.v = x - dd.width / 2; t.props.y.v = y - dd.height / 2; dd.layers.push(t); });
    selLayer = id; setTool('move'); return;
  }
  if (tool === 'brush') {
    if (!brush.mask || brush.mask.width !== d.width) { brush.mask = canvas(d.width, d.height); }
    const mx = brush.mask.getContext('2d'); mx.fillStyle = '#ff3355'; mx.lineCap = 'round'; mx.lineJoin = 'round'; mx.strokeStyle = '#ff3355'; mx.lineWidth = brush.size;
    mx.beginPath(); mx.arc(x, y, brush.size / 2, 0, 7); mx.fill(); let lx = x, ly = y; drawNow();
    drag((ev, px, py) => { mx.beginPath(); mx.moveTo(lx, ly); mx.lineTo(px, py); mx.stroke(); lx = px; ly = py; draw(); });
    return;
  }
  // move tool
  const L = hitLayer(d, x, y) || (selLayer && d.layers.find((l) => l.id === selLayer));
  if (!L) { selLayer = null; refreshAll(); return; }
  if (selLayer !== L.id) { selLayer = L.id; renderSide(); }
  const q = layerQuad(d, L); const scr = q.map(([qx, qy]) => docToScreen(d, qx, qy));
  const corner = scr.findIndex(([hx, hy]) => Math.abs(hx - sx) < 9 && Math.abs(hy - sy) < 9);
  const v0 = { x: val(L.props.x, 0), y: val(L.props.y, 0), s: val(L.props.scaleX, 0) };
  const g = layerGeom(d, L); const cx = d.width / 2 + g.x, cy = d.height / 2 + g.y; const d0 = Math.hypot(x - cx, y - cy);
  store.beginGesture(corner >= 0 ? 'Scale layer' : 'Move layer');
  drag((ev, px, py) => updLayer('Transform layer', (l) => {
    if (corner >= 0) setVal(l.props.scaleX, 0, Math.round(v0.s * (Math.hypot(px - cx, py - cy) / Math.max(1, d0)) * 10) / 10);
    else { setVal(l.props.x, 0, Math.round(v0.x + px - x)); setVal(l.props.y, 0, Math.round(v0.y + py - y)); }
  }), () => store.endGesture());
  drawNow();
}

// ── side panel (layers + properties) ─────────────────────────────────
function renderDocList() {
  const docs = Object.values(store.project.imageDocs);
  docSel.innerHTML = ''; if (!docs.length) docSel.appendChild(h('option', { value: '' }, '— no document —'));
  for (const d of docs) docSel.appendChild(h('option', { value: d.id, selected: d.id === store.ui.docId }, d.name));
  if (!doc() && docs.length) { store.ui.docId = docs[0].id; docSel.value = docs[0].id; }
}

let refreshers = [], lastSig = '';
function sideSig() {
  const d = doc(); if (!d) return 'none';
  return [d.id, d.name, d.background, tool, selLayer, Object.keys(store.project.imageDocs).length, Object.keys(store.project.assets).length, d.layers.map((l) => [l.id, l.type, l.hidden, l.blend, l.effects.map((f) => f.type + f.enabled + (f.data?.preset || '')).join('.')].join(':')).join('|')].join('#');
}
function renderSide() {
  if (!side) return; refreshers = []; lastSig = sideSig();
  side.innerHTML = '';
  const d = doc(); if (!d) { side.appendChild(h('div.empty-insp', 'No image document open.')); return; }
  const body = h('div.tab-body'); side.appendChild(body);
  // layers
  const layers = h('div');
  [...d.layers].reverse().forEach((L) => {
    const r = L.assetId ? runtime(L.assetId) : null;
    const th = h('div.th', { style: r?.poster ? { backgroundImage: `url(${r.poster.toDataURL()})` } : {} }, !r ? (L.type === 'text' ? '𝐓' : L.type === 'shape' ? (L.shape.kind === 'sticker' ? L.shape.emoji : '▭') : '') : '');
    layers.appendChild(h('div.layer-row' + (L.id === selLayer ? '.sel' : ''), { onclick: () => { selLayer = L.id; refreshAll(); } }, th,
      h('span.grow.small', L.type === 'text' ? (L.text.content || 'Text').split('\n')[0] : L.name),
      h('button.ibtn', { title: 'Visibility', onclick: (e) => { e.stopPropagation(); updDocLayer(L.id, 'Toggle layer', (l) => (l.hidden = !l.hidden)); } }, L.hidden ? '◌' : '👁'),
      h('button.ibtn', { title: 'Up', onclick: (e) => { e.stopPropagation(); moveLayer(L.id, 1); } }, '↑'),
      h('button.ibtn', { title: 'Down', onclick: (e) => { e.stopPropagation(); moveLayer(L.id, -1); } }, '↓'),
      h('button.ibtn', { title: 'Delete', onclick: (e) => { e.stopPropagation(); updDoc('Delete layer', (dd) => (dd.layers = dd.layers.filter((x) => x.id !== L.id))); } }, '✕')));
  });
  const addImg = h('select', { onchange: () => { if (addImg.value) addImageLayer(addImg.value); addImg.value = ''; } }, h('option', { value: '' }, '+ Image layer…'), Object.values(store.project.assets).filter((a) => a.kind === 'image' && !a.internal).map((a) => h('option', { value: a.id }, a.name)));
  body.appendChild(section('Layers', [layers, h('div.row.wrap', { style: { marginTop: '6px' } }, addImg,
    h('button.btn.small', { onclick: () => addShape('rect') }, '▭'), h('button.btn.small', { onclick: () => addShape('ellipse') }, '◯'), h('button.btn.small', { onclick: () => addShape('arrow') }, '➜'),
    h('select', { onchange: (e) => { if (e.target.value) addShape('sticker', e.target.value); e.target.value = ''; } }, h('option', { value: '' }, 'Sticker…'), STICKERS.map((s) => h('option', { value: s }, s))))], { key: 'is-layers' }));
  body.appendChild(section('Document', [
    field('Name', textInput(d.name, (v) => updDoc('Rename doc', (dd) => (dd.name = v || dd.name)))),
    field('Background', h('div.row', selectEl({ transparent: 'Transparent', color: 'Color' }, d.background === 'transparent' ? 'transparent' : 'color', (v) => updDoc('Background', (dd) => (dd.background = v === 'transparent' ? 'transparent' : '#ffffff'))), d.background !== 'transparent' ? colorInput(d.background, (v) => updDoc('Background', (dd) => (dd.background = v))) : null)),
    field('Crop aspect', selectEl({ free: 'Free', orig: 'Original', '1:1': '1:1', '4:5': '4:5', '16:9': '16:9', '9:16': '9:16', '4:3': '4:3', '3:2': '3:2' }, cropAspect, (v) => { cropAspect = v; if (v !== 'free') applyAspect(v); setTool('crop'); })),
    h('div.row.wrap', h('button.btn.small', { onclick: () => setTool('crop') }, '⌗ Crop'), h('button.btn.small', { onclick: () => updDoc('Reset crop', (dd) => { dd.crop = { x: 0, y: 0, w: dd.width, h: dd.height }; dd.rotate90 = 0; dd.flipH = dd.flipV = false; }) }, 'Reset crop/rotate')),
  ], { key: 'is-doc' }));
  const L = d.layers.find((l) => l.id === selLayer);
  if (tool === 'brush') body.appendChild(section('Cleanup Brush', [
    field('Brush size', h('div.row', h('input', { type: 'range', min: 4, max: 300, value: brush.size, oninput: (e) => (brush.size = Number(e.target.value)) }))),
    h('div.small.muted', 'Paint over blemishes/objects, then apply. The fix is added as a separate “Retouch” layer you can hide or delete.'),
    h('div.row', { style: { marginTop: '6px' } }, h('button.btn.small.primary', { onclick: applyCleanup }, 'Apply cleanup'), h('button.btn.small', { onclick: () => { brush.mask = null; drawNow(); } }, 'Clear mask')),
  ], { key: 'is-brush' }));
  if (!L) return;
  const ref = (key, fxId) => ({ docId: d.id, clipId: L.id, key, fxId });
  body.appendChild(section('Layer', [
    propRow(ref('x'), { label: 'Position X', min: -4000, max: 4000, step: 1, def: 0 }, refreshers),
    propRow(ref('y'), { label: 'Position Y', min: -4000, max: 4000, step: 1, def: 0 }, refreshers),
    propRow(ref('scaleX'), { label: 'Scale', min: 1, max: 400, step: 0.5, def: 100 }, refreshers),
    propRow(ref('rotation'), { label: 'Rotation', min: -180, max: 180, step: 0.1, def: 0 }, refreshers),
    propRow(ref('opacity'), { label: 'Opacity', min: 0, max: 100, step: 1, def: 100 }, refreshers),
    field('Blend mode', selectEl(Object.fromEntries(Object.keys(BLEND_MODES).map((k) => [k, k])), L.blend, (v) => updLayer('Blend mode', (l) => (l.blend = v)))),
    L.type === 'text' ? textInput(L.text.content, (v) => { updLayer('Edit text', (l) => (l.text.content = v)); clearTextCache(L.id); }, { multiline: true, live: true }) : null,
    L.type === 'text' ? field('Text color', colorInput(L.text.color, (v) => { updLayer('Text color', (l) => (l.text.color = v)); clearTextCache(L.id); })) : null,
    L.type === 'text' ? field('Size', numInput(L.text.size, (v) => { updLayer('Text size', (l) => (l.text.size = v)); clearTextCache(L.id); }, { step: 1 })) : null,
    L.type === 'shape' && L.shape.kind !== 'sticker' ? field('Fill', colorInput(L.shape.fill, (v) => { updLayer('Fill', (l) => (l.shape.fill = v)); clearTextCache(L.id); })) : null,
  ], { key: 'is-layer' }));
  // adjustments (effects on this layer)
  const fx = (type) => L.effects.find((f) => f.type === type);
  const ensureFx = (type, label) => updLayer(label, (l) => { if (!l.effects.find((f) => f.type === type)) l.effects.push(newEffect(type)); });
  const adj = [];
  const color = fx('color');
  if (color) for (const k of ['exposure', 'brightness', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'temperature', 'tint', 'vibrance', 'saturation']) { const pd = { exposure: [-4, 4, 0.01], saturation: [0, 200, 1] }[k] || [-100, 100, 1]; adj.push(propRow(ref(k, color.id), { label: k[0].toUpperCase() + k.slice(1), min: pd[0], max: pd[1], step: pd[2], def: k === 'saturation' ? 100 : 0 }, refreshers)); }
  else adj.push(h('button.btn.small', { onclick: () => ensureFx('color', 'Add adjustments') }, '+ Light & color sliders'));
  const sh = fx('sharpen'), bl = fx('gaussianBlur'), vg = fx('vignette'), lut = fx('lut');
  adj.push(h('hr.sep'));
  if (sh) adj.push(propRow(ref('amount', sh.id), { label: 'Sharpen', min: 0, max: 300, step: 1, def: 60 }, refreshers)); else adj.push(h('button.btn.small', { onclick: () => ensureFx('sharpen', 'Sharpen') }, '+ Sharpen'));
  if (bl) adj.push(propRow(ref('radius', bl.id), { label: 'Blur', min: 0, max: 100, step: 0.5, def: 8 }, refreshers)); else adj.push(h('button.btn.small', { onclick: () => ensureFx('gaussianBlur', 'Blur') }, '+ Blur'));
  if (vg) adj.push(propRow(ref('amount', vg.id), { label: 'Vignette', min: -100, max: 100, step: 1, def: 40 }, refreshers)); else adj.push(h('button.btn.small', { onclick: () => ensureFx('vignette', 'Vignette') }, '+ Vignette'));
  adj.push(field('Filter (LUT)', selectEl({ '': 'None', ...LUT_PRESETS }, lut ? lut.data.preset : '', (v) => updLayer('Filter', (l) => { const f = l.effects.find((x) => x.type === 'lut'); if (!v) { l.effects = l.effects.filter((x) => x.type !== 'lut'); return; } if (f) f.data.preset = v; else { const n = newEffect('lut'); n.data.preset = v; l.effects.push(n); } }))));
  if (lut) adj.push(propRow(ref('intensity', lut.id), { label: 'Filter strength', min: 0, max: 100, step: 1, def: 100 }, refreshers));
  body.appendChild(section('Adjustments', adj, { key: 'is-adj' }));
  if (L.type === 'image') body.appendChild(section('AI', [
    h('button.btn.ai.small', { onclick: async () => { toast('Removing background…'); try { await removeBackgroundFor(L.id, { docId: d.id, log: (m) => console.log(m) }); toast('Background removed — toggle “AI Cutout” in the stack to compare', 'ok'); } catch (e) { toast(e.message, 'err'); } } }, '✂️ Remove background'),
    fx('cutout') ? h('div.row', { style: { marginTop: '6px' } }, h('label.chk', h('input', { type: 'checkbox', checked: fx('cutout').enabled, onchange: (e) => updLayer('Toggle cutout', (l) => (l.effects.find((f) => f.type === 'cutout').enabled = e.target.checked)) }), 'AI Cutout enabled'), h('button.btn.small', { onclick: () => updLayer('Remove cutout', (l) => (l.effects = l.effects.filter((f) => f.type !== 'cutout'))) }, 'Remove')) : null,
    fx('cutout') ? propRow(ref('feather', fx('cutout').id), { label: 'Edge feather', min: 0, max: 20, step: 0.5, def: 1 }, refreshers) : null,
  ], { key: 'is-ai' }));
}
function updDocLayer(id, label, fn) { updDoc(label, (d) => { const l = d.layers.find((x) => x.id === id); if (l) fn(l); }); }
function moveLayer(id, dir) { updDoc('Reorder layers', (d) => { const i = d.layers.findIndex((l) => l.id === id), j = i + dir; if (j < 0 || j >= d.layers.length) return; [d.layers[i], d.layers[j]] = [d.layers[j], d.layers[i]]; }); }
function addImageLayer(assetId) { const id = uid('clp'); const a = store.project.assets[assetId]; ensureRuntime(a); updDoc('Add image layer', (d) => { const l = newClip('image', { assetId, name: a.name, duration: 1 }); l.id = id; l.fit = 'none'; const s = Math.min(1, (d.width * 0.6) / a.width, (d.height * 0.6) / a.height); l.props.scaleX.v = Math.round(s * 100); d.layers.push(l); }); selLayer = id; }
function addShape(kind, emoji) { const id = uid('clp'); updDoc('Add shape', (d) => { const s = Math.round(Math.min(d.width, d.height) / 4); const l = newClip('shape', { name: kind === 'sticker' ? `Sticker ${emoji}` : kind, duration: 1, shape: { kind, emoji, w: kind === 'arrow' ? s * 1.6 : s, h: kind === 'arrow' ? s * 0.6 : s } }); l.id = id; d.layers.push(l); }); selLayer = id; }
function applyAspect(v) { updDoc('Crop aspect', (d) => { const ar = v === 'orig' ? d.width / d.height : (() => { const [a, b] = v.split(':').map(Number); return a / b; })(); let w = d.width, hh = w / ar; if (hh > d.height) { hh = d.height; w = hh * ar; } d.crop = { x: Math.round((d.width - w) / 2), y: Math.round((d.height - hh) / 2), w: Math.round(w), h: Math.round(hh) }; }); }

async function applyCleanup() {
  const d = doc(); if (!d || !brush.mask) { toast('Paint over the area to clean first'); return; }
  toast('Cleaning up…');
  const full = renderDocFull(d, 1);
  const patch = inpaint(full, brush.mask);
  if (!patch) { toast('Nothing painted', 'err'); return; }
  const a = await assetFromCanvas(patch, `${d.name}-retouch.png`, { internal: true });
  const id = uid('clp');
  store.commit('Cleanup retouch', (p) => { p.assets[a.id] = a; const dd = p.imageDocs[d.id]; const l = newClip('image', { assetId: a.id, name: 'Retouch', duration: 1 }); l.id = id; l.fit = 'none'; dd.layers.push(l); });
  brush.mask = null; selLayer = id; toast('Retouch layer added', 'ok'); refreshAll();
}

async function exportDoc(type) {
  const d = doc(); if (!d) return;
  const out = renderDocOutput(d, 1);
  if (type === 'image/jpeg') { const c = canvas(out.width, out.height); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(out, 0, 0); c.toBlob((b) => downloadBlob(b, `${d.name}.jpg`), type, 0.92); }
  else out.toBlob((b) => downloadBlob(b, `${d.name}.png`), type);
  toast(`Exported ${out.width}×${out.height}`, 'ok');
}
async function saveToBin(toTimeline) {
  const d = doc(); if (!d) return;
  const out = renderDocOutput(d, 1);
  const a = await assetFromCanvas(out, `${d.name} (edit).png`);
  store.commit('Save image edit', (p) => { p.assets[a.id] = a; if (p.imageDocs[d.id].outputAssetId && p.assets[p.imageDocs[d.id].outputAssetId]) {} p.imageDocs[d.id].outputAssetId = a.id; });
  if (toTimeline) { addAssetClip(a.id, null, store.ui.time); toast('Added to timeline at the playhead', 'ok'); }
}

/** Freeze the current program frame into a new image doc. */
export async function freezeFrame(captureFrame) {
  const c = await captureFrame(1);
  const a = await assetFromCanvas(c, `Frame ${store.ui.time.toFixed(2)}s.png`);
  store.commit('Freeze frame', (p) => (p.assets[a.id] = a));
  await openAsset(a.id);
}
export function showImageStudio() { refreshAll(); }
export { modal };
