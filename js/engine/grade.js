// @ts-check
// Node-based color grading (Color workspace). clip.grade = { nodes, edges, out }:
//  corrector – wheels (lift / gamma / gain / offset), primaries, curves, sharpen / blur; limited to an area by a
//              window (circle / rectangle) and / or an HSL qualifier
//  parallel  – mixes its inputs equally (each input graded from the same picture)
//  layer     – stacks its inputs, the last on top, with a blend mode
//  lut / cst / grain – one-tool nodes
// 'in' is the clip picture after its effect stack. Disabled nodes pass their first input through.
// compileGrade turns the graph into steps in order; the Canvas path (applyGradeCanvas, here) and the WebGPU path
// (engine/gpu/compositor.js) run the same steps with the same effect math.
import { uid, clamp, scratch } from '../core/util.js';
import { gpuPass } from './gl.js';
import { applyPack } from './fxPack.js';
import { BLEND_MODES } from '../core/defs.js';

/** @typedef {import('../../types/fluxcut').ColorGrade} ColorGrade @typedef {import('../../types/fluxcut').ColorNode} ColorNode */

export const NODE_KINDS = {
  corrector: { label: 'Corrector', short: 'C', multi: false },
  parallel: { label: 'Parallel mixer', short: '∥', multi: true },
  layer: { label: 'Layer mixer', short: '≡', multi: true },
  lut: { label: 'LUT', short: 'LUT', multi: false },
  cst: { label: 'Color space', short: 'CST', multi: false },
  grain: { label: 'Grain / halation', short: 'G', multi: false },
};
export const WHEELS = [['lift', 'Shadows'], ['gamma', 'Midtones'], ['gain', 'Highlights'], ['offset', 'Offset']];
export const PRIMARIES = {
  exposure: { label: 'Exposure', min: -3, max: 3, step: 0.05, def: 0 }, contrast: { label: 'Contrast', min: -100, max: 100, step: 1, def: 0 },
  saturation: { label: 'Saturation', min: 0, max: 200, step: 1, def: 100 }, temperature: { label: 'Temperature', min: -100, max: 100, step: 1, def: 0 },
  tint: { label: 'Tint', min: -100, max: 100, step: 1, def: 0 }, highlights: { label: 'Highlights', min: -100, max: 100, step: 1, def: 0 },
  shadows: { label: 'Shadows', min: -100, max: 100, step: 1, def: 0 },
  sharpen: { label: 'Sharpen', min: 0, max: 100, step: 1, def: 0 }, blur: { label: 'Blur', min: 0, max: 40, step: 0.5, def: 0 },
};
export function defaultParams(kind) {
  if (kind === 'corrector') {
    const p = Object.fromEntries(Object.entries(PRIMARIES).map(([k, d]) => [k, d.def]));
    for (const [w] of WHEELS) Object.assign(p, { [w + 'Hue']: w === 'lift' || w === 'offset' ? 200 : 40, [w + 'Amt']: 0, [w + 'Lum']: 0 });
    return p;
  }
  if (kind === 'lut') return { preset: 'tealOrange', intensity: 100 };
  if (kind === 'cst') return { source: 'slog3', tonemap: 'filmic', exposure: 0, saturation: 100 };
  if (kind === 'grain') return { amount: 25, size: 1.5, halation: 0 };
  return {};
}

// ── graph editing (pure: return a new grade) ────────────────────────
const copy = (g) => /** @type {ColorGrade} */ (structuredClone(g));
const labelFor = (g) => String(g.nodes.length + 1).padStart(2, '0');
/** @returns {ColorNode} */
function node(g, kind, pos) { return { id: uid('cn'), kind: /** @type {any} */ (kind), label: labelFor(g), enabled: true, params: defaultParams(kind), mask: null, qualifier: null, blend: 'normal', pos }; }
/** @returns {ColorGrade} */
export function newGrade() { const g = { nodes: [], edges: [], out: '' }; const n = node(g, 'corrector', [90, 40]); g.nodes.push(n); g.edges.push(['in', n.id]); g.out = n.id; return g; }
const posOf = (g, id) => g.nodes.find((n) => n.id === id)?.pos || [0, 40];
/** A node of `kind` right after `afterId` (or at the end): it takes over afterId's outputs. */
export function addSerial(grade, afterId, kind = 'corrector') {
  const g = copy(grade); afterId = afterId || g.out || 'in';
  const [x, y] = posOf(g, afterId), n = node(g, kind, [x + 90, y]);
  g.nodes.push(n);
  for (const e of g.edges) if (e[0] === afterId) e[0] = n.id;
  g.edges.push([afterId, n.id]);
  if (g.out === afterId || !g.out) g.out = n.id;
  return { grade: g, id: n.id };
}
/** A sibling of `id` fed by the same input, both mixed by a new parallel (or layer) mixer that takes id's outputs. */
export function addParallel(grade, id, mixer = 'parallel') {
  let g = copy(grade); id = id || g.out;
  if (!id || id === 'in') return addSerial(g, 'in');
  const src = g.edges.find((e) => e[1] === id)?.[0] || 'in';
  const [x, y] = posOf(g, id), sib = node(g, 'corrector', [x, y + 56]);
  g.nodes.push(sib);
  const mix = node(g, mixer, [x + 90, y + 28]); g.nodes.push(mix);
  for (const e of g.edges) if (e[0] === id) e[0] = mix.id;
  g.edges.push([src, sib.id], [id, mix.id], [sib.id, mix.id]);
  if (g.out === id) g.out = mix.id;
  return { grade: g, id: sib.id };
}
export function removeNode(grade, id) {
  const g = copy(grade); const ins = g.edges.filter((e) => e[1] === id).map((e) => e[0]), outs = g.edges.filter((e) => e[0] === id).map((e) => e[1]);
  g.nodes = g.nodes.filter((n) => n.id !== id);
  g.edges = g.edges.filter((e) => e[0] !== id && e[1] !== id);
  const first = ins[0] || 'in';
  for (const o of outs) if (!g.edges.some((e) => e[0] === first && e[1] === o)) g.edges.push([first, o]);
  if (g.out === id) g.out = first === 'in' ? (g.nodes.at(-1)?.id || '') : first;
  return g;
}
/** Connect from → to. Single-input nodes swap their input; a link that would make a loop is refused (null). */
export function connect(grade, from, to) {
  if (from === to || to === 'in' || from === 'out') return null;
  const g = copy(grade);
  if (to === 'out') { g.out = from; return g; }
  if (reaches(g, to, from)) return null;
  const n = g.nodes.find((x) => x.id === to); if (!n) return null;
  if (!NODE_KINDS[n.kind]?.multi) g.edges = g.edges.filter((e) => e[1] !== to);
  if (!g.edges.some((e) => e[0] === from && e[1] === to)) g.edges.push([from, to]);
  return g;
}
export function disconnect(grade, from, to) { const g = copy(grade); g.edges = g.edges.filter((e) => !(e[0] === from && e[1] === to)); if (to === 'out' && g.out === from) g.out = ''; return g; }
function reaches(g, a, b) { // is b reachable from a?
  const seen = new Set(), st = [a];
  while (st.length) { const x = st.pop(); if (x === b) return true; if (seen.has(x)) continue; seen.add(x); for (const e of g.edges) if (e[0] === x) st.push(e[1]); }
  return false;
}

// ── compile ──────────────────────────────────────────────────────────
/**
 * Steps in evaluation order: { id, kind, inputs, node }. Only nodes that feed `out` are kept; loops and nodes
 * without a path from 'in' are dropped. Returns null when the grade does nothing (no enabled node reaches out).
 * @param {ColorGrade | null | undefined} grade
 */
export function compileGrade(grade) {
  if (!grade?.nodes?.length || !grade.out) return null;
  const byId = new Map(grade.nodes.map((n) => [n.id, n]));
  if (!byId.has(grade.out)) return null;
  const inputs = (id) => grade.edges.filter((e) => e[1] === id && (e[0] === 'in' || byId.has(e[0]))).map((e) => e[0]);
  const steps = [], state = new Map(); // 'visiting' | true (has a picture) | false (cut off from 'in', or a loop)
  const visit = (id) => {
    if (id === 'in') return true;
    if (state.has(id)) return state.get(id) === true;
    state.set(id, 'visiting');
    const ins = inputs(id).filter(visit);
    state.set(id, ins.length > 0);
    if (!ins.length) return false;
    steps.push({ id, kind: byId.get(id).kind, inputs: ins, node: byId.get(id) });
    return true;
  };
  if (!visit(grade.out)) return null;
  if (!steps.some((s) => s.node.enabled !== false)) return null;
  return { steps, out: grade.out };
}
export const hasGrade = (clip) => !!clip?.grade && !!compileGrade(clip.grade);

/** The effect-math operations of one node: [{ type, p, data }] (types are EFFECT_DEFS keys / gl.js passes). */
export function nodeOps(n) {
  const p = n.params || {}, ops = [];
  if (n.kind === 'corrector') {
    if (WHEELS.some(([w]) => p[w + 'Amt'] || p[w + 'Lum'])) {
      const q = {}; for (const [w] of WHEELS) { q[w + 'Hue'] = p[w + 'Hue'] ?? 0; q[w + 'Amt'] = p[w + 'Amt'] || 0; q[w + 'Lum'] = p[w + 'Lum'] || 0; }
      ops.push({ type: 'wheels', p: q, data: {} });
    }
    const prim = { exposure: p.exposure || 0, contrast: p.contrast || 0, saturation: p.saturation ?? 100, temperature: p.temperature || 0, tint: p.tint || 0, highlights: p.highlights || 0, shadows: p.shadows || 0 };
    if (prim.exposure || prim.contrast || prim.saturation !== 100 || prim.temperature || prim.tint || prim.highlights || prim.shadows)
      ops.push({ type: 'color', p: { ...prim, whites: 0, blacks: 0, vibrance: 0, brightness: 0 }, data: {} });
    if (p.curves) ops.push({ type: 'curves', p: { amount: 100 }, data: { curves: p.curves } });
    if (p.blur > 0) ops.push({ type: 'blur', p: { radius: p.blur }, data: {} });
    if (p.sharpen > 0) ops.push({ type: 'sharpen', p: { amount: p.sharpen }, data: {} });
  } else if (n.kind === 'lut') ops.push({ type: 'lut', p: { intensity: p.intensity ?? 100 }, data: p.cube ? { cube: p.cube, cubeName: p.cubeName } : { preset: p.preset || 'tealOrange' } });
  else if (n.kind === 'cst') ops.push({ type: 'cst', p: { exposure: p.exposure || 0, saturation: p.saturation ?? 100 }, data: { source: p.source || 'slog3', tonemap: p.tonemap || 'filmic' } });
  else if (n.kind === 'grain') {
    if (p.halation > 0) ops.push({ type: 'halationFx', p: { intensity: p.halation, threshold: 75, radius: 18 }, data: {} });
    if (p.amount > 0) ops.push({ type: 'grain', p: { amount: p.amount, size: p.size || 1.5 }, data: {} });
  }
  return ops;
}
/** Ops the WebGPU path can run (others send the clip down the Canvas path). */
export const GPU_GRADE_OPS = new Set(['wheels', 'color', 'curves', 'sharpen', 'blur', 'lut', 'cst', 'grain']);
export function gradeOnGpu(grade) {
  const c = compileGrade(grade); if (!c) return true;
  return c.steps.every((s) => s.node.enabled === false || nodeOps(s.node).every((o) => GPU_GRADE_OPS.has(o.type)));
}

// ── mattes: window × qualifier (same formulas as the WGSL matteMix pass) ──
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a || 1e-9), 0, 1); return t * t * (3 - 2 * t); };
/** Uniform floats for a node's matte: [qOn, hc, hw, smin, smax, lmin, lmax, soft, qInv, wOn, shape, cx, cy, w, h, rot, feather, wInv] */
export function matteParams(n) {
  const q = n.qualifier?.on ? n.qualifier : null, m = n.mask && n.mask.shape && n.mask.shape !== 'none' ? n.mask : null;
  return [q ? 1 : 0, ((((q?.hue ?? 0) % 360) + 360) % 360) / 360, (q?.hueWidth ?? 40) / 720, (q?.satMin ?? 15) / 100, (q?.satMax ?? 100) / 100, (q?.lumMin ?? 5) / 100, (q?.lumMax ?? 95) / 100, ((q?.softness ?? 20) / 100) * 0.25, q?.invert ? 1 : 0,
    m ? 1 : 0, m?.shape === 'rect' ? 0 : 1, (m?.x ?? 50) / 100, (m?.y ?? 50) / 100, (m?.w ?? 50) / 100, (m?.h ?? 50) / 100, ((m?.rotation ?? 0) * Math.PI) / 180, (m?.feather ?? 20) / 100, m?.invert ? 1 : 0];
}
export const hasMatte = (n) => !!(n.qualifier?.on || (n.mask?.shape && n.mask.shape !== 'none'));
const rgb2hsv = (r, g, b) => { const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; let h = 0; if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h /= 6; if (h < 0) h += 1; return [h, mx ? d / mx : 0, mx]; };
/** Matte 0..1 at normalized (u, v) of a W×H picture for input colour r, g, b (0..1). */
export function matteAt(M, r, g, b, u, v, W, H) {
  let m = 1;
  if (M[0]) {
    const [hh, s] = rgb2hsv(r, g, b), L = 0.2126 * r + 0.7152 * g + 0.0722 * b, soft = M[7];
    let dh = Math.abs(hh - M[1]); dh = Math.min(dh, 1 - dh);
    const band = (x, lo, hi) => smooth(lo - soft - 0.0001, lo, x) * (1 - smooth(hi, hi + soft + 0.0001, x));
    let q = (1 - smooth(M[2], M[2] + soft + 0.0001, dh)) * band(s, M[3], M[4]) * band(L, M[5], M[6]);
    if (M[8]) q = 1 - q; m *= q;
  }
  if (M[9]) {
    const dx = (u - M[11]) * W, dy = (v - M[12]) * H, c = Math.cos(-M[15]), s = Math.sin(-M[15]);
    const qx = (c * dx - s * dy) / Math.max(1e-6, (M[13] * W) / 2), qy = (s * dx + c * dy) / Math.max(1e-6, (M[14] * H) / 2);
    const d = M[10] ? Math.hypot(qx, qy) : Math.max(Math.abs(qx), Math.abs(qy));
    let w = 1 - smooth(Math.max(0, 1 - M[16]), 1 + 1e-4, d); if (M[17]) w = 1 - w; m *= w;
  }
  return m;
}

// ── Canvas path ──────────────────────────────────────────────────────
function runOp(c, o, time, pxs) {
  if (o.type === 'blur') {
    const t = scratch('gradeBlur', c.width, c.height); t._ctx.filter = `blur(${o.p.radius * pxs}px)`; t._ctx.drawImage(c, 0, 0);
    const x = c._ctx || c.getContext('2d'); x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'copy'; x.drawImage(t, 0, 0); x.restore(); return;
  }
  if (o.type === 'halationFx') { applyPack(c, { id: 'grade-halation', type: 'halationFx', data: {} }, o.p, time, pxs); return; }
  gpuPass(o.type, c, o.p, o.data, time);
}
const ctxOf = (c) => c._ctx || c.getContext('2d');
function keep(c, slot) { const k = scratch(slot, c.width, c.height); k._ctx.drawImage(c, 0, 0); return k; }
/** Grade canvas c in place (it holds the clip picture after its effect stack). */
export function applyGradeCanvas(c, grade, time = 0, pxs = 1) {
  const comp = compileGrade(grade); if (!comp) return;
  const W = c.width, H = c.height, outs = new Map([['in', keep(c, 'grade:in')]]);
  comp.steps.forEach((s, i) => {
    const slot = 'grade:' + i, first = outs.get(s.inputs[0]);
    const n = s.node;
    if (n.enabled === false) { outs.set(s.id, first); return; }
    if (s.kind === 'parallel' || s.kind === 'layer') {
      const o = scratch(slot, W, H), x = o._ctx;
      s.inputs.forEach((id, k) => {
        const src = outs.get(id); if (!src) return;
        if (s.kind === 'parallel') { x.globalAlpha = 1 / (k + 1); x.globalCompositeOperation = 'source-over'; }
        else { x.globalAlpha = 1; x.globalCompositeOperation = k ? BLEND_MODES[n.blend] || 'source-over' : 'source-over'; }
        x.drawImage(src, 0, 0);
      });
      x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; outs.set(s.id, o); return;
    }
    const o = scratch(slot, W, H); o._ctx.drawImage(first, 0, 0);
    for (const op of nodeOps(n)) runOp(o, op, time, pxs);
    if (hasMatte(n)) { // corrected only inside the matte
      const M = matteParams(n), A = ctxOf(first).getImageData(0, 0, W, H), B = o._ctx.getImageData(0, 0, W, H), a = A.data, b = B.data;
      for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i += 4) {
        const m = matteAt(M, a[i] / 255, a[i + 1] / 255, a[i + 2] / 255, (x + 0.5) / W, (y + 0.5) / H, W, H);
        for (let k = 0; k < 4; k++) b[i + k] = a[i + k] + (b[i + k] - a[i + k]) * m;
      }
      o._ctx.putImageData(B, 0, 0);
    }
    outs.set(s.id, o);
  });
  const res = outs.get(comp.out); if (!res) return;
  const x = ctxOf(c); x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'copy'; x.globalAlpha = 1; x.filter = 'none'; x.drawImage(res, 0, 0); x.restore();
}

// ── saved grades (stills) ────────────────────────────────────────────
const KEY = 'fc-grades';
export function savedGrades() { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } }
export function saveGrade(name, grade, thumb = '') {
  const list = savedGrades().filter((g) => g.name !== name); list.unshift({ name, grade, thumb, at: Date.now() });
  try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, 40))); } catch { list.pop(); localStorage.setItem(KEY, JSON.stringify(list.slice(0, 20))); }
  return list;
}
export function deleteSavedGrade(name) { localStorage.setItem(KEY, JSON.stringify(savedGrades().filter((g) => g.name !== name))); }
