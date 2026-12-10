// @ts-check
// Connected clips (magnetic timeline). The bottom video track is the main storyline. In Magnetic mode a clip
// placed on any other track connects to the main-storyline clip under its start; when that clip moves, ripples
// or is trimmed, its connected clips go with it (they stay on the same source frame). Standard mode keeps the
// links but never moves anything. Runs as a store commit hook, so every edit (drag, ripple delete, split, AI
// command…) is covered by one rule, and undo restores everything as usual.
import { store } from './store.js';

/** @typedef {import('../../types/fluxcut').Project} Project */
/** @typedef {import('../../types/fluxcut').Clip} Clip */

/** @param {Project} p */
export const mainTrack = (p) => p.tracks.filter((t) => t.kind === 'video').slice(-1)[0] || null;
/** @param {Project} p @param {Clip} c */
export const onMain = (p, c) => !!c && c.trackId === mainTrack(p)?.id;
/** Timeline time where source frame 0 of the clip would be: unchanged by head trims, moved by moves. @param {Clip} c */
export const anchorZero = (c) => c.start - (c.in || 0) / Math.max(0.01, Math.abs(c.props?.speed?.v || 1));
const r6 = (/** @type {number} */ v) => Math.round(v * 1e6) / 1e6;

/** Main-storyline clip under time t. @param {Project} p @param {number} t */
export function primaryAt(p, t, main = mainTrack(p)) {
  if (!main) return null;
  for (const c of Object.values(p.clips)) if (c.trackId === main.id && c.start <= t + 1e-6 && t < c.start + c.duration - 1e-6) return c;
  return null;
}
/** @param {Clip} c @param {Clip} prim */
export function connectTo(c, prim) { c.connectedTo = prim.id; c.connOffset = r6(c.start - anchorZero(prim)); }
/** @param {Clip} c */
export function disconnectClip(c) { c.connectedTo = null; delete c.connOffset; }

/** Before an edit: where every clip is. @param {Project} p */
export function snapshot(p) {
  /** @type {Map<string, [number, string, number]>} */ const m = new Map();
  for (const c of Object.values(p.clips)) m.set(c.id, [c.start, c.trackId, anchorZero(c)]);
  return m;
}

/** After an edit: connected clips follow their main-storyline clip (magnetic), anchors stay inside it, newly
 *  placed clips connect (magnetic), links to deleted clips are dropped (the clip stays where it is).
 *  @param {Project} p @param {Map<string, [number, string, number]>} before @param {boolean} magnetic */
export function followConnected(p, before, magnetic) {
  const main = mainTrack(p); if (!main) return;
  for (const c of Object.values(p.clips)) {
    if (c.trackId === main.id) { if (c.connectedTo) disconnectClip(c); continue; }
    const b = before.get(c.id), moved = !b || Math.abs(b[0] - c.start) > 1e-9 || b[1] !== c.trackId;
    if (c.connectedTo) {
      const P = p.clips[c.connectedTo];
      if (!P || P.trackId !== main.id) { disconnectClip(c); continue; }
      if (magnetic && !moved) {
        const pb = before.get(P.id);
        if (pb) { const d = anchorZero(P) - pb[2]; if (Math.abs(d) > 1e-9) c.start = r6(Math.max(0, c.start + d)); }
      }
      if (c.start < P.start - 1e-6 || c.start >= P.start + P.duration - 1e-6) { // split, trimmed away, or dragged off
        const q = primaryAt(p, c.start, main);
        if (q) connectTo(c, q); else if (moved || magnetic) disconnectClip(c); else c.connOffset = r6(c.start - anchorZero(P));
      } else c.connOffset = r6(c.start - anchorZero(P));
    } else if (magnetic && moved) {
      const q = primaryAt(p, c.start, main); if (q) connectTo(c, q);
    }
  }
}

let installed = false;
export function installConnections() {
  if (installed) return; installed = true;
  store.addCommitHook({ before: snapshot, after: (p, b) => followConnected(p, b, !!store.ui.magnetic) });
}
installConnections();

/** Clip menu: connect the selected clips to the main storyline / disconnect them. */
export function connectSelected(on = true) {
  const ids = store.selectedClips.map((c) => c.id); if (!ids.length) return 0;
  let n = 0;
  store.commit(on ? 'Connect clips' : 'Disconnect clips', (p) => {
    for (const id of ids) {
      const c = p.clips[id]; if (!c || onMain(p, c)) continue;
      if (!on) { if (c.connectedTo) { disconnectClip(c); n++; } continue; }
      const q = primaryAt(p, c.start); if (q) { connectTo(c, q); n++; }
    }
  });
  return n;
}
