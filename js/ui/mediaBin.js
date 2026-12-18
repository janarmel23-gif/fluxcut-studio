// Media bin: import (picker / drag & drop), thumbnails, drag to timeline, asset actions.
const AI_SEARCH_READY = true; // "✨ Find shot" appears once its window (aiPro.js) is built
import { h, fmtSec, uid } from '../core/util.js';
import { store } from '../core/store.js';
import { importFile, runtime, mediaEvents, ensureRuntime, reconnectMedia, setUseProxies, proxiesOn, thumbAt } from '../engine/media.js';
import { makeProxy } from '../engine/longmedia.js';
import * as ops from '../core/ops.js';
import { toast, contextMenu, promptDlg, confirmDlg } from './common.js';
import { filesFromDrop, hasFiles, dirOf, filesFromDirectory, filesFromInput } from './dropFiles.js';
import { ensureBinPath, descendants, childrenOf, binPath, removeBin, sortIntoFolders, SORT_FOLDERS } from '../core/bins.js';
import { roleOf } from '../ai/mediaReport.js';

const AUTOSORT_KEY = 'fc-autosort';
export const autoSortOn = () => localStorage.getItem(AUTOSORT_KEY) === '1';
export const fmtSize = (b) => (!(b > 0) ? '' : b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
const reportRole = (a) => { const it = store.project.mediaReport?.items.find((x) => x.id === a.id); return it?.role || roleOf(a, a.videoAnalysis, a.audioAnalysis); };

let grid, folderRow, filter = 'all', query = '', folder = 'all', fileInput;

/** Same picked file = same name, size and date. Older assets (no srcKey) match on name + size. */
const srcKey = (f) => `${f.name}|${f.size}|${f.lastModified || 0}`;
function findDuplicate(f) {
  const k = srcKey(f);
  return Object.values(store.project.assets).find((a) => !a.internal && (a.srcKey ? a.srcKey === k : a.name === f.name && a.size === f.size));
}
/** Imports media, skipping files already in Media. With reuse, a skipped file's existing asset id is returned too (timeline drop). */
export async function importFiles(files, { autoPlace = false, reuse = false } = {}) {
  const ids = [], skipped = [];
  const wasEmpty = !Object.keys(store.project.clips).length;
  for (const f of files) {
    if (/\.fluxcut$/i.test(f.name)) { (await import('./projects.js')).openFromPC(f, f._handle); continue; } // a project file, not media
    if (/\.(fcpxml|xml|otio|edl)$/i.test(f.name)) { (await import('./importTimeline.js')).importTimelineDialog(f); continue; } // an edit from another app
    const dup = findDuplicate(f);
    if (dup) { skipped.push(f.name); if (reuse) ids.push(dup.id); continue; }
    try {
      toast(`Importing ${f.name}…`);
      const a = await importFile(f, { handle: f._handle || null, meta: { srcKey: srcKey(f) }, onProgress: f.size > 200e6 ? (x) => toast(`Storing ${f.name} ${Math.round(x * 100)}%`) : undefined });
      if (a.kind === 'video') { await (await import('../engine/colorProbe.js')).probeAssetColor(a).catch((e) => console.warn('colour probe', e)); if (a.colorFix) toast(`${a.name}: ${a.color.label || 'HDR'} video. It will be converted to normal colour on the timeline (Inspector › Source color)`, 'info', 6000); }
      // a file from a folder keeps its folders ("Trip/Day 1"); loose files are sorted by kind when Auto-sort is on
      store.commit(`Import ${a.name}`, (p) => { p.assets[a.id] = a; const d = dirOf(f); if (d) a.bin = ensureBinPath(p, d); else if (autoSortOn() && SORT_FOLDERS[reportRole(a)]) a.bin = ensureBinPath(p, SORT_FOLDERS[reportRole(a)]); });
      ids.push(a.id);
    } catch (e) {
      console.error(e);
      if (e.convertible && !f._converted) { // ProRes, DNxHR, MXF, AVI…: offer the on-device converter, then import the result
        const cf = await (await import('./convertDialog.js')).offerConvert(f, e.message).catch((err) => { toast(`${f.name}: ${err.message}`, 'err', 7000); return null; });
        if (cf) { cf._converted = true; cf._handle = null; ids.push(...(await importFiles([cf], { reuse }))); }
        continue;
      }
      toast(`${f.name}: ${e.message}`, 'err', 5000);
    }
  }
  if (skipped.length) {
    toast(skipped.length === 1 ? `"${skipped[0]}" is already in Media, so it wasn't imported again` : `${skipped.length} files are already in Media, so they weren't imported again`, 'warn', 4500);
    if (reuse || !ids.length) return ids;
  }
  if (ids.length && autoPlace && wasEmpty) { placeOnTimeline(ids); toast(`Imported ${ids.length} file(s) and put them on the timeline`, 'ok', 4000); }
  else if (ids.length) { toast(`Imported ${ids.length} file(s). They're in Media; drag them onto the timeline`, 'ok', 4000); document.dispatchEvent(new CustomEvent('fc:tab', { detail: 'media' })); }
  return ids;
}
/** First import into an empty project: lay photos/videos end to end (in the order picked) and music underneath. */
function placeOnTimeline(ids) {
  store.commit('Add imported media to timeline', (p) => {
    let t = 0, at = 0;
    for (const id of ids) {
      const a = p.assets[id]; if (!a) continue;
      if (a.kind === 'audio') { ops._addAssetClip(p, a, null, at); at += a.duration || 0; continue; }
      const d = a.kind === 'image' ? ops.photoDuration(p) : a.duration;
      ops._addAssetClip(p, a, null, t, { duration: d }); t += d;
    }
  });
  store.setUI?.({ time: 0 });
}
/** Prefer the File System Access picker: big recordings get *linked* (no copy) instead of duplicated in browser storage. */
export async function openImportDialog() {
  if (!window.showOpenFilePicker) { fileInput.click(); return; }
  try {
    const hs = await showOpenFilePicker({ multiple: true, types: [{ description: 'Media', accept: { 'video/*': ['.mp4', '.mov', '.mkv', '.webm', '.m4v', '.3gp', '.mxf', '.avi', '.mts', '.m2ts', '.mpg', '.mpeg', '.vob', '.wmv', '.flv', '.dv'], 'image/*': ['.jpg', '.jpeg', '.jfif', '.png', '.webp', '.gif', '.bmp', '.svg', '.heic', '.heif', '.avif'], 'audio/*': ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac', '.opus'] } }] });
    const files = await Promise.all(hs.map(async (hd) => { const f = await hd.getFile(); f._handle = hd; return f; }));
    await importFiles(files, { autoPlace: true });
  } catch (e) { if (e.name !== 'AbortError') fileInput.click(); }
}
/** Chrome / Edge: drag a media tile out of the window onto the desktop or a folder to save a copy of the file. */
function dragOut(e, a) {
  const url = runtime(a.id)?.url; if (!url) return;
  const name = (a.name || 'media').replace(/[:\\/*?"<>|]/g, '_');
  try { e.dataTransfer.setData('DownloadURL', `${a.mime || 'application/octet-stream'}:${name}:${url}`); } catch {}
}
export function initMediaBin(el) {
  fileInput = h('input', { type: 'file', multiple: true, accept: 'video/*,image/*,audio/*,.svg,.heic,.heif,.jfif,.mov,.mxf,.avi,.mts,.m2ts,.mpg,.mpeg,.vob,.wmv,.flv,.dv', style: { display: 'none' }, onchange: async (e) => { await importFiles([...e.target.files], { autoPlace: true }); e.target.value = ''; } });
  const drop = h('div.bin-drop', { onclick: () => openImportDialog() }, h('div', { style: { fontSize: '20px' } }, '⬆'), h('div', h('b', 'Import media'), ' — click or drop files'), h('div.small.faint', 'MP4 · MOV · WebM · JPG · PNG · HEIC (iPhone) · WebP · SVG · MP3 · WAV'));
  const filters = h('div.row.bin-filters', { style: { padding: '0 10px 8px', gap: '4px' } }, ['all', 'video', 'image', 'audio'].map((f) => h('button.btn.small' + (filter === f ? '.on' : ''), { onclick: (e) => { filter = f; [...e.target.parentNode.children].forEach((b) => b.classList.toggle('on', b === e.target)); render(); } }, f[0].toUpperCase() + f.slice(1))),
    h('span', { style: { flex: 1 } }), h('button.btn.small' + (proxiesOn() ? '.on' : ''), { title: 'Play back with low-res proxies when available (export always uses originals)', onclick: (e) => { setUseProxies(!proxiesOn()); e.currentTarget.classList.toggle('on', proxiesOn()); toast(proxiesOn() ? 'Proxy playback on' : 'Proxy playback off — full-res originals'); } }, 'Proxy'), h('button.btn.small', { title: 'Generate demo clips, photos and music', onclick: () => document.dispatchEvent(new CustomEvent('fc:demo')) }, '✨ Demo'));
  const search = h('input', { type: 'search', placeholder: '🔎 Search media, subclips, words spoken…', title: 'Matches names; with 3+ letters also words in transcribed clips' });
  search.addEventListener('input', () => { query = search.value; render(); });
  search.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') { search.value = ''; query = ''; render(); } });
  const sortBtn = h('button.btn.small', { title: 'Sort media into folders: videos, B-roll, music, voice-over, sound effects, photos, logos', onclick: (e) => contextMenu(e.clientX, e.clientY, [
    { label: '🗂 Sort into folders now', action: () => sortMedia() },
    { label: '🗂 Re-sort everything (also media already in folders)', action: () => sortMedia({ all: true }) },
    { label: `${autoSortOn() ? '☑' : '☐'} Sort new imports automatically`, action: () => { localStorage.setItem(AUTOSORT_KEY, autoSortOn() ? '0' : '1'); toast(autoSortOn() ? 'New imports go into folders by kind' : 'Auto-sort off'); } },
  ]) }, '🗂');
  const tools = h('div.bin-tools', search, h('button.btn.small', { title: 'Import a whole folder (its subfolders become folders here)', onclick: () => importFolder() }, '📁+'), sortBtn,
    AI_SEARCH_READY && h('button.btn.small', { title: 'Describe a shot (“dog on a beach”) and AI finds it in your footage', onclick: () => import('./aiPro.js').then((m) => m.searchDialog(query)) }, '✨ Find shot'));
  folderRow = h('div.bin-folders');
  grid = h('div.bin-grid');
  el.append(fileInput, drop, filters, tools, folderRow, grid);
  // drop files or whole folders from Explorer / Finder anywhere in the editor
  const overlay = h('div.drop-overlay', h('div.drop-card', h('div', { style: { fontSize: '30px' } }, '⬇'), h('b', 'Drop to import'), h('div.small', 'Videos, photos (HEIC too), music, or whole folders. Drop on the timeline to place them there')));
  document.body.appendChild(overlay);
  let depth = 0;
  const hide = () => { depth = 0; overlay.classList.remove('show'); drop.classList.remove('over'); };
  window.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; depth++; overlay.classList.add('show'); drop.classList.add('over'); });
  window.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; if (--depth <= 0 || !e.relatedTarget) hide(); });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  window.addEventListener('drop', async (e) => {
    if (!hasFiles(e)) return;
    hide();
    if (e.defaultPrevented) return; // the timeline handled it
    e.preventDefault();
    const pending = filesFromDrop(e.dataTransfer);
    const { files, skipped } = await pending;
    if (skipped) toast(`Skipped ${skipped} file(s) that aren't video, photo or audio`, 'warn', 4000);
    if (files.length) await importFiles(files, { autoPlace: true });
    else if (!skipped) toast('Nothing to import there', 'warn');
  });
  store.on('project', () => render());
  mediaEvents.on('updated', () => render());
  document.addEventListener('fc:import', () => openImportDialog());
  document.addEventListener('fc:import-folder', () => importFolder());
  // the AI Agent's report links here: show the file
  document.addEventListener('fc:reveal-asset', (e) => {
    folder = 'all'; filter = 'all'; query = ''; search.value = ''; [...filters.querySelectorAll('.btn')].slice(0, 4).forEach((b, i) => b.classList.toggle('on', i === 0)); render(); document.dispatchEvent(new CustomEvent('fc:tab', { detail: 'media' }));
    requestAnimationFrame(() => requestAnimationFrame(() => { const c = grid.querySelector(`[data-asset="${CSS.escape(String(e.detail))}"]`); if (c) { c.scrollIntoView({ block: 'nearest' }); c.classList.add('flash'); setTimeout(() => c.classList.remove('flash'), 1200); } }));
  });
  render();
}

let renderQueued = false;
function render() {
  if (renderQueued) return; renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    const p = store.project, q = query.trim().toLowerCase();
    if (folder !== 'all' && folder !== '_fav' && !(p.bins || []).some((b) => b.id === folder)) folder = 'all';
    const inside = folder === 'all' || folder === '_fav' ? null : descendants(p.bins, folder); // a folder shows what is in its subfolders too
    const inFolder = (x) => folder === 'all' || (folder === '_fav' ? !!x.fav : inside.has(x.bin));
    const match = (name) => !q || name.toLowerCase().includes(q);
    const assets = Object.values(p.assets).filter((a) => !a.internal && (filter === 'all' || a.kind === filter) && inFolder(a) && (match(a.name) || (q.length > 2 && (a.transcript || []).some((w) => w.text?.toLowerCase().includes(q))))).sort((a, b) => (b.fav ? 1 : 0) - (a.fav ? 1 : 0) || (a.createdAt || 0) - (b.createdAt || 0));
    const subs = (p.subclips || []).filter((s) => { const a = p.assets[s.assetId]; return a && (filter === 'all' || a.kind === filter) && inFolder(s) && match(s.name + ' ' + a.name); });
    renderFolders();
    grid.innerHTML = '';
    if (!assets.length && !subs.length) grid.appendChild(h('div.small.faint', { style: { gridColumn: '1/-1', padding: '6px 2px' } }, q || folder !== 'all' ? 'Nothing matches.' : 'No media yet.'));
    for (const a of assets) grid.appendChild(card(a));
    for (const s of subs) grid.appendChild(subCard(s));
  });
}
function renderFolders() {
  const p = store.project, bins = p.bins || [];
  folderRow.innerHTML = '';
  const chip = (id, label, title) => {
    const el = h('span.bin-folder' + (folder === id ? '.on' : ''), { title, onclick: () => { folder = id; render(); } }, label);
    if (id !== 'all' && id !== '_fav') {
      el.addEventListener('dragover', (e) => { const t = [...e.dataTransfer.types]; if (t.includes('fc/asset') || t.includes('fc/subclip')) { e.preventDefault(); el.classList.add('over'); } });
      el.addEventListener('dragleave', () => el.classList.remove('over'));
      el.addEventListener('drop', (e) => { e.preventDefault(); el.classList.remove('over'); const sid = e.dataTransfer.getData('fc/subclip'), aid = e.dataTransfer.getData('fc/asset'); moveTo(sid ? { sub: sid } : { asset: aid }, id); });
      el.addEventListener('contextmenu', (e) => { e.preventDefault(); contextMenu(e.clientX, e.clientY, [
        { label: '📁 New folder inside…', action: () => newFolder(id) },
        { label: 'Rename folder…', action: async () => { const n = await promptDlg('Folder name', bins.find((b) => b.id === id)?.name); if (n) store.commit('Rename folder', (pp) => { const b = pp.bins.find((x) => x.id === id); if (b) b.name = n; }); } },
        { label: 'Delete folder (keeps the media)', action: () => store.commit('Delete folder', (pp) => removeBin(pp, id)) },
      ]); });
    }
    return el;
  };
  const count = (id) => { const d = descendants(bins, id); return Object.values(p.assets).filter((a) => d.has(a.bin) && !a.internal).length + (p.subclips || []).filter((s) => d.has(s.bin)).length; };
  const folderChip = (b, prefix = '📁') => chip(b.id, `${prefix === '📁' && /^\p{Extended_Pictographic}/u.test(b.name) ? '' : prefix + ' '}${b.name} (${count(b.id)})${childrenOf(bins, b.id).length ? ' ›' : ''}`, 'Drop media here · right-click for a folder inside, rename or delete');
  const cur = bins.find((b) => b.id === folder), chain = [];
  for (let b = cur, n = 0; b && n < 32; b = b.parent ? bins.find((x) => x.id === b.parent) : null, n++) chain.unshift(b);
  folderRow.append(chip('all', 'All media', 'Everything'), chip('_fav', '★ Favorites', 'Starred media and subclips'),
    ...childrenOf(bins, null).map((b) => folderChip(b)),
    h('span.bin-folder', { title: cur ? `New folder inside “${cur.name}”` : 'New folder', onclick: () => newFolder(cur?.id || null) }, cur ? '+ Subfolder' : '+ Folder'));
  if (chain.length) {
    // inside a folder: where you are, and the folders in it
    folderRow.append(h('div.bin-path', h('span.faint', '📂 '), ...chain.flatMap((b, i) => [i ? h('span.faint', ' › ') : null, h('a', { onclick: () => { folder = b.id; render(); } }, b.name)]),
      ...childrenOf(bins, cur.id).map((b) => folderChip(b, '↳'))));
  }
}
async function newFolder(parent = null) {
  const n = await promptDlg(parent ? 'New folder inside' : 'New folder', `Folder ${(store.project.bins || []).length + 1}`); if (!n) return null;
  const id = uid('bin'); store.commit('New folder', (p) => { (p.bins ||= []).push(parent ? { id, name: n, parent } : { id, name: n }); });
  folder = id; render();
  return id;
}
/** Import a whole folder (its subfolders become folders in Media). */
export async function importFolder() {
  try {
    if (window.showDirectoryPicker) { const d = await window.showDirectoryPicker({ mode: 'read' }); const files = await filesFromDirectory(d); if (!files.length) { toast('No videos, photos or audio in that folder', 'warn'); return; } await importFiles(files, { autoPlace: true }); return; }
  } catch (e) { if (e.name === 'AbortError') return; }
  const inp = h('input', { type: 'file', webkitdirectory: true, multiple: true, style: { display: 'none' }, onchange: async () => { const files = filesFromInput(inp.files); inp.remove(); if (files.length) await importFiles(files, { autoPlace: true }); else toast('No videos, photos or audio in that folder', 'warn'); } });
  inp.setAttribute('webkitdirectory', ''); document.body.appendChild(inp); inp.click();
}
/** Sort media into folders by what it is (uses the AI analysis when there is one). */
export async function sortMedia({ analyse = true, all = false } = {}) {
  if (analyse) { toast('Reading your media to sort it…'); try { await (await import('../ai/copilot.js')).ensureReport(); } catch (e) { console.warn(e); } }
  let n = 0; store.commit('Sort media into folders', (p) => { n = sortIntoFolders(p, reportRole, { all }); });
  toast(n ? `Sorted ${n} file(s) into folders` : 'Everything is already in a folder', n ? 'ok' : '');
  return n;
}
function moveTo(what, binId) {
  store.commit('Move to folder', (p) => {
    const o = what.sub ? (p.subclips || []).find((s) => s.id === what.sub) : p.assets[what.asset]; if (!o) return;
    if (binId) o.bin = binId; else delete o.bin;
  });
}
const toggleFav = (what) => store.commit('Favorite', (p) => { const o = what.sub ? (p.subclips || []).find((s) => s.id === what.sub) : p.assets[what.asset]; if (o) o.fav = !o.fav; });
const folderItems = (what, cur) => [
  ...(store.project.bins || []).map((b) => ({ label: `${cur === b.id ? '● ' : '📁 '}Move to “${binPath(store.project.bins, b.id).join(' › ')}”`, action: () => moveTo(what, b.id) })),
  cur ? { label: 'Remove from folder', action: () => moveTo(what, null) } : null,
  { label: '📁 New folder with this…', action: async () => { const id = await newFolder(); if (id) moveTo(what, id); } },
];

/** A subclip: a named In → Out range of an asset, made in the source monitor. */
function subCard(s) {
  const p = store.project, a = p.assets[s.assetId], r = runtime(a.id);
  const th = h('div.th', a.kind === 'audio' ? '🎵' : '');
  const at = thumbAt(a.id, s.in + 0.05) || r?.poster;
  if (at) { const img = document.createElement('canvas'); img.width = at.width; img.height = at.height; img.getContext('2d').drawImage(at, 0, 0); th.appendChild(img); }
  const el = h('div.asset', { draggable: true, title: `Subclip of ${a.name}\n${fmtSec(s.in)} → ${fmtSec(s.out)}` },
    th, h('span.sub-badge', 'SUB'), s.fav ? h('span.fav', '★') : null, h('span.dur', fmtSec(s.out - s.in)),
    h('button.ibtn.more', { onclick: (e) => { e.stopPropagation(); subMenu(e, s); } }, '⋯'),
    h('button.ibtn.add-tl', { title: 'Add to the end of the timeline', onclick: (e) => { e.stopPropagation(); addSubclip(s); } }, '+'),
    h('div.nm', s.name));
  el.addEventListener('dragstart', (e) => { e.dataTransfer.setData('fc/subclip', s.id); e.dataTransfer.setData('fc/asset', a.id); e.dataTransfer.effectAllowed = 'copy'; });
  el.addEventListener('dblclick', () => import('./proPanels.js').then((m) => m.openSourceMonitor(a.id, { t: s.in, inP: s.in, outP: s.out })));
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); subMenu(e, s); });
  return el;
}
/** Put a subclip on the timeline (end of the main track, or at `at` on `trackId`). */
export function addSubclip(s, trackId = null, at = null) {
  const p = store.project, a = p.assets[s.assetId]; if (!a) return [];
  const main = p.tracks.filter((t) => (a.kind === 'audio' ? t.kind === 'audio' : t.kind === 'video'));
  const tr = trackId ? p.tracks.find((t) => t.id === trackId) : a.kind === 'audio' ? main[0] : main[main.length - 1];
  let t = at ?? 0;
  if (at == null && tr) for (const c of Object.values(p.clips)) if (c.trackId === tr.id) t = Math.max(t, c.start + c.duration);
  const ids = [];
  store.commit(`Add ${s.name}`, (pp) => { ids.push(...ops._addAssetClip(pp, a, tr?.id, t, { in: s.in, duration: Math.max(0.05, s.out - s.in) })); for (const id of ids) if (pp.clips[id]) pp.clips[id].name = s.name; });
  store.select(ids.slice(0, 1));
  return ids;
}
function subMenu(e, s) {
  contextMenu(e.clientX, e.clientY, [
    { label: 'Open in source monitor', action: () => import('./proPanels.js').then((m) => m.openSourceMonitor(s.assetId, { t: s.in, inP: s.in, outP: s.out })) },
    { label: 'Append to timeline', action: () => addSubclip(s) },
    { label: 'Insert at playhead', action: () => addSubclip(s, null, store.ui.time) },
    { label: s.fav ? '☆ Unfavorite' : '★ Favorite', action: () => toggleFav({ sub: s.id }) },
    '-', ...folderItems({ sub: s.id }, s.bin),
    '-', { label: 'Rename…', action: async () => { const n = await promptDlg('Subclip name', s.name); if (n) store.commit('Rename subclip', (p) => { const x = p.subclips.find((y) => y.id === s.id); if (x) x.name = n; }); } },
    { label: 'Delete subclip', action: () => store.commit('Delete subclip', (p) => { p.subclips = (p.subclips || []).filter((y) => y.id !== s.id); }) },
  ].filter(Boolean));
}

function card(a) {
  const r = runtime(a.id);
  if (!r) ensureRuntime(a);
  const th = h('div.th', a.kind === 'audio' ? '🎵' : '');
  if (r?.poster) { const c = r.poster; const img = document.createElement('canvas'); img.width = c.width; img.height = c.height; img.getContext('2d').drawImage(c, 0, 0); th.appendChild(img); }
  else if (a.kind === 'audio' && r?.peaks) th.appendChild(waveThumb(r.peaks));
  else if (r?.missing) th.textContent = '⚠';
  const el = h('div.asset', { draggable: true, 'data-asset': a.id, title: `${a.name}\n${a.width ? a.width + '×' + a.height : ''} ${a.kind}${a.size ? ` · ${fmtSize(a.size)}` : ''}${a.bin ? `\n📁 ${binPath(store.project.bins, a.bin).join(' › ')}` : ''}` },
    th, h('span.badge', { video: '🎬', image: '🖼', audio: '🎵' }[a.kind]), a.fav ? h('span.fav', '★') : null,
    isFinite(a.duration) && a.duration ? h('span.dur', fmtSec(a.duration)) : null,
    a.size ? h('span.size', fmtSize(a.size)) : null,
    h('span.flags', r?.missing ? h('b.off', { title: 'Offline — right-click → Reconnect / Relink' }, 'OFFLINE') : null, a.linked ? h('i', { title: 'Linked to the file on disk (not copied)' }, '🔗') : null, a.large ? h('i', { title: 'Long recording — streamed in segments' }, '📼') : null, a.proxyId ? h('i', { title: 'Has an edit proxy' }, 'P') : null, a.highlights?.length ? h('i', { title: `${a.highlights.length} highlights` }, '🎮') : null),
    h('button.ibtn.more', { onclick: (e) => { e.stopPropagation(); menu(e, a); } }, '⋯'),
    h('button.ibtn.add-tl', { title: 'Add to the end of the timeline', onclick: (e) => { e.stopPropagation(); addToTimeline(a); toast(`Added “${a.name}” to the timeline`, 'ok', 1800); } }, '+'),
    h('div.nm', a.name));
  el.addEventListener('dragstart', (e) => { e.dataTransfer.setData('fc/asset', a.id); e.dataTransfer.effectAllowed = 'copy'; dragOut(e, a); });
  el.addEventListener('dblclick', () => addToTimeline(a));
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); menu(e, a); });
  return el;
}
function waveThumb(peaks) {
  const c = document.createElement('canvas'); c.width = 160; c.height = 80; const x = c.getContext('2d');
  x.fillStyle = '#0d3d2e'; x.fillRect(0, 0, 160, 80); x.fillStyle = '#5ce0b0';
  const n = peaks.max.length;
  for (let i = 0; i < 160; i++) { let m = 0; const s = Math.floor((i * n) / 160), e = Math.floor(((i + 1) * n) / 160); for (let j = s; j < e; j++) m = Math.max(m, peaks.max[j], -peaks.min[j]); x.fillRect(i, 40 - m * 36, 1, m * 72 + 1); }
  return c;
}

function addToTimeline(a, at) {
  const p = store.project;
  const main = p.tracks.filter((t) => (a.kind === 'audio' ? t.kind === 'audio' : t.kind === 'video'));
  const tr = a.kind === 'audio' ? main[0] : main[main.length - 1];
  let t = at ?? 0;
  if (at == null && tr) for (const c of Object.values(p.clips)) if (c.trackId === tr.id) t = Math.max(t, c.start + c.duration);
  ops.addAssetClip(a.id, tr?.id, t);
}

function menu(e, a) {
  contextMenu(e.clientX, e.clientY, [
    { label: 'Append to timeline', action: () => addToTimeline(a) },
    { label: 'Insert at playhead', action: () => ops.addAssetClip(a.id, null, store.ui.time) },
    { label: 'Open in source monitor (mark In / Out, subclips)', action: () => import('./proPanels.js').then((m) => m.openSourceMonitor(a.id)) },
    { label: a.fav ? '☆ Unfavorite' : '★ Favorite', action: () => toggleFav({ asset: a.id }) },
    ...folderItems({ asset: a.id }, a.bin),
    a.kind === 'image' ? { label: 'Edit in Image Studio', action: () => document.dispatchEvent(new CustomEvent('fc:editimage', { detail: a.id })) } : null,
    a.kind === 'video' && a.hasAudio ? { label: 'Add audio only', action: () => { const ids = ops.addAssetClip(a.id, null, store.ui.time); if (ids[0]) { store.select(ids); ops.detachAudio(ids); store.commit('Remove video part', (p) => { delete p.clips[ids[0]]; }); } } } : null,
    a.kind === 'video' ? { label: '🎮 Find highlights…', action: () => { store.setUI({ hlAsset: a.id }); document.dispatchEvent(new CustomEvent('fc:tab', { detail: 'highlights' })); } } : null,
    a.kind === 'video' ? { label: a.proxyId ? 'Rebuild edit proxy' : 'Create edit proxy (smooth playback)', action: () => proxy(a) } : null,
    runtime(a.id)?.missing ? { label: '🔌 Reconnect (grant file access)', action: async () => toast((await reconnectMedia(a)) ? 'Reconnected' : 'Still offline — use Relink', (runtime(a.id)?.missing ? 'err' : 'ok')) } : null,
    a.kind !== 'image' || runtime(a.id)?.missing ? { label: 'Relink to file…', action: () => relink(a) } : null,
    '-',
    { label: 'Rename…', action: async () => { const n = await promptDlg('Asset name', a.name); if (n) store.commit('Rename asset', (p) => (p.assets[a.id].name = n)); } },
    { label: 'Remove from project', action: async () => {
      const used = Object.values(store.project.clips).filter((c) => c.assetId === a.id).length;
      if (used && !(await confirmDlg('Remove asset', `${used} clip(s) use this asset and will be removed too.`, 'Remove'))) return;
      store.commit('Remove asset', (p) => { for (const c of Object.values(p.clips)) if (c.assetId === a.id) delete p.clips[c.id]; delete p.assets[a.id]; });
    } },
  ].filter(Boolean));
}

async function proxy(a) {
  try {
    const res = await makeProxy(a, { onProgress: (f, m) => toast(m, '', 1200) });
    store.commit('Create proxy', (p) => { if (p.assets[a.id]) p.assets[a.id].proxyId = res.proxyId; });
    if (proxiesOn()) setUseProxies(true);
    toast(`Proxy ready (${res.width}×${res.height})`, 'ok');
  } catch (e) { toast(e.message, 'err', 5000); }
}
async function relink(a) {
  let f = null;
  if (window.showOpenFilePicker) { try { const [hd] = await showOpenFilePicker(); f = await hd.getFile(); f._handle = hd; } catch { return; } }
  else f = await new Promise((res) => { const i = h('input', { type: 'file', onchange: () => res(i.files[0] || null) }); i.click(); });
  if (!f) return;
  if (a.size && Math.abs(f.size - a.size) / a.size > 0.02 && !(await confirmDlg('Different file?', `“${f.name}” is ${(f.size / 1e6).toFixed(0)} MB but the original was ${(a.size / 1e6).toFixed(0)} MB. Relink anyway?`, 'Relink'))) return;
  toast((await reconnectMedia(a, f)) ? 'Relinked' : 'Relink failed', 'ok');
}
