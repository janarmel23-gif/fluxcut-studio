// ✨ Studio Sound (v2.1): one click to make a voice recording sound like it was made in a studio.
//   1. AI noise removal on this device (engine: built-in spectral; the original stays in the media bin)
//   2. a broadcast voice chain on the clean sound: rumble filter, de-esser, warmth, presence, compressor
//   3. loudness levelling: the clip's speech is measured (ITU-R BS.1770, gated) and its gain set to the target
// Every step is an ordinary, undoable edit: the clean audio is a normal clip, the chain is Inspector › Voice
// cleanup, and the levelling is the clip's volume.
import { clamp } from '../core/util.js';
import { store } from '../core/store.js';
import { VOICE_PRESETS, LoudnessMeter } from '../engine/loudness.js';
import { denoiseClip, sourceAudio } from './voice.js';

export const STUDIO_PRESETS = {
  natural: { label: 'Natural', voice: 'natural', noise: 55 },
  podcast: { label: 'Podcast', voice: 'podcast', noise: 70 },
  voiceover: { label: 'Voice-over', voice: 'tutorial', noise: 75 },
};

/**
 * Gain (dB) that brings a measured loudness to the target, kept within a safe range. peakDb (optional): the loudest sample;
 * the gain never pushes it more than 6 dB over −1 dBFS (the voice chain's leveler takes about that much off the peaks).
 */
export function levelGain(measured, target = -16, peakDb = -Infinity) {
  if (!isFinite(measured)) return 0;
  let g = clamp(target - measured, -12, 18);
  if (isFinite(peakDb)) g = Math.min(g, -1 - peakDb + 6);
  return Math.round(g * 10) / 10;
}

/** Loudness of an asset's sound between a and b seconds: { integrated (LUFS), peakDb, … }. */
export async function assetLoudness(asset, a, b) {
  const src = await sourceAudio(asset, a, b);
  const m = new LoudnessMeter(src.sampleRate, src.channels.length);
  const step = src.sampleRate * 5; // in 5-second pieces so long clips don't block the page in one go
  for (let i = 0; i < src.channels[0].length; i += step) { m.push(src.channels.map((ch) => ch.subarray(i, i + step))); await new Promise((r) => setTimeout(r, 0)); }
  return m.result();
}

/**
 * Studio Sound on a clip with a voice. Returns { clipId, lufs, gain } of the clean voice clip.
 * @param {string} clipId @param {{preset?: keyof typeof STUDIO_PRESETS, strength?: number, target?: number, log?: Function, onProgress?: Function}} [o]
 */
export async function studioSound(clipId, { preset = 'podcast', strength, target = -16, log = () => {}, onProgress = () => {} } = {}) {
  const P = STUDIO_PRESETS[preset] || STUDIO_PRESETS.podcast;
  const c0 = store.project.clips[clipId]; if (!c0) throw new Error('Select a clip with a voice');
  // 1. noise removal → a clean audio asset (videos get a linked clean-audio clip, audio clips switch to it)
  const asset = await denoiseClip(clipId, { strength: strength ?? P.noise, engine: 'spectral', log, onProgress: (f) => onProgress(f * 0.8) });
  const clean = Object.values(store.project.clips).find((c) => c.assetId === asset.id);
  if (!clean) throw new Error('The clean voice clip was not found');
  // 2. measure the clean speech over the part the clip uses
  log('Measuring the voice level…'); onProgress(0.85);
  const span = clean.duration * Math.abs(clean.props.speed.v || 1);
  const meas = await assetLoudness(asset, Math.max(0, clean.in), Math.min(asset.duration || clean.in + span, clean.in + span));
  // the compressor in the voice chain adds about 2 dB of loudness on speech: allow for it
  const lufs = meas.integrated;
  const comp = VOICE_PRESETS[P.voice]?.v?.comp || 0, gain = levelGain(lufs + comp / 30, target, meas.peakDb);
  // 3. voice chain + level, one undo step
  store.commit('✨ Studio Sound', (p) => {
    const c = p.clips[clean.id]; if (!c) return;
    c.audio.voice = structuredClone(VOICE_PRESETS[P.voice].v); c.audio.denoise = 0;
    if (!c.props.volume.k.length) c.props.volume.v = gain;
    c.audio.studio = { preset, target, lufs: isFinite(lufs) ? Math.round(lufs * 10) / 10 : null, gain };
  });
  onProgress(1);
  log(`✓ Studio Sound: noise removed, ${P.label.toLowerCase()} voice, level ${gain >= 0 ? '+' : ''}${gain} dB${isFinite(lufs) ? ` (was ${lufs.toFixed(1)} LUFS, now about ${target})` : ''}`);
  return { clipId: clean.id, lufs, gain };
}
