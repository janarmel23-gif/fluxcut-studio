// 🗂 Project-aware media selection (v2.8): which imported files suit what you asked for, and why.
// Every file gets a verdict (use / skip) and a one-line reason, from:
//   • what is in the picture: the on-device image model (CLIP, the same one ✨ Find shot uses) compares every
//     ~2 s of footage with the subject of the request ("wedding" → rings, dress, cake …),
//   • the file and folder names, and the words spoken in it (transcripts),
//   • the media report: black, blurry, duplicate, role (music, voice-over, sound effect, logo).
// It never skips everything: the best-matching files are always kept. Matching by content is approximate, and it
// recognises things and places, not particular people. If the model can't load, it says so and uses the rest.
import { store } from '../core/store.js';
import { binPath } from '../core/bins.js';

// words that describe the edit, not its subject
const NOT_TOPIC = new Set(('edit make create build cut turn put give do please can could would you me my our your the a an this that these those it '
  + 'into in to of for with from and or as about on at by video videos clip clips film movie reel reels vlog montage recap highlight highlights trailer '
  + 'short shorts tiktok youtube instagram facebook story stories version edit edits footage media files file folder project everything all '
  + 'documentary podcast corporate cinematic cinema music musical fun funny energetic calm slow fast quick nice beautiful best good great '
  + 'vertical horizontal landscape portrait square widescreen s sec secs second seconds min mins minute minutes long length about around under '
  + 'style look like using use only just captions subtitles caption with without enhance sharper clean up quality new one two three '
  + 'auto automatic automatically ai please thanks mga ang ng sa video ko').split(' '));

/** The subject of a request: "edit my wedding video into a 60 s documentary" → "wedding" (pure). */
export function topicOf(text) {
  const words = String(text).replace(/["“][^"”]*["”]/g, ' ').toLowerCase().replace(/\d+(\.\d+)?\s*(s|sec|secs|seconds?|min|minutes?)\b/g, ' ')
    .replace(/[^\p{L}\p{N}' -]+/gu, ' ').split(/\s+/).map((w) => w.replace(/^'+|'+$/g, '')).filter((w) => w.length > 2 && !NOT_TOPIC.has(w) && !/^\d+$/.test(w) && !/^\d+:\d+$/.test(w));
  return words.slice(0, 4).join(' ');
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ');
// same word, or the same word with a short ending (cake / cakes, wedding / weddings, beach / beaches)
const sameWord = (a, b) => a === b || (Math.min(a.length, b.length) >= 4 && Math.abs(a.length - b.length) <= 3 && (a.startsWith(b) || b.startsWith(a)));
/** Does a name / path / transcript mention the topic? (pure) */
export function mentions(text, topic) {
  const T = norm(text).split(' ').filter(Boolean); if (!T.length || !topic) return false;
  return norm(topic).split(' ').filter((w) => w.length > 2).some((w) => T.some((x) => sameWord(x, w)));
}

/** CLIP: best similarity of any indexed frame of the asset with the text (−1 when the model is not available). */
async function clipScorer(topic, { onStatus = () => {}, signal } = {}) {
  const S = await import('./search.js');
  const q = await S.embedText(`a photo of ${topic}`, onStatus);
  return async (a, onProgress) => {
    const idx = await S.indexAsset(a, { onStatus, signal, onProgress });
    let best = -1; for (let i = 0; i < idx.times.length; i++) { let s = 0; const o = i * idx.dims; for (let j = 0; j < idx.dims; j++) s += idx.data[o + j] * q[j]; if (s > best) best = s; }
    return best;
  };
}
/** Is the image model already saved on this device (no download needed)? */
export async function imageModelReady() { try { const { repoCached } = await import('./offline.js'); return !!(await repoCached('Xenova/clip-vit-base-patch32')); } catch { return false; } }

/**
 * Score every imported file for a request. Returns { topic, items: [{ id, name, kind, use, why, score, match }], note }.
 * opts.scorer(topic) → async (asset) → similarity, to replace the image model (tests); opts.content=false skips it.
 */
export async function scoreMedia(prompt, { p = store.project, report = p.mediaReport, content = true, scorer = null, onStatus = () => {}, onProgress = () => {}, signal } = {}) {
  const topic = topicOf(prompt), assets = Object.values(p.assets).filter((a) => !a.internal);
  const rep = (id) => report?.items?.find((x) => x.id === id);
  const items = assets.map((a) => ({ id: a.id, name: a.name, kind: a.kind, use: true, why: '', score: null, match: null }));
  let note = '';
  // 1 · content (visuals only)
  const visuals = items.filter((x) => x.kind === 'video' || x.kind === 'image');
  if (topic && content && visuals.length) {
    try {
      const score = await (scorer ? scorer(topic) : clipScorer(topic, { onStatus, signal }));
      for (const [i, x] of visuals.entries()) { if (signal?.aborted) throw new Error('Cancelled'); x.score = await score(p.assets[x.id], (f) => onProgress((i + (f || 0)) / visuals.length)); }
    } catch (e) {
      if (signal?.aborted) throw e;
      note = `Couldn’t use the image model (${e.message || e}), so files were picked by quality, names and speech only.`;
      for (const x of visuals) x.score = null;
    }
  }
  const scored = visuals.filter((x) => x.score != null), top = Math.max(...scored.map((x) => x.score), -1);
  // 2 · verdicts
  for (const x of items) {
    const a = p.assets[x.id], r = rep(x.id), words = (a.transcript || []).map((w) => w.text).join(' ');
    const named = topic && (mentions(a.name, topic) || mentions(binPath(p.bins, a.bin).join(' '), topic));
    const said = topic && words && mentions(words, topic);
    const len = r?.duration || a.duration || 0;
    const part = (rng) => (rng || []).reduce((s, [u, v]) => s + Math.max(0, v - u), 0) / Math.max(0.01, len);
    if (x.kind === 'audio') {
      if (r?.role === 'sfx' || a.sfx) { x.use = false; x.why = 'sound effect (the sound design step uses these)'; }
      else x.why = r?.role === 'voiceover' ? 'voice-over' : r?.bpm ? `music, ${r.bpm} BPM` : 'music';
      continue;
    }
    if (r?.role === 'logo') { x.use = false; x.why = 'logo (kept for the end card)'; continue; }
    if (r?.dupOf) { x.use = false; x.why = `duplicate of ${p.assets[r.dupOf]?.name || 'another file'}`; continue; }
    if (x.kind === 'video' && part(r?.black) > 0.6) { x.use = false; x.why = 'mostly black'; continue; }
    if (x.kind === 'video' && part(r?.blurry) > 0.6) { x.use = false; x.why = 'mostly blurry'; continue; }
    const reasons = [];
    if (named) reasons.push(`the name matches “${topic}”`);
    if (said) reasons.push(`“${topic}” is said in it`);
    if (x.score != null) {
      x.match = x.score >= Math.max(0.2, top - 0.035);
      if (x.match) reasons.push(`looks like “${topic}”`);
    }
    x.fits = !!(named || said || x.match);
    if (topic && x.score != null && !x.match && !named && !said) { x.use = false; x.why = `doesn’t look like “${topic}”`; continue; }
    if (r?.flags?.length) reasons.push(r.flags.filter((f) => f !== 'duplicate').join(', '));
    if (x.kind === 'video' && r?.scenes) reasons.push(`${r.scenes} scene${r.scenes === 1 ? '' : 's'}`);
    x.why = reasons.filter(Boolean).join(', ') || (x.kind === 'image' ? 'photo' : 'usable footage');
  }
  // 3 · never skip everything: keep the best visuals
  const kept = visuals.filter((x) => x.use);
  if (visuals.length && kept.length < Math.min(2, visuals.length)) {
    const best = visuals.filter((x) => !x.use && !/duplicate|mostly/.test(x.why)).sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, Math.min(2, visuals.length) - kept.length);
    for (const x of best) { x.use = true; x.why = `closest match to “${topic}”, kept so the edit isn’t empty`; }
  }
  if (!topic) note ||= 'No subject in the request, so every usable file is in (say what the video is about, e.g. “edit my wedding video”, to pick by content).';
  return { topic, items, note };
}

/** Short summary line: "Will use 12 · will skip 4". */
export const pickSummary = (r) => { const u = r.items.filter((x) => x.use).length; return `Will use ${u} · will skip ${r.items.length - u}`; };
