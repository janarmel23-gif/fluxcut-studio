// Program monitor: real-time canvas preview, transform gizmo, safe zones, zoom/pan,
// preview-resolution scaling and the J-K-L transport.
import { h, clamp, fmtTC, rafThrottle, canvas, deg2rad, downloadBlob } from '../core/util.js';
import { store } from '../core/store.js';
import { val, setVal } from '../core/keyframes.js';
import { projectDuration, clipEnd, isVisual } from '../core/model.js';
import { renderFrame, clipGeometry, clipMatrix, applyM, invertM, trackEntries, clearTextCache, clipPointMapper } from '../engine/renderer.js';
import { onFrameReady } from '../engine/frames.js';
import { initViewerTools, drawTools, toolDown, toolCursor, activeTool } from './viewerTools.js';
import { onVideoFrame, mediaEvents } from '../engine/media.js';
import { transport } from '../engine/playback.js';
import { ASPECTS } from '../core/defs.js';
import { withoutEffects } from '../core/clipExtras.js';
import { selectEl, toast } from './common.js';
import { bindPreviewScale, reportFrame, markPreviewManual } from './deviceCheck.js';
import { initClipToolbar, toolbarSpace } from './clipToolbar.js';
import { t as tr } from '../core/i18n.js';
import { applyMotion, straighten, pathKeyTimes, movePathKey, removePathKey, samplePath } from '../core/motionPath.js';

let stage, out, ovl, octx, tcEl, durEl, playBtn, shuttleEl, emptyEl, zoomSel;
let pan = { x: 0, y: 0 }, disp = { s: 1, ox: 0, oy: 0 }, gizmoDrag = null;
/** Smart guides shown while dragging (project px): { x } vertical, { y } horizontal. */
let guides = [];
const GUIDE = '#ff3ea5';

const START_FORMATS = [
  ['YouTube', '16:9 video', '16:9', '▶', 'import'], ['Shorts · Reels · TikTok', '9:16 vertical', '9:16', '📱', 'import'],
  ['Square post', '1:1', '1:1', '◼', 'import'], ['Slideshow', 'photos + music', '16:9', '🖼', 'photos'], ['Screen recording', 'tutorial / demo', '16:9', '🖥', 'record'],
];
export function initViewer(el) {
  out = h('canvas.out'); ovl = h('canvas.ovl'); octx = ovl.getContext('2d');
  emptyEl = h('div.viewer-empty',
    h('div', { style: { fontSize: '40px' } }, '🎬'), h('h2', 'Start your edit'),
    h('div.muted', 'What are you making? Pick a format — or just drop videos, photos or music anywhere.'),
    h('div.start-formats', START_FORMATS.map(([name, sub, aspect, ic, next]) => h('button.start-fmt', { title: `${name}: ${sub}`, onclick: () => {
      if (store.project.settings.aspect !== aspect) { const [w, hh] = ASPECTS[aspect]; store.commit(`Format: ${name}`, (p) => { p.settings.aspect = aspect; p.settings.width = w; p.settings.height = hh; }); }
      document.dispatchEvent(next === 'record' ? new CustomEvent('fc:record', { detail: { kind: 'screen' } }) : new CustomEvent('fc:import'));
      toast(next === 'photos' ? `${name}: choose your photos — each one shows for 5 s (change it in the Inspector)` : `${name} · ${aspect}`);
    } }, h('div.ic', { style: { aspectRatio: aspect.replace(':', '/') } }, ic), h('b', name), h('span', sub)))),
    h('div.row', { style: { marginTop: '6px' } },
      h('button.btn.primary', { onclick: () => document.dispatchEvent(new CustomEvent('fc:import')) }, '⬆ Import media'),
      h('button.btn', { onclick: () => document.dispatchEvent(new CustomEvent('fc:add-text')) }, '𝐓 Add text'),
      h('button.btn', { onclick: () => document.dispatchEvent(new CustomEvent('fc:demo')) }, '✨ Load demo media'),
      h('button.btn', { title: 'Ready-made edits with frames and titles to replace', onclick: () => import('./designPicker.js').then((m) => m.openTemplatesPicker()) }, '🧩 Start from a template'),
      h('button.btn.ai', { title: 'Give the AI team a folder of videos, photos and music: watch them edit it', onclick: () => import('./agentStudio.js').then((m) => m.openFolderAutoEdit()) }, '📁 Auto-edit a folder'),
      h('button.btn.ai', { onclick: () => document.dispatchEvent(new CustomEvent('fc:tab', { detail: 'ai' })) }, '🤖 AI Auto-Edit')),
    h('div.recent-strip'));
  stage = h('div.viewer-stage', out, ovl, emptyEl);
  tcEl = h('span.tc', '00:00:00:00'); durEl = h('span.tc.dur', '/ 00:00:00:00');
  playBtn = h('button.ibtn.play', { title: 'Play/Pause (Space)', onclick: () => transport.toggle() }, '▶');
  shuttleEl = h('span.shuttle-ind');
  const res = selectEl({ 'r1': 'Full', 'r0.5': '1/2', 'r0.25': '1/4' }, 'r' + store.ui.previewScale, (v) => { markPreviewManual(); store.setUI({ previewScale: Number(v.slice(1)) }); layout(); });
  // the device check (and playback watchdog) can change the preview resolution too
  bindPreviewScale((s) => { if (store.ui.previewScale === s) return; store.setUI({ previewScale: s }); res.value = 'r' + s; layout(); });
  res.title = 'Preview resolution';
  zoomSel = selectEl({ 'z0': 'Fit', 'z0.25': '25%', 'z0.5': '50%', 'z1': '100%', 'z2': '200%' }, 'z0', (v) => { store.ui.viewerZoom = Number(v.slice(1)); pan = { x: 0, y: 0 }; layout(); });
  zoomSel.title = 'Viewer zoom (wheel to zoom, middle-drag to pan)';
  const aspect = selectEl(Object.fromEntries(Object.keys(ASPECTS).map((k) => [k, k])), store.project.settings.aspect, (v) => setAspect(v));
  aspect.title = 'Sequence aspect ratio';
  store.on('project', () => { if (aspect.value !== store.project.settings.aspect) aspect.value = store.project.settings.aspect; });
  const bar = h('div.viewer-bar',
    tcEl, durEl,
    h('div.transport',
      h('button.ibtn', { title: 'Go to start (Home)', onclick: () => transport.seek(0) }, '⏮'),
      h('button.ibtn', { title: 'Previous frame (←)', onclick: () => transport.step(-1) }, '◀|'),
      h('button.ibtn', { title: 'Shuttle reverse (J)', onclick: () => transport.shuttle(-1) }, '◀◀'),
      playBtn,
      h('button.ibtn', { title: 'Shuttle forward (L)', onclick: () => transport.shuttle(1) }, '▶▶'),
      h('button.ibtn', { title: 'Next frame (→)', onclick: () => transport.step(1) }, '|▶'),
      h('button.ibtn', { title: 'Go to end (End)', onclick: () => transport.seek(projectDuration(store.project)) }, '⏭'),
      h('button.ibtn' + (store.ui.loop ? '.on' : ''), { title: 'Loop (in/out if set)', onclick: (e) => { store.setUI({ loop: !store.ui.loop }); e.currentTarget.classList.toggle('on', store.ui.loop); } }, '🔁')),
    shuttleEl,
    h('button.ibtn', { title: 'Safe zones (\')', onclick: (e) => { store.setUI({ safeZones: !store.ui.safeZones }); e.currentTarget.classList.toggle('on', store.ui.safeZones); } }, '⊞'),
    h('button.ibtn', { title: 'Snapshot current frame (PNG)', onclick: snapshot }, '📷'),
    h('button.ibtn', { title: 'Freeze frame → Image Studio', onclick: () => document.dispatchEvent(new CustomEvent('fc:freeze')) }, '🖼'),
    aspect, res, zoomSel,
    h('button.ibtn', { title: 'Fullscreen', onclick: () => stage.requestFullscreen?.() }, '⛶'));
  el.append(stage, bar);
  initClipToolbar(stage, () => layout()); // v2: floating clip toolbar above the picture
  new ResizeObserver(() => layout()).observe(stage);
  stage.addEventListener('wheel', (e) => { e.preventDefault(); const z = store.ui.viewerZoom || disp.s / (store.ui.previewScale); store.ui.viewerZoom = clamp(z * (e.deltaY < 0 ? 1.15 : 1 / 1.15), 0.05, 8); zoomSel.value = ''; layout(); }, { passive: false });
  stage.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' && pinchDown(e)) return; onDown(e); });
  stage.addEventListener('pointermove', pinchMove);
  for (const ev of ['pointerup', 'pointercancel']) addEventListener(ev, (e) => { vTouches.delete(e.pointerId); if (vTouches.size < 2) vPinch = null; });
  stage.style.touchAction = 'none';
  // drop media from the media bin onto the picture: into a frame under the pointer, else added at the playhead (v2.2)
  stage.addEventListener('dragover', (e) => { if (![...e.dataTransfer.types].includes('fc/asset')) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; const r = stage.getBoundingClientRect(); dropHover = pickClipAt(e.clientX - r.left, e.clientY - r.top); if (!dropHover?.frame) dropHover = null; drawOverlay(); });
  stage.addEventListener('dragleave', () => { dropHover = null; drawOverlay(); });
  stage.addEventListener('drop', (e) => {
    const aid = e.dataTransfer.getData('fc/asset'); if (!aid) return; e.preventDefault();
    const r = stage.getBoundingClientRect(), c = pickClipAt(e.clientX - r.left, e.clientY - r.top); dropHover = null;
    import('../core/frames.js').then((F) => { if (c?.frame && F.fillFrame(c.id, aid)) { store.select([c.id]); toast('Frame filled. Use Fit in frame on the toolbar to zoom or slide the picture', 'ok', 3500); } else import('../core/ops.js').then((ops) => ops.addAssetClip(aid, null, store.ui.time)); });
    drawOverlay();
  });
  stage.addEventListener('pointermove', onHover);
  stage.addEventListener('dblclick', () => { store.ui.viewerZoom = 0; pan = { x: 0, y: 0 }; zoomSel.value = 'z0'; layout(); });

  onVideoFrame(() => { if (!store.ui.playing) requestRender(); });
  onFrameReady(() => { if (!store.ui.playing) requestRender(); }); // an exact WebCodecs frame arrived
  initViewerTools({ toScreen, toProj, redraw: () => drawOverlay(), scale: () => disp.s, out: () => out, stageRect: () => stage.getBoundingClientRect(), clipAt: pickClipAt });
  mediaEvents.on('updated', () => requestRender());
  store.on('project', () => { layout(); });
  store.on('time', () => { renderNow(); updateTC(); });
  // a web font finished loading (e.g. Fredoka the first time): redraw titles with it
  document.fonts?.addEventListener?.('loadingdone', () => { clearTextCache(); renderNow(); });
  store.on('selection', () => drawOverlay());
  store.on('ui', (patch) => { if (patch && 'compare' in patch) requestRender(); if (patch && 'playing' in patch) { playBtn.textContent = store.ui.playing ? '❚❚' : '▶'; shuttleEl.textContent = store.ui.playing && transport.rate !== 1 ? `${transport.rate}×` : ''; } drawOverlay(); });
  document.fonts?.ready.then(() => requestRender());
  layout();
}

function setAspect(a) {
  const [w, hh] = ASPECTS[a];
  store.commit(`Aspect ${a}`, (p) => { p.settings.aspect = a; p.settings.width = w; p.settings.height = hh; });
  toast(`Sequence set to ${a} (${w}×${hh}). Use AI → Auto-Reframe to track subjects.`);
}

function layout() {
  const p = store.project, { width: W, height: H } = p.settings;
  const sw = stage.clientWidth, sh = stage.clientHeight; if (!sw || !sh) return;
  const ps = store.ui.previewScale;
  const cw = Math.round(W * ps), ch = Math.round(H * ps);
  if (out.width !== cw || out.height !== ch) { out.width = cw; out.height = ch; }
  const top = toolbarSpace(); // room for the clip toolbar when a clip is selected
  const fit = Math.min((sw - 24) / W, (sh - 24 - top) / H);
  const s = store.ui.viewerZoom ? store.ui.viewerZoom : fit;
  disp = { s, ox: (sw - W * s) / 2 + pan.x, oy: top + (sh - top - H * s) / 2 + pan.y };
  Object.assign(out.style, { width: W * s + 'px', height: H * s + 'px', left: disp.ox + 'px', top: disp.oy + 'px' });
  ovl.width = sw * devicePixelRatio; ovl.height = sh * devicePixelRatio; ovl.style.width = sw + 'px'; ovl.style.height = sh + 'px';
  emptyEl.classList.toggle('hidden', Object.keys(p.clips).length > 0 || (p.timelines?.length || 0) > 1 || !!p.nav?.length);
  renderNow(); updateTC();
}

const requestRender = rafThrottle(() => renderNow());
export { requestRender };
function renderNow() {
  if (!out || store.ui.exporting || document.body.classList.contains('ws-image')) return;
  const t0 = store.ui.playing ? performance.now() : 0;
  renderFrame(out, store.project, store.ui.time, { playing: store.ui.playing });
  if (store.ui.compare) drawBefore();
  if (t0) reportFrame(performance.now() - t0);
  drawOverlay();
}
// ── before / after split: left of the line is the frame without clip effects ──
let beforeCv = null, beforeOf = null, beforeProj = null;
function drawBefore() {
  if (beforeOf !== store.project) { beforeOf = store.project; beforeProj = withoutEffects(store.project); }
  if (!beforeCv) beforeCv = document.createElement('canvas');
  if (beforeCv.width !== out.width || beforeCv.height !== out.height) { beforeCv.width = out.width; beforeCv.height = out.height; }
  renderFrame(beforeCv, beforeProj, store.ui.time, { playing: store.ui.playing });
  const x = out.getContext('2d'), sx = Math.round(out.width * (store.ui.compareX ?? 0.5));
  x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.drawImage(beforeCv, 0, 0, sx, out.height, 0, 0, sx, out.height); x.restore();
}
function drawCompareLine() {
  if (!store.ui.compare || !octx) return;
  const p = store.project.settings, [x0, y0] = toScreen(-p.width / 2 + p.width * (store.ui.compareX ?? 0.5), -p.height / 2), y1 = y0 + p.height * disp.s;
  octx.save(); octx.strokeStyle = '#fff'; octx.lineWidth = 2; octx.shadowColor = 'rgba(0,0,0,0.6)'; octx.shadowBlur = 4; octx.beginPath(); octx.moveTo(x0, y0); octx.lineTo(x0, y1); octx.stroke();
  octx.fillStyle = '#fff'; octx.beginPath(); octx.arc(x0, (y0 + y1) / 2, 9, 0, 7); octx.fill(); octx.fillStyle = '#222'; octx.font = 'bold 11px Inter'; octx.textAlign = 'center'; octx.textBaseline = 'middle'; octx.fillText('⇔', x0, (y0 + y1) / 2);
  octx.shadowBlur = 0; octx.font = '11px Inter'; octx.fillStyle = 'rgba(0,0,0,0.55)'; octx.fillRect(x0 - 62, y0 + 6, 56, 18); octx.fillRect(x0 + 6, y0 + 6, 48, 18); octx.fillStyle = '#fff'; octx.fillText('Before', x0 - 34, y0 + 15); octx.fillText('After', x0 + 30, y0 + 15);
  octx.restore();
}
function compareDown(e, sx) {
  if (!store.ui.compare) return false;
  const p = store.project.settings, [lx] = toScreen(-p.width / 2 + p.width * (store.ui.compareX ?? 0.5), 0);
  if (Math.abs(sx - lx) > 12) return false;
  const r = stage.getBoundingClientRect();
  const mv = (ev) => { const [X] = toProj(ev.clientX - r.left, 0); store.ui.compareX = clamp((X + p.width / 2) / p.width, 0, 1); renderNow(); };
  const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); };
  addEventListener('pointermove', mv); addEventListener('pointerup', up); return true;
}
function updateTC() {
  const p = store.project;
  tcEl.textContent = fmtTC(store.ui.time, p.settings.fps);
  durEl.textContent = '/ ' + fmtTC(projectDuration(p), p.settings.fps);
}

// ── overlay: safe zones + gizmo ──────────────────────────────────────
const toScreen = (x, y) => { const p = store.project.settings; return [disp.ox + (x + p.width / 2) * disp.s, disp.oy + (y + p.height / 2) * disp.s]; };
const toProj = (sx, sy) => { const p = store.project.settings; return [(sx - disp.ox) / disp.s - p.width / 2, (sy - disp.oy) / disp.s - p.height / 2]; };

function gizmoClip() {
  const c = store.primaryClip; if (!c || !isVisual(c) || c.type === 'adjustment') return null;
  const t = store.ui.time; if (t < c.start || t >= clipEnd(c)) return null;
  const tr = store.project.tracks.find((x) => x.id === c.trackId); if (!tr || tr.hidden) return null;
  return c;
}
function corners(c) {
  const p = store.project, t = store.ui.time, local = t - c.start;
  const env = { project: p, assets: p.assets, W: p.settings.width, H: p.settings.height, scale: 1, beats: [] };
  const g = clipGeometry(c, local, env);
  const M = clipMatrix(c, t, env, g), Mi = invertM(M); // includes parent clips / null objects
  const map = (g.rx || g.ry || g.z) ? clipPointMapper(c, t, env, g) : (lx, ly) => applyM(M, lx, ly); // 3D: outline follows the perspective
  const x0 = -g.cw / 2 + g.cx, y0 = -g.ch / 2 + g.cy, x1 = x0 + g.cw, y1 = y0 + g.ch;
  const sy = Math.max(0.05, Math.hypot(M[2], M[3]));
  return { g, pts: [map(x0, y0), map(x1, y0), map(x1, y1), map(x0, y1)], center: map(g.ax, g.ay), rotH: map((x0 + x1) / 2, y0 - 40 / sy), inv: (px, py) => applyM(Mi, px, py), box: [x0, y0, x1, y1] };
}

let dropHover = null;
/** Empty frames: a dashed outline and a hint (on the monitor only, never exported). Smart guides while dragging. */
function drawFrameHints() {
  const p = store.project, t = store.ui.time;
  for (const c of Object.values(p.clips)) {
    if (!c.frame || (!c.frame.placeholder && c !== dropHover) || t < c.start || t >= clipEnd(c)) continue;
    if (p.tracks.find((x) => x.id === c.trackId)?.hidden) continue;
    const { pts } = corners(c); const S = pts.map(([x, y]) => toScreen(x, y));
    const cx = S.reduce((a, q) => a + q[0], 0) / 4, cy = S.reduce((a, q) => a + q[1], 0) / 4;
    octx.save(); octx.strokeStyle = c === dropHover ? GUIDE : 'rgba(255,255,255,0.55)'; octx.lineWidth = c === dropHover ? 3 : 1.5; octx.setLineDash(c === dropHover ? [] : [6, 5]);
    octx.beginPath(); S.forEach(([x, y], i) => (i ? octx.lineTo(x, y) : octx.moveTo(x, y))); octx.closePath(); octx.stroke(); octx.setLineDash([]);
    if (c.frame.placeholder) { octx.fillStyle = 'rgba(255,255,255,0.75)'; octx.font = '600 12px Inter'; octx.textAlign = 'center'; octx.fillText(tr(c === dropHover ? 'Drop to fill' : '＋ Drop a photo or video'), cx, cy + 4); }
    octx.restore();
  }
  if (!guides.length) return;
  const W = p.settings.width, H = p.settings.height;
  octx.save(); octx.strokeStyle = GUIDE; octx.lineWidth = 1;
  for (const gd of guides) {
    const [a, b] = gd.x != null ? [toScreen(gd.x, -H / 2), toScreen(gd.x, H / 2)] : [toScreen(-W / 2, gd.y), toScreen(W / 2, gd.y)];
    octx.beginPath(); octx.moveTo(a[0], a[1]); octx.lineTo(b[0], b[1]); octx.stroke();
  }
  octx.restore();
}
/** Edges and centres to snap to: the frame's, and every other visible clip's (project px). */
function snapTargets(skip) {
  const p = store.project, W = p.settings.width, H = p.settings.height, xs = [-W / 2, 0, W / 2], ys = [-H / 2, 0, H / 2];
  for (const tr of p.tracks) {
    if (tr.kind === 'audio' || tr.hidden) continue;
    for (const e of trackEntries(p, tr, store.ui.time)) {
      const o = e.kind === 'single' ? e.clip : e.b; if (o.id === skip.id || o.type === 'adjustment' || store.ui.selection.has(o.id)) continue;
      const b = bbox(corners(o).pts); if (b.r - b.l >= W - 1 && b.b - b.t >= H - 1) continue;
      xs.push(b.l, (b.l + b.r) / 2, b.r); ys.push(b.t, (b.t + b.b) / 2, b.b);
    }
  }
  return { xs, ys };
}
const bbox = (pts) => ({ l: Math.min(...pts.map((q) => q[0])), r: Math.max(...pts.map((q) => q[0])), t: Math.min(...pts.map((q) => q[1])), b: Math.max(...pts.map((q) => q[1])) });
/** Nearest snap of any of the moving lines onto a target, within thr. */
function snapAxis(lines, targets, thr) { let best = null; for (const m of lines) for (const t of targets) { const d = t - m; if (Math.abs(d) < thr && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, t }; } return best; }

function drawOverlay() {
  if (!octx) return;
  const dpr = devicePixelRatio; octx.setTransform(dpr, 0, 0, dpr, 0, 0); octx.clearRect(0, 0, ovl.width, ovl.height);
  drawFrameHints(); drawMotionHint(); drawPath();
  const p = store.project.settings;
  if (store.ui.safeZones) {
    const rect = (f, col, dash) => { const [x0, y0] = toScreen(-p.width * f / 2, -p.height * f / 2); octx.strokeStyle = col; octx.setLineDash(dash); octx.strokeRect(x0, y0, p.width * f * disp.s, p.height * f * disp.s); octx.setLineDash([]); };
    octx.lineWidth = 1; rect(0.9, 'rgba(255,255,255,0.55)', [6, 4]); rect(0.8, 'rgba(34,211,238,0.6)', [3, 3]);
    const [cx, cy] = toScreen(0, 0); octx.strokeStyle = 'rgba(255,255,255,0.5)'; octx.beginPath(); octx.moveTo(cx - 12, cy); octx.lineTo(cx + 12, cy); octx.moveTo(cx, cy - 12); octx.lineTo(cx, cy + 12); octx.stroke();
    if (p.height > p.width) { // social UI zones
      octx.fillStyle = 'rgba(244,114,182,0.12)';
      const [ax, ay] = toScreen(-p.width / 2, p.height / 2 - p.height * 0.2); octx.fillRect(ax, ay, p.width * disp.s, p.height * 0.2 * disp.s);
      const [bx, by] = toScreen(p.width / 2 - p.width * 0.16, -p.height * 0.15); octx.fillRect(bx, by, p.width * 0.16 * disp.s, p.height * 0.45 * disp.s);
      octx.fillStyle = 'rgba(244,114,182,0.8)'; octx.font = '10px Inter'; octx.fillText('platform UI', ax + 6, ay + 14);
    }
  }
  const tool = activeTool();
  const c = tool === 'pen' || tool === 'pick' ? null : gizmoClip();
  drawCompareLine();
  if (!c) { drawTools(octx); return; }
  const { pts, rotH, center } = corners(c);
  const S = pts.map(([x, y]) => toScreen(x, y));
  octx.strokeStyle = '#8b7cf6'; octx.lineWidth = 1.5; octx.beginPath(); S.forEach(([x, y], i) => (i ? octx.lineTo(x, y) : octx.moveTo(x, y))); octx.closePath(); octx.stroke();
  octx.fillStyle = '#fff'; octx.strokeStyle = '#8b7cf6';
  for (const [x, y] of S) { octx.beginPath(); octx.rect(x - 5, y - 5, 10, 10); octx.fill(); octx.stroke(); }
  if (c.type === 'text') for (const [x, y] of sideHandles(S)) { octx.beginPath(); octx.roundRect ? octx.roundRect(x - 4, y - 11, 8, 22, 4) : octx.rect(x - 4, y - 11, 8, 22); octx.fill(); octx.stroke(); }
  const [rx, ry] = toScreen(...rotH); const top = [(S[0][0] + S[1][0]) / 2, (S[0][1] + S[1][1]) / 2];
  octx.beginPath(); octx.moveTo(top[0], top[1]); octx.lineTo(rx, ry); octx.stroke();
  octx.beginPath(); octx.arc(rx, ry, 6, 0, 7); octx.fill(); octx.stroke();
  const [cx, cy] = toScreen(...center); octx.beginPath(); octx.arc(cx, cy, 4, 0, 7); octx.stroke();
  drawTools(octx);
}

/** Middle of the left and right edges of the box (screen points): drag them to set a text box's width. */
const sideHandles = (S) => [[(S[0][0] + S[3][0]) / 2, (S[0][1] + S[3][1]) / 2], [(S[1][0] + S[2][0]) / 2, (S[1][1] + S[2][1]) / 2]];
function hitGizmo(sx, sy) {
  const c = gizmoClip(); if (!c) return null;
  const k = corners(c);
  const S = k.pts.map(([x, y]) => toScreen(x, y));
  const [rx, ry] = toScreen(...k.rotH);
  if (Math.hypot(sx - rx, sy - ry) < 9) return { c, mode: 'rotate', k };
  for (let i = 0; i < 4; i++) if (Math.abs(sx - S[i][0]) < 8 && Math.abs(sy - S[i][1]) < 8) return { c, mode: 'scale', corner: i, k };
  if (c.type === 'text') { const sh = sideHandles(S); for (let i = 0; i < 2; i++) if (Math.abs(sx - sh[i][0]) < 9 && Math.abs(sy - sh[i][1]) < 14) return { c, mode: 'width', side: i, k }; }
  const [px, py] = toProj(sx, sy); const [lx, ly] = k.inv(px, py);
  const [x0, y0, x1, y1] = k.box;
  if (lx >= x0 && lx <= x1 && ly >= y0 && ly <= y1) return { c, mode: 'move', k };
  return null;
}

function pickClipAt(sx, sy) { // topmost visual clip under the cursor
  const p = store.project, [px, py] = toProj(sx, sy);
  for (const tr of p.tracks) {
    if (tr.kind === 'audio' || tr.hidden) continue;
    for (const e of trackEntries(p, tr, store.ui.time)) {
      const c = e.kind === 'single' ? e.clip : e.b; if (c.type === 'adjustment') continue;
      const local = store.ui.time - c.start;
      const env = { project: p, assets: p.assets, W: p.settings.width, H: p.settings.height, scale: 1, beats: [] };
      const g = clipGeometry(c, local, env);
      const [lx, ly] = applyM(invertM(clipMatrix(c, store.ui.time, env, g)), px, py);
      if (Math.abs(lx - g.cx) <= g.cw / 2 && Math.abs(ly - g.cy) <= g.ch / 2) return c;
    }
  }
  return null;
}

function onHover(e) {
  if (gizmoDrag) return;
  const r = stage.getBoundingClientRect(); const cur = toolCursor(e.clientX - r.left, e.clientY - r.top);
  if (cur) { stage.style.cursor = cur; return; }
  if (pathHit(e.clientX - r.left, e.clientY - r.top)) { stage.style.cursor = 'move'; stage.title = tr('Drag to move this point of the path · Alt+click to remove it'); return; } stage.title = '';
  const hit = activeTool() === 'pen' ? null : hitGizmo(e.clientX - r.left, e.clientY - r.top);
  stage.style.cursor = !hit ? 'default' : hit.mode === 'move' ? 'move' : hit.mode === 'rotate' ? 'grab' : hit.mode === 'width' ? 'ew-resize' : 'nwse-resize';
}

// two-finger pinch zoom + pan on touch screens
const vTouches = new Map(); let vPinch = null;
function pinchDown(e) {
  vTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (vTouches.size < 2) return false;
  if (store.inGesture) store.cancelGesture();
  const [a, b] = [...vTouches.values()];
  vPinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, z: store.ui.viewerZoom || disp.s, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, pan: { ...pan } };
  return true;
}
function pinchMove(e) {
  if (!vTouches.has(e.pointerId)) return;
  vTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (!vPinch || vTouches.size < 2) return;
  const [a, b] = [...vTouches.values()];
  const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
  store.ui.viewerZoom = clamp(vPinch.z * (d / vPinch.d), 0.05, 8);
  pan = { x: vPinch.pan.x + (a.x + b.x) / 2 - vPinch.mx, y: vPinch.pan.y + (a.y + b.y) / 2 - vPinch.my };
  layout();
}

function onDown(e) {
  const r = stage.getBoundingClientRect(); const sx = e.clientX - r.left, sy = e.clientY - r.top;
  if (motionRec?.armed && e.button === 0) { startMotionRecord(e, r); return; }
  if (e.button === 0 && pathDown(e, sx, sy, r)) return;
  if (e.button === 1 || e.altKey && e.button === 0 && !hitGizmo(sx, sy)) {
    const p0 = { ...pan }, x0 = e.clientX, y0 = e.clientY;
    const mv = (ev) => { if (vPinch) return; pan = { x: p0.x + ev.clientX - x0, y: p0.y + ev.clientY - y0 }; layout(); };
    const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); };
    addEventListener('pointermove', mv); addEventListener('pointerup', up); return;
  }
  if (e.button === 0 && compareDown(e, sx)) return;
  if (e.button === 0 && toolDown(e, sx, sy, r)) return;
  let hit = hitGizmo(sx, sy);
  if (!hit) { const c = pickClipAt(sx, sy); if (c) { store.select([c.id]); hit = hitGizmo(sx, sy); } else { store.clearSelection(); return; } }
  if (!hit) return;
  if (store.project.tracks.find((t) => t.id === hit.c.trackId)?.locked) return;
  const c = hit.c, local = store.ui.time - c.start;
  const P = c.props; const v0 = { x: val(P.x, local), y: val(P.y, local), sx: val(P.scaleX, local), sy: val(P.scaleY, local), rot: val(P.rotation, local) };
  const [px0, py0] = toProj(sx, sy);
  const center = hit.k.center;
  const d0 = Math.hypot(px0 - center[0], py0 - center[1]); const a0 = Math.atan2(py0 - center[1], px0 - center[0]);
  store.beginGesture(hit.mode === 'move' ? 'Move' : hit.mode === 'rotate' ? 'Rotate' : hit.mode === 'width' ? 'Text box width' : 'Scale');
  const bc = (hit.k.box[0] + hit.k.box[2]) / 2; // box center in the clip's own units: both sides move together around it
  const snapT = hit.mode === 'move' && !c.parentId ? snapTargets(c) : null, box0 = bbox(hit.k.pts); // smart guides (v2.2)
  gizmoDrag = true;
  const mv = (ev) => {
    if (vPinch) return;
    const [px, py] = toProj(ev.clientX - r.left, ev.clientY - r.top);
    store.commit('Transform', (p) => {
      const cl = p.clips[c.id]; const lt = store.ui.time - cl.start;
      if (hit.mode === 'move') {
        let nx = v0.x + px - px0, ny = v0.y + py - py0;
        guides = [];
        if (!ev.shiftKey && store.ui.snapping && snapT) { // edges and centres line up with the frame and the other layers
          const dx = nx - v0.x, dy = ny - v0.y, thr = 7 / disp.s;
          const bx = snapAxis([box0.l + dx, (box0.l + box0.r) / 2 + dx, box0.r + dx], snapT.xs, thr); if (bx) { nx += bx.d; guides.push({ x: bx.t }); }
          const by = snapAxis([box0.t + dy, (box0.t + box0.b) / 2 + dy, box0.b + dy], snapT.ys, thr); if (by) { ny += by.d; guides.push({ y: by.t }); }
        }
        setVal(cl.props.x, lt, Math.round(nx * 10) / 10); setVal(cl.props.y, lt, Math.round(ny * 10) / 10);
      } else if (hit.mode === 'width') {
        const [lx] = hit.k.inv(px, py); // pointer in the clip's own units (rotation and scale undone)
        const minW = (cl.text.size || 60) * 1.2;
        cl.text.boxW = Math.round(Math.max(minW, Math.abs(lx - bc) * 2));
      } else if (hit.mode === 'scale') {
        const f = Math.hypot(px - center[0], py - center[1]) / Math.max(1, d0);
        setVal(cl.props.scaleX, lt, Math.round(v0.sx * f * 10) / 10);
        if (!cl.uniform) setVal(cl.props.scaleY, lt, Math.round(v0.sy * f * 10) / 10);
      } else {
        let a = v0.rot + ((Math.atan2(py - center[1], px - center[0]) - a0) * 180) / Math.PI;
        if (ev.shiftKey) a = Math.round(a / 15) * 15;
        setVal(cl.props.rotation, lt, Math.round(a * 10) / 10);
      }
    });
  };
  const up = () => { gizmoDrag = null; guides = []; removeEventListener('pointermove', mv); removeEventListener('pointerup', up); store.endGesture(); drawOverlay(); };
  addEventListener('pointermove', mv); addEventListener('pointerup', up);
}

// ── Create an Animation (v2.3): record a layer's path while dragging it, with the video playing ──
let motionRec = null;
/** Arm recording for a clip: the next drag on the picture records its path. Esc cancels. */
export function armMotionRecord(clipId) {
  const c = store.project.clips[clipId]; if (!c || !isVisual(c)) { toast('Select a photo, video, title or sticker first'); return false; }
  motionRec = { clipId, armed: true, samples: [] }; stage.style.cursor = 'crosshair';
  const t = store.ui.time; if (t < c.start || t >= clipEnd(c) - 0.1) store.setTime(c.start);
  const esc = (e) => { if (e.key === 'Escape' && motionRec?.armed) { motionRec = null; stage.style.cursor = ''; drawOverlay(); toast('Recording cancelled'); } if (!motionRec?.armed) removeEventListener('keydown', esc, true); };
  addEventListener('keydown', esc, true);
  drawOverlay(); return true;
}
export const motionArmed = () => !!motionRec;
function startMotionRecord(e, r) {
  const c = store.project.clips[motionRec.clipId]; if (!c) { motionRec = null; return; }
  const live = () => store.project.clips[c.id];
  const local = store.ui.time - c.start, orig = { x: structuredClone(c.props.x), y: structuredClone(c.props.y) };
  const v0 = { x: val(c.props.x, local), y: val(c.props.y, local) };
  const [px0, py0] = toProj(e.clientX - r.left, e.clientY - r.top);
  let cur = { x: e.clientX, y: e.clientY, shift: e.shiftKey }, raf = 0, done = false;
  const samples = motionRec.samples = []; motionRec.armed = false; motionRec.active = true;
  const posAt = () => { const [px, py] = toProj(cur.x - r.left, cur.y - r.top); let dx = px - px0, dy = py - py0; if (cur.shift) [dx, dy] = straighten(dx, dy); return [v0.x + dx, v0.y + dy]; };
  // while recording the layer follows the pointer directly (not through history); the result is one undo step
  const sample = () => {
    const cl = live(); if (!cl) return; const [x, y] = posAt(), t = store.ui.time;
    if (!samples.length || t > samples[samples.length - 1].t + 1e-4) samples.push({ t, x, y }); else Object.assign(samples[samples.length - 1], { x, y });
    cl.props.x = { v: x, k: [] }; cl.props.y = { v: y, k: [] }; requestRender();
  };
  const mv = (ev) => { cur = { x: ev.clientX, y: ev.clientY, shift: ev.shiftKey }; };
  const finish = () => {
    if (done) return; done = true;
    cancelAnimationFrame(raf); removeEventListener('pointermove', mv); removeEventListener('pointerup', finish); removeEventListener('pointercancel', finish);
    if (store.ui.playing) transport.pause();
    const cl = live(); motionRec = null; stage.style.cursor = '';
    if (!cl) return;
    cl.props.x = orig.x; cl.props.y = orig.y; // back to the state history knows, then record the path as one step
    if (samples.length < 2 || samples[samples.length - 1].t - samples[0].t < 0.1) { requestRender(); drawOverlay(); toast('Hold the mouse button and keep dragging to record a path'); return; }
    let n = 0; store.commit('Create an Animation', (p) => { n = applyMotion(p.clips[c.id], samples, orig); });
    toast(`🎬 Path recorded: ${(samples[samples.length - 1].t - samples[0].t).toFixed(1)} s, ${n} keyframes. Undo with Ctrl+Z`, 'ok', 4000);
    drawOverlay();
  };
  const loop = () => { if (done) return; sample(); drawOverlay(); if (store.ui.time >= clipEnd(c) - 1 / 60) { finish(); return; } raf = requestAnimationFrame(loop); };
  addEventListener('pointermove', mv); addEventListener('pointerup', finish); addEventListener('pointercancel', finish);
  sample(); transport.play(1); raf = requestAnimationFrame(loop);
}
// ── motion path on the picture (v2.5): the selected layer's Position keyframes as a path with draggable points ──
function pathClip() { const c = gizmoClip(); return c && !c.parentId && (c.props.x.k.length + c.props.y.k.length) >= 2 ? c : null; }
function pathPoints(c) { return pathKeyTimes(c).map((t) => { const [x, y] = toScreen(val(c.props.x, t), val(c.props.y, t)); return { t, x, y }; }); }
function drawPath() {
  const c = pathClip(); if (!c || motionRec) return;
  const pts = samplePath(c, val).map((q) => toScreen(q.x, q.y));
  octx.save(); octx.strokeStyle = 'rgba(255,62,165,0.85)'; octx.lineWidth = 1.5; octx.setLineDash([4, 4]); octx.beginPath();
  pts.forEach(([x, y], i) => (i ? octx.lineTo(x, y) : octx.moveTo(x, y))); octx.stroke(); octx.setLineDash([]);
  const now = store.ui.time - c.start;
  for (const q of pathPoints(c)) { octx.beginPath(); octx.arc(q.x, q.y, Math.abs(q.t - now) < 1 / 60 ? 6 : 4.5, 0, Math.PI * 2); octx.fillStyle = Math.abs(q.t - now) < 1 / 60 ? '#fff' : GUIDE; octx.fill(); octx.strokeStyle = '#fff'; octx.lineWidth = 1.5; octx.stroke(); }
  octx.restore();
}
function pathHit(sx, sy) { const c = pathClip(); if (!c || motionRec) return null; const q = pathPoints(c).find((p) => Math.hypot(p.x - sx, p.y - sy) <= 8); return q ? { c, q } : null; }
/** Drag a path point (Alt+click removes it). Returns true when it handled the click. */
function pathDown(e, sx, sy, r) {
  const hit = pathHit(sx, sy); if (!hit) return false;
  const { c, q } = hit;
  if (e.altKey) { store.commit('Remove path point', (p) => removePathKey(p.clips[c.id], q.t)); return true; }
  store.beginGesture('Move path point');
  const mv = (ev) => { const [px, py] = toProj(ev.clientX - r.left, ev.clientY - r.top); store.commit('Move path point', (p) => movePathKey(p.clips[c.id], q.t, Math.round(px * 10) / 10, Math.round(py * 10) / 10)); };
  const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); store.endGesture(); drawOverlay(); };
  addEventListener('pointermove', mv); addEventListener('pointerup', up);
  return true;
}

function drawMotionHint() {
  if (!motionRec) return;
  if (motionRec.armed) {
    octx.save(); const w = stage.clientWidth; octx.fillStyle = '#ff3ea5dd'; octx.beginPath(); octx.roundRect ? octx.roundRect(w / 2 - 180, 58, 360, 30, 15) : octx.rect(w / 2 - 180, 58, 360, 30); octx.fill();
    octx.fillStyle = '#fff'; octx.font = '600 12px Inter'; octx.textAlign = 'center'; octx.fillText(tr('🎬 Drag the layer to record its path (Shift: straight, Esc: cancel)'), w / 2, 77); octx.restore();
  }
  const s = motionRec.samples; if (s.length < 2) return;
  octx.save(); octx.strokeStyle = GUIDE; octx.lineWidth = 2; octx.setLineDash([5, 4]); octx.beginPath();
  s.forEach((q, i) => { const [x, y] = toScreen(q.x, q.y); i ? octx.lineTo(x, y) : octx.moveTo(x, y); }); octx.stroke(); octx.restore();
}

/** For tools outside the viewer (Draw): client px ↔ project px, the stage element, a redraw. */
export const viewerAPI = {
  stage: () => stage,
  fromClient: (cx, cy) => { const r = stage.getBoundingClientRect(); return toProj(cx - r.left, cy - r.top); },
  toScreen: (x, y) => toScreen(x, y),
  scale: () => disp.s,
  redraw: () => drawOverlay(),
};

/** Full-resolution still of the current frame. */
export async function captureFrame(scale = 1) {
  const p = store.project; const c = canvas(p.settings.width * scale, p.settings.height * scale);
  renderFrame(c, p, store.ui.time, { playing: false });
  return c;
}
async function snapshot() {
  const c = await captureFrame(1);
  c.toBlob((b) => downloadBlob(b, `${store.project.name}-${fmtTC(store.ui.time, store.project.settings.fps).replace(/:/g, '-')}.png`), 'image/png');
  toast('Frame saved as PNG', 'ok');
}
