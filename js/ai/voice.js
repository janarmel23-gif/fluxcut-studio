// Voice AI, all on-device:
//  • AI noise removal — spectral noise gating (STFT + adaptive noise profile), no model needed
//  • Voiceover / screen / webcam recorder (MediaRecorder) straight onto the timeline
//  • AI voice — Kokoro 82M text-to-speech running locally (free, downloaded once, then offline)
import { store } from '../core/store.js';
import { clamp, sleep } from '../core/util.js';
import { newClip, newTrack, srcSpan, trackClips, clipEnd } from '../core/model.js';
import { importFile, ensureRuntime } from '../engine/media.js';
import { wavFromBuffer } from './sfx.js';
import { markReady, reportDownload } from './offline.js';

// ── helpers ──────────────────────────────────────────────────────────
function audioTrack(p, name) {
  let t = p.tracks.find((x) => x.kind === 'audio' && x.name === name);
  if (!t) { t = newTrack('audio', name); p.tracks.push(t); }
  return t;
}
/** Put an imported audio asset on a named audio track at `at` (pushes later if the spot is taken). */
export function placeAudio(asset, { at = store.ui.time, track = 'VO', name } = {}) {
  let id;
  store.commit(`Add ${name || asset.name}`, (p) => {
    p.assets[asset.id] = asset;
    const tr = audioTrack(p, track);
    let start = at; for (const c of trackClips(p, tr.id)) if (c.start < start + asset.duration && clipEnd(c) > start) start = Math.max(start, clipEnd(c));
    const c = newClip('audio', { assetId: asset.id, trackId: tr.id, start, duration: asset.duration, name: name || asset.name });
    p.clips[c.id] = c; id = c.id;
  });
  return id;
}
export async function bufferToAsset(buf, name, meta = {}) {
  const asset = await importFile(new File([wavFromBuffer(buf)], name, { type: 'audio/wav' }), { meta });
  return asset;
}
/** Source audio of an asset between [a, b] seconds → { sampleRate, channels: Float32Array[] }. */
export async function sourceAudio(asset, a, b) {
  const r = await ensureRuntime(asset);
  if (r.audio && !asset.large) {
    const sr = r.audio.sampleRate, i0 = Math.max(0, Math.floor(a * sr)), i1 = Math.min(r.audio.length, Math.ceil(b * sr));
    const channels = []; for (let ch = 0; ch < Math.min(2, r.audio.numberOfChannels); ch++) channels.push(r.audio.getChannelData(ch).slice(i0, i1));
    return { sampleRate: sr, channels, start: i0 / sr };
  }
  const { demuxerFor } = await import('../engine/longmedia.js'); const { decodeAudioRange } = await import('../engine/demux.js');
  const dm = await demuxerFor(asset); const { sampleRate, channels } = await decodeAudioRange(dm, a, b);
  return { sampleRate, channels: channels.slice(0, 2), start: a };
}

// ── FFT (radix-2, in place) ──────────────────────────────────────────
export function makeFFT(n) {
  const lev = Math.log2(n) | 0, rev = new Uint32Array(n), cos = new Float32Array(n / 2), sin = new Float32Array(n / 2);
  for (let i = 0; i < n; i++) { let x = i, y = 0; for (let k = 0; k < lev; k++) { y = (y << 1) | (x & 1); x >>= 1; } rev[i] = y; }
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = Math.sin((2 * Math.PI * i) / n); }
  return (re, im, inverse = false) => {
    for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let i = 0; i < n; i += size) for (let j = 0, k = 0; j < half; j++, k += step) {
        const l = i + j + half, wr = cos[k], wi = inverse ? sin[k] : -sin[k];
        const tr = re[l] * wr - im[l] * wi, ti = re[l] * wi + im[l] * wr;
        re[l] = re[i + j] - tr; im[l] = im[i + j] - ti; re[i + j] += tr; im[i + j] += ti;
      }
    }
    if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  };
}

// ── AI noise removal ─────────────────────────────────────────────────
/** Spectral noise gate. strength 0..100. Returns new Float32Array channels (same length). */
export async function spectralDenoise(channels, sr, { strength = 60, onProgress = () => {} } = {}) {
  const N = 2048, Hp = 512, bins = N / 2 + 1, fft = makeFFT(N);
  const win = new Float32Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const beta = 1 + (strength / 100) * 3, gmin = Math.pow(10, (-6 - (strength / 100) * 24) / 20);
  const release = Math.exp(-Hp / (sr * 0.09));
  const re = new Float32Array(N), im = new Float32Array(N);
  // noise profile: low percentile of each bin's power over frames sampled across the whole range (minimum statistics)
  const mono = channels.length > 1 ? channels[0].map((v, i) => (v + channels[1][i]) * 0.5) : channels[0];
  const frames = Math.max(1, Math.floor((mono.length - N) / Hp)); const take = Math.min(frames, 900);
  const pw = [...Array(bins)].map(() => new Float32Array(take));
  for (let f = 0; f < take; f++) {
    const o = Math.floor((f / take) * frames) * Hp;
    for (let i = 0; i < N; i++) { re[i] = (mono[o + i] || 0) * win[i]; im[i] = 0; }
    fft(re, im); for (let k = 0; k < bins; k++) pw[k][f] = re[k] * re[k] + im[k] * im[k];
  }
  const noise = new Float32Array(bins);
  for (let k = 0; k < bins; k++) { const s = pw[k].sort(); noise[k] = s[Math.floor(take * 0.12)] + 1e-12; }
  const ns = new Float32Array(bins); for (let k = 0; k < bins; k++) { let a = 0, c = 0; for (let d = -3; d <= 3; d++) { const j = k + d; if (j >= 0 && j < bins) { a += noise[j]; c++; } } ns[k] = a / c; }
  const out = [];
  for (let ch = 0; ch < channels.length; ch++) {
    const x = channels[ch], y = new Float32Array(x.length), norm = new Float32Array(x.length);
    const prev = new Float32Array(bins).fill(1), g = new Float32Array(bins);
    const total = Math.ceil(x.length / Hp) + 1;
    for (let f = -3, n = 0; f * Hp < x.length; f++, n++) {
      const o = f * Hp;
      for (let i = 0; i < N; i++) { const j = o + i; re[i] = (j >= 0 && j < x.length ? x[j] : 0) * win[i]; im[i] = 0; }
      fft(re, im);
      for (let k = 0; k < bins; k++) { const p = re[k] * re[k] + im[k] * im[k]; g[k] = Math.sqrt(clamp(1 - (beta * ns[k]) / (p + 1e-12), gmin * gmin, 1)); }
      for (let k = 0; k < bins; k++) { const a = k > 0 ? g[k - 1] : g[k], b = k < bins - 1 ? g[k + 1] : g[k]; let v = (a + 2 * g[k] + b) / 4; v = Math.max(v, prev[k] * release); prev[k] = v; }
      for (let k = 0; k < bins; k++) { const v = prev[k]; re[k] *= v; im[k] *= v; if (k > 0 && k < N / 2) { re[N - k] = re[k]; im[N - k] = -im[k]; } }
      fft(re, im, true);
      for (let i = 0; i < N; i++) { const j = o + i; if (j >= 0 && j < x.length) { y[j] += re[i] * win[i]; norm[j] += win[i] * win[i]; } }
      if (n % 600 === 0) { onProgress((ch + n / total) / channels.length); await sleep(0); }
    }
    for (let i = 0; i < y.length; i++) y[i] = norm[i] > 1e-6 ? y[i] / norm[i] : 0;
    out.push(y);
  }
  onProgress(1);
  return out;
}

// ── RNNoise (recurrent-network noise suppression, WebAssembly, ~100 kB) ─────
const RNNOISE = 'https://cdn.jsdelivr.net/npm/@shiguredo/rnnoise-wasm@2025.1.5/dist/rnnoise.js';
let rnn = null;
async function resampleCh(channels, from, to) {
  if (from === to) return channels;
  const len = Math.max(1, Math.ceil((channels[0].length * to) / from));
  const ctx = new OfflineAudioContext(channels.length, len, to);
  const b = ctx.createBuffer(channels.length, channels[0].length, from); channels.forEach((c, i) => b.copyToChannel(c, i));
  const src = ctx.createBufferSource(); src.buffer = b; src.connect(ctx.destination); src.start();
  const r = await ctx.startRendering();
  return Array.from({ length: r.numberOfChannels }, (_, i) => r.getChannelData(i).slice());
}
/** RNNoise on every channel (resampled to its native 48 kHz and back). mix 0–1 blends with the original. */
export async function rnnoiseDenoise(channels, sr, { mix = 1, onProgress = () => {} } = {}) {
  if (!rnn) { const { Rnnoise } = await import(/* @vite-ignore */ RNNOISE).catch(() => { throw new Error('RNNoise needs internet the first time (≈100 kB)'); }); rnn = await Rnnoise.load(); }
  const N = rnn.frameSize, ch48 = await resampleCh(channels, sr, 48000), out = [];
  const total = ch48.length * Math.ceil(ch48[0].length / N); let done = 0;
  for (const ch of ch48) {
    const st = rnn.createDenoiseState(), o = new Float32Array(ch.length + N), fr = new Float32Array(N);
    try {
      for (let i = 0; i < ch.length + N; i += N) { // one extra frame flushes the 10 ms algorithmic delay
        for (let j = 0; j < N; j++) fr[j] = (i + j < ch.length ? ch[i + j] : 0) * 32768;
        st.processFrame(fr);
        for (let j = 0; j < N && i + j < o.length; j++) o[i + j] = fr[j] / 32768;
        if (++done % 500 === 0) { onProgress(done / total); await sleep(0); }
      }
    } finally { st.destroy(); }
    const clean = o.subarray(N, N + ch.length); // compensate the one-frame delay
    out.push(mix >= 1 ? Float32Array.from(clean) : Float32Array.from(clean, (v, i) => v * mix + ch[i] * (1 - mix)));
  }
  onProgress(1);
  return resampleCh(out, 48000, sr);
}

/** Clean the dialogue of a clip: writes a denoised copy of its audio and swaps it in (undoable). */
export async function denoiseClip(clipId, { strength = 60, engine = 'spectral', log = () => {}, onProgress = () => {} } = {}) {
  const p = store.project; const c = p.clips[clipId]; if (!c) throw new Error('Select a clip with audio');
  const a = p.assets[c.assetId]; if (!a || !(a.kind === 'audio' || a.hasAudio)) throw new Error('This clip has no audio');
  const span = srcSpan(c); if (span > 20 * 60) throw new Error('Clip is longer than 20 minutes — split it first, then clean each part');
  const pad = 0.5, s0 = Math.max(0, c.in - pad), s1 = Math.min(a.duration || c.in + span + pad, c.in + span + pad);
  log(`Reading audio of ${c.name}…`);
  const src = await sourceAudio(a, s0, s1);
  if (span > 8 * 60 && src.channels.length > 1) src.channels = [src.channels[0].map((v, i) => (v + src.channels[1][i]) * 0.5)];
  log(engine === 'rnnoise' ? 'Removing noise with RNNoise (neural network, runs on this device)…' : 'Removing noise (built-in spectral AI, runs on this device)…');
  const outCh = engine === 'rnnoise' ? await rnnoiseDenoise(src.channels, src.sampleRate, { mix: clamp(strength / 100, 0, 1), onProgress }) : await spectralDenoise(src.channels, src.sampleRate, { strength, onProgress });
  const buf = new AudioBuffer({ length: outCh[0].length, numberOfChannels: outCh.length, sampleRate: src.sampleRate });
  outCh.forEach((d, i) => buf.copyToChannel(d, i));
  const asset = await bufferToAsset(buf, `${a.name.replace(/\.[^.]+$/, '')} (clean voice).wav`, { cleanOf: a.id });
  const offset = src.start;
  store.commit('AI noise removal', (pp) => {
    pp.assets[asset.id] = asset;
    const v = pp.clips[clipId];
    if (v.type === 'audio') { v.assetId = asset.id; v.in = v.in - offset; v.audio.denoise = 0; v.name = `${v.name} ✨`; return; }
    const tr = pp.tracks.find((t) => t.kind === 'audio' && !trackClips(pp, t.id).some((o) => o.start < clipEnd(v) && clipEnd(o) > v.start)) || (() => { const t = newTrack('audio', 'A' + (pp.tracks.filter((x) => x.kind === 'audio').length + 1)); pp.tracks.push(t); return t; })();
    const n = newClip('audio', { assetId: asset.id, trackId: tr.id, start: v.start, duration: v.duration, in: v.in - offset, name: `${v.name} (clean voice)` });
    n.props.speed = structuredClone(v.props.speed); n.props.volume = structuredClone(v.props.volume); n.props.pan = structuredClone(v.props.pan);
    n.audio = { ...structuredClone(v.audio), detached: false, denoise: 0 }; n.reverse = v.reverse;
    v.audio.detached = true; const link = v.linkId || ('lnk_' + asset.id); v.linkId = link; n.linkId = link;
    pp.clips[n.id] = n;
  });
  log('✓ Voice cleaned — the original stays in your media bin (undo with Ctrl+Z)');
  return asset;
}

// ── recorders ────────────────────────────────────────────────────────
const pickMime = (kind) => (kind === 'audio' ? ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'] : ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/mp4', 'video/webm']).find((m) => window.MediaRecorder?.isTypeSupported?.(m)) || '';
function recorder(stream, kind) {
  const mime = pickMime(kind); const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 8e6 } : undefined); const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise((res) => (rec.onstop = () => res(new Blob(chunks, { type: rec.mimeType || mime || (kind === 'audio' ? 'audio/webm' : 'video/webm') }))));
  rec.start(1000); return { rec, done };
}
const extFor = (type) => (type.includes('mp4') ? 'mp4' : 'webm');

/** Microphone voiceover. Returns { stop() → Promise<clipId>, cancel(), started }. */
export async function startVoiceover({ at = store.ui.time, clean = true, onLevel = () => {} } = {}) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot record audio');
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const ac = new AudioContext(); const an = ac.createAnalyser(); an.fftSize = 1024; ac.createMediaStreamSource(stream).connect(an);
  const buf = new Float32Array(an.fftSize); let raf = 0; const meter = () => { an.getFloatTimeDomainData(buf); let m = 0; for (const v of buf) m = Math.max(m, Math.abs(v)); onLevel(m); raf = requestAnimationFrame(meter); }; meter();
  const { rec, done } = recorder(stream, 'audio'); const t0 = performance.now();
  const end = () => { cancelAnimationFrame(raf); stream.getTracks().forEach((t) => t.stop()); ac.close().catch(() => {}); };
  return {
    elapsed: () => (performance.now() - t0) / 1000,
    cancel: () => { rec.stop(); end(); },
    stop: async () => {
      rec.stop(); end(); const blob = await done;
      const n = Object.values(store.project.assets).filter((x) => /^Voiceover/.test(x.name)).length + 1;
      let asset = await importFile(new File([blob], `Voiceover ${n}.${extFor(blob.type)}`, { type: blob.type }));
      if (clean && asset.duration > 1) {
        try { const src = await sourceAudio(asset, 0, asset.duration); const out = await spectralDenoise(src.channels, src.sampleRate, { strength: 45 }); const b = new AudioBuffer({ length: out[0].length, numberOfChannels: out.length, sampleRate: src.sampleRate }); out.forEach((d, i) => b.copyToChannel(d, i)); asset = await bufferToAsset(b, `Voiceover ${n}.wav`); } catch (e) { console.warn('Voice clean skipped', e); }
      }
      return placeAudio(asset, { at, track: 'VO', name: `Voiceover ${n}` });
    },
  };
}

/** Screen (+ optional mic and webcam) recording → clips on the timeline (webcam as picture-in-picture). */
export async function startScreenRecording({ mic = true, cam = false, at = store.ui.time } = {}) {
  if (!navigator.mediaDevices?.getDisplayMedia) throw new Error('Screen recording is not supported in this browser (use Chrome or Edge on a computer)');
  const screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: true });
  const tracks = [...screen.getTracks()]; let micStream = null, camStream = null;
  try { if (mic) micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); } catch (e) { console.warn('No mic', e); }
  try { if (cam) camStream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 } }); } catch (e) { console.warn('No webcam', e); }
  // mix screen audio + mic into one track
  let mixed = null, ac = null;
  const sysAudio = screen.getAudioTracks(); const micTracks = micStream?.getAudioTracks() || [];
  if (sysAudio.length || micTracks.length) {
    ac = new AudioContext(); const dest = ac.createMediaStreamDestination();
    if (sysAudio.length) ac.createMediaStreamSource(new MediaStream(sysAudio)).connect(dest);
    if (micTracks.length) ac.createMediaStreamSource(new MediaStream(micTracks)).connect(dest);
    mixed = dest.stream.getAudioTracks();
  }
  const main = recorder(new MediaStream([...screen.getVideoTracks(), ...(mixed || [])]), 'video');
  const camRec = camStream ? recorder(camStream, 'video') : null;
  const t0 = performance.now(); let stopped = false;
  const stopAll = () => { if (stopped) return; stopped = true; main.rec.state !== 'inactive' && main.rec.stop(); camRec && camRec.rec.state !== 'inactive' && camRec.rec.stop(); [...tracks, ...(micStream?.getTracks() || []), ...(camStream?.getTracks() || [])].forEach((t) => t.stop()); ac?.close().catch(() => {}); };
  const finished = (async () => {
    await new Promise((res) => { screen.getVideoTracks()[0].addEventListener('ended', res); main.rec.addEventListener('stop', res); });
    stopAll();
    const blob = await main.done; const n = Object.values(store.project.assets).filter((x) => /^Screen recording/.test(x.name)).length + 1;
    const asset = await importFile(new File([blob], `Screen recording ${n}.${extFor(blob.type)}`, { type: blob.type }));
    const camAsset = camRec ? await importFile(new File([await camRec.done], `Webcam ${n}.${extFor(blob.type)}`, { type: blob.type })) : null;
    let ids = [];
    store.commit('Add screen recording', (p) => {
      p.assets[asset.id] = asset; let v1 = p.tracks.find((t) => t.kind === 'video' && t.name === 'V1') || p.tracks.find((t) => t.kind === 'video');
      if (!v1) { v1 = newTrack('video', 'V1'); p.tracks.push(v1); }
      const c = newClip('video', { assetId: asset.id, trackId: v1.id, start: at, duration: asset.duration || 1, name: asset.name }); p.clips[c.id] = c; ids.push(c.id);
      if (camAsset) {
        p.assets[camAsset.id] = camAsset; let v2 = p.tracks.find((t) => t.kind === 'video' && t.name === 'CAM'); if (!v2) { v2 = newTrack('video', 'CAM'); p.tracks.splice(p.tracks.indexOf(v1), 0, v2); }
        const k = newClip('video', { assetId: camAsset.id, trackId: v2.id, start: at, duration: camAsset.duration || 1, name: 'Webcam' });
        const W = p.settings.width, H = p.settings.height; k.props.scaleX.v = 28; k.props.x.v = W / 2 - W * 0.16; k.props.y.v = H / 2 - H * 0.17; k.audio.muted = true; p.clips[k.id] = k;
      }
    });
    return ids[0];
  })();
  return { elapsed: () => (performance.now() - t0) / 1000, stop: () => { stopAll(); return finished; }, finished };
}

// ── AI voice (Kokoro, local) ─────────────────────────────────────────
const KOKORO = 'https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js';
export const KOKORO_MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
export const VOICES = {
  af_heart: 'Heart — US female (warm)', af_bella: 'Bella — US female (bright)', af_nicole: 'Nicole — US female (soft)', af_sarah: 'Sarah — US female',
  am_michael: 'Michael — US male', am_fenrir: 'Fenrir — US male (deep)', am_puck: 'Puck — US male (energetic)', am_adam: 'Adam — US male',
  bf_emma: 'Emma — UK female', bf_isabella: 'Isabella — UK female', bm_george: 'George — UK male', bm_fable: 'Fable — UK male',
};
let tts = null;
export async function loadVoiceModel(onStatus = () => {}) {
  if (tts) return tts;
  onStatus('Loading the AI voice engine…');
  const { KokoroTTS } = await import(/* @vite-ignore */ KOKORO);
  tts = await KokoroTTS.from_pretrained(KOKORO_MODEL, {
    dtype: 'q8', device: 'wasm',
    progress_callback: (p) => { reportDownload(p); if (p.status === 'progress' && p.total) onStatus(`Downloading AI voice (first time only): ${p.file} ${Math.round((p.loaded / p.total) * 100)}%`); },
  }).catch((e) => { tts = null; throw new Error('AI voice could not load (needs internet the first time): ' + e.message); });
  markReady('tts');
  return tts;
}
export const voiceModelLoaded = () => !!tts;
export function releaseVoiceModel() { const t = tts; tts = null; try { t?.model?.dispose?.(); } catch {} }
/** Save every voice into kokoro-js's own voice cache (same URLs it uses) so all voices work offline. */
export async function prefetchVoices(onStatus = () => {}) {
  let c; try { c = await caches.open('kokoro-voices'); } catch { return 0; }
  const ids = Object.keys(VOICES); let n = 0;
  for (const id of ids) {
    const url = `https://huggingface.co/${KOKORO_MODEL}/resolve/main/voices/${id}.bin`;
    if (!(await c.match(url))) { const r = await fetch(url); if (!r.ok) throw new Error(`Voice ${id}: HTTP ${r.status}`); const buf = await r.arrayBuffer(); await c.put(url, new Response(buf, { headers: r.headers })); reportDownload({ status: 'progress', file: 'voice:' + id, loaded: buf.byteLength, total: buf.byteLength }); }
    onStatus(`Saving voices ${++n}/${ids.length} (${Math.round((n / ids.length) * 100)}%)`);
  }
  return n;
}

/** Script → narration on the VO track (+ optional captions timed to each sentence). */
export async function speak(text, { voice = 'af_heart', speed = 1, at = store.ui.time, captions = true, onStatus = () => {} } = {}) {
  text = String(text || '').trim(); if (!text) throw new Error('Type the script to read');
  const engine = await loadVoiceModel(onStatus);
  if (engine.voices && !engine.voices[voice]) voice = 'af_heart';
  const parts = []; const sr = 24000; const gap = Math.round(sr * 0.18);
  const sentences = text.replace(/\s+/g, ' ').match(/[^.!?…]+[.!?…]*["')\]]*\s*/g) || [text];
  let i = 0;
  for (const s of sentences) {
    const line = s.trim(); if (!line) continue;
    onStatus(`Speaking ${++i}/${sentences.length}…`);
    const audio = await engine.generate(line, { voice, speed });
    parts.push({ text: line, data: audio.audio, sr: audio.sampling_rate || sr });
    await sleep(0);
  }
  const rate = parts[0]?.sr || sr; const total = parts.reduce((n, p) => n + p.data.length + gap, 0);
  const buf = new AudioBuffer({ length: Math.max(1, total), numberOfChannels: 1, sampleRate: rate }); const ch = buf.getChannelData(0);
  const cues = []; let o = 0;
  for (const p of parts) { ch.set(p.data, o); cues.push({ text: p.text, start: o / rate, end: (o + p.data.length) / rate }); o += p.data.length + gap; }
  const n = Object.values(store.project.assets).filter((x) => /^AI voice/.test(x.name)).length + 1;
  const asset = await bufferToAsset(buf, `AI voice ${n} (${voice}).wav`, { tts: { voice, text } });
  const clipId = placeAudio(asset, { at, track: 'VO', name: `AI voice ${n}` });
  const c = store.project.clips[clipId];
  if (captions && c) {
    const { addCaptionCues } = await import('./translate.js');
    addCaptionCues(cues.map((q) => ({ ...q, start: q.start + c.start, end: q.end + c.start })), { track: 'CC VO', name: 'Voiceover captions' });
  }
  return clipId;
}
