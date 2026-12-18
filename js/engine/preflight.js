// ✅ Export check (v2.9): looks at the whole video before it is exported and lists what would look or sound wrong,
// each with a Fix where a safe fix exists.
//   picture   gaps on the main track (black), flash frames (clips shorter than 2 frames), black picture for over 1 s
//   sound     peaks that reach 0 dB, loudness far from the platform's target (YouTube / TikTok −14 LUFS …)
//   text      titles and captions outside the safe area, under the platform's buttons (9:16), or too small on a phone
//   other     offline media, music or effect layers running past the end of the picture
// The static checks are pure (tested); the picture and sound checks render the edit on this device.
import { store } from '../core/store.js';
import { clamp } from '../core/util.js';
import { clipEnd, trackClips, isVisual } from '../core/model.js';
import { mainTrack } from '../core/connect.js';
import { pictureEnd } from '../core/scenes.js';
import { LOUDNESS_TARGETS } from './loudness.js';

const fmt = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
export const CHECK_TARGETS = { youtube: LOUDNESS_TARGETS.youtube, tiktok: LOUDNESS_TARGETS.tiktok, podcast: LOUDNESS_TARGETS.podcast, broadcast: LOUDNESS_TARGETS.broadcast };
const isPicture = (c) => c.type !== 'audio' && c.type !== 'adjustment' && isVisual(c);

/** Rough box of a text / caption clip in project pixels (centre origin): { x0, y0, x1, y1, textPx } (pure). */
export function textBox(c) {
  const T = c.text || {}, sx = (c.props.scaleX?.v ?? 100) / 100, sy = (c.props.scaleY?.v ?? 100) / 100, size = (T.size || 96);
  const content = c.type === 'caption' ? (c.caption?.words || []).slice(0, c.caption?.maxWords || 6).map((w) => w.text).join(' ') || 'Caption words' : String(T.content ?? '');
  const lines = content.split('\n'), longest = Math.max(1, ...lines.map((l) => l.length));
  const w = longest * size * 0.56 * sx, hh = lines.length * size * (T.lineHeight || 1.15) * sy;
  const x = c.props.x?.v || 0, y = c.props.y?.v || 0;
  return { x0: x - w / 2, x1: x + w / 2, y0: y - hh / 2, y1: y + hh / 2, textPx: size * Math.min(sx, sy) };
}
/** Smallest readable text for this frame size (pixels): about 3 % of the short side. */
export const minTextPx = (W, H) => Math.round(Math.min(W, H) * 0.03);

/**
 * Checks that only read the project (pure). Returns [{ id, sev: 'error'|'warn'|'info', at, text, fix? }].
 * fix: { kind: 'closeGap'|'cutClip'|'fitTail'|'moveInside'|'bigger'|'goto', … }.
 */
export function staticChecks(p, { fps = p.settings.fps || 30, offline = [], boxOf = textBox } = {}) {
  const out = [], W = p.settings.width, H = p.settings.height, frame = 1 / fps;
  const visuals = Object.values(p.clips).filter((c) => isPicture(c) && !p.tracks.find((t) => t.id === c.trackId)?.hidden);
  const covered = (a, b) => visuals.some((c) => c.start <= a + 1e-3 && clipEnd(c) >= b - 1e-3);
  // gaps on the main track
  const main = mainTrack(p), mains = main ? trackClips(p, main.id) : [];
  let t = 0;
  for (const c of mains) {
    if (c.start - t > frame * 1.5 && !covered(t, c.start)) out.push({ id: `gap:${t.toFixed(2)}`, sev: 'error', at: t, text: `Empty gap (black) at ${fmt(t)} for ${(c.start - t).toFixed(1)} s`, fix: { kind: 'closeGap', a: t, b: c.start } });
    t = Math.max(t, clipEnd(c));
  }
  // flash frames
  for (const c of visuals) if (c.type !== 'text' && c.type !== 'caption' && c.duration < frame * 2 - 1e-6) out.push({ id: `flash:${c.id}`, sev: 'warn', at: c.start, text: `Flash frame: “${c.name || c.type}” is on screen for ${Math.max(1, Math.round(c.duration * fps))} frame at ${fmt(c.start)}`, fix: { kind: 'cutClip', clipId: c.id, ripple: c.trackId === main?.id } });
  // music / layers past the end of the picture
  const pe = pictureEnd(p);
  if (pe > 0) {
    const tails = Object.values(p.clips).filter((c) => (c.type === 'audio' || c.type === 'adjustment') && clipEnd(c) > pe + 0.3);
    if (tails.length) out.push({ id: 'tail', sev: 'warn', at: pe, text: `${tails.length === 1 ? `“${tails[0].name || 'Audio'}” runs` : `${tails.length} sound or effect layers run`} ${(Math.max(...tails.map(clipEnd)) - pe).toFixed(1)} s past the end of the picture (black with sound)`, fix: { kind: 'fitTail' } });
  }
  // text: safe area, platform buttons (vertical), size
  const min = minTextPx(W, H), vertical = H > W;
  for (const c of Object.values(p.clips)) {
    if (c.type !== 'text' && c.type !== 'caption') continue;
    if (p.tracks.find((tr) => tr.id === c.trackId)?.hidden) continue;
    let b; try { b = boxOf(c, p); } catch { b = textBox(c); }
    const label = c.type === 'caption' ? 'Captions' : `Text “${String(c.text?.content || '').slice(0, 30)}”`;
    const sx = W * 0.45, sy = H * 0.45;
    const outside = b.x0 < -sx || b.x1 > sx || b.y0 < -sy || b.y1 > sy;
    const underUI = vertical && (b.y1 > H / 2 - H * 0.2 || (b.x1 > W / 2 - W * 0.16 && b.y1 > -H * 0.15 && b.y0 < H * 0.3));
    if (outside || underUI) out.push({ id: `safe:${c.id}`, sev: 'warn', at: c.start, text: `${label} at ${fmt(c.start)} ${outside ? 'goes outside the safe area (it may be cut off on some screens)' : 'sits where TikTok / Reels / Shorts show their buttons and caption'}`, fix: { kind: 'moveInside', clipId: c.id, box: b } });
    if (b.textPx < min) out.push({ id: `small:${c.id}`, sev: 'warn', at: c.start, text: `${label} at ${fmt(c.start)} is small for a phone (${Math.round(b.textPx)} px; at least ${min} px reads well)`, fix: { kind: 'bigger', clipId: c.id, to: min } });
  }
  // offline media
  const used = new Set(Object.values(p.clips).map((c) => c.assetId).filter(Boolean));
  for (const a of offline) if (used.has(a.id)) out.push({ id: `offline:${a.id}`, sev: 'error', at: null, text: `“${a.name}” is offline (its file can’t be read): relink it in the Media panel, or it exports as missing` });
  return out;
}

/**
 * How to get a text box inside the safe area, above the bottom buttons on 9:16 and clear of the right-hand buttons
 * (moving it up when there is room, so a centred title stays centred). → { dx, dy, shrink } (shrink < 1: make it smaller).
 */
export function moveInside(b, W, H) {
  const sx = W * 0.45, sy = H * 0.45, vertical = H > W, bottom = vertical ? H / 2 - H * 0.2 : sy;
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
  let shrink = Math.min(1, (2 * sx) / (b.x1 - b.x0), (bottom + sy) / (b.y1 - b.y0));
  const w = (b.x1 - b.x0) * shrink, hh = (b.y1 - b.y0) * shrink;
  let x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - hh / 2, y1 = cy + hh / 2;
  const into = (lo, hi, a0, a1) => (a0 < lo ? lo - a0 : a1 > hi ? hi - a1 : 0);
  let dx = into(-sx, sx, x0, x1), dy = into(-sy, bottom, y0, y1);
  x0 += dx; x1 += dx; y0 += dy; y1 += dy;
  if (vertical) {
    const colX = W / 2 - W * 0.16, top = -H * 0.15, low = H * 0.3;
    if (x1 > colX && y1 > top && y0 < low) {
      if (y1 - top <= y0 + sy) dy += top - y1; // room above the buttons: move it up
      else if (x1 - colX <= x0 + sx) dx += colX - x1; // else move it left
      else { const k = (colX + sx) / (x1 - x0); shrink *= k; dx = -sx + ((x1 - x0) * k) / 2 - cx; }
    }
  }
  return { dx, dy, shrink };
}

/** Sound: loudness and peaks of the mix. measure(project) → { integrated, peakDb } (default: the real mix). */
export async function soundChecks(p, { target = 'youtube', measure = null, onProgress = () => {}, signal } = {}) {
  const T = CHECK_TARGETS[target] || CHECK_TARGETS.youtube;
  const r = await (measure ? measure(p) : (await import('./loudness.js')).measureLoudness(p, { onProgress, signal }));
  const out = [];
  if (!Number.isFinite(r.integrated)) { out.push({ id: 'silent', sev: 'info', at: null, text: 'The video has no sound' }); return { issues: out, r }; }
  if (r.peakDb > -0.3) out.push({ id: 'peaks', sev: 'warn', at: null, text: `The sound peaks at ${r.peakDb.toFixed(1)} dB, so loud parts may crackle`, fix: { kind: 'loudness', target } });
  const off = r.integrated - T.lufs;
  const capped = off < 0 && r.peakDb > -1.5; // already as loud as its peaks allow
  if (Math.abs(off) > 2) out.push({ id: 'loud', sev: Math.abs(off) > 5 && !capped ? 'warn' : 'info', at: null, text: `Loudness ${r.integrated.toFixed(1)} LUFS: ${off < 0 ? 'quieter' : 'louder'} than ${T.label.replace(/ \(.*/, '')} plays videos (${T.lufs} LUFS)${capped ? '. Its loudest hits are already near the limit, so it can’t get louder without crackling (turn the music down a little, or use a compressor on it, to make room)' : `, so it will ${off < 0 ? 'sound weak next to other videos' : 'be turned down'}`}`, fix: capped ? undefined : { kind: 'loudness', target } });
  return { issues: out, r };
}

/** Picture: stretches of black longer than 1 s (a fade through black is shorter) where clips are on screen. luma(t) → 0–255 mean (default: render the frame). */
export async function pictureChecks(p, { step = 0.5, luma = null, onProgress = () => {}, signal, skip = [] } = {}) {
  const end = pictureEnd(p); if (!(end > 0)) return [];
  const L = luma || (await frameLuma(p));
  const dark = [];
  for (let t = step / 2; t < end; t += step) {
    if (signal?.aborted) throw new Error('Cancelled');
    onProgress(t / end, `Looking at the picture ${fmt(t)} / ${fmt(end)}`);
    if ((await L(t)) < 8) dark.push(t);
  }
  const out = [];
  for (let i = 0; i < dark.length;) {
    let j = i; while (j + 1 < dark.length && dark[j + 1] - dark[j] <= step * 1.01) j++;
    const a = dark[i] - step / 2, b = dark[j] + step / 2;
    if (b - a > 1.01 && !skip.some(([u, v]) => a >= u - step && b <= v + step)) out.push({ id: `black:${a.toFixed(1)}`, sev: 'warn', at: a, text: `Black picture for ${(b - a).toFixed(1)} s at ${fmt(a)}`, fix: { kind: 'goto' } });
    i = j + 1;
  }
  return out;
}
async function frameLuma(p) {
  const { renderFrame } = await import('./renderer.js'); const { prepareFrame } = await import('./export.js');
  const cv = Object.assign(document.createElement('canvas'), { width: 96, height: Math.max(2, Math.round(96 * p.settings.height / p.settings.width)) });
  const x = cv.getContext('2d', { willReadFrequently: true });
  return async (t) => {
    await prepareFrame(p, t); renderFrame(cv, p, t, { exact: true, scale: cv.width / p.settings.width, noGpu: true });
    const d = x.getImageData(0, 0, cv.width, cv.height).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    return s / (d.length / 4);
  };
}

/** Everything: { issues, loudness }. parts: which checks to run. */
export async function runExportCheck({ p = store.project, target = 'youtube', picture = true, sound = true, step = 0.5, onProgress = () => {}, signal } = {}) {
  let offline = []; try { offline = (await import('./media.js')).offlineAssets(p); } catch { /* not loaded */ }
  const issues = staticChecks(p, { offline });
  let loudness = null;
  if (sound) { onProgress(0.05, 'Measuring the sound…'); const s = await soundChecks(p, { target, signal, onProgress: (f, m) => onProgress(0.05 + f * 0.45, m) }); issues.push(...s.issues); loudness = s.r; }
  if (picture) issues.push(...(await pictureChecks(p, { step, signal, skip: issues.filter((i) => i.fix?.kind === 'closeGap').map((i) => [i.fix.a, i.fix.b]), onProgress: (f, m) => onProgress(0.5 + f * 0.5, m) })));
  onProgress(1, 'Done');
  const rank = { error: 0, warn: 1, info: 2 };
  return { issues: issues.sort((a, b) => rank[a.sev] - rank[b.sev] || (a.at ?? 1e9) - (b.at ?? 1e9)), loudness };
}

/** Fixes that never remove anything you'd miss (gaps, music past the end, flash frames, text placement, loudness). */
export const SAFE_FIXES = new Set(['closeGap', 'fitTail', 'cutClip', 'moveInside', 'bigger', 'loudness']);
/** Apply one fix (one undo step each). Returns what was done. */
export async function applyFix(issue) {
  const f = issue.fix; if (!f) return '';
  const p = store.project, W = p.settings.width, H = p.settings.height;
  switch (f.kind) {
    case 'goto': store.setTime(issue.at || 0); return `Playhead at ${fmt(issue.at || 0)}`;
    case 'closeGap': { // the gap may have moved since the check (other fixes): find it again by its length
      const len = f.b - f.a, g = staticChecks(p).filter((i) => i.fix?.kind === 'closeGap').map((i) => i.fix).filter((x) => Math.abs(x.b - x.a - len) < 0.02).sort((x, y) => Math.abs(x.a - f.a) - Math.abs(y.a - f.a))[0];
      if (!g) return 'Already closed';
      const { rippleCut } = await import('../ai/copilot.js'); store.commit('Close gap', (pp) => rippleCut(pp, g.a, g.b)); return `Closed the gap at ${fmt(g.a)}`;
    }
    case 'cutClip': {
      const c = p.clips[f.clipId]; if (!c) return 'Already gone';
      if (f.ripple) { const { rippleCut } = await import('../ai/copilot.js'); store.commit('Remove flash frame', (pp) => rippleCut(pp, c.start, clipEnd(c))); }
      else store.commit('Remove flash frame', (pp) => { delete pp.clips[f.clipId]; });
      return 'Removed the flash frame';
    }
    case 'fitTail': {
      store.commit('End sound with the picture', (pp) => {
        const pe = pictureEnd(pp);
        for (const c of Object.values(pp.clips)) {
          if ((c.type !== 'audio' && c.type !== 'adjustment') || clipEnd(c) <= pe + 0.3) continue;
          if (c.start >= pe - 0.1) { delete pp.clips[c.id]; continue; }
          c.duration = pe - c.start; if (c.audio) c.audio.fadeOut = Math.min(Math.max(c.audio.fadeOut || 0, 1.5), c.duration);
        }
      });
      return 'The sound now ends with the picture (with a fade)';
    }
    case 'moveInside': {
      const { dx, dy, shrink } = moveInside(f.box, W, H); if (!dx && !dy && shrink > 0.999) return 'Already inside';
      store.commit('Move into the safe area', (pp) => { const c = pp.clips[f.clipId]; if (!c) return; if (shrink < 0.999 && c.text) c.text.size = Math.max(8, Math.floor(c.text.size * shrink)); for (const [k, d] of [['x', dx], ['y', dy]]) { const pr = c.props[k]; pr.v += d; if (pr.k?.length) for (const kf of pr.k) kf.v += d; } });
      return shrink < 0.999 ? `Made it ${Math.round((1 - shrink) * 100)} % smaller and moved it inside the safe area` : dy < 0 && !dx ? 'Moved it up, inside the safe area' : 'Moved it inside the safe area';
    }
    case 'bigger': { store.commit('Bigger text', (pp) => { const c = pp.clips[f.clipId]; if (c?.text) { const k = Math.min(c.props.scaleX.v, c.props.scaleY.v) / 100 || 1; c.text.size = Math.ceil(clamp(f.to / k, 8, 600)); } }); return 'Made the text bigger'; }
    case 'loudness': {
      const L = await import('./loudness.js'), T = CHECK_TARGETS[f.target] || CHECK_TARGETS.youtube;
      store.beginGesture('Loudness for export');
      try {
        await L.normalizeLoudness(T.lufs, { ceiling: T.peak });
        // the limiter catches most peaks, but very sharp hits can still reach 0 dB: then find the loudest level
        // that keeps them under -1 dB (measured without the limiter for a safe start, then 3 halvings)
        const P0 = store.project, at = (g, lim = true) => L.measureLoudness({ ...P0, master: { ...P0.master, gainDb: g, limiter: lim ? P0.master.limiter : false } });
        const gN = P0.master.gainDb, m = await at(gN);
        if (m.peakDb <= -1) return `Set the loudness to ${m.integrated.toFixed(1)} LUFS (peaks ${m.peakDb.toFixed(1)} dB)`;
        const raw = await at(gN, false); let lo = gN - Math.max(0, raw.peakDb + 1.2), hi = gN, mLo = null;
        for (let k = 0; k < 3; k++) { const mid = (lo + hi) / 2, mm = await at(mid); if (mm.peakDb <= -1) { lo = mid; mLo = mm; } else hi = mid; }
        mLo ||= await at(lo);
        store.commit('Keep peaks under -1 dB', (pp) => { pp.master.gainDb = lo; });
        return `Loudness ${mLo.integrated.toFixed(1)} LUFS with peaks at ${mLo.peakDb.toFixed(1)} dB (${T.lufs} LUFS would make the loudest hits crackle)`;
      } finally { store.endGesture(); }
    }
  }
  return '';
}
