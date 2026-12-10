// WGSL sources for the WebGPU renderer. Effect shaders are line-by-line ports of engine/gl.js (and of the
// per-pixel effects in fxPack.js), so the GPU and Canvas paths draw the same picture.
// Kept as JS strings (not .wgsl files) so the app stays zero-build and loads them with the module.
//
// Conventions: uv (0,0) = top-left. Effect passes read and write UNpremultiplied colour; the frame being built
// (and full-frame layers) is premultiplied, like a 2D canvas. Effect params arrive as floats P(0..47).

export const FULLSCREEN_VS = /* wgsl */`
struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> VO {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o: VO; o.pos = vec4f(p[i], 0.0, 1.0); o.uv = vec2f(p[i].x * 0.5 + 0.5, 0.5 - p[i].y * 0.5); return o;
}`;

const HEAD = /* wgsl */`
struct U { res: vec2f, time: f32, k: f32, p: array<vec4f, 12> }
@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var<uniform> u: U;
fn P(i: u32) -> f32 { return u.p[i / 4u][i % 4u]; }
fn S(q: vec2f) -> vec4f { return textureSampleLevel(src, samp, q, 0.0); }
fn luma(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
fn sat3(c: vec3f) -> vec3f { return clamp(c, vec3f(0.0), vec3f(1.0)); }
fn rgb2hsv(c: vec3f) -> vec3f {
  let K = vec4f(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  let p = mix(vec4f(c.b, c.g, K.w, K.z), vec4f(c.g, c.b, K.x, K.y), step(c.b, c.g));
  let q = mix(vec4f(p.x, p.y, p.w, c.r), vec4f(c.r, p.y, p.z, p.x), step(p.x, c.r));
  let d = q.x - min(q.w, q.y); let e = 1.0e-10;
  return vec3f(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
}
fn hsv2rgb(c: vec3f) -> vec3f {
  let K = vec4f(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
  let p = abs(fract(vec3f(c.x) + K.xyz) * 6.0 - vec3f(K.w));
  return c.z * mix(vec3f(K.x), clamp(p - vec3f(K.x), vec3f(0.0), vec3f(1.0)), c.y);
}
fn hash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(12.9898, 78.233))) * 43758.5453); }
`;
const AUX2D = `@group(0) @binding(3) var aux: texture_2d<f32>;\n`;
const AUX3D = `@group(0) @binding(3) var aux3: texture_3d<f32>;\n`;

const BLUR = /* wgsl */`fn blur1(uv: vec2f, dir: vec2f) -> vec4f {
  let sg = max(P(0), 0.01); let n = min(i32(ceil(sg * 3.0)), 96); var acc = vec4f(0.0); var ws = 0.0;
  for (var i = -n; i <= n; i++) { let q = uv + dir * f32(i); let w = exp(-f32(i * i) / (2.0 * sg * sg)); ws += w;
    if (q.x >= 0.0 && q.y >= 0.0 && q.x <= 1.0 && q.y <= 1.0) { let v = S(q); acc += vec4f(v.rgb * v.a, v.a) * w; } }
  acc /= ws; if (acc.a <= 0.0001) { return vec4f(0.0); } return vec4f(acc.rgb / acc.a, acc.a);
}
`;
const fs = (body, extra = '') => `${extra}@fragment fn fs(@location(0) uv: vec2f) -> @location(0) vec4f {\n${body}\n}`;

/** name → { code, aux: null | '2d' | '3d' } */
const FX = {
  // crop / resample a premultiplied source into a working texture, unpremultiplied. P: uv rect x0 y0 x1 y1
  ingest: fs(`let q = mix(vec2f(P(0), P(1)), vec2f(P(2), P(3)), uv); let v = S(q);
    if (v.a <= 0.0001) { return vec4f(0.0); } return vec4f(v.rgb / v.a, v.a);`),
  color: fs(`let s = S(uv); var c = s.rgb;
    c *= pow(2.0, P(0)); c += vec3f(P(10) * 0.004);
    c.r *= 1.0 + P(6) * 0.0035; c.b *= 1.0 - P(6) * 0.0035; c.g *= 1.0 - P(7) * 0.003;
    var L = luma(c);
    c += c * P(3) * 0.008 * (1.0 - smoothstep(0.0, 0.5, L));
    c += c * P(2) * 0.006 * smoothstep(0.45, 1.0, L);
    c = mix(vec3f(P(5) * -0.0025), vec3f(1.0 + P(4) * 0.004), c);
    c = (c - vec3f(0.5)) * (1.0 + P(1) * 0.01) + vec3f(0.5);
    L = luma(c);
    let sat = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
    c = mix(vec3f(L), c, 1.0 + P(8) * 0.01 * (1.0 - sat));
    c = mix(vec3f(luma(c)), c, P(9) * 0.01);
    return vec4f(sat3(c), s.a);`),
  // lift / gamma / gain [rgb] + master, and offset [rgb] + master (P12..15)
  wheels: fs(`let s = S(uv); var c = s.rgb; let L = luma(c);
    let ws = 1.0 - smoothstep(0.0, 0.55, L); let wh = smoothstep(0.45, 1.0, L); let wm = max(1.0 - ws - wh, 0.0);
    c += vec3f(P(0), P(1), P(2)) * ws * 0.35 + vec3f(P(9) * ws * 0.25);
    c += vec3f(P(3), P(4), P(5)) * wm * 0.30 + vec3f(P(10) * wm * 0.25);
    c += vec3f(P(6), P(7), P(8)) * wh * 0.30 + vec3f(P(11) * wh * 0.30);
    c += vec3f(P(12), P(13), P(14)) * 0.25 + vec3f(P(15) * 0.25);
    return vec4f(sat3(c), s.a);`),
  hsl: fs(`let s = S(uv); var hsv = rgb2hsv(s.rgb); let h = hsv.x * 6.0;
    var dh = 0.0; var ds = 0.0; var dl = 0.0;
    for (var i = 0u; i < 6u; i++) { var d = abs(h - f32(i)); d = min(d, 6.0 - d); var w = max(0.0, 1.0 - d); w = w * w * (3.0 - 2.0 * w);
      dh += P(i) * w; ds += P(6u + i) * w; dl += P(12u + i) * w; }
    hsv.x = fract(hsv.x + dh / 360.0); hsv.y = clamp(hsv.y * (1.0 + ds * 0.01), 0.0, 1.0); hsv.z = clamp(hsv.z * (1.0 + dl * 0.006 * hsv.y), 0.0, 1.0);
    return vec4f(hsv2rgb(hsv), s.a);`),
  lut: fs(`let s = S(uv); let n = P(0); let q = (sat3(s.rgb) * (n - 1.0) + vec3f(0.5)) / n;
    let g = textureSampleLevel(aux3, samp, q, 0.0).rgb; return vec4f(mix(s.rgb, g, P(1)), s.a);`, AUX3D),
  chromaKey: fs(`let s = S(uv); let d = distance(uvc(s.rgb), uvc(vec3f(P(0), P(1), P(2))));
    let a = smoothstep(P(3), P(3) + P(4) + 0.0001, d);
    let sp = pow(clamp((d - P(3)) / max(P(5), 0.0001), 0.0, 1.0), 1.5);
    return vec4f(mix(vec3f(luma(s.rgb)), s.rgb, sp), s.a * a);`,
  `fn uvc(c: vec3f) -> vec2f { return vec2f(-0.169 * c.r - 0.331 * c.g + 0.5 * c.b, 0.5 * c.r - 0.419 * c.g - 0.081 * c.b); }\n`),
  curves: fs(`let s = S(uv); var c = sat3(s.rgb);
    c = vec3f(cv(1.0, cv(0.0, c.r)), cv(2.0, cv(0.0, c.g)), cv(3.0, cv(0.0, c.b)));
    var hsv = rgb2hsv(c); let L = luma(c);
    let hh = cv(4.0, hsv.x) - 0.5; let hs = cv(5.0, hsv.x) * 2.0; let hl = cv(6.0, hsv.x) - 0.5; let ls = cv(7.0, L) * 2.0;
    hsv.x = fract(hsv.x + hh); hsv.z = clamp(hsv.z * (1.0 + hl * 2.0 * hsv.y), 0.0, 1.0); hsv.y = clamp(hsv.y * hs * ls, 0.0, 1.0);
    return vec4f(mix(s.rgb, hsv2rgb(hsv), P(0)), s.a);`,
  AUX2D + `fn cv(row: f32, x: f32) -> f32 { return textureSampleLevel(aux, samp, vec2f((clamp(x, 0.0, 1.0) * 255.0 + 0.5) / 256.0, (row + 0.5) / 8.0), 0.0).r; }\n`),
  qualifier: fs(`let s = S(uv); let hsv = rgb2hsv(s.rgb); let L = luma(s.rgb);
    var dh = abs(hsv.x - P(0)); dh = min(dh, 1.0 - dh);
    var m = (1.0 - smoothstep(P(1), P(1) + P(6) + 0.0001, dh)) * band(hsv.y, P(2), P(3), P(6)) * band(L, P(4), P(5), P(6));
    if (P(8) > 0.5) { m = 1.0 - m; }
    if (P(7) > 0.5) { return vec4f(vec3f(m), s.a); }
    var h2 = hsv; h2.x = fract(h2.x + P(9)); h2.y = clamp(h2.y * P(10), 0.0, 1.0); h2.z = clamp(h2.z * P(11), 0.0, 1.0);
    let inside = sat3(hsv2rgb(h2) * pow(2.0, P(12)));
    let outside = mix(vec3f(L), s.rgb, P(13));
    return vec4f(mix(outside, inside, m), s.a);`,
  `fn band(x: f32, lo: f32, hi: f32, s: f32) -> f32 { return smoothstep(lo - s - 0.0001, lo, x) * (1.0 - smoothstep(hi, hi + s + 0.0001, x)); }\n`),
  cornerPin: fs(`let H = mat3x3f(vec3f(P(0), P(1), P(2)), vec3f(P(3), P(4), P(5)), vec3f(P(6), P(7), P(8)));
    let q = H * vec3f(uv, 1.0); if (q.z <= 0.0) { return vec4f(0.0); }
    let t = q.xy / q.z; let e = min(min(t.x, t.y), min(1.0 - t.x, 1.0 - t.y));
    if (e < -0.002) { return vec4f(0.0); }
    var c = S(clamp(t, vec2f(0.0), vec2f(1.0))); c.a *= smoothstep(-0.002, 0.002, e); return c;`),
  sharpen: fs(`let px = 1.0 / u.res; let s = S(uv);
    let b = S(uv + vec2f(px.x, 0.0)).rgb + S(uv - vec2f(px.x, 0.0)).rgb + S(uv + vec2f(0.0, px.y)).rgb + S(uv - vec2f(0.0, px.y)).rgb;
    return vec4f(sat3(s.rgb + (s.rgb * 4.0 - b) * P(0) * 0.01), s.a);`),
  enhanceClean: fs(`let px = P(1) / u.res; let c0 = S(uv); let sig = 0.025 + 0.11 * P(0); let is2 = 1.0 / (2.0 * sig * sig);
    var acc = vec3f(0.0); var ws = 0.0;
    for (var j = -2; j <= 2; j++) { for (var i = -2; i <= 2; i++) { let o = vec2f(f32(i), f32(j)); let s = S(uv + o * px); let d = s.rgb - c0.rgb;
      let w = exp(-dot(o, o) * 0.22 - dot(d, d) * is2) * (s.a + 0.002); acc += s.rgb * w; ws += w; } }
    return vec4f(mix(c0.rgb, acc / max(ws, 1e-5), clamp(P(0) * 1.25, 0.0, 1.0)), c0.a);`),
  enhanceSharp: fs(`let px = P(1) / u.res; let e4 = S(uv); let e = e4.rgb;
    let b = S(uv - vec2f(0.0, px.y)).rgb; let d = S(uv - vec2f(px.x, 0.0)).rgb; let f = S(uv + vec2f(px.x, 0.0)).rgb; let hh = S(uv + vec2f(0.0, px.y)).rgb;
    let mn = min(min(min(d, e), min(f, b)), hh); let mx = max(max(max(d, e), max(f, b)), hh);
    let amp = sqrt(clamp(min(mn, vec3f(1.0) - mx) / max(mx, vec3f(1e-4)), vec3f(0.0), vec3f(1.0)));
    let w = amp * (-1.0 / mix(8.0, 4.2, clamp(P(0), 0.0, 1.0)));
    let r = (b * w + d * w + f * w + hh * w + e) / (vec3f(1.0) + 4.0 * w);
    return vec4f(sat3(r), e4.a);`),
  vignette: fs(`let s = S(uv); let d = (uv - vec2f(0.5)) * vec2f(u.res.x / u.res.y, 1.0); let r = length(d) / 0.85;
    let m = smoothstep(P(1), P(1) + P(2), r);
    var c = mix(s.rgb, vec3f(1.0), m * -P(0)); if (P(0) > 0.0) { c = s.rgb * (1.0 - m * P(0)); }
    return vec4f(c, s.a);`),
  grain: fs(`let s = S(uv); let p = floor(uv * u.res / P(1)); let n = hash(p + fract(u.time * 7.31) * 100.0) - 0.5;
    let L = luma(s.rgb); return vec4f(sat3(s.rgb + vec3f(n * P(0) * (0.6 - abs(L - 0.5)))), s.a);`),
  glitch: fs(`let t = floor(u.time * P(1)); let bnd = floor(uv.y * 24.0); let r = hash(vec2f(bnd, t));
    var off = 0.0; if (r > 0.75) { off = (hash(vec2f(t, bnd * 3.1)) - 0.5) * P(0) * 0.004 * 20.0; }
    let q = uv + vec2f(off, 0.0); let sp = P(0) * 0.0008;
    let cr = S(q + vec2f(sp, 0.0)); let cg = S(q); let cb = S(q - vec2f(sp, 0.0));
    return vec4f(cr.r, cg.g, cb.b, max(cg.a, max(cr.a, cb.a)));`),
  spotlight: fs(`let s = S(uv); let d = (uv - vec2f(P(0), P(1))) * vec2f(u.res.x / u.res.y, 1.0);
    let m = smoothstep(P(2), P(2) + P(3), length(d)); return vec4f(s.rgb * (1.0 - P(4) * m), s.a);`),
  magnifier: fs(`let s0 = S(uv); let c = vec2f(P(0), P(1)); let r = length((uv - c) * vec2f(u.res.x / u.res.y, 1.0));
    let inner = S(c + (uv - c) / P(3));
    if (P(2) < 0.002) { return s0; }
    var s = s0; if (r < P(2)) { s = inner; }
    var edge = 0.0; if (P(4) > 0.0) { edge = smoothstep(P(2) - P(4), P(2) - P(4) * 0.4, r) * (1.0 - smoothstep(P(2), P(2) + P(4) * 0.3, r)); }
    let shadow = step(P(2), r) * (1.0 - smoothstep(P(2), P(2) + 0.04, r)) * 0.45;
    return vec4f(mix(s.rgb * (1.0 - shadow), vec3f(1.0), edge), max(s.a, edge));`),
  // Color Space Transform (HLG / PQ / camera log → Rec.709). P: srcK tmK expo sat peak, gamut mat3 (column-major) P5..13
  cst: fs(`let s = S(uv); var L = vec3f(lin(s.r), lin(s.g), lin(s.b));
    if (P(0) > 0.5 && P(0) < 1.5) { let Ys = max(1e-6, dot(L, vec3f(0.2627, 0.678, 0.0593))); L *= 1000.0 * pow(Ys, 0.2) / 203.0; }
    let gam = mat3x3f(vec3f(P(5), P(6), P(7)), vec3f(P(8), P(9), P(10)), vec3f(P(11), P(12), P(13)));
    var c = gam * L * P(2); let Y = dot(c, vec3f(0.2126, 0.7152, 0.0722)); c = vec3f(Y) + (c - vec3f(Y)) * P(3);
    var o = vec3f(srgbE(tmap(c.r)), srgbE(tmap(c.g)), srgbE(tmap(c.b)));
    if (P(0) < 0.5) { o = vec3f(srgbE(clamp(c.r, 0.0, 1.0)), srgbE(clamp(c.g, 0.0, 1.0)), srgbE(clamp(c.b, 0.0, 1.0))); }
    return vec4f(o, s.a);`, /* wgsl */`
fn hlgL(e: f32) -> f32 { if (e <= 0.5) { return e * e / 3.0; } return (exp((e - 0.55991073) / 0.17883277) + 0.28466892) / 12.0; }
fn pqL(e: f32) -> f32 { let p = pow(max(e, 0.0), 1.0 / 78.84375); return 10000.0 * pow(max(p - 0.8359375, 0.0) / (18.8515625 - 18.6875 * p), 1.0 / 0.1593017578125) / 203.0; }
fn appleL(p: f32) -> f32 { if (p >= 47.28711236 * 0.06641088 * 0.06641088) { return pow(2.0, (p - 0.69336945) / 0.08550479) - 0.00964052; } if (p >= 0.0) { return sqrt(p / 47.28711236) - 0.05641088; } return -0.05641088; }
fn leg(x: f32) -> f32 { return (64.0 + x * 876.0) / 1023.0; }
fn slog3L(x: f32) -> f32 { let v = leg(x) * 1023.0; if (v >= 171.2102946929) { return pow(10.0, (v - 420.0) / 261.5) * 0.19 - 0.01; } return (v - 95.0) * 0.01125 / (171.2102946929 - 95.0); }
fn vlogL(x: f32) -> f32 { let v = leg(x); if (v < 0.181) { return (v - 0.125) / 5.6; } return pow(10.0, (v - 0.598206) / 0.241514) - 0.00873; }
fn clog3L(v: f32) -> f32 { if (v < 0.097465473) { return -0.9 * (pow(10.0, (0.12783901 - v) / 0.36726845) - 1.0) / 14.98325; } if (v <= 0.15277891) { return 0.9 * (v - 0.12512219) / 1.9754798; } return 0.9 * (pow(10.0, (v - 0.12240537) / 0.36726845) - 1.0) / 14.98325; }
fn srgbD(v: f32) -> f32 { if (v <= 0.04045) { return v / 12.92; } return pow((v + 0.055) / 1.055, 2.4); }
fn srgbE(v: f32) -> f32 { if (v <= 0.0031308) { return 12.92 * v; } return 1.055 * pow(v, 1.0 / 2.4) - 0.055; }
fn lin(v: f32) -> f32 { let k = P(0); if (k < 0.5) { return srgbD(v); } if (k < 1.5) { return hlgL(v); } if (k < 2.5) { return pqL(v); } if (k < 3.5) { return appleL(v); } if (k < 4.5) { return slog3L(v); } if (k < 5.5) { return vlogL(v); } return clog3L(v); }
fn tmap(x0: f32) -> f32 { let x = max(x0, 0.0); if (P(1) > 1.5) { return min(1.0, x); }
  if (P(1) > 0.5) { let w = max(P(4), 1.0001); return min(1.0, x * (1.0 + x / (w * w)) / (1.0 + x)); }
  let y = x * 0.8; return min(1.0, (y * (2.51 * y + 0.03)) / (y * (2.43 * y + 0.59) + 0.14)); }
`),
  // ── fxPack ports ──
  // P: radial(0/1), offset px
  chromaticFx: fs(`let a = P(1); let s = a / max(u.res.x, u.res.y) * 2.0;
    var ur = uv + vec2f(a / u.res.x, 0.0); var ub = uv - vec2f(a / u.res.x, 0.0);
    if (P(0) > 0.5) { ur = vec2f(0.5) + (uv - vec2f(0.5)) / (1.0 + s); ub = vec2f(0.5) + (uv - vec2f(0.5)) / (1.0 - s); }
    let r = S(ur); let g = S(uv); let b = S(ub);
    return vec4f(r.r, g.g, b.b, max(g.a, max(r.a, b.a)));`),
  // P: k, zoom
  lensDistortFx: fs(`let px = uv * u.res; let hd = length(u.res) / 2.0; let n = (px - u.res / 2.0) / hd * P(1);
    let sp = n * (1.0 + P(0) * dot(n, n)); let q = (sp * hd + u.res / 2.0) / u.res;
    let v = S(q); if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) { return vec4f(0.0); } return v;`),
  // P: amount, centre x, centre y
  // separable gaussian (σ px = P0), transparent outside the picture like a canvas blur()
  blurH: fs(`return blur1(uv, vec2f(1.0 / u.res.x, 0.0));`, BLUR),
  blurV: fs(`return blur1(uv, vec2f(0.0, 1.0 / u.res.y));`, BLUR),
  // node mixers. src = A (bottom), aux = B. P0: 0 = mix by P1, else layer B over A with blend code P0
  nodeMix: fs(`let a = S(uv); let b = textureSampleLevel(aux, samp, uv, 0.0); let m = i32(P(0) + 0.5);
    if (m == 0) { return mix(a, b, P(1)); }
    var c = b.rgb; if (m == 99) { c = min(a.rgb + b.rgb, vec3f(1.0)); } else { c = sat3b(blendRGB(m, a.rgb, b.rgb)); }
    return vec4f(mix(a.rgb, c, b.a), max(a.a, b.a));`, AUX2D),
  // corrected (aux) only inside the window × qualifier matte computed from the input (src). P: see grade.js matteParams
  matteMix: fs(`let a = S(uv); let b = textureSampleLevel(aux, samp, uv, 0.0); var m = 1.0;
    if (P(0) > 0.5) { let hsv = rgb2hsv(a.rgb); let L = luma(a.rgb); let soft = P(7);
      var dh = abs(hsv.x - P(1)); dh = min(dh, 1.0 - dh);
      var q = (1.0 - smoothstep(P(2), P(2) + soft + 0.0001, dh)) * bandq(hsv.y, P(3), P(4), soft) * bandq(L, P(5), P(6), soft);
      if (P(8) > 0.5) { q = 1.0 - q; } m *= q; }
    if (P(9) > 0.5) { let d0 = (uv - vec2f(P(11), P(12))) * u.res; let c = cos(-P(15)); let s = sin(-P(15));
      let qv = vec2f(c * d0.x - s * d0.y, s * d0.x + c * d0.y) / max(vec2f(P(13), P(14)) * u.res / 2.0, vec2f(1e-6));
      var d = max(abs(qv.x), abs(qv.y)); if (P(10) > 0.5) { d = length(qv); }
      var w = 1.0 - smoothstep(max(0.0, 1.0 - P(16)), 1.0001, d); if (P(17) > 0.5) { w = 1.0 - w; } m *= w; }
    return mix(a, b, m);`, AUX2D + `fn bandq(x: f32, lo: f32, hi: f32, s: f32) -> f32 { return smoothstep(lo - s - 0.0001, lo, x) * (1.0 - smoothstep(hi, hi + s + 0.0001, x)); }
`),
  radialBlurFx: fs(`var acc = vec4f(0.0); let c = vec2f(P(1), P(2));
    for (var i = 0; i < 10; i++) { let s = 1.0 + P(0) * 0.25 * f32(i) / 9.0; let v = S(c + (uv - c) / s); acc += vec4f(v.rgb * v.a, v.a); }
    acc /= 10.0; if (acc.a <= 0.0001) { return vec4f(0.0); } return vec4f(acc.rgb / acc.a, acc.a);`),
};
export const FX_AUX = { lut: '3d', curves: '2d', nodeMix: 'tex', matteMix: 'tex' };
export const fxShader = (name) => (FX[name] ? FULLSCREEN_VS + HEAD + (name === 'nodeMix' ? BLEND_FNS : '') + FX[name] : null);
export const FX_NAMES = Object.keys(FX);

export const BLEND_FNS = /* wgsl */`
fn lum(c: vec3f) -> f32 { return dot(c, vec3f(0.3, 0.59, 0.11)); }
fn clipColor(c: vec3f) -> vec3f { let l = lum(c); let n = min(c.r, min(c.g, c.b)); let x = max(c.r, max(c.g, c.b)); var o = c;
  if (n < 0.0) { o = vec3f(l) + (o - vec3f(l)) * l / max(l - n, 1e-6); }
  if (x > 1.0) { o = vec3f(l) + (o - vec3f(l)) * (1.0 - l) / max(x - l, 1e-6); } return o; }
fn setLum(c: vec3f, l: f32) -> vec3f { return clipColor(c + vec3f(l - lum(c))); }
fn satOf(c: vec3f) -> f32 { return max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b)); }
fn setSat(c: vec3f, s: f32) -> vec3f { let mx = max(c.r, max(c.g, c.b)); let mn = min(c.r, min(c.g, c.b)); if (mx <= mn) { return vec3f(0.0); } return (c - vec3f(mn)) * s / (mx - mn); }
fn hardLight(b: f32, s: f32) -> f32 { if (s <= 0.5) { return b * 2.0 * s; } let t = 2.0 * s - 1.0; return b + t - b * t; }
fn ch(m: i32, b: f32, s: f32) -> f32 {
  switch m {
    case 1: { return b * s; }
    case 2: { return b + s - b * s; }
    case 3: { return hardLight(s, b); }
    case 4: { return min(b, s); }
    case 5: { return max(b, s); }
    case 6: { if (b == 0.0) { return 0.0; } if (s >= 1.0) { return 1.0; } return min(1.0, b / (1.0 - s)); }
    case 7: { if (b >= 1.0) { return 1.0; } if (s <= 0.0) { return 0.0; } return 1.0 - min(1.0, (1.0 - b) / s); }
    case 8: { return hardLight(b, s); }
    case 9: { if (s <= 0.5) { return b - (1.0 - 2.0 * s) * b * (1.0 - b); } var d = sqrt(b); if (b <= 0.25) { d = ((16.0 * b - 12.0) * b + 4.0) * b; } return b + (2.0 * s - 1.0) * (d - b); }
    case 10: { return abs(b - s); }
    case 11: { return b + s - 2.0 * b * s; }
    default: { return s; }
  }
}
fn blendRGB(m: i32, b: vec3f, s: vec3f) -> vec3f {
  if (m == 12) { return setLum(setSat(s, satOf(b)), lum(b)); }
  if (m == 13) { return setLum(setSat(b, satOf(s)), lum(b)); }
  if (m == 14) { return setLum(s, lum(b)); }
  if (m == 15) { return setLum(b, lum(s)); }
  return vec3f(ch(m, b.r, s.r), ch(m, b.g, s.g), ch(m, b.b, s.b));
}
fn sat3b(c: vec3f) -> vec3f { return clamp(c, vec3f(0.0), vec3f(1.0)); }
`;

// ── compositor: place a layer (quad in clip-local px) on the frame being built ──
export const COMPOSITE = /* wgsl */`
struct CU { m0: vec4f, m1: vec4f, m2: vec4f, rect: vec4f, uvr: vec4f, opacity: f32, mode: f32, premul: f32, pad: f32 }
@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var layer: texture_2d<f32>;
@group(0) @binding(2) var<uniform> cu: CU;
@group(0) @binding(3) var dst: texture_2d<f32>;
struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) k: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> VO {
  var c = array<vec2f, 6>(vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(0.0, 1.0), vec2f(0.0, 1.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0));
  let k = c[i]; let lp = cu.rect.xy + k * cu.rect.zw;
  let M = mat3x3f(cu.m0.xyz, cu.m1.xyz, cu.m2.xyz); let ndc = M * vec3f(lp, 1.0);
  var o: VO; o.pos = vec4f(ndc.xy, 0.0, 1.0); o.uv = mix(cu.uvr.xy, cu.uvr.zw, k); o.k = k; return o;
}
fn layerColor(uv: vec2f, k: vec2f) -> vec4f {
  // soft edge (≈ canvas anti-aliasing): fade the outermost half pixel of the quad
  let fw = max(fwidth(k), vec2f(1e-6));
  let d = min(min(k.x, 1.0 - k.x) / fw.x, min(k.y, 1.0 - k.y) / fw.y);
  var v = textureSampleLevel(layer, samp, uv, 0.0);
  if (cu.premul < 0.5) { v = vec4f(v.rgb * v.a, v.a); }
  return v * cu.opacity * clamp(d + 0.5, 0.0, 1.0);
}
@fragment fn fsNormal(i: VO) -> @location(0) vec4f { return layerColor(i.uv, i.k); }

` + BLEND_FNS + /* wgsl */`
@fragment fn fsBlend(i: VO) -> @location(0) vec4f {
  let v = layerColor(i.uv, i.k);
  let d = textureLoad(dst, vec2i(i.pos.xy), 0);
  let m = i32(cu.mode + 0.5);
  if (m == 99) { return min(v + d, vec4f(1.0)); }
  let as_ = v.a; let ab = d.a;
  var Cs = vec3f(0.0); if (as_ > 0.0) { Cs = v.rgb / as_; }
  var Cb = vec3f(0.0); if (ab > 0.0) { Cb = d.rgb / ab; }
  let co = v.rgb * (1.0 - ab) + d.rgb * (1.0 - as_) + as_ * ab * sat3b(blendRGB(m, Cb, Cs));
  return vec4f(co, as_ + ab * (1.0 - as_));
}
`;

// ── transitions: A and B are premultiplied full-frame layers; output premultiplied ──
export const TRANSITION_CODE = { dissolve: 0, dipBlack: 1, dipWhite: 2, flash: 3, wipeLeft: 4, wipeRight: 5, wipeUp: 6, wipeDown: 7, circle: 8,
  slideLeft: 9, slideRight: 10, slideUp: 11, slideDown: 12, pushLeft: 13, pushRight: 14, pushUp: 15, pushDown: 16, zoomIn: 17, zoomOut: 18, spin: 19,
  diamond: 20, clockWipe: 21, lumaWipe: 22 };
export const TRANSITION = /* wgsl */`
struct TU { res: vec2f, p: f32, e: f32, kind: f32, hasA: f32, pad: vec2f }
@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var ta: texture_2d<f32>;
@group(0) @binding(2) var<uniform> tu: TU;
@group(0) @binding(3) var tb: texture_2d<f32>;
fn inside(q: vec2f) -> bool { return q.x >= 0.0 && q.y >= 0.0 && q.x <= 1.0 && q.y <= 1.0; }
fn A(q: vec2f) -> vec4f { let v = textureSampleLevel(ta, samp, q, 0.0); if (!inside(q) || tu.hasA < 0.5) { return vec4f(0.0); } return v; }
fn B(q: vec2f) -> vec4f { let v = textureSampleLevel(tb, samp, q, 0.0); if (!inside(q)) { return vec4f(0.0); } return v; }
fn over(s: vec4f, d: vec4f) -> vec4f { return s + d * (1.0 - s.a); }
fn xf(q: vec2f, ang: f32, s: f32) -> vec2f { // inverse of: scale s, rotate ang (clockwise on screen) about the centre
  let asp = tu.res.x / tu.res.y; var d = (q - vec2f(0.5)) * vec2f(asp, 1.0) / s;
  let c = cos(-ang); let sn = sin(-ang); d = vec2f(c * d.x - sn * d.y, sn * d.x + c * d.y); return vec2f(0.5) + d / vec2f(asp, 1.0);
}
@fragment fn fs(@location(0) uv: vec2f) -> @location(0) vec4f {
  let p = tu.p; let e = tu.e; let k = i32(tu.kind + 0.5); let px = uv * tu.res; let w = tu.res.x; let h = tu.res.y;
  let a = A(uv); let b = B(uv);
  switch k {
    case 1, 2: { var base = b; if (p < 0.5) { base = a; } let f = 1.0 - abs(p - 0.5) * 2.0; var col = vec4f(0.0, 0.0, 0.0, 1.0); if (k == 2) { col = vec4f(1.0); } return base * (1.0 - f) + col * f; }
    case 3: { var base = b; if (p < 0.5) { base = a; } let f = pow(1.0 - abs(p - 0.5) * 2.0, 2.0); return base * (1.0 - f) + vec4f(1.0) * f; }
    case 4: { if (px.x >= w * (1.0 - e)) { return over(b, a); } return a; }
    case 5: { if (px.x < w * e) { return over(b, a); } return a; }
    case 6: { if (px.y >= h * (1.0 - e)) { return over(b, a); } return a; }
    case 7: { if (px.y < h * e) { return over(b, a); } return a; }
    case 8: { if (distance(px, tu.res / 2.0) < length(tu.res) / 2.0 * e) { return over(b, a); } return a; }
    case 9: { return over(B(uv - vec2f(1.0 - e, 0.0)), a); }
    case 10: { return over(B(uv + vec2f(1.0 - e, 0.0)), a); }
    case 11: { return over(B(uv - vec2f(0.0, 1.0 - e)), a); }
    case 12: { return over(B(uv + vec2f(0.0, 1.0 - e)), a); }
    case 13: { return over(B(uv - vec2f(1.0 - e, 0.0)), A(uv + vec2f(e, 0.0))); }
    case 14: { return over(B(uv + vec2f(1.0 - e, 0.0)), A(uv - vec2f(e, 0.0))); }
    case 15: { return over(B(uv - vec2f(0.0, 1.0 - e)), A(uv + vec2f(0.0, e))); }
    case 16: { return over(B(uv + vec2f(0.0, 1.0 - e)), A(uv - vec2f(0.0, e))); }
    case 17, 18: { var sa = 1.0 - e * 0.4; var sb = 1.5 - 0.5 * e; if (k == 17) { sa = 1.0 + e * 0.6; sb = 0.6 + 0.4 * e; }
      return over(B(xf(uv, 0.0, sb)) * e, A(xf(uv, 0.0, sa)) * (1.0 - e)); }
    case 19: { return over(B(xf(uv, (e - 1.0) * 3.14159265, 0.5 + e * 0.5)) * e, A(xf(uv, e * 3.14159265, 1.0 - e * 0.5)) * (1.0 - e)); }
    case 20: { let d = abs(px - tu.res / 2.0); if (d.x + d.y < (w + h) * 0.55 * e) { return over(b, a); } return a; }
    case 21: { let d = px - tu.res / 2.0; var an = atan2(d.y, d.x) + 1.5707963; if (an < 0.0) { an += 6.2831853; } if (an < 6.2831853 * e) { return over(b, a); } return a; }
    case 22: { if (tu.hasA < 0.5) { return b * e; } let s = 0.12; let edge = p * (1.0 + 2.0 * s) - s;
      var Bc = vec3f(0.0); if (b.a > 0.0) { Bc = b.rgb / b.a; }
      let L = dot(Bc, vec3f(0.299, 0.587, 0.114)); let f = clamp((edge - (1.0 - L)) / s + 0.5, 0.0, 1.0); return mix(a, b, f); }
    default: { return min(a * (1.0 - e) + b * e, vec4f(1.0)); }
  }
}`;

// premultiplied frame → canvas texture (alphaMode 'premultiplied')
export const PRESENT = /* wgsl */`
@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var src: texture_2d<f32>;
@fragment fn fs(@location(0) uv: vec2f) -> @location(0) vec4f { return clamp(textureSampleLevel(src, samp, uv, 0.0), vec4f(0.0), vec4f(1.0)); }`;
