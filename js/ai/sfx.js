// Procedural sound effects (no samples needed): whoosh, impact, hit, riser, ding, click, pop.
// Rendered with OfflineAudioContext → WAV → regular, editable audio assets.
import { store } from '../core/store.js';
import { importFile } from '../engine/media.js';

export const SFX = { whoosh: 'Whoosh', impact: 'Impact', hit: 'Hit', riser: 'Riser', ding: 'Ding', click: 'Mouse click', pop: 'Pop' };

function noiseBuf(ctx, dur) { const b = ctx.createBuffer(1, Math.ceil(dur * ctx.sampleRate), ctx.sampleRate); const d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return b; }

async function render(kind) {
  const sr = 48000; const dur = { whoosh: 0.7, impact: 1.6, hit: 0.35, riser: 2.2, ding: 1.0, click: 0.08, pop: 0.18 }[kind] || 1;
  const ctx = new OfflineAudioContext(2, Math.ceil(dur * sr), sr); const out = ctx.createGain(); out.connect(ctx.destination);
  const env = (g, pts) => { g.gain.setValueAtTime(pts[0][1], 0); for (const [t, v] of pts.slice(1)) g.gain.linearRampToValueAtTime(v, t); };
  if (kind === 'whoosh' || kind === 'riser') {
    const n = ctx.createBufferSource(); n.buffer = noiseBuf(ctx, dur); const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.2;
    bp.frequency.setValueAtTime(kind === 'riser' ? 200 : 350, 0); bp.frequency.exponentialRampToValueAtTime(kind === 'riser' ? 6000 : 2800, dur * (kind === 'riser' ? 0.95 : 0.45)); if (kind === 'whoosh') bp.frequency.exponentialRampToValueAtTime(500, dur);
    const g = ctx.createGain(); env(g, kind === 'riser' ? [[0, 0], [dur * 0.9, 0.7], [dur, 0]] : [[0, 0], [dur * 0.4, 0.9], [dur, 0]]);
    n.connect(bp).connect(g).connect(out); n.start();
    if (kind === 'riser') { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(110, 0); o.frequency.exponentialRampToValueAtTime(880, dur); const og = ctx.createGain(); env(og, [[0, 0], [dur * 0.9, 0.12], [dur, 0]]); o.connect(og).connect(out); o.start(); }
  } else if (kind === 'impact' || kind === 'hit') {
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(kind === 'impact' ? 95 : 180, 0); o.frequency.exponentialRampToValueAtTime(kind === 'impact' ? 32 : 60, dur * 0.8);
    const og = ctx.createGain(); env(og, [[0, 1], [dur, 0]]); og.gain.setTargetAtTime(0, 0.02, dur / 4); o.connect(og).connect(out); o.start();
    const n = ctx.createBufferSource(); n.buffer = noiseBuf(ctx, dur); const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(kind === 'impact' ? 4000 : 6000, 0); lp.frequency.exponentialRampToValueAtTime(200, dur * 0.6);
    const ng = ctx.createGain(); ng.gain.setValueAtTime(kind === 'impact' ? 0.8 : 0.6, 0); ng.gain.setTargetAtTime(0, 0.005, kind === 'impact' ? 0.12 : 0.04); n.connect(lp).connect(ng).connect(out); n.start();
    if (kind === 'impact') { const comp = ctx.createDynamicsCompressor(); out.disconnect(); out.connect(comp).connect(ctx.destination); }
  } else if (kind === 'ding') {
    for (const [f, a] of [[1320, 0.5], [2640, 0.18], [3960, 0.08]]) { const o = ctx.createOscillator(); o.frequency.value = f; const g = ctx.createGain(); g.gain.setValueAtTime(a, 0); g.gain.setTargetAtTime(0, 0.005, 0.25); o.connect(g).connect(out); o.start(); }
  } else if (kind === 'click') {
    const n = ctx.createBufferSource(); n.buffer = noiseBuf(ctx, dur); const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2500; const g = ctx.createGain(); g.gain.setValueAtTime(0.9, 0); g.gain.setTargetAtTime(0, 0.001, 0.006); n.connect(hp).connect(g).connect(out); n.start();
    const o = ctx.createOscillator(); o.frequency.value = 1800; const og = ctx.createGain(); og.gain.setValueAtTime(0.3, 0); og.gain.setTargetAtTime(0, 0.001, 0.004); o.connect(og).connect(out); o.start();
  } else if (kind === 'pop') {
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(900, 0); o.frequency.exponentialRampToValueAtTime(260, 0.08); const g = ctx.createGain(); g.gain.setValueAtTime(0.7, 0); g.gain.setTargetAtTime(0, 0.01, 0.035); o.connect(g).connect(out); o.start();
  }
  return ctx.startRendering();
}

export function wavFromBuffer(buf) {
  const ch = buf.numberOfChannels, n = buf.length, sr = buf.sampleRate; const data = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const ws = (o, s) => { for (let i = 0; i < s.length; i++) data.setUint8(o + i, s.charCodeAt(i)); };
  ws(0, 'RIFF'); data.setUint32(4, 36 + n * ch * 2, true); ws(8, 'WAVE'); ws(12, 'fmt '); data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, ch, true);
  data.setUint32(24, sr, true); data.setUint32(28, sr * ch * 2, true); data.setUint16(32, ch * 2, true); data.setUint16(34, 16, true); ws(36, 'data'); data.setUint32(40, n * ch * 2, true);
  const chs = [...Array(ch)].map((_, i) => buf.getChannelData(i)); let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { data.setInt16(o, Math.max(-1, Math.min(1, chs[c][i])) * 32767, true); o += 2; }
  return new Blob([data.buffer], { type: 'audio/wav' });
}

/** Get (or create) an SFX asset in `project` → asset. Adds it to the project's assets. */
export async function sfxAsset(kind, project = store.project) {
  const name = `SFX – ${SFX[kind]}.wav`;
  const existing = Object.values(project.assets).find((a) => a.name === name && a.sfx === kind);
  if (existing) return existing;
  const buf = await render(kind);
  const asset = await importFile(new File([wavFromBuffer(buf)], name, { type: 'audio/wav' }), { meta: { sfx: kind } });
  project.assets[asset.id] = asset;
  return asset;
}
