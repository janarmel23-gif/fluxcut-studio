// @ts-check
// Editing operations. Every op is an undoable store.commit that only rewrites instructions.
import { store } from './store.js';
import { uid, clamp } from './util.js';
import { newClip, newTrack, newEffect, trackClips, clipEnd, nextFreeTrack, getTrack, maxDuration, isVisual, srcTime, projectDuration, prevAdjacent } from './model.js';
import { shiftKeys, P, addKey, val } from './keyframes.js';
import { TEXT_PRESETS } from './defs.js';
import { mainTrack, onMain } from './connect.js';

const S = () => store.project;
const fps = () => S().settings.fps;
const snapT = (t) => Math.round(t * fps()) / fps();

/** Create a clip for an asset at (trackId,start). Returns created clip id(s). */
export function addAssetClip(assetId, trackId, start, opts = {}) {
  const a = S().assets[assetId]; if (!a) return [];
  const ids = [];
  store.commit(`Add ${a.name}`, (p) => ids.push(..._addAssetClip(p, a, trackId, start, opts)));
  store.select(ids.slice(0, 1));
  return ids;
}
export function _addAssetClip(p, a, trackId, start, opts = {}) {
  const dur = opts.duration || (a.kind === 'image' ? photoDuration(p) : a.duration);
  const kind = a.kind === 'audio' ? 'audio' : 'video';
  let tr = trackId ? getTrack(p, trackId) : null;
  if (!tr || (kind === 'audio') !== (tr.kind === 'audio') || tr.locked) tr = nextFreeTrack(p, kind, start, dur) || addTrackTo(p, kind);
  const c = newClip(a.kind, { assetId: a.id, trackId: tr.id, start: snapT(start), duration: dur, in: opts.in || 0, name: a.name });
  if (a.kind === 'image') c.fit = 'fit';
  if (a.colorFix) { const fx = newEffect('cst'); fx.data.source = a.colorFix; fx.data.auto = a.color?.label || a.colorFix; c.effects.unshift(fx); } // HDR / log → normal video first
  p.clips[c.id] = c;
  resolveOverlap(p, c);
  if (store.ui.magnetic && onMain(p, c)) compact(p, tr.id);
  return [c.id];
}

export function addTrackTo(p, kind, atTop = false) {
  const name = kind === 'audio' ? `A${p.tracks.filter((t) => t.kind === 'audio').length + 1}` : kind === 'text' ? `T${p.tracks.filter((t) => t.kind === 'text').length + 1}` : kind === 'adjustment' ? `FX${p.tracks.filter((t) => t.kind === 'adjustment').length + 1}` : `V${p.tracks.filter((t) => t.kind === 'video').length + 1}`;
  const t = newTrack(kind, name);
  if (kind === 'audio') p.tracks.push(t);
  else p.tracks.splice(0, 0, t);
  return t;
}
export function addTrack(kind) { store.commit(`Add ${kind} track`, (p) => addTrackTo(p, kind)); }
export function deleteTrack(id) {
  store.commit('Delete track', (p) => {
    for (const c of Object.values(p.clips)) if (c.trackId === id) delete p.clips[c.id];
    p.tracks = p.tracks.filter((t) => t.id !== id);
  });
}
export function moveTrack(id, dir) {
  store.commit('Reorder track', (p) => {
    const i = p.tracks.findIndex((t) => t.id === id), j = i + dir;
    if (j < 0 || j >= p.tracks.length || (p.tracks[j].kind === 'audio') !== (p.tracks[i].kind === 'audio')) return;
    [p.tracks[i], p.tracks[j]] = [p.tracks[j], p.tracks[i]];
  });
}

/** Overwrite-mode: trim/split clips under `c` on the same track. */
// Titles, captions, shapes and stickers are overlays: they never cut a photo or video on the same track —
// whichever one is the overlay moves up to a free track, so the text sits on top of the picture.
const OVERLAY = new Set(['text', 'caption', 'shape']);
const isOverlay = (c) => OVERLAY.has(c.type);
const overlaps = (a, b) => clipEnd(a) > b.start + 1e-6 && a.start < clipEnd(b) - 1e-6;
/** Move an overlay clip to the nearest free track above its own (a new text track if none is free). */
export function liftAbove(p, c) {
  const idx = p.tracks.findIndex((t) => t.id === c.trackId);
  for (let i = idx - 1; i >= 0; i--) {
    const t = p.tracks[i]; if (t.kind === 'audio' || t.kind === 'adjustment' || t.locked) continue;
    if (!trackClips(p, t.id).some((o) => o.id !== c.id && overlaps(o, c))) { c.trackId = t.id; return t; }
  }
  const t = newTrack('text', `T${p.tracks.filter((x) => x.kind === 'text').length + 1}`);
  p.tracks.splice(Math.max(0, idx), 0, t); c.trackId = t.id;
  return t;
}
/** A track for a new overlay (title / sticker) from `start`, `dur` long: the nearest free one ABOVE every
 *  photo or video playing then, so it always shows on top; a new track just above them if none is free. */
export function overlayTrack(p, start, dur, kind = 'text') {
  const probe = { start, duration: dur };
  let top = p.tracks.length; // index of the highest track with a picture under the overlay
  p.tracks.forEach((t, i) => { if (t.kind !== 'audio' && trackClips(p, t.id).some((o) => !isOverlay(o) && o.type !== 'adjustment' && overlaps(o, probe))) top = Math.min(top, i); });
  for (let i = Math.min(top, p.tracks.length) - 1; i >= 0; i--) {
    const t = p.tracks[i]; if (t.locked || !(t.kind === kind || t.kind === 'text' || t.kind === 'video')) continue;
    if (!trackClips(p, t.id).some((o) => overlaps(o, probe))) return t;
  }
  const t = newTrack('text', `T${p.tracks.filter((x) => x.kind === 'text').length + 1}`);
  p.tracks.splice(top >= p.tracks.length ? 0 : top, 0, t); // nothing under it: titles go to the top
  return t;
}
export function resolveOverlap(p, c) {
  const hits = trackClips(p, c.trackId).filter((o) => o.id !== c.id && overlaps(o, c));
  if (isOverlay(c) && hits.some((o) => !isOverlay(o))) { liftAbove(p, c); return resolveOverlap(p, c); }
  for (const o of hits) if (!isOverlay(c) && isOverlay(o)) liftAbove(p, o);
  for (const o of trackClips(p, c.trackId)) {
    if (o.id === c.id) continue;
    const s = c.start, e = clipEnd(c), os = o.start, oe = clipEnd(o);
    if (oe <= s + 1e-6 || os >= e - 1e-6) continue;
    if (os >= s && oe <= e) delete p.clips[o.id];
    else if (os < s && oe > e) { const right = splitClipAt(p, o, e); if (right) right.start = e; o.duration = s - os; }
    else if (os < s) o.duration = s - os;
    else { trimHeadOn(p, o, e - os); }
  }
}

export function splitClipAt(p, c, t) {
  if (t <= c.start + 1e-3 || t >= clipEnd(c) - 1e-3) return null;
  const r = structuredClone(c); r.id = uid('clp');
  const d = t - c.start;
  trimHeadOn(p, r, d);
  c.duration = d;
  r.transitionIn = null;
  c.audio = { ...c.audio, fadeOut: Math.min(c.audio.fadeOut, c.duration) }; r.audio.fadeIn = 0;
  // drop keys beyond split on left part? keep — they're harmless beyond duration
  p.clips[r.id] = r;
  return r;
}
function trimHeadOn(p, c, d) {
  const a = p.assets[c.assetId];
  if (a && a.kind !== 'image') c.in = srcTime(c, d);
  c.start += d; c.duration -= d;
  for (const k of Object.keys(c.props)) shiftKeys(c.props[k], -d);
  for (const fx of c.effects) for (const pr of Object.values(fx.params)) shiftKeys(pr, -d);
  if (c.caption) c.caption.words = c.caption.words.map((w) => ({ ...w, start: w.start - d, end: w.end - d })).filter((w) => w.end > 0);
}

/** Split selected clips (or all unlocked clips under t when none selected / allTracks). */
export function splitAt(t = store.ui.time, allTracks = false) {
  const p = S();
  let targets = Object.values(p.clips).filter((c) => c.start < t && clipEnd(c) > t && !getTrack(p, c.trackId)?.locked);
  if (!allTracks && store.ui.selection.size) {
    const sel = targets.filter((c) => store.ui.selection.has(c.id));
    if (sel.length) targets = sel;
  }
  if (!targets.length) return;
  const newIds = [];
  store.commit('Split', (pp) => {
    const linkMap = {};
    for (const c of targets) {
      const cc = pp.clips[c.id]; const r = splitClipAt(pp, cc, snapT(t));
      if (r) { newIds.push(r.id); if (cc.linkId) { linkMap[cc.linkId] ||= uid('lnk'); r.linkId = linkMap[cc.linkId]; } if (cc.groupId) r.groupId = null; }
    }
  });
}

export function deleteSelected(ripple = false) {
  const ids = [...store.ui.selection]; if (!ids.length) return;
  store.commit(ripple ? 'Ripple delete' : 'Delete', (p) => {
    const byTrack = {};
    for (const id of ids) { const c = p.clips[id]; if (!c || getTrack(p, c.trackId)?.locked) continue; (byTrack[c.trackId] ||= []).push([c.start, c.duration]); delete p.clips[id]; }
    if (ripple) for (const [tid, gaps] of Object.entries(byTrack)) {
      gaps.sort((a, b) => b[0] - a[0]);
      for (const [s, d] of gaps) for (const c of trackClips(p, tid)) if (c.start >= s - 1e-6) c.start = Math.max(0, c.start - d);
    }
    const main = mainTrack(p); if (store.ui.magnetic && main) compact(p, main.id); // connected clips follow
  });
  store.clearSelection();
}

/** Close a gap at time t on a track (ripple delete gap). */
export function rippleDeleteGap(trackId, t) {
  const p = S(); const cs = trackClips(p, trackId);
  const prev = [...cs].reverse().find((c) => clipEnd(c) <= t), next = cs.find((c) => c.start >= t);
  if (!next) return;
  const gap = next.start - (prev ? clipEnd(prev) : 0);
  if (gap <= 0) return;
  store.commit('Ripple delete gap', (pp) => { for (const c of trackClips(pp, trackId)) if (c.start >= next.start - 1e-6) c.start -= gap; });
}

export function compact(p, trackId) {
  let t = 0; for (const c of trackClips(p, trackId)) { c.start = t; t = clipEnd(c); }
}

export function detachAudio(ids = [...store.ui.selection]) {
  const p = S();
  const vids = ids.map((id) => p.clips[id]).filter((c) => c && c.type === 'video' && !c.audio.detached && p.assets[c.assetId]?.hasAudio);
  if (!vids.length) return 0;
  store.commit('Detach audio', (pp) => {
    for (const v0 of vids) {
      const v = pp.clips[v0.id];
      const tr = nextFreeTrack(pp, 'audio', v.start, v.duration) || addTrackTo(pp, 'audio');
      const a = newClip('audio', { assetId: v.assetId, trackId: tr.id, start: v.start, duration: v.duration, in: v.in, name: `${v.name} (audio)` });
      a.props.speed = structuredClone(v.props.speed); a.props.volume = structuredClone(v.props.volume); a.props.pan = structuredClone(v.props.pan);
      a.audio = { ...structuredClone(v.audio), detached: false }; a.reverse = v.reverse; a.transitionIn = v.transitionIn ? { ...v.transitionIn } : null;
      v.audio.detached = true;
      const link = v.linkId || uid('lnk'); v.linkId = link; a.linkId = link;
      pp.clips[a.id] = a;
    }
  });
  return vids.length;
}

export function toggleLink() {
  const sel = store.selectedClips; if (!sel.length) return;
  const anyLinked = sel.some((c) => c.linkId);
  store.commit(anyLinked ? 'Unlink' : 'Link', (p) => {
    const id = uid('lnk'); for (const c of sel) p.clips[c.id].linkId = anyLinked ? null : id;
  });
}
export function group() { const sel = store.selectedClips; if (sel.length < 2) return; store.commit('Group', (p) => { const g = uid('grp'); for (const c of sel) p.clips[c.id].groupId = g; }); }
export function ungroup() { const sel = store.selectedClips; store.commit('Ungroup', (p) => { for (const c of sel) p.clips[c.id].groupId = null; }); }

// ── clipboard ──
let clipboard = null;
export function copy() { const sel = store.selectedClips; if (!sel.length) return; const t0 = Math.min(...sel.map((c) => c.start)); clipboard = { clips: structuredClone(sel), t0 }; }
export function cut() { copy(); deleteSelected(false); }
export function paste(at = store.ui.time) {
  if (!clipboard) return;
  const ids = [];
  store.commit('Paste', (p) => {
    const linkMap = {}, grpMap = {};
    for (const c0 of clipboard.clips) {
      const c = structuredClone(c0); c.id = uid('clp'); c.start = snapT(at + (c0.start - clipboard.t0));
      if (c.linkId) c.linkId = linkMap[c.linkId] ||= uid('lnk');
      if (c.groupId) c.groupId = grpMap[c.groupId] ||= uid('grp');
      if (!getTrack(p, c.trackId)) c.trackId = (nextFreeTrack(p, c.type === 'audio' ? 'audio' : 'visual', c.start, c.duration) || addTrackTo(p, c.type === 'audio' ? 'audio' : 'video')).id;
      p.clips[c.id] = c; resolveOverlap(p, c); ids.push(c.id);
    }
  });
  store.select(ids);
}
export function pasteAttributes() {
  if (!clipboard?.clips.length) return;
  const src = clipboard.clips[0];
  store.commit('Paste attributes', (p) => {
    for (const c of store.selectedClips) {
      const t = p.clips[c.id];
      for (const k of ['x', 'y', 'scaleX', 'scaleY', 'rotation', 'anchorX', 'anchorY', 'opacity']) t.props[k] = structuredClone(src.props[k]);
      if (isVisual(t)) { t.effects = structuredClone(src.effects).map((f) => ({ ...f, id: uid('fx') })); t.blend = src.blend; t.crop = { ...src.crop }; }
      if (t.type === 'audio' || t.type === 'video') { t.props.volume = structuredClone(src.props.volume); t.audio = { ...t.audio, fadeIn: src.audio.fadeIn, fadeOut: src.audio.fadeOut, denoise: src.audio.denoise }; }
      if (t.text && src.text) t.text = { ...structuredClone(src.text), content: t.text.content };
    }
  });
}
export function duplicate() { copy(); const sel = store.selectedClips; if (!sel.length) return; paste(Math.max(...sel.map(clipEnd))); }

// ── generated clips ──
export function addTextClip(presetKey = 'title', at = store.ui.time) {
  const pr = TEXT_PRESETS[presetKey] || TEXT_PRESETS.title;
  let id;
  store.commit(`Add ${pr.name}`, (p) => {
    const tr = overlayTrack(p, snapT(at), 4, 'text');
    const c = newClip('text', { trackId: tr.id, start: snapT(at), duration: 4, name: pr.name, text: structuredClone(pr.text) });
    c.props.x.v = pr.x || 0; c.props.y.v = pr.y || 0;
    p.clips[c.id] = c; id = c.id;
  });
  store.select([id]);
  store.emit('focusText', id); // the inspector puts the cursor in the new clip's text box
  return id;
}
export function addGenerated(type, opts = {}, at = store.ui.time) {
  let id;
  store.commit(`Add ${type}`, (p) => {
    const kind = type === 'adjustment' ? 'adjustment' : 'video';
    let tr = OVERLAY.has(type) ? overlayTrack(p, snapT(at), opts.duration || 5, 'video') : p.tracks.find((t) => t.kind === kind && !t.locked && !trackClips(p, t.id).some((c) => c.start < at + 5 && clipEnd(c) > at));
    if (!tr) tr = addTrackTo(p, kind, true);
    const c = newClip(type, { trackId: tr.id, start: snapT(at), duration: opts.duration || 5, name: opts.name || type, ...opts });
    if (type === 'adjustment' && !opts.fx) c.effects.push(newEffect('color'));
    for (const f of opts.fx || []) { const e = newEffect(f.type); Object.assign(e.data, f.data || {}); for (const [k, v] of Object.entries(f.params || {})) if (e.params[k]) e.params[k].v = v; c.effects.push(e); }
    if (opts.pos) { c.props.x.v = opts.pos[0]; c.props.y.v = opts.pos[1]; }
    p.clips[c.id] = c; id = c.id;
  });
  store.select([id]);
  return id;
}

export function addEffect(type, ids = [...store.ui.selection]) {
  const clips = ids.map((i) => S().clips[i]).filter((c) => c && isVisual(c)); if (!clips.length) return;
  store.commit(`Add effect`, (p) => { for (const c of clips) p.clips[c.id].effects.push(newEffect(type)); });
}
/** Set (or remove with style = null) a clip's In / Out / Combo animation on the selected clips. */
export function setAnim(kind, style, ids = [...store.ui.selection], params = null) {
  const clips = ids.map((i) => S().clips[i]).filter((c) => c && isVisual(c)); if (!clips.length) return;
  store.commit(style ? `Animation: ${style}` : 'Remove animation', (p) => {
    for (const c of clips) {
      const cl = p.clips[c.id]; let fx = cl.effects.find((f) => f.type === kind);
      if (!style) { cl.effects = cl.effects.filter((f) => f.type !== kind); continue; }
      if (!fx) { fx = newEffect(kind); cl.effects.push(fx); }
      fx.data.style = style; fx.enabled = true;
      if (params) for (const [k, v] of Object.entries(params)) if (fx.params[k]) fx.params[k].v = v;
    }
  });
}
/** Apply a Filters-library look: to the selected picture clips, or (nothing selected) as a filter
 *  layer over everything from the playhead to the end, like dragging a filter onto CapCut's timeline. */
export const projectEnd = () => projectDuration(S());
export function applyFilter(look, ids = [...store.ui.selection]) {
  const clips = ids.map((i) => S().clips[i]).filter((c) => c && isVisual(c));
  if (!clips.length) {
    const at = store.ui.time, end = Math.max(at + 5, projectDuration(S()));
    return { layer: addGenerated('adjustment', { name: 'Filter', duration: end - at, fx: [{ type: 'filter', data: { look } }] }, at) };
  }
  store.commit('Filter', (p) => { for (const c of clips) { const cl = p.clips[c.id]; let fx = cl.effects.find((f) => f.type === 'filter'); if (!fx) { fx = newEffect('filter'); cl.effects.push(fx); } fx.data.look = look; fx.enabled = true; } });
  return { clips: clips.length };
}
export function setTransition(type, duration = 0.6, ids = [...store.ui.selection]) {
  const clips = ids.map((i) => S().clips[i]).filter(Boolean); if (!clips.length) return;
  store.commit(type ? 'Add transition' : 'Remove transition', (p) => {
    for (const c of clips) p.clips[c.id].transitionIn = type ? { type, duration: Math.min(duration, c.duration) } : null;
  });
}

export function addMarker(time = store.ui.time, type = 'marker', label = '') {
  store.commit('Add marker', (p) => p.markers.push({ id: uid('mk'), time: snapT(time), type, label, color: type === 'beat' ? '#22d3ee' : '#f59e0b' }));
}
export function clearBeatMarkers() { store.commit('Clear beat markers', (p) => (p.markers = p.markers.filter((m) => m.type !== 'beat'))); }

export function setInOut(which, t = store.ui.time) { store.commit(`Set ${which} point`, (p) => { if (which === 'in') p.inPoint = t; else p.outPoint = t; }); }

/** Ken Burns: write scale/position keyframes (fully editable afterwards). */
export function kenBurns(ids = [...store.ui.selection], strength = 1) {
  const clips = ids.map((i) => S().clips[i]).filter((c) => c && (c.type === 'image' || c.type === 'video')); if (!clips.length) return;
  store.commit('Ken Burns', (p) => {
    clips.forEach((c0, i) => {
      const c = p.clips[c0.id]; const zoomIn = i % 2 === 0;
      const s0 = zoomIn ? 100 : 100 + 18 * strength, s1 = zoomIn ? 100 + 18 * strength : 100;
      const dx = (i % 3 - 1) * 60 * strength, dy = ((i + 1) % 3 - 1) * 30 * strength;
      c.fit = 'fill';
      c.props.scaleX = P(s0); addKey(c.props.scaleX, 0, s0, 'easeInOut'); addKey(c.props.scaleX, c.duration, s1);
      c.props.x = P(0); addKey(c.props.x, 0, -dx / 2, 'easeInOut'); addKey(c.props.x, c.duration, dx / 2);
      c.props.y = P(0); addKey(c.props.y, 0, -dy / 2, 'easeInOut'); addKey(c.props.y, c.duration, dy / 2);
    });
  });
}

export function setClipSpeed(c, speed) {
  store.commit('Change speed', (p) => {
    const cl = p.clips[c.id]; const old = val(cl.props.speed, 0);
    const a = p.assets[cl.assetId];
    cl.props.speed = P(speed);
    const nd = cl.duration * old / speed;
    cl.duration = Math.min(nd, maxDuration(cl, a));
  });
}

export function nudge(dx) {
  const sel = store.selectedClips; if (!sel.length) return;
  store.commit('Nudge', (p) => { for (const c of sel) p.clips[c.id].start = Math.max(0, p.clips[c.id].start + dx); });
}

export function selectAll() { store.select(Object.keys(S().clips)); }
export function totalDuration() { return projectDuration(S()); }
export { clamp };

// ── Durations for photos (and titles / shapes): type a length instead of trimming by hand ──
/** Default length for new photos, in seconds (project setting). */
export const photoDuration = (p = S()) => p.settings.photoDuration || 5;
/** "5", "5s", "1:30", "2m", "1m 30s", "0:01:30" → seconds (NaN if unreadable). */
export function parseDuration(txt) {
  const t = String(txt ?? '').trim().toLowerCase().replace(',', '.');
  if (!t) return NaN;
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t);
  if (/^\d+(:\d{1,2}(\.\d+)?){1,2}$/.test(t)) return t.split(':').reduce((acc, x) => acc * 60 + Number(x), 0);
  const m = t.match(/^(?:(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hours?))?\s*(?:(\d+(?:\.\d+)?)\s*(?:m|min|mins|minutes?))?\s*(?:(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?))?$/);
  if (!m || (!m[1] && !m[2] && !m[3])) return NaN;
  return (Number(m[1]) || 0) * 3600 + (Number(m[2]) || 0) * 60 + (Number(m[3]) || 0);
}
/** 90 → "1:30", 5 → "5s", 2.5 → "2.5s" */
export function fmtDuration(sec) {
  const r = Math.round(sec * 100) / 100;
  if (r < 60) return `${r}s`;
  const m = Math.floor(r / 60), s2 = Math.round((r - m * 60) * 100) / 100;
  return `${m}:${String(s2).padStart(s2 < 10 ? 2 : 1, '0')}`;
}
const STILL = new Set(['image', 'text', 'shape', 'solid']);
export const isStill = (c) => !!c && STILL.has(c.type);
/** Change one clip's length in-place: keyframes (Ken Burns, fades) stretch with it. */
function resizeClip(c, d) {
  const k = d / c.duration;
  for (const [key, pr] of Object.entries(c.props)) if (key !== 'speed' && pr?.k?.length) for (const kf of pr.k) kf.t *= k;
  for (const fx of c.effects || []) for (const pr of Object.values(fx.params || {})) if (pr?.k?.length) for (const kf of pr.k) kf.t *= k;
  if (c.transitionIn) c.transitionIn.duration = Math.min(c.transitionIn.duration, d / 2);
  c.duration = d;
}
/** Set the length of clips; with ripple, clips after each one on the same track move so nothing overlaps or leaves a gap. */
export function setDurations(ids, sec, ripple = true) {
  const d = Math.max(1 / fps(), snapT(sec));
  const sel = ids.map((id) => S().clips[id]).filter(isStill);
  if (!sel.length || !isFinite(d)) return 0;
  store.commit(sel.length > 1 ? `Set ${sel.length} durations to ${fmtDuration(d)}` : `Duration ${fmtDuration(d)}`, (p) => {
    // per track, left to right, so each shift accounts for the ones before it
    const byTrack = {};
    for (const c0 of sel) (byTrack[c0.trackId] ||= []).push(p.clips[c0.id]);
    for (const [tid, list] of Object.entries(byTrack)) {
      list.sort((a, b) => a.start - b.start);
      for (const c of list) {
        const oldEnd = clipEnd(c), delta = d - c.duration;
        if (Math.abs(delta) < 1e-6) continue;
        if (ripple) for (const o of trackClips(p, tid)) if (o.id !== c.id && o.start >= oldEnd - 1e-6) o.start = snapT(o.start + delta);
        resizeClip(c, d);
      }
    }
  });
  return sel.length;
}
/** Every photo in the project gets the same length. */
export function setAllPhotoDurations(sec, ripple = true) {
  return setDurations(Object.values(S().clips).filter((c) => c.type === 'image').map((c) => c.id), sec, ripple);
}
/** All photos one after another on one track, in their current order (earliest first), no gaps. Optionally set their length too. */
export function lineUpPhotos(sec = null) {
  const p0 = S(); const photos = Object.values(p0.clips).filter((c) => c.type === 'image');
  if (!photos.length) return 0;
  const trackIdx = (c) => p0.tracks.findIndex((t) => t.id === c.trackId);
  photos.sort((a, b) => a.start - b.start || trackIdx(b) - trackIdx(a));
  const d = sec != null && isFinite(sec) ? Math.max(1 / fps(), snapT(sec)) : null;
  store.commit('Line up photos', (p) => {
    const ids = new Set(photos.map((c) => c.id));
    // main track = the video track holding most photos (ties: the lowest one)
    const count = {}; for (const c of photos) count[c.trackId] = (count[c.trackId] || 0) + 1;
    const vids = p.tracks.filter((t) => t.kind === 'video');
    const main = vids.slice().reverse().sort((a, b) => (count[b.id] || 0) - (count[a.id] || 0))[0] || addTrackTo(p, 'video');
    let t = Math.min(...photos.map((c) => c.start));
    for (const c0 of photos) {
      const c = p.clips[c0.id];
      if (d) resizeClip(c, d);
      c.trackId = main.id; c.start = snapT(t); t = clipEnd(c);
    }
    // anything else already on that track that now collides goes after the photos
    for (const o of trackClips(p, main.id)) if (!ids.has(o.id) && o.start < t && clipEnd(o) > Math.min(...photos.map((c) => p.clips[c.id].start))) { o.start = snapT(t); t = clipEnd(o); }
  });
  return photos.length;
}

// ── v2: quick edits from the pro workflow (DaVinci / Premiere style) ──────────────
/** Clips under time t: the selected ones there, else every clip there on an unlocked track. */
function clipsUnder(p, t) {
  const all = Object.values(p.clips).filter((c) => c.start < t - 1e-3 && clipEnd(c) > t + 1e-3 && !getTrack(p, c.trackId)?.locked);
  const sel = all.filter((c) => store.ui.selection.has(c.id));
  return sel.length ? sel : all;
}
/**
 * Ripple trim to the playhead: cut the start (which = 'start') or the end ('end') of the clip(s) under the
 * playhead back to it and close the gap, so the next clip moves up. Removes dead space in one key.
 * @param {'start'|'end'} which @returns {number} how many clips were trimmed
 */
export function trimToPlayhead(which, t = store.ui.time) {
  const p = S(); t = snapT(t);
  const targets = clipsUnder(p, t); if (!targets.length) return 0;
  const ids = new Set(targets.map((c) => c.id));
  let cutAt = t;
  store.commit(which === 'start' ? 'Ripple trim start to playhead' : 'Ripple trim end to playhead', (pp) => {
    /** @type {Record<string, {at:number, d:number}[]>} */ const shifts = {};
    for (const c0 of targets) {
      const c = pp.clips[c0.id]; if (!c) continue;
      if (which === 'start') {
        const d = t - c.start, keep = c.start, end = clipEnd(c);
        trimHeadOn(pp, c, d); c.start = keep; c.audio.fadeIn = Math.min(c.audio.fadeIn, c.duration);
        cutAt = Math.min(cutAt, keep);
        (shifts[c.trackId] ||= []).push({ at: end, d });
      } else {
        const end = clipEnd(c), d = end - t;
        c.duration -= d; c.audio.fadeOut = Math.min(c.audio.fadeOut, c.duration);
        (shifts[c.trackId] ||= []).push({ at: end, d });
      }
    }
    for (const [tid, list] of Object.entries(shifts)) {
      list.sort((a, b) => b.at - a.at);
      for (const { at, d } of list) for (const c of trackClips(pp, tid)) if (!ids.has(c.id) && c.start >= at - 1e-6) c.start = Math.max(0, c.start - d);
    }
    const main = mainTrack(pp); if (store.ui.magnetic && main) compact(pp, main.id);
  });
  if (which === 'start') store.setTime(cutAt);
  return targets.length;
}

/** Select every clip after the playhead (dir 1) or before it (dir -1), on unlocked tracks. */
export function selectFromPlayhead(dir = 1, t = store.ui.time) {
  const p = S();
  const ids = Object.values(p.clips).filter((c) => !getTrack(p, c.trackId)?.locked && (dir > 0 ? c.start >= t - 1e-3 : clipEnd(c) <= t + 1e-3)).map((c) => c.id);
  store.select(ids);
  return ids.length;
}

/** Punch in: zoom a picture clip in by `amount` (1.15 = 115 %), or back out if it is punched in already. */
export function punchIn(ids = [...store.ui.selection], amount = 1.15) {
  const clips = ids.map((i) => S().clips[i]).filter((c) => c && (c.type === 'video' || c.type === 'image' || c.type === 'multicam'));
  if (!clips.length) return 0;
  store.commit('Punch in', (p) => {
    for (const c0 of clips) {
      const c = p.clips[c0.id];
      if (c.punch) { c.props.scaleX = P(c.punch.from); c.props.scaleY = P(c.punch.fromY ?? c.punch.from); delete c.punch; continue; }
      if (c.props.scaleX.k.length) continue; // animated scale: leave it alone
      c.punch = { from: c.props.scaleX.v, fromY: c.props.scaleY.v };
      c.props.scaleX = P(Math.round(c.props.scaleX.v * amount * 10) / 10); c.props.scaleY = P(Math.round(c.props.scaleY.v * amount * 10) / 10);
    }
  });
  return clips.length;
}
/** Jump-cut zoom: punch in on every second clip of the main video track (the classic YouTube talking-head edit). */
export function punchAlternate(amount = 1.15) {
  const p = S(), main = mainTrack(p); if (!main) return 0;
  const ids = trackClips(p, main.id).filter((c, i) => i % 2 === 1 && !c.punch && (c.type === 'video' || c.type === 'image')).map((c) => c.id);
  return ids.length ? punchIn(ids, amount) : 0;
}

/** Copy the selected clip's transition onto every cut (or onto the other selected clips). */
export function transitionToAll() {
  const p = S(), src = store.primaryClip;
  const tr = src?.transitionIn; if (!tr) return -1;
  const sel = store.selectedClips.filter((c) => c.id !== src.id && isVisual(c));
  const targets = (sel.length ? sel : Object.values(p.clips).filter((c) => c.id !== src.id && isVisual(c) && !getTrack(p, c.trackId)?.locked && prevAdjacent(p, c)));
  if (!targets.length) return 0;
  store.commit('Transition on every cut', (pp) => { for (const c of targets) { const cl = pp.clips[c.id]; cl.transitionIn = { ...structuredClone(tr), duration: Math.min(tr.duration, cl.duration) }; } });
  return targets.length;
}

/** Clips with sound among ids (audio clips, videos with their own sound, nested / multicam). */
export function soundClips(ids = [...store.ui.selection]) {
  const p = S();
  return ids.map((i) => p.clips[i]).filter((c) => c && (c.type === 'audio' || ((c.type === 'video') && !c.audio?.detached && p.assets[c.assetId]?.hasAudio !== false) || c.type === 'compound' || c.type === 'multicam'));
}
/** Set the volume (dB) of the clips at the playhead; keyframed volume gets a key there instead. */
export function setVolume(db, ids = [...store.ui.selection], label = 'Volume') {
  const clips = soundClips(ids); if (!clips.length) return 0;
  store.commit(label, (p) => {
    for (const c0 of clips) {
      const c = p.clips[c0.id], pr = c.props.volume;
      if (pr.k.length) { const lt = clamp(store.ui.time - c.start, 0, c.duration); const k = pr.k.find((x) => Math.abs(x.t - lt) < 1 / 120); if (k) k.v = db; else addKey(pr, lt, db); }
      else pr.v = db;
    }
  });
  return clips.length;
}
export function setMuted(muted, ids = [...store.ui.selection]) {
  const clips = soundClips(ids); if (!clips.length) return 0;
  store.commit(muted ? 'Mute clip' : 'Unmute clip', (p) => { for (const c of clips) p.clips[c.id].audio.muted = muted; });
  return clips.length;
}
/** Fade in / out length in seconds (0 = none). */
export function setFade(which, sec, ids = [...store.ui.selection]) {
  const clips = soundClips(ids); if (!clips.length) return 0;
  store.commit(which === 'in' ? 'Fade in' : 'Fade out', (p) => { for (const c0 of clips) { const c = p.clips[c0.id]; c.audio[which === 'in' ? 'fadeIn' : 'fadeOut'] = Math.max(0, Math.min(sec, c.duration / 2)); } });
  return clips.length;
}
