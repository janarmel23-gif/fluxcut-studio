// @ts-check
// Project / track / clip factories and timeline queries.
import { uid, clamp } from './util.js';
import { P, val } from './keyframes.js';
import { EFFECT_DEFS } from './defs.js';

export const VISUAL_TYPES = new Set(['video', 'image', 'text', 'caption', 'shape', 'solid', 'adjustment', 'compound', 'multicam', 'null']);
export const isVisual = (c) => VISUAL_TYPES.has(c.type);

/** @typedef {import('../../types/fluxcut').Project} Project @typedef {import('../../types/fluxcut').Track} Track @typedef {import('../../types/fluxcut').Clip} Clip @typedef {import('../../types/fluxcut').Effect} Effect */

/** @returns {Project} */
export function newProject(name = 'Untitled Project') {
  /** @type {Project} */
  const p = {
    version: 1, id: uid('prj'), name, createdAt: Date.now(), updatedAt: Date.now(),
    settings: { width: 1920, height: 1080, fps: 30, aspect: '16:9', background: '#000000', sampleRate: 48000 },
    assets: {}, tracks: [], clips: {}, markers: [], imageDocs: {}, master: { gainDb: 0 }, inPoint: null, outPoint: null,
  };
  p.tracks.push(newTrack('text', 'T1'), newTrack('video', 'V2'), newTrack('video', 'V1'), newTrack('audio', 'A1'), newTrack('audio', 'A2'));
  return p;
}

/** @param {import('../../types/fluxcut').TrackKind} kind @param {string} [name] @returns {Track} */
export function newTrack(kind, name) {
  return { id: uid('trk'), kind, name: name || kind.toUpperCase(), locked: false, hidden: false, muted: false, solo: false, gainDb: 0, pan: 0, height: kind === 'audio' ? 64 : 58 };
}

/** @param {string} type @returns {Effect} */
export function newEffect(type) {
  const d = EFFECT_DEFS[type];
  /** @type {Record<string, import('../../types/fluxcut').AnimProp>} */
  const params = {};
  for (const [k, p] of Object.entries(d.params)) params[k] = P(p.def);
  return { id: uid('fx'), type, enabled: true, params, data: d.data ? structuredClone(d.data) : {} };
}

function baseProps() {
  return {
    x: P(0), y: P(0), scaleX: P(100), scaleY: P(100), rotation: P(0), anchorX: P(0), anchorY: P(0),
    opacity: P(100), speed: P(1), volume: P(0), pan: P(0),
  };
}

/** @param {import('../../types/fluxcut').ClipType} type @param {Record<string, any>} [opts] @returns {Clip} */
export function newClip(type, opts = {}) {
  /** @type {Clip} */
  const c = {
    id: uid('clp'), type, trackId: opts.trackId || null, assetId: opts.assetId || null,
    name: opts.name || type, start: opts.start || 0, duration: opts.duration || 5, in: opts.in || 0,
    enabled: true, reverse: false, frameBlend: false, uniform: true, fit: 'fit', blend: 'normal',
    crop: { l: 0, t: 0, r: 0, b: 0 }, props: baseProps(), effects: [], transitionIn: null,
    audio: { detached: false, fadeIn: 0, fadeOut: 0, fadeCurve: 'power', stem: 'full', denoise: 0, muted: false },
    linkId: null, groupId: null, color: null,
  };
  if (type === 'text') c.text = defaultText(opts.text);
  if (type === 'caption') { c.text = defaultText({ size: 72, weight: 800, font: 'Montserrat', stroke: '#000000', strokeWidth: 6, ...(opts.text || {}) }); c.caption = { words: [], style: 'highlight', highlight: '#ffd400', maxWords: 3, ...(opts.caption || {}) }; }
  if (type === 'shape') c.shape = { kind: 'rect', fill: '#6c5ce7', stroke: '#ffffff', strokeWidth: 0, w: 400, h: 240, radius: 24, emoji: '⭐', ...(opts.shape || {}) };
  if (type === 'solid') c.solid = { color: opts.color || '#1e1e2e' };
  return c;
}

/** @param {Record<string, any>} [o] @returns {import('../../types/fluxcut').TextStyle} */
export function defaultText(o = {}) {
  return { content: 'Text', font: 'Inter', size: 96, weight: 700, italic: false, color: '#ffffff', stroke: '#000000', strokeWidth: 0, bg: '#000000', bgOpacity: 0, align: 'center', shadow: 0, shadowColor: '#000000', lineHeight: 1.15, letterSpacing: 0, animIn: 'fade', animOut: 'fade', animDur: 0.4, ...o };
}

// ── queries ──────────────────────────────────────────────────────────
/** @type {(p: Project, trackId: string) => Clip[]} */
export const trackClips = (p, trackId) => Object.values(p.clips).filter((c) => c.trackId === trackId).sort((a, b) => a.start - b.start);
export const clipEnd = (c) => c.start + c.duration;
export const visualTracks = (p) => p.tracks.filter((t) => t.kind !== 'audio');
export const audioTracks = (p) => p.tracks.filter((t) => t.kind === 'audio');
export const getTrack = (p, id) => p.tracks.find((t) => t.id === id);

/** @param {Project} p */
export function projectDuration(p) {
  let d = 0; for (const c of Object.values(p.clips)) d = Math.max(d, clipEnd(c)); return d;
}

export function clipsAt(p, t, trackId) {
  return Object.values(p.clips).filter((c) => (!trackId || c.trackId === trackId) && c.start <= t && t < clipEnd(c));
}

/** Map clip-local timeline time → source media time, honouring (keyframed) speed + reverse. */
const _speedCache = new WeakMap();
/** @param {Clip} clip @param {number} local */
export function srcTime(clip, local) {
  const sp = clip.props.speed;
  let off;
  if (!sp.k || !sp.k.length) off = local * Math.max(0.01, sp.v);
  else {
    let tab = _speedCache.get(sp);
    const sig = JSON.stringify(sp.k) + clip.duration;
    if (!tab || tab.sig !== sig) {
      const step = 1 / 120, n = Math.ceil((clip.duration + 2) / step) + 1;
      const acc = new Float64Array(n); let s = 0;
      for (let i = 1; i < n; i++) { s += Math.max(0.01, val(sp, (i - 0.5) * step)) * step; acc[i] = s; }
      tab = { sig, acc, step }; _speedCache.set(sp, tab);
    }
    const f = clamp(local / tab.step, 0, tab.acc.length - 1.001); const i = Math.floor(f);
    off = tab.acc[i] + (tab.acc[i + 1] - tab.acc[i]) * (f - i);
    if (local < 0) off = local * Math.max(0.01, val(sp, 0));
  }
  if (clip.reverse) { const total = srcSpan(clip); return clip.in + total - off; }
  return clip.in + off;
}
/** Source seconds consumed by the whole clip. */
export function srcSpan(clip) {
  const sp = clip.props.speed;
  if (!sp.k || !sp.k.length) return clip.duration * Math.max(0.01, sp.v);
  const rev = clip.reverse; clip.reverse = false; const s = srcTime(clip, clip.duration) - clip.in; clip.reverse = rev; return s;
}
/** Max timeline duration allowed by remaining source media. */
export function maxDuration(clip, asset) {
  if (!asset || asset.kind === 'image' || !isFinite(asset.duration)) return Infinity;
  const sp = clip.props.speed;
  const avg = sp.k && sp.k.length ? srcSpan(clip) / clip.duration : Math.max(0.01, sp.v);
  return (asset.duration - clip.in) / avg;
}

export function clipHasAudio(p, c) {
  if (c.type === 'audio') return true;
  if (c.type === 'compound') return !!p.compounds?.[c.compoundId] && !c.audio?.muted;
  if (c.type === 'multicam') { const mc = p.multicams?.[c.multicamId], a = mc && p.assets[mc.angles[mc.audioAngle ?? 0]?.assetId]; return !!(a && (a.kind === 'audio' || a.hasAudio)) && !c.audio?.muted; }
  if (c.type !== 'video' || c.audio.detached) return false;
  return !!p.assets[c.assetId]?.hasAudio;
}

export function nextFreeTrack(p, kind, start, dur, exclude) {
  let cands;
  if (kind === 'audio') cands = p.tracks.filter((t) => t.kind === 'audio');
  else {
    const pref = kind === 'visual' ? 'video' : kind;
    const vis = p.tracks.filter((t) => t.kind !== 'audio');
    cands = [...vis.filter((t) => t.kind === pref).reverse(), ...(kind === 'visual' ? vis.filter((t) => t.kind !== pref).reverse() : [])];
  }
  for (const t of cands) {
    if (t.locked) continue;
    const busy = trackClips(p, t.id).some((c) => c.id !== exclude && c.start < start + dur - 1e-6 && clipEnd(c) > start + 1e-6);
    if (!busy) return t;
  }
  return null;
}

export function editPoints(p) {
  const s = new Set([0]);
  for (const c of Object.values(p.clips)) { s.add(+c.start.toFixed(4)); s.add(+clipEnd(c).toFixed(4)); }
  return [...s].sort((a, b) => a - b);
}

/** Previous adjacent clip on the same track (for transitions / crossfades). */
export function prevAdjacent(p, clip, tol = 0.04) {
  return trackClips(p, clip.trackId).find((c) => c.id !== clip.id && Math.abs(clipEnd(c) - clip.start) < tol) || null;
}
export function nextAdjacent(p, clip, tol = 0.04) {
  return trackClips(p, clip.trackId).find((c) => c.id !== clip.id && c.transitionIn && Math.abs(c.start - clipEnd(clip)) < tol) || null;
}

export function fitScale(sw, sh, W, H, fit) {
  if (fit === 'fill') return [Math.max(W / sw, H / sh), Math.max(W / sw, H / sh)];
  if (fit === 'stretch') return [W / sw, H / sh];
  if (fit === 'none') return [1, 1];
  const s = Math.min(W / sw, H / sh); return [s, s];
}
