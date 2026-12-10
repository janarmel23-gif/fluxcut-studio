// Remove an object from video, and smart extend. Both run on this device.
//  • Remove object: you draw a box, the tracker follows it, and each frame's box is filled with the background
//    seen in nearby frames once the object has moved away (aligned for camera moves, median of several frames).
//    Whatever no frame ever showed is painted in from the surroundings (inpaint). The result is a patch layer
//    on a new track above the clip, cut to the tracked box with a soft mask: delete it to undo, the original
//    clip is never changed.
//  • Smart extend: a clip that is a little too short fills the gap after (or before) it by slowing its last
//    (or first) second with optical-flow in-between frames. Frames are interpolated, not invented.
import { store } from '../core/store.js';
import { clamp, uid, sleep } from '../core/util.js';
import { newTrack, clipEnd, srcSpan, trackClips } from '../core/model.js';
import { splitClipAt } from '../core/ops.js';
import { trackRegion } from './vision.js';
import { bakeVideo, grabFrame, canBake } from '../engine/bake.js';
import { newMask, rectPts } from '../engine/masks.js';
import { inpaint } from './models.js';

// ── pure helpers (tested) ────────────────────────────────────────────
/** Frame offsets to borrow from, nearest first: ±3, ±6, ±10 … up to ±maxOff. */
export function borrowOffsets(maxOff) {
  const out = []; let d = 3;
  while (d <= maxOff) { out.push(d, -d); d = Math.max(d + 1, Math.round(d * 1.5)); }
  return out;
}
/** Median of up to n small values (n ≤ 8), in place. */
export function median(arr, n) {
  for (let i = 1; i < n; i++) { const v = arr[i]; let j = i - 1; while (j >= 0 && arr[j] > v) { arr[j + 1] = arr[j]; j--; } arr[j + 1] = v; }
  return n & 1 ? arr[n >> 1] : (arr[(n >> 1) - 1] + arr[n >> 1]) / 2;
}
/** Box (px) of the object at frame i: tracked centre, drawn size, padded. */
export function boxAt(pt, bw, bh, W, H, pad = 1.25) {
  const w = Math.min(W, Math.round(bw * W * pad) + 4), h = Math.min(H, Math.round(bh * H * pad) + 4);
  const x = clamp(Math.round(pt.x * W - w / 2), 0, W - w), y = clamp(Math.round(pt.y * H - h / 2), 0, H - h);
  return { x, y, w, h };
}
/** Union of boxes grown by m px, clamped to the frame. */
export function unionBox(boxes, m, W, H) {
  let x0 = W, y0 = H, x1 = 0, y1 = 0;
  for (const b of boxes) { x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
  x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(W, x1 + m); y1 = Math.min(H, y1 + m);
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}
/**
 * Camera shift between two crops (grey Float32, same size cw×ch): the (dx, dy) so that b(x+dx, y+dy) ≈ a(x, y),
 * measured on a ring around box (crop coords) — the object itself is ignored. Coarse-to-fine SAD search.
 */
export function ringShift(a, b, cw, ch, box, R = 12, ring = 8) {
  const pts = [];
  const x0 = box.x - ring, y0 = box.y - ring, x1 = box.x + box.w + ring, y1 = box.y + box.h + ring;
  for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
    if (x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h) continue;
    if (x - R < 0 || y - R < 0 || x + R >= cw || y + R >= ch) continue;
    pts.push(y * cw + x);
  }
  if (pts.length < 20) return { dx: 0, dy: 0, err: Infinity };
  const sad = (dx, dy) => { const o = dy * cw + dx; let s = 0; for (const i of pts) s += Math.abs(a[i] - b[i + o]); return s / pts.length; };
  let best = { dx: 0, dy: 0, err: sad(0, 0) };
  for (let dy = -R; dy <= R; dy += 3) for (let dx = -R; dx <= R; dx += 3) { const e = sad(dx, dy); if (e < best.err) best = { dx, dy, err: e }; }
  const c = { ...best };
  for (let dy = c.dy - 2; dy <= c.dy + 2; dy++) for (let dx = c.dx - 2; dx <= c.dx + 2; dx++) { if (Math.abs(dx) > R || Math.abs(dy) > R) continue; const e = sad(dx, dy); if (e < best.err) best = { dx, dy, err: e }; }
  return best;
}
/**
 * Fill box i of `crops` (RGBA Uint8ClampedArray per frame, cw×ch, union-crop coords) from other frames.
 * boxes: per-frame object box in crop coords. Returns { rgba (box-sized), hole (Uint8Array, 1 = not filled) }.
 */
export function fillFromNeighbours(i, crops, greys, boxes, cw, ch, { maxOff = 60, take = 5, R = 12 } = {}) {
  const bx = boxes[i], n = bx.w * bx.h, rgba = new Uint8ClampedArray(n * 4), hole = new Uint8Array(n).fill(1);
  const cand = [], seen = new Uint8Array(n);
  const vals = [new Float32Array(8), new Float32Array(8), new Float32Array(8)], cnt = new Uint8Array(n);
  const acc = new Float32Array(n * 3 * take);
  for (const off of borrowOffsets(maxOff)) {
    const j = i + off; if (j < 0 || j >= crops.length) continue;
    const bj = boxes[j];
    if (bj.x < bx.x + bx.w && bj.x + bj.w > bx.x && bj.y < bx.y + bx.h && bj.y + bj.h > bx.y && Math.abs(bj.x - bx.x) < bx.w * 0.25 && Math.abs(bj.y - bx.y) < bx.h * 0.25) continue; // object still there
    const sh = ringShift(greys[i], greys[j], cw, ch, bx, R);
    if (sh.err > 28) continue; // too different (cut, flash, big motion)
    cand.push(j);
    const src = crops[j];
    for (let y = 0; y < bx.h; y++) for (let x = 0; x < bx.w; x++) {
      const k = y * bx.w + x; if (cnt[k] >= take) continue;
      const sx = bx.x + x + sh.dx, sy = bx.y + y + sh.dy; if (sx < 0 || sy < 0 || sx >= cw || sy >= ch) continue;
      if (sx >= bj.x && sx < bj.x + bj.w && sy >= bj.y && sy < bj.y + bj.h) continue; // the object covers it there too
      const o = (sy * cw + sx) * 4, a = (k * take + cnt[k]) * 3;
      acc[a] = src[o]; acc[a + 1] = src[o + 1]; acc[a + 2] = src[o + 2]; cnt[k]++; seen[k] = 1;
    }
    if (cand.length >= take * 2) break;
  }
  for (let k = 0; k < n; k++) {
    const m = cnt[k]; if (!m) continue;
    for (let c = 0; c < 3; c++) { for (let q = 0; q < m; q++) vals[c][q] = acc[(k * take + q) * 3 + c]; rgba[k * 4 + c] = median(vals[c], m); }
    rgba[k * 4 + 3] = 255; hole[k] = 0;
  }
  return { rgba, hole, used: cand.length };
}
/** Smart extend plan: tail of `tail` timeline seconds stretched over tail + extra; speed floor `minRate`. */
export function planExtend({ duration, rate = 1, extra, tail = 1.2, minRate = 0.35 }) {
  const t = Math.min(tail, duration * 0.5);
  if (!(t > 0.1) || !(extra > 0)) return null;
  const src = t * rate; let ext = extra, newRate = src / (t + ext);
  if (newRate < minRate * rate) { newRate = minRate * rate; ext = src / newRate - t; }
  return { tail: t, extra: ext, rate: newRate, partial: ext < extra - 1e-6 };
}

// ── remove object ────────────────────────────────────────────────────
const S = () => store.project;
/** region: {x,y,w,h} 0..1 of the source frame, drawn at source time refSt. */
export async function removeObject(clipId, region, refSt, { log = () => {}, onProgress = () => {}, signal } = {}) {
  const p0 = S(), c = p0.clips[clipId], a = c && p0.assets[c.assetId];
  if (!c || c.type !== 'video' || !a) throw new Error('Select a video clip');
  if (c.props.speed.k?.length || c.reverse) throw new Error('Remove the speed ramp / reverse first (or split the clip)');
  if (!canBake()) throw new Error('Object removal needs WebCodecs video encoding (Chrome or Edge)');
  if (![region?.x, region?.y, region?.w, region?.h].every(Number.isFinite) || region.w <= 0 || region.h <= 0) throw new Error('Draw a box around the object first');
  const s0 = Math.max(0, c.in), s1 = Math.min(a.duration || s0 + srcSpan(c), c.in + srcSpan(c));
  if (s1 - s0 > 20) throw new Error('Remove objects from up to 20 s at a time — split the clip first');
  const fps = Math.min(30, Math.round(a.fps || 30)), total = Math.max(1, Math.round((s1 - s0) * fps));
  const times = Array.from({ length: total }, (_, i) => Math.min(s1 - 1e-3, s0 + i / fps));
  const k0 = clamp(Math.round((refSt - s0) * fps), 0, total - 1);
  // 1 · track the box both ways from the frame it was drawn on
  log('Tracking the object…');
  const fwd = times.slice(k0), back = times.slice(0, k0 + 1).reverse();
  const F = await trackRegion(a, region, fwd, { onProgress: (f) => onProgress(0.2 * f * (fwd.length / total)) });
  let pts = F.points;
  if (back.length > 1) { const B = await trackRegion(a, region, back, { onProgress: (f) => onProgress(0.2 * (fwd.length + f * back.length) / total) }); pts = [...B.points.slice(1).reverse(), ...pts]; }
  pts = pts.map((q, i, arr) => { let sx = 0, sy = 0, n = 0; for (let j = Math.max(0, i - 2); j <= Math.min(arr.length - 1, i + 2); j++) { sx += arr[j].x; sy += arr[j].y; n++; } return { t: q.t, x: sx / n, y: sy / n }; });
  if (signal?.aborted) throw new Error('Cancelled');
  // 2 · read the area around the object in every frame (small crops keep memory low)
  const sw = a.width || 1280, sh = a.height || 720;
  let W = Math.min(sw, 1280); let H = Math.round((W * sh) / sw / 2) * 2; W = Math.round(W / 2) * 2;
  const R = 12, M = R + 10;
  let boxesPx = pts.map((q) => boxAt(q, region.w, region.h, W, H));
  let U = unionBox(boxesPx, M, W, H);
  const budget = 450e6; // bytes for the crop cache
  if (U.w * U.h * 5 * total > budget) { const f = Math.sqrt(budget / (U.w * U.h * 5 * total)); W = Math.max(320, Math.round((W * f) / 2) * 2); H = Math.round((W * sh) / sw / 2) * 2; boxesPx = pts.map((q) => boxAt(q, region.w, region.h, W, H)); U = unionBox(boxesPx, M, W, H); log(`Working at ${W}px wide to fit in memory`); }
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const cx = cv.getContext('2d', { willReadFrequently: true });
  const crops = [], greys = [];
  log(`Reading ${total} frames…`);
  for (let i = 0; i < total; i++) {
    if (signal?.aborted) throw new Error('Cancelled');
    const src = await grabFrame(a, times[i]); cx.drawImage(src, 0, 0, W, H); // cached by the frame source: not ours to close
    const d = cx.getImageData(U.x, U.y, U.w, U.h).data; crops.push(d);
    const g = new Float32Array(U.w * U.h); for (let q = 0, o = 0; q < g.length; q++, o += 4) g[q] = 0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2]; greys.push(g);
    if (i % 4 === 0) { onProgress(0.2 + 0.25 * (i / total)); await sleep(0); }
  }
  const boxes = boxesPx.map((b) => ({ x: b.x - U.x, y: b.y - U.y, w: b.w, h: b.h }));
  // 3 · fill each frame's box from its neighbours, inpaint the rest, and bake the patch video
  let filled = 0, painted = 0;
  const mk = document.createElement('canvas'); mk.width = W; mk.height = H; const mx = mk.getContext('2d');
  const patchAsset = await bakeVideo(a, {
    t0: s0, t1: s0 + total / fps, fps, width: W, name: a.name, kind: 'object removed', internal: true, signal,
    onProgress: (f, m) => onProgress(0.45 + 0.55 * f, m),
    process: async (src, t, i, { W: OW, H: OH }) => {
      const out = document.createElement('canvas'); out.width = OW; out.height = OH; const ox = out.getContext('2d', { willReadFrequently: true });
      ox.drawImage(src, 0, 0, OW, OH);
      const fi = Math.min(total - 1, i), bx = boxes[fi], r = fillFromNeighbours(fi, crops, greys, boxes, U.w, U.h, { maxOff: Math.round(fps * 3), R });
      const img = ox.getImageData(U.x + bx.x, U.y + bx.y, bx.w, bx.h); let holes = 0;
      for (let k = 0; k < bx.w * bx.h; k++) if (!r.hole[k]) { img.data.set(r.rgba.subarray(k * 4, k * 4 + 4), k * 4); } else holes++;
      ox.putImageData(img, U.x + bx.x, U.y + bx.y);
      if (holes) { // never seen behind the object: paint it in from around
        mx.clearRect(0, 0, W, H); const md = mx.createImageData(bx.w, bx.h);
        for (let k = 0; k < bx.w * bx.h; k++) if (r.hole[k]) md.data[k * 4 + 3] = 255;
        mx.putImageData(md, U.x + bx.x, U.y + bx.y);
        const patch = inpaint(out, mk, 40); if (patch) ox.drawImage(patch, 0, 0);
        painted++;
      }
      if (holes < bx.w * bx.h * 0.5) filled++;
      return out;
    },
  });
  // 4 · patch layer above the clip, cut to the tracked box
  const pad = 1.25, bw = Math.min(1, region.w * pad), bh = Math.min(1, region.h * pad), ref = pts[k0];
  const mask = newMask(rectPts(ref.x - bw / 2, ref.y - bh / 2, ref.x + bw / 2, ref.y + bh / 2), { name: 'Removed object', feather: Math.round(Math.max(4, Math.min(bw * sw, bh * sh) * 0.12)) });
  mask.track = { t0: ref.t, pts: pts.map((q) => ({ t: q.t, x: q.x, y: q.y })) };
  let patchId = null;
  store.commit('Remove object', (p) => {
    const orig = p.clips[clipId]; p.assets[patchAsset.id] = patchAsset; patchAsset.srcOffset = 0;
    const ti = p.tracks.findIndex((t) => t.id === orig.trackId), tr = newTrack('video', 'Object removal'); p.tracks.splice(ti, 0, tr);
    const n = structuredClone(orig); n.id = patchId = uid('clp'); n.trackId = tr.id; n.assetId = patchAsset.id; n.in = orig.in - s0; n.name = `Removed object · ${orig.name}`;
    n.masks = [mask]; n.transitionIn = null; n.transitionOut = null; n.linkId = null; n.audio = { ...n.audio, muted: true, detached: true }; n.removal = { of: orig.id };
    if (n.fit === 'none') { const k = sw / W; for (const key of ['scaleX', 'scaleY']) { n.props[key].v *= k; for (const kk of n.props[key].k || []) kk.v *= k; } }
    if (!orig.groupId) orig.groupId = uid('grp'); n.groupId = orig.groupId;
    p.clips[n.id] = n;
  });
  log(`✓ Object removed on ${total} frames: ${filled} filled from the background around them${painted ? `, ${painted} partly painted in` : ''}. It is a separate layer (“Object removal” track) — delete it to undo, or turn its mask feather up to soften the edge.`);
  return patchId;
}

// ── smart extend ─────────────────────────────────────────────────────
/** side: 'end' (fill the gap after the clip) | 'start' (the gap before). seconds: how much (default: the gap, or 1 s). */
export function smartExtend(clipId, { side = 'end', seconds = null, log = () => {} } = {}) {
  const p0 = S(), c = p0.clips[clipId];
  if (!c || c.type !== 'video') throw new Error('Select a video clip');
  if (c.props.speed.k?.length || c.reverse) throw new Error('Remove the speed ramp / reverse first');
  const others = trackClips(p0, c.trackId).filter((x) => x.id !== c.id);
  const gap = side === 'end'
    ? Math.min(...others.filter((x) => x.start >= clipEnd(c) - 1e-4).map((x) => x.start), Infinity) - clipEnd(c)
    : c.start - Math.max(...others.filter((x) => clipEnd(x) <= c.start + 1e-4).map(clipEnd), 0);
  let extra = seconds ?? (Number.isFinite(gap) && gap > 1e-3 && gap <= 3 ? gap : 1); // a small gap is filled; otherwise 1 s
  if (Number.isFinite(gap)) extra = Math.min(extra, Math.max(0, gap));
  if (side === 'start') extra = Math.min(extra, c.start);
  if (!(extra > 1 / 60)) throw new Error(side === 'end' ? 'There is no room after this clip — move the next clip first' : 'There is no room before this clip');
  const rate0 = Math.max(0.01, c.props.speed.v), plan = planExtend({ duration: c.duration, rate: rate0, extra });
  if (!plan) throw new Error('This clip is too short to extend');
  store.commit('Smart extend', (p) => {
    const cl = p.clips[clipId];
    if (side === 'end') {
      const r = splitClipAt(p, cl, clipEnd(cl) - plan.tail) || cl;
      r.props.speed.v = plan.rate; r.duration = plan.tail + plan.extra; r.frameBlend = 'optical'; r.extended = { side, extra: plan.extra };
      if (r !== cl) { r.name = `${cl.name} (extended)`; if (!cl.groupId) cl.groupId = uid('grp'); r.groupId = cl.groupId; }
    } else {
      const r = splitClipAt(p, cl, cl.start + plan.tail); // cl keeps the head
      cl.props.speed.v = plan.rate; cl.start -= plan.extra; cl.duration = plan.tail + plan.extra; cl.frameBlend = 'optical'; cl.extended = { side, extra: plan.extra };
      if (r) { if (!cl.groupId) cl.groupId = uid('grp'); r.groupId = cl.groupId; }
    }
  });
  const msg = `✓ Extended ${side === 'end' ? 'the end' : 'the start'} by ${plan.extra.toFixed(2)} s (${side === 'end' ? 'last' : 'first'} ${plan.tail.toFixed(1)} s slowed to ${Math.round((plan.rate / rate0) * 100)}% with optical-flow in-between frames)${plan.partial ? ` — that is as far as it stays smooth; ${(extra - plan.extra).toFixed(2)} s still empty` : ''}`;
  log(msg); return plan;
}
