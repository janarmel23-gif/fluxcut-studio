// Files dragged in from Explorer / Finder: single files, many files, or whole folders (read recursively).
import { kindOf } from '../engine/media.js';

const MAX_FILES = 500, MAX_DEPTH = 6;
const wanted = (f) => !f.name.startsWith('.') && (kindOf(f) || /\.(fluxcut|fcpxml|otio|edl)$/i.test(f.name) || (/\.xml$/i.test(f.name) && f.size < 50e6));
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });

// every file remembers the folder it came from (f._dir, e.g. "Trip/Day 1"), so Media can keep the same folders
async function walkHandle(hd, out, depth, path = '') {
  if (out.length >= MAX_FILES) return;
  if (hd.kind === 'file') { const f = await hd.getFile(); f._handle = hd; f._dir = path; out.push(f); return; }
  if (depth > MAX_DEPTH) return;
  const kids = []; for await (const k of hd.values()) kids.push(k);
  const sub = path ? `${path}/${hd.name}` : hd.name;
  for (const k of kids.sort(byName)) await walkHandle(k, out, depth + 1, sub);
}
const readAll = (reader) => new Promise((res) => { const all = []; const next = () => reader.readEntries((b) => { if (!b.length) return res(all); all.push(...b); next(); }, () => res(all)); next(); });
async function walkEntry(en, out, depth) {
  if (out.length >= MAX_FILES) return;
  if (en.isFile) { const f = await new Promise((res, rej) => en.file(res, rej)); f._dir = String(en.fullPath || '').split('/').slice(1, -1).join('/'); out.push(f); return; }
  if (depth > MAX_DEPTH) return;
  for (const k of (await readAll(en.createReader())).sort(byName)) await walkEntry(k, out, depth + 1);
}

/** Call synchronously inside the drop handler (the browser empties dataTransfer after the event). Resolves to { files, skipped }. */
export function filesFromDrop(dt) {
  const items = [...(dt.items || [])].filter((i) => i.kind === 'file');
  const handles = items.length && items[0].getAsFileSystemHandle ? items.map((i) => i.getAsFileSystemHandle()) : null;
  const entries = items.map((i) => i.webkitGetAsEntry?.() || null);
  const plain = [...(dt.files || [])];
  return (async () => {
    let all = [];
    if (handles) { try { for (const hd of await Promise.all(handles)) if (hd) await walkHandle(hd, all, 0); } catch (e) { console.warn(e); all = []; } }
    if (!all.length && entries.some(Boolean)) { try { for (const en of entries) if (en) await walkEntry(en, all, 0); } catch (e) { console.warn(e); all = []; } }
    if (!all.length) all = plain.filter((f) => f.size || f.type); // a folder in dt.files is a 0-byte, type-less entry
    const files = all.filter(wanted);
    return { files, skipped: all.length - files.length };
  })();
}
export const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
/** Every usable file in a folder picked with showDirectoryPicker (v2.6, folder auto-edit). */
export async function filesFromDirectory(handle) { const all = []; await walkHandle(handle, all, 0); return all.filter(wanted); }
/** The folder part of a picked file's path ("Trip/Day 1"), from a drop, a folder pick or <input webkitdirectory>. */
export const dirOf = (f) => f._dir ?? String(f.webkitRelativePath || '').split('/').slice(0, -1).join('/');
/** Usable files from an <input webkitdirectory> pick. */
export const filesFromInput = (list) => [...(list || [])].filter(wanted).sort(byName);
