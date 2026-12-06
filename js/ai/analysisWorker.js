// Background analysis worker: one streaming pass over a (possibly multi-hour) recording.
// Demux → WebCodecs decode → feature extraction, posting resumable chunks back to the UI.
import { openDemuxer, decodeAudioStream, videoDecoderConfig, audioDataToPlanar } from '../engine/demux.js';
import { AudioFeatures, VideoFeatures, ROIFeatures, ScreenActivity, HOP, VW, VH, RW, RH, SW, SH } from './features.js';

let cancelled = false;
self.onmessage = async (e) => {
  const m = e.data;
  if (m.type === 'cancel') { cancelled = true; return; }
  if (m.type === 'analyze') { cancelled = false; try { await analyze(m.job); } catch (err) { self.postMessage({ type: 'error', message: err?.message || String(err) }); } }
  if (m.type === 'probe') { try { const dm = await openDemuxer(m.blob); self.postMessage({ type: 'probe', info: info(dm) }); } catch (err) { self.postMessage({ type: 'probe', error: err.message }); } }
};
const info = (dm) => ({ format: dm.format, duration: dm.duration, video: dm.video && { codec: dm.video.codec, width: dm.video.width, height: dm.video.height }, audio: dm.audio && { codec: dm.audio.codec, sampleRate: dm.audio.sampleRate, channels: dm.audio.channels } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function analyze(job) {
  const dm = await openDemuxer(job.blob);
  const dur = dm.duration || job.duration || 0; const t0 = job.t0 || 0;
  self.postMessage({ type: 'info', info: info(dm) });
  const screen = job.mode === 'screen';
  const videoMode = screen ? 'all' : job.videoMode || (dur > 1800 ? 'gop' : 'all');
  const sampleFps = job.sampleFps || (screen ? 5 : videoMode === 'all' ? 4 : 0);
  // ── decoders ──
  const af = new AudioFeatures(t0); let audioOk = !!(dm.audio && dm.audio.codec) && !screen; let aDec = null, aErr = null;
  let aClock = t0, aSR = 0, aHops = 0;
  const onPCM = (pl, ts, sr) => {
    if (!aSR) aSR = sr;
    const expect = aClock;
    if (ts > expect + 0.05) { const gap = Math.round((ts - expect) * sr); const z = new Float32Array(Math.min(gap, sr * 60)); af.push([z], sr); aClock += z.length / sr; }
    else if (ts < expect - 0.05) { const skip = Math.round((expect - ts) * sr); if (skip >= pl[0].length) return; pl = pl.map((c) => c.subarray(skip)); }
    af.push(pl, sr); aClock += pl[0].length / sr;
  };
  if (audioOk && dm.audio.codec !== 'pcm') {
    if (typeof AudioDecoder === 'undefined') audioOk = false;
    else {
      const cfg = { codec: dm.audio.codec, sampleRate: Math.round(dm.audio.sampleRate), numberOfChannels: dm.audio.channels }; if (dm.audio.description) cfg.description = dm.audio.description;
      const s = await AudioDecoder.isConfigSupported(cfg).catch(() => ({ supported: false }));
      if (!s.supported) audioOk = false;
      else { aDec = new AudioDecoder({ output: (ad) => { try { onPCM(audioDataToPlanar(ad), ad.timestamp / 1e6, ad.sampleRate); } finally { ad.close(); } }, error: (er) => (aErr = er) }); aDec.configure(cfg); }
    }
  }
  const vcfg = await videoDecoderConfig(dm);
  let videoOk = !!vcfg; let vDec = null, vErr = null;
  const vf = new VideoFeatures(); const rf = new ROIFeatures(job.rois || []); const sa = screen ? new ScreenActivity() : null;
  const small = new OffscreenCanvas(VW, VH), sx = small.getContext('2d', { willReadFrequently: true });
  const roiC = new OffscreenCanvas(RW, RH), rx = roiC.getContext('2d', { willReadFrequently: true });
  const scr = screen ? new OffscreenCanvas(SW, SH) : null, scx = scr?.getContext('2d', { willReadFrequently: true });
  const thumbEvery = job.thumbEvery || (dur > 1200 ? 10 : 3); let nextThumb = Math.ceil(t0 / thumbEvery) * thumbEvery; const thumbs = [];
  let nextSample = t0, wantPair = false, vClock = t0; const keyTs = new Set(); let lastKeyOut = -1;
  const onFrame = (fr) => {
    try {
      const t = fr.timestamp / 1e6; vClock = Math.max(vClock, t);
      if (t < t0 - 1e-3) return;
      let start = false, pair = false;
      if (videoMode === 'gop') {
        const us = fr.timestamp; if (keyTs.has(us)) { keyTs.delete(us); start = true; lastKeyOut = t; } else if (wantPair && t > lastKeyOut) pair = true;
      } else {
        if (t + 1e-4 >= nextSample) { start = true; nextSample = Math.max(nextSample + 1 / sampleFps, t + 0.5 / sampleFps); }
        else if (wantPair) pair = true;
      }
      if (!start && !pair) return;
      wantPair = start;
      if (screen) {
        if (start) { scx.drawImage(fr, 0, 0, SW, SH); const d = scx.getImageData(0, 0, SW, SH).data; const g = new Uint8Array(SW * SH); for (let i = 0; i < g.length; i++) g[i] = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8; sa.push(g, t); }
      } else {
        sx.drawImage(fr, 0, 0, VW, VH); vf.push(sx.getImageData(0, 0, VW, VH).data, t, { gopStart: start });
        if (start) rf.rois.forEach((r, i) => { rx.drawImage(fr, r.x * fr.displayWidth, r.y * fr.displayHeight, r.w * fr.displayWidth, r.h * fr.displayHeight, 0, 0, RW, RH); rf.push(i, rx.getImageData(0, 0, RW, RH).data, t); });
      }
      if (start && t >= nextThumb) {
        nextThumb = Math.floor(t / thumbEvery) * thumbEvery + thumbEvery;
        const tc = new OffscreenCanvas(192, Math.max(2, Math.round((192 * fr.displayHeight) / fr.displayWidth))); tc.getContext('2d').drawImage(fr, 0, 0, tc.width, tc.height);
        thumbs.push(tc.convertToBlob({ type: 'image/jpeg', quality: 0.7 }).then((blob) => ({ t, blob })));
      }
    } finally { fr.close(); }
  };
  if (videoOk) { vDec = new VideoDecoder({ output: onFrame, error: (er) => (vErr = er) }); try { vDec.configure(vcfg); } catch { videoOk = false; } }
  self.postMessage({ type: 'caps', audio: audioOk, video: videoOk, videoMode });
  if (!audioOk && !videoOk) throw new Error('Neither audio nor video in this file can be decoded by this browser');

  // ── pump packets ──
  let pend = { video: [] }; let lastFlush = performance.now(); let lastProg = 0;
  const flushChunk = async (final) => {
    const a = audioOk ? af.take() : null; if (a) aHops += a.rms.length;
    // resumable boundary: audio-hop aligned when audio exists, else trailing video clock
    const until = final ? Math.max(dur, vClock, aClock) : audioOk ? t0 + aHops * HOP : Math.max(t0, vClock - 1);
    pend.video.push(vf.take());
    const merged = mergeVideo(pend.video); const keep = emptyV(), send = emptyV();
    merged.t.forEach((tt, i) => { const tgt = final || tt < until ? send : keep; for (const k of Object.keys(send)) tgt[k].push(merged[k][i]); });
    pend.video = [keep]; // carry samples beyond the boundary to the next chunk
    const th = await Promise.all(thumbs.splice(0));
    self.postMessage({ type: 'chunk', until, audio: a, video: send, roi: rf.take(), thumbs: th });
  };
  for await (const pk of dm.read({ t0, audio: audioOk, video: videoOk, videoMode, gopFrames: 2 })) {
    if (cancelled) { self.postMessage({ type: 'cancelled' }); try { aDec?.close(); vDec?.close(); } catch {} return; }
    if (aErr) { audioOk = false; aErr = null; }
    if (vErr) throw vErr;
    if (pk.kind === 'audio') {
      if (dm.audio.codec === 'pcm') { await decodeAudioStream(dm, { onPCM, packets: (async function* () { yield pk; })() }); }
      else if (aDec) { aDec.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.round(pk.ts * 1e6), duration: pk.dur ? Math.round(pk.dur * 1e6) : undefined, data: pk.data })); }
    } else if (vDec) {
      if (videoMode === 'gop' && pk.gopStart) keyTs.add(Math.round(pk.ts * 1e6));
      try { vDec.decode(new EncodedVideoChunk({ type: pk.key ? 'key' : 'delta', timestamp: Math.round(pk.ts * 1e6), duration: pk.dur ? Math.round(pk.dur * 1e6) : undefined, data: pk.data })); } catch (er) { if (!pk.key) continue; throw er; }
      if (videoMode === 'gop' && pk.gopStart && vDec.decodeQueueSize === 0) { /* keep pipeline moving */ }
    }
    while ((vDec && vDec.decodeQueueSize > 8) || (aDec && aDec.decodeQueueSize > 48)) await sleep(1);
    const now = performance.now();
    if (now - lastProg > 250) { lastProg = now; const clock = Math.max(audioOk ? aClock : 0, videoOk ? vClock : 0, pk.ts); self.postMessage({ type: 'progress', f: dur ? Math.min(0.999, clock / dur) : 0, t: clock }); }
    if (now - lastFlush > 4000) { lastFlush = now; await flushChunk(false); }
  }
  try { await vDec?.flush(); } catch {} try { await aDec?.flush(); } catch {}
  try { vDec?.close(); aDec?.close(); } catch {}
  await flushChunk(true);
  self.postMessage({ type: 'done', maps: screen ? null : vf.maps(), screen: screen ? sa.finish() : null, audioOk, videoOk, duration: dur });
}
const emptyV = () => ({ t: [], motion: [], scene: [], bright: [], flash: [], cx: [], cy: [], colorful: [] });
function mergeVideo(list) {
  const out = emptyV();
  for (const v of list) for (const k of Object.keys(out)) out[k].push(...v[k]);
  return out;
}
