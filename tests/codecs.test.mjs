// GIF encoder and ZIP writer produce well-formed files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { GifWriter, quantize } from '../js/engine/gif.js';
import { ZipWriter, crc32 } from '../js/engine/zip.js';
import { monotone, periodic, curveTable, isIdentity, defaultCurves } from '../js/engine/curves.js';

// tiny LZW decoder to check the GIF stream round-trips
function decodeGif(bytes) {
  let p = 13 + 19; // header + LSD + NETSCAPE ext
  const frames = [];
  while (bytes[p] !== 0x3b) {
    if (bytes[p] === 0x21) { p += 2; while (bytes[p]) p += bytes[p] + 1; p++; continue; }
    assert.equal(bytes[p], 0x2c); const w = bytes[p + 5] | (bytes[p + 6] << 8), h = bytes[p + 7] | (bytes[p + 8] << 8); const lct = 2 << (bytes[p + 9] & 7); p += 10 + lct * 3;
    const min = bytes[p++]; const data = []; while (bytes[p]) { data.push(...bytes.slice(p + 1, p + 1 + bytes[p])); p += bytes[p] + 1; } p++;
    const clear = 1 << min, eoi = clear + 1; let size = min + 1, dict = [], out = [], bit = 0, prev = null;
    const reset = () => { dict = []; for (let i = 0; i < clear; i++) dict[i] = [i]; dict[clear] = []; dict[eoi] = null; size = min + 1; prev = null; };
    reset();
    while (true) {
      let code = 0; for (let i = 0; i < size; i++) { code |= ((data[(bit + i) >> 3] >> ((bit + i) & 7)) & 1) << i; } bit += size;
      if (code === clear) { reset(); continue; } if (code === eoi) break;
      let entry = dict[code]; if (!entry) entry = [...dict[prev], dict[prev][0]];
      out.push(...entry); if (prev !== null && dict.length < 4096) dict.push([...dict[prev], entry[0]]);
      prev = code; if (dict.length === (1 << size) && size < 12) size++;
    }
    frames.push({ w, h, idx: out });
  }
  return frames;
}

test('GIF frames decode back to the right size and palette indices', async () => {
  const w = 37, h = 23, rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { rgba[i * 4] = (i * 7) % 256; rgba[i * 4 + 1] = (i * 13) % 256; rgba[i * 4 + 2] = (i * 3) % 256; rgba[i * 4 + 3] = 255; }
  const g = new GifWriter(w, h); g.addFrame(rgba, 0.1, { dither: false }); g.addFrame(rgba.map((v, i) => (i % 4 === 3 ? 255 : 255 - v)), 0.1);
  const bytes = new Uint8Array(await g.finish().arrayBuffer());
  assert.equal(String.fromCharCode(...bytes.slice(0, 6)), 'GIF89a');
  const fr = decodeGif(bytes); assert.equal(fr.length, 2); assert.equal(fr[0].idx.length, w * h); assert.equal(fr[1].idx.length, w * h);
  assert.ok(quantize(rgba, 16).length <= 48);
});

test('ZIP archive has valid local headers, central directory and CRCs', async () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  const z = new ZipWriter(); await z.add('a.txt', new TextEncoder().encode('hello')); await z.add('frames/b.bin', new Blob([new Uint8Array([1, 2, 3])]));
  const b = new Uint8Array(await z.finish().arrayBuffer()); const dv = new DataView(b.buffer);
  assert.equal(dv.getUint32(0, true), 0x04034b50);
  const end = b.length - 22; assert.equal(dv.getUint32(end, true), 0x06054b50); assert.equal(dv.getUint16(end + 10, true), 2);
  const cd = dv.getUint32(end + 16, true); assert.equal(dv.getUint32(cd, true), 0x02014b50);
});

test('monotone curves never overshoot; hue curves wrap', () => {
  const f = monotone([[0, 0], [0.5, 0.9], [0.55, 0.92], [1, 1]]);
  for (let x = 0; x <= 1; x += 0.01) { const y = f(x); assert.ok(y >= -1e-9 && y <= 1 + 1e-9); }
  for (let x = 0; x < 0.99; x += 0.01) assert.ok(f(x + 0.01) >= f(x) - 1e-9, 'monotone');
  const h = periodic([[0.1, 0.8], [0.9, 0.2]]); assert.ok(Math.abs(h(0) - h(1)) < 1e-9);
  assert.ok(isIdentity(defaultCurves()));
  const t = curveTable(defaultCurves()); assert.equal(t[(0 * 256 + 128) * 4], 128); assert.equal(t[(4 * 256 + 40) * 4], 128);
});
