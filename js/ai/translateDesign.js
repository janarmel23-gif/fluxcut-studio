// Translate the whole design (v2.3, like Canva's Translate): every title and text layer (and caption words) of the
// open timeline, on this device with the built-in translators (Opus-MT per language, or the 100-language M2M100).
// copy: true first duplicates the timeline ("… · Español") and translates the copy, so the original stays.
// Line breaks are kept: each line is translated on its own. Each run is one undo step.
import { store } from '../core/store.js';
import { getTranslator, LANGS } from './translate.js';
import { duplicateTimeline, renameTimeline, openTimeline, activeTimeline, timelineName } from '../core/timelines.js';

/** The texts to translate: [{ clipId, lines }] for text clips, [{ clipId, caption: true, lines }] for captions. */
export function designTexts(p = store.project) {
  const out = [];
  for (const c of Object.values(p.clips)) {
    if (c.type === 'text' && c.text?.content?.trim()) out.push({ clipId: c.id, lines: c.text.content.split('\n') });
    else if (c.type === 'caption' && c.caption?.words?.length) out.push({ clipId: c.id, caption: true, lines: [c.caption.words.map((w) => w.text || '').join(' ').trim()] });
  }
  return out;
}
/** Spread a translated caption line back over the original word timings (evenly by character count). */
export function respreadWords(words, text) {
  const toks = text.split(/\s+/).filter(Boolean); if (!toks.length || !words.length) return words;
  const t0 = words[0].start, t1 = words[words.length - 1].end, total = toks.reduce((a, w) => a + w.length + 1, 0);
  let at = t0;
  return toks.map((w) => { const d = ((t1 - t0) * (w.length + 1)) / total; const o = { ...words[0], text: w, start: at, end: at + d }; at += d; return o; });
}

/** Translate the open timeline's texts (or a translated copy of it). Returns { texts, timeline }. */
export async function translateDesign(to, { from = 'en', copy = true, log = () => {}, onProgress = () => {} } = {}) {
  if (!designTexts().length) throw new Error('There is no text to translate on this timeline');
  log('Loading the translator (on this device)…');
  const tr = await getTranslator(to, { from, onStatus: log });
  if (copy) {
    const src = activeTimeline(), nid = duplicateTimeline(src);
    if (nid) { renameTimeline(nid, `${timelineName(src)} · ${LANGS[to] || to}`); openTimeline(nid); }
  }
  const items = designTexts();
  // unique lines only (titles repeat a lot), empty lines kept as they are
  const uniq = [...new Set(items.flatMap((i) => i.lines).map((l) => l.trim()).filter(Boolean))];
  const done = await tr(uniq, { onProgress: (f) => onProgress(f * 0.95) });
  const map = new Map(uniq.map((l, i) => [l, done[i] || l]));
  store.commit(`Translate design → ${LANGS[to] || to}`, (p) => {
    for (const it of items) {
      const c = p.clips[it.clipId]; if (!c) continue;
      const lines = it.lines.map((l) => (l.trim() ? map.get(l.trim()) : l));
      if (it.caption) c.caption.words = respreadWords(c.caption.words, lines[0]);
      else c.text.content = lines.join('\n');
    }
  });
  onProgress(1);
  log(`✓ Translated ${items.length} text${items.length === 1 ? '' : 's'} into ${LANGS[to] || to}${copy ? ' (on a new timeline: the original is untouched)' : ''}`);
  return { texts: items.length, timeline: copy ? activeTimeline() : null };
}
