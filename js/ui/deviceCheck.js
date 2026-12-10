// Device check: when FluxCut opens on a PC, laptop, tablet or phone it looks at the hardware (CPU cores, memory,
// graphics card, screen, video encoders) and times a real preview frame, then picks settings that keep the editor
// smooth there — full quality on a strong machine, lighter preview on an ordinary one. Exports are never reduced.
// While playing it keeps watching: if frames fall behind, it lowers the preview resolution one step.
import { h } from '../core/util.js';
import { store } from '../core/store.js';
import * as M from '../core/model.js';
import { renderFrame, setRenderQuality } from '../engine/renderer.js';
import { themeClips } from './themePicker.js';
import { modal, toast } from './common.js';

const KEY = 'fluxcut.device.v1', MANUAL = 'fluxcut.device.manualPreview';
const RECHECK_DAYS = 14;
let profile = null, monitor = { ema: 0, slow: 0, warned: false };
let setPreviewScale = null; // provided by the viewer

export const deviceProfile = () => profile;
export const previewIsManual = () => localStorage.getItem(MANUAL) === '1';
export function markPreviewManual() { localStorage.setItem(MANUAL, '1'); }

/** Per tier: preview resolution, theme quality while playing, and what to recommend for export. */
export const TIERS = {
  high: { label: 'High-performance', emoji: '🚀', preview: 1, themeScale: 1, themeSteps: 30, maxExport: 4320, note: 'Full-resolution preview and full-quality themes while playing.' },
  standard: { label: 'Standard', emoji: '💻', preview: 0.5, themeScale: 0.45, themeSteps: 15, maxExport: 2160, note: 'Half-resolution preview while editing — exports are always full quality.' },
  low: { label: 'Light mode', emoji: '🪶', preview: 0.25, themeScale: 0.3, themeSteps: 10, maxExport: 1080, note: 'Quarter-resolution preview and lighter themes so playback stays smooth — exports are always full quality.' },
};

function quickInfo() {
  const ua = navigator.userAgent || '';
  const iPadOS = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  const ios = /iPhone|iPad|iPod/.test(ua) || iPadOS;
  const mobile = navigator.userAgentData?.mobile ?? (/Android|iPhone|iPod|Mobile/i.test(ua) || iPadOS);
  const tablet = iPadOS || /iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua));
  let gpu = { name: 'Not available', accelerated: false, webgl: false };
  try {
    const c = document.createElement('canvas'), g = c.getContext('webgl') || c.getContext('experimental-webgl');
    if (g) {
      const ext = g.getExtension('WEBGL_debug_renderer_info');
      const name = String(ext ? g.getParameter(ext.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER) || 'WebGL');
      const clean = name.replace(/^ANGLE \((.*)\)$/, '$1').replace(/\s*\(0x[0-9a-f]+\)/i, '').replace(/,?\s*(Direct3D|D3D|vs_|ps_|OpenGL).*$/i, '').replace(/^[^,]+,\s*/, '').trim();
      gpu = { name: clean || name, accelerated: !/SwiftShader|Basic Render|llvmpipe|Software|softpipe/i.test(name), webgl: true };
      g.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {}
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return {
    cores: navigator.hardwareConcurrency || 2, memoryGB: navigator.deviceMemory || null, mobile, tablet, ios, browser,
    screen: `${Math.round(screen.width * devicePixelRatio)}×${Math.round(screen.height * devicePixelRatio)}`,
    gpu, webcodecs: typeof VideoEncoder !== 'undefined',
    maxCanvasPx: ios || mobile ? 16777216 : 268435456, // iPhone/iPad Safari refuse bigger canvases; 8K needs 33 MP
  };
}
const signature = (q) => [q.cores, q.memoryGB, q.gpu.name, q.gpu.accelerated, q.mobile, navigator.userAgent.replace(/[\d.]+/g, '')].join('|');

/** Time a real preview frame: Christmas theme + photo-like layer with a colour grade + overlay + title. */
async function benchFrame() {
  const p = M.newProject ? M.newProject() : structuredClone(store.project);
  p.clips = {}; p.tracks = []; p.assets = {}; p.markers = []; Object.assign(p.settings, { width: 1920, height: 1080 });
  const add = (kind, clip) => { const t = M.newTrack(kind); p.tracks.unshift(t); clip.trackId = t.id; p.clips[clip.id] = clip; };
  add('video', themeClips('christmas', 'bg', 1920, 1080, [], 0, 10)[0].clip);
  const sol = M.newClip('solid', { start: 0, duration: 10 }); sol.solid = { color: '#4a7bd0' }; sol.props.opacity && (sol.props.opacity.v = 60); const col = M.newEffect('color'); col.params.saturation.v = 120; sol.effects.push(col); add('video', sol);
  add('video', themeClips('christmas', 'overlay', 1920, 1080, [], 0, 10)[0].clip);
  const tx = M.newClip('text', { start: 0, duration: 10 }); if (tx.text) tx.text.content = 'Merry Christmas'; add('text', tx);
  const cv = document.createElement('canvas'); cv.width = 960; cv.height = 540; const g = cv.getContext('2d', { willReadFrequently: true });
  for (let i = 0; i < 3; i++) renderFrame(cv, p, 1 + i / 30, { playing: true }); g.getImageData(0, 0, 1, 1);
  const times = [];
  for (let i = 0; i < 15; i++) { const s = performance.now(); renderFrame(cv, p, 2 + i / 30, { playing: true }); g.getImageData(0, 0, 1, 1); times.push(performance.now() - s); if (i % 3 === 2) await new Promise((r) => setTimeout(r, 0)); }
  // median of pairs (themes redraw every other frame), so one hiccup doesn't change the result
  const pairs = []; for (let i = 0; i + 1 < times.length; i += 2) pairs.push((times[i] + times[i + 1]) / 2);
  pairs.sort((a, b) => a - b); return pairs[pairs.length >> 1];
}

/** Software H.264 1080p encode speed (ms/frame) and which sizes the encoders can do. */
async function benchEncode() {
  const out = { encodeMs: null, h264_4k: false, h264_4k_gpu: false, big8k: false };
  if (typeof VideoEncoder === 'undefined') return out;
  const sup = async (codec, w, h, hw) => { const cfg = { codec, width: w, height: h, bitrate: 2e7, framerate: 30 }; if (hw) cfg.hardwareAcceleration = hw; if (codec.startsWith('avc1')) cfg.avc = { format: 'avc' }; try { return (await VideoEncoder.isConfigSupported(cfg)).supported; } catch { return false; } };
  out.h264_4k = await sup('avc1.640033', 3840, 2160);
  out.h264_4k_gpu = await sup('avc1.640033', 3840, 2160, 'prefer-hardware');
  out.big8k = (await sup('av01.0.16M.08', 7680, 4320, 'prefer-software')) || (await sup('vp09.00.51.08', 7680, 4320, 'prefer-software'));
  try {
    const cfg = { codec: 'avc1.640028', width: 1920, height: 1080, bitrate: 8e6, framerate: 30, hardwareAcceleration: 'prefer-software', avc: { format: 'avc' } };
    if (!(await VideoEncoder.isConfigSupported(cfg)).supported) return out;
    const c = new OffscreenCanvas(1920, 1080), x = c.getContext('2d'); let err = null;
    const enc = new VideoEncoder({ output: () => {}, error: (e) => (err = e) }); enc.configure(cfg);
    const n = 8, warm = 2; let s = performance.now();
    for (let i = 0; i < n; i++) { if (i === warm) { await enc.flush(); s = performance.now(); } const gr = x.createLinearGradient(0, 0, 1920, 1080); gr.addColorStop(0, `hsl(${i * 40},70%,50%)`); gr.addColorStop(1, '#123'); x.fillStyle = gr; x.fillRect(0, 0, 1920, 1080); x.fillStyle = '#fff'; x.font = '120px sans-serif'; x.fillText('FluxCut ' + i, 200 + i * 30, 540); const f = new VideoFrame(c, { timestamp: i * 33333 }); enc.encode(f, { keyFrame: i === 0 }); f.close(); }
    await enc.flush(); enc.close(); if (!err) out.encodeMs = (performance.now() - s) / (n - warm);
  } catch {}
  return out;
}

function pickTier(q, frameMs) {
  if ((q.memoryGB && q.memoryGB <= 2) || frameMs > 30 || (q.mobile && !q.tablet && q.cores <= 4)) return 'low';
  if (frameMs < 10 && q.gpu.accelerated && q.cores >= 6 && (!q.memoryGB || q.memoryGB >= 8) && !q.mobile) return 'high';
  return 'standard';
}

/** Run the full check (≈1 s, after the app has loaded). */
export async function runDeviceCheck() {
  const q = quickInfo();
  const frameMs = await benchFrame();
  const enc = await benchEncode();
  const tier = pickTier(q, frameMs);
  profile = { ...q, ...enc, frameMs: Math.round(frameMs * 10) / 10, tier, checked: Date.now(), sig: signature(q) };
  try { localStorage.setItem(KEY, JSON.stringify(profile)); } catch {}
  return profile;
}

/** Use the tier's settings (preview resolution only when the user hasn't chosen one). */
export function applyProfile(p = profile, { force = false } = {}) {
  if (!p) return;
  const T = TIERS[p.tier] || TIERS.standard;
  setRenderQuality({ themeScale: T.themeScale, themeSteps: T.themeSteps });
  if (force) localStorage.removeItem(MANUAL);
  if (force || !previewIsManual()) {
    // a full-resolution preview only helps when the viewer is big enough to show it
    const preview = T.preview === 1 && Math.max(innerWidth, innerHeight) * devicePixelRatio < 1600 ? 0.5 : T.preview;
    if (setPreviewScale) setPreviewScale(preview); else store.ui.previewScale = preview;
  }
  monitor = { ema: 0, slow: 0, warned: false };
}

/** Called by the viewer: lets the check change the preview resolution (and update its menu). */
export function bindPreviewScale(fn) { setPreviewScale = fn; }

/** Startup: apply the saved result at once, re-check in the background when the device changed or it's old. */
export function initDeviceCheck() {
  let saved = null; try { saved = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch {}
  const q = quickInfo();
  if (saved && saved.sig === signature(q)) { profile = { ...saved, ...q, tier: saved.tier }; applyProfile(); }
  const stale = !saved || saved.sig !== signature(q) || Date.now() - saved.checked > RECHECK_DAYS * 864e5;
  if (!stale) return;
  const go = async () => {
    if (store.ui.playing || store.ui.exporting) { setTimeout(go, 4000); return; }
    const before = saved?.tier; const p = await runDeviceCheck(); applyProfile();
    if (before !== p.tier) toast(h('span', `${TIERS[p.tier].emoji} Device check: ${TIERS[p.tier].label}${p.gpu.accelerated ? '' : ' (no graphics acceleration)'} — ${TIERS[p.tier].note} `, h('a', { href: '#', onclick: (e) => { e.preventDefault(); deviceDialog(); } }, 'Details')), 'ok', 9000);
  };
  (window.requestIdleCallback || ((f) => setTimeout(f, 1500)))(() => setTimeout(go, 1200), { timeout: 4000 });
}

/** Viewer reports each playback frame's render time; if playback can't keep up, lower the preview one step. */
export function reportFrame(ms) {
  if (!store.ui.playing || previewIsManual()) return;
  monitor.ema = monitor.ema ? monitor.ema * 0.9 + ms * 0.1 : ms;
  const budget = 1000 / Math.min(30, store.project.settings.fps || 30);
  if (monitor.ema > budget * 1.25) monitor.slow++; else monitor.slow = Math.max(0, monitor.slow - 2);
  if (monitor.slow < 45) return;
  monitor.slow = 0; monitor.ema = 0;
  const steps = [1, 0.5, 0.25], i = steps.indexOf(store.ui.previewScale);
  if (i >= 0 && i < steps.length - 1) {
    setPreviewScale?.(steps[i + 1]);
    if (!monitor.warned) { monitor.warned = true; toast(`Preview lowered to ${steps[i + 1] === 0.5 ? '1/2' : '1/4'} resolution to keep playback smooth on this device (exports stay full quality)`, '', 6000); }
  } else if (i === steps.length - 1) {
    setRenderQuality({ themeScale: 0.25, themeSteps: 10 }); // already at 1/4: lighten themes too
  }
}

/** Rough export time on this device (seconds), for the export dialog. */
export function estimateExport(width, height, fps, seconds, codec = 'h264') {
  if (!profile?.frameMs) return null;
  const px = width * height, frames = Math.max(1, Math.round(fps * seconds));
  const render = profile.frameMs * (px / (960 * 540)) * 1.6; // export draws everything at full quality
  const encBase = (profile.encodeMs || 25) * (px / (1920 * 1080)) * (codec === 'av1' || codec === 'vp9' ? 1.3 : 1);
  const encode = profile.h264_4k_gpu && profile.gpu.accelerated && codec === 'h264' && px <= 4096 * 2304 ? encBase * 0.25 : encBase;
  return frames * (render + encode) / 1000;
}

export async function deviceDialog() {
  const body = h('div.device-check', h('div.muted', 'Checking this device…'));
  const show = (p) => {
    const T = TIERS[p.tier];
    const yes = (b) => (b ? '✓' : '✗');
    const row = (k, v) => h('tr', h('td.muted', k), h('td', v));
    const tips = [];
    if (!p.gpu.accelerated) tips.push(p.browser === 'Chrome' || p.browser === 'Edge' ? 'Graphics acceleration is off or unavailable. In Settings → System, turn on “Use graphics acceleration when available” and relaunch; if it is already on, fully restart the browser (after a graphics-driver crash it stays off until then).' : 'No graphics acceleration — effects and exports run on the CPU (same result, slower).');
    if (p.mobile) tips.push('On a phone, exports up to 1080p–4K are the sweet spot; very large exports can run out of memory.');
    if (p.memoryGB && p.memoryGB <= 4) tips.push('Low memory: close other tabs while exporting, and use “Save straight to disk” for long videos.');
    if (p.tier === 'high') tips.push('This device can handle 4K editing and 8K exports.');
    body.replaceChildren(...[
      h('div', { style: { fontSize: '18px', margin: '0 0 6px' } }, `${T.emoji} ${T.label}`),
      h('div.small.muted', { style: { marginBottom: '10px' } }, T.note),
      h('table.small', { style: { width: '100%', borderSpacing: '0 4px' } },
        row('Device', `${p.mobile ? (p.tablet ? 'Tablet' : 'Phone') : 'Computer'} · ${p.browser}`),
        row('CPU', `${p.cores} cores`),
        row('Memory', p.memoryGB ? `${p.memoryGB >= 8 ? '8 GB or more' : p.memoryGB + ' GB'}` : 'not reported by this browser'),
        row('Graphics', `${p.gpu.name} · ${p.gpu.accelerated ? 'accelerated ✓' : 'not accelerated ✗'}`),
        row('Screen', p.screen),
        row('Preview speed', `${p.frameMs} ms per frame (${Math.min(120, Math.round(1000 / p.frameMs))} fps possible at 1/2 resolution)`),
        row('Video encoders', p.webcodecs ? `H.264 4K ${yes(p.h264_4k)}${p.h264_4k_gpu ? ' (graphics card)' : ''} · 8K (AV1/VP9) ${yes(p.big8k)}${p.encodeMs ? ` · 1080p CPU encode ${Math.round(p.encodeMs)} ms/frame` : ''}` : 'none — real-time recording only'),
        row('Recommended export', `up to ${T.maxExport >= 4320 ? '8K' : T.maxExport >= 2160 ? '4K' : '1080p'}${p.maxCanvasPx < 33e6 ? ' (8K is too big for this device)' : ''}`),
        row('Using now', `preview ${store.ui.previewScale === 1 ? 'Full' : store.ui.previewScale === 0.5 ? '1/2' : '1/4'} · themes ${T.themeScale >= 1 ? 'full quality' : 'light'} while playing${previewIsManual() ? ' · preview chosen by you' : ''}`)),
      tips.length ? h('ul.small', { style: { margin: '10px 0 0', paddingLeft: '18px' } }, tips.map((t) => h('li', t))) : null,
      h('div.small.faint', { style: { marginTop: '8px' } }, `Checked ${new Date(p.checked).toLocaleString()}`)].filter(Boolean));
  };
  if (profile) show(profile);
  const done = modal('Device check', body, [
    { label: 'Check again', onClick: () => { body.replaceChildren(h('div.muted', 'Checking this device…')); runDeviceCheck().then((p) => { applyProfile(p); show(p); }); return false; } },
    { label: 'Use recommended settings', onClick: () => { applyProfile(profile, { force: true }); toast('Recommended settings applied', 'ok'); if (profile) show(profile); return false; } },
    { label: 'Close', primary: true },
  ], { width: '560px' });
  if (!profile) runDeviceCheck().then((p) => { applyProfile(p); show(p); });
  return done;
}
