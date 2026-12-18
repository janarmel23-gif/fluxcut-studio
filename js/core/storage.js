// Persistence: IndexedDB (projects, media, analysis cache, settings), the Origin Private
// File System for large copied media, linked files (File System Access handles — big
// recordings stay where they are on disk), and portable .fluxcut files.
import { blobToDataURL, dataURLToBlob } from './util.js';

const DB_NAME = 'fluxcut-studio', DB_VER = 2;
export const LINK_BYTES = 200e6;   // files bigger than this are linked (or copied to OPFS), not stored in IDB
export const EMBED_LIMIT = 200e6;  // .fluxcut files don't embed media bigger than this
let _db;

function db() {
  if (_db) return _db;
  _db = new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, DB_VER);
    r.onupgradeneeded = () => {
      const d = r.result;
      for (const s of ['projects', 'media', 'meta', 'analysis']) if (!d.objectStoreNames.contains(s)) s === 'projects' ? d.createObjectStore(s, { keyPath: 'id' }) : d.createObjectStore(s);
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return _db;
}
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode); const s = t.objectStore(store);
    let out; Promise.resolve(fn(s)).then((v) => (out = v));
    t.oncomplete = () => res(out instanceof IDBRequest ? out.result : out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  });
}
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

// ── OPFS ──
const opfsOK = () => !!navigator.storage?.getDirectory;
async function opfsDir() { const root = await navigator.storage.getDirectory(); return root.getDirectoryHandle('media', { create: true }); }
async function opfsWrite(id, blob, onProgress) {
  const dir = await opfsDir(); const fh = await dir.getFileHandle(safeName(id), { create: true });
  if (!fh.createWritable) throw new Error('OPFS writable streams unavailable');
  const w = await fh.createWritable(); let done = 0; const total = blob.size || 1;
  const reader = blob.stream().getReader();
  for (;;) { const { value, done: d } = await reader.read(); if (d) break; await w.write(value); done += value.length; onProgress?.(done / total); }
  await w.close();
}
const safeName = (id) => id.replace(/[^\w.-]+/g, '_');

/**
 * Store media for an asset id.
 *  • handle (FileSystemFileHandle) → link the original file on disk (no copy)
 *  • big blobs → OPFS copy when possible (IDB fallback)
 *  • small blobs → IndexedDB
 */
export async function putMedia(id, blob, { handle, onProgress } = {}) {
  if (handle) return tx('media', 'readwrite', (s) => s.put({ kind: 'link', handle, name: blob?.name || handle.name, size: blob?.size || 0, lastModified: blob?.lastModified || 0 }, id));
  if (blob.size > LINK_BYTES && opfsOK()) {
    try { await opfsWrite(id, blob, onProgress); return tx('media', 'readwrite', (s) => s.put({ kind: 'opfs', name: blob.name || id, size: blob.size, type: blob.type }, id)); }
    catch (e) { console.warn('OPFS copy failed, falling back to IndexedDB', e); }
  }
  return tx('media', 'readwrite', (s) => s.put(blob, id));
}
/** → Blob/File, or null if missing. Linked files without permission → { needsPermission, handle, name }. */
export async function getMedia(id, { request = false } = {}) {
  const d = await db(); const rec = await req(d.transaction('media').objectStore('media').get(id));
  if (!rec) return null;
  if (rec instanceof Blob) return rec;
  if (rec.kind === 'opfs') { try { const dir = await opfsDir(); return await (await dir.getFileHandle(safeName(id))).getFile(); } catch { return null; } }
  if (rec.kind === 'link') {
    try {
      let perm = (await rec.handle.queryPermission?.({ mode: 'read' })) || 'granted';
      if (perm !== 'granted' && request) perm = await rec.handle.requestPermission({ mode: 'read' });
      if (perm !== 'granted') return { needsPermission: true, handle: rec.handle, name: rec.name };
      return await rec.handle.getFile();
    } catch (e) { return { missing: true, name: rec.name, error: e.message }; }
  }
  return null;
}
export async function mediaInfo(id) { const d = await db(); const rec = await req(d.transaction('media').objectStore('media').get(id)); if (!rec) return null; if (rec instanceof Blob) return { kind: 'idb', size: rec.size }; return { kind: rec.kind, name: rec.name, size: rec.size }; }
export async function deleteMedia(id) {
  const info = await mediaInfo(id).catch(() => null);
  if (info?.kind === 'opfs') { try { (await opfsDir()).removeEntry(safeName(id)); } catch {} }
  return tx('media', 'readwrite', (s) => s.delete(id));
}

// ── analysis cache (chunked, resumable) ──
export async function putAnalysisHeader(key, header) { return tx('analysis', 'readwrite', (s) => s.put(header, key)); }
export async function getAnalysisHeader(key) { const d = await db(); return req(d.transaction('analysis').objectStore('analysis').get(key)); }
export async function putAnalysisChunk(key, idx, chunk) { return tx('analysis', 'readwrite', (s) => s.put(chunk, `${key}#${String(idx).padStart(6, '0')}`)); }
export async function getAnalysisChunks(key) { const d = await db(); return req(d.transaction('analysis').objectStore('analysis').getAll(IDBKeyRange.bound(`${key}#`, `${key}#￿`))); }
export async function deleteAnalysis(key) { return tx('analysis', 'readwrite', (s) => { s.delete(key); s.delete(IDBKeyRange.bound(`${key}#`, `${key}#￿`)); }); }

// ── projects ──
export async function saveProject(project, thumb) {
  const rec = { id: project.id, name: project.name, updatedAt: Date.now(), createdAt: project.createdAt || null, thumb: thumb || null, json: JSON.stringify(project), kind: project.kind || 'edit', parentId: project.parentId || null };
  await tx('projects', 'readwrite', (s) => s.put(rec));
  if (!project.kind || project.kind === 'edit') await setMeta('lastProject', project.id);
}
export async function loadProject(id) {
  const d = await db(); const rec = await req(d.transaction('projects').objectStore('projects').get(id));
  return rec ? JSON.parse(rec.json) : null;
}
export async function listProjects() {
  const d = await db(); const all = await req(d.transaction('projects').objectStore('projects').getAll());
  // createdAt: kept on the record since v20; older records carry it only inside the project JSON (near the start)
  const born = (r) => r.createdAt || Number(/"createdAt":(\d{12,})/.exec(r.json?.slice(0, 6000) || '')?.[1]) || null;
  return all.map((r) => ({ id: r.id, name: r.name, updatedAt: r.updatedAt, createdAt: born(r), thumb: r.thumb, kind: r.kind || 'edit', parentId: r.parentId })).sort((a, b) => b.updatedAt - a.updatedAt);
}
export async function deleteProject(id) { return tx('projects', 'readwrite', (s) => s.delete(id)); }
export async function setMeta(k, v) { return tx('meta', 'readwrite', (s) => s.put(v, k)); }
export async function getMeta(k) { const d = await db(); return req(d.transaction('meta').objectStore('meta').get(k)); }

/** Portable project file with embedded media (large linked recordings are referenced, not embedded). */
export async function exportProjectFile(project, includeMedia = true) {
  const media = {}, external = [];
  if (includeMedia) for (const id of Object.keys(project.assets)) {
    const b = await getMedia(id); if (!(b instanceof Blob)) { external.push(id); continue; }
    if (b.size > EMBED_LIMIT) { external.push(id); continue; }
    media[id] = await blobToDataURL(b);
  }
  // v2.9: checkpoints travel with the project file
  const checkpoints = await getMeta(`checkpoints:${project.id}`).catch(() => null);
  const payload = { format: 'fluxcut', version: 2, project, media, external, ...(checkpoints?.length ? { checkpoints } : {}) };
  return new Blob([JSON.stringify(payload)], { type: 'application/json' });
}
export async function importProjectFile(file) {
  const payload = JSON.parse(await file.text());
  if (payload.format !== 'fluxcut' || !payload.project) throw new Error('Not a FluxCut project file');
  for (const [id, url] of Object.entries(payload.media || {})) await putMedia(id, await dataURLToBlob(url));
  if (Array.isArray(payload.checkpoints) && payload.checkpoints.length && payload.project.id) await mergeCheckpoints(payload.project.id, payload.checkpoints);
  return payload.project;
}
/** Add checkpoints from a file to the ones kept in this browser (same ids are kept once; newest 20). */
export async function mergeCheckpoints(pid, list) {
  const k = `checkpoints:${pid}`, have = (await getMeta(k).catch(() => null)) || [], ids = new Set(have.map((c) => c.id));
  const all = [...have, ...list.filter((c) => c && c.id && c.data && !ids.has(c.id))].sort((a, b) => b.at - a.at).slice(0, 20);
  await setMeta(k, all); return all.length;
}
