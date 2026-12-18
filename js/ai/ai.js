// AI Auto-Edit engine + smart tools. Every result is plain timeline data
// (clips, in/out points, keyframes, effects, markers) — fully editable and undoable.
import { store } from '../core/store.js';
import { uid, clamp, hash } from '../core/util.js';
import { P, addKey, val } from '../core/keyframes.js';
import { newClip, newEffect, newTrack, trackClips, clipEnd, srcTime, srcSpan, clipHasAudio, fitScale, projectDuration } from '../core/model.js';
import { addTrackTo, compact, resolveOverlap } from '../core/ops.js';
import { ASPECTS } from '../core/defs.js';
import { getAnalysis, scoreSegment } from './analysis.js';
import { ensureRuntime, assetFromCanvas, runtime } from '../engine/media.js';
import { transcribe, removeBackground as matte, whisperCacheTag } from './models.js';
import * as storage from '../core/storage.js';

export const PRESETS = {
  tiktok: { name: 'TikTok / Reels', desc: 'Hook first, fast cuts, captions, punch-ins', aspect: '9:16', cut: [0.7, 1.6], beatsPerCut: 2, dur: 20, trans: ['zoomIn', 'whipPan', 'flash', 'glitch', 'slideLeft'], transP: 0.35, transD: 0.3, look: 'cyber', punch: true, captions: true, capStyle: 'pop', title: 'WAIT FOR IT 👀', order: 'score', musicDuck: -20 },
  cinematic: { name: 'Cinematic Travel', desc: 'Long shots, dissolves, teal-orange, letterbox', aspect: '16:9', cut: [2.8, 5.5], beatsPerCut: 8, dur: 45, trans: ['dissolve', 'dipBlack', 'blurDissolve'], transP: 0.7, transD: 1.0, look: 'tealOrange', grain: true, letterbox: true, captions: false, title: 'Wanderlust', order: 'chrono', musicDuck: -24 },
  tutorial: { name: 'Tutorial / Talking', desc: 'Silence removal, jump-cut zooms, captions', aspect: '16:9', cut: [4, 9], dur: 0, trans: [], transP: 0, transD: 0.3, look: null, silence: true, jumpZoom: true, captions: true, capStyle: 'highlight', lowerThird: true, order: 'chrono', musicDuck: -18 },
  promo: { name: 'Product Promo', desc: 'Square/4:5, Ken Burns, slides, CTA end card', aspect: '4:5', cut: [1.4, 2.6], beatsPerCut: 4, dur: 15, trans: ['slideLeft', 'pushLeft', 'zoomIn', 'circle'], transP: 0.6, transD: 0.45, look: 'golden', kenBurns: true, title: 'NEW DROP', cta: 'Shop now →', order: 'score', musicDuck: -20 },
  montage: { name: 'Beat-Synced Montage', desc: 'Cuts on every beat, flashes, speed ramps', aspect: '16:9', cut: [0.5, 1.2], beatsPerCut: 1, dur: 30, trans: ['flash', 'glitch', 'zoomIn'], transP: 0.25, transD: 0.2, look: 'crossProcess', punch: true, ramps: true, captions: false, order: 'score', musicDuck: -30 },
};

/** Parse a natural-language prompt into preset + overrides. */
export function parsePrompt(text, fallback = 'tiktok') {
  const t = (text || '').toLowerCase();
  let preset = fallback;
  if (/tik ?tok|reel|short|vertical|viral|hook/.test(t)) preset = 'tiktok';
  if (/cinematic|travel|film|documentary|\bdoc\b|vlog|story/.test(t)) preset = 'cinematic';
  if (/tutorial|how ?to|explain|course|lesson|talking|podcast|interview/.test(t)) preset = 'tutorial';
  if (/product|promo|\bad\b|advert|sale|launch|shop|brand/.test(t)) preset = 'promo';
  if (/beat|montage|music video|sync|edm|hype reel/.test(t)) preset = 'montage';
  const o = {};
  const ds = t.match(/(\d+(?:\.\d+)?)\s*(s|sec|secs|seconds)\b/), dm = t.match(/(\d+(?:\.\d+)?)\s*(m|min|mins|minutes)\b/);
  if (ds) o.dur = Number(ds[1]); else if (dm) o.dur = Number(dm[1]) * 60;
  if (/9:16|vertical|portrait/.test(t)) o.aspect = '9:16'; else if (/1:1|square/.test(t)) o.aspect = '1:1'; else if (/4:5/.test(t)) o.aspect = '4:5'; else if (/16:9|landscape|widescreen|youtube/.test(t)) o.aspect = '16:9';
  if (/fast|energetic|hype|quick|punchy/.test(t)) o.energy = 1.4; if (/slow|calm|chill|relax|gentle/.test(t)) o.energy = 0.6;
  if (/no captions|without captions/.test(t)) o.captions = false; else if (/caption|subtitle/.test(t)) o.captions = true;
  if (/no music/.test(t)) o.noMusic = true;
  const q = text.match(/["“](.+?)["”]/); if (q) o.title = q[1];
  return { preset, overrides: o };
}

const rng = (seed) => () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };

/** Build an editable rough cut. */
export async function autoEdit({ prompt = '', presetKey, options = {}, log = () => {}, progress = () => {} }) {
  const parsed = parsePrompt(prompt, presetKey || 'tiktok');
  const key = presetKey && !prompt.trim() ? presetKey : parsed.preset;
  const cfg = { ...PRESETS[key], ...parsed.overrides, ...options };
  const energy = cfg.energy || 1;
  log(`Style: ${PRESETS[key].name}${prompt ? ` (from prompt)` : ''} · aspect ${cfg.aspect}`);
  const p = store.project;
  const only = cfg.assetIds ? new Set(cfg.assetIds) : null; // v2.8: the files the agent's media pick kept
  const assets = Object.values(p.assets).filter((a) => !a.internal && (!only || only.has(a.id)));
  const visuals = assets.filter((a) => a.kind === 'video' || a.kind === 'image');
  const musicAssets = assets.filter((a) => a.kind === 'audio');
  if (!visuals.length) throw new Error('Import at least one video or image first.');
  // 1 · analysis
  let step = 0; const steps = visuals.length + musicAssets.length + 1;
  const va = {};
  for (const a of visuals) {
    if (a.kind === 'video') { log(`Analyzing shots & motion: ${a.name}`); va[a.id] = await getAnalysis(store, a, 'video', (f) => progress((step + f) / steps)); await getAnalysis(store, a, 'audio'); }
    progress(++step / steps);
  }
  let music = null, beats = [];
  if (musicAssets.length && !cfg.noMusic) {
    music = musicAssets.sort((a, b) => b.duration - a.duration)[0];
    log(`Detecting tempo & beats: ${music.name}`);
    const an = await getAnalysis(store, music, 'audio');
    beats = an?.beats || []; if (an?.bpm) log(`Tempo ≈ ${an.bpm} BPM, ${beats.length} beats`);
    progress(++step / steps);
  }
  // talking head detection for tutorial
  const talkers = visuals.filter((a) => a.kind === 'video' && a.audioAnalysis?.hasSpeechLike);
  // 2 · target duration
  let T = cfg.dur;
  if (key === 'tutorial' || !T) T = talkers.length ? talkers.reduce((s, a) => s + a.duration, 0) : visuals.reduce((s, a) => s + (a.kind === 'image' ? 3 : Math.min(a.duration, 8)), 0);
  if (music && key === 'montage' && !parsed.overrides.dur) T = Math.min(60, music.duration);
  T = clamp(T, 3, 600);
  // 3 · slots (cut lengths)
  const R = rng(visuals.length * 131 + Math.round(T * 7));
  const slots = [];
  if (key === 'tutorial' && talkers.length) {
    // keep chronological talking footage; silences are removed later
  } else if (beats.length > 4 && cfg.beatsPerCut) {
    const bpc = Math.max(1, Math.round(cfg.beatsPerCut / energy));
    let i = 0; const first = beats[0] < 0.6 ? 0 : beats[0];
    let t = 0;
    if (first > 0) { slots.push(first); t = first; }
    while (t < T - 0.2) {
      i += bpc; const nb = beats[i] ?? t + (beats[1] - beats[0]) * bpc;
      const d = nb - t; if (d <= 0.05) break; slots.push(Math.min(d, T - t)); t += d;
    }
  } else {
    let t = 0; while (t < T - 0.2) { const d = (cfg.cut[0] + R() * (cfg.cut[1] - cfg.cut[0])) / energy; slots.push(Math.min(d, T - t)); t += d; }
  }
  // 4 · candidate segments
  const cands = [];
  for (const a of visuals) {
    if (a.kind === 'image') { cands.push({ a, s: 0, e: Infinity, score: 0.55 + R() * 0.2, img: true }); continue; }
    const an = va[a.id];
    const shots = an?.shots?.length ? an.shots : [{ s: 0, e: a.duration, score: 0.5 }];
    for (const sh of shots) {
      const len = sh.e - sh.s; const piece = Math.max(cfg.cut[1] * 1.2, 1.2);
      for (let s = sh.s + 0.15; s < sh.e - 0.4; s += piece) {
        const e = Math.min(sh.e - 0.05, s + piece * 1.5);
        cands.push({ a, s, e, score: an ? scoreSegment(an, s, e) + R() * 0.05 : 0.5 });
      }
      if (len < 0.6) continue;
    }
  }
  cands.sort((x, y) => y.score - x.score);
  // 5 · assignment with variety
  const picks = [];
  if (!(key === 'tutorial' && talkers.length)) {
    const used = new Map();
    for (let si = 0; si < slots.length; si++) {
      const d = slots[si];
      let best = null, bestV = -1e9;
      for (const c of cands) {
        if (!c.img && c.e - c.s < d * Math.max(0.05, 1)) { if (c.e - c.s < d * 0.5) continue; }
        const u = used.get(c) || 0; const lastSame = picks.length && picks[picks.length - 1].c.a.id === c.a.id ? 0.35 : 0;
        const v = c.score - u * 0.6 - lastSame;
        if (v > bestV) { bestV = v; best = c; }
      }
      if (!best) break;
      used.set(best, (used.get(best) || 0) + 1);
      picks.push({ c: best, d });
    }
    if (cfg.order === 'chrono') picks.sort((x, y) => (x.c.a.createdAt - y.c.a.createdAt) || (x.c.s - y.c.s));
  }
  // 6 · build timeline in one undoable commit
  const capTargets = [];
  store.commit(`AI Auto-Edit (${PRESETS[key].name})`, (pp) => {
    pp.clips = {}; pp.markers = pp.markers.filter((m) => m.type !== 'beat');
    const [w, h] = ASPECTS[cfg.aspect]; pp.settings.aspect = cfg.aspect; pp.settings.width = w; pp.settings.height = h;
    pp.tracks = [newTrack('text', 'T1'), newTrack('adjustment', 'FX1'), newTrack('video', 'V2'), newTrack('video', 'V1'), newTrack('audio', 'A1'), newTrack('audio', 'A2')];
    const [tT, tFX, tV2, tV1, tA1, tA2] = pp.tracks;
    let t = 0; const made = [];
    if (key === 'tutorial' && talkers.length) {
      for (const a of talkers) { const c = newClip('video', { assetId: a.id, trackId: tV1.id, start: t, duration: a.duration, name: a.name }); pp.clips[c.id] = c; made.push(c); capTargets.push(c.id); t += a.duration; }
      // other visuals become B-roll suggestions on V2 (every ~8s, 2.5s long)
      const broll = visuals.filter((a) => !talkers.includes(a));
      let bt = 4, bi = 0;
      while (broll.length && bt < t - 3) { const a = broll[bi++ % broll.length]; const best = a.kind === 'video' ? (va[a.id]?.shots || []).sort((x, y) => y.score - x.score)[0] : null; const c = newClip(a.kind, { assetId: a.id, trackId: tV2.id, start: bt, duration: 2.5, in: best ? clamp(best.s, 0, Math.max(0, a.duration - 2.5)) : 0, name: a.name + ' (B-roll)' }); c.fit = 'fill'; c.audio.muted = true; c.transitionIn = { type: 'dissolve', duration: 0.3 }; pp.clips[c.id] = c; bt += 9; }
    } else {
      picks.forEach(({ c: cand, d }, i) => {
        const a = cand.a;
        const clip = newClip(a.kind, { assetId: a.id, trackId: tV1.id, start: t, duration: d, name: a.name });
        if (!cand.img) {
          const room = Math.max(0, (cand.e - cand.s) - d);
          clip.in = clamp(cand.s + room * 0.3, 0, Math.max(0, a.duration - d - 0.01));
          if (cfg.ramps && d > 0.9 && i % 3 === 1 && a.duration - clip.in > d * 1.6) { clip.props.speed = { v: 1, k: [{ t: 0, v: 2, ease: 'easeInOut' }, { t: d * 0.45, v: 0.35, ease: 'easeInOut' }, { t: d, v: 1.4, ease: 'linear' }] }; }
          clip.props.volume = P(music ? -60 : 0);
        }
        clip.fit = 'fill';
        if (cand.img && (cfg.kenBurns || key !== 'montage')) { const zi = i % 2 === 0, s0 = zi ? 100 : 116, s1 = zi ? 116 : 100; clip.props.scaleX = P(s0); addKey(clip.props.scaleX, 0, s0, 'easeInOut'); addKey(clip.props.scaleX, d, s1); const dx = (i % 3 - 1) * 50; clip.props.x = P(0); addKey(clip.props.x, 0, -dx / 2, 'easeInOut'); addKey(clip.props.x, d, dx / 2); }
        if (i > 0 && cfg.trans.length && hash(i * 3.7 + T) < cfg.transP) clip.transitionIn = { type: cfg.trans[Math.floor(hash(i * 1.3) * cfg.trans.length)], duration: Math.min(cfg.transD, d * 0.6, picks[i - 1].d * 0.6) };
        if (key === 'tiktok' && i % 4 === 2) clip.effects.push(Object.assign(newEffect('cameraShake'), {}));
        pp.clips[clip.id] = clip; made.push(clip); t += d;
        if (!cand.img && a.audioAnalysis?.hasSpeechLike) capTargets.push(clip.id);
      });
    }
    const total = t;
    // jump-cut zooms placeholder: applied after silence removal
    // look / finishing on an adjustment layer
    const adj = newClip('adjustment', { trackId: tFX.id, start: 0, duration: total, name: 'AI Look' });
    if (cfg.look) { const fx = newEffect('lut'); fx.data.preset = cfg.look; fx.params.intensity.v = 70; adj.effects.push(fx); }
    const col = newEffect('color'); col.params.contrast.v = 8; col.params.vibrance.v = 12; adj.effects.push(col);
    if (cfg.grain) { const g = newEffect('grain'); g.params.amount.v = 12; adj.effects.push(g); const v = newEffect('vignette'); v.params.amount.v = 35; adj.effects.push(v); }
    if (cfg.punch && beats.length) { const z = newEffect('zoomPunch'); z.params.amount.v = 6; z.params.decay.v = 10; adj.effects.push(z); }
    pp.clips[adj.id] = adj;
    if (cfg.letterbox) { const bars = newClip('solid', { trackId: tFX.id, start: 0, duration: total, name: 'Letterbox' }); bars.solid.color = '#000000'; const m = newEffect('mask'); m.data.shape = 'rect'; m.data.invert = true; m.params.w.v = 100; m.params.h.v = 76; m.params.feather.v = 0; bars.effects.push(m); const tLB = newTrack('video', 'LB'); pp.tracks.splice(1, 0, tLB); bars.trackId = tLB.id; pp.clips[bars.id] = bars; }
    // titles
    const title = cfg.title;
    if (title && key !== 'tutorial') {
      const tc = newClip('text', { trackId: tT.id, start: key === 'cinematic' ? 0.8 : 0, duration: Math.min(key === 'cinematic' ? 3.5 : 2.2, total), name: 'AI Title', text: key === 'cinematic' ? { content: title, font: 'Playfair Display', size: 130, weight: 800, color: '#ffffff', shadow: 20, letterSpacing: 6, animIn: 'blur', animOut: 'fade', animDur: 0.9 } : { content: title, font: 'Montserrat', size: cfg.aspect === '9:16' ? 92 : 110, weight: 900, color: '#ffffff', stroke: '#000000', strokeWidth: 6, animIn: 'pop', animOut: 'zoom' } });
      if (cfg.aspect === '9:16') tc.props.y.v = -520;
      pp.clips[tc.id] = tc;
    }
    if (cfg.cta) { const cta = newClip('text', { trackId: tT.id, start: Math.max(0, total - 2.5), duration: 2.5, name: 'CTA', text: { content: cfg.cta, font: 'Poppins', size: 84, weight: 800, color: '#111111', bg: '#ffd400', bgOpacity: 100, animIn: 'bounce', animOut: 'fade' } }); cta.props.y.v = 300; pp.clips[cta.id] = cta; }
    if (cfg.lowerThird && talkers.length) { const lt = newClip('text', { trackId: tT.id, start: 1, duration: 4, name: 'Lower third', text: { content: 'Your Name\nTopic of this video', font: 'Poppins', size: 46, weight: 700, color: '#ffffff', bg: '#6c5ce7', bgOpacity: 92, align: 'left', animIn: 'slideLeft', animOut: 'fade' } }); lt.props.x.v = -560; lt.props.y.v = 360; pp.clips[lt.id] = lt; }
    // music
    if (music) {
      const mc = newClip('audio', { assetId: music.id, trackId: tA1.id, start: 0, duration: Math.min(music.duration, total), name: music.name });
      mc.audio.fadeIn = 0.3; mc.audio.fadeOut = Math.min(2, total / 4); mc.props.volume = P(key === 'tutorial' ? -8 : 0);
      pp.clips[mc.id] = mc;
      for (const b of beats) if (b <= total) pp.markers.push({ id: uid('mk'), time: b, type: 'beat', label: '', color: '#22d3ee' });
    }
    void tA2;
  });
  log(`Built ${picks.length || capTargets.length} shots · ${projectDuration(store.project).toFixed(1)}s`);
  // 7 · post passes (each their own undo step)
  if (key === 'tutorial') {
    const ids = Object.values(store.project.clips).filter((c) => c.type === 'video' && store.project.tracks.find((t) => t.id === c.trackId)?.name === 'V1').map((c) => c.id);
    const removed = await removeSilences(ids, { log });
    if (cfg.jumpZoom) jumpCutZooms();
    log(`Removed ${removed.toFixed(1)}s of silence`);
  }
  if (cfg.aspect !== '16:9') { await autoReframe(cfg.aspect, { log, keepAspect: true }); }
  if (music && (key === 'tutorial')) autoDuck({ amount: cfg.musicDuck, log });
  if (cfg.captions && cfg.captions !== false) {
    const targets = Object.values(store.project.clips).filter((c) => c.type === 'video' && clipHasAudio(store.project, c) && store.project.assets[c.assetId]?.audioAnalysis?.hasSpeechLike);
    if (targets.length) { log('Generating captions…'); try { await autoCaptions(targets.map((c) => c.id), { style: cfg.capStyle, log }); } catch (e) { log('Captions skipped: ' + e.message); } }
    else log('No speech detected — captions skipped.');
  }
  progress(1);
  return { preset: key };
}

function jumpCutZooms() {
  store.commit('Jump-cut zooms', (p) => {
    const v1 = p.tracks.find((t) => t.name === 'V1'); if (!v1) return;
    trackClips(p, v1.id).forEach((c, i) => { if (i % 2 === 1) { c.props.scaleX = P(112); c.fit = 'fill'; } });
  });
}

// ── silence & filler removal ─────────────────────────────────────────
/** Copy the keyframes of `from` that fall in clip-local [o0,o1] onto piece `to`, re-timed by `factor`
 *  (new local = (t - o0) * factor), with boundary keys so animated values stay continuous. */
export function sliceKeys(from, to, o0, o1, factor = 1) {
  for (const [k, pr] of Object.entries(from.props)) {
    if (k === 'speed' || !pr.k?.length) { if (k !== 'speed') to.props[k].k = []; continue; }
    const v0 = val(pr, o0), v1 = val(pr, o1), dur = (o1 - o0) * factor;
    const inner = pr.k.filter((q) => q.t > o0 + 1e-3 && q.t < o1 - 1e-3).map((q) => ({ ...q, t: (q.t - o0) * factor }));
    to.props[k] = { v: v0, k: [{ t: 0, v: v0, ease: 'linear' }, ...inner, { t: dur, v: v1, ease: 'linear' }] };
  }
}
/** Sync-lock ripple: remap clips on *other* tracks + markers through old→new timeline segments [o0,o1,n0,n1]. */
export function syncOthers(p, segs, oldEnd, delta, skipTracks) {
  if (!segs.length || Math.abs(delta) < 1e-6) return;
  const t0 = segs[0][0];
  const map = (t) => { if (t >= oldEnd - 1e-6) return t - delta; for (const [o0, o1, n0, n1] of segs) if (t >= o0 && t < o1) return n0 + ((t - o0) / (o1 - o0 || 1)) * (n1 - n0); return t; };
  for (const o of Object.values(p.clips)) if (!skipTracks.has(o.trackId) && o.start >= t0 - 1e-6) o.start = map(o.start);
  for (const m of p.markers || []) if (m.time >= t0 - 1e-6) m.time = map(m.time);
}
/** Cut `ranges` (source-time) out of clip; returns removed timeline seconds. Ripples the track. */
export function cutSourceRanges(p, clipId, ranges, pad = 0.06) {
  const c = p.clips[clipId]; if (!c) return 0;
  const sp = c.props.speed; if (sp.k?.length || c.reverse) return 0;
  const rate = Math.max(0.01, sp.v); const s0 = c.in, s1 = c.in + srcSpan(c);
  const keep = []; let cur = s0;
  for (let [a, b] of ranges.slice().sort((x, y) => x[0] - y[0])) {
    a += pad; b -= pad; if (b - a < 0.08) continue;
    if (b <= s0 || a >= s1) continue;
    if (a > cur) keep.push([cur, Math.min(a, s1)]);
    cur = Math.max(cur, b);
  }
  if (cur < s1) keep.push([cur, s1]);
  const kept = keep.filter(([a, b]) => b - a > 0.1);
  if (kept.length === 1 && Math.abs(kept[0][0] - s0) < 1e-3 && Math.abs(kept[0][1] - s1) < 1e-3) return 0;
  const origDur = c.duration; const linked = c.linkId ? Object.values(p.clips).filter((o) => o.id !== c.id && o.linkId === c.linkId) : [];
  const groups = [c, ...linked];
  let removed = 0;
  for (const g of groups) {
    const base = structuredClone(g); delete p.clips[g.id];
    let t = base.start; const newLink = {};
    kept.forEach(([a, b], i) => {
      const n = structuredClone(base); n.id = i === 0 ? base.id : uid('clp'); n.in = a; n.start = t; n.duration = (b - a) / rate;
      if (i > 0) { n.transitionIn = null; n.audio.fadeIn = 0.02; } if (i < kept.length - 1) n.audio.fadeOut = 0.02;
      if (base.linkId) n.linkId = i === 0 ? base.linkId : (newLink[i] ||= uid('lnk') + i);
      sliceKeys(base, n, (a - base.in) / rate, (b - base.in) / rate, 1);
      p.clips[n.id] = n; t += n.duration;
    });
    const newDur = t - base.start; removed = origDur - newDur;
    for (const o of trackClips(p, base.trackId)) if (o.start >= base.start + origDur - 1e-4) o.start -= removed;
  }
  // keep overlays (titles, captions, keystrokes, click FX, music cues) and markers in sync
  { const S = c.start, cin = c.in, segs = []; let cur = cin, nt = S;
    for (const [a, b] of kept) { if (a > cur) segs.push([S + (cur - cin) / rate, S + (a - cin) / rate, nt, nt]); segs.push([S + (a - cin) / rate, S + (b - cin) / rate, nt, nt + (b - a) / rate]); nt += (b - a) / rate; cur = b; }
    if (cur < s1) segs.push([S + (cur - cin) / rate, S + origDur, nt, nt]);
    syncOthers(p, segs, S + origDur, removed, new Set(groups.map((g) => g.trackId))); }
  // relink pieces across groups by index
  if (linked.length) {
    const byTrack = groups.map((g) => trackClips(p, g.trackId).filter((o) => o.start >= c.start - 1e-4 && o.start < c.start + origDur - removed - 1e-4));
    const n = Math.min(...byTrack.map((x) => x.length));
    for (let i = 0; i < n; i++) { const L = uid('lnk'); for (const tr of byTrack) tr[i].linkId = L; }
  }
  return removed;
}

export async function removeSilences(clipIds, { thresholdDb, minSilence = 0.45, log = () => {} } = {}) {
  const p = store.project; let total = 0;
  const clips = clipIds.map((id) => p.clips[id]).filter((c) => c && clipHasAudio(p, c));
  const work = [];
  for (const c of clips) {
    const a = p.assets[c.assetId];
    let an = a.audioAnalysis;
    if (!an || thresholdDb != null || minSilence !== 0.45) { const { analyzeAudio } = await import('./analysis.js'); an = await analyzeAudio(a, { thresholdDb, minSilence }); }
    if (an) work.push([c.id, an.silences]);
  }
  store.commit('Remove silences', (pp) => { for (const [id, sil] of work.sort((x, y) => pp.clips[y[0]].start - pp.clips[x[0]].start)) total += cutSourceRanges(pp, id, sil); });
  log(`Silence removal: −${total.toFixed(2)}s`);
  return total;
}

const FILLERS = new Set(['um', 'umm', 'uh', 'uhh', 'erm', 'er', 'ah', 'hmm', 'mm', 'like', 'basically', 'actually', 'literally']);
export async function removeFillers(clipIds, { log = () => {}, strict = false } = {}) {
  const p = store.project; const work = [];
  for (const id of clipIds) {
    const c = p.clips[id]; if (!c || !clipHasAudio(p, c)) continue;
    const words = await assetTranscript(p.assets[c.assetId], log, undefined, { from: c.in, to: c.in + srcSpan(c) });
    const ranges = [];
    words.forEach((w, i) => {
      const t = w.text.toLowerCase().replace(/[^a-z']/g, '');
      const isFiller = FILLERS.has(t) && (strict || !['like', 'basically', 'actually', 'literally'].includes(t));
      const youKnow = t === 'you' && words[i + 1] && words[i + 1].text.toLowerCase().replace(/[^a-z]/g, '') === 'know';
      if (isFiller) ranges.push([w.start - 0.02, w.end + 0.04]);
      if (youKnow) ranges.push([w.start - 0.02, words[i + 1].end + 0.04]);
    });
    if (ranges.length) work.push([id, ranges]);
    log(`${c.name}: ${ranges.length} filler(s) found`);
  }
  let total = 0;
  store.commit('Remove filler words', (pp) => { for (const [id, r] of work) total += cutSourceRanges(pp, id, r, -0.0); });
  return total;
}

// ── transcription & captions ─────────────────────────────────────────
const _tx = new Map();
/** Whisper word transcript for an asset (cached in memory + IndexedDB, outside the undo history).
 *  Long recordings are transcribed in 2-minute windows decoded on demand. */
export async function assetTranscript(asset, log = () => {}, model, { from = 0, to = Infinity, language } = {}) {
  const key = `transcript:${asset.id}:${whisperCacheTag(model)}${language ? ':' + language : ''}`;
  let rec = _tx.get(key) || (await storage.getMeta(key)) || (asset.transcript?.length ? { words: asset.transcript, covered: [[0, asset.duration || 1e9]] } : { words: [], covered: [] });
  _tx.set(key, rec);
  const dur = asset.duration || 0; to = Math.min(to, dur || to); if (!(to > from)) to = dur;
  const missing = gaps(rec.covered, from, to);
  if (missing.length) {
    const r = await ensureRuntime(asset); if (!r.audio && !asset.large) throw new Error('No audio in ' + asset.name);
    for (const [a, b] of missing) {
      for (let w0 = a; w0 < b - 0.05; w0 += 120) {
        const w1 = Math.min(b, w0 + 120); log(`Transcribing ${fmtT(w0)}–${fmtT(w1)}…`);
        let words;
        if (r.audio && !asset.large) words = (await transcribe(r.audio, { from: w0, to: w1, model, language, onStatus: (s) => log(s) })).map((w) => ({ ...w, start: w.start + w0, end: w.end + w0 }));
        else { const { demuxerFor } = await import('../engine/longmedia.js'); const { decodeAudioRange } = await import('../engine/demux.js'); const dm = await demuxerFor(asset); const { sampleRate, channels } = await decodeAudioRange(dm, w0, w1); const buf = new AudioBuffer({ length: channels[0].length, numberOfChannels: channels.length, sampleRate }); channels.forEach((c, i) => buf.copyToChannel(c, i)); words = (await transcribe(buf, { model, language, onStatus: (s) => log(s) })).map((w) => ({ ...w, start: w.start + w0, end: w.end + w0 })); }
        rec.words = rec.words.filter((w) => w.start < w0 || w.start >= w1).concat(words).sort((x, y) => x.start - y.start);
        rec.covered = mergeIv([...rec.covered, [w0, w1]]);
        await storage.setMeta(key, rec);
      }
    }
  }
  return rec.words.filter((w) => w.end > from - 0.01 && w.start < to + 0.01);
}
const fmtT = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
function mergeIv(iv) { iv.sort((a, b) => a[0] - b[0]); const o = []; for (const r of iv) { const l = o[o.length - 1]; if (l && r[0] <= l[1] + 0.01) l[1] = Math.max(l[1], r[1]); else o.push([...r]); } return o; }
function gaps(cov, a, b) { const out = []; let cur = a; for (const [x, y] of mergeIv(cov.map((c) => [...c]))) { if (y <= cur) continue; if (x > cur) out.push([cur, Math.min(x, b)]); cur = Math.max(cur, y); if (cur >= b) break; } if (cur < b - 0.05) out.push([cur, b]); return out.filter(([x, y]) => y - x > 0.05); }

export async function autoCaptions(clipIds, { style = 'highlight', model, language, log = () => {}, fallback = true } = {}) {
  const p = store.project;
  const clips = clipIds.map((id) => p.clips[id]).filter((c) => c && clipHasAudio(p, c)).sort((a, b) => a.start - b.start);
  if (!clips.length) throw new Error('Select clips with audio (or leave empty to caption all dialogue).');
  const words = []; let usedFallback = false;
  for (const c of clips) {
    const a = p.assets[c.assetId]; let tw;
    try { tw = await assetTranscript(a, log, model, { from: Math.max(0, c.in - 0.5), to: c.in + srcSpan(c) + 0.5, language }); }
    catch (e) {
      if (!fallback) throw e;
      log(`Speech model unavailable (${e.message}). Creating editable placeholder captions from speech regions.`);
      usedFallback = true;
      const an = a.audioAnalysis || (await getAnalysis(store, a, 'audio'));
      tw = []; for (const [s, e2] of an?.speech || []) { for (let t = s; t < e2 - 0.2; t += 0.45) tw.push({ text: '•••', start: t, end: Math.min(e2, t + 0.42) }); }
    }
    const span = srcSpan(c), rate = Math.max(0.01, c.props.speed.v);
    for (const w of tw) if (w.start >= c.in - 0.05 && w.end <= c.in + span + 0.05) words.push({ text: w.text, start: c.start + (w.start - c.in) / rate, end: c.start + (w.end - c.in) / rate });
  }
  if (!words.length) throw new Error('No speech found in the selected clips.');
  store.commit('Auto captions', (pp) => {
    let tr = pp.tracks.find((t) => t.kind === 'text' && t.name.startsWith('CC'));
    if (!tr) { tr = newTrack('text', 'CC'); pp.tracks.unshift(tr); }
    for (const c of trackClips(pp, tr.id)) delete pp.clips[c.id];
    const t0 = Math.max(0, words[0].start - 0.1), t1 = words[words.length - 1].end + 0.3;
    const W = pp.settings.width, H = pp.settings.height;
    const cap = newClip('caption', { trackId: tr.id, start: t0, duration: t1 - t0, name: 'Captions', caption: { style, words: words.map((w) => ({ text: w.text, start: w.start - t0, end: w.end - t0 })) }, text: { size: Math.round(Math.min(W, H) * 0.075), animIn: 'none', animOut: 'none' } });
    cap.props.y.v = H > W ? H * 0.18 : H * 0.34;
    pp.clips[cap.id] = cap;
  });
  log(`Captions: ${words.length} words${usedFallback ? ' (placeholders — edit text in the Inspector)' : ''}`);
  return words.length;
}

// ── beats, reframe, ducking, stems ───────────────────────────────────
export async function detectBeats(assetId, { log = () => {} } = {}) {
  const p = store.project; const a = p.assets[assetId]; if (!a) throw new Error('Pick an audio asset');
  const an = await getAnalysis(store, a, 'audio'); if (!an?.beats?.length) throw new Error('No beats detected');
  const clip = Object.values(p.clips).find((c) => c.assetId === assetId && (c.type === 'audio' || c.type === 'video'));
  const off = clip ? clip.start - clip.in : 0;
  store.commit('Beat markers', (pp) => {
    pp.markers = pp.markers.filter((m) => m.type !== 'beat');
    for (const b of an.beats) { const t = b + off; if (t >= 0 && (!clip || (t >= clip.start && t <= clipEnd(clip)))) pp.markers.push({ id: uid('mk'), time: Math.round(t * 1000) / 1000, type: 'beat', label: '', color: '#22d3ee' }); }
  });
  log(`${an.bpm} BPM · ${an.beats.length} beat markers`);
  return an;
}

/** Snap main-track cut points to the nearest beat (ripple). */
export function snapCutsToBeats() {
  const p = store.project; const beats = p.markers.filter((m) => m.type === 'beat').map((m) => m.time);
  if (!beats.length) throw new Error('Detect beats first');
  const main = p.tracks.filter((t) => t.kind === 'video').slice(-1)[0];
  store.commit('Snap cuts to beats', (pp) => {
    const cs = trackClips(pp, main.id); let t = cs[0]?.start || 0;
    for (const c of cs) {
      c.start = t; const end = t + c.duration;
      const nb = beats.reduce((best, b) => (Math.abs(b - end) < Math.abs(best - end) ? b : best), beats[0]);
      const nd = nb - t; const md = c.type === 'image' ? Infinity : (pp.assets[c.assetId]?.duration - c.in) / Math.max(0.01, c.props.speed.v);
      if (nd > 0.2 && nd <= md) c.duration = nd;
      t = c.start + c.duration;
    }
  });
}

export async function autoReframe(aspect, { log = () => {}, keepAspect = false } = {}) {
  const p = store.project;
  if (!keepAspect || p.settings.aspect !== aspect) { const [w, h] = ASPECTS[aspect]; store.commit(`Aspect ${aspect}`, (pp) => { pp.settings.aspect = aspect; pp.settings.width = w; pp.settings.height = h; }); }
  const W = store.project.settings.width, H = store.project.settings.height;
  const clips = Object.values(store.project.clips).filter((c) => c.type === 'video' || c.type === 'image');
  const plans = [];
  for (const c of clips) {
    const a = store.project.assets[c.assetId]; if (!a) continue;
    const [fs] = fitScale(a.width, a.height, W, H, 'fill');
    const overX = Math.max(0, (a.width * fs - W) / 2), overY = Math.max(0, (a.height * fs - H) / 2);
    let keys = [];
    if (a.kind === 'video') {
      const an = await getAnalysis(store, a, 'video');
      if (an?.samples?.length) {
        const span = srcSpan(c); const step = Math.max(0.5, c.duration / 12);
        let smx = null, smy = null;
        for (let lt = 0; lt <= c.duration + 1e-3; lt += step) {
          const st = srcTime(c, Math.min(lt, c.duration));
          const near = an.samples.filter((s) => Math.abs(s.t - st) < 0.9);
          const cx = near.length ? near.reduce((q, s) => q + s.cx, 0) / near.length : 0.5, cy = near.length ? near.reduce((q, s) => q + s.cy, 0) / near.length : 0.5;
          smx = smx == null ? cx : smx * 0.6 + cx * 0.4; smy = smy == null ? cy : smy * 0.6 + cy * 0.4;
          keys.push({ t: Math.min(lt, c.duration), x: clamp((0.5 - smx) * a.width * fs, -overX, overX), y: clamp((0.5 - smy) * a.height * fs, -overY, overY) });
        }
        void span;
      }
    }
    plans.push({ id: c.id, keys });
  }
  store.commit(`Auto-reframe ${aspect}`, (pp) => {
    for (const { id, keys } of plans) {
      const c = pp.clips[id]; if (!c) continue;
      c.fit = 'fill';
      if (keys.length > 1) {
        c.props.x = P(0); c.props.y = P(0);
        for (const k of keys) { addKey(c.props.x, k.t, Math.round(k.x), 'easeInOut'); if (Math.abs(k.y) > 1) addKey(c.props.y, k.t, Math.round(k.y), 'easeInOut'); }
        if (!c.props.y.k.length) c.props.y = P(0);
      }
    }
  });
  log(`Reframed ${plans.length} clip(s) to ${aspect} with subject tracking`);
}

/** Generate volume keyframes on music clips under dialogue (editable rubber band). */
export function autoDuck({ amount = -15, attack = 0.25, release = 0.5, musicIds, log = () => {} } = {}) {
  const p = store.project;
  const music = (musicIds ? musicIds.map((id) => p.clips[id]) : Object.values(p.clips).filter((c) => c.type === 'audio' && (c.audio.stem === 'music' || !p.assets[c.assetId]?.audioAnalysis?.hasSpeechLike))).filter(Boolean);
  const dialog = Object.values(p.clips).filter((c) => clipHasAudio(p, c) && !music.includes(c) && !c.audio.muted && (p.assets[c.assetId]?.audioAnalysis?.speech || c.audio.stem === 'vocals'));
  if (!music.length) throw new Error('No music clips found (audio clips without speech).');
  const iv = [];
  for (const c of dialog) {
    const an = p.assets[c.assetId]?.audioAnalysis; const rate = Math.max(0.01, c.props.speed.v); const span = srcSpan(c);
    for (const [s, e] of an?.speech || []) { const a = Math.max(s, c.in), b = Math.min(e, c.in + span); if (b > a) iv.push([c.start + (a - c.in) / rate, c.start + (b - c.in) / rate]); }
  }
  iv.sort((a, b) => a[0] - b[0]);
  const merged = []; for (const r of iv) { const l = merged[merged.length - 1]; if (l && r[0] - l[1] < 0.8) l[1] = Math.max(l[1], r[1]); else merged.push([...r]); }
  if (!merged.length) throw new Error('No dialogue detected to duck under.');
  store.commit('Auto-duck music', (pp) => {
    for (const m0 of music) {
      const m = pp.clips[m0.id]; const base = m.props.volume.k?.length ? m.props.volume.k[0].v : m.props.volume.v; const low = base + amount;
      const keys = [{ t: 0, v: base, ease: 'linear' }];
      for (const [s, e] of merged) {
        const ls = s - m.start, le = e - m.start; if (le < 0 || ls > m.duration) continue;
        keys.push({ t: clamp(ls - attack, 0, m.duration), v: base, ease: 'easeInOut' }, { t: clamp(ls, 0, m.duration), v: low, ease: 'linear' }, { t: clamp(le, 0, m.duration), v: low, ease: 'easeInOut' }, { t: clamp(le + release, 0, m.duration), v: base, ease: 'linear' });
      }
      keys.sort((a, b) => a.t - b.t);
      const dedup = []; for (const k of keys) { const l = dedup[dedup.length - 1]; if (l && Math.abs(l.t - k.t) < 0.02) { l.v = Math.min(l.v, k.v); } else dedup.push(k); }
      m.props.volume = { v: base, k: dedup };
    }
  });
  log(`Ducked ${music.length} music clip(s) under ${merged.length} dialogue region(s) by ${amount} dB`);
}

export function stemSplit(clipId, stems = ['vocals', 'music']) {
  const p = store.project; const c = p.clips[clipId];
  if (!c || !clipHasAudio(p, c)) throw new Error('Select a clip with audio');
  store.commit('Stem separation', (pp) => {
    const src = pp.clips[clipId]; const link = src.linkId || uid('lnk'); src.linkId = link;
    if (src.type === 'video') src.audio.detached = true; else src.audio.muted = true;
    for (const s of stems) {
      const tr = addTrackTo(pp, 'audio'); tr.name = s === 'vocals' ? 'VOX' : s === 'music' ? 'MUS' : 'SFX';
      const n = newClip('audio', { assetId: src.assetId, trackId: tr.id, start: src.start, duration: src.duration, in: src.in, name: `${src.name} · ${s}` });
      n.props.speed = structuredClone(src.props.speed); n.reverse = src.reverse; n.audio.stem = s; n.linkId = link;
      pp.clips[n.id] = n;
    }
  });
}

// ── suggestions ──────────────────────────────────────────────────────
export function suggestions() {
  const p = store.project, out = [];
  const main = p.tracks.filter((t) => t.kind === 'video').slice(-1)[0];
  const mainClips = main ? trackClips(p, main.id) : [];
  const hasCaptions = Object.values(p.clips).some((c) => c.type === 'caption');
  const music = Object.values(p.assets).find((a) => a.kind === 'audio' && !a.internal);
  const musicOnTl = Object.values(p.clips).some((c) => c.type === 'audio');
  const speechClips = Object.values(p.clips).filter((c) => clipHasAudio(p, c) && p.assets[c.assetId]?.audioAnalysis?.hasSpeechLike);
  if (speechClips.length && !hasCaptions) out.push({ icon: '💬', text: 'Speech detected — add animated word-by-word captions.', label: 'Caption', apply: (log) => autoCaptions(speechClips.map((c) => c.id), { log }) });
  if (music && !musicOnTl) out.push({ icon: '🎵', text: `Add “${music.name}” as background music, trimmed to the edit with a fade-out.`, label: 'Add music', apply: () => {
    store.commit('Add music', (pp) => { let tr = pp.tracks.find((t) => t.kind === 'audio'); if (!tr) tr = addTrackTo(pp, 'audio'); const d = Math.min(music.duration, projectDuration(pp) || music.duration); const c = newClip('audio', { assetId: music.id, trackId: tr.id, start: 0, duration: d, name: music.name }); c.audio.fadeOut = Math.min(2, d / 4); pp.clips[c.id] = c; resolveOverlap(pp, c); });
  } });
  if (music && musicOnTl && speechClips.length) out.push({ icon: '🔉', text: 'Music plays under dialogue — auto-duck it by 15 dB (editable envelope).', label: 'Duck', apply: (log) => autoDuck({ log }) });
  if (musicOnTl && !p.markers.some((m) => m.type === 'beat') && music) out.push({ icon: '🥁', text: 'Detect beats and add snap markers for beat-synced cutting.', label: 'Beats', apply: (log) => detectBeats(music.id, { log }) });
  if (p.markers.some((m) => m.type === 'beat') && mainClips.length > 2) out.push({ icon: '🧲', text: 'Snap main-track cuts to the nearest beat.', label: 'Snap', apply: () => snapCutsToBeats() });
  for (let i = 1; i < mainClips.length; i++) {
    const a = mainClips[i - 1], b = mainClips[i];
    if (!b.transitionIn && a.assetId !== b.assetId && Math.abs(clipEnd(a) - b.start) < 0.05) { out.push({ icon: '⇄', text: `Smooth the cut at ${b.start.toFixed(1)}s between different sources with a cross dissolve.`, label: 'Add', apply: () => store.commit('Add transition', (pp) => (pp.clips[b.id].transitionIn = { type: 'dissolve', duration: Math.min(0.5, b.duration / 2) })) }); if (out.length > 7) break; }
  }
  const long = mainClips.filter((c) => c.type === 'video' && c.duration > 7);
  const brollSrc = Object.values(p.assets).filter((a) => a.kind !== 'audio' && !a.internal && !long.some((c) => c.assetId === a.id));
  if (long.length && brollSrc.length) out.push({ icon: '🎞', text: `${long.length} long shot(s) — cover the middle with B-roll from “${brollSrc[0].name}”.`, label: 'B-roll', apply: () => {
    store.commit('Add B-roll', (pp) => { let tr = pp.tracks.find((t) => t.kind === 'video' && t.id !== main.id); if (!tr) tr = addTrackTo(pp, 'video'); long.forEach((c, i) => { const a = brollSrc[i % brollSrc.length]; const an = a.videoAnalysis; const best = an?.shots?.sort((x, y) => y.score - x.score)[0]; const d = Math.min(3, c.duration / 3); const n = newClip(a.kind, { assetId: a.id, trackId: tr.id, start: c.start + c.duration / 2 - d / 2, duration: d, in: best ? clamp(best.s, 0, Math.max(0, a.duration - d)) : 0, name: a.name + ' (B-roll)' }); n.fit = 'fill'; n.audio.muted = true; n.transitionIn = { type: 'dissolve', duration: 0.25 }; pp.clips[n.id] = n; resolveOverlap(pp, n); }); });
  } });
  const ungraded = mainClips.filter((c) => !c.effects.some((f) => f.type === 'color' || f.type === 'lut'));
  if (ungraded.length && !Object.values(p.clips).some((c) => c.type === 'adjustment')) out.push({ icon: '🎨', text: 'No grade yet — add a cinematic look on an adjustment layer.', label: 'Grade', apply: () => {
    store.commit('Add look', (pp) => { let tr = pp.tracks.find((t) => t.kind === 'adjustment'); if (!tr) { tr = newTrack('adjustment', 'FX1'); pp.tracks.unshift(tr); } const c = newClip('adjustment', { trackId: tr.id, start: 0, duration: projectDuration(pp), name: 'Look' }); const l = newEffect('lut'); l.params.intensity.v = 65; c.effects.push(l, newEffect('vignette')); pp.clips[c.id] = c; });
  } });
  if (!out.length) out.push({ icon: '✅', text: 'Looking good! No suggestions right now.', label: null });
  return out;
}

// ── background removal ───────────────────────────────────────────────
export async function removeBackgroundFor(target, { log = () => {}, docId } = {}) {
  const p = store.project;
  const clip = docId ? p.imageDocs[docId].layers.find((l) => l.id === target) : p.clips[target];
  if (!clip || clip.type !== 'image') throw new Error('Select an image clip/layer (use Chroma Key for video).');
  const r = await ensureRuntime(p.assets[clip.assetId]);
  const { matte: m, method } = await matte(r.img, { onStatus: log });
  const a = await assetFromCanvas(m, `${clip.name}-matte.png`, { internal: true });
  store.commit('AI background removal', (pp) => {
    pp.assets[a.id] = a;
    const c = docId ? pp.imageDocs[docId].layers.find((l) => l.id === target) : pp.clips[target];
    let fx = c.effects.find((f) => f.type === 'cutout');
    if (!fx) { fx = newEffect('cutout'); c.effects.unshift(fx); }
    fx.data.matteAssetId = a.id; fx.enabled = true;
  });
  log(`Background removed (${method}). Toggle/delete the “AI Cutout” effect to revert.`);
}
export { runtime, val };
