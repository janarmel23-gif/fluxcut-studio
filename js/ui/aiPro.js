// AI windows: Ask-AI agent settings, speech model, voice cleanup (RNNoise), speaker labels, depth effects,
// stems note, auto-dubbing, find-a-shot search and B-roll suggestions. Everything except the optional
// Claude agent runs on this device.
import { h, clamp } from '../core/util.js';
import { store } from '../core/store.js';
import { srcSpan, newClip, newTrack, trackClips, clipEnd, clipHasAudio } from '../core/model.js';
import * as ops from '../core/ops.js';
import { ensureRuntime, thumbAt } from '../engine/media.js';
import { modal, toast, selectEl, field, checkbox } from './common.js';
import { runTask } from './aiDialogs.js';
import { WHISPER_MODELS, whisperModel, setWhisperModel, getPipeline, webgpuInfo } from '../ai/models.js';
import { LANGS, getTranslator, wordsToCues, addCaptionCues } from '../ai/translate.js';

const insp = () => import('./inspectorPro.js');
const clipOf = (id) => store.project.clips[id] || null;
const stop = (el) => { el.addEventListener('keydown', (e) => e.stopPropagation()); return el; };
const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const note = (txt) => h('div.small.muted', { style: { margin: '6px 0' } }, txt);

// ── Ask AI agent settings ────────────────────────────────────────────
export async function agentSettings() {
  const A = await import('../ai/agent.js'); const D = await import('../ai/director.js');
  let prov = A.agentProvider();
  const key = stop(h('input', { type: 'password', value: D.claudeKey.get(), placeholder: 'sk-ant-…', style: { width: '100%' }, autocomplete: 'off' }));
  const model = selectEl(D.CLAUDE_MODELS, D.claudeKey.model(), () => {});
  const claudeBox = h('div', field('API key', key), field('Model', model),
    note('Your key is stored only in this browser and sent only to Anthropic. Only text goes to Claude — your request, the list of editor commands and a one-line project summary — never your videos or photos. With Opus and Sonnet, server-side fallback is on: if a request is declined, Anthropic retries it on a fallback model automatically.'));
  const localBox = h('div', note('Downloads a small language model (~2 GB, once) and runs it on your graphics card with WebGPU — then it works offline. Needs Chrome or Edge.'));
  const show = () => { claudeBox.style.display = prov === 'claude' ? '' : 'none'; localBox.style.display = prov === 'local' ? '' : 'none'; };
  const body = h('div',
    note('✨ Ask AI understands plain requests like "make it shorter and add captions". When it can’t match your words to a command, the agent plans the steps for you.'),
    field('Agent', selectEl(A.AGENT_PROVIDERS, prov, (v) => { prov = v; show(); })), claudeBox, localBox);
  show();
  const ok = await modal('🤖 Ask AI agent', body, [{ label: 'Cancel', value: false }, { label: 'Save', primary: true, value: true }], { width: '520px' });
  if (!ok) return;
  if (prov === 'claude' && !key.value.trim()) { toast('Add an Anthropic API key to use Claude (or pick On-device / Off)', 'err', 5000); return; }
  D.claudeKey.set(key.value); D.claudeKey.setModel(model.value); A.setAgentProvider(prov);
  toast(prov === 'off' ? 'AI agent off — built-in commands only' : `AI agent: ${A.AGENT_PROVIDERS[prov]}`, 'ok');
}

// ── speech model ─────────────────────────────────────────────────────
export async function whisperSettings() {
  const gpu = (await webgpuInfo()).ok; let pick = whisperModel();
  const rows = h('div', Object.entries(WHISPER_MODELS).map(([id, m]) => {
    const r = h('input', { type: 'radio', name: 'wm', checked: id === pick, disabled: m.gpu && !gpu, onchange: () => (pick = id) });
    return h('label.row', { style: { gap: '8px', padding: '5px 0', opacity: m.gpu && !gpu ? 0.5 : 1 } }, r, h('span', { style: { flex: 1 } }, m.name), h('span.small.muted', `≈${m.mb} MB`));
  }));
  const ok = await modal('🎚 Speech model (Whisper)', h('div', note('Used for captions, transcripts, speaker labels, dubbing and spoken-word search. Bigger models are more accurate but download more once and run slower. Downloaded once, then offline.'), rows,
    gpu ? null : note('Large v3 Turbo needs WebGPU (Chrome / Edge with a graphics card).')), [{ label: 'Cancel', value: false }, { label: 'Use this model', primary: true, value: true }], { width: '480px' });
  if (ok) { setWhisperModel(pick); toast(`Speech model: ${WHISPER_MODELS[pick].name}`, 'ok'); }
}

// ── voice cleanup ────────────────────────────────────────────────────
export async function voiceCleanup(clipId) {
  const c = clipOf(clipId); if (!c || !clipHasAudio(store.project, c)) return toast('Select a clip with audio', 'err');
  let engine = 'rnnoise', strength = 100;
  const val = h('span.small.muted', '100%');
  const body = h('div',
    field('Engine', selectEl({ rnnoise: 'RNNoise neural network (best for voices)', spectral: 'Built-in spectral (music-safe, gentler)' }, engine, (v) => (engine = v))),
    field('Strength', h('div.row', h('input', { type: 'range', min: 10, max: 100, value: strength, oninput: (e) => { strength = +e.target.value; val.textContent = strength + '%'; } }), val)),
    note('Removes hum, fans, traffic and room noise from speech. Makes a cleaned copy of the audio — the original stays in your media bin, and Ctrl+Z undoes it. Runs on this device.'));
  if (!(await modal(`🎙 Voice cleanup — ${c.name}`, body, [{ label: 'Cancel', value: false }, { label: 'Clean voice', primary: true, value: true }], { width: '480px' }))) return;
  const V = await import('../ai/voice.js');
  return runTask('Voice cleanup', ({ log, progress }) => V.denoiseClip(clipId, { engine, strength, log, onProgress: progress }));
}

// ── speaker labels ───────────────────────────────────────────────────
const SPK_COLORS = ['#22d3ee', '#f59e0b', '#a855f7', '#22c55e', '#ef4444', '#3b82f6'];
export async function speakerLabels(clipId) {
  const c = clipOf(clipId); if (!c || !clipHasAudio(store.project, c)) return toast('Select a clip with speech', 'err');
  const res = await runTask('Speaker labels', async ({ log, progress }) => {
    const a = store.project.assets[c.assetId], span = srcSpan(c), rate = Math.max(0.01, c.props.speed.v);
    if (span > 45 * 60) throw new Error('Clip is longer than 45 minutes — split it first');
    const r = await ensureRuntime(a); if (!r.audio) throw new Error('This clip’s audio cannot be read here (very long recordings: split them first)');
    const { assetTranscript } = await import('../ai/ai.js');
    progress(0.05, 'Transcribing…');
    const words = await assetTranscript(a, log, undefined, { from: c.in, to: c.in + span });
    if (!words.length) throw new Error('No speech found in this clip');
    progress(0.55, 'Finding who speaks when…');
    const S = await import('../ai/speakers.js');
    const turns = (await S.diarize(r.audio, { from: c.in, to: c.in + span, onStatus: log, onProgress: (f) => progress(0.55 + f * 0.4) })).map((t) => ({ ...t, start: t.start + c.in, end: t.end + c.in }));
    const lines = S.speakerLines(S.labelWords(words, turns)).map((l) => ({ ...l, start: c.start + (l.start - c.in) / rate, end: c.start + (l.end - c.in) / rate }));
    return { lines, n: new Set(lines.map((l) => l.speaker)).size };
  });
  if (!res) return;
  const names = {}; const ids = [...new Set(res.lines.map((l) => l.speaker))].sort((x, y) => x - y);
  for (const i of ids) names[i] = `Speaker ${i}`;
  const list = h('div.spk-lines');
  const draw = () => list.replaceChildren(...res.lines.map((l) => h('div.spk-line', { onclick: () => store.setTime(l.start) },
    h('b', { style: { color: SPK_COLORS[(l.speaker - 1) % SPK_COLORS.length] } }, names[l.speaker]), h('span.small.muted', ` ${fmt(l.start)} `), h('span', l.text))));
  const nameRow = h('div.row.wrap', { style: { gap: '6px', marginBottom: '8px' } }, ids.map((i) => stop(h('input', { value: names[i], title: `Name for speaker ${i}`, style: { width: '130px', borderColor: SPK_COLORS[(i - 1) % SPK_COLORS.length] }, oninput: (e) => { names[i] = e.target.value || `Speaker ${i}`; draw(); } }))));
  draw();
  const act = await modal(`🗣 ${res.n} speaker${res.n === 1 ? '' : 's'} found`, h('div', note('Name the speakers, then add the transcript to the timeline as captions. Click a line to jump there.'), nameRow, list),
    [{ label: 'Close', value: null }, { label: 'Add markers', value: 'markers' }, { label: 'Add as captions', primary: true, value: 'captions' }], { width: '640px' });
  if (act === 'captions') { addCaptionCues(res.lines.map((l) => ({ start: l.start, end: l.end, text: `${names[l.speaker]}: ${l.text}` })), { track: 'Speakers', name: 'Speaker captions', replace: true }); toast('Speaker captions added on the “Speakers” track', 'ok'); }
  if (act === 'markers') {
    store.commit('Speaker markers', (p) => { p.markers ||= []; let last = null; for (const l of res.lines) { if (l.speaker === last) continue; last = l.speaker; p.markers.push({ id: 'mk_' + Math.random().toString(36).slice(2, 9), t: l.start, label: names[l.speaker], color: SPK_COLORS[(l.speaker - 1) % SPK_COLORS.length] }); } });
    toast('A marker at every change of speaker', 'ok');
  }
}

// ── depth effects ────────────────────────────────────────────────────
export async function depthMenu(clipId) {
  const c = clipOf(clipId); if (!c || !(c.type === 'video' || c.type === 'image')) return toast('Select a video or photo clip', 'err');
  const opt = (type, icon, title, desc) => h('button.depth-opt', { onclick: () => { bg?.close?.(); insp().then((m) => m.addDepthEffect(clipId, type)); } }, h('div', { style: { fontSize: '26px' } }, icon), h('b', title), h('div.small.muted', desc));
  let bg;
  modal('🧠 AI depth effects', h('div',
    h('div.depth-opts', opt('depthBlur', '🌫', 'Portrait blur', 'Keeps the subject sharp and blurs the background, like a big camera lens.'), opt('depthFog', '🌁', 'Depth fog', 'Haze that gets thicker with distance.'), opt('parallax', '🧊', '3D photo', 'Gentle 3D camera move from a single photo or shot.')),
    note('The first time, the AI estimates a depth map of the clip (on this device); it is reused for every depth effect on that clip. Fine-tune the effect in the Inspector.')), [{ label: 'Close' }], { width: '600px', onOpen: (b) => (bg = b) });
}

// ── stems ────────────────────────────────────────────────────────────
export async function stemsNote() {
  const c = store.selectedClips.find((q) => clipHasAudio(store.project, q));
  const act = await modal('🎼 Split vocals and music', h('div',
    h('p', 'AI stem separation (the Demucs model used by desktop apps) is too large to run inside a browser yet, so FluxCut doesn’t pretend to have it.'),
    h('p', 'What works here: the built-in split puts the clip on two linked tracks — a Voice stem (speech band, centre channel) and a Music stem (everything else) — so you can lower, mute or process each one. It works best when the voice is centred over stereo music.'),
    note('For a perfect karaoke track, separate the song in a desktop app first, then import the stems.')),
    [{ label: 'Close', value: false }, c ? { label: `Split “${c.name}”`, primary: true, value: true } : null].filter(Boolean), { width: '520px' });
  if (act && c) { const { stemSplit } = await import('../ai/ai.js'); try { stemSplit(c.id); toast('Voice and Music stems are on new tracks', 'ok'); } catch (e) { toast(e.message, 'err'); } }
}

// ── auto-dubbing ─────────────────────────────────────────────────────
const DUB_TO = { en: 'English', fr: 'French', es: 'Spanish', de: 'German' };
const MMS = { fr: 'Xenova/mms-tts-fra', es: 'Xenova/mms-tts-spa', de: 'Xenova/mms-tts-deu' };
/** Resample a mono clip to play `f`× faster (pitch rises slightly; f ≤ 1.35 keeps voices natural). */
function speedUp(data, f) { if (f <= 1.001) return data; const n = Math.floor(data.length / f), o = new Float32Array(n); for (let i = 0; i < n; i++) { const x = i * f, j = Math.floor(x), u = x - j; o[i] = data[j] * (1 - u) + (data[j + 1] ?? 0) * u; } return o; }
function resampleTo(data, from, to) { if (from === to) return data; const f = from / to, n = Math.floor(data.length / f), o = new Float32Array(n); for (let i = 0; i < n; i++) { const x = i * f, j = Math.floor(x), u = x - j; o[i] = data[j] * (1 - u) + (data[j + 1] ?? 0) * u; } return o; }

export async function dubDialog(clipId) {
  const c = clipOf(clipId); if (!c || !clipHasAudio(store.project, c)) return toast('Select a clip with speech', 'err');
  const { VOICES } = await import('../ai/voice.js');
  let from = 'en', to = 'es', voice = 'af_heart', duck = 'low', caps = true;
  const voiceRow = field('English voice', selectEl(VOICES, voice, (v) => (voice = v)));
  const showVoice = () => (voiceRow.style.display = to === 'en' ? '' : 'none');
  const body = h('div',
    field('Spoken language', selectEl(Object.fromEntries(Object.entries(LANGS).filter(([k]) => !['ceb', 'ilo'].includes(k))), from, (v) => (from = v))),
    field('Dub into', selectEl(DUB_TO, to, (v) => { to = v; showVoice(); })), voiceRow,
    field('Original voice', selectEl({ low: 'Lower to −18 dB (keeps music and ambience)', mute: 'Mute', keep: 'Keep as is' }, duck, (v) => (duck = v))),
    h('div', checkbox('Add translated subtitles', caps, (v) => (caps = v))),
    note('Transcribes the clip, translates each line and speaks it with an AI voice timed to the original lines, on a new “Dub” audio track. Everything runs on this device; the voice and translation models download once (≈100–300 MB). The dub is editable and undoable.'));
  showVoice();
  if (!(await modal(`🌍 Auto-dub — ${c.name}`, body, [{ label: 'Cancel', value: false }, { label: 'Dub it', primary: true, value: true }], { width: '520px' }))) return;
  if (from === to) return toast('Pick a different language to dub into', 'err');
  return runTask(`Dub into ${DUB_TO[to]}`, async ({ log, progress, signal }) => {
    const p0 = store.project, a = p0.assets[c.assetId], span = srcSpan(c), rate = Math.max(0.01, c.props.speed.v);
    const { assetTranscript } = await import('../ai/ai.js');
    const wm = whisperModel(); const model = from === 'en' ? undefined : (/\.en$/.test(wm) ? 'Xenova/whisper-tiny' : wm);
    progress(0.03, 'Transcribing…');
    const words = await assetTranscript(a, log, model, { from: c.in, to: c.in + span, language: from === 'en' ? undefined : from });
    const cues = wordsToCues(words, { maxDur: 7 }).map((q) => ({ ...q, start: c.start + (q.start - c.in) / rate, end: c.start + (q.end - c.in) / rate })).filter((q) => q.end > c.start && q.start < clipEnd(c));
    if (!cues.length) throw new Error('No speech found in this clip');
    progress(0.25, `Translating ${cues.length} lines…`);
    const tr = await getTranslator(to, { from, onStatus: log });
    const texts = await tr(cues.map((q) => q.text), { onProgress: (f) => progress(0.25 + f * 0.2) });
    if (signal.aborted) throw new Error('Cancelled');
    // voice engine
    let say, sr = 24000;
    if (to === 'en') { const V = await import('../ai/voice.js'); const eng = await V.loadVoiceModel(log); say = async (t) => { const r = await eng.generate(t, { voice }); return { data: r.audio, sr: r.sampling_rate || 24000 }; }; }
    else { const tts = await getPipeline('text-to-speech', MMS[to], { onStatus: log }); say = async (t) => { const r = await tts(t); return { data: r.audio, sr: r.sampling_rate || 16000 }; }; }
    const parts = [];
    for (let i = 0; i < cues.length; i++) {
      if (signal.aborted) throw new Error('Cancelled');
      const t = (texts[i] || '').trim(); if (!t) continue;
      const r = await say(t); parts.push({ q: cues[i], ...r });
      progress(0.45 + ((i + 1) / cues.length) * 0.45, `Voicing line ${i + 1}/${cues.length}`);
    }
    sr = parts[0]?.sr || sr;
    const t0 = c.start, total = clipEnd(c) - t0 + 3, out = new Float32Array(Math.ceil(total * sr));
    parts.forEach((pt, i) => {
      let d = resampleTo(pt.data, pt.sr, sr);
      const slot = ((parts[i + 1]?.q.start ?? clipEnd(c) + 2) - pt.q.start) * sr;
      if (d.length > slot) d = speedUp(d, Math.min(1.35, d.length / slot)); // squeeze long lines to fit their slot
      const at = Math.max(0, Math.round((pt.q.start - t0) * sr)), n = Math.min(d.length, out.length - at);
      for (let k = 0; k < n; k++) out[at + k] += d[k] * (k > n - 240 ? (n - k) / 240 : 1); // short fade-out at the end
    });
    let end = out.length; while (end > sr && Math.abs(out[end - 1]) < 1e-4) end--;
    const buf = new AudioBuffer({ length: Math.max(sr, end), numberOfChannels: 1, sampleRate: sr }); buf.copyToChannel(out.subarray(0, buf.length), 0);
    const { bufferToAsset } = await import('../ai/voice.js');
    const asset = await bufferToAsset(buf, `${c.name.replace(/\.[^.]+$/, '')} (${DUB_TO[to]} dub).wav`, { dubOf: c.id, lang: to });
    store.commit(`Dub into ${DUB_TO[to]}`, (p) => {
      p.assets[asset.id] = asset;
      const tr2 = newTrack('audio', `Dub ${to.toUpperCase()}`); p.tracks.push(tr2);
      const n = newClip('audio', { assetId: asset.id, trackId: tr2.id, start: t0, duration: asset.duration, name: `${DUB_TO[to]} dub` }); p.clips[n.id] = n;
      const own = [p.clips[c.id], ...Object.values(p.clips).filter((o) => c.linkId && o.linkId === c.linkId && o.id !== c.id && o.type === 'audio')];
      for (const o of own) { if (duck === 'mute') o.audio.muted = true; else if (duck === 'low') { o.props.volume.v = -18; o.props.volume.k = []; } }
    });
    if (caps) addCaptionCues(cues.map((q, i) => ({ start: q.start, end: q.end, text: texts[i] || '' })), { track: `CC ${to.toUpperCase()}`, name: `${DUB_TO[to]} subtitles` });
    return `${parts.length} lines dubbed`;
  });
}

// ── find a shot ──────────────────────────────────────────────────────
function hitThumb(assetId, t) {
  const c = h('canvas', { width: 160, height: 90 }); const src = thumbAt(assetId, t);
  if (src) try { const x = c.getContext('2d'); const s = Math.min(160 / src.width, 90 / src.height); x.drawImage(src, (160 - src.width * s) / 2, (90 - src.height * s) / 2, src.width * s, src.height * s); } catch {}
  return c;
}
const openAt = (assetId, t) => import('./proPanels.js').then((m) => m.openSourceMonitor(assetId, { t }));
export async function searchDialog(query = '') {
  const S = await import('../ai/search.js');
  let ac = null;
  const input = stop(h('input', { type: 'search', value: query, placeholder: 'Describe a shot, or words that are said: “dog running on the beach”', style: { flex: 1 } }));
  const status = h('div.small.muted', { style: { margin: '6px 0' } });
  const shots = h('div.search-grid'), words = h('div.search-words');
  const go = async () => {
    const q = input.value.trim(); if (!q) return;
    ac?.abort(); ac = new AbortController(); const sig = ac.signal;
    shots.replaceChildren(); words.replaceChildren();
    const w = await S.searchWords(q);
    words.replaceChildren(...(w.length ? [h('div.small', { style: { fontWeight: 600 } }, `Said: ${w.length} match${w.length === 1 ? '' : 'es'}`), ...w.slice(0, 20).map((hit) => h('div.search-hit.word', { onclick: () => (hit.timeline != null ? store.setTime(hit.timeline) : openAt(hit.assetId, hit.t)) },
      h('span.small.muted', hit.timeline != null ? `timeline ${fmt(hit.timeline)}` : `${store.project.assets[hit.assetId]?.name} ${fmt(hit.t)}`), h('div', `“…${hit.text}…”`)))] : []));
    const assets = S.searchableAssets(); if (!assets.length) { status.textContent = 'Import videos or photos to search them.'; return; }
    status.textContent = 'Loading the visual search model (≈150 MB the first time, then offline)…';
    try {
      const hits = await S.searchShots(q, { signal: sig, onStatus: (m) => (status.textContent = m), onProgress: (f, m) => (status.textContent = m || `Looking through your footage… ${Math.round(f * 100)}%`) });
      if (sig.aborted) return;
      status.textContent = hits.length ? `${hits.length} matching shot${hits.length === 1 ? '' : 's'} — click to open it in the source monitor, then insert it` : 'No matching shots. Try other words.';
      shots.replaceChildren(...hits.map((hit) => { const a = store.project.assets[hit.assetId];
        return h('div.search-hit', { title: 'Open in the source monitor', onclick: () => openAt(hit.assetId, hit.t) }, hitThumb(hit.assetId, hit.t),
          h('div.small', h('b', a?.name || '?'), h('span.muted', ` ${a?.kind === 'image' ? 'photo' : fmt(hit.t)}`)),
          h('button.btn.small', { title: 'Add this moment at the playhead', onclick: (e) => { e.stopPropagation(); insertShot(hit, store.ui.time); toast('Shot added at the playhead', 'ok'); } }, '+ Add')); }));
    } catch (e) { if (!sig.aborted) status.textContent = '✗ ' + e.message; }
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  modal('🔎 Find in footage', h('div', h('div.row', { style: { gap: '6px' } }, input, h('button.btn.primary', { onclick: go }, 'Search')), status, words, shots,
    note('Visual search understands descriptions (objects, places, actions, colours) and runs on this device. Each clip is indexed once; spoken words are found in transcripts and captions.')),
  [{ label: 'Close' }], { width: '760px', onOpen: () => setTimeout(() => { input.focus(); if (query) go(); }, 30) }).then(() => ac?.abort());
}
/** Put a found moment on the timeline (photos as-is; video from 1 s before the hit, `dur` long). */
function insertShot(hit, at, dur = 4, trackId = null) {
  const p = store.project, a = p.assets[hit.assetId]; if (!a) return [];
  const opts = a.kind === 'image' ? { duration: dur } : { in: clamp(hit.t - 1, 0, Math.max(0, a.duration - 0.5)), duration: Math.min(dur, Math.max(0.5, a.duration - clamp(hit.t - 1, 0, a.duration))) };
  return ops.addAssetClip(a.id, trackId, at, opts);
}

// ── B-roll suggestions ───────────────────────────────────────────────
export async function brollDialog() {
  const S = await import('../ai/search.js');
  const p0 = store.project;
  const speech = Object.values(p0.clips).filter((c) => clipHasAudio(p0, c) && c.type === 'video' && !c.audio.muted);
  const script = stop(h('textarea', { rows: 4, placeholder: 'Optional: paste a script, one idea per line. Leave empty to use what is said in the timeline.', style: { width: '100%' } }));
  const go = await modal('🎬 B-roll suggestions', h('div', note('Finds shots in your own media that match what is being said, and lays them on a track above. Uses the timeline transcript, or your script. Runs on this device.'), script,
    note(speech.length ? `${speech.length} talking clip(s) on the timeline — their own footage is not suggested as B-roll.` : 'No talking clips found — paste a script; lines are placed from the playhead, 4 s each.')),
  [{ label: 'Cancel', value: false }, { label: 'Find B-roll', primary: true, value: true }], { width: '560px' });
  if (!go) return;
  const typed = script.value.split(/\n+/).map((s) => s.trim()).filter(Boolean);
  const res = await runTask('B-roll suggestions', async ({ log, progress, signal }) => {
    let lines;
    if (typed.length) { const t0 = store.ui.time; lines = typed.map((text, i) => ({ text, start: t0 + i * 4, end: t0 + i * 4 + 4 })); }
    else {
      const { timelineTranscript } = await import('../ai/tutorial.js');
      progress(0.02, 'Reading what is said…');
      const w = await timelineTranscript({ log }); if (!w.length) throw new Error('No speech on the timeline — paste a script instead');
      lines = wordsToCues(w, { maxDur: 6, maxChars: 120 });
    }
    return S.suggestBroll(lines, { exclude: new Set(speech.map((c) => c.assetId)), signal, onStatus: log, onProgress: (f, m) => progress(0.05 + f * 0.95, m) });
  });
  if (!res) return;
  if (!res.length) return toast('No good matches in your media for these lines — import more B-roll', 'err', 5000);
  const picked = new Set(res.map((_, i) => i));
  const list = h('div.broll-list', res.map((r, i) => h('label.broll-row', h('input', { type: 'checkbox', checked: true, onchange: (e) => (e.target.checked ? picked.add(i) : picked.delete(i)) }), hitThumb(r.assetId, r.t),
    h('div', { style: { flex: 1, minWidth: 0 } }, h('div.small.muted', `${fmt(r.line.start)} · ${r.keywords.join(', ')}`), h('div', r.line.text), h('div.small.faint', `${store.project.assets[r.assetId]?.name} ${fmt(r.t)}`)))));
  const ok = await modal(`🎬 ${res.length} B-roll idea${res.length === 1 ? '' : 's'}`, h('div', list), [{ label: 'Cancel', value: false }, { label: 'Add selected to timeline', primary: true, value: true }], { width: '640px' });
  if (!ok || !picked.size) return;
  // one new video track above everything, so the B-roll covers the talking shot
  let trId;
  store.commit('B-roll track', (p) => { const t = newTrack('video', `B-roll`); p.tracks.splice(p.tracks.findIndex((x) => x.kind === 'video'), 0, t); trId = t.id; });
  for (const i of [...picked].sort((x, y) => x - y)) { const r = res[i]; insertShot(r, r.line.start, clamp(r.line.end - r.line.start, 1.5, 5), trId); }
  toast(`${picked.size} B-roll shot(s) added on the “B-roll” track`, 'ok');
}
