// Occasion themes: animated backgrounds (full frame) and overlays (transparent decorations that sit on
// top of photos). Everything is drawn with code, stateless in time, so any frame renders the same in
// preview and export. Original designs.
import { hash } from '../core/util.js';
import { moreThemes } from './themesMore.js';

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
  g.beginPath(); // all six arms in one path → one stroke (much faster without GPU acceleration)
  for (let k = 0; k < 6; k++) { const a = (k + 1) * (TAU / 6), c = Math.cos(a), sn = Math.sin(a), P = (px, py) => [px * c - py * sn, px * sn + py * c];
    const [ax, ay] = P(0, -s), [bx, by] = P(0, -s * 0.55), [cx1, cy1] = P(s * 0.25, -s * 0.8), [dx, dy] = P(-s * 0.25, -s * 0.8);
    g.moveTo(0, 0); g.lineTo(ax, ay); g.moveTo(bx, by); g.lineTo(cx1, cy1); g.moveTo(bx, by); g.lineTo(dx, dy); }
  g.stroke();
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
  const greens = ['#0f5132', '#146c43', '#1e7b4f', '#0b3d26']; g.lineWidth = Math.max(1, u * 0.006);
  for (let col = 0; col < 4; col++) { // 260 needles in 4 strokes (one per shade), drawn in the original order of shades
    g.strokeStyle = greens[col]; g.beginPath();
    for (let i = col; i < 260; i += 4) { const x = rnd(i, 1) * w, y = rnd(i, 2) * band * 0.9, a = -Math.PI / 2 + (rnd(i, 3) - 0.5) * 2.4, L = u * (0.03 + rnd(i, 4) * 0.03); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * L, y + Math.sin(a) * L + band * 0.5); }
    g.stroke();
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


// ── more building blocks (new backgrounds & decorations) ─────────────
function leaf(colors) {
  return (g, x, y, s, i, t) => { g.save(); g.translate(x, y); g.rotate(t * (0.7 + rnd(i, 8)) + i); g.scale(1, 0.6 + 0.4 * Math.cos(t * 1.7 + i)); g.fillStyle = colors[i % colors.length]; g.globalAlpha = 0.9;
    g.beginPath(); g.moveTo(0, -s); g.quadraticCurveTo(s * 0.8, -s * 0.2, 0, s); g.quadraticCurveTo(-s * 0.8, -s * 0.2, 0, -s); g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = Math.max(1, s * 0.06); g.beginPath(); g.moveTo(0, -s * 0.9); g.lineTo(0, s * 0.9); g.stroke(); g.restore(); };
}
function butterfly(colors) {
  return (g, x, y, s, i, t) => { const f = 0.35 + 0.65 * Math.abs(Math.sin(t * 9 + i)); g.save(); g.translate(x, y); g.rotate(Math.sin(t + i) * 0.4); g.fillStyle = colors[i % colors.length]; g.globalAlpha = 0.92;
    for (const sx of [-1, 1]) { g.save(); g.scale(sx * f, 1); g.beginPath(); g.ellipse(s * 0.45, -s * 0.25, s * 0.45, s * 0.35, -0.5, 0, TAU); g.fill(); g.beginPath(); g.ellipse(s * 0.35, s * 0.3, s * 0.3, s * 0.25, 0.5, 0, TAU); g.fill(); g.restore(); }
    g.fillStyle = '#222'; g.fillRect(-s * 0.05, -s * 0.45, s * 0.1, s * 0.9); g.restore(); };
}
function lantern(g, x, y, s, i, t) {
  const fl = 0.85 + 0.15 * Math.sin(t * 7 + i * 3); radialGlow(g, x, y, s * 2.2, `rgba(255,170,60,${0.35 * fl})`);
  const gr = g.createLinearGradient(x, y - s, x, y + s); gr.addColorStop(0, '#ffcf70'); gr.addColorStop(1, '#ff7b22');
  g.fillStyle = gr; g.beginPath(); g.moveTo(x - s * 0.55, y - s * 0.7); g.lineTo(x + s * 0.55, y - s * 0.7); g.lineTo(x + s * 0.42, y + s * 0.7); g.lineTo(x - s * 0.42, y + s * 0.7); g.closePath(); g.fill();
  g.fillStyle = `rgba(255,250,210,${0.8 * fl})`; g.beginPath(); g.ellipse(x, y + s * 0.45, s * 0.18, s * 0.12, 0, 0, TAU); g.fill();
}
function shootingStars(g, w, h, t, n = 4, color = '255,255,255') {
  const u = Math.min(w, h);
  for (let k = 0; k < n; k++) {
    const P = 2.5 + rnd(k, 1) * 2.5, c = Math.floor((t + rnd(k, 2) * P) / P), ph = ((t + rnd(k, 2) * P) % P) / P; if (ph > 0.35) continue;
    const q = ph / 0.35, x0 = rnd(k * 9 + c, 3) * w * 0.9, y0 = rnd(k * 7 + c, 4) * h * 0.45, L = u * 0.25, x = x0 + q * u * 0.5, y = y0 + q * u * 0.25;
    const gr = g.createLinearGradient(x - L, y - L * 0.5, x, y); gr.addColorStop(0, `rgba(${color},0)`); gr.addColorStop(1, `rgba(${color},${1 - q})`);
    g.strokeStyle = gr; g.lineWidth = Math.max(1, u * 0.004); g.lineCap = 'round'; g.beginPath(); g.moveTo(x - L, y - L * 0.5); g.lineTo(x, y); g.stroke();
    sparkle(g, x, y, u * 0.012, '#ffffff', 1 - q);
  }
}
function blobs(g, w, h, t, colors, n = 6) {
  const u = Math.min(w, h); g.save(); g.filter = `blur(${Math.round(u * 0.06)}px)`;
  for (let i = 0; i < n; i++) { const x = (0.5 + 0.42 * Math.sin(t * (0.15 + rnd(i, 1) * 0.2) + i * 2)) * w, y = (0.5 + 0.42 * Math.cos(t * (0.12 + rnd(i, 2) * 0.2) + i * 3)) * h, r = u * (0.22 + rnd(i, 3) * 0.18);
    g.fillStyle = colors[i % colors.length]; g.globalAlpha = 0.75; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); }
  g.restore(); g.globalAlpha = 1;
}
function auroraBands(g, w, h, t, colors) {
  g.save(); g.globalCompositeOperation = 'screen';
  for (let b = 0; b < colors.length; b++) {
    g.beginPath(); g.moveTo(0, h);
    for (let k = 0; k <= 40; k++) { const x = (k / 40) * w, y = h * (0.25 + b * 0.12) + Math.sin(k * 0.35 + t * (0.5 + b * 0.2) + b) * h * 0.08 + Math.sin(k * 0.9 - t * 0.7) * h * 0.03; g.lineTo(x, y); }
    g.lineTo(w, h); g.closePath();
    const gr = g.createLinearGradient(0, h * 0.15, 0, h); gr.addColorStop(0, colors[b]); gr.addColorStop(0.6, clear(colors[b])); g.fillStyle = gr; g.globalAlpha = 0.55; g.fill();
  }
  g.restore(); g.globalAlpha = 1;
}
function synthGrid(g, w, h, t, color = '#ff4fd8') {
  const hor = h * 0.6; g.save(); g.strokeStyle = color; g.lineWidth = Math.max(1, Math.min(w, h) * 0.003); g.globalAlpha = 0.85;
  for (let k = -12; k <= 12; k++) { g.beginPath(); g.moveTo(w / 2 + k * w * 0.02, hor); g.lineTo(w / 2 + k * w * 0.16, h); g.stroke(); }
  for (let k = 0; k < 14; k++) { const q = ((k + (t * 0.8) % 1) / 14), y = hor + (h - hor) * q * q; g.globalAlpha = 0.85 * q + 0.1; g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
  g.restore(); g.globalAlpha = 1;
}
function waves(g, w, h, t, colors) {
  colors.forEach((c, b) => { g.fillStyle = c; g.beginPath(); g.moveTo(0, h);
    for (let k = 0; k <= 48; k++) { const x = (k / 48) * w; g.lineTo(x, h * (0.62 + b * 0.1) + Math.sin(k * 0.4 + t * (1 + b * 0.4) + b * 2) * h * 0.025); }
    g.lineTo(w, h); g.closePath(); g.fill(); });
}
function geoShapes(g, w, h, t, colors, n = 16) {
  const u = Math.min(w, h);
  for (let i = 0; i < n; i++) { const x = (rnd(i, 1) * w + t * u * 0.02 * (rnd(i, 2) - 0.5) * 3 + w) % w, y = (rnd(i, 3) * h + Math.sin(t * 0.6 + i) * u * 0.03), s = u * (0.03 + rnd(i, 4) * 0.05);
    g.save(); g.translate(x, y); g.rotate(t * (rnd(i, 5) - 0.5) + i); g.strokeStyle = g.fillStyle = colors[i % colors.length]; g.lineWidth = Math.max(2, s * 0.18); g.globalAlpha = 0.8;
    const k = i % 4; g.beginPath(); if (k === 0) g.arc(0, 0, s * 0.6, 0, TAU); else if (k === 1) { g.moveTo(0, -s * 0.7); g.lineTo(s * 0.6, s * 0.45); g.lineTo(-s * 0.6, s * 0.45); g.closePath(); } else if (k === 2) g.rect(-s * 0.5, -s * 0.5, s, s); else { g.moveTo(-s * 0.7, 0); g.lineTo(s * 0.7, 0); g.moveTo(0, -s * 0.7); g.lineTo(0, s * 0.7); }
    if (k === 3 || i % 3 === 0) g.stroke(); else g.fill(); g.restore(); }
  g.globalAlpha = 1;
}
function stripes(g, w, h, t, a, b) {
  g.fillStyle = a; g.fillRect(0, 0, w, h); const u = Math.min(w, h), st = u * 0.08, off = (t * u * 0.05) % (st * 2);
  g.save(); g.fillStyle = b; g.translate(w / 2, h / 2); g.rotate(-Math.PI / 5); const R = Math.hypot(w, h);
  for (let x = -R - off; x < R; x += st * 2) g.fillRect(x, -R, st, R * 2); g.restore();
}
function lightningFlash(g, w, h, t) {
  const P = 3.2, ph = (t % P) / P, c = Math.floor(t / P); if (ph > 0.12) return;
  const a = ph < 0.04 ? 1 : ph < 0.07 ? 0.3 : 0.8; g.fillStyle = `rgba(220,230,255,${0.25 * a})`; g.fillRect(0, 0, w, h);
  let x = (0.2 + rnd(c, 1) * 0.6) * w, y = 0; g.strokeStyle = `rgba(255,255,255,${a})`; g.lineWidth = Math.max(2, Math.min(w, h) * 0.006); g.beginPath(); g.moveTo(x, y);
  for (let k = 1; k <= 9; k++) { x += (rnd(c * 13 + k, 2) - 0.5) * w * 0.08; y = (k / 9) * h * 0.7; g.lineTo(x, y); } g.stroke();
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
  aurora: {
    name: 'Aurora night sky', emoji: '🌌', words: ['Under the Northern Lights', 'A night to remember'],
    bg(g, w, h, t) { gradient(g, w, h, ['#020617', '#0b1d3a', '#062a2a'], 90); twinkles(g, w, h, t, 50, '#ffffff', 0.006, 19, [0, 0, 1, 0.6]); auroraBands(g, w, h, t, ['#34d399', '#22d3ee', '#a78bfa']); },
    overlay(g, w, h, t) { shootingStars(g, w, h, t, 3); twinkles(g, w, h, t, 20, '#e0f2fe', 0.01, 23, [0, 0, 1, 0.5]); },
    title: { font: 'Cinzel Decorative', color: '#ecfeff', stroke: '#000000', strokeWidth: 0, shadow: 24, shadowColor: '#22d3ee88', weight: 700, letterSpacing: 3 },
    sub: { font: 'Montserrat', color: '#a7f3d0', weight: 600, letterSpacing: 4 },
  },
  galaxy: {
    name: 'Galaxy & space', emoji: '🪐', words: ['To the Stars', 'Explore the universe'],
    bg(g, w, h, t) { gradient(g, w, h, ['#05010f', '#1a0b3d', '#000000'], 120); radialGlow(g, w * 0.3, h * 0.4, Math.min(w, h) * 0.5, 'rgba(147,51,234,0.35)'); radialGlow(g, w * 0.75, h * 0.6, Math.min(w, h) * 0.45, 'rgba(14,165,233,0.3)'); twinkles(g, w, h, t, 90, '#ffffff', 0.005, 29); },
    overlay(g, w, h, t) { shootingStars(g, w, h, t, 5); },
    title: { font: 'Orbitron', color: '#e0e7ff', stroke: '#000000', strokeWidth: 0, shadow: 26, shadowColor: '#818cf8aa', weight: 700, letterSpacing: 6 },
    sub: { font: 'Montserrat', color: '#c7d2fe', weight: 500, letterSpacing: 5 },
  },
  synthwave: {
    name: 'Retro synthwave', emoji: '🌆', words: ['RETRO NIGHTS', 'Press play'],
    bg(g, w, h, t) { gradient(g, w, h, ['#12002e', '#3b0764', '#be185d'], 90); const r = Math.min(w, h) * 0.22; const gr = g.createLinearGradient(0, h * 0.6 - r * 2, 0, h * 0.6); gr.addColorStop(0, '#fde047'); gr.addColorStop(1, '#f43f5e'); g.fillStyle = gr; g.beginPath(); g.arc(w / 2, h * 0.6, r, Math.PI, 0); g.fill(); g.fillStyle = '#12002e'; g.fillRect(0, h * 0.6, w, h * 0.4); synthGrid(g, w, h, t); },
    overlay(g, w, h, t) { twinkles(g, w, h, t, 24, '#f0abfc', 0.008, 31, [0, 0, 1, 0.45]); },
    title: { font: 'Monoton', color: '#f0abfc', stroke: '#000000', strokeWidth: 0, shadow: 30, shadowColor: '#ff4fd8', weight: 400, letterSpacing: 4 },
    sub: { font: 'Audiowide', color: '#67e8f9', weight: 400, letterSpacing: 4 },
  },
  pastel: {
    name: 'Pastel dream (moving)', emoji: '🫧', words: ['Hello there', 'Soft and sweet'],
    bg(g, w, h, t) { gradient(g, w, h, ['#fdf2f8', '#ede9fe', '#e0f2fe'], 120); blobs(g, w, h, t, ['#fbcfe8', '#c4b5fd', '#a5f3fc', '#fde68a']); },
    overlay(g, w, h, t) { bubbles(g, w, h, t, 16); },
    title: { font: 'Quicksand', color: '#7c3aed', stroke: '#ffffff', strokeWidth: 6, shadow: 8, shadowColor: '#00000022', weight: 700 },
    sub: { font: 'Quicksand', color: '#db2777', weight: 600 },
  },
  ocean: {
    name: 'Ocean waves', emoji: '🌊', words: ['Ocean Dreams', 'Salt in the air'],
    bg(g, w, h, t) { gradient(g, w, h, ['#7dd3fc', '#bae6fd', '#fef3c7'], 90); radialGlow(g, w * 0.5, h * 0.5, Math.min(w, h) * 0.18, 'rgba(255,237,160,1)'); waves(g, w, h, t, ['#38bdf8cc', '#0ea5e9dd', '#0369a1']); },
    overlay(g, w, h, t) { bubbles(g, w, h, t, 14); },
    title: { font: 'Pacifico', color: '#ffffff', stroke: '#0369a1', strokeWidth: 6, shadow: 12, weight: 400 },
    sub: { font: 'Fredoka', color: '#075985', weight: 700, stroke: '#ffffff', strokeWidth: 4 },
  },
  autumn: {
    name: 'Autumn leaves', emoji: '🍂', words: ['Hello Autumn', 'Cozy days ahead'],
    bg(g, w, h, t) { gradient(g, w, h, ['#7c2d12', '#c2410c', '#f59e0b'], 110); radialGlow(g, w / 2, h * 0.45, Math.min(w, h) * 0.55, 'rgba(255,220,150,0.35)'); },
    overlay(g, w, h, t) { particles(g, w, h, t, 34, { speed: 0.06, size: 0.028, sway: 0.05, seed: 41 }, leaf(['#ea580c', '#f59e0b', '#b91c1c', '#facc15'])); },
    title: { font: 'Kaushan Script', color: '#fff7ed', stroke: '#7c2d12', strokeWidth: 5, shadow: 14, weight: 400 },
    sub: { font: 'Montserrat', color: '#ffedd5', weight: 600, letterSpacing: 3 },
  },
  sakura: {
    name: 'Cherry blossom', emoji: '🌸', words: ['Spring is here', 'Bloom where you are'],
    bg(g, w, h, t) { gradient(g, w, h, ['#fff1f2', '#fce7f3', '#e0f2fe'], 100); },
    overlay(g, w, h, t) { particles(g, w, h, t, 40, { speed: 0.05, size: 0.02, sway: 0.05, seed: 43 }, petal('#f9a8d4')); particles(g, w, h, t, 20, { speed: 0.04, size: 0.016, sway: 0.04, seed: 47 }, petal('#fbcfe8')); },
    title: { font: 'Great Vibes', color: '#be185d', stroke: '#ffffff', strokeWidth: 4, shadow: 6, shadowColor: '#00000022', weight: 400 },
    sub: { font: 'Montserrat', color: '#9d174d', weight: 500, letterSpacing: 4 },
  },
  lanterns: {
    name: 'Floating lanterns', emoji: '🏮', words: ['Make a Wish', 'Light up the night'],
    bg(g, w, h, t) { gradient(g, w, h, ['#0b1026', '#1e1b4b', '#3b1d5a'], 90); twinkles(g, w, h, t, 40, '#fff7d6', 0.006, 51, [0, 0, 1, 0.5]); },
    overlay(g, w, h, t) { particles(g, w, h, t, 18, { speed: 0.04, size: 0.035, dir: -1, sway: 0.02, seed: 53 }, lantern); },
    title: { font: 'Cinzel', color: '#fde68a', stroke: '#000000', strokeWidth: 0, shadow: 24, shadowColor: '#f59e0b88', weight: 700, letterSpacing: 4 },
    sub: { font: 'Montserrat', color: '#fef3c7', weight: 500, letterSpacing: 4 },
  },
  geometric: {
    name: 'Fun geometric shapes', emoji: '🔷', words: ['LET’S GO!', 'Something new'],
    bg(g, w, h, t) { gradient(g, w, h, ['#fef9c3', '#fde68a', '#fdba74'], 135); geoShapes(g, w, h, t, ['#ef4444', '#3b82f6', '#22c55e', '#a855f7', '#111827']); },
    overlay(g, w, h, t) { geoShapes(g, w, h, t + 50, ['#ffffff', '#111827'], 6); },
    title: { font: 'Dela Gothic One', color: '#111827', stroke: '#ffffff', strokeWidth: 8, shadow: 0, weight: 400 },
    sub: { font: 'Poppins', color: '#1d4ed8', weight: 700, stroke: '#ffffff', strokeWidth: 4 },
  },
  sale: {
    name: 'Sale & promo stripes', emoji: '🏷', words: ['BIG SALE', 'Up to 50% off'],
    bg(g, w, h, t) { stripes(g, w, h, t, '#facc15', '#fde047'); radialGlow(g, w / 2, h / 2, Math.min(w, h) * 0.5, 'rgba(255,255,255,0.5)'); },
    overlay(g, w, h, t) { particles(g, w, h, t, 40, { speed: 0.12, size: 0.012, seed: 57 }, confettiPiece(['#ef4444', '#111827', '#ffffff', '#2563eb'])); },
    title: { font: 'Anton', color: '#dc2626', stroke: '#111827', strokeWidth: 6, shadow: 0, weight: 400, letterSpacing: 4 },
    sub: { font: 'Poppins', color: '#111827', weight: 800 },
  },
  storm: {
    name: 'Stormy night', emoji: '⛈', words: ['The Storm', 'Something is coming'],
    bg(g, w, h, t) { gradient(g, w, h, ['#0f172a', '#1e293b', '#334155'], 90); clouds(g, w, h, t, 'rgba(71,85,105,0.85)'); },
    overlay(g, w, h, t) { decor(g, 'rain', w, h, t, 1); lightningFlash(g, w, h, t); },
    title: { font: 'Creepster', color: '#e2e8f0', stroke: '#000000', strokeWidth: 4, shadow: 20, shadowColor: '#000000cc', weight: 400, letterSpacing: 3 },
    sub: { font: 'Montserrat', color: '#94a3b8', weight: 600, letterSpacing: 4 },
  },
  garden: {
    name: 'Butterfly garden', emoji: '🦋', words: ['Spread Your Wings', 'A beautiful day'],
    bg(g, w, h, t) { gradient(g, w, h, ['#ecfccb', '#d9f99d', '#bbf7d0'], 100); cornerFlowers(g, w, h, t, ['#f472b6', '#fbbf24', '#a78bfa', '#fb7185']); },
    overlay(g, w, h, t) { particles(g, w, h, t, 10, { speed: 0.03, size: 0.04, dir: -1, sway: 0.08, seed: 59 }, butterfly(['#f472b6', '#60a5fa', '#fbbf24', '#a78bfa'])); },
    title: { font: 'Dancing Script', color: '#166534', stroke: '#ffffff', strokeWidth: 6, shadow: 8, shadowColor: '#00000022', weight: 700 },
    sub: { font: 'Fredoka', color: '#be185d', weight: 600, stroke: '#ffffff', strokeWidth: 4 },
  },
};


// categories for the theme picker, then the Christmas / holiday themes and generated backgrounds
const CATS = { christmas: 'Christmas', newyear: 'Holidays', birthday: 'Celebrations', valentine: 'Love & family', wedding: 'Love & family', graduation: 'Celebrations', halloween: 'Holidays', fiesta: 'Celebrations', flowers: 'Love & family', summer: 'Nature & seasons', baby: 'Love & family', gold: 'Elegant', aurora: 'Night & space', galaxy: 'Night & space', synthwave: 'Night & space', pastel: 'Modern & fun', ocean: 'Nature & seasons', autumn: 'Nature & seasons', sakura: 'Nature & seasons', lanterns: 'Night & space', geometric: 'Modern & fun', sale: 'Modern & fun', storm: 'Night & space', garden: 'Nature & seasons' };
for (const [k, c] of Object.entries(CATS)) if (THEMES[k]) THEMES[k].cat = c;
{
  const { themes, generated } = moreThemes({ gradient, radialGlow, particles, snowflake, twinkles, star, heart, petal, confettiPiece, balloons, fireworks, sunRays, clouds, pattern, decor, stringLights, goldFrame, pumpkin, stripes, blobs, geoShapes, shootingStars, leaf, auroraBands, waves, synthGrid, bubbles, clear });
  Object.assign(THEMES, themes, generated);
}
export const THEME_CATS = ['Christmas', 'Holidays', 'Celebrations', 'Love & family', 'Nature & seasons', 'Night & space', 'Modern & fun', 'Elegant', 'More backgrounds'];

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
    case 'leaves': particles(g, w, h, t, N(30), { speed: 0.06, size: 0.026, sway: 0.05, seed: 41 }, leaf(['#ea580c', '#f59e0b', '#b91c1c', '#facc15'])); break;
    case 'sakura': particles(g, w, h, t, N(40), { speed: 0.05, size: 0.02, sway: 0.05, seed: 43 }, petal('#f9a8d4')); break;
    case 'balloons': balloons(g, w, h, t, ['#ff6b6b', '#ffd43b', '#51cf66', '#339af0', '#cc5de8', '#ff922b'], N(9)); break;
    case 'butterflies': particles(g, w, h, t, N(10), { speed: 0.03, size: 0.04, dir: -1, sway: 0.08, seed: 59 }, butterfly(['#f472b6', '#60a5fa', '#fbbf24', '#a78bfa'])); break;
    case 'shootingStars': shootingStars(g, w, h, t, N(5)); break;
    case 'lanterns': particles(g, w, h, t, N(14), { speed: 0.04, size: 0.032, dir: -1, sway: 0.02, seed: 53 }, lantern); break;
    case 'glitter': for (let i = 0; i < N(120); i++) { const a = Math.pow(Math.max(0, Math.sin(t * (3 + rnd(i, 81) * 4) + i * 1.7)), 6); if (a < 0.05) continue; sparkle(g, rnd(i, 82) * w, rnd(i, 83) * h, u * 0.012 * (0.4 + rnd(i, 84)), ['#ffffff', '#ffe066', '#ffc9e0', '#a5d8ff'][i % 4], a); } break;
    case 'lightning': lightningFlash(g, w, h, t); break;
    case 'sunbeams': { g.save(); g.globalCompositeOperation = 'screen'; sunRays(g, w, h, t, w * 0.85, -h * 0.1, 'rgba(255,240,190,0.14)'); radialGlow(g, w * 0.85, 0, u * 0.35, 'rgba(255,236,170,0.55)'); g.restore(); break; }
    case 'rain': {
      g.save(); g.strokeStyle = 'rgba(200,220,255,0.55)'; g.lineCap = 'round';
      for (let i = 0; i < N(120); i++) { const len = u * (0.03 + 0.03 * rnd(i, 71)), sp = h * (1.6 + rnd(i, 72)), y = (rnd(i, 73) * (h + len) + t * sp) % (h + len) - len, x = (rnd(i, 74) * (w + h * 0.2) - y * 0.15); g.lineWidth = Math.max(1, u * 0.0015 * (1 + rnd(i, 75))); g.beginPath(); g.moveTo(x, y); g.lineTo(x - len * 0.15, y + len); g.stroke(); }
      g.restore(); break;
    }
  }
}
