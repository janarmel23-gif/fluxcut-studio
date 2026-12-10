// On-device AI for video (all local, models download once then work offline):
//  • Video background removal without a green screen — MODNet matte per frame, baked to a grey matte video
//  • Magic mask — click a subject, SlimSAM segments it and follows it through the clip
//  • Depth maps — Depth Anything V2 (white = near) for AI portrait blur, depth fog and 3D photo parallax
//  • AI upscaling — Swin2SR 2× (4× = two passes), tiled so big frames fit in memory
//  • Tracked pen masks and 4-point (planar) corner-pin tracking with the built-in template tracker
import { store } from '../core/store.js';
import { canvas, clamp, sleep } from '../core/util.js';
import { srcTime, srcSpan, newEffect } from '../core/model.js';
import { P, val } from '../core/keyframes.js';
import { ensureRuntime, assetFromCanvas, importFile } from '../engine/media.js';
import { bakeVideo, alphaToGrey, canBake, grabFrame } from '../engine/bake.js';
import { clipGeometry, clipMatrix, applyM, invertM } from '../engine/renderer.js';
import { maskPoints, maskBounds } from '../engine/masks.js';
import { getPipeline, loadModel, transformers, webgpuInfo } from './models.js';
import { trackRegion } from './vision.js';
import * as ops from '../core/ops.js';

const S = () => store.project;
const MAX_VIDEO = 120; // seconds per pass for per-frame AI

function clipAndAsset(clipId, kinds = ['video', 'image']) {
  const p = S(), c = p.clips[clipId], a = c && p.assets[c.assetId];
  if (!c || !a || !kinds.includes(a.kind)) throw new Error(kinds.includes('image') ? 'Select a video or photo clip' : 'Select a video clip');
  return { p, c, a };
}
const rangeOf = (c, a) => { const s0 = Math.max(0, c.in), s1 = Math.min(a.duration || s0 + srcSpan(c), c.in + srcSpan(c)); return [s0, Math.max(s0 + 0.05, s1)]; };
async function rawFrom(T, cv) { return T.RawImage.fromCanvas ? T.RawImage.fromCanvas(cv) : T.RawImage.fromURL(cv.toDataURL()); }
function fitCanvas(src, maxW) {
  const iw = src.displayWidth || src.videoWidth || src.naturalWidth || src.width, ih = src.displayHeight || src.videoHeight || src.naturalHeight || src.height;
  const k = Math.min(1, maxW / iw); const c = canvas(Math.max(2, Math.round(iw * k)), Math.max(2, Math.round(ih * k)));
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height); return c;
}
async function stillOf(a) { const r = await ensureRuntime(a); if (!r?.img) throw new Error(`${a.name} is offline`); return r.img; }
const gpuOk = async () => (await webgpuInfo()).ok;

function setFx(clipId, type, data, label) {
  store.commit(label, (p) => {
    const cl = p.clips[clipId]; if (!cl) return;
    let fx = cl.effects.find((f) => f.type === type);
    if (!fx) { fx = newEffect(type); cl.effects.push(fx); }
    Object.assign(fx.data, data); fx.enabled = true;
  });
}

// ── video / photo cutout (MODNet) ────────────────────────────────────
export async function cutoutVideo(clipId, { log = () => {}, onProgress = () => {}, signal } = {}) {
  const { c, a } = clipAndAsset(clipId, ['video']);
  const [s0, s1] = rangeOf(c, a); if (s1 - s0 > MAX_VIDEO) throw new Error('Up to 2 minutes per pass — split the clip, then run it on each part');
  const T = await transformers();
  log('Loading the matting model (MODNet, on this device)…');
  const bg = await getPipeline('background-removal', 'Xenova/modnet', { dtype: 'fp32', gpu: true, onStatus: log });
  const fps = Math.min(a.fps || 30, (await gpuOk()) ? 15 : 10);
  log(`Separating the subject from the background, ${Math.round((s1 - s0) * fps)} frames…`);
  const asset = await bakeVideo(a, {
    t0: s0, t1: s1, fps, width: Math.min(512, a.width || 512), name: a.name, kind: 'matte', onProgress, signal,
    process: async (src, t, i, { W, H }) => {
      const work = fitCanvas(src, W); const out = await bg(await rawFrom(T, work)); const res = Array.isArray(out) ? out[0] : out;
      return alphaToGrey(res.toCanvas(), W, H);
    },
  });
  store.commit('Add matte asset', (p) => { p.assets[asset.id] = asset; });
  setFx(clipId, 'cutout', { matteAssetId: asset.id, luma: false, invert: false }, 'AI video cutout');
  log('✓ Background removed — put anything on a track below to place the subject on it');
  return asset;
}

// ── magic mask (SlimSAM) ─────────────────────────────────────────────
const SAM_REPO = 'Xenova/slimsam-77-uniform';
let samProc = null;
async function samKit(log) {
  const T = await transformers();
  const model = await loadModel('SamModel', SAM_REPO, { dtype: 'q8', gpu: true, onStatus: log });
  samProc ||= await T.AutoProcessor.from_pretrained(SAM_REPO);
  return { T, model, processor: samProc };
}
/** Segment the object under the given points on canvas cv → { canvas (grey), cx, cy, area } */
async function segment(K, cv, pts, labels) {
  const inputs = await K.processor(await rawFrom(K.T, cv), { input_points: [pts], input_labels: [labels] });
  const out = await K.model(inputs);
  const masks = await K.processor.post_process_masks(out.pred_masks, inputs.original_sizes, inputs.reshaped_input_sizes);
  const sc = out.iou_scores.data; let best = 0; for (let i = 1; i < sc.length; i++) if (sc[i] > sc[best]) best = i;
  const m = masks[0], dims = m.dims, H = dims[dims.length - 2], W = dims[dims.length - 1], off = best * W * H, d = m.data;
  const g = canvas(W, H), x = g.getContext('2d'), id = x.createImageData(W, H);
  let sx = 0, sy = 0, n = 0;
  for (let i = 0; i < W * H; i++) { const on = d[off + i] ? 255 : 0; const o = i * 4; id.data[o] = id.data[o + 1] = id.data[o + 2] = on; id.data[o + 3] = 255; if (on) { sx += i % W; sy += (i / W) | 0; n++; } }
  x.putImageData(id, 0, 0);
  const soft = canvas(W, H), sxx = soft.getContext('2d'); sxx.filter = 'blur(1px)'; sxx.drawImage(g, 0, 0);
  let cx = n ? sx / n : null, cy = n ? sy / n : null;
  if (n && !d[off + Math.round(cy) * W + Math.round(cx)]) { // centroid outside a concave shape: nearest pixel inside
    let bd = 1e18; for (let i = 0; i < W * H; i += 7) if (d[off + i]) { const px = i % W, py = (i / W) | 0, dd = (px - cx) ** 2 + (py - cy) ** 2; if (dd < bd) { bd = dd; cx = px; cy = py; } }
  }
  return { canvas: soft, cx, cy, area: n / (W * H), W, H };
}
/**
 * Click-to-mask: point = { u, v } in the clip's source frame at timeline time t. Photos get a still mask,
 * videos a tracked mask video. The result drives the clip's AI Cutout effect (Invert keeps the background).
 */
export async function magicMask(clipId, point, { track = true, log = () => {}, onProgress = () => {}, signal } = {}) {
  const { c, a } = clipAndAsset(clipId);
  if (point?.u == null || point.u < 0 || point.u > 1 || point.v < 0 || point.v > 1) throw new Error('Click on the subject inside the clip');
  log('Loading Segment Anything (SlimSAM, on this device)…');
  const K = await samKit(log);
  if (a.kind === 'image') {
    const cv = fitCanvas(await stillOf(a), 1024);
    log('Finding the object…');
    const r = await segment(K, cv, [[point.u * cv.width, point.v * cv.height]], [1]);
    if (!r.area) throw new Error('Nothing found there — click right on the subject');
    const m = await assetFromCanvas(r.canvas, `${a.name} (magic mask).png`, { internal: true });
    store.commit('Add mask asset', (p) => { p.assets[m.id] = m; });
    setFx(clipId, 'cutout', { matteAssetId: m.id, luma: true, invert: false }, 'Magic mask');
    log('✓ Subject masked'); return m;
  }
  const [s0, s1] = rangeOf(c, a);
  const gpu = await gpuOk();
  if (s1 - s0 > (gpu ? MAX_VIDEO : 30)) throw new Error(gpu ? 'Up to 2 minutes per pass — split the clip first' : 'Without a GPU (WebGPU) magic mask follows up to 30 s at a time — split the clip first');
  const fps = gpu ? 10 : 6, W0 = Math.min(640, a.width || 640), total = Math.max(1, Math.round((s1 - s0) * fps));
  const t0 = clamp(srcTime(c, clamp((point.t ?? store.ui.time) - c.start, 0, c.duration)), s0, s1);
  const firstIdx = clamp(Math.round((t0 - s0) * fps), 0, total - 1);
  // follow the object: each frame is prompted at the previous mask's centre; a sudden size jump = lost → hold the last mask
  const follower = () => {
    let prev = null;
    return async (cv) => {
      const p0 = prev ? [(prev.cx * cv.width) / prev.W, (prev.cy * cv.height) / prev.H] : [point.u * cv.width, point.v * cv.height];
      const r = await segment(K, cv, [p0], [1]);
      if (prev && (r.area < prev.area * 0.25 || r.area > prev.area * 4)) return prev.canvas;
      if (r.area > 0.0005) prev = r;
      return r.canvas;
    };
  };
  const black = canvas(W0, Math.round((W0 * (a.height || 9)) / (a.width || 16))); { const x = black.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, black.width, black.height); }
  const back = new Map(); let fixed = null;
  if (!track) {
    log('Finding the object…');
    const r = await segment(K, fitCanvas(await grabFrame(a, s0 + firstIdx / fps), W0), [[point.u * W0, point.v * black.height]], [1]);
    if (!r.area) throw new Error('Nothing found there — click right on the subject');
    fixed = r.canvas;
  } else if (firstIdx > 0) {
    log('Following the object backwards from your click…');
    const step = follower();
    for (let i = firstIdx; i >= 0; i--) {
      if (signal?.aborted) throw new Error('Cancelled');
      back.set(i, await step(fitCanvas(await grabFrame(a, s0 + i / fps), W0)));
      onProgress(((firstIdx - i + 1) / (firstIdx + 1)) * 0.35, `Masking backwards ${firstIdx - i + 1}/${firstIdx + 1}`);
      if (i % 3 === 0) await sleep(0);
    }
  }
  log(track ? 'Masking the object through the clip…' : 'Writing the mask…');
  const step = follower(), split = back.size ? 0.35 : 0;
  const asset = await bakeVideo(a, {
    t0: s0, t1: s1, fps, width: Math.min(512, a.width || 512), name: a.name, kind: 'magic mask', signal,
    onProgress: (f, m) => onProgress(split + f * (1 - split), m),
    process: async (src, t, i) => {
      if (fixed) return fixed;
      if (i < firstIdx) return back.get(i) || black;
      return step(fitCanvas(src, W0));
    },
  });
  store.commit('Add mask asset', (p) => { p.assets[asset.id] = asset; });
  setFx(clipId, 'cutout', { matteAssetId: asset.id, luma: false, invert: false }, 'Magic mask');
  log('✓ Object masked and tracked — tick “Invert” on the AI Cutout effect to keep everything else instead');
  return asset;
}

// ── depth maps (Depth Anything V2) ───────────────────────────────────
const DEPTH_REPO = 'onnx-community/depth-anything-v2-small';
/** Compute the depth map the clip's depth effects use (adds AI Portrait Blur when the clip has none). */
export async function computeDepth(clipId, { add = 'depthBlur', log = () => {}, onProgress = () => {}, signal } = {}) {
  const { c, a } = clipAndAsset(clipId);
  const T = await transformers();
  log('Loading Depth Anything V2 (on this device)…');
  const est = await getPipeline('depth-estimation', DEPTH_REPO, { dtype: 'q8', gpu: true, onStatus: log });
  const depthOf = async (src, maxW) => { const r = await est(await rawFrom(T, fitCanvas(src, maxW))); const d = Array.isArray(r) ? r[0] : r; return d.depth.toCanvas(); };
  let asset;
  if (a.kind === 'image') {
    log('Estimating depth…'); onProgress(0.3, 'Estimating depth…');
    const dc = await depthOf(await stillOf(a), 640);
    asset = await assetFromCanvas(dc, `${a.name} (depth).png`, { internal: true });
  } else {
    const [s0, s1] = rangeOf(c, a); if (s1 - s0 > MAX_VIDEO) throw new Error('Up to 2 minutes per pass — split the clip first');
    const fps = (await gpuOk()) ? 10 : 5;
    log(`Estimating depth for ${Math.round((s1 - s0) * fps)} frames…`);
    asset = await bakeVideo(a, { t0: s0, t1: s1, fps, width: Math.min(384, a.width || 384), name: a.name, kind: 'depth', onProgress, signal, process: (src, t, i, { W }) => depthOf(src, W) });
  }
  store.commit('Depth map', (p) => {
    p.assets[asset.id] = asset;
    const cl = p.clips[clipId]; let n = 0;
    for (const f of cl.effects) if (f.type === 'depthBlur' || f.type === 'depthFog' || f.type === 'parallax') { f.data.depthAssetId = asset.id; n++; }
    if (!n && add) { const f = newEffect(add); f.data.depthAssetId = asset.id; cl.effects.push(f); }
  });
  onProgress(1, 'Done');
  log('✓ Depth map ready — adjust focus, fog or parallax in the effect');
  return asset;
}

// ── AI upscaling (Swin2SR) ───────────────────────────────────────────
const SR_REPO = 'Xenova/swin2SR-classical-sr-x2-64';
async function upscale2x(T, up, src, onTile = () => {}) {
  const iw = src.width, ih = src.height, TS = 192, OV = 12;
  const out = canvas(iw * 2, ih * 2), ox = out.getContext('2d');
  const xs = [], ys = []; for (let x = 0; x < iw; x += TS) xs.push(x); for (let y = 0; y < ih; y += TS) ys.push(y);
  let k = 0;
  for (const y of ys) for (const x of xs) {
    const x0 = Math.max(0, x - OV), y0 = Math.max(0, y - OV), x1 = Math.min(iw, x + TS + OV), y1 = Math.min(ih, y + TS + OV);
    const tile = canvas(x1 - x0, y1 - y0); tile.getContext('2d').drawImage(src, x0, y0, x1 - x0, y1 - y0, 0, 0, x1 - x0, y1 - y0);
    const r = await up(await rawFrom(T, tile)); const img = (Array.isArray(r) ? r[0] : r).toCanvas();
    const sx = (x - x0) * 2, sy = (y - y0) * 2, w = Math.min(TS, iw - x) * 2, hh = Math.min(TS, ih - y) * 2;
    ox.drawImage(img, sx, sy, w, hh, x * 2, y * 2, w, hh);
    onTile(++k / (xs.length * ys.length)); await sleep(0);
  }
  return out;
}
/** factor 2 or 4. Photos are replaced by a sharper copy; videos (≤ 15 s, WebGPU) are baked at the new size. */
export async function upscaleClip(clipId, factor = 2, { log = () => {}, onProgress = () => {}, signal } = {}) {
  const { c, a } = clipAndAsset(clipId);
  const T = await transformers();
  log('Loading the upscaler (Swin2SR, on this device)…');
  const up = await getPipeline('image-to-image', SR_REPO, { dtype: 'q8', gpu: true, onStatus: log });
  const passes = factor >= 4 ? 2 : 1;
  const run = async (src, prog) => { let cur = src; for (let k = 0; k < passes; k++) cur = await upscale2x(T, up, cur, (f) => prog((k + f) / passes)); return cur; };
  if (a.kind === 'image') {
    const img = await stillOf(a); const iw = img.naturalWidth || img.width;
    const limit = passes === 2 ? 800 : 1600; // bigger photos are brought down to this first (their detail is usually softer anyway)
    if (iw > limit) log(`This photo is ${iw}px wide — working from a ${limit}px copy`);
    const big = await run(fitCanvas(img, limit), (f) => onProgress(f, `Upscaling ${Math.round(f * 100)}%`));
    const blob = await new Promise((res) => big.toBlob(res, 'image/png'));
    const na = await importFile(new File([blob], `${a.name.replace(/\.[^.]+$/, '')} (${factor}× AI).png`, { type: 'image/png' }), { meta: { upscaledFrom: a.id } });
    store.commit(`AI upscale ${factor}×`, (p) => { p.assets[na.id] = na; const cl = p.clips[clipId]; cl.assetId = na.id; if (cl.fit === 'none') { const r = iw / big.width; for (const k of ['scaleX', 'scaleY']) { cl.props[k].v *= r; for (const kk of cl.props[k].k || []) kk.v *= r; } } });
    log(`✓ Upscaled to ${big.width}×${big.height}`); return na;
  }
  if (!(await gpuOk())) throw new Error('Video upscaling needs WebGPU (Chrome or Edge with a graphics card) — photos work everywhere');
  if (!canBake()) throw new Error('Video upscaling needs WebCodecs (Chrome or Edge)');
  const [s0, s1] = rangeOf(c, a); if (s1 - s0 > 15) throw new Error('Upscale up to 15 s of video at a time — split the clip first');
  // big-but-blurry video (e.g. 480p enlarged to 1080p) is brought down to ≤ 960 px, where its real detail lives, then redrawn
  const inW = Math.min(a.width || 640, 960);
  if ((a.width || 0) > 960) log(`Working from a ${inW}px copy of this ${a.width}px video, then upscaling it back`);
  const fps = Math.min(30, a.fps || 30), W = Math.round(inW * Math.min(factor, passes === 2 ? 4 : 2));
  if (a.hasAudio && !c.audio?.detached) ops.detachAudio([clipId]); // keep the original sound
  const na = await bakeVideo(a, { t0: s0, t1: s1, fps, width: W, name: a.name, kind: `${factor}× AI`, internal: false, onProgress, signal, process: (src) => run(fitCanvas(src, inW), () => {}) });
  na.srcOffset = 0; // a replacement, not an aux layer: its frame 0 is source time s0
  store.commit(`AI upscale ${factor}×`, (p) => { p.assets[na.id] = na; const cl = p.clips[clipId]; cl.assetId = na.id; cl.in = Math.max(0, cl.in - s0); cl.audio.detached = true; });
  log(`✓ Upscaled video to ${na.width || W}px wide`); return na;
}

// ── tracking: pen masks and corner pins ──────────────────────────────
const envOf = (p) => ({ project: p, assets: p.assets, W: p.settings.width, H: p.settings.height, scale: 1, playing: false, beats: [] });
function mapper(c, t, p = S()) {
  const E = envOf(p), g = clipGeometry(c, t - c.start, E), M = clipMatrix(c, t, E, g), Mi = invertM(M);
  return {
    toProj: (u, v) => applyM(M, -g.w / 2 + u * g.w, -g.h / 2 + v * g.h),
    fromProj: (x, y) => { const [lx, ly] = applyM(Mi, x, y); return [(lx + g.w / 2) / g.w, (ly + g.h / 2) / g.h]; },
    pinToProj: (X, Y) => applyM(M, -g.cw / 2 + g.cx + (X / 100) * g.cw, -g.ch / 2 + g.cy + (Y / 100) * g.ch),
    projToPin: (x, y) => { const [lx, ly] = applyM(Mi, x, y); return [((lx + g.cw / 2 - g.cx) / g.cw) * 100, ((ly + g.ch / 2 - g.cy) / g.ch) * 100]; },
  };
}
async function trackBoth(a, region, ref, s0, s1, fps, onProgress, from = 0, span = 1) {
  const fwd = [], back = []; for (let t = ref; t <= s1 + 1e-6; t += 1 / fps) fwd.push(t); for (let t = ref; t >= s0 - 1e-6; t -= 1 / fps) back.push(t);
  const n = fwd.length + back.length;
  const F = await trackRegion(a, region, fwd, { onProgress: (f) => onProgress(from + span * ((f * fwd.length) / n)) });
  let pts = F.points;
  if (back.length > 1) { const B = await trackRegion(a, region, back, { onProgress: (f) => onProgress(from + span * ((fwd.length + f * back.length) / n)) }); pts = [...B.points.slice(1).reverse(), ...pts]; }
  return pts.map((q, i, arr) => { let sx = 0, sy = 0, k = 0; for (let j = Math.max(0, i - 1); j <= Math.min(arr.length - 1, i + 1); j++) { sx += arr[j].x; sy += arr[j].y; k++; } return { t: q.t, x: sx / k, y: sy / k, s: q.s }; });
}
/** Make a pen mask follow what it covers (tracks the mask's centre region from the playhead). */
export async function trackMask(clipId, maskId, { log = () => {}, onProgress = () => {} } = {}) {
  const { c, a } = clipAndAsset(clipId, ['video']);
  const m = c.masks?.find((x) => x.id === maskId); if (!m) throw new Error('Pick a mask to track');
  const local = clamp(store.ui.time - c.start, 0, c.duration);
  const b = maskBounds(maskPoints({ ...m, track: null }, c, local));
  const cx = clamp((b.x0 + b.x1) / 2, 0.02, 0.98), cy = clamp((b.y0 + b.y1) / 2, 0.02, 0.98);
  const w = clamp(b.x1 - b.x0, 0.04, 0.3), hh = clamp(b.y1 - b.y0, 0.04, 0.3);
  const region = { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - hh / 2, 0, 1 - hh), w, h: hh };
  const [s0, s1] = rangeOf(c, a); if (s1 - s0 > 300) throw new Error('Track up to 5 minutes at a time — split the clip first');
  const ref = clamp(srcTime(c, local), s0, s1), fps = s1 - s0 <= 20 ? 24 : 12;
  log('Tracking the mask (on this device)…');
  const pts = await trackBoth(a, region, ref, s0, s1, fps, onProgress);
  const lost = pts.filter((q) => q.s < 0.5).length / pts.length;
  store.commit('Track mask', (p) => {
    const cl = p.clips[clipId], mm = cl.masks.find((x) => x.id === maskId); if (!mm) return;
    if (mm.track) { // re-tracking: keep the mask where it shows now
      const shown = maskPoints(mm, cl, local)[0], raw = maskPoints({ ...mm, track: null }, cl, local)[0];
      const dx = shown.x - raw.x, dy = shown.y - raw.y, mv = (q) => ({ ...q, x: q.x + dx, y: q.y + dy });
      if (dx || dy) { mm.pts = mm.pts.map(mv); for (const k of mm.keys || []) k.pts = k.pts.map(mv); }
    }
    mm.track = { t0: ref, pts: pts.map(({ t, x, y }) => ({ t: +t.toFixed(4), x: +x.toFixed(5), y: +y.toFixed(5) })) };
  });
  log(lost > 0.25 ? '⚠ Tracked, but the object was hard to follow in places — check the mask and redraw where it drifts' : '✓ Mask tracked');
  return pts.length;
}
/** Planar (4-point) tracking: follow the four corner pins on the video under this clip and keyframe them. */
export async function trackCornerPin(clipId, fxId, { log = () => {}, onProgress = () => {} } = {}) {
  const p = S(), O = p.clips[clipId]; const fx = O?.effects.find((f) => f.id === fxId && f.type === 'cornerPin');
  if (!fx) throw new Error('Add a Corner Pin effect first');
  const T0 = store.ui.time; if (T0 < O.start || T0 >= O.start + O.duration) throw new Error('Put the playhead over this clip, then line the corners up with the surface to follow');
  const oIdx = p.tracks.findIndex((t) => t.id === O.trackId);
  const B = p.tracks.slice(oIdx + 1).filter((t) => t.kind !== 'audio' && !t.hidden).flatMap((t) => Object.values(p.clips).filter((x) => x.trackId === t.id && x.type === 'video' && x.start <= T0 && T0 < x.start + x.duration))[0];
  if (!B) throw new Error('No video under this clip at the playhead — the corners are tracked on the video below');
  const a = p.assets[B.assetId]; const sp = Math.max(0.01, B.props.speed.v);
  if (B.props.speed.k?.length || B.reverse) throw new Error('Corner tracking needs the video below at a constant forward speed');
  const fo = mapper(O, T0), fb = mapper(B, T0);
  const lt = T0 - O.start;
  const corners = ['tl', 'tr', 'br', 'bl'].map((k) => fb.fromProj(...fo.pinToProj(val(fx.params[k + 'X'], lt), val(fx.params[k + 'Y'], lt))));
  if (corners.some(([u, v]) => u < 0 || u > 1 || v < 0 || v > 1)) throw new Error('Every corner must sit inside the video below — drag the pins onto the surface first');
  const lo = Math.max(O.start, B.start), hi = Math.min(O.start + O.duration, B.start + B.duration);
  const s0 = srcTime(B, lo - B.start), s1 = srcTime(B, hi - B.start), ref = srcTime(B, T0 - B.start);
  if (s1 - s0 > 120) throw new Error('Corner tracking works on up to 2 minutes of overlap — split the clips first');
  const fps = s1 - s0 <= 20 ? 20 : 12, R = 0.045;
  const tracks = [];
  for (const [i, [u, v]] of corners.entries()) {
    log(`Tracking corner ${i + 1} of 4…`);
    tracks.push(await trackBoth(a, { x: clamp(u - R / 2, 0, 1 - R), y: clamp(v - R / 2, 0, 1 - R), w: R, h: R }, ref, s0, s1, fps, onProgress, i / 4, 1 / 4));
  }
  const n = Math.min(...tracks.map((t) => t.length));
  store.commit('Track corner pin', (pp) => {
    const cl = pp.clips[clipId], f = cl.effects.find((x) => x.id === fxId); const keys = Object.fromEntries(Object.keys(f.params).map((k) => [k, []]));
    for (let j = 0; j < n; j++) {
      const st = tracks[0][j].t, tt = B.start + (st - B.in) / sp; if (tt < cl.start - 1e-6 || tt > cl.start + cl.duration + 1e-6) continue;
      const mo = mapper(cl, Math.min(tt, cl.start + cl.duration - 1e-4), pp), mb = mapper(B, Math.min(tt, B.start + B.duration - 1e-4), pp);
      ['tl', 'tr', 'br', 'bl'].forEach((k, i) => { const q = tracks[i][j]; const [X, Y] = mo.projToPin(...mb.toProj(q.x, q.y)); keys[k + 'X'].push({ t: +(tt - cl.start).toFixed(4), v: +X.toFixed(2), ease: 'linear' }); keys[k + 'Y'].push({ t: +(tt - cl.start).toFixed(4), v: +Y.toFixed(2), ease: 'linear' }); });
    }
    for (const [k, list] of Object.entries(keys)) if (list.length) { list.sort((x, y) => x.t - y.t); f.params[k] = { ...P(list[0].v), k: list }; }
  });
  log('✓ Corners tracked — the clip now sticks to the surface');
  return n;
}
