// @ts-check
// Editing extras: clip colour labels and auditions (alternative takes that share one timeline slot).
// Pure project operations: callers wrap them in store.commit for undo.

export const LABEL_COLORS = { red: '#e03131', orange: '#f76707', yellow: '#f59f00', green: '#2f9e44', teal: '#0c8599', blue: '#1971c2', violet: '#7048e8', pink: '#d6336c', grey: '#5c5f66' };
export const LABEL_NAMES = { red: 'Red', orange: 'Orange', yellow: 'Yellow', green: 'Green', teal: 'Teal', blue: 'Blue', violet: 'Violet', pink: 'Pink', grey: 'Grey' };

export function setLabel(p, ids, label) {
  let n = 0;
  for (const id of ids) { const c = p.clips[id]; if (!c) continue; if (label && LABEL_COLORS[label]) c.label = label; else delete c.label; n++; }
  return n;
}

const TAKE_KEYS = ['assetId', 'in', 'name', 'reverse', 'effects', 'crop', 'masks'];
const takeOf = (c) => Object.fromEntries(TAKE_KEYS.filter((k) => c[k] !== undefined).map((k) => [k, structuredClone(c[k])]));
/** Turn the selected clips (same kind) into one audition: the first (earliest / top) stays in place and plays; the others become its takes. */
export function makeAudition(p, ids) {
  const cs = ids.map((id) => p.clips[id]).filter((c) => c && (c.type === 'video' || c.type === 'image' || c.type === 'audio'));
  if (cs.length < 2) throw new Error('Select two or more video, photo or sound clips to audition');
  const kind = (c) => (c.type === 'audio' ? 'a' : 'v');
  if (new Set(cs.map(kind)).size > 1) throw new Error('Audition clips of the same kind (pictures with pictures, sound with sound)');
  const order = (c) => p.tracks.findIndex((t) => t.id === c.trackId);
  cs.sort((a, b) => a.start - b.start || order(a) - order(b));
  const main = cs[0];
  main.takes = [takeOf(main), ...(main.takes?.slice(1) || []), ...cs.slice(1).flatMap((c) => [takeOf(c), ...(c.takes?.slice(1) || [])])];
  main.take = 0;
  for (const c of cs.slice(1)) delete p.clips[c.id];
  return main;
}
/** Swap in the next (dir 1) or previous take; the slot (start, length, track, transform) stays. */
export function nextTake(p, id, dir = 1) {
  const c = p.clips[id]; if (!c?.takes?.length) return null;
  c.takes[c.take || 0] = takeOf(c); // remember edits made to the current take
  c.take = ((c.take || 0) + dir + c.takes.length) % c.takes.length;
  const t = c.takes[c.take];
  for (const k of TAKE_KEYS) { if (t[k] !== undefined) c[k] = structuredClone(t[k]); else if (k !== 'name') delete c[k]; }
  return c.take;
}
/** Keep only the take that is playing. */
export function finishAudition(p, id) { const c = p.clips[id]; if (!c?.takes) return; delete c.takes; delete c.take; }

/** A copy of the project with every clip effect switched off (for the before / after compare). */
export function withoutEffects(p) {
  const clips = {};
  for (const [id, c] of Object.entries(p.clips)) clips[id] = c.effects?.length ? { ...c, effects: c.effects.filter((f) => f.type === 'cst' && f.data?.auto) } : c; // keep the automatic HDR conversion: "before" means before your grade
  return { ...p, clips };
}
