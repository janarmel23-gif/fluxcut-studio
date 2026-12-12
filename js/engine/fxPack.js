// Effects pack: the common effects of the big editors that FluxCut was still missing.
//  Light: Lens Flare, Glow / Bloom, Film Halation, Chromatic Aberration
//  Lens & blur: Lens Distortion (add / correct), Radial Zoom Blur, Tilt-Shift, Heat Haze
//  Time: Echo / Time Trails, Posterize Time (choppy frame rate), Video Denoise, Flicker Removal
//  Layer: Drop Shadow, Stroke / Outline (for cutouts, stickers and text), Motion Tile, Skin Smoothing
//  Generators (shape kinds): Audio Visualizer, Countdown / Timer, Progress Bar
// Each effect works on the clip's own canvas c (W×H, already scaled by pxScale). Time effects keep a small
// per-effect history and start over when the playhead jumps, so scrubbing never shows stale frames.
import { scratch, clamp, hash } from '../core/util.js';
import { gpuPass, gpuAvailable } from './gl.js';

export const PACK_FX = new Set(['lensFlareFx', 'glowFx', 'halationFx', 'chromaticFx', 'lensDistortFx', 'radialBlurFx', 'tiltShiftFx', 'heatHazeFx', 'echoFx', 'posterizeTimeFx', 'denoiseFx', 'deflickerFx', 'dropShadowFx', 'strokeFx', 'motionTileFx', 'skinSmoothFx']);

const ctxOf = (c) => c._ctx || c.getContext('2d');
function fresh(name, w, h) { const o = scratch(name, w, h); const x = o._ctx; x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.filter = 'none'; x.clearRect(0, 0, w, h); return o; }
function copyBack(c, o) { const x = ctxOf(c); x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'copy'; x.globalAlpha = 1; x.filter = 'none'; x.drawImage(o, 0, 0); x.restore(); }
function over(c, o, op = 'source-over', alpha = 1) { const x = ctxOf(c); x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = op; x.globalAlpha = clamp(alpha, 0, 1); x.drawImage(o, 0, 0, c.width, c.height); x.restore(); }
const hexRGB = (hex = '#ffffff') => { const s = hex.replace('#', ''); const v = s.length === 3 ? s.split('').map((q) => q + q).join('') : s.padEnd(6, '0'); return [parseInt(v.slice(0, 2), 16) || 0, parseInt(v.slice(2, 4), 16) || 0, parseInt(v.slice(4, 6), 16) || 0]; };

// ── pure helpers (tested) ────────────────────────────────────────────
/** Lens distortion: where to sample (normalised, centre 0,0, radius 1 = half diagonal) for output point (x, y). k > 0 barrel, < 0 pincushion. */
export function distortSample(x, y, k) { const r2 = x * x + y * y, f = 1 + k * r2; return [x * f, y * f]; }
/** Posterize time: the timeline time whose frame is shown at t for a target rate. */
export const heldTime = (t, fps) => Math.floor(t * fps + 1e-6) / fps;
/** Skin likelihood 0..1 from RGB (YCbCr box with soft edges). */
export function skinScore(r, g, b) {
  const y = 0.299 * r + 0.587 * g + 0.114 * b, cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b, cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  if (y < 40 || y > 250) return 0;
  const d = (v, lo, hi, s) => clamp(Math.min(v - lo, hi - v) / s + 0.5, 0, 1);
  return d(cb, 77, 127, 8) * d(cr, 133, 173, 8);
}
/** Flicker removal gain: running average luma vs this frame's. */
export function deflickerGain(avg, cur, strength = 1) { if (!(cur > 1) || !(avg > 1)) return 1; return clamp(1 + (avg / cur - 1) * strength, 0.6, 1.6); }
/** Audio visualizer bands: magnitude spectrum of `samples` grouped into n log-spaced bars, 0..1. */
export function spectrumBars(samples, n, sampleRate = 48000) {
  const N = samples.length, half = N >> 1, mag = new Float32Array(half);
  // radix-2 FFT (N is a power of two), Hann window
  const re = new Float32Array(N), im = new Float32Array(N);
  for (let i = 0; i < N; i++) re[i] = samples[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)));
  for (let i = 1, j = 0; i < N; i++) { let bit = N >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; } }
  for (let len = 2; len <= N; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < N; i += len) { let cr = 1, ci = 0; for (let k = 0; k < len / 2; k++) { const a = i + k, b = a + len / 2, tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr; re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti; const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr; } }
  }
  for (let i = 0; i < half; i++) mag[i] = Math.hypot(re[i], im[i]) / (N / 4);
  const bars = new Float32Array(n), f0 = 40, f1 = Math.min(16000, sampleRate / 2), hz = sampleRate / N;
  for (let b = 0; b < n; b++) {
    const lo = f0 * Math.pow(f1 / f0, b / n), hi = f0 * Math.pow(f1 / f0, (b + 1) / n);
    let m = 0; for (let k = Math.max(1, Math.floor(lo / hz)); k <= Math.min(half - 1, Math.ceil(hi / hz)); k++) m = Math.max(m, mag[k]);
    bars[b] = clamp((20 * Math.log10(m + 1e-6) + 60) / 60, 0, 1); // -60..0 dB → 0..1
  }
  return bars;
}
/** Countdown text for remaining seconds. */
export function countdownText(sec, style = 'mmss') {
  const s = Math.max(0, sec);
  if (style === 'seconds') return String(Math.ceil(s - 1e-6));
  if (style === 'tenths') return s.toFixed(1);
  const t = Math.ceil(s - 1e-6), m = Math.floor(t / 60);
  return style === 'hhmmss' ? `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}` : `${m}:${String(t % 60).padStart(2, '0')}`;
}

// ── per-effect history for time effects ──────────────────────────────
const hist = new Map(); // fx.id → { t, ... }
function history(fx, time, W, H) {
  let s = hist.get(fx.id);
  if (!s || s.W !== W || s.H !== H || time < s.t - 1e-4 || time - s.t > 0.25) { s = { W, H, t: time, frames: [], avg: null, held: null, heldKey: null, prev: null }; hist.set(fx.id, s); if (hist.size > 64) hist.delete(hist.keys().next().value); }
  s.dt = time - s.t; s.t = time; return s;
}
const keepCanvas = (src, W, H) => { const k = document.createElement('canvas'); k.width = W; k.height = H; k.getContext('2d').drawImage(src, 0, 0); return k; };

let noiseTex = null;
function noise() { // 128×128 smooth value noise, two channels
  if (noiseTex) return noiseTex;
  const N = 128, base = new Float32Array(16 * 16 * 2); for (let i = 0; i < base.length; i++) base[i] = hash(i * 1.7 + 0.3) * 2 - 1;
  noiseTex = new Float32Array(N * N * 2);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = (x / N) * 16, v = (y / N) * 16, x0 = Math.floor(u), y0 = Math.floor(v), fx = u - x0, fy = v - y0, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    for (let ch = 0; ch < 2; ch++) {
      const g = (i, j) => base[(((j & 15) * 16) + (i & 15)) * 2 + ch];
      const a = g(x0, y0) + (g(x0 + 1, y0) - g(x0, y0)) * sx, b = g(x0, y0 + 1) + (g(x0 + 1, y0 + 1) - g(x0, y0 + 1)) * sx;
      noiseTex[(y * N + x) * 2 + ch] = a + (b - a) * sy;
    }
  }
  return noiseTex;
}
/** Bright parts only (above threshold 0..1), small copy, blurred. */
function brightPass(c, thr, radius, tint = null, scale = 0.25) {
  const w = Math.max(8, Math.round(c.width * scale)), h = Math.max(8, Math.round(c.height * scale));
  const s = fresh('pkBright', w, h); s._ctx.drawImage(c, 0, 0, w, h);
  const id = s._ctx.getImageData(0, 0, w, h), d = id.data, t = thr * 255, k = 255 / Math.max(1, 255 - t);
  for (let i = 0; i < d.length; i += 4) {
    const L = Math.max(d[i], d[i + 1], d[i + 2]), f = L > t ? ((L - t) * k) / Math.max(1, L) : 0;
    if (tint) { const m = (f * L) / 255; d[i] = tint[0] * m; d[i + 1] = tint[1] * m; d[i + 2] = tint[2] * m; } else { d[i] *= f; d[i + 1] *= f; d[i + 2] *= f; }
  }
  s._ctx.putImageData(id, 0, 0);
  const b = fresh('pkBrightB', w, h); b._ctx.filter = `blur(${Math.max(0.5, radius * scale)}px)`; b._ctx.drawImage(s, 0, 0); b._ctx.filter = 'none';
  return b;
}

/** Run one pack effect. p = evaluated params (animatable), time = timeline seconds. */
export function applyPack(c, fx, p, time, pxScale = 1) {
  const W = c.width, H = c.height, t = fx.type, D = fx.data || {};
  if (W < 2 || H < 2) return;
  const ctx = ctxOf(c);
  switch (t) {
    case 'lensFlareFx': {
      const I = (p.intensity ?? 80) / 100; if (I <= 0) return;
      const lx = ((p.x ?? 25) / 100) * W, ly = ((p.y ?? 25) / 100) * H, cx = W / 2, cy = H / 2, u = Math.hypot(W, H), [r, g, b] = hexRGB(D.color || '#ffd9a0');
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'lighter';
      const glow = (x, y, rad, a, col = [r, g, b]) => { const gr = ctx.createRadialGradient(x, y, 0, x, y, rad); gr.addColorStop(0, `rgba(${col},${a})`); gr.addColorStop(1, `rgba(${col},0)`); ctx.fillStyle = gr; ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2); };
      glow(lx, ly, u * 0.32, 0.55 * I); glow(lx, ly, u * 0.05, 1 * I, [255, 255, 255]);
      ctx.globalAlpha = 0.5 * I; ctx.strokeStyle = `rgba(${r},${g},${b},0.6)`; ctx.lineWidth = Math.max(1, u * 0.002); // anamorphic streak
      const st = ctx.createLinearGradient(lx - u * 0.4, ly, lx + u * 0.4, ly); st.addColorStop(0, 'rgba(120,170,255,0)'); st.addColorStop(0.5, 'rgba(170,210,255,0.9)'); st.addColorStop(1, 'rgba(120,170,255,0)'); ctx.fillStyle = st; ctx.fillRect(lx - u * 0.4, ly - u * 0.003, u * 0.8, u * 0.006);
      ctx.globalAlpha = 1;
      const ghosts = [[0.4, 0.03, [180, 255, 200]], [0.7, 0.05, [255, 180, 120]], [1.25, 0.08, [140, 180, 255]], [1.6, 0.025, [255, 255, 200]], [1.9, 0.11, [255, 140, 200]]];
      for (const [k, rad, col] of ghosts) glow(lx + (cx - lx) * k, ly + (cy - ly) * k, u * rad, 0.22 * I, col);
      ctx.restore(); return;
    }
    case 'glowFx': case 'halationFx': {
      const halo = t === 'halationFx', I = (p.intensity ?? (halo ? 60 : 70)) / 100; if (I <= 0) return;
      const b = brightPass(c, (p.threshold ?? (halo ? 75 : 65)) / 100, (p.radius ?? (halo ? 18 : 30)) * pxScale, halo ? [255, 70, 30] : D.color ? hexRGB(D.color) : null);
      over(c, b, 'screen', I); if (I > 1) over(c, b, 'screen', I - 1); return;
    }
    case 'chromaticFx': {
      const a = (p.amount ?? 6) * pxScale; if (Math.abs(a) < 0.3) return;
      const radial = (D.mode || 'radial') === 'radial', o = fresh('pkCA', W, H), x = o._ctx;
      const chan = (col, sc, dx) => { const l = fresh('pkCAc', W, H), lx = l._ctx; if (radial) { lx.translate(W / 2, H / 2); lx.scale(sc, sc); lx.translate(-W / 2, -H / 2); } lx.drawImage(c, dx, 0); lx.setTransform(1, 0, 0, 1, 0, 0); lx.globalCompositeOperation = 'multiply'; lx.fillStyle = col; lx.fillRect(0, 0, W, H); lx.globalCompositeOperation = 'destination-in'; lx.drawImage(c, dx, 0); x.globalCompositeOperation = 'lighter'; x.drawImage(l, 0, 0); };
      const s = a / Math.max(W, H) * 2;
      chan('#ff0000', 1 + s, radial ? 0 : -a); chan('#00ff00', 1, 0); chan('#0000ff', 1 - s, radial ? 0 : a);
      copyBack(c, o); return;
    }
    case 'lensDistortFx': {
      const k = (p.amount ?? 30) / 100 * 0.6; if (Math.abs(k) < 1e-3) return;
      const src = ctx.getImageData(0, 0, W, H), out = ctx.createImageData(W, H), s = src.data, d = out.data, hd = Math.hypot(W, H) / 2;
      const zoom = k > 0 ? 1 / (1 + k * 0.5) : 1; // barrel pulls the edges in: zoom a little so no empty corners
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const nx = ((x - W / 2) / hd) * zoom, ny = ((y - H / 2) / hd) * zoom, [sx, sy] = distortSample(nx, ny, k);
        const px = Math.round(sx * hd + W / 2), py = Math.round(sy * hd + H / 2); if (px < 0 || py < 0 || px >= W || py >= H) continue;
        const i = (y * W + x) * 4, j = (py * W + px) * 4; d[i] = s[j]; d[i + 1] = s[j + 1]; d[i + 2] = s[j + 2]; d[i + 3] = s[j + 3];
      }
      ctx.putImageData(out, 0, 0); return;
    }
    case 'radialBlurFx': {
      const amt = (p.amount ?? 30) / 100; if (amt <= 0) return;
      const cx = ((p.x ?? 50) / 100) * W, cy = ((p.y ?? 50) / 100) * H, n = 10, o = fresh('pkRB', W, H), x = o._ctx;
      for (let i = 0; i < n; i++) { const s = 1 + (amt * 0.25 * i) / (n - 1); x.setTransform(s, 0, 0, s, cx * (1 - s), cy * (1 - s)); x.globalAlpha = 1 / (i + 1); x.drawImage(c, 0, 0); }
      copyBack(c, o); return;
    }
    case 'tiltShiftFx': {
      const blur = (p.blur ?? 12) * pxScale; if (blur <= 0.3) return;
      const fy = ((p.focus ?? 55) / 100) * H, band = ((p.width ?? 22) / 100) * H, soft = Math.max(1, ((p.soft ?? 18) / 100) * H);
      const b = fresh('pkTS', W, H), bx = b._ctx; bx.filter = `blur(${blur}px) saturate(${1 + (p.saturation ?? 25) / 100})`; bx.drawImage(c, 0, 0); bx.filter = 'none';
      bx.globalCompositeOperation = 'destination-out'; const g = bx.createLinearGradient(0, fy - band / 2 - soft, 0, fy + band / 2 + soft);
      const tot = band + soft * 2, a0 = soft / tot, a1 = (soft + band) / tot; g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(a0, 'rgba(0,0,0,1)'); g.addColorStop(a1, 'rgba(0,0,0,1)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      bx.fillStyle = g; bx.fillRect(0, fy - band / 2 - soft, W, tot);
      const keep = fresh('pkTS2', W, H); keep._ctx.filter = `saturate(${1 + (p.saturation ?? 25) / 100})`; keep._ctx.drawImage(c, 0, 0); keep._ctx.filter = 'none'; keep._ctx.drawImage(b, 0, 0);
      copyBack(c, keep); return;
    }
    case 'heatHazeFx': {
      const amp = (p.amount ?? 6) * pxScale; if (amp < 0.2) return;
      const sc = (p.scale ?? 40) / 100, sp = p.speed ?? 1, N = noise(), src = ctx.getImageData(0, 0, W, H), out = ctx.createImageData(W, H), s = src.data, d = out.data;
      const per = Math.max(8, (Math.min(W, H) * sc) / 2) , ox = time * 18 * sp, oy = time * 31 * sp;
      for (let y = 0; y < H; y++) { const v = ((y + oy) / per) * 16; for (let x = 0; x < W; x++) {
        const u = ((x + ox * 0.3) / per) * 16, ix = ((u * 8) | 0) & 127, iy = ((v * 8) | 0) & 127, k = (iy * 128 + ix) * 2;
        const px = clamp(Math.round(x + N[k] * amp), 0, W - 1), py = clamp(Math.round(y + N[k + 1] * amp), 0, H - 1), i = (y * W + x) * 4, j = (py * W + px) * 4;
        d[i] = s[j]; d[i + 1] = s[j + 1]; d[i + 2] = s[j + 2]; d[i + 3] = s[j + 3];
      } }
      ctx.putImageData(out, 0, 0); return;
    }
    case 'echoFx': {
      const n = clamp(Math.round(p.echoes ?? 4), 1, 12), decay = clamp((p.decay ?? 60) / 100, 0.05, 0.98), every = Math.max(1 / 60, (p.delay ?? 3) / 30);
      const s = history(fx, time, W, H);
      if (!s.frames.length || time - s.frames[s.frames.length - 1].t >= every - 1e-4) { s.frames.push({ t: time, c: keepCanvas(c, W, H) }); if (s.frames.length > n + 1) s.frames.shift(); }
      const o = fresh('pkEcho', W, H), x = o._ctx, op = D.mode === 'add' ? 'lighter' : 'source-over';
      const past = s.frames.slice(0, -1);
      for (let i = 0; i < past.length; i++) { x.globalAlpha = Math.pow(decay, past.length - i); x.globalCompositeOperation = op; x.drawImage(past[i].c, 0, 0); }
      x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.drawImage(c, 0, 0);
      copyBack(c, o); return;
    }
    case 'posterizeTimeFx': {
      const fps = clamp(p.fps ?? 8, 1, 60), s = history(fx, time, W, H), key = Math.floor(time * fps + 1e-6);
      if (s.heldKey !== key || !s.held) { s.held = keepCanvas(c, W, H); s.heldKey = key; } else copyBack(c, s.held);
      return;
    }
    case 'denoiseFx': {
      const amt = clamp((p.amount ?? 50) / 100, 0, 1), sp = clamp((p.spatial ?? 0) / 100, 0, 1); if (amt <= 0 && sp <= 0) return;
      if (sp > 0 && gpuAvailable()) { // on the graphics card (v2.4): about 50× faster than the pixel loop below
        gpuPass('surfaceDenoise', c, { amount: sp, radius: (1.2 + 3.5 * sp) * pxScale, thr: (8 + 42 * sp) / 255 }, null, time);
        if (amt <= 0) return; // photos: nothing to compare with the previous frame
      }
      const s = history(fx, time, W, H), id = ctx.getImageData(0, 0, W, H), d = id.data;
      if (sp > 0 && !gpuAvailable()) { // in-frame (works on photos too): edge-aware surface blur. Small differences from the blurred copy are grain, big ones are edges
        const b = fresh('pkDNb', W, H); b._ctx.filter = `blur(${((1.2 + 3.5 * sp) * pxScale).toFixed(2)}px)`; b._ctx.drawImage(c, 0, 0); b._ctx.filter = 'none';
        const B = b._ctx.getImageData(0, 0, W, H).data, thr = 8 + 42 * sp;
        for (let i = 0; i < d.length; i += 4) {
          const diff = Math.abs(0.299 * (d[i] - B[i]) + 0.587 * (d[i + 1] - B[i + 1]) + 0.114 * (d[i + 2] - B[i + 2])); if (diff >= thr) continue;
          const q = 1 - diff / thr, w = sp * q * q;
          d[i] += (B[i] - d[i]) * w; d[i + 1] += (B[i + 1] - d[i + 1]) * w; d[i + 2] += (B[i + 2] - d[i + 2]) * w;
        }
        ctx.putImageData(id, 0, 0);
      }
      if (amt > 0 && s.prev && s.dt > 0) { // motion-adaptive temporal average: still areas average, moving areas stay sharp
        const P = s.prev, thr = 12 + 50 * amt, keep = 0.9 * amt;
        for (let i = 0; i < d.length; i += 4) {
          const diff = Math.abs(0.299 * (d[i] - P[i]) + 0.587 * (d[i + 1] - P[i + 1]) + 0.114 * (d[i + 2] - P[i + 2])); // brightness change: noise is small, motion is big
          const w = diff < thr ? keep * (1 - diff / thr) : 0; if (w <= 0) continue;
          d[i] += (P[i] - d[i]) * w; d[i + 1] += (P[i + 1] - d[i + 1]) * w; d[i + 2] += (P[i + 2] - d[i + 2]) * w;
        }
        ctx.putImageData(id, 0, 0);
      }
      s.prev = new Uint8ClampedArray(d); return;
    }
    case 'deflickerFx': {
      const sm = scratch('pkDF', 32, 18); sm._ctx.drawImage(c, 0, 0, 32, 18); const d = sm._ctx.getImageData(0, 0, 32, 18).data;
      let L = 0; for (let i = 0; i < d.length; i += 4) L += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; L /= d.length / 4;
      const s = history(fx, time, W, H), k = clamp((p.smooth ?? 70) / 100, 0, 0.98);
      s.avg = s.avg == null ? L : s.avg * k + L * (1 - k);
      const g = deflickerGain(s.avg, L, (p.strength ?? 100) / 100); if (Math.abs(g - 1) < 0.004) return;
      const o = fresh('pkDF2', W, H); o._ctx.filter = `brightness(${g})`; o._ctx.drawImage(c, 0, 0); o._ctx.filter = 'none'; copyBack(c, o); return;
    }
    case 'dropShadowFx': {
      const dist = (p.distance ?? 12) * pxScale, ang = ((p.angle ?? 135) * Math.PI) / 180, blur = (p.blur ?? 14) * pxScale, op = clamp((p.opacity ?? 60) / 100, 0, 1);
      const o = fresh('pkDS', W, H), x = o._ctx; x.drawImage(c, 0, 0); x.globalCompositeOperation = 'source-in'; x.fillStyle = D.color || '#000000'; x.fillRect(0, 0, W, H);
      const sh = fresh('pkDS2', W, H); sh._ctx.filter = `blur(${blur}px)`; sh._ctx.globalAlpha = op; sh._ctx.drawImage(o, -Math.cos(ang) * dist, Math.sin(ang) * dist); // 135° = down-right, light from the top-left sh._ctx.filter = 'none';
      over(c, sh, 'destination-over'); return;
    }
    case 'strokeFx': {
      const wpx = (p.width ?? 6) * pxScale; if (wpx < 0.3) return;
      const sil = fresh('pkSt', W, H); sil._ctx.drawImage(c, 0, 0); sil._ctx.globalCompositeOperation = 'source-in'; sil._ctx.fillStyle = D.color || '#ffffff'; sil._ctx.fillRect(0, 0, W, H);
      const o = fresh('pkSt2', W, H), x = o._ctx, n = Math.min(32, Math.max(12, Math.round(wpx * 2)));
      for (let r of [wpx, wpx * 0.5]) for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; x.drawImage(sil, Math.cos(a) * r, Math.sin(a) * r); }
      if ((D.mode || 'outside') === 'outside') over(c, o, 'destination-over'); else { x.globalCompositeOperation = 'source-over'; x.drawImage(c, 0, 0); copyBack(c, o); }
      return;
    }
    case 'motionTileFx': {
      const n = clamp(Math.round(p.tiles ?? 3), 1, 8); if (n === 1) return;
      const mirror = D.mode !== 'repeat', o = fresh('pkMT', W, H), x = o._ctx, tw = W / n, th = H / n;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const fxm = mirror && (i - Math.floor(n / 2)) % 2 !== 0, fym = mirror && (j - Math.floor(n / 2)) % 2 !== 0;
        x.save(); x.translate(i * tw + (fxm ? tw : 0), j * th + (fym ? th : 0)); x.scale(fxm ? -1 : 1, fym ? -1 : 1); x.drawImage(c, 0, 0, tw + 0.5, th + 0.5); x.restore();
      }
      copyBack(c, o); return;
    }
    case 'skinSmoothFx': {
      const amt = clamp((p.amount ?? 50) / 100, 0, 1); if (amt <= 0) return;
      const w = Math.max(8, Math.round(W / 2)), h = Math.max(8, Math.round(H / 2));
      const sm = fresh('pkSkS', w, h); sm._ctx.drawImage(c, 0, 0, w, h); const id = sm._ctx.getImageData(0, 0, w, h), d = id.data;
      for (let i = 0; i < d.length; i += 4) { const s = skinScore(d[i], d[i + 1], d[i + 2]); d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = Math.round(s * 255 * amt); }
      sm._ctx.putImageData(id, 0, 0);
      const soft = fresh('pkSkB', W, H), sx = soft._ctx; sx.filter = `blur(${Math.max(1, (2 + 6 * amt) * pxScale)}px)`; sx.drawImage(c, 0, 0); sx.filter = 'none';
      const mk = fresh('pkSkM', W, H); mk._ctx.filter = `blur(${2 * pxScale}px)`; mk._ctx.drawImage(sm, 0, 0, W, H); mk._ctx.filter = 'none';
      sx.globalCompositeOperation = 'destination-in'; sx.drawImage(mk, 0, 0);
      over(c, soft, 'source-atop', 0.9); return;
    }
  }
}

// ── generators (shape kinds) ─────────────────────────────────────────
export const GENERATOR_KINDS = { visualizer: 'Audio visualizer', countdown: 'Countdown / timer', progress: 'Progress bar' };
/**
 * Draw a generator into x (w×h at scale s). S = clip.shape, local = clip-local time, dur = clip length,
 * audio = () => Float32Array(1024) of the sound at this moment (or null).
 */
export function drawGenerator(x, S, w, h, s, local, dur, audio) {
  const fill = S.fill || '#8b7cf6', stroke = S.stroke || '#ffffff';
  if (S.kind === 'progress') {
    const f = clamp(local / Math.max(0.01, dur), 0, 1), r = S.style === 'pill' ? h / 2 : (S.radius || 0) * s;
    x.fillStyle = S.track || 'rgba(255,255,255,0.18)'; x.beginPath(); x.roundRect ? x.roundRect(0, 0, w, h, r) : x.rect(0, 0, w, h); x.fill();
    if (S.style === 'circle') { x.clearRect(0, 0, w, h); const R = Math.min(w, h) / 2 - Math.max(2, h * 0.08); x.lineWidth = Math.max(2, Math.min(w, h) * 0.1); x.strokeStyle = S.track || 'rgba(255,255,255,0.18)'; x.beginPath(); x.arc(w / 2, h / 2, R, 0, Math.PI * 2); x.stroke(); x.strokeStyle = fill; x.lineCap = 'round'; x.beginPath(); x.arc(w / 2, h / 2, R, -Math.PI / 2, -Math.PI / 2 + f * Math.PI * 2); x.stroke(); return; }
    x.save(); x.beginPath(); x.roundRect ? x.roundRect(0, 0, w, h, r) : x.rect(0, 0, w, h); x.clip(); x.fillStyle = fill; x.fillRect(0, 0, w * f, h); x.restore();
    return;
  }
  if (S.kind === 'countdown') {
    const from = S.from ?? Math.round(dur); // counts down from `from` (or up to it) in real seconds
    const txt = countdownText(S.up ? Math.min(local, from) : Math.max(0, from - local), S.style || 'mmss');
    x.font = `700 ${Math.round(h * 0.8)}px ${S.font || '"Roboto Mono", monospace'}`; x.textAlign = 'center'; x.textBaseline = 'middle';
    if (S.strokeWidth > 0) { x.lineWidth = S.strokeWidth * s; x.strokeStyle = stroke; x.strokeText(txt, w / 2, h / 2 + h * 0.04); }
    x.fillStyle = fill; x.fillText(txt, w / 2, h / 2 + h * 0.04);
    if (S.ring) { const f = clamp(local / Math.max(0.01, dur), 0, 1); x.lineWidth = Math.max(2, h * 0.05); x.strokeStyle = fill; x.globalAlpha = 0.5; x.beginPath(); x.arc(w / 2, h / 2, Math.min(w, h) / 2 - x.lineWidth, -Math.PI / 2, -Math.PI / 2 + (1 - f) * Math.PI * 2); x.stroke(); x.globalAlpha = 1; }
    return;
  }
  if (S.kind === 'visualizer') {
    const n = clamp(S.bars || 48, 4, 160), smp = audio?.(), style = S.style || 'bars';
    const bars = smp ? spectrumBars(smp, n) : new Float32Array(n).map((_, i) => 0.15 + 0.1 * Math.sin(local * 4 + i * 0.5)); // silent: gentle idle wave
    x.fillStyle = fill; x.strokeStyle = fill;
    if (style === 'wave' && smp) {
      x.lineWidth = Math.max(1.5, h * 0.02); x.lineJoin = 'round'; x.beginPath();
      for (let i = 0; i < smp.length; i += 4) { const px = (i / (smp.length - 1)) * w, py = h / 2 + clamp(smp[i] * 2, -1, 1) * h * 0.45; i ? x.lineTo(px, py) : x.moveTo(px, py); }
      x.stroke(); return;
    }
    if (style === 'circle') {
      const R = Math.min(w, h) * 0.28, L = Math.min(w, h) * 0.2; x.lineWidth = Math.max(2, ((2 * Math.PI * R) / n) * 0.55); x.lineCap = 'round';
      for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2 - Math.PI / 2, v = bars[i]; x.beginPath(); x.moveTo(w / 2 + Math.cos(a) * R, h / 2 + Math.sin(a) * R); x.lineTo(w / 2 + Math.cos(a) * (R + 2 + v * L), h / 2 + Math.sin(a) * (R + 2 + v * L)); x.stroke(); }
      return;
    }
    const gap = Math.max(1, (w / n) * 0.25), bw = w / n - gap, mid = style === 'mirror';
    for (let i = 0; i < n; i++) { const v = Math.max(0.02, bars[i]) * h * (mid ? 0.5 : 1); const bx = i * (bw + gap) + gap / 2; if (mid) x.fillRect(bx, h / 2 - v, bw, v * 2); else x.fillRect(bx, h - v, bw, v); }
  }
}
