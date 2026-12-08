// Compositor: evaluates the timeline at time t and draws every visual layer
// (video, image, text, captions, shapes, solids, adjustment layers) with effect stacks,
// keyframed transforms, motion effects, blend modes and transitions.
import { val } from '../core/keyframes.js';
import { scratch, clamp, noise1, deg2rad, canvas, hexToRgb } from '../core/util.js';
import { BLEND_MODES, EFFECT_DEFS } from '../core/defs.js';
import { srcTime, trackClips, clipEnd, prevAdjacent, fitScale } from '../core/model.js';
import { runtime, videoFor, syncVideo, ensureRuntime } from './media.js';
import { gpuPass } from './gl.js';
import { mixTransition } from './transitions.js';
import { mosaicCanvas } from './mosaic.js';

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
  const c = clips.find((c) => c.start <= t && t < clipEnd(c));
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
export function renderFrame(target, project, t, opts = {}) {
  const { width: W, height: H, background } = project.settings;
  const scale = opts.scale ?? target.width / W;
  const ctx = target.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.filter = 'none';
  ctx.fillStyle = background || '#000'; ctx.fillRect(0, 0, target.width, target.height);
  const env = { project, assets: project.assets, W, H, scale, playing: !!opts.playing, exact: !!opts.exact, beats: project.markers.filter((m) => m.type === 'beat').map((m) => m.time), target };
  const tracks = project.tracks.filter((tr) => tr.kind !== 'audio' && !tr.hidden).reverse(); // bottom → top
  for (const tr of tracks) {
    for (const e of trackEntries(project, tr, t)) {
      if (e.kind === 'single') drawClip(ctx, e.clip, t, env);
      else drawTransition(ctx, e, t, env);
    }
  }
}

function drawTransition(ctx, e, t, env) {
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
      const r = runtime(a.id); if (!r) { ensureRuntime(a); return null; } if (!r.url) return null;
      const st = srcTime(clip, local);
      const v = videoFor(env.exact ? clip.id + '!x' : clip.id, a);
      if (!env.exact) syncVideo(v, st, env.playing, Math.abs(val(clip.props.speed, local)) * (clip.reverse ? 1 : 1));
      if (clip.reverse && env.playing && !env.exact) { if (!v.paused) v.pause(); if (Math.abs(v.currentTime - st) > 0.05 && !v.seeking) v.currentTime = st; }
      if (v.readyState < 2) return r.poster ? { img: r.poster, w: a.width, h: a.height } : null;
      if (clip.frameBlend && Math.abs(val(clip.props.speed, local)) < 0.99) {
        const fps = 30, f = st * fps, frac = f - Math.floor(f);
        const v2 = videoFor(clip.id + (env.exact ? ':fb!x' : ':fb'), a);
        const t2 = (Math.floor(f) + 1) / fps;
        if (!env.exact) syncVideo(v2, t2, false);
        if (v2.readyState >= 2 && frac > 0.02) {
          const c = scratch('fb', a.width, a.height);
          c._ctx.drawImage(v, 0, 0, a.width, a.height); c._ctx.globalAlpha = frac; c._ctx.drawImage(v2, 0, 0, a.width, a.height);
          return { img: c, w: a.width, h: a.height };
        }
      }
      return { img: v, w: v.videoWidth || a.width, h: v.videoHeight || a.height };
    }
    case 'image': {
      if (!a) return null;
      const r = runtime(a.id); if (!r) { ensureRuntime(a); return null; } if (!r.img) return null;
      return { img: r.img, w: r.img.naturalWidth || a.width, h: r.img.naturalHeight || a.height };
    }
    case 'text': case 'caption': return renderText(clip, local, env);
    case 'shape': return renderShape(clip, env);
    case 'solid': { const c = scratch('solid:' + clip.id, 8, 8); c._ctx.fillStyle = clip.solid.color; c._ctx.fillRect(0, 0, 8, 8); return { img: c, w: env.W, h: env.H, solid: true }; }
  }
  return null;
}

/** Source size + transform for gizmos/hit tests (project px, origin at frame centre). */
export function clipGeometry(clip, local, env) {
  let w = 0, h = 0, fit = [1, 1];
  const a = clip.assetId ? env.assets[clip.assetId] : null;
  if (clip.type === 'video' || clip.type === 'image') { w = a?.width || 1920; h = a?.height || 1080; fit = fitScale(w, h, env.W, env.H, clip.fit); }
  else if (clip.type === 'solid') { w = env.W; h = env.H; }
  else if (clip.type === 'shape') { w = clip.shape.w; h = clip.shape.h; }
  else { const s = textCache.get(clip.id); w = s?.w || 400; h = s?.h || 100; }
  const cr = clip.crop; const cw = w * (1 - (cr.l + cr.r) / 100), ch = h * (1 - (cr.t + cr.b) / 100);
  const P = clip.props;
  const su = val(P.scaleX, local) / 100, sv = (clip.uniform ? val(P.scaleX, local) : val(P.scaleY, local)) / 100;
  const m = motionMods(clip, local, env);
  return {
    w, h, cw, ch, cx: (cr.l - cr.r) / 200 * w, cy: (cr.t - cr.b) / 200 * h,
    x: val(P.x, local) + m.dx, y: val(P.y, local) + m.dy, rot: val(P.rotation, local) + m.drot,
    sx: fit[0] * su * m.s, sy: fit[1] * sv * m.s, ax: val(P.anchorX, local), ay: val(P.anchorY, local),
    opacity: clamp(val(P.opacity, local) / 100, 0, 1) * m.alpha, blur: m.blur,
  };
}

function motionMods(clip, local, env) {
  const m = { dx: 0, dy: 0, drot: 0, s: 1, alpha: 1, blur: 0 };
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
    }
  }
  if (clip.type === 'text' || clip.type === 'caption') {
    const a = textAnim(clip, local); m.alpha *= a.alpha; m.s *= a.scale; m.dx += a.dx; m.dy += a.dy; m.blur += a.blur;
  }
  return m;
}

// ── main clip draw ───────────────────────────────────────────────────
export function drawClip(ctx, clip, t, env, isolated = false) {
  const local = t - clip.start;
  if (clip.type === 'adjustment') { drawAdjustment(ctx, clip, local, env); return; }
  const src = getSource(clip, local, env); if (!src) return;
  const g = clipGeometry(clip, local, env);
  if (src.solid) { g.w = env.W; g.h = env.H; }
  if (clip.type === 'text' || clip.type === 'caption' || clip.type === 'shape') { g.w = src.w; g.h = src.h; g.cw = src.w * (1 - (clip.crop.l + clip.crop.r) / 100); g.ch = src.h * (1 - (clip.crop.t + clip.crop.b) / 100); }
  if (g.opacity <= 0.001) return;
  const iw = src.img.videoWidth || src.img.naturalWidth || src.img.width, ih = src.img.videoHeight || src.img.naturalHeight || src.img.height;
  const cr = clip.crop;
  const sx0 = iw * cr.l / 100, sy0 = ih * cr.t / 100, sw = iw * (1 - (cr.l + cr.r) / 100), sh = ih * (1 - (cr.t + cr.b) / 100);
  if (sw <= 0 || sh <= 0) return;

  let img = src.img, ix = sx0, iy = sy0, iW = sw, iH = sh;
  const pix = clip.effects.filter((f) => f.enabled && !EFFECT_DEFS[f.type]?.motion);
  if (pix.length) {
    // process at roughly the on-screen resolution (never upsample beyond source)
    const k = clamp(Math.abs(g.sx * env.scale * g.w / iw), 0.05, 1);
    const pc = scratch('proc', sw * k, sh * k);
    pc._ctx.drawImage(img, sx0, sy0, sw, sh, 0, 0, pc.width, pc.height);
    applyEffects(pc, pix, local, env, k * (iw / (g.w || iw)), clip);
    img = pc; ix = 0; iy = 0; iW = pc.width; iH = pc.height;
  }

  ctx.save();
  ctx.setTransform(env.scale, 0, 0, env.scale, (env.W * env.scale) / 2, (env.H * env.scale) / 2);
  ctx.translate(g.x, g.y); ctx.rotate(deg2rad(g.rot)); ctx.scale(g.sx, g.sy); ctx.translate(-g.ax, -g.ay);
  ctx.globalAlpha = g.opacity;
  ctx.globalCompositeOperation = isolated ? 'source-over' : BLEND_MODES[clip.blend] || 'source-over';
  if (g.blur > 0.3) ctx.filter = `blur(${g.blur * env.scale}px)`;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, ix, iy, iW, iH, -g.cw / 2 + g.cx, -g.ch / 2 + g.cy, g.cw, g.ch);
  ctx.restore();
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
    const def = EFFECT_DEFS[fx.type]; if (!def) continue;
    const p = evalParams(fx, local);
    if (def.gpu) { gpuPass(fx.type, c, p, fx.data, time); continue; }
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
    } else if (fx.type === 'cutout') {
      const r = fx.data.matteAssetId && runtime(fx.data.matteAssetId);
      if (!r) { if (fx.data.matteAssetId && env.assets[fx.data.matteAssetId]) ensureRuntime(env.assets[fx.data.matteAssetId]); continue; }
      if (!r.img) continue;
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (p.feather > 0) ctx.filter = `blur(${p.feather * pxScale}px)`;
      ctx.globalCompositeOperation = fx.data.invert ? 'destination-out' : 'destination-in';
      ctx.drawImage(r.img, 0, 0, c.width, c.height); ctx.restore();
    }
  }
}

// ── text & captions ──────────────────────────────────────────────────
export function textAnim(clip, local) {
  const T = clip.text; const d = Math.min(T.animDur || 0.4, clip.duration / 2);
  const o = { alpha: 1, scale: 1, dx: 0, dy: 0, blur: 0, chars: 1 };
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
    }
  };
  if (T.animIn && T.animIn !== 'none' && local < d) apply(T.animIn, clamp(local / d, 0, 1), true);
  if (T.animOut && T.animOut !== 'none' && local > clip.duration - d) apply(T.animOut, clamp((clip.duration - local) / d, 0, 1), false);
  return o;
}
const backOut = (u) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2); };

function fontStr(T, size) { return `${T.italic ? 'italic ' : ''}${T.weight} ${size}px "${T.font}", Inter, sans-serif`; }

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
  const key = JSON.stringify([T, lines, active, s, clip.caption?.style, clip.caption?.highlight, moving ? Math.round(local * 30) : 0]);
  let ent = textCache.get(clip.id);
  if (ent && ent.key === key) return ent.src;
  const size = T.size * s, ctx0 = scratch('measure', 4, 4)._ctx;
  ctx0.font = fontStr(T, size); if ('letterSpacing' in ctx0) ctx0.letterSpacing = `${T.letterSpacing * s}px`;
  const lh = size * T.lineHeight, pad = (T.bgOpacity > 0 ? size * 0.35 : size * 0.12) + T.strokeWidth * s + T.shadow * s + (moving && T.letters && T.letters !== 'none' ? size * 0.3 : 0);
  const widths = lines.map((l) => ctx0.measureText(l).width);
  const tw = Math.max(1, ...widths), th = lh * lines.length;
  const c = ent?.c || canvas(4, 4);
  c.width = Math.ceil(tw + pad * 2 + size * (words ? 0.6 : 0)); c.height = Math.ceil(th + pad * 2 + size * 0.2);
  const x = c.getContext('2d');
  x.font = fontStr(T, size); if ('letterSpacing' in x) x.letterSpacing = `${T.letterSpacing * s}px`;
  x.textBaseline = 'middle'; x.lineJoin = 'round';
  if (T.bgOpacity > 0) {
    x.globalAlpha = T.bgOpacity / 100; x.fillStyle = T.bg;
    roundRect(x, pad * 0.25, pad * 0.25, c.width - pad * 0.5, c.height - pad * 0.5, size * 0.25); x.fill(); x.globalAlpha = 1;
  }
  const drawRun = (txt, px, py, color) => {
    if (T.shadow > 0) { x.shadowColor = T.shadowColor || '#000'; x.shadowBlur = T.shadow * s; }
    if (T.strokeWidth > 0) { x.strokeStyle = T.stroke; x.lineWidth = T.strokeWidth * 2 * s; x.strokeText(txt, px, py); }
    x.fillStyle = color; x.fillText(txt, px, py); x.shadowBlur = 0;
  };
  if (words) {
    const style = clip.caption.style, hl = clip.caption.highlight, spaceW = x.measureText(' ').width;
    const ws = words.map((w) => x.measureText(w).width); const total = ws.reduce((a, b) => a + b, 0) + spaceW * (words.length - 1);
    let px = (c.width - total) / 2; const py = c.height / 2;
    words.forEach((w, i) => {
      const isA = i === active, spoken = active >= 0 ? i <= active : true;
      x.save(); x.textAlign = 'left';
      if (style === 'boxed' && isA) { x.fillStyle = hl; roundRect(x, px - size * 0.12, py - size * 0.62, ws[i] + size * 0.24, size * 1.2, size * 0.18); x.fill(); drawRun(w, px, py, '#111'); }
      else if (style === 'pop' && isA) { x.translate(px + ws[i] / 2, py); x.scale(1.22, 1.22); drawRun(w, -ws[i] / 2, 0, hl); }
      else if (style === 'karaoke') drawRun(w, px, py, spoken ? hl : T.color);
      else if (style === 'highlight') drawRun(w, px, py, isA ? hl : T.color);
      else drawRun(w, px, py, T.color);
      x.restore(); px += ws[i] + spaceW;
    });
  } else {
    const at = (i) => { const py = pad + lh * (i + 0.5) + size * 0.1; if (T.align === 'left') return ['left', pad, py]; if (T.align === 'right') return ['right', c.width - pad, py]; return ['center', c.width / 2, py]; };
    const LM = moving ? T.letters : 'none', spd = T.motionSpeed || 1, tt = local * spd;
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
        else if (LM === 'popIn') { const u = clamp((local - n * 0.09) / 0.35, 0, 1); sc = u < 1 ? backOut(u) : 1; a = Math.min(1, u * 3); }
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
function renderShape(clip, env) {
  const S = clip.shape, s = Math.min(2, env.scale * 1.25);
  const key = JSON.stringify([S, s]);
  let ent = shapeCache.get(clip.id); if (ent && ent.key === key) return ent.src;
  const c = ent?.c || canvas(4, 4); const pad = (S.strokeWidth || 0) * s + 2;
  c.width = Math.ceil(S.w * s + pad * 2); c.height = Math.ceil(S.h * s + pad * 2);
  const x = c.getContext('2d'); const w = S.w * s, h = S.h * s;
  x.translate(pad, pad); x.fillStyle = S.fill; x.strokeStyle = S.stroke; x.lineWidth = (S.strokeWidth || 0) * s; x.lineJoin = 'round';
  x.beginPath();
  if (S.kind === 'ellipse') x.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  else if (S.kind === 'triangle') { x.moveTo(w / 2, 0); x.lineTo(w, h); x.lineTo(0, h); x.closePath(); }
  else if (S.kind === 'arrow') { const t = h * 0.32; x.moveTo(0, h / 2 - t / 2); x.lineTo(w * 0.62, h / 2 - t / 2); x.lineTo(w * 0.62, 0); x.lineTo(w, h / 2); x.lineTo(w * 0.62, h); x.lineTo(w * 0.62, h / 2 + t / 2); x.lineTo(0, h / 2 + t / 2); x.closePath(); }
  else if (S.kind === 'star') { for (let i = 0; i < 10; i++) { const r = i % 2 ? 0.4 : 1, a = -Math.PI / 2 + (i * Math.PI) / 5; x.lineTo(w / 2 + Math.cos(a) * r * w / 2, h / 2 + Math.sin(a) * r * h / 2); } x.closePath(); }
  else if (S.kind === 'ring') { x.lineWidth = Math.max(2, (S.strokeWidth || 10) * s); x.strokeStyle = S.stroke || S.fill; x.ellipse(w / 2, h / 2, Math.max(1, w / 2 - x.lineWidth / 2), Math.max(1, h / 2 - x.lineWidth / 2), 0, 0, Math.PI * 2); x.stroke(); }
  else if (S.kind === 'mosaic') { const cell = (S.tile || 90) * s; x.save(); x.beginPath(); x.roundRect ? x.roundRect(0, 0, w, h, (S.radius || 0) * s) : x.rect(0, 0, w, h); x.clip(); x.drawImage(mosaicCanvas(w, h, { cell, gap: (S.gap ?? 0) * s, palette: S.palette || 'fiesta', seed: S.seed || 11 }), 0, 0); x.restore(); }
  else if (S.kind === 'sticker') { x.font = `${Math.min(w, h) * 0.9}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(S.emoji || '⭐', w / 2, h / 2 + h * 0.04); }
  else x.roundRect ? x.roundRect(0, 0, w, h, (S.radius || 0) * s) : x.rect(0, 0, w, h);
  if (S.kind !== 'sticker' && S.kind !== 'ring' && S.kind !== 'mosaic') { x.fill(); if (S.strokeWidth > 0) x.stroke(); }
  const src = { img: c, w: c.width / s, h: c.height / s };
  shapeCache.set(clip.id, { key, c, src }); return src;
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

export function clearTextCache(id) { if (id) { textCache.delete(id); shapeCache.delete(id); } else { textCache.clear(); shapeCache.clear(); } }
export { hexToRgb };
