// Checkpoints and AI history (v2.7). Undo history lives in memory and is lost on reload; checkpoints are saved
// versions of the edit, kept in this browser per project, so an AI edit (or any edit) can be rolled back later.
// The AI agent makes one automatically before every run. Restoring is itself one undo step, and never removes media
// imported since (a checkpoint holds the edit, not the files). AI history is a running log kept in the project.
import { store } from './store.js';
import { uid } from './util.js';

export const MAX_CHECKPOINTS = 20;
// everything that describes the edit (assets are kept as a union so restoring never loses imported media)
const EDIT_KEYS = ['tracks', 'clips', 'markers', 'settings', 'compounds', 'timelines', 'activeTimeline', 'bins', 'subclips', 'inPoint', 'outPoint', 'master', 'buses', 'multicams', 'nav'];

/** A snapshot of the edit (pure). */
export function snapshotOf(p) {
  const s = {}; for (const k of EDIT_KEYS) if (p[k] !== undefined) s[k] = structuredClone(p[k]);
  s.assets = structuredClone(Object.fromEntries(Object.entries(p.assets || {}).map(([id, a]) => [id, { ...a, videoAnalysis: undefined, audioAnalysis: undefined, transcript: undefined }])));
  return s;
}
/** Put a snapshot back into a project (inside a commit). Media imported after the snapshot stays. */
export function applySnapshot(p, s) {
  for (const k of EDIT_KEYS) { if (s[k] !== undefined) p[k] = structuredClone(s[k]); else delete p[k]; }
  for (const [id, a] of Object.entries(s.assets || {})) if (!p.assets[id]) p.assets[id] = structuredClone(a);
}
/** Keep the newest `max`, dropping automatic ones before manual ones (pure). */
export function prune(list, max = MAX_CHECKPOINTS) {
  const out = [...list].sort((a, b) => b.at - a.at);
  while (out.length > max) { const i = out.map((c) => c.auto).lastIndexOf(true); out.splice(i >= 0 ? i : out.length - 1, 1); }
  return out;
}

const key = (pid) => `checkpoints:${pid}`;
async function S() { return import('./storage.js'); }
export async function listCheckpoints(pid = store.project.id) { try { return (await (await S()).getMeta(key(pid))) || []; } catch { return []; } }
/** Save a checkpoint of the current edit. Returns its entry (without the data). */
export async function saveCheckpoint(label = 'Checkpoint', { auto = false } = {}) {
  const pid = store.project.id, list = await listCheckpoints(pid);
  const cp = { id: uid('cp'), at: Date.now(), label, auto, clips: Object.keys(store.project.clips).length, data: snapshotOf(store.project) };
  await (await S()).setMeta(key(pid), prune([cp, ...list]));
  logAI('history', `💾 Checkpoint saved: ${label}`);
  return { ...cp, data: undefined };
}
export async function restoreCheckpoint(id) {
  const list = await listCheckpoints(), cp = list.find((c) => c.id === id); if (!cp) throw new Error('That checkpoint is gone');
  store.commit(`Restore checkpoint: ${cp.label}`, (p) => applySnapshot(p, cp.data));
  logAI('history', `↺ Restored checkpoint “${cp.label}” (${new Date(cp.at).toLocaleString()})`);
  return cp;
}
/** v2.9: the project as it was at a snapshot (a copy, for comparing; the open project is not changed). */
export function projectAt(p, s) { const q = structuredClone(p); applySnapshot(q, s); return q; }
export const PART_NAMES = { music: 'music and sound', titles: 'titles and captions' };
const inPart = (c, parts) => (parts.includes('music') && c.type === 'audio' && !c.linkId) || (parts.includes('titles') && (c.type === 'text' || c.type === 'caption'));
/** Put back only some parts of a snapshot (pure on p): 'music' (sound not tied to a video) and/or 'titles'. Returns clips taken. */
export function applyParts(p, s, parts) {
  if ((s.activeTimeline || null) !== (p.activeTimeline || null)) throw new Error('That checkpoint was saved on another timeline: open it first');
  for (const c of Object.values(p.clips)) if (inPart(c, parts)) delete p.clips[c.id];
  let n = 0;
  for (const c of Object.values(s.clips || {})) {
    if (!inPart(c, parts)) continue;
    if (!p.tracks.some((t) => t.id === c.trackId)) {
      const tr = (s.tracks || []).find((t) => t.id === c.trackId); if (!tr) continue;
      const last = p.tracks.map((t) => t.kind).lastIndexOf(tr.kind);
      p.tracks.splice(last >= 0 ? last + 1 : tr.kind === 'audio' ? p.tracks.length : 0, 0, structuredClone(tr));
    }
    p.clips[c.id] = structuredClone(c); n++;
    if (c.assetId && !p.assets[c.assetId] && s.assets?.[c.assetId]) p.assets[c.assetId] = structuredClone(s.assets[c.assetId]);
  }
  return n;
}
export async function getCheckpoint(id) { return (await listCheckpoints()).find((c) => c.id === id) || null; }
/** Take only some parts from a checkpoint (one undo step). */
export async function takeFromCheckpoint(id, parts) {
  const cp = await getCheckpoint(id); if (!cp) throw new Error('That checkpoint is gone');
  let n = 0; store.commit(`Take ${parts.map((k) => PART_NAMES[k]).join(' and ')} from “${cp.label}”`, (p) => { n = applyParts(p, cp.data, parts); });
  logAI('history', `↺ Took the ${parts.map((k) => PART_NAMES[k]).join(' and ')} from “${cp.label}”`);
  return n;
}
export async function deleteCheckpoint(id) { const pid = store.project.id; await (await S()).setMeta(key(pid), (await listCheckpoints(pid)).filter((c) => c.id !== id)); }

// ── AI history: a running log kept with the project (survives reloads; not part of undo) ──
export const MAX_HISTORY = 300;
/** Add a line to the project's AI history. who: an agent key or 'you' / 'agent' / 'history'. */
export function logAI(who, text) {
  const p = store.project; const h = (p.aiHistory ||= []);
  h.push({ at: Date.now(), who, text: String(text).slice(0, 400) }); if (h.length > MAX_HISTORY) h.splice(0, h.length - MAX_HISTORY);
  store.ui.dirty = true; // saved with the next autosave
  store.emit('aiHistory');
}
export const aiHistory = () => store.project.aiHistory || [];
