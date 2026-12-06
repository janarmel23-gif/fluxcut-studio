// Built-in / offline AI: which AI features run with zero downloads, which use a free local
// model (downloaded once, then cached for offline use), and an "offline-only" switch that
// blocks every cloud AI call. Nothing here needs an account or a subscription.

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

/** Is a local model already in the browser cache (so it works offline)? */
export async function modelReady(id) {
  const m = LOCAL_MODELS[id]; if (!m) return false;
  try {
    if (m.repo && 'caches' in self) {
      const c = await caches.open('transformers-cache'); const keys = await c.keys();
      if (keys.some((k) => k.url.includes('/' + m.repo) && /\.onnx/.test(k.url))) return true;
    }
    if (id === 'llm' && 'caches' in self) { for (const name of await caches.keys()) if (name.startsWith('webllm')) { const c = await caches.open(name); if ((await c.keys()).length > 3) return true; } }
  } catch {}
  return flagged(id);
}

/** Download + warm up a model now so it is available offline later. */
export async function prefetchModel(id, { onStatus = () => {}, lang = 'es' } = {}) {
  if (id === 'whisper' || id === 'whisperMulti') {
    const { transcribe } = await import('./models.js');
    const buf = new AudioBuffer({ length: 16000, numberOfChannels: 1, sampleRate: 16000 });
    await transcribe(buf, { model: LOCAL_MODELS[id].repo, onStatus });
  } else if (id === 'tts') { const { loadVoiceModel, prefetchVoices } = await import('./voice.js'); await loadVoiceModel(onStatus); await prefetchVoices(onStatus); }
  else if (id === 'ocr') { const { recognizeLines } = await import('./ocr.js'); const c = document.createElement('canvas'); c.width = 200; c.height = 60; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 200, 60); x.fillStyle = '#000'; x.font = '28px sans-serif'; x.fillText('FluxCut', 20, 40); await recognizeLines(c, { onStatus }); }
  else if (id === 'matting') { const { removeBackground } = await import('./models.js'); const c = document.createElement('canvas'); c.width = c.height = 64; const r = await removeBackground(c, { onStatus }); if (!/AI/.test(r.method)) throw new Error('Matting model could not be loaded'); }
  else if (id === 'translate' || id === 'translateAll') { const { getTranslator } = await import('./translate.js'); await getTranslator(id === 'translateAll' ? 'tl' : lang, onStatus); }
  else if (id === 'llm') { const { localEngine } = await import('./director.js'); await localEngine((f, m) => onStatus(`${m} ${Math.round(f * 100)}%`)); }
  markReady(id);
}

export async function storageUsage() {
  try { const e = await navigator.storage.estimate(); return { used: e.usage || 0, quota: e.quota || 0 }; } catch { return null; }
}
export const fmtMB = (b) => (b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : Math.round(b / 1e6) + ' MB');

/** Keep downloaded models from being evicted when the disk gets full. */
export async function persistStorage() { try { return await navigator.storage?.persist?.(); } catch { return false; } }
