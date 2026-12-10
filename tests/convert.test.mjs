// Pro-codec converter helpers (the FFmpeg run itself needs a browser and is checked there).
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './helpers/dom.mjs';
installDom();
const C = await import('../js/engine/convert.js');
const { kindOf } = await import('../js/engine/media.js');

test('pro and broadcast video files are recognised as video', () => {
  for (const n of ['a.mov', 'b.mxf', 'c.avi', 'd.mts', 'e.m2ts', 'f.mpg', 'g.wmv', 'h.dv', 'i.r3d', 'j.braw']) assert.equal(kindOf({ name: n, type: '' }), 'video', n);
  assert.equal(kindOf({ name: 'code.ts', type: '' }), null, 'TypeScript files are not videos');
});
test('camera RAW is refused, broadcast containers go straight to the converter', () => {
  assert.ok(C.RAW_VIDEO.test('clip.R3D') && C.RAW_VIDEO.test('a.braw') && !C.RAW_VIDEO.test('a.mov'));
  assert.ok(C.needsConverterExt('x.mxf') && C.needsConverterExt('y.AVI') && !C.needsConverterExt('z.mov') && !C.needsConverterExt('z.mp4'));
});
test('converter arguments: H.264 + AAC MP4, 1080p cap unless full resolution', () => {
  const a = C.convertArgs(); const s = a.join(' ');
  assert.ok(s.includes('-c:v libx264') && s.includes('-c:a aac') && s.includes('+faststart') && a.at(-1) === '/out.mp4');
  assert.ok(s.includes('min(1920,iw)') && s.includes('format=yuv420p'));
  assert.ok(!C.convertArgs({ fullRes: true }).join(' ').includes('min(1920'));
  assert.ok(a.includes('0:a:0?'), 'files without sound still convert');
  assert.equal(C.convertedName('Interview A.MXF'), 'Interview A (converted).mp4');
});
