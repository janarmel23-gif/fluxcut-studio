// Built-in computer vision — runs on this device, nothing to download:
//  • Motion tracking (NCC template matching): text / stickers follow an object, tracked blur, spotlight, follow-cam
//  • Stabilization (block matching → smoothed camera path → transform keyframes)
//  • Auto color & shot matching (Basic Correction parameters from frame statistics)
//  • Scene-change detection (histogram + frame difference, frame-accurate) and split
//  • Smart slow motion on the biggest action moments
import { store } from '../core/store.js';
import { clamp, sleep, uid, lerp } from '../core/util.js';
import { P, addKey, val } from '../core/keyframes.js';
import { newClip, newEffect, newTrack, trackClips, clipEnd, srcSpan, fitScale } from '../core/model.js';
import { splitClipAt } from '../core/ops.js';
import { ensureRuntime, seekExact } from '../engine/media.js';
import { runAnalysis } from '../engine/longmedia.js';
import { respeedRanges } from './tutorial.js';
import { computeSignals } from './highlights.js';
import { HOP } from './features.js';

// ── frame access ─────────────────────────────────────────────────────
/** Small-resolution frame reader for an asset: { w, h, at(t) → ImageData, close() } */
export async function frameReader(asset, width = 320) {
  const r = await ensureRuntime(asset); if (!r.url) throw new Error(`${asset.name} is offline — reconnect the file first`);
  const cv = document.createElement('canvas');
  if (asset.kind === 'image') {
    const w = Math.min(width, r.img.naturalWidth || width), h = Math.max(2, Math.round((w * (r.img.naturalHeight || 1)) / (r.img.naturalWidth || 1)));
    cv.width = w; cv.height = h; const x = cv.getContext('2d', { willReadFrequently: true }); x.drawImage(r.img, 0, 0, w, h);
    const id = x.getImageData(0, 0, w, h); return { w, h, at: async () => id, close() {} };
  }
  const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = r.proxyUrl || r.url;
  await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('This video cannot be decoded here')); setTimeout(res, 10000); });
  const w = Math.round(width), h = Math.max(2, Math.round((w * (v.videoHeight || 9)) / (v.videoWidth || 16))); cv.width = w; cv.height = h;
  const x = cv.getContext('2d', { willReadFrequently: true });
  return {
    w, h, video: v,
    async at(t) { await seekExact(v, clamp(t, 0, Math.max(0, (v.duration || 1e9) - 0.03))); x.drawImage(v, 0, 0, w, h); return x.getImageData(0, 0, w, h); },
    close() { v.removeAttribute('src'); v.load(); },
  };
}
const toGray = (id) => { const d = id.data, n = id.width * id.height, g = new Float32Array(n); for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2]; return g; };
const videoClipsOf = (ids) => (ids?.length ? ids.map((id) => store.project.clips[id]) : Object.values(store.project.clips)).filter((c) => c && c.type === 'video' && store.project.assets[c.assetId]);

// ── motion tracking ──────────────────────────────────────────────────
function template(G, W, x, y, tw, th) {
  const T = new Float32Array(tw * th); let s = 0;
  for (let j = 0; j < th; j++) for (let i = 0; i < tw; i++) { const v = G[(y + j) * W + x + i]; T[j * tw + i] = v; s += v; }
  const m = s / T.length; let n2 = 0; for (let i = 0; i < T.length; i++) { T[i] -= m; n2 += T[i] * T[i]; }
  return { T, n2: Math.max(n2, 1e-3) };
}
function ncc(G, W, tp, tw, th, x, y) {
  const T = tp.T; let s = 0, s2 = 0, cr = 0; const n = tw * th;
  for (let j = 0; j < th; j++) { let o = (y + j) * W + x, k = j * tw; for (let i = 0; i < tw; i++, o++, k++) { const v = G[o]; s += v; s2 += v * v; cr += v * T[k]; } }
  const vr = s2 - (s * s) / n; return vr < 1e-3 ? -1 : cr / Math.sqrt(vr * tp.n2);
}
function search(G, W, H, tp, tw, th, cx, cy, R, step) {
  let best = -2, bx = Math.round(cx), by = Math.round(cy);
  const x0 = Math.max(0, Math.round(cx - R)), x1 = Math.min(W - tw, Math.round(cx + R)), y0 = Math.max(0, Math.round(cy - R)), y1 = Math.min(H - th, Math.round(cy + R));
  for (let y = y0; y <= y1; y += step) for (let x = x0; x <= x1; x += step) { const s = ncc(G, W, tp, tw, th, x, y); if (s > best) { best = s; bx = x; by = y; } }
  return { x: bx, y: by, s: best };
}
/** Track a normalized region {x,y,w,h} through `times` (source seconds; times[0] = where the region was drawn). */
export async function trackRegion(asset, region, times, { onProgress = () => {} } = {}) {
  const aw = clamp(Math.round(40 / Math.max(0.01, region.w)), 160, 640);
  const fr = await frameReader(asset, aw); const W = fr.w, H = fr.h;
  const tw = clamp(Math.round(region.w * W), 6, 96), th = clamp(Math.round(region.h * H), 6, 96);
  let x = clamp(Math.round(region.x * W), 0, W - tw), y = clamp(Math.round(region.y * H), 0, H - th);
  let G = toGray(await fr.at(times[0])); let tp = template(G, W, x, y, tw, th);
  const out = [{ t: times[0], x: (x + tw / 2) / W, y: (y + th / 2) / H, s: 1 }]; let vx = 0, vy = 0, lost = 0;
  try {
    for (let i = 1; i < times.length; i++) {
      G = toGray(await fr.at(times[i]));
      const R = Math.max(tw, th) * 0.6 + 8 + Math.min(lost, 10) * 6;
      let m = search(G, W, H, tp, tw, th, x + vx, y + vy, R, 2); m = search(G, W, H, tp, tw, th, m.x, m.y, 2, 1);
      let fx = m.x, fy = m.y;
      if (m.s > 0.5) {
        if (m.x > 0 && m.x < W - tw) { const l = ncc(G, W, tp, tw, th, m.x - 1, m.y), r = ncc(G, W, tp, tw, th, m.x + 1, m.y), d = l - 2 * m.s + r; if (d < 0) fx += clamp((l - r) / (2 * d), -0.5, 0.5); }
        if (m.y > 0 && m.y < H - th) { const u = ncc(G, W, tp, tw, th, m.x, m.y - 1), b = ncc(G, W, tp, tw, th, m.x, m.y + 1), d = u - 2 * m.s + b; if (d < 0) fy += clamp((u - b) / (2 * d), -0.5, 0.5); }
        vx = 0.6 * (fx - x) + 0.4 * vx; vy = 0.6 * (fy - y) + 0.4 * vy; x = fx; y = fy; lost = 0;
        if (m.s > 0.8) { const np = template(G, W, m.x, m.y, tw, th); for (let k = 0; k < tp.T.length; k++) tp.T[k] = tp.T[k] * 0.9 + np.T[k] * 0.1; tp.n2 = tp.T.reduce((a, v) => a + v * v, 1e-3); }
      } else { lost++; x = clamp(x + vx, 0, W - tw); y = clamp(y + vy, 0, H - th); vx *= 0.8; vy *= 0.8; }
      out.push({ t: times[i], x: (x + tw / 2) / W, y: (y + th / 2) / H, s: m.s });
      if (i % 3 === 0) { onProgress(i / times.length); await sleep(0); }
    }
  } finally { fr.close(); }
  return { points: out, w: tw / W, h: th / H };
}
function smoothPts(pts, r) { if (r < 1) return pts; return pts.map((q, i) => { let sx = 0, sy = 0, n = 0; for (let k = Math.max(0, i - r); k <= Math.min(pts.length - 1, i + r); k++) { sx += pts[k].x; sy += pts[k].y; n++; } return { ...q, x: sx / n, y: sy / n }; }); }

/** Project-pixel position of a normalized source point, through the clip's transform at local time lt. */
function projector(p, c) {
  const a = p.assets[c.assetId]; const W = p.settings.width, H = p.settings.height; const [fx, fy] = fitScale(a.width || W, a.height || H, W, H, c.fit);
  return (u, v, lt) => { const sx = val(c.props.scaleX, lt) / 100, sy = c.uniform ? sx : val(c.props.scaleY, lt) / 100; return [(u - 0.5) * (a.width || W) * fx * sx + val(c.props.x, lt), (v - 0.5) * (a.height || H) * fy * sy + val(c.props.y, lt)]; };
}

/** Track an object and use the path. mode: follow (a target clip follows it) | blur | pixelate | spotlight | camera (follow-cam). */
export async function motionTrack({ sourceClipId, targetClipId, region, refTime, mode = 'follow', zoom = 160, log = () => {}, onProgress = () => {} } = {}) {
  const p = store.project; const c = p.clips[sourceClipId];
  if (!c || c.type !== 'video') throw new Error('Select the video clip that shows the object');
  if (!region || region.w <= 0 || region.h <= 0) throw new Error('Draw a box around the object first');
  const a = p.assets[c.assetId]; const span = srcSpan(c), rate = Math.max(0.01, c.props.speed.v);
  if (span > 300) throw new Error('Track up to 5 minutes at a time — split the clip first');
  const fps = span <= 20 ? 24 : span <= 90 ? 15 : 10;
  refTime = clamp(refTime ?? c.in, c.in, c.in + span);
  const fwd = [], back = []; for (let t = refTime; t <= c.in + span + 1e-6; t += 1 / fps) fwd.push(t); for (let t = refTime; t >= c.in - 1e-6; t -= 1 / fps) back.push(t);
  const total = fwd.length + back.length;
  log(`Tracking the object at ${fps} fps (on this device)…`);
  const F = await trackRegion(a, region, fwd, { onProgress: (f) => onProgress((f * fwd.length) / total) });
  let pts = F.points;
  if (back.length > 1) { const B = await trackRegion(a, region, back, { onProgress: (f) => onProgress((fwd.length + f * back.length) / total) }); pts = [...B.points.slice(1).reverse(), ...pts]; }
  pts = smoothPts(pts, mode === 'camera' ? Math.round(fps * 0.35) : 1);
  const lost = pts.filter((q) => q.s < 0.5).length / pts.length;
  const lt = (st) => (st - c.in) / rate;
  store.commit(`Motion track (${mode})`, (pp) => {
    const cc = pp.clips[c.id]; const proj = projector(pp, cc);
    if (mode === 'follow') {
      let T = targetClipId && pp.clips[targetClipId];
      if (!T) { // new label that follows
        let tr = pp.tracks.find((t) => t.kind === 'text' && !t.locked && !trackClips(pp, t.id).some((o) => o.start < clipEnd(cc) && clipEnd(o) > cc.start));
        if (!tr) { tr = newTrack('text', 'TRACK'); pp.tracks.unshift(tr); }
        T = newClip('text', { trackId: tr.id, start: cc.start, duration: cc.duration, name: 'Tracked label', text: { content: '👇 Look', size: 64, weight: 800, stroke: '#000000', strokeWidth: 6, animIn: 'pop', animOut: 'fade' } });
        pp.clips[T.id] = T; targetClipId = T.id;
      }
      const l0 = lt(refTime); const [X0, Y0] = proj(region.x + region.w / 2, region.y + region.h / 2, l0); const tl0 = cc.start + l0 - T.start;
      const tx0 = val(T.props.x, tl0), ty0 = val(T.props.y, tl0); const fresh = Math.abs(tx0) < 1 && Math.abs(ty0) < 1;
      const off = fresh ? [0, T.type === 'text' ? -(region.h * (a.height || 1080)) * 0.9 : 0] : [tx0 - X0, ty0 - Y0];
      T.props.x = P(tx0); T.props.y = P(ty0);
      for (const q of pts) { const l = lt(q.t), tt = cc.start + l - T.start; if (tt < -0.02 || tt > T.duration + 0.02) continue; const [X, Y] = proj(q.x, q.y, l); addKey(T.props.x, clamp(tt, 0, T.duration), Math.round((X + off[0]) * 10) / 10); addKey(T.props.y, clamp(tt, 0, T.duration), Math.round((Y + off[1]) * 10) / 10); }
    } else if (mode === 'blur' || mode === 'pixelate') {
      let fx = cc.effects.find((f) => f.type === 'redact' && f.data.tracked); if (!fx) { fx = newEffect('redact'); fx.data.tracked = true; cc.effects.push(fx); }
      fx.data.mode = mode; const dt = 1 / fps; const bw = F.w * 1.1, bh = F.h * 1.1;
      fx.data.regions = pts.map((q) => ({ t0: q.t - dt * 0.6, t1: q.t + dt * 0.6, x: q.x - bw / 2, y: q.y - bh / 2, w: bw, h: bh }));
      fx.params.size = P(mode === 'blur' ? 18 : 14);
    } else if (mode === 'spotlight') {
      let fx = cc.effects.find((f) => f.type === 'spotlight'); if (!fx) { fx = newEffect('spotlight'); cc.effects.push(fx); }
      fx.params.x = P(50); fx.params.y = P(50); fx.params.radius = P(clamp(Math.max(F.w * ((a.width || 16) / (a.height || 9)), F.h) * 70, 6, 60));
      for (const q of pts) { const l = clamp(lt(q.t), 0, cc.duration); addKey(fx.params.x, l, Math.round(q.x * 1000) / 10); addKey(fx.params.y, l, Math.round(q.y * 1000) / 10); }
    } else if (mode === 'camera') {
      const W = pp.settings.width, H = pp.settings.height; const [fx0, fy0] = fitScale(a.width || W, a.height || H, W, H, cc.fit); const z = zoom / 100;
      const sw = (a.width || W) * fx0 * z, sh = (a.height || H) * fy0 * z; const mx = Math.max(0, (sw - W) / 2), my = Math.max(0, (sh - H) / 2);
      cc.uniform = true; cc.props.scaleX = P(zoom); cc.props.x = P(0); cc.props.y = P(0);
      for (const q of pts) { const l = clamp(lt(q.t), 0, cc.duration); addKey(cc.props.x, l, Math.round(clamp(-(q.x - 0.5) * sw, -mx, mx))); addKey(cc.props.y, l, Math.round(clamp(-(q.y - 0.5) * sh, -my, my))); }
    }
  });
  log(`✓ Tracked ${pts.length} frames${lost > 0.2 ? ` — lost the object ${Math.round(lost * 100)}% of the time (try a bigger, more detailed box)` : ''}`);
  return { frames: pts.length, lost, targetClipId };
}

// ── stabilization ────────────────────────────────────────────────────
function globalMotion(A, B, W, H) {
  const bs = 16, R = Math.round(W * 0.045) + 3, pts = [];
  for (let gy = 1; gy <= 3; gy++) for (let gx = 1; gx <= 4; gx++) {
    const x = Math.round((gx * W) / 5 - bs / 2), y = Math.round((gy * H) / 4 - bs / 2);
    let s = 0, s2 = 0; for (let j = 0; j < bs; j++) for (let i = 0; i < bs; i++) { const v = A[(y + j) * W + x + i]; s += v; s2 += v * v; }
    if (s2 / (bs * bs) - (s / (bs * bs)) ** 2 < 30) continue; // flat block (sky, wall)
    let best = Infinity, bx = 0, by = 0;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      if (x + dx < 0 || y + dy < 0 || x + dx + bs > W || y + dy + bs > H) continue;
      let sad = 0; for (let j = 0; j < bs && sad < best; j++) { const oa = (y + j) * W + x, ob = (y + dy + j) * W + x + dx; for (let i = 0; i < bs; i++) sad += Math.abs(A[oa + i] - B[ob + i]); }
      if (sad < best || (sad === best && Math.abs(dx) + Math.abs(dy) < Math.abs(bx) + Math.abs(by))) { best = sad; bx = dx; by = dy; }
    }
    pts.push({ px: x + bs / 2 - W / 2, py: y + bs / 2 - H / 2, dx: bx, dy: by });
  }
  if (pts.length < 3) { if (!pts.length) return { dx: 0, dy: 0, da: 0 }; const md = (k) => pts.map((q) => q[k]).sort((a, b) => a - b)[pts.length >> 1]; return { dx: md('dx'), dy: md('dy'), da: 0 }; }
  const fit = (ps) => {
    let mx = 0, my = 0, qx = 0, qy = 0; for (const q of ps) { mx += q.px; my += q.py; qx += q.px + q.dx; qy += q.py + q.dy; } const n = ps.length; mx /= n; my /= n; qx /= n; qy /= n;
    let na = 0, nb = 0, den = 0; for (const q of ps) { const ax = q.px - mx, ay = q.py - my, bx = q.px + q.dx - qx, by = q.py + q.dy - qy; na += ax * bx + ay * by; nb += ax * by - ay * bx; den += ax * ax + ay * ay; }
    const a = den ? na / den : 1, b = den ? nb / den : 0; return { a, b, tx: qx - (a * mx - b * my), ty: qy - (b * mx + a * my) };
  };
  let m = fit(pts); const res = (q) => Math.hypot(m.a * q.px - m.b * q.py + m.tx - (q.px + q.dx), m.b * q.px + m.a * q.py + m.ty - (q.py + q.dy));
  const good = pts.filter((q) => res(q) < 2.5); if (good.length >= 3 && good.length < pts.length) m = fit(good);
  return { dx: m.tx, dy: m.ty, da: clamp(Math.atan2(m.b, m.a), -0.1, 0.1) };
}
function gaussSmooth(x, sigma) {
  const n = x.length; if (n < 3) return x.slice();
  const r = Math.max(1, Math.ceil(sigma * 3)), k = []; let ks = 0; for (let i = -r; i <= r; i++) { const v = Math.exp(-(i * i) / (2 * sigma * sigma)); k.push(v); ks += v; }
  // point reflection at the ends keeps steady pans intact (plain clamping drags the path toward the middle)
  const at = (i) => (i < 0 ? 2 * x[0] - x[Math.min(n - 1, -i)] : i >= n ? 2 * x[n - 1] - x[Math.max(0, 2 * (n - 1) - i)] : x[i]);
  return x.map((_, i) => { let s = 0; for (let j = -r; j <= r; j++) s += at(i + j) * k[j + r]; return s / ks; });
}
/** Smooth out shaky camera motion (strength 0..100). Adds transform keyframes + a small auto-zoom. */
export async function stabilize(clipId, { strength = 60, log = () => {}, onProgress = () => {} } = {}) {
  const p = store.project; const c = p.clips[clipId]; if (!c || c.type !== 'video') throw new Error('Select a video clip to stabilize');
  const a = p.assets[c.assetId]; const span = srcSpan(c), rate = Math.max(0.01, c.props.speed.v);
  if (span > 240) throw new Error('Stabilize clips up to 4 minutes — split longer clips first');
  const fps = span > 60 ? 12 : 15; const fr = await frameReader(a, 240); const W = fr.w, H = fr.h;
  const times = []; for (let t = c.in; t <= c.in + span + 1e-6; t += 1 / fps) times.push(t);
  log(`Measuring camera shake on ${times.length} frames…`);
  const X = [0], Y = [0], A = [0]; let prev = null;
  try {
    for (let i = 0; i < times.length; i++) {
      const g = toGray(await fr.at(times[i]));
      if (prev) { const m = globalMotion(prev, g, W, H); X.push(X[X.length - 1] + m.dx); Y.push(Y[Y.length - 1] + m.dy); A.push(A[A.length - 1] + m.da); }
      prev = g; if (i % 3 === 0) { onProgress(i / times.length); await sleep(0); }
    }
  } finally { fr.close(); }
  const sigma = fps * (0.25 + (strength / 100) * 1.75);
  const SX = gaussSmooth(X, sigma), SY = gaussSmooth(Y, sigma), SA = gaussSmooth(A, sigma);
  const CX = SX.map((v, i) => v - X[i]), CY = SY.map((v, i) => v - Y[i]), CA = SA.map((v, i) => v - A[i]);
  const mx = Math.max(...CX.map(Math.abs)) / W, my = Math.max(...CY.map(Math.abs)) / H, ma = Math.max(...CA.map(Math.abs));
  const zoom = clamp(1 + 2.1 * Math.max(mx, my) + 1.8 * ma, 1.02, 1.3);
  store.commit('Stabilize', (pp) => {
    const cc = pp.clips[c.id]; const PW = pp.settings.width, PH = pp.settings.height; const [fx0] = fitScale(a.width || PW, a.height || PH, PW, PH, cc.fit);
    // re-running replaces the previous stabilization instead of stacking on top of it
    const prev = cc.stabilized?.orig && cc.stabilized.in === cc.in && Math.abs(cc.stabilized.dur - cc.duration) < 1e-3 ? cc.stabilized.orig : null; // stale after a split / trim
    const orig = prev || JSON.parse(JSON.stringify({ x: cc.props.x, y: cc.props.y, scaleX: cc.props.scaleX, rotation: cc.props.rotation }));
    const ox = orig.x, oy = orig.y, os = orig.scaleX, orot = orig.rotation; cc.uniform = true;
    const nx = P(val(ox, 0)), ny = P(val(oy, 0)), ns = P(val(os, 0) * zoom), nr = P(val(orot, 0));
    times.forEach((t, i) => {
      const l = clamp((t - c.in) / rate, 0, cc.duration); const s = val(os, l) / 100; const k = ((a.width || PW) / W) * fx0 * s * zoom;
      addKey(nx, l, Math.round((val(ox, l) + CX[i] * k) * 10) / 10); addKey(ny, l, Math.round((val(oy, l) + CY[i] * k) * 10) / 10);
      addKey(nr, l, Math.round((val(orot, l) + (CA[i] * 180) / Math.PI) * 100) / 100); if (os.k?.length) addKey(ns, l, val(os, l) * zoom);
    });
    cc.props.x = nx; cc.props.y = ny; cc.props.scaleX = ns; cc.props.rotation = nr; cc.stabilized = { strength, zoom: Math.round(zoom * 100), orig, in: cc.in, dur: cc.duration };
  });
  log(`✓ Stabilized (auto-zoom ${Math.round(zoom * 100)}% hides the moving edges). Undo with Ctrl+Z.`);
  return zoom;
}

// ── auto color & color match ─────────────────────────────────────────
export async function clipStats(c, n = 5) {
  const a = store.project.assets[c.assetId]; const fr = await frameReader(a, 160); const span = c.type === 'image' ? 0 : srcSpan(c);
  const L = []; let r = 0, g = 0, b = 0, cnt = 0, chroma = 0, all = 0;
  try {
    for (let i = 0; i < n; i++) {
      const d = (await fr.at(c.in + (span * (i + 0.5)) / n)).data;
      for (let j = 0; j < d.length; j += 4) { const R = d[j] / 255, G = d[j + 1] / 255, B = d[j + 2] / 255, l = 0.2126 * R + 0.7152 * G + 0.0722 * B; L.push(l); chroma += Math.max(R, G, B) - Math.min(R, G, B); all++; if (l > 0.12 && l < 0.88) { r += R; g += G; b += B; cnt++; } }
    }
  } finally { fr.close(); }
  const s = Float32Array.from(L).sort(); const q = (f) => s[Math.floor(f * (s.length - 1))]; let mean = 0; for (const v of s) mean += v; mean /= s.length; let sd = 0; for (const v of s) sd += (v - mean) ** 2;
  const k = Math.max(1, cnt); return { med: q(0.5), lo: q(0.02), hi: q(0.98), mean, sd: Math.sqrt(sd / s.length), r: r / k || 0.4, g: g / k || 0.4, b: b / k || 0.4, chroma: chroma / Math.max(1, all) };
}
const KT = 0.0035, KG = 0.003, r1 = (v) => Math.round(v), r2 = (v) => Math.round(v * 100) / 100;
export function autoParams(s) {
  const E = clamp(Math.log2(0.46 / Math.max(0.03, s.med)) * 0.8, -1.5, 1.5), g = Math.pow(2, E);
  const spread = Math.max(0.05, Math.min(1, s.hi * g) - Math.min(1, s.lo * g)); const contrast = clamp((0.86 / spread - 1) * 70, -25, 35);
  const T = clamp(((s.b - s.r) / (KT * (s.r + s.b))) * 0.6, -45, 45); const rb = (s.r * (1 + KT * T) + s.b * (1 - KT * T)) / 2; const tint = clamp(((1 - rb / Math.max(0.01, s.g)) / KG) * 0.6, -35, 35);
  return { exposure: r2(E), contrast: r1(contrast), temperature: r1(T), tint: r1(tint), saturation: s.chroma < 0.1 ? 118 : s.chroma < 0.18 ? 110 : s.chroma > 0.4 ? 95 : 104, vibrance: s.chroma < 0.18 ? 12 : 0 };
}
function matchParams(t, ref) {
  const E = clamp(Math.log2(Math.max(0.02, ref.mean) / Math.max(0.02, t.mean)), -2, 2);
  const contrast = clamp((ref.sd / Math.max(0.01, t.sd * Math.pow(2, E)) - 1) * 100, -50, 50);
  const q = ref.r / ref.b / (t.r / t.b), T = clamp((q - 1) / (KT * (q + 1)), -80, 80);
  const q2 = ref.g / ((ref.r + ref.b) / 2) / (t.g / ((t.r + t.b) / 2)), tint = clamp((1 - q2) / KG, -60, 60);
  return { exposure: r2(E), contrast: r1(contrast), temperature: r1(T), tint: r1(tint), saturation: clamp(Math.round((100 * ref.chroma) / Math.max(0.01, t.chroma)), 50, 170), vibrance: 0 };
}
function setColorFx(c, params, tag) {
  let fx = c.effects.find((f) => f.type === 'color' && f.data?.auto); if (!fx) { fx = newEffect('color'); c.effects.unshift(fx); }
  fx.data = { ...(fx.data || {}), auto: tag }; for (const [k, v] of Object.entries(params)) fx.params[k] = P(v);
}
const colorable = (ids) => (ids?.length ? ids.map((id) => store.project.clips[id]) : Object.values(store.project.clips)).filter((c) => c && (c.type === 'video' || c.type === 'image') && store.project.assets[c.assetId]);
/** Balance exposure, contrast and white balance of each clip. */
export async function autoColor(clipIds, { log = () => {}, onProgress = () => {} } = {}) {
  const clips = colorable(clipIds); if (!clips.length) throw new Error('Select video or photo clips');
  const out = [];
  for (let i = 0; i < clips.length; i++) { log(`Reading colors: ${clips[i].name}`); out.push([clips[i].id, autoParams(await clipStats(clips[i]))]); onProgress((i + 1) / clips.length); }
  store.commit('Auto color', (p) => { for (const [id, pr] of out) setColorFx(p.clips[id], pr, 'auto'); });
  log(`✓ Auto color on ${out.length} clip(s) — fine-tune in Inspector › Basic Correction`); return out.length;
}
/** Make clips look like the reference shot. */
export async function colorMatch(clipIds, referenceId, { log = () => {}, onProgress = () => {} } = {}) {
  const p = store.project; const ref = p.clips[referenceId]; if (!ref) throw new Error('Pick the reference shot');
  const clips = colorable(clipIds).filter((c) => c.id !== referenceId); if (!clips.length) throw new Error('Select the clips to match (plus pick a reference)');
  log(`Reference: ${ref.name}`); const rs = await clipStats(ref); const out = [];
  for (let i = 0; i < clips.length; i++) { log(`Matching ${clips[i].name}…`); out.push([clips[i].id, matchParams(await clipStats(clips[i]), rs)]); onProgress((i + 1) / clips.length); }
  store.commit('Color match', (pp) => { for (const [id, pr] of out) setColorFx(pp.clips[id], pr, 'match'); });
  log(`✓ ${out.length} clip(s) matched to ${ref.name}`); return out.length;
}

// ── scene detection ──────────────────────────────────────────────────
function sceneSig(id) { const d = id.data, hist = new Float32Array(64); for (let j = 0; j < d.length; j += 4) hist[(d[j] >> 6) * 16 + (d[j + 1] >> 6) * 4 + (d[j + 2] >> 6)]++; const n = d.length / 4; for (let k = 0; k < 64; k++) hist[k] /= n; return { hist, g: toGray(id) }; }
function sceneDist(a, b) { let hd = 0; for (let k = 0; k < 64; k++) hd += Math.abs(a.hist[k] - b.hist[k]); let md = 0; for (let i = 0; i < a.g.length; i++) md += Math.abs(a.g[i] - b.g[i]); return 0.6 * (hd / 2) + md / (a.g.length * 255); }
/** Source times where the shot changes inside a clip (sensitivity 0..100). */
export async function detectScenes(clipId, { sensitivity = 50, onProgress = () => {} } = {}) {
  const p = store.project; const c = p.clips[clipId]; const a = p.assets[c.assetId]; const span = srcSpan(c);
  const fps = clamp(2400 / span, 2, 8); const fr = await frameReader(a, 96); const ds = [], ts = [], sigs = [];
  try {
    let prev = null, i = 0;
    for (let t = c.in; t <= c.in + span + 1e-6; t += 1 / fps, i++) { const s = sceneSig(await fr.at(t)); if (prev) { ds.push(sceneDist(prev, s)); ts.push(t); sigs.push([prev, s]); } prev = s; if (i % 4 === 0) { onProgress((0.85 * (t - c.in)) / span); await sleep(0); } }
    const sorted = [...ds].sort((x, y) => x - y); const med = sorted[sorted.length >> 1] || 0; const thr = Math.max(lerp(0.5, 0.14, sensitivity / 100), med * 4);
    const cuts = []; let last = -1e9;
    for (let k = 0; k < ds.length; k++) if (ds[k] > thr && ds[k] >= (ds[k - 1] ?? 0) && ds[k] >= (ds[k + 1] ?? 0) && ts[k] - last > 0.6) { cuts.push(k); last = ts[k]; }
    const out = [];
    for (const k of cuts) { // refine to the exact frame
      let lo = ts[k] - 1 / fps, hi = ts[k]; const [A, B] = sigs[k];
      for (let it = 0; it < 5 && hi - lo > 1 / 60; it++) { const mid = (lo + hi) / 2; const s = sceneSig(await fr.at(mid)); if (sceneDist(s, A) < sceneDist(s, B)) lo = mid; else hi = mid; }
      out.push(Math.round(hi * 30) / 30);
    }
    onProgress(1); return out.filter((t) => t > c.in + 0.3 && t < c.in + span - 0.3);
  } finally { fr.close(); }
}
/** Split clips at every scene change. */
export async function splitScenes(clipIds, { sensitivity = 50, markers = false, log = () => {}, onProgress = () => {} } = {}) {
  const clips = videoClipsOf(clipIds); if (!clips.length) throw new Error('Select video clips (or add some to the timeline)');
  const plan = [];
  for (let i = 0; i < clips.length; i++) { const c = clips[i]; log(`Finding scene changes: ${c.name}`); const cuts = await detectScenes(c.id, { sensitivity, onProgress: (f) => onProgress((i + f) / clips.length) }); const rate = Math.max(0.01, c.props.speed.v); plan.push({ c, times: cuts.map((s) => c.start + (s - c.in) / rate) }); log(`  ${cuts.length} cut(s)`); }
  let n = 0;
  store.commit('Split at scene changes', (p) => {
    for (const { c, times } of plan) for (const t of times.sort((x, y) => y - x)) {
      const group = Object.values(p.clips).filter((o) => (o.id === c.id || (c.linkId && o.linkId === c.linkId) || (o.assetId === c.assetId && o.trackId === c.trackId)) && o.start < t - 1e-3 && clipEnd(o) > t + 1e-3);
      const link = uid('lnk'); for (const o of group) { const r = splitClipAt(p, o, t); if (r && o.linkId) r.linkId = link; } if (group.length) n++;
      if (markers) p.markers.push({ id: uid('mk'), time: t, type: 'marker', label: 'Scene', color: '#a78bfa' });
    }
  });
  log(`✓ Split at ${n} scene change(s)`); return n;
}

// ── smart slow motion ────────────────────────────────────────────────
/** Slow down the biggest action moments (or the moment under the playhead). */
export async function smartSlowMo(clipIds, { factor = 0.35, count = 3, length = 1.4, atPlayhead = false, log = () => {}, onProgress = () => {} } = {}) {
  const p = store.project; let clips = videoClipsOf(clipIds); const T = store.ui.time;
  if (atPlayhead) clips = clips.filter((c) => c.start <= T && clipEnd(c) > T);
  if (!clips.length) throw new Error(atPlayhead ? 'Put the playhead over a video clip' : 'Select video clips');
  const work = [];
  for (const c of clips) {
    if (c.props.speed.k?.length || c.reverse) { log(`${c.name}: skipped (already speed-ramped or reversed)`); continue; }
    const rate = Math.max(0.01, c.props.speed.v), s0 = c.in, s1 = c.in + srcSpan(c); let peaks = [];
    if (atPlayhead) peaks = [c.in + (T - c.start) * rate];
    else {
      const a = p.assets[c.assetId]; log(`Finding action peaks: ${c.name}`);
      const an = await runAnalysis(a, { mode: 'highlight', onProgress });
      const { score } = computeSignals(an, { duration: a.duration || an.until });
      const sc = Array.from(score);
      for (let k = 0; k < count; k++) {
        let bi = -1, bv = 0.4; for (let i = Math.ceil((s0 + length) / HOP); i < Math.floor((s1 - length) / HOP); i++) if (sc[i] > bv) { bv = sc[i]; bi = i; }
        if (bi < 0) break; peaks.push(bi * HOP); for (let i = Math.max(0, bi - Math.round(4 / HOP)); i < Math.min(sc.length, bi + Math.round(4 / HOP)); i++) sc[i] = 0;
      }
    }
    const ranges = peaks.map((t) => [clamp(t - length * 0.6, s0, s1), clamp(t + length * 0.4, s0, s1)]).filter(([x, y]) => y - x >= 0.5).sort((x, y) => x[0] - y[0]);
    if (ranges.length) work.push({ id: c.id, ranges, assetId: c.assetId, trackId: c.trackId });
    log(`${c.name}: ${ranges.length} slow-motion moment(s)`);
  }
  if (!work.length) throw new Error('No strong action moments found — put the playhead on the moment and use "at playhead"');
  store.commit('Smart slow motion', (pp) => {
    for (const w of work.sort((x, y) => pp.clips[y.id].start - pp.clips[x.id].start)) respeedRanges(pp, w.id, w.ranges, factor, { mute: true, badge: false });
    for (const c of Object.values(pp.clips)) if (work.some((w) => w.assetId === c.assetId) && Math.abs(c.props.speed.v - factor) < 1e-6) c.frameBlend = true;
  });
  const n = work.reduce((s, w) => s + w.ranges.length, 0); log(`✓ ${n} slow-motion moment(s) at ${Math.round(factor * 100)}% speed with frame blending`); return n;
}
