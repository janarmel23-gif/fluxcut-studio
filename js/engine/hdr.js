// @ts-check
// 10-bit HDR export: the rendered Rec.709 picture is placed in a Rec.2100 container (PQ / HDR10 or HLG),
// converted on the CPU to 10-bit 4:2:0 (I420P10, limited range) and encoded with HEVC Main10, AV1 or VP9
// profile 2 when this browser's encoder accepts 10-bit frames. SDR white sits at 203 nits (ITU-R BT.2408);
// "Brighten highlights" expands the top of the range towards the peak (a gentle inverse tone map).

// SMPTE ST 2084 (PQ)
const M1 = 2610 / 16384, M2 = (2523 / 4096) * 128, C1 = 3424 / 4096, C2 = (2413 / 4096) * 32, C3 = (2392 / 4096) * 32;
/** PQ inverse EOTF: absolute luminance / 10000 nits (0–1) → signal (0–1). @param {number} y */
export function pqEncode(y) { const p = Math.pow(Math.max(0, Math.min(1, y)), M1); return Math.pow((C1 + C2 * p) / (1 + C3 * p), M2); }
// ARIB STD-B67 (HLG)
const HA = 0.17883277, HB = 1 - 4 * HA, HC = 0.5 - HA * Math.log(4 * HA);
/** HLG OETF: scene linear (0–1) → signal (0–1). @param {number} e */
export function hlgEncode(e) { e = Math.max(0, Math.min(1, e)); return e <= 1 / 12 ? Math.sqrt(3 * e) : HA * Math.log(12 * e - HB) + HC; }
/** Scene light that HLG puts at 75 % signal: where SDR reference white goes (BT.2408). */
export const HLG_WHITE = (Math.exp((0.75 - HC) / HA) + HB) / 12;
export const SDR_WHITE_NITS = 203;

/** BT.709 → BT.2020 primaries, linear light (BT.2087). */
export const M709_2020 = [0.6274, 0.3293, 0.0433, 0.0691, 0.9195, 0.0114, 0.0164, 0.0880, 0.8956];
/** BT.2020 non-constant luminance Y'CbCr. */
const KR = 0.2627, KB = 0.0593, KG = 1 - KR - KB;

/** Highlight expansion: identity below the knee, reaches `peak` (in reference-white units) at 1. */
export function expand(l, peak, knee = 0.7) {
  if (peak <= 1 || l <= knee) return l;
  const t = Math.min(1, (l - knee) / (1 - knee));
  return knee + (1 - knee) * t + (peak - 1) * t * t * t;
}

/**
 * Lookup tables for one export. transfer: 'pq' | 'hlg'; boost: brighten highlights; peakNits for PQ (default 1000).
 * @param {{ transfer: 'pq'|'hlg', boost?: boolean, peakNits?: number }} o
 */
export function hdrTables({ transfer, boost = false, peakNits = 1000 }) {
  const dec = new Float32Array(256); for (let i = 0; i < 256; i++) dec[i] = Math.pow(i / 255, 2.4); // BT.1886 display
  const peak = boost ? (transfer === 'pq' ? peakNits / SDR_WHITE_NITS : 1 / HLG_WHITE) : 1;
  // signal for linear light in reference-white units, indexed by sqrt(l / peak) for precision near black
  const N = 16384, enc = new Float32Array(N + 1);
  for (let i = 0; i <= N; i++) {
    const l = (i / N) ** 2 * peak;
    enc[i] = transfer === 'pq' ? pqEncode((l * SDR_WHITE_NITS) / 10000) : hlgEncode(l * HLG_WHITE);
  }
  return { dec, enc, N, peak, transfer };
}

/** One linear BT.709 pixel (reference-white units) → BT.2020 non-linear R'G'B' (0–1). */
function toSignal(r, g, b, T) {
  if (T.peak > 1) { const m = Math.max(r, g, b); if (m > 0.7) { const s = expand(m, T.peak) / m; r *= s; g *= s; b *= s; } }
  const M = M709_2020, inv = 1 / T.peak, N = T.N, enc = T.enc;
  const R = M[0] * r + M[1] * g + M[2] * b, G = M[3] * r + M[4] * g + M[5] * b, B = M[6] * r + M[7] * g + M[8] * b;
  return [enc[Math.min(N, Math.round(Math.sqrt(Math.max(0, R * inv)) * N))], enc[Math.min(N, Math.round(Math.sqrt(Math.max(0, G * inv)) * N))], enc[Math.min(N, Math.round(Math.sqrt(Math.max(0, B * inv)) * N))]];
}

/**
 * RGBA (8-bit Rec.709) → I420P10 planes (Uint16, limited range: Y 64–940, Cb/Cr 64–960). Width and height even.
 * @param {Uint8ClampedArray|Uint8Array} rgba @param {number} w @param {number} h @param {ReturnType<typeof hdrTables>} T
 * @param {Uint16Array} [out] reused buffer of w*h*1.5
 */
export function rgbaToI420P10(rgba, w, h, T, out) {
  const ySize = w * h, cw = w >> 1, cSize = cw * (h >> 1);
  const buf = out && out.length >= ySize + 2 * cSize ? out : new Uint16Array(ySize + 2 * cSize);
  const dec = T.dec;
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      let cb = 0, cr = 0;
      for (let k = 0; k < 4; k++) {
        const px = x + (k & 1), py = y + (k >> 1), i = (py * w + px) * 4;
        const [R, G, B] = toSignal(dec[rgba[i]], dec[rgba[i + 1]], dec[rgba[i + 2]], T);
        const Y = KR * R + KG * G + KB * B;
        buf[py * w + px] = Math.round(64 + 876 * Y);
        cb += (B - Y) / (2 * (1 - KB)); cr += (R - Y) / (2 * (1 - KR));
      }
      const ci = (y >> 1) * cw + (x >> 1);
      buf[ySize + ci] = Math.round(512 + 896 * (cb / 4));
      buf[ySize + cSize + ci] = Math.round(512 + 896 * (cr / 4));
    }
  }
  return buf;
}

/** Colour description that goes with the frames (and into the MP4's colr box). @param {'pq'|'hlg'} transfer */
export const hdrColorSpace = (transfer) => ({ primaries: 'bt2020', transfer: transfer === 'pq' ? 'pq' : 'hlg', matrix: 'bt2020-ncl', fullRange: false });

/** 10-bit codec strings per codec family, by size. */
export function hdrCodecStrings(codec, width, height) {
  const px = width * height;
  switch (codec) {
    case 'hevc': return px > 2048 * 1152 ? ['hvc1.2.4.L153.B0', 'hev1.2.4.L153.B0', 'hvc1.2.4.L150.B0'] : ['hvc1.2.4.L123.B0', 'hev1.2.4.L123.B0', 'hvc1.2.4.L150.B0'];
    case 'av1': return px > 4096 * 2304 ? ['av01.0.16M.10'] : px > 2048 * 1152 ? ['av01.0.12M.10', 'av01.0.13M.10'] : ['av01.0.08M.10', 'av01.0.09M.10', 'av01.0.12M.10'];
    case 'vp9': return px > 2048 * 1088 ? ['vp09.02.51.10.01.09.16.09', 'vp09.02.50.10.01.09.16.09'] : ['vp09.02.40.10.01.09.16.09', 'vp09.02.50.10.01.09.16.09'];
  }
  return [];
}
export const HDR_CODECS = ['hevc', 'av1', 'vp9'];

/** A config this browser accepts AND that really encodes a 10-bit frame (some report support, then fail). */
const proven = new Map();
async function encodesTenBit(cfg) {
  const key = JSON.stringify(cfg); if (proven.has(key)) return proven.get(key);
  const test = (async () => {
    if (typeof VideoEncoder === 'undefined') return false;
    try { if (!(await VideoEncoder.isConfigSupported(cfg)).supported) return false; } catch { return false; }
    const w = 64, h = 64; let got = 0, err = null;
    const enc = new VideoEncoder({ output: () => { got++; }, error: (e) => { err = e; } });
    try {
      enc.configure({ ...cfg, width: w, height: h });
      const data = new Uint16Array(w * h * 1.5).fill(512);
      // @ts-ignore 10-bit init
      const f = new VideoFrame(data, { format: 'I420P10', codedWidth: w, codedHeight: h, timestamp: 0, colorSpace: hdrColorSpace('pq') });
      enc.encode(f, { keyFrame: true }); f.close();
      await enc.flush();
      return !err && got > 0;
    } catch { return false; } finally { try { enc.close(); } catch {} }
  })();
  proven.set(key, test); return test;
}
/** First working 10-bit encoder for this size: { cfg, codec } or null. prefer: a codec to try first.
 * @param {number} width @param {number} height @param {number} fps @param {number} bitrate
 * @param {{ prefer?: string, encoder?: string }} [o] */
export async function pickHdrCodec(width, height, fps, bitrate, { prefer, encoder = 'auto' } = {}) {
  const order = prefer && HDR_CODECS.includes(prefer) ? [prefer, ...HDR_CODECS.filter((c) => c !== prefer)] : HDR_CODECS;
  const accel = encoder === 'cpu' ? ['prefer-software'] : [undefined, 'prefer-software'];
  for (const k of order) for (const hw of accel) for (const cs of hdrCodecStrings(k, width, height)) {
    /** @type {any} */ const cfg = { codec: cs, width, height, bitrate, framerate: fps, latencyMode: 'quality', bitrateMode: 'variable' };
    if (hw) cfg.hardwareAcceleration = hw;
    if (k === 'hevc') cfg.hevc = { format: 'hevc' };
    if (await encodesTenBit(cfg)) return { cfg, codec: k };
  }
  return null;
}
/** Which codecs can make 10-bit HDR here (for the export dialog). */
export async function hdrCodecs(width, height, fps, encoder = 'auto') {
  const out = [];
  for (const k of HDR_CODECS) if (await pickHdrCodec(width, height, fps, 8e6, { prefer: k, encoder }).then((r) => r?.codec === k)) out.push(k);
  return out;
}

/** Reads the rendered canvas into a 10-bit HDR VideoFrame. */
export function hdrFrameMaker(width, height, opts) {
  const T = hdrTables(opts), cs = hdrColorSpace(opts.transfer);
  const scratch = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height });
  const x = /** @type {CanvasRenderingContext2D} */ (scratch.getContext('2d', { willReadFrequently: true }));
  let buf;
  return (/** @type {CanvasImageSource} */ src, timestamp, duration) => {
    x.clearRect(0, 0, width, height); x.drawImage(src, 0, 0, width, height);
    const px = x.getImageData(0, 0, width, height).data;
    buf = rgbaToI420P10(px, width, height, T, buf);
    // @ts-ignore 10-bit init
    return new VideoFrame(buf, { format: 'I420P10', codedWidth: width, codedHeight: height, timestamp, duration, colorSpace: cs });
  };
}

/** ISO/IEC 23091-2 codes (the muxer only knows SDR names, so the boxes are fixed after muxing). */
export const HDR_CODES = { primaries: 9, pq: 16, hlg: 18, matrix: 9 };
/**
 * Writes Rec.2100 colour codes into the MP4's colr (nclx) and vpcC boxes, inside moov only.
 * @param {Uint8Array} u8 the whole file (changed in place) @param {'pq'|'hlg'} transfer @returns {number} boxes fixed
 */
export function patchHdrBoxes(u8, transfer) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), tc = HDR_CODES[transfer];
  const tag = (o) => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
  let moov = -1, moovEnd = 0;
  for (let o = 0; o + 8 <= u8.length;) {
    let size = dv.getUint32(o); const t = tag(o + 4);
    if (size === 1) size = Number(dv.getBigUint64(o + 8)); else if (size === 0) size = u8.length - o;
    if (size < 8) break;
    if (t === 'moov') { moov = o; moovEnd = o + size; break; }
    o += size;
  }
  if (moov < 0) return 0;
  let fixed = 0;
  for (let o = moov + 8; o + 8 < moovEnd; o++) {
    const t = tag(o + 4);
    if (t === 'colr' && tag(o + 8) === 'nclx') {
      dv.setUint16(o + 12, HDR_CODES.primaries); dv.setUint16(o + 14, tc); dv.setUint16(o + 16, HDR_CODES.matrix); u8[o + 18] = 0; fixed++;
    } else if (t === 'vpcC') { // version + flags, profile, level, bitDepth/chroma/range, then primaries, transfer, matrix
      u8[o + 15] = HDR_CODES.primaries; u8[o + 16] = tc; u8[o + 17] = HDR_CODES.matrix; fixed++;
    }
  }
  return fixed;
}
