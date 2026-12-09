// Exact-frame video decoding with WebCodecs.
// <video> elements are great for forward playback, but seeking them is slow and can land a frame
// off. For paused preview, scrubbing, reverse playback, frame interpolation and export, FluxCut
// decodes the exact frame itself: demux → VideoDecoder from the keyframe before t → a small cache of
// decoded frames (as ImageBitmaps, so hardware decoders never run out of output buffers).
// A forward "stream" stays open between requests, so sequential access (export, scrubbing right,
// AI analysis) decodes each frame once. Anything unsupported falls back to the <video> element.
import { demuxerFor } from './longmedia.js';
import { videoDecoderConfig } from './demux.js';

const EPS = 1e-3, AHEAD = 0.5, REV_WINDOW = 1.0, RESTART_GAP = 2.5, MAX_FRAMES = 96;
const sources = new Map(); // assetId → Promise<FrameSource|null>
const ready = new Map();   // assetId → FrameSource (resolved)
const listeners = new Set();
let enabled = true;
try { enabled = localStorage.getItem('fluxcut.exactFrames') !== '0'; } catch {}

export const exactFramesOn = () => enabled && typeof VideoDecoder !== 'undefined';
export function setExactFrames(v) { enabled = !!v; try { localStorage.setItem('fluxcut.exactFrames', v ? '1' : '0'); } catch {} if (!v) closeFrames(); }
/** Called with the assetId whenever a frame the preview asked for has been decoded. */
export function onFrameReady(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const tick = () => new Promise((r) => { const ch = new MessageChannel(); ch.port1.onmessage = () => r(); ch.port2.postMessage(0); });
let clock = 0;

class FrameSource {
  constructor(asset, dm, cfg, base, fd) {
    this.asset = asset; this.dm = dm; this.cfg = cfg; this.base = base; this.fd = fd;
    this.cache = []; // [{ts, dur, bmp, used}] sorted by ts (source seconds, base-corrected)
    this.s = null; this.queue = Promise.resolve(); this.pending = new Set(); this.err = null;
    this.want = null;
  }
  hit(t) {
    const c = this.cache; let lo = 0, hi = c.length - 1, best = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (c[m].ts <= t + EPS) { best = m; lo = m + 1; } else hi = m - 1; }
    if (best < 0) { const f = c[0]; return f && f.first && t < f.ts + EPS ? ((f.used = ++clock), f) : null; } // before the first frame → first frame
    const e = c[best]; if (t < e.ts + (e.dur || this.fd) + EPS || e.last) { e.used = ++clock; return e; }
    return null;
  }
  insert(e) {
    const c = this.cache; let i = c.length; while (i > 0 && c[i - 1].ts > e.ts) i--;
    if (c[i - 1]?.ts === e.ts) { e.bmp.close?.(); return; }
    c.splice(i, 0, e); trim();
  }
  /** Drawable for source time t (decodes if needed). dir < 0 caches a window behind t (reverse). */
  get(t, dir = 1) {
    const h = this.hit(t); if (h) return Promise.resolve(h.bmp);
    const run = this.queue.then(() => this.decode(t, dir)).catch((e) => { console.warn('Frame decode failed', e); this.err = e; return null; });
    this.queue = run; return run;
  }
  open(from) {
    this.closeStream();
    const s = { dec: null, it: this.dm.read({ t0: Math.max(0, from + this.base), audio: false, video: true })[Symbol.asyncIterator](), pos: from, t0: from, done: false, keep: [from - 0.1, from + AHEAD], first: true };
    s.dec = new VideoDecoder({
      output: (fr) => {
        const ts = fr.timestamp / 1e6 - this.base, dur = (fr.duration || 0) / 1e6;
        const [lo, hi] = s.keep;
        if (ts < lo - this.fd || ts > hi + this.fd) { fr.close(); return; }
        const first = s.first && from <= 0.05; s.first = false;
        const p = createImageBitmap(fr).then((bmp) => { this.insert({ ts, dur, bmp, used: ++clock, first }); }).catch(() => {}).finally(() => { fr.close(); this.pending.delete(p); });
        this.pending.add(p);
      },
      error: (e) => { this.err = e; },
    });
    s.dec.configure(this.cfg);
    this.s = s;
  }
  closeStream() { if (this.s) { try { if (this.s.dec.state !== 'closed') this.s.dec.close(); } catch {} this.s.it.return?.(); this.s = null; } }
  async settle() { while (this.pending.size) await Promise.all([...this.pending]); }
  async decode(t, dir) {
    let h = this.hit(t); if (h) return h.bmp;
    const s0 = this.s;
    const reverse = dir < 0;
    if (reverse || !s0 || s0.done || this.err || t < s0.t0 - EPS || t > s0.pos + RESTART_GAP) { this.err = null; this.open(reverse ? Math.max(0, t - REV_WINDOW) : t); }
    const s = this.s;
    s.keep = reverse ? [t - REV_WINDOW, t + this.fd] : [t - 0.05, t + AHEAD];
    let guard = 0;
    while (!(h = this.hit(t))) {
      if (this.err) throw this.err;
      if (s.done) break;
      const { value: pk, done } = await s.it.next();
      if (done) { s.done = true; await s.dec.flush().catch(() => {}); await this.settle(); const last = this.cache.at(-1); if (last && last.ts <= t) last.last = true; break; }
      s.dec.decode(new EncodedVideoChunk({ type: pk.key ? 'key' : 'delta', timestamp: Math.round(pk.ts * 1e6), duration: pk.dur ? Math.round(pk.dur * 1e6) : undefined, data: pk.data }));
      s.pos = Math.max(s.pos, pk.ts - this.base);
      if (s.dec.decodeQueueSize > 3) await new Promise((r) => { s.dec.addEventListener('dequeue', r, { once: true }); setTimeout(r, 50); });
      await tick(); if (this.pending.size > 2) await this.settle();
      // decoders hold back a few frames (B-frames); once we're well past t, flush them out
      // (a flushed decoder needs a keyframe next, so the stream is finished after this)
      if (s.pos > t + 0.4 && !this.hit(t)) { await s.dec.flush().catch(() => {}); await this.settle(); s.done = true; break; }
      if (++guard > 4000) break;
    }
    await this.settle();
    return (h || this.hit(t))?.bmp || null;
  }
  close() { this.closeStream(); for (const e of this.cache) e.bmp.close?.(); this.cache = []; }
}

function trim() {
  let n = 0; for (const s of ready.values()) n += s.cache.length;
  if (n <= MAX_FRAMES) return;
  const all = []; for (const s of ready.values()) for (const e of s.cache) all.push([e.used, s, e]);
  all.sort((a, b) => a[0] - b[0]);
  for (let i = 0; i < n - MAX_FRAMES; i++) { const [, s, e] = all[i]; const k = s.cache.indexOf(e); if (k >= 0) { s.cache.splice(k, 1); e.bmp.close?.(); } }
}

async function create(asset) {
  if (!exactFramesOn() || asset.kind !== 'video') return null;
  try {
    const dm = await demuxerFor(asset); if (!dm.video) return null;
    const cfg = await videoDecoderConfig(dm); if (!cfg) return null;
    let base = Infinity, n = 0;
    for await (const pk of dm.read({ t0: 0, t1: 0.6, audio: false, video: true })) { base = Math.min(base, pk.ts); if (++n > 24) break; }
    if (!isFinite(base) || base > 1) base = 0;
    const fd = dm.video.frames && dm.duration ? dm.duration / dm.video.frames : 1 / (asset.fps || 30);
    const src = new FrameSource(asset, dm, cfg, base, fd); ready.set(asset.id, src); return src;
  } catch (e) { console.warn('Exact frames unavailable for', asset.name, e); return null; }
}
function source(asset) { if (!sources.has(asset.id)) sources.set(asset.id, create(asset)); return sources.get(asset.id); }

/** Exact frame of `asset` at source time t, decoded if needed. Resolves to a drawable or null (unsupported). */
export async function frameAt(asset, t, { dir = 1 } = {}) {
  const s = await source(asset); if (!s) return null;
  return s.get(Math.max(0, t), dir);
}
/** Frame for the preview if it is already decoded; otherwise starts decoding it and returns null.
 *  onFrameReady listeners fire when it arrives. */
export function peekFrame(asset, t, { dir = 1 } = {}) {
  if (!exactFramesOn()) return null;
  const s = ready.get(asset.id);
  if (!s) { source(asset); return null; }
  t = Math.max(0, t);
  const h = s.hit(t); if (h) return h.bmp;
  if (s.want !== null && Math.abs(s.want - t) < EPS) return null; // already asked
  s.want = t;
  s.queue.then(() => {
    if (s.want === null || Math.abs(s.want - t) > EPS) return; // superseded by a newer request
    return s.get(t, dir).then((bmp) => { if (s.want !== null && Math.abs(s.want - t) < EPS) s.want = null; if (bmp) for (const f of listeners) f(asset.id); });
  });
  return null;
}
/** Can this asset be decoded frame-exactly? (null = not known yet) */
export function frameSupport(assetId) { if (ready.has(assetId)) return true; return sources.has(assetId) ? false : null; }
/** Frame duration of an asset in seconds (from the container), if known. */
export const frameDuration = (assetId) => ready.get(assetId)?.fd || null;
/** Free decoded frames (all assets, or one). */
export function closeFrames(assetId) {
  for (const [id, s] of ready) if (!assetId || id === assetId) { s.close(); ready.delete(id); sources.delete(id); }
  if (!assetId) sources.clear();
}
