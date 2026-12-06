// Subtitles & translation — all on this device, no account:
//  • Opus-MT models (≈113 MB per language) for the most common languages
//  • M2M100 (≈630 MB, once) for 100 languages incl. Filipino/Tagalog, Cebuano, Ilocano, Japanese, Korean…
//  • Whisper "translate": speech in any language → English subtitles
//  • SRT / VTT import + export
import { store } from '../core/store.js';
import { newClip, newTrack, trackClips, clipEnd, srcSpan, clipHasAudio } from '../core/model.js';
import { downloadBlob, sleep } from '../core/util.js';
import { getPipeline, transcribe } from './models.js';
import { markReady, repoCached } from './offline.js';

export const LANGS = {
  en: 'English', es: 'Spanish', fr: 'French', de: 'German', it: 'Italian', pt: 'Portuguese', nl: 'Dutch', ru: 'Russian', uk: 'Ukrainian',
  zh: 'Chinese', ja: 'Japanese', ko: 'Korean', tl: 'Filipino (Tagalog)', ceb: 'Cebuano', ilo: 'Ilocano', hi: 'Hindi', ar: 'Arabic',
  id: 'Indonesian', ms: 'Malay', vi: 'Vietnamese', th: 'Thai', tr: 'Turkish', pl: 'Polish', el: 'Greek', he: 'Hebrew', sv: 'Swedish',
  da: 'Danish', fi: 'Finnish', cs: 'Czech', hu: 'Hungarian', ro: 'Romanian', af: 'Afrikaans', bn: 'Bengali', ur: 'Urdu', ta: 'Tamil', fa: 'Persian', sw: 'Swahili',
};
const OPUS = { es: 'es', fr: 'fr', de: 'de', it: 'it', nl: 'nl', ru: 'ru', uk: 'uk', zh: 'zh', hi: 'hi', ar: 'ar', id: 'id', vi: 'vi', sv: 'sv', da: 'da', fi: 'fi', cs: 'cs', hu: 'hu', ro: 'ro', af: 'af', pt: ['ROMANCE', '>>pt<<'] };
export const M2M_MODEL = 'Xenova/m2m100_418M';
/** Whisper language code for speech recognition (Whisper has no Cebuano / Ilocano → auto). */
export const whisperLang = (code) => (code && code !== 'en' && LANGS[code] && !['ceb', 'ilo'].includes(code) ? code : undefined);

/** Which local model translates from → to, and how big it is. */
export function translationRoute(to, from = 'en') {
  if (from === 'en' && OPUS[to]) { const o = OPUS[to]; const [m, prefix] = Array.isArray(o) ? o : [o, '']; return { model: 'Xenova/opus-mt-en-' + m, prefix, mb: 113, small: true }; }
  return { model: M2M_MODEL, m2m: true, mb: 630 };
}

/** → async (texts[], {onProgress}) → translated texts[] */
export async function getTranslator(to, opts = {}) {
  const o = typeof opts === 'function' ? { onStatus: opts } : opts; const { from = 'en', onStatus = () => {} } = o;
  if (from === to) return async (texts) => texts.slice();
  let r = translationRoute(to, from);
  // small per-language model not saved but the 100-language one is (e.g. offline) → use that
  if (r.small && !(await repoCached(r.model)) && (await repoCached(M2M_MODEL))) r = { model: M2M_MODEL, m2m: true, mb: 630 };
  if (r.m2m) onStatus(`Loading the 100-language translator (≈${r.mb} MB the first time, then offline)…`);
  const pipe = await getPipeline('translation', r.model, { onStatus });
  markReady(r.m2m ? 'translateAll' : 'translate');
  return async (texts, { onProgress = () => {} } = {}) => {
    const out = []; const B = r.m2m ? 4 : 8;
    for (let i = 0; i < texts.length; i += B) {
      const batch = texts.slice(i, i + B).map((t) => (r.prefix ? r.prefix + ' ' : '') + t.replace(/\s+/g, ' ').trim());
      const res = await pipe(batch, r.m2m ? { src_lang: from, tgt_lang: to, max_new_tokens: 256 } : { max_new_tokens: 256 });
      out.push(...(Array.isArray(res) ? res : [res]).map((x) => (x.translation_text || '').trim()));
      onProgress(Math.min(1, (i + B) / texts.length)); onStatus(`Translating ${Math.min(texts.length, i + B)}/${texts.length}…`);
      await sleep(0);
    }
    return out;
  };
}

// ── cues ─────────────────────────────────────────────────────────────
/** Group timed words into subtitle lines (pauses, punctuation, ~2 lines max). */
export function wordsToCues(words, { maxChars = 84, maxGap = 0.7, maxDur = 5.5 } = {}) {
  const cues = []; let cur = null;
  for (const w of words) {
    const txt = String(w.text || '').trim(); if (!txt) continue;
    if (cur && (w.start - cur.end > maxGap || (cur.text + ' ' + txt).length > maxChars || w.end - cur.start > maxDur || /[.!?…]["')\]]?$/.test(cur.text))) { cues.push(cur); cur = null; }
    if (!cur) cur = { start: w.start, end: w.end, text: txt }; else { cur.text += ' ' + txt; cur.end = w.end; }
  }
  if (cur) cues.push(cur);
  return cues;
}

/** Text tracks that hold captions or subtitles. */
export function captionTracks(p = store.project) {
  return p.tracks.filter((t) => t.kind === 'text' && trackClips(p, t.id).some((c) => c.type === 'caption' || /^CC/.test(t.name)));
}

/** Subtitle cues of a track (default: the original captions track). Absolute timeline seconds. */
export function timelineCues({ trackId } = {}) {
  const p = store.project; const tracks = captionTracks(p);
  const tr = trackId ? tracks.find((t) => t.id === trackId) : tracks.find((t) => t.name === 'CC') || tracks.find((t) => trackClips(p, t.id).some((c) => c.type === 'caption')) || tracks[0];
  if (!tr) return [];
  const cues = [];
  for (const c of trackClips(p, tr.id)) {
    if (c.type === 'caption') cues.push(...wordsToCues(c.caption.words.map((w) => ({ text: w.text, start: c.start + w.start, end: c.start + w.end }))).filter((q) => q.end > c.start && q.start < clipEnd(c)));
    else if (c.type === 'text' && c.text?.content?.trim()) cues.push({ start: c.start, end: clipEnd(c), text: c.text.content.replace(/\s*\n\s*/g, ' ').trim() });
  }
  return cues.sort((a, b) => a.start - b.start);
}

function wrap(text, max) {
  text = String(text).trim(); if (text.includes('\n') || text.length <= max) return text;
  if (!/\s/.test(text)) { const n = Math.ceil(text.length / Math.ceil(text.length / Math.round(max * 0.45))); return text.match(new RegExp(`.{1,${n}}`, 'g')).join('\n'); } // CJK
  const words = text.split(/\s+/), lines = Math.ceil(text.length / max), target = text.length / lines; const out = []; let cur = '';
  for (const w of words) { if (cur && (cur + ' ' + w).length > target + 6 && out.length < lines - 1) { out.push(cur); cur = w; } else cur = cur ? cur + ' ' + w : w; }
  if (cur) out.push(cur); return out.join('\n');
}

/** Cues → one editable text clip per line on a subtitle track. Returns created clip ids. */
export function addCaptionCues(cues, { track = 'CC', name = 'Subtitles', replace = true, y, size } = {}) {
  cues = cues.filter((q) => q.end > q.start && String(q.text || '').trim()).sort((a, b) => a.start - b.start);
  if (!cues.length) throw new Error('No subtitle lines to add');
  for (let i = 0; i < cues.length - 1; i++) if (cues[i].end > cues[i + 1].start) cues[i].end = Math.max(cues[i].start + 0.2, cues[i + 1].start);
  const ids = [];
  store.commit(`Add ${name}`, (p) => {
    let tr = p.tracks.find((t) => t.kind === 'text' && t.name === track);
    if (!tr) { tr = newTrack('text', track); p.tracks.unshift(tr); }
    if (replace) for (const c of trackClips(p, tr.id)) delete p.clips[c.id];
    const W = p.settings.width, H = p.settings.height, portrait = H > W;
    const sz = size || Math.round(Math.min(W, H) * (portrait ? 0.055 : 0.05));
    for (const q of cues) {
      const c = newClip('text', {
        trackId: tr.id, start: Math.max(0, q.start), duration: Math.max(0.25, q.end - Math.max(0, q.start)), name: q.text.replace(/\s+/g, ' ').slice(0, 28),
        text: { content: wrap(q.text, portrait ? 24 : 42), size: sz, weight: 700, font: 'Inter', color: '#ffffff', stroke: '#000000', strokeWidth: 5, shadow: 6, animIn: 'none', animOut: 'none', animDur: 0.12, lineHeight: 1.18 },
      });
      c.props.y.v = y ?? (portrait ? H * 0.2 : H * 0.36);
      p.clips[c.id] = c; ids.push(c.id);
    }
  });
  return ids;
}

/** Translate a caption/subtitle track into a new subtitle track. */
export async function translateCaptions({ trackId, to = 'es', from = 'en', hideOriginal = false, log = () => {}, onProgress = () => {} } = {}) {
  const cues = timelineCues({ trackId });
  if (!cues.length) throw new Error('Make captions first (Auto captions, or import an .srt file), then translate them');
  log(`${cues.length} subtitle lines → ${LANGS[to] || to}`);
  const tr = await getTranslator(to, { from, onStatus: log });
  const out = await tr(cues.map((q) => q.text), { onProgress });
  const p = store.project; const src = trackId || captionTracks(p).find((t) => t.name === 'CC')?.id;
  const W = p.settings.width, H = p.settings.height;
  const ids = addCaptionCues(cues.map((q, i) => ({ ...q, text: out[i] || q.text })), { track: 'CC ' + to.toUpperCase(), name: `${LANGS[to] || to} subtitles`, y: hideOriginal ? undefined : H > W ? H * 0.28 : H * 0.42 });
  if (hideOriginal && src) store.commit('Hide original captions', (pp) => { const t = pp.tracks.find((x) => x.id === src); if (t) t.hidden = true; });
  log(`✓ ${ids.length} lines translated on this device`);
  return ids.length;
}

/** Speech in any language → English subtitles (Whisper translate task, local). */
export async function speechToEnglish(clipIds = [], { language, log = () => {}, onProgress = () => {} } = {}) {
  const { sourceAudio } = await import('./voice.js');
  const p = store.project;
  const clips = (clipIds.length ? clipIds.map((id) => p.clips[id]) : Object.values(p.clips)).filter((c) => c && clipHasAudio(p, c)).sort((a, b) => a.start - b.start);
  if (!clips.length) throw new Error('No clips with speech on the timeline');
  const total = clips.reduce((n, c) => n + srcSpan(c), 0); let done = 0; const words = [];
  for (const c of clips) {
    const a = p.assets[c.assetId]; const span = srcSpan(c), rate = Math.max(0.01, c.props.speed.v);
    for (let w0 = c.in; w0 < c.in + span - 0.2; w0 += 120) {
      const w1 = Math.min(c.in + span, w0 + 120);
      const src = await sourceAudio(a, w0, w1);
      const buf = new AudioBuffer({ length: src.channels[0].length, numberOfChannels: src.channels.length, sampleRate: src.sampleRate }); src.channels.forEach((d, i) => buf.copyToChannel(d, i));
      const ws = await transcribe(buf, { model: 'Xenova/whisper-tiny', task: 'translate', language, onStatus: log });
      for (const w of ws) { const s = src.start + w.start, e = src.start + w.end; if (s >= c.in - 0.05 && s < c.in + span) words.push({ text: w.text, start: c.start + (s - c.in) / rate, end: c.start + (Math.min(e, c.in + span) - c.in) / rate }); }
      done += w1 - w0; onProgress(done / total);
    }
  }
  markReady('whisperMulti');
  if (!words.length) throw new Error('No speech found');
  return addCaptionCues(wordsToCues(words), { track: 'CC EN', name: 'English subtitles' }).length;
}

// ── SRT / VTT ────────────────────────────────────────────────────────
const tc = (s) => { const m = String(s).trim().replace(',', '.').match(/(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)/); return m ? +(m[1] || 0) * 3600 + +m[2] * 60 + parseFloat(m[3]) : NaN; };
export function parseSubtitles(text) {
  const cues = [];
  for (const b of String(text).replace(/^﻿/, '').replace(/\r/g, '').split(/\n\s*\n/)) {
    const lines = b.split('\n').filter((l) => l.trim()); const i = lines.findIndex((l) => l.includes('-->')); if (i < 0) continue;
    const [a, z] = lines[i].split('-->'); const start = tc(a), end = tc(z.trim().split(/\s+/)[0]);
    const txt = lines.slice(i + 1).join('\n').replace(/<[^>]+>/g, '').replace(/\{\\[^}]*\}/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
    if (isFinite(start) && isFinite(end) && end > start && txt) cues.push({ start, end, text: txt });
  }
  return cues;
}
const fmt = (t, sep) => { const ms = Math.max(0, Math.round(t * 1000)); const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${sep}${String(ms % 1000).padStart(3, '0')}`; };
export const toSRT = (cues) => cues.map((q, i) => `${i + 1}\n${fmt(q.start, ',')} --> ${fmt(q.end, ',')}\n${q.text}\n`).join('\n');
export const toVTT = (cues) => 'WEBVTT\n\n' + cues.map((q) => `${fmt(q.start, '.')} --> ${fmt(q.end, '.')}\n${q.text}\n`).join('\n');

export async function importSubtitles(file, { offset = 0 } = {}) {
  const cues = parseSubtitles(await file.text()).map((q) => ({ ...q, start: q.start + offset, end: q.end + offset }));
  if (!cues.length) throw new Error('No subtitles found in ' + file.name);
  const base = file.name.replace(/\.[^.]+$/, ''); const lang = (base.match(/[._-]([a-z]{2,3})$/i) || [])[1];
  return addCaptionCues(cues, { track: lang ? 'CC ' + lang.toUpperCase() : 'CC SRT', name: 'Subtitles' }).length;
}
export function exportSubtitles({ trackId, format = 'srt' } = {}) {
  const cues = timelineCues({ trackId }); if (!cues.length) throw new Error('No captions or subtitles on the timeline yet');
  const p = store.project; const tr = p.tracks.find((t) => t.id === trackId); const suffix = tr && tr.name !== 'CC' ? '.' + tr.name.replace(/^CC\s*/, '').toLowerCase() : '';
  const name = `${(p.name || 'subtitles').replace(/[\\/:*?"<>|]+/g, '_')}${suffix}.${format}`;
  downloadBlob(new Blob([format === 'vtt' ? toVTT(cues) : toSRT(cues)], { type: format === 'vtt' ? 'text/vtt' : 'application/x-subrip' }), name);
  return cues.length;
}
