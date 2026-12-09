// Find shots by describing them ("dog running on a beach") — CLIP image/text embeddings, on this device —
// plus spoken-word search in transcripts and captions, and B-roll suggestions for what is being said.
// The footage index (one embedding every ~2 s) is computed once per clip and kept in this browser.
import { store } from '../core/store.js';
import { canvas, sleep } from '../core/util.js';
import * as storage from '../core/storage.js';
import { loadModel, transformers, whisperCacheTag } from './models.js';
import { frameReader } from './vision.js';
import { ensureRuntime } from '../engine/media.js';

const REPO = 'Xenova/clip-vit-base-patch32';
const V = 2; // index format version
let kit = null;
async function clipKit(onStatus = () => {}) {
  if (!kit) {
    const T = await transformers();
    const [vision, text] = await Promise.all([
      loadModel('CLIPVisionModelWithProjection', REPO, { dtype: 'q8', gpu: true, onStatus }),
      loadModel('CLIPTextModelWithProjection', REPO, { dtype: 'q8', gpu: true, onStatus }),
    ]);
    const [processor, tokenizer] = await Promise.all([T.AutoProcessor.from_pretrained(REPO), T.AutoTokenizer.from_pretrained(REPO)]);
    kit = { T, vision, text, processor, tokenizer };
  }
  return kit;
}
const unit = (a) => { let n = 0; for (const v of a) n += v * v; n = Math.sqrt(n) || 1; return Float32Array.from(a, (v) => v / n); };
async function embedPixels(K, img) {
  const raw = img instanceof ImageData ? new K.T.RawImage(new Uint8ClampedArray(img.data), img.width, img.height, 4) : await K.T.RawImage.fromCanvas(img);
  const { image_embeds } = await K.vision(await K.processor(raw));
  return unit(image_embeds.data);
}
export async function embedText(text, onStatus) {
  const K = await clipKit(onStatus);
  const { text_embeds } = await K.text(K.tokenizer([text], { padding: true, truncation: true }));
  return unit(text_embeds.data);
}

const keyOf = (a) => `clipidx:${a.id}`;
export async function indexOf(a) { const r = await storage.getMeta(keyOf(a)).catch(() => null); return r?.v === V ? r : null; }
/** Index a video (or photo) for shot search. Returns { v, times: [], dims, data: Float32Array }. */
export async function indexAsset(a, { onStatus = () => {}, onProgress = () => {}, signal } = {}) {
  const have = await indexOf(a); if (have) return have;
  const K = await clipKit(onStatus);
  let rec;
  if (a.kind === 'image') {
    const r = await ensureRuntime(a); if (!r?.img) throw new Error(`${a.name} is offline`);
    const c = canvas(224, Math.max(1, Math.round((224 * (r.img.naturalHeight || 1)) / (r.img.naturalWidth || 1)))); c.getContext('2d').drawImage(r.img, 0, 0, c.width, c.height);
    const e = await embedPixels(K, c); rec = { v: V, times: [0], dims: e.length, data: e };
  } else {
    const dur = a.duration || 0, step = Math.min(6, Math.max(1.5, dur / 400));
    const times = []; for (let t = Math.min(0.5, dur / 2); t < dur; t += step) times.push(+t.toFixed(3));
    const fr = await frameReader(a, 256); const embs = [];
    try {
      for (let i = 0; i < times.length; i++) {
        if (signal?.aborted) throw new Error('Cancelled');
        embs.push(await embedPixels(K, await fr.at(times[i])));
        if (i % 4 === 0) { onProgress((i + 1) / times.length, `Looking through ${a.name}: ${i + 1}/${times.length}`); await sleep(0); }
      }
    } finally { fr.close?.(); }
    const dims = embs[0]?.length || 512, data = new Float32Array(embs.length * dims);
    embs.forEach((e, i) => data.set(e, i * dims));
    rec = { v: V, times, dims, data };
  }
  await storage.setMeta(keyOf(a), rec).catch(() => {});
  onProgress(1);
  return rec;
}
export const searchableAssets = (p = store.project) => Object.values(p.assets).filter((a) => !a.internal && (a.kind === 'video' || a.kind === 'image'));

/** Score every indexed frame against a text embedding; one best hit per ~4 s window. */
function hitsFor(a, idx, q, minGap = 4) {
  const out = [];
  for (let i = 0; i < idx.times.length; i++) { let s = 0; const o = i * idx.dims; for (let j = 0; j < idx.dims; j++) s += idx.data[o + j] * q[j]; out.push({ assetId: a.id, t: idx.times[i], score: s, kind: 'shot' }); }
  out.sort((x, y) => y.score - x.score);
  const kept = []; for (const hh of out) if (!kept.some((k) => Math.abs(k.t - hh.t) < minGap)) { kept.push(hh); if (kept.length >= 6) break; }
  return kept;
}
/** Describe-a-shot search over the project's footage (indexes what isn't indexed yet). */
export async function searchShots(query, { assets = searchableAssets(), limit = 24, onStatus = () => {}, onProgress = () => {}, signal } = {}) {
  if (!query.trim()) return [];
  const q = await embedText(/^(a |an |the )?(photo|picture|shot|video|image) of /i.test(query) ? query : `a photo of ${query}`, onStatus);
  const hits = [];
  for (const [i, a] of assets.entries()) {
    const idx = await indexAsset(a, { onStatus, signal, onProgress: (f, m) => onProgress((i + f) / assets.length, m) });
    hits.push(...hitsFor(a, idx, q));
  }
  hits.sort((x, y) => y.score - x.score);
  const top = hits[0]?.score ?? 0;
  return hits.filter((x) => x.score > Math.max(0.18, top - 0.06)).slice(0, limit);
}

/** Spoken-word search: cached transcripts + captions on the timeline. Hits carry source or timeline times. */
export async function searchWords(query, p = store.project) {
  const q = query.toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, ' ').split(/\s+/).filter(Boolean); if (!q.length) return [];
  const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}']+/gu, '');
  const find = (words) => { const out = []; for (let i = 0; i + q.length <= words.length; i++) if (q.every((w, k) => norm(words[i + k].text).startsWith(w))) out.push(i); return out; };
  const hits = [];
  for (const a of Object.values(p.assets)) {
    if (a.internal || !(a.kind === 'video' || a.kind === 'audio')) continue;
    const rec = (await storage.getMeta(`transcript:${a.id}:${whisperCacheTag()}`).catch(() => null)) || (await storage.getMeta(`transcript:${a.id}:default`).catch(() => null)) || (a.transcript?.length ? { words: a.transcript } : null);
    const ws = rec?.words || []; if (!ws.length) continue;
    for (const i of find(ws)) hits.push({ assetId: a.id, t: ws[i].start, end: ws[i + q.length - 1].end, text: ws.slice(Math.max(0, i - 4), i + q.length + 6).map((w) => w.text).join(' '), kind: 'speech' });
  }
  for (const c of Object.values(p.clips)) {
    if (c.type !== 'caption' || !c.caption?.words?.length) continue;
    const ws = c.caption.words;
    for (const i of find(ws)) hits.push({ clipId: c.id, timeline: c.start + ws[i].start, text: ws.slice(Math.max(0, i - 4), i + q.length + 6).map((w) => w.text).join(' '), kind: 'caption' });
  }
  return hits.slice(0, 60);
}

const STOP = new Set('a an the and or but if then so to of in on at by for with from up down out over under about into than that this these those is are was were be been being am do does did have has had i you he she it we they me him her us them my your his its our their what which who whom whose when where why how all any both each few more most other some such no nor not only own same too very can will just should now there here like really yeah okay ok um uh going gonna want get got know think thing things lot also well right one two'.split(' '));
/** The few most "visual" words of a sentence: content words, longest / rarest first. */
export function keywords(text, n = 3) {
  const ws = String(text).toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w));
  return [...new Set(ws)].sort((a, b) => b.length - a.length).slice(0, n);
}
/** B-roll ideas: for each line [{start,end,text}] the best matching shot not from the excluded assets. */
export async function suggestBroll(lines, { exclude = new Set(), minScore = 0.22, onStatus = () => {}, onProgress = () => {}, signal } = {}) {
  const assets = searchableAssets().filter((a) => !exclude.has(a.id));
  if (!assets.length) throw new Error('Import some B-roll (other clips or photos) first — the suggestions come from your own media');
  const idx = [];
  for (const [i, a] of assets.entries()) idx.push([a, await indexAsset(a, { onStatus, signal, onProgress: (f, m) => onProgress(((i + f) / assets.length) * 0.7, m) })]);
  const out = [], used = new Map();
  for (const [li, line] of lines.entries()) {
    if (signal?.aborted) throw new Error('Cancelled');
    const kw = keywords(line.text); if (!kw.length) continue;
    const q = await embedText(`a photo of ${kw.join(' ')}`);
    let best = null;
    for (const [a, ix] of idx) for (const hh of hitsFor(a, ix, q, 3)) {
      const pen = (used.get(a.id + ':' + Math.round(hh.t / 3)) || 0) * 0.05; // spread suggestions over different shots
      if (hh.score - pen > (best?.adj ?? -1)) best = { ...hh, adj: hh.score - pen };
    }
    if (best && best.score >= minScore) { out.push({ line, keywords: kw, ...best }); const k = best.assetId + ':' + Math.round(best.t / 3); used.set(k, (used.get(k) || 0) + 1); }
    onProgress(0.7 + ((li + 1) / lines.length) * 0.3, `Matching line ${li + 1}/${lines.length}`);
  }
  return out;
}
