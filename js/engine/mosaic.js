// 🧩 Mosaic: colorful geometric tiles (suns, waves, leaves, diamonds, drops, fish scales…) used as a
// fill for titles and for tile banners/backgrounds. Deterministic per seed, so a title looks the same on
// every frame and in the export.
import { canvas } from '../core/util.js';

export const MOSAIC_PALETTES = {
  fiesta: ['#e11d48', '#f97316', '#facc15', '#22c55e', '#0ea5e9', '#2563eb', '#7c3aed', '#db2777', '#14b8a6', '#84cc16'],
  tropical: ['#06b6d4', '#0891b2', '#10b981', '#84cc16', '#facc15', '#fb923c', '#f43f5e', '#1d4ed8'],
  sunset: ['#7c2d12', '#c2410c', '#f97316', '#fbbf24', '#fde047', '#e11d48', '#9d174d', '#581c87'],
  ocean: ['#0c4a6e', '#0369a1', '#0ea5e9', '#38bdf8', '#14b8a6', '#2dd4bf', '#1e3a8a', '#f8fafc'],
};
export const MOSAIC_PALETTE_NAMES = { fiesta: 'Fiesta (all colors)', tropical: 'Tropical', sunset: 'Sunset', ocean: 'Ocean' };

function rng(seed) { let s = (seed >>> 0) || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

/** One tile with a motif, drawn into ctx at (X, Y) with size c. */
function tile(x, X, Y, c, r, pal) {
  const pick = () => pal[Math.floor(r() * pal.length)];
  const a = pick(); let b = pick(); if (b === a) b = pal[(pal.indexOf(a) + 3) % pal.length]; const d = pick();
  x.save(); x.beginPath(); x.rect(X, Y, c, c); x.clip();
  x.fillStyle = a; x.fillRect(X, Y, c, c);
  x.fillStyle = b; x.strokeStyle = b;
  const cx = X + c / 2, cy = Y + c / 2, rot = Math.floor(r() * 4) * Math.PI / 2;
  x.translate(cx, cy); x.rotate(rot); x.translate(-cx, -cy);
  switch (Math.floor(r() * 12)) {
    case 0: x.beginPath(); x.arc(cx, cy, c * 0.32, 0, 7); x.fill(); break; // dot / sun disc
    case 1: x.beginPath(); x.arc(cx, Y + c, c * 0.5, Math.PI, 0); x.fill(); break; // half sun rising
    case 2: x.beginPath(); x.moveTo(X, Y + c); x.lineTo(X + c, Y); x.lineTo(X + c, Y + c); x.fill(); break; // half triangle
    case 3: x.beginPath(); x.moveTo(cx, Y + c * 0.08); x.lineTo(X + c * 0.92, cy); x.lineTo(cx, Y + c * 0.92); x.lineTo(X + c * 0.08, cy); x.fill(); break; // diamond
    case 4: x.lineWidth = c * 0.11; for (let i = 0; i < 3; i++) { x.beginPath(); for (let k = 0; k <= 16; k++) { const px = X + (k / 16) * c; const py = Y + c * (0.25 + i * 0.25) + Math.sin((k / 16) * Math.PI * 2) * c * 0.07; k ? x.lineTo(px, py) : x.moveTo(px, py); } x.stroke(); } break; // waves
    case 5: x.beginPath(); x.ellipse(cx, cy, c * 0.42, c * 0.2, Math.PI / 4, 0, 7); x.fill(); x.strokeStyle = a; x.lineWidth = c * 0.04; x.beginPath(); x.moveTo(X + c * 0.22, Y + c * 0.22); x.lineTo(X + c * 0.78, Y + c * 0.78); x.stroke(); break; // leaf
    case 6: { x.beginPath(); x.arc(cx, cy, c * 0.18, 0, 7); x.fill(); x.lineWidth = c * 0.06; for (let i = 0; i < 8; i++) { const t = (i * Math.PI) / 4; x.beginPath(); x.moveTo(cx + Math.cos(t) * c * 0.26, cy + Math.sin(t) * c * 0.26); x.lineTo(cx + Math.cos(t) * c * 0.42, cy + Math.sin(t) * c * 0.42); x.stroke(); } break; } // sun rays
    case 7: for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { x.beginPath(); x.arc(X + c * (0.2 + i * 0.3), Y + c * (0.2 + j * 0.3), c * 0.08, 0, 7); x.fill(); } break; // dots
    case 8: x.beginPath(); x.moveTo(cx, Y + c * 0.12); x.bezierCurveTo(X + c * 0.95, Y + c * 0.6, X + c * 0.75, Y + c * 0.9, cx, Y + c * 0.9); x.bezierCurveTo(X + c * 0.25, Y + c * 0.9, X + c * 0.05, Y + c * 0.6, cx, Y + c * 0.12); x.fill(); break; // drop / petal
    case 9: for (let i = 0; i < 2; i++) for (let j = 0; j < 3; j++) { x.beginPath(); x.arc(X + c * (0.25 + i * 0.5), Y + c * (0.1 + j * 0.4), c * 0.25, 0, Math.PI); x.fill(); } break; // fish scales
    case 10: x.fillRect(X, Y, c / 2, c / 2); x.fillRect(X + c / 2, Y + c / 2, c / 2, c / 2); break; // checker
    default: x.beginPath(); x.moveTo(X, Y + c); x.lineTo(cx, Y + c * 0.2); x.lineTo(X + c, Y + c); x.fill(); x.fillStyle = d; x.beginPath(); x.moveTo(X + c * 0.3, Y + c); x.lineTo(cx, Y + c * 0.55); x.lineTo(X + c * 0.7, Y + c); x.fill(); // mountains
  }
  x.restore();
}

const cache = new Map();
/** A canvas w×h covered in tiles of size `cell` (px), separated by `gap` px of `gapColor`. */
export function mosaicCanvas(w, h, { cell = 60, gap = 0, gapColor = '#ffffff', palette = 'fiesta', seed = 7 } = {}) {
  w = Math.max(1, Math.ceil(w)); h = Math.max(1, Math.ceil(h)); cell = Math.max(6, cell);
  const key = [w, h, Math.round(cell), gap, gapColor, palette, seed].join('|');
  if (cache.has(key)) return cache.get(key);
  const c = canvas(w, h), x = c.getContext('2d'), r = rng(seed), pal = MOSAIC_PALETTES[palette] || MOSAIC_PALETTES.fiesta;
  if (gap > 0) { x.fillStyle = gapColor; x.fillRect(0, 0, w, h); }
  for (let Y = 0; Y < h; Y += cell) for (let X = 0; X < w; X += cell) tile(x, X + gap / 2, Y + gap / 2, cell - gap, r, pal);
  if (cache.size > 40) cache.delete(cache.keys().next().value);
  cache.set(key, c); return c;
}
