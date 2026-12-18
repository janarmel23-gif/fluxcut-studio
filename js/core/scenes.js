// Scenes (v2.2, like Canva's pages): each clip of the main storyline (bottom video track) is a scene, together with
// the clips on other tracks that belong to it: connected to it, or starting and ending inside it. Long clips that
// run across several scenes (music, a background) belong to none and stay put. Scenes can be reordered,
// duplicated, deleted and added, each as one undo step; the scenes are laid back to back from the first one's start.
import { store } from './store.js';
import { uid } from './util.js';
import { newClip, trackClips, clipEnd } from './model.js';
import { mainTrack } from './connect.js';

const TOL = 0.05;
/** The scenes of a project, in order: [{ id, main, start, end, duration, members: Clip[] }]. */
export function scenesOf(p) {
  const main = mainTrack(p); if (!main) return [];
  const mains = trackClips(p, main.id);
  const others = Object.values(p.clips).filter((c) => c.trackId !== main.id);
  return mains.map((m) => {
    const s = m.start, e = clipEnd(m);
    const members = others.filter((o) => o.connectedTo === m.id || (o.start >= s - TOL && clipEnd(o) <= e + TOL && o.start < e - TOL));
    return { id: m.id, main: m, start: s, end: e, duration: m.duration, members };
  });
}
/** Every clip id that belongs to a scene. */
const idsOf = (sc) => [sc.main.id, ...sc.members.map((c) => c.id)];

/** Move scene `from` to position `to` (indices in scenesOf order). */
export function moveScene(from, to) {
  const list = scenesOf(store.project); if (from === to || !list[from] || to < 0 || to >= list.length) return false;
  const order = [...list]; const [sc] = order.splice(from, 1); order.splice(to, 0, sc);
  store.commit('Move scene', (p) => {
    let t = Math.min(...list.map((x) => x.start));
    for (const s of order) { const d = t - s.start; for (const id of idsOf(s)) if (p.clips[id]) p.clips[id].start = Math.max(0, p.clips[id].start + d); t += s.duration; }
    // a scene that now opens the film has nothing to transition from
    const first = p.clips[order[0].id]; if (first) first.transitionIn = null;
  });
  return true;
}

/** Copy of scene i placed right after it; later clips move along. Returns the new main clip id. */
export function duplicateScene(i) {
  const sc = scenesOf(store.project)[i]; if (!sc) return null;
  let newId = null;
  store.commit('Duplicate scene', (p) => {
    const d = sc.duration, ids = new Set(idsOf(sc));
    for (const c of Object.values(p.clips)) if (!ids.has(c.id) && c.start >= sc.end - TOL) c.start += d; // ripple everything after it
    const links = {}, groups = {};
    for (const id of ids) {
      const o = p.clips[id]; if (!o) continue;
      const c = structuredClone(o); c.id = uid('clp'); c.start = o.start + d;
      if (o.linkId) c.linkId = links[o.linkId] ||= uid('lnk');
      if (o.groupId) c.groupId = groups[o.groupId] ||= uid('grp');
      p.clips[c.id] = c; if (id === sc.main.id) newId = c.id;
    }
    for (const c of Object.values(p.clips)) if (c.connectedTo === sc.main.id && c.start >= sc.end - TOL) c.connectedTo = newId;
  });
  return newId;
}

/** Delete scene i and close the gap. */
/** Where the picture ends (music and adjustment layers don't count). */
export const pictureEnd = (p) => Object.values(p.clips).reduce((m, c) => (c.type === 'audio' || c.type === 'adjustment' ? m : Math.max(m, clipEnd(c))), 0);
/**
 * After the edit got shorter: music, sound and adjustment layers that ran to the old end of the picture end with it
 * now (audio fades out), so the video doesn't end on black with music playing. Pure on p; returns how many changed.
 */
export function fitTails(p, oldEnd) {
  const ne = pictureEnd(p); if (!(ne > 0) || ne >= oldEnd - 0.05) return 0;
  let n = 0;
  for (const c of Object.values(p.clips)) {
    if ((c.type !== 'audio' && c.type !== 'adjustment') || c.start >= ne - 0.05 || clipEnd(c) <= ne + 0.05 || clipEnd(c) < oldEnd - 0.05) continue;
    c.duration = ne - c.start; n++;
    if (c.audio) c.audio.fadeOut = Math.min(Math.max(c.audio.fadeOut || 0, 1.5), c.duration);
  }
  return n;
}
export function deleteScene(i) {
  const sc = scenesOf(store.project)[i]; if (!sc) return false;
  store.commit('Delete scene', (p) => {
    const oldEnd = pictureEnd(p);
    for (const id of idsOf(sc)) delete p.clips[id];
    for (const c of Object.values(p.clips)) if (c.start >= sc.end - TOL) c.start = Math.max(0, c.start - sc.duration);
    fitTails(p, oldEnd); // v2.8: music that ran to the end ends with the picture
  });
  store.clearSelection();
  return true;
}

/** A blank scene (a coloured background) at the end of the storyline, or after scene `after`. */
export function addScene({ after = null, duration = 5, color = '#1e1e2e' } = {}) {
  const p0 = store.project, main = mainTrack(p0); if (!main) return null;
  const list = scenesOf(p0), at = after != null && list[after] ? list[after].end : list.length ? list[list.length - 1].end : 0;
  let id = null;
  store.commit('Add scene', (p) => {
    for (const c of Object.values(p.clips)) if (c.start >= at - TOL && after != null) c.start += duration;
    const c = newClip('solid', { trackId: main.id, start: at, duration, name: `Scene ${list.length + 1}`, color }); c.solid = { color };
    p.clips[c.id] = c; id = c.id;
  });
  store.select([id]);
  return id;
}
