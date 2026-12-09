// Animated GIF encoder (no dependencies): per-frame median-cut palette (256 colours), optional
// ordered dithering, LZW compression, looping. Good for short clips, memes and previews.

/** Median-cut palette from RGBA pixels (sampled). Returns Uint8Array(n*3). */
export function quantize(data, maxColors = 256, step = 4) {
  const px = [];
  for (let i = 0; i < data.length; i += 4 * step) if (data[i + 3] >= 128) px.push((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
  if (!px.length) px.push(0);
  let boxes = [px];
  const range = (b) => { let r0 = 255, r1 = 0, g0 = 255, g1 = 0, b0 = 255, b1 = 0; for (const c of b) { const r = c >> 16, g = (c >> 8) & 255, bl = c & 255; if (r < r0) r0 = r; if (r > r1) r1 = r; if (g < g0) g0 = g; if (g > g1) g1 = g; if (bl < b0) b0 = bl; if (bl > b1) b1 = bl; } return [r1 - r0, g1 - g0, b1 - b0]; };
  while (boxes.length < maxColors) {
    let bi = -1, bv = -1, bc = 0;
    for (let i = 0; i < boxes.length; i++) { if (boxes[i].length < 2) continue; const r = range(boxes[i]); const m = Math.max(...r) * Math.log2(boxes[i].length + 1); if (m > bv) { bv = m; bi = i; bc = r.indexOf(Math.max(...r)); } }
    if (bi < 0 || bv <= 0) break;
    const b = boxes[bi], sh = [16, 8, 0][bc];
    b.sort((x, y) => ((x >> sh) & 255) - ((y >> sh) & 255));
    const mid = b.length >> 1; boxes.splice(bi, 1, b.slice(0, mid), b.slice(mid));
  }
  const pal = new Uint8Array(boxes.length * 3);
  boxes.forEach((b, i) => { let r = 0, g = 0, bl = 0; for (const c of b) { r += c >> 16; g += (c >> 8) & 255; bl += c & 255; } const n = b.length || 1; pal[i * 3] = r / n; pal[i * 3 + 1] = g / n; pal[i * 3 + 2] = bl / n; });
  return pal;
}

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v / 16 - 0.5) * 24);
/** Map RGBA → palette indices (index `transparent` for clear pixels). */
export function mapPixels(data, w, h, pal, { dither = true, transparent = -1 } = {}) {
  const n = pal.length / 3, out = new Uint8Array(w * h), cache = new Int16Array(32768).fill(-1);
  const near = (r, g, b) => {
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3); const c = cache[key]; if (c >= 0) return c;
    let best = 0, bd = Infinity;
    for (let i = 0; i < n; i++) { if (i === transparent) continue; const dr = pal[i * 3] - r, dg = pal[i * 3 + 1] - g, db = pal[i * 3 + 2] - b; const d = dr * dr * 2 + dg * dg * 4 + db * db * 3; if (d < bd) { bd = d; best = i; } }
    cache[key] = best; return best;
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, j = i * 4;
    if (transparent >= 0 && data[j + 3] < 128) { out[i] = transparent; continue; }
    const d = dither ? BAYER[(y & 3) * 4 + (x & 3)] : 0;
    const cl = (v) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);
    out[i] = near(cl(data[j] + d), cl(data[j + 1] + d), cl(data[j + 2] + d));
  }
  return out;
}

function lzw(indices, minCode) {
  const out = []; let cur = 0, bits = 0, size = minCode + 1;
  const clear = 1 << minCode, eoi = clear + 1; let next = eoi + 1;
  const write = (code) => { cur |= code << bits; bits += size; while (bits >= 8) { out.push(cur & 255); cur >>>= 8; bits -= 8; } };
  let dict = new Map();
  write(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i], key = prefix * 4096 + k, code = dict.get(key);
    if (code !== undefined) { prefix = code; continue; }
    write(prefix);
    if (next < 4096) { dict.set(key, next++); if (next > 1 << size && size < 12) size++; }
    else { write(clear); dict = new Map(); size = minCode + 1; next = eoi + 1; }
    prefix = k;
  }
  write(prefix); write(eoi);
  if (bits > 0) out.push(cur & 255);
  return out;
}

export class GifWriter {
  constructor(w, h, { loop = 0 } = {}) {
    this.w = w; this.h = h; this.parts = [];
    const head = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, w & 255, w >> 8, h & 255, h >> 8, 0x70, 0, 0];
    if (loop >= 0) head.push(0x21, 0xff, 0x0b, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)), 3, 1, loop & 255, loop >> 8, 0); // loop < 0: play once
    this.parts.push(new Uint8Array(head));
  }
  /** rgba: Uint8ClampedArray w*h*4; delay in seconds. */
  addFrame(rgba, delay, { dither = true, transparent = false } = {}) {
    const pal0 = quantize(rgba, transparent ? 255 : 256);
    const n = pal0.length / 3; let size = 4; while (size < n + (transparent ? 1 : 0) && size < 256) size <<= 1;
    const pal = new Uint8Array(size * 3); pal.set(pal0);
    const ti = transparent ? n : -1;
    const idx = mapPixels(rgba, this.w, this.h, pal, { dither, transparent: ti });
    const bitsPer = Math.max(2, Math.log2(size));
    const d = Math.max(2, Math.round(delay * 100));
    const gce = [0x21, 0xf9, 4, (transparent ? 1 : 0) | (2 << 2), d & 255, d >> 8, transparent ? ti : 0, 0];
    const desc = [0x2c, 0, 0, 0, 0, this.w & 255, this.w >> 8, this.h & 255, this.h >> 8, 0x80 | (bitsPer - 1)];
    const data = lzw(idx, bitsPer);
    const blocks = []; for (let i = 0; i < data.length; i += 255) { const c = data.slice(i, i + 255); blocks.push(c.length, ...c); }
    this.parts.push(new Uint8Array([...gce, ...desc]), pal, new Uint8Array([bitsPer, ...blocks, 0]));
  }
  finish() { this.parts.push(new Uint8Array([0x3b])); return new Blob(this.parts, { type: 'image/gif' }); }
}
