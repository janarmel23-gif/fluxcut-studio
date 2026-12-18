// Co-pilot finders (v2.8): which shot is "the beach shot", where "she says hello".
//   by name     the file name or its folder mentions the words
//   by picture  the on-device image model (CLIP) compares the shot's frames with the words (approximate:
//               things and places, not particular people)
//   by speech   the timeline transcript (Whisper, on this device), with the sentence around the words
import { store } from '../core/store.js';
import { srcSpan } from '../core/model.js';
import { binPath } from '../core/bins.js';
import { mentions } from './mediaPick.js';

const normW = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}']+/gu, '');

/** Every place a phrase is said, with the sentence around it (pure). words: [{ text, start, end }] in timeline time. */
export function findPhrase(words, phrase) {
  const q = String(phrase || '').toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, ' ').split(/\s+/).filter(Boolean); const hits = [];
  if (!q.length) return hits;
  const ends = (w) => /[.!?]["”']?$/.test(String(w.text).trim());
  for (let i = 0; i + q.length <= words.length; i++) {
    if (!q.every((w, k) => normW(words[i + k].text).startsWith(normW(w)))) continue;
    let s = i; while (s > 0 && !ends(words[s - 1]) && words[s].start - words[s - 1].end < 0.6) s--;
    let e = i + q.length - 1; while (e < words.length - 1 && !ends(words[e]) && words[e + 1].start - words[e].end < 0.6) e++;
    hits.push({ start: words[i].start, end: words[i + q.length - 1].end, sentStart: words[s].start, sentEnd: words[e].end, text: words.slice(s, e + 1).map((w) => String(w.text).trim()).join(' ') });
  }
  return hits;
}

/** Shots that match a description, best first: [{ i, score, by: 'name' | 'picture' }]. */
export async function contentFinder(topic, shots, { log = () => {}, p = store.project, signal } = {}) {
  const named = shots.map((s, i) => { const a = p.assets[s.main.assetId]; return { i, ok: !!a && (mentions(a.name, topic) || mentions(binPath(p.bins, a.bin).join(' '), topic) || mentions(s.main.name, topic)) }; }).filter((x) => x.ok);
  if (named.length) return named.map((x) => ({ i: x.i, score: 1, by: 'name' }));
  const S = await import('./search.js');
  log(`Looking at the shots for “${topic}” (on-device image model; the first time it downloads once)…`);
  const q = await S.embedText(`a photo of ${topic}`, log);
  const out = [];
  for (const [i, s] of shots.entries()) {
    const c = s.main, a = p.assets[c.assetId]; if (!a || !(a.kind === 'video' || a.kind === 'image')) continue;
    if (signal?.aborted) throw new Error('Cancelled');
    const idx = await S.indexAsset(a, { onStatus: () => {}, signal });
    const a0 = c.in || 0, a1 = a0 + srcSpan(c); let best = -1;
    for (let f = 0; f < idx.times.length; f++) {
      if (a.kind === 'video' && (idx.times[f] < a0 - 1 || idx.times[f] > a1 + 1)) continue;
      let v = 0; const o = f * idx.dims; for (let j = 0; j < idx.dims; j++) v += idx.data[o + j] * q[j]; if (v > best) best = v;
    }
    if (best > -1) out.push({ i, score: best, by: 'picture' });
  }
  return out.sort((x, y) => y.score - x.score);
}

/** Where a phrase is said on the timeline (transcribes the dialogue first if needed). */
export async function saidFinder(phrase, { log = () => {} } = {}) {
  const { timelineTranscript } = await import('./tutorial.js');
  log('Reading what is said on the timeline (speech model, on this device)…');
  const words = await timelineTranscript({ log });
  if (!words.length) throw new Error('There is no speech on the timeline to search');
  return findPhrase(words, phrase);
}

/** One answer from a ranked list: { i } | { ask: [i, j] } | { none: true } (pure). */
export function pickOne(list, { min = 0.2, tie = 0.012 } = {}) {
  if (!list.length) return { none: true };
  if (list[0].by === 'name') return list.length === 1 ? { i: list[0].i } : { ask: list.slice(0, 3).map((x) => x.i) };
  if (list[0].score < min) return { none: true };
  const close = list.filter((x) => x.score >= list[0].score - tie);
  return close.length > 1 ? { ask: close.slice(0, 3).map((x) => x.i) } : { i: list[0].i };
}
/** Which of the ranked shots match (for "use only …" / "don't use …") (pure). */
export const matching = (list) => { if (!list.length) return []; if (list[0].by === 'name') return list.map((x) => x.i); const top = list[0].score; return list.filter((x) => x.score >= Math.max(0.2, top - 0.035)).map((x) => x.i); };

// ── v2.9: editing by what is said ──
/** The timeline's spoken words (transcribes the dialogue first if needed). */
export async function transcriptWords({ log = () => {} } = {}) {
  const { timelineTranscript } = await import('./tutorial.js');
  log('Reading what is said on the timeline (speech model, on this device)…');
  const words = await timelineTranscript({ log });
  if (!words.length) throw new Error('There is no speech on the timeline (or it could not be transcribed)');
  return words;
}
const FILLER = /^(u+m+|u+h+m*|e+r+m+|a+h+|h+m+|m+h*m+|e+h+|uh-huh)$/;
/** Ranges to cut for filler words and long pauses (pure). Pauses longer than `pause` s keep `keep` s on each side. */
export function fillerRanges(words, { ums = true, pauses = true, pause = 1, keep = 0.25 } = {}) {
  const out = [];
  if (ums) for (const w of words) if (FILLER.test(normW(w.text))) out.push([w.start - 0.03, w.end + 0.03, 'um']);
  if (pauses) for (let i = 1; i < words.length; i++) { const g = words[i].start - words[i - 1].end; if (g > pause) out.push([words[i - 1].end + keep, words[i].start - keep, 'pause']); }
  return mergeRanges(out);
}
/** Sentences: split at . ! ? or pauses over `gap` s (pure). → [{ start, end, text }] */
export function sentencesOf(words, gap = 0.7) {
  const out = []; let cur = null;
  for (const w of words) {
    if (cur && w.start - cur.end > gap) { out.push(cur); cur = null; }
    if (!cur) cur = { start: w.start, end: w.end, text: '' };
    cur.end = w.end; cur.text += (cur.text ? ' ' : '') + String(w.text).trim();
    if (/[.!?]["”']?$/.test(String(w.text).trim())) { out.push(cur); cur = null; }
  }
  if (cur) out.push(cur);
  return out;
}
/** What to cut to keep only the sentences that mention `topic`, inside [0, end] (pure). → { cut: [[a, b]], kept: [...] } */
export function keepAboutRanges(words, topic, end) {
  const kept = sentencesOf(words).filter((s) => mentions(s.text, topic)).map((s) => [Math.max(0, s.start - 0.15), s.end + 0.2]);
  const keep = mergeRanges(kept), cut = []; let t = 0;
  for (const [a, b] of keep) { if (a - t > 0.05) cut.push([t, a]); t = Math.max(t, b); }
  if (keep.length && end - t > 0.05) cut.push([t, end]);
  return { cut, kept: keep };
}
/** Sort and merge overlapping or touching ranges (pure). Extra items (labels) are kept from the first. */
export function mergeRanges(rs) {
  const out = [];
  for (const r of [...rs].filter((x) => x[1] - x[0] > 0.02).sort((a, b) => a[0] - b[0])) { const L = out[out.length - 1]; if (L && r[0] <= L[1] + 0.05) L[1] = Math.max(L[1], r[1]); else out.push([Math.max(0, r[0]), r[1], ...r.slice(2)]); }
  return out;
}
