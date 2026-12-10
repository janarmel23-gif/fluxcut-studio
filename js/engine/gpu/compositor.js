// WebGPU compositor: builds a frame on the GPU in an rgba16float texture (premultiplied, like a canvas),
// then copies it into the caller's 2D canvas, so the viewer, scopes, thumbnails and export stay unchanged.
//
// Per clip (see plan.js clipRoute):
//  gpu – source uploaded once per frame (stills cached), crop + effects run as WGSL passes, placed with its
//        transform, opacity and blend mode
//  cpu – the Canvas renderer draws the clip into a transparent frame-sized layer; that layer is uploaded and
//        blended. Nothing is lost while effects are ported one by one.
import { exprScope } from '../exprEnv.js';
import { FULLSCREEN_VS, fxShader, FX_AUX, COMPOSITE, TRANSITION, TRANSITION_CODE, PRESENT } from './wgsl.js';
import { clipRoute, blendCode, ndcMatrix, GPU_TRANSITIONS } from './plan.js';
import { gpuState, markBroken } from './device.js';
import { trackEntries, matteTracks, prepareClip, drawClip, drawTransition, clipMatrix, evalParams, motionMods } from '../renderer.js';
import { lutTable, enhanceClean, enhanceStep, cornerPinInverse } from '../gl.js';
import { curveTable } from '../curves.js';
import { cstConfig } from '../colorspace.js';
import { compileGrade, nodeOps, hasMatte, matteParams } from '../grade.js';
import { EFFECT_DEFS } from '../../core/defs.js';
import { val } from '../../core/keyframes.js';
import { scratch, clamp, hexToRgb, deg2rad } from '../../core/util.js';

const WORK = 'rgba16float';
const UB_SIZE = 1 << 20, SLOT = 256;
// GPUTextureUsage / GPUBufferUsage values (constants so this file also parses where WebGPU is missing)
const TEX_USE = 0x01 | 0x02 | 0x04 | 0x10; // COPY_SRC | COPY_DST | TEXTURE_BINDING | RENDER_ATTACHMENT
const BUF_UNIFORM = 0x40 | 0x08; // UNIFORM | COPY_DST

/** @type {any} resources tied to one GPUDevice */
let R = null;
/** @type {any} the frame being built */
let F = null;

function res() {
  const S = gpuState(); if (S.status !== 'ready' || !S.device) return null;
  if (R && R.device === S.device) return R;
  const device = S.device;
  const gcanvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(2, 2) : Object.assign(document.createElement('canvas'), { width: 2, height: 2 });
  const gctx = /** @type {any} */ (gcanvas.getContext('webgpu'));
  if (!gctx) return null;
  const format = /** @type {any} */ (navigator).gpu.getPreferredCanvasFormat();
  gctx.configure({ device, format, alphaMode: 'premultiplied' });
  R = {
    device, gcanvas, gctx, format, pipes: new Map(), pool: new Map(), used: [], images: new WeakMap(), luts: new WeakMap(), curves: new Map(), frame: 0,
    samp: device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge', addressModeW: 'clamp-to-edge' }),
    ubuf: device.createBuffer({ size: UB_SIZE, usage: BUF_UNIFORM }), uoff: 0, enc: null,
  };
  return R;
}
export const gpuResources = () => res();

// ── small helpers ─────────────────────────────────────────────────────
function pipe(key, code, entry, format, blend) {
  let p = R.pipes.get(key); if (p) return p;
  const module = R.device.createShaderModule({ code, label: key });
  p = R.device.createRenderPipeline({ label: key, layout: 'auto', vertex: { module, entryPoint: 'vs' }, fragment: { module, entryPoint: entry, targets: [{ format, blend }] }, primitive: { topology: 'triangle-list' } });
  R.pipes.set(key, p); return p;
}
const OVER = { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' } };

function tex(w, h, fmt = WORK) {
  const key = `${w}x${h}:${fmt}`; let e = R.pool.get(key);
  if (!e) R.pool.set(key, (e = { list: [], last: 0 }));
  e.last = R.frame;
  const t = e.list.pop() || R.device.createTexture({ size: [w, h], format: fmt, usage: TEX_USE });
  R.used.push([e, t]); return t;
}
function releaseAll() {
  for (const [e, t] of R.used) e.list.push(t);
  R.used = [];
  if (R.frame % 120 === 0) for (const [k, e] of R.pool) if (R.frame - e.last > 240) { e.list.forEach((t) => t.destroy()); R.pool.delete(k); }
}
function uni(floats) {
  if (R.uoff + SLOT > UB_SIZE) { flush(); R.uoff = 0; }
  const off = R.uoff; R.uoff += SLOT;
  const a = new Float32Array(SLOT / 4); a.set(floats.length > 64 ? floats.slice(0, 64) : floats);
  R.device.queue.writeBuffer(R.ubuf, off, a);
  return { buffer: R.ubuf, offset: off, size: SLOT };
}
function flush() { if (R.enc) { R.device.queue.submit([R.enc.finish()]); } R.enc = R.device.createCommandEncoder(); }
function pass(pipeline, target, entries, count, load = 'clear', clear = { r: 0, g: 0, b: 0, a: 0 }) {
  const bg = R.device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries });
  const p = R.enc.beginRenderPass({ colorAttachments: [{ view: target.createView(), loadOp: load, storeOp: 'store', clearValue: clear }] });
  p.setPipeline(pipeline); p.setBindGroup(0, bg); p.draw(count); p.end();
}
function clearTex(t, c = { r: 0, g: 0, b: 0, a: 0 }) {
  const p = R.enc.beginRenderPass({ colorAttachments: [{ view: t.createView(), loadOp: 'clear', storeOp: 'store', clearValue: c }] }); p.end();
}

/** Upload a picture (video element, VideoFrame, canvas, image) as a premultiplied rgba8 texture. Stills are cached. */
function upload(img, w, h) {
  w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
  const still = (typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement) || (typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap);
  if (still) { const c = R.images.get(img); if (c && c.w === w && c.h === h) return c.t; }
  const t = still ? R.device.createTexture({ size: [w, h], format: 'rgba8unorm', usage: TEX_USE }) : tex(w, h, 'rgba8unorm');
  R.device.queue.copyExternalImageToTexture({ source: img }, { texture: t, premultipliedAlpha: true }, [w, h]);
  if (still) R.images.set(img, { t, w, h });
  return t;
}

// ── effect passes (params computed exactly like engine/gl.js and fxPack.js) ──
const hueVec = (hue, amt) => { const a = (hue * Math.PI) / 180, m = amt / 100; return [Math.cos(a) * m, Math.cos(a - 2.094) * m, Math.cos(a + 2.094) * m]; };
const COLOR_KEYS = ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'temperature', 'tint', 'vibrance', 'saturation', 'brightness'];
const BANDS = ['red', 'yellow', 'green', 'cyan', 'blue', 'magenta'];

function lutTex(data) {
  const T = lutTable(data); let t = R.luts.get(T); if (t) return t;
  const n = T.size; t = R.device.createTexture({ size: [n, n, n], dimension: '3d', format: 'rgba8unorm', usage: 0x02 | 0x04 });
  R.device.queue.writeTexture({ texture: t }, T.table, { bytesPerRow: n * 4, rowsPerImage: n }, [n, n, n]);
  R.luts.set(T, t); return t;
}
function curveTex(curves) {
  const key = JSON.stringify(curves || null); let t = R.curves.get(key); if (t) return t;
  t = R.device.createTexture({ size: [256, 8], format: 'rgba8unorm', usage: 0x02 | 0x04 });
  R.device.queue.writeTexture({ texture: t }, curveTable(curves || undefined), { bytesPerRow: 256 * 4 }, [256, 8]);
  R.curves.set(key, t); if (R.curves.size > 24) { const [k, old] = R.curves.entries().next().value; old.destroy(); R.curves.delete(k); }
  return t;
}

/** WGSL passes for one effect: [{ name, f: floats, aux? }], [] = nothing to do, null = not portable. */
export function packEffect(type, p, data = {}, pxs = 1) {
  const one = (name, f, aux) => [{ name, f, aux }];
  switch (type) {
    case 'color': return one('color', COLOR_KEYS.map((k) => p[k] ?? 0));
    case 'wheels': return one('wheels', [...hueVec(p.liftHue, p.liftAmt), ...hueVec(p.gammaHue, p.gammaAmt), ...hueVec(p.gainHue, p.gainAmt), p.liftLum / 100, p.gammaLum / 100, p.gainLum / 100,
      ...hueVec(p.offsetHue ?? 0, p.offsetAmt ?? 0), (p.offsetLum ?? 0) / 100]);
    case 'hsl': return one('hsl', [...BANDS.map((b) => p[b + 'H']), ...BANDS.map((b) => p[b + 'S']), ...BANDS.map((b) => p[b + 'L'])]);
    case 'lut': return one('lut', [lutTable(data).size, (p.intensity ?? 100) / 100], { lut: data });
    case 'chromaKey': { const k = hexToRgb(data.color || '#00ff00').map((x) => x / 255); return one('chromaKey', [...k, (p.similarity / 100) * 0.4, (p.smoothness / 100) * 0.3, 0.0001 + (1 - p.spill / 100) * 0.3]); }
    case 'curves': return one('curves', [(p.amount ?? 100) / 100], { curves: data.curves });
    case 'qualifier': return one('qualifier', [((p.hue % 360) + 360) % 360 / 360, p.hueWidth / 720, p.satMin / 100, p.satMax / 100, p.lumMin / 100, p.lumMax / 100, p.softness / 100 * 0.25,
      data.showMatte ? 1 : 0, data.invert ? 1 : 0, p.hueShift / 360, p.saturation / 100, 1 + p.lightness / 100, p.exposure, p.outsideSat / 100]);
    case 'cornerPin': return one('cornerPin', [...cornerPinInverse(p)]);
    case 'sharpen': return one('sharpen', [p.amount]);
    case 'cst': { const k = cstConfig(data, p), m = k.mat; return one('cst', [k.src, k.tm, k.expo, k.sat, k.peak, m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]); }
    case 'enhance': {
      const out = [];
      if (p.clean > 0) for (let n = enhanceClean(p).passes; n > 0; n--) out.push({ name: 'enhanceClean', f: [p.clean / 100, enhanceStep(p, data, enhanceClean(p).k)] });
      if (p.detail > 0) out.push({ name: 'enhanceSharp', f: [p.detail / 100, enhanceStep(p, data, 0.5)] });
      return out;
    }
    case 'vignette': return one('vignette', [p.amount / 100, 0.2 + (p.size / 100) * 0.9, 0.05 + p.softness / 100]);
    case 'grain': return one('grain', [(p.amount / 100) * 0.5, p.size]);
    case 'glitch': return one('glitch', [p.amount, p.speed]);
    case 'spotlight': return one('spotlight', [p.x / 100, p.y / 100, p.radius / 100, Math.max(0.001, p.feather / 100), p.dim / 100]);
    case 'magnifier': return one('magnifier', [p.x / 100, p.y / 100, p.radius / 100, Math.max(1, p.zoom), p.border / 720]);
    case 'chromaticFx': { const a = (p.amount ?? 6) * pxs; if (Math.abs(a) < 0.3) return []; return one('chromaticFx', [(data.mode || 'radial') === 'radial' ? 1 : 0, a]); }
    case 'lensDistortFx': { const k = ((p.amount ?? 30) / 100) * 0.6; if (Math.abs(k) < 1e-3) return []; return one('lensDistortFx', [k, k > 0 ? 1 / (1 + k * 0.5) : 1]); }
    case 'gaussianBlur': case 'blur': { const sg = (p.radius ?? 0) * pxs; if (sg < 0.3) return []; return [{ name: 'blurH', f: [sg] }, { name: 'blurV', f: [sg] }]; }
    case 'radialBlurFx': { const amt = (p.amount ?? 30) / 100; if (amt <= 0) return []; return one('radialBlurFx', [amt, (p.x ?? 50) / 100, (p.y ?? 50) / 100]); }
  }
  return null;
}
/** All passes for an effect stack, or null when one of them has no WGSL version. */
function stackPasses(effects, local, pxs, up) {
  const out = [];
  for (const fx of effects) {
    const def = EFFECT_DEFS[fx.type]; if (!def || def.motion || fx.type === 'trackMatte') continue;
    const p = evalParams(fx, local); if (def.upscale) p.__up = up;
    const ps = packEffect(fx.type, p, fx.data, pxs); if (!ps) return null;
    out.push(...ps);
  }
  return out;
}
function fxPass(name, input, w, h, f, time, k, aux) {
  const out = tex(w, h);
  const entries = [{ binding: 0, resource: R.samp }, { binding: 1, resource: input.createView() }, { binding: 2, resource: uni([w, h, time, k, ...f]) }];
  if (FX_AUX[name] === '3d') entries.push({ binding: 3, resource: lutTex(aux.lut).createView({ dimension: '3d' }) });
  else if (FX_AUX[name] === '2d') entries.push({ binding: 3, resource: curveTex(aux.curves).createView() });
  else if (FX_AUX[name] === 'tex') entries.push({ binding: 3, resource: aux.tex.createView() });
  pass(pipe('fx:' + name, fxShader(name), 'fs', WORK), out, entries, 3);
  return out;
}
function runStack(input, uvr, w, h, passes, time, k, grade = null, pxs = 1) {
  let cur = fxPass('ingest', input, w, h, uvr, time, k);
  for (const ps of passes) cur = fxPass(ps.name, cur, w, h, ps.f, time, k, ps.aux);
  return grade ? runGrade(cur, w, h, grade, time, k, pxs) : cur;
}
/** Node grade (engine/grade.js) on an unpremultiplied working texture. */
function runGrade(input, w, h, grade, time, k, pxs) {
  const comp = compileGrade(grade); if (!comp) return input;
  const outs = new Map([['in', input]]);
  for (const s of comp.steps) {
    const n = s.node, first = outs.get(s.inputs[0]);
    if (n.enabled === false) { outs.set(s.id, first); continue; }
    if (s.kind === 'parallel' || s.kind === 'layer') {
      let cur = first;
      s.inputs.slice(1).forEach((id, i) => { const b = outs.get(id); if (b) cur = fxPass('nodeMix', cur, w, h, s.kind === 'parallel' ? [0, 1 / (i + 2)] : [blendCode(n.blend) || 100, 0], time, k, { tex: b }); });
      outs.set(s.id, cur); continue;
    }
    let cur = first;
    for (const o of nodeOps(n)) { const ps = packEffect(o.type, o.p, o.data, pxs); if (ps) for (const q of ps) cur = fxPass(q.name, cur, w, h, q.f, time, k, q.aux); }
    if (hasMatte(n) && cur !== first) cur = fxPass('matteMix', first, w, h, matteParams(n), time, k, { tex: cur });
    outs.set(s.id, cur);
  }
  return outs.get(comp.out) || input;
}

// ── compositing ───────────────────────────────────────────────────────
/** Place a layer on the frame. M from ndcMatrix, rect in the matrix's input units, uvr = texture rect. */
function composite(layer, { M, rect, uvr = [0, 0, 1, 1], premul, opacity = 1, code = 0 }) {
  const u = uni([...M, ...rect, ...uvr, opacity, code, premul ? 1 : 0, 0]);
  const base = [{ binding: 0, resource: R.samp }, { binding: 1, resource: layer.createView() }, { binding: 2, resource: u }];
  if (code === 0) { pass(pipe('comp:n', COMPOSITE, 'fsNormal', WORK, OVER), F.acc, base, 6, 'load'); return; }
  const next = tex(F.w, F.h);
  R.enc.copyTextureToTexture({ texture: F.acc }, { texture: next }, [F.w, F.h]);
  pass(pipe('comp:b', COMPOSITE, 'fsBlend', WORK), next, [...base, { binding: 3, resource: F.acc.createView() }], 6, 'load');
  F.acc = next;
}
const fullFrame = () => ({ M: ndcMatrix([1, 0, 0, 1, 0, 0], 1, F.w, F.h, 0, 0), rect: [0, 0, F.w, F.h] });

/** Canvas renderer draws into a transparent frame-sized layer, which is uploaded and blended. */
function cpuLayer(draw, code) {
  const L = scratch('gpuLayer', F.w, F.h); draw(L._ctx);
  composite(upload(L, F.w, F.h), { ...fullFrame(), premul: true, code });
}
/** Copy the frame built so far into a 2D canvas (for Canvas-only adjustment layers). */
function readback(ctx) { presentTo(ctx, false); }

function drawEntry(clip, t, env, isolated = false) {
  exprScope(env.project, clip);
  const route = clipRoute(clip); if (route === 'skip') return;
  const code = isolated ? 0 : blendCode(clip.blend);
  if (clip.type === 'adjustment') { if (route === 'gpu') gpuAdjust(clip, t, env); else cpuAdjust(clip, t, env); return; }
  if (route === 'gpu' && gpuClip(clip, t, env, code)) return;
  cpuLayer((ctx) => drawClip(ctx, clip, t, env, true), code);
}
/** True when drawn (or nothing to draw); false = send it down the Canvas path. */
function gpuClip(clip, t, env, code) {
  const pr = prepareClip(clip, t, env); if (!pr) return true;
  const { src, g, iw, ih, sx0, sy0, sw, sh, pix, k, local } = pr;
  if (g.px || g.blur > 0.3 || pr.masked) return false;
  const pxs = k * (iw / (g.w || iw)), time = clip.start + local;
  const passes = pix.length ? stackPasses(pix, local, pxs, k) : [];
  if (!passes) return false;
  const grade = compileGrade(clip.grade) ? clip.grade : null;
  const up = upload(src.img, iw, ih), crop = [sx0 / iw, sy0 / ih, (sx0 + sw) / iw, (sy0 + sh) / ih];
  const M = ndcMatrix(clipMatrix(clip, t, env, g), env.scale, F.w, F.h, (env.W * env.scale) / 2, (env.H * env.scale) / 2);
  const rect = [-g.cw / 2 + g.cx, -g.ch / 2 + g.cy, g.cw, g.ch];
  if (!passes.length && !grade) composite(up, { M, rect, uvr: crop, premul: true, opacity: g.opacity, code });
  else composite(runStack(up, crop, Math.max(1, Math.round(sw * k)), Math.max(1, Math.round(sh * k)), passes, time, k, grade, pxs), { M, rect, premul: false, opacity: g.opacity, code });
  return true;
}
/** Adjustment layer: effects on everything below, mixed back by opacity / blend, moved by its motion effects. */
function gpuAdjust(clip, t, env) {
  const local = t - clip.start, fx = clip.effects.filter((f) => f.enabled), op = clamp(val(clip.props.opacity, local) / 100, 0, 1);
  if (!fx.length || op <= 0) return;
  const passes = stackPasses(fx, local, env.scale, 1); if (!passes) { cpuAdjust(clip, t, env); return; }
  const m = motionMods(clip, local, env), w = F.w, h = F.h, cx = w / 2, cy = h / 2, r = deg2rad(m.drot), c = Math.cos(r) * m.s, s = Math.sin(r) * m.s;
  const tx = cx + m.dx * env.scale - (c * cx - s * cy), ty = cy + m.dy * env.scale - (s * cx + c * cy);
  const out = runStack(F.acc, [0, 0, 1, 1], w, h, passes, clip.start + local, 1);
  composite(out, { M: ndcMatrix([c, s, -s, c, tx, ty], 1, w, h, 0, 0), rect: [0, 0, w, h], premul: false, opacity: op, code: blendCode(clip.blend) });
}
function cpuAdjust(clip, t, env) {
  const L = scratch('gpuAdj', F.w, F.h); readback(L._ctx);
  drawClip(L._ctx, clip, t, env);
  const next = tex(F.w, F.h); clearTex(next); F.acc = next;
  composite(upload(L, F.w, F.h), { ...fullFrame(), premul: true });
}

const ease = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
/** A clip drawn alone into a transparent frame-sized texture (for transitions). */
function isolatedLayer(clip, t, env) {
  const keep = F.acc, layer = tex(F.w, F.h); clearTex(layer); F.acc = layer;
  try { drawEntry(clip, t, env, true); } finally { F.acc = keep; }
  return layer;
}
function drawTransitionEntry(e, t, env) {
  if (e.b.type === 'adjustment') { drawEntry(e.b, t, env); return; }
  const code = blendCode(e.b.blend);
  if (!GPU_TRANSITIONS.has(e.type)) { cpuLayer((ctx) => drawTransition(ctx, e, t, env), code); return; }
  const B = isolatedLayer(e.b, t, env), A = e.a ? isolatedLayer(e.a, t, env) : null;
  const out = tex(F.w, F.h);
  pass(pipe('trans', FULLSCREEN_VS + TRANSITION, 'fs', WORK), out, [{ binding: 0, resource: R.samp }, { binding: 1, resource: (A || B).createView() },
    { binding: 2, resource: uni([F.w, F.h, e.p, ease(e.p), TRANSITION_CODE[e.type] ?? 0, A ? 1 : 0, 0, 0]) }, { binding: 3, resource: B.createView() }], 3);
  composite(out, { ...fullFrame(), premul: true, code });
}

// ── frame ─────────────────────────────────────────────────────────────
function presentTo(ctx, done) {
  const { gcanvas, gctx } = R;
  if (gcanvas.width !== F.w || gcanvas.height !== F.h) { gcanvas.width = F.w; gcanvas.height = F.h; }
  const view = gctx.getCurrentTexture().createView();
  const pl = pipe('present:' + R.format, FULLSCREEN_VS + PRESENT, 'fs', R.format);
  const bg = R.device.createBindGroup({ layout: pl.getBindGroupLayout(0), entries: [{ binding: 0, resource: R.samp }, { binding: 1, resource: F.acc.createView() }] });
  const p = R.enc.beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } }] });
  p.setPipeline(pl); p.setBindGroup(0, bg); p.draw(3); p.end();
  R.device.queue.submit([R.enc.finish()]); R.enc = done ? null : R.device.createCommandEncoder();
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'copy'; ctx.globalAlpha = 1; ctx.filter = 'none';
  ctx.drawImage(gcanvas, 0, 0); ctx.restore();
}

/** Same contract as renderFrame. Returns false (nothing drawn) when the GPU can't take this frame. */
export function renderFrameGPU(target, project, t, opts = {}) {
  if (!res()) return false;
  const { width: W, height: H, background } = project.settings;
  const scale = opts.scale ?? target.width / W;
  const w = Math.max(1, target.width | 0), h = Math.max(1, target.height | 0);
  const env = { project, assets: project.assets, W, H, scale, playing: !!opts.playing, exact: !!opts.exact, beats: (project.markers || []).filter((m) => m.type === 'beat').map((m) => m.time), target, depth: 0 };
  R.frame++; R.uoff = 0; R.enc = R.device.createCommandEncoder();
  try {
    F = { w, h, acc: tex(w, h) };
    if (opts.transparent) clearTex(F.acc);
    else { const [r, g, b] = hexToRgb(background || '#000000').map((x) => x / 255); clearTex(F.acc, { r, g, b, a: 1 }); }
    const hide = matteTracks(project);
    const tracks = project.tracks.filter((tr) => tr.kind !== 'audio' && !tr.hidden && !hide.has(tr.id)).reverse();
    for (const tr of tracks) for (const e of trackEntries(project, tr, t)) {
      if (e.kind === 'single') drawEntry(e.clip, t, env); else drawTransitionEntry(e, t, env);
    }
    presentTo(target.getContext('2d'), true);
    return true;
  } catch (err) {
    markBroken(err); R.enc = null; return false;
  } finally { if (R) releaseAll(); F = null; }
}
