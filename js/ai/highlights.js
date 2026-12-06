// Gaming highlight engine: fuses audio, voice, motion, HUD, chat, speech-keyword and marker
// signals into a "hype score" over time, picks moments with build-up, and turns them into
// editable highlight reels and vertical Shorts (facecam + gameplay layouts, kill-cam FX).
import { store } from '../core/store.js';
import { uid, clamp } from '../core/util.js';
import { P, addKey } from '../core/keyframes.js';
import { newProject, newClip, newTrack, newEffect, trackClips, clipEnd } from '../core/model.js';
import { ASPECTS } from '../core/defs.js';
import * as storage from '../core/storage.js';
import { runAnalysis, loadAnalysis, demuxerFor } from '../engine/longmedia.js';
import { decodeAudioRange } from '../engine/demux.js';
import { ensureRuntime } from '../engine/media.js';
import { rollingZ, smoothArr, median, HOP, VOICE_RATE } from './features.js';
import { transcribe } from './models.js';
import { sfxAsset } from './sfx.js';

// ── presets ──────────────────────────────────────────────────────────
const W0 = { loud: 1, impact: 1, voice: 1, laugh: 0.8, motion: 0.6, flash: 0.5, scene: 0.2, hud: 1.2, chat: 1.2, words: 1.3, marker: 2 };
export const GAME_PRESETS = {
  fps: { name: 'FPS / Shooter', desc: 'Gunfights, kills, clutches', w: { ...W0, impact: 1.3, flash: 0.8, hud: 1.5 }, preroll: 7, postroll: 3, minLen: 6, maxLen: 30 },
  br: { name: 'Battle royale', desc: 'Long fights, final circles, wins', w: { ...W0, loud: 1.1, hud: 1.4 }, preroll: 10, postroll: 4, minLen: 8, maxLen: 40 },
  moba: { name: 'MOBA / Strategy', desc: 'Team fights, objectives', w: { ...W0, motion: 0.8, impact: 0.8, hud: 1.6, scene: 0.1 }, preroll: 12, postroll: 4, minLen: 8, maxLen: 45 },
  horror: { name: 'Horror / Reactions', desc: 'Jump scares, screams, laughter', w: { ...W0, voice: 1.7, laugh: 1.5, loud: 1.2, motion: 0.3, hud: 0.3 }, preroll: 6, postroll: 5, minLen: 5, maxLen: 25 },
  racing: { name: 'Sports / Racing', desc: 'Crashes, overtakes, goals', w: { ...W0, motion: 1.1, scene: 0.6, impact: 1.1 }, preroll: 7, postroll: 4, minLen: 6, maxLen: 30 },
  chatting: { name: 'Just chatting / IRL', desc: 'Funny moments, chat reactions', w: { ...W0, voice: 1.3, laugh: 1.7, chat: 1.7, loud: 0.4, motion: 0.2, impact: 0.3, hud: 0 }, preroll: 8, postroll: 5, minLen: 6, maxLen: 40 },
};
export const SIGNALS = { loud: '🔊 Loud moment', impact: '💥 Impact / explosion', voice: '🗣 Hype voice', laugh: '😂 Laughter', motion: '🏃 Fast action', flash: '⚡ Flash', scene: '🎬 Scene change', hud: '🎯 HUD event', chat: '💬 Chat spike', words: '🗣 Keyword', marker: '📌 Your marker' };
export const DEFAULT_KEYWORDS = ["let's go", 'lets go', 'no way', 'oh my god', 'oh my gosh', 'clip that', 'clip it', 'holy', 'insane', 'what the', 'gg', "i'm dead", 'oh no', 'run', 'help', 'nice', 'yes', 'wait', 'bro', 'clutch', 'one tap', 'headshot', 'ace', 'victory', 'we won'];
/** Common HUD regions (normalized) for kill feeds / banners — editable in the panel. */
export const HUD_PRESETS = { killfeed: { name: 'Kill feed (top-right)', x: 0.7, y: 0.03, w: 0.28, h: 0.22 }, banner: { name: 'Center banner', x: 0.3, y: 0.3, w: 0.4, h: 0.2 }, score: { name: 'Scoreboard (top-center)', x: 0.38, y: 0.0, w: 0.24, h: 0.08 }, bottomleft: { name: 'Bottom-left HUD', x: 0.0, y: 0.75, w: 0.28, h: 0.25 } };

// ── chat replay import ───────────────────────────────────────────────
const HYPE = /\b(pog|pogchamp|poggers|pogu|kekw|lul|lol|lmao|lmfao|omegalul|w+|ez|clip|holy|no way|wtf|gg|insane|monkas|pepega|lets ?go|let'?s go|hype|sheesh|wow|omg|goat|cracked)\b|!{2,}|\?{3,}/i;
/** Parse Twitch/YouTube chat replays (TwitchDownloader JSON, chat-downloader JSON, yt-dlp live_chat, text logs). */
export function parseChat(text) {
  const msgs = []; const t = text.trim();
  const push = (sec, user, msg) => { if (isFinite(sec)) msgs.push({ t: sec, user: user || '', msg: msg || '' }); };
  if (t.startsWith('{') || t.startsWith('[')) {
    try {
      const j = JSON.parse(t);
      if (Array.isArray(j?.comments)) for (const c of j.comments) push(c.content_offset_seconds, c.commenter?.display_name, c.message?.body ?? c.message?.fragments?.map((f) => f.text).join(''));
      else if (Array.isArray(j)) for (const c of j) push(c.time_in_seconds ?? c.offset ?? c.t ?? (c.timestamp_ms ? c.timestamp_ms / 1000 : NaN), c.author?.name ?? c.user ?? c.author, c.message ?? c.text ?? c.msg);
      if (msgs.length) return finish(msgs);
    } catch { /* maybe JSON lines */ }
    for (const line of t.split('\n')) {
      try {
        const j = JSON.parse(line); const act = j.replayChatItemAction; if (!act) continue;
        const r = act.actions?.[0]?.addChatItemAction?.item?.liveChatTextMessageRenderer; if (!r) continue;
        push(Number(act.videoOffsetTimeMsec) / 1000, r.authorName?.simpleText, (r.message?.runs || []).map((x) => x.text || x.emoji?.shortcuts?.[0] || '').join(''));
      } catch {}
    }
    if (msgs.length) return finish(msgs);
  }
  let absBase = null;
  for (const line of t.split(/\r?\n/)) {
    let m = line.match(/^\s*\[?\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:[.,]\d+)?\s*\]?\s*[-–]?\s*(?:<?([^:>]{1,40})>?:?\s+)?(.*)$/);
    if (m && !/^\d{4}-/.test(line.trim().replace(/^\[/, ''))) { push((+m[1] || 0) * 3600 + +m[2] * 60 + +m[3], m[4], m[5]); continue; }
    m = line.match(/^\s*\[?(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2}):(\d{2})[^\]]*\]?\s*([^:]{1,40}):\s*(.*)$/);
    if (m) { const abs = Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`) / 1000; absBase ??= abs; push(abs - absBase, m[5], m[6]); }
  }
  return finish(msgs);
  function finish(a) { return a.sort((x, y) => x.t - y.t); }
}
/** Chat activity → per-hop signal (message density + hype emote boost). */
function chatSignal(msgs, n, offset = 0) {
  const raw = new Float32Array(n);
  for (const m of msgs) { const i = Math.round((m.t + offset) / HOP); if (i >= 0 && i < n) raw[i] += 1 + (HYPE.test(m.msg) ? 1.5 : 0); }
  return smoothArr(raw, Math.round(2.5 / HOP));
}

// ── scoring ──────────────────────────────────────────────────────────
function toGrid(times, vals, n) { // irregular video samples → hop grid (linear interpolation)
  const out = new Float32Array(n); if (!times.length) return out; let j = 0;
  for (let i = 0; i < n; i++) { const t = i * HOP; while (j < times.length - 2 && times[j + 1] < t) j++; const t0 = times[j], t1 = times[Math.min(j + 1, times.length - 1)]; const u = t1 > t0 ? clamp((t - t0) / (t1 - t0), 0, 1) : 0; out[i] = vals[j] * (1 - u) + vals[Math.min(j + 1, vals.length - 1)] * u; }
  return out;
}
const pos = (a, cap = 5) => a.map((v) => clamp(v, 0, cap));
function laughSignal(voice40, n) { // 3–7 Hz modulation of the voice envelope (laughs / excited bursts)
  const out = new Float32Array(n); const per = VOICE_RATE * HOP, win = Math.round(VOICE_RATE * 1.2);
  for (let i = 0; i < n; i++) {
    const c = Math.round(i * per), a = Math.max(0, c - win / 2), b = Math.min(voice40.length, c + win / 2); if (b - a < win * 0.6) continue;
    let mean = 0, act = 0; for (let k = a; k < b; k++) { mean += voice40[k]; if (voice40[k] > -45) act++; } mean /= b - a; if (act < (b - a) * 0.5) continue;
    let e0 = 0; for (let k = a; k < b; k++) e0 += (voice40[k] - mean) ** 2; if (e0 < 1e-6) continue;
    let best = 0; for (let lag = 6; lag <= 13; lag++) { let s = 0; for (let k = a; k + lag < b; k++) s += (voice40[k] - mean) * (voice40[k + lag] - mean); best = Math.max(best, s / e0); }
    out[i] = Math.max(0, best - 0.15) * 4 * clamp((mean + 45) / 25, 0, 1.5);
  }
  return out;
}
function bumps(times, n, sigma = 1.5, weightOf = () => 1) {
  const out = new Float32Array(n); const r = Math.round((sigma * 3) / HOP);
  for (const [i0, t] of times.entries()) { const c = Math.round(t / HOP), w = weightOf(i0); for (let i = Math.max(0, c - r); i < Math.min(n, c + r); i++) out[i] = Math.max(out[i], w * Math.exp(-(((i - c) * HOP) ** 2) / (2 * sigma * sigma)) * 4); }
  return out;
}

/** Build per-signal arrays + fused score from an analysis result. */
export function computeSignals(an, { duration, chat, chatOffset = 0, words = [], markers = [], weights }) {
  const n = Math.max(1, Math.ceil((duration || an.until || 1) / HOP));
  const A = an.audio || {}, V = an.video || {};
  const sig = {};
  const hasA = A.rms && A.rms.length > 10;
  const pad = (arr) => { const o = new Float32Array(n); if (arr) o.set(arr.subarray ? arr.subarray(0, n) : arr.slice(0, n)); return o; };
  if (hasA) {
    const rms = pad(A.rms), low = pad(A.low), voice = pad(A.voice), flux = pad(A.flux), pitch = pad(A.pitch);
    sig.loud = pos(rollingZ(rms, 300)).map((v) => Math.max(0, v - 0.8));
    const zl = rollingZ(low, 300), zf = rollingZ(flux, 300); sig.impact = pos(zl.map((v, i) => Math.max(v, zf[i] * 0.8) - 1));
    // voice excitement = voice-band energy above its local norm, boosted when pitch rises
    const voiced = Array.from(pitch).filter((p) => p > 0); const pMed = voiced.length ? median(voiced) : 150;
    const zv = rollingZ(voice, 300); sig.voice = pos(zv.map((v, i) => Math.max(0, v - 0.6) * (1 + clamp((pitch[i] - pMed) / pMed, 0, 1))));
    sig.laugh = A.voice40?.length ? laughSignal(A.voice40, n) : new Float32Array(n);
  }
  if (V.t && V.t.length > 3) {
    sig.motion = pos(rollingZ(toGrid(V.t, V.motion, n), 600)).map((v) => Math.max(0, v - 0.5));
    sig.flash = pos(rollingZ(toGrid(V.t, V.flash, n), 600)).map((v) => Math.max(0, v - 1.5));
    sig.scene = pos(rollingZ(toGrid(V.t, V.scene, n), 600)).map((v) => Math.max(0, v - 2));
  }
  if (an.roi?.length) {
    const hud = new Float32Array(n);
    for (const r of an.roi) { if (!r.t.length) continue; const nov = rollingZ(toGrid(r.t, r.novelty, n), 600), ch = rollingZ(toGrid(r.t, r.change, n), 600); for (let i = 0; i < n; i++) hud[i] = Math.max(hud[i], clamp(Math.max(nov[i], ch[i]) - 1.5, 0, 5)); }
    sig.hud = hud;
  }
  if (chat?.length) sig.chat = pos(rollingZ(chatSignal(chat, n, chatOffset), 1200)).map((v) => Math.max(0, v - 0.8));
  if (words.length) sig.words = bumps(words.map((w) => w.t), n, 1.2, (i) => words[i].w || 1);
  if (markers.length) sig.marker = bumps(markers, n, 2.5);
  const w = weights || W0; const score = new Float32Array(n);
  for (const [k, arr] of Object.entries(sig)) { const wk = w[k] ?? 0; if (!wk) continue; for (let i = 0; i < n; i++) score[i] += wk * arr[i]; }
  return { n, sig, score: smoothArr(score, Math.round(0.8 / HOP)) };
}

/** Pick highlight moments with build-up from a score curve. */
export function pickHighlights(score, sig, an, { count = 12, preroll = 7, postroll = 3, minLen = 6, maxLen = 30, duration, minScore = 0 }) {
  const n = score.length; const sorted = Float32Array.from(score).sort(); const p90 = sorted[Math.floor(n * 0.9)] || 0, mx = sorted[n - 1] || 1;
  const thr = Math.max(minScore, p90 * 0.9, mx * 0.12, 0.3);
  const cands = []; const r = Math.round(2 / HOP);
  for (let i = r; i < n - 1; i++) { const v = score[i]; if (v < thr) continue; let isMax = true; for (let k = Math.max(0, i - r); k <= Math.min(n - 1, i + r); k++) if (score[k] > v) { isMax = false; break; } if (isMax) cands.push(i); }
  cands.sort((a, b) => score[b] - score[a]);
  const rms = an.audio?.voice; const quietNear = (t, span) => { if (!rms?.length) return t; let best = t, bv = Infinity; for (let x = t - span; x <= t + span; x += HOP) { const i = Math.round(x / HOP); if (i < 0 || i >= rms.length) continue; if (rms[i] < bv) { bv = rms[i]; best = x; } } return best; };
  const picks = [];
  for (const i of cands) {
    if (picks.length >= count * 2) break;
    const pk = i * HOP; const peakV = score[i];
    let s = pk - preroll, e = pk + postroll;
    for (let k = i; k > 0 && (i - k) * HOP < preroll * 2; k--) { if (score[k] < peakV * 0.35) { s = Math.min(s, k * HOP - 1.5); break; } }
    for (let k = i; k < n && (k - i) * HOP < postroll * 3; k++) { if (score[k] < peakV * 0.3) { e = Math.max(e, k * HOP + 0.8); break; } }
    s = quietNear(Math.max(0, s), 1.2); e = quietNear(Math.min(duration, e), 1.0);
    if (e - s > maxLen) { s = Math.max(s, pk - maxLen * 0.7); e = Math.min(e, s + maxLen); }
    if (e - s < minLen) { const c = (s + e) / 2; s = Math.max(0, c - minLen / 2); e = Math.min(duration, s + minLen); }
    if (picks.some((p) => s < p.end && e > p.start)) { const o = picks.find((p) => s < p.end && e > p.start); if (Math.max(e, o.end) - Math.min(s, o.start) <= maxLen * 1.2) { o.start = Math.min(o.start, s); o.end = Math.max(o.end, e); } continue; }
    const contrib = Object.entries(sig).map(([k, a]) => { let m = 0; for (let x = Math.max(0, i - 15); x < Math.min(n, i + 15); x++) m = Math.max(m, a[x]); return [k, m]; }).filter(([, v]) => v > 0.6).sort((a, b) => b[1] - a[1]);
    picks.push({ id: uid('hl'), start: +s.toFixed(2), end: +e.toFixed(2), peak: +pk.toFixed(2), raw: peakV, tags: contrib.slice(0, 3).map(([k]) => k), status: 'pending', title: '' });
  }
  const top = picks.sort((a, b) => b.raw - a.raw).slice(0, count);
  const best = top[0]?.raw || 1;
  for (const p of top) { p.score = Math.round((p.raw / best) * 100); p.title = titleFor(p); delete p.raw; }
  return top.sort((a, b) => a.start - b.start);
}
const TITLES = { loud: ['Absolute chaos', 'It got loud', 'Full send'], impact: ['BOOM', 'Massive hit', 'Explosive play'], voice: ['I lost it', 'The reaction 😳', 'Hype moment'], laugh: ["Can't stop laughing 😂", 'Comedy gold', 'I was crying'], motion: ['Insane movement', 'Fast hands', 'Too quick'], flash: ['Flashbang!', 'Lights out'], hud: ['Clean kill', 'Big play', 'Objective secured'], chat: ['Chat went wild', 'Chat lost it', 'Chat: POG'], words: ['"Let\'s gooo"', 'No way…', 'Clip that!'], marker: ['Marked moment', 'Must-clip'], scene: ['Plot twist'] };
function titleFor(p) { const k = p.tags[0]; const list = TITLES[k] || ['Highlight']; return p.wordText ? `"${p.wordText}"` : list[Math.abs(Math.round(p.peak * 7)) % list.length]; }

// ── speech keywords (Whisper on candidate windows only — keeps long VODs fast) ──
async function audioWindow(asset, t0, t1) {
  const r = await ensureRuntime(asset);
  if (r.audio && !asset.large) return { buffer: r.audio, from: t0, to: t1 };
  const dm = await demuxerFor(asset); const { sampleRate, channels } = await decodeAudioRange(dm, t0, t1);
  const buf = new AudioBuffer({ length: channels[0].length, numberOfChannels: channels.length, sampleRate }); channels.forEach((c, i) => buf.copyToChannel(c, i));
  return { buffer: buf, from: 0, to: buf.duration, offset: t0 };
}
export async function keywordPass(asset, windows, keywords = DEFAULT_KEYWORDS, { log = () => {}, model } = {}) {
  const cacheKey = `words:${asset.id}`; const cache = (await storage.getMeta(cacheKey)) || { windows: [], words: [] };
  const hits = []; const kw = keywords.map((k) => k.toLowerCase().trim()).filter(Boolean);
  let done = 0;
  for (const [a, b] of windows) {
    let words = cache.windows.some(([x, y]) => x <= a && y >= b) ? cache.words.filter((w) => w.start >= a && w.end <= b) : null;
    if (!words) {
      log(`Listening ${fmtT(a)}–${fmtT(b)} (${++done}/${windows.length})`);
      const win = await audioWindow(asset, a, b);
      const ws = await transcribe(win.buffer, { from: win.from, to: win.to, model, onStatus: (s) => /Download/.test(s) && log(s) });
      const off = win.offset ?? 0; words = ws.map((w) => ({ text: w.text, start: w.start + (win.offset != null ? off : a), end: w.end + (win.offset != null ? off : a) }));
      cache.windows.push([a, b]); cache.words.push(...words);
    }
    const lower = words.map((w) => w.text.toLowerCase().replace(/[^a-z' ]/g, ''));
    for (let i = 0; i < words.length; i++) for (const k of kw) {
      const parts = k.split(' '); if (parts.every((p, j) => (lower[i + j] || '').replace(/'/g, '') === p.replace(/'/g, ''))) hits.push({ t: words[i].start, text: words.slice(i, i + parts.length).map((w) => w.text).join(' '), w: parts.length > 1 ? 1.3 : 1 });
    }
  }
  await storage.setMeta(cacheKey, cache);
  return hits;
}
const fmtT = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

/**
 * Full pipeline: analyze (resumable) → signals → picks (→ optional keyword refinement).
 * Results are stored on the asset (`asset.highlights`) — small, undoable project data.
 */
export async function detectHighlights(assetId, opts = {}) {
  const { preset = 'fps', weights: wOver = {}, count = 12, rois = [], chat = null, chatOffset = 0, useWords = false, keywords = DEFAULT_KEYWORDS, log = () => {}, onProgress = () => {}, restart = false, model } = opts;
  const asset = store.project.assets[assetId]; if (!asset) throw new Error('Pick a video');
  const cfg = GAME_PRESETS[preset] || GAME_PRESETS.fps; const weights = { ...cfg.w, ...wOver };
  log(`Analyzing ${asset.name} (${fmtT(asset.duration || 0)}) — runs in the background, resumable…`);
  const an = await runAnalysis(asset, { mode: 'highlight', rois, restart, onProgress: (f, m) => onProgress(f * (useWords ? 0.8 : 0.95), m) });
  if (!an) throw new Error('Analysis failed');
  const markers = store.project.markers.filter((m) => m.type === 'marker' || m.type === 'highlight').flatMap((m) => {
    const c = Object.values(store.project.clips).find((c) => c.assetId === assetId && m.time >= c.start && m.time < clipEnd(c)); return c ? [c.in + (m.time - c.start)] : [];
  });
  const duration = asset.duration || an.until;
  let { sig, score } = computeSignals(an, { duration, chat, chatOffset, markers, weights });
  let picks = pickHighlights(score, sig, an, { ...cfg, count: Math.max(count, useWords ? count * 2 : count), duration });
  if (useWords && an.audio?.rms?.length) {
    log('Spotting keywords around candidate moments…');
    const wins = picks.map((p) => [Math.max(0, p.start - 3), Math.min(duration, p.end + 3)]);
    try {
      const words = await keywordPass(asset, wins, keywords, { log, model });
      log(`${words.length} keyword hit(s)`);
      ({ sig, score } = computeSignals(an, { duration, chat, chatOffset, markers, weights, words }));
      picks = pickHighlights(score, sig, an, { ...cfg, count, duration });
      for (const p of picks) { const wd = words.find((w) => w.t >= p.start && w.t <= p.end); if (wd) { p.wordText = wd.text; p.title = `"${wd.text}"`; } }
    } catch (e) { log('Keyword pass skipped: ' + e.message); picks = picks.slice(0, count); }
  }
  const prev = asset.highlights || [];
  for (const p of picks) { const o = prev.find((q) => Math.abs(q.peak - p.peak) < 2); if (o && o.status !== 'pending') { p.status = o.status; p.title = o.title || p.title; } }
  store.commit('Detect highlights', (pp) => { const a = pp.assets[assetId]; a.highlights = picks; a.hlPreset = preset; });
  // UI curve (2 Hz) cached outside the undoable project
  const curve = []; for (let i = 0; i < score.length; i += 5) { let m = 0; for (let k = i; k < Math.min(score.length, i + 5); k++) m = Math.max(m, score[k]); curve.push(+m.toFixed(2)); }
  await storage.setMeta(`hlcurve:${assetId}`, { rate: 2, curve, max: Math.max(...curve, 0.01) });
  onProgress(1, 'Done'); log(`Found ${picks.length} highlight(s)`);
  return picks;
}
export async function highlightCurve(assetId) { return storage.getMeta(`hlcurve:${assetId}`); }

// ── facecam detection ────────────────────────────────────────────────
/** → {x,y,w,h} normalized webcam overlay rect, or null (no facecam / full-frame camera). */
export async function detectFacecam(assetId) {
  const asset = store.project.assets[assetId];
  const an = await loadAnalysis(asset, 'highlight'); const m = an?.maps; if (!m || !m.n) throw new Error('Analyze the video first');
  const { w, h, n } = m; const freq = Array.from(m.skin, (v) => v / n);
  // FaceDetector on analysis thumbnails, when the browser has it
  if ('FaceDetector' in self && an.thumbs?.length) {
    try {
      const fd = new self.FaceDetector({ fastMode: true, maxDetectedFaces: 3 }); const boxes = [];
      for (const th of an.thumbs.filter((_, i) => i % Math.max(1, Math.floor(an.thumbs.length / 24)) === 0)) { const bmp = await createImageBitmap(th.blob); for (const f of await fd.detect(bmp)) boxes.push({ x: f.boundingBox.x / bmp.width, y: f.boundingBox.y / bmp.height, w: f.boundingBox.width / bmp.width, h: f.boundingBox.height / bmp.height }); }
      if (boxes.length >= 3) { const cx = median(boxes.map((b) => b.x + b.w / 2)), cy = median(boxes.map((b) => b.y + b.h / 2)), fw = median(boxes.map((b) => b.w)); const consistent = boxes.filter((b) => Math.abs(b.x + b.w / 2 - cx) < 0.08 && Math.abs(b.y + b.h / 2 - cy) < 0.08).length / boxes.length; if (consistent > 0.5 && fw < 0.3) return camRect(cx, cy, fw, asset); }
    } catch {}
  }
  const mask = freq.map((f) => f > 0.3 ? 1 : 0); const seen = new Uint8Array(w * h); let best = null;
  for (let i = 0; i < w * h; i++) {
    if (!mask[i] || seen[i]) continue; const st = [i]; seen[i] = 1; let x0 = w, y0 = h, x1 = 0, y1 = 0, cnt = 0, fs = 0;
    while (st.length) { const k = st.pop(); const x = k % w, y = (k / w) | 0; cnt++; fs += freq[k]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue; const nk = ny * w + nx; if (mask[nk] && !seen[nk]) { seen[nk] = 1; st.push(nk); } } }
    const score = fs * (cnt / ((x1 - x0 + 1) * (y1 - y0 + 1)));
    if (cnt >= 3 && (!best || score > best.score)) best = { x0, y0, x1, y1, cnt, score };
  }
  if (!best) return null;
  const bw = (best.x1 - best.x0 + 1) / w, bh = (best.y1 - best.y0 + 1) / h;
  if (bw * bh > 0.3) return null; // camera fills the frame (IRL / just chatting)
  return camRect((best.x0 + best.x1 + 1) / 2 / w, (best.y0 + best.y1 + 1) / 2 / h, bw, asset);
}
function camRect(cx, cy, faceW, asset) {
  const ar = (asset.width || 16) / (asset.height || 9); // normalized units → keep a 16:9-ish camera box
  let w = clamp(faceW * 2.8, 0.12, 0.45), hh = (w * ar) / (16 / 9);
  let x = clamp(cx - w / 2, 0, 1 - w), y = clamp(cy - hh * 0.45, 0, 1 - hh);
  // snap to nearest frame edge when close (overlays usually hug a corner/edge)
  if (x < 0.04) x = 0; if (x + w > 0.96) x = 1 - w; if (y < 0.04) y = 0; if (y + hh > 0.96) y = 1 - hh;
  return { x: +x.toFixed(4), y: +y.toFixed(4), w: +w.toFixed(4), h: +hh.toFixed(4) };
}

// ── building edits ───────────────────────────────────────────────────
function videoTrack(p, name, top = false) {
  let t = p.tracks.find((x) => x.name === name); if (t) return t;
  t = newTrack(name.startsWith('A') ? 'audio' : name.startsWith('T') ? 'text' : 'video', name);
  const firstVid = p.tracks.findIndex((x) => x.kind === 'video'), firstAud = p.tracks.findIndex((x) => x.kind === 'audio');
  const at = name.startsWith('A') ? p.tracks.length : name.startsWith('T') ? 0 : top ? (firstVid < 0 ? (firstAud < 0 ? p.tracks.length : firstAud) : firstVid) : (firstAud < 0 ? p.tracks.length : firstAud);
  p.tracks.splice(at, 0, t); return t;
}
/** Place source [s,e] with optional slow-mo around the peak. Returns { clips, end, peakTl }. */
function placeMoment(p, track, asset, s, e, peak, start, fx) {
  const clips = [];
  const add = (a, b, speed, extra = {}) => { const c = newClip('video', { assetId: asset.id, trackId: track.id, start: t, duration: (b - a) / speed, in: a, name: asset.name }); c.props.speed = P(speed); Object.assign(c, extra); p.clips[c.id] = c; clips.push(c); t += c.duration; return c; };
  let t = start; let peakTl = start + (peak - s);
  if (fx.slowmo && peak - 0.5 > s + 0.3 && peak + 1.0 < e - 0.2) {
    add(s, peak - 0.5, 1); peakTl = t + 0.5 / 0.45; const mid = add(peak - 0.5, peak + 1.0, 0.45); mid.props.volume = P(-4); add(peak + 1.0, e, 1);
    if (fx.punch) { const sc = mid.props.scaleX; sc.k = []; const lp = 0.5 / 0.45; addKey(sc, Math.max(0, lp - 0.05), 100, 'linear'); addKey(sc, lp + 0.08, 116, 'easeOut'); addKey(sc, Math.min(mid.duration, lp + 1.2), 104, 'easeInOut'); }
    if (fx.shake) { const sh = newEffect('cameraShake'); sh.params.intensity = P(0); const lp = 0.5 / 0.45; addKey(sh.params.intensity, Math.max(0, lp - 0.02), 0); addKey(sh.params.intensity, lp + 0.05, 22, 'easeOut'); addKey(sh.params.intensity, Math.min(mid.duration, lp + 0.7), 0); mid.effects.push(sh); }
  } else {
    const c = add(s, e, 1); const lp = peak - s;
    if (fx.punch) { const sc = c.props.scaleX; addKey(sc, Math.max(0, lp - 0.05), 100); addKey(sc, lp + 0.08, 114, 'easeOut'); addKey(sc, Math.min(c.duration, lp + 0.9), 100, 'easeInOut'); }
  }
  return { clips, end: t, peakTl };
}

/** Build a highlight reel into project `p` (mutates). */
export async function buildReel(p, assetId, hls, opts = {}) {
  const { order = 'chrono', countdown = false, transitions = true, transType = 'flash', slowmo = true, punch = true, shake = true, sfx = true, title = 'BEST MOMENTS', music = null, aspect } = opts;
  const asset = p.assets[assetId] || store.project.assets[assetId]; p.assets[assetId] ||= structuredClone(asset);
  if (aspect && ASPECTS[aspect]) { const [w, h] = ASPECTS[aspect]; p.settings.width = w; p.settings.height = h; p.settings.aspect = aspect; }
  const list = [...hls].sort(order === 'score' || countdown ? (a, b) => (countdown ? a.score - b.score : b.score - a.score) : (a, b) => a.start - b.start);
  const V1 = videoTrack(p, 'V1'), T1 = videoTrack(p, 'T1'), A2 = videoTrack(p, 'A2');
  for (const c of Object.values(p.clips)) delete p.clips[c.id];
  const impact = sfx ? await sfxAsset('impact', p) : null, whoosh = sfx && transitions ? await sfxAsset('whoosh', p) : null;
  let t = 0;
  if (title) { const tc = newClip('text', { trackId: T1.id, start: 0, duration: 2.2, name: 'Title', text: { content: title, size: Math.round(p.settings.height * 0.09), weight: 900, font: 'Bebas Neue', stroke: '#000000', strokeWidth: 8, animIn: 'pop', animOut: 'fade' } }); p.clips[tc.id] = tc; }
  list.forEach((hl, i) => {
    const { clips, end, peakTl } = placeMoment(p, V1, asset, hl.start, hl.end, hl.peak, t, { slowmo, punch, shake });
    if (i > 0 && transitions) { clips[0].transitionIn = { type: transType, duration: 0.3 }; if (whoosh) { const w = newClip('audio', { assetId: whoosh.id, trackId: A2.id, start: Math.max(0, t - 0.35), duration: whoosh.duration || 0.7, name: 'Whoosh' }); w.props.volume = P(-8); p.clips[w.id] = w; } }
    if (impact) { const im = newClip('audio', { assetId: impact.id, trackId: A2.id, start: Math.max(0, peakTl - 0.03), duration: impact.duration || 1.6, name: 'Impact' }); im.props.volume = P(-6); p.clips[im.id] = im; }
    if (countdown) { const nc = newClip('text', { trackId: T1.id, start: t + 0.1, duration: 1.6, name: `#${list.length - i}`, text: { content: `#${list.length - i}`, size: Math.round(p.settings.height * 0.12), weight: 900, font: 'Bebas Neue', color: '#ffd400', stroke: '#000000', strokeWidth: 8, animIn: 'pop' } }); nc.props.x.v = -p.settings.width * 0.36; nc.props.y.v = -p.settings.height * 0.34; p.clips[nc.id] = nc; }
    else if (hl.title && i < 40) { const lt = newClip('text', { trackId: T1.id, start: t + 0.2, duration: Math.min(2.5, end - t - 0.2), name: hl.title, text: { content: hl.title, size: Math.round(p.settings.height * 0.05), weight: 800, bg: '#000000', bgOpacity: 55, animIn: 'slideLeft', animOut: 'fade' } }); lt.props.x.v = -p.settings.width * 0.28; lt.props.y.v = p.settings.height * 0.36; p.clips[lt.id] = lt; }
    t = end;
  });
  if (music && p.assets[music]) { const A1 = videoTrack(p, 'A1'); const m = newClip('audio', { assetId: music, trackId: A1.id, start: 0, duration: Math.min(t, p.assets[music].duration || t), name: p.assets[music].name }); m.props.volume = P(-16); m.audio.fadeOut = 2; p.clips[m.id] = m; }
  return { duration: t, count: list.length };
}

/** Vertical Short for one highlight → new project (kind 'short'). */
export async function buildShort(src, assetId, hl, opts = {}) {
  const { layout = 'stacked', facecam = null, hook = hl.title || 'WAIT FOR IT 😳', slowmo = true, punch = true, shake = true, sfx = true, maxDur = 60 } = opts;
  const asset = src.assets[assetId]; const p = newProject(`${src.name} – Short: ${hl.title || fmtT(hl.peak)}`);
  p.kind = 'short'; p.parentId = src.id; p.settings = { ...src.settings, width: 1080, height: 1920, aspect: '9:16' };
  p.assets[assetId] = structuredClone(asset);
  const W = 1080, H = 1920, sw = asset.width || 1920, sh = asset.height || 1080;
  let s = hl.start, e = Math.min(hl.end, hl.start + maxDur);
  const V1 = videoTrack(p, 'V1'), V2 = videoTrack(p, 'V2'), T1 = videoTrack(p, 'T1'), A2 = videoTrack(p, 'A2');
  const { clips, end, peakTl } = placeMoment(p, V1, asset, s, e, clamp(hl.peak, s, e), 0, { slowmo, punch: punch && layout !== 'blurfit', shake });
  // action-following pan from motion centroids
  const an = await loadAnalysis(asset, 'highlight').catch(() => null);
  const actionX = (st) => { const V = an?.video; if (!V?.t?.length) return 0.5; let acc = 0, wsum = 0; for (let i = 0; i < V.t.length; i++) { const d = Math.abs(V.t[i] - st); if (d < 1.2) { const w = (V.motion[i] + 0.002) * (1.2 - d); acc += V.cx[i] * w; wsum += w; } } return wsum ? acc / wsum : 0.5; };
  const cam = facecam && layout !== 'gameplay' ? facecam : null;
  const area = cam && layout === 'stacked' ? { y0: Math.round(H * 0.35), h: H - Math.round(H * 0.35) } : { y0: 0, h: H };
  for (const c of clips) {
    c.fit = 'none';
    if (layout === 'blurfit') { c.props.scaleX = P((W / sw) * 100); c.props.y.v = cam ? H * 0.08 : 0; continue; }
    const scale = area.h / sh; const punchK = c.props.scaleX.k?.length ? c.props.scaleX.k.map((k) => ({ ...k, v: (k.v / 100) * scale * 100 })) : null;
    c.props.scaleX = P(scale * 100); if (punchK) c.props.scaleX.k = punchK;
    c.props.y.v = area.y0 + area.h / 2 - H / 2;
    const maxX = Math.max(0, (sw * scale - W) / 2); const step = Math.max(0.6, c.duration / 10); c.props.x = P(0); let prev = null;
    for (let lt = 0; lt <= c.duration + 1e-3; lt += step) { const st = c.in + Math.min(lt, c.duration) * c.props.speed.v; let ax = actionX(st); if (cam) { const inCam = ax > cam.x && ax < cam.x + cam.w; if (inCam) ax = 0.5; } prev = prev == null ? ax : prev * 0.55 + ax * 0.45; addKey(c.props.x, Math.min(lt, c.duration), Math.round(clamp(-(prev - 0.5) * sw * scale, -maxX, maxX)), 'easeInOut'); }
  }
  if (layout === 'blurfit') { // blurred fill background under a full-width foreground
    for (const c of clips) { const bg = structuredClone(c); bg.id = uid('clp'); bg.trackId = V2.id; bg.props.scaleX = P((H / sh) * 100); bg.props.x = P(0); bg.props.y = P(0); bg.audio.muted = true; const bl = newEffect('gaussianBlur'); bl.params.radius = P(38); const cc = newEffect('color'); cc.params.brightness = P(-35); bg.effects = [bl, cc]; p.clips[bg.id] = bg; }
    // background must be *below* the foreground → swap track roles
    for (const c of Object.values(p.clips)) if (c.type === 'video') c.trackId = c.trackId === V1.id ? V2.id : V1.id;
  }
  if (cam) { // facecam cut from the same source, muted (gameplay clip carries the audio)
    const camTrack = layout === 'blurfit' ? videoTrack(p, 'V3', true) : V2; const cw = cam.w * sw, ch = cam.h * sh;
    let areaW = W, areaH = layout === 'stacked' ? area.y0 : Math.round(W * 0.42), cy = layout === 'stacked' ? area.y0 / 2 - H / 2 : -H / 2 + H * 0.06 + areaH / 2;
    if (layout === 'bubble') { areaW = areaH = Math.round(W * 0.42); cy = -H / 2 + H * 0.05 + areaH / 2; }
    if (layout === 'blurfit') { areaW = W; areaH = Math.round(H * 0.28); cy = -H / 2 + areaH / 2 + H * 0.02; }
    // expand the cam rect to the target aspect around its centre (stay inside the frame)
    const tar = areaW / areaH; let rw = cw, rh = ch; if (rw / rh > tar) rh = rw / tar; else rw = rh * tar;
    rw = Math.min(rw, sw); rh = Math.min(rh, sh); const rcx = clamp((cam.x + cam.w / 2) * sw, rw / 2, sw - rw / 2), rcy = clamp((cam.y + cam.h / 2) * sh, rh / 2, sh - rh / 2);
    const crop = { l: ((rcx - rw / 2) / sw) * 100, r: ((sw - rcx - rw / 2) / sw) * 100, t: ((rcy - rh / 2) / sh) * 100, b: ((sh - rcy - rh / 2) / sh) * 100 };
    const sc = areaW / rw;
    for (const g of clips) {
      const c = structuredClone(g); c.id = uid('clp'); c.trackId = camTrack.id; c.crop = crop; c.fit = 'none'; c.audio.muted = true; c.effects = []; c.transitionIn = null;
      c.props.scaleX = P(sc * 100); c.props.x = P(-(rcx - sw / 2) * sc); c.props.y = P(cy - (rcy - sh / 2) * sc); c.name = 'Facecam';
      if (layout === 'bubble') { const mk = newEffect('mask'); mk.params.w = P(100); mk.params.h = P(100); mk.params.feather = P(2); mk.data.shape = 'ellipse'; c.effects.push(mk); }
      p.clips[c.id] = c;
    }
    if (layout === 'blurfit') { /* cam already on top track */ } else if (layout === 'stacked') { const bar = newClip('shape', { trackId: T1.id, start: 0, duration: end, name: 'Divider', shape: { kind: 'rect', fill: '#ffffff', w: W, h: 6, radius: 0, strokeWidth: 0 } }); bar.props.y.v = area.y0 - H / 2; p.clips[bar.id] = bar; }
  }
  const hk = newClip('text', { trackId: T1.id, start: 0, duration: Math.min(3, end), name: 'Hook', text: { content: hook, size: 92, weight: 900, font: 'Montserrat', stroke: '#000000', strokeWidth: 10, animIn: 'pop', animOut: 'fade' } });
  hk.props.y.v = cam && layout === 'stacked' ? area.y0 - H / 2 + 120 : -H * 0.3; p.clips[hk.id] = hk;
  if (sfx) { const im = await sfxAsset('impact', p); const c = newClip('audio', { assetId: im.id, trackId: A2.id, start: Math.max(0, peakTl - 0.03), duration: im.duration || 1.6, name: 'Impact' }); c.props.volume = P(-6); p.clips[c.id] = c; }
  return p;
}
export { fmtT };
