// 🎙 Talk to the agent (v2.9): hold the mic button (or the key) and speak; the words are transcribed on this device by
// the same Whisper model the captions use, in the app's language (English, Tagalog or Spanish), and sent as a request.
// Nothing is uploaded. The first time, the browser asks for the microphone and the speech model downloads once.
import { currentLang } from '../core/i18n.js';

/** Start recording. Returns { stop() → Promise<AudioBuffer|null>, cancel() }. */
export async function startVoice() {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') throw new Error('This browser cannot record from the microphone');
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const rec = new MediaRecorder(stream), chunks = [], t0 = performance.now();
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  rec.start();
  const end = () => stream.getTracks().forEach((t) => t.stop());
  return {
    cancel() { try { rec.stop(); } catch { /* already stopped */ } end(); },
    stop: () => new Promise((resolve, reject) => {
      rec.onstop = async () => {
        end();
        if (performance.now() - t0 < 350 || !chunks.length) { resolve(null); return; } // a tap, not speech
        try { const ac = new (window.AudioContext || window.webkitAudioContext)(); const buf = await ac.decodeAudioData(await new Blob(chunks, { type: rec.mimeType }).arrayBuffer()); ac.close(); resolve(buf); }
        catch (e) { reject(e); }
      };
      rec.stop();
    }),
  };
}

/** Speech → text with Whisper, in the app's language. */
export async function speechToText(buffer, { lang = currentLang(), onStatus = () => {} } = {}) {
  const M = await import('./models.js'), { whisperLang } = await import('./translate.js');
  let model; const language = whisperLang(lang);
  if (language) { const m = M.whisperModel(); model = m.endsWith('.en') ? m.slice(0, -3) : m; }
  const words = await M.transcribe(buffer, { model, language, onStatus });
  return cleanTranscript(words.map((w) => w.text).join(' '));
}
/** Tidy Whisper output for a chat request (pure): spacing, "[BLANK_AUDIO]" and similar, trailing period. */
export const cleanTranscript = (s) => String(s || '').replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').replace(/\s+([,.!?])/g, '$1').replace(/\s+/g, ' ').trim().replace(/[.。]$/, '');
