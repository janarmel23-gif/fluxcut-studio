// CPU versions of the WebGL effect passes in gl.js, used when the browser has no WebGL (no graphics card,
// GPU switched off after a driver crash, remote desktop…). Same maths as the shaders, so a 4K export looks
// the same on any computer — only slower. Pixels are unpremultiplied RGBA, like the GL path.
import { hexToRgb } from '../core/util.js';
import { curveTable } from './curves.js';
import { cstConfig, cstPixel } from './colorspace.js';
import { lutTable, squareToQuad, invert3, enhanceStep, enhanceClean } from './gl.js';

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const fract = (x) => x - Math.floor(x);
const hash = (x, y) => fract(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453);
const hueVec = (hue, amt) => { const a = (hue * Math.PI) / 180, m = amt / 100; return [Math.cos(a) * m, Math.cos(a - 2.094) * m, Math.cos(a + 2.094) * m]; };
const mix = (a, b, t) => a + (b - a) * t;

/** rgb (0–1) → [h (0–1), s, v] — the shader's rgb2hsv, written out. */
function rgb2hsv(r, g, b, out) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d > 1e-10) { if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4; h /= 6; if (h < 0) h += 1; }
  out[0] = h; out[1] = d / (mx + 1e-10); out[2] = mx; return out;
}
function hsv2rgb(h, s, v, out) {
  const f = (n) => { const k = fract(h + n / 3) * 6, p = Math.abs(k - 3) - 1; return v * mix(1, clamp01(p), s); };
  out[0] = f(3); out[1] = f(2); out[2] = f(1); return out;
}

/** Bilinear read of an RGBA (0–255) buffer at normalised uv, edge-clamped (GL LINEAR + CLAMP_TO_EDGE). */
function sampler(d, w, h) {
  return (u, v, out) => {
    const x = Math.min(w - 1, Math.max(0, u * w - 0.5)), y = Math.min(h - 1, Math.max(0, v * h - 0.5));
    const x0 = x | 0, y0 = y | 0, x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), fx = x - x0, fy = y - y0;
    const a = (y0 * w + x0) * 4, b = (y0 * w + x1) * 4, c = (y1 * w + x0) * 4, e = (y1 * w + x1) * 4;
    for (let k = 0; k < 4; k++) out[k] = mix(mix(d[a + k], d[b + k], fx), mix(d[c + k], d[e + k], fx), fy) / 255;
    return out;
  };
}

/** Per-pixel colour map: fn(r, g, b, a, x, y, out) with 0–1 floats, writes out[0..3]. */
function perPixel(src, dst, w, h, fn) {
  const o = [0, 0, 0, 0];
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
    fn(src[i] / 255, src[i + 1] / 255, src[i + 2] / 255, src[i + 3] / 255, x, y, o);
    dst[i] = o[0] * 255; dst[i + 1] = o[1] * 255; dst[i + 2] = o[2] * 255; dst[i + 3] = o[3] * 255; // Uint8ClampedArray clamps and rounds, like GL
  }
}

function depthSampler(p) {
  const dc = p.__depth; if (!dc) return null;
  const dd = (dc._ctx || dc.getContext('2d')).getImageData(0, 0, dc.width, dc.height).data, s = sampler(dd, dc.width, dc.height), t = [0, 0, 0, 0];
  return (u, v) => s(u, v, t)[0];
}

export function cpuPass(type, c, p, data, time = 0) {
  const w = c.width, h = c.height; if (!w || !h) return;
  const ctx = c._ctx || c.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, w, h), S = img.data, D = new Uint8ClampedArray(S.length);
  const at = sampler(S, w, h), tmp = [0, 0, 0, 0], hsv = [0, 0, 0], rgb = [0, 0, 0], asp = w / h;
  const U = (x) => (x + 0.5) / w, V = (y) => (y + 0.5) / h;
  switch (type) {
    case 'color': {
      const P = (k) => p[k] ?? 0, ex = Math.pow(2, P('exposure')), br = P('brightness') * 0.004, tr = 1 + P('temperature') * 0.0035, tb = 1 - P('temperature') * 0.0035, tg = 1 - P('tint') * 0.003;
      const sh = P('shadows') * 0.008, hi = P('highlights') * 0.006, lo = P('blacks') * -0.0025, wh = 1 + P('whites') * 0.004, ct = 1 + P('contrast') * 0.01, vib = P('vibrance') * 0.01, sat = P('saturation') * 0.01;
      perPixel(S, D, w, h, (r, g, b, a, x, y, o) => {
        r = (r * ex + br) * tr; g = (g * ex + br) * tg; b = (b * ex + br) * tb;
        let L = luma(r, g, b); const ks = sh * (1 - smooth(0, 0.5, L)), kh = hi * smooth(0.45, 1, L);
        r += r * ks + r * kh; g += g * ks + g * kh; b += b * ks + b * kh;
        r = mix(lo, wh, r); g = mix(lo, wh, g); b = mix(lo, wh, b);
        r = (r - 0.5) * ct + 0.5; g = (g - 0.5) * ct + 0.5; b = (b - 0.5) * ct + 0.5;
        L = luma(r, g, b); const s0 = Math.max(r, g, b) - Math.min(r, g, b), kv = 1 + vib * (1 - s0);
        r = mix(L, r, kv); g = mix(L, g, kv); b = mix(L, b, kv);
        L = luma(r, g, b); o[0] = mix(L, r, sat); o[1] = mix(L, g, sat); o[2] = mix(L, b, sat); o[3] = a;
      });
      break;
    }
    case 'wheels': {
      const lift = hueVec(p.liftHue, p.liftAmt), gam = hueVec(p.gammaHue, p.gammaAmt), gain = hueVec(p.gainHue, p.gainAmt), lL = p.liftLum / 100, gL = p.gammaLum / 100, hL = p.gainLum / 100;
      const off = hueVec(p.offsetHue ?? 0, p.offsetAmt ?? 0), oL = (p.offsetLum ?? 0) / 100;
      perPixel(S, D, w, h, (r, g, b, a, x, y, o) => {
        const L = luma(r, g, b), ws = 1 - smooth(0, 0.55, L), wh = smooth(0.45, 1, L), wm = Math.max(0, 1 - ws - wh);
        const add = (k, v) => v + lift[k] * ws * 0.35 + lL * ws * 0.25 + gam[k] * wm * 0.3 + gL * wm * 0.25 + gain[k] * wh * 0.3 + hL * wh * 0.3 + off[k] * 0.25 + oL * 0.25;
        o[0] = add(0, r); o[1] = add(1, g); o[2] = add(2, b); o[3] = a;
      });
      break;
    }
    case 'hsl': {
      const bands = ['red', 'yellow', 'green', 'cyan', 'blue', 'magenta'], H = bands.map((k) => p[k + 'H'] || 0), Sa = bands.map((k) => p[k + 'S'] || 0), Li = bands.map((k) => p[k + 'L'] || 0);
      perPixel(S, D, w, h, (r, g, b, a, x, y, o) => {
        rgb2hsv(r, g, b, hsv); const hh = hsv[0] * 6; let dh = 0, ds = 0, dl = 0;
        for (let i = 0; i < 6; i++) { let d = Math.abs(hh - i); d = Math.min(d, 6 - d); let k = Math.max(0, 1 - d); k = k * k * (3 - 2 * k); dh += H[i] * k; ds += Sa[i] * k; dl += Li[i] * k; }
        const s2 = clamp01(hsv[1] * (1 + ds * 0.01));
        hsv2rgb(fract(hsv[0] + dh / 360), s2, clamp01(hsv[2] * (1 + dl * 0.006 * s2)), rgb); o[0] = rgb[0]; o[1] = rgb[1]; o[2] = rgb[2]; o[3] = a;
      });
      break;
    }
    case 'lut': {
      const { size: N, table: T } = lutTable(data), k = (p.intensity ?? 100) / 100, M = N - 1;
      const tri = (r, g, b, ch) => {
        const fr = r * M, fg = g * M, fb = b * M, r0 = Math.floor(fr), g0 = Math.floor(fg), b0 = Math.floor(fb), r1 = Math.min(M, r0 + 1), g1 = Math.min(M, g0 + 1), b1 = Math.min(M, b0 + 1);
        const tr = fr - r0, tg = fg - g0, tb = fb - b0, q = (R, G, B) => T[(B * N * N + G * N + R) * 4 + ch];
        return mix(mix(mix(q(r0, g0, b0), q(r1, g0, b0), tr), mix(q(r0, g1, b0), q(r1, g1, b0), tr), tg), mix(mix(q(r0, g0, b1), q(r1, g0, b1), tr), mix(q(r0, g1, b1), q(r1, g1, b1), tr), tg), tb) / 255;
      };
      perPixel(S, D, w, h, (r, g, b, a, x, y, o) => { const cr = clamp01(r), cg = clamp01(g), cb = clamp01(b); o[0] = mix(r, tri(cr, cg, cb, 0), k); o[1] = mix(g, tri(cr, cg, cb, 1), k); o[2] = mix(b, tri(cr, cg, cb, 2), k); o[3] = a; });
      break;
    }
    case 'chromaKey': {
      const key = hexToRgb(data.color || '#00ff00').map((x) => x / 255), sim = (p.similarity / 100) * 0.4, sm = (p.smoothness / 100) * 0.3, sp = 0.0001 + (1 - p.spill / 100) * 0.3;
      const ku = -0.169 * key[0] - 0.331 * key[1] + 0.5 * key[2], kv = 0.5 * key[0] - 0.419 * key[1] - 0.081 * key[2];
      perPixel(S, D, w, h, (r, g, b, a, x, y, o) => {
        const d = Math.hypot(-0.169 * r - 0.331 * g + 0.5 * b - ku, 0.5 * r - 0.419 * g - 0.081 * b - kv);
        const al = smooth(sim, sim + sm + 0.0001, d), s = Math.pow(clamp01((d - sim) / Math.max(sp, 0.0001)), 1.5), L = luma(r, g, b);
        o[0] = mix(L, r, s); o[1] = mix(L, g, s); o[2] = mix(L, b, s); o[3] = a * al;
      });
      break;
    }
    case 'cst': {
      const k = cstConfig(data, p);
      perPixel(S, D, w, h, (r, g, b, a, x, y, o) => { const q = cstPixel(r, g, b, k); o[0] = q[0]; o[1] = q[1]; o[2] = q[2]; o[3] = a; });
      break;
    }
    case 'sharpen': {
      const k = p.amount * 0.01, I = (x, y) => (Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))) * 4;
      for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
        const l = I(x - 1, y), r = I(x + 1, y), u = I(x, y - 1), d = I(x, y + 1);
        for (let ch = 0; ch < 3; ch++) D[i + ch] = S[i + ch] + (S[i + ch] * 4 - S[l + ch] - S[r + ch] - S[u + ch] - S[d + ch]) * k;
        D[i + 3] = S[i + 3];
      }
      break;
    }
    case 'enhanceClean': { // bilateral 5×5, taps rounded to whole pixels
      const st = enhanceStep(p, data, enhanceClean(p).k), s = p.clean / 100, sig = 0.025 + 0.11 * s, is2 = 1 / (2 * sig * sig), mixK = Math.min(1, s * 1.25);
      const offs = []; for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) offs.push([Math.round(i * st), Math.round(j * st), Math.exp(-(i * i + j * j) * 0.22)]);
      for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
        const r0 = S[i] / 255, g0 = S[i + 1] / 255, b0 = S[i + 2] / 255; let ar = 0, ag = 0, ab = 0, ws = 0;
        for (const [ox, oy, sw] of offs) {
          const k = (Math.min(h - 1, Math.max(0, y + oy)) * w + Math.min(w - 1, Math.max(0, x + ox))) * 4;
          const r = S[k] / 255, g = S[k + 1] / 255, b = S[k + 2] / 255, dr = r - r0, dg = g - g0, db = b - b0;
          const wt = sw * Math.exp(-(dr * dr + dg * dg + db * db) * is2) * (S[k + 3] / 255 + 0.002); ar += r * wt; ag += g * wt; ab += b * wt; ws += wt;
        }
        ws = Math.max(ws, 1e-5); D[i] = mix(r0, ar / ws, mixK) * 255; D[i + 1] = mix(g0, ag / ws, mixK) * 255; D[i + 2] = mix(b0, ab / ws, mixK) * 255; D[i + 3] = S[i + 3];
      }
      break;
    }
    case 'enhanceSharp': { // CAS, cross taps
      const st = Math.max(1, Math.round(enhanceStep(p, data, 0.5))), pk = -1 / mix(8, 4.2, clamp01(p.detail / 100));
      const I = (x, y) => (Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))) * 4;
      for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
        const u = I(x, y - st), l = I(x - st, y), r = I(x + st, y), dn = I(x, y + st);
        for (let ch = 0; ch < 3; ch++) {
          const e = S[i + ch] / 255, b = S[u + ch] / 255, d = S[l + ch] / 255, f = S[r + ch] / 255, hh = S[dn + ch] / 255;
          const mn = Math.min(b, d, e, f, hh), mx = Math.max(b, d, e, f, hh), amp = Math.sqrt(clamp01(Math.min(mn, 1 - mx) / Math.max(mx, 1e-4))), wt = amp * pk;
          D[i + ch] = ((b + d + f + hh) * wt + e) / (1 + 4 * wt) * 255;
        }
        D[i + 3] = S[i + 3];
      }
      break;
    }
    case 'vignette': {
      const am = p.amount / 100, sz = 0.2 + (p.size / 100) * 0.9, sf = 0.05 + p.softness / 100;
      perPixel(S, D, w, h, (r, g, b, a, x, y, o) => {
        const m = smooth(sz, sz + sf, Math.hypot((U(x) - 0.5) * asp, V(y) - 0.5) / 0.85);
        if (am > 0) { const k = 1 - m * am; o[0] = r * k; o[1] = g * k; o[2] = b * k; } else { const k = m * -am; o[0] = mix(r, 1, k); o[1] = mix(g, 1, k); o[2] = mix(b, 1, k); }
        o[3] = a;
      });
      break;
    }
    case 'grain': {
      const am = (p.amount / 100) * 0.5, sz = Math.max(0.0001, p.size), off = fract(time * 7.31) * 100;
      perPixel(S, D, w, h, (r, g, b, a, x, y, o) => {
        const n = (hash(Math.floor((U(x) * w) / sz) + off, Math.floor((V(y) * h) / sz) + off) - 0.5) * am * (0.6 - Math.abs(luma(r, g, b) - 0.5));
        o[0] = r + n; o[1] = g + n; o[2] = b + n; o[3] = a;
      });
      break;
    }
    case 'glitch': {
      const t = Math.floor(time * p.speed), sp = p.amount * 0.0008, A = [0, 0, 0, 0], B = [0, 0, 0, 0], C = [0, 0, 0, 0];
      for (let y = 0, i = 0; y < h; y++) {
        const v = V(y), band = Math.floor(v * 24), off = hash(band, t) > 0.75 ? (hash(t, band * 3.1) - 0.5) * p.amount * 0.004 * 20 : 0;
        for (let x = 0; x < w; x++, i += 4) {
          const u = U(x) + off; at(u + sp, v, A); at(u, v, B); at(u - sp, v, C);
          D[i] = A[0] * 255; D[i + 1] = B[1] * 255; D[i + 2] = C[2] * 255; D[i + 3] = Math.max(A[3], B[3], C[3]) * 255;
        }
      }
      break;
    }
    case 'spotlight': {
      const cx = p.x / 100, cy = p.y / 100, rad = p.radius / 100, fe = Math.max(0.001, p.feather / 100), dim = p.dim / 100;
      perPixel(S, D, w, h, (r, g, b, a, x, y, o) => { const k = 1 - dim * smooth(rad, rad + fe, Math.hypot((U(x) - cx) * asp, V(y) - cy)); o[0] = r * k; o[1] = g * k; o[2] = b * k; o[3] = a; });
      break;
    }
    case 'magnifier': {
      const cx = p.x / 100, cy = p.y / 100, rad = p.radius / 100, zoom = Math.max(1, p.zoom), bd = p.border / 720;
      if (rad < 0.002) return;
      const cur = [0, 0, 0, 0];
      perPixel(S, D, w, h, (r, g, b, a, x, y, o) => {
        const u = U(x), v = V(y), rr = Math.hypot((u - cx) * asp, v - cy);
        let s0 = cur; if (rr < rad) s0 = at(cx + (u - cx) / zoom, cy + (v - cy) / zoom, tmp); else { cur[0] = r; cur[1] = g; cur[2] = b; cur[3] = a; }
        const edge = bd > 0 ? smooth(rad - bd, rad - bd * 0.4, rr) * (1 - smooth(rad, rad + bd * 0.3, rr)) : 0;
        const shadow = (rr >= rad ? 1 : 0) * (1 - smooth(rad, rad + 0.04, rr)) * 0.45;
        for (let k = 0; k < 3; k++) o[k] = mix(s0[k] * (1 - shadow), 1, edge); o[3] = Math.max(s0[3], edge);
      });
      break;
    }
    case 'curves': {
      const T = curveTable(data.curves || undefined), k = (p.amount ?? 100) / 100;
      const cv = (row, x) => { const f = clamp01(x) * 255, i0 = Math.floor(f), i1 = Math.min(255, i0 + 1); return mix(T[(row * 256 + i0) * 4], T[(row * 256 + i1) * 4], f - i0) / 255; };
      perPixel(S, D, w, h, (r, g, b, a, x, y, o) => {
        const cr = cv(1, cv(0, clamp01(r))), cg = cv(2, cv(0, clamp01(g))), cb = cv(3, cv(0, clamp01(b)));
        rgb2hsv(cr, cg, cb, hsv); const L = luma(cr, cg, cb);
        const hh = cv(4, hsv[0]) - 0.5, hs = cv(5, hsv[0]) * 2, hl = cv(6, hsv[0]) - 0.5, ls = cv(7, L) * 2;
        hsv2rgb(fract(hsv[0] + hh), clamp01(hsv[1] * hs * ls), clamp01(hsv[2] * (1 + hl * 2 * hsv[1])), rgb);
        o[0] = mix(r, rgb[0], k); o[1] = mix(g, rgb[1], k); o[2] = mix(b, rgb[2], k); o[3] = a;
      });
      break;
    }
    case 'qualifier': {
      const hc = (((p.hue % 360) + 360) % 360) / 360, hw = p.hueWidth / 720, smin = p.satMin / 100, smax = p.satMax / 100, lmin = p.lumMin / 100, lmax = p.lumMax / 100, soft = (p.softness / 100) * 0.25;
      const hueShift = p.hueShift / 360, satAdj = p.saturation / 100, lumAdj = 1 + p.lightness / 100, expo = Math.pow(2, p.exposure), outSat = p.outsideSat / 100;
      const band = (x, lo, hi, s) => smooth(lo - s - 0.0001, lo, x) * (1 - smooth(hi, hi + s + 0.0001, x));
      perPixel(S, D, w, h, (r, g, b, a, x, y, o) => {
        rgb2hsv(r, g, b, hsv); const L = luma(r, g, b); let dh = Math.abs(hsv[0] - hc); dh = Math.min(dh, 1 - dh);
        let m = (1 - smooth(hw, hw + soft + 0.0001, dh)) * band(hsv[1], smin, smax, soft) * band(L, lmin, lmax, soft);
        if (data.invert) m = 1 - m;
        if (data.showMatte) { o[0] = o[1] = o[2] = m; o[3] = a; return; }
        hsv2rgb(fract(hsv[0] + hueShift), clamp01(hsv[1] * satAdj), clamp01(hsv[2] * lumAdj), rgb);
        o[0] = mix(mix(L, r, outSat), clamp01(rgb[0] * expo), m); o[1] = mix(mix(L, g, outSat), clamp01(rgb[1] * expo), m); o[2] = mix(mix(L, b, outSat), clamp01(rgb[2] * expo), m); o[3] = a;
      });
      break;
    }
    case 'cornerPin': {
      const H = invert3(squareToQuad([[p.tlX / 100, p.tlY / 100], [p.trX / 100, p.trY / 100], [p.brX / 100, p.brY / 100], [p.blX / 100, p.blY / 100]]));
      for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
        const u = U(x), v = V(y), qz = H[6] * u + H[7] * v + H[8];
        if (qz <= 0) { D[i] = D[i + 1] = D[i + 2] = D[i + 3] = 0; continue; }
        const tx = (H[0] * u + H[1] * v + H[2]) / qz, ty = (H[3] * u + H[4] * v + H[5]) / qz, e = Math.min(tx, ty, 1 - tx, 1 - ty);
        if (e < -0.002) { D[i] = D[i + 1] = D[i + 2] = D[i + 3] = 0; continue; }
        at(clamp01(tx), clamp01(ty), tmp); D[i] = tmp[0] * 255; D[i + 1] = tmp[1] * 255; D[i + 2] = tmp[2] * 255; D[i + 3] = tmp[3] * smooth(-0.002, 0.002, e) * 255;
      }
      break;
    }
    case 'lumaKey': {
      const inv = !!p.invert;
      perPixel(S, D, w, h, (r, g, b, a, x, y, o) => { let l = luma(r, g, b); if (inv) l = 1 - l; o[0] = r; o[1] = g; o[2] = b; o[3] = a * l; });
      break;
    }
    case 'depthFog': {
      const dep = depthSampler(p); if (!dep) return;
      const fc = hexToRgb(data.color || '#c8d2dc').map((x) => x / 255), st = p.start / 100, en = p.end / 100, den = p.density / 100;
      perPixel(S, D, w, h, (r, g, b, a, x, y, o) => { const f = smooth(st, en + 0.0001, 1 - dep(U(x), V(y))) * den; o[0] = mix(r, fc[0], f); o[1] = mix(g, fc[1], f); o[2] = mix(b, fc[2], f); o[3] = a; });
      break;
    }
    case 'parallax': {
      const dep = depthSampler(p); if (!dep) return;
      const an = (p.angle * Math.PI) / 180, ph = Math.sin(2 * Math.PI * (p.speed || 0) * time + (p.phase || 0)), sx = Math.cos(an) * (p.amount / 100) * ph, sy = Math.sin(an) * (p.amount / 100) * ph, zoom = 1 + p.zoom / 100, focus = p.focus / 100;
      for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
        const px = (U(x) - 0.5) / zoom + 0.5, py = (V(y) - 0.5) / zoom + 0.5; let qx = px, qy = py;
        for (let k = 0; k < 4; k++) { const d = dep(qx, qy); qx = px - sx * (d - focus); qy = py - sy * (d - focus); }
        at(clamp01(qx), clamp01(qy), tmp); D[i] = tmp[0] * 255; D[i + 1] = tmp[1] * 255; D[i + 2] = tmp[2] * 255; D[i + 3] = tmp[3] * 255;
      }
      break;
    }
    case 'depthBlur': {
      const dep = depthSampler(p); if (!dep) return;
      const focus = p.focus / 100, range = Math.max(0.01, p.range / 100), amount = p.amount * (p.__pxScale || 1);
      const taps = Array.from({ length: 32 }, (_, i) => { const a = i * 2.39996, r = Math.sqrt((i + 0.5) / 32); return [Math.cos(a) * r, Math.sin(a) * r]; });
      for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
        const u = U(x), v = V(y), d = dep(u, v), coc = clamp01(Math.abs(d - focus) / Math.max(range, 0.001)) * amount;
        if (coc < 0.25) { D[i] = S[i]; D[i + 1] = S[i + 1]; D[i + 2] = S[i + 2]; D[i + 3] = S[i + 3]; continue; } // under a pixel: unchanged
        let r = 0, g = 0, b = 0, al = 0, ws = 0; const near = focus - d >= 0 ? 1 : 0;
        for (const [ox, oy] of taps) {
          const uu = u + (ox * coc) / w, vv = v + (oy * coc) / h, wt = 1 - smooth(0, 0.25, (d - dep(uu, vv)) * near);
          at(uu, vv, tmp); r += tmp[0] * wt; g += tmp[1] * wt; b += tmp[2] * wt; al += tmp[3] * wt; ws += wt;
        }
        if (ws > 0) { D[i] = (r / ws) * 255; D[i + 1] = (g / ws) * 255; D[i + 2] = (b / ws) * 255; D[i + 3] = (al / ws) * 255; } else { D[i] = S[i]; D[i + 1] = S[i + 1]; D[i + 2] = S[i + 2]; D[i + 3] = S[i + 3]; }
      }
      break;
    }
    default: return;
  }
  img.data.set(D); ctx.putImageData(img, 0, 0);
}
