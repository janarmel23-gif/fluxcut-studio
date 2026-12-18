// Media folders (v2.7): folders inside folders, folder paths kept from imported folders, and sorting media into
// folders by what it is (videos, B-roll, music, voice-over, sound effects, photos, logos). Pure functions on a
// project (call them inside store.commit). A bin is { id, name, parent? }.
import { uid } from './util.js';

export const SORT_FOLDERS = { main: '🎬 Videos', broll: '🎞 B-roll', music: '🎵 Music', voiceover: '🎙 Voice-over', sfx: '💥 Sound effects', photo: '🖼 Photos', logo: '🏷 Logos' };

export const childrenOf = (bins, id) => (bins || []).filter((b) => (b.parent || null) === (id || null));
/** The folder and every folder inside it (ids). */
export function descendants(bins, id) {
  const out = new Set([id]); let grew = true;
  while (grew) { grew = false; for (const b of bins || []) if (b.parent && out.has(b.parent) && !out.has(b.id)) { out.add(b.id); grew = true; } }
  return out;
}
/** ["Trip", "Day 1"] for a folder. */
export function binPath(bins, id) { const out = []; let b = (bins || []).find((x) => x.id === id), n = 0; while (b && n++ < 32) { out.unshift(b.name); b = b.parent ? bins.find((x) => x.id === b.parent) : null; } return out; }
/** Folder for a path like "Trip/Day 1" (made when missing) → its id, or null for an empty path. */
export function ensureBinPath(p, path, root = null) {
  const parts = String(path || '').split(/[\\/]+/).map((s) => s.trim()).filter(Boolean); let parent = root;
  for (const name of parts) {
    let b = (p.bins ||= []).find((x) => x.name === name && (x.parent || null) === (parent || null));
    if (!b) { b = { id: uid('bin'), name }; if (parent) b.parent = parent; p.bins.push(b); }
    parent = b.id;
  }
  return parent;
}
/** Can `id` move into `target` (not into itself or one of its own subfolders)? */
export const canNest = (bins, id, target) => !target || !descendants(bins, id).has(target);
/** Delete a folder: its subfolders move up to its parent, its media stays (moves up too). */
export function removeBin(p, id) {
  const b = (p.bins || []).find((x) => x.id === id); if (!b) return;
  const up = b.parent || null;
  for (const k of p.bins) if (k.parent === id) { if (up) k.parent = up; else delete k.parent; }
  for (const a of Object.values(p.assets)) if (a.bin === id) { if (up) a.bin = up; else delete a.bin; }
  for (const s of p.subclips || []) if (s.bin === id) { if (up) s.bin = up; else delete s.bin; }
  p.bins = p.bins.filter((x) => x.id !== id);
}
/**
 * Sort media into folders by role (roleOf from ai/mediaReport.js, passed in to keep this file pure).
 * Only media not already in a folder moves, unless all = true. Returns how many moved.
 */
export function sortIntoFolders(p, roleOf, { ids = null, all = false } = {}) {
  let n = 0;
  for (const a of Object.values(p.assets)) {
    if (a.internal || (ids && !ids.includes(a.id)) || (a.bin && !all)) continue;
    const role = roleOf(a); const name = SORT_FOLDERS[role]; if (!name) continue;
    const bin = ensureBinPath(p, name); if (a.bin !== bin) { a.bin = bin; n++; }
  }
  return n;
}
