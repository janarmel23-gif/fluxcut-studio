// Color management for input footage: HDR (HLG, PQ) and camera log (Apple Log, S-Log3, V-Log, Canon Log 3)
// converted to normal Rec.709 / sRGB video. The same math runs in the GLSL shader (gl.js, effect `cst`),
// the CPU fallback (cpufx.js) and the tests. Pipeline per pixel:
//   code value → linear light (scene-linear for log, relative to 203-nit reference white for HDR)
//   → source gamut to Rec.709 (3×3, built from published primaries) → exposure → tone map → sRGB encode.
// Pixels come from the browser already range-expanded (video-range 64–940 → 0–1).

export const CST_SOURCES = {
  rec709: 'Rec.709 / sRGB (normal video)',
  hlg: 'HLG HDR (iPhone, Pixel, Galaxy HDR video)',
  pq: 'PQ / HDR10 (Dolby Vision base, HDR10)',
  appleLog: 'Apple Log (iPhone 15 Pro and later)',
  slog3: 'Sony S-Log3 / S-Gamut3.Cine',
  vlog: 'Panasonic V-Log / V-Gamut',
  clog3: 'Canon Log 3 / Cinema Gamut',
};
export const CST_TONEMAPS = { filmic: 'Filmic (smooth highlights)', soft: 'Soft (Reinhard)', clip: 'Clip (no roll-off)' };
const SRC_INDEX = { rec709: 0, hlg: 1, pq: 2, appleLog: 3, slog3: 4, vlog: 5, clog3: 6 };
const TM_INDEX = { filmic: 0, soft: 1, clip: 2 };

// ── gamuts (CIE xy of R, G, B; all D65) ────────────────────────────────
const GAMUT = {
  rec709: [[0.64, 0.33], [0.30, 0.60], [0.15, 0.06]],
  rec2020: [[0.708, 0.292], [0.170, 0.797], [0.131, 0.046]],
  sgamut3cine: [[0.766, 0.275], [0.225, 0.800], [0.089, -0.087]],
  vgamut: [[0.730, 0.280], [0.165, 0.840], [0.100, -0.030]],
  cinema: [[0.740, 0.270], [0.170, 1.140], [0.080, -0.100]],
};
const D65 = [0.3127, 0.3290];
const SRC_GAMUT = { rec709: 'rec709', hlg: 'rec2020', pq: 'rec2020', appleLog: 'rec2020', slog3: 'sgamut3cine', vlog: 'vgamut', clog3: 'cinema' };

const mul3 = (a, b) => { const o = new Array(9); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]; return o; };
function inv3(m) {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}
/** RGB → XYZ for a set of primaries and white point. */
export function rgbToXYZ(prim, white = D65) {
  const xyz = ([x, y]) => [x / y, 1, (1 - x - y) / y];
  const [R, G, B] = prim.map(xyz), W = xyz(white);
  const M = [R[0], G[0], B[0], R[1], G[1], B[1], R[2], G[2], B[2]], S = inv3(M);
  const s = [S[0] * W[0] + S[1] * W[1] + S[2] * W[2], S[3] * W[0] + S[4] * W[1] + S[5] * W[2], S[6] * W[0] + S[7] * W[1] + S[8] * W[2]];
  return [M[0] * s[0], M[1] * s[1], M[2] * s[2], M[3] * s[0], M[4] * s[1], M[5] * s[2], M[6] * s[0], M[7] * s[1], M[8] * s[2]];
}
const cache = new Map();
/** Row-major 3×3 that turns linear RGB in gamut `from` into linear Rec.709. */
export function gamutTo709(from) {
  if (!cache.has(from)) cache.set(from, from === 'rec709' ? [1, 0, 0, 0, 1, 0, 0, 0, 1] : mul3(inv3(rgbToXYZ(GAMUT.rec709)), rgbToXYZ(GAMUT[from])));
  return cache.get(from);
}

// ── transfer functions: code value (0–1) → linear ──────────────────────
const REF_WHITE = 203; // nits of HDR reference (diffuse) white, ITU-R BT.2408 → SDR 1.0
export function hlgToLinear(e) { // inverse OETF (scene light 0–1)
  const a = 0.17883277, b = 0.28466892, c = 0.55991073;
  return e <= 0.5 ? (e * e) / 3 : (Math.exp((e - c) / a) + b) / 12;
}
export function pqToNits(e) {
  const m1 = 0.1593017578125, m2 = 78.84375, c1 = 0.8359375, c2 = 18.8515625, c3 = 18.6875;
  const p = Math.pow(Math.max(e, 0), 1 / m2);
  return 10000 * Math.pow(Math.max(p - c1, 0) / (c2 - c3 * p), 1 / m1);
}
export function appleLogToLinear(p) {
  const R0 = -0.05641088, Rt = 0.01, c = 47.28711236, beta = 0.00964052, gamma = 0.08550479, delta = 0.69336945;
  const Pt = c * (Rt - R0) * (Rt - R0);
  return p >= Pt ? Math.pow(2, (p - delta) / gamma) - beta : p >= 0 ? Math.sqrt(p / c) + R0 : R0;
}
const legal10 = (x) => (64 + x * 876) / 1023; // full-range pixel → the 10-bit code / 1023 the log formulas are written in
export function slog3ToLinear(x) {
  const v = legal10(x) * 1023;
  return v >= 171.2102946929 ? Math.pow(10, (v - 420) / 261.5) * (0.18 + 0.01) - 0.01 : ((v - 95) * 0.01125) / (171.2102946929 - 95);
}
export function vlogToLinear(x) {
  const v = legal10(x), b = 0.00873, c = 0.241514, d = 0.598206;
  return v < 0.181 ? (v - 0.125) / 5.6 : Math.pow(10, (v - d) / c) - b;
}
export function clog3ToLinear(x) { // Canon's curve is written on the video-range percentage (= our pixel value); × 0.9 → reflectance
  const v = x;
  if (v < 0.097465473) return -0.9 * (Math.pow(10, (0.12783901 - v) / 0.36726845) - 1) / 14.98325;
  if (v <= 0.15277891) return 0.9 * (v - 0.12512219) / 1.9754798;
  return 0.9 * (Math.pow(10, (v - 0.12240537) / 0.36726845) - 1) / 14.98325;
}
export const srgbEncode = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
export const srgbDecode = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));

/** Tone curves on linear light (1.0 = SDR white). filmic keeps 18% grey near 18% and rolls highlights off smoothly. */
export function toneMap(x, tm, peak = 1) {
  x = Math.max(0, x);
  if (tm === 2) return Math.min(1, x);
  if (tm === 1) { const w = Math.max(peak, 1.0001); return Math.min(1, (x * (1 + x / (w * w))) / (1 + x)); }
  const y = x * 0.8; // ACES-fitted curve (Narkowicz) with a pre-scale that keeps mid grey where it was
  return Math.min(1, (y * (2.51 * y + 0.03)) / (y * (2.43 * y + 0.59) + 0.14));
}

/** Uniforms / settings for the shader and the CPU path. data = { source, tonemap }, p = { exposure, saturation } evaluated params. */
export function cstConfig(data = {}, p = {}) {
  const source = SRC_INDEX[data.source] != null ? data.source : 'rec709';
  return {
    src: SRC_INDEX[source], tm: TM_INDEX[data.tonemap] ?? 0,
    mat: gamutTo709(SRC_GAMUT[source]), expo: Math.pow(2, +p.exposure || 0), sat: (p.saturation ?? 100) / 100,
    peak: source === 'pq' ? 4 : source === 'hlg' ? 1000 / REF_WHITE : 6,
  };
}
/** Code value → linear light for one channel. HDR channels are returned relative to reference white. */
function toLinear(src, v) {
  switch (src) {
    case 1: return hlgToLinear(v); // OOTF applied per pixel in cstPixel (needs luminance)
    case 2: return pqToNits(v) / REF_WHITE;
    case 3: return appleLogToLinear(v);
    case 4: return slog3ToLinear(v);
    case 5: return vlogToLinear(v);
    case 6: return clog3ToLinear(v);
    default: return srgbDecode(v);
  }
}
/** Convert one pixel (0–1 RGB) with a config from cstConfig → 0–1 sRGB. */
export function cstPixel(r, g, b, cfg) {
  let R = toLinear(cfg.src, r), G = toLinear(cfg.src, g), B = toLinear(cfg.src, b);
  if (cfg.src === 1) { // HLG OOTF (BT.2100, 1000-nit display, γ = 1.2), then relative to 203-nit reference white
    const Ys = Math.max(1e-6, 0.2627 * R + 0.678 * G + 0.0593 * B), k = (1000 * Math.pow(Ys, 0.2)) / REF_WHITE;
    R *= k; G *= k; B *= k;
  }
  const m = cfg.mat;
  let r2 = m[0] * R + m[1] * G + m[2] * B, g2 = m[3] * R + m[4] * G + m[5] * B, b2 = m[6] * R + m[7] * G + m[8] * B;
  r2 *= cfg.expo; g2 *= cfg.expo; b2 *= cfg.expo;
  const Y = 0.2126 * r2 + 0.7152 * g2 + 0.0722 * b2;
  r2 = Y + (r2 - Y) * cfg.sat; g2 = Y + (g2 - Y) * cfg.sat; b2 = Y + (b2 - Y) * cfg.sat;
  if (cfg.src === 0) return [srgbEncode(Math.min(1, Math.max(0, r2))), srgbEncode(Math.min(1, Math.max(0, g2))), srgbEncode(Math.min(1, Math.max(0, b2)))];
  return [srgbEncode(toneMap(r2, cfg.tm, cfg.peak)), srgbEncode(toneMap(g2, cfg.tm, cfg.peak)), srgbEncode(toneMap(b2, cfg.tm, cfg.peak))];
}

/** GLSL body for the `cst` effect (kept next to the JS so both stay in step). */
export const CST_GLSL = `uniform float srcK, tmK, expo, sat, peak; uniform mat3 gam;
  float hlgL(float e){ return e<=0.5 ? e*e/3.0 : (exp((e-0.55991073)/0.17883277)+0.28466892)/12.0; }
  float pqL(float e){ float p=pow(max(e,0.0),1.0/78.84375); return 10000.0*pow(max(p-0.8359375,0.0)/(18.8515625-18.6875*p),1.0/0.1593017578125)/203.0; }
  float appleL(float p){ return p>=47.28711236*0.06641088*0.06641088 ? pow(2.0,(p-0.69336945)/0.08550479)-0.00964052 : (p>=0.0 ? sqrt(p/47.28711236)-0.05641088 : -0.05641088); }
  float leg(float x){ return (64.0+x*876.0)/1023.0; }
  float slog3L(float x){ float v=leg(x)*1023.0; return v>=171.2102946929 ? pow(10.0,(v-420.0)/261.5)*0.19-0.01 : (v-95.0)*0.01125/(171.2102946929-95.0); }
  float vlogL(float x){ float v=leg(x); return v<0.181 ? (v-0.125)/5.6 : pow(10.0,(v-0.598206)/0.241514)-0.00873; }
  float clog3L(float v){ if(v<0.097465473) return -0.9*(pow(10.0,(0.12783901-v)/0.36726845)-1.0)/14.98325; if(v<=0.15277891) return 0.9*(v-0.12512219)/1.9754798; return 0.9*(pow(10.0,(v-0.12240537)/0.36726845)-1.0)/14.98325; }
  float srgbD(float v){ return v<=0.04045 ? v/12.92 : pow((v+0.055)/1.055,2.4); }
  float srgbE(float v){ return v<=0.0031308 ? 12.92*v : 1.055*pow(v,1.0/2.4)-0.055; }
  float lin(float v){ if(srcK<0.5) return srgbD(v); if(srcK<1.5) return hlgL(v); if(srcK<2.5) return pqL(v); if(srcK<3.5) return appleL(v); if(srcK<4.5) return slog3L(v); if(srcK<5.5) return vlogL(v); return clog3L(v); }
  float tmap(float x){ x=max(x,0.0); if(tmK>1.5) return min(1.0,x); if(tmK>0.5){ float w=max(peak,1.0001); return min(1.0,x*(1.0+x/(w*w))/(1.0+x)); } float y=x*0.8; return min(1.0,(y*(2.51*y+0.03))/(y*(2.43*y+0.59)+0.14)); }
  void main(){ vec4 s=texture2D(src,uv); vec3 L=vec3(lin(s.r),lin(s.g),lin(s.b));
    if(srcK>0.5 && srcK<1.5){ float Ys=max(1e-6,dot(L,vec3(0.2627,0.678,0.0593))); L*=1000.0*pow(Ys,0.2)/203.0; }
    vec3 c=gam*L*expo; float Y=dot(c,vec3(0.2126,0.7152,0.0722)); c=vec3(Y)+(c-vec3(Y))*sat;
    vec3 o = srcK<0.5 ? vec3(srgbE(clamp(c.r,0.,1.)),srgbE(clamp(c.g,0.,1.)),srgbE(clamp(c.b,0.,1.))) : vec3(srgbE(tmap(c.r)),srgbE(tmap(c.g)),srgbE(tmap(c.b)));
    gl_FragColor=vec4(o,s.a); }`;

/** Column-major Float32Array for gl.uniformMatrix3fv (WebGL 1 can't transpose for us). */
export const glMat3 = (m) => new Float32Array([m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]);

// ── detection from file metadata (ISO/IEC 23091-2 code points) ─────────
/** { primaries, transfer, matrix } numbers → the matching CST source, or null for normal SDR. */
export function sourceFromCodes(c) {
  if (!c) return null;
  if (c.transfer === 18) return 'hlg';
  if (c.transfer === 16) return 'pq';
  return null;
}
export const CODE_NAMES = { transfer: { 1: 'BT.709', 13: 'sRGB', 14: 'BT.2020', 16: 'PQ (HDR10)', 18: 'HLG' }, primaries: { 1: 'BT.709', 9: 'BT.2020', 12: 'Display P3' } };

/** How flat a frame looks (0 = normal contrast, 1 = very flat): log footage and un-tone-mapped HDR read high. */
export function flatness(data) {
  const hist = new Uint32Array(256); let n = 0, satSum = 0;
  for (let i = 0; i < data.length; i += 16) { // every 4th pixel
    const r = data[i], g = data[i + 1], b = data[i + 2];
    hist[(0.2126 * r + 0.7152 * g + 0.0722 * b) | 0]++; n++;
    satSum += (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
  }
  if (!n) return 0;
  const pct = (q) => { let acc = 0; for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= q * n) return i / 255; } return 1; };
  const lo = pct(0.01), hi = pct(0.99), range = hi - lo, sat = satSum / n;
  // log: blacks lifted (≥ 0.06), whites held down (≤ 0.8), narrow range, low saturation
  const f = Math.min(1, Math.max(0, (lo - 0.03) / 0.1) * 0.35 + Math.max(0, (0.85 - hi) / 0.25) * 0.25 + Math.max(0, (0.75 - range) / 0.4) * 0.25 + Math.max(0, (0.22 - sat) / 0.2) * 0.15);
  return +f.toFixed(3);
}
