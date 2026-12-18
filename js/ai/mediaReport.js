// 🔎 Media analysis report (v2.7): what the AI agent knows about every file before it edits, built from FluxCut's own
// on-device analysis (engine/analysis.js), nothing uploaded:
//   video  duration, size, fps, scenes, best moments, black stretches, blurry stretches, motion, sound and silence
//   audio  duration, peak, clipping, sound and silence share, tempo (music), words when it has been transcribed
//   image  size, duplicates
//   all    near-duplicates (perceptual hash of a frame), suggested role (main footage, B-roll, music, voiceover, SFX, logo)
// Thresholds are rules, not guesses about meaning: "black" is a dark frame, "blurry" is a frame with very little edge
// detail compared with the rest of the footage. "Sound" is the share that is not silent (the audio analysis cannot tell
// speech from music); talking is only claimed from a transcript, or guessed for the role from a pattern of sound broken by
// pauses. Semantic understanding ("a dog on a beach") is not claimed here.
import { store } from '../core/store.js';
import { ensureRuntime, thumbAt, runtime } from '../engine/media.js';
import { getAnalysis } from './analysis.js';

export const RULES = { blackBright: 0.045, blurRatio: 0.32, blurAbs: 0.012, dupBits: 6, clipLevel: 0.999, clipRun: 3, minStretch: 0.6 };

// ── pure helpers (tested) ────────────────────────────────────────────
/** Stretches [s, e] where pred(sample) holds for at least minLen seconds. samples: [{ t, … }] every `step` s. */
export function stretches(samples, pred, minLen = RULES.minStretch) {
  const out = []; let s0 = null;
  const step = samples.length > 1 ? samples[1].t - samples[0].t : 0.5;
  samples.forEach((q, i) => {
    if (pred(q)) { if (s0 == null) s0 = q.t; }
    else if (s0 != null) { if (q.t - s0 >= minLen) out.push([s0, q.t]); s0 = null; }
    if (i === samples.length - 1 && s0 != null && q.t + step - s0 >= minLen) out.push([s0, +(q.t + step).toFixed(2)]);
  });
  return out;
}
/** 64-bit difference hash (as 16 hex chars) of a 9 × 8 grey grid. */
export function dHash(grey9x8) {
  let bits = ''; for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += grey9x8[y * 9 + x] < grey9x8[y * 9 + x + 1] ? '1' : '0';
  let hex = ''; for (let i = 0; i < 64; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16); return hex;
}
export function hamming(a, b) { let d = 0; for (let i = 0; i < a.length; i++) { let x = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (x) { d += x & 1; x >>= 1; } } return d; }
/** Groups of near-identical items: [[idA, idB, …], …] from { id: hash }. */
export function duplicateGroups(hashes, maxBits = RULES.dupBits) {
  const ids = Object.keys(hashes).filter((k) => hashes[k]), seen = new Set(), groups = [];
  for (const a of ids) { if (seen.has(a)) continue; const g = [a]; for (const b of ids) if (b !== a && !seen.has(b) && hamming(hashes[a], hashes[b]) <= maxBits) g.push(b); if (g.length > 1) { g.forEach((x) => seen.add(x)); groups.push(g); } }
  return groups;
}
/** Clipped runs (≥ run samples at full scale) in a channel. */
export function countClipping(ch, level = RULES.clipLevel, run = RULES.clipRun) {
  let n = 0, cur = 0; for (let i = 0; i < ch.length; i++) { const v = ch[i] < 0 ? -ch[i] : ch[i]; if (v >= level) { cur++; if (cur === run) n++; } else cur = 0; } return n;
}
/** Role of a file in an edit, from its kind, name and analysis. */
export function roleOf(a, va, aa) {
  const n = (a.name || '').toLowerCase();
  if (a.kind === 'image') return /logo|brand|watermark|icon/.test(n) ? 'logo' : 'photo';
  if (a.kind === 'audio') {
    if (/sfx|whoosh|swoosh|boom|hit|click|ding|pop|riser|impact|effect/.test(n) || (a.duration || 0) < 6) return 'sfx';
    if (/voice|vo\b|narrat|dialog|speech|interview|podcast|record/.test(n) || (aa?.hasSpeechLike && (aa.speech || []).reduce((s, [x, y]) => s + y - x, 0) > (a.duration || 1) * 0.35)) return 'voiceover';
    return 'music';
  }
  if (/b-?roll|broll|cutaway|drone|timelapse|scenery/.test(n)) return 'broll';
  if (a.transcript?.length > (a.duration || 0) * 0.5) return 'main'; // transcribed and talking most of the time
  if (!aa) return 'main'; // not analysed (yet): plain footage
  const speech = aa.hasSpeechLike && (aa.speech || []).reduce((s, [x, y]) => s + y - x, 0) > (a.duration || 1) * 0.3;
  return speech ? 'main' : 'broll';
}

// ── on real files ────────────────────────────────────────────────────
const grid = (img) => { const c = document.createElement('canvas'); c.width = 9; c.height = 8; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, 9, 8); const d = x.getImageData(0, 0, 9, 8).data, g = []; for (let i = 0; i < 72; i++) g.push(0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]); return g; };
async function frameHash(a) {
  const r = await ensureRuntime(a).catch(() => null); if (!r) return null;
  const img = a.kind === 'image' ? r.img : thumbAt(a.id, (a.duration || 0) / 2) || r.poster;
  try { return img ? dHash(grid(img)) : null; } catch { return null; }
}

/**
 * Analyse every file (or the given asset ids) and return a report the agent and the panel use.
 * onProgress(f, msg). Results of the heavy analysis are cached on the assets (as the rest of FluxCut does).
 */
export async function analyzeMedia(ids = null, { onProgress = () => {}, signal } = {}) {
  const p = store.project, list = (ids || Object.keys(p.assets)).map((id) => p.assets[id]).filter((a) => a && !a.internal);
  const items = [], hashes = {};
  for (let i = 0; i < list.length; i++) {
    if (signal?.aborted) throw new Error('Analysis stopped');
    const a = list[i]; onProgress(i / list.length, `Analysing ${a.name} (${i + 1}/${list.length})`);
    const it = { id: a.id, name: a.name, kind: a.kind, duration: a.duration || 0, width: a.width || 0, height: a.height || 0, fps: a.fps || 0, size: a.size || 0, flags: [], notes: [] };
    let va = null, aa = null;
    if (a.kind === 'video') {
      va = await getAnalysis(store, a, 'video', (f) => onProgress((i + f * 0.7) / list.length)).catch(() => null);
      if (a.hasAudio !== false) aa = await getAnalysis(store, a, 'audio').catch(() => null);
      if (va?.samples?.length) {
        const sharp = va.samples.map((s) => s.sharp).sort((x, y) => x - y), med = sharp[Math.floor(sharp.length / 2)] || 0;
        it.scenes = va.shots.length;
        it.best = [...va.shots].sort((x, y) => y.score - x.score).slice(0, 3).map((s) => [+s.s.toFixed(1), +s.e.toFixed(1)]);
        it.black = stretches(va.samples, (s) => s.bright < RULES.blackBright);
        it.blurry = stretches(va.samples, (s) => s.bright >= RULES.blackBright && s.sharp < Math.max(RULES.blurAbs, med * RULES.blurRatio));
        it.motion = +(va.samples.reduce((s, q) => s + q.motion, 0) / va.samples.length).toFixed(3);
        if (it.black.length) it.flags.push('black');
        if (it.blurry.length) it.flags.push('blurry');
      }
    } else if (a.kind === 'audio') aa = await getAnalysis(store, a, 'audio').catch(() => null);
    if (aa) {
      const D = aa.duration || it.duration || 1;
      it.silencePct = Math.round(((aa.silences || []).reduce((s, [x, y]) => s + y - x, 0) / D) * 100);
      it.soundPct = Math.round(((aa.speech || []).reduce((s, [x, y]) => s + y - x, 0) / D) * 100); // aa.speech = sections that are not silent
      if (aa.bpm && D >= 10 && a.kind === 'audio') it.bpm = aa.bpm; // a tempo only means something for music
      const buf = runtime(a.id)?.audio;
      if (buf && buf.length < 48000 * 60 * 20) {
        let peak = 0, clips = 0; for (let c = 0; c < Math.min(2, buf.numberOfChannels); c++) { const ch = buf.getChannelData(c); clips += countClipping(ch); for (let k = 0; k < ch.length; k += 7) { const v = Math.abs(ch[k]); if (v > peak) peak = v; } }
        it.peakDb = peak > 0 ? +(20 * Math.log10(peak)).toFixed(1) : -Infinity; it.clipping = clips; if (clips > 0) it.flags.push('clipping');
      }
      if (it.silencePct >= 40 && a.kind !== 'image') it.flags.push('much silence');
    }
    if (a.kind !== 'audio') { const hsh = await frameHash(a); if (hsh) hashes[a.id] = hsh; }
    if (a.transcript?.length) it.words = a.transcript.length;
    it.role = roleOf(a, va, aa);
    items.push(it);
  }
  const dups = duplicateGroups(hashes);
  for (const g of dups) for (const id of g.slice(1)) { const it = items.find((x) => x.id === id); if (it) { it.flags.push('duplicate'); it.dupOf = g[0]; } }
  onProgress(1, 'Done');
  const count = (k) => items.filter((x) => x.kind === k).length, flagged = (f) => items.filter((x) => x.flags.includes(f)).length;
  const report = {
    at: Date.now(), items, duplicates: dups,
    summary: { videos: count('video'), audio: count('audio'), images: count('image'), total: items.reduce((s, x) => s + (x.kind === 'image' ? 0 : x.duration), 0),
      black: flagged('black'), blurry: flagged('blurry'), duplicate: flagged('duplicate'), clipping: flagged('clipping'),
      roles: Object.fromEntries(['main', 'broll', 'photo', 'logo', 'music', 'voiceover', 'sfx'].map((r) => [r, items.filter((x) => x.role === r).length])) },
  };
  store.project.mediaReport = report; // kept with the project (not undoable: it describes the files, not the edit)
  return report;
}

/** One line per finding, for the agent's chat. */
export function reportLines(r) {
  const s = r.summary, L = [`${s.videos} video(s), ${s.audio} audio, ${s.images} image(s): ${Math.round(s.total)} s of footage and sound.`];
  const roles = Object.entries(s.roles).filter(([, n]) => n).map(([k, n]) => `${n} ${{ main: 'main footage', broll: 'B-roll', photo: 'photo', logo: 'logo', music: 'music', voiceover: 'voice-over', sfx: 'sound effect' }[k]}`);
  if (roles.length) L.push(`Roles: ${roles.join(', ')}.`);
  for (const it of r.items) {
    const bits = [];
    if (it.scenes) bits.push(`${it.scenes} scene(s)`);
    if (it.best?.length) bits.push(`best moment ${it.best[0][0]}–${it.best[0][1]} s`);
    if (it.black?.length) bits.push(`black ${it.black.map(([a, b]) => `${a}–${b} s`).join(', ')}`);
    if (it.blurry?.length) bits.push(`blurry ${it.blurry.map(([a, b]) => `${a}–${b} s`).join(', ')}`);
    if (it.clipping) bits.push(`${it.clipping} clipped peak(s)`);
    if (it.soundPct != null && it.kind !== 'image') bits.push(`sound ${it.soundPct}% · silence ${100 - it.soundPct}%`);
    if (it.words) bits.push(`${it.words} words transcribed`);
    if (it.bpm) bits.push(`${it.bpm} BPM`);
    if (it.dupOf) bits.push(`looks like a duplicate of ${store.project.assets[it.dupOf]?.name || 'another file'}`);
    if (bits.length) L.push(`• ${it.name}: ${bits.join(' · ')}`);
  }
  return L;
}
