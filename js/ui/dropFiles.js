// Files dragged in from Explorer / Finder: single files, many files, or whole folders (read recursively).
import { kindOf } from '../engine/media.js';

const MAX_FILES = 500, MAX_DEPTH = 6;
const wanted = (f) => !f.name.startsWith('.') && (kindOf(f) || /\.(fluxcut|fcpxml|otio|edl)$/i.test(f.name) || (/\.xml$/i.test(f.name) && f.size < 50e6));
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });

async function walkHandle(hd, out, depth) {
  if (out.length >= MAX_FILES) return;
  if (hd.kind === 'file') { const f = await hd.getFile(); f._handle = hd; out.push(f); return; }
  if (depth > MAX_DEPTH) return;
  const kids = []; for await (const k of hd.values()) kids.push(k);
  for (const k of kids.sort(byName)) await walkHandle(k, out, depth + 1);
}
const readAll = (reader) => new Promise((res) => { const all = []; const next = () => reader.readEntries((b) => { if (!b.length) return res(all); all.push(...b); next(); }, () => res(all)); next(); });
async function walkEntry(en, out, depth) {
  if (out.length >= MAX_FILES) return;
  if (en.isFile) { out.push(await new Promise((res, rej) => en.file(res, rej))); return; }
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
