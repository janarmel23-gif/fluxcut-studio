// Built-in / offline AI: which AI features run with zero downloads, which use a free local
// model (downloaded once, then cached for offline use), an "offline-only" switch that blocks
// every cloud AI call, and the offline pack that saves everything at once (the installed PC app
// runs it automatically). Nothing here needs an account or a subscription.

const OFF_KEY = 'fluxcut.offlineOnly';
export const offlineOnly = () => { try { return localStorage.getItem(OFF_KEY) !== '0'; } catch { return true; } };
export const setOfflineOnly = (on) => { try { localStorage.setItem(OFF_KEY, on ? '1' : '0'); } catch {} };

/** Features that are pure algorithms — always available, no download, no account. */
export const BUILTIN_FEATURES = [
  'AI command bar', 'Highlights & Shorts', 'Auto-zoom & click spotlight', 'Silence / dead-time removal', 'Beat detection & sync',
  'Auto-duck', 'Loudness normalize', 'AI noise removal', 'Voiceover recorder', 'Audio auto-sync', 'Music maker', 'Auto sound design',
  'Motion tracking', 'Stabilization', 'Auto color & color match', 'Scene detection', 'Smart slow-mo', 'Meme mode', 'Kill counter',
  'Chapters', 'Thumbnails', 'Director (built-in rules)', 'Stem separation', 'SRT/VTT subtitles',
];

/** Free local models: downloaded once from public CDNs, cached by the browser, then work offline. */
export const LOCAL_MODELS = {
  whisper: { name: 'Speech-to-text (Whisper tiny, English)', mb: 41, repo: 'Xenova/whisper-tiny.en', uses: 'Captions, transcript editing, filler-word removal, keyword spotting' },
  whisperMulti: { name: 'Speech-to-text, 99 languages + translate to English', mb: 41, repo: 'Xenova/whisper-tiny', uses: 'Captions in other languages, speech → English subtitles' },
  tts: { name: 'AI voice (Kokoro 82M, 12 voices)', mb: 98, repo: 'onnx-community/Kokoro-82M-v1.0-ONNX', uses: 'Voiceover from a script' },
  ocr: { name: 'Text recognition (Tesseract)', mb: 15, uses: 'Blur emails, passwords and keys on screen' },
  matting: { name: 'Background removal (MODNet)', mb: 25, repo: 'Xenova/modnet', uses: 'Photo cutouts' },
  translate: { name: 'Subtitle translation, common languages (Opus-MT)', mb: 113, perLanguage: true, repo: 'Xenova/opus-mt-en-', uses: 'English captions → Spanish, French, German, Portuguese, Chinese, Hindi, Arabic… (per language)' },
  translateAll: { name: 'Translation, 100 languages (M2M100)', mb: 630, repo: 'Xenova/m2m100_418M', uses: 'Filipino/Tagalog, Cebuano, Ilocano, Japanese, Korean, Thai… and any language → any language' },
  llm: { name: 'Local language model (Llama 3.2 3B, optional)', mb: 2200, uses: 'Director plans and free-form commands on your GPU' },
};

const FLAG = 'fluxcut.model.';
export const markReady = (id) => { try { localStorage.setItem(FLAG + id, String(Date.now())); } catch {} };
const flagged = (id) => { try { return !!localStorage.getItem(FLAG + id); } catch { return false; } };

/** Model weights of a repo (exact name, or a prefix ending in "-") in transformers.js's browser cache? */
export async function repoCached(repo) {
  try {
    if (!('caches' in self) || !(await caches.has('transformers-cache'))) return false;
    const keys = await (await caches.open('transformers-cache')).keys(); const needle = '/' + repo + (repo.endsWith('-') ? '' : '/');
    return keys.some((k) => k.url.includes(needle) && /\.onnx/.test(k.url));
  } catch { return false; }
}

/** Is a local model already in the browser cache (so it works offline)? */
export async function modelReady(id) {
  const m = LOCAL_MODELS[id]; if (!m) return false;
  if (m.repo && (await repoCached(m.repo))) return true;
  try { if (id === 'llm' && 'caches' in self) { for (const name of await caches.keys()) if (name.startsWith('webllm')) { const c = await caches.open(name); if ((await c.keys()).length > 3) return true; } } } catch {}
  return !m.repo && flagged(id); // models without a repo (OCR) keep their own cache; the flag says it was saved
}

// Loaders report transformers.js-style progress ({ file, loaded, total }) here so the offline pack can
// show real megabytes. Nobody listening → no-op.
let fileHook = null;
export function reportDownload(p) { if (fileHook && p) try { fileHook(p); } catch {} }

/** Download + warm up a model now so it is available offline later. */
export async function prefetchModel(id, { onStatus = () => {}, lang = 'es' } = {}) {
  if (id === 'whisper' || id === 'whisperMulti') {
    const { transcribe } = await import('./models.js');
    const buf = new AudioBuffer({ length: 16000, numberOfChannels: 1, sampleRate: 16000 });
    await transcribe(buf, { model: LOCAL_MODELS[id].repo, device: 'wasm', onStatus }); // the pack saves the CPU (int8) weights, which run everywhere
  } else if (id === 'tts') { const { loadVoiceModel, prefetchVoices } = await import('./voice.js'); await loadVoiceModel(onStatus); await prefetchVoices(onStatus); }
  else if (id === 'ocr') { const { recognizeLines } = await import('./ocr.js'); const c = document.createElement('canvas'); c.width = 200; c.height = 60; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 200, 60); x.fillStyle = '#000'; x.font = '28px sans-serif'; x.fillText('FluxCut', 20, 40); await recognizeLines(c, { onStatus }); }
  else if (id === 'matting') { const { removeBackground } = await import('./models.js'); const c = document.createElement('canvas'); c.width = c.height = 64; const r = await removeBackground(c, { onStatus }); if (!/AI/.test(r.method)) throw new Error('Matting model could not be loaded'); }
  else if (id === 'translate' || id === 'translateAll') { const { getTranslator } = await import('./translate.js'); await getTranslator(id === 'translateAll' ? 'tl' : lang, onStatus); }
  else if (id === 'llm') { const { localEngine } = await import('./director.js'); await localEngine((f, m) => { reportDownload({ status: 'progress', file: 'webllm', loaded: f * 2.2e9, total: 2.2e9 }); onStatus(`${m} ${Math.round(f * 100)}%`); }); }
  markReady(id);
}

export async function storageUsage() {
  try { const e = await navigator.storage.estimate(); return { used: e.usage || 0, quota: e.quota || 0 }; } catch { return null; }
}
export const fmtMB = (b) => (b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : Math.round(b / 1e6) + ' MB');

/** Keep downloaded models from being evicted when the disk gets full. */
export async function persistStorage() { try { return await navigator.storage?.persist?.(); } catch { return false; } }

// ── offline pack: everything FluxCut needs from the internet, saved once ──
export const PACK_VERSION = 1;
const PACK_KEY = 'fluxcut.offlinePack';
export const LIBS_MB = 60; // AI runtimes (wasm), export muxers, OCR engine, fonts
export const PACKS = {
  standard: { name: 'Essentials', models: ['whisper', 'whisperMulti', 'ocr', 'matting', 'tts'] },
  full: { name: 'Everything', models: ['whisper', 'whisperMulti', 'ocr', 'matting', 'tts', 'translateAll'] },
};
export const packMB = (level = 'full', llm = false) => LIBS_MB + PACKS[level].models.reduce((a, k) => a + LOCAL_MODELS[k].mb, 0) + (llm ? LOCAL_MODELS.llm.mb : 0);
export function packStatus() { try { return JSON.parse(localStorage.getItem(PACK_KEY) || 'null'); } catch { return null; } }
export function setPackStatus(patch) { try { localStorage.setItem(PACK_KEY, JSON.stringify({ ...(packStatus() || {}), ...patch })); } catch {} }
/** Is a pack of at least `level` saved? (full includes standard) */
export function packComplete(level) { const s = packStatus(); return !!s?.complete && (s.version || 0) >= PACK_VERSION && (!level || s.level === 'full' || s.level === level); }

/** Export muxers, the AI runtime and every font face of the UI, through the service worker cache. */
export async function cacheLibraries(onStatus = () => {}) {
  const { MUXERS } = await import('../engine/export.js');
  onStatus('Export engine…'); await Promise.all(Object.values(MUXERS).map((u) => import(/* @vite-ignore */ u)));
  onStatus('iPhone photo decoder…'); const { HEIC_LIB, HEIC_LIB_OLD } = await import('../engine/media.js'); await import(/* @vite-ignore */ HEIC_LIB).catch(() => {}); await import(/* @vite-ignore */ HEIC_LIB_OLD).catch(() => {});
  onStatus('AI runtime…'); const { loadRuntime } = await import('./models.js'); await loadRuntime();
  onStatus('Fonts…'); return cacheFonts();
}
/** Load every @font-face (all weights and scripts) so titles render the same with no internet. */
export async function cacheFonts() {
  if (!document.fonts) return 0;
  // On a first visit the font stylesheet, and the faces the screen shows first, load before the
  // service worker controls the page, so they would never be saved. Fetch the stylesheet and every
  // font file it lists through the service worker, which keeps them for offline use.
  for (const l of document.querySelectorAll('link[rel="stylesheet"][href*="fonts.googleapis.com"]')) {
    try {
      const css = await (await fetch(l.href, { mode: 'cors' })).text();
      const urls = [...new Set([...css.matchAll(/url\(\s*['"]?([^'")\s]+)['"]?\s*\)/g)].map((m) => m[1]))];
      await Promise.all(urls.map((u) => fetch(u, { mode: 'cors' }).then((r) => r.arrayBuffer()).catch(() => {})));
    } catch { await fetch(l.href, { mode: 'no-cors' }).catch(() => {}); }
  }
  await document.fonts.ready;
  const faces = [...document.fonts];
  await Promise.all(faces.map((f) => (f.status === 'loaded' ? null : f.load().catch(() => {}))));
  return faces.filter((f) => f.status === 'loaded').length;
}

// what is loaded in memory right now, so the pack can free only what it loaded itself
async function loadedNow() {
  const [m, v, o, d] = await Promise.all([import('./models.js'), import('./voice.js'), import('./ocr.js'), import('./director.js')]);
  return { pipes: new Set(m.pipelineKeys()), tts: v.voiceModelLoaded(), ocr: o.ocrLoaded(), llm: d.localEngineLoaded(), mods: { m, v, o, d } };
}
async function releaseNew(before) {
  const now = await loadedNow(); const { m, v, o, d } = now.mods;
  await m.releasePipelines([...now.pipes].filter((k) => !before.pipes.has(k)));
  if (now.tts && !before.tts) v.releaseVoiceModel();
  if (now.ocr && !before.ocr) await o.releaseOCR();
  if (now.llm && !before.llm) await d.releaseLocalEngine();
}

const SKIP_IF_SAVED = new Set(['translateAll', 'llm']); // big: loading them only to re-check takes long

/** Save everything for offline use. Resumable: anything already saved finishes in seconds. */
export async function runOfflinePack({ level = 'full', llm = false, onProgress = () => {}, shouldStop = () => false } = {}) {
  const items = [{ id: 'libs', name: 'Editor libraries & fonts', mb: LIBS_MB },
    ...PACKS[level].models.map((id) => ({ id, name: LOCAL_MODELS[id].name, mb: LOCAL_MODELS[id].mb })),
    ...(llm ? [{ id: 'llm', name: LOCAL_MODELS.llm.name, mb: LOCAL_MODELS.llm.mb }] : [])];
  const total = items.reduce((a, x) => a + x.mb, 0) * 1e6; const state = {}; const failed = []; let done = 0;
  const snap = () => items.map((x) => ({ id: x.id, name: x.name, mb: x.mb, state: state[x.id] || 'pending' }));
  const emit = (cur, msg) => onProgress({ frac: Math.min(0.999, (done + cur) / total), msg, items: snap(), totalMB: total / 1e6, doneMB: (done + cur) / 1e6 });
  await persistStorage();
  setPackStatus({ level, llm, version: PACK_VERSION, complete: false, started: Date.now(), userPaused: false });
  for (const it of items) {
    // 'offline' = the internet dropped: pause without marking it as paused by you, so it resumes by itself
    const why = shouldStop();
    if (why) { const offline = why === 'offline'; setPackStatus({ userPaused: !offline }); onProgress({ frac: done / total, paused: true, offline, msg: offline ? 'Waiting for the internet' : 'Paused', items: snap(), totalMB: total / 1e6, doneMB: done / 1e6 }); return { paused: true, offline, failed }; }
    state[it.id] = 'busy'; let cur = 0; const files = new Map(); const cap = it.mb * 1e6 * 0.98;
    fileHook = (p) => { if ((p.status && p.status !== 'progress') || p.file == null || !(p.loaded >= 0)) return; files.set(p.file, p.loaded); cur = Math.min(cap, [...files.values()].reduce((a, b) => a + b, 0)); emit(cur, `${it.name}: ${Math.round(cur / 1e6)} of ${it.mb} MB`); };
    emit(0, `${it.name}…`);
    const before = await loadedNow();
    try {
      if (it.id === 'libs') await cacheLibraries((m) => emit(cur, `${it.name}: ${m}`));
      else if (!(SKIP_IF_SAVED.has(it.id) && (await modelReady(it.id)))) await prefetchModel(it.id, { onStatus: (m) => emit(cur, `${it.name}: ${String(m).slice(0, 80)}`) });
      state[it.id] = 'done';
    } catch (e) { console.warn('Offline pack:', it.id, e); state[it.id] = 'failed'; failed.push({ id: it.id, name: it.name, error: e.message }); }
    finally { fileHook = null; await releaseNew(before).catch(() => {}); }
    done += it.mb * 1e6; emit(0, `${state[it.id] === 'done' ? '✓' : '✗'} ${it.name}`);
  }
  const ok = !failed.length;
  setPackStatus({ level, llm, version: PACK_VERSION, complete: ok, at: Date.now(), failed: failed.map((f) => f.id) });
  onProgress({ frac: 1, done: true, ok, failed, msg: ok ? 'Everything is saved on this device' : `${failed.length} item(s) failed`, items: snap(), totalMB: total / 1e6, doneMB: total / 1e6 });
  return { ok, failed };
}
