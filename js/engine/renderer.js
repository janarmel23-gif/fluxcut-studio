// @ts-check
// Compositor: evaluates the timeline at time t and draws every visual layer
// (video, image, text, captions, shapes, solids, adjustment layers) with effect stacks,
// keyframed transforms, motion effects, blend modes and transitions.
import { val } from '../core/keyframes.js';
import { scratch, scratchNS, clamp, noise1, deg2rad, canvas, hexToRgb, hash } from '../core/util.js';
import { BLEND_MODES, EFFECT_DEFS, FILTERS } from '../core/defs.js';
import { srcTime, trackClips, clipEnd, prevAdjacent, fitScale } from '../core/model.js';
import { multicamSource } from '../core/compound.js';
import { runtime, videoFor, syncVideo, ensureRuntime } from './media.js';
import { gpuPass } from './gl.js';
import { mixTransition, splitRGB } from './transitions.js';
import { mosaicCanvas } from './mosaic.js';
import { drawTheme } from './themes.js';
import { EXTRA_FX, applyExtra } from './fxExtra.js';
import { PACK_FX, applyPack, drawGenerator, GENERATOR_KINDS } from './fxPack.js';
import { peekFrame, frameDuration } from './frames.js';
import { interpolate } from './interp.js';
import { applyMasks, hasMasks } from './masks.js';
import { hasGrade, applyGradeCanvas } from './grade.js';
import { exprScope } from './exprEnv.js';
import { has3D, mapper3D, drawMesh } from '../core/space3d.js';
import { framePath, coverRect, drawDevice, deviceScreenR } from '../core/frames.js';
import { drawStrokes, revealAt } from './drawing.js';
import { drawChart } from './charts.js';
import { keywordFlags } from '../core/keywords.js';

export const evalParams = (fx, local) => { const o = {}; for (const [k, p] of Object.entries(fx.params)) o[k] = val(p, local); return o; };

/** Which clips draw on a track at time t (handles transition windows). */
export function trackEntries(project, track, t) {
  const clips = trackClips(project, track.id).filter((c) => c.enabled !== false);
  for (const b of clips) {
    const tr = b.transitionIn; if (!tr || !tr.duration) continue;
    const half = tr.duration / 2;
    if (t >= b.start - half && t < b.start + half) {
      const a = prevAdjacent(project, b);
      return [{ kind: 'transition', a, b, type: tr.type, p: clamp((t - (b.start - half)) / tr.duration, 0, 1) }];
    }
  }
  const c = clips.find((c) => c.start <= t + 1e-6 && t < clipEnd(c)); // tolerance: a start of 8.9e-16 s must still show at 0:00
  return c ? [{ kind: 'single', clip: c }] : [];
}

/** All visual clips needed for frame t (export uses this to pre-seek videos). */
export function activeVisualClips(project, t) {
  const out = [];
  for (const tr of project.tracks) {
    if (tr.kind === 'audio' || tr.hidden) continue;
    for (const e of trackEntries(project, tr, t)) {
      if (e.kind === 'single') out.push(e.clip); else { if (e.a) out.push(e.a); out.push(e.b); }
    }
  }
  return out;
}

/** Render the composite at time t into `target` (canvas sized W*scale × H*scale). */
// The WebGPU renderer (engine/gpu) registers itself here; it returns false when it can't take the frame.
let gpuRoute = null;
export const setGpuRoute = (fn) => { gpuRoute = fn; };
export function renderFrame(target, project, t, opts = {}) {
  if (gpuRoute && !opts.depth && !opts.noGpu && gpuRoute(target, project, t, opts)) return;
  const { width: W, height: H, background } = project.settings;
  const scale = opts.scale ?? target.width / W;
  const ctx = target.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.filter = 'none';
  if (opts.transparent) ctx.clearRect(0, 0, target.width, target.height); // alpha export (WebM alpha / PNG)
  else { ctx.fillStyle = background || '#000'; ctx.fillRect(0, 0, target.width, target.height); }
  const env = { project, assets: project.assets, W, H, scale, playing: !!opts.playing, exact: !!opts.exact, beats: (project.markers || []).filter((m) => m.type === 'beat').map((m) => m.time), target, depth: opts.depth || 0 };
  const hide = matteTracks(project); // tracks used as a Track Matte don't draw by themselves
  const tracks = project.tracks.filter((tr) => tr.kind !== 'audio' && !tr.hidden && !hide.has(tr.id)).reverse(); // bottom → top
  for (const tr of tracks) {
    for (const e of trackEntries(project, tr, t)) {
      if (e.kind === 'single') drawClip(ctx, e.clip, t, env);
      else drawTransition(ctx, e, t, env);
    }
  }
}

export function matteTracks(project) {
  const s = new Set();
  for (const c of Object.values(project.clips)) if (c.effects?.length) for (const f of c.effects) if (f.type === 'trackMatte' && f.enabled && f.data?.track && f.data.hideMatte !== false) s.add(f.data.track);
  return s;
}

export function drawTransition(ctx, e, t, env) {
  const w = ctx.canvas.width, h = ctx.canvas.height;
  if (e.b.type === 'adjustment') { drawClip(ctx, e.b, t, env); return; }
  const A = scratch('trA', w, h), B = scratch('trB', w, h);
  if (e.a) drawClip(A._ctx, e.a, t, env, true);
  drawClip(B._ctx, e.b, t, env, true);
  const out = scratch('trOut', w, h);
  mixTransition(out._ctx, e.a ? A : null, B, e.type, e.p, w, h, t);
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = BLEND_MODES[e.b.blend] || 'source-over';
  ctx.drawImage(out, 0, 0); ctx.restore();
}

// ── sources ──────────────────────────────────────────────────────────
const textCache = new Map();

function getSource(clip, local, env) {
  const a = clip.assetId ? env.assets[clip.assetId] : null;
  switch (clip.type) {
    case 'video': {
      if (!a) return null;
      return videoSource(clip, clip.id, a, srcTime(clip, local), Math.abs(val(clip.props.speed, local)), env, { reverse: clip.reverse, slow: (clip.frameBlend === 'smooth' && (env.exact || !env.playing)) || (clip.frameBlend && Math.abs(val(clip.props.speed, local)) < 0.99) });
    }
    case 'multicam': {
      const ms = multicamSource(env.project, clip, local);
      if (!ms) return null;
      if (ms.t == null) return { img: blackFrame(), w: env.W, h: env.H, solid: true };
      return videoSource(clip, clip.id + '#' + ms.angle, ms.asset, ms.t, Math.abs(val(clip.props.speed, local)), env, {});
    }
    case 'compound': return compoundSource(clip, local, env);
    case 'null': return null;
    case 'image': {
      if (!a) return null;
      const r = runtime(a.id); if (!r) { ensureRuntime(a); return null; } if (!r.img) return null;
      return { img: r.img, w: r.img.naturalWidth || a.width, h: r.img.naturalHeight || a.height };
    }
    case 'text': case 'caption': return renderText(clip, local, env);
    case 'shape': return clip.shape.kind === 'drawing' ? renderDrawing(clip, env, local) : clip.shape.kind === 'chart' ? renderChart(clip, env, local) : renderShape(clip, env, local);
    case 'solid': { const c = scratch('solid:' + clip.id, 8, 8); c._ctx.fillStyle = clip.solid.color; c._ctx.fillRect(0, 0, 8, 8); return { img: c, w: env.W, h: env.H, solid: true }; }
  }
  return null;
}

/** A video asset at source time st: exact decoded frame when it matters, else the pooled <video>. */
function videoSource(clip, key, a, st, speed, env, { reverse = false, slow = false } = {}) {
  const r = runtime(a.id); if (!r) { ensureRuntime(a); return null; } if (!r.url) return null;
  // frame-exact WebCodecs decode: export, paused preview / scrubbing, reverse playback, smooth slow-mo
  if (env.exact || !env.playing || reverse || slow) {
    const fr = peekFrame(a, st, { dir: reverse && env.playing ? -1 : 1 });
    if (fr) {
      if (slow) { const b = blendFrames(clip, a, st, fr, env); if (b) return b; }
      return { img: fr, w: fr.width, h: fr.height };
    }
  }
  const v = videoFor(env.exact ? key + '!x' : key, a);
  if (!env.exact) syncVideo(v, st, env.playing, speed);
  if (reverse && env.playing && !env.exact) { if (!v.paused) v.pause(); if (Math.abs(v.currentTime - st) > 0.05 && !v.seeking) v.currentTime = st; }
  if (v.readyState < 2) return r.poster ? { img: r.poster, w: a.width, h: a.height } : null;
  if (slow) {
    const fd = frameDuration(a.id) || 1 / (a.fps || env.project?.settings?.fps || 30), f = st / fd, frac = f - Math.floor(f);
    const v2 = videoFor(key + (env.exact ? ':fb!x' : ':fb'), a);
    const t2 = (Math.floor(f) + 1) * fd;
    if (!env.exact) syncVideo(v2, t2, false);
    if (v2.readyState >= 2 && frac > 0.02) {
      const c = scratch('fb', a.width, a.height);
      c._ctx.drawImage(v, 0, 0, a.width, a.height); c._ctx.globalAlpha = frac; c._ctx.drawImage(v2, 0, 0, a.width, a.height);
      return { img: c, w: a.width, h: a.height };
    }
  }
  return { img: v, w: v.videoWidth || a.width, h: v.videoHeight || a.height };
}
let _black = null;
function blackFrame() { if (!_black) { _black = canvas(8, 8); const x = _black.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, 8, 8); } return _black; }

/** A compound clip: its nested timeline rendered at the current output scale (own scratch namespace). */
function compoundSource(clip, local, env) {
  const comp = env.project?.compounds?.[clip.compoundId];
  const depth = env.depth || 0;
  if (!comp?.tracks || depth > 4) return null;
  const w = Math.max(2, Math.round(env.W * env.scale)), h = Math.max(2, Math.round(env.H * env.scale));
  const out = scratch(`cmp:${clip.id}:${depth}`, w, h);
  const prev = scratchNS(`n${depth + 1}:`);
  try { renderFrame(out, { ...env.project, tracks: comp.tracks, clips: comp.clips }, srcTime(clip, local), { scale: env.scale, exact: env.exact, playing: env.playing, transparent: true, depth: depth + 1 }); }
  finally { scratchNS(prev); }
  return { img: out, w: env.W, h: env.H, nested: true };
}

/** Slow motion between two decoded frames: cross-fade, or motion-compensated (optical flow). */
function blendFrames(clip, a, st, fr, env) {
  const fd = frameDuration(a.id) || 1 / (a.fps || env.project?.settings?.fps || 30);
  const f = st / fd, frac = f - Math.floor(f); if (frac < 0.02 || frac > 0.98) return null;
  const fr2 = peekFrame(a, (Math.floor(f) + 1) * fd + 1e-4); if (!fr2) return null;
  const w = fr.width, h = fr.height;
  // 'smooth' = optical flow at any speed: footage shot at 24 / 30 fps gets real in-between frames when the timeline or export runs faster
  if (clip.frameBlend === 'optical' || clip.frameBlend === 'smooth') { const o = interpolate(fr, fr2, frac, a.id + ':' + Math.floor(f)); if (o) return { img: o, w, h }; }
  const c = scratch('fb', w, h);
  c._ctx.drawImage(fr, 0, 0, w, h); c._ctx.globalAlpha = frac; c._ctx.drawImage(fr2, 0, 0, w, h); c._ctx.globalAlpha = 1;
  return { img: c, w, h };
}

const NO_CROP = { l: 0, t: 0, r: 0, b: 0 };
/** Source size + transform for gizmos/hit tests (project px, origin at frame centre). */
export function clipGeometry(clip, local, env) {
  let w = 0, h = 0, fit = [1, 1];
  const a = clip.assetId ? env.assets[clip.assetId] : null;
  if (clip.type === 'video' || clip.type === 'image') { w = a?.width || 1920; h = a?.height || 1080; fit = fitScale(w, h, env.W, env.H, clip.fit); }
  else if (clip.type === 'multicam') { const ms = env.project && multicamSource(env.project, clip, local); w = ms?.asset?.width || env.W; h = ms?.asset?.height || env.H; fit = fitScale(w, h, env.W, env.H, clip.fit); }
  else if (clip.type === 'compound') { w = env.W; h = env.H; }
  else if (clip.type === 'null') { w = 200; h = 200; }
  else if (clip.type === 'solid') { w = env.W; h = env.H; }
  else if (clip.type === 'shape') { w = clip.shape.w; h = clip.shape.h; }
  else { const s = textCache.get(clip.id); w = s?.w || 400; h = s?.h || 100; }
  if (clip.frame) { w = clip.frame.w; h = clip.frame.h; fit = [1, 1]; } // a frame's box is the clip (the picture covers it)
  const cr = clip.frame ? NO_CROP : clip.crop; const cw = w * (1 - (cr.l + cr.r) / 100), ch = h * (1 - (cr.t + cr.b) / 100);
  const P = clip.props;
  const su = val(P.scaleX, local) / 100, sv = (clip.uniform ? val(P.scaleX, local) : val(P.scaleY, local)) / 100;
  const m = motionMods(clip, local, env);
  return {
    w, h, cw, ch, cx: (cr.l - cr.r) / 200 * w, cy: (cr.t - cr.b) / 200 * h,
    x: val(P.x, local) + m.dx, y: val(P.y, local) + m.dy, rot: val(P.rotation, local) + m.drot,
    sx: fit[0] * su * m.s * m.kx, sy: fit[1] * sv * m.s * m.ky, px: m.px, ax: val(P.anchorX, local), ay: val(P.anchorY, local),
    opacity: clamp(val(P.opacity, local) / 100, 0, 1) * m.alpha, blur: m.blur,
    rx: (P.rotX ? val(P.rotX, local) : 0) + m.drx, ry: (P.rotY ? val(P.rotY, local) : 0) + m.dry, z: (P.z ? val(P.z, local) : 0) + m.dz,
  };
}

export function motionMods(clip, local, env) {
  const m = { dx: 0, dy: 0, drot: 0, s: 1, alpha: 1, blur: 0, kx: 1, ky: 1, px: null, drx: 0, dry: 0, dz: 0 };
  for (const fx of clip.effects) {
    if (!fx.enabled || !EFFECT_DEFS[fx.type]?.motion) continue;
    const p = evalParams(fx, local);
    if (fx.type === 'cameraShake') {
      const f = p.frequency, k = local * f;
      m.dx += noise1(k + 13.1) * p.intensity; m.dy += noise1(k + 71.7) * p.intensity; m.drot += noise1(k + 5.3) * p.rotation;
    } else if (fx.type === 'zoomPunch') {
      let dt;
      const tl = clip.start + local;
      if (fx.data.onBeats && env.beats.length) { let b = -1; for (const x of env.beats) { if (x <= tl + 1e-4) b = x; else break; } dt = b < 0 ? 99 : tl - b; }
      else dt = local % p.period;
      m.s *= 1 + (p.amount / 100) * Math.exp(-p.decay * dt);
    } else if (fx.type === 'animIn' || fx.type === 'animOut') {
      const lin = clamp((fx.type === 'animIn' ? local : clip.duration - local) / Math.max(0.05, p.dur), 0, 1);
      if (lin < 1) clipAnim(m, fx.data.style || 'fade', lin, env);
    } else if (fx.type === 'slowZoom') {
      const q = clamp(local / Math.max(0.1, clip.duration), 0, 1); m.s *= 1 + (p.amount / 100) * (q * q * (3 - 2 * q));
    } else if (fx.type === 'pulse') {
      m.s *= 1 + (p.amount / 100) * Math.pow(Math.max(0, Math.sin(2 * Math.PI * p.speed * local)), 3);
    } else if (fx.type === 'sway') {
      m.drot += p.angle * Math.sin(2 * Math.PI * p.speed * local);
    } else if (fx.type === 'floatFx') {
      m.dy += p.distance * Math.sin(2 * Math.PI * p.speed * local); m.dx += p.distance * 0.3 * Math.cos(2 * Math.PI * p.speed * 0.5 * local);
    } else if (fx.type === 'spinFx') {
      m.drot += 360 * p.speed * local;
    } else if (fx.type === 'combo') {
      comboAnim(m, fx.data.style || 'pendulum', local, clip.duration, p.speed ?? 1, (p.amount ?? 100) / 100, env);
    }
  }
  if (clip.type === 'text' || clip.type === 'caption') {
    const a = textAnim(clip, local); m.alpha *= a.alpha; m.s *= a.scale; m.dx += a.dx; m.dy += a.dy; m.blur += a.blur; m.drot += a.rot;
  }
  return m;
}

const easeOut3 = (x) => 1 - Math.pow(1 - x, 3);
const bounceOut = (x) => { const n = 7.5625, d = 2.75; if (x < 1 / d) return n * x * x; if (x < 2 / d) return n * (x -= 1.5 / d) * x + 0.75; if (x < 2.5 / d) return n * (x -= 2.25 / d) * x + 0.9375; return n * (x -= 2.625 / d) * x + 0.984375; };
const px = (m) => (m.px ||= { flash: 0, glitch: 0, wipe: null });
/** Combo (loop) animation that runs for the whole clip. u = 0 → 1 over the clip. */
function comboAnim(m, style, t, dur, sp, a, env) {
  const u = clamp(t / Math.max(0.1, dur), 0, 1), k = env.H / 1080, TAU = Math.PI * 2;
  switch (style) {
    case 'pendulum': m.drot += 12 * a * Math.sin(TAU * 0.8 * sp * t); break;
    case 'swingDrop': { const s1 = Math.sin(TAU * 0.6 * sp * t); m.drot += 18 * a * s1; m.dy += Math.abs(s1) * 24 * a * k; break; }
    case 'bounce': m.dy -= Math.abs(Math.sin(Math.PI * 1.2 * sp * t)) * 60 * a * k; break;
    case 'zoomBeat': m.s *= 1 + 0.08 * a * (0.5 - 0.5 * Math.cos(TAU * sp * t)); break;
    case 'pushIn': m.s *= 1 + 0.25 * a * u; break;
    case 'smaller': m.s *= 1 - 0.3 * a * u; break;
    case 'spinFall': m.drot += 35 * a * u * u; m.dy += 120 * a * k * u * u; m.s *= 1 - 0.15 * a * u; break;
    case 'fallRight': m.dx += 160 * a * k * u * u; m.drot += 12 * a * u; break;
    case 'rock': m.drot += 6 * a * Math.sin(TAU * 1.5 * sp * t); m.dx += 20 * a * k * Math.sin(TAU * 0.75 * sp * t); break;
    case 'jellyLoop': { const w = 0.08 * a * Math.sin(TAU * 2 * sp * t); m.kx *= 1 + w; m.ky *= 1 - w; break; }
    case 'stretch': m.ky *= 1 + 0.12 * a * (0.5 - 0.5 * Math.cos(TAU * sp * t)); break;
    case 'flipLoop': m.dry += 180 * sp * t; break;
    case 'swing3d': m.dry += 30 * a * Math.sin(TAU * 0.4 * sp * t); break;
    case 'float3d': m.drx += 12 * a * Math.sin(TAU * 0.3 * sp * t); m.dry += 16 * a * Math.sin(TAU * 0.22 * sp * t + 1); m.dy += 14 * a * k * Math.sin(TAU * 0.3 * sp * t); break;
    case 'orbit3d': m.dry += 35 * a * Math.sin(TAU * 0.25 * sp * t); m.drx += 10 * a * Math.cos(TAU * 0.25 * sp * t); m.dz += 150 * a * k * (1 - Math.cos(TAU * 0.25 * sp * t)); break;
    case 'spinY3d': m.dry += 120 * sp * t * a; break;
    case 'rock3d': m.drx += 18 * a * Math.sin(TAU * 0.5 * sp * t); break;
    case 'heartbeat': m.s *= 1 + 0.1 * a * Math.pow(Math.max(0, Math.sin(TAU * 1.3 * sp * t)), 8); break;
    case 'camPan': m.s *= 1 + 0.12 * a; m.dx += (0.5 - u) * 160 * a * k; break;
    case 'camOrbit': m.s *= 1 + 0.1 * a; m.dx += 60 * a * k * Math.cos(TAU * 0.3 * sp * t); m.dy += 40 * a * k * Math.sin(TAU * 0.3 * sp * t); break;
    case 'shakeLoop': m.dx += noise1(t * 8 * sp) * 30 * a * k; m.dy += noise1(t * 8 * sp + 50) * 30 * a * k; break;
    case 'floatSpin': m.dy += 30 * a * k * Math.sin(TAU * 0.5 * sp * t); m.drot += 8 * a * Math.sin(TAU * 0.25 * sp * t); break;
    case 'spinLoop': m.drot += 360 * 0.25 * sp * t * a; break;
    case 'breathe': m.s *= 1 + 0.05 * a * Math.sin(TAU * 0.25 * sp * t); break;
    case 'hover': m.dy += 18 * a * k * Math.sin(TAU * 0.4 * sp * t); break;
    case 'wave': m.dx += 40 * a * k * Math.sin(TAU * 0.5 * sp * t); break;
    case 'wobble': m.drot += 4 * a * Math.sin(TAU * 2 * sp * t); m.s *= 1 + 0.02 * a * Math.sin(TAU * 2 * sp * t + 1); break;
    case 'tiltLoop': m.drot += 8 * a * Math.sin(TAU * 0.35 * sp * t); break;
    case 'popLoop': m.s *= 1 + 0.12 * a * Math.max(0, 1 - ((sp * t) % 1) * 4); break;
    case 'zigzag': { const ph = (sp * t * 1.5) % 1; m.dx += (ph < 0.5 ? ph * 4 - 1 : 3 - ph * 4) * 40 * a * k; break; }
    case 'figure8': m.dx += 50 * a * k * Math.sin(TAU * 0.3 * sp * t); m.dy += 25 * a * k * Math.sin(TAU * 0.6 * sp * t); break;
    case 'swingWide': m.drot += 25 * a * Math.sin(TAU * 0.4 * sp * t); break;
    case 'dutch': m.drot += 8 * a; m.s *= 1 + 0.1 * a; break;
    case 'kenBurnsIn': m.s *= 1 + 0.18 * a * u; m.dx += 40 * a * k * u; m.dy -= 25 * a * k * u; break;
    case 'kenBurnsOut': m.s *= 1 + 0.18 * a * (1 - u); m.dx -= 40 * a * k * (1 - u); m.dy += 25 * a * k * (1 - u); break;
    case 'panLeft': m.s *= 1 + 0.15 * a; m.dx += (0.5 - u) * 0.12 * env.W * a; break;
    case 'panRight': m.s *= 1 + 0.15 * a; m.dx -= (0.5 - u) * 0.12 * env.W * a; break;
    case 'panUp': m.s *= 1 + 0.15 * a; m.dy += (0.5 - u) * 0.12 * env.H * a; break;
    case 'zoomInSlow': m.s *= 1 + 0.12 * a * u; break;
    case 'zoomOutSlow': m.s *= 1 + 0.12 * a * (1 - u); break;
    case 'earthquakeLoop': { const burst = Math.pow(Math.max(0, Math.sin(TAU * 0.4 * sp * t)), 6); m.dx += noise1(t * 25) * 50 * a * k * burst; m.dy += noise1(t * 25 + 40) * 50 * a * k * burst; m.drot += noise1(t * 20 + 9) * 3 * a * burst; break; }
    case 'glitchLoop': { const f = Math.floor(t * 12 * sp), on = hash(f * 3.1) < 0.18 * a; if (on) { px(m).glitch = Math.max(px(m).glitch, 0.7 * a); m.dx += (hash(f) - 0.5) * 40 * k; } break; }
    case 'strobeLoop': { const ph = (t * sp * 2) % 1; if (ph < 0.12) px(m).flash = Math.max(px(m).flash, 0.7 * a * (1 - ph / 0.12)); break; }
    case 'dropBounce': { const P = 1.6 / sp, ph = (t % P) / P; m.dy -= (1 - bounceOut(ph)) * 120 * a * k; break; }
    case 'riseAway': m.dy -= 220 * a * k * u * u; m.alpha *= 1 - 0.5 * u * u * a; break;
    case 'shrinkAway': m.s *= 1 - 0.6 * a * u * u; m.alpha *= 1 - 0.3 * u * a; break;
  }
}
/** Pixel part of clip animations (flash, glitch, mask wipes), run on the clip's own canvas. */
export function applyAnimPx(c, P, time) {
  if (!P) return;
  const ctx = c._ctx || c.getContext('2d'), w = c.width, hh = c.height;
  if (P.glitch > 0.01) {
    const o = scratch('animPx', w, hh); o._ctx.clearRect(0, 0, w, hh);
    splitRGB(o._ctx, c, Math.max(1, w * 0.025 * P.glitch), w, hh);
    const f = Math.floor(time * 30);
    for (let i = 0; i < 5; i++) if (hash(f * 2.3 + i) < 0.8 * P.glitch) { const y = hash(f + i * 7.7) * hh, bh = hh * (0.02 + 0.08 * hash(f * 1.7 + i)); o._ctx.drawImage(o, 0, y, w, bh, (hash(f * 5.1 + i) - 0.5) * w * 0.15 * P.glitch, y, w, bh); }
    o._ctx.globalCompositeOperation = 'destination-in'; o._ctx.drawImage(c, 0, 0); o._ctx.globalCompositeOperation = 'source-over';
    copyBack(c, o);
  }
  if (P.flash > 0.01) { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-atop'; ctx.globalAlpha = P.flash; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, hh); ctx.restore(); }
  if (P.wipe && P.wipe.u < 0.999) {
    const u = Math.max(0, P.wipe.u);
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'destination-in'; ctx.fillStyle = '#fff'; ctx.beginPath();
    switch (P.wipe.dir) {
      case 'wipeLeft': ctx.rect(0, 0, w * u, hh); break;
      case 'wipeRight': ctx.rect(w * (1 - u), 0, w * u, hh); break;
      case 'wipeUp': ctx.rect(0, hh * (1 - u), w, hh * u); break;
      case 'wipeDown': ctx.rect(0, 0, w, hh * u); break;
      case 'diamondOpen': { const r = u * (w + hh) / 2; ctx.moveTo(w / 2, hh / 2 - r); ctx.lineTo(w / 2 + r, hh / 2); ctx.lineTo(w / 2, hh / 2 + r); ctx.lineTo(w / 2 - r, hh / 2); ctx.closePath(); break; }
      case 'barnDoor': ctx.rect(w / 2 * (1 - u), 0, w * u, hh); break;
      case 'splitV': ctx.rect(0, hh / 2 * (1 - u), w, hh * u); break;
      case 'clockWipe': { const R = Math.hypot(w, hh); ctx.moveTo(w / 2, hh / 2); ctx.arc(w / 2, hh / 2, R, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * u); ctx.closePath(); break; }
      case 'blinds': { const n = 8, bh = hh / n; for (let k = 0; k < n; k++) ctx.rect(0, k * bh, w, bh * u); break; }
      case 'stripesIn': { const n = 10, bw = w / n; for (let k = 0; k < n; k++) { const v = Math.max(0, Math.min(1, u * 1.6 - (k / n) * 0.6)); ctx.rect(k * bw, 0, bw, hh * v); } break; }
      case 'heartOpen': { const s = u * Math.hypot(w, hh) * 0.9, x = w / 2, y = hh / 2; ctx.moveTo(x, y + s * 0.35); ctx.bezierCurveTo(x - s * 0.6, y - s * 0.05, x - s * 0.35, y - s * 0.55, x, y - s * 0.2); ctx.bezierCurveTo(x + s * 0.35, y - s * 0.55, x + s * 0.6, y - s * 0.05, x, y + s * 0.35); break; }
      case 'starOpen': { const R = u * Math.hypot(w, hh) * 0.85; for (let k = 0; k < 10; k++) { const rr = k % 2 ? R * 0.5 : R, an = -Math.PI / 2 + (k * Math.PI) / 5; ctx.lineTo(w / 2 + Math.cos(an) * rr, hh / 2 + Math.sin(an) * rr); } ctx.closePath(); break; }
      case 'cornerWipe': { const d = u * (w + hh) * 1.02; ctx.moveTo(0, 0); ctx.lineTo(Math.min(d, w), 0); if (d > w) ctx.lineTo(w, d - w); ctx.lineTo(d > hh ? d - hh : 0, Math.min(d, hh)); if (d > hh) ctx.lineTo(0, hh); ctx.closePath(); break; }
      default: ctx.arc(w / 2, hh / 2, Math.max(0.1, u * Math.hypot(w, hh) / 2), 0, Math.PI * 2);
    }
    ctx.fill(); ctx.restore();
  }
}
/** Clip intro/outro animation. lin: 0 = start of the animation (hidden side), 1 = fully in place. */
function clipAnim(m, style, lin, env) {
  const q = easeOut3(lin), r = 1 - q, fadeIn = Math.min(1, lin * 3);
  switch (style) {
    case 'fade': m.alpha *= q; break;
    case 'zoomIn': m.s *= 0.35 + 0.65 * q; m.alpha *= fadeIn; break;
    case 'zoomOut': m.s *= 1 + 0.7 * r; m.alpha *= q; break;
    case 'slideLeft': m.dx += env.W * 0.7 * r; m.alpha *= fadeIn; break;
    case 'slideRight': m.dx -= env.W * 0.7 * r; m.alpha *= fadeIn; break;
    case 'slideUp': m.dy += env.H * 0.6 * r; m.alpha *= fadeIn; break;
    case 'slideDown': m.dy -= env.H * 0.6 * r; m.alpha *= fadeIn; break;
    case 'spin': m.drot += 200 * r; m.s *= 0.4 + 0.6 * q; m.alpha *= fadeIn; break;
    case 'bounce': m.dy -= env.H * 0.5 * (1 - bounceOut(lin)); m.alpha *= Math.min(1, lin * 5); break;
    case 'blur': m.blur += 28 * r; m.alpha *= q; break;
    case 'pop': m.s *= Math.max(0.01, backOut(lin)); m.alpha *= Math.min(1, lin * 4); break;
    case 'swing': m.drot += 35 * Math.exp(-4 * lin) * Math.cos(lin * 12) * r * 1.6; m.alpha *= fadeIn; break;
    case 'rise': m.dy += env.H * 0.11 * r; m.alpha *= q; break;
    case 'drop': m.dy -= env.H * 0.11 * r; m.alpha *= q; break;
    case 'twist': m.drot += 90 * r; m.s *= 1 + 0.8 * r; m.alpha *= q; break;
    case 'flash': px(m).flash = Math.max(px(m).flash, r); m.alpha *= Math.min(1, lin * 6); break;
    case 'dazzle': px(m).flash = Math.max(px(m).flash, r * 0.85); m.blur += 14 * r; m.s *= 1 + 0.15 * r; m.alpha *= fadeIn; break;
    case 'glitch': px(m).glitch = Math.max(px(m).glitch, r); m.dx += (hash(Math.floor(lin * 24)) - 0.5) * env.H * 0.08 * r; m.alpha *= Math.min(1, lin * 8); break;
    case 'shakeIn': m.dx += Math.sin(lin * 60) * env.H * 0.04 * r; m.dy += Math.cos(lin * 47) * env.H * 0.025 * r; m.alpha *= fadeIn; break;
    case 'jelly': { const w = Math.sin(lin * 22) * 0.35 * r; m.kx *= 1 + w; m.ky *= 1 - w; m.alpha *= fadeIn; break; }
    case 'rollLeft': m.dx -= env.W * 0.6 * r; m.drot -= 360 * r; m.alpha *= fadeIn; break;
    case 'rollRight': m.dx += env.W * 0.6 * r; m.drot += 360 * r; m.alpha *= fadeIn; break;
    case 'zoomSpin': m.s *= 0.1 + 0.9 * q; m.drot += 540 * r; m.alpha *= fadeIn; break;
    case 'elastic': m.s *= Math.max(0.01, elasticOut(lin)); m.alpha *= Math.min(1, lin * 5); break;
    case 'squash': { const b = bounceOut(lin); m.dy -= env.H * 0.4 * (1 - b); const land = Math.max(0, 1 - Math.abs(lin - 0.36) * 12) + Math.max(0, 1 - Math.abs(lin - 0.73) * 14) * 0.5; m.kx *= 1 + 0.25 * land; m.ky *= 1 - 0.22 * land; m.alpha *= Math.min(1, lin * 6); break; }
    case 'stretchIn': m.ky *= Math.max(0.01, backOut(lin)); m.dy += env.H * 0.1 * r; m.alpha *= fadeIn; break;
    case 'skate': m.dx -= env.W * 0.5 * r; m.drot -= 18 * r; m.alpha *= fadeIn; break;
    case 'whip': m.dx += env.W * 0.9 * Math.pow(r, 2) * (lin < 1 ? 1 : 0); m.blur += 30 * r; m.alpha *= Math.min(1, lin * 4); break;
    case 'zoomBlur': m.s *= 1 + 1.2 * r; m.blur += 30 * r; m.alpha *= q; break;
    case 'slideBounce': m.dx += env.W * 0.6 * (1 - bounceOut(lin)); m.alpha *= Math.min(1, lin * 5); break;
    case 'tilt': m.drot += 25 * r; m.dy += env.H * 0.05 * r; m.alpha *= q; break;
    case 'fallIn': m.dy -= env.H * 0.8 * Math.pow(r, 2); m.drot += 20 * r; m.alpha *= fadeIn; break;
    case 'grow': m.ky *= Math.max(0.01, q); m.dy += env.H * 0.25 * r; m.alpha *= fadeIn; break;
    case 'glowIn': px(m).flash = Math.max(px(m).flash, r * 0.6); m.blur += 18 * r; m.alpha *= q; break;
    case 'strobeIn': px(m).flash = Math.max(px(m).flash, Math.floor(lin * 10) % 2 ? r : 0); m.alpha *= Math.floor(lin * 10) % 2 || lin > 0.95 ? 1 : 0.2; break;
    case 'rgbIn': px(m).glitch = Math.max(px(m).glitch, r * 0.8); m.s *= 1 + 0.1 * r; m.alpha *= Math.min(1, lin * 5); break;
    case 'swingDoor': { const a3 = 85 * r; m.dry += a3; m.dx -= env.W * 0.18 * (1 - Math.cos(deg2rad(a3))); m.alpha *= fadeIn; break; }
    case 'tumble': m.drx += 180 * r; m.drot += 90 * r; m.dz += env.W * 0.4 * r; m.alpha *= fadeIn; break;
    case 'cubeTurn': { const a3 = 90 * r; m.dry += a3; m.dx += env.W * 0.5 * Math.sin(deg2rad(a3)); m.dz += env.W * 0.5 * (1 - Math.cos(deg2rad(a3))); m.alpha *= fadeIn; break; }
    case 'foldIn': { const a3 = 90 * r; m.drx += a3; m.dy -= env.H * 0.25 * Math.sin(deg2rad(a3)); m.alpha *= fadeIn; break; }
    case 'earthquake': m.dx += Math.sin(lin * 80) * env.H * 0.06 * r; m.dy += Math.cos(lin * 67) * env.H * 0.05 * r; m.drot += Math.sin(lin * 53) * 4 * r; m.alpha *= fadeIn; break;
    case 'wobbleIn': m.drot += Math.sin(lin * 18) * 14 * r; m.s *= 0.8 + 0.2 * q; m.alpha *= fadeIn; break;
    case 'barnDoor': case 'splitV': case 'clockWipe': case 'blinds': case 'stripesIn': case 'heartOpen': case 'starOpen': case 'cornerWipe':
    case 'wipeLeft': case 'wipeRight': case 'wipeUp': case 'wipeDown': case 'circleOpen': case 'diamondOpen': {
      const P = px(m); if (!P.wipe || q < P.wipe.u) P.wipe = { u: q, dir: style }; break; }
    // 3D group: real rotation in depth, seen through the perspective camera (core/space3d.js)
    case 'flipX': m.dry += 90 * r; m.alpha *= fadeIn; break;
    case 'flipY': m.drx += 90 * r; m.alpha *= fadeIn; break;
    case 'turn3d': m.dry += 75 * r; m.drx -= 20 * r; m.drot += 15 * r; m.dz += env.W * 0.6 * r; m.alpha *= fadeIn; break;
    case 'spin3d': m.dry += 360 * r; m.dz += env.W * 0.5 * r; m.alpha *= fadeIn; break;
    case 'zoom3d': m.dz += env.W * 4 * r; m.drx += 25 * r; m.alpha *= q; break;
    case 'tilt3d': m.drx += 70 * r; m.dy += env.H * 0.15 * r; m.alpha *= fadeIn; break;
    case 'carousel3d': m.dry += 100 * r; m.dx += env.W * 0.45 * r; m.dz += env.W * 0.5 * r; m.alpha *= fadeIn; break;
    default: m.alpha *= q;
  }
}

// ── main clip draw ───────────────────────────────────────────────────
/** Everything drawClip needs to place a clip's picture: source, geometry, crop rect, pixel effects. Null = nothing to draw. */
export function prepareClip(clip, t, env) {
  const local = t - clip.start;
  const src = getSource(clip, local, env); if (!src) return null;
  const g = clipGeometry(clip, local, env);
  if (src.solid && !clip.frame) { g.w = env.W; g.h = env.H; }
  if (clip.type === 'text' || clip.type === 'caption' || clip.type === 'shape') { g.w = src.w; g.h = src.h; g.cw = src.w * (1 - (clip.crop.l + clip.crop.r) / 100); g.ch = src.h * (1 - (clip.crop.t + clip.crop.b) / 100); }
  if (g.opacity <= 0.001) return null;
  const iw = src.img.videoWidth || src.img.naturalWidth || src.img.displayWidth || src.img.width, ih = src.img.videoHeight || src.img.naturalHeight || src.img.displayHeight || src.img.height;
  const cr = clip.crop;
  const sx0 = iw * cr.l / 100, sy0 = ih * cr.t / 100, sw = iw * (1 - (cr.l + cr.r) / 100), sh = ih * (1 - (cr.t + cr.b) / 100);
  if (sw <= 0 || sh <= 0) return null;
  const pix = clip.effects.filter((f) => f.enabled && !EFFECT_DEFS[f.type]?.motion && f.type !== 'trackMatte');
  // process at roughly the on-screen resolution (never upsample beyond source — except for Enhance, which
  // upscales small footage to the output size itself, up to 4× and 4K worth of pixels)
  const kScreen = Math.max(Math.abs(g.sx), Math.abs(g.sy)) * env.scale * g.w / iw;
  let k = clamp(kScreen, 0.05, 1);
  if (kScreen > 1 && pix.some((f) => EFFECT_DEFS[f.type]?.upscale)) k = Math.max(1, Math.min(kScreen, 4, Math.sqrt(8.3e6 / (sw * sh))));
  return { local, src, g, iw, ih, sx0, sy0, sw, sh, pix, k, masked: hasMasks(clip) };
}

// ── still-image cache (v2.4): photos with time-independent effects are processed once ──
const STATIC_FX = new Set(['color', 'wheels', 'hsl', 'lut', 'curves', 'qualifier', 'cst', 'enhance', 'sharpen', 'vignette', 'gaussianBlur', 'filter', 'chromaKey', 'cornerPin', 'denoiseFx']);
const stillCache = new Map(), STILL_MAX = 16; // LRU, about 16 processed pictures
/** Cache key for a photo's processed picture, or null when something in it changes over time. */
export function stillKey(clip, pix, k, sw, sh, graded) {
  if (clip.type !== 'image') return null;
  for (const f of pix) { if (!STATIC_FX.has(f.type)) return null; for (const p of Object.values(f.params || {})) if (p?.k?.length || p?.expr) return null; }
  return JSON.stringify([clip.assetId, Math.round(sw), Math.round(sh), Math.round(k * 1000), clip.crop, pix.map((f) => [f.type, f.data, Object.entries(f.params || {}).map(([n, p]) => [n, p?.v])]), graded ? clip.grade : 0]);
}
export const stillCacheSize = () => stillCache.size;
export function drawClip(ctx, clip, t, env, isolated = false) {
  exprScope(env.project, clip);
  if (clip.type === 'adjustment') { drawAdjustment(ctx, clip, t - clip.start, env); return; }
  if (!env.noMatte && clip.effects.length && (env.matteDepth || 0) < 2) {
    const tm = clip.effects.find((f) => f.enabled && f.type === 'trackMatte' && f.data?.track);
    if (tm) { drawWithMatte(ctx, clip, t, env, isolated, tm); return; }
  }
  const pr = prepareClip(clip, t, env); if (!pr) return;
  const { local, src, g, iw, ih, sx0, sy0, sw, sh, pix, k, masked } = pr;
  let img = src.img, ix = sx0, iy = sy0, iW = sw, iH = sh;
  const graded = hasGrade(clip);
  const sKey = (pix.length || graded) && !g.px && !masked ? stillKey(clip, pix, k, sw, sh, graded) : null;
  const hit = sKey && stillCache.get(clip.id);
  if (hit && hit.key === sKey) { // a photo whose effects don't change over time: processed once, reused every frame (v2.4)
    img = hit.c; ix = 0; iy = 0; iW = hit.c.width; iH = hit.c.height;
    stillCache.delete(clip.id); stillCache.set(clip.id, hit); // most recently used last
  } else if (pix.length || g.px || masked || graded) {
    const pc = scratch('proc', sw * k, sh * k); pc._up = k;
    if (k > 1) { pc._ctx.imageSmoothingEnabled = true; pc._ctx.imageSmoothingQuality = 'high'; }
    pc._ctx.drawImage(img, sx0, sy0, sw, sh, 0, 0, pc.width, pc.height);
    const pxs = k * (iw / (g.w || iw));
    if (pix.length) applyEffects(pc, pix, local, env, pxs, clip);
    if (graded) applyGradeCanvas(pc, clip.grade, clip.start + local, pxs);
    if (masked) applyMasks(pc, clip, local, (x, y) => [(x * iw - sx0) * (pc.width / sw), (y * ih - sy0) * (pc.height / sh)], pxs);
    if (g.px) applyAnimPx(pc, g.px, clip.start + local);
    img = pc; ix = 0; iy = 0; iW = pc.width; iH = pc.height;
    if (sKey) { const keep = /** @type {any} */ (canvas(pc.width, pc.height)); keep.getContext('2d').drawImage(pc, 0, 0); keep._up = pc._up; stillCache.set(clip.id, { key: sKey, c: keep }); while (stillCache.size > STILL_MAX) stillCache.delete(stillCache.keys().next().value); }
  }
  const parents = clip.parentId ? parentChain(clip, t, env) : null;
  if (clip.frame) { drawFramed(ctx, clip, env, isolated, g, parents, img, ix, iy, iW, iH, sw / Math.max(1e-6, sh)); return; }
  if (g.rx || g.ry || g.z) { draw3D(ctx, clip, env, isolated, g, parents, img, ix, iy, iW, iH); return; }
  if (clip.motionBlur?.on && motionBlurDraw(ctx, clip, t, env, isolated, g, parents, img, ix, iy, iW, iH)) return;

  ctx.save();
  placeClip(ctx, env, parents, g);
  ctx.globalAlpha = g.opacity;
  ctx.globalCompositeOperation = isolated ? 'source-over' : BLEND_MODES[clip.blend] || 'source-over';
  if (g.blur > 0.3) ctx.filter = `blur(${g.blur * env.scale}px)`;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, ix, iy, iW, iH, -g.cw / 2 + g.cx, -g.ch / 2 + g.cy, g.cw, g.ch);
  ctx.restore();
}

/** Framed clip: the shape is the clip's box (moved by its transform); the picture covers it, zoomed / slid inside. */
function drawFramed(ctx, clip, env, isolated, g, parents, img, ix, iy, iW, iH, aspect) {
  const F = clip.frame;
  ctx.save();
  placeClip(ctx, env, parents, { ...g, ax: 0, ay: 0 });
  ctx.globalAlpha = g.opacity;
  ctx.globalCompositeOperation = isolated ? 'source-over' : BLEND_MODES[clip.blend] || 'source-over';
  if (g.blur > 0.3) ctx.filter = `blur(${g.blur * env.scale}px)`;
  if (F.device) drawDevice(ctx, F, 'back'); // mockup: the device body sits behind the screen
  ctx.save();
  framePath(ctx, F.device ? 'rounded' : F.shape, F.w, F.h, F.device ? Math.max(0.5, deviceScreenR(F)) : F.r); ctx.clip();
  const r = coverRect(aspect, F.w, F.h, F.iz, F.ix, F.iy);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, ix, iy, iW, iH, r.x - r.w / 2, r.y - r.h / 2, r.w, r.h);
  ctx.restore();
  if (F.device) drawDevice(ctx, F, 'front');
  ctx.restore();
}
/** 3D clip: the picture is drawn as a perspective mesh into a frame-sized layer, then composited with the
 *  clip's opacity, blend mode and blur (so overlapping mesh seams never show). */
function draw3D(ctx, clip, env, isolated, g, parents, img, ix, iy, iW, iH) {
  const tw = ctx.canvas.width, th = ctx.canvas.height;
  const L = scratch('mesh3d', tw, th), lx = L._ctx;
  lx.save(); lx.setTransform(1, 0, 0, 1, 0, 0); lx.globalAlpha = 1; lx.globalCompositeOperation = 'source-over'; lx.filter = 'none'; lx.clearRect(0, 0, tw, th);
  lx.setTransform(env.scale, 0, 0, env.scale, (env.W * env.scale) / 2, (env.H * env.scale) / 2);
  if (parents) for (const q of parents) { lx.translate(q.x, q.y); lx.rotate(deg2rad(q.rot)); lx.scale(q.s, q.s); lx.translate(-q.x0, -q.y0); }
  lx.imageSmoothingQuality = 'high';
  const map = mapper3D(g, env.W, env.H, env.project?.settings?.perspective);
  drawMesh(lx, img, ix, iy, iW, iH, -g.cw / 2 + g.cx, -g.ch / 2 + g.cy, g.cw, g.ch, map, env.playing ? 8 : 14);
  lx.restore();
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = g.opacity;
  ctx.globalCompositeOperation = isolated ? 'source-over' : BLEND_MODES[clip.blend] || 'source-over';
  if (g.blur > 0.3) ctx.filter = `blur(${g.blur * env.scale}px)`;
  ctx.drawImage(L, 0, 0); ctx.restore();
}
/** 3D-aware point mapper for gizmos and hit tests: clip-local px → project px (origin at frame centre), parents included. */
export function clipPointMapper(clip, t, env, g = clipGeometry(clip, t - clip.start, env)) {
  if (!(g.rx || g.ry || g.z)) { const M = clipMatrix(clip, t, env, g); return (u, v) => applyM(M, u, v); }
  const map = mapper3D(g, env.W, env.H, env.project?.settings?.perspective);
  let P = [1, 0, 0, 1, 0, 0];
  for (const q of clip.parentId ? parentChain(clip, t, env) : []) P = mulM(mulM(mulM(mulM(P, trM(q.x, q.y)), roM(q.rot)), scM(q.s, q.s)), trM(-q.x0, -q.y0));
  return (u, v) => { const [x, y] = map(u, v); return applyM(P, x, y); };
}
export { has3D };

/** Position a clip: frame centre → parents (null objects / parent clips) → the clip's own transform. */
function placeClip(ctx, env, parents, g) {
  ctx.setTransform(env.scale, 0, 0, env.scale, (env.W * env.scale) / 2, (env.H * env.scale) / 2);
  if (parents) for (const q of parents) { ctx.translate(q.x, q.y); ctx.rotate(deg2rad(q.rot)); ctx.scale(q.s, q.s); ctx.translate(-q.x0, -q.y0); }
  ctx.translate(g.x, g.y); ctx.rotate(deg2rad(g.rot)); ctx.scale(g.sx, g.sy); ctx.translate(-g.ax, -g.ay);
}
/** Parent transforms (outermost first), each relative to the parent's state when the link was made. */
export function parentChain(clip, t, env) {
  const out = [], clips = env.project?.clips; if (!clip.parentId || !clips) return out;
  let c = clip, guard = 0;
  while (c.parentId && guard++ < 8) {
    const p = clips[c.parentId]; if (!p || p === clip) break;
    const ref = c.parentRef || { x: 0, y: 0, rot: 0, s: 1 };
    const lp = clamp(t - p.start, 0, p.duration), P = p.props, m = motionMods(p, lp, env);
    out.push({ x: val(P.x, lp) + m.dx, y: val(P.y, lp) + m.dy, rot: val(P.rotation, lp) + m.drot - (ref.rot || 0), s: ((val(P.scaleX, lp) / 100) * m.s) / (ref.s || 1), x0: ref.x || 0, y0: ref.y || 0 });
    c = p;
  }
  return out.reverse();
}
const mulM = (A, B) => [A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1], A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3], A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5]];
const trM = (x, y) => [1, 0, 0, 1, x, y], scM = (x, y) => [x, 0, 0, y, 0, 0], roM = (d) => { const r = deg2rad(d), c = Math.cos(r), s = Math.sin(r); return [c, s, -s, c, 0, 0]; };
/** Affine [a,b,c,d,e,f]: clip-local px → project px (origin at frame centre), parents included. */
export function clipMatrix(clip, t, env, g = clipGeometry(clip, t - clip.start, env)) {
  let m = [1, 0, 0, 1, 0, 0];
  for (const q of clip.parentId ? parentChain(clip, t, env) : []) m = mulM(mulM(mulM(mulM(m, trM(q.x, q.y)), roM(q.rot)), scM(q.s, q.s)), trM(-q.x0, -q.y0));
  return mulM(mulM(mulM(mulM(m, trM(g.x, g.y)), roM(g.rot)), scM(g.sx, g.sy)), trM(-g.ax, -g.ay));
}
export const applyM = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
export function invertM(m) { const d = m[0] * m[3] - m[1] * m[2] || 1e-9; return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d]; }

/** Layer motion blur: average the clip over the shutter interval (transform changes only). */
function motionBlurDraw(ctx, clip, t, env, isolated, g, parents, img, ix, iy, iW, iH) {
  const mb = clip.motionBlur, n = clamp(Math.round(mb.samples || 8), 2, 32), fps = env.project?.settings?.fps || 30;
  const span = clamp(mb.shutter ?? 180, 1, 720) / 360 / fps, local = t - clip.start;
  /** @type {[ReturnType<typeof clipGeometry>, any][]} */
  const geos = []; let moving = false;
  for (let i = 0; i < n; i++) {
    const dt = (i / (n - 1) - 0.5) * span;
    const gi = clipGeometry(clip, local + dt, env); Object.assign(gi, { w: g.w, h: g.h, cw: g.cw, ch: g.ch, cx: g.cx, cy: g.cy });
    const pi = parents ? parentChain(clip, t + dt, env) : null;
    if (!moving && (Math.abs(gi.x - g.x) > 0.05 || Math.abs(gi.y - g.y) > 0.05 || Math.abs(gi.rot - g.rot) > 0.01 || Math.abs(gi.sx - g.sx) > 1e-4 || Math.abs(gi.sy - g.sy) > 1e-4 || (pi && JSON.stringify(pi) !== JSON.stringify(parents)))) moving = true;
    geos.push([gi, pi]);
  }
  if (!moving) return false;
  const L = scratch('mbL', ctx.canvas.width, ctx.canvas.height), lx = L._ctx;
  lx.globalCompositeOperation = 'lighter'; lx.imageSmoothingQuality = 'high';
  for (const [gi, pi] of geos) {
    lx.save(); placeClip(lx, env, pi, gi); lx.globalAlpha = gi.opacity / n;
    if (gi.blur > 0.3) lx.filter = `blur(${gi.blur * env.scale}px)`;
    lx.drawImage(img, ix, iy, iW, iH, -gi.cw / 2 + gi.cx, -gi.ch / 2 + gi.cy, gi.cw, gi.ch); lx.restore();
  }
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = isolated ? 'source-over' : BLEND_MODES[clip.blend] || 'source-over';
  ctx.drawImage(L, 0, 0); ctx.restore();
  return true;
}

/** Track Matte Key: the clip shows only where another track's picture (alpha or luma) allows. */
function drawWithMatte(ctx, clip, t, env, isolated, fx) {
  const w = ctx.canvas.width, h = ctx.canvas.height, d = env.matteDepth || 0;
  const L = scratch('tmL' + d, w, h), M = scratch('tmM' + d, w, h);
  const sub = { ...env, matteDepth: d + 1 };
  drawClip(L._ctx, clip, t, { ...sub, noMatte: true }, true);
  const tr = env.project?.tracks.find((x) => x.id === fx.data.track);
  if (tr) for (const e of trackEntries(env.project, tr, t)) drawClip(M._ctx, e.kind === 'single' ? e.clip : e.b, t, sub, true);
  const mode = fx.data.mode || 'alpha';
  if (mode === 'luma' || mode === 'lumaInv') gpuPass('lumaKey', M, { invert: mode === 'lumaInv' }, {}, t);
  L._ctx.save(); L._ctx.setTransform(1, 0, 0, 1, 0, 0); L._ctx.globalCompositeOperation = mode === 'alphaInv' ? 'destination-out' : 'destination-in'; L._ctx.drawImage(M, 0, 0); L._ctx.restore();
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = isolated ? 'source-over' : BLEND_MODES[clip.blend] || 'source-over';
  ctx.drawImage(L, 0, 0); ctx.restore();
}

/** A frame of another video asset (baked AI matte / depth) at its source time. */
function assetFrame(a, st, env, key) {
  st = Math.max(0, st);
  const fr = peekFrame(a, st); if (fr) return fr;
  const r = runtime(a.id); if (!r) { ensureRuntime(a); return null; } if (!r.url) return null;
  const v = videoFor(env.exact ? key + '!x' : key, a); if (!env.exact) syncVideo(v, st, env.playing, 1);
  return v.readyState >= 2 ? v : null;
}
function stillOf(a) { const r = runtime(a.id); if (!r) { ensureRuntime(a); return null; } return r.img || null; }
function drawCropped(x, img, cr, w, h) {
  const iw = img.videoWidth || img.naturalWidth || img.width, ih = img.videoHeight || img.naturalHeight || img.height;
  const l = cr?.l || 0, r = cr?.r || 0, t = cr?.t || 0, b = cr?.b || 0;
  x.drawImage(img, (iw * l) / 100, (ih * t) / 100, iw * (1 - (l + r) / 100), ih * (1 - (t + b) / 100), 0, 0, w, h);
}
/** Matte / depth picture for a clip at clip-local time (video assets are baked per frame). */
export function auxFrame(assetId, clip, local, env) {
  const a = assetId && env.assets[assetId]; if (!a) return null;
  if (a.kind !== 'video') return stillOf(a);
  const st = (clip && clip.type !== 'adjustment' ? srcTime(clip, local) : (clip?.start || 0) + local) - (a.srcOffset || 0);
  return assetFrame(a, st, env, a.id + '#aux');
}

function drawAdjustment(ctx, clip, local, env) {
  const fx = clip.effects.filter((f) => f.enabled);
  const op = clamp(val(clip.props.opacity, local) / 100, 0, 1);
  if (!fx.length || op <= 0) return;
  const w = ctx.canvas.width, h = ctx.canvas.height;
  const c = scratch('adj', w, h); c._ctx.drawImage(ctx.canvas, 0, 0);
  const m = motionMods(clip, local, env);
  applyEffects(c, fx.filter((f) => !EFFECT_DEFS[f.type]?.motion), local, env, env.scale, clip);
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = op; ctx.globalCompositeOperation = BLEND_MODES[clip.blend] || 'source-over';
  if (m.s !== 1 || m.dx || m.dy || m.drot) {
    ctx.translate(w / 2 + m.dx * env.scale, h / 2 + m.dy * env.scale); ctx.rotate(deg2rad(m.drot)); ctx.scale(m.s, m.s); ctx.translate(-w / 2, -h / 2);
  }
  ctx.drawImage(c, 0, 0); ctx.restore();
}

/** Run a clip's pixel effect stack on canvas `c`. pxScale = processing px per source px. */
export function applyEffects(c, effects, local, env, pxScale = 1, clip) {
  const time = (clip?.start || 0) + local;
  for (const fx of effects) {
    const def = EFFECT_DEFS[fx.type]; if (!def || fx.type === 'trackMatte') continue;
    const p = evalParams(fx, local);
    if (def.depth) {
      const dimg = auxFrame(fx.data.depthAssetId, clip, local, env); if (!dimg) continue;
      const dw = Math.min(c.width, 640), dh = Math.max(1, Math.round((dw * c.height) / c.width)), dc = scratch('depthMap', dw, dh);
      drawCropped(dc._ctx, dimg, clip?.crop, dw, dh); p.__depth = dc; p.__pxScale = pxScale;
    }
    if (def.upscale) p.__up = c._up || 1;
    if (def.gpu) { gpuPass(fx.type, c, p, fx.data, time); continue; }
    if (EXTRA_FX.has(fx.type)) { applyExtra(c, fx, p, time, pxScale); continue; }
    if (PACK_FX.has(fx.type)) { applyPack(c, fx, p, time, pxScale); continue; }
    const ctx = c._ctx || c.getContext('2d');
    if (fx.type === 'gaussianBlur') {
      if (p.radius <= 0) continue;
      const tmp = scratch('blurTmp', c.width, c.height);
      tmp._ctx.filter = `blur(${p.radius * pxScale}px)`; tmp._ctx.drawImage(c, 0, 0);
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'copy'; ctx.drawImage(tmp, 0, 0); ctx.restore();
    } else if (fx.type === 'motionBlur') {
      const n = 12, d = p.distance * pxScale, a = deg2rad(p.angle);
      if (d < 0.5) continue;
      const tmp = scratch('blurTmp', c.width, c.height);
      for (let i = 0; i < n; i++) { const o = (i / (n - 1) - 0.5) * d; tmp._ctx.globalAlpha = 1 / (i + 1); tmp._ctx.globalCompositeOperation = 'source-over'; tmp._ctx.drawImage(c, Math.cos(a) * o, Math.sin(a) * o); }
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'copy'; ctx.drawImage(tmp, 0, 0); ctx.restore();
    } else if (fx.type === 'mask') {
      const m = scratch('mask', c.width, c.height), mc = m._ctx;
      const cx = (p.x / 100) * c.width, cy = (p.y / 100) * c.height, w = (p.w / 100) * c.width, h = (p.h / 100) * c.height;
      if (p.feather > 0) mc.filter = `blur(${p.feather * pxScale}px)`;
      mc.fillStyle = '#fff'; mc.translate(cx, cy); mc.rotate(deg2rad(p.rotation)); mc.beginPath();
      if (fx.data.shape === 'rect') mc.rect(-w / 2, -h / 2, w, h); else mc.ellipse(0, 0, Math.max(1, w / 2), Math.max(1, h / 2), 0, 0, Math.PI * 2);
      mc.fill();
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = fx.data.invert ? 'destination-out' : 'destination-in'; ctx.drawImage(m, 0, 0); ctx.restore();
    } else if (fx.type === 'redact') {
      const regs = fx.data.regions || []; if (!regs.length) continue;
      const st = clip && clip.type !== 'adjustment' ? srcTime(clip, local) : time; const cr = clip?.crop || { l: 0, r: 0, t: 0, b: 0 };
      const fw = 1 - (cr.l + cr.r) / 100, fh = 1 - (cr.t + cr.b) / 100; const pad = p.pad / 100;
      for (const rg of regs) {
        if (st < rg.t0 || st > rg.t1) continue;
        const x0 = ((rg.x - pad - cr.l / 100) / fw) * c.width, y0 = ((rg.y - pad - cr.t / 100) / fh) * c.height;
        const w = ((rg.w + pad * 2) / fw) * c.width, hh = ((rg.h + pad * 2) / fh) * c.height; if (w < 1 || hh < 1) continue;
        ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
        if (fx.data.mode === 'black') { ctx.fillStyle = '#000'; ctx.fillRect(x0, y0, w, hh); }
        else if (fx.data.mode === 'blur') { ctx.beginPath(); ctx.rect(x0, y0, w, hh); ctx.clip(); const tmp = scratch('redact', c.width, c.height); tmp._ctx.filter = `blur(${p.size * pxScale}px)`; tmp._ctx.drawImage(c, 0, 0); tmp._ctx.filter = 'none'; ctx.drawImage(tmp, 0, 0); }
        else { const px = Math.max(2, p.size * pxScale); const sw2 = Math.max(1, Math.round(w / px)), sh2 = Math.max(1, Math.round(hh / px)); const tmp = scratch('redactS', sw2, sh2); tmp._ctx.imageSmoothingEnabled = true; tmp._ctx.drawImage(c, x0, y0, w, hh, 0, 0, sw2, sh2); ctx.imageSmoothingEnabled = false; ctx.drawImage(tmp, 0, 0, sw2, sh2, x0, y0, w, hh); ctx.imageSmoothingEnabled = true; }
        ctx.restore();
      }
    } else if (fx.type === 'filter') {
      const L = FILTERS[fx.data.look], amt = (p.amount ?? 100) / 100; if (!L || amt <= 0) continue;
      filterPass(c, L.f, amt, L.tint, L.tintA);
      if (L.vig) { const W2 = c.width, H2 = c.height, g = ctx.createRadialGradient(W2 / 2, H2 / 2, Math.min(W2, H2) * 0.3, W2 / 2, H2 / 2, Math.hypot(W2, H2) / 2); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${L.vig * amt * 0.85})`); ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-atop'; ctx.fillStyle = g; ctx.fillRect(0, 0, W2, H2); ctx.restore(); }
    } else if (FILTER_LOOKS[fx.type]) {
      const L = FILTER_LOOKS[fx.type], amt = (p.amount ?? 100) / 100; if (amt <= 0) continue;
      filterPass(c, typeof L.f === 'function' ? L.f(p, time) : L.f, amt, L.tint, L.tintA);
    } else if (fx.type === 'dreamyFx') {
      const amt = p.amount / 100; if (amt <= 0) continue;
      const g = scratch('fxGlow', c.width, c.height); g._ctx.filter = `blur(${p.size * pxScale}px) brightness(1.15)`; g._ctx.drawImage(c, 0, 0); g._ctx.filter = 'none';
      const o = scratch('fxOut', c.width, c.height); o._ctx.drawImage(c, 0, 0); o._ctx.globalAlpha = amt; o._ctx.globalCompositeOperation = 'screen'; o._ctx.drawImage(g, 0, 0);
      o._ctx.globalAlpha = 1; o._ctx.globalCompositeOperation = 'destination-in'; o._ctx.drawImage(c, 0, 0);
      copyBack(c, o);
    } else if (fx.type === 'pixelateFx') {
      const px = Math.max(2, p.size * pxScale), sw2 = Math.max(1, Math.round(c.width / px)), sh2 = Math.max(1, Math.round(c.height / px));
      const sm = scratch('fxPix', sw2, sh2); sm._ctx.drawImage(c, 0, 0, sw2, sh2);
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'copy'; ctx.imageSmoothingEnabled = false; ctx.drawImage(sm, 0, 0, sw2, sh2, 0, 0, c.width, c.height); ctx.restore();
    } else if (fx.type === 'vhsFx') {
      const amt = p.amount / 100; if (amt <= 0) continue;
      const W2 = c.width, H2 = c.height, o = scratch('fxOut', W2, H2);
      splitRGB(o._ctx, c, Math.max(1, W2 * 0.006 * amt), W2, H2);
      const f = Math.floor(time * 24);
      for (let i = 0; i < 3; i++) if (hash(f * 3.7 + i) < 0.5 * amt) { const y = hash(f + i * 9.1) * H2, bh = H2 * (0.01 + 0.04 * hash(f * 1.3 + i)); o._ctx.drawImage(o, 0, y, W2, bh, (hash(f * 7.7 + i) - 0.5) * W2 * 0.05 * amt, y, W2, bh); }
      o._ctx.fillStyle = `rgba(0,0,0,${0.22 * amt})`; const step = Math.max(2, Math.round(H2 / 180)); for (let y = 0; y < H2; y += step * 2) o._ctx.fillRect(0, y, W2, step);
      o._ctx.globalCompositeOperation = 'destination-in'; o._ctx.drawImage(c, 0, 0);
      copyBack(c, o);
    } else if (fx.type === 'mirrorFx') {
      const W2 = c.width, H2 = c.height, src = scratch('fxOut', W2, H2); src._ctx.drawImage(c, 0, 0);
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'copy';
      const mode = fx.data.mode || 'half';
      if (mode === 'flip') { ctx.translate(W2, 0); ctx.scale(-1, 1); ctx.drawImage(src, 0, 0); }
      else if (mode === 'quad') {
        const hw = W2 / 2, hh = H2 / 2; ctx.drawImage(src, 0, 0, hw, hh, 0, 0, hw, hh); ctx.globalCompositeOperation = 'source-over';
        for (const [sx, sy] of [[-1, 1], [1, -1], [-1, -1]]) { ctx.save(); ctx.translate(sx < 0 ? W2 : 0, sy < 0 ? H2 : 0); ctx.scale(sx, sy); ctx.drawImage(src, 0, 0, hw, hh, 0, 0, hw, hh); ctx.restore(); }
      } else { const hw = W2 / 2; ctx.drawImage(src, 0, 0, hw, H2, 0, 0, hw, H2); ctx.globalCompositeOperation = 'source-over'; ctx.translate(W2, 0); ctx.scale(-1, 1); ctx.drawImage(src, 0, 0, hw, H2, 0, 0, hw, H2); }
      ctx.restore();
    } else if (fx.type === 'letterboxFx') {
      const bh = c.height * p.size / 100; if (bh <= 0) continue;
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-atop'; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, c.width, bh); ctx.fillRect(0, c.height - bh, c.width, bh); ctx.restore();
    } else if (fx.type === 'lightLeakFx') {
      const amt = p.amount / 100; if (amt <= 0) continue;
      const W2 = c.width, H2 = c.height, ph = time * p.speed, x = (0.5 + 0.5 * Math.sin(ph * 1.3)) * W2, y = (0.3 + 0.3 * Math.cos(ph * 0.9)) * H2;
      const g = ctx.createRadialGradient(x, y, 0, x, y, Math.max(W2, H2) * 0.75);
      g.addColorStop(0, 'rgba(255,236,170,0.95)'); g.addColorStop(0.3, 'rgba(255,140,70,0.7)'); g.addColorStop(0.65, 'rgba(255,60,120,0.25)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-atop'; ctx.globalAlpha = amt * (0.75 + 0.25 * Math.sin(ph * 2.1));
      const o = scratch('fxOut', W2, H2); o._ctx.drawImage(c, 0, 0); o._ctx.globalCompositeOperation = 'screen'; o._ctx.fillStyle = g; o._ctx.fillRect(0, 0, W2, H2);
      ctx.drawImage(o, 0, 0); ctx.restore();
    } else if (fx.type === 'sparkleFx') {
      const W2 = c.width, H2 = c.height, n = Math.round(p.amount), sz = p.size * pxScale * 2;
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-atop';
      for (let i = 0; i < n; i++) {
        const tw = Math.pow(Math.max(0, Math.sin(time * (2 + hash(i * 5.3) * 3) + i * 1.7)), 4); if (tw < 0.03) continue;
        const x = hash(i * 12.9898) * W2, y = hash(i * 78.233) * H2, r = sz * (0.5 + hash(i * 3.1)) * (0.4 + 0.6 * tw);
        ctx.globalAlpha = tw; ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.moveTo(x, y - r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.quadraticCurveTo(x, y, x, y + r); ctx.quadraticCurveTo(x, y, x - r, y); ctx.quadraticCurveTo(x, y, x, y - r); ctx.fill();
        ctx.globalAlpha = tw * 0.5; ctx.beginPath(); ctx.arc(x, y, r * 0.18, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    } else if (fx.type === 'strobeFx') {
      const k = (p.amount / 100) * Math.exp(-12 * (time % Math.max(0.05, p.period))); if (k < 0.01) continue;
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-atop'; ctx.globalAlpha = k; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.restore();
    } else if (fx.type === 'cutout') {
      const ma = fx.data.matteAssetId && env.assets[fx.data.matteAssetId];
      const mimg = ma && auxFrame(ma.id, clip, local, env); if (!mimg) continue;
      const m = scratch('matteA', c.width, c.height);
      drawCropped(m._ctx, mimg, clip?.crop, c.width, c.height);
      if (ma.kind === 'video' || fx.data.luma) gpuPass('lumaKey', m, { invert: false }, {}, time); // baked mattes are grey video: luma → alpha
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (p.feather > 0) ctx.filter = `blur(${p.feather * pxScale}px)`;
      ctx.globalCompositeOperation = fx.data.invert ? 'destination-out' : 'destination-in';
      ctx.drawImage(m, 0, 0); ctx.restore();
    }
  }
}

// one-click looks: CSS filter (+ optional color tint), mixed by amount
const FILTER_LOOKS = {
  bwFx: { f: 'grayscale(1) contrast(1.08)' },
  sepiaFx: { f: 'sepia(1) contrast(1.02)' },
  vintageFx: { f: 'sepia(0.45) contrast(0.9) saturate(0.85) brightness(1.06)', tint: '#ffb070', tintA: 0.22 },
  warmFx: { f: 'sepia(0.28) saturate(1.3) brightness(1.04)', tint: '#ff7a1a', tintA: 0.45 },
  coolFx: { f: 'saturate(1.05) brightness(1.03) hue-rotate(-6deg)', tint: '#2f7dff', tintA: 0.42 },
  vividFx: { f: 'saturate(1.6) contrast(1.12)' },
  fadeFx: { f: 'contrast(0.78) brightness(1.12) saturate(0.7)' },
  invertFx: { f: 'invert(1)' },
  rainbowFx: { f: (p, time) => `hue-rotate(${(time * p.speed * 360) % 360}deg) saturate(1.3)` },
};
function copyBack(c, o) { const ctx = c._ctx || c.getContext('2d'); ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'copy'; ctx.drawImage(o, 0, 0); ctx.restore(); }
function filterPass(c, filter, amt, tint, tintA) {
  const o = scratch('fxOut', c.width, c.height);
  o._ctx.filter = filter; o._ctx.drawImage(c, 0, 0); o._ctx.filter = 'none';
  if (tint) { o._ctx.globalCompositeOperation = 'overlay'; o._ctx.globalAlpha = tintA; o._ctx.fillStyle = tint; o._ctx.fillRect(0, 0, c.width, c.height); o._ctx.globalAlpha = 1; }
  o._ctx.globalCompositeOperation = 'destination-in'; o._ctx.drawImage(c, 0, 0);
  const ctx = c._ctx || c.getContext('2d');
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-atop'; ctx.globalAlpha = amt; ctx.drawImage(o, 0, 0); ctx.restore();
}

// ── text & captions ──────────────────────────────────────────────────
const ONE_BY_ONE = new Set(['popIn', 'dropIn', 'spinIn', 'riseIn']);
export function textAnim(clip, local) {
  const T = clip.text; const d = Math.min(T.animDur || 0.4, clip.duration / 2);
  const o = { alpha: 1, scale: 1, dx: 0, dy: 0, blur: 0, chars: 1, rot: 0 };
  const apply = (type, u, isIn) => { // u: 0 → hidden, 1 → fully shown
    const e = 1 - Math.pow(1 - u, 3);
    switch (type) {
      case 'fade': o.alpha *= u; break;
      case 'pop': o.scale *= isIn ? (u < 1 ? 0.3 + 0.7 * backOut(u) : 1) : 0.6 + 0.4 * e; o.alpha *= Math.min(1, u * 3); break;
      case 'slideUp': o.dy += (1 - e) * 80; o.alpha *= u; break;
      case 'slideLeft': o.dx += (1 - e) * (isIn ? -200 : 200); o.alpha *= u; break;
      case 'typewriter': if (isIn) o.chars = u; else o.alpha *= u; break;
      case 'zoom': o.scale *= 0.2 + 0.8 * e; o.alpha *= u; break;
      case 'bounce': o.dy -= isIn ? Math.abs(Math.sin(u * Math.PI * 2.5)) * (1 - u) * 120 : 0; o.alpha *= Math.min(1, u * 4); break;
      case 'blur': o.blur += (1 - e) * 24; o.alpha *= u; break;
      case 'slideDown': o.dy -= (1 - e) * 80; o.alpha *= u; break;
      case 'slideRight': o.dx += (1 - e) * (isIn ? 200 : -200); o.alpha *= u; break;
      case 'rise': o.dy += (1 - e) * 220; o.scale *= 0.9 + 0.1 * e; o.alpha *= u; break;
      case 'drop': o.dy -= (1 - (isIn ? bounceOut(u) : e)) * 240; o.alpha *= Math.min(1, u * 4); break;
      case 'spin': o.rot += (1 - e) * (isIn ? -200 : 200); o.scale *= 0.3 + 0.7 * e; o.alpha *= u; break;
      case 'swing': o.rot += isIn ? Math.sin(u * Math.PI * 3) * (1 - u) * 28 : (1 - e) * 20; o.alpha *= Math.min(1, u * 3); break;
      case 'elastic': o.scale *= isIn ? Math.max(0.01, elasticOut(u)) : 0.5 + 0.5 * e; o.alpha *= Math.min(1, u * 4); break;
      case 'flash': o.alpha *= u >= 1 ? 1 : (Math.floor(u * 9) % 2 ? 1 : 0.15); break;
      case 'blurZoom': o.blur += (1 - e) * 20; o.scale *= 1 + (1 - e) * 0.5; o.alpha *= u; break;
      case 'glitch': o.dx += u < 1 ? (hash(Math.floor(u * 30)) - 0.5) * 60 * (1 - u) : 0; o.alpha *= u < 1 ? (hash(Math.floor(u * 30) + 7) < 0.25 ? 0.2 : 1) : 1; break;
    }
  };
  if (T.animIn && T.animIn !== 'none' && local < d) apply(T.animIn, clamp(local / d, 0, 1), true);
  if (T.animOut && T.animOut !== 'none' && local > clip.duration - d) apply(T.animOut, clamp((clip.duration - local) / d, 0, 1), false);
  return o;
}
const backOut = (u) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2); };
const elasticOut = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : Math.pow(2, -10 * u) * Math.sin((u * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1);

function fontStr(T, size) { return `${T.italic ? 'italic ' : ''}${T.weight} ${size}px "${T.font}", Inter, sans-serif`; }

/** Break lines at spaces so none is wider than maxW (a single long word keeps its own line). */
function wrapLines(lines, ctx, maxW) {
  const out = [];
  for (const line of lines) {
    if (ctx.measureText(line).width <= maxW) { out.push(line); continue; }
    let cur = '';
    for (const w of line.split(/(?<=\s)/)) { // keep the spaces with the words
      const next = cur + w;
      if (cur && ctx.measureText(next.trimEnd()).width > maxW) { out.push(cur.trimEnd()); cur = w.trimStart(); } else cur = next;
    }
    out.push(cur.trimEnd());
  }
  return out;
}
function renderText(clip, local, env) {
  const T = clip.text, s = Math.min(2, env.scale * 1.25);
  let lines, words = null, active = -1, chunk = null;
  if (clip.type === 'caption') {
    const ws = clip.caption.words;
    if (!ws.length) lines = [T.content || ''];
    else {
      let ai = ws.findIndex((w) => local >= w.start && local < w.end);
      if (ai < 0) { // between words: keep last spoken word's chunk for up to 0.6s
        let li = -1; ws.forEach((w, i) => { if (w.end <= local) li = i; });
        if (li >= 0 && local - ws[li].end < 0.6) ai = li; else if (li < 0 && ws[0].start - local < 0.15) ai = 0; else return null;
        active = local >= (ws[ai].end) ? -1 : ai;
      } else active = ai;
      const n = Math.max(1, clip.caption.maxWords | 0), c0 = Math.floor(ai / n) * n;
      chunk = ws.slice(c0, c0 + n); words = chunk.map((w) => w.text); active = active >= 0 ? active - c0 : -1;
      lines = [words.join(' ')];
      chunk.c0 = c0;
    }
  } else {
    const a = textAnim(clip, local);
    const full = T.content || '';
    lines = (a.chars < 1 ? full.slice(0, Math.round(full.length * a.chars)) : full).split('\n');
  }
  // moving titles: tiles drift / shuffle / change color, letters wave / bounce / swing / pop in one by one
  const moving = clip.type === 'text' && ((T.motion && T.motion !== 'none') || (T.letters && T.letters !== 'none'));
  const key = JSON.stringify([T, lines, active, s, clip.caption?.style, clip.caption?.highlight, clip.caption?.keywords, moving ? Math.round(local * 30) : 0]);
  let ent = textCache.get(clip.id);
  if (ent && ent.key === key) return ent.src;
  const size = T.size * s, ctx0 = scratch('measure', 4, 4)._ctx;
  ctx0.font = fontStr(T, size); if ('letterSpacing' in ctx0) ctx0.letterSpacing = `${T.letterSpacing * s}px`;
  const lh = size * T.lineHeight, pad = (T.bgOpacity > 0 ? size * 0.35 : size * 0.12) + T.strokeWidth * s + T.shadow * s + ((T.stroke2Width || 0) + (T.extrude || 0)) * s + (T.glow ? size * 0.3 : 0) + (moving && T.letters && T.letters !== 'none' ? size * 0.3 : 0);
  // text box width: a box dragged to a width in the viewer (T.boxW, in the clip's own units, before Scale) keeps that width and wraps
  // inside it; otherwise long titles wrap at T.wrap % of the frame (0 = never wrap)
  const scl = Math.max(0.05, Math.abs(clip.props.scaleX ? val(clip.props.scaleX, local) : 100) / 100);
  const boxPx = clip.type === 'text' && T.boxW > 0 ? Math.round(T.boxW * s) : 0;
  if (boxPx) lines = wrapLines(lines, ctx0, Math.max(size, boxPx - pad * 2));
  else if (clip.type === 'text' && (T.wrap ?? 90) > 0) lines = wrapLines(lines, ctx0, (env.W * ((T.wrap ?? 90) / 100) * s) / scl);
  const widths = lines.map((l) => ctx0.measureText(l).width);
  const tw = Math.max(1, ...widths), th = lh * lines.length;
  const c = ent?.c || canvas(4, 4);
  c.width = Math.max(boxPx, Math.ceil(tw + pad * 2 + size * (words ? 0.6 : 0))); c.height = Math.ceil(th + pad * 2 + size * 0.2);
  const x = c.getContext('2d');
  x.font = fontStr(T, size); if ('letterSpacing' in x) x.letterSpacing = `${T.letterSpacing * s}px`;
  x.textBaseline = 'middle'; x.lineJoin = 'round';
  if (T.bgOpacity > 0) {
    x.globalAlpha = T.bgOpacity / 100; x.fillStyle = T.bg;
    roundRect(x, pad * 0.25, pad * 0.25, c.width - pad * 0.5, c.height - pad * 0.5, size * 0.25); x.fill(); x.globalAlpha = 1;
  }
  // word art (text effects): 3D extrude, second outline, gradient fill, neon glow
  const outer = (T.strokeWidth || 0) + (T.stroke2Width || 0);
  const drawRun = (txt, px, py, color) => {
    const ex = (T.extrude || 0) * s;
    if (ex > 0) {
      const n = Math.max(1, Math.ceil(ex / Math.max(1, s))); x.fillStyle = T.extrudeColor || '#000000'; x.strokeStyle = T.extrudeColor || '#000000'; x.lineWidth = outer * 2 * s;
      for (let k = n; k >= 1; k--) { const d = (k * ex) / n; if (outer > 0) x.strokeText(txt, px + d, py + d); x.fillText(txt, px + d, py + d); }
    }
    if (T.shadow > 0) { x.shadowColor = T.shadowColor || '#000'; x.shadowBlur = T.shadow * s; }
    if (T.stroke2Width > 0) { x.strokeStyle = T.stroke2 || '#000000'; x.lineWidth = outer * 2 * s; x.strokeText(txt, px, py); x.shadowBlur = 0; }
    if (T.strokeWidth > 0) { x.strokeStyle = T.stroke; x.lineWidth = T.strokeWidth * 2 * s; x.strokeText(txt, px, py); }
    let fill = color;
    if (T.grad && color === T.color) { const g = x.createLinearGradient(0, py - size * 0.5, 0, py + size * 0.5); T.grad.forEach((gc, i) => g.addColorStop(i / Math.max(1, T.grad.length - 1), gc)); fill = g; }
    x.fillStyle = fill; x.fillText(txt, px, py); x.shadowBlur = 0;
    if (T.glow) { x.save(); x.shadowColor = T.glowColor || color; for (const b of [0.6, 0.25]) { x.shadowBlur = size * b; x.fillStyle = fill; x.fillText(txt, px, py); } x.restore(); }
  };
  if (words) {
    const style = clip.caption.style, hl = clip.caption.highlight, spaceW = x.measureText(' ').width;
    const kf = style === 'keywords' ? keywordFlags(words, clip.caption.keywords || []) : null;
    const ws = words.map((w) => x.measureText(w).width); const total = ws.reduce((a, b) => a + b, 0) + spaceW * (words.length - 1);
    let px = (c.width - total) / 2; const py = c.height / 2;
    words.forEach((w, i) => {
      const isA = i === active, spoken = active >= 0 ? i <= active : true;
      x.save(); x.textAlign = 'left';
      if (style === 'boxed' && isA) { x.fillStyle = hl; roundRect(x, px - size * 0.12, py - size * 0.62, ws[i] + size * 0.24, size * 1.2, size * 0.18); x.fill(); drawRun(w, px, py, '#111'); }
      else if (style === 'pop' && isA) { x.translate(px + ws[i] / 2, py); x.scale(1.22, 1.22); drawRun(w, -ws[i] / 2, 0, hl); }
      else if (style === 'karaoke') drawRun(w, px, py, spoken ? hl : T.color);
      else if (style === 'highlight') drawRun(w, px, py, isA ? hl : T.color);
      else if (kf) { // keywords in the highlight colour; the word being spoken is underlined (no zoom, so spacing stays even)
        if (isA) { x.fillStyle = hl; roundRect(x, px, py + size * 0.52, ws[i], Math.max(2, size * 0.08), size * 0.04); x.fill(); }
        drawRun(w, px, py, kf[i] ? hl : T.color);
      }
      else drawRun(w, px, py, T.color);
      x.restore(); px += ws[i] + spaceW;
    });
  } else {
    /** @type {(i: number) => [CanvasTextAlign, number, number]} */
    const at = (i) => { const py = pad + lh * (i + 0.5) + size * 0.1; if (T.align === 'left') return ['left', pad, py]; if (T.align === 'right') return ['right', c.width - pad, py]; return ['center', c.width / 2, py]; };
    const LM = moving ? T.letters : 'none', spd = T.motionSpeed || 1, tt = local * spd;
    // letter pop-in follows Motion speed, and always finishes by the middle of the clip so long captions stay readable
    let popStep = 0.09 / spd, popDur = 0.35 / spd;
    if (ONE_BY_ONE.has(LM)) {
      const half = clip.duration / 2, lastN = Math.max(0, ...lines.map((l, i) => i * 3 + [...l].length - 1));
      popDur = Math.min(popDur, half * 0.5);
      if (lastN > 0 && lastN * popStep + popDur > half) popStep = Math.max(0, (half - popDur) / lastN);
    }
    // one line, whole or letter by letter (each letter gets its own little transform)
    const line = (g, l, i, draw) => {
      const [al, px, py] = at(i);
      if (!LM || LM === 'none') { g.textAlign = al; draw(l, px, py); return; }
      const chars = [...l], cw = chars.map((ch) => g.measureText(ch).width), tot = cw.reduce((a, b) => a + b, 0);
      let cx = al === 'left' ? px : al === 'right' ? px - tot : px - tot / 2; g.textAlign = 'center';
      chars.forEach((ch, k) => {
        const mid = cx + cw[k] / 2, n = k + i * 3; let dy = 0, rot = 0, sc = 1, a = 1;
        if (LM === 'wave') dy = Math.sin(tt * 4 - n * 0.6) * size * 0.12;
        else if (LM === 'bounce') dy = -Math.abs(Math.sin(tt * 3 - n * 0.5)) * size * 0.2;
        else if (LM === 'swing') rot = Math.sin(tt * 3 - n * 0.7) * 0.18;
        else if (LM === 'popIn') { const u = clamp((local - n * popStep) / popDur, 0, 1); sc = u < 1 ? backOut(u) : 1; a = Math.min(1, u * 3); }
        else if (LM === 'dropIn') { const u = clamp((local - n * popStep) / popDur, 0, 1); dy = -(1 - bounceOut(u)) * size * 1.2; a = Math.min(1, u * 4); }
        else if (LM === 'spinIn') { const u = clamp((local - n * popStep) / popDur, 0, 1), e = 1 - Math.pow(1 - u, 3); rot = (1 - e) * -Math.PI * 1.5; sc = 0.2 + 0.8 * e; a = Math.min(1, u * 3); }
        else if (LM === 'riseIn') { const u = clamp((local - n * popStep) / popDur, 0, 1), e = 1 - Math.pow(1 - u, 3); dy = (1 - e) * size * 0.6; a = u; }
        else if (LM === 'float') dy = Math.sin(tt * 1.6 - n * 0.35) * size * 0.07;
        else if (LM === 'jelly') sc = 1 + Math.sin(tt * 6 - n * 0.8) * 0.12;
        else if (LM === 'shake') { dy = (hash(Math.floor(tt * 14) * 13 + n) - 0.5) * size * 0.08; rot = (hash(Math.floor(tt * 14) * 7 + n) - 0.5) * 0.15; }
        else if (LM === 'flicker') a = hash(Math.floor(tt * 10) * 31 + n) < 0.12 ? 0.25 : 1;
        else if (LM === 'zigzag') dy = (n % 2 ? 1 : -1) * Math.sin(tt * 3) * size * 0.1;
        if (a > 0.01 && sc > 0.01) { g.save(); g.globalAlpha *= a; g.translate(mid, py + dy); g.rotate(rot); g.scale(sc, sc); draw(ch, 0, 0); g.restore(); }
        cx += cw[k];
      });
    };
    lines.forEach((l, i) => line(x, l, i, (t, px, py) => drawRun(t, px, py, T.color)));
    if (T.fill === 'mosaic') { // letters filled with colorful tiles (white seams between them)
      const m = scratch('mosaicText', c.width, c.height), mx = m._ctx; mx.clearRect(0, 0, c.width, c.height);
      mx.font = x.font; if ('letterSpacing' in mx) mx.letterSpacing = x.letterSpacing; mx.textBaseline = 'middle'; mx.fillStyle = '#000';
      lines.forEach((l, i) => line(mx, l, i, (t, px, py) => mx.fillText(t, px, py)));
      const cell = size * 0.3 * (T.tileSize || 1), TM = moving ? T.motion : 'none';
      const cols = Math.ceil(c.width / cell) + 1, tw = cols * cell;
      const tiles = mosaicCanvas(tw, c.height, { cell, gap: Math.max(1, cell * 0.07), gapColor: T.seam || '#ffffff', palette: T.palette || 'fiesta', seed: (T.seed || 7) + (TM === 'shuffle' ? Math.floor(tt * 2.5) : 0) });
      mx.globalCompositeOperation = 'source-in';
      if (TM === 'colors') mx.filter = `hue-rotate(${Math.round(tt * 90) % 360}deg)`;
      let src = tiles;
      if (TM === 'drift') { // two copies side by side, composed first: source-in would wipe the first copy
        const off = (tt * cell * 0.8) % tw; src = scratch('mosaicDrift', c.width, c.height); src._ctx.drawImage(tiles, -off, 0); src._ctx.drawImage(tiles, tw - off, 0);
      }
      mx.drawImage(src, 0, 0);
      mx.filter = 'none'; mx.globalCompositeOperation = 'source-over';
      x.drawImage(m, 0, 0);
    }
  }
  const src = { img: c, w: c.width / s, h: c.height / s };
  textCache.set(clip.id, { key, c, src, w: src.w, h: src.h });
  return src;
}

function roundRect(x, X, Y, w, h, r) { x.beginPath(); x.roundRect ? x.roundRect(X, Y, w, h, r) : x.rect(X, Y, w, h); }

const shapeCache = new Map();
/** Playback quality, tuned per device by the device check (ui/deviceCheck.js). Exports always use full quality. */
export const renderQuality = { themeScale: 0.45, themeSteps: 15 };
export function setRenderQuality(q) { Object.assign(renderQuality, q); shapeCache.clear(); }
/** Audio visualizer source: 1024 samples of the chosen (or the main) sound under the playhead. */
function genAudio(clip, env, local) {
  return () => {
    const p = env.project; if (!p) return null; const t = clip.start + local, S = clip.shape;
    const playable = (c) => c.id !== clip.id && c.enabled !== false && c.start <= t && t < c.start + c.duration && (c.type === 'audio' || (c.type === 'video' && p.assets[c.assetId]?.hasAudio)) && !p.assets[c.assetId]?.sfx;
    const all = Object.values(p.clips).filter(playable);
    const src = (S.audioClip && p.clips[S.audioClip] && playable(p.clips[S.audioClip]) && p.clips[S.audioClip]) || all.find((c) => p.assets[c.assetId]?.music) || all.find((c) => c.type === 'audio') || all[0];
    const a = src && p.assets[src.assetId]; if (!a) return null;
    const r = runtime(a.id), buf = r?.audio; if (!buf) { if (!r) ensureRuntime(a); return null; }
    const i0 = Math.round(srcTime(src, t - src.start) * buf.sampleRate) - 512, d0 = buf.getChannelData(0), d1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : d0, out = new Float32Array(1024);
    const g = loudGain(buf, d0);
    for (let k = 0; k < 1024; k++) { const i = i0 + k; out[k] = i >= 0 && i < d0.length ? ((d0[i] + d1[i]) / 2) * g : 0; }
    return out;
  };
}
// the visualizer scales each song to its own loudness: its loudest stretch reaches the top, quiet songs still move
const loudCache = new WeakMap();
function loudGain(buf, d) {
  let g = loudCache.get(buf); if (g) return g;
  const blk = Math.round(buf.sampleRate * 0.1), rms = [];
  for (let a = 0; a + blk <= d.length; a += blk) { let s = 0; for (let i = a; i < a + blk; i += 4) s += d[i] * d[i]; rms.push(Math.sqrt((s * 4) / blk)); }
  rms.sort((x, y) => x - y); const loud = rms[Math.floor(rms.length * 0.95)] || 0;
  g = loud > 1e-5 ? Math.min(40, 0.35 / loud) : 1; loudCache.set(buf, g); return g;
}
function renderShape(clip, env, local = 0) {
  const S = clip.shape, theme = S.kind === 'theme', live = env.playing && !env.exact;
  // theme layers are soft, animated backgrounds: while playing (not exporting) draw them at a lower resolution
  // and 15 steps a second — 3–4× cheaper on computers without GPU acceleration, and looks the same in motion
  const s = theme && live ? Math.min(renderQuality.themeScale, env.scale * 1.25) : Math.min(2, env.scale * 1.25);
  // moving mosaic tiles: 'shuffle' re-deals the tiles, 'scroll' slides them sideways
  const mv = S.kind === 'mosaic' && S.motion && S.motion !== 'none' ? S.motion : '';
  const tstep = theme ? (live ? (Math.round(local * renderQuality.themeSteps) * 30) / renderQuality.themeSteps : Math.round(local * 30)) : mv === 'shuffle' ? Math.floor(local * 2 * (S.speed || 1)) : mv === 'scroll' || GENERATOR_KINDS[S.kind] ? Math.round(local * 30) : 0;
  const key = JSON.stringify([S, s, tstep]);
  let ent = shapeCache.get(clip.id); if (ent && ent.key === key) return ent.src;
  const c = ent?.c || canvas(4, 4); const pad = (S.strokeWidth || 0) * s + 2;
  const cw = Math.ceil(S.w * s + pad * 2), chh = Math.ceil(S.h * s + pad * 2);
  if (c.width !== cw || c.height !== chh) { c.width = cw; c.height = chh; } // re-allocating the canvas every frame is slow
  const x = c.getContext('2d'); x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, cw, chh); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.filter = 'none';
  const w = S.w * s, h = S.h * s;
  x.translate(pad, pad); x.fillStyle = S.fill; x.strokeStyle = S.stroke; x.lineWidth = (S.strokeWidth || 0) * s; x.lineJoin = 'round';
  x.beginPath();
  if (GENERATOR_KINDS[S.kind]) drawGenerator(x, S, w, h, s, tstep / 30, clip.duration, genAudio(clip, env, tstep / 30));
  else if (S.kind === 'ellipse') x.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  else if (S.kind === 'triangle') { x.moveTo(w / 2, 0); x.lineTo(w, h); x.lineTo(0, h); x.closePath(); }
  else if (S.kind === 'arrow') { const t = h * 0.32; x.moveTo(0, h / 2 - t / 2); x.lineTo(w * 0.62, h / 2 - t / 2); x.lineTo(w * 0.62, 0); x.lineTo(w, h / 2); x.lineTo(w * 0.62, h); x.lineTo(w * 0.62, h / 2 + t / 2); x.lineTo(0, h / 2 + t / 2); x.closePath(); }
  else if (S.kind === 'star') { for (let i = 0; i < 10; i++) { const r = i % 2 ? 0.4 : 1, a = -Math.PI / 2 + (i * Math.PI) / 5; x.lineTo(w / 2 + Math.cos(a) * r * w / 2, h / 2 + Math.sin(a) * r * h / 2); } x.closePath(); }
  else if (S.kind === 'ring') { x.lineWidth = Math.max(2, (S.strokeWidth || 10) * s); x.strokeStyle = S.stroke || S.fill; x.ellipse(w / 2, h / 2, Math.max(1, w / 2 - x.lineWidth / 2), Math.max(1, h / 2 - x.lineWidth / 2), 0, 0, Math.PI * 2); x.stroke(); }
  else if (S.kind === 'mosaic') { const cell = (S.tile || 90) * s; x.save(); x.beginPath(); x.roundRect ? x.roundRect(0, 0, w, h, (S.radius || 0) * s) : x.rect(0, 0, w, h); x.clip(); const opts = { cell, gap: (S.gap ?? 0) * s, palette: S.palette || 'fiesta', seed: (S.seed || 11) + (mv === 'shuffle' ? tstep : 0) };
    if (mv === 'scroll') { const tw = Math.ceil(w / cell + 1) * cell, tiles = mosaicCanvas(tw, h, opts), off = ((((tstep / 30) * cell * 0.8 * (S.speed || 1)) % tw) + tw) % tw; x.drawImage(tiles, -off, 0); x.drawImage(tiles, tw - off, 0); }
    else x.drawImage(mosaicCanvas(w, h, opts), 0, 0);
    x.restore(); }
  else if (S.kind === 'theme') { x.save(); x.beginPath(); x.rect(0, 0, w, h); x.clip(); drawTheme(x, S.theme, S.part, w, h, tstep / 30); x.restore(); }
  else if (S.kind === 'sticker') { x.font = `${Math.min(w, h) * 0.9}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(S.emoji || '⭐', w / 2, h / 2 + h * 0.04); }
  else x.roundRect ? x.roundRect(0, 0, w, h, (S.radius || 0) * s) : x.rect(0, 0, w, h);
  if (S.kind !== 'sticker' && S.kind !== 'ring' && S.kind !== 'mosaic' && S.kind !== 'theme' && !GENERATOR_KINDS[S.kind]) { x.fill(); if (S.strokeWidth > 0) x.stroke(); }
  const src = { img: c, w: c.width / s, h: c.height / s };
  shapeCache.set(clip.id, { key, c, src }); return src;
}

/** Drawing layer (v2.3): smooth strokes, optionally revealed over time (engine/drawing.js). */
const drawCache = new Map();
function renderDrawing(clip, env, local) {
  const S = clip.shape, s = Math.min(2, env.scale * 1.25), q = Math.round(revealAt(S, local) * 240);
  const key = `${S.v || 0}|${S.strokes?.length || 0}|${s}|${q}|${S.w}x${S.h}`;
  const ent = drawCache.get(clip.id); if (ent && ent.key === key) return ent.src;
  const c = ent?.c || canvas(4, 4), cw = Math.max(1, Math.ceil(S.w * s)), ch = Math.max(1, Math.ceil(S.h * s));
  if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
  const x = c.getContext('2d'); x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, cw, ch);
  drawStrokes(x, S.strokes || [], s, q / 240);
  const src = { img: c, w: S.w, h: S.h }; drawCache.set(clip.id, { key, c, src }); return src;
}

/** Chart layer (v2.5, engine/charts.js): redrawn while it grows in, then cached. */
const chartCache = new Map();
function renderChart(clip, env, local) {
  const S = clip.shape, C = S.chart || {}, s = Math.min(2, env.scale * 1.25), done = local >= (C.grow || 0) + 0.05;
  const key = JSON.stringify([C, S.w, S.h, s, done ? 'end' : Math.round(local * 60)]);
  const ent = chartCache.get(clip.id); if (ent && ent.key === key) return ent.src;
  const c = ent?.c || canvas(4, 4), cw = Math.max(1, Math.ceil(S.w * s)), ch = Math.max(1, Math.ceil(S.h * s));
  if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
  const x = c.getContext('2d'); x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, cw, ch);
  drawChart(x, C, S.w, S.h, done ? 1e6 : local, s);
  const src = { img: c, w: S.w, h: S.h }; chartCache.set(clip.id, { key, c, src }); return src;
}

/** Render a list of layers (Image Studio documents) at t=0. */
export function renderLayers(target, layers, assets, W, H, opts = {}) {
  const scale = opts.scale ?? target.width / W;
  const ctx = target.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, target.width, target.height);
  if (opts.background && opts.background !== 'transparent') { ctx.fillStyle = opts.background; ctx.fillRect(0, 0, target.width, target.height); }
  const env = { project: null, assets, W, H, scale, playing: false, exact: true, beats: [], target };
  for (const l of layers) if (l.enabled !== false && !l.hidden) drawClip(ctx, l, l.start || 0, env);
  return env;
}

export function clearTextCache(id) { if (id) { textCache.delete(id); shapeCache.delete(id); drawCache.delete(id); chartCache.delete(id); } else { textCache.clear(); shapeCache.clear(); drawCache.clear(); chartCache.clear(); } }
export { hexToRgb };
