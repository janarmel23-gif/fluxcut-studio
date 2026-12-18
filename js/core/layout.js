// @ts-check
// Panel layout: which dock each panel sits in (left, right next to the Inspector, or floating), dock sizes,
// the open tab of each dock and whether the source monitor sits beside the program monitor. Pure functions
// here; ui/docking.js applies them. Saved in localStorage; Simple mode always uses the default.

export const PANELS = ['media', 'agent', 'aieditor', 'ai', 'director', 'highlights', 'tutorial', 'review', 'library'];
export const PANEL_LABELS = { media: 'Media', agent: '🧠 AI Agent', aieditor: '🤖 AI Editor', ai: '✨ AI', director: '🎬 Director', highlights: '🎮 Highlights', tutorial: '🎓 Tutorial', review: '💬 Review', library: 'Library' };
export const DOCKS = ['left', 'right', 'float'];
const KEY = 'fc-layout';
const without = (...ids) => PANELS.filter((p) => !ids.includes(p));

/** @typedef {{left: string[], right: string[], float: string[], sizes: {left?: number, right?: number, tl?: number}, active: {left?: string, right?: string}, dual: boolean, ws?: string}} Layout */
/** @returns {Layout} */
export const defaultLayout = () => ({ left: [...PANELS], right: [], float: [], sizes: { left: 300, right: 340, tl: 330 }, active: { left: 'media', right: 'inspector' }, dual: false });

export const PRESETS = {
  editing: { name: 'Editing', left: [...PANELS], right: [], sizes: { left: 300, right: 340, tl: 330 }, active: { left: 'media', right: 'inspector' }, dual: false, ws: 'edit' },
  assembly: { name: 'Assembly (dual monitor)', left: [...PANELS], right: [], sizes: { left: 280, right: 300, tl: 300 }, active: { left: 'media', right: 'inspector' }, dual: true, ws: 'edit' },
  color: { name: 'Color', left: ['library', ...without('library')], right: [], sizes: { left: 260, right: 400, tl: 230 }, active: { left: 'library', right: 'inspector' }, dual: false, ws: 'color' },
  audio: { name: 'Audio', left: [...PANELS], right: [], sizes: { left: 280, right: 330, tl: 430 }, active: { left: 'media', right: 'inspector' }, dual: false, ws: 'audio' },
  effects: { name: 'Effects', left: without('library'), right: ['library'], sizes: { left: 290, right: 400, tl: 300 }, active: { left: 'media', right: 'library' }, dual: false, ws: 'edit' },
  review: { name: 'Review', left: without('review'), right: ['review'], sizes: { left: 280, right: 380, tl: 280 }, active: { left: 'media', right: 'review' }, dual: false, ws: 'edit' },
};

/** Clean a saved layout: unknown panels dropped, missing ones back in the left dock, no duplicates, sane sizes.
 *  @param {any} saved @returns {Layout} */
export function normalizeLayout(saved) {
  const d = defaultLayout(); if (!saved || typeof saved !== 'object') return d;
  const seen = new Set(), out = { ...d, sizes: { ...d.sizes }, active: { ...d.active } };
  for (const dock of DOCKS) out[dock] = (Array.isArray(saved[dock]) ? saved[dock] : []).filter((id) => PANELS.includes(id) && !seen.has(id) && seen.add(id));
  for (const id of PANELS) if (!seen.has(id)) out.left.push(id);
  const sz = saved.sizes || {}, num = (v, lo, hi, def) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : def);
  out.sizes = { left: num(sz.left, 200, 560, d.sizes.left), right: num(sz.right, 260, 620, d.sizes.right), tl: num(sz.tl, 160, 1200, d.sizes.tl) };
  out.active = { left: out.left.includes(saved.active?.left) ? saved.active.left : out.left[0], right: saved.active?.right === 'inspector' || out.right.includes(saved.active?.right) ? saved.active.right : 'inspector' };
  out.dual = !!saved.dual;
  return out;
}
/** Move a panel to a dock (at index, or the end); it becomes that dock's open tab. @param {Layout} L @returns {Layout} */
export function movePanel(L, id, dock, index = -1) {
  if (!PANELS.includes(id) || !DOCKS.includes(dock)) return L;
  const n = normalizeLayout(L);
  for (const d of DOCKS) n[d] = n[d].filter((x) => x !== id);
  const arr = n[dock]; arr.splice(index < 0 || index > arr.length ? arr.length : index, 0, id);
  if (dock !== 'float') n.active[dock] = id;
  if (dock !== 'left' && n.active.left === id) n.active.left = n.left[0];
  if (dock !== 'right' && n.active.right === id) n.active.right = 'inspector';
  return n;
}
export const dockOf = (L, id) => DOCKS.find((d) => L[d].includes(id)) || 'left';
/** @param {string} key */
export const presetLayout = (key) => normalizeLayout(structuredClone(PRESETS[key] || PRESETS.editing));
export function loadLayout() { try { return normalizeLayout(JSON.parse(localStorage.getItem(KEY) || 'null')); } catch { return defaultLayout(); } }
/** @param {Layout} L */
export function saveLayout(L) { try { localStorage.setItem(KEY, JSON.stringify(L)); } catch {} }
