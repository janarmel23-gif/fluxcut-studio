// App shell: top bar menus, workspaces, dock tabs, resizers, keyboard shortcuts,
// persistence (autosave / recent projects / .fluxcut files), export dialog, history, scopes.
import { h, clamp, debounce, downloadBlob, fmtTC, canvas } from '../core/util.js';
import { APP_VERSION, RELEASE_NAME } from '../core/version.js';
import { store } from '../core/store.js';
import { newProject, projectDuration, editPoints, clipEnd } from '../core/model.js';
import * as ops from '../core/ops.js';
import * as storage from '../core/storage.js';
import { ensureRuntime, offlineAssets } from '../engine/media.js';
import { setEnvReady } from '../engine/exprEnv.js';
import { LANGS, currentLang, setLangPref, t as tr } from '../core/i18n.js';
import { initDocking, showPanel, layoutItems, rememberSizes, dualOn, setDual } from './docking.js';
import { LOUDNESS_TARGETS, normalizeLoudness } from '../engine/loudness.js';
import { transport } from '../engine/playback.js';
import { audio } from '../engine/audio.js';
import { exportDialog } from './exportDialog.js';
import { generateDemoMedia } from '../engine/demo.js';
import { initMediaBin, importFiles, openImportDialog } from './mediaBin.js';
import { initResponsive } from './mobile.js';
import { initPWA, installButton, installApp } from './pwa.js';
import { initUpdates, checkForUpdates, currentVersion, fmtVersion } from './updates.js';
import { initTimeline, zoom, zoomFit } from './timeline.js';
import { initViewer, captureFrame } from './viewer.js';
import { initDeviceCheck, deviceDialog } from './deviceCheck.js';
import { initInspector } from './inspector.js';
import { initGraph } from './graph.js';
import { initMixer } from './mixer.js';
import { initAIPanel } from './aiPanel.js';
import { initAIEditorPanel } from './aiEditorPanel.js';
import { initAgentPanel } from './agentPanel.js';
import { initLibrary } from './library.js';
import { openTextPicker, insertText } from './textPicker.js';
import { openThemePicker } from './themePicker.js';
import { openStickerPicker } from './stickerPicker.js';
document.addEventListener('fc:add-text', () => openTextPicker());
import { initHighlightsPanel } from './highlightsPanel.js';
import { initTutorialPanel } from './tutorialPanel.js';
import { initReviewPanel } from './reviewPanel.js';
import { initDirectorPanel } from './directorPanel.js';
import { openThumbnailMaker } from './thumbnail.js';
import { brandKitDialog, applyBrandKit } from './brandKit.js';
import { initImageStudio, freezeFrame, showImageStudio } from './imageStudio.js';
import { toast, modal, confirmDlg, selectEl, section } from './common.js';
import { initCommandBar, openCommandBar } from './commandBar.js';
import { recordVoiceDialog, screenRecordDialog, trackerDialog, removeObjectDialog, smartExtendRun } from './aiDialogs.js';
import { initOfflineSetup, openOfflineCard } from './offlineSetup.js';
import { ASPECTS } from '../core/defs.js';
import { initShortcuts, shortcutsDialog, keyOf, runAction } from './shortcuts.js';
import { makeCompound, makeMulticam, closeCompound, navPath, cutToAngle } from '../core/compound.js';
import { setExactFrames, exactFramesOn } from '../engine/frames.js';
import { initProjectRail, toggleRail } from './projectRail.js';
import { initPrefs, applyPrefs, isSimple, setMode, theme, setTheme } from './prefs.js';
import { registerCommand } from './menuRegistry.js';
import { drawScope, SCOPE_MODES, toggleViewerScopes, viewerScopesOn } from './scopes.js';
import { initColorNodes } from './colorNodes.js';
import { initGPU, RENDERERS, getRendererPref, setRendererPref, gpuStatus } from '../engine/gpu/index.js';
import { initProjects, openProjects, newProjectDlg, saveToPC, openFromPC, pcLink, unlinkPC, canPickFiles, renderRecents } from './projects.js';
const pro = () => import('./proPanels.js');
const insp = () => import('./inspectorPro.js');
const aiPro = () => import('./aiPro.js');
// The AI windows in aiPro.js are still being built: until then their menu items stay hidden.
export const AI_PRO_READY = true;
const proReady = (items) => (AI_PRO_READY ? items : items.filter((it) => it === '-' || !String(it.action).includes('aiPro('))).filter((it, i, a) => it !== '-' || (i > 0 && a[i - 1] !== '-' && i < a.length - 1));
const fxUI = () => import('./audioFxUI.js');

let pcEl, saveEl, nameEl, leftTabs = {}, rightPanes = {}, wsBtns = {}, dockingReady = false;
async function chooseLang(k) {
  if (k === currentLang()) return;
  setLangPref(k);
  if (await confirmDlg(tr('Interface language'), `${LANGS[k]}: reload the page now? Your project is saved first.`, 'Reload')) { await saveAll(); location.reload(); }
}
function toggleDual(on = !dualOn()) {
  if (!setDual(on)) return;
  pro().then((m) => { m.closePanel('source'); if (on) m.openSourceMonitor(store.primaryClip?.assetId || null); });
}
document.addEventListener('fc:srcdock-closed', () => { if (dualOn()) setDual(false); });

export function initApp() {
  buildTopbar();
  applyPrefs();
  buildLeft();
  buildRight();
  initViewer(document.getElementById('viewer'));
  initDeviceCheck(); // look at this PC / laptop / phone and pick settings that keep it smooth
  initTimeline(document.getElementById('timeline'));
  initImageStudio(document.getElementById('imagestudio'), rightPanes.image);
  initResizers();
  initKeys();
  initPersistence();
  initResponsive({ showLeft, exportDialog });
  initPWA({ onFiles: (files) => { const proj = files.filter((f) => /\.fluxcut$/i.test(f.name)); for (const f of proj) openFromPC(f, f._handle); const rest = files.filter((f) => !proj.includes(f)); if (rest.length) importFiles(rest); } });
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
  // items: { label (text or () => text), act (shortcut action id → live key hint), key, action, pro (hidden in Simple mode) }
  //        { label, sub: [items] } (a submenu) or '-'
  const close = () => m.classList.remove('open');
  const plain = (l) => String(typeof l === 'function' ? l() : l).replace(/^[☑☐]\s*/, '');
  const rowsOf = (list, path) => list.map((it) => {
    if (it === '-') return h('div.sep');
    if (it.sub) {
      const subRows = rowsOf(it.sub, `${path} › ${it.label}`);
      const row = h('div.item.has-sub' + (it.pro ? '.pro-only' : ''), { onclick: (e) => { e.stopPropagation(); if (e.target.closest('.drop.sub')) return; const was = row.classList.contains('open-sub'); row.parentElement.querySelectorAll(':scope > .open-sub').forEach((x) => x.classList.remove('open-sub')); row.classList.toggle('open-sub', !was); } }, h('span', it.label), h('span.sub-arrow', '▸'), h('div.drop.sub', subRows));
      row._sync = () => subRows.forEach((r) => r._sync?.()); return row;
    }
    const kb = h('kbd'), lab = h('span');
    const row = h('div.item' + (it.pro ? '.pro-only' : ''), { onclick: (e) => { e.stopPropagation(); close(); it.action(); } }, lab, kb);
    row._sync = () => { lab.textContent = typeof it.label === 'function' ? it.label() : it.label; const k = it.act ? keyOf(it.act) : it.key || ''; kb.textContent = k; kb.style.display = k ? '' : 'none'; };
    if (!it.noSearch) registerCommand(`${path} › ${plain(it.label)}`, it.action, { pro: !!it.pro, act: it.act });
    row._sync(); return row;
  });
  const rows = rowsOf(items, label);
  const drop = h('div.drop', rows);
  const m = h('div.menu', h('button', { onclick: (e) => { e.stopPropagation(); const was = m.classList.contains('open'); document.querySelectorAll('.menu.open').forEach((x) => x.classList.remove('open')); if (!was) { rows.forEach((r) => r._sync?.()); drop.querySelectorAll('.open-sub').forEach((x) => x.classList.remove('open-sub')); m.classList.add('open'); } } }, label), drop);
  return m;
}
document.addEventListener('click', () => document.querySelectorAll('.menu.open').forEach((x) => x.classList.remove('open')));

function buildTopbar() {
  const tb = document.getElementById('topbar');
  nameEl = h('input.proj-name', { value: store.project.name, title: 'Project name' });
  nameEl.addEventListener('change', () => store.commit('Rename project', (p) => (p.name = nameEl.value || 'Untitled Project')));
  nameEl.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') nameEl.blur(); });
  saveEl = h('span.save-state', ''); pcEl = h('span.save-state.pc', { title: 'Autosaves to this file on your PC', onclick: () => saveToPC() }, '');
  const ws = h('div.ws-tabs', [['edit', 'Edit'], ['color', 'Color'], ['audio', 'Audio'], ['image', 'Image']].map(([k, l]) => (wsBtns[k] = h('button', { onclick: () => setWorkspace(k) }, l))));
  tb.append(
    h('div.logo', { title: 'FluxCut Studio · Created by: Jan Armel J. Ajeno' }, h('img', { src: 'assets/icon.svg', alt: '' }), h('span.logo-txt', h('span', h('b', 'FluxCut'), ' Studio', h('span.ver', { title: `Version ${APP_VERSION} (${RELEASE_NAME})` }, `v${APP_VERSION.replace(/\.0$/, '')}`)), h('small.credit', 'Created by: Jan Armel J. Ajeno'))),
    menu('File', [
      { label: 'New project…', act: 'newProject', action: newProjectDlg },
      { label: 'Projects…', act: 'open', action: openProjects },
      { label: 'New from a template…', action: () => import('./designPicker.js').then((m) => m.openTemplatesPicker()) },
      { label: '🤖 Auto-edit a folder with the AI team…', action: () => import('./agentStudio.js').then((m) => m.openFolderAutoEdit()) },
      { label: 'New timeline…', pro: true, action: () => import('./timeline.js').then((m) => m.newTimelineDlg()) },
      { label: 'Save', act: 'save', action: () => saveAll() },
      '-', { label: () => (canPickFiles() ? 'Save to PC…' : 'Download project file…'), action: () => saveToPC() },
      { label: 'Save to PC as…', action: () => saveToPC({ as: true }) },
      { label: 'Open from PC…', action: () => openFromPC() },
      { label: 'Stop saving this project to its PC file', action: () => unlinkPC(), pro: true },
      '-', { label: 'Import media…', act: 'import', action: openImportDialog }, { label: '📁 Import a folder (keeps its folders)…', action: () => import('./mediaBin.js').then((m) => m.importFolder()) },
      { label: 'Load demo media', action: loadDemo },
      '-', { label: 'Brand kit…', action: brandKitDialog },
      { label: 'Apply brand kit to this project', action: () => applyBrandKit() },
      { label: 'Thumbnail maker…', action: () => openThumbnailMaker() },
      '-', { label: 'Export video / image…', act: 'export', action: () => exportDialog() },
      { label: '📱 Versions for every platform (YouTube, Shorts, TikTok, Reels…)…', action: () => import('./platforms.js').then((m) => m.openPlatforms()) },
      { label: '✅ Export check (gaps, black frames, loudness, text size)…', action: () => import('./exportCheck.js').then((m) => m.openExportCheck({ onExport: () => import('./exportDialog.js').then((d) => d.exportDialog()) })) },
      { label: 'Export GIF / image sequence…', action: () => exportDialog('gif') },
      { label: 'Export audio only (WAV / M4A)…', action: () => exportDialog('audio') },
      { label: 'Export timeline for Premiere / Resolve / FCP…', action: () => exportDialog('xml'), pro: true },
      { label: 'Import timeline from Premiere / Resolve / FCP…', pro: true, action: () => import('./importTimeline.js').then((m) => m.importTimelineDialog()) },
      '-', { label: 'Install app on this device…', action: installApp },
    ]),
    menu('Edit', [
      { label: 'Undo', act: 'undo', action: () => store.undo() }, { label: 'Redo', act: 'redo', action: () => store.redo() },
      { label: 'History…', action: historyDialog },
      '-', { label: 'Cut', act: 'cut', action: ops.cut }, { label: 'Copy', act: 'copy', action: ops.copy }, { label: 'Paste', act: 'paste', action: () => ops.paste() },
      { label: 'Paste attributes', act: 'pasteAttr', action: ops.pasteAttributes, pro: true }, { label: 'Duplicate', act: 'duplicate', action: ops.duplicate },
      '-', { label: 'Select all', act: 'selectAll', action: ops.selectAll }, { label: 'Delete', act: 'delete', action: () => ops.deleteSelected(false) }, { label: 'Ripple delete', act: 'rippleDelete', action: () => ops.deleteSelected(true) },
    ]),
    menu('Clip', [
      { label: 'Split at playhead', act: 'split', action: () => ops.splitAt() }, { label: 'Split all tracks', act: 'splitAll', action: () => ops.splitAt(store.ui.time, true) },
      { label: 'Detach audio', act: 'detach', action: () => toast(ops.detachAudio() ? 'Audio detached' : 'Select a video clip with audio') },
      '-', { label: 'Frames, grids & mockups…', action: () => import('./designPicker.js').then((m) => m.openFramesPicker()) },
      { label: '✏ Draw on the picture', action: () => import('./drawTool.js').then((m) => m.openDraw()) },
      { label: '📊 Add an animated chart…', action: () => import('./chartDialog.js').then((m) => m.openChartDialog()) },
      { label: '🎬 Create an Animation (record a path)…', action: () => onClip((c) => import('./viewer.js').then((m) => m.armMotionRecord(c.id))) },
      { label: '✨ Magic Write…', action: () => import('./canvaTools.js').then((m) => m.openMagicWrite()) },
      { label: 'Scenes view (storyboard)', action: () => import('./storyboard.js').then((m) => m.toggleStoryboard()) },
      '-', { label: 'Ripple trim start to playhead', act: 'trimStart', action: () => { if (!ops.trimToPlayhead('start')) toast('Put the playhead inside a clip'); } },
      { label: 'Ripple trim end to playhead', act: 'trimEnd', action: () => { if (!ops.trimToPlayhead('end')) toast('Put the playhead inside a clip'); } },
      { label: 'Select all clips after the playhead', act: 'selectForward', action: () => ops.selectFromPlayhead(1) },
      { label: 'Select all clips before the playhead', act: 'selectBackward', action: () => ops.selectFromPlayhead(-1) },
      { label: 'Punch in / out (zoom 115 %)', act: 'punchIn', action: () => { if (!ops.punchIn()) toast('Select a video or photo clip'); } },
      { label: 'Jump-cut zoom on every second clip', action: () => { const n = ops.punchAlternate(); toast(n ? `Punched in on ${n} clips of the main track` : 'Needs two or more clips on the main video track'); } },
      { label: "Copy this clip's transition to every cut", action: () => { const n = ops.transitionToAll(); toast(n < 0 ? 'Select a clip that has a transition first' : n ? `Transition added to ${n} cuts` : 'No other cuts found'); } },
      '-',
      { label: 'Link / Unlink', act: 'link', action: ops.toggleLink, pro: true }, { label: 'Group', act: 'group', action: ops.group }, { label: 'Ungroup', act: 'ungroup', action: ops.ungroup },
      '-', { label: 'Nest into compound clip', act: 'nest', action: () => tryRun(() => makeCompound()), pro: true },
      { label: 'Create multicam clip from selection', action: () => tryRun(() => makeMulticam()), pro: true },
      { label: 'Open in source monitor (match frame)', act: 'matchFrame', action: () => runAction('matchFrame'), pro: true },
      { label: 'Parent to… / unparent', act: 'parent', action: () => runAction('parent'), pro: true },
      { label: 'Add null object', pro: true, action: () => pro().then((m) => { const id = m.createNull(); store.select([id]); toast('Null object added — parent clips to it from the Inspector', 'ok'); }) },
      '-', { label: 'Draw pen mask', act: 'pen', action: () => runAction('pen') },
      { label: 'Track matte from the track above', pro: true, action: () => { const c = store.primaryClip; if (!c) return toast('Select a clip first'); ops.addEffect('trackMatte', [c.id]); store.commit('Track matte', (p) => { const cl = p.clips[c.id], f = cl.effects.at(-1), i = p.tracks.findIndex((t) => t.id === cl.trackId); f.data.track = p.tracks.slice(0, i).reverse().find((t) => t.kind !== 'audio')?.id || null; }); toast('Track matte added — set the matte track in the Inspector', 'ok'); } },
      '-', { label: 'Add text…', act: 'addText', action: openTextPicker }, { label: 'Themes & backgrounds…', action: openThemePicker }, { label: 'Stickers…', action: openStickerPicker }, { label: 'Add plain title', action: () => insertText('title') }, { label: 'Add adjustment layer', action: () => ops.addGenerated('adjustment') },
      { label: 'Ken Burns on selection', action: () => ops.kenBurns() }, { label: 'Freeze frame → Image Studio', act: 'freeze', action: () => freezeFrame(captureFrame) },
      '-', { label: 'Add marker', act: 'marker', action: () => ops.addMarker() }, { label: 'Marker list…', act: 'markers', action: () => pro().then((m) => m.openMarkers()) }, { label: 'Set In', act: 'markIn', action: () => ops.setInOut('in') }, { label: 'Set Out', act: 'markOut', action: () => ops.setInOut('out') },
    ]),
    menu('View', [
      { label: 'Zoom timeline in', act: 'zoomIn', action: () => zoom(1.4) }, { label: 'Zoom timeline out', act: 'zoomOut', action: () => zoom(1 / 1.4) }, { label: 'Zoom to fit', act: 'zoomFit', action: zoomFit },
      { label: 'Toggle safe zones', act: 'safeZones', action: () => store.setUI({ safeZones: !store.ui.safeZones }) },
      { label: () => `${store.ui.compare ? '☑' : '☐'} Before / after compare (split)`, act: 'compare', action: () => runAction('compare') },
      '-', { label: () => `${isSimple() ? '☑' : '☐'} Simple mode (hide pro tools)`, action: () => toggleMode() },
      { label: 'Theme', sub: [{ label: () => `${theme() === 'dark' ? '☑' : '☐'} Dark`, action: () => setTheme('dark') }, { label: () => `${theme() === 'light' ? '☑' : '☐'} Light`, action: () => setTheme('light') }] },
      { label: () => `${viewerScopesOn() ? '☑' : '☐'} Scopes on the viewer`, pro: true, action: () => { if (store.ui.workspace === 'image') setWorkspace('edit'); toggleViewerScopes(); } },
      { label: 'Language', sub: Object.entries(LANGS).map(([k, n]) => ({ label: () => `${currentLang() === k ? '☑' : '☐'} ${n}`, action: () => chooseLang(k) })) },
      { label: 'Renderer', pro: true, sub: Object.entries(RENDERERS).map(([k, name]) => ({ label: () => `${getRendererPref() === k ? '☑' : '☐'} ${name}`, action: () => chooseRenderer(k) })) },
      { label: 'Bigger / smaller interface…', action: () => toast(`Press ${/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'} + to make everything bigger, ${/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'} − smaller, ${/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'} 0 to reset. FluxCut remembers it.`, 'ok', 7000) },
      '-', { pro: true, label: () => `${exactFramesOn() ? '☑' : '☐'} Exact frames (frame-accurate preview)`, action: () => { setExactFrames(!exactFramesOn()); toast(exactFramesOn() ? 'Exact frames on: the preview decodes the precise frame (WebCodecs)' : 'Exact frames off: faster, approximate preview while paused', 'ok', 4000); store.emit('ui', {}); } },
      { pro: true, label: () => `${store.ui.hidePaths ? '☐' : '☑'} Motion paths in the viewer`, action: () => store.setUI({ hidePaths: !store.ui.hidePaths }) },
      { pro: true, label: () => `${store.ui.audioScrub === false ? '☐' : '☑'} Audio scrubbing`, act: 'audioScrub', action: () => runAction('audioScrub') },
    ]),
    menu('Window', [
      { label: 'Projects sidebar: pin / auto-hide', action: () => toggleRail() },
      { label: 'Review & comments', action: () => document.dispatchEvent(new CustomEvent('fc:tab', { detail: 'review' })) },
      '-',
      { label: 'Source monitor', act: 'sourceMonitor', action: () => runAction('sourceMonitor'), pro: true },
      { label: () => `${dualOn() ? '☑' : '☐'} Dual monitor (source beside program)`, pro: true, action: () => toggleDual() },
      { label: 'Layout', pro: true, sub: layoutItems() },
      { label: 'Multicam angle viewer', pro: true, action: () => { const c = multicamAt(); if (c) pro().then((m) => m.openAngleViewer(c.id)); else toast('Select a multicam clip (Clip → Create multicam clip)'); } },
      { label: 'Marker list', act: 'markers', action: () => pro().then((m) => m.openMarkers()), noSearch: true },
      '-', { label: 'Audio buses (Dialogue / Music / SFX)', action: () => fxUI().then((m) => m.openBuses()), pro: true },
      { label: 'Track effects (selected track)', pro: true, action: () => { const id = store.ui.selectedTrack || store.primaryClip?.trackId; if (id) fxUI().then((m) => m.openTrackFx(id)); else toast('Click a track header first'); } },
      { label: 'Master effects', action: () => fxUI().then((m) => m.openBusFx('master')), pro: true },
      '-', { label: 'History', action: historyDialog, noSearch: true },
    ]),
    menu('AI', [
      { label: '✨ Ask AI (type what you want)…', act: 'askAI', action: () => openCommandBar() },
      '-',
      { label: '🌐 Translate the whole design…', action: () => import('./canvaTools.js').then((m) => m.openTranslateDesign()) }, { label: 'Picture', sub: proReady([{ label: '✨ Magic Enhance (selected clip)', action: () => onClip((c) => import('./clipToolbar.js').then((m) => m.runMagic(c.id))) }, { label: '✨ Magic Enhance all clips', action: () => import('./clipToolbar.js').then((m) => m.runMagicAll()) }, '-', { label: 'Remove background (no green screen)', action: () => onClip((c) => insp().then((m) => m.aiCutout(c.id))) }, { label: 'Magic mask: click a subject', action: () => onClip((c) => insp().then((m) => m.aiMagicMask(c.id))) }, { label: 'Remove an object from video…', action: () => removeObjectDialog() }, { label: 'Track an object…', action: () => trackerDialog() }, '-', { label: 'Enhance quality (fix pixelated / blurry)', action: () => onClip((c) => insp().then((m) => m.enhanceClip(c.id))) }, { label: 'Enhance all pixelated clips', action: () => insp().then((m) => m.enhanceAll()) }, { label: 'AI upscale 2×', action: () => onClip((c) => insp().then((m) => m.aiUpscale(c.id, 2))) }, '-', { label: 'Portrait blur · depth fog · 3D photo…', action: () => onClip((c) => aiPro().then((m) => m.depthMenu(c.id))) }, { label: 'Smooth slow motion (optical flow)', action: () => onClip((c) => { store.commit('Optical flow slow motion', (p) => { const cl = p.clips[c.id]; if (cl.type === 'video') cl.frameBlend = 'optical'; }); toast('Optical-flow frames on — slow the clip below 100% speed', 'ok', 4000); }) }, { label: 'Smart extend clip (fill the gap after it)', action: () => smartExtendRun(null, 'end') }]) },
      { label: 'Sound', sub: proReady([{ label: '✨ Studio Sound (selected clip)', action: () => { const c = ops.soundClips()[0]; if (!c) { toast('Select a clip with a voice'); return; } import('./clipToolbar.js').then((m) => m.runStudio(c.id)); } }, '-', { label: 'Voice cleanup…', action: () => onClip((c) => aiPro().then((m) => m.voiceCleanup(c.id))) }, { label: 'Split stems (vocals / music)…', action: () => aiPro().then((m) => m.stemsNote()) }, { label: 'Record voiceover…', action: () => recordVoiceDialog() }, { label: 'Make music…', action: () => openCommandBar('add upbeat music ') }]) },
      { label: 'Words', sub: proReady([{ label: 'Auto captions', action: () => openCommandBar('add captions') }, { label: 'Transcribe with speaker labels…', action: () => onClip((c) => aiPro().then((m) => m.speakerLabels(c.id))) }, { label: 'Auto-dub into another language…', action: () => onClip((c) => aiPro().then((m) => m.dubDialog(c.id))) }, { label: 'Speech model (Whisper size)…', action: () => aiPro().then((m) => m.whisperSettings()) }]) },
      { label: 'Find', sub: proReady([{ label: 'Find in footage (describe a shot)…', action: () => aiPro().then((m) => m.searchDialog()) }, { label: 'B-roll suggestions from the script…', action: () => aiPro().then((m) => m.brollDialog()) }]) },
      { label: 'Auto-edit', sub: [{ label: 'AI Auto-Edit (first cut)', action: () => document.dispatchEvent(new CustomEvent('fc:tab', { detail: 'ai' })) }, { label: 'Smart Director', action: () => document.dispatchEvent(new CustomEvent('fc:tab', { detail: 'director' })) }, { label: 'Highlights & Shorts', action: () => document.dispatchEvent(new CustomEvent('fc:tab', { detail: 'highlights' })) }, { label: 'Tutorial tools', action: () => document.dispatchEvent(new CustomEvent('fc:tab', { detail: 'tutorial' })) }, { label: 'Record screen…', action: () => screenRecordDialog() }] },
      '-',
      { label: 'AI settings', sub: proReady([{ label: 'Ask AI agent (Claude / on-device LLM)…', action: () => aiPro().then((m) => m.agentSettings()) }, { label: 'Online & offline mode…', action: () => openOfflineCard() }, { label: 'Built-in AI & offline models…', action: () => { document.dispatchEvent(new CustomEvent('fc:tab', { detail: 'ai' })); document.dispatchEvent(new CustomEvent('fc:builtin-ai')); } }]) },
    ]),
    menu('Help', [
      { label: 'Take the tour', action: () => import('./tour.js').then((m) => m.startTour()) },
      { label: "✨ What's new", action: () => import('./whatsNew.js').then((m) => m.openWhatsNew()) },
      { label: 'Keyboard shortcuts (Premiere / Resolve / FCP keys)…', act: 'help', action: shortcutsDialog },
      { label: 'Search every command…', key: 'Ctrl+J', action: () => openCommandBar(), noSearch: true },
      '-', { label: 'Device check…', action: deviceDialog }, { label: 'Check for updates…', action: () => checkForUpdates(true) }, { label: 'About FluxCut', action: aboutDialog },
    ]),
    modeSwitch(), ws, h('button.btn.small.proj-btn', { onclick: () => openProjects(), title: 'Projects: recent, new, rename, delete' }, '📁 Projects'), nameEl, saveEl, pcEl,
    h('button.btn.small.ask-btn', { onclick: () => openCommandBar(), title: 'Tell the AI what to do: runs on this device (Ctrl+J)' }, '✨ Ask AI'),
    installButton(),
    h('button.btn.primary.export-btn', { onclick: () => exportDialog(), title: 'Export (Ctrl+E)' }, '⬇ Export'));
  store.on('project', (e) => { if (e?.reset) nameEl.value = store.project.name; });
  setEnvReady(() => store.emit('time')); // a sound's loudness is ready for expressions: redraw
  document.addEventListener('fc:project-name', () => { nameEl.value = store.project.name; });
}

function modeSwitch() {
  const b = (m, l, tip) => h('button', { title: tip, onclick: () => { if (isSimple() !== (m === 'simple')) toggleMode(); } }, l);
  const el = h('div.ws-tabs.mode-switch', b('simple', 'Simple', 'Simple: the essentials, big buttons'), b('pro', 'Pro', 'Pro: every tool (roll / slip, multicam, buses, scopes, graph editor…)'));
  const sync = () => { el.children[0].classList.toggle('on', isSimple()); el.children[1].classList.toggle('on', !isSimple()); };
  document.addEventListener('fc:prefs', sync); sync(); return el;
}
function setWorkspace(ws) {
  store.ui.workspace = ws;
  for (const [k, b] of Object.entries(wsBtns)) b.classList.toggle('on', k === ws);
  document.body.classList.toggle('ws-image', ws === 'image');
  document.getElementById('viewer').classList.toggle('hidden', ws === 'image');
  document.getElementById('imagestudio').classList.toggle('hidden', ws !== 'image');
  for (const [k, el] of Object.entries(rightPanes)) el.classList.toggle('hidden', !(k === ws || (k === 'edit' && (ws === 'edit' || ws === 'color' || ws === 'audio'))));
  rightPanes.scopes.classList.toggle('hidden', ws !== 'color');
  rightPanes.nodes.classList.toggle('hidden', ws !== 'color');
  if (ws === 'color') store.emit('ui', {});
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
  for (const [k, label] of [['media', 'Media'], ['agent', '🧠 AI Agent'], ['aieditor', '🤖 AI Editor'], ['ai', '✨ AI'], ['director', '🎬 Director'], ['highlights', '🎮 Highlights'], ['tutorial', '🎓 Tutorial'], ['review', '💬 Review'], ['library', 'Library']]) {
    leftTabs[k] = h('button', { onclick: () => showLeft(k) }, label); tabs.appendChild(leftTabs[k]);
    bodies[k] = h('div.tab-body.hidden', { style: { display: 'flex', flexDirection: 'column' } });
  }
  left.append(tabs, ...Object.values(bodies));
  initMediaBin(bodies.media); initAgentPanel(bodies.agent); initAIEditorPanel(bodies.aieditor); initAIPanel(bodies.ai); initDirectorPanel(bodies.director); initHighlightsPanel(bodies.highlights); initTutorialPanel(bodies.tutorial); initReviewPanel(bodies.review); initLibrary(bodies.library);
  leftTabs._bodies = bodies;
  showLeft('media');
}
function showLeft(k) {
  if (dockingReady) { showPanel(k); return; }
  for (const [key, b] of Object.entries(leftTabs)) if (key !== '_bodies') b.classList.toggle('on', key === k);
  for (const [key, b] of Object.entries(leftTabs._bodies)) b.classList.toggle('hidden', key !== k);
}
function buildRight() {
  const right = document.getElementById('right');
  rightPanes.scopes = h('div.hidden.pro-only', { style: { borderBottom: '1px solid var(--line)' } });
  rightPanes.nodes = h('div.hidden.cn-pane');
  rightPanes.mixer = h('div.hidden', { style: { height: '46%', borderBottom: '1px solid var(--line)', flexShrink: 0 } });
  rightPanes.edit = h('div', { style: { flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 } });
  rightPanes.image = h('div.hidden', { style: { flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 } });
  const insp = h('div', { style: { flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 } });
  rightPanes.edit.append(h('div.tabs', h('button.on', 'Inspector · Effect Controls')), insp);
  right.append(rightPanes.scopes, rightPanes.nodes, rightPanes.mixer, rightPanes.edit, rightPanes.image);
  initInspector(insp); initGraph(rightPanes.edit);
  const left = document.getElementById('left');
  initDocking({ leftTabs: left.querySelector('.left-tabs'), left, buttons: Object.fromEntries(Object.entries(leftTabs).filter(([k]) => k !== '_bodies')), bodies: leftTabs._bodies, rightPane: rightPanes.edit, onWorkspace: setWorkspace });
  dockingReady = true; initMixer(rightPanes.mixer); initScopes(rightPanes.scopes); initColorNodes(rightPanes.nodes);
}

// ── scopes (Color workspace; drawing in scopes.js) ──────────────────
function initScopes(el) {
  const mode = selectEl(SCOPE_MODES, 'wave', () => {});
  const cv = h('canvas', { width: 640, height: 300, style: { width: '100%', height: '150px', display: 'block', background: '#07070a' } });
  el.append(h('div.row.pad', { style: { padding: '6px 10px' } }, h('b.small', 'Scopes'), h('span.grow'), mode), cv);
  const x = cv.getContext('2d');
  setInterval(() => { if (!el.classList.contains('hidden')) drawScope(x, mode.value); }, 120);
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
      const up = () => { r.classList.remove('drag'); r.removeEventListener('pointermove', mv); r.removeEventListener('pointerup', up); rememberSizes(); };
      r.addEventListener('pointermove', mv); r.addEventListener('pointerup', up);
    });
  }
}

// ── shortcuts (registry + keymaps in shortcuts.js) ───────────────────
const tryRun = (fn) => { try { return fn(); } catch (e) { toast(e.message, 'err', 5000); return null; } };
const onClip = (fn) => { const c = store.primaryClip; if (!c) { toast('Select a clip on the timeline first'); return; } fn(c); };
/** The multicam clip to switch: the selected one, else the one under the playhead. */
function multicamAt(t = store.ui.time) {
  const c = store.primaryClip;
  if (c?.type === 'multicam') return c;
  return Object.values(store.project.clips).find((x) => x.type === 'multicam' && t >= x.start && t < clipEnd(x)) || null;
}
function initKeys() {
  const fps = () => store.project.settings.fps;
  const tool = (t) => () => store.setUI({ tool: t });
  const cam = (n) => () => {
    const c = multicamAt(); const mc = c && store.project.multicams?.[c.multicamId];
    if (!c || !mc || n > mc.angles.length) return false;
    const t = Math.min(Math.max(store.ui.time, c.start), clipEnd(c) - 1e-3);
    cutToAngle(c.id, n - 1, t); toast(`🎥 ${mc.angles[n - 1].name || 'Camera ' + n}`, '', 800);
  };
  const srcEdit = (mode) => () => pro().then((m) => m.sourceEdit(mode));
  const H = {
    play: () => transport.toggle(), shuttleBack: () => transport.shuttle(-1), shuttleStop: () => transport.shuttle(0), shuttleFwd: () => transport.shuttle(1),
    stepBack: () => transport.step(-1), stepFwd: () => transport.step(1), stepBack10: () => transport.step(-10), stepFwd10: () => transport.step(10),
    prevEdit: () => { const pts = editPoints(store.project).filter((t) => t < store.ui.time - 1e-3); if (pts.length) transport.seek(pts[pts.length - 1]); },
    nextEdit: () => { const pt = editPoints(store.project).find((t) => t > store.ui.time + 1e-3); if (pt != null) transport.seek(pt); },
    home: () => transport.seek(0), end: () => transport.seek(projectDuration(store.project)),
    audioScrub: () => { const on = store.ui.audioScrub === false; store.setUI({ audioScrub: on }); toast(on ? 'Audio scrubbing on' : 'Audio scrubbing off', '', 1500); },
    toolSelect: tool('select'), toolRazor: tool('razor'), toolRipple: tool('ripple'), toolRoll: tool('roll'), toolSlip: tool('slip'), toolSlide: tool('slide'), toolHand: tool('hand'),
    snapping: () => store.setUI({ snapping: !store.ui.snapping }),
    pen: () => { const c = store.primaryClip; if (!c) { toast('Select a clip, then draw its mask'); return; } import('./viewerTools.js').then((m) => m.startPen(c.id)); },
    split: () => ops.splitAt(store.ui.time, false), splitAll: () => ops.splitAt(store.ui.time, true),
    delete: () => ops.deleteSelected(false), rippleDelete: () => ops.deleteSelected(true),
    undo: () => store.undo(), redo: () => store.redo(), copy: ops.copy, cut: ops.cut, paste: () => ops.paste(), pasteAttr: ops.pasteAttributes,
    duplicate: ops.duplicate, selectAll: ops.selectAll,
    escape: () => { if (!store.ui.selection.size && navPath(store.project).length) closeCompound(1); else store.clearSelection(); },
    nudgeLeft: () => ops.nudge(-1 / fps()), nudgeRight: () => ops.nudge(1 / fps()),
    detach: () => toast(ops.detachAudio() ? 'Audio detached' : 'Select a video clip with audio'), link: ops.toggleLink, group: ops.group, ungroup: ops.ungroup,
    nest: () => tryRun(() => makeCompound()),
    matchFrame: () => { const c = store.primaryClip || Object.values(store.project.clips).find((x) => (x.type === 'video' || x.type === 'image') && store.ui.time >= x.start && store.ui.time < clipEnd(x)); if (c) pro().then((m) => m.matchFrame(c.id)); else pro().then((m) => m.openSourceMonitor()); },
    freeze: () => freezeFrame(captureFrame), addText: openTextPicker,
    parent: () => onClip((c) => pro().then((m) => m.parentDialog(c.id))),
    insert: srcEdit('insert'), overwrite: srcEdit('overwrite'), replace: srcEdit('replace'), append: srcEdit('append'),
    sourceMonitor: () => pro().then((m) => m.openSourceMonitor(store.primaryClip?.assetId || null)),
    marker: () => ops.addMarker(), markIn: () => ops.setInOut('in'), markOut: () => ops.setInOut('out'), markers: () => pro().then((m) => m.openMarkers()),
    cam1: cam(1), cam2: cam(2), cam3: cam(3), cam4: cam(4), cam5: cam(5), cam6: cam(6), cam7: cam(7), cam8: cam(8), cam9: cam(9),
    zoomIn: () => zoom(1.4), zoomOut: () => zoom(1 / 1.4), zoomFit, safeZones: () => store.setUI({ safeZones: !store.ui.safeZones }), help: shortcutsDialog,
    compare: () => { store.setUI({ compare: !store.ui.compare }); toast(store.ui.compare ? 'Before / after: left of the line is without effects — drag the line' : 'Compare off'); },
    nextTake: () => { const c = store.selectedClips.find((x) => x.takes?.length); if (!c) { toast('Select an audition clip (right-click clips → Make an audition)'); return; } import('../core/clipExtras.js').then((m) => store.commit('Next take', (p) => m.nextTake(p, c.id, 1))); },
    save: () => saveAll(), open: openProjects, export: () => exportDialog(), import: openImportDialog, newProject: newProjectDlg,
    askAI: () => openCommandBar(),
    trimStart: () => { if (!ops.trimToPlayhead('start')) toast('Put the playhead inside a clip to trim it'); },
    trimEnd: () => { if (!ops.trimToPlayhead('end')) toast('Put the playhead inside a clip to trim it'); },
    selectForward: () => toast(`${ops.selectFromPlayhead(1)} clips selected after the playhead`, '', 1500),
    selectBackward: () => toast(`${ops.selectFromPlayhead(-1)} clips selected before the playhead`, '', 1500),
    punchIn: () => { if (!ops.punchIn()) toast('Select a video or photo clip to punch in'); },
  };
  initShortcuts(H, { blocked: (e) => store.ui.workspace === 'image' && !(e.ctrlKey || e.metaKey) });
  // audio scrubbing: dragging the playhead or stepping frames plays a short grain of sound
  store.on('time', () => { if (store.ui.audioScrub !== false && !store.ui.playing) audio.scrub(store.project, store.ui.time); });
}

// ── persistence ──────────────────────────────────────────────────────
async function initPersistence() {
  const autosave = debounce(() => save(false), 1500);
  store.on('project', () => { if (!store.inGesture) { saveEl.textContent = '● unsaved'; autosave(); } });
  addEventListener('beforeunload', (e) => { if (store.ui.dirty) { save(false); e.preventDefault(); } });
  try {
    const last = await storage.getMeta('lastProject');
    const p = last && (await storage.loadProject(last));
    const returning = !!p || (await storage.listProjects().catch(() => [])).length > 0;
    initPrefs({ returning });
    initGPU().catch((e) => console.warn('WebGPU start failed', e));
    if (!returning) import('./tour.js').then((m) => { if (!m.tourDone()) setTimeout(() => m.startTour(), 1200); });
    import('./whatsNew.js').then((m) => m.maybeShowWhatsNew(returning)); // once after each update
    const crashed = uncleanExit();
    if (p) { await openProject(p, true); toast(crashed ? `FluxCut didn’t close normally last time — “${p.name}” was restored from its last autosave (${new Date(p.updatedAt || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})` : `Restored “${p.name}”`, crashed ? 'ok' : undefined, crashed ? 9000 : undefined); }
    else saveEl.textContent = 'new project';
    initProjects({ openProject, newProj, save, setStatus: (t, pc) => { if (t != null) saveEl.textContent = t; if (pc != null) pcEl.textContent = pc; } });
    initProjectRail();
  } catch (e) { console.warn('Persistence unavailable', e); saveEl.textContent = 'not saved (storage blocked)'; }
}
function chooseRenderer(k) {
  setRendererPref(k); store.emit('time');
  const s = gpuStatus();
  if (k === 'compatible') toast('Compatible renderer: every frame is drawn with Canvas 2D', 'ok');
  else setTimeout(() => { const s2 = gpuStatus(); toast(s2.active === 'webgpu' ? 'WebGPU renderer on: frames are built on the graphics card' : `WebGPU isn’t available here${s2.error ? ` (${s2.error})` : ''} — using the compatible renderer`, s2.active === 'webgpu' ? 'ok' : 'warn', 5000); }, s.status === 'ready' ? 0 : 1500);
}
// crash recovery: a heartbeat in localStorage tells whether FluxCut closed normally last time (other open tabs keep it fresh)
function uncleanExit() {
  const K = 'fc-alive', prev = Number(localStorage.getItem(K) || 0), crashed = !!prev && Date.now() - prev > 15000;
  const beat = () => { try { localStorage.setItem(K, String(Date.now())); } catch {} };
  beat(); setInterval(beat, 5000);
  addEventListener('pagehide', () => { try { localStorage.removeItem(K); } catch {} });
  return crashed;
}
function toggleMode() {
  setMode(isSimple() ? 'pro' : 'simple');
  toast(isSimple() ? 'Simple mode: the essentials only. Pro tools are a click away (View → Simple mode, or the Simple / Pro switch)' : 'Pro mode: every tool is shown', 'ok', 5000);
}
async function save(explicit) {
  try {
    const thumb = await projectThumb();
    await storage.saveProject(store.project, thumb);
    document.dispatchEvent(new CustomEvent('fc:saved'));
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
async function newProj(name = 'Untitled Project') {
  if (store.ui.dirty) await save(false);
  store.load(newProject(name)); await save(false); toast(`New project “${name}”`, 'ok');
}
/** Ctrl+S: save in the app, and to the PC file when this project has one. */
async function saveAll() {
  await save(true);
  if ((await pcLink())?.handle) await saveToPC();
}

async function loadDemo() {
  toast('Generating demo media locally (about 6 seconds)…', '', 6000);
  try { const files = await generateDemoMedia((s) => toast(s)); await importFiles(files); toast('Demo media ready — drag clips to the timeline or try ✨ AI Auto-Edit', 'ok', 5000); }
  catch (e) { toast('Demo generation failed: ' + e.message, 'err'); }
}

// ── dialogs ──────────────────────────────────────────────────────────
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

function aboutDialog() {
  modal('About FluxCut Studio', h('div', h('p', 'A hybrid AI + manual non-linear editor and photo studio that runs entirely in your browser. Media never leaves your machine; the built-in AI runs on your device: algorithms work instantly, and free models (Whisper, Kokoro voice, Opus-MT / M2M100 translation, MODNet, Tesseract) download once and then work offline. No account or subscription.'),
    h('p', h('b', 'Created by: Jan Armel J. Ajeno')),
    h('p.small', h('b', `FluxCut Studio ${APP_VERSION} "${RELEASE_NAME}"`), ` · build: ${fmtVersion(currentVersion())}`),
    h('p.small.muted', 'New in 2.6: 🤖 AI team. Give it a folder of videos, photos and music and five AI agents edit it while you watch their cursors work; every step is a real edit, and you can undo the whole thing in one click.'),
    h('p.small.muted', 'New in 2.5: 📊 animated charts, motion paths you can edit on the picture, a tidier clip toolbar (More ⋯), the new tools in Tagalog and Spanish, an updated tour and Help › What\'s new.'),
    h('p.small.muted', 'New in 2.4: faster rendering. Exports keep full speed in a background tab (they used to slow down about 12×), the next frame is decoded while the current one is encoded, progress shows fps, × real time and time left; photos with Magic Enhance or other still effects are processed once instead of every frame, and in-frame denoise runs on the graphics card.'),
    h('p.small.muted', 'New in 2.3: 🎬 Create an Animation (drag a layer while the video plays to record its path), ✏ Draw (pen, marker, highlighter, draw-on), ✨ Magic Write, 🌐 Translate the whole design, and device mockups (phone, tablet, laptop, TV, browser).'),
    h('p.small.muted', 'New in 2.2: 📐 Frames & grids (photos and videos inside shapes, collages, split screens; drop media straight onto a frame), smart alignment guides when dragging on the picture, 🎞 Scenes (storyboard cards: reorder, duplicate, delete whole scenes) and 🧩 Templates.'),
    h('p.small.muted', 'New in 2.1: ✨ Magic Enhance (one click for light, low light, white balance, noise and blur, with a strength slider and before / after), ✨ Studio Sound for voices (AI noise removal, voice polish and loudness level), and Smooth motion (optical-flow in-between frames for 60 fps exports).'),
    h('p.small.muted', 'New in 2.0: real 3D layers and 3D animations with a perspective camera, a floating clip toolbar (split, trim to playhead, volume, mute, fades, speed, punch-in, 3D), ripple trim to playhead (Q / W), select clips after the playhead, transitions on every cut, and a refreshed pro interface.'),
    h('p.small.muted', 'Rendering: Canvas 2D + WebGL shaders · Audio: Web Audio · Export: WebCodecs + mp4-muxer / webm-muxer · Storage: IndexedDB.')), [{ label: 'Close' }]);
}
export { audio, section, ASPECTS, clipEnd };
