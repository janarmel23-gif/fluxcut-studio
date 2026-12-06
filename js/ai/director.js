// Smart Director: turns analysis (highlights, speech activity, transcript, chapters) plus a
// creative brief into an edit plan — segments, title, hook, description, tags, chapters,
// thumbnail time and Shorts picks — then builds it as a new, fully editable project.
//
// Providers:
//   rules  – built-in heuristics, fully offline (default)
//   local  – a small LLM running on your GPU via WebLLM (WebGPU; ~2 GB one-time download)
//   claude – Claude via the Anthropic API with YOUR OWN key (stored only in this browser).
//            Only text is sent (timestamps, highlight tags, transcript) — never media.
import { offlineOnly, modelReady } from './offline.js';
import { store } from '../core/store.js';
import { clamp, uid } from '../core/util.js';
import { newProject, newClip, newTrack } from '../core/model.js';
import { TEXT_PRESETS } from '../core/defs.js';
import { runAnalysis } from '../engine/longmedia.js';
import { assetTranscript } from './ai.js';
import { buildReel, fmtT } from './highlights.js';
import { detectChapters, youtubeChapters } from './tutorial.js';
import { HOP } from './features.js';

export const STYLES = {
  youtube: { label: 'YouTube video (long-form)', target: 600, fx: false },
  tutorial: { label: 'Tutorial / walkthrough', target: 900, fx: false },
  gaming: { label: 'Gaming highlight reel', target: 240, fx: true },
  short: { label: 'Short / TikTok / Reel (≤60 s)', target: 55, fx: true, aspect: '9:16' },
};
export const CLAUDE_MODELS = { 'claude-opus-5-5': 'Claude Opus 5.5 (best)', 'claude-sonnet-5-5': 'Claude Sonnet 5.5 (faster)', 'claude-haiku-5-5': 'Claude Haiku 5.5 (cheapest)' };
export const LOCAL_MODEL = 'Llama-3.2-3B-Instruct-q4f16_1-MLC';
const KEY = 'fluxcut.claudeKey', MODEL = 'fluxcut.claudeModel';
export const claudeKey = { get: () => localStorage.getItem(KEY) || '', set: (k) => (k ? localStorage.setItem(KEY, k.trim()) : localStorage.removeItem(KEY)), model: () => localStorage.getItem(MODEL) || 'claude-opus-5-5', setModel: (m) => localStorage.setItem(MODEL, m) };

// ── context ──────────────────────────────────────────────────────────
function speechRegions(an, duration) {
  const v = an?.audio?.voice; if (!v?.length) return [];
  const s = Float32Array.from(v).sort(); const thr = Math.max(s[Math.floor(v.length * 0.1)] + 9, s[Math.floor(v.length * 0.95)] - 26);
  const out = []; let st = null;
  for (let i = 0; i <= v.length; i++) { const on = i < v.length && v[i] >= thr; if (on && st == null) st = i; else if (!on && st != null) { out.push([st * HOP, i * HOP]); st = null; } }
  const merged = []; for (const r of out) { const L = merged[merged.length - 1]; if (L && r[0] - L[1] < 1.5) L[1] = r[1]; else merged.push([...r]); }
  return merged.filter(([a, b]) => b - a > 0.8).map(([a, b]) => [Math.max(0, a - 0.25), Math.min(duration, b + 0.35)]);
}
const sentencesOf = (words) => { const out = []; let cur = null; for (let i = 0; i < words.length; i++) { const w = words[i]; if (!cur || w.start - words[i - 1].end > 0.8 || /[.!?]$/.test(words[i - 1].text)) { cur = { t: w.start, e: w.end, text: '' }; out.push(cur); } cur.text += (cur.text ? ' ' : '') + w.text.trim(); cur.e = w.end; } return out; };

/** Gather everything the director needs for one source asset. */
export async function gatherContext(assetId, { useTranscript = true, log = () => {}, onProgress = () => {} } = {}) {
  const a = store.project.assets[assetId]; if (!a) throw new Error('Pick a source video');
  log(`Analyzing ${a.name}…`);
  const an = await runAnalysis(a, { mode: 'highlight', onProgress: (f, m) => onProgress(f * (useTranscript ? 0.5 : 1), m) });
  const duration = a.duration || an?.until || 0;
  let words = [];
  if (useTranscript && a.hasAudio !== false) {
    try { log('Transcribing speech (local Whisper)…'); onProgress(0.55, 'Transcribing…'); words = await assetTranscript(a, log); } catch (e) { log('Transcript skipped: ' + e.message); }
  }
  const chapters = words.length ? detectChapters(words) : [];
  return { asset: a, duration, an, words, sentences: sentencesOf(words), chapters, speech: speechRegions(an, duration), highlights: (a.highlights || []).filter((h) => h.status !== 'reject') };
}

// ── plan schema + sanitizer ──────────────────────────────────────────
const SEG = { type: 'object', additionalProperties: false, required: ['start', 'end', 'label', 'emphasis'], properties: { start: { type: 'number' }, end: { type: 'number' }, label: { type: 'string' }, emphasis: { type: 'boolean' } } };
export const PLAN_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['title', 'hook', 'description', 'tags', 'thumbnail_time', 'segments', 'chapters', 'shorts'],
  properties: {
    title: { type: 'string' }, hook: { type: 'string' }, description: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } },
    thumbnail_time: { type: 'number' }, segments: { type: 'array', items: SEG },
    chapters: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['time', 'title'], properties: { time: { type: 'number' }, title: { type: 'string' } } } },
    shorts: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['start', 'end', 'hook'], properties: { start: { type: 'number' }, end: { type: 'number' }, hook: { type: 'string' } } } },
  },
};
function sanitize(plan, ctx) {
  const D = ctx.duration; const num = (v, d = 0) => (Number.isFinite(+v) ? +v : d);
  let segs = (plan.segments || []).map((s) => ({ start: clamp(num(s.start), 0, D), end: clamp(num(s.end), 0, D), label: String(s.label || '').slice(0, 80), emphasis: !!s.emphasis })).filter((s) => s.end - s.start >= 0.5).sort((x, y) => x.start - y.start);
  const merged = []; for (const s of segs) { const L = merged[merged.length - 1]; if (L && s.start < L.end) { L.end = Math.max(L.end, s.end); L.emphasis ||= s.emphasis; } else merged.push(s); }
  if (!merged.length) throw new Error('The plan contained no usable segments');
  return {
    title: String(plan.title || ctx.asset.name).slice(0, 100), hook: String(plan.hook || '').slice(0, 80), description: String(plan.description || ''),
    tags: (plan.tags || []).map(String).slice(0, 20), thumbnail_time: clamp(num(plan.thumbnail_time, merged[0].start), 0, D), segments: merged,
    chapters: (plan.chapters || []).map((c) => ({ time: clamp(num(c.time), 0, D), title: String(c.title || '').slice(0, 60) })).sort((x, y) => x.time - y.time),
    shorts: (plan.shorts || []).map((s) => ({ start: clamp(num(s.start), 0, D), end: clamp(num(s.end), 0, D), hook: String(s.hook || '').slice(0, 60) })).filter((s) => s.end - s.start >= 5 && s.end - s.start <= 90).slice(0, 5),
  };
}

// ── rules provider (offline) ─────────────────────────────────────────
const TAG_WORD = { loud: 'LOUD', impact: 'EXPLOSIVE', voice: 'HYPE', laugh: 'FUNNY', motion: 'INSANE', flash: 'CRAZY', hud: 'CLUTCH', chat: 'VIRAL', words: 'UNBELIEVABLE', marker: 'BEST' };
function rulesPlan(ctx, { style, target, brief }) {
  const S = STYLES[style]; const hls = [...ctx.highlights].sort((a, b) => b.score - a.score);
  let segs = [];
  if ((style === 'youtube' || style === 'tutorial') && ctx.speech.length) {
    // keep everything that has speech, tighten pauses; drop the weakest regions if over target
    segs = ctx.speech.map(([s, e]) => ({ start: s, end: e, label: '', emphasis: false, pri: e - s }));
    for (const h of hls.slice(0, 8)) segs.push({ start: h.start, end: h.end, label: h.title || '', emphasis: true, pri: 1e9 });
  } else {
    segs = hls.map((h) => ({ start: h.start, end: h.end, label: h.title || (h.tags || []).map((t) => TAG_WORD[t]).filter(Boolean)[0] || '', emphasis: true, pri: h.score }));
    if (!segs.length && ctx.speech.length) segs = ctx.speech.map(([s, e]) => ({ start: s, end: e, label: '', emphasis: false, pri: e - s }));
  }
  if (!segs.length) segs = [{ start: 0, end: Math.min(ctx.duration, target), label: '', emphasis: false, pri: 1 }];
  segs.sort((a, b) => b.pri - a.pri); const keep = []; let tot = 0;
  for (const s of segs) { const d = s.end - s.start; if (tot + d > target * 1.05 && keep.length) continue; keep.push(s); tot += d; }
  if (style === 'short' && keep.length > 1) keep.length = 1;
  const top = hls[0]; const tag = top ? (top.tags || []).map((t) => TAG_WORD[t]).find(Boolean) || 'EPIC' : '';
  const kw = ctx.chapters.slice(1, 4).map((c) => c.title.split(' · ')[0]).filter(Boolean);
  const name = ctx.asset.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
  const title = brief?.trim() ? brief.trim().slice(0, 70)
    : style === 'tutorial' ? (kw[0] ? `How to ${kw[0]} – Step-by-Step${kw[1] ? ` (${kw.slice(1).join(', ')})` : ''}` : `${name} – Step-by-Step Tutorial`)
    : style === 'gaming' ? `${hls.length || 'TOP'} ${tag} MOMENTS 🔥 ${name}`
    : style === 'short' ? `${tag || 'WAIT FOR IT'} 😳 #shorts` : name;
  const hook = style === 'tutorial' ? (kw[0] ? `${kw[0]} in ${Math.max(1, Math.round(tot / 60))} minutes` : `Step-by-step in ${Math.max(1, Math.round(tot / 60))} min`) : top?.title?.replace(/"/g, '') || (style === 'youtube' ? '' : 'WAIT FOR IT 😳');
  const tags = [...new Set([...(kw.map((k) => k.toLowerCase())), ...(style === 'gaming' || style === 'short' ? ['gaming', 'highlights', 'clips'] : ['tutorial', 'howto']), ...(style === 'short' ? ['shorts'] : [])])];
  const chapters = ctx.chapters.map((c) => ({ time: c.t, title: c.title }));
  const description = `${title}\n\n${hook ? hook + '\n\n' : ''}${chapters.length > 2 ? 'Chapters\n{{CHAPTERS}}\n\n' : ''}${tags.map((t) => '#' + t.replace(/\s+/g, '')).join(' ')}`;
  return { title, hook, description, tags, thumbnail_time: top?.peak ?? keep[0].start + 2, segments: keep, chapters, shorts: hls.slice(0, 3).map((h) => ({ start: h.start, end: Math.min(h.end, h.start + 58), hook: h.title || 'WAIT FOR IT 😳' })) };
}

// ── LLM prompt ───────────────────────────────────────────────────────
function promptFor(ctx, { style, target, brief }, maxChars) {
  const r = (x) => Math.round(x * 10) / 10;
  const lines = [];
  lines.push(`SOURCE: "${ctx.asset.name}", duration ${r(ctx.duration)} s (${fmtT(ctx.duration)}).`);
  lines.push(`FORMAT: ${STYLES[style].label}. Target output length ≈ ${target} s.`);
  if (brief?.trim()) lines.push(`CREATOR BRIEF: ${brief.trim()}`);
  if (ctx.highlights.length) { lines.push('\nDETECTED HIGHLIGHT CANDIDATES (source seconds; score = hype, higher is better):'); for (const h of ctx.highlights.slice(0, 40)) lines.push(`- ${r(h.start)}–${r(h.end)} peak ${r(h.peak)} score ${r(h.score)} [${(h.tags || []).join(',')}]${h.title ? ' "' + h.title + '"' : ''}${h.status === 'keep' ? ' (creator marked KEEP)' : ''}`); }
  if (ctx.speech.length) { lines.push('\nSPEECH-ACTIVE REGIONS (source seconds, silence between them):'); lines.push(ctx.speech.slice(0, 400).map(([a, b]) => `${r(a)}-${r(b)}`).join(', ')); }
  if (ctx.chapters.length) { lines.push('\nAUTO-DETECTED TOPIC BOUNDARIES:'); for (const c of ctx.chapters) lines.push(`- ${r(c.t)}: ${c.title}`); }
  if (ctx.sentences.length) {
    lines.push('\nTRANSCRIPT (source seconds):'); let used = lines.join('\n').length;
    for (const s of ctx.sentences) { const l = `[${r(s.t)}–${r(s.e)}] ${s.text}`; if (used + l.length > maxChars) { lines.push('[…transcript truncated…]'); break; } lines.push(l); used += l.length + 1; }
  }
  return lines.join('\n');
}
const SYSTEM = `You are an expert video editor and YouTube strategist working inside a browser video editor. You receive analysis of ONE source recording (highlight candidates, speech regions, topic boundaries and/or transcript, all in source seconds) and a target format. Produce an edit plan.

Rules:
- segments: source time ranges to keep, in the order they should play (chronological unless a cold-open hook clearly helps). Cut dead air, false starts, repeated takes, rambling and off-topic parts; never cut mid-sentence (use speech regions / transcript timings). Total length should be close to the target. Mark the most exciting segments emphasis=true (they get zoom/slow-mo/SFX in gaming formats). label = a 2–5 word on-screen caption or empty string.
- title: a specific, curiosity-driving video title (≤70 chars), no clickbait lies. hook: a short on-screen line for the first 3 seconds (≤6 words).
- description: 2–4 sentences for YouTube, then a blank line and hashtags. If chapters exist, include the literal placeholder {{CHAPTERS}} on its own line where the chapter list should go.
- chapters: in SOURCE seconds, first at the first kept segment, only for long-form (≥3 chapters, ≥10 s apart), else empty. tags: 5–15 lowercase search tags.
- thumbnail_time: the single most visually striking moment (source seconds).
- shorts: up to 3 self-contained 15–58 s vertical-clip candidates with a hook line each.
Respond with JSON only.`;

async function claudePlan(ctx, opts) {
  const key = claudeKey.get(); if (!key) throw new Error('Add your Anthropic API key in the Director settings first');
  const model = opts.model || claudeKey.model();
  const { default: Anthropic } = await import(/* @vite-ignore */ 'https://esm.sh/@anthropic-ai/sdk').catch(() => { throw Object.assign(new Error('Could not load the Claude library (no internet?)'), { offline: true }); });
  const client = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true });
  const req = {
    model, max_tokens: 16000, system: SYSTEM,
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: PLAN_SCHEMA } },
    messages: [{ role: 'user', content: promptFor(ctx, opts, 400000) }],
  };
  // Opus / Sonnet: let the API retry policy declines on a fallback model automatically
  if (model !== 'claude-haiku-5-5') { req.betas = ['server-side-fallback-2026-07-01']; req.fallbacks = 'default'; }
  opts.log?.(`Asking ${CLAUDE_MODELS[model] || model}…`);
  let res;
  try { res = await client.beta.messages.stream(req).finalMessage(); }
  catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new Error('Anthropic API key was rejected — check it in Director settings');
    if (e instanceof Anthropic.RateLimitError) throw new Error('Anthropic rate limit hit — wait a moment and try again');
    if (e instanceof Anthropic.APIConnectionError) throw Object.assign(new Error('Could not reach Claude: ' + e.message), { offline: true });
    if (e instanceof Anthropic.APIError) throw new Error(`Anthropic API error ${e.status ?? ''}: ${e.message}`);
    throw e;
  }
  if (res.stop_reason === 'refusal') throw new Error(`Claude declined this request${res.stop_details?.explanation ? ': ' + res.stop_details.explanation : ''}`);
  if (res.stop_reason === 'max_tokens') throw new Error('The plan was cut off (max tokens) — try a shorter source or target');
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return JSON.parse(text);
}

let webllm = null;
/** The local GPU language model (WebLLM) — downloaded once (~2 GB), then runs offline. */
export async function localEngine(onProgress = () => {}) {
  if (!navigator.gpu) throw new Error('Local AI needs WebGPU (Chrome / Edge 113+)');
  if (!webllm) {
    const W = await import(/* @vite-ignore */ 'https://esm.run/@mlc-ai/web-llm');
    webllm = await W.CreateMLCEngine(LOCAL_MODEL, { initProgressCallback: (p) => onProgress(p.progress || 0, p.text || 'Loading local model…') });
  }
  return webllm;
}
export const localEngineLoaded = () => !!webllm;
export async function releaseLocalEngine() { const e = webllm; webllm = null; try { await e?.unload?.(); } catch {} }
async function localPlan(ctx, opts) {
  await localEngine(opts.onProgress);
  opts.log?.('Thinking on your GPU…');
  const r = await webllm.chat.completions.create({
    messages: [{ role: 'system', content: SYSTEM + '\nJSON keys: title, hook, description, tags[], thumbnail_time, segments[{start,end,label,emphasis}], chapters[{time,title}], shorts[{start,end,hook}].' }, { role: 'user', content: promptFor(ctx, opts, 9000) }],
    response_format: { type: 'json_object' }, temperature: 0.3, max_tokens: 2500,
  });
  const txt = r.choices?.[0]?.message?.content || '{}'; const m = txt.match(/\{[\s\S]*\}/);
  return JSON.parse(m ? m[0] : txt);
}

/** Produce a sanitized plan. opts: { provider, style, target, brief, model, log, onProgress } */
export async function makePlan(ctx, opts = {}) {
  const o = { style: 'youtube', provider: 'rules', ...opts }; o.target ||= STYLES[o.style].target;
  let raw;
  if (o.provider === 'claude' && offlineOnly()) throw new Error('Offline-only mode is on — turn it off in ✨ AI → Built-in AI to use Claude, or pick the built-in rules');
  // online/offline: with no internet the built-in rules take over instead of failing
  const fallBack = (why) => { o.log?.(`✈ ${why}: using the built-in rules instead`); o.provider = 'rules'; };
  if (!navigator.onLine && o.provider === 'claude') fallBack('No internet, so Claude cannot be reached');
  if (!navigator.onLine && o.provider === 'local' && !localEngineLoaded() && !(await modelReady('llm'))) fallBack('No internet and the local AI model is not saved on this device');
  if (o.provider === 'claude') { try { raw = await claudePlan(ctx, o); } catch (e) { if (!e.offline) throw e; console.warn(e); fallBack('Claude could not be reached (is the internet down?)'); } }
  else if (o.provider === 'local') raw = await localPlan(ctx, o);
  if (o.provider !== 'claude' && o.provider !== 'local') raw = rulesPlan(ctx, o);
  const plan = sanitize(raw, ctx); plan.provider = o.provider; plan.style = o.style;
  return plan;
}

// ── build ────────────────────────────────────────────────────────────
/** Map a source time → output time for a sequential plan (null if cut). */
function srcToOut(plan, st) { let t = 0; for (const s of plan.segments) { if (st >= s.start && st <= s.end) return t + (st - s.start); t += s.end - s.start; } return null; }

/** Build the plan into a new project (returned, not opened). */
export async function buildPlan(plan, ctx) {
  const src = store.project; const S = STYLES[plan.style] || STYLES.youtube;
  const p = newProject(plan.title); p.kind = 'director'; p.parentId = src.id;
  p.settings = { ...src.settings }; p.master = structuredClone(src.master);
  const hls = plan.segments.map((s) => ({ id: uid('hl'), start: s.start, end: s.end, peak: (s.start + s.end) / 2, score: s.emphasis ? 1 : 0.5, title: s.label, tags: [], status: 'keep' }));
  const fx = S.fx;
  await buildReel(p, ctx.asset.id, hls, { order: 'chrono', transitions: fx, transType: 'flash', slowmo: false, punch: fx, shake: false, sfx: fx, title: null, aspect: S.aspect });
  if (plan.style === 'short') { // reframe horizontal footage: fill the vertical frame, follow the centre
    for (const c of Object.values(p.clips)) if (c.type === 'video') c.fit = 'fill';
  }
  if (plan.hook) {
    const T = newTrack('text', 'HOOK'); p.tracks.unshift(T); // own track: segment labels live on T1
    const preset = plan.style === 'short' ? TEXT_PRESETS.hook : TEXT_PRESETS.title;
    const h = newClip('text', { trackId: T.id, start: 0, duration: 3, name: 'Hook', text: { ...structuredClone(preset.text), content: plan.hook, size: Math.round(p.settings.height * (plan.style === 'short' ? 0.048 : 0.075)) } });
    h.props.y.v = -p.settings.height * (plan.style === 'short' ? 0.3 : 0.32); p.clips[h.id] = h;
  }
  const chapters = plan.chapters.map((c) => ({ t: srcToOut(plan, c.time), title: c.title })).filter((c) => c.t != null);
  for (const c of chapters) p.markers.push({ id: uid('mk'), time: c.t, type: 'chapter', label: c.title, color: '#a78bfa' });
  const chapterText = chapters.length >= 3 ? youtubeChapters(chapters) : '';
  p.publish = {
    title: plan.title, hook: plan.hook, tags: plan.tags, provider: plan.provider,
    description: plan.description.replace('{{CHAPTERS}}', chapterText).replace(/\n{3,}/g, '\n\n').trim(),
    thumbnailTime: srcToOut(plan, plan.thumbnail_time) ?? 0, thumbnailSource: plan.thumbnail_time,
    shorts: plan.shorts, chapters: chapterText,
  };
  return p;
}
