// AI panel: prompt/style-driven auto-edit + smart tools + suggestions.
import { h } from '../core/util.js';
import { WHISPER_MODELS, whisperModel, setWhisperModel } from '../ai/models.js';
import { store } from '../core/store.js';
import * as AI from '../ai/ai.js';
import { section, toast, selectEl, confirmDlg } from './common.js';
import { ASPECTS, CAPTION_STYLES } from '../core/defs.js';
import { clipHasAudio } from '../core/model.js';
import { builtinSections, askRow } from './builtinPanel.js';

let logEl, bar, busy = false, suggBox;

function log(msg) { logEl.textContent += (logEl.textContent ? '\n' : '') + msg; logEl.scrollTop = 1e9; }
function progress(f) { bar.style.width = Math.round(f * 100) + '%'; }
async function run(label, fn) {
  if (busy) { toast('An AI task is already running'); return; }
  busy = true; progress(0.02); log(`▶ ${label}`);
  try { await fn(); progress(1); log(`✓ ${label} done`); toast(`${label} done`, 'ok'); renderSugg(); }
  catch (e) { console.error(e); log(`✗ ${e.message}`); toast(e.message, 'err', 5000); }
  finally { busy = false; setTimeout(() => progress(0), 900); }
}
async function stems4Run() {
  const c = store.selectedClips.find((x) => clipHasAudio(store.project, x)); if (!c) { toast('Select a clip with sound', 'warn'); return; }
  const S4 = await import('../ai/stems4.js');
  if (!(await S4.modelCached()) && !(await confirmDlg('Download the stem AI?', `Splitting into drums, bass, vocals and other uses the HT-Demucs AI (MIT licence). It is a one-time download of about ${Math.round(S4.MODEL.bytes / 1e6)} MB from Hugging Face, kept in this browser. Everything then runs on your device; nothing is uploaded. Splitting takes about 5× the clip's length (a 1-minute song ≈ 5 minutes); you can keep editing meanwhile.`, 'Download and split'))) return;
  await run('AI stems (4)', async () => {
    const r = await S4.stems4(c.id, { onStatus: (msg, f) => { log(msg); if (f != null) progress(Math.max(0.03, f)); } });
    log(`Drums, bass, instruments and vocals on 4 new tracks (${r.seconds.toFixed(0)} s on ${r.on})`);
  });
}
const targetClips = (pred) => { const sel = store.selectedClips.filter(pred); return (sel.length ? sel : Object.values(store.project.clips).filter(pred)).map((c) => c.id); };

export function initAIPanel(el) {
  let preset = 'tiktok';
  const prompt = h('textarea', { rows: 3, placeholder: 'e.g. "30s energetic vertical reel of my trip, punchy cuts on the beat, title \"Bali 2026\""' });
  prompt.addEventListener('keydown', (e) => e.stopPropagation());
  const cards = h('div.preset-grid', Object.entries(AI.PRESETS).map(([k, p]) => h('div.preset' + (k === preset ? '.on' : ''), { onclick: (e) => { preset = k; [...cards.children].forEach((c) => c.classList.toggle('on', c === e.currentTarget)); } }, h('b', p.name), h('span', p.desc))));
  const capOpt = h('input', { type: 'checkbox', checked: true });
  logEl = h('div.log'); bar = h('i'); suggBox = h('div');
  const go = h('button.btn.ai', { style: { width: '100%', marginTop: '6px', padding: '8px' }, onclick: async () => {
    if (Object.keys(store.project.clips).length && !(await confirmDlg('Replace timeline?', 'The AI rough cut replaces the current timeline. You can undo with Ctrl+Z.', 'Generate'))) return;
    run('AI Auto-Edit', () => AI.autoEdit({ prompt: prompt.value, presetKey: preset, options: capOpt.checked ? {} : { captions: false }, log, progress }));
  } }, '✨ Generate editable rough cut');
  const capStyle = selectEl(CAPTION_STYLES, 'highlight', () => {});
  const model = selectEl(Object.fromEntries(Object.entries(WHISPER_MODELS).map(([k, v]) => [k, `Whisper ${v.name}`])), whisperModel(), (v) => setWhisperModel(v));
  const aspect = selectEl(Object.fromEntries(Object.keys(ASPECTS).map((k) => [k, k])), '9:16', () => {});
  const duck = h('input', { type: 'number', value: -15, step: 1, style: { width: '56px' } });
  const sfx = h('input', { type: 'checkbox' });
  duck.addEventListener('keydown', (e) => e.stopPropagation());
  const extra = builtinSections();
  const body = h('div.tab-body',
    h('div.ai-hero', askRow(), h('h3', '🤖 AI Auto-Edit'), h('div.small.muted', 'Analyzes your clips (shots, motion, sharpness, speech), photos and music (tempo/beats) and assembles a first cut. Everything lands on the timeline as normal, editable clips.'),
      h('div', { style: { marginTop: '8px' } }, prompt), cards,
      h('label.chk.small', capOpt, 'Auto-captions when speech is detected'), go, h('div.progress', bar), logEl),
    extra[0],
    section('Smart Tools', [
      tool('🔇', 'Remove silences', 'Jump-cut dead air on selected (or all) clips with audio', () => run('Remove silences', () => AI.removeSilences(targetClips((c) => clipHasAudio(store.project, c)), { log }))),
      tool('🗣', 'Remove filler words', 'Cuts “um / uh / you know” using Whisper word timings', () => run('Remove filler words', () => AI.removeFillers(targetClips((c) => clipHasAudio(store.project, c)), { log }))),
      tool('💬', 'Auto captions', 'Whisper speech-to-text → animated word-by-word captions', () => run('Auto captions', () => AI.autoCaptions(targetClips((c) => clipHasAudio(store.project, c) && c.type !== 'audio' || (c.type === 'audio' && c.audio.stem !== 'music')), { style: capStyle.value, model: model.value, log })), h('div.row', capStyle, model)),
      tool('🥁', 'Detect beats', 'Tempo + beat grid → snap markers on the timeline', () => run('Detect beats', async () => { const a = pickAudio(); if (!a) throw new Error('Import or select a music track'); await AI.detectBeats(a, { log }); })),
      tool('🧲', 'Snap cuts to beats', 'Moves main-track cut points onto the nearest beat', () => run('Snap cuts to beats', async () => AI.snapCutsToBeats())),
      tool('📐', 'Auto-reframe', 'Change aspect & track the subject with keyframes', () => run('Auto-reframe', () => AI.autoReframe(aspect.value, { log })), aspect),
      tool('🔉', 'Auto-duck music', 'Volume keyframes on music under dialogue', () => run('Auto-duck', async () => AI.autoDuck({ amount: Number(duck.value), log })), h('div.row', h('span.small.muted', 'Duck by'), duck, h('span.small.muted', 'dB'))),
      tool('🎚', 'Separate stems', 'Vocals / music (+SFX) on new audio tracks (DSP, editable)', () => run('Stem separation', async () => { const c = store.selectedClips.find((c) => clipHasAudio(store.project, c)); if (!c) throw new Error('Select a clip with audio'); AI.stemSplit(c.id, sfx.checked ? ['vocals', 'music', 'sfx'] : ['vocals', 'music']); }), h('label.chk.small', sfx, 'include SFX')),
      tool('🥁', 'AI stems: drums, bass, vocals, other', 'Four separate tracks with the HT-Demucs AI (one-time 166 MB download, runs on your device in the background)', () => stems4Run()),
      tool('✂️', 'Remove background', 'AI cutout for photos (matte as toggleable effect)', () => run('Remove background', async () => { const c = store.selectedClips.find((c) => c.type === 'image'); if (!c) throw new Error('Select an image clip'); await AI.removeBackgroundFor(c.id, { log }); })),
    ], { key: 'ai-tools' }),
    ...extra.slice(1),
    section('Suggestions', [h('div.row', h('span.small.muted.grow', 'B-roll, transitions, music & more based on your timeline'), h('button.btn.small', { onclick: renderSugg }, '↻')), suggBox], { key: 'ai-sugg' }));
  el.appendChild(body);
  store.on('project', debounceSugg);
  renderSugg();
}
function tool(ic, title, desc, onClick, extra) {
  return h('div.ai-tool', h('div.ic', ic), h('div.tx', h('b', title), h('span', desc), extra ? h('div', { style: { marginTop: '4px' } }, extra) : null), h('button.btn.small', { onclick: onClick }, 'Run'));
}
function pickAudio() {
  const sel = store.selectedClips.find((c) => c.type === 'audio' || c.type === 'video');
  if (sel) return sel.assetId;
  return Object.values(store.project.assets).find((a) => a.kind === 'audio' && !a.internal)?.id || null;
}
let st;
function debounceSugg() { clearTimeout(st); st = setTimeout(renderSugg, 800); }
function renderSugg() {
  if (!suggBox) return;
  suggBox.innerHTML = '';
  for (const s of AI.suggestions()) suggBox.appendChild(h('div.sugg', h('span', s.icon), h('div.tx', s.text), s.label ? h('button.btn.small', { onclick: () => run(s.label, () => s.apply(log)) }, s.label) : null));
}
