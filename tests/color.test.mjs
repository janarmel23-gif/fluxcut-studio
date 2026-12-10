// Color management math (colorspace.js): transfer curves at published reference points, gamut matrices,
// tone mapping, and the CPU path of the Color Space Transform effect.
import test from 'node:test';
import assert from 'node:assert/strict';
const C = await import('../js/engine/colorspace.js');
const near = (a, b, eps, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} ${a} ≈ ${b}`);

test('PQ (SMPTE ST 2084) reference points', () => {
  near(C.pqToNits(0), 0, 1e-6, '0'); near(C.pqToNits(1), 10000, 0.5, 'peak');
  near(C.pqToNits(0.5081), 100, 0.5, '100 nits'); near(C.pqToNits(0.5806), 203, 1, 'reference white');
});
test('HLG (BT.2100): inverse OETF and 75% signal = 203-nit reference white on a 1000-nit display', () => {
  near(C.hlgToLinear(0.5), 1 / 12, 1e-6, 'knee'); near(C.hlgToLinear(1), 1, 1e-3, 'peak');
  const E = C.hlgToLinear(0.75), nits = 1000 * Math.pow(E, 0.2) * E; near(nits, 203, 2, 'ref white');
});
test('camera log curves put 18% grey where the makers say', () => {
  near(C.slog3ToLinear((420 - 64) / 876), 0.18, 0.002, 'S-Log3 code 420');
  near(C.vlogToLinear((433 - 64) / 876), 0.18, 0.003, 'V-Log code 433');
  near(C.clog3ToLinear(0.343), 0.18, 0.003, 'Canon Log 3 at 34.3%');
  const ap = 0.08550479 * Math.log2(0.18 + 0.00964052) + 0.69336945; near(C.appleLogToLinear(ap), 0.18, 1e-6, 'Apple Log');
  for (const f of [C.slog3ToLinear, C.vlogToLinear, C.clog3ToLinear, C.appleLogToLinear]) { let prev = -1; for (let x = 0; x <= 1; x += 0.01) { const v = f(x); assert.ok(v >= prev - 1e-9, `${f.name} rises at ${x}`); prev = v; } }
});
test('gamut matrices: BT.2020 → BT.709 matches the published matrix; white stays white', () => {
  const m = C.gamutTo709('rec2020');
  const ref = [1.6605, -0.5876, -0.0728, -0.1246, 1.1329, -0.0083, -0.0182, -0.1006, 1.1187];
  m.forEach((v, i) => near(v, ref[i], 2e-3, `m[${i}]`));
  for (const g of ['rec2020', 'sgamut3cine', 'vgamut', 'cinema']) { const M = C.gamutTo709(g); for (let r = 0; r < 3; r++) near(M[r * 3] + M[r * 3 + 1] + M[r * 3 + 2], 1, 1e-6, `${g} row ${r}`); }
  const id = C.gamutTo709('rec709'); assert.deepEqual(id, [1, 0, 0, 0, 1, 0, 0, 0, 1]);
});
test('tone maps: rising, capped at 1, mid grey kept near 18%', () => {
  for (const tm of [0, 1, 2]) { let prev = -1; for (let x = 0; x < 20; x += 0.05) { const y = C.toneMap(x, tm, 6); assert.ok(y >= prev - 1e-9 && y <= 1, `tm ${tm} at ${x}`); prev = y; } }
  near(C.toneMap(0.18, 0), 0.2, 0.03, 'filmic mid grey'); near(C.toneMap(0.18, 2), 0.18, 1e-9, 'clip');
});
test('Color Space Transform per pixel', () => {
  // Rec.709 source with no changes is (almost) a pass-through
  const id = C.cstConfig({ source: 'rec709' }, { exposure: 0, saturation: 100 });
  for (const v of [0, 0.2, 0.5, 0.9]) C.cstPixel(v, v, v, id).forEach((o) => near(o, v, 1e-6, 'passthrough'));
  // greys stay grey for every source; HLG reference white lands near SDR white
  for (const source of Object.keys(C.CST_SOURCES)) {
    const k = C.cstConfig({ source, tonemap: 'filmic' }, { exposure: 0, saturation: 100 });
    for (const v of [0.1, 0.4, 0.75]) { const [r, g, b] = C.cstPixel(v, v, v, k); near(r, g, 2e-4, `${source} grey r/g`); near(g, b, 2e-4, `${source} grey g/b`); }
  }
  const [w] = C.cstPixel(0.75, 0.75, 0.75, C.cstConfig({ source: 'hlg', tonemap: 'filmic' }, {}));
  assert.ok(w > 0.8 && w < 0.95, `HLG reference white → ${w}`);
  // log mid grey → a normal mid tone, not the washed-out raw signal
  const [g] = C.cstPixel(0.406, 0.406, 0.406, C.cstConfig({ source: 'slog3', tonemap: 'filmic' }, {}));
  assert.ok(g > 0.42 && g < 0.55, `S-Log3 grey → ${g}`);
  // exposure +1 brightens, saturation 0 makes colour grey
  const k0 = C.cstConfig({ source: 'slog3' }, { exposure: 0 }), k1 = C.cstConfig({ source: 'slog3' }, { exposure: 1 });
  assert.ok(C.cstPixel(0.4, 0.4, 0.4, k1)[0] > C.cstPixel(0.4, 0.4, 0.4, k0)[0]);
  const [r0, g0, b0] = C.cstPixel(0.6, 0.3, 0.2, C.cstConfig({ source: 'vlog' }, { saturation: 0 })); near(r0, g0, 2e-4); near(g0, b0, 2e-4);
});
test('detection: transfer codes and flat-picture score', () => {
  assert.equal(C.sourceFromCodes({ transfer: 18, primaries: 9 }), 'hlg');
  assert.equal(C.sourceFromCodes({ transfer: 16, primaries: 9 }), 'pq');
  assert.equal(C.sourceFromCodes({ transfer: 1, primaries: 1 }), null);
  const img = (fn) => { const d = new Uint8ClampedArray(64 * 64 * 4); for (let i = 0; i < 64 * 64; i++) { const [r, g, b] = fn(i / (64 * 64)); d.set([r, g, b, 255], i * 4); } return d; };
  const normal = C.flatness(img((t) => [t * 255, t * 230, Math.min(255, t * 160 + (t > 0.5 ? 90 : 0))]));
  const flat = C.flatness(img((t) => [90 + t * 80, 92 + t * 75, 95 + t * 70]));
  assert.ok(normal < 0.3, `normal picture ${normal}`); assert.ok(flat > 0.6, `log-like picture ${flat}`);
});
