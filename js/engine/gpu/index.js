// WebGPU renderer entry: starts the device, registers the GPU route in renderer.js, keeps the
// View → Renderer preference, and has the self-tests used during development (GPU vs Canvas parity, speed).
import { setGpuRoute, renderFrame } from '../renderer.js';
import { initDevice, gpuState } from './device.js';
import { renderFrameGPU } from './compositor.js';
import { useGpu, GPU_FX, GPU_TRANSITIONS } from './plan.js';
import { newProject, newClip, newEffect } from '../../core/model.js';
import { EFFECT_DEFS } from '../../core/defs.js';

const KEY = 'fc-renderer';
export const RENDERERS = { auto: 'Automatic', webgpu: 'WebGPU (fast)', compatible: 'Compatible (Canvas)' };
export const getRendererPref = () => { try { return localStorage.getItem(KEY) || 'auto'; } catch { return 'auto'; } };
let pref = getRendererPref();
export function setRendererPref(v) {
  pref = RENDERERS[v] ? v : 'auto';
  try { localStorage.setItem(KEY, pref); } catch {}
  if (pref !== 'compatible' && gpuState().status === 'broken') { gpuState().status = 'idle'; initDevice(); }
}
/** 'webgpu' when frames are currently drawn on the GPU, else 'canvas'. */
export const activeRenderer = () => (useGpu(pref, gpuState().status === 'ready') ? 'webgpu' : 'canvas');
export const gpuStatus = () => ({ ...gpuState(), device: undefined, adapter: undefined, pref, active: activeRenderer() });

export async function initGPU() {
  setGpuRoute((target, project, t, opts) => useGpu(pref, gpuState().status === 'ready') && renderFrameGPU(target, project, t, opts));
  if (pref !== 'compatible') await initDevice();
  return gpuStatus();
}

// ── development self-tests (run from the console: (await import('./js/engine/gpu/index.js')).gpuParity(assetId)) ──
const mk = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
function diff(a, b) {
  const A = a.getContext('2d').getImageData(0, 0, a.width, a.height).data, B = b.getContext('2d').getImageData(0, 0, b.width, b.height).data;
  let s = 0, mx = 0; for (let i = 0; i < A.length; i++) { const d = Math.abs(A[i] - B[i]); s += d; if (d > mx) mx = d; }
  return { mean: s / A.length, max: mx };
}
function testProject(asset, w, h) {
  const p = newProject('GPU test'); p.settings = { ...p.settings, width: w, height: h };
  if (asset) p.assets[asset.id] = asset;
  return p;
}
function renderBoth(p, t, w, h) {
  const a = mk(w, h), b = mk(w, h);
  renderFrame(a, p, t, { noGpu: true, exact: true });
  const ok = renderFrameGPU(b, p, t, { exact: true });
  return ok ? diff(a, b) : { mean: NaN, max: NaN };
}
/**
 * Mean / max difference (0–255) between the Canvas and WebGPU renderers for every ported effect and transition,
 * plus transforms and blend modes, on the given image or video asset.
 */
export async function gpuParity(asset, { w = 640, h = 360 } = {}) {
  await initDevice();
  const out = [];
  const base = () => { const p = testProject(asset, w, h); const v = p.tracks.find((t) => t.name === 'V1'); const c = newClip(asset.kind === 'image' ? 'image' : 'video', { trackId: v.id, assetId: asset.id, duration: 4 }); p.clips[c.id] = c; return { p, c, v }; };
  const run = (name, setup, t = 1) => { const { p, c, v } = base(); setup(c, p, v); out.push({ name, ...renderBoth(p, t, w, h) }); };
  run('plain', () => {});
  run('transform', (c) => { c.props.x.v = 60; c.props.y.v = -30; c.props.rotation.v = 12; c.props.scaleX.v = 70; c.props.opacity.v = 80; c.crop = { l: 5, t: 0, r: 10, b: 5 }; });
  for (const b of ['multiply', 'screen', 'overlay', 'softLight', 'difference', 'color', 'luminosity', 'add']) run('blend ' + b, (c, p) => {
    const t2 = p.tracks.find((t) => t.name === 'V2'); const s = newClip('solid', { trackId: t2.id, duration: 4, color: '#3a7bd5' }); s.blend = b; s.props.scaleX.v = 60; s.props.opacity.v = 85; p.clips[s.id] = s;
  });
  for (const type of GPU_FX) {
    if (!EFFECT_DEFS[type]) continue;
    run('fx ' + type, (c) => { const f = newEffect(type); if (type === 'color') { f.params.contrast.v = 25; f.params.saturation.v = 130; f.params.temperature.v = 20; } c.effects.push(f); });
  }
  for (const type of GPU_TRANSITIONS) {
    run('transition ' + type, (c, p, v) => {
      c.duration = 2; const d = newClip('solid', { trackId: v.id, start: 2, duration: 2, color: '#d53a7b' }); d.transitionIn = { type, duration: 1 }; p.clips[d.id] = d;
    }, 2.1);
  }
  return out;
}
/** Average ms per frame for both renderers on a 3-layer 1080p project (image / video asset + effects). */
export async function gpuSpeed(asset, { frames = 60, w = 1920, h = 1080 } = {}) {
  await initDevice();
  const p = testProject(asset, w, h);
  const tracks = p.tracks.filter((t) => t.kind !== 'audio');
  tracks.forEach((tr, i) => {
    const c = newClip(asset.kind === 'image' ? 'image' : 'video', { trackId: tr.id, assetId: asset.id, duration: 10 });
    c.props.scaleX.v = 100 - i * 25; c.props.rotation.v = i * 5;
    for (const type of ['color', 'vignette', 'sharpen']) c.effects.push(newEffect(type));
    p.clips[c.id] = c;
  });
  const cv = mk(w, h), time = (fn) => { const t0 = performance.now(); for (let i = 0; i < frames; i++) fn(i); return (performance.now() - t0) / frames; };
  const cpu = time((i) => renderFrame(cv, p, 1 + i / 30, { noGpu: true, exact: true }));
  const gpu = time((i) => renderFrameGPU(cv, p, 1 + i / 30, { exact: true }));
  cv.getContext('2d').getImageData(0, 0, 1, 1); // wait for the last GPU frame
  return { cpuMs: +cpu.toFixed(2), gpuMs: +gpu.toFixed(2), gpuFps: Math.round(1000 / gpu) };
}
