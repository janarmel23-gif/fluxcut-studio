// 🎮 Highlights panel: analyze long gameplay recordings in the background (resumable),
// review AI-picked moments (keep / reject / nudge / rename / preview), then build a
// highlight reel or a batch of vertical Shorts and export them in one go.
import { h, downloadBlob } from '../core/util.js';
import { store } from '../core/store.js';
import { newProject } from '../core/model.js';
import * as storage from '../core/storage.js';
import * as HL from '../ai/highlights.js';
import { cancelAnalysis, analysisJob, loadAnalysis, longEvents } from '../engine/longmedia.js';
import { runtime, ensureRuntime, thumbAt } from '../engine/media.js';
import { exportVideo } from '../engine/export.js';
import { normalizeLoudness } from '../engine/loudness.js';
import { section, toast, selectEl, modal, confirmDlg, checkbox } from './common.js';

const S = { preset: 'fps', count: 12, useWords: false, keywords: HL.DEFAULT_KEYWORDS.join(', '), chat: null, chatName: '', chatOffset: 0, hud: [], custom: [], filter: 'all' };
let root, listEl, curveCv, statusEl, bar, srcSel, thumbs = new Map(), busy = false, shortsEl;
const fmt = HL.fmtT;
const asset = () => store.project.assets[srcSel?.value];
const videoAssets = () => Object.values(store.project.assets).filter((a) => a.kind === 'video' && !a.internal);
const stop = (el) => { el.addEventListener('keydown', (e) => e.stopPropagation()); return el; };

export function initHighlightsPanel(el) {
  root = h('div.tab-body.hlp');
  srcSel = h('select', { onchange: () => { store.setUI({ hlAsset: srcSel.value }); refresh(); } }); stop(srcSel);
  const preset = selectEl(Object.fromEntries(Object.entries(HL.GAME_PRESETS).map(([k, p]) => [k, p.name])), S.preset, (v) => (S.preset = v));
  const count = stop(h('input', { type: 'number', min: 1, max: 60, value: S.count, style: { width: '56px' }, onchange: (e) => (S.count = +e.target.value || 12) }));
  bar = h('i'); statusEl = h('div.small.muted', '');
  const analyzeBtn = h('button.btn.ai', { style: { flex: 1 }, onclick: () => analyze(false) }, '🎮 Find highlights');
  const pauseBtn = h('button.btn', { title: 'Pause (progress is kept — resume any time, even after closing the tab)', onclick: () => { const a = asset(); if (a) cancelAnalysis(a, 'highlight'); } }, '⏸');
  const redoBtn = h('button.btn', { title: 'Re-analyze from scratch', onclick: () => analyze(true) }, '↻');

  // signals: chat, keywords, HUD regions
  const chatInfo = h('span.small.muted', 'no chat log');
  const chatBtn = h('button.btn.small', { onclick: () => { const i = h('input', { type: 'file', accept: '.txt,.json,.csv,.log', onchange: async () => { const f = i.files[0]; if (!f) return; try { S.chat = HL.parseChat(await f.text()); S.chatName = f.name; chatInfo.textContent = `${f.name}: ${S.chat.length} msgs`; } catch (e) { toast('Chat log: ' + e.message, 'err'); } } }); i.click(); } }, '💬 Import chat replay');
  const chatOff = stop(h('input', { type: 'number', step: 0.5, value: 0, style: { width: '64px' }, title: 'Seconds to add to chat timestamps so they line up with the video', onchange: (e) => (S.chatOffset = +e.target.value || 0) }));
  const kw = stop(h('textarea', { rows: 2, value: S.keywords, onchange: (e) => (S.keywords = e.target.value) }));
  const hudBox = h('div.chips', Object.entries(HL.HUD_PRESETS).map(([k, r]) => h('label.chip', h('input', { type: 'checkbox', onchange: (e) => { S.hud = e.target.checked ? [...S.hud, k] : S.hud.filter((x) => x !== k); } }), r.name)));
  const customInfo = h('span.small.muted', '');
  const addRoi = h('button.btn.small', { onclick: async () => { const a = asset(); if (!a) return; const r = await pickRegion(a, 'Draw a box around a HUD area that changes on big moments (kill feed, score, “VICTORY” banner)'); if (r) { S.custom.push({ ...r, name: 'Custom ' + (S.custom.length + 1) }); customInfo.textContent = `${S.custom.length} custom region(s)`; } } }, '+ Custom HUD region');

  curveCv = h('canvas.hl-curve', { width: 600, height: 70, title: 'Hype score over time — click to preview' });
  curveCv.addEventListener('click', (e) => { const a = asset(); if (!a?.duration) return; const r = curveCv.getBoundingClientRect(); const t = ((e.clientX - r.left) / r.width) * a.duration; preview(a, Math.max(0, t - 3), t + 5); });
  listEl = h('div.hl-list');
  const filterSel = selectEl({ all: 'All', pending: 'To review', keep: 'Kept', reject: 'Rejected' }, 'all', (v) => { S.filter = v; renderList(); });

  // outputs
  const R = { target: 'new', order: 'chrono', countdown: false, transitions: true, slowmo: true, punch: true, shake: true, sfx: true, aspect: '16:9', title: 'BEST MOMENTS', only: 'keep' };
  const reelTitle = stop(h('input', { type: 'text', value: R.title, onchange: (e) => (R.title = e.target.value) }));
  const SH = { layout: 'stacked', maxDur: 60, slowmo: true, punch: true, shake: true, sfx: true, normalize: true, fps: 30 };
  shortsEl = h('div');

  root.append(
    h('div.ai-hero', h('h3', '🎮 Gaming Highlights'), h('div.small.muted', 'Finds the best moments in long recordings from loudness, impacts, your voice & laughter, on-screen action, HUD changes, chat spikes and spoken keywords. Analysis runs in the background and resumes where it left off.'),
      h('div.field', h('label', 'Recording'), srcSel),
      h('div.field', h('label', 'Game type'), preset),
      h('div.field', h('label', 'Moments'), h('div.row', count, checkbox('Spot spoken keywords (Whisper)', S.useWords, (v) => (S.useWords = v)))),
      h('div.row', { style: { marginTop: '6px' } }, analyzeBtn, pauseBtn, redoBtn), h('div.progress', bar), statusEl),
    section('Extra signals', [
      h('div.row', chatBtn, chatInfo), h('div.row.small', h('span.muted', 'Chat offset (s)'), chatOff),
      h('div.small.muted', { style: { marginTop: '6px' } }, 'HUD regions to watch'), hudBox, h('div.row', addRoi, customInfo),
      h('div.small.muted', { style: { marginTop: '6px' } }, 'Keywords (used when keyword spotting is on)'), kw,
      h('div.small.faint', 'Tip: press M while watching to drop a marker — markers boost nearby moments.'),
    ], { key: 'hl-signals' }),
    section('Moments', [curveCv, h('div.row', h('span.small.muted.grow', 'Review: ✓ keep · ✕ reject · ◀ ▶ nudge'), filterSel,
      h('button.btn.small', { title: 'Keep all still pending', onclick: () => setAll('pending', 'keep') }, 'Keep rest')), listEl], { key: 'hl-list' }),
    section('Highlight reel', [
      h('div.field', h('label', 'Use'), selectEl({ keep: 'Kept moments (or all if none kept)', all: 'All except rejected' }, R.only, (v) => (R.only = v))),
      h('div.field', h('label', 'Order'), selectEl({ chrono: 'Chronological', score: 'Best first', countdown: 'Countdown (Top N → #1)' }, 'chrono', (v) => { R.order = v === 'countdown' ? 'score' : v; R.countdown = v === 'countdown'; })),
      h('div.field', h('label', 'Format'), selectEl({ '16:9': '16:9 YouTube', '9:16': '9:16 vertical', '1:1': '1:1 square' }, R.aspect, (v) => (R.aspect = v))),
      h('div.field', h('label', 'Title card'), reelTitle),
      h('div.chips', checkbox('Transitions', true, (v) => (R.transitions = v)), checkbox('Slow-mo on peak', true, (v) => (R.slowmo = v)), checkbox('Zoom punch', true, (v) => (R.punch = v)), checkbox('Shake', true, (v) => (R.shake = v)), checkbox('SFX', true, (v) => (R.sfx = v))),
      h('div.field', h('label', 'Build into'), selectEl({ new: 'New project (keeps this one)', current: 'Current timeline (replace)' }, 'new', (v) => (R.target = v))),
      h('button.btn.primary', { style: { width: '100%', marginTop: '6px' }, onclick: () => buildReel(R) }, '🎬 Build highlight reel'),
    ], { key: 'hl-reel' }),
    section('Shorts / TikTok / Reels', [
      h('div.field', h('label', 'Layout'), selectEl({ stacked: 'Facecam top + gameplay', bubble: 'Gameplay + round cam', blurfit: 'Blurred fill + cam', gameplay: 'Gameplay only (follow action)' }, SH.layout, (v) => (SH.layout = v))),
      h('div.field', h('label', 'Max length'), selectEl({ 30: '30 s', 45: '45 s', 60: '60 s', 90: '90 s' }, '60', (v) => (SH.maxDur = +v))),
      h('div.chips', checkbox('Slow-mo', true, (v) => (SH.slowmo = v)), checkbox('Punch', true, (v) => (SH.punch = v)), checkbox('Shake', true, (v) => (SH.shake = v)), checkbox('SFX', true, (v) => (SH.sfx = v))),
      h('div.row', h('button.btn.small', { onclick: detectCam }, '🙂 Detect facecam'), h('button.btn.small', { onclick: async () => { const a = asset(); if (!a) return; const r = await pickRegion(a, 'Draw a box around your facecam'); if (r) store.commit('Set facecam', (p) => (p.assets[a.id].facecam = r)); toast('Facecam set', 'ok'); } }, 'Draw facecam'), h('span.small.muted.cam-info')),
      h('button.btn.primary', { style: { width: '100%', marginTop: '6px' }, onclick: () => makeShorts(SH) }, '📱 Generate Shorts from kept moments'),
      h('div.small.muted', { style: { marginTop: '8px' } }, 'Generated Shorts (saved as separate projects)'), shortsEl,
      h('div.row', { style: { marginTop: '6px' } }, checkbox('Normalize to -14 LUFS', true, (v) => (SH.normalize = v)), selectEl({ 30: '30 fps', 60: '60 fps' }, '30', (v) => (SH.fps = +v))),
      h('button.btn', { style: { width: '100%', marginTop: '4px' }, onclick: () => batchExport(SH) }, '⬇ Export all Shorts (MP4 1080×1920)'),
    ], { key: 'hl-shorts' }),
  );
  el.appendChild(root);
  store.on('project', (e) => { if (e?.reset || e?.final || !busy) refreshSoon(); });
  store.on('ui', (p) => { if (p?.hlAsset && srcSel.value !== p.hlAsset) { fillSources(); srcSel.value = p.hlAsset; refresh(); } });
  longEvents.on('progress', ({ assetId, mode, f, msg }) => { if (mode === 'highlight' && assetId === srcSel.value) { bar.style.width = Math.round(f * 100) + '%'; statusEl.textContent = msg || ''; } });
  refresh();
}

let rq;
function refreshSoon() { clearTimeout(rq); rq = setTimeout(refresh, 250); }
function fillSources() {
  const vs = videoAssets(); const cur = srcSel.value || store.ui.hlAsset;
  srcSel.innerHTML = ''; if (!vs.length) srcSel.appendChild(h('option', { value: '' }, '— import a recording first —'));
  for (const a of vs) srcSel.appendChild(h('option', { value: a.id, selected: a.id === cur }, `${a.name} (${fmt(a.duration || 0)})`));
  if (!vs.find((a) => a.id === srcSel.value) && vs[0]) srcSel.value = vs[0].id;
}
async function refresh() {
  if (!root) return; fillSources(); const a = asset();
  const cam = root.querySelector('.cam-info'); if (cam) cam.textContent = a?.facecam ? `cam ${Math.round(a.facecam.x * 100)},${Math.round(a.facecam.y * 100)}` : 'no cam set';
  const job = a && analysisJob(a, 'highlight'); if (job) { bar.style.width = Math.round(job.progress * 100) + '%'; statusEl.textContent = job.msg || 'Analyzing…'; }
  else if (a) { const hd = await storage.getAnalysisHeader(`${a.id}:highlight`).catch(() => null); if (!busy) { bar.style.width = hd?.done ? '100%' : hd?.until && a.duration ? Math.round((hd.until / a.duration) * 100) + '%' : '0'; statusEl.textContent = hd?.done ? 'Analysis cached ✓' : hd?.until ? `Paused at ${fmt(hd.until)} — press Find highlights to resume` : ''; } }
  if (a && !thumbs.has(a.id)) loadAnalysis(a, 'highlight').then((an) => { if (an?.thumbs?.length) { thumbs.set(a.id, an.thumbs.map((t) => ({ t: t.t, url: URL.createObjectURL(t.blob) }))); renderList(); } }).catch(() => {});
  renderList(); drawCurve(); renderShorts();
}

async function analyze(restart) {
  const a = asset(); if (!a) { toast('Import a gameplay recording first'); return; }
  if (busy) return; busy = true;
  const rois = [...S.hud.map((k) => ({ ...HL.HUD_PRESETS[k] })), ...S.custom];
  try {
    const picks = await HL.detectHighlights(a.id, { preset: S.preset, count: S.count, rois, chat: S.chat, chatOffset: S.chatOffset, useWords: S.useWords, keywords: S.keywords.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean), restart, log: (m) => (statusEl.textContent = m), onProgress: (f, m) => { bar.style.width = Math.round(f * 100) + '%'; if (m) statusEl.textContent = m; } });
    thumbs.delete(a.id); toast(`Found ${picks.length} highlight(s)`, 'ok');
  } catch (e) { if (/cancel/i.test(e.message)) statusEl.textContent = 'Paused — progress saved'; else { console.error(e); toast(e.message, 'err', 6000); statusEl.textContent = '✗ ' + e.message; } }
  finally { busy = false; refresh(); }
}

async function drawCurve() {
  const a = asset(); const x = curveCv.getContext('2d'); const W = curveCv.width, H = curveCv.height; x.clearRect(0, 0, W, H);
  x.fillStyle = '#0c0c12'; x.fillRect(0, 0, W, H); if (!a?.duration) return;
  const c = await HL.highlightCurve(a.id).catch(() => null);
  for (const hl of a.highlights || []) { x.fillStyle = hl.status === 'keep' ? '#22c55e55' : hl.status === 'reject' ? '#ef444433' : '#a78bfa44'; x.fillRect((hl.start / a.duration) * W, 0, Math.max(2, ((hl.end - hl.start) / a.duration) * W), H); }
  if (c?.curve?.length) {
    x.beginPath(); x.moveTo(0, H); c.curve.forEach((v, i) => x.lineTo((i / c.rate / a.duration) * W, H - (Math.max(0, v) / c.max) * (H - 6))); x.lineTo(W, H); x.closePath();
    const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#ff4fd8'); g.addColorStop(1, '#6c5ce733'); x.fillStyle = g; x.fill();
  }
}
function thumbFor(a, t) {
  const list = thumbs.get(a.id); if (list?.length) { let b = list[0]; for (const th of list) if (Math.abs(th.t - t) < Math.abs(b.t - t)) b = th; return h('img', { src: b.url, alt: '' }); }
  const c = thumbAt(a.id, t); if (c) { const cv = document.createElement('canvas'); cv.width = c.width; cv.height = c.height; cv.getContext('2d').drawImage(c, 0, 0); return cv; }
  return h('span', '🎮');
}
function renderList() {
  if (!listEl) return; const a = asset(); listEl.innerHTML = '';
  const hls = (a?.highlights || []).filter((x) => S.filter === 'all' || x.status === S.filter);
  if (!hls.length) { listEl.appendChild(h('div.small.faint', { style: { padding: '6px 0' } }, a?.highlights?.length ? 'Nothing in this filter.' : 'No highlights yet — press Find highlights.')); return; }
  for (const hl of [...hls].sort((x, y) => x.start - y.start)) {
    const upd = (fn, label = 'Edit highlight') => store.commit(label, (p) => { const t = p.assets[a.id].highlights.find((x) => x.id === hl.id); if (t) fn(t); });
    const name = stop(h('input.hl-name', { value: hl.title || '', placeholder: (hl.tags || []).map((t) => HL.SIGNALS[t]?.split(' ')[0]).join(' ') || 'Untitled moment', onchange: (e) => upd((t) => (t.title = e.target.value), 'Rename highlight') }));
    listEl.appendChild(h('div.hl-card.' + hl.status,
      h('div.th', { onclick: () => preview(a, hl.start, hl.end) }, thumbFor(a, Math.min(hl.end, hl.peak + 0.8)), h('span.dur', fmt(hl.end - hl.start)), h('span.play', '▶')),
      h('div.tx', name,
        h('div.small.muted', `${fmt(hl.start)} → ${fmt(hl.end)} · score ${hl.score.toFixed(1)}`),
        h('div.tags', (hl.tags || []).map((t) => h('span.tag', { title: HL.SIGNALS[t] || t }, HL.SIGNALS[t]?.split(' ')[0] || t))),
        h('div.row.acts',
          h('button.ibtn', { title: 'Start earlier', onclick: () => upd((t) => (t.start = Math.max(0, t.start - 2))) }, '⇤'),
          h('button.ibtn', { title: 'Start later', onclick: () => upd((t) => (t.start = Math.min(t.peak - 0.5, t.start + 2))) }, '⇥'),
          h('button.ibtn', { title: 'End earlier', onclick: () => upd((t) => (t.end = Math.max(t.peak + 0.5, t.end - 2))) }, '◀'),
          h('button.ibtn', { title: 'End later', onclick: () => upd((t) => (t.end = Math.min(a.duration, t.end + 2))) }, '▶'),
          h('span.grow'),
          h('button.btn.small.keep' + (hl.status === 'keep' ? '.on' : ''), { title: 'Keep', onclick: () => upd((t) => (t.status = t.status === 'keep' ? 'pending' : 'keep')) }, '✓'),
          h('button.btn.small.rej' + (hl.status === 'reject' ? '.on' : ''), { title: 'Reject', onclick: () => upd((t) => (t.status = t.status === 'reject' ? 'pending' : 'reject')) }, '✕'),
          h('button.btn.small', { title: 'Add just this moment to the timeline at the playhead', onclick: () => insertMoment(a, hl) }, '+')))));
  }
}
function setAll(from, to) { const a = asset(); if (!a?.highlights) return; store.commit('Review highlights', (p) => { for (const t of p.assets[a.id].highlights) if (t.status === from) t.status = to; }); }

function preview(a, s, e) {
  ensureRuntime(a).then((r) => {
    if (!r.url) { toast('Media is offline — reconnect it in the Media bin', 'err'); return; }
    const v = h('video', { src: r.proxyUrl || r.url, controls: true, autoplay: true, style: { width: '100%', maxHeight: '60vh', background: '#000', borderRadius: '6px' } });
    v.addEventListener('loadedmetadata', () => { v.currentTime = s; });
    v.addEventListener('timeupdate', () => { if (v.currentTime > e) v.pause(); });
    modal(`Preview ${fmt(s)} – ${fmt(e)}`, v, [{ label: 'Close' }], { width: '760px' }).then(() => { v.pause(); v.removeAttribute('src'); v.load(); });
  });
}
async function insertMoment(a, hl) {
  const { addAssetClip } = await import('../core/ops.js');
  const ids = addAssetClip(a.id, null, store.ui.time, { in: hl.start, duration: hl.end - hl.start });
  if (ids?.length) toast('Moment added at playhead', 'ok');
}
function chosen(only) {
  const a = asset(); const all = (a?.highlights || []).filter((x) => x.status !== 'reject');
  const kept = all.filter((x) => x.status === 'keep');
  return only === 'keep' && kept.length ? kept : all;
}

async function buildReel(R) {
  const a = asset(); const hls = chosen(R.only); if (!a || !hls.length) { toast('Find highlights first'); return; }
  try {
    if (R.target === 'current') {
      if (Object.keys(store.project.clips).length && !(await confirmDlg('Replace timeline?', 'The reel replaces the current timeline (undo with Ctrl+Z).', 'Build'))) return;
      const p = structuredClone(store.project); const res = await HL.buildReel(p, a.id, hls, { ...R });
      store.commit('Build highlight reel', (pp) => { pp.clips = p.clips; pp.tracks = p.tracks; pp.assets = p.assets; pp.settings = p.settings; });
      toast(`Reel built: ${res.count} moments, ${fmt(res.duration)}`, 'ok');
    } else {
      const p = newProject(`${store.project.name} – Highlights`); p.kind = 'reel'; p.parentId = store.project.id; p.settings = { ...store.project.settings }; p.master = structuredClone(store.project.master);
      const res = await HL.buildReel(p, a.id, hls, { ...R });
      await storage.saveProject(p); toast(`Reel built: ${res.count} moments, ${fmt(res.duration)} — opening…`, 'ok');
      document.dispatchEvent(new CustomEvent('fc:openproject', { detail: p }));
    }
  } catch (e) { console.error(e); toast(e.message, 'err', 6000); }
}
async function detectCam() {
  const a = asset(); if (!a) return;
  try { const r = await HL.detectFacecam(a.id); if (!r) { toast('No separate facecam found (full-frame camera or none)'); return; } store.commit('Detect facecam', (p) => (p.assets[a.id].facecam = r)); toast('Facecam detected', 'ok'); }
  catch (e) { toast(e.message, 'err'); }
}
async function makeShorts(SH) {
  const a = asset(); const hls = chosen('keep'); if (!a || !hls.length) { toast('Find (and keep) some highlights first'); return; }
  if (!a.facecam && SH.layout !== 'gameplay') await detectCam().catch(() => {});
  const cam = store.project.assets[a.id].facecam || null; let n = 0;
  for (const hl of hls) {
    try { const p = await HL.buildShort(store.project, a.id, hl, { ...SH, facecam: cam, hook: hl.title || undefined }); await storage.saveProject(p); n++; statusEl.textContent = `Short ${n}/${hls.length} created`; }
    catch (e) { console.error(e); toast(`Short at ${fmt(hl.peak)}: ${e.message}`, 'err'); }
  }
  toast(`${n} Short(s) created`, 'ok'); renderShorts();
}
async function shortProjects() { return (await storage.listProjects()).filter((p) => p.kind === 'short' && p.parentId === store.project.id); }
async function renderShorts() {
  if (!shortsEl) return; const list = await shortProjects().catch(() => []); shortsEl.innerHTML = '';
  if (!list.length) { shortsEl.appendChild(h('div.small.faint', 'None yet.')); return; }
  for (const s of list) shortsEl.appendChild(h('div.row.short-row', h('span.small.grow', s.name.replace(/^.*– Short: /, '📱 ')),
    h('button.btn.small', { onclick: async () => { const p = await storage.loadProject(s.id); if (p) document.dispatchEvent(new CustomEvent('fc:openproject', { detail: p })); } }, 'Open'),
    h('button.btn.small', { title: 'Delete', onclick: async () => { if (await confirmDlg('Delete Short', `Delete “${s.name}”?`, 'Delete')) { await storage.deleteProject(s.id); renderShorts(); } } }, '🗑')));
}
async function batchExport(SH) {
  const list = await shortProjects(); if (!list.length) { toast('Generate some Shorts first'); return; }
  let dir = null;
  if (window.showDirectoryPicker && (await confirmDlg('Export all Shorts', `Export ${list.length} Short(s). Pick a folder to save them all directly? (Cancel = download each file)`, 'Pick folder'))) { try { dir = await showDirectoryPicker({ mode: 'readwrite' }); } catch { return; } }
  const ctrl = new AbortController(); const prog = h('i'); const msg = h('div.small.muted', 'Starting…');
  const dlg = modal('Exporting Shorts', h('div', h('div.progress', prog), msg), [{ label: 'Cancel', onClick: () => ctrl.abort() }], { sticky: true });
  let i = 0;
  try {
    for (const s of list) {
      const p = await storage.loadProject(s.id); if (!p) continue;
      for (const a of Object.values(p.assets)) await ensureRuntime(a);
      if (SH.normalize) { msg.textContent = `${s.name}: loudness…`; await normalizeLoudness(-14, { project: p, signal: ctrl.signal }).catch((e) => console.warn(e)); }
      const blob = await exportVideo({ project: p, format: 'mp4', width: 1080, height: 1920, fps: SH.fps, bitrate: SH.fps > 30 ? 16e6 : 12e6, includeAudio: true, signal: ctrl.signal, onProgress: (f, m) => { prog.style.width = Math.round(((i + f) / list.length) * 100) + '%'; msg.textContent = `${i + 1}/${list.length} ${s.name}: ${m}`; } });
      const name = `${s.name.replace(/[^\w\- ]+/g, '').trim() || 'short'}.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`;
      if (dir) { const fh = await dir.getFileHandle(name, { create: true }); const w = await fh.createWritable(); await w.write(blob); await w.close(); } else downloadBlob(blob, name);
      i++;
    }
    toast(`Exported ${i} Short(s)`, 'ok');
  } catch (e) { toast(e.message, 'err', 6000); }
  finally { document.querySelector('.modal-bg')?.close?.(); await dlg; }
}

/** Modal: draw a normalized rectangle on a frame of the asset. → {x,y,w,h} | null */
export async function pickRegion(a, hint) {
  const r = await ensureRuntime(a); const src = r.poster || thumbAt(a.id, (a.duration || 0) / 2);
  const W = 640, H = Math.round(640 * ((a.height || 9) / (a.width || 16)));
  const cv = h('canvas', { width: W, height: H, style: { width: '100%', cursor: 'crosshair', background: '#000', borderRadius: '6px' } }); const x = cv.getContext('2d');
  let rect = null, drag = null;
  const draw = () => { x.clearRect(0, 0, W, H); if (src) x.drawImage(src, 0, 0, W, H); if (rect) { x.fillStyle = '#0008'; x.fillRect(0, 0, W, H); if (src) x.drawImage(src, rect.x * (src.width / W), rect.y * (src.height / H), rect.w * (src.width / W), rect.h * (src.height / H), rect.x, rect.y, rect.w, rect.h); x.strokeStyle = '#ffd400'; x.lineWidth = 2; x.strokeRect(rect.x, rect.y, rect.w, rect.h); } };
  const pos = (e) => { const b = cv.getBoundingClientRect(); return [((e.clientX - b.left) / b.width) * W, ((e.clientY - b.top) / b.height) * H]; };
  cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); drag = pos(e); });
  cv.addEventListener('pointermove', (e) => { if (!drag) return; const [px, py] = pos(e); rect = { x: Math.min(drag[0], px), y: Math.min(drag[1], py), w: Math.abs(px - drag[0]), h: Math.abs(py - drag[1]) }; draw(); });
  cv.addEventListener('pointerup', () => (drag = null));
  draw();
  const res = await modal('Pick region', h('div', h('div.small.muted', { style: { marginBottom: '6px' } }, hint), cv), [{ label: 'Cancel', value: null }, { label: 'Use region', primary: true, onClick: () => (rect && rect.w > 4 && rect.h > 4 ? { x: rect.x / W, y: rect.y / H, w: rect.w / W, h: rect.h / H } : false) }], { width: '700px' });
  return res || null;
}
export { runtime };
