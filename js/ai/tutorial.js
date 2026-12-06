// Tutorial / screen-recording tools: activity-based auto-zoom that follows the cursor,
// click ripples, keystroke overlays, dead-time speed-up, sensitive-info redaction,
// transcript-driven editing and automatic chapters / step titles.
import { store } from '../core/store.js';
import { uid, clamp, canvas } from '../core/util.js';
import { P, addKey, val } from '../core/keyframes.js';
import { newClip, newTrack, newEffect, trackClips, srcSpan, fitScale, clipHasAudio } from '../core/model.js';
import { TEXT_PRESETS } from '../core/defs.js';
import { runAnalysis } from '../engine/longmedia.js';
import { ensureRuntime, seekExact } from '../engine/media.js';
import { recognizeLines, findSensitive, SENSITIVE } from './ocr.js';
import { assetTranscript, cutSourceRanges, syncOthers, sliceKeys } from './ai.js';
import { sfxAsset } from './sfx.js';
import { HOP } from './features.js';

const videoClips = (ids) => (ids?.length ? ids.map((id) => store.project.clips[id]) : Object.values(store.project.clips)).filter((c) => c && c.type === 'video');
const fmtT = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
function textTrack(p, name = 'T1') { let t = p.tracks.find((x) => x.name === name); if (!t) { t = newTrack('text', name); p.tracks.unshift(t); } return t; }

// ── screen analysis + auto-zoom ──────────────────────────────────────
export async function screenAnalysis(asset, { onProgress, restart } = {}) {
  const an = await runAnalysis(asset, { mode: 'screen', restart, onProgress });
  if (!an?.screen) throw new Error('Screen analysis produced no data');
  return an.screen;
}

/** Zoom keyframes that follow clicks, typing and UI activity (Screen-Studio-style). */
export async function autoZoom(clipIds, { maxZoom = 2.0, minZoom = 1.4, lead = 0.45, hold = 1.0, ease = 0.6, clickSound = false, ripples = true, log = () => {}, onProgress } = {}) {
  const clips = videoClips(clipIds); if (!clips.length) throw new Error('Select a screen-recording clip (or add one to the timeline)');
  const plans = []; let nClicks = 0;
  for (const c of clips) {
    const a = store.project.assets[c.assetId]; log(`Tracking cursor & activity: ${a.name}`);
    const sc = await screenAnalysis(a, { onProgress });
    const s0 = c.in, s1 = c.in + srcSpan(c);
    const ev = [
      ...sc.clicks.map((k) => ({ t: k.t, x: k.x - 0.06, y: k.y - 0.05, w: 0.12, h: 0.1, strong: 2, click: k })),
      ...sc.typing.map((k) => ({ t: k.t0, t1: k.t1, x: k.x, y: k.y, w: k.w, h: k.h, strong: 2 })),
      ...sc.events.filter((e) => e.kind === 'activity' && e.area < 0.2 && e.area > 0.003).map((e) => ({ t: e.t, x: e.x, y: e.y, w: e.w, h: e.h, strong: 0.5 })),
    ].filter((e) => e.t >= s0 && e.t <= s1).sort((x, y) => x.t - y.t);
    const clusters = [];
    for (const e of ev) {
      const L = clusters[clusters.length - 1]; const cx = e.x + e.w / 2, cy = e.y + e.h / 2;
      if (L && e.t - L.t1 < 2.2 && Math.hypot(cx - (L.x0 + L.x1) / 2, cy - (L.y0 + L.y1) / 2) < 0.32) { L.t1 = Math.max(L.t1, e.t1 || e.t); L.x0 = Math.min(L.x0, e.x); L.y0 = Math.min(L.y0, e.y); L.x1 = Math.max(L.x1, e.x + e.w); L.y1 = Math.max(L.y1, e.y + e.h); L.str += e.strong; L.pts.push({ t: e.t, cx, cy }); }
      else clusters.push({ t0: e.t, t1: e.t1 || e.t, x0: e.x, y0: e.y, x1: e.x + e.w, y1: e.y + e.h, str: e.strong, pts: [{ t: e.t, cx, cy }] });
    }
    const keep = clusters.filter((k) => k.str >= 1.5);
    const segs = [];
    for (const k of keep) { const L = segs[segs.length - 1]; if (L && k.t0 - lead - (L.t1 + hold) < 1.2) { L.t1 = k.t1; L.parts.push(k); } else segs.push({ t0: k.t0, t1: k.t1, parts: [k] }); }
    plans.push({ id: c.id, segs, clicks: sc.clicks.filter((k) => k.t >= s0 && k.t <= s1) });
    nClicks += plans[plans.length - 1].clicks.length;
  }
  const W = store.project.settings.width, H = store.project.settings.height;
  const click = clickSound ? await sfxAsset('click') : null;
  store.commit('Auto-zoom', (p) => {
    for (const { id, segs, clicks } of plans) {
      const c = p.clips[id]; const a = p.assets[c.assetId]; const sp = Math.max(0.01, c.props.speed.v);
      const fit = fitScale(a.width, a.height, W, H, c.fit)[0]; const base = c.props.scaleX.k?.length ? 100 : c.props.scaleX.v;
      const lt = (st) => clamp((st - c.in) / sp, 0, c.duration);
      const pos = (u, v, z) => { const sw = a.width * fit * (z / 100), sh = a.height * fit * (z / 100); return [clamp(-(u - 0.5) * sw, -Math.max(0, (sw - W) / 2), Math.max(0, (sw - W) / 2)), clamp(-(v - 0.5) * sh, -Math.max(0, (sh - H) / 2), Math.max(0, (sh - H) / 2))]; };
      c.props.scaleX = P(base); c.props.x = P(0); c.props.y = P(0); c.uniform = true;
      const key = (t, z, x, y, e = 'easeInOut') => { addKey(c.props.scaleX, t, Math.round(z * 10) / 10, e); addKey(c.props.x, t, Math.round(x), e); addKey(c.props.y, t, Math.round(y), e); };
      key(0, base, 0, 0);
      for (const sg of segs) {
        const zIn = lt(sg.t0 - lead), zOut = lt(sg.t1 + hold);
        if (zIn > 0) key(Math.max(0, zIn - ease), base, 0, 0);
        sg.parts.forEach((k, i) => {
          const bw = k.x1 - k.x0 + 0.1, bh = k.y1 - k.y0 + 0.1; const z = base * clamp(Math.min(0.9 / bw, 0.9 / bh), minZoom, maxZoom);
          const u = clamp((k.x0 + k.x1) / 2, 0, 1), v = clamp((k.y0 + k.y1) / 2, 0, 1); const [x, y] = pos(u, v, z);
          key(i === 0 ? Math.max(0.001, zIn) : lt(k.t0 - lead), z, x, y);
          if (k.t1 - k.t0 > 1.5) { const last = k.pts[k.pts.length - 1]; const [x2, y2] = pos(clamp(last.cx, 0, 1), clamp(last.cy, 0, 1), z); key(lt(k.t1), z, x2, y2); }
        });
        if (zOut < c.duration) key(Math.min(c.duration, zOut + ease), base, 0, 0);
      }
      for (const pr of [c.props.scaleX, c.props.x, c.props.y]) { pr.k.sort((x, y) => x.t - y.t); pr.k = pr.k.filter((k, i, arr) => i === 0 || k.t - arr[i - 1].t > 0.02); }
      if (ripples || click) for (const k of clicks) {
        const t = c.start + lt(k.t); const tr = textTrack(p, 'FX');
        const z = val(c.props.scaleX, lt(k.t)) / 100, ox = val(c.props.x, lt(k.t)), oy = val(c.props.y, lt(k.t));
        const X = (k.x - 0.5) * a.width * fit * z + ox, Y = (k.y - 0.5) * a.height * fit * z + oy;
        if (ripples) { const r = newClip('shape', { trackId: tr.id, start: t, duration: 0.55, name: 'Click', shape: { kind: 'ring', fill: '#ffd400', stroke: '#ffd400', strokeWidth: 10, w: 90, h: 90 } }); r.props.x.v = X; r.props.y.v = Y; addKey(r.props.scaleX, 0, 35, 'easeOut'); addKey(r.props.scaleX, 0.55, 140); addKey(r.props.opacity, 0, 100, 'easeIn'); addKey(r.props.opacity, 0.55, 0); p.clips[r.id] = r; }
        if (click) { let at = p.tracks.find((x) => x.kind === 'audio' && x.name === 'SFX'); if (!at) { at = newTrack('audio', 'SFX'); p.tracks.push(at); } const s = newClip('audio', { assetId: click.id, trackId: at.id, start: t, duration: 0.08, name: 'Click' }); s.props.volume = P(-6); p.clips[s.id] = s; }
      }
    }
  });
  const nz = plans.reduce((n, pl) => n + pl.segs.length, 0);
  log(`Auto-zoom: ${nz} zoom segment(s), ${nClicks} click(s)`);
  return { zooms: nz, clicks: nClicks };
}

// ── dead-time speed-up ───────────────────────────────────────────────
/** Re-time source ranges of a clip to `speed` (ripple). Returns timeline seconds saved. */
export function respeedRanges(p, clipId, ranges, speed, { mute = true, badge = true } = {}) {
  const c = p.clips[clipId]; if (!c || c.props.speed.k?.length || c.reverse) return 0;
  const rate = Math.max(0.01, c.props.speed.v); const s0 = c.in, s1 = c.in + srcSpan(c);
  const pieces = []; let cur = s0;
  for (const [a, b] of ranges.slice().sort((x, y) => x[0] - y[0])) { const A = Math.max(a, s0), B = Math.min(b, s1); if (B - A < 0.5 || A < cur) continue; if (A > cur) pieces.push([cur, A, rate]); pieces.push([A, B, speed]); cur = B; }
  if (cur < s1) pieces.push([cur, s1, rate]);
  if (!pieces.some((x) => x[2] !== rate)) return 0;
  const linked = c.linkId ? Object.values(p.clips).filter((o) => o.id !== c.id && o.linkId === c.linkId) : [];
  const origDur = c.duration, S = c.start; let saved = 0; const tt = textTrack(p, 'T1');
  const badgeIds = new Set();
  for (const g of [c, ...linked]) {
    const base = structuredClone(g); delete p.clips[g.id]; let t = base.start;
    pieces.forEach(([a, b, sp], i) => {
      const n = structuredClone(base); n.id = i === 0 ? base.id : uid('clp'); n.in = a; n.start = t; n.duration = (b - a) / sp; n.props.speed = P(sp);
      sliceKeys(base, n, (a - base.in) / rate, (b - base.in) / rate, rate / sp);
      if (i > 0) n.transitionIn = null; if (base.linkId) n.linkId = base.linkId + ':' + i;
      if (sp !== rate) { if (mute) n.audio.muted = true; if (badge && g === c) { const b2 = newClip('text', { trackId: tt.id, start: t, duration: n.duration, name: `⏩ ${speed}×`, text: { ...structuredClone(TEXT_PRESETS.speedBadge.text), content: `⏩ ${speed}×` } }); b2.props.x.v = p.settings.width * 0.36; b2.props.y.v = -p.settings.height * 0.39; p.clips[b2.id] = b2; badgeIds.add(b2.id); } }
      p.clips[n.id] = n; t += n.duration;
    });
    saved = origDur - (t - base.start);
    for (const o of trackClips(p, base.trackId)) if (o.start >= base.start + origDur - 1e-4) o.start -= saved;
  }
  // sync-lock other tracks (click FX, keystrokes, titles, markers); new badges are already placed
  const segs = []; let nt = S;
  for (const [a, b, sp] of pieces) { const o0 = S + (a - s0) / rate, o1 = S + (b - s0) / rate; segs.push([o0, o1, nt, nt + (b - a) / sp]); nt += (b - a) / sp; }
  const keep = new Map([...badgeIds].map((id) => [id, p.clips[id].start]));
  syncOthers(p, segs, S + origDur, saved, new Set([c.trackId, ...linked.map((l) => l.trackId)]));
  for (const [id, st] of keep) p.clips[id].start = st;
  return saved;
}
/** Speed up long stretches without speech (installs, loading, long typing). */
export async function speedUpDeadTime(clipIds, { minGap = 4, speed = 6, requireStatic = false, mute = true, badge = true, log = () => {}, onProgress } = {}) {
  const clips = videoClips(clipIds); if (!clips.length) throw new Error('No video clips');
  const work = [];
  for (const c of clips) {
    const a = store.project.assets[c.assetId]; log(`Finding dead time: ${a.name}`);
    const an = await runAnalysis(a, { mode: 'highlight', onProgress });
    const v = an.audio?.voice; if (!v?.length) { log('  (no audio track — skipped)'); continue; }
    const sorted = Float32Array.from(v).sort(); const floor = sorted[Math.floor(v.length * 0.1)], peak = sorted[Math.floor(v.length * 0.95)];
    const thr = Math.max(floor + 9, peak - 26); const quiet = []; let st = null;
    const motionAt = (t) => { const V = an.video; if (!V?.t?.length) return 0; let i = 0; while (i < V.t.length - 1 && V.t[i] < t) i++; return V.motion[i]; };
    for (let i = 0; i <= v.length; i++) {
      const q = i < v.length && v[i] < thr && (!requireStatic || motionAt(i * HOP) < 0.01);
      if (q && st == null) st = i; else if (!q && st != null) { if ((i - st) * HOP >= minGap) quiet.push([st * HOP + 0.6, i * HOP - 0.4]); st = null; }
    }
    if (quiet.length) work.push([c.id, quiet]); log(`  ${quiet.length} stretch(es), ${quiet.reduce((s, [x, y]) => s + y - x, 0).toFixed(1)}s`);
  }
  let saved = 0;
  store.commit('Speed up dead time', (p) => { for (const [id, r] of work.sort((x, y) => p.clips[y[0]].start - p.clips[x[0]].start)) saved += respeedRanges(p, id, r, speed, { mute, badge }); });
  log(`Saved ${saved.toFixed(1)}s`); return saved;
}

// ── keystroke overlays ───────────────────────────────────────────────
export function addKeystroke(keys, at = store.ui.time, dur = 1.6) {
  store.commit('Keystroke overlay', (p) => {
    const tr = textTrack(p, 'KEYS'); const t = newClip('text', { trackId: tr.id, start: at, duration: dur, name: keys, text: { ...structuredClone(TEXT_PRESETS.keys.text), content: keys } });
    t.props.y.v = p.settings.height * 0.38; p.clips[t.id] = t;
  });
}
/** Import a keystroke log: CSV "time,keys", JSON [{t,keys}], or lines "00:01:23.4 Ctrl+C". offset aligns log → timeline. */
export function importKeystrokeLog(text, offset = 0) {
  const items = []; const tx = text.trim();
  try { const j = JSON.parse(tx); for (const e of Array.isArray(j) ? j : j.events || []) items.push({ t: Number(e.t ?? e.time ?? e.timestamp), keys: String(e.keys ?? e.key ?? e.combo) }); } catch {
    for (const line of tx.split(/\r?\n/)) {
      const m = line.match(/^\s*(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)\s*[,;\t ]\s*(.+)$/) || line.match(/^\s*(\d+(?:\.\d+)?)\s*[,;\t]\s*(.+)$/);
      if (!m) continue; if (m.length === 5) items.push({ t: (+m[1] || 0) * 3600 + +m[2] * 60 + +m[3], keys: m[4].trim() }); else items.push({ t: +m[1], keys: m[2].trim() });
    }
  }
  const merged = []; for (const it of items.filter((x) => isFinite(x.t) && x.keys).sort((a, b) => a.t - b.t)) { const L = merged[merged.length - 1]; if (L && it.t - L.t1 < 0.6 && L.keys.length < 40) { L.keys += '   ' + it.keys; L.t1 = it.t; } else merged.push({ t: it.t, t1: it.t, keys: it.keys }); }
  store.commit('Import keystrokes', (p) => {
    const tr = textTrack(p, 'KEYS');
    for (const k of merged) { const c = newClip('text', { trackId: tr.id, start: Math.max(0, k.t + offset), duration: Math.max(1.2, k.t1 - k.t + 1.0), name: k.keys, text: { ...structuredClone(TEXT_PRESETS.keys.text), content: k.keys } }); c.props.y.v = p.settings.height * 0.38; p.clips[c.id] = c; }
  });
  return merged.length;
}

// ── sensitive-info redaction (OCR) ───────────────────────────────────
export async function redactSensitive(clipIds, { every = 1, kinds = Object.keys(SENSITIVE), mode = 'pixelate', log = () => {}, onProgress = () => {}, signal } = {}) {
  const clips = videoClips(clipIds); if (!clips.length) throw new Error('Select a video clip');
  const results = [];
  for (const c of clips) {
    const a = store.project.assets[c.assetId]; const r = await ensureRuntime(a);
    const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.src = r.url;
    await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('Cannot decode video')); });
    const sc = Math.min(1, 1600 / v.videoWidth); const cv = canvas(Math.round(v.videoWidth * sc), Math.round(v.videoHeight * sc)); const cx = cv.getContext('2d', { willReadFrequently: true });
    const tiny = canvas(64, 36), tx = tiny.getContext('2d', { willReadFrequently: true }); let lastTiny = null, lastBoxes = [];
    const s0 = c.in, s1 = c.in + srcSpan(c); const regions = [];
    for (let t = s0; t < s1; t += every) {
      if (signal?.aborted) throw new Error('Cancelled');
      await seekExact(v, t); tx.drawImage(v, 0, 0, 64, 36); const d = tx.getImageData(0, 0, 64, 36).data;
      let diff = Infinity; if (lastTiny) { diff = 0; for (let i = 0; i < d.length; i += 4) diff += Math.abs(d[i] - lastTiny[i]) + Math.abs(d[i + 1] - lastTiny[i + 1]); diff /= 64 * 36 * 2 * 255; }
      let boxes = lastBoxes;
      if (diff > 0.004) { cx.drawImage(v, 0, 0, cv.width, cv.height); const lines = await recognizeLines(cv, { onStatus: log }); boxes = findSensitive(lines, kinds).map((b) => ({ ...b, x: b.x0 / cv.width, y: b.y0 / cv.height, w: (b.x1 - b.x0) / cv.width, h: (b.y1 - b.y0) / cv.height })); lastTiny = d; }
      lastBoxes = boxes;
      for (const b of boxes) {
        const o = regions.find((rg) => rg.t1 >= t - every * 1.5 && iou(rg, b) > 0.3);
        if (o) { o.t1 = t + every / 2; o.x = Math.min(o.x, b.x); o.y = Math.min(o.y, b.y); o.w = Math.max(o.x + o.w, b.x + b.w) - o.x; o.h = Math.max(o.y + o.h, b.y + b.h) - o.y; }
        else regions.push({ id: uid('rg'), t0: Math.max(s0, t - every / 2), t1: t + every / 2, x: b.x, y: b.y, w: b.w, h: b.h, label: `${SENSITIVE[b.kind].label}: ${b.text.slice(0, 4)}…` });
      }
      onProgress((t - s0) / (s1 - s0), `Scanning ${fmtT(t)} / ${fmtT(s1)} · ${regions.length} found`);
    }
    v.removeAttribute('src'); v.load();
    results.push([c.id, regions]); log(`${a.name}: ${regions.length} sensitive region(s)`);
  }
  store.commit('Redact sensitive info', (p) => { for (const [id, regs] of results) { if (!regs.length) continue; const c = p.clips[id]; let fx = c.effects.find((f) => f.type === 'redact'); if (!fx) { fx = newEffect('redact'); c.effects.push(fx); } fx.data.mode = mode; fx.data.regions = [...(fx.data.regions || []), ...regs]; } });
  return results.reduce((n, [, r]) => n + r.length, 0);
}
const iou = (a, b) => { const x0 = Math.max(a.x, b.x), y0 = Math.max(a.y, b.y), x1 = Math.min(a.x + a.w, b.x + b.w), y1 = Math.min(a.y + a.h, b.y + b.h); const i = Math.max(0, x1 - x0) * Math.max(0, y1 - y0); return i / (a.w * a.h + b.w * b.h - i || 1); };

// ── transcript editing ───────────────────────────────────────────────
/** Timeline transcript of the main dialogue clips → [{text,start,end,clipId,s0,s1}] (timeline secs). */
export async function timelineTranscript({ log = () => {}, model } = {}) {
  const p = store.project; const clips = Object.values(p.clips).filter((c) => clipHasAudio(p, c) && !c.audio.muted && c.audio.stem !== 'music' && (c.type === 'video' || (c.type === 'audio' && !p.assets[c.assetId]?.sfx))).sort((a, b) => a.start - b.start);
  const out = [];
  for (const c of clips) {
    if (c.props.speed.k?.length || c.reverse) continue;
    const a = p.assets[c.assetId]; const rate = Math.max(0.01, c.props.speed.v), span = srcSpan(c);
    const words = await assetTranscript(a, log, model, { from: c.in, to: c.in + span });
    for (const w of words) if (w.start >= c.in - 0.02 && w.end <= c.in + span + 0.05) out.push({ text: w.text, start: c.start + (w.start - c.in) / rate, end: c.start + (w.end - c.in) / rate, clipId: c.id, s0: w.start, s1: w.end });
  }
  // drop duplicates when a linked video+audio pair both carry the same dialogue
  return out.sort((a, b) => a.start - b.start).filter((w, i, arr) => i === 0 || !(Math.abs(w.start - arr[i - 1].start) < 0.05 && w.text === arr[i - 1].text));
}
/** Delete transcript words → ripple-cut the matching source ranges. */
export function cutWords(words) {
  const byClip = new Map(); for (const w of words) { if (!byClip.has(w.clipId)) byClip.set(w.clipId, []); byClip.get(w.clipId).push([w.s0 - 0.03, w.s1 + 0.03]); }
  let removed = 0;
  store.commit(`Cut ${words.length} word(s)`, (p) => {
    const order = [...byClip.keys()].sort((a, b) => (p.clips[b]?.start || 0) - (p.clips[a]?.start || 0));
    for (const id of order) { const rs = byClip.get(id).sort((a, b) => a[0] - b[0]); const merged = []; for (const r of rs) { const L = merged[merged.length - 1]; if (L && r[0] - L[1] < 0.25) L[1] = Math.max(L[1], r[1]); else merged.push([...r]); } removed += cutSourceRanges(p, id, merged, -0.0); }
  });
  return removed;
}

// ── chapters & step titles ───────────────────────────────────────────
const CUES = /^(step\s+\w+|first(ly)?|second(ly)?|third(ly)?|next|now|so now|okay so|ok so|alright|all right|moving on|let'?s|finally|lastly|to start|to begin|in this (part|section)|the next thing|after that)\b/i;
const STOP = new Set('the a an and or but so to of in on at for with is are was were be been it this that these those i you we they he she my your our their me us them just like um uh yeah okay ok right really very can will would could should do does did have has had not no yes there here what when where how why which who get got go going gonna wanna kind sort thing things lot little bit then than also actually basically'.split(' '));
/** Topic segmentation from transcript (pauses + cue phrases + lexical shift). → [{t, title}] */
export function detectChapters(words, { minLen = 45, maxChapters = 12 } = {}) {
  if (words.length < 20) return words.length ? [{ t: 0, title: 'Intro' }] : [];
  const sents = []; let cur = null;
  for (let i = 0; i < words.length; i++) {
    const w = words[i], gap = i ? w.start - words[i - 1].end : 0;
    if (!cur || gap > 0.8 || /[.!?]$/.test(words[i - 1]?.text || '')) { cur = { t: w.start, words: [], gap }; sents.push(cur); }
    cur.words.push(w.text);
  }
  const bag = (ss) => { const m = new Map(); for (const s of ss) for (const raw of s.words) { const k = raw.toLowerCase().replace(/[^a-z0-9]/g, ''); if (k.length > 2 && !STOP.has(k)) m.set(k, (m.get(k) || 0) + 1); } return m; };
  const cos = (a, b) => { let d = 0, na = 0, nb = 0; for (const [k, v] of a) { na += v * v; if (b.has(k)) d += v * b.get(k); } for (const v of b.values()) nb += v * v; return d / (Math.sqrt(na * nb) || 1); };
  const scores = sents.map((s, i) => { if (i < 2 || i > sents.length - 3) return -1; const sim = cos(bag(sents.slice(Math.max(0, i - 4), i)), bag(sents.slice(i, i + 4))); const cue = CUES.test(s.words.join(' ')) ? 0.45 : 0; return (1 - sim) * 0.6 + Math.min(1, s.gap / 2) * 0.3 + cue; });
  const order = scores.map((s, i) => [s, i]).filter(([s]) => s > 0.55).sort((a, b) => b[0] - a[0]);
  const cuts = [0];
  for (const [, i] of order) { const t = sents[i].t; if (cuts.every((c) => Math.abs(sents[c].t - t) >= minLen)) cuts.push(i); if (cuts.length >= maxChapters) break; }
  cuts.sort((a, b) => a - b);
  const all = bag(sents);
  return cuts.map((ci, k) => {
    const seg = sents.slice(ci, cuts[k + 1] ?? sents.length); const local = bag(seg);
    const kw = [...local.entries()].map(([w, n]) => [w, n * Math.log(1 + (sents.length * 2) / (all.get(w) || 1))]).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([w]) => w);
    const first = seg[0].words.join(' ').replace(CUES, '').trim().split(/\s+/).slice(0, 6).join(' ');
    const title = k === 0 ? 'Intro' : kw.length ? kw.map((w) => w[0].toUpperCase() + w.slice(1)).join(' · ') : first;
    return { t: k === 0 ? 0 : Math.max(0, seg[0].t - 0.2), title };
  });
}
export function youtubeChapters(chapters) {
  const ok = chapters.filter((c, i) => i === 0 || c.t - chapters[i - 1].t >= 10);
  if (ok.length) ok[0].t = 0;
  return ok.map((c) => { const t = Math.floor(c.t), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60; return `${h ? h + ':' + String(m).padStart(2, '0') : m}:${String(s).padStart(2, '0')} ${c.title}`; }).join('\n');
}
export function applyChapters(chapters, { markers = true, titles = true } = {}) {
  store.commit('Chapters', (p) => {
    p.markers = p.markers.filter((m) => m.type !== 'chapter');
    const tr = textTrack(p, 'T1');
    chapters.forEach((c, i) => {
      if (markers) p.markers.push({ id: uid('mk'), time: c.t, type: 'chapter', label: c.title, color: '#a78bfa' });
      if (titles && i > 0) { const t = newClip('text', { trackId: tr.id, start: c.t + 0.3, duration: 3, name: `Step ${i}`, text: { ...structuredClone(TEXT_PRESETS.step.text), content: `Step ${i} · ${c.title}` } }); t.props.x.v = TEXT_PRESETS.step.x * (p.settings.width / 1920); t.props.y.v = TEXT_PRESETS.step.y * (p.settings.height / 1080); p.clips[t.id] = t; }
    });
  });
}
export { SENSITIVE };
