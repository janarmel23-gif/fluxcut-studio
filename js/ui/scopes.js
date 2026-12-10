// Video scopes: luma waveform, RGB parade, vectorscope, histogram of the program monitor picture.
// Drawn in the Color workspace panel and, when switched on, over the program monitor itself.
import { h, canvas } from '../core/util.js';
import { selectEl } from './common.js';

export const SCOPE_MODES = { wave: 'Luma waveform', parade: 'RGB parade', vector: 'Vectorscope', hist: 'Histogram' };
const src = canvas(160, 90); const sx = src.getContext('2d', { willReadFrequently: true });

/** Sample the program monitor (160×90) and draw scope `m` into a 640×300 context. bg = background alpha. */
export function drawScope(x, m, bg = 1) {
  const out = document.querySelector('#viewer canvas.out'); if (!out || !out.width) return false;
  sx.drawImage(out, 0, 0, 160, 90); const d = sx.getImageData(0, 0, 160, 90).data;
  x.clearRect(0, 0, 640, 300);
  x.fillStyle = `rgba(7,7,10,${bg})`; x.fillRect(0, 0, 640, 300);
  x.strokeStyle = 'rgba(80,80,100,0.45)'; for (let i = 0; i <= 4; i++) { x.beginPath(); x.moveTo(0, i * 75); x.lineTo(640, i * 75); x.stroke(); }
  x.globalCompositeOperation = 'lighter';
  if (m === 'wave' || m === 'parade') {
    for (let i = 0; i < 160 * 90; i++) {
      const px = i % 160; const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2];
      if (m === 'wave') { const l = 0.2126 * r + 0.7152 * g + 0.0722 * b; x.fillStyle = 'rgba(120,255,160,0.18)'; x.fillRect(px * 4, 300 - (l / 255) * 300, 4, 2); }
      else { const w = 640 / 3; x.fillStyle = 'rgba(255,60,60,0.2)'; x.fillRect((px / 160) * w, 300 - (r / 255) * 300, 1.4, 2); x.fillStyle = 'rgba(60,255,90,0.2)'; x.fillRect(w + (px / 160) * w, 300 - (g / 255) * 300, 1.4, 2); x.fillStyle = 'rgba(70,120,255,0.25)'; x.fillRect(2 * w + (px / 160) * w, 300 - (b / 255) * 300, 1.4, 2); }
    }
  } else if (m === 'vector') {
    x.globalCompositeOperation = 'source-over'; x.strokeStyle = 'rgba(90,90,110,0.7)'; x.beginPath(); x.arc(320, 150, 140, 0, 7); x.stroke(); x.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 160 * 90; i += 2) { const r = d[i * 4] / 255, g = d[i * 4 + 1] / 255, b = d[i * 4 + 2] / 255; const u = -0.169 * r - 0.331 * g + 0.5 * b, v = 0.5 * r - 0.419 * g - 0.081 * b; x.fillStyle = `rgba(${d[i * 4]},${d[i * 4 + 1]},${d[i * 4 + 2]},0.35)`; x.fillRect(320 + u * 260, 150 - v * 260, 2, 2); }
  } else {
    const hs = [new Uint32Array(64), new Uint32Array(64), new Uint32Array(64)];
    for (let i = 0; i < 160 * 90; i++) for (let c = 0; c < 3; c++) hs[c][d[i * 4 + c] >> 2]++;
    let mx = 1; for (const a of hs) for (const v of a) if (v > mx) mx = v;
    ['rgba(255,70,70,0.6)', 'rgba(70,255,100,0.6)', 'rgba(80,130,255,0.6)'].forEach((col, c) => { x.fillStyle = col; for (let j = 0; j < 64; j++) { const hh = (hs[c][j] / mx) * 290; x.fillRect(j * 10, 300 - hh, 10, hh); } });
  }
  x.globalCompositeOperation = 'source-over';
  return true;
}

// ── scopes over the program monitor ─────────────────────────────────
let ov = null, timer = 0;
export const viewerScopesOn = () => !!ov;
export function toggleViewerScopes(on = !ov) {
  if (!on) { clearInterval(timer); ov?.remove(); ov = null; localStorage.setItem('fc-vscopes', ''); return false; }
  const stage = document.querySelector('#viewer .viewer-stage'); if (!stage) return false;
  const saved = localStorage.getItem('fc-vscopes') || 'wave';
  const mode = selectEl(SCOPE_MODES, SCOPE_MODES[saved] ? saved : 'wave', (v) => localStorage.setItem('fc-vscopes', v));
  const cv = h('canvas', { width: 640, height: 300 }), x = cv.getContext('2d');
  ov = h('div.viewer-scopes', h('div.vs-bar', mode, h('button.ibtn', { title: 'Hide scopes on the viewer', onclick: () => toggleViewerScopes(false) }, '✕')), cv);
  ov.addEventListener('pointerdown', (e) => e.stopPropagation());
  stage.appendChild(ov);
  localStorage.setItem('fc-vscopes', mode.value);
  timer = setInterval(() => drawScope(x, mode.value, 0.55), 150);
  return true;
}
