// Occasion themes: animated backgrounds (full frame) and overlays (transparent decorations that sit on
// top of photos). Everything is drawn with code, stateless in time, so any frame renders the same in
// preview and export. Original designs.
import { hash } from '../core/util.js';

const TAU = Math.PI * 2;
const rnd = (i, k = 0) => hash(i * 12.9898 + k * 78.233);

// ── building blocks ─────────────────────────────────────────────────
function gradient(g, w, h, stops, angle = 90) {
  const a = (angle * Math.PI) / 180, cx = w / 2, cy = h / 2, r = Math.hypot(w, h) / 2;
  const gr = g.createLinearGradient(cx - Math.cos(a) * r, cy - Math.sin(a) * r, cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  stops.forEach((c, i) => gr.addColorStop(i / (stops.length - 1), c));
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
}
/** Same colour, fully transparent (so fades don't turn grey). */
function clear(c) {
  if (c.startsWith('rgba')) return c.replace(/,[^,)]*\)$/, ',0)');
  if (c.startsWith('rgb(')) return c.replace('rgb(', 'rgba(').replace(')', ',0)');
  if (c[0] === '#') { const x = c.length === 4 ? c.slice(1).split('').map((d) => d + d).join('') : c.slice(1, 7); return `rgba(${parseInt(x.slice(0, 2), 16)},${parseInt(x.slice(2, 4), 16)},${parseInt(x.slice(4, 6), 16)},0)`; }
  return 'rgba(0,0,0,0)';
}
function radialGlow(g, x, y, r, color, alpha = 1) {
  const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, color); gr.addColorStop(1, clear(color));
  g.globalAlpha = alpha; g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); g.globalAlpha = 1;
}
/** Particles falling (dir 1) or rising (dir -1), with sideways sway. draw(g, x, y, size, i, t) */
function particles(g, w, h, t, n, { speed = 0.12, size = 0.012, dir = 1, sway = 0.02, seed = 0 }, draw) {
  const u = Math.min(w, h);
  for (let i = 0; i < n; i++) {
    const s = u * size * (0.5 + rnd(i, seed + 1)), sp = h * speed * (0.6 + 0.8 * rnd(i, seed + 2)), margin = s * 4;
    let y = (rnd(i, seed + 3) * (h + margin * 2) + t * sp) % (h + margin * 2) - margin;
    if (dir < 0) y = h - y;
    const x = rnd(i, seed + 4) * w + Math.sin(t * (0.6 + rnd(i, seed + 5)) + i) * w * sway;
    draw(g, x, y, s, i, t);
  }
}
function snowflake(g, x, y, s, i, t) {
  g.save(); g.translate(x, y); g.rotate(t * 0.5 + i); g.strokeStyle = '#ffffff'; g.lineWidth = Math.max(1, s * 0.14); g.lineCap = 'round'; g.globalAlpha = 0.9;
  for (let k = 0; k < 6; k++) { g.rotate(TAU / 6); g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -s); g.moveTo(0, -s * 0.55); g.lineTo(s * 0.25, -s * 0.8); g.moveTo(0, -s * 0.55); g.lineTo(-s * 0.25, -s * 0.8); g.stroke(); }
  g.restore();
}
const dot = (color, alpha = 0.9) => (g, x, y, s) => { g.globalAlpha = alpha; g.fillStyle = color; g.beginPath(); g.arc(x, y, s * 0.35, 0, TAU); g.fill(); g.globalAlpha = 1; };
function confettiPiece(colors) {
  return (g, x, y, s, i, t) => {
    g.save(); g.translate(x, y); g.rotate(t * (2 + rnd(i, 9) * 3) + i); g.scale(1, Math.cos(t * 4 + i)); g.fillStyle = colors[i % colors.length];
    if (i % 3 === 0) { g.beginPath(); g.arc(0, 0, s * 0.35, 0, TAU); g.fill(); } else g.fillRect(-s * 0.45, -s * 0.2, s * 0.9, s * 0.4);
    g.restore();
  };
}
function heart(g, x, y, s, color, alpha = 1) {
  g.save(); g.translate(x, y); g.globalAlpha = alpha; g.fillStyle = color; g.beginPath();
  g.moveTo(0, s * 0.35); g.bezierCurveTo(-s * 0.6, -s * 0.05, -s * 0.35, -s * 0.55, 0, -s * 0.2); g.bezierCurveTo(s * 0.35, -s * 0.55, s * 0.6, -s * 0.05, 0, s * 0.35); g.fill(); g.restore();
}
function star(g, x, y, r, color, points = 5, inner = 0.45, rot = -Math.PI / 2) {
  g.fillStyle = color; g.beginPath();
  for (let k = 0; k < points * 2; k++) { const rr = k % 2 ? r * inner : r, a = rot + (k * Math.PI) / points; g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
  g.closePath(); g.fill();
}
function sparkle(g, x, y, r, color = '#ffffff', alpha = 1) {
  g.globalAlpha = alpha; g.fillStyle = color; g.beginPath(); g.moveTo(x, y - r); g.quadraticCurveTo(x, y, x + r, y); g.quadraticCurveTo(x, y, x, y + r); g.quadraticCurveTo(x, y, x - r, y); g.quadraticCurveTo(x, y, x, y - r); g.fill(); g.globalAlpha = 1;
}
function twinkles(g, w, h, t, n, color = '#ffffff', size = 0.012, seed = 3, area = [0, 0, 1, 1]) {
  const u = Math.min(w, h);
  for (let i = 0; i < n; i++) {
    const a = Math.pow(Math.max(0, Math.sin(t * (1.5 + rnd(i, seed) * 2.5) + i * 2.1)), 3); if (a < 0.05) continue;
    sparkle(g, (area[0] + rnd(i, seed + 1) * (area[2] - area[0])) * w, (area[1] + rnd(i, seed + 2) * (area[3] - area[1])) * h, u * size * (0.5 + rnd(i, seed + 3)) * (0.5 + a * 0.5), color, a);
  }
}
/** Pennant flags on a sagging string across the top. */
function bunting(g, w, h, t, colors, { y0 = 0.02, sag = 0.07, n = 14, size = 0.06 } = {}) {
  const u = Math.min(w, h), Y = (x) => h * y0 + Math.sin((x / w) * Math.PI) * h * sag;
  g.strokeStyle = '#ffffffcc'; g.lineWidth = Math.max(1, u * 0.004); g.beginPath(); for (let x = 0; x <= w; x += w / 40) g.lineTo(x, Y(x)); g.stroke();
  for (let i = 0; i < n; i++) {
    const x = ((i + 0.5) / n) * w, y = Y(x), fw = w / n * 0.8, fh = u * size, sw = Math.sin(t * 2 + i) * 0.06;
    g.save(); g.translate(x, y); g.rotate(sw); g.fillStyle = colors[i % colors.length]; g.beginPath(); g.moveTo(-fw / 2, 0); g.lineTo(fw / 2, 0); g.lineTo(0, fh); g.closePath(); g.fill(); g.restore();
  }
}
/** Twinkling bulbs on a sagging wire. */
function stringLights(g, w, h, t, colors, { y0 = 0.03, sag = 0.06, n = 18 } = {}) {
  const u = Math.min(w, h), Y = (x) => h * y0 + Math.sin(((x / w) * 2 % 1) * Math.PI) * h * sag;
  g.strokeStyle = '#1b3b2a'; g.lineWidth = Math.max(1, u * 0.004); g.beginPath(); for (let x = 0; x <= w; x += w / 60) g.lineTo(x, Y(x)); g.stroke();
  for (let i = 0; i < n; i++) {
    const x = ((i + 0.5) / n) * w, y = Y(x) + u * 0.012, on = 0.55 + 0.45 * Math.sin(t * 3 + i * 1.7), c = colors[i % colors.length], r = u * 0.012;
    radialGlow(g, x, y + r, r * 4, c, 0.5 * on);
    g.fillStyle = c; g.globalAlpha = 0.6 + 0.4 * on; g.beginPath(); g.ellipse(x, y + r, r * 0.8, r * 1.2, 0, 0, TAU); g.fill(); g.globalAlpha = 1;
    g.fillStyle = '#555'; g.fillRect(x - r * 0.4, y - r * 0.4, r * 0.8, r * 0.6);
  }
}
/** Pine garland along the top with ornaments. */
function garland(g, w, h, t) {
  const u = Math.min(w, h), band = u * 0.09;
  for (let i = 0; i < 260; i++) {
    const x = rnd(i, 1) * w, y = rnd(i, 2) * band * 0.9, a = -Math.PI / 2 + (rnd(i, 3) - 0.5) * 2.4, L = u * (0.03 + rnd(i, 4) * 0.03);
    g.strokeStyle = ['#0f5132', '#146c43', '#1e7b4f', '#0b3d26'][i % 4]; g.lineWidth = Math.max(1, u * 0.006); g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * L, y + Math.sin(a) * L + band * 0.5); g.stroke();
  }
  const cols = ['#d62828', '#f4b400', '#e5e5e5', '#c1121f', '#ffd166'];
  for (let i = 0; i < 12; i++) {
    const x = ((i + 0.5) / 12) * w, swing = Math.sin(t * 1.6 + i) * u * 0.006, y = band * 0.75 + (i % 2) * u * 0.035, r = u * (0.022 + (i % 3) * 0.004);
    g.strokeStyle = '#d4af37'; g.lineWidth = Math.max(1, u * 0.002); g.beginPath(); g.moveTo(x, band * 0.4); g.lineTo(x + swing, y - r); g.stroke();
    const gr = g.createRadialGradient(x + swing - r * 0.35, y - r * 0.35, r * 0.1, x + swing, y, r); gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.25, cols[i % cols.length]); gr.addColorStop(1, '#3a0a0a');
    g.fillStyle = gr; g.beginPath(); g.arc(x + swing, y, r, 0, TAU); g.fill();
  }
}
function balloons(g, w, h, t, colors, n = 9) {
  const u = Math.min(w, h);
  for (let i = 0; i < n; i++) {
    const r = u * (0.045 + rnd(i, 1) * 0.025), sp = h * (0.06 + rnd(i, 2) * 0.05), span = h + r * 6;
    const y = h + r * 2 - ((rnd(i, 3) * span + t * sp) % span), x = rnd(i, 4) * w + Math.sin(t * 0.8 + i) * u * 0.03, c = colors[i % colors.length];
    g.strokeStyle = '#ffffffaa'; g.lineWidth = Math.max(1, u * 0.002); g.beginPath(); g.moveTo(x, y + r * 1.2); g.quadraticCurveTo(x + Math.sin(t + i) * r * 0.6, y + r * 2.5, x, y + r * 3.8); g.stroke();
    const gr = g.createRadialGradient(x - r * 0.35, y - r * 0.45, r * 0.1, x, y, r * 1.2); gr.addColorStop(0, '#ffffffcc'); gr.addColorStop(0.3, c); gr.addColorStop(1, c);
    g.fillStyle = gr; g.beginPath(); g.ellipse(x, y, r, r * 1.2, 0, 0, TAU); g.fill();
    g.fillStyle = c; g.beginPath(); g.moveTo(x, y + r * 1.15); g.lineTo(x - r * 0.15, y + r * 1.35); g.lineTo(x + r * 0.15, y + r * 1.35); g.fill();
  }
}
function fireworks(g, w, h, t, colors, n = 5) {
  const u = Math.min(w, h);
  for (let k = 0; k < n; k++) {
    const P = 2.2 + rnd(k, 1) * 1.4, cyc = Math.floor((t + rnd(k, 2) * P) / P), ph = ((t + rnd(k, 2) * P) % P) / P;
    if (ph > 0.75) continue;
    const q = ph / 0.75, cx = (0.12 + rnd(k * 31 + cyc, 3) * 0.76) * w, cy = (0.12 + rnd(k * 17 + cyc, 4) * 0.4) * h, R = u * (0.12 + rnd(k + cyc, 5) * 0.1) * (1 - Math.pow(1 - q, 3));
    const c = colors[(k + cyc) % colors.length], a = 1 - q;
    radialGlow(g, cx, cy, R * 0.8, c, 0.25 * a);
    for (let i = 0; i < 36; i++) { const an = (i / 36) * TAU, x = cx + Math.cos(an) * R, y = cy + Math.sin(an) * R + q * q * u * 0.05; g.globalAlpha = a; g.fillStyle = i % 4 ? c : '#ffffff'; g.beginPath(); g.arc(x, y, u * 0.004 * (1.4 - q), 0, TAU); g.fill(); }
    g.globalAlpha = 1;
  }
}
function petal(color) {
  return (g, x, y, s, i, t) => { g.save(); g.translate(x, y); g.rotate(t * (0.8 + rnd(i, 6)) + i); g.scale(1, 0.55 + 0.45 * Math.cos(t * 2 + i)); g.fillStyle = color; g.globalAlpha = 0.85; g.beginPath(); g.ellipse(0, 0, s * 0.55, s * 0.32, 0, 0, TAU); g.fill(); g.restore(); };
}
function flower(g, x, y, r, color, center = '#ffd43b', rot = 0) {
  g.save(); g.translate(x, y); g.rotate(rot); g.fillStyle = color;
  for (let k = 0; k < 5; k++) { g.rotate(TAU / 5); g.beginPath(); g.ellipse(0, -r * 0.55, r * 0.38, r * 0.55, 0, 0, TAU); g.fill(); }
  g.fillStyle = center; g.beginPath(); g.arc(0, 0, r * 0.3, 0, TAU); g.fill(); g.restore();
}
function cornerFlowers(g, w, h, t, colors) {
  const u = Math.min(w, h);
  for (const [cx, cy] of [[0, 0], [w, 0], [0, h], [w, h]]) {
    const dx = cx ? -1 : 1, dy = cy ? -1 : 1;
    for (let i = 0; i < 7; i++) {
      const a = rnd(i, cx * 3 + cy * 7 + 1) * Math.PI / 2, d = u * (0.02 + rnd(i, 2) * 0.13), r = u * (0.03 + rnd(i, 3) * 0.035);
      flower(g, cx + dx * Math.cos(a) * d, cy + dy * Math.sin(a) * d, r, colors[i % colors.length], '#fff3bf', t * 0.2 + i);
    }
  }
}
function goldFrame(g, w, h, t, color = '#d4af37') {
  const u = Math.min(w, h), m = u * 0.035, L = u * 0.16;
  g.strokeStyle = color; g.lineWidth = Math.max(1, u * 0.004); g.strokeRect(m, m, w - m * 2, h - m * 2);
  g.lineWidth = Math.max(1, u * 0.0025); g.strokeRect(m * 1.6, m * 1.6, w - m * 3.2, h - m * 3.2);
  for (const [x, y, sx, sy] of [[m, m, 1, 1], [w - m, m, -1, 1], [m, h - m, 1, -1], [w - m, h - m, -1, -1]]) {
    g.save(); g.translate(x, y); g.scale(sx, sy); g.lineWidth = Math.max(1, u * 0.004); g.beginPath();
    g.moveTo(0, L); g.quadraticCurveTo(0, 0, L, 0); g.moveTo(L * 0.2, L * 0.75); g.bezierCurveTo(L * 0.2, L * 0.2, L * 0.5, L * 0.2, L * 0.75, L * 0.2); g.stroke();
    star(g, L * 0.32, L * 0.32, u * 0.012, color, 4, 0.35, t * 0.5); g.restore();
  }
  twinkles(g, w, h, t, 14, '#fff6d5', 0.012, 7);
}
function bat(g, x, y, s, i, t) {
  const f = Math.sin(t * 10 + i) * 0.5; g.save(); g.translate(x, y); g.fillStyle = '#1a1022';
  g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(-s * 0.6, -s * (0.5 + f), -s * 1.2, -s * f * 0.6); g.quadraticCurveTo(-s * 0.8, s * 0.1, -s * 0.5, s * 0.15); g.quadraticCurveTo(-s * 0.25, s * 0.05, 0, s * 0.25);
  g.quadraticCurveTo(s * 0.25, s * 0.05, s * 0.5, s * 0.15); g.quadraticCurveTo(s * 0.8, s * 0.1, s * 1.2, -s * f * 0.6); g.quadraticCurveTo(s * 0.6, -s * (0.5 + f), 0, 0); g.fill(); g.restore();
}
function pumpkin(g, x, y, r) {
  g.fillStyle = '#f76707'; for (const dx of [-0.45, 0.45, 0]) { g.beginPath(); g.ellipse(x + dx * r, y, r * 0.6, r * 0.75, 0, 0, TAU); g.fill(); }
  g.fillStyle = '#2b8a3e'; g.fillRect(x - r * 0.08, y - r * 0.95, r * 0.16, r * 0.3);
  g.fillStyle = '#ffd43b'; star(g, x - r * 0.3, y - r * 0.15, r * 0.14, '#ffd43b', 3, 0.5); star(g, x + r * 0.3, y - r * 0.15, r * 0.14, '#ffd43b', 3, 0.5);
  g.beginPath(); g.moveTo(x - r * 0.4, y + r * 0.2); g.quadraticCurveTo(x, y + r * 0.55, x + r * 0.4, y + r * 0.2); g.quadraticCurveTo(x, y + r * 0.35, x - r * 0.4, y + r * 0.2); g.fill();
}
function bubbles(g, w, h, t, n = 26) {
  particles(g, w, h, t, n, { speed: 0.08, size: 0.03, dir: -1, sway: 0.015, seed: 21 }, (g2, x, y, s) => {
    g2.strokeStyle = 'rgba(255,255,255,0.7)'; g2.lineWidth = Math.max(1, s * 0.08); g2.beginPath(); g2.arc(x, y, s * 0.5, 0, TAU); g2.stroke();
    g2.fillStyle = 'rgba(255,255,255,0.35)'; g2.beginPath(); g2.arc(x - s * 0.18, y - s * 0.18, s * 0.12, 0, TAU); g2.fill();
  });
}
function sunRays(g, w, h, t, x, y, color = 'rgba(255,240,180,0.18)') {
  const R = Math.hypot(w, h); g.save(); g.translate(x, y); g.rotate(t * 0.05); g.fillStyle = color;
  for (let k = 0; k < 16; k++) { g.rotate(TAU / 16); g.beginPath(); g.moveTo(0, 0); g.lineTo(R, -R * 0.08); g.lineTo(R, R * 0.08); g.closePath(); g.fill(); }
  g.restore();
}
function clouds(g, w, h, t, color = 'rgba(255,255,255,0.9)') {
  const u = Math.min(w, h);
  for (let i = 0; i < 5; i++) {
    const x = ((rnd(i, 1) * w + t * u * 0.02 * (0.5 + rnd(i, 2))) % (w + u * 0.4)) - u * 0.2, y = (0.08 + rnd(i, 3) * 0.3) * h, s = u * (0.06 + rnd(i, 4) * 0.05);
    g.fillStyle = color; for (const [dx, dy, r] of [[0, 0, 1], [0.9, 0.1, 0.8], [-0.9, 0.15, 0.7], [0.3, -0.5, 0.8]]) { g.beginPath(); g.arc(x + dx * s, y + dy * s, r * s, 0, TAU); g.fill(); }
  }
}
function pattern(g, w, h, t, color, kind = 'dots', alpha = 0.12) {
  const u = Math.min(w, h), step = u * 0.09; g.globalAlpha = alpha; g.fillStyle = color;
  for (let y = 0, r = 0; y < h + step; y += step, r++) for (let x = (r % 2) * step / 2; x < w + step; x += step) {
    if (kind === 'stars') star(g, x, y, step * 0.14, color, 5, 0.45, t * 0.3);
    else if (kind === 'hearts') heart(g, x, y, step * 0.3, color);
    else { g.beginPath(); g.arc(x, y, step * 0.08, 0, TAU); g.fill(); }
  }
  g.globalAlpha = 1;
}

// ── the themes ──────────────────────────────────────────────────────
export const THEMES = {
  christmas: {
    name: 'Christmas', emoji: '🎄', words: ['Merry Christmas', 'and a Happy New Year'],
    bg(g, w, h, t) { gradient(g, w, h, ['#5c0a0a', '#9b1c1c', '#0f3d2e'], 100); pattern(g, w, h, t, '#ffffff', 'stars', 0.08); radialGlow(g, w / 2, h * 0.5, Math.min(w, h) * 0.6, 'rgba(255,215,130,0.35)'); },
    overlay(g, w, h, t) { garland(g, w, h, t); particles(g, w, h, t, 70, { speed: 0.1, size: 0.014, sway: 0.02, seed: 2 }, snowflake); particles(g, w, h, t, 60, { speed: 0.07, size: 0.008, sway: 0.01, seed: 5 }, dot('#ffffff', 0.8)); },
    title: { font: 'Pacifico', color: '#ffffff', stroke: '#b91c1c', strokeWidth: 6, shadow: 18, shadowColor: '#00000088', weight: 400 },
    sub: { font: 'Fredoka', color: '#ffe8a3', weight: 700, strokeWidth: 0, shadow: 10 },
  },
  newyear: {
    name: 'New Year', emoji: '🎆', words: ['Happy New Year', 'Cheers to new beginnings'],
    bg(g, w, h, t) { gradient(g, w, h, ['#05060f', '#141a3a', '#2b1a4a'], 90); twinkles(g, w, h, t, 60, '#fff6d5', 0.008, 11); },
    overlay(g, w, h, t) { fireworks(g, w, h, t, ['#ffd43b', '#ff6b6b', '#74c0fc', '#b197fc', '#63e6be']); particles(g, w, h, t, 50, { speed: 0.09, size: 0.012, seed: 8 }, confettiPiece(['#ffd43b', '#f5c518', '#fff3bf', '#e9c46a'])); },
    title: { font: 'Bebas Neue', color: '#ffd43b', stroke: '#000000', strokeWidth: 0, shadow: 30, shadowColor: '#ffb70388', weight: 400, letterSpacing: 6 },
    sub: { font: 'Montserrat', color: '#ffffff', weight: 600, letterSpacing: 4 },
  },
  birthday: {
    name: 'Birthday', emoji: '🎂', words: ['Happy Birthday!', 'Make a wish'],
    bg(g, w, h, t) { gradient(g, w, h, ['#ffd6e7', '#e0c3fc', '#c2e9fb'], 120); pattern(g, w, h, t, '#ffffff', 'dots', 0.35); },
    overlay(g, w, h, t) { bunting(g, w, h, t, ['#ff6b6b', '#ffd43b', '#51cf66', '#339af0', '#cc5de8']); balloons(g, w, h, t, ['#ff6b6b', '#ffd43b', '#51cf66', '#339af0', '#cc5de8', '#ff922b']); particles(g, w, h, t, 45, { speed: 0.1, size: 0.012, seed: 4 }, confettiPiece(['#ff6b6b', '#ffd43b', '#51cf66', '#339af0', '#cc5de8'])); },
    title: { font: 'Luckiest Guy', color: '#ff4d8d', stroke: '#ffffff', strokeWidth: 8, shadow: 12, shadowColor: '#00000044', weight: 400 },
    sub: { font: 'Fredoka', color: '#5f3dc4', weight: 700, stroke: '#ffffff', strokeWidth: 5 },
  },
  valentine: {
    name: "Valentine's & love", emoji: '💖', words: ['Happy Valentine’s Day', 'with all my love'],
    bg(g, w, h, t) { gradient(g, w, h, ['#ff8fab', '#ff4d6d', '#c9184a'], 110); pattern(g, w, h, t, '#ffffff', 'hearts', 0.1); },
    overlay(g, w, h, t) { particles(g, w, h, t, 26, { speed: 0.07, size: 0.035, dir: -1, sway: 0.02, seed: 6 }, (g2, x, y, s, i, tt) => heart(g2, x, y, s * (1 + 0.1 * Math.sin(tt * 4 + i)), ['#ff4d6d', '#ff8fab', '#ffffff', '#c9184a'][i % 4], 0.85)); twinkles(g, w, h, t, 16, '#ffffff', 0.012, 2); },
    title: { font: 'Pacifico', color: '#ffffff', stroke: '#c9184a', strokeWidth: 5, shadow: 16, shadowColor: '#80002088', weight: 400 },
    sub: { font: 'Fredoka', color: '#fff0f3', weight: 600 },
  },
  wedding: {
    name: 'Wedding & anniversary', emoji: '💍', words: ['Happy Anniversary', 'Forever & always'],
    bg(g, w, h, t) { gradient(g, w, h, ['#fffaf3', '#f8e8e0', '#f3d9cf'], 100); radialGlow(g, w / 2, h / 2, Math.min(w, h) * 0.6, 'rgba(255,255,255,0.8)'); },
    overlay(g, w, h, t) { goldFrame(g, w, h, t); particles(g, w, h, t, 30, { speed: 0.05, size: 0.022, sway: 0.03, seed: 12 }, petal('#f4a5b5')); },
    title: { font: 'Pacifico', color: '#b08d57', stroke: '#ffffff', strokeWidth: 0, shadow: 6, shadowColor: '#00000022', weight: 400 },
    sub: { font: 'Montserrat', color: '#8a6d46', weight: 600, letterSpacing: 5 },
  },
  graduation: {
    name: 'Graduation', emoji: '🎓', words: ['Congratulations, Graduate!', 'Class of 2026'],
    bg(g, w, h, t) { gradient(g, w, h, ['#0b1d51', '#1e3a8a', '#0b1d51'], 90); pattern(g, w, h, t, '#ffd43b', 'stars', 0.1); },
    overlay(g, w, h, t) { particles(g, w, h, t, 60, { speed: 0.09, size: 0.012, seed: 14 }, confettiPiece(['#ffd43b', '#ffffff', '#f5c518', '#74c0fc'])); twinkles(g, w, h, t, 18, '#ffd43b', 0.014, 9); },
    title: { font: 'Montserrat', color: '#ffd43b', stroke: '#0b1d51', strokeWidth: 0, shadow: 14, weight: 800 },
    sub: { font: 'Montserrat', color: '#ffffff', weight: 600, letterSpacing: 3 },
  },
  halloween: {
    name: 'Halloween', emoji: '🎃', words: ['Happy Halloween', 'Trick or treat!'],
    bg(g, w, h, t) { gradient(g, w, h, ['#1a0b2e', '#4a1d6b', '#e8590c'], 90); radialGlow(g, w * 0.8, h * 0.22, Math.min(w, h) * 0.18, 'rgba(255,244,214,0.95)'); },
    overlay(g, w, h, t) { const u = Math.min(w, h); particles(g, w, h, t, 12, { speed: 0.05, size: 0.04, dir: -1, sway: 0.05, seed: 3 }, bat); pumpkin(g, u * 0.12, h - u * 0.1, u * 0.08); pumpkin(g, w - u * 0.14, h - u * 0.09, u * 0.065); },
    title: { font: 'Bangers', color: '#ff922b', stroke: '#1a0b2e', strokeWidth: 8, shadow: 20, shadowColor: '#000000aa', weight: 400, letterSpacing: 3 },
    sub: { font: 'Fredoka', color: '#e5dbff', weight: 700 },
  },
  fiesta: {
    name: 'Fiesta (banderitas)', emoji: '🎉', words: ['Happy Fiesta!', 'Mabuhay!'],
    bg(g, w, h, t) { gradient(g, w, h, ['#ffe066', '#ff922b', '#f03e3e'], 120); sunRays(g, w, h, t, w / 2, h * 0.55, 'rgba(255,255,255,0.12)'); },
    overlay(g, w, h, t) { bunting(g, w, h, t, ['#f03e3e', '#1c7ed6', '#ffd43b', '#37b24d', '#ffffff', '#ae3ec9'], { n: 18, size: 0.07 }); bunting(g, w, h, t + 1, ['#ffd43b', '#37b24d', '#f03e3e', '#1c7ed6', '#ffffff'], { y0: 0.12, sag: 0.05, n: 16, size: 0.05 }); particles(g, w, h, t, 40, { speed: 0.1, size: 0.012, seed: 18 }, confettiPiece(['#f03e3e', '#1c7ed6', '#ffd43b', '#37b24d'])); },
    title: { font: 'Lilita One', color: '#ffffff', stroke: '#c92a2a', strokeWidth: 8, shadow: 12, weight: 400 },
    sub: { font: 'Fredoka', color: '#1c3d8f', weight: 700, stroke: '#ffffff', strokeWidth: 5 },
  },
  flowers: {
    name: "Mother's Day & flowers", emoji: '🌸', words: ['Happy Mother’s Day', 'Thank you for everything'],
    bg(g, w, h, t) { gradient(g, w, h, ['#fff0f6', '#ffdeeb', '#e7f5ff'], 110); },
    overlay(g, w, h, t) { cornerFlowers(g, w, h, t, ['#f783ac', '#faa2c1', '#da77f2', '#ffa8a8']); particles(g, w, h, t, 26, { speed: 0.05, size: 0.022, sway: 0.03, seed: 16 }, petal('#f783ac')); },
    title: { font: 'Pacifico', color: '#d6336c', stroke: '#ffffff', strokeWidth: 6, shadow: 8, shadowColor: '#00000022', weight: 400 },
    sub: { font: 'Fredoka', color: '#862e9c', weight: 600, stroke: '#ffffff', strokeWidth: 4 },
  },
  summer: {
    name: 'Summer & beach', emoji: '🏖', words: ['Summer Vibes', 'Sun, sea and smiles'],
    bg(g, w, h, t) { gradient(g, w, h, ['#4dabf7', '#99e9f2', '#ffe8a3'], 90); sunRays(g, w, h, t, w * 0.82, h * 0.15); radialGlow(g, w * 0.82, h * 0.15, Math.min(w, h) * 0.12, 'rgba(255,224,102,1)'); },
    overlay(g, w, h, t) { bubbles(g, w, h, t); twinkles(g, w, h, t, 14, '#ffffff', 0.012, 4, [0, 0.4, 1, 1]); },
    title: { font: 'Chewy', color: '#ffffff', stroke: '#1971c2', strokeWidth: 8, shadow: 12, weight: 400 },
    sub: { font: 'Fredoka', color: '#0b7285', weight: 700, stroke: '#ffffff', strokeWidth: 5 },
  },
  baby: {
    name: 'Baby & kids', emoji: '🧸', words: ['Welcome, Baby!', 'Little star'],
    bg(g, w, h, t) { gradient(g, w, h, ['#d0ebff', '#e5dbff', '#fff0f6'], 100); clouds(g, w, h, t); },
    overlay(g, w, h, t) { const u = Math.min(w, h); for (let i = 0; i < 14; i++) { const a = Math.pow(Math.max(0, Math.sin(t * 1.6 + i * 1.3)), 2); star(g, rnd(i, 1) * w, rnd(i, 2) * h * 0.5, u * 0.018 * (0.6 + a * 0.5), `rgba(255,212,59,${0.4 + a * 0.6})`); } particles(g, w, h, t, 18, { speed: 0.05, size: 0.03, dir: -1, sway: 0.02, seed: 24 }, (g2, x, y, s, i) => heart(g2, x, y, s, ['#ffc9de', '#a5d8ff', '#d0bfff'][i % 3], 0.8)); },
    title: { font: 'Fredoka', color: '#5c7cfa', stroke: '#ffffff', strokeWidth: 8, shadow: 8, shadowColor: '#00000022', weight: 700 },
    sub: { font: 'Fredoka', color: '#f06595', weight: 600, stroke: '#ffffff', strokeWidth: 4 },
  },
  gold: {
    name: 'Elegant gold (any occasion)', emoji: '✨', words: ['Celebrate', 'A special day'],
    bg(g, w, h, t) { gradient(g, w, h, ['#0d0d0d', '#1f1a12', '#0d0d0d'], 120); radialGlow(g, w / 2, h / 2, Math.min(w, h) * 0.55, 'rgba(212,175,55,0.25)'); },
    overlay(g, w, h, t) { goldFrame(g, w, h, t); particles(g, w, h, t, 40, { speed: 0.04, size: 0.01, sway: 0.01, seed: 30 }, dot('#e9c46a', 0.8)); },
    title: { font: 'Montserrat', color: '#e9c46a', stroke: '#000000', strokeWidth: 0, shadow: 20, shadowColor: '#d4af3766', weight: 800, letterSpacing: 6 },
    sub: { font: 'Montserrat', color: '#f8f0dc', weight: 500, letterSpacing: 5 },
  },
};

/** Draw part 'bg' or 'overlay' of a theme into g (w×h px) at time t seconds. */
export function drawTheme(g, key, part, w, h, t) {
  const T = THEMES[key] || THEMES.christmas;
  (part === 'bg' ? T.bg : T.overlay)(g, w, h, t);
}

/** Moving decorations used by the video effects (Decor / Sparkle / Celebrate). amt scales how many. */
export function decor(g, kind, w, h, t, amt = 1, emoji = '❤️') {
  const N = (n) => Math.max(1, Math.round(n * amt)), u = Math.min(w, h);
  switch (kind) {
    case 'hearts': particles(g, w, h, t, N(26), { speed: 0.08, size: 0.03, dir: -1, sway: 0.03, seed: 31 }, (g2, x, y, s, i) => heart(g2, x, y, s, ['#ff4d6d', '#ff8fab', '#ffffff', '#e64980'][i % 4], 0.9)); break;
    case 'snow': particles(g, w, h, t, N(70), { speed: 0.1, size: 0.012, seed: 2 }, snowflake); break;
    case 'petals': particles(g, w, h, t, N(34), { speed: 0.06, size: 0.024, sway: 0.05, seed: 9 }, petal('#f8a5c2')); break;
    case 'bubbles': bubbles(g, w, h, t, N(26)); break;
    case 'confetti': particles(g, w, h, t, N(80), { speed: 0.16, size: 0.013, seed: 5 }, confettiPiece(['#ff6b6b', '#ffd43b', '#51cf66', '#339af0', '#cc5de8', '#ff922b'])); break;
    case 'fireworks': fireworks(g, w, h, t, ['#ffd43b', '#ff6b6b', '#74c0fc', '#b197fc', '#63e6be'], Math.max(2, Math.round(5 * amt))); break;
    case 'stars': twinkles(g, w, h, t, N(40), '#ffffff', 0.018, 4); break;
    case 'emoji': g.textAlign = 'center'; g.textBaseline = 'middle';
      particles(g, w, h, t, N(22), { speed: 0.12, size: 0.05, sway: 0.02, seed: 17 }, (g2, x, y, s, i) => { g2.save(); g2.translate(x, y); g2.rotate(Math.sin(t * 2 + i) * 0.35); g2.font = `${s}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`; g2.fillText(emoji, 0, 0); g2.restore(); }); break;
    case 'bokeh': {
      const cols = ['255,214,102', '255,146,180', '130,200,255', '255,255,255'];
      g.save(); g.globalCompositeOperation = 'screen';
      for (let i = 0; i < N(22); i++) {
        const r = u * (0.03 + 0.06 * rnd(i, 41)), x = (rnd(i, 42) * w + t * u * 0.02 * (rnd(i, 43) - 0.5) * 4 + w) % w, y = (rnd(i, 44) * h - t * u * 0.015 * (0.5 + rnd(i, 45)) + h * 4) % h;
        const a = 0.25 + 0.25 * Math.sin(t * (0.8 + rnd(i, 46)) + i), gr = g.createRadialGradient(x, y, 0, x, y, r);
        gr.addColorStop(0, `rgba(${cols[i % 4]},${a})`); gr.addColorStop(0.7, `rgba(${cols[i % 4]},${a * 0.6})`); gr.addColorStop(1, `rgba(${cols[i % 4]},0)`);
        g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
      }
      g.restore(); break;
    }
    case 'goldDust': particles(g, w, h, t, N(90), { speed: 0.05, size: 0.005, dir: -1, sway: 0.02, seed: 61 }, (g2, x, y, s, i) => { g2.globalAlpha = 0.5 + 0.5 * Math.sin(t * 3 + i); g2.fillStyle = i % 3 ? '#ffd43b' : '#fff3bf'; g2.beginPath(); g2.arc(x, y, s, 0, TAU); g2.fill(); g2.globalAlpha = 1; }); break;
    case 'rain': {
      g.save(); g.strokeStyle = 'rgba(200,220,255,0.55)'; g.lineCap = 'round';
      for (let i = 0; i < N(120); i++) { const len = u * (0.03 + 0.03 * rnd(i, 71)), sp = h * (1.6 + rnd(i, 72)), y = (rnd(i, 73) * (h + len) + t * sp) % (h + len) - len, x = (rnd(i, 74) * (w + h * 0.2) - y * 0.15); g.lineWidth = Math.max(1, u * 0.0015 * (1 + rnd(i, 75))); g.beginPath(); g.moveTo(x, y); g.lineTo(x - len * 0.15, y + len); g.stroke(); }
      g.restore(); break;
    }
  }
}
