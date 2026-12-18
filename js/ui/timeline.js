// Multi-track timeline: canvas-drawn tracks (thumbnails, waveforms, envelopes, fades,
// transitions, keyframes, markers) + DOM track headers + master meters.
import { h, clamp, fmtTC, dbToGain, gainToDb, rafThrottle } from '../core/util.js';
import { store } from '../core/store.js';
import { mainTrack, onMain, primaryAt, connectSelected } from '../core/connect.js';
import { val, addKey } from '../core/keyframes.js';
import { trackClips, clipEnd, projectDuration, srcTime, maxDuration, clipHasAudio, getTrack, isVisual, srcSpan } from '../core/model.js';
import * as ops from '../core/ops.js';
import { openTextPicker } from './textPicker.js';
import { openThemePicker } from './themePicker.js';
import { openStickerPicker } from './stickerPicker.js';
import { runtime, thumbAt, mediaEvents } from '../engine/media.js';
import { clipGainAt, audio } from '../engine/audio.js';
import { transport } from '../engine/playback.js';
import { contextMenu, promptDlg, toast, modal, selectEl } from './common.js';
import * as TL from '../core/timelines.js';
import { t as tr } from '../core/i18n.js';
import { templatable } from '../core/titleTemplates.js';
import { TRANSITIONS } from '../core/defs.js';
import { openCompound, closeCompound, makeCompound, breakApart, makeMulticam, flattenMulticam, autoSwitch, navPath, angleAt } from '../core/compound.js';
import { targets, setTarget } from './proPanels.js';
import { BUS_DEFS } from '../engine/audiofx.js';
import { filesFromDrop } from './dropFiles.js';
import { LABEL_COLORS, LABEL_NAMES, setLabel, makeAudition, nextTake, finishAudition } from '../core/clipExtras.js';
const fxUI = () => import('./audioFxUI.js');

const RULER = 28;
const COLORS = { video: '#5065e6', image: '#3484d6', audio: '#16946d', text: '#a95ce0', caption: '#c0549e', adjustment: '#c98d2a', shape: '#c9557f', solid: '#6a6a86', compound: '#7d5fd6', multicam: '#c8643a', null: '#6b6f7a' };
const TOOLS = [['select', '⬉', 'Selection (V)'], ['razor', '✂', 'Razor (C)'], ['ripple', '⇤', 'Ripple trim (B)'], ['roll', '⇹', 'Roll edit (N)'], ['slip', '⇿', 'Slip (Y)'], ['slide', '⇆', 'Slide (U): move a clip between its neighbours'], ['hand', '✋', 'Hand (H)']];

let tabsEl, tabsSig = '';
let envTip = null;
/** Volume key time: on a frame when snapping is on, free (millisecond steps) with Alt. */
function keyTime(c, lt, alt) {
  if (alt) return Math.round(lt * 1000) / 1000;
  if (!store.ui.snapping) return lt;
  const fps = store.project.settings.fps || 30; return Math.round((c.start + lt) * fps) / fps - c.start;
}
const fmtKeyT = (t, ms) => (ms ? `${Math.floor(t / 60)}:${(t % 60).toFixed(3).padStart(6, '0')}` : fmtTC(t, store.project.settings.fps));
let root, cv, ctx, scroller, spacer, headsInner, crumb, meterEls = {}, toolBtns = {}, toggles = {};
let drag = null, hover = null, snapLine = null, marquee = null, razorX = null;
const W = () => cv.width / devicePixelRatio, Hh = () => cv.height / devicePixelRatio;
const pps = () => store.ui.pxPerSec;
const tx = (t) => t * pps() - scroller.scrollLeft;
const xt = (x) => (x + scroller.scrollLeft) / pps();

function trackLayout() {
  let y = RULER; const out = [];
  for (const t of store.project.tracks) { out.push({ t, y: y - scroller.scrollTop, h: t.height }); y += t.height; }
  return { rows: out, total: y };
}

let sbBtn = null;
export function initTimeline(el) {
  root = el;
  const bar = h('div.tl-bar',
    h('div.grp', TOOLS.map(([id, ic, tip]) => (toolBtns[id] = h('button.ibtn' + (['roll', 'slip', 'slide', 'hand'].includes(id) ? '.pro-only' : ''), { title: tip, onclick: () => store.setUI({ tool: id }) }, ic)))),
    h('div.grp.simple-only',
      h('button.btn.small.big-act', { title: 'Make royalty-free music that fits your video', onclick: () => document.dispatchEvent(new CustomEvent('fc:command', { detail: 'add upbeat music ' })) }, '🎵 Music'),
      h('button.btn.small.big-act', { title: 'Automatic captions from the speech', onclick: () => document.dispatchEvent(new CustomEvent('fc:command', { detail: 'add captions' })) }, '💬 Captions'),
      h('button.btn.small.big-act', { title: 'Effects, transitions, filters and looks: drag one onto a clip', onclick: () => { document.dispatchEvent(new CustomEvent('fc:tab', { detail: 'library' })); setTimeout(() => [...document.querySelectorAll('.tab-body:not(.hidden) .sect > .hd')].find((e) => /^▼?\s*Effects \(/.test(e.textContent))?.scrollIntoView({ block: 'start' }), 80); } }, '✨ Effects')),
    h('div.grp',
      h('button.ibtn', { title: 'Split at playhead (Ctrl+K)', onclick: () => ops.splitAt() }, '⫼'),
      h('button.ibtn', { title: 'Ripple delete (Shift+Del)', onclick: () => ops.deleteSelected(true) }, '⌫'),
      h('button.ibtn', { title: 'Detach audio (Ctrl+Shift+D)', onclick: () => { const n = ops.detachAudio(); toast(n ? `Detached audio from ${n} clip(s)` : 'Select a video clip with audio'); } }, '🔊↧'),
      h('button.ibtn.pro-only', { title: 'Link / unlink (Ctrl+L)', onclick: () => ops.toggleLink() }, '🔗'),
      h('button.ibtn.pro-only', { title: 'Group (Ctrl+G)', onclick: () => ops.group() }, '▣'),
      h('button.ibtn', { title: 'Add marker (M)', onclick: () => ops.addMarker() }, '◆')),
    h('div.grp',
      (toggles.snapping = h('button.ibtn', { title: 'Snapping (S)', onclick: () => store.setUI({ snapping: !store.ui.snapping }) }, '🧲')),
      (toggles.magnetic = h('button.ibtn.pro-only.mag-switch', { title: 'Standard: clips stay where you put them.\nMagnetic: the main storyline (bottom video track) closes its gaps, and clips on other tracks connect to the clip under them and move with it.', onclick: () => { store.setUI({ magnetic: !store.ui.magnetic }); toast(store.ui.magnetic ? 'Magnetic: B-roll, titles and music connect to the main storyline and move with it' : 'Standard: nothing moves on its own', '', 2500); } }, '⇶ Standard')),
      (toggles.linkedSelection = h('button.ibtn.pro-only', { title: 'Linked selection', onclick: () => store.setUI({ linkedSelection: !store.ui.linkedSelection }) }, '⛓')),
      (toggles.showEnvelopes = h('button.ibtn.pro-only', { title: 'Show volume envelopes / keyframes', onclick: () => store.setUI({ showEnvelopes: !store.ui.showEnvelopes }) }, '〰'))),
    h('div.grp',
      h('button.btn.small.primary.add-text-btn', { title: 'Add text: see every style before you insert it (T)', onclick: openTextPicker }, '𝐓 Add text'),
      h('button.btn.small.add-sticker-btn', { title: 'Stickers: hundreds of moving emoji stickers in groups (Christmas, love, celebrate, reactions…)', onclick: openStickerPicker }, '😊 Stickers'),
      h('button.btn.small.add-theme-btn', { title: 'Themes & backgrounds: Christmas, birthday, wedding and more, as a background, overlay or title card', onclick: openThemePicker }, '🎨 Themes'),
      h('button.btn.small', { title: 'Frames & grids: photos and videos inside shapes, collages, split screens and device mockups', onclick: () => import('./designPicker.js').then((m) => m.openFramesPicker()) }, '📐 Frames'),
      h('button.btn.small', { title: 'Draw on the picture: pen, marker, highlighter, draw-on animation', onclick: () => import('./drawTool.js').then((m) => m.openDraw()) }, '✏ Draw'),
      h('button.btn.small', { title: 'Animated chart: bars, line, pie or donut that grow in', onclick: () => import('./chartDialog.js').then((m) => m.openChartDialog()) }, '📊 Chart'),
      h('button.btn.small', { title: 'Templates: ready-made edits with frames and titles to replace', onclick: () => import('./designPicker.js').then((m) => m.openTemplatesPicker()) }, '🧩 Templates'),
      (sbBtn = h('button.btn.small', { title: 'Scenes: the storyline as cards above the timeline. Drag to reorder whole scenes', onclick: () => import('./storyboard.js').then((m) => sbBtn.classList.toggle('on', m.toggleStoryboard())) }, '🎞 Scenes')),
      h('button.ibtn', { title: 'Add video track', onclick: () => ops.addTrack('video') }, '+V'),
      h('button.ibtn', { title: 'Add an empty text track (a new row). To add words, use 𝐓 Add text', onclick: () => ops.addTrack('text') }, '+T'),
      h('button.ibtn.pro-only', { title: 'Add adjustment track', onclick: () => ops.addTrack('adjustment') }, '+FX'),
      h('button.ibtn', { title: 'Add audio track', onclick: () => ops.addTrack('audio') }, '+A')),
    h('div', { style: { flex: 1 } }),
    h('div.grp.row', h('span.faint.small', 'Zoom'),
      h('button.ibtn', { title: 'Zoom out (-)', onclick: () => zoom(1 / 1.4) }, '−'),
      h('button.ibtn', { title: 'Zoom to fit (\\)', onclick: () => zoomFit() }, '⤢'),
      h('button.ibtn', { title: 'Zoom in (+)', onclick: () => zoom(1.4) }, '+')));
  headsInner = h('div.tl-heads-inner');
  const heads = h('div.tl-heads', headsInner);
  cv = h('canvas'); ctx = cv.getContext('2d');
  spacer = h('div.tl-spacer');
  scroller = h('div.tl-scroll', spacer, cv);
  const meters = buildMeters();
  crumb = h('div.tl-crumb.hidden'); tabsEl = h('div.tl-tabs');
  root.append(bar, tabsEl, crumb, h('div.tl-main', heads, scroller, meters));
  import('./storyboard.js').then((m) => { m.initStoryboard(root, tabsEl); sbBtn?.classList.toggle('on', m.storyboardOn()); }); // v2.2 scene cards
  heads.addEventListener('wheel', (e) => { scroller.scrollTop += e.deltaY; }, { passive: true });

  new ResizeObserver(resize).observe(scroller);
  scroller.addEventListener('scroll', () => { headsInner.style.transform = `translateY(${-scroller.scrollTop}px)`; draw(); });
  scroller.addEventListener('wheel', onWheel, { passive: false });
  cv.addEventListener('pointerdown', onDown);
  cv.addEventListener('pointermove', touchMove);
  cv.addEventListener('pointerup', touchUp); cv.addEventListener('pointercancel', touchUp);
  cv.addEventListener('pointermove', onHover);
  cv.addEventListener('pointerleave', () => { razorX = null; hover = null; draw(); });
  cv.addEventListener('dblclick', onDbl);
  cv.addEventListener('contextmenu', onContext);
  cv.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; dropHint = posInfo(e); draw(); });
  cv.addEventListener('dragleave', () => { dropHint = null; draw(); });
  cv.addEventListener('drop', onDrop);

  store.on('project', () => { renderHeads(); renderCrumb(); renderTabs(); draw(); });
  store.on('timelines', () => { tabsSig = ''; renderTabs(); });
  renderTabs();
  store.on('selection', draw);
  store.on('time', (src) => { if (src === 'play') followPlayhead(); draw(); });
  store.on('ui', (u) => { if (u && 'target' in u) renderHeads(); syncToolbar(); draw(); });
  mediaEvents.on('updated', draw);
  renderHeads(); syncToolbar(); resize();
  meterLoop();
}

let dropHint = null;
const draw = rafThrottle(drawNow);
export const redrawTimeline = draw;

function resize() {
  const r = scroller.getBoundingClientRect();
  cv.width = Math.max(1, (r.width - 0) * devicePixelRatio); cv.height = Math.max(1, r.height * devicePixelRatio);
  cv.style.width = r.width + 'px'; cv.style.height = r.height + 'px';
  cv.style.marginTop = '0px';
  drawNow();
}

function syncToolbar() {
  for (const [id, b] of Object.entries(toolBtns)) b.classList.toggle('on', store.ui.tool === id);
  for (const [k, b] of Object.entries(toggles)) b.classList.toggle('on', !!store.ui[k]);
  toggles.magnetic.textContent = store.ui.magnetic ? '⇶ Magnetic' : '⇶ Standard';
  cv.style.cursor = { razor: 'crosshair', hand: 'grab', slip: 'ew-resize', slide: 'ew-resize', roll: 'col-resize', ripple: 'w-resize' }[store.ui.tool] || 'default';
}

export function zoom(f, anchorT = store.ui.time) {
  const ax = tx(anchorT);
  store.ui.pxPerSec = clamp(pps() * f, 2, 1200);
  updateSpacer();
  scroller.scrollLeft = Math.max(0, anchorT * pps() - ax);
  draw();
}
/** Where time t on a track is on screen (page px), for the AI team's cursors (v2.6). Clamped into the visible timeline. */
export function screenPointAt(t, trackId) {
  if (!scroller) return null; const r = scroller.getBoundingClientRect(); if (!r.width) return null;
  const row = trackId ? root.querySelector(`.th-row[data-track="${trackId}"]`) : null, rr = row?.getBoundingClientRect();
  const x = clamp(r.left + tx(t), r.left + 6, r.right - 6);
  const y = rr && rr.height ? clamp(rr.top + rr.height / 2, r.top + 6, r.bottom - 6) : r.top + Math.min(r.height / 2, 90);
  return { x, y };
}
export function zoomFit() {
  const d = Math.max(5, projectDuration(store.project));
  store.ui.pxPerSec = clamp((W() - 40) / d, 2, 1200); scroller.scrollLeft = 0; updateSpacer(); draw();
}
function followPlayhead() {
  const x = tx(store.ui.time);
  if (x > W() - 40 || x < 0) scroller.scrollLeft = Math.max(0, store.ui.time * pps() - 60);
}
function updateSpacer() {
  const { total } = trackLayoutRaw();
  spacer.style.width = Math.max(W(), (projectDuration(store.project) + 60) * pps()) + 'px';
  spacer.style.height = Math.max(Hh(), total + 120) + 'px';
}
function trackLayoutRaw() { let y = RULER; for (const t of store.project.tracks) y += t.height; return { total: y }; }

function onWheel(e) {
  if (e.ctrlKey || e.metaKey) { e.preventDefault(); const r = cv.getBoundingClientRect(); zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, xt(e.clientX - r.left)); }
  else if (e.altKey) { e.preventDefault(); scroller.scrollLeft += e.deltaY; }
}

/** Tabs: the project's timelines (one open at a time), + for a new one, right-click for more. */
function renderTabs() {
  const p = store.project, list = TL.timelines(p), act = TL.activeTimeline(p);
  const sig = list.map((t) => t.id + t.name).join('|') + '#' + act + '#' + p.settings.aspect;
  if (sig === tabsSig) return; tabsSig = sig;
  tabsEl.classList.toggle('pro-only', list.length < 2);
  tabsEl.replaceChildren(...list.map((t) => h('button.tl-tab' + (t.id === act ? '.on' : ''), {
    title: t.id === act ? `${t.name} (open) · right-click for more` : `Open ${t.name} · right-click for more`,
    onclick: () => TL.openTimeline(t.id),
    ondblclick: () => t.id === act && timelineMenu(t.id, null),
    oncontextmenu: (e) => { e.preventDefault(); timelineMenu(t.id, e); },
  }, '🎞 ' + t.name, t.id === act ? h('span.faint', ' ' + p.settings.aspect) : null)),
  h('button.tl-tab.add', { title: 'New timeline (e.g. a 9:16 cut of the same media)', onclick: () => newTimelineDlg() }, '+'));
}
export function newTimelineDlg() {
  const name = h('input', { value: `Timeline ${TL.timelines().length + 1}`, style: { width: '100%' } });
  let aspect = store.project.settings.aspect in TL.ASPECTS ? store.project.settings.aspect : '16:9';
  const pick = selectEl({ '16:9': '16:9 landscape (YouTube)', '9:16': '9:16 vertical (Shorts, Reels, TikTok)', '1:1': '1:1 square', '4:5': '4:5 portrait (feed)', '4:3': '4:3', '21:9': '21:9 cinema' }, aspect, (v) => { aspect = v; });
  modal('New timeline', h('div', h('p.small.dim', 'A timeline is a separate edit using the same media: for example a 16:9 cut and a 9:16 cut. Switch with the tabs above the timeline.'),
    h('label.small', 'Name'), name, h('label.small', { style: { display: 'block', marginTop: '8px' } }, 'Frame'), pick),
  [{ label: 'Cancel' }, { label: 'Create', primary: true, onClick: () => { TL.newTimeline({ name: name.value.trim() || undefined, aspect }); toast('New timeline open: drag media in, or switch back with the tabs', 'ok', 2500); } }]);
}
function timelineMenu(id, e) {
  const act = TL.activeTimeline(), r = e ? { x: e.clientX, y: e.clientY } : (() => { const b = tabsEl.querySelector('.on').getBoundingClientRect(); return { x: b.left, y: b.bottom }; })();
  const run = (fn) => { try { fn(); } catch (err) { toast(err.message, 'err'); } };
  contextMenu(r.x, r.y, [
    { label: 'Open', disabled: id === act, action: () => TL.openTimeline(id) },
    { label: 'Rename…', action: async () => { const n = await promptDlg('Timeline name', TL.timelineName(id)); if (n) TL.renameTimeline(id, n.trim()); } },
    { label: 'Duplicate', action: () => { TL.duplicateTimeline(id); toast('Timeline duplicated', 'ok', 1500); } },
    { label: `Put it in “${TL.timelineName(act)}” at the playhead`, disabled: id === act, action: () => run(() => TL.nestTimeline(id)) },
    { label: 'Export this timeline…', action: () => import('./exportDialog.js').then((m) => m.exportDialog('video', id)) },
    '-', { label: 'New timeline…', action: () => newTimelineDlg() },
    { label: 'Delete timeline', disabled: id === act || TL.timelines().length < 2, action: () => run(() => TL.deleteTimeline(id)) },
  ]);
}

/** "Main timeline › Compound 1": shown while editing inside a compound clip. */
let crumbSig = '';
function renderCrumb() {
  const path = navPath(store.project); const sig = path.map((x) => x.id + x.name).join('|');
  if (sig === crumbSig) return; crumbSig = sig;
  crumb.classList.toggle('hidden', !path.length); crumb.innerHTML = '';
  if (!path.length) return;
  crumb.append(h('button.btn.small', { title: 'Back to the parent timeline (Esc)', onclick: () => closeCompound(1) }, '◀ Back'),
    h('a.crumb', { onclick: () => closeCompound(path.length) }, '🎬 ' + TL.timelineName(TL.activeTimeline())),
    ...path.map((x, i) => [h('span.faint', ' › '), i === path.length - 1 ? h('b', '▣ ' + x.name) : h('a.crumb', { onclick: () => closeCompound(path.length - 1 - i) }, '▣ ' + x.name)]).flat(),
    h('span.small.faint', { style: { marginLeft: '10px' } }, 'Editing inside a compound clip: changes show everywhere it is used'));
}

// ── headers ──────────────────────────────────────────────────────────
function renderHeads() {
  const p = store.project;
  headsInner.innerHTML = '';
  headsInner.appendChild(h('div.tl-ruler-spacer', h('span.faint.small', 'Tracks'), h('span', { style: { flex: 1 } }), h('span.tc.dur', { style: { fontSize: '11px' } }, fmtTC(projectDuration(p), p.settings.fps))));
  meterEls = {};
  const kindColor = { video: 'var(--video)', text: 'var(--text-clip)', adjustment: 'var(--adj)', audio: 'var(--audio)' };
  const T = targets(p);
  for (const t of p.tracks) {
    const isA = t.kind === 'audio';
    const upd = (patch, label) => store.commit(label, (pp) => Object.assign(getTrack(pp, t.id), patch));
    const meter = h('div.meter', h('i', { style: { height: '0%' } }));
    meterEls[t.id] = meter.firstChild;
    const row = h('div.th-row' + (store.ui.selectedTrack === t.id ? '.sel' : ''), { style: { height: t.height + 'px' }, 'data-track': t.id },
      h('span.nm' + (t === mainTrack(p) ? '.main' : ''), { style: { background: kindColor[t.kind] }, title: (t === mainTrack(p) ? 'Main storyline: in Magnetic mode clips on other tracks connect to it. ' : '') + 'Double-click to rename', ondblclick: async () => { const n = await promptDlg('Track name', t.name); if (n) upd({ name: n }, 'Rename track'); } }, t.name),
      (() => { const on = isA ? T.a === t.id && T.useA : T.v === t.id && T.useV, cur = isA ? T.a === t.id : T.v === t.id;
        return h('button.tgt' + (on ? '.on' : ''), { title: `Source patch: insert / overwrite edits land on this ${isA ? 'audio' : 'video'} track${cur ? ' (click to switch off)' : ''}`, onclick: () => setTarget(isA ? (cur ? { useA: !T.useA } : { a: t.id, useA: true }) : (cur ? { useV: !T.useV } : { v: t.id, useV: true })) }, isA ? 'A' : 'V'); })(),
      t.bus ? h('span.bus', { title: `Output: ${BUS_DEFS[t.bus]} bus (click for buses)`, onclick: () => fxUI().then((m) => m.openBuses()) }, BUS_DEFS[t.bus]?.[0]) : null,
      h('button.ibtn.l' + (t.locked ? '.on' : ''), { title: 'Lock track', onclick: () => upd({ locked: !t.locked }, 'Lock track') }, t.locked ? '🔒' : '🔓'),
      !isA ? h('button.ibtn' + (t.hidden ? '' : '.on'), { title: 'Toggle visibility', onclick: () => upd({ hidden: !t.hidden }, 'Toggle track visibility') }, t.hidden ? '◌' : '👁') : null,
      h('button.ibtn.m' + (t.muted ? '.on' : ''), { title: isA ? 'Mute' : 'Mute embedded audio', onclick: () => { upd({ muted: !t.muted }, 'Mute track'); audio.updateBuses(store.project); } }, 'M'),
      isA ? h('button.ibtn.s' + (t.solo ? '.on' : ''), { title: 'Solo', onclick: () => { upd({ solo: !t.solo }, 'Solo track'); audio.updateBuses(store.project); } }, 'S') : null,
      isA ? volSlider(t) : h('span', { style: { flex: 1 } }),
      isA ? meter : null);
    row.addEventListener('click', (e) => { if (e.target === row) { store.ui.selectedTrack = t.id; renderHeads(); } });
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      contextMenu(e.clientX, e.clientY, [
        { label: 'Move track up', action: () => ops.moveTrack(t.id, -1) }, { label: 'Move track down', action: () => ops.moveTrack(t.id, 1) },
        '-', { label: 'Height: small', action: () => upd({ height: 40 }, 'Track height') }, { label: 'Height: medium', action: () => upd({ height: isA ? 64 : 58 }, 'Track height') }, { label: 'Height: large', action: () => upd({ height: 110 }, 'Track height') },
        '-', { label: `Track effects…${t.fx?.length ? ` (${t.fx.length})` : ''}`, action: () => fxUI().then((m) => m.openTrackFx(t.id)) },
        ...[['', 'Master'], ...Object.entries(BUS_DEFS)].map(([b, n]) => ({ label: `${(t.bus || '') === b ? '● ' : '○ '}Output → ${n}${b ? ' bus' : ''}`, action: () => fxUI().then((m) => m.setTrackBus(t.id, b)) })),
        '-', { label: 'Close gaps on track', action: () => store.commit('Close gaps', (pp) => ops.compact(pp, t.id)) },
        { label: 'Delete track', action: () => ops.deleteTrack(t.id) },
      ]);
    });
    headsInner.appendChild(row);
  }
  updateSpacer();
}
function volSlider(t) {
  const r = h('input.vol', { type: 'range', min: -40, max: 12, step: 0.5, value: t.gainDb, title: `Track gain ${t.gainDb} dB (dbl-click resets)` });
  r.addEventListener('pointerdown', () => store.beginGesture('Track gain'));
  r.addEventListener('input', () => { store.commit('Track gain', (p) => (getTrack(p, t.id).gainDb = Number(r.value))); r.title = `Track gain ${r.value} dB`; audio.updateBuses(store.project); });
  r.addEventListener('change', () => store.endGesture());
  r.addEventListener('dblclick', () => { store.commit('Reset track gain', (p) => (getTrack(p, t.id).gainDb = 0)); audio.updateBuses(store.project); });
  return r;
}

function buildMeters() {
  const mk = () => h('div.mbar', h('i'), h('b'));
  const L = mk(), R = mk();
  const lufs = h('div.lufs');
  const el = h('div.tl-meters', h('div', 'L  R'), h('div.mbars', L, R), lufs);
  el._L = L; el._R = R; el._lufs = lufs; meterEls.master = el;
  return el;
}
const dbPct = (db) => clamp((db + 60) / 60, 0, 1) * 100;
function meterLoop() {
  const m = audio.meters();
  const el = meterEls.master;
  if (m && el) {
    const playing = store.ui.playing;
    const L = playing ? m.L : -90, R = playing ? m.R : -90;
    el._L.firstChild.style.height = dbPct(L) + '%'; el._R.firstChild.style.height = dbPct(R) + '%';
    el._L.lastChild.style.bottom = dbPct(m.holdL) + '%'; el._R.lastChild.style.bottom = dbPct(m.holdR) + '%';
    el._lufs.innerHTML = `M <b>${m.momentary > -69 ? m.momentary.toFixed(1) : '—'}</b><br>S <b>${m.shortTerm > -69 ? m.shortTerm.toFixed(1) : '—'}</b><br>I <b>${m.integrated > -69 ? m.integrated.toFixed(1) : '—'}</b><br>LUFS`;
    for (const [id, db] of Object.entries(m.tracks || {})) { const i = meterEls[id]; if (i) i.style.height = (playing ? dbPct(db) : 0) + '%'; }
  } else if (el) el._lufs.innerHTML = 'M —<br>S —<br>I —<br>LUFS';
  requestAnimationFrame(meterLoop);
}

// ── drawing ──────────────────────────────────────────────────────────
/** Connected clips: a thin line from the clip's anchor to the main storyline. */
function drawConnections(p, rows) {
  const main = mainTrack(p); const mr = main && rows.find((r) => r.t.id === main.id); if (!mr) return;
  ctx.save(); ctx.lineWidth = 1.5;
  for (const r of rows) {
    if (r === mr) continue;
    for (const c of trackClips(p, r.t.id)) {
      if (!c.connectedTo || !p.clips[c.connectedTo]) continue;
      const x = Math.round(tx(c.start)) + 0.5; if (x < -2 || x > W() + 2) continue;
      const above = r.y < mr.y, y0 = above ? r.y + r.h - 2 : r.y + 1, y1 = above ? mr.y + 1 : mr.y + mr.h - 2;
      ctx.strokeStyle = store.ui.selection.has(c.id) ? '#ffd166' : 'rgba(255,209,102,0.55)';
      ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y1); ctx.stroke();
      ctx.fillStyle = ctx.strokeStyle; ctx.beginPath(); ctx.arc(x, y1, 2.5, 0, 7); ctx.fill();
    }
  }
  ctx.restore();
}
function drawNow() {
  if (!cv) return;
  const p = store.project, dpr = devicePixelRatio, w = W(), hgt = Hh();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#121219'; ctx.fillRect(0, 0, w, hgt);
  const { rows } = trackLayout();
  // track backgrounds
  for (const r of rows) {
    if (r.y + r.h < RULER || r.y > hgt) continue;
    ctx.fillStyle = r.t.kind === 'audio' ? '#141a18' : '#16161f'; ctx.fillRect(0, r.y, w, r.h);
    ctx.fillStyle = '#23232f'; ctx.fillRect(0, r.y + r.h - 1, w, 1);
    if (r.t.locked) { ctx.fillStyle = 'rgba(255,255,255,0.025)'; for (let x = -r.h; x < w; x += 14) { ctx.save(); ctx.beginPath(); ctx.rect(0, r.y, w, r.h); ctx.clip(); ctx.fillRect(x, r.y, 4, r.h); ctx.restore(); } }
  }
  // in/out shading
  if (p.inPoint != null || p.outPoint != null) {
    const a = tx(p.inPoint ?? 0), b = tx(p.outPoint ?? projectDuration(p));
    ctx.fillStyle = 'rgba(139,124,246,0.07)'; ctx.fillRect(a, RULER, b - a, hgt);
  }
  // beat markers (faint lines)
  for (const m of p.markers) if (m.type === 'beat') { const x = tx(m.time); if (x < -2 || x > w + 2) continue; ctx.fillStyle = 'rgba(34,211,238,0.10)'; ctx.fillRect(x, RULER, 1, hgt); }
  // clips
  ctx.save(); ctx.beginPath(); ctx.rect(0, RULER, w, hgt - RULER); ctx.clip();
  for (const r of rows) {
    if (r.y + r.h < RULER || r.y > hgt) continue;
    for (const c of trackClips(p, r.t.id)) {
      const x0 = tx(c.start), x1 = tx(clipEnd(c));
      if (x1 < -4 || x0 > w + 4) continue;
      drawClipBox(c, x0, x1, r.y + 1, r.h - 3, r.t);
    }
  }
  drawConnections(p, rows);
  if (dropHint && dropHint.row) { ctx.strokeStyle = '#22d3ee'; ctx.lineWidth = 2; ctx.setLineDash([5, 4]); ctx.strokeRect(tx(dropHint.t), dropHint.row.y + 2, 80, dropHint.row.h - 5); ctx.setLineDash([]); }
  ctx.restore();
  if (!Object.keys(p.clips).length) { // empty state: say what to do
    ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = 'rgba(200,200,220,0.38)'; ctx.font = '600 15px Inter';
    const cy = RULER + Math.min(hgt - RULER, 260) / 2;
    ctx.fillText(tr('Drag videos, photos or music here'), w / 2, cy - 10); ctx.font = '12px Inter'; ctx.fillStyle = 'rgba(200,200,220,0.3)';
    ctx.fillText(tr('or drop files anywhere in the window · ✨ Ctrl+J to ask for anything'), w / 2, cy + 12); ctx.restore();
  }
  if (envTip) { // volume key readout while dragging
    ctx.save(); ctx.font = '600 11px Inter'; const tw = ctx.measureText(envTip.text).width + 12, bx = clamp(envTip.x + 12, 2, w - tw - 2), by = Math.max(RULER + 2, envTip.y - 26);
    ctx.fillStyle = 'rgba(10,10,16,0.92)'; ctx.fillRect(bx, by, tw, 18); ctx.fillStyle = '#ffd166'; ctx.fillText(envTip.text, bx + 6, by + 13); ctx.restore();
  }
  drawRuler(w);
  if (marquee) { ctx.fillStyle = 'rgba(139,124,246,0.12)'; ctx.strokeStyle = '#8b7cf6'; ctx.lineWidth = 1; const r = norm(marquee); ctx.fillRect(r.x, r.y, r.w, r.h); ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w, r.h); }
  if (snapLine != null) { ctx.fillStyle = '#facc15'; ctx.fillRect(tx(snapLine) - 0.5, RULER, 1, hgt); }
  if (razorX != null && store.ui.tool === 'razor') { ctx.fillStyle = '#ef4444'; ctx.fillRect(razorX, RULER, 1, hgt); }
  // playhead
  const px = tx(store.ui.time);
  ctx.fillStyle = '#ff4d6d'; ctx.fillRect(px - 0.5, 0, 1.5, hgt);
  ctx.beginPath(); ctx.moveTo(px - 6, 0); ctx.lineTo(px + 6, 0); ctx.lineTo(px + 6, 12); ctx.lineTo(px, 18); ctx.lineTo(px - 6, 12); ctx.closePath(); ctx.fill();
}
const norm = (m) => ({ x: Math.min(m.x0, m.x1), y: Math.min(m.y0, m.y1), w: Math.abs(m.x1 - m.x0), h: Math.abs(m.y1 - m.y0) });

function drawRuler(w) {
  const p = store.project, fps = p.settings.fps;
  ctx.fillStyle = '#191922'; ctx.fillRect(0, 0, w, RULER); ctx.fillStyle = '#2a2a38'; ctx.fillRect(0, RULER - 1, w, 1);
  const steps = [1 / fps, 2 / fps, 5 / fps, 10 / fps, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  const major = steps.find((s) => s * pps() >= 80) || 600;
  const minor = major / 5;
  const t0 = Math.floor(xt(0) / minor) * minor;
  ctx.font = '10px "Roboto Mono", monospace'; ctx.textBaseline = 'top';
  for (let t = t0; tx(t) < w; t += minor) {
    const x = Math.round(tx(t)) + 0.5; const isMaj = Math.abs(t / major - Math.round(t / major)) < 1e-6;
    ctx.fillStyle = isMaj ? '#6a6a7e' : '#3a3a4a'; ctx.fillRect(x, isMaj ? 14 : 20, 1, isMaj ? 14 : 8);
    if (isMaj && t >= 0) { ctx.fillStyle = '#8a8aa0'; ctx.fillText(major < 1 ? fmtTC(t, fps).slice(3) : fmtTC(t, fps).slice(0, 8), x + 3, 3); }
  }
  for (const m of p.markers) {
    const x = tx(m.time); if (x < -6 || x > w + 6) continue;
    if (m.type === 'beat') { ctx.fillStyle = '#22d3ee'; ctx.fillRect(x - 0.5, 20, 1.5, 8); continue; }
    ctx.fillStyle = m.color || '#f59e0b'; ctx.beginPath(); ctx.moveTo(x, 26); ctx.lineTo(x - 5, 19); ctx.lineTo(x - 5, 13); ctx.lineTo(x + 5, 13); ctx.lineTo(x + 5, 19); ctx.closePath(); ctx.fill();
    if (store.ui.selectedMarker === m.id) { ctx.strokeStyle = '#fff'; ctx.stroke(); }
    if (m.label) { ctx.fillStyle = '#f5d9a6'; ctx.fillText(m.label, x + 7, 13); }
  }
  for (const cm of p.comments || []) { // review comment pins: a speech bubble, a bar for a range
    const x = tx(cm.t); if (x < -8 || x > w + 8) continue;
    const col = cm.resolved ? '#64748b' : '#38bdf8';
    if (cm.tEnd != null) { ctx.fillStyle = cm.resolved ? 'rgba(100,116,139,0.35)' : 'rgba(56,189,248,0.35)'; ctx.fillRect(x, 4, Math.max(2, tx(cm.tEnd) - x), 3); }
    ctx.fillStyle = col; ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x - 5, 1, 10, 8, 2) : ctx.rect(x - 5, 1, 10, 8); ctx.moveTo(x - 2, 9); ctx.lineTo(x, 12); ctx.lineTo(x + 2, 9); ctx.fill();
    if (store.ui.reviewSel === cm.id) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.stroke(); }
  }
  for (const [t, lab] of [[p.inPoint, '{'], [p.outPoint, '}']]) if (t != null) { ctx.fillStyle = '#8b7cf6'; ctx.font = 'bold 13px Inter'; ctx.fillText(lab, tx(t) - 4, 0); ctx.font = '10px "Roboto Mono", monospace'; }
}

function envY(db, top, hh) { const g = dbToGain(db); return top + hh - Math.sqrt(clamp(g, 0, 2) / 2) * hh; }
function yEnv(y, top, hh) { const u = clamp((top + hh - y) / hh, 0, 1); return clamp(gainToDb(2 * u * u), -60, 6); }

function clipAudioArea(c, y, hh, track) {
  if (c.type === 'audio') return { top: y + 14, h: hh - 16 };
  if (c.type === 'video' && clipHasAudio(store.project, c) && hh > 36) { const ah = Math.round(hh * 0.4); return { top: y + hh - ah, h: ah - 2 }; }
  return null;
}

function drawClipBox(c, x0, x1, y, hh, track) {
  const p = store.project, sel = store.ui.selection.has(c.id);
  const col = (c.label && LABEL_COLORS[c.label]) || COLORS[c.type] || '#555';
  const w = Math.max(2, x1 - x0);
  ctx.save();
  ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x0, y, w, hh, 5) : ctx.rect(x0, y, w, hh); ctx.clip();
  ctx.fillStyle = col; ctx.globalAlpha = c.enabled === false ? 0.35 : 0.9; ctx.fillRect(x0, y, w, hh); ctx.globalAlpha = 1;
  const asset = p.assets[c.assetId];
  // thumbnails
  if ((c.type === 'video' || c.type === 'image') && asset) {
    const ar = clipAudioArea(c, y, hh, track); const th = ar ? ar.top - y - 14 : hh - 14;
    if (th > 10) {
      const r = runtime(asset.id); const tw = th * ((asset.width || 16) / (asset.height || 9));
      if (r && r.thumbs.length) {
        const start = Math.max(x0, 0), end = Math.min(x1, W());
        for (let x = x0 + Math.floor((start - x0) / tw) * tw; x < end; x += tw) {
          const local = (x + tw / 2 - x0) / pps();
          const img = c.type === 'image' ? r.thumbs[0].c : thumbAt(asset.id, srcTime(c, clamp(local, 0, c.duration)));
          if (img) ctx.drawImage(img, x, y + 14, tw, th);
        }
        ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(x0, y + 14, w, th);
      }
    }
  }
  // waveform + envelope
  const ar = clipAudioArea(c, y, hh, track);
  if (ar && asset) {
    const r = runtime(asset.id);
    ctx.fillStyle = c.type === 'audio' ? '#0d3d2e' : 'rgba(10,40,30,0.85)'; ctx.fillRect(x0, ar.top, w, ar.h);
    if (r && r.peaks) {
      const { rate, min, max } = r.peaks; const mid = ar.top + ar.h / 2;
      ctx.fillStyle = c.audio.muted ? '#3d5a50' : '#5ce0b0';
      const xs = Math.max(x0, 0), xe = Math.min(x1, W());
      for (let x = xs; x < xe; x++) {
        const l0 = (x - x0) / pps(), l1 = (x + 1 - x0) / pps();
        const s0 = srcTime(c, l0), s1 = srcTime(c, l1);
        let i0 = Math.floor(Math.min(s0, s1) * rate), i1 = Math.max(i0 + 1, Math.ceil(Math.max(s0, s1) * rate));
        let lo = 0, hi = 0; for (let i = i0; i < i1 && i < min.length; i++) { if (min[i] < lo) lo = min[i]; if (max[i] > hi) hi = max[i]; }
        const g = Math.min(2, clipGainAt(p, c, l0));
        const a = Math.max(0.5, (hi - lo) / 2 * g * ar.h * 0.95);
        ctx.fillRect(x, mid - a, 1, a * 2);
      }
    }
    // fades
    const fi = c.audio.fadeIn * pps(), fo = c.audio.fadeOut * pps();
    ctx.fillStyle = 'rgba(0,0,0,0.38)';
    if (fi > 0) { ctx.beginPath(); ctx.moveTo(x0, ar.top); ctx.lineTo(x0 + fi, ar.top); ctx.lineTo(x0, ar.top + ar.h); ctx.closePath(); ctx.fill(); }
    if (fo > 0) { ctx.beginPath(); ctx.moveTo(x1, ar.top); ctx.lineTo(x1 - fo, ar.top); ctx.lineTo(x1, ar.top + ar.h); ctx.closePath(); ctx.fill(); }
    if (store.ui.showEnvelopes) {
      const vol = c.props.volume;
      ctx.strokeStyle = '#facc15'; ctx.lineWidth = 1.5; ctx.beginPath();
      const xs = Math.max(x0, -2), xe = Math.min(x1, W() + 2);
      for (let x = xs; x <= xe; x += 2) { const yy = envY(val(vol, (x - x0) / pps()), ar.top, ar.h); x === xs ? ctx.moveTo(x, yy) : ctx.lineTo(x, yy); }
      ctx.stroke();
      ctx.fillStyle = '#facc15';
      for (const k of vol.k || []) { const kx = x0 + k.t * pps(), ky = envY(k.v, ar.top, ar.h); ctx.beginPath(); ctx.arc(kx, ky, hover?.envKey === k && hover.clip === c.id ? 5 : 3.5, 0, 7); ctx.fill(); }
      // fade handles
      ctx.fillStyle = '#fff';
      ctx.fillRect(x0 + fi - 4, ar.top, 8, 8); ctx.fillRect(x1 - fo - 4, ar.top, 8, 8);
    }
  }
  // multicam: one band per shot with its camera number
  if (c.type === 'multicam') {
    const mc = p.multicams?.[c.multicamId], sp = Math.max(0.01, c.props.speed.v);
    const bounds = [c.in, ...(c.cuts || []).map((k) => k.t).filter((t) => t > c.in && t < c.in + c.duration * sp), c.in + c.duration * sp];
    for (let i = 0; i < bounds.length - 1; i++) {
      const a = angleAt(c, bounds[i] + 1e-4), xa = x0 + ((bounds[i] - c.in) / sp) * pps(), xb = x0 + ((bounds[i + 1] - c.in) / sp) * pps();
      ctx.fillStyle = `hsla(${(a * 67) % 360},60%,45%,0.55)`; ctx.fillRect(xa, y + 14, xb - xa, hh - 14);
      ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.fillRect(xa, y + 14, 1, hh - 14);
      if (xb - xa > 18) { ctx.font = '700 11px Inter'; ctx.textBaseline = 'middle'; ctx.fillText(String(a + 1), xa + 4, y + 14 + (hh - 14) / 2, xb - xa - 6); }
    }
    void mc;
  }
  // caption preview
  if (c.type === 'caption' && c.caption.words.length) {
    ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.font = '10px Inter';
    for (const wd of c.caption.words) { const wx = x0 + wd.start * pps(); if (wx > x1 || wx < -50 || wx > W()) continue; ctx.fillText(wd.text, wx + 1, y + hh - 6); ctx.fillStyle = 'rgba(255,255,255,0.18)'; ctx.fillRect(wx, y + 16, 1, hh - 18); ctx.fillStyle = 'rgba(255,255,255,0.75)'; }
  }
  // header strip
  ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fillRect(x0, y, w, 14);
  ctx.fillStyle = '#fff'; ctx.font = '600 10.5px Inter'; ctx.textBaseline = 'middle';
  let badges = '';
  if (c.linkId) badges += '🔗'; if (c.groupId) badges += '▣';
  if (c.effects.length) badges += ' fx';
  const sp = c.props.speed; if (sp.k?.length) badges += ' ⏩ramp'; else if (Math.abs(sp.v - 1) > 0.001) badges += ` ${+sp.v.toFixed(2)}x`;
  if (c.reverse) badges += ' ⟲'; if (c.audio.stem && c.audio.stem !== 'full') badges += ` [${c.audio.stem}]`;
  if (c.type === 'video' && c.audio.detached) badges += ' 🔇';
  if (c.takes?.length) badges += ` 🎭${(c.take || 0) + 1}/${c.takes.length}`;
  const label = (c.type === 'text' ? '𝐓 ' + (c.text.content || '').split('\n')[0] : c.type === 'caption' ? '💬 Captions' : c.type === 'adjustment' ? '◐ Adjustment' : c.type === 'compound' ? '▣ ' + c.name : c.type === 'multicam' ? '🎥 ' + c.name : c.type === 'null' ? '⊕ ' + c.name : c.name) + (c.parentId ? ' ⛓' : '') + badges;
  ctx.fillText(label, Math.max(x0, 0) + 5, y + 7.5, Math.max(10, w - 10));
  // keyframe diamonds for selected clip
  if (sel && store.ui.showEnvelopes) {
    const times = new Set();
    for (const [k, pr] of Object.entries(c.props)) if (k !== 'volume' && pr.k) pr.k.forEach((kk) => times.add(kk.t.toFixed(3)));
    for (const fx of c.effects) for (const pr of Object.values(fx.params)) pr.k?.forEach((kk) => times.add(kk.t.toFixed(3)));
    ctx.fillStyle = '#ffd166';
    for (const s of times) { const kx = x0 + Number(s) * pps(); const ky = y + 20; ctx.beginPath(); ctx.moveTo(kx, ky - 4); ctx.lineTo(kx + 4, ky); ctx.lineTo(kx, ky + 4); ctx.lineTo(kx - 4, ky); ctx.closePath(); ctx.fill(); }
  }
  ctx.restore();
  // transition region (centered on cut)
  if (c.transitionIn) {
    const d = c.transitionIn.duration * pps(); const tx0 = x0 - d / 2;
    ctx.save(); ctx.fillStyle = 'rgba(255,255,255,0.22)'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(tx0, y + 2, d, Math.min(hh - 4, 22), 4) : ctx.rect(tx0, y + 2, d, 22); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(tx0, y + 2 + Math.min(hh - 4, 22)); ctx.lineTo(tx0 + d, y + 2); ctx.stroke();
    if (d > 50) { ctx.fillStyle = '#fff'; ctx.font = '9px Inter'; ctx.textBaseline = 'middle'; ctx.fillText(TRANSITIONS[c.transitionIn.type] || '', tx0 + 3, y + 12, d - 6); }
    ctx.restore();
  }
  // outline
  ctx.lineWidth = sel ? 2 : 1; ctx.strokeStyle = sel ? '#ffffff' : 'rgba(0,0,0,0.5)';
  ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x0 + 0.5, y + 0.5, w - 1, hh - 1, 5) : ctx.rect(x0, y, w, hh); ctx.stroke();
  if (hover && hover.clip === c.id && (hover.zone === 'l' || hover.zone === 'r')) { ctx.fillStyle = '#facc15'; ctx.fillRect(hover.zone === 'l' ? x0 : x1 - 3, y, 3, hh); }
}

// ── hit testing ──────────────────────────────────────────────────────
function posInfo(e) {
  const r = cv.getBoundingClientRect(); const x = e.clientX - r.left, y = e.clientY - r.top;
  const t = xt(x); const { rows } = trackLayout();
  const row = rows.find((rw) => y >= rw.y && y < rw.y + rw.h) || null;
  return { x, y, t: Math.max(0, t), row };
}
function hitClip(info) {
  const p = store.project; if (!info.row || info.y < RULER) return null;
  const tr = info.row.t;
  const cs = trackClips(p, tr.id);
  const y = info.row.y + 1, hh = info.row.h - 3;
  // transitions first
  for (const c of cs) if (c.transitionIn) { const d = c.transitionIn.duration * pps(), x0 = tx(c.start) - d / 2; if (info.x >= x0 && info.x <= x0 + d && info.y <= y + 24) return { clip: c, zone: 'trans' }; }
  for (const c of cs) {
    const x0 = tx(c.start), x1 = tx(clipEnd(c));
    const E = coarse() ? 14 : 6, O = coarse() ? 8 : 4; // bigger trim handles for fingers
    if (info.x < x0 - O || info.x > x1 + O) continue;
    const ar = clipAudioArea(c, y, hh, tr);
    if (ar && store.ui.showEnvelopes) {
      const fi = x0 + c.audio.fadeIn * pps(), fo = x1 - c.audio.fadeOut * pps();
      if (Math.abs(info.x - fi) <= 6 && info.y >= ar.top - 2 && info.y <= ar.top + 10) return { clip: c, zone: 'fadeIn' };
      if (Math.abs(info.x - fo) <= 6 && info.y >= ar.top - 2 && info.y <= ar.top + 10) return { clip: c, zone: 'fadeOut' };
      for (const k of c.props.volume.k || []) { const kx = x0 + k.t * pps(), ky = envY(k.v, ar.top, ar.h); if (Math.hypot(info.x - kx, info.y - ky) < 7) return { clip: c, zone: 'envKey', key: k, ar }; }
      if (info.y >= ar.top && info.y <= ar.top + ar.h) {
        const ey = envY(val(c.props.volume, (info.x - x0) / pps()), ar.top, ar.h);
        if (Math.abs(info.y - ey) < 5) return { clip: c, zone: 'env', ar };
      }
    }
    const E2 = Math.min(E, (x1 - x0) / 3);
    if (info.x <= x0 + E2 && info.x >= x0 - O) return { clip: c, zone: 'l' };
    if (info.x >= x1 - E2 && info.x <= x1 + O) return { clip: c, zone: 'r' };
    if (info.x >= x0 && info.x <= x1) return { clip: c, zone: 'body' };
  }
  return null;
}
function hitComment(info) {
  if (info.y > 13) return null;
  return (store.project.comments || []).find((c) => Math.abs(tx(c.t) - info.x) < (coarse() ? 10 : 6)) || null;
}
function hitMarker(info) {
  if (info.y > RULER) return null;
  return store.project.markers.find((m) => m.type !== 'beat' && Math.abs(tx(m.time) - info.x) < (coarse() ? 12 : 6)) || null;
}

function onHover(e) {
  if (drag) return;
  const info = posInfo(e);
  const hit = hitClip(info);
  hover = hit ? { clip: hit.clip.id, zone: hit.zone, envKey: hit.key } : null;
  const tool = store.ui.tool;
  if (tool === 'razor') { razorX = snapX(info.t, null).x; }
  let cur = { razor: 'crosshair', hand: 'grab', slip: 'ew-resize', roll: 'col-resize' }[tool] || 'default';
  if (tool === 'select' || tool === 'ripple') {
    if (hit?.zone === 'l' || hit?.zone === 'r') cur = tool === 'ripple' ? 'w-resize' : 'ew-resize';
    else if (hit?.zone === 'fadeIn' || hit?.zone === 'fadeOut') cur = 'ew-resize';
    else if (hit?.zone === 'envKey') cur = 'move';
    else if (hit?.zone === 'env') cur = 'ns-resize';
    else if (hit?.zone === 'body') cur = 'grab';
  }
  if (info.y < RULER) cur = 'text';
  cv.style.cursor = cur;
  draw();
}

// ── snapping ─────────────────────────────────────────────────────────
function snapTargets(excludeIds) {
  const p = store.project, s = [store.ui.time, 0];
  for (const c of Object.values(p.clips)) if (!excludeIds?.has(c.id)) s.push(c.start, clipEnd(c));
  for (const m of p.markers) s.push(m.time);
  if (p.inPoint != null) s.push(p.inPoint); if (p.outPoint != null) s.push(p.outPoint);
  return s;
}
function snapX(t, exclude, extraTimes) {
  const fps = store.project.settings.fps;
  if (!store.ui.snapping) return { t: Math.round(t * fps) / fps, x: tx(Math.round(t * fps) / fps), snapped: null };
  const targets = snapTargets(exclude); const thr = 8 / pps();
  let best = null;
  for (const s of targets) { const d = Math.abs(s - t); if (d < thr && (!best || d < best.d)) best = { d, s }; }
  const out = best ? best.s : Math.round(t * fps) / fps;
  return { t: out, x: tx(out), snapped: best ? best.s : null };
}
/** best snap delta for a set of edge times moved by dt */
function snapDelta(edges, dt, exclude) {
  if (!store.ui.snapping) return { dt, line: null };
  const targets = snapTargets(exclude), thr = 8 / pps();
  let best = null;
  for (const e of edges) for (const s of targets) { const d = s - (e + dt); if (Math.abs(d) < thr && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, s }; }
  return best ? { dt: dt + best.d, line: best.s } : { dt, line: null };
}

// ── touch gestures: pinch-zoom, two-finger / empty-area pan, long-press menu ──
const coarse = () => matchMedia('(pointer: coarse)').matches;
const touchPts = new Map(); let pinch = null, lpTimer = 0, lpStart = null;
function touchDown(e) {
  touchPts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  clearTimeout(lpTimer);
  if (touchPts.size === 2) {
    if (drag) { drag = null; snapLine = null; marquee = null; store.cancelGesture(); } // a second finger turns any drag into a pinch
    const [a, b] = [...touchPts.values()]; const r = cv.getBoundingClientRect();
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, pps: pps(), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, t: xt((a.x + b.x) / 2 - r.left), st: scroller.scrollTop };
    return true;
  }
  if (touchPts.size > 2) return true;
  lpStart = { x: e.clientX, y: e.clientY };
  lpTimer = setTimeout(() => { // long press = right-click
    if (!lpStart || touchPts.size !== 1) return;
    if (drag && drag.type !== 'scrub') { drag = null; snapLine = null; store.cancelGesture(); } // long press never moves clips
    navigator.vibrate?.(15);
    onContext({ preventDefault() {}, clientX: lpStart.x, clientY: lpStart.y }); lpStart = null; draw();
  }, 550);
  return false;
}
function touchMove(e) {
  if (e.pointerType !== 'touch' || !touchPts.has(e.pointerId)) return;
  touchPts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (lpStart && Math.hypot(e.clientX - lpStart.x, e.clientY - lpStart.y) > 9) { clearTimeout(lpTimer); lpStart = null; }
  if (!pinch || touchPts.size < 2) return;
  const [a, b] = [...touchPts.values()]; const r = cv.getBoundingClientRect();
  const d = Math.hypot(a.x - b.x, a.y - b.y) || 1, mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  store.ui.pxPerSec = clamp(pinch.pps * (d / pinch.d), 2, 1200); updateSpacer();
  scroller.scrollLeft = Math.max(0, pinch.t * pps() - (mx - r.left));
  scroller.scrollTop = pinch.st - (my - pinch.my);
  draw();
}
function touchUp(e) {
  if (e.pointerType !== 'touch') return;
  touchPts.delete(e.pointerId); clearTimeout(lpTimer); lpStart = null;
  if (touchPts.size < 2) pinch = null;
}

// ── pointer interactions ─────────────────────────────────────────────
function onDown(e) {
  if (e.button === 2) return;
  try { cv.setPointerCapture(e.pointerId); } catch {}
  const touch = e.pointerType === 'touch';
  if (touch && touchDown(e)) return;
  const info = posInfo(e), p = store.project, tool = store.ui.tool;
  if (tool === 'hand' || e.button === 1) { drag = { type: 'pan', x: e.clientX, y: e.clientY, sl: scroller.scrollLeft, st: scroller.scrollTop }; return bindDrag(); }
  if (info.y < RULER) {
    const cm = hitComment(info);
    if (cm) { store.setTime(cm.t); store.setUI({ reviewSel: cm.id }); document.dispatchEvent(new CustomEvent('fc:tab', { detail: 'review' })); return; }
    const mk = hitMarker(info);
    if (mk) { store.ui.selectedMarker = mk.id; store.beginGesture('Move marker'); drag = { type: 'marker', id: mk.id }; return bindDrag(); }
    if (store.ui.playing) transport.pause();
    store.setTime(snapX(info.t, null).t); drag = { type: 'scrub' }; return bindDrag();
  }
  const hit = hitClip(info);
  const locked = hit && getTrack(p, hit.clip.trackId)?.locked;
  if (tool === 'razor') {
    if (hit && !locked) { const t = snapX(info.t, null).t; if (e.shiftKey) ops.splitAt(t, true); else { store.select([hit.clip.id]); ops.splitAt(t); } }
    return;
  }
  if (!hit && touch) { // fingers pan on empty space (marquee needs a mouse)
    store.clearSelection(); drag = { type: 'pan', x: e.clientX, y: e.clientY, sl: scroller.scrollLeft, st: scroller.scrollTop }; return bindDrag();
  }
  if (!hit) {
    if (!e.shiftKey && !e.ctrlKey) store.clearSelection();
    drag = { type: 'marquee', base: new Set(store.ui.selection) }; marquee = { x0: info.x, y0: info.y, x1: info.x, y1: info.y };
    return bindDrag();
  }
  const c = hit.clip;
  if (!store.ui.selection.has(c.id)) { if (e.shiftKey || e.ctrlKey) store.toggleSelect(c.id); else store.select([c.id]); }
  else if (e.ctrlKey) { store.toggleSelect(c.id); return; }
  if (locked) return;
  const orig = {}; for (const cl of store.selectedClips) orig[cl.id] = structuredClone(cl);
  orig[c.id] = structuredClone(c);
  const base = { x: info.x, y: info.y, t: info.t, clip: c.id, orig, trackIdx: p.tracks.findIndex((t) => t.id === c.trackId) };
  if (hit.zone === 'trans') { store.select([c.id]); drag = { type: 'trans', ...base }; store.beginGesture('Transition duration'); return bindDrag(); }
  if (hit.zone === 'fadeIn' || hit.zone === 'fadeOut') { drag = { type: hit.zone, ...base }; store.beginGesture('Audio fade'); return bindDrag(); }
  if (hit.zone === 'envKey') {
    if (e.altKey) { store.commit('Delete volume key', (pp) => { const cl = pp.clips[c.id]; cl.props.volume.k = cl.props.volume.k.filter((k) => !(Math.abs(k.t - hit.key.t) < 1e-6)); if (!cl.props.volume.k.length) cl.props.volume.v = hit.key.v; }); return; }
    drag = { type: 'envKey', keyT: hit.key.t, ar: hit.ar, ...base }; store.beginGesture('Move volume key'); return bindDrag();
  }
  if (hit.zone === 'env') {
    const x0 = tx(c.start);
    if (e.ctrlKey || e.metaKey || e.altKey) {
      const lt = keyTime(c, (info.x - x0) / pps(), false); const db = yEnv(info.y, hit.ar.top, hit.ar.h);
      store.beginGesture('Add volume key');
      store.commit('Add volume key', (pp) => addKey(pp.clips[c.id].props.volume, lt, Math.round(db * 10) / 10));
      drag = { type: 'envKey', keyT: lt, ar: hit.ar, ...base }; return bindDrag();
    }
    drag = { type: 'envLine', ar: hit.ar, v0: val(c.props.volume, (info.x - x0) / pps()), ...base }; store.beginGesture('Clip volume'); return bindDrag();
  }
  if (tool === 'slip' && hit.zone === 'body') { drag = { type: 'slip', ...base }; store.beginGesture('Slip'); return bindDrag(); }
  if (tool === 'slide' && hit.zone === 'body') {
    const cs = trackClips(p, c.trackId);
    const a = cs.find((o) => o.id !== c.id && Math.abs(clipEnd(o) - c.start) < 0.02), b = cs.find((o) => o.id !== c.id && Math.abs(o.start - clipEnd(c)) < 0.02);
    const prevEnd = cs.filter((o) => o.id !== c.id && clipEnd(o) <= c.start + 0.02).reduce((m, o) => Math.max(m, clipEnd(o)), 0);
    const nextStart = cs.filter((o) => o.id !== c.id && o.start >= clipEnd(c) - 0.02).reduce((m, o) => Math.min(m, o.start), Infinity);
    drag = { type: 'slide', a: a && structuredClone(a), b: b && structuredClone(b), prevEnd, nextStart, ...base }; store.beginGesture('Slide'); return bindDrag();
  }
  if (tool === 'roll') {
    const cs = trackClips(p, c.trackId);
    let a, b;
    if (info.x - tx(c.start) < tx(clipEnd(c)) - info.x) { b = c; a = cs.find((o) => Math.abs(clipEnd(o) - c.start) < 0.02); } else { a = c; b = cs.find((o) => Math.abs(o.start - clipEnd(c)) < 0.02); }
    if (a && b) { drag = { type: 'roll', a: structuredClone(a), b: structuredClone(b), ...base }; store.beginGesture('Roll edit'); return bindDrag(); }
    return;
  }
  if (hit.zone === 'l' || hit.zone === 'r') {
    drag = { type: 'trim', side: hit.zone, ripple: tool === 'ripple', ...base, trackOrig: trackClips(p, c.trackId).map((o) => [o.id, o.start]) };
    store.beginGesture(tool === 'ripple' ? 'Ripple trim' : 'Trim'); return bindDrag();
  }
  if (e.altKey) { // alt-drag duplicates
    ops.copy(); ops.paste(c.start);
    const no = {}; for (const cl of store.selectedClips) no[cl.id] = structuredClone(cl);
    base.orig = no; base.clip = store.selectedClips[0]?.id || c.id;
  }
  drag = { type: 'move', ...base }; store.beginGesture('Move clips'); bindDrag();
}

function bindDrag() {
  const mv = (e) => onDrag(e);
  const up = (e) => { cv.removeEventListener('pointermove', mv); cv.removeEventListener('pointerup', up); cv.removeEventListener('pointercancel', up); onUp(e); };
  cv.addEventListener('pointermove', mv); cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
}

function onDrag(e) {
  const info = posInfo(e), p = store.project, d = drag; if (!d) return;
  const dt = info.t - d.t;
  // autoscroll
  if (info.x > W() - 20) scroller.scrollLeft += 12; else if (info.x < 20 && d.type !== 'pan') scroller.scrollLeft -= 12;
  switch (d.type) {
    case 'pan': scroller.scrollLeft = d.sl - (e.clientX - d.x); scroller.scrollTop = d.st - (e.clientY - d.y); break;
    case 'scrub': store.setTime(snapX(info.t, null).t); break;
    case 'marker': store.commit('Move marker', (pp) => { const m = pp.markers.find((m) => m.id === d.id); if (m) m.time = snapX(info.t, null).t; }); break;
    case 'marquee': {
      marquee.x1 = info.x; marquee.y1 = info.y;
      const r = norm(marquee), t0 = xt(r.x), t1 = xt(r.x + r.w); const { rows } = trackLayout();
      const ids = new Set(d.base);
      for (const rw of rows) if (rw.y + rw.h > r.y && rw.y < r.y + r.h) for (const c of trackClips(p, rw.t.id)) if (c.start < t1 && clipEnd(c) > t0) ids.add(c.id);
      store.ui.selection = ids; store.emit('selection');
      break;
    }
    case 'move': {
      const ids = Object.keys(d.orig);
      const edges = ids.flatMap((id) => [d.orig[id].start, d.orig[id].start + d.orig[id].duration]);
      const minStart = Math.min(...ids.map((id) => d.orig[id].start));
      let { dt: sdt, line } = snapDelta(edges, dt, new Set(ids));
      sdt = Math.max(-minStart, sdt);
      snapLine = line;
      const rowIdx = info.row ? p.tracks.indexOf(info.row.t) : d.trackIdx;
      const dTrack = rowIdx - d.trackIdx;
      store.commit('Move clips', (pp) => {
        for (const id of ids) {
          const o = d.orig[id], c = pp.clips[id]; if (!c) continue;
          c.start = Math.max(0, o.start + sdt);
          const oi = pp.tracks.findIndex((t) => t.id === o.trackId), ni = oi + dTrack;
          const nt = pp.tracks[ni];
          const ok = nt && !nt.locked && ((nt.kind === 'audio') === (o.type === 'audio'));
          c.trackId = ok ? nt.id : o.trackId;
        }
      });
      break;
    }
    case 'trim': {
      const o = d.orig[d.clip]; const a = p.assets[o.assetId];
      const linked = Object.values(d.orig).filter((x) => x.id !== o.id && (x.linkId && x.linkId === o.linkId));
      let { dt: sdt, line } = snapDelta([d.side === 'l' ? o.start : o.start + o.duration], dt, new Set([o.id, ...linked.map((x) => x.id)]));
      snapLine = line;
      const minD = 1 / p.settings.fps;
      store.commit('Trim', (pp) => {
        for (const src of [o, ...linked]) {
          const c = pp.clips[src.id]; if (!c) continue; Object.assign(c, structuredClone(src));
          const asset = pp.assets[c.assetId];
          if (d.side === 'r') {
            const md = maxDuration(c, asset);
            c.duration = clamp(src.duration + sdt, minD, md);
            if (d.ripple) { const delta = c.duration - src.duration; for (const [id, st] of d.trackOrig) if (id !== c.id && st >= src.start + src.duration - 1e-4 && pp.clips[id]) pp.clips[id].start = st + delta; }
          } else {
            let delta = clamp(sdt, -src.start, src.duration - minD);
            if (asset && asset.kind !== 'image' && c.type !== 'text') {
              const sp = Math.max(0.01, val(src.props.speed, 0));
              delta = Math.max(delta, -src.in / sp);
            }
            if (c.type === 'video' || c.type === 'audio') c.in = Math.max(0, srcTime(src, delta));
            c.start = src.start + delta; c.duration = src.duration - delta;
            for (const pr of Object.values(c.props)) pr.k?.forEach((k) => (k.t -= delta));
            for (const fx of c.effects) for (const pr of Object.values(fx.params)) pr.k?.forEach((k) => (k.t -= delta));
            if (c.caption) c.caption.words.forEach((w) => { w.start -= delta; w.end -= delta; });
            if (d.ripple) { c.start = src.start; for (const [id, st] of d.trackOrig) if (id !== c.id && st >= src.start + src.duration - 1e-4 && pp.clips[id]) pp.clips[id].start = st - delta; }
          }
        }
      });
      void a; break;
    }
    case 'slip': {
      const o = d.orig[d.clip]; const a = p.assets[o.assetId]; if (!a || a.kind === 'image') break;
      const span = srcSpan(o);
      store.commit('Slip', (pp) => {
        const cs = [pp.clips[o.id], ...Object.values(pp.clips).filter((x) => x.id !== o.id && o.linkId && x.linkId === o.linkId)];
        for (const c of cs) c.in = clamp(o.in - dt * Math.max(0.01, val(o.props.speed, 0)), 0, Math.max(0, a.duration - span));
      });
      break;
    }
    case 'slide': {
      const o = d.orig[d.clip], { a, b } = d, minD = 1 / p.settings.fps;
      let lo = a ? -(a.duration - minD) : -(o.start - d.prevEnd), hi = b ? b.duration - minD : (isFinite(d.nextStart) ? d.nextStart - clipEnd(o) : 1e9);
      if (a) hi = Math.min(hi, maxDuration(a, p.assets[a.assetId]) - a.duration);
      if (b && p.assets[b.assetId] && p.assets[b.assetId].kind !== 'image' && (b.type === 'video' || b.type === 'audio')) lo = Math.max(lo, -b.in / Math.max(0.01, val(b.props.speed, 0)));
      let { dt: sdt, line } = snapDelta([o.start, clipEnd(o)], dt, new Set([o.id, a?.id, b?.id].filter(Boolean)));
      const delta = clamp(sdt, lo, Math.max(lo, hi)); snapLine = line;
      store.commit('Slide', (pp) => {
        const C = pp.clips[o.id]; C.start = o.start + delta;
        if (a) { const A = pp.clips[a.id]; Object.assign(A, structuredClone(a)); A.duration = a.duration + delta; }
        if (b) {
          const B = pp.clips[b.id]; Object.assign(B, structuredClone(b));
          if (B.type === 'video' || B.type === 'audio') B.in = Math.max(0, srcTime(b, delta));
          B.start = b.start + delta; B.duration = b.duration - delta;
          for (const pr of Object.values(B.props)) pr.k?.forEach((k) => (k.t -= delta));
        }
      });
      break;
    }
    case 'roll': {
      const { a, b } = d; const minD = 1 / p.settings.fps;
      const aa = p.assets[a.assetId], ba = p.assets[b.assetId];
      let delta = clamp(dt, -(a.duration - minD), b.duration - minD);
      delta = Math.min(delta, maxDuration(a, aa) - a.duration);
      if (ba && ba.kind !== 'image') delta = Math.max(delta, -b.in / Math.max(0.01, val(b.props.speed, 0)));
      store.commit('Roll edit', (pp) => {
        const A = pp.clips[a.id], B = pp.clips[b.id]; Object.assign(A, structuredClone(a)); Object.assign(B, structuredClone(b));
        A.duration = a.duration + delta;
        if (B.type === 'video' || B.type === 'audio') B.in = srcTime(b, delta);
        B.start = b.start + delta; B.duration = b.duration - delta;
        for (const pr of Object.values(B.props)) pr.k?.forEach((k) => (k.t -= delta));
      });
      snapLine = a.start + a.duration + delta;
      break;
    }
    case 'fadeIn': case 'fadeOut': {
      const o = d.orig[d.clip];
      const x0 = tx(o.start), x1 = tx(o.start + o.duration);
      const v = d.type === 'fadeIn' ? (info.x - x0) / pps() : (x1 - info.x) / pps();
      store.commit('Audio fade', (pp) => { const c = pp.clips[o.id]; c.audio[d.type] = clamp(v, 0, o.duration); });
      break;
    }
    case 'envLine': {
      const o = d.orig[d.clip]; const ar = d.ar;
      const yy0 = envY(d.v0, ar.top, ar.h) + (info.y - d.y);
      const db = Math.round(yEnv(yy0, ar.top, ar.h) * 10) / 10;
      store.commit('Clip volume', (pp) => { const c = pp.clips[o.id]; if (!c.props.volume.k?.length) c.props.volume.v = db; else { const off = db - d.v0; c.props.volume.k = o.props.volume.k.map((k) => ({ ...k, v: clamp(k.v + off, -60, 6) })); } });
      break;
    }
    case 'envKey': {
      const o = store.project.clips[d.clip]; const x0 = tx(o.start);
      let lt = keyTime(o, clamp((info.x - x0) / pps(), 0, o.duration), e.altKey);
      const db = Math.round(yEnv(info.y, d.ar.top, d.ar.h) * 10) / 10;
      envTip = { x: info.x, y: info.y, text: `${fmtKeyT(o.start + lt, e.altKey)}  ${db > 0 ? '+' : ''}${db.toFixed(1)} dB${e.altKey ? '' : '  (Alt: ms steps)'}` };
      store.commit('Move volume key', (pp) => {
        const ks = pp.clips[o.id].props.volume.k; const k = ks.find((k) => Math.abs(k.t - d.keyT) < 1e-6); if (!k) return;
        const i = ks.indexOf(k); const lo = i > 0 ? ks[i - 1].t + 0.001 : 0, hi = i < ks.length - 1 ? ks[i + 1].t - 0.001 : o.duration;
        lt = clamp(lt, lo, hi); k.t = lt; k.v = db; d.keyT = lt;
      });
      break;
    }
    case 'trans': {
      const o = d.orig[d.clip];
      const nd = clamp(Math.abs(info.t - o.start) * 2, 0.1, Math.min(4, o.duration));
      store.commit('Transition duration', (pp) => { if (pp.clips[o.id].transitionIn) pp.clips[o.id].transitionIn.duration = Math.round(nd * 100) / 100; });
      break;
    }
  }
  draw();
}

function onUp() {
  const d = drag; drag = null; snapLine = null; marquee = null; envTip = null;
  if (!d) return;
  if (d.type === 'move') {
    store.commit('Move clips', (pp) => {
      for (const id of Object.keys(d.orig)) { const c = pp.clips[id]; if (c) ops.resolveOverlap(pp, c); }
      const main = mainTrack(pp); if (store.ui.magnetic && main) ops.compact(pp, main.id); // connected clips follow
    });
  }
  if (d.type === 'trim' && store.ui.magnetic && onMain(store.project, store.project.clips[d.clip])) store.commit('Trim', (pp) => ops.compact(pp, pp.clips[d.clip].trackId));
  store.endGesture();
  draw();
}

function onDbl(e) {
  const info = posInfo(e);
  if (info.y < RULER) {
    const mk = hitMarker(info);
    if (mk) promptDlg('Marker label', mk.label).then((l) => l != null && store.commit('Rename marker', (p) => { p.markers.find((m) => m.id === mk.id).label = l; }));
    return;
  }
  const hit = hitClip(info);
  if (hit?.zone === 'envKey') { store.commit('Delete volume key', (pp) => { const cl = pp.clips[hit.clip.id]; const ks = cl.props.volume.k; cl.props.volume.k = ks.filter((k) => k !== ks.find((x) => Math.abs(x.t - hit.key.t) < 1e-6)); if (!cl.props.volume.k.length) cl.props.volume.v = hit.key.v; }); return; }
  if (hit?.clip.type === 'compound') { openCompound(hit.clip.id); return; }
  if (hit?.clip.type === 'multicam') { store.setTime(clamp(info.t, hit.clip.start, clipEnd(hit.clip) - 0.001)); import('./proPanels.js').then((m) => m.openAngleViewer(hit.clip.id)); return; }
  if (hit) { store.setTime(clamp(info.t, hit.clip.start, clipEnd(hit.clip) - 0.001)); }
  else if (info.row) ops.rippleDeleteGap(info.row.t.id, info.t);
}

function onContext(e) {
  e.preventDefault();
  const info = posInfo(e);
  if (info.y < RULER) {
    const mk = hitMarker(info);
    const items = [{ label: 'Add marker here', action: () => ops.addMarker(info.t) }, { label: 'Set In point here', action: () => ops.setInOut('in', info.t) }, { label: 'Set Out point here', action: () => ops.setInOut('out', info.t) }, { label: 'Clear In/Out', action: () => store.commit('Clear in/out', (p) => { p.inPoint = p.outPoint = null; }) }, { label: 'Clear beat markers', action: () => ops.clearBeatMarkers() }];
    if (mk) items.unshift({ label: 'Delete marker', action: () => store.commit('Delete marker', (p) => (p.markers = p.markers.filter((m) => m.id !== mk.id))) }, '-');
    return contextMenu(e.clientX, e.clientY, items);
  }
  const hit = hitClip(info);
  if (!hit) {
    if (!info.row) return;
    return contextMenu(e.clientX, e.clientY, [
      { label: 'Paste here', key: 'Ctrl+V', action: () => ops.paste(info.t) },
      { label: 'Ripple delete gap', action: () => ops.rippleDeleteGap(info.row.t.id, info.t) },
      '-', { label: 'Add title', action: () => ops.addTextClip('title', info.t) }, { label: 'Add adjustment layer', action: () => ops.addGenerated('adjustment', {}, info.t) },
    ]);
  }
  const c = hit.clip;
  if (!store.ui.selection.has(c.id)) store.select([c.id]);
  const hasAud = clipHasAudio(store.project, c);
  const speed = (s) => ({ label: `Speed ${s}×`, action: () => ops.setClipSpeed(c, s) });
  contextMenu(e.clientX, e.clientY, [
    { label: 'Split at playhead', key: 'Ctrl+K', action: () => ops.splitAt() },
    { label: 'Cut', key: 'Ctrl+X', action: () => ops.cut() }, { label: 'Copy', key: 'Ctrl+C', action: () => ops.copy() },
    { label: 'Paste attributes', key: 'Ctrl+Alt+V', action: () => ops.pasteAttributes() }, { label: 'Duplicate', key: 'Ctrl+D', action: () => ops.duplicate() },
    '-', { label: 'Delete', key: 'Del', action: () => ops.deleteSelected(false) }, { label: 'Ripple delete', key: 'Shift+Del', action: () => ops.deleteSelected(true) },
    '-', { label: 'Detach audio', key: 'Ctrl+Shift+D', disabled: !(c.type === 'video' && hasAud), action: () => ops.detachAudio() },
    { label: c.linkId ? 'Unlink' : 'Link', key: 'Ctrl+L', action: () => ops.toggleLink() },
    { label: c.groupId ? 'Ungroup' : 'Group', key: 'Ctrl+G', action: () => (c.groupId ? ops.ungroup() : ops.group()) },
    ...(onMain(store.project, c) ? [] : [{ label: c.connectedTo ? 'Disconnect from main storyline' : 'Connect to main storyline', disabled: !c.connectedTo && !primaryAt(store.project, c.start), action: () => connectSelected(!c.connectedTo) }]),
    { label: c.enabled === false ? 'Enable clip' : 'Disable clip', action: () => store.commit('Toggle clip', (p) => { for (const cl of store.selectedClips) p.clips[cl.id].enabled = cl.enabled === false; }) },
    '-', speed(0.25), speed(0.5), speed(1), speed(2), speed(4),
    { label: c.reverse ? 'Un-reverse' : 'Reverse', action: () => store.commit('Reverse', (p) => (p.clips[c.id].reverse = !c.reverse)) },
    '-', { label: 'Add Cross Dissolve', action: () => ops.setTransition('dissolve') }, { label: 'Remove transition', disabled: !c.transitionIn, action: () => ops.setTransition(null) },
    { label: 'Ken Burns (auto pan & zoom)', disabled: !(c.type === 'image' || c.type === 'video'), action: () => ops.kenBurns() },
    ...(c.type === 'video' ? [{ label: '🧽 Remove an object…', action: () => import('./aiDialogs.js').then((m) => m.removeObjectDialog(c.id)) },
      { label: '↔ Smart extend end (fill the gap after)', action: () => import('./aiDialogs.js').then((m) => m.smartExtendRun(c.id, 'end')) },
      { label: '↔ Smart extend start (fill the gap before)', action: () => import('./aiDialogs.js').then((m) => m.smartExtendRun(c.id, 'start')) }] : []),
    { label: 'Rename…', action: async () => { const n = await promptDlg('Clip name', c.name); if (n) store.commit('Rename clip', (p) => (p.clips[c.id].name = n)); } },
    { label: 'Label colour…', action: () => labelDialog() },
    ...(templatable(c) ? [{ label: '⭐ Save as title template…', action: () => import('./titleTemplatesUI.js').then((m) => m.saveTitleTemplateDlg()) }] : []),
    ...(store.selectedClips.length >= 2 ? [{ label: '🎭 Make an audition (takes in one slot)', action: () => { try { let m; store.commit('Make audition', (p) => (m = makeAudition(p, store.selectedClips.map((x) => x.id)))); store.select([m.id]); toast(`Audition with ${m.takes.length} takes — Shift+Y plays the next one`, 'ok', 5000); } catch (e) { toast(e.message, 'err'); } } }] : []),
    ...(c.takes?.length ? [{ label: '🎭 Next take', key: 'Shift+Y', action: () => store.commit('Next take', (p) => nextTake(p, c.id, 1)) }, { label: '🎭 Previous take', action: () => store.commit('Previous take', (p) => nextTake(p, c.id, -1)) }, { label: '🎭 Keep this take (end audition)', action: () => store.commit('Keep take', (p) => finishAudition(p, c.id)) }] : []),
    '-', ...proItems(c),
  ]);
}
/** Pick a label colour for the selected clips. */
function labelDialog() {
  const ids = store.selectedClips.map((c) => c.id); if (!ids.length) return;
  const items = [{ label: 'No label', action: () => store.commit('Clear label', (p) => setLabel(p, ids, null)) }, ...Object.entries(LABEL_NAMES).map(([k, n]) => ({ label: `● ${n}`, action: () => store.commit(`Label ${n}`, (p) => setLabel(p, ids, k)) }))];
  const r = document.getElementById('timeline')?.getBoundingClientRect() || { left: 200, top: 200 };
  contextMenu(r.left + 120, r.top + 20, items);
  setTimeout(() => { const m = document.querySelector('.ctx-menu'); if (!m) return; [...m.querySelectorAll('.item')].forEach((el, i) => { const k = Object.keys(LABEL_NAMES)[i - 1]; if (k) el.style.color = LABEL_COLORS[k]; }); }, 0);
}
/** Compound / multicam / pro items for the clip context menu. */
function proItems(c) {
  const sel = store.selectedClips, vids = sel.filter((x) => x.type === 'video');
  const tryRun = (fn) => { try { fn(); } catch (e) { toast(e.message, 'err', 5000); } };
  const items = [{ label: 'Nest into compound clip', key: 'Alt+C', action: () => tryRun(() => makeCompound()) }];
  if (c.type === 'compound') items.push({ label: 'Open compound clip', key: 'dbl-click', action: () => openCompound(c.id) }, { label: 'Break apart', action: () => breakApart(c.id) });
  if (vids.length >= 2) items.push({ label: '🎥 Create multicam clip (as synced)', action: () => tryRun(() => makeMulticam()) });
  if (c.type === 'multicam') items.push({ label: '🎥 Angle viewer…', action: () => import('./proPanels.js').then((m) => m.openAngleViewer(c.id)) },
    { label: '✨ Auto-switch angles (who is talking)', action: async () => { try { toast('Listening to every camera…'); const n = await autoSwitch(c.id); toast(`${n} camera switches added`, 'ok'); } catch (e) { toast(e.message, 'err', 5000); } } },
    { label: 'Flatten multicam to clips', action: () => flattenMulticam(c.id) });
  if (c.type === 'video' || c.type === 'audio' || c.type === 'image') items.push({ label: 'Open in source monitor', key: 'Shift+F', action: () => import('./proPanels.js').then((m) => m.matchFrame(c.id)) });
  if (c.type !== 'audio') items.push({ label: c.parentId ? 'Unparent' : 'Parent to…', action: () => import('./proPanels.js').then((m) => m.parentDialog(c.id)) });
  return items;
}

async function onDrop(e) {
  e.preventDefault(); dropHint = null;
  const info = posInfo(e); const dt = e.dataTransfer;
  const assetId = dt.getData('fc/asset'), fx = dt.getData('fc/effect'), tr = dt.getData('fc/transition'), txt = dt.getData('fc/text'), gen = dt.getData('fc/gen'), flt = dt.getData('fc/filter');
  const hit = hitClip(info);
  const dropped = dt.files?.length ? filesFromDrop(dt) : null; // read now: the browser empties dataTransfer after the event
  const subId = dt.getData('fc/subclip'), sub = subId && store.project.subclips?.find((x) => x.id === subId);
  if (sub) { const { addSubclip } = await import('./mediaBin.js'); addSubclip(sub, info.row?.t.id || null, snapX(info.t, null).t); }
  else if (assetId) {
    let trackId = info.row?.t.id;
    if (!info.row && info.y > RULER) trackId = null;
    ops.addAssetClip(assetId, trackId, snapX(info.t, null).t);
  } else if (fx && hit) { store.select([hit.clip.id]); ops.addEffect(fx, [hit.clip.id]); toast('Effect added'); }
  else if (tr && hit) { ops.setTransition(tr, 0.6, [hit.clip.id]); }
  else if (flt) { if (hit) { store.select([hit.clip.id]); ops.applyFilter(flt, [hit.clip.id]); toast('Filter added'); } else { store.setTime(snapX(info.t, null).t); ops.applyFilter(flt, []); toast('Filter layer added'); } }
  else if (txt) ops.addTextClip(txt, snapX(info.t, null).t);
  else if (gen) { const g = JSON.parse(gen); ops.addGenerated(g.type, g.opts || {}, snapX(info.t, null).t); }
  else if (dropped) { const { importFiles } = await import('./mediaBin.js'); const { files, skipped } = await dropped; if (skipped) toast(`Skipped ${skipped} file(s) that aren't video, photo or audio`, 'warn', 4000); const ids = await importFiles(files, { reuse: true }); let t = info.t; for (const id of ids) { ops.addAssetClip(id, info.row?.t.id, t); t += (store.project.assets[id]?.kind === 'image' ? 5 : store.project.assets[id]?.duration || 5); } }
  draw();
}

export function scrollToTime(t) { scroller.scrollLeft = Math.max(0, t * pps() - W() / 3); }
export { isVisual };
