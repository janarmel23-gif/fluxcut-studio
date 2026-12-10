// 10-bit HDR export math and ProRes / DNxHR delivery arguments.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './helpers/dom.mjs';
installDom();
const H = await import('../js/engine/hdr.js');
const C = await import('../js/engine/convert.js');
const near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e, `${m}: ${a} vs ${b}`);

test('PQ (ST 2084) at reference levels', () => {
  near(H.pqEncode(0), 0, 1e-5, '0 nits'); near(H.pqEncode(0.01), 0.5081, 5e-4, '100 nits');
  near(H.pqEncode(0.0203), 0.5806, 5e-4, '203 nits'); near(H.pqEncode(0.1), 0.7518, 5e-4, '1000 nits'); near(H.pqEncode(1), 1, 1e-6, '10000 nits');
});
test('HLG (ARIB STD-B67) at reference levels', () => {
  near(H.hlgEncode(1 / 12), 0.5, 1e-6, 'knee'); near(H.hlgEncode(1), 1, 1e-5, 'peak'); near(H.hlgEncode(0), 0, 1e-9, 'black');
  near(H.hlgEncode(H.HLG_WHITE), 0.75, 1e-6, 'reference white at 75 %'); near(H.HLG_WHITE, 0.2647, 5e-4, 'scene white');
});
test('709 → 2020 keeps white; highlight expansion is smooth and reaches the peak', () => {
  const M = H.M709_2020; for (let r = 0; r < 3; r++) near(M[r * 3] + M[r * 3 + 1] + M[r * 3 + 2], 1, 1e-3, `row ${r}`);
  assert.equal(H.expand(0.5, 4.9), 0.5); near(H.expand(1, 4.9), 4.9, 1e-9, 'peak'); assert.equal(H.expand(1, 1), 1);
  let prev = 0; for (let l = 0; l <= 1; l += 0.01) { const v = H.expand(l, 4.9); assert.ok(v >= prev - 1e-12); prev = v; }
});
test('I420P10 packing: limited-range levels for white, black and grey', () => {
  const pix = (r, g, b) => new Uint8Array([r, g, b, 255, r, g, b, 255, r, g, b, 255, r, g, b, 255]);
  const pq = H.hdrTables({ transfer: 'pq' }), hlg = H.hdrTables({ transfer: 'hlg' });
  let o = H.rgbaToI420P10(pix(255, 255, 255), 2, 2, pq);
  assert.equal(o.length, 6); near(o[0], 64 + 876 * 0.5806, 1, 'PQ white Y'); near(o[4], 512, 1, 'Cb'); near(o[5], 512, 1, 'Cr');
  o = H.rgbaToI420P10(pix(255, 255, 255), 2, 2, hlg); near(o[0], 64 + 876 * 0.75, 1, 'HLG white Y');
  o = H.rgbaToI420P10(pix(0, 0, 0), 2, 2, pq); assert.equal(o[0], 64); assert.equal(o[4], 512); assert.equal(o[5], 512);
  o = H.rgbaToI420P10(pix(255, 0, 0), 2, 2, pq); assert.ok(o[5] > 570 && o[4] < 500, `red: Cr high, Cb low (${o[4]}, ${o[5]})`);
  const boost = H.hdrTables({ transfer: 'pq', boost: true, peakNits: 1000 });
  o = H.rgbaToI420P10(pix(255, 255, 255), 2, 2, boost); near(o[0], 64 + 876 * 0.7518, 2, 'boosted white reaches 1000 nits');
  o = H.rgbaToI420P10(pix(110, 110, 110), 2, 2, boost); const plain = H.rgbaToI420P10(pix(110, 110, 110), 2, 2, pq); assert.equal(o[0], plain[0], 'mid-grey untouched by the boost');
  assert.deepEqual(H.hdrColorSpace('pq'), { primaries: 'bt2020', transfer: 'pq', matrix: 'bt2020-ncl', fullRange: false });
  assert.ok(H.hdrCodecStrings('hevc', 1920, 1080)[0].startsWith('hvc1.2.'), 'HEVC Main10');
  assert.ok(H.hdrCodecStrings('av1', 3840, 2160).every((s) => s.endsWith('.10')), 'AV1 10-bit');
});
test('ProRes / DNxHR arguments, alpha and size estimate', () => {
  const a = C.deliveryArgs('prores422hq');
  assert.deepEqual(a.slice(-2), ['mov', '/out.mov']); assert.ok(a.includes('prores_ks') && a[a.indexOf('-profile:v') + 1] === '3' && a.includes('yuv422p10le') && a.includes('pcm_s16le'));
  const al = C.deliveryArgs('prores4444', { alpha: true }); assert.ok(al.includes('yuva444p10le') && al[al.indexOf('-profile:v') + 1] === '4');
  assert.ok(C.deliveryArgs('prores422', { alpha: true }).includes('yuv422p10le'), 'no alpha outside 4444');
  const d = C.deliveryArgs('dnxhr_sq', { audio: false }); assert.ok(d.includes('dnxhd') && d.includes('dnxhr_sq') && d.includes('-an') && !d.includes('pcm_s16le'));
  near(C.deliveryMB('prores422hq', 1920, 1080, 29.97, 60, false), 1650, 1, '1 min 1080p HQ ≈ 1.65 GB');
  assert.ok(C.deliveryMB('dnxhr_lb', 1920, 1080, 30, 60) < C.DELIVERY_MAX_MB);
  assert.deepEqual(C.convertArgs().slice(-1), ['/out.mp4'], 'import conversion unchanged');
  assert.throws(() => C.deliveryArgs('nope'));
  const png = C.deliveryArgs('prores4444', { alpha: true, frames: 25 });
  assert.deepEqual(png.slice(1, 9), ['-f', 'image2pipe', '-framerate', '25', '-c:v', 'png', '-i', '{in}']);
  assert.ok(png.includes('{in2}') && png[png.indexOf('-map', png.indexOf('0:v:0')) + 1] === '1:a:0', 'audio from the WAV');
});
test('MP4 colour boxes are rewritten to Rec.2100 inside moov only', () => {
  const box = (t, body) => { const b = new Uint8Array(8 + body.length); new DataView(b.buffer).setUint32(0, b.length); for (let i = 0; i < 4; i++) b[4 + i] = t.charCodeAt(i); b.set(body, 8); return b; };
  const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
  const colr = box('colr', new Uint8Array([110, 99, 108, 120, 0, 2, 0, 2, 0, 2, 0])); // 'nclx' unspecified
  const vpcc = box('vpcC', new Uint8Array([1, 0, 0, 0, 2, 40, 0xa0, 2, 2, 2, 0, 0]));
  const fakeMdat = box('mdat', new Uint8Array([0, 0, 0, 19, 99, 111, 108, 114, 110, 99, 108, 120, 0, 2, 0, 2, 0, 2, 0])); // 'colr' bytes in media data
  const file = cat(box('ftyp', new Uint8Array(8)), fakeMdat, box('moov', cat(colr, vpcc)));
  assert.equal(H.patchHdrBoxes(file, 'hlg'), 2);
  const dv = new DataView(file.buffer), m = file.length - colr.length - vpcc.length;
  assert.deepEqual([dv.getUint16(m + 12), dv.getUint16(m + 14), dv.getUint16(m + 16), file[m + 18]], [9, 18, 9, 0]);
  const v = m + colr.length; assert.deepEqual([...file.subarray(v + 15, v + 18)], [9, 18, 9]);
  assert.equal(dv.getUint16(16 + 8 + 14), 2, 'media data untouched');
});
