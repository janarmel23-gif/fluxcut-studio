// Projects: the project manager (recent / new / open / rename / duplicate / delete), the recent-projects
// strip on the start screen, and saving to a real file on your PC.
//
// Every project autosaves inside this browser (IndexedDB) a moment after each change. On top of that a
// project can be linked to a .fluxcut file on disk (File System Access API — Chrome / Edge, and the
// installed app): after "Save to PC" once, Ctrl+S and autosave keep writing to that same file, and the
// installed app opens .fluxcut files when you double-click them.
import { h, debounce, downloadBlob, uid } from '../core/util.js';
import { store } from '../core/store.js';
import * as storage from '../core/storage.js';
import { toast, modal, confirmDlg, promptDlg } from './common.js';

let hooks = { openProject: async () => {}, newProj: async () => {}, save: async () => {}, setStatus: () => {} };
export const canPickFiles = () => typeof window !== 'undefined' && !!window.showSaveFilePicker && !!window.showOpenFilePicker;
const TYPES = [{ description: 'FluxCut project', accept: { 'application/x-fluxcut': ['.fluxcut'] } }];
const linkKey = (id) => `pcfile:${id}`;
const safeName = (s) => String(s || 'Untitled Project').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80);

// ── PC file link ─────────────────────────────────────────────────────
/** { handle, name, media } of the file this project saves to, or null. */
const links = new Map(); // in-memory copy, so autosave doesn't read the database every time
export async function pcLink(id = store.project.id) {
  if (links.has(id)) return links.get(id);
  let l = null; try { l = (await storage.getMeta(linkKey(id))) || null; } catch {}
  links.set(id, l); return l;
}
async function setLink(id, link) { links.set(id, link || null); await storage.setMeta(linkKey(id), link).catch((e) => console.warn('Could not remember the PC file', e)); refreshStatus(); }
async function permitted(handle, ask) {
  try {
    const o = { mode: 'readwrite' };
    if ((await handle.queryPermission?.(o)) === 'granted') return true;
    return ask ? (await handle.requestPermission?.(o)) === 'granted' : false;
  } catch { return false; }
}
async function writeTo(handle, media) {
  const blob = await storage.exportProjectFile(store.project, media);
  const w = await handle.createWritable(); await w.write(blob); await w.close();
  return blob.size;
}
const fmtMB = (b) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} kB`);

/** Save to a file on this PC. as=true always asks where; otherwise reuses the linked file. Needs a click (user gesture) the first time. */
export async function saveToPC({ as = false } = {}) {
  let link = as ? null : await pcLink();
  if (!canPickFiles()) {
    const media = await confirmDlg('Save project file', 'Include all media inside the file? (bigger, but opens on any computer). Cancel saves the edit only.', 'Include media');
    downloadBlob(await storage.exportProjectFile(store.project, media), `${safeName(store.project.name)}.fluxcut`);
    toast('Project file downloaded (this browser cannot save to a chosen folder — use Chrome / Edge or the installed app for that)', 'ok', 6000);
    return true;
  }
  if (!link) {
    const media = await confirmDlg('Save to PC', 'Include all media inside the file? It gets bigger, but it opens on any computer and is a full backup. Cancel saves the edit only (small file; media stays in this app).', 'Include media');
    let handle;
    try { handle = await window.showSaveFilePicker({ suggestedName: `${safeName(store.project.name)}.fluxcut`, types: TYPES }); }
    catch (e) { if (e.name !== 'AbortError') toast('Could not save: ' + e.message, 'err'); return false; }
    link = { handle, name: handle.name, media };
  } else if (!(await permitted(link.handle, true))) { toast('Permission to write the file was not given — use File → Save to PC as… to pick it again', 'err', 6000); return false; }
  try {
    hooks.setStatus('saving to PC…');
    const size = await writeTo(link.handle, link.media);
    await setLink(store.project.id, { ...link, savedAt: Date.now() });
    await hooks.save(false);
    toast(`Saved to your PC: ${link.name} (${fmtMB(size)})`, 'ok');
    return true;
  } catch (e) { toast('Could not write the file: ' + e.message, 'err', 6000); refreshStatus(); return false; }
}
/** Quiet background write to the linked file (only when permission is already granted). */
const autosavePC = debounce(async () => {
  const link = await pcLink(); if (!link?.handle) return;
  if (!(await permitted(link.handle, false))) { pcState = 'needs-ok'; refreshStatus(); return; }
  try { await writeTo(link.handle, link.media); await setLink(store.project.id, { ...link, savedAt: Date.now() }); pcState = 'ok'; }
  catch (e) { console.warn('PC autosave failed', e); pcState = 'err'; refreshStatus(); }
}, 8000);
let pcState = 'ok';
export async function unlinkPC() { await setLink(store.project.id, null); toast('This project no longer saves to a PC file (it still autosaves in the app)'); }

/** Open a .fluxcut from the PC (picker, or a File from drag-drop / double-click). */
export async function openFromPC(file, handle) {
  if (!file) {
    if (canPickFiles()) {
      try { [handle] = await window.showOpenFilePicker({ types: TYPES, excludeAcceptAllOption: false }); file = await handle.getFile(); }
      catch (e) { if (e.name !== 'AbortError') toast(e.message, 'err'); return; }
    } else {
      const i = h('input', { type: 'file', accept: '.fluxcut,application/json' });
      file = await new Promise((r) => { i.onchange = () => r(i.files[0]); i.click(); }); if (!file) return;
    }
  }
  if (store.ui.dirty) await hooks.save(false);
  try {
    toast(`Opening ${file.name}…`);
    const p = await storage.importProjectFile(file);
    p.updatedAt = Date.now();
    await hooks.openProject(p);
    await hooks.save(false);
    if (handle) { const raw = JSON.parse(await file.text()); await setLink(p.id, { handle, name: handle.name || file.name, media: !!Object.keys(raw.media || {}).length }); }
    renderRecents();
  } catch (e) { toast('Could not open: ' + e.message, 'err', 6000); }
}

async function refreshStatus() {
  const link = await pcLink();
  hooks.setStatus(null, link?.handle ? (pcState === 'needs-ok' ? `💾 ${link.name}: press Ctrl+S to allow saving` : `💾 ${link.name}`) : '');
}

// ── project manager ──────────────────────────────────────────────────
const ago = (t) => { const s = (Date.now() - t) / 1000; return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : new Date(t).toLocaleDateString(); };
const KIND = { short: '📱 Short', reel: '🎮 Reel', director: '🎬 Director' };

export async function newProjectDlg() {
  const name = await promptDlg('New project — name', 'Untitled Project'); if (name == null) return false;
  await hooks.newProj(name.trim() || 'Untitled Project'); renderRecents(); return true;
}
/** Open a project built in memory (timeline import): the one open now is saved first, the new one is saved too. */
export async function openImportedProject(p) {
  if (store.ui.dirty) await hooks.save(false);
  p.createdAt = p.updatedAt = Date.now();
  await hooks.openProject(p); await hooks.save(false); renderRecents(); notifyChanged();
}
/** Open a saved project (the one open now is saved first). Used by the Projects window and the sidebar. */
export async function openProjectById(id) {
  if (store.ui.dirty) await hooks.save(false);
  const pr = await storage.loadProject(id); if (!pr) { toast('That project could not be found', 'err'); return false; }
  await hooks.openProject(pr); renderRecents(); return true;
}
async function duplicate(id) {
  const p = await storage.loadProject(id); if (!p) return;
  p.id = uid('prj'); p.name = `${p.name} (copy)`; p.createdAt = p.updatedAt = Date.now();
  const thumb = (await storage.listProjects()).find((x) => x.id === id)?.thumb;
  const cur = store.project.id; await storage.saveProject(p, thumb);
  if (cur) await storage.setMeta('lastProject', cur).catch(() => {}); // duplicating must not change what reopens next time
  toast(`Duplicated as “${p.name}”`, 'ok'); notifyChanged();
}
const notifyChanged = () => document.dispatchEvent(new CustomEvent('fc:projects-changed'));
async function rename(id, oldName) {
  const name = (await promptDlg('Rename project', oldName))?.trim(); if (!name || name === oldName) return false;
  if (id === store.project.id) { store.commit('Rename project', (p) => (p.name = name)); document.dispatchEvent(new CustomEvent('fc:project-name')); await hooks.save(false); return true; }
  const p = await storage.loadProject(id); if (!p) return false; p.name = name;
  const thumb = (await storage.listProjects()).find((x) => x.id === id)?.thumb;
  await storage.saveProject(p, thumb); await storage.setMeta('lastProject', store.project.id).catch(() => {});
  notifyChanged(); return true;
}
async function remove(id, name) {
  if (!(await confirmDlg('Delete project', `Delete “${name}” permanently? This cannot be undone. A file you saved to your PC is not touched.`, 'Delete'))) return false;
  await storage.deleteProject(id); await setLink(id, null);
  if (id === store.project.id) { await hooks.newProj('Untitled Project'); toast('Deleted — started a new project', 'ok'); }
  else toast(`Deleted “${name}”`, 'ok');
  renderRecents(); return true;
}
export { rename as renameProject, duplicate as duplicateProject, remove as removeProject };

/** The project manager window. */
export async function openProjects() {
  if (store.ui.dirty) await hooks.save(false);
  let list = [], query = '', bg;
  const grid = h('div.proj-list');
  const search = h('input', { type: 'search', placeholder: '🔎 Find a project…', style: { flex: 1 }, oninput: () => { query = search.value.toLowerCase(); draw(); } });
  const count = h('span.small.muted');
  const reload = async () => { list = await storage.listProjects(); draw(); };
  const act = (fn) => async (e) => { e.stopPropagation(); if (await fn()) await reload(); };
  function draw() {
    const shown = list.filter((p) => !query || p.name.toLowerCase().includes(query));
    count.textContent = `${list.length} project${list.length === 1 ? '' : 's'} · autosaved in this app`;
    grid.replaceChildren(...(shown.length ? shown.map((p) => {
      const cur = p.id === store.project.id;
      return h('div.proj-card' + (cur ? '.current' : ''), { title: cur ? 'Open now' : 'Click to open', onclick: async () => { if (cur) return bg?.close?.(); bg?.close?.(); await openProjectById(p.id); } },
        h('div.th', { style: p.thumb ? { backgroundImage: `url(${p.thumb})` } : {} }, cur ? h('span.proj-badge', 'OPEN') : null),
        h('div.nm', h('b', p.name), KIND[p.kind] ? h('span.kind-tag', KIND[p.kind]) : null, h('div.faint.small', `Edited ${ago(p.updatedAt)}`),
          h('div.proj-acts',
            h('button.btn.small', { title: 'Rename', onclick: act(() => rename(p.id, p.name)) }, '✎'),
            h('button.btn.small', { title: 'Duplicate', onclick: act(() => duplicate(p.id).then(() => true)) }, '⧉'),
            h('button.btn.small.danger', { title: 'Delete permanently', onclick: act(() => remove(p.id, p.name)) }, '🗑'))));
    }) : [h('div.muted', query ? 'No project matches.' : 'No saved projects yet.')]));
  }
  const body = h('div',
    h('div.row', { style: { marginBottom: '10px', gap: '6px' } }, search,
      h('button.btn.primary', { onclick: async () => { if (await newProjectDlg()) bg?.close?.(); } }, '＋ New project'),
      h('button.btn', { onclick: () => { bg?.close?.(); openFromPC(); }, title: 'Open a .fluxcut file from your PC' }, '📂 Open from PC…')),
    grid, h('div', { style: { marginTop: '8px' } }, count));
  await reload();
  modal('Projects', body, [{ label: 'Close' }], { width: '820px', onOpen: (b) => { bg = b; setTimeout(() => search.focus(), 30); } });
}

// ── start screen strip ───────────────────────────────────────────────
let stripEl = null;
export async function renderRecents() {
  notifyChanged(); // the Projects sidebar follows the same changes
  stripEl ||= document.querySelector('.viewer-empty .recent-strip'); if (!stripEl) return;
  const list = (await storage.listProjects().catch(() => [])).filter((p) => p.id !== store.project.id && (!p.kind || p.kind === 'edit')).slice(0, 4);
  stripEl.replaceChildren(...(list.length ? [h('div.small.muted', { style: { width: '100%' } }, 'Recent projects'),
    ...list.map((p) => h('button.recent-card', { title: `Open “${p.name}”`, onclick: async () => { const pr = await storage.loadProject(p.id); if (pr) { await hooks.openProject(pr); renderRecents(); } } },
      h('div.th', { style: p.thumb ? { backgroundImage: `url(${p.thumb})` } : {} }), h('div.nm', p.name), h('div.faint', ago(p.updatedAt)))),
    h('button.btn.small', { onclick: () => openProjects() }, 'All projects…')] : []));
}

/** hooks: { openProject(p), newProj(name), save(explicit), setStatus(text|null, pcText) } */
export function initProjects(h0) {
  hooks = { ...hooks, ...h0 };
  store.on('project', () => { if (!store.inGesture) autosavePC(); });
  store.on('project', (e) => { if (e?.reset) { pcState = 'ok'; refreshStatus(); renderRecents(); } });
  // save straight away when the window is hidden or closed, so nothing is lost
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && store.ui.dirty) hooks.save(false); });
  refreshStatus(); renderRecents();
}
