// App shell: top bar menus, workspaces, dock tabs, resizers, keyboard shortcuts,
// persistence (autosave / recent projects / .fluxcut files), export dialog, history, scopes.
import { h, clamp, debounce, downloadBlob, fmtTC, canvas } from '../core/util.js';
import { store } from '../core/store.js';
import { newProject, projectDuration, editPoints, clipEnd } from '../core/model.js';
import * as ops from '../core/ops.js';
import * as storage from '../core/storage.js';
import { ensureRuntime, offlineAssets } from '../engine/media.js';
import { LOUDNESS_TARGETS, normalizeLoudness } from '../engine/loudness.js';
import { transport } from '../engine/playback.js';
import { audio } from '../engine/audio.js';
import { exportVideo, exportStill, canWebCodecs } from '../engine/export.js';
import { generateDemoMedia } from '../engine/demo.js';
import { initMediaBin, importFiles, openImportDialog } from './mediaBin.js';
import { initResponsive } from './mobile.js';
import { initPWA, installButton, installApp } from './pwa.js';
import { initUpdates, checkForUpdates, currentVersion, fmtVersion } from './updates.js';
import { initTimeline, zoom, zoomFit } from './timeline.js';
import { initViewer, captureFrame } from './viewer.js';
import { initInspector } from './inspector.js';
import { initGraph } from './graph.js';
import { initMixer } from './mixer.js';
import { initAIPanel } from './aiPanel.js';
import { initLibrary } from './library.js';
import { openTextPicker, insertText } from './textPicker.js';
import { openThemePicker } from './themePicker.js';
import { openStickerPicker } from './stickerPicker.js';
document.addEventListener('fc:add-text', () => openTextPicker());
import { initHighlightsPanel } from './highlightsPanel.js';
import { initTutorialPanel } from './tutorialPanel.js';
import { initDirectorPanel } from './directorPanel.js';
import { openThumbnailMaker } from './thumbnail.js';
import { brandKitDialog, applyBrandKit } from './brandKit.js';
import { initImageStudio, freezeFrame, showImageStudio } from './imageStudio.js';
import { toast, modal, confirmDlg, selectEl, section } from './common.js';
import { initCommandBar, openCommandBar } from './commandBar.js';
import { recordVoiceDialog, screenRecordDialog, trackerDialog } from './aiDialogs.js';
import { initOfflineSetup, openOfflineCard } from './offlineSetup.js';
import { ASPECTS } from '../core/defs.js';

let saveEl, nameEl, leftTabs = {}, rightPanes = {}, wsBtns = {};

export function initApp() {
  buildTopbar();
  buildLeft();
  buildRight();
  initViewer(document.getElementById('viewer'));
  initTimeline(document.getElementById('timeline'));
  initImageStudio(document.getElementById('imagestudio'), rightPanes.image);
  initResizers();
  initShortcuts();
  initPersistence();
  initResponsive({ showLeft, exportDialog });
  initPWA({ onFiles: (files) => importFiles(files) });
  initUpdates();
  document.addEventListener('fc:save-now', async (e) => { try { await save(false); } finally { e.detail?.done?.(); } });
  initOfflineSetup(); // installed PC app: saves everything once so it works with no internet
  document.addEventListener('fc:tab', (e) => showLeft(e.detail));
  document.addEventListener('fc:workspace', (e) => setWorkspace(e.detail));
  document.addEventListener('fc:demo', loadDemo);
  document.addEventListener('fc:freeze', () => freezeFrame(captureFrame));
  document.addEventListener('fc:openproject', async (e) => { if (store.ui.dirty) await save(false); await openProject(e.detail); await save(false); });
  // built-in AI: command bar (Ctrl+J or /) + the dialogs its commands open
  initCommandBar();
  document.addEventListener('fc:export', () => exportDialog());
  document.addEventListener('fc:record', (e) => (e.detail?.kind === 'screen' ? screenRecordDialog({ cam: !!e.detail.cam }) : recordVoiceDialog()));
  document.addEventListener('fc:track', (e) => trackerDialog({ mode: e.detail?.mode || 'follow' }));
  setWorkspace('edit');
}

// ── top bar ──────────────────────────────────────────────────────────
function menu(label, items) {
  const drop = h('div.drop', items.map((it) => it === '-' ? h('div.sep') : h('div.item', { onclick: () => { m.classList.remove('open'); it.action(); } }, it.label, it.key ? h('kbd', it.key) : null)));
  const m = h('div.menu', h('button', { onclick: (e) => { e.stopPropagation(); const was = m.classList.contains('open'); document.querySelectorAll('.menu.open').forEach((x) => x.classList.remove('open')); if (!was) m.classList.add('open'); } }, label), drop);
  return m;
}
document.addEventListener('click', () => document.querySelectorAll('.menu.open').forEach((x) => x.classList.remove('open')));

function buildTopbar() {
  const tb = document.getElementById('topbar');
  nameEl = h('input.proj-name', { value: store.project.name, title: 'Project name' });
  nameEl.addEventListener('change', () => store.commit('Rename project', (p) => (p.name = nameEl.value || 'Untitled Project')));
  nameEl.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') nameEl.blur(); });
  saveEl = h('span.save-state', '');
  const ws = h('div.ws-tabs', [['edit', 'Edit'], ['color', 'Color'], ['audio', 'Audio'], ['image', 'Image']].map(([k, l]) => (wsBtns[k] = h('button', { onclick: () => setWorkspace(k) }, l))));
  tb.append(
    h('div.logo', { title: 'FluxCut Studio · Created by: Jan Armel J. Ajeno' }, h('img', { src: 'assets/icon.svg', alt: '' }), h('span.logo-txt', h('span', h('b', 'FluxCut'), ' Studio'), h('small.credit', 'Created by: Jan Armel J. Ajeno'))),
    menu('File', [
      { label: 'New project', key: 'Ctrl+Alt+N', action: newProj },
      { label: 'Open / recent projects…', key: 'Ctrl+O', action: openProjects },
      { label: 'Save', key: 'Ctrl+S', action: () => save(true) },
      '-', { label: 'Import media…', key: 'Ctrl+I', action: openImportDialog },
      { label: 'Load demo media', action: loadDemo },
      '-', { label: 'Export project file (.fluxcut)…', action: exportProjectFile },
      { label: 'Import project file…', action: importProjectFile },
      '-', { label: 'Brand kit…', action: brandKitDialog },
      { label: 'Apply brand kit to this project', action: () => applyBrandKit() },
      { label: 'Thumbnail maker…', action: () => openThumbnailMaker() },
      '-', { label: 'Export video / image…', key: 'Ctrl+E', action: exportDialog },
      '-', { label: 'Install app on this device…', action: installApp },
    ]),
    menu('Edit', [
      { label: 'Undo', key: 'Ctrl+Z', action: () => store.undo() }, { label: 'Redo', key: 'Ctrl+Shift+Z', action: () => store.redo() },
      { label: 'History…', action: historyDialog },
      '-', { label: 'Cut', key: 'Ctrl+X', action: ops.cut }, { label: 'Copy', key: 'Ctrl+C', action: ops.copy }, { label: 'Paste', key: 'Ctrl+V', action: () => ops.paste() },
      { label: 'Paste attributes', key: 'Ctrl+Alt+V', action: ops.pasteAttributes }, { label: 'Duplicate', key: 'Ctrl+D', action: ops.duplicate },
      '-', { label: 'Select all', key: 'Ctrl+A', action: ops.selectAll }, { label: 'Delete', key: 'Del', action: () => ops.deleteSelected(false) }, { label: 'Ripple delete', key: 'Shift+Del', action: () => ops.deleteSelected(true) },
    ]),
    menu('Clip', [
      { label: 'Split at playhead', key: 'Ctrl+K', action: () => ops.splitAt() }, { label: 'Split all tracks', key: 'Ctrl+Shift+K', action: () => ops.splitAt(store.ui.time, true) },
      { label: 'Detach audio', key: 'Ctrl+Shift+D', action: () => toast(ops.detachAudio() ? 'Audio detached' : 'Select a video clip with audio') },
      { label: 'Link / Unlink', key: 'Ctrl+L', action: ops.toggleLink }, { label: 'Group', key: 'Ctrl+G', action: ops.group }, { label: 'Ungroup', key: 'Ctrl+Shift+G', action: ops.ungroup },
      '-', { label: 'Add text…', key: 'T', action: openTextPicker }, { label: 'Themes & backgrounds…', action: openThemePicker }, { label: 'Stickers…', action: openStickerPicker }, { label: 'Add plain title', action: () => insertText('title') }, { label: 'Add adjustment layer', action: () => ops.addGenerated('adjustment') },
      { label: 'Ken Burns on selection', action: () => ops.kenBurns() }, { label: 'Freeze frame → Image Studio', key: 'F', action: () => freezeFrame(captureFrame) },
      '-', { label: 'Add marker', key: 'M', action: () => ops.addMarker() }, { label: 'Set In', key: 'I', action: () => ops.setInOut('in') }, { label: 'Set Out', key: 'O', action: () => ops.setInOut('out') },
    ]),
    menu('View', [
      { label: 'Zoom timeline in', key: '+', action: () => zoom(1.4) }, { label: 'Zoom timeline out', key: '-', action: () => zoom(1 / 1.4) }, { label: 'Zoom to fit', key: '\\', action: zoomFit },
      { label: 'Toggle safe zones', key: "'", action: () => store.setUI({ safeZones: !store.ui.safeZones }) },
      '-', { label: 'Keyboard shortcuts', key: '?', action: shortcutsDialog }, { label: 'Check for updates…', action: () => checkForUpdates(true) }, { label: 'About FluxCut', action: aboutDialog },
    ]),
    menu('AI', [
      { label: '✨ Ask AI (type what you want)…', key: 'Ctrl+J', action: () => openCommandBar() },
      { label: '💻 Online & offline mode…', action: () => openOfflineCard() },
      { label: '🧠 Built-in AI & offline models…', action: () => { document.dispatchEvent(new CustomEvent('fc:tab', { detail: 'ai' })); document.dispatchEvent(new CustomEvent('fc:builtin-ai')); } },
      '-', { label: '🎙 Record voiceover…', action: () => recordVoiceDialog() }, { label: '🖥 Record screen…', action: () => screenRecordDialog() },
      { label: '🎯 Track an object…', action: () => trackerDialog() },
      '-', { label: '🎬 Smart Director', action: () => document.dispatchEvent(new CustomEvent('fc:tab', { detail: 'director' })) },
      { label: '🎮 Highlights & Shorts', action: () => document.dispatchEvent(new CustomEvent('fc:tab', { detail: 'highlights' })) },
      { label: '🎓 Tutorial tools', action: () => document.dispatchEvent(new CustomEvent('fc:tab', { detail: 'tutorial' })) },
    ]),
    ws, nameEl, saveEl,
    h('button.btn.small.ask-btn', { onclick: () => openCommandBar(), title: 'Tell the AI what to do: runs on this device (Ctrl+J)' }, '✨ Ask AI'),
    installButton(),
    h('button.btn.primary.export-btn', { onclick: exportDialog, title: 'Export (Ctrl+E)' }, '⬇ Export'));
  store.on('project', (e) => { if (e?.reset) nameEl.value = store.project.name; });
}

function setWorkspace(ws) {
  store.ui.workspace = ws;
  for (const [k, b] of Object.entries(wsBtns)) b.classList.toggle('on', k === ws);
  document.body.classList.toggle('ws-image', ws === 'image');
  document.getElementById('viewer').classList.toggle('hidden', ws === 'image');
  document.getElementById('imagestudio').classList.toggle('hidden', ws !== 'image');
  for (const [k, el] of Object.entries(rightPanes)) el.classList.toggle('hidden', !(k === ws || (k === 'edit' && (ws === 'edit' || ws === 'color' || ws === 'audio'))));
  rightPanes.scopes.classList.toggle('hidden', ws !== 'color');
  rightPanes.mixer.classList.toggle('hidden', ws !== 'audio');
  if (ws === 'image') { showImageStudio(); if (transport.playing) transport.pause(); }
  if (ws === 'color') showLeft('library');
  window.dispatchEvent(new Event('resize'));
  store.emit('ui', { workspace: ws });
}

// ── docks ────────────────────────────────────────────────────────────
function buildLeft() {
  const left = document.getElementById('left');
  const tabs = h('div.tabs.left-tabs');
  const bodies = {};
  for (const [k, label] of [['media', 'Media'], ['ai', '✨ AI'], ['director', '🎬 Director'], ['highlights', '🎮 Highlights'], ['tutorial', '🎓 Tutorial'], ['library', 'Library']]) {
    leftTabs[k] = h('button', { onclick: () => showLeft(k) }, label); tabs.appendChild(leftTabs[k]);
    bodies[k] = h('div.tab-body.hidden', { style: { display: 'flex', flexDirection: 'column' } });
  }
  left.append(tabs, ...Object.values(bodies));
  initMediaBin(bodies.media); initAIPanel(bodies.ai); initDirectorPanel(bodies.director); initHighlightsPanel(bodies.highlights); initTutorialPanel(bodies.tutorial); initLibrary(bodies.library);
  leftTabs._bodies = bodies;
  showLeft('media');
}
function showLeft(k) {
  for (const [key, b] of Object.entries(leftTabs)) if (key !== '_bodies') b.classList.toggle('on', key === k);
  for (const [key, b] of Object.entries(leftTabs._bodies)) b.classList.toggle('hidden', key !== k);
}
function buildRight() {
  const right = document.getElementById('right');
  rightPanes.scopes = h('div.hidden', { style: { borderBottom: '1px solid var(--line)' } });
  rightPanes.mixer = h('div.hidden', { style: { height: '46%', borderBottom: '1px solid var(--line)', flexShrink: 0 } });
  rightPanes.edit = h('div', { style: { flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 } });
  rightPanes.image = h('div.hidden', { style: { flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 } });
  const insp = h('div', { style: { flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 } });
  rightPanes.edit.append(h('div.tabs', h('button.on', 'Inspector · Effect Controls')), insp);
  right.append(rightPanes.scopes, rightPanes.mixer, rightPanes.edit, rightPanes.image);
  initInspector(insp); initGraph(rightPanes.edit); initMixer(rightPanes.mixer); initScopes(rightPanes.scopes);
}

// ── scopes (Color workspace) ─────────────────────────────────────────
function initScopes(el) {
  const mode = selectEl({ wave: 'Luma waveform', parade: 'RGB parade', vector: 'Vectorscope', hist: 'Histogram' }, 'wave', () => {});
  const cv = h('canvas', { width: 640, height: 300, style: { width: '100%', height: '150px', display: 'block', background: '#07070a' } });
  el.append(h('div.row.pad', { style: { padding: '6px 10px' } }, h('b.small', 'Scopes'), h('span.grow'), mode), cv);
  const x = cv.getContext('2d'); const src = canvas(160, 90); const sx = src.getContext('2d', { willReadFrequently: true });
  setInterval(() => {
    if (el.classList.contains('hidden')) return;
    const out = document.querySelector('#viewer canvas.out'); if (!out || !out.width) return;
    sx.drawImage(out, 0, 0, 160, 90); const d = sx.getImageData(0, 0, 160, 90).data;
    x.fillStyle = 'rgba(7,7,10,1)'; x.fillRect(0, 0, 640, 300);
    x.strokeStyle = '#1e1e28'; for (let i = 0; i <= 4; i++) { x.beginPath(); x.moveTo(0, i * 75); x.lineTo(640, i * 75); x.stroke(); }
    const m = mode.value;
    x.globalCompositeOperation = 'lighter';
    if (m === 'wave' || m === 'parade') {
      for (let i = 0; i < 160 * 90; i++) {
        const px = i % 160; const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2];
        if (m === 'wave') { const l = 0.2126 * r + 0.7152 * g + 0.0722 * b; x.fillStyle = 'rgba(120,255,160,0.18)'; x.fillRect(px * 4, 300 - (l / 255) * 300, 4, 2); }
        else { const w = 640 / 3; x.fillStyle = 'rgba(255,60,60,0.2)'; x.fillRect((px / 160) * w, 300 - (r / 255) * 300, 1.4, 2); x.fillStyle = 'rgba(60,255,90,0.2)'; x.fillRect(w + (px / 160) * w, 300 - (g / 255) * 300, 1.4, 2); x.fillStyle = 'rgba(70,120,255,0.25)'; x.fillRect(2 * w + (px / 160) * w, 300 - (b / 255) * 300, 1.4, 2); }
      }
    } else if (m === 'vector') {
      x.globalCompositeOperation = 'source-over'; x.strokeStyle = '#333'; x.beginPath(); x.arc(320, 150, 140, 0, 7); x.stroke(); x.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 160 * 90; i += 2) { const r = d[i * 4] / 255, g = d[i * 4 + 1] / 255, b = d[i * 4 + 2] / 255; const u = -0.169 * r - 0.331 * g + 0.5 * b, v = 0.5 * r - 0.419 * g - 0.081 * b; x.fillStyle = `rgba(${d[i * 4]},${d[i * 4 + 1]},${d[i * 4 + 2]},0.35)`; x.fillRect(320 + u * 260, 150 - v * 260, 2, 2); }
    } else {
      const hs = [new Uint32Array(64), new Uint32Array(64), new Uint32Array(64)];
      for (let i = 0; i < 160 * 90; i++) for (let c = 0; c < 3; c++) hs[c][d[i * 4 + c] >> 2]++;
      const mx = Math.max(...hs.flatMap((a) => [...a]));
      ['rgba(255,70,70,0.6)', 'rgba(70,255,100,0.6)', 'rgba(80,130,255,0.6)'].forEach((col, c) => { x.fillStyle = col; for (let j = 0; j < 64; j++) { const hh = (hs[c][j] / mx) * 290; x.fillRect(j * 10, 300 - hh, 10, hh); } });
    }
    x.globalCompositeOperation = 'source-over';
  }, 120);
}

// ── resizers ─────────────────────────────────────────────────────────
function initResizers() {
  const root = document.documentElement;
  for (const r of document.querySelectorAll('.resizer')) {
    r.addEventListener('pointerdown', (e) => {
      r.setPointerCapture(e.pointerId); r.classList.add('drag');
      const which = r.dataset.resize, x0 = e.clientX, y0 = e.clientY;
      const cs = getComputedStyle(root); const v0 = parseFloat(cs.getPropertyValue(which === 'left' ? '--left-w' : which === 'right' ? '--right-w' : '--tl-h'));
      const mv = (ev) => {
        if (which === 'left') root.style.setProperty('--left-w', clamp(v0 + ev.clientX - x0, 200, 560) + 'px');
        else if (which === 'right') root.style.setProperty('--right-w', clamp(v0 - (ev.clientX - x0), 260, 620) + 'px');
        else root.style.setProperty('--tl-h', clamp(v0 - (ev.clientY - y0), 160, innerHeight - 220) + 'px');
      };
      const up = () => { r.classList.remove('drag'); r.removeEventListener('pointermove', mv); r.removeEventListener('pointerup', up); };
      r.addEventListener('pointermove', mv); r.addEventListener('pointerup', up);
    });
  }
}

// ── shortcuts ────────────────────────────────────────────────────────
function initShortcuts() {
  document.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, select, [contenteditable]') || document.querySelector('.modal-bg')) return;
    if (store.ui.workspace === 'image' && !(e.ctrlKey || e.metaKey)) return;
    const k = e.key, K = k.toLowerCase(), ctrl = e.ctrlKey || e.metaKey, sh = e.shiftKey, alt = e.altKey;
    const fps = store.project.settings.fps;
    const run = (fn) => { e.preventDefault(); fn(); };
    if (ctrl) {
      if (K === 'z' && !sh) return run(() => store.undo());
      if ((K === 'z' && sh) || K === 'y') return run(() => store.redo());
      if (K === 's') return run(() => save(true));
      if (K === 'o') return run(openProjects);
      if (K === 'e') return run(exportDialog);
      if (K === 'i') return run(openImportDialog);
      if (K === 'c') return run(ops.copy);
      if (K === 'x') return run(ops.cut);
      if (K === 'v' && alt) return run(ops.pasteAttributes);
      if (K === 'v') return run(() => ops.paste());
      if (K === 'd' && sh) return run(() => toast(ops.detachAudio() ? 'Audio detached' : 'Select a video clip with audio'));
      if (K === 'd') return run(ops.duplicate);
      if (K === 'a') return run(ops.selectAll);
      if (K === 'k' || K === 'b') return run(() => ops.splitAt(store.ui.time, sh));
      if (K === 'g' && sh) return run(ops.ungroup);
      if (K === 'g') return run(ops.group);
      if (K === 'l') return run(ops.toggleLink);
      if (K === 'n' && alt) return run(newProj);
      return;
    }
    switch (k) {
      case ' ': return run(() => transport.toggle());
      case 'j': case 'J': return run(() => transport.shuttle(-1));
      case 'k': case 'K': return run(() => transport.shuttle(0));
      case 'l': case 'L': return run(() => transport.shuttle(1));
      case 'ArrowLeft': return run(() => (alt ? ops.nudge(-1 / fps) : transport.step(sh ? -10 : -1)));
      case 'ArrowRight': return run(() => (alt ? ops.nudge(1 / fps) : transport.step(sh ? 10 : 1)));
      case 'ArrowUp': return run(() => { const pts = editPoints(store.project).filter((t) => t < store.ui.time - 1e-3); if (pts.length) transport.seek(pts[pts.length - 1]); });
      case 'ArrowDown': return run(() => { const pt = editPoints(store.project).find((t) => t > store.ui.time + 1e-3); if (pt != null) transport.seek(pt); });
      case 'Home': return run(() => transport.seek(0));
      case 'End': return run(() => transport.seek(projectDuration(store.project)));
      case 'Delete': case 'Backspace': return run(() => ops.deleteSelected(sh));
      case 'Escape': return run(() => store.clearSelection());
      case '+': case '=': return run(() => zoom(1.4));
      case '-': case '_': return run(() => zoom(1 / 1.4));
      case '\\': return run(zoomFit);
      case "'": return run(() => store.setUI({ safeZones: !store.ui.safeZones }));
      case '?': return run(shortcutsDialog);
    }
    switch (K) {
      case 'v': return run(() => store.setUI({ tool: 'select' }));
      case 'c': return run(() => store.setUI({ tool: 'razor' }));
      case 'b': return run(() => store.setUI({ tool: 'ripple' }));
      case 'n': return run(() => store.setUI({ tool: 'roll' }));
      case 'y': return run(() => store.setUI({ tool: 'slip' }));
      case 'h': return run(() => store.setUI({ tool: 'hand' }));
      case 's': return run(() => store.setUI({ snapping: !store.ui.snapping }));
      case 'm': return run(() => ops.addMarker());
      case 'i': return run(() => ops.setInOut('in'));
      case 'o': return run(() => ops.setInOut('out'));
      case 't': return run(openTextPicker);
      case 'f': return run(() => freezeFrame(captureFrame));
    }
  });
}

// ── persistence ──────────────────────────────────────────────────────
async function initPersistence() {
  const autosave = debounce(() => save(false), 1500);
  store.on('project', () => { if (!store.inGesture) { saveEl.textContent = '● unsaved'; autosave(); } });
  addEventListener('beforeunload', (e) => { if (store.ui.dirty) { save(false); e.preventDefault(); } });
  try {
    const last = await storage.getMeta('lastProject');
    const p = last && (await storage.loadProject(last));
    if (p) { await openProject(p, true); toast(`Restored “${p.name}”`); }
    else saveEl.textContent = 'new project';
  } catch (e) { console.warn('Persistence unavailable', e); saveEl.textContent = 'not saved (storage blocked)'; }
}
async function save(explicit) {
  try {
    const thumb = await projectThumb();
    await storage.saveProject(store.project, thumb);
    store.ui.dirty = false; saveEl.textContent = `saved ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    if (explicit) toast('Project saved', 'ok');
  } catch (e) { saveEl.textContent = 'save failed'; if (explicit) toast('Save failed: ' + e.message, 'err'); }
}
async function projectThumb() {
  const out = document.querySelector('#viewer canvas.out'); if (!out || !out.width) return null;
  const c = canvas(240, Math.round((240 * out.height) / out.width)); c.getContext('2d').drawImage(out, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.7);
}
async function openProject(p, silent) {
  if (store.ui.playing) transport.pause();
  // migrate/patch
  p.imageDocs ||= {}; p.markers ||= []; p.master ||= { gainDb: 0 }; p.kind ||= 'edit';
  for (const c of Object.values(p.clips || {})) { c.audio ||= {}; if (c.audio.voice === undefined) c.audio.voice = null; }
  store.load(p);
  storage.setMeta('lastProject', p.id).catch(() => {});
  Promise.all(Object.values(p.assets).map((a) => ensureRuntime(a).catch(() => null))).then(() => {
    const off = offlineAssets(store.project); if (off.length) toast(`${off.length} media file(s) are offline (${off.slice(0, 2).map((a) => a.name).join(', ')}${off.length > 2 ? '…' : ''}) — right-click them in Media → Reconnect / Relink`, 'err', 9000);
  });
  if (!silent) toast(`Opened “${p.name}”`, 'ok');
  setTimeout(zoomFit, 300);
}
async function newProj() {
  if (store.ui.dirty) await save(false);
  store.load(newProject()); await save(false); toast('New project');
}
async function openProjects() {
  if (store.ui.dirty) await save(false);
  const list = await storage.listProjects();
  const grid = h('div.proj-list', list.map((p) => h('div.proj-card', { onclick: async () => { const pr = await storage.loadProject(p.id); bg?.close?.(); if (pr) openProject(pr); } },
    h('div.th', { style: p.thumb ? { backgroundImage: `url(${p.thumb})` } : {} }),
    h('div.nm', h('b', p.name), p.kind && p.kind !== 'edit' ? h('span.kind-tag', { short: '📱 Short', reel: '🎮 Reel', director: '🎬 Director' }[p.kind] || p.kind) : null, h('div.faint.small', new Date(p.updatedAt).toLocaleString()),
      h('button.btn.small', { style: { marginTop: '4px' }, onclick: async (e) => { e.stopPropagation(); if (await confirmDlg('Delete project', `Delete “${p.name}” from this browser? Media used only by it stays cached.`, 'Delete')) { await storage.deleteProject(p.id); e.target.closest('.proj-card').remove(); } } }, 'Delete')))));
  let bg;
  modal('Projects', list.length ? grid : h('div.muted', 'No saved projects yet.'), [{ label: 'New project', onClick: () => { newProj(); } }, { label: 'Close' }], { width: '760px', onOpen: (b) => (bg = b) });
}
async function exportProjectFile() {
  const inc = await confirmDlg('Export project file', 'Embed all media in the .fluxcut file? (larger file, fully portable). Choose Cancel to export the edit only.', 'Embed media');
  toast('Packaging project…');
  const blob = await storage.exportProjectFile(store.project, inc);
  downloadBlob(blob, `${store.project.name}.fluxcut`);
}
function importProjectFile() {
  const i = h('input', { type: 'file', accept: '.fluxcut,application/json', onchange: async () => { try { const p = await storage.importProjectFile(i.files[0]); await openProject(p); await save(false); } catch (e) { toast(e.message, 'err'); } } });
  i.click();
}

async function loadDemo() {
  toast('Generating demo media locally (about 6 seconds)…', '', 6000);
  try { const files = await generateDemoMedia((s) => toast(s)); await importFiles(files); toast('Demo media ready — drag clips to the timeline or try ✨ AI Auto-Edit', 'ok', 5000); }
  catch (e) { toast('Demo generation failed: ' + e.message, 'err'); }
}

// ── dialogs ──────────────────────────────────────────────────────────
function exportDialog() {
  const p = store.project, s = p.settings, dur = projectDuration(p);
  if (dur <= 0) { toast('Timeline is empty — nothing to export'); return; }
  const short = Math.min(s.width, s.height);
  const resOpts = { project: `Project (${s.width}×${s.height})`, 2160: '2160p (4K)', 1440: '1440p', 1080: '1080p', 720: '720p', 480: '480p' };
  const dims = (key) => { if (key === 'project') return [s.width, s.height]; const k = Number(key) / short; return [Math.round((s.width * k) / 2) * 2, Math.round((s.height * k) / 2) * 2]; };
  const st = { tab: 'video', format: 'mp4', res: 'project', fps: String(s.fps), mbps: 0, range: p.inPoint != null && p.outPoint != null ? 'inout' : 'all', audio: true, imgType: 'image/png', imgRes: 'project' };
  const est = h('div.small.muted'); const prog = h('i'); const msg = h('div.small.muted'); const presetNote = h('div.small.warn.hidden');
  st.loud = 'off';
  const applyPreset = (k) => {
    const pr = EXPORT_PRESETS[k]; if (!pr || k === 'custom') { presetNote.classList.add('hidden'); return; }
    Object.assign(st, { format: pr.format, res: String(pr.res), fps: String(pr.fps), mbps: pr.mbps }); if (pr.loud) st.loud = pr.loud;
    const sels = videoForm.querySelectorAll('select'); sels[1].value = st.format; sels[2].value = st.res; sels[3].value = st.fps; sels[sels.length - 1].value = st.loud; mbpsIn.value = st.mbps;
    const mism = pr.aspect && pr.aspect !== s.aspect; presetNote.classList.toggle('hidden', !mism);
    if (mism) presetNote.textContent = `⚠ This preset is ${pr.aspect} but the project is ${s.aspect}. Use ✨ AI → Auto-reframe (or 🎮 Highlights → Shorts) first — exporting now keeps ${s.aspect}.`;
    upd();
  };
  const mbpsIn = h('input', { type: 'number', min: 0.5, max: 200, step: 0.5, style: { width: '80px' } });
  const autoMbps = () => { const [w, hh] = dims(st.res); return Math.round(((w * hh * Number(st.fps)) / (1920 * 1080 * 30)) * (st.format === 'mp4' ? 12 : 10) * 10) / 10; };
  const upd = () => {
    if (!st.mbps) mbpsIn.placeholder = autoMbps();
    const [w, hh] = dims(st.res); const t = st.range === 'inout' ? p.outPoint - p.inPoint : dur;
    est.textContent = `${w}×${hh} · ${st.fps} fps · ${(st.mbps || autoMbps())} Mbps · ${t.toFixed(1)}s · ≈ ${(((st.mbps || autoMbps()) * t) / 8 + (st.audio ? (0.192 * t) / 8 : 0)).toFixed(1)} MB${canWebCodecs() ? ' · frame-accurate WebCodecs' : ' · real-time capture'}`;
  };
  mbpsIn.addEventListener('input', () => { st.mbps = Number(mbpsIn.value) || 0; upd(); }); mbpsIn.addEventListener('keydown', (e) => e.stopPropagation());
  const videoForm = h('div',
    h('div.field', h('label', 'Preset'), selectEl(Object.fromEntries(Object.entries(EXPORT_PRESETS).map(([k, v]) => [k, v.label])), 'custom', (k) => applyPreset(k))),
    presetNote,
    h('div.field', h('label', 'Format'), selectEl({ mp4: 'MP4 (H.264 + AAC)', webm: 'WebM (VP9 + Opus)' }, st.format, (v) => { st.format = v; upd(); })),
    h('div.field', h('label', 'Resolution'), selectEl(resOpts, st.res, (v) => { st.res = v; upd(); })),
    h('div.field', h('label', 'Aspect'), h('span.muted', `${s.aspect} (change in the viewer or with AI Auto-Reframe)`)),
    h('div.field', h('label', 'Frame rate'), selectEl({ 24: '24', 25: '25', 30: '30', 50: '50', 60: '60', [s.fps]: `${s.fps} (project)` }, st.fps, (v) => { st.fps = v; upd(); })),
    h('div.field', h('label', 'Bitrate (Mbps)'), h('div.row', mbpsIn, h('span.small.faint', 'blank = auto'))),
    h('div.field', h('label', 'Range'), selectEl({ all: 'Entire sequence', inout: 'In → Out' }, st.range, (v) => { st.range = v; upd(); })),
    h('div.field', h('label', 'Loudness'), selectEl({ off: 'Leave as is', ...Object.fromEntries(Object.entries(LOUDNESS_TARGETS).map(([k, v]) => [k, v.label])) }, st.loud, (v) => (st.loud = v))),
    h('div.field', h('label', 'Audio'), h('label.chk', h('input', { type: 'checkbox', checked: true, onchange: (e) => { st.audio = e.target.checked; upd(); } }), 'Include mixed audio')), est);
  const imageForm = h('div.hidden',
    h('div.field', h('label', 'Format'), selectEl({ 'image/png': 'PNG (lossless)', 'image/jpeg': 'JPG', 'image/webp': 'WebP' }, st.imgType, (v) => (st.imgType = v))),
    h('div.field', h('label', 'Resolution'), selectEl(resOpts, st.imgRes, (v) => (st.imgRes = v))),
    h('div.small.muted', `Exports the frame at the playhead (${fmtTC(store.ui.time, s.fps)}). For layered photo edits use the Image workspace.`));
  const tabs = h('div.tabs', { style: { margin: '-14px -16px 12px' } }, h('button.on', { onclick: (e) => sw(e, 'video') }, 'Video'), h('button', { onclick: (e) => sw(e, 'image') }, 'Image / Thumbnail'));
  const sw = (e, t) => { st.tab = t; [...tabs.children].forEach((b) => b.classList.toggle('on', b === e.target)); videoForm.classList.toggle('hidden', t !== 'video'); imageForm.classList.toggle('hidden', t !== 'image'); };
  upd();
  let ctrl = null;
  modal('Export', h('div', tabs, videoForm, imageForm, h('div.progress', prog), msg), [
    { label: 'Cancel', onClick: () => { if (ctrl) { ctrl.abort(); return false; } } },
    { label: 'Export', primary: true, onClick: async () => {
      if (ctrl) return false;
      const safe = p.name.replace(/[^\w\- ]+/g, '').trim() || 'export';
      if (st.tab === 'image') { const [w, hh] = dims(st.imgRes); const b = await exportStill({ width: w, height: hh, type: st.imgType }); downloadBlob(b, `${safe}-${fmtTC(store.ui.time, s.fps).replace(/:/g, '-')}.${st.imgType.split('/')[1].replace('jpeg', 'jpg')}`); toast('Image exported', 'ok'); return true; }
      ctrl = new AbortController();
      const [w, hh] = dims(st.res);
      try {
        let proj = null;
        if (st.loud !== 'off') { const T = LOUDNESS_TARGETS[st.loud]; proj = structuredClone(store.project); msg.textContent = 'Normalizing loudness…'; const r = await normalizeLoudness(T.lufs, { ceiling: T.peak, project: proj, signal: ctrl.signal, onProgress: (f, m) => { prog.style.width = Math.round(f * 100) + '%'; msg.textContent = m || ''; } }); msg.textContent = `Loudness ${r.measured.integrated.toFixed(1)} LUFS`; }
        const blob = await exportVideo({ project: proj || undefined, format: st.format, width: w, height: hh, fps: Number(st.fps), bitrate: (st.mbps || autoMbps()) * 1e6, t0: st.range === 'inout' ? p.inPoint : 0, t1: st.range === 'inout' ? p.outPoint : dur, includeAudio: st.audio, signal: ctrl.signal, onProgress: (f, m) => { prog.style.width = Math.round(f * 100) + '%'; msg.textContent = m || ''; } });
        downloadBlob(blob, `${safe}.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`);
        toast(`Exported ${(blob.size / 1e6).toFixed(1)} MB`, 'ok'); ctrl = null; return true;
      } catch (e) { console.error(e); msg.textContent = '✗ ' + e.message; toast(e.message, 'err', 6000); ctrl = null; return false; }
    } },
  ], { width: '560px', sticky: true });
}

const EXPORT_PRESETS = {
  custom: { label: 'Custom' },
  yt1080: { label: 'YouTube 1080p30', format: 'mp4', res: 1080, fps: 30, mbps: 12, loud: 'youtube', aspect: '16:9' },
  yt1080_60: { label: 'YouTube 1080p60 (gaming)', format: 'mp4', res: 1080, fps: 60, mbps: 16, loud: 'youtube', aspect: '16:9' },
  yt1440: { label: 'YouTube 1440p (sharper on upload)', format: 'mp4', res: 1440, fps: 60, mbps: 28, loud: 'youtube', aspect: '16:9' },
  yt4k: { label: 'YouTube 4K', format: 'mp4', res: 2160, fps: 30, mbps: 45, loud: 'youtube', aspect: '16:9' },
  shorts: { label: 'Shorts / TikTok / Reels 1080×1920', format: 'mp4', res: 1080, fps: 30, mbps: 12, loud: 'tiktok', aspect: '9:16' },
  shorts60: { label: 'Shorts 60 fps (gaming)', format: 'mp4', res: 1080, fps: 60, mbps: 16, loud: 'tiktok', aspect: '9:16' },
  twitch: { label: 'Twitch / stream VOD 1080p60', format: 'mp4', res: 1080, fps: 60, mbps: 12, loud: 'twitch', aspect: '16:9' },
  ig45: { label: 'Instagram feed 4:5', format: 'mp4', res: 1080, fps: 30, mbps: 10, loud: 'tiktok', aspect: '4:5' },
  quick: { label: 'Quick share 720p', format: 'mp4', res: 720, fps: 30, mbps: 5 },
};

function historyDialog() {
  const list = h('div', { style: { maxHeight: '60vh', overflow: 'auto' } });
  const render = () => {
    list.innerHTML = '';
    list.appendChild(h('div.hist-item', { onclick: () => { store.jumpTo(0); render(); } }, h('span', '◦ Open / start'), ''));
    store.undoStack.forEach((e, i) => list.appendChild(h('div.hist-item' + (i === store.undoStack.length - 1 ? '.cur' : ''), { onclick: () => { store.jumpTo(i + 1); render(); } }, h('span', `${i + 1}. ${e.label}`))));
    [...store.redoStack].reverse().forEach((e) => list.appendChild(h('div.hist-item.future', { onclick: () => { store.redo(); render(); } }, h('span', `↷ ${e.label}`))));
  };
  render();
  modal('History', list, [{ label: 'Close' }]);
}

function shortcutsDialog() {
  const rows = [['Space', 'Play / pause'], ['J / K / L', 'Shuttle reverse / stop / forward (repeat to speed up)'], ['← / →', 'Step 1 frame (Shift = 10)'], ['↑ / ↓', 'Previous / next edit point'], ['Alt+← / →', 'Nudge selection 1 frame'], ['V C B N Y H', 'Select · Razor · Ripple · Roll · Slip · Hand'], ['Ctrl+K / Ctrl+B', 'Split at playhead (Shift = all tracks)'], ['Del / Shift+Del', 'Delete / ripple delete'], ['Ctrl+C / X / V', 'Copy / cut / paste'], ['Ctrl+Alt+V', 'Paste attributes'], ['Ctrl+D', 'Duplicate'], ['Ctrl+Shift+D', 'Detach audio'], ['Ctrl+L', 'Link / unlink'], ['Ctrl+G / Ctrl+Shift+G', 'Group / ungroup'], ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / redo'], ['M · I · O', 'Marker · In · Out'], ['T · F', 'Add title · Freeze frame'], ['S', 'Toggle snapping'], ['+ / − / \\', 'Zoom timeline / fit'], ["'", 'Safe zones'], ['Ctrl+S · Ctrl+E · Ctrl+I', 'Save · Export · Import'], ['Ctrl+J  or  /', '✨ Ask AI: type what you want (runs on this device)'], ['Ctrl+wheel', 'Zoom timeline at cursor'], ['Alt+drag clip', 'Duplicate while moving'], ['Ctrl+click envelope', 'Add volume keyframe']];
  modal('Keyboard shortcuts', h('div', rows.map(([k, d]) => h('div.row', { style: { padding: '3px 0', borderBottom: '1px solid var(--line)' } }, h('kbd', { style: { minWidth: '170px', fontFamily: 'Roboto Mono', color: 'var(--accent2)' } }, k), h('span', d)))), [{ label: 'Close' }], { width: '620px' });
}
function aboutDialog() {
  modal('About FluxCut Studio', h('div', h('p', 'A hybrid AI + manual non-linear editor and photo studio that runs entirely in your browser. Media never leaves your machine; the built-in AI runs on your device: algorithms work instantly, and free models (Whisper, Kokoro voice, Opus-MT / M2M100 translation, MODNet, Tesseract) download once and then work offline. No account or subscription.'),
    h('p', h('b', 'Created by: Jan Armel J. Ajeno')),
    h('p.small', `Version: ${fmtVersion(currentVersion())}`),
    h('p.small.muted', 'Rendering: Canvas 2D + WebGL shaders · Audio: Web Audio · Export: WebCodecs + mp4-muxer / webm-muxer · Storage: IndexedDB.')), [{ label: 'Close' }]);
}
export { audio, section, ASPECTS, clipEnd };
