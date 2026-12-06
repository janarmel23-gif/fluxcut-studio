// 🎓 Tutorial panel: screen-recording tools (auto-zoom to clicks/typing, click ripples,
// dead-time speed-up, keystroke overlays, sensitive-info redaction), text-based editing
// (delete words in the transcript to cut the video), auto chapters / step titles, and
// one-click voice cleanup + loudness normalization.
import { h } from '../core/util.js';
import { store } from '../core/store.js';
import * as T from '../ai/tutorial.js';
import { LOUDNESS_TARGETS, VOICE_PRESETS, measureLoudness, normalizeLoudness, applyVoicePreset, fmtLufs } from '../engine/loudness.js';
import { section, toast, selectEl, checkbox } from './common.js';

let logEl, bar, busy = false;
const log = (m) => { logEl.textContent += (logEl.textContent ? '\n' : '') + m; logEl.scrollTop = 1e9; };
const progress = (f) => (bar.style.width = Math.round(f * 100) + '%');
const stop = (el) => { el.addEventListener('keydown', (e) => e.stopPropagation()); return el; };
const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
async function run(label, fn) {
  if (busy) { toast('A task is already running'); return; }
  busy = true; progress(0.02); log(`▶ ${label}`);
  try { const r = await fn(); progress(1); log(`✓ ${label}${r != null && typeof r !== 'object' ? ': ' + r : ''}`); toast(`${label} done`, 'ok'); return r; }
  catch (e) { console.error(e); log(`✗ ${e.message}`); toast(e.message, 'err', 6000); }
  finally { busy = false; setTimeout(() => progress(0), 900); }
}
const sel = (type = 'video') => store.selectedClips.filter((c) => c.type === type).map((c) => c.id);
function tool(ic, title, desc, onClick, extra) {
  return h('div.ai-tool', h('div.ic', ic), h('div.tx', h('b', title), h('span', desc), extra ? h('div', { style: { marginTop: '4px' } }, extra) : null), h('button.btn.small', { onclick: onClick }, 'Run'));
}

export function initTutorialPanel(el) {
  logEl = h('div.log'); bar = h('i');
  const Z = { maxZoom: 2, clickSound: false, ripples: true };
  const D = { minGap: 4, speed: 6, mute: true, badge: true };
  const R = { every: 1, mode: 'pixelate', kinds: new Set(Object.keys(T.SENSITIVE)) };
  const zoomSel = selectEl({ 1.5: 'Subtle 1.5×', 2: 'Normal 2×', 2.5: 'Close 2.5×', 3: 'Max 3×' }, '2', (v) => (Z.maxZoom = +v));
  const speedSel = selectEl({ 2: '2×', 4: '4×', 6: '6×', 8: '8×', 12: '12×' }, '6', (v) => (D.speed = +v));
  const gapIn = stop(h('input', { type: 'number', min: 1.5, step: 0.5, value: 4, style: { width: '52px' }, onchange: (e) => (D.minGap = +e.target.value || 4) }));
  const keysIn = stop(h('input', { type: 'text', placeholder: 'Ctrl + Shift + P', style: { flex: 1 } }));
  const keyOff = stop(h('input', { type: 'number', step: 0.1, value: 0, style: { width: '56px' }, title: 'Seconds to shift the log so it lines up with the timeline' }));
  const kinds = h('div.chips', Object.entries(T.SENSITIVE).map(([k, d]) => h('label.chip', h('input', { type: 'checkbox', checked: true, onchange: (e) => (e.target.checked ? R.kinds.add(k) : R.kinds.delete(k)) }), d.label)));
  let redactCtrl = null;

  el.appendChild(h('div.tab-body',
    h('div.ai-hero', h('h3', '🎓 Tutorial & Screen Recording'), h('div.small.muted', 'Tools for coding, software and how-to videos. Select clips on the timeline to limit a tool to them (otherwise it uses every video clip).'), h('div.progress', bar), logEl),
    section('Screen tools', [
      tool('🔍', 'Auto-zoom to action', 'Smoothly zooms into clicks, typing and UI changes, follows the cursor, zooms back out', () => run('Auto-zoom', () => T.autoZoom(sel(), { ...Z, log, onProgress: progress })), h('div.row', zoomSel, checkbox('Click ripples', true, (v) => (Z.ripples = v)), checkbox('Click sound', false, (v) => (Z.clickSound = v)))),
      tool('⏩', 'Speed up dead time', 'Fast-forwards long stretches with no talking (installs, loading, typing) with a speed badge', () => run('Speed up dead time', async () => `saved ${(await T.speedUpDeadTime(sel(), { ...D, log, onProgress: progress })).toFixed(1)}s`), h('div.row', h('span.small.muted', 'gaps ≥'), gapIn, h('span.small.muted', 's →'), speedSel, checkbox('mute', true, (v) => (D.mute = v)))),
      tool('⌨', 'Keystroke overlay', 'Shows a shortcut on screen at the playhead', () => { if (!keysIn.value.trim()) { toast('Type the keys first'); return; } T.addKeystroke(keysIn.value.trim()); keysIn.value = ''; }, h('div.row', keysIn)),
      tool('📄', 'Import keystroke log', 'CSV “time,keys”, JSON [{t,keys}] or “00:01:23.4 Ctrl+C” lines from a key-logger', () => { const i = h('input', { type: 'file', accept: '.csv,.json,.txt,.log', onchange: async () => { const f = i.files[0]; if (!f) return; const n = T.importKeystrokeLog(await f.text(), +keyOff.value || 0); toast(`${n} keystroke overlay(s) added`, 'ok'); } }); i.click(); }, h('div.row', h('span.small.muted', 'offset (s)'), keyOff)),
      tool('🛡', 'Blur sensitive info', 'OCR finds emails, API keys, card numbers, phones, IPs and password fields → time-ranged pixelate regions (editable in the Inspector)', async () => {
        if (redactCtrl) { redactCtrl.abort(); return; }
        redactCtrl = new AbortController();
        await run('Redact sensitive info', async () => `${await T.redactSensitive(sel(), { every: R.every, mode: R.mode, kinds: [...R.kinds], log, signal: redactCtrl.signal, onProgress: (f, m) => { progress(f); if (m) bar.title = m; } })} region(s)`);
        redactCtrl = null;
      }, h('div', kinds, h('div.row', selectEl({ pixelate: 'Pixelate', blur: 'Blur', black: 'Black box' }, 'pixelate', (v) => (R.mode = v)), selectEl({ 0.5: 'every 0.5 s', 1: 'every 1 s', 2: 'every 2 s' }, '1', (v) => (R.every = +v))), h('div.small.faint', 'Runs locally; first use downloads the OCR engine (~10 MB). Always double-check the result.'))),
    ], { key: 'tut-screen' }),
    transcriptSection(),
    chaptersSection(),
    voiceSection(),
  ));
}

// ── transcript editor ────────────────────────────────────────────────
let words = [], selA = -1, selB = -1, wordEls = [];
function transcriptSection() {
  const box = h('div.transcript', h('div.small.faint', 'Transcribe the timeline, then click a word to jump there. Drag or Shift-click to select words and press Delete (or Cut) to remove them from the video.'));
  const search = stop(h('input', { type: 'search', placeholder: 'Find… (e.g. um, uh, like)', style: { flex: 1 } }));
  const model = selectEl({ 'Xenova/whisper-tiny.en': 'Whisper tiny (EN)', 'Xenova/whisper-base.en': 'Whisper base (EN)', 'Xenova/whisper-tiny': 'Whisper tiny (multi)', 'Xenova/whisper-small': 'Whisper small (multi, slow)' }, 'Xenova/whisper-tiny.en', () => {});
  const info = h('span.small.muted', '');
  const render = () => {
    box.innerHTML = ''; wordEls = [];
    if (!words.length) { box.appendChild(h('div.small.faint', 'No transcript yet.')); return; }
    const q = search.value.trim().toLowerCase(); const qs = q ? q.split(/\s*,\s*/).filter(Boolean) : [];
    let last = null;
    words.forEach((w, i) => {
      if (last && w.start - last.end > 1.2) box.appendChild(h('span.gap', { title: `${(w.start - last.end).toFixed(1)}s pause` }, ' ⋯ '));
      const lo = Math.min(selA, selB), hi = Math.max(selA, selB);
      const m = qs.length && qs.some((x) => w.text.toLowerCase().replace(/[^\w']/g, '') === x.replace(/[^\w']/g, ''));
      const s = h('span.w' + (i >= lo && i <= hi && lo >= 0 ? '.sel' : '') + (m ? '.hit' : ''), { 'data-i': i }, w.text.trim() + ' ');
      wordEls.push(s); box.appendChild(s); last = w;
    });
    info.textContent = `${words.length} words`;
  };
  let dragging = false;
  box.addEventListener('pointerdown', (e) => { const i = +e.target.dataset?.i; if (!Number.isFinite(i) || e.target.dataset.i == null) return; if (e.shiftKey && selA >= 0) selB = i; else { selA = selB = i; store.setTime(words[i].start); } dragging = true; render(); });
  box.addEventListener('pointerover', (e) => { if (!dragging) return; const i = e.target.dataset?.i; if (i == null) return; selB = +i; render(); });
  addEventListener('pointerup', () => (dragging = false));
  box.tabIndex = 0;
  box.addEventListener('keydown', (e) => { e.stopPropagation(); if ((e.key === 'Delete' || e.key === 'Backspace') && selA >= 0) { e.preventDefault(); cut(); } });
  search.addEventListener('input', render);
  const load = () => run('Transcribe timeline', async () => { words = await T.timelineTranscript({ log, model: model.value }); selA = selB = -1; render(); return `${words.length} words`; });
  const cut = async () => {
    if (selA < 0) { toast('Select words first'); return; }
    const lo = Math.min(selA, selB), hi = Math.max(selA, selB); const removed = T.cutWords(words.slice(lo, hi + 1));
    toast(`Cut ${hi - lo + 1} word(s) · ${removed.toFixed(1)}s`, 'ok'); selA = selB = -1;
    words = await T.timelineTranscript({ log: () => {}, model: model.value }); render(); // transcripts are cached per asset → instant
  };
  const cutHits = async () => {
    const q = search.value.trim().toLowerCase(); if (!q) { toast('Type words to find first'); return; }
    const qs = q.split(/\s*,\s*/).filter(Boolean).map((x) => x.replace(/[^\w']/g, ''));
    const hits = words.filter((w) => qs.includes(w.text.toLowerCase().replace(/[^\w']/g, ''))); if (!hits.length) { toast('No matches'); return; }
    const removed = T.cutWords(hits); toast(`Cut ${hits.length} match(es) · ${removed.toFixed(1)}s`, 'ok');
    words = await T.timelineTranscript({ log: () => {}, model: model.value }); render();
  };
  store.on('time', () => {
    if (!wordEls.length) return;
    const t = store.ui.time; let k = -1; for (let i = 0; i < words.length; i++) { if (words[i].start <= t) k = i; else break; }
    for (const el of box.querySelectorAll('.w.now')) el.classList.remove('now');
    if (k >= 0 && wordEls[k] && t <= words[k].end + 0.3) { wordEls[k].classList.add('now'); if (store.ui.playing) wordEls[k].scrollIntoView({ block: 'nearest' }); }
  });
  render();
  return section('Edit by transcript', [h('div.row', h('button.btn.small.ai', { onclick: load }, '📝 Transcribe timeline'), model, info), h('div.row', search, h('button.btn.small', { onclick: cutHits, title: 'Cut every match (comma-separate several words)' }, 'Cut matches')), box, h('div.row', h('button.btn.small', { onclick: cut }, '✂ Cut selected words'), h('span.small.faint', 'Undo with Ctrl+Z'))], { key: 'tut-transcript' });
}

// ── chapters ─────────────────────────────────────────────────────────
function chaptersSection() {
  let chapters = []; const list = h('div.chapters'); const ta = stop(h('textarea', { rows: 5, readOnly: true, placeholder: 'YouTube chapter list appears here' }));
  const render = () => {
    list.innerHTML = '';
    chapters.forEach((c, i) => list.appendChild(h('div.row.chap',
      stop(h('input', { type: 'text', value: fmt(c.t), style: { width: '58px' }, onchange: (e) => { const [m, s] = e.target.value.split(':').map(Number); if (Number.isFinite(m) && Number.isFinite(s)) c.t = m * 60 + s; chapters.sort((a, b) => a.t - b.t); render(); } })),
      stop(h('input', { type: 'text', value: c.title, style: { flex: 1 }, onchange: (e) => { c.title = e.target.value; ta.value = T.youtubeChapters(chapters); } })),
      h('button.ibtn', { title: 'Jump', onclick: () => store.setTime(c.t) }, '▶'), h('button.ibtn', { title: 'Remove', onclick: () => { chapters.splice(i, 1); render(); } }, '✕'))));
    ta.value = chapters.length ? T.youtubeChapters(chapters) : '';
  };
  const detect = () => run('Detect chapters', async () => { const w = words.length ? words : await T.timelineTranscript({ log }); if (!words.length) words = w; chapters = T.detectChapters(w); render(); return `${chapters.length} chapter(s)`; });
  return section('Chapters & step titles', [
    h('div.row', h('button.btn.small.ai', { onclick: detect }, '📑 Detect chapters'), h('button.btn.small', { onclick: () => { chapters.push({ t: store.ui.time, title: 'New chapter' }); chapters.sort((a, b) => a.t - b.t); render(); } }, '+ at playhead')),
    list,
    h('div.row', h('button.btn.small', { onclick: () => { if (!chapters.length) return; T.applyChapters(chapters, { markers: true, titles: true }); toast('Chapter markers + step titles added', 'ok'); } }, 'Add markers + step titles'), h('button.btn.small', { onclick: () => { if (!chapters.length) return; T.applyChapters(chapters, { markers: true, titles: false }); toast('Chapter markers added', 'ok'); } }, 'Markers only')),
    ta, h('button.btn.small', { onclick: async () => { if (!ta.value) return; await navigator.clipboard.writeText(ta.value).catch(() => {}); toast('YouTube chapters copied', 'ok'); } }, '📋 Copy for YouTube description'),
    h('div.small.faint', 'YouTube needs the first chapter at 0:00, at least 3 chapters, each ≥ 10 s.'),
  ], { key: 'tut-chapters' });
}

// ── voice + loudness ─────────────────────────────────────────────────
function voiceSection() {
  let preset = 'tutorial', target = 'youtube'; const out = h('div.loud-out.small.muted', 'Not measured yet.');
  const show = (r) => { out.innerHTML = ''; out.append(h('b', `${fmtLufs(r.integrated)} LUFS`), ` integrated · LRA ${r.lra.toFixed(1)} LU · peak ${fmtLufs(r.peakDb)} dBFS · max short-term ${fmtLufs(r.shortTermMax)}`); };
  return section('Voice & loudness', [
    h('div.field', h('label', 'Voice preset'), selectEl(Object.fromEntries(Object.entries(VOICE_PRESETS).map(([k, v]) => [k, v.label])), preset, (v) => (preset = v))),
    h('div.row', h('button.btn.small', { onclick: () => { const ids = store.selectedClips.filter((c) => c.type === 'audio' || c.type === 'video').map((c) => c.id); const n = applyVoicePreset(preset, ids); toast(`${VOICE_PRESETS[preset].label} → ${n} clip(s)`, 'ok'); } }, '🎙 Apply to selected (or all dialogue)')),
    h('div.small.faint', 'Noise reduction + rumble filter + de-esser + warmth/presence EQ + leveling compressor. Fine-tune per clip in the Inspector → Audio.'),
    h('div.field', { style: { marginTop: '8px' } }, h('label', 'Loudness target'), selectEl(Object.fromEntries(Object.entries(LOUDNESS_TARGETS).map(([k, v]) => [k, v.label])), target, (v) => (target = v))),
    h('div.row', h('button.btn.small', { onclick: () => run('Measure loudness', async () => { const r = await measureLoudness(store.project, { onProgress: progress }); show(r); return `${fmtLufs(r.integrated)} LUFS`; }) }, '📏 Measure'),
      h('button.btn.small.ai', { onclick: () => run('Normalize loudness', async () => { const t = LOUDNESS_TARGETS[target]; const r = await normalizeLoudness(t.lufs, { ceiling: t.peak, onProgress: progress }); show(r.measured); return `master ${r.before.toFixed(1)} → ${r.after.toFixed(1)} dB`; }) }, '🎚 Normalize mix')),
    out,
  ], { key: 'tut-voice' });
}
