// Pure, streaming feature extractors (no DOM) shared by the analysis worker and the
// main-thread fallback. Audio → 10 Hz feature frames; video → per-sample frame stats;
// screen recordings → activity boxes, cursor track, clicks and typing regions.

export const HOP = 0.1;        // seconds per audio feature frame
export const PEAK_RATE = 20;   // waveform min/max pairs per second (long media)
export const VOICE_RATE = 40;  // voice-band envelope rate (laughter / modulation)

// ── biquad (RBJ cookbook) ────────────────────────────────────────────
function coeffs(type, f, Q, sr) {
  const w = (2 * Math.PI * f) / sr, c = Math.cos(w), s = Math.sin(w), a = s / (2 * Q);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'lp') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = (1 - c) / 2; a0 = 1 + a; a1 = -2 * c; a2 = 1 - a; }
  else { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = (1 + c) / 2; a0 = 1 + a; a1 = -2 * c; a2 = 1 - a; }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}
class BQ {
  constructor(type, f, Q, sr) { [this.b0, this.b1, this.b2, this.a1, this.a2] = coeffs(type, f, Q, sr); this.z1 = 0; this.z2 = 0; }
  run(x) { const y = this.b0 * x + this.z1; this.z1 = this.b1 * x - this.a1 * y + this.z2; this.z2 = this.b2 * x - this.a2 * y; return y; }
}
const db = (ms) => (ms > 1e-12 ? 10 * Math.log10(ms) : -120);

/** Streaming audio features. push(planar Float32Array[], sampleRate) any chunk size. */
export class AudioFeatures {
  constructor(startTime = 0) {
    this.t0 = startTime; this.sr = 0; this.ratio = 1; this.acc = 0; this.accN = 0; this.frac = 0;
    this.SR = 16000; this.hopN = this.SR * HOP; this.buf = new Float32Array(this.hopN); this.bi = 0;
    this.lp = new BQ('lp', 150, 0.707, this.SR); this.vh = new BQ('hp', 300, 0.707, this.SR); this.vl = new BQ('lp', 3400, 0.707, this.SR); this.hh = new BQ('hp', 4000, 0.707, this.SR);
    this.out = { rms: [], low: [], voice: [], high: [], pitch: [], flux: [], peaksMin: [], peaksMax: [], voice40: [] };
    this.prevBands = [0, 0, 0, 0]; this.vbuf = new Float32Array(this.hopN); this.subN = this.SR / VOICE_RATE;
  }
  push(planar, sampleRate) {
    if (sampleRate !== this.sr) { this.sr = sampleRate; this.ratio = sampleRate / this.SR; }
    const ch = planar.length, n = planar[0].length, r = this.ratio;
    for (let i = 0; i < n; i++) {
      let v = 0; for (let c = 0; c < ch; c++) v += planar[c][i]; v /= ch;
      // box-filter decimation to 16 kHz (fractional ratios supported)
      this.acc += v; this.accN++; this.frac += 1;
      if (this.frac >= r) { this.frac -= r; this.sample(this.acc / this.accN); this.acc = 0; this.accN = 0; }
    }
  }
  sample(x) {
    this.buf[this.bi] = x; this.vbuf[this.bi] = this.vl.run(this.vh.run(x)); this.bi++;
    if (this.bi === this.hopN) { this.frame(); this.bi = 0; }
  }
  frame() {
    const N = this.hopN, b = this.buf, vb = this.vbuf, o = this.out;
    let s = 0, sl = 0, sv = 0, sh = 0, mn = 0, mx = 0, mn2 = 0, mx2 = 0;
    const half = N / 2; let sub = 0;
    for (let i = 0; i < N; i++) {
      const x = b[i]; s += x * x; const l = this.lp.run(x); sl += l * l; const v = vb[i]; sv += v * v; const hh = this.hh.run(x); sh += hh * hh; sub += v * v;
      if (i < half) { if (x < mn) mn = x; if (x > mx) mx = x; } else { if (x < mn2) mn2 = x; if (x > mx2) mx2 = x; }
      if ((i + 1) % this.subN === 0) { o.voice40.push(db(sub / this.subN)); sub = 0; }
    }
    const bands = [db(s / N), db(sl / N), db(sv / N), db(sh / N)];
    o.rms.push(bands[0]); o.low.push(bands[1]); o.voice.push(bands[2]); o.high.push(bands[3]);
    let fl = 0; for (let k = 1; k < 4; k++) fl += Math.max(0, bands[k] - this.prevBands[k]); this.prevBands = bands; o.flux.push(fl);
    o.peaksMin.push(mn, mn2); o.peaksMax.push(mx, mx2);
    o.pitch.push(bands[2] > -50 ? pitchOf(vb) : 0);
  }
  /** Take accumulated output (and reset). */
  take() { const o = this.out; this.out = { rms: [], low: [], voice: [], high: [], pitch: [], flux: [], peaksMin: [], peaksMax: [], voice40: [] }; return o; }
}

/** Coarse autocorrelation pitch (Hz) on a voice-band frame at 16 kHz (decimated ×4). */
function pitchOf(vb) {
  const n = Math.floor(vb.length / 4), d = new Float32Array(n);
  for (let i = 0; i < n; i++) d[i] = vb[i * 4] + vb[i * 4 + 1] + vb[i * 4 + 2] + vb[i * 4 + 3];
  const W = Math.min(n - 52, 200); if (W < 60) return 0;
  let e0 = 0; for (let i = 0; i < W; i++) e0 += d[i] * d[i]; if (e0 <= 1e-9) return 0;
  let best = 0, bl = 0;
  for (let lag = 7; lag <= 50; lag++) { let a = 0, e1 = 0; for (let i = 0; i < W; i++) { a += d[i] * d[i + lag]; e1 += d[i + lag] * d[i + lag]; } const r = a / Math.sqrt(e0 * e1 + 1e-12); if (r > best) { best = r; bl = lag; } }
  return best > 0.55 && bl ? 4000 / bl : 0;
}

// ── video frame stats ────────────────────────────────────────────────
export const VW = 96, VH = 54;   // stats resolution
export const MW = 64, MH = 36;   // facecam / skin map resolution

const isSkin = (r, g, b) => r > 95 && g > 40 && b > 20 && r > g && r > b && r - Math.min(g, b) > 15 && Math.abs(r - g) > 15;

/** Accumulates per-sample video features. push(rgba 96×54, t, {gopStart}) */
export class VideoFeatures {
  constructor() {
    this.prev = null; this.prevT = -1; this.lastKey = null; this.lastBright = null;
    this.out = { t: [], motion: [], scene: [], bright: [], flash: [], cx: [], cy: [], colorful: [] };
    this.skin = new Float32Array(MW * MH); this.mean = new Float32Array(MW * MH); this.m2 = new Float32Array(MW * MH); this.nMap = 0;
    this.edgeAcc = new Float32Array(MW * MH);
  }
  push(rgba, t, { gopStart = true } = {}) {
    const N = VW * VH, g = new Float32Array(N); let br = 0, rg = 0, yb = 0, rg2 = 0, yb2 = 0;
    for (let i = 0; i < N; i++) {
      const r = rgba[i * 4], gg = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
      const l = (0.299 * r + 0.587 * gg + 0.114 * b) / 255; g[i] = l; br += l;
      const a = r - gg, c = 0.5 * (r + gg) - b; rg += a; yb += c; rg2 += a * a; yb2 += c * c;
    }
    br /= N; rg /= N; yb /= N;
    const colorful = (Math.sqrt(Math.max(0, rg2 / N - rg * rg) + Math.max(0, yb2 / N - yb * yb)) + 0.3 * Math.sqrt(rg * rg + yb * yb)) / 255;
    // motion vs previous frame of the same GOP sample run (true short-term motion)
    let motion = 0, sx = 0, sy = 0, sw = 0;
    const pair = this.prev && !gopStart && t - this.prevT < 0.5;
    if (pair) {
      const p = this.prev; const dt = Math.max(1 / 120, t - this.prevT);
      for (let y = 0; y < VH; y++) for (let x = 0; x < VW; x++) { const i = y * VW + x; const m = Math.abs(g[i] - p[i]); motion += m; if (m > 0.04) { sx += x * m; sy += y * m; sw += m; } }
      motion = motion / N / (dt * 30); // normalise to "per 1/30 s"
    }
    let scene = 0;
    if (gopStart) { if (this.lastKey) { for (let i = 0; i < N; i++) scene += Math.abs(g[i] - this.lastKey[i]); scene /= N; } this.lastKey = g; }
    const flash = this.lastBright == null ? 0 : Math.max(0, br - this.lastBright);
    const o = this.out;
    // Samples come in pairs: a "sample start" frame (gopStart) followed by the next frame,
    // which completes the sample with short-term motion + motion centroid.
    if (pair && o.t.length && Math.abs(o.t[o.t.length - 1] - this.prevT) < 1e-6) {
      const k = o.t.length - 1; o.motion[k] = Math.max(o.motion[k], motion); if (sw > 0) { o.cx[k] = sx / sw / VW; o.cy[k] = sy / sw / VH; }
    }
    if (gopStart) { o.t.push(t); o.motion.push(0); o.scene.push(scene); o.bright.push(br); o.flash.push(flash); o.cx.push(0.5); o.cy.push(0.5); o.colorful.push(colorful); this.mapAcc(rgba); }
    this.prev = g; this.prevT = t; this.lastBright = br;
  }
  /** Skin frequency + temporal variance maps (for facecam detection). */
  mapAcc(rgba) {
    this.nMap++; const n = this.nMap;
    for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) {
      const sxp = Math.floor((x * VW) / MW), syp = Math.floor((y * VH) / MH), i = (syp * VW + sxp) * 4;
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2], j = y * MW + x;
      if (isSkin(r, g, b)) this.skin[j]++;
      const l = (0.299 * r + 0.587 * g + 0.114 * b) / 255; const d = l - this.mean[j]; this.mean[j] += d / n; this.m2[j] += d * (l - this.mean[j]);
      if (x > 0 && y > 0) { const i2 = (syp * VW + Math.floor(((x - 1) * VW) / MW)) * 4, i3 = (Math.floor(((y - 1) * VH) / MH) * VW + sxp) * 4; this.edgeAcc[j] += Math.abs(r - rgba[i2]) + Math.abs(r - rgba[i3]); }
    }
  }
  take() { const o = this.out; this.out = { t: [], motion: [], scene: [], bright: [], flash: [], cx: [], cy: [], colorful: [] }; return o; }
  maps() { return { n: this.nMap, skin: this.skin, mean: this.mean, m2: this.m2, edge: this.edgeAcc, w: MW, h: MH }; }
}

/** HUD region-of-interest change tracker (kill feed, victory banner…). rgba of the ROI at RW×RH. */
export const RW = 48, RH = 24;
export class ROIFeatures {
  constructor(rois) { this.rois = rois || []; this.prev = this.rois.map(() => null); this.base = this.rois.map(() => null); this.out = this.rois.map(() => ({ t: [], change: [], novelty: [] })); this.n = 0; }
  push(i, rgba, t) {
    const N = RW * RH, g = new Float32Array(N); for (let k = 0; k < N; k++) g[k] = (rgba[k * 4] * 0.299 + rgba[k * 4 + 1] * 0.587 + rgba[k * 4 + 2] * 0.114) / 255;
    let ch = 0, nov = 0; const p = this.prev[i], b = this.base[i];
    if (p) for (let k = 0; k < N; k++) ch += Math.abs(g[k] - p[k]);
    if (b) for (let k = 0; k < N; k++) nov += Math.abs(g[k] - b[k]);
    // slow-moving baseline = "what this HUD region usually looks like"
    if (!b) this.base[i] = g.slice(); else for (let k = 0; k < N; k++) b[k] += (g[k] - b[k]) * 0.02;
    this.prev[i] = g; const o = this.out[i]; o.t.push(t); o.change.push(ch / N); o.novelty.push(nov / N);
  }
  take() { const o = this.out; this.out = this.rois.map(() => ({ t: [], change: [], novelty: [] })); return o; }
}

// ── screen recordings (tutorial auto-zoom) ───────────────────────────
export const SW = 640, SH = 360;
/** push(gray Uint8Array SW×SH, t) → activity boxes, cursor positions; finish() → clicks/typing. */
export class ScreenActivity {
  constructor() { this.prev = null; this.events = []; this.cursor = []; this.lastCur = null; }
  push(gray, t) {
    const p = this.prev; this.prev = gray; if (!p) return;
    const N = SW * SH; let changed = 0; let x0 = SW, y0 = SH, x1 = -1, y1 = -1;
    const mask = new Uint8Array(N);
    for (let i = 0; i < N; i++) { if (Math.abs(gray[i] - p[i]) > 30) { mask[i] = 1; changed++; const x = i % SW, y = (i / SW) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
    if (!changed) return;
    if (changed > N * 0.45) { this.events.push({ t, kind: 'scene' }); return; }
    // connected components (coarse 8×8 cell grid) → separate small (cursor) vs UI changes
    const CW = SW / 8, CH = SH / 8, cells = new Uint16Array(CW * CH);
    for (let i = 0; i < N; i++) if (mask[i]) cells[(((i / SW) | 0) >> 3) * CW + ((i % SW) >> 3)]++;
    const seen = new Uint8Array(CW * CH), comps = [];
    for (let c = 0; c < CW * CH; c++) {
      if (!cells[c] || seen[c]) continue;
      const st = [c]; seen[c] = 1; let cx0 = CW, cy0 = CH, cx1 = 0, cy1 = 0, px = 0;
      while (st.length) { const k = st.pop(); const x = k % CW, y = (k / CW) | 0; px += cells[k]; if (x < cx0) cx0 = x; if (x > cx1) cx1 = x; if (y < cy0) cy0 = y; if (y > cy1) cy1 = y;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= CW || ny >= CH) continue; const nk = ny * CW + nx; if (cells[nk] && !seen[nk]) { seen[nk] = 1; st.push(nk); } } }
      comps.push({ x: cx0 * 8, y: cy0 * 8, w: (cx1 - cx0 + 1) * 8, h: (cy1 - cy0 + 1) * 8, px });
    }
    const small = comps.filter((c) => c.w <= 32 && c.h <= 32 && c.px < 500), big = comps.filter((c) => !small.includes(c));
    // cursor: small, high-contrast blob nearest the previous cursor
    let best = null, bd = Infinity, bestC = null;
    for (const c of small) {
      let lo = 255, hi = 0; for (let y = c.y; y < c.y + c.h; y++) for (let x = c.x; x < c.x + c.w; x++) { const v = gray[y * SW + x]; if (v < lo) lo = v; if (v > hi) hi = v; }
      if (hi - lo < 120) continue;
      const cx = c.x + c.w / 2, cy = c.y + c.h / 2; const d = this.lastCur ? Math.hypot(cx - this.lastCur.x, cy - this.lastCur.y) : 0;
      if (d < bd) { bd = d; best = { x: cx, y: cy }; bestC = c; }
    }
    if (best) { this.lastCur = best; this.cursor.push({ t, x: best.x / SW, y: best.y / SH }); }
    for (const c of small) if (c !== bestC) this.events.push({ t, kind: 'small', x: c.x / SW, y: c.y / SH, w: c.w / SW, h: c.h / SH, area: (c.w * c.h) / N, px: c.px }); // typed chars, spinners…
    for (const c of big) this.events.push({ t, kind: 'activity', x: c.x / SW, y: c.y / SH, w: c.w / SW, h: c.h / SH, area: (c.w * c.h) / N, px: c.px });
  }
  /** Derive clicks (cursor rests, then UI changes nearby) and typing (repeated thin changes on one line). */
  finish() {
    const clicks = [], typing = [];
    const curAt = (t) => { let c = null; for (const k of this.cursor) { if (k.t <= t) c = k; else break; } return c; };
    const acts = this.events.filter((e) => e.kind === 'activity');
    for (const a of acts) {
      const c = curAt(a.t); if (!c || a.t - c.t > 1.5) continue;
      const near = c.x >= a.x - 0.05 && c.x <= a.x + a.w + 0.05 && c.y >= a.y - 0.05 && c.y <= a.y + a.h + 0.05;
      const still = !this.cursor.some((k) => k.t > c.t && k.t <= a.t && Math.hypot(k.x - c.x, k.y - c.y) > 0.01);
      if (near && still && (!clicks.length || a.t - clicks[clicks.length - 1].t > 0.6)) clicks.push({ t: Math.max(c.t, a.t - 0.15), x: c.x, y: c.y });
    }
    // typing: repeated thin changes on the same text line (several lines can be active at once,
    // e.g. a terminal line + a progress bar), each run gap < 0.8 s, ≥ 4 changes
    const runs = [];
    for (const a of this.events.filter((e) => e.kind === 'activity' || e.kind === 'small')) {
      if (!(a.h < 0.06 && a.w < 0.5)) continue;
      const r = runs.find((q) => !q.closed && Math.abs(a.y - q.y) < 0.04 && a.t - q.t1 < 0.8);
      for (const q of runs) if (!q.closed && a.t - q.t1 >= 0.8) q.closed = true;
      if (r) { r.t1 = a.t; r.n++; r.x0 = Math.min(r.x0, a.x); r.x1 = Math.max(r.x1, a.x + a.w); }
      else runs.push({ t0: a.t, t1: a.t, y: a.y, h: a.h, x0: a.x, x1: a.x + a.w, n: 1 });
    }
    for (const r of runs) if (r.n >= 4) typing.push(r);
    typing.sort((a, b) => a.t0 - b.t0);
    return { events: this.events, cursor: this.cursor, clicks, typing: typing.map((r) => ({ t0: r.t0, t1: r.t1, x: r.x0, y: r.y - 0.02, w: Math.max(0.05, r.x1 - r.x0), h: r.h + 0.04 })) };
  }
}

// ── generic helpers used by scoring ──────────────────────────────────
export function median(arr) { const a = Float32Array.from(arr).sort(); return a.length ? a[a.length >> 1] : 0; }
/** Robust z-score of x against a rolling window (median / MAD) — local context matters in games. */
export function rollingZ(x, win) {
  const n = x.length, out = new Float32Array(n); const step = Math.max(1, Math.floor(win / 8));
  let medCache = 0, madCache = 1;
  for (let i = 0; i < n; i++) {
    if (i % step === 0) {
      const a = Math.max(0, i - win), b = Math.min(n, i + (win >> 2)); const sl = Array.prototype.slice.call(x, a, b);
      medCache = median(sl); const dev = sl.map((v) => Math.abs(v - medCache)); madCache = Math.max(1e-3, median(dev) * 1.4826);
    }
    out[i] = (x[i] - medCache) / madCache;
  }
  return out;
}
export function smoothArr(x, r) {
  const n = x.length, out = new Float32Array(n); let s = 0; const q = [];
  for (let i = 0; i < n + r; i++) { if (i < n) { s += x[i]; q.push(x[i]); } if (q.length > 2 * r + 1) s -= q.shift(); const c = i - r; if (c >= 0 && c < n) out[c] = s / q.length; }
  return out;
}
