// Compound clips (nested timelines) and multicam clips.
//
// Compound: p.compounds[id] = { id, name, tracks, clips, duration }. A clip { type: 'compound',
// compoundId } plays that timeline (time = srcTime(clip), so speed and trims work like media).
// Opening one swaps its tracks/clips into p.tracks/p.clips (so every tool edits it) and pushes the
// parent onto p.nav; closing swaps back. rootProject() gives the main timeline at any depth.
//
// Multicam: p.multicams[id] = { id, name, angles: [{ assetId, offset, name }], audioAngle, duration }.
// A clip { type: 'multicam', multicamId, cuts: [{ t, angle }] } shows the active angle; media time of
// angle i at multicam time mt is mt - offset. Cuts are stored in multicam time, so trims/splits keep them.
import { store } from './store.js';
import { uid, clamp } from './util.js';
import { newClip, newTrack, trackClips, clipEnd, getTrack, srcTime, clipHasAudio } from './model.js';
import { P, shiftKeys, val } from './keyframes.js';

const S = () => store.project;

// ── navigation ───────────────────────────────────────────────────────
/** Main-timeline view of a project (works while compound clips are open). Shares clip objects. */
export function rootProject(p) {
  if (!p?.nav?.length) return p;
  let tracks = p.tracks, clips = p.clips; const compounds = { ...p.compounds };
  for (let i = p.nav.length - 1; i >= 0; i--) {
    const n = p.nav[i];
    compounds[n.id] = { ...compounds[n.id], tracks, clips };
    tracks = n.tracks; clips = n.clips;
  }
  return { ...p, tracks, clips, compounds, nav: [] };
}
export const navPath = (p = S()) => (p.nav || []).map((n) => ({ id: n.id, name: p.compounds?.[n.id]?.name || 'Compound' }));
export const insideCompound = (p = S()) => !!p.nav?.length;
const contentDuration = (clips) => Object.values(clips || {}).reduce((d, c) => Math.max(d, clipEnd(c)), 0);

export function openCompound(clipId) {
  const c = S().clips[clipId]; if (!c || c.type !== 'compound') return false;
  const comp = S().compounds?.[c.compoundId]; if (!comp?.tracks) return false;
  const tIn = clamp(srcTime(c, store.ui.time - c.start), 0, comp.duration || contentDuration(comp.clips));
  store.commit(`Open “${comp.name}”`, (p) => {
    const cc = p.compounds[c.compoundId];
    p.nav = [...(p.nav || []), { id: cc.id, clipId: c.id, tracks: p.tracks, clips: p.clips, time: store.ui.time }];
    p.tracks = cc.tracks; p.clips = cc.clips; cc.tracks = null; cc.clips = null;
  });
  store.clearSelection(); store.setTime(tIn);
  return true;
}
export function closeCompound(levels = 1) {
  const p0 = S(); if (!p0.nav?.length) return;
  let back = p0.nav[Math.max(0, p0.nav.length - levels)]?.time ?? 0;
  store.commit('Back to parent timeline', (p) => {
    for (let k = 0; k < levels && p.nav?.length; k++) {
      const n = p.nav[p.nav.length - 1]; const cc = p.compounds[n.id];
      cc.tracks = p.tracks; cc.clips = p.clips; cc.duration = Math.max(0.04, contentDuration(p.clips));
      p.tracks = n.tracks; p.clips = n.clips; p.nav = p.nav.slice(0, -1); back = n.time ?? back;
    }
  });
  store.clearSelection(); store.setTime(back);
}

// ── create / break apart ─────────────────────────────────────────────
/** Nest the selected clips into a new compound clip (keeps their track layout). */
export function makeCompound(ids = [...store.ui.selection], name) {
  const p0 = S(); const sel = ids.map((id) => p0.clips[id]).filter(Boolean);
  if (!sel.length) throw new Error('Select the clips to nest first');
  const t0 = Math.min(...sel.map((c) => c.start)), t1 = Math.max(...sel.map(clipEnd));
  let newId = null;
  store.commit('Make compound clip', (p) => {
    p.compounds ||= {};
    const n = Object.keys(p.compounds).length + 1;
    const comp = { id: uid('cmp'), name: name || `Compound ${n}`, tracks: [], clips: {}, duration: t1 - t0 };
    const map = {};
    for (const t of p.tracks) if (sel.some((c) => c.trackId === t.id)) { const nt = { ...structuredClone(t), id: uid('trk'), locked: false }; comp.tracks.push(nt); map[t.id] = nt.id; }
    if (!comp.tracks.some((t) => t.kind !== 'audio')) comp.tracks.unshift(newTrack('video', 'V1'));
    if (!comp.tracks.some((t) => t.kind === 'audio')) comp.tracks.push(newTrack('audio', 'A1'));
    for (const c0 of sel) { const c = structuredClone(p.clips[c0.id]); c.start -= t0; c.trackId = map[c0.trackId]; comp.clips[c.id] = c; delete p.clips[c0.id]; }
    p.compounds[comp.id] = comp;
    const target = p.tracks.find((t) => t.kind !== 'audio' && t.kind !== 'text' && sel.some((c) => c.trackId === t.id)) || p.tracks.find((t) => t.kind === 'video' && !trackClips(p, t.id).some((o) => o.start < t1 && clipEnd(o) > t0)) || p.tracks.find((t) => t.kind === 'video');
    const clip = newClip('compound', { trackId: target.id, start: t0, duration: t1 - t0, name: comp.name });
    clip.compoundId = comp.id; clip.fit = 'fill';
    for (const o of trackClips(p, target.id)) if (o.start < t1 - 1e-6 && clipEnd(o) > t0 + 1e-6) delete p.clips[o.id]; // freed space
    p.clips[clip.id] = clip; newId = clip.id;
  });
  store.select([newId]);
  return newId;
}
/** Replace a compound clip by its contents (trimmed to the clip, on new or matching tracks). */
export function breakApart(clipId) {
  const c0 = S().clips[clipId]; if (!c0 || c0.type !== 'compound') return;
  store.commit('Break apart compound clip', (p) => {
    const c = p.clips[clipId], comp = p.compounds[c.compoundId]; if (!comp?.tracks) return;
    const sp = Math.max(0.01, c.props.speed.v), idx = p.tracks.findIndex((t) => t.id === c.trackId);
    const trackFor = {};
    comp.tracks.forEach((t, i) => {
      if (t.kind === 'audio') { const ex = p.tracks.filter((x) => x.kind === 'audio')[i - comp.tracks.filter((x) => x.kind !== 'audio').length]; trackFor[t.id] = ex?.id || (p.tracks.push(newTrack('audio', t.name)), p.tracks.at(-1).id); }
      else if (i === comp.tracks.filter((x) => x.kind !== 'audio').length - 1) trackFor[t.id] = c.trackId;
      else { const nt = newTrack(t.kind, t.name); p.tracks.splice(idx, 0, nt); trackFor[t.id] = nt.id; }
    });
    for (const v of expandClips(comp.clips, c, sp)) { v.trackId = trackFor[v.srcTrack] || c.trackId; delete v.srcTrack; v.id = uid('clp'); p.clips[v.id] = v; }
    delete p.clips[clipId];
  });
}

/** Inner clips of a compound mapped onto the parent timeline and trimmed to the compound clip. */
function expandClips(innerClips, c, sp = Math.max(0.01, c.props.speed.v)) {
  const out = []; const lo = c.start, hi = clipEnd(c);
  for (const inner of Object.values(innerClips || {})) {
    const v = structuredClone(inner); v.srcTrack = inner.trackId;
    v.start = c.start + (inner.start - c.in) / sp; v.duration = inner.duration / sp;
    if (sp !== 1) { if (v.props.speed.k?.length) for (const k of v.props.speed.k) k.v *= sp; v.props.speed.v *= sp; for (const k of Object.keys(v.props)) if (k !== 'speed') scaleKeys(v.props[k], 1 / sp); }
    if (clipEnd(v) <= lo + 1e-6 || v.start >= hi - 1e-6) continue;
    if (v.start < lo) { const d = lo - v.start; if (v.assetId) v.in = srcTime(v, d); v.start = lo; v.duration -= d; for (const k of Object.keys(v.props)) shiftKeys(v.props[k], -d); v.transitionIn = null; v.audio = { ...v.audio, fadeIn: 0 }; }
    if (clipEnd(v) > hi) { v.duration = hi - v.start; v.audio = { ...v.audio, fadeOut: 0 }; }
    out.push(v);
  }
  return out;
}
function scaleKeys(prop, f) { if (prop?.k?.length) for (const k of prop.k) k.t *= f; }

// ── audio: nested clips flattened for the mixer ──────────────────────
/** Project view whose clips include the audio inside compound clips and the audio angle of multicams. */
export function audioView(project, depth = 0) {
  const all = Object.values(project.clips);
  if (!all.some((c) => c.type === 'compound' || c.type === 'multicam')) return project;
  const clips = {};
  for (const c of all) {
    if (c.type === 'compound') { for (const v of compoundAudio(project, c, depth)) clips[v.id] = v; }
    else if (c.type === 'multicam') { const v = multicamAudio(project, c); if (v) clips[v.id] = v; }
    else clips[c.id] = c;
  }
  return { ...project, clips };
}
function compoundAudio(project, c, depth) {
  const comp = project.compounds?.[c.compoundId];
  if (!comp?.tracks || depth > 4 || c.enabled === false || c.audio?.muted) return [];
  const inner = audioView({ ...project, tracks: comp.tracks, clips: comp.clips }, depth + 1);
  const anySolo = comp.tracks.some((t) => t.kind === 'audio' && t.solo);
  const keep = {};
  for (const x of Object.values(inner.clips)) {
    const tr = comp.tracks.find((t) => t.id === x.trackId); if (!tr || tr.muted || (anySolo && tr.kind === 'audio' && !tr.solo)) continue;
    if (!clipHasAudio(project, x)) continue;
    keep[x.id] = x;
  }
  const gainDb = val(c.props.volume, 0);
  return expandClips(keep, c).map((v) => {
    const tr = comp.tracks.find((t) => t.id === v.srcTrack);
    v.id = c.id + '>' + v.id; v.trackId = c.trackId; v.transitionIn = null; delete v.srcTrack;
    const add = gainDb + (tr?.gainDb || 0); if (add) { v.props.volume = structuredClone(v.props.volume); v.props.volume.v += add; for (const k of v.props.volume.k || []) k.v += add; }
    return v;
  });
}
function multicamAudio(project, c) {
  const mc = project.multicams?.[c.multicamId]; if (!mc || c.enabled === false) return null;
  const ang = mc.angles[mc.audioAngle ?? 0]; const a = ang && project.assets[ang.assetId]; if (!a) return null;
  const v = structuredClone(c); v.id = c.id + '~a'; v.type = a.kind === 'audio' ? 'audio' : 'video'; v.assetId = a.id; v.in = c.in - ang.offset;
  const sp = Math.max(0.01, c.props.speed.v);
  if (v.in < 0) { const d = -v.in / sp; v.start += d; v.duration -= d; v.in = 0; for (const k of Object.keys(v.props)) shiftKeys(v.props[k], -d); }
  if (a.duration && v.in + v.duration * sp > a.duration) v.duration = (a.duration - v.in) / sp;
  if (v.duration <= 0.01) return null;
  v.audio = { ...v.audio, detached: false };
  return v;
}

// ── multicam ─────────────────────────────────────────────────────────
/** Active angle index at multicam time mt. */
export function angleAt(clip, mt) {
  let a = clip.angle ?? 0;
  for (const k of clip.cuts || []) { if (k.t <= mt + 1e-6) a = k.angle; else break; }
  return a;
}
/** Asset + media time shown by a multicam clip at clip-local time. */
export function multicamSource(project, clip, local) {
  const mc = project.multicams?.[clip.multicamId]; if (!mc) return null;
  const mt = srcTime(clip, local), i = angleAt(clip, mt), ang = mc.angles[i]; if (!ang) return null;
  const a = project.assets[ang.assetId]; if (!a || a.kind === 'audio') return null;
  const t = mt - ang.offset; if (t < -0.02 || (a.duration && t > a.duration + 0.02)) return { angle: i, asset: a, t: null };
  return { angle: i, asset: a, t: clamp(t, 0, Math.max(0, (a.duration || 1e9) - 0.001)), mt };
}

/** Turn the selected clips (as synced on the timeline) into one multicam clip. */
export function makeMulticam(ids = [...store.ui.selection], name) {
  const p0 = S(); const sel = ids.map((id) => p0.clips[id]).filter((c) => c && (c.type === 'video' || c.type === 'audio') && p0.assets[c.assetId]);
  const vids = sel.filter((c) => c.type === 'video');
  if (vids.length < 2) throw new Error('Select at least two camera clips (sync them first with ✨ AI → Audio auto-sync)');
  const T0 = Math.min(...sel.map((c) => c.start)), T1 = Math.max(...sel.map(clipEnd));
  let id = null;
  store.commit('Create multicam clip', (p) => {
    p.multicams ||= {};
    const angles = []; const seen = new Set();
    for (const c of [...vids, ...sel.filter((c) => c.type === 'audio')]) {
      const key = c.assetId + ':' + c.type; if (seen.has(key)) continue; seen.add(key);
      angles.push({ assetId: c.assetId, offset: c.start - T0 - c.in, name: c.type === 'audio' ? `🎤 ${c.name}` : `Cam ${angles.filter((x) => !x.audioOnly).length + 1} · ${c.name}`, audioOnly: c.type === 'audio' });
    }
    const audioIdx = Math.max(0, angles.findIndex((x) => x.audioOnly)) || Math.max(0, angles.findIndex((x) => p.assets[x.assetId]?.hasAudio));
    const mc = { id: uid('mc'), name: name || `Multicam ${Object.keys(p.multicams).length + 1}`, angles, audioAngle: audioIdx, duration: T1 - T0 };
    p.multicams[mc.id] = mc;
    const top = p.tracks.find((t) => vids.some((c) => c.trackId === t.id));
    for (const c of sel) { delete p.clips[c.id]; for (const o of Object.values(p.clips)) if (o.linkId && o.linkId === c.linkId && (o.type === 'audio' || o.type === 'video') && o.assetId === c.assetId) delete p.clips[o.id]; }
    const clip = newClip('multicam', { trackId: top.id, start: T0, duration: T1 - T0, name: mc.name });
    clip.multicamId = mc.id; clip.cuts = []; clip.angle = 0; clip.fit = 'fit';
    p.clips[clip.id] = clip; id = clip.id;
  });
  store.select([id]);
  return id;
}
/** Switch angle at timeline time t (live switching / angle viewer). */
export function cutToAngle(clipId, angle, t = store.ui.time) {
  const c = S().clips[clipId]; if (!c || c.type !== 'multicam') return;
  const mc = S().multicams[c.multicamId]; if (!mc?.angles[angle] || mc.angles[angle].audioOnly) return;
  const mt = srcTime(c, clamp(t - c.start, 0, c.duration));
  store.commit(`Cut to ${mc.angles[angle].name}`, (p) => {
    const cc = p.clips[clipId]; let cuts = (cc.cuts || []).filter((k) => Math.abs(k.t - mt) > 1 / 60);
    cuts.push({ t: mt, angle }); cuts.sort((a, b) => a.t - b.t);
    // drop cuts that don't change anything
    let prev = cc.angle ?? 0; cuts = cuts.filter((k) => { const keep = k.angle !== prev; if (keep) prev = k.angle; return keep; });
    cc.cuts = cuts;
  });
}
export function setAudioAngle(clipId, angle) { const c = S().clips[clipId]; if (!c) return; store.commit('Multicam audio', (p) => { p.multicams[c.multicamId].audioAngle = angle; }); }

/** AI auto-switch: cut to the camera whose microphone is loudest (who is talking), with a minimum shot
 *  length and a wide shot (angle 0) when several people talk at once or nobody does. */
export async function autoSwitch(clipId, { minShot = 2.0, margin = 4, wide = 0, log = () => {} } = {}) {
  const p = S(); const c = p.clips[clipId]; if (!c || c.type !== 'multicam') throw new Error('Select a multicam clip');
  const mc = p.multicams[c.multicamId]; const { sourceAudio } = await import('../ai/voice.js');
  const m0 = c.in, m1 = srcTime(c, c.duration), hop = 0.1, n = Math.max(1, Math.ceil((m1 - m0) / hop));
  const env = [];
  for (const [i, ang] of mc.angles.entries()) {
    const a = p.assets[ang.assetId]; if (ang.audioOnly || !a?.hasAudio) { env.push(null); continue; }
    log(`Listening to ${ang.name}…`);
    const s0 = Math.max(0, m0 - ang.offset), s1 = Math.max(s0, m1 - ang.offset);
    const { sampleRate, channels, start } = await sourceAudio(a, s0, s1);
    const e = new Float32Array(n).fill(-90), ch = channels[0], win = Math.round(sampleRate * hop);
    for (let k = 0; k < n; k++) {
      const t = m0 + k * hop - ang.offset - start, o = Math.round(t * sampleRate); if (o < 0 || o + win > ch.length) continue;
      let s = 0; for (let j = 0; j < win; j += 2) s += ch[o + j] * ch[o + j];
      e[k] = 10 * Math.log10(s / (win / 2) + 1e-10);
    }
    // normalise each mic to its own noise floor so a hot mic doesn't win every time
    const sorted = [...e].filter((x) => x > -89).sort((a, b) => a - b); const floor = sorted[Math.floor(sorted.length * 0.2)] ?? -60;
    for (let k = 0; k < n; k++) e[k] -= floor;
    env[i] = e;
  }
  const live = env.map((e, i) => (e ? i : -1)).filter((i) => i >= 0);
  if (live.length < 2) throw new Error('Each camera needs its own audio for auto-switching (at least two angles with sound)');
  const smooth = env.map((e) => (e ? e.map((_, k) => { let s = 0, m = 0; for (let j = Math.max(0, k - 5); j <= Math.min(n - 1, k + 5); j++) { s += e[j]; m++; } return s / m; }) : null));
  const cuts = []; let cur = c.angle ?? live[0], since = 0;
  for (let k = 0; k < n; k++) {
    const lv = live.map((i) => [i, smooth[i][k]]).sort((a, b) => b[1] - a[1]);
    let want = lv[0][1] < 6 ? wide : lv[0][0];
    if (lv[1] && lv[0][1] - lv[1][1] < 2 && lv[1][1] > 8) want = wide; // crosstalk → wide shot
    if (mc.angles[want]?.audioOnly || !mc.angles[want]) want = cur;
    const t = k * hop;
    if (want !== cur && t - since >= minShot && (want === wide || (smooth[want]?.[k] ?? 0) - (smooth[cur]?.[k] ?? -99) >= margin || want === wide)) { cuts.push({ t: m0 + t, angle: want }); cur = want; since = t; }
  }
  store.commit('Auto-switch multicam', (pp) => { pp.clips[clipId].cuts = cuts; });
  log(`✓ ${cuts.length} camera switches`);
  return cuts.length;
}

/** Replace a multicam clip with plain clips (one per shot) + its audio. */
export function flattenMulticam(clipId) {
  const c0 = S().clips[clipId]; if (!c0 || c0.type !== 'multicam') return;
  store.commit('Flatten multicam', (p) => {
    const c = p.clips[clipId], mc = p.multicams[c.multicamId]; const sp = Math.max(0.01, c.props.speed.v);
    const m0 = c.in, m1 = c.in + c.duration * sp; const bounds = [m0, ...(c.cuts || []).map((k) => k.t).filter((t) => t > m0 && t < m1), m1];
    for (let i = 0; i < bounds.length - 1; i++) {
      const ang = mc.angles[angleAt(c, bounds[i] + 1e-4)]; const a = p.assets[ang?.assetId]; if (!a) continue;
      const v = newClip('video', { assetId: a.id, trackId: c.trackId, start: c.start + (bounds[i] - m0) / sp, duration: (bounds[i + 1] - bounds[i]) / sp, in: Math.max(0, bounds[i] - ang.offset), name: ang.name });
      v.props.speed = P(sp); v.audio.detached = true; p.clips[v.id] = v;
    }
    const au = multicamAudio(p, c);
    if (au) { const tr = p.tracks.find((t) => t.kind === 'audio' && !trackClips(p, t.id).some((o) => o.start < clipEnd(au) && clipEnd(o) > au.start)) || (p.tracks.push(newTrack('audio', 'MC')), p.tracks.at(-1)); au.id = uid('clp'); au.type = 'audio'; au.trackId = tr.id; delete au.multicamId; delete au.cuts; p.clips[au.id] = au; }
    delete p.clips[clipId];
  });
}

// ── export support ───────────────────────────────────────────────────
/** Decode what a nested clip needs at time t before an export frame is rendered. */
export async function prepareNested(project, c, t, prepareFrame) {
  const local = t - c.start;
  if (c.type === 'compound') {
    const comp = project.compounds?.[c.compoundId]; if (!comp?.tracks) return;
    await prepareFrame({ ...project, tracks: comp.tracks, clips: comp.clips }, srcTime(c, local));
  } else if (c.type === 'multicam') {
    const s = multicamSource(project, c, local); if (!s || s.t == null) return;
    const { frameAt } = await import('../engine/frames.js');
    if (await frameAt(s.asset, s.t).catch(() => null)) return;
    const { videoFor, seekExact } = await import('../engine/media.js');
    await seekExact(videoFor(c.id + '#' + s.angle + '!x', s.asset), s.t);
  }
}
/** Throwaway copy of the main timeline with every compound / multicam clip expanded into plain clips (XML / EDL interchange). */
export function flatProject(p0) {
  const p = structuredClone(rootProject(p0));
  for (let pass = 0; pass < 6; pass++) {
    const nested = Object.values(p.clips).filter((c) => c.type === 'compound' || c.type === 'multicam');
    if (!nested.length) break;
    for (const c of nested) {
      delete p.clips[c.id];
      if (c.type === 'multicam') {
        const mc = p.multicams?.[c.multicamId]; if (!mc) continue;
        const sp = Math.max(0.01, c.props.speed.v), m0 = c.in, m1 = c.in + c.duration * sp;
        const bounds = [m0, ...(c.cuts || []).map((k) => k.t).filter((t) => t > m0 && t < m1), m1];
        for (let i = 0; i < bounds.length - 1; i++) {
          const ang = mc.angles[angleAt(c, bounds[i] + 1e-4)]; const a = p.assets[ang?.assetId]; if (!a) continue;
          const v = newClip('video', { assetId: a.id, trackId: c.trackId, start: c.start + (bounds[i] - m0) / sp, duration: (bounds[i + 1] - bounds[i]) / sp, in: Math.max(0, bounds[i] - ang.offset), name: ang.name });
          v.props.speed = P(sp); v.audio.detached = true; p.clips[v.id] = v;
        }
        const au = multicamAudio(p, c);
        if (au) { const tr = newTrack('audio', `${mc.name || 'Multicam'} audio`); p.tracks.push(tr); au.id = uid('clp'); au.type = 'audio'; au.trackId = tr.id; delete au.multicamId; delete au.cuts; p.clips[au.id] = au; }
        continue;
      }
      const cp = p.compounds?.[c.compoundId]; if (!cp) continue;
      const map = new Map(); let vi = 0; const at = Math.max(0, p.tracks.findIndex((t) => t.id === c.trackId));
      for (const t of [...cp.tracks].reverse()) { // bottom-up: the lowest visual track takes the compound's place
        if (t.kind === 'audio') { const nt = newTrack('audio', `${cp.name} ${t.name}`); p.tracks.push(nt); map.set(t.id, nt.id); }
        else if (vi++ === 0) map.set(t.id, c.trackId);
        else { const nt = newTrack(t.kind, `${cp.name} ${t.name}`); p.tracks.splice(at, 0, nt); map.set(t.id, nt.id); }
      }
      for (const v of expandClips(cp.clips, c)) { v.trackId = map.get(v.srcTrack) || c.trackId; delete v.srcTrack; v.id = uid('clp'); p.clips[v.id] = v; }
    }
  }
  return p;
}

export { getTrack };
