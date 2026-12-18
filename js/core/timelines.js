// @ts-check
// Several timelines per project. The open timeline lives in p.tracks / p.clips / p.markers (and its size in
// p.settings), so every tool, the renderer and export work on it unchanged. The others are kept like compound
// clips, in p.compounds[id] with timeline: true, which makes nesting a timeline into another free: it is a
// compound clip pointing at that entry. p.timelines lists them in order; p.activeTimeline is the open one.
// Old projects have no list and read as one timeline called "Main".
import { store } from './store.js';
import { uid } from './util.js';
import { newTrack, newClip, clipEnd, trackClips } from './model.js';
import { closeCompound, rootProject } from './compound.js';

/** @typedef {import('../../types/fluxcut').Project} Project */
const MAIN = 'tl_main';
const S = () => store.project;
/** @param {Record<string, any>|null|undefined} clips */
const contentDuration = (clips) => Object.values(clips || {}).reduce((d, c) => Math.max(d, clipEnd(c)), 0);
/** Frame sizes for a new timeline. */
export const ASPECTS = { '16:9': [1920, 1080], '9:16': [1080, 1920], '1:1': [1080, 1080], '4:5': [1080, 1350], '4:3': [1440, 1080], '21:9': [2560, 1080] };
/** @type {Record<string, number>} */ const lastTime = {};

/** @param {Project} [p] @returns {{id:string, name:string}[]} */
export const timelines = (p = S()) => (p.timelines?.length ? p.timelines : [{ id: MAIN, name: 'Main' }]);
/** @param {Project} [p] */
export const activeTimeline = (p = S()) => p.activeTimeline || timelines(p)[0].id;
/** @param {string} id @param {Project} [p] */
export const timelineName = (id, p = S()) => timelines(p).find((t) => t.id === id)?.name || 'Timeline';

/** Inside a commit: give an old project its list and an entry for the open timeline. @param {Project} p */
function ensure(p) {
  if (!p.timelines?.length) { p.timelines = [{ id: MAIN, name: 'Main' }]; p.activeTimeline = MAIN; }
  p.activeTimeline ||= p.timelines[0].id;
  p.compounds ||= {};
  const a = p.activeTimeline;
  p.compounds[a] ||= { id: a, name: timelineName(a, p), timeline: true, tracks: null, clips: null, duration: 0 };
}
/** Open timeline → its entry. @param {Project} p */
function stash(p) {
  const cc = p.compounds[p.activeTimeline];
  Object.assign(cc, { tracks: p.tracks, clips: p.clips, markers: p.markers, inPoint: p.inPoint ?? null, outPoint: p.outPoint ?? null,
    width: p.settings.width, height: p.settings.height, aspect: p.settings.aspect, duration: Math.max(0.04, contentDuration(p.clips)) });
}
/** Entry → open timeline. @param {Project} p @param {string} id */
function unstash(p, id) {
  const cc = p.compounds[id];
  p.tracks = cc.tracks; p.clips = cc.clips; p.markers = cc.markers || []; p.inPoint = cc.inPoint ?? null; p.outPoint = cc.outPoint ?? null;
  if (cc.width && cc.height) { p.settings.width = cc.width; p.settings.height = cc.height; if (cc.aspect) p.settings.aspect = cc.aspect; }
  cc.tracks = null; cc.clips = null; cc.markers = null;
  p.activeTimeline = id;
}
const freshTracks = () => [newTrack('text', 'T1'), newTrack('video', 'V2'), newTrack('video', 'V1'), newTrack('audio', 'A1'), newTrack('audio', 'A2')];

export function openTimeline(id) {
  const p0 = S(); if (id === activeTimeline(p0) || !p0.compounds?.[id]?.timeline) return false;
  if (p0.nav?.length) closeCompound(p0.nav.length);
  lastTime[activeTimeline()] = store.ui.time;
  store.commit(`Open timeline “${timelineName(id)}”`, (p) => { ensure(p); stash(p); unstash(p, id); });
  store.clearSelection(); store.setTime(lastTime[id] || 0);
  store.emit('timelines');
  return true;
}

/** @param {{name?:string, aspect?:string}} [o] */
export function newTimeline({ name, aspect } = {}) {
  const p0 = S(); if (p0.nav?.length) closeCompound(p0.nav.length);
  lastTime[activeTimeline()] = store.ui.time;
  const id = uid('tl');
  store.commit('New timeline', (p) => {
    ensure(p); stash(p);
    const [w, hh] = ASPECTS[aspect] || [p.settings.width, p.settings.height];
    const nm = name || `Timeline ${p.timelines.length + 1}`;
    p.compounds[id] = { id, name: nm, timeline: true, tracks: freshTracks(), clips: {}, markers: [], inPoint: null, outPoint: null, width: w, height: hh, aspect: ASPECTS[aspect] ? aspect : p.settings.aspect, duration: 0 };
    p.timelines.push({ id, name: nm });
    unstash(p, id);
  });
  store.clearSelection(); store.setTime(0); store.emit('timelines');
  return id;
}

/** Copy of a timeline (new clip and track ids, links kept within the copy). @param {string} id */
export function duplicateTimeline(id) {
  const p0 = S(); const src = id === activeTimeline(p0) ? rootProject(p0) : { ...p0, ...p0.compounds[id], settings: { ...p0.settings, width: p0.compounds[id].width || p0.settings.width, height: p0.compounds[id].height || p0.settings.height, aspect: p0.compounds[id].aspect || p0.settings.aspect } };
  if (!src.tracks) return null;
  const nid = uid('tl'); const nm = `${timelineName(id)} copy`;
  store.commit('Duplicate timeline', (p) => {
    ensure(p);
    const tmap = {}, cmap = {}, lmap = {};
    const tracks = structuredClone(src.tracks).map((t) => { const n = uid('trk'); tmap[t.id] = n; return { ...t, id: n }; });
    const clips = {};
    for (const c0 of Object.values(src.clips)) { const c = structuredClone(c0); cmap[c.id] = c.id = uid('clp'); c.trackId = tmap[c.trackId] || c.trackId; if (c.linkId) c.linkId = lmap[c.linkId] ||= uid('lnk'); clips[c.id] = c; }
    for (const c of Object.values(clips)) if (c.connectedTo) c.connectedTo = cmap[c.connectedTo] || null;
    p.compounds[nid] = { id: nid, name: nm, timeline: true, tracks, clips, markers: structuredClone(src.markers || []), inPoint: src.inPoint ?? null, outPoint: src.outPoint ?? null,
      width: src.settings.width, height: src.settings.height, aspect: src.settings.aspect, duration: Math.max(0.04, contentDuration(clips)) };
    p.timelines.splice(p.timelines.findIndex((t) => t.id === id) + 1, 0, { id: nid, name: nm });
  });
  store.emit('timelines');
  return nid;
}

export function renameTimeline(id, name) {
  if (!name) return;
  store.commit('Rename timeline', (p) => { ensure(p); const t = p.timelines.find((x) => x.id === id); if (t) t.name = name; if (p.compounds[id]) p.compounds[id].name = name; });
  store.emit('timelines');
}

/** Where a timeline is nested (names of the timelines that use it). @param {string} id */
export function usedIn(id, p = S()) {
  const r = rootProject(p), out = [];
  for (const t of timelines(p)) {
    const clips = t.id === activeTimeline(p) ? r.clips : r.compounds?.[t.id]?.clips;
    if (Object.values(clips || {}).some((c) => c.type === 'compound' && c.compoundId === id)) out.push(t.name);
  }
  return out;
}
export function deleteTimeline(id) {
  const p0 = S();
  if (timelines(p0).length < 2) throw new Error('A project needs at least one timeline');
  if (id === activeTimeline(p0)) throw new Error('Open another timeline first');
  const used = usedIn(id); if (used.length) throw new Error(`It is nested in ${used.join(', ')}: remove it there first`);
  store.commit('Delete timeline', (p) => { ensure(p); p.timelines = p.timelines.filter((t) => t.id !== id); delete p.compounds[id]; });
  store.emit('timelines');
}

/** Does timeline `id` contain (at any depth) a nested clip of timeline `target`? */
function contains(p, id, target, depth = 0) {
  if (id === target) return true; if (depth > 8) return false;
  const clips = p.compounds?.[id]?.clips; if (!clips) return false;
  return Object.values(clips).some((c) => c.type === 'compound' && c.compoundId && contains(p, c.compoundId, target, depth + 1));
}
/** Put timeline `id` into the open timeline at the playhead, as one clip (double-click to edit it). */
export function nestTimeline(id, at = store.ui.time) {
  const p0 = S(); const r = rootProject(p0); const act = activeTimeline(p0);
  if (id === act || p0.nav?.length) throw new Error('Open the timeline you want to put it in first');
  if (contains(r, id, act)) throw new Error('That would put this timeline inside itself');
  const comp = p0.compounds?.[id]; if (!comp?.tracks) throw new Error('Timeline not found');
  const dur = Math.max(0.04, contentDuration(comp.clips)); let cid = null;
  store.commit(`Nest “${comp.name}”`, (p) => {
    ensure(p);
    const vids = p.tracks.filter((t) => t.kind === 'video' && !t.locked);
    let tr = [...vids].reverse().find((t) => !trackClips(p, t.id).some((o) => o.start < at + dur && clipEnd(o) > at));
    if (!tr) { tr = newTrack('video', `V${vids.length + 1}`); p.tracks.splice(p.tracks.findIndex((t) => t.kind === 'video'), 0, tr); }
    const c = newClip('compound', { trackId: tr.id, start: at, duration: dur, name: comp.name });
    c.compoundId = id; c.fit = 'fill'; p.clips[c.id] = c; cid = c.id;
    p.compounds[id].duration = dur;
  });
  store.select([cid]);
  return cid;
}

/** A project view of any timeline (for export): its tracks, clips, markers and frame size. @param {Project} p @param {string} id */
export function timelineProject(p, id) {
  const r = rootProject(p);
  if (!id || id === activeTimeline(p)) return r;
  const cc = r.compounds?.[id]; if (!cc?.tracks) return r;
  return { ...r, tracks: cc.tracks, clips: cc.clips, markers: cc.markers || [], inPoint: cc.inPoint ?? null, outPoint: cc.outPoint ?? null,
    settings: { ...r.settings, width: cc.width || r.settings.width, height: cc.height || r.settings.height, aspect: cc.aspect || r.settings.aspect } };
}
