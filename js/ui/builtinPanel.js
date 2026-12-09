// ✨ AI panel › Built-in AI: the offline model manager plus voice, language, vision and creator tools.
// Everything here runs on this device. Algorithms work instantly; a few tools use free models that
// download once and then work offline. No account, API key or subscription involved.
import { h } from '../core/util.js';
import { store } from '../core/store.js';
import { clipHasAudio, projectDuration } from '../core/model.js';
import { section, toast, selectEl, checkbox, confirmDlg } from './common.js';
import { offlineOnly, setOfflineOnly, LOCAL_MODELS, BUILTIN_FEATURES, modelReady, prefetchModel, storageUsage, fmtMB, persistStorage, packMB, packStatus, packComplete } from '../ai/offline.js';
import { startOfflinePack, openOfflineCard, isPCInstall } from './offlineSetup.js';
import { LANGS, translationRoute, captionTracks, whisperLang } from '../ai/translate.js';
import { VOICES } from '../ai/voice.js';
import { MOODS } from '../ai/audiotools.js';
import { runTask, recordVoiceDialog, screenRecordDialog, trackerDialog } from './aiDialogs.js';
import { openCommandBar } from './commandBar.js';
import { aiDevicePref, setAiDevicePref, webgpuInfo } from '../ai/models.js';

const S = () => store.project;
const pick = (pred) => { const s = store.selectedClips.filter(pred); return (s.length ? s : Object.values(S().clips).filter(pred)).map((c) => c.id); };
const speechy = (c) => clipHasAudio(S(), c) && !S().assets[c.assetId]?.sfx && !S().assets[c.assetId]?.music && c.audio.stem !== 'music';
const isVideo = (c) => c.type === 'video';
const visual = (c) => c.type === 'video' || c.type === 'image';
const need = (ids, msg) => { if (!ids.length) throw new Error(msg); return ids; };
const stop = (el) => { el.addEventListener('keydown', (e) => e.stopPropagation()); return el; };
const num = (value, min, max, step = 1, w = 58) => stop(h('input', { type: 'number', value, min, max, step, style: { width: w + 'px' } }));
const lab = (t) => h('span.small.muted', t);
const VOICE_IC = { af: '🇺🇸', am: '🇺🇸', bf: '🇬🇧', bm: '🇬🇧' };

function tool(ic, title, desc, onClick, extra, btn = 'Run') {
  return h('div.ai-tool', h('div.ic', ic), h('div.tx', h('b', title), h('span', desc), extra ? h('div', { style: { marginTop: '4px' } }, extra) : null), onClick ? h('button.btn.small', { onclick: onClick }, btn) : null);
}
const task = (label, fn) => () => runTask(label, fn);

/** "Ask AI" row for the top of the AI panel. */
export function askRow() {
  const inp = stop(h('input', { type: 'text', placeholder: 'Ask AI… e.g. “remove silences and add chill music”', enterkeyhint: 'go' }));
  const go = () => { openCommandBar(inp.value.trim()); inp.value = ''; };
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
  inp.addEventListener('focus', () => { if (!inp.value) { inp.blur(); openCommandBar(); } });
  return h('div.ask-row', inp, h('button.btn.ai', { onclick: go, title: 'AI command bar (Ctrl+J)' }, '✨ Ask'));
}

// ── offline model manager ────────────────────────────────────────────
let dlBusy = false;
function modelManager() {
  const usage = h('span.small.muted', '');
  const showUsage = async () => { const u = await storageUsage(); usage.textContent = u ? `Using ${fmtMB(u.used)} of ${fmtMB(u.quota)} available on this device` : ''; };
  const opusLangs = Object.keys(LANGS).filter((k) => k !== 'en' && translationRoute(k).small);
  const rows = {}; const list = h('div');
  for (const [id, m] of Object.entries(LOCAL_MODELS)) {
    const state = h('span.bi-state', '…');
    const langSel = id === 'translate' ? stop(h('select', { style: { maxWidth: '120px' } }, opusLangs.map((k) => h('option', { value: k }, LANGS[k])))) : null;
    const noGPU = id === 'llm' && !navigator.gpu;
    const btn = h('button.btn.small', { disabled: noGPU, title: noGPU ? 'Needs a browser with WebGPU (Chrome / Edge)' : '', onclick: () => download(id) }, '⬇ ' + fmtMB(m.mb * 1e6));
    const set = (cls, txt) => { state.className = 'bi-state' + (cls ? ' ' + cls : ''); state.textContent = txt; };
    rows[id] = { set, btn, langSel, check: async () => { if (noGPU) return set('', 'needs WebGPU'); const ok = await modelReady(id); set(ok ? 'ready' : '', ok ? '✓ offline-ready' : 'not downloaded'); btn.textContent = ok ? (m.perLanguage ? '⬇ + language' : '↻') : '⬇ ' + fmtMB(m.mb * 1e6); btn.title = ok ? 'Already saved — click to re-check / add another language' : `Download once (${fmtMB(m.mb * 1e6)}), then it works offline`; } };
    list.appendChild(h('div.bi-model', h('div.tx', h('b', m.name), h('span', m.uses + (m.perLanguage ? ' · ≈113 MB per language' : ''))), langSel, state, btn));
  }
  async function download(id, { quiet = false } = {}) {
    if (dlBusy) { toast('A model is already downloading — one at a time'); return false; }
    const m = LOCAL_MODELS[id]; const r = rows[id];
    if (!quiet && m.mb >= 300 && !(await confirmDlg('Download model?', `${m.name} is about ${fmtMB(m.mb * 1e6)}. It downloads once from a public model hub, is stored in this browser, and then works offline. Continue?`, 'Download'))) return false;
    dlBusy = true; r.btn.disabled = true; r.set('busy', 'downloading…');
    try {
      await prefetchModel(id, { lang: r.langSel?.value, onStatus: (s) => { const pc = String(s).match(/(\d+)%/); r.set('busy', pc ? `${pc[1]}%` : 'loading…'); r.btn.title = String(s); } });
      r.set('ready', '✓ offline-ready'); if (!quiet) toast(`${m.name} saved — works offline now`, 'ok');
      return true;
    } catch (e) { console.error(e); r.set('', 'failed — retry'); toast(`${m.name}: ${e.message}`, 'err', 7000); return false; }
    finally { dlBusy = false; r.btn.disabled = false; r.check(); showUsage(); }
  }
  // one click saves everything (the installed PC app does this by itself)
  const packLine = h('div.small', { style: { margin: '2px 0 6px' } });
  const showPack = () => {
    const s = packStatus();
    packLine.textContent = packComplete() ? `✓ Offline pack saved (${s.level === 'full' ? 'everything' : 'essentials'}): FluxCut works with no internet on this device`
      : isPCInstall() ? 'This PC app saves everything for offline use by itself. Click below to see the progress.'
        : 'Tip: install FluxCut on your PC (⤓ Install app) and it saves everything for offline use by itself.';
    packLine.className = 'small' + (packComplete() ? ' ok-text' : ' muted');
  };
  const fullBtn = h('button.btn.ai', { style: { width: '100%' }, onclick: () => (packComplete('full') ? openOfflineCard() : startOfflinePack('full')) }, `💻 Make everything work offline (≈${fmtMB(packMB('full') * 1e6)})`);
  const essBtn = h('button.btn.small', { onclick: () => startOfflinePack('standard') }, `Essentials only (≈${fmtMB(packMB('standard') * 1e6)})`);
  document.addEventListener('fc:offline-pack', () => { showPack(); refresh(); });
  const refresh = () => { Object.values(rows).forEach((r) => r.check()); showUsage(); showPack(); };
  const offChk = checkbox('Offline-only mode — never use cloud AI, even when online', offlineOnly(), (v) => { setOfflineOnly(v); document.dispatchEvent(new CustomEvent('fc:offline', { detail: v })); toast(v ? 'Offline-only mode on: everything runs on this device' : 'Offline-only mode off: while online, Claude can be used with your own API key in 🎬 Director. Offline, the built-in AI takes over.'); });
  document.addEventListener('fc:offline', (e) => { offChk.querySelector('input').checked = !!e.detail; }); // switched in the 💻 Online & offline card
  refresh();
  return { refresh, el: h('div',
    h('div.bi-card', h('h4', '🔒 Works without a subscription'),
      h('div.small.muted', 'Every tool in this panel runs on your device. Most are built-in algorithms that work instantly and offline. A few use free AI models that download once, stay in this browser, and then work offline too. No account, API key or subscription needed.'),
      h('div', { style: { marginTop: '6px' } }, offChk),
      acceleratorRow(),
      h('div.chips', h('span.small.muted', { style: { width: '100%' } }, 'Always available, no download:'), BUILTIN_FEATURES.map((f) => h('span.chip', f)))),
    fullBtn, packLine,
    h('div.row', { style: { margin: '4px 0 2px' } }, usage, h('span.grow'), essBtn,
      h('button.btn.small', { title: 'Ask the browser never to clear the downloaded models', onclick: async () => toast((await persistStorage()) ? 'Models will be kept even when disk space runs low' : 'The browser decides. Installing the app usually keeps them', 'ok') }, '📌 Keep models'),
      h('button.btn.small', { onclick: refresh, title: 'Re-check' }, '↻')),
    list) };
}

/** AI accelerator: WebGPU (graphics card) first, CPU (WASM) fallback. */
function acceleratorRow() {
  const info = h('span.small.muted', ' checking…');
  webgpuInfo().then((g) => { info.textContent = g.ok ? ` ✓ WebGPU found${g.name ? ` (${g.name})` : ''}${g.f16 ? ', 16-bit' : ''}` : ' WebGPU not available here: models run on the CPU'; });
  const sel = selectEl({ auto: 'Auto: graphics card when available', webgpu: 'Graphics card (WebGPU)', wasm: 'CPU only (WASM)' }, aiDevicePref(), (v) => { setAiDevicePref(v); toast(v === 'wasm' ? 'AI models will run on the CPU' : 'AI models will use the graphics card when the browser supports WebGPU', 'ok'); });
  return h('div.row', { style: { marginTop: '6px', gap: '6px', flexWrap: 'wrap' } }, h('span.small', '⚡ AI accelerator'), sel, info);
}

// ── voice & audio ────────────────────────────────────────────────────
function voiceTools() {
  const strength = num(60, 10, 100, 5);
  const script = stop(h('textarea', { rows: 3, placeholder: 'Type the voiceover script… Each sentence becomes a caption.' }));
  const voice = selectEl(Object.fromEntries(Object.entries(VOICES).map(([k, v]) => [k, `${VOICE_IC[k.slice(0, 2)] || ''} ${v}`])), 'af_heart', () => {});
  const speed = num(1, 0.5, 2, 0.05);
  const caps = h('input', { type: 'checkbox', checked: true });
  const mood = selectEl(Object.fromEntries(Object.entries(MOODS).map(([k, v]) => [k, v.name])), 'upbeat', () => {});
  const secs = num('', 5, 1800, 1, 64); secs.placeholder = 'auto';
  const bpm = num('', 50, 190, 1, 56); bpm.placeholder = 'auto';
  const muteRef = h('input', { type: 'checkbox' });
  const sfxLevel = num(0, -12, 12, 1, 50);
  return [
    tool('🧽', 'Clean voice (AI noise removal)', 'Removes hiss, hum, fans and room noise from selected (or all) dialogue clips. Writes a cleaned copy and leaves the original untouched.',
      task('Noise removal', async ({ log, progress }) => {
        const { denoiseClip } = await import('../ai/voice.js'); const ids = need(pick(speechy), 'No clips with voice on the timeline');
        for (let i = 0; i < ids.length; i++) await denoiseClip(ids[i], { strength: Number(strength.value) || 60, log, onProgress: (f) => progress((i + f) / ids.length) });
      }), h('div.row', lab('Strength'), strength, lab('%'))),
    tool('🎙', 'Record voiceover', 'Record your mic at the playhead. Background noise is removed automatically.', () => recordVoiceDialog(), null, 'Record'),
    tool('🗣', 'AI voice from script', 'Natural text-to-speech that runs on this device (Kokoro, ≈98 MB once). Lands on the VO track with captions.',
      task('AI voice', async ({ log, progress }) => {
        const text = script.value.trim(); if (!text) throw new Error('Type a script first');
        const { speak } = await import('../ai/voice.js'); progress(0.1);
        const id = await speak(text, { voice: voice.value, speed: Number(speed.value) || 1, captions: caps.checked, onStatus: log });
        if (id) store.select([id]);
      }), h('div', script, h('div.row.wrap', { style: { marginTop: '4px' } }, voice, lab('Speed'), speed, h('label.chk.small', caps, 'captions'))), 'Speak'),
    tool('🔗', 'Auto-sync audio', 'Lines up a separate mic / second camera with the camera audio by matching the waveforms. Select 2+ clips.',
      task('Audio sync', async ({ log }) => {
        const { syncAudio } = await import('../ai/audiotools.js'); const ids = store.selectedClips.filter((c) => clipHasAudio(S(), c)).map((c) => c.id);
        if (ids.length < 2) throw new Error('Select at least 2 clips with audio (camera + mic)');
        const r = await syncAudio(ids, { muteReference: muteRef.checked, log }); toast(r.map((q) => `${q.name}: ${q.offset >= 0 ? '+' : ''}${q.offset.toFixed(2)} s`).join(' · '), 'ok', 6000);
      }), h('label.chk.small', muteRef, 'mute the camera audio after syncing'), 'Sync'),
    tool('🎵', 'Music maker', 'Generates a royalty-free backing track with beat markers. Defaults to the video length.',
      task('Music maker', async ({ log, progress }) => {
        const { makeMusic } = await import('../ai/audiotools.js'); progress(0.15);
        const r = await makeMusic({ mood: mood.value, seconds: Number(secs.value) || Math.max(10, Math.round(projectDuration(S()) || 30)), bpm: Number(bpm.value) || undefined, log });
        if (r?.clipId) store.select([r.clipId]);
      }), h('div.row.wrap', mood, lab('Length'), secs, lab('s · BPM'), bpm), 'Create'),
    tool('🔊', 'Auto sound design', 'Adds whooshes on transitions, pops on titles, impacts on zooms and dings on chapters. Re-run to refresh.',
      task('Sound design', async ({ log }) => { const { autoSoundDesign } = await import('../ai/audiotools.js'); const n = await autoSoundDesign({ level: Number(sfxLevel.value) || 0, log }); toast(`${n} sound effect(s) placed`, 'ok'); }),
      h('div.row', lab('Level'), sfxLevel, lab('dB'))),
  ];
}

// ── captions & languages ─────────────────────────────────────────────
function languageTools() {
  const langOpts = (extra = {}) => ({ ...extra, ...Object.fromEntries(Object.entries(LANGS).map(([k, v]) => [k, v])) });
  const capLang = selectEl(langOpts(), 'en', () => {});
  const toLang = selectEl(langOpts(), 'tl', () => upd()); const hideOrig = h('input', { type: 'checkbox' });
  const sizeNote = h('div.small.faint');
  const upd = () => { const r = translationRoute(toLang.value); sizeNote.textContent = r.small ? `Uses a small translator (≈${r.mb} MB once).` : `Uses the 100-language translator (≈${r.mb} MB once).`; };
  upd();
  const fromLang = selectEl(langOpts({ '': 'Detect / any language' }), '', () => {});
  const trackSel = stop(h('select', { style: { maxWidth: '150px' } })), outSel = stop(h('select', { style: { maxWidth: '130px' } }));
  const fmt = selectEl({ srt: 'SRT', vtt: 'WebVTT' }, 'srt', () => {});
  const fillTracks = () => {
    const ts = captionTracks(S());
    for (const sel of [trackSel, outSel]) { const cur = sel.value; sel.innerHTML = ''; if (!ts.length) sel.appendChild(h('option', { value: '' }, '— no captions yet —')); for (const t of ts) sel.appendChild(h('option', { value: t.id, selected: t.id === cur }, t.name)); }
  };
  let ft; fillTracks(); store.on('project', () => { clearTimeout(ft); ft = setTimeout(fillTracks, 400); });
  const fileIn = h('input', { type: 'file', accept: '.srt,.vtt,text/vtt,application/x-subrip', style: { display: 'none' }, onchange: () => { const f = fileIn.files[0]; fileIn.value = ''; if (f) runTask('Import subtitles', async () => { const { importSubtitles } = await import('../ai/translate.js'); const n = await importSubtitles(f); toast(`${n} subtitle line(s) imported`, 'ok'); }); } });
  return [
    tool('💬', 'Captions in any language', 'Speech-to-text on this device. English uses the fast model; other languages use the 99-language Whisper model (≈41 MB once).',
      task('Captions', async ({ log }) => {
        const { autoCaptions } = await import('../ai/ai.js'); const l = capLang.value;
        const n = await autoCaptions(need(pick(speechy), 'No clips with speech on the timeline'), { model: l === 'en' ? undefined : 'Xenova/whisper-tiny', language: whisperLang(l), log });
        toast(`${n} caption word(s)`, 'ok');
      }), h('div.row', lab('Spoken language'), capLang)),
    tool('🌐', 'Translate captions', 'Creates a subtitle track in another language from your captions. Works offline once the translator is saved.',
      task('Translate captions', async ({ log, progress }) => {
        const T = await import('../ai/translate.js');
        if (!T.timelineCues({ trackId: trackSel.value || undefined }).length) { log('No captions yet, transcribing first…'); const { autoCaptions } = await import('../ai/ai.js'); await autoCaptions(need(pick(speechy), 'Add captions or clips with speech first'), { log }); }
        const n = await T.translateCaptions({ trackId: trackSel.value || undefined, to: toLang.value, hideOriginal: hideOrig.checked, log, onProgress: progress });
        toast(`${n} line(s) translated to ${LANGS[toLang.value]}`, 'ok');
      }), h('div', h('div.row.wrap', lab('From'), trackSel, lab('to'), toLang), h('label.chk.small', hideOrig, 'hide the original captions'), sizeNote), 'Translate'),
    tool('🇬🇧', 'Speech → English subtitles', 'Hear any language, get English subtitles (Whisper translate mode, ≈41 MB once).',
      task('Speech to English', async ({ log, progress }) => { const { speechToEnglish } = await import('../ai/translate.js'); const n = await speechToEnglish(pick(speechy), { language: whisperLang(fromLang.value), log, onProgress: progress }); toast(`${n} English subtitle line(s)`, 'ok'); }),
      h('div.row', lab('Spoken'), fromLang)),
    tool('📄', 'Subtitle files (SRT / VTT)', 'Import subtitles onto the timeline, or export any caption track for YouTube, Facebook or TikTok.', null,
      h('div.row.wrap', h('button.btn.small', { onclick: () => fileIn.click() }, '⤒ Import…'), fileIn, h('span.grow'), outSel,
        fmt, h('button.btn.small', { onclick: () => runTask('Export subtitles', async () => { const { exportSubtitles } = await import('../ai/translate.js'); const n = exportSubtitles({ trackId: outSel.value || undefined, format: fmt.value }); toast(`${n} line(s) exported`, 'ok'); }) }, '⤓ Export'))),
  ];
}

// ── vision ───────────────────────────────────────────────────────────
function visionTools() {
  const stab = num(60, 10, 100, 5);
  const sens = num(50, 5, 100, 5); const mk = h('input', { type: 'checkbox' });
  const smo = num(35, 10, 80, 5); const smoCount = num(3, 1, 12, 1, 48); const here = h('input', { type: 'checkbox' });
  return [
    tool('🎯', 'Track an object', 'Draw a box around a face, player, car or logo. Make text follow it, blur or pixelate it, spotlight it, or keep the camera on it.', () => trackerDialog(), null, 'Track…'),
    tool('📷', 'Stabilize shaky video', 'Smooths handheld shake (motion analysis + auto-zoom). Clips up to 4 minutes.',
      task('Stabilize', async ({ log, progress }) => {
        const { stabilize } = await import('../ai/vision.js'); const ids = need(pick(isVideo).filter((id) => S().clips[id].duration < 240), 'Select video clips under 4 minutes');
        for (let i = 0; i < ids.length; i++) await stabilize(ids[i], { strength: Number(stab.value) || 60, log, onProgress: (f) => progress((i + f) / ids.length) });
      }), h('div.row', lab('Smoothness'), stab, lab('%'))),
    tool('🎨', 'Auto color', 'Fixes exposure, white balance, contrast and saturation on selected (or all) clips. Editable color effect.',
      task('Auto color', async ({ log, progress }) => { const { autoColor } = await import('../ai/vision.js'); const n = await autoColor(need(pick(visual), 'Add video or photo clips first'), { log, onProgress: progress }); toast(`${n} clip(s) corrected`, 'ok'); })),
    tool('🎞', 'Match color', 'Select the reference shot first, then the shots to match (or only the reference to match everything).',
      task('Color match', async ({ log, progress }) => {
        const { colorMatch } = await import('../ai/vision.js'); const s = store.selectedClips.filter(visual).map((c) => c.id); if (!s.length) throw new Error('Select the reference shot first');
        const n = await colorMatch(s.length > 1 ? s.slice(1) : pick(visual).filter((id) => id !== s[0]), s[0], { log, onProgress: progress }); toast(`${n} clip(s) matched`, 'ok');
      }), null, 'Match'),
    tool('✂', 'Split at scene changes', 'Detects cuts and shot changes and splits the clip there.',
      task('Scene detection', async ({ log, progress }) => { const { splitScenes } = await import('../ai/vision.js'); const n = await splitScenes(need(pick(isVideo), 'Add a video clip first'), { sensitivity: Number(sens.value) || 50, markers: mk.checked, log, onProgress: progress }); toast(`${n} cut(s)`, 'ok'); }),
      h('div.row', lab('Sensitivity'), sens, h('label.chk.small', mk, 'markers only'))),
    tool('🐢', 'Smart slow motion', 'Slows the most exciting moments (or the playhead) with smooth frame blending.',
      task('Slow motion', async ({ log, progress }) => { const { smartSlowMo } = await import('../ai/vision.js'); const n = await smartSlowMo(need(pick(isVideo), 'Add a video clip first'), { factor: (Number(smo.value) || 35) / 100, count: Number(smoCount.value) || 3, atPlayhead: here.checked, log, onProgress: progress }); toast(`${n} slow-mo moment(s)`, 'ok'); }),
      h('div.row.wrap', lab('Speed'), smo, lab('% ·'), smoCount, lab('moments'), h('label.chk.small', here, 'at playhead'))),
  ];
}

// ── creator / gaming / tutorial ─────────────────────────────────────
function creatorTools() {
  const memes = num(4, 1, 12, 1, 48);
  const pos = selectEl({ 'top-right': 'Top right', 'top-left': 'Top left', 'bottom-right': 'Bottom right', 'bottom-left': 'Bottom left' }, 'top-right', () => {});
  const icon = selectEl({ '☠': '☠ Skull', '🎯': '🎯 Target', '🔫': '🔫 Gun', '⚔': '⚔ Swords', 'KILLS': 'KILLS' }, '☠', () => {});
  const kind = selectEl({ spotlight: '🔦 Spotlight (dim the rest)', magnifier: '🔍 Magnifier (zoom lens)' }, 'spotlight', () => {});
  return [
    tool('😂', 'Meme mode', 'Punch-in zoom, camera shake, impact sound and meme text on the biggest moments (or on your markers).',
      task('Meme mode', async ({ log, progress }) => { const { memeMode } = await import('../ai/creator.js'); const n = await memeMode(need(pick(isVideo), 'Add a video clip first'), { count: Number(memes.value) || 4, log, onProgress: progress }); toast(`${n} meme moment(s)`, 'ok'); }),
      h('div.row', lab('Moments'), memes), 'Meme it'),
    tool('☠', 'Kill counter', 'Press “+1 kill” at each kill (or let it detect HUD kill-feed changes), then build an animated counter with streak banners.',
      task('Kill counter', async ({ log }) => { const { killCounter } = await import('../ai/creator.js'); const n = await killCounter(need(pick(isVideo), 'Add gameplay footage first'), { label: icon.value, position: pos.value, log }); toast(`${n} kill(s) counted`, 'ok'); }),
      h('div.row.wrap', h('button.btn.small', { onclick: async () => { const { addKillMarker } = await import('../ai/creator.js'); addKillMarker(); toast('Kill marked at the playhead'); } }, '+1 kill (playhead)'), icon, pos), 'Build'),
    tool('🔦', 'Spotlight / magnify clicks', 'For tutorials: dims everything except the cursor, or puts a zoom lens on each click.',
      task('Click spotlight', async ({ log, progress }) => { const { spotlightClicks } = await import('../ai/creator.js'); const n = await spotlightClicks(need(pick(isVideo), 'Add a screen recording first'), { kind: kind.value, log, onProgress: progress }); toast(`${n} click moment(s)`, 'ok'); }),
      h('div.row', kind)),
    tool('🖥', 'Record screen', 'Capture a window, tab or the whole screen with mic and webcam picture-in-picture, straight onto the timeline.', () => screenRecordDialog(), null, 'Record…'),
  ];
}

/** Sections for the AI panel. */
export function builtinSections() {
  const mm = modelManager();
  const el = section('🧠 Built-in AI: offline, no subscription', mm.el, { key: 'ai-builtin' });
  document.addEventListener('fc:builtin-ai', () => { el.classList.remove('closed'); mm.refresh(); setTimeout(() => { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1300); }, 60); });
  return [
    el,
    section('🎙 Voice & Audio', voiceTools(), { key: 'ai-voice' }),
    section('💬 Captions & Languages', languageTools(), { key: 'ai-lang' }),
    section('🎯 Vision', visionTools(), { key: 'ai-vision' }),
    section('🎮 Creator tools', creatorTools(), { key: 'ai-creator' }),
  ];
}
