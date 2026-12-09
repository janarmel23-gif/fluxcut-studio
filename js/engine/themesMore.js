// More themes: Christmas, holidays and occasions, plus generated backgrounds (style × palette).
// Registered into THEMES by themes.js; drawn with the same building blocks.
import { hash } from '../core/util.js';

const TAU = Math.PI * 2;
const rnd = (i, k = 0) => hash(i * 12.9898 + k * 78.233);

/** B = building blocks passed in by themes.js. Returns { themes, generated }. */
export function moreThemes(B) {
  const { gradient, radialGlow, particles, snowflake, twinkles, star, heart, petal, confettiPiece, balloons, fireworks, sunRays, clouds, pattern, decor, stringLights, goldFrame, pumpkin, stripes, blobs, geoShapes, shootingStars, leaf, auroraBands, waves, synthGrid, bubbles, clear } = B;

  function moon(g, x, y, r, glow = 'rgba(255,248,220,0.35)') { radialGlow(g, x, y, r * 3, glow); g.fillStyle = '#fff8e1'; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); g.fillStyle = 'rgba(0,0,0,0.06)'; g.beginPath(); g.arc(x - r * 0.3, y - r * 0.2, r * 0.22, 0, TAU); g.arc(x + r * 0.35, y + r * 0.3, r * 0.15, 0, TAU); g.fill(); }
  function village(g, w, h, t, color = '#0b1630', lit = '#ffd27a') {
    const u = Math.min(w, h), base = h * 0.86; g.fillStyle = color; g.fillRect(0, base, w, h - base);
    for (let i = 0; i < 12; i++) {
      const bw = u * (0.09 + rnd(i, 61) * 0.07), x = (i / 12) * w + rnd(i, 62) * w * 0.03, bh = u * (0.08 + rnd(i, 63) * 0.12), y = base - bh;
      g.fillStyle = color; g.fillRect(x, y, bw, bh + 1); g.beginPath(); g.moveTo(x - bw * 0.1, y); g.lineTo(x + bw / 2, y - bw * 0.45); g.lineTo(x + bw * 1.1, y); g.fill();
      for (let k = 0; k < 2; k++) { g.fillStyle = lit; g.globalAlpha = 0.6 + 0.4 * Math.sin(t * (1 + rnd(i, 64)) + i + k); g.fillRect(x + bw * (0.2 + k * 0.4), y + bh * 0.3, bw * 0.2, bh * 0.22); g.globalAlpha = 1; }
    }
    g.fillStyle = '#f1f5ff'; g.beginPath(); g.moveTo(0, base); for (let x = 0; x <= w; x += w / 30) g.lineTo(x, base - Math.sin((x / w) * 9) * u * 0.008 - u * 0.01); g.lineTo(w, h); g.lineTo(0, h); g.fill();
  }
  function xmasTree(g, x, y, s, t, i = 0) {
    g.fillStyle = '#6b3e1f'; g.fillRect(x - s * 0.08, y, s * 0.16, s * 0.18);
    for (let k = 0; k < 3; k++) { const ty = y - k * s * 0.32, tw = s * (0.55 - k * 0.12); g.fillStyle = ['#14532d', '#166534', '#15803d'][k]; g.beginPath(); g.moveTo(x - tw, ty); g.lineTo(x, ty - s * 0.5); g.lineTo(x + tw, ty); g.fill(); }
    const cols = ['#ef4444', '#facc15', '#60a5fa', '#f472b6', '#ffffff'];
    for (let k = 0; k < 9; k++) { const a = 0.5 + 0.5 * Math.sin(t * 3 + k * 1.7 + i), f = rnd(k + i * 9, 71), yy = y - s * (0.08 + f * 0.85), half = s * 0.55 * (1 - f * 0.85); g.globalAlpha = 0.5 + a * 0.5; g.fillStyle = cols[k % 5]; g.beginPath(); g.arc(x + (rnd(k + i * 9, 72) - 0.5) * half * 1.4, yy, s * 0.035, 0, TAU); g.fill(); }
    g.globalAlpha = 1; star(g, x, y - s * 1.12, s * 0.09, '#ffd43b', 5, 0.45, -Math.PI / 2 + Math.sin(t * 2 + i) * 0.1);
  }
  function bauble(g, x, r, color, t, i) {
    const sw = Math.sin(t * 1.4 + i) * 0.12, L = r * (2 + rnd(i, 81) * 3); g.save(); g.translate(x, 0); g.rotate(sw);
    g.strokeStyle = '#d4af37'; g.lineWidth = Math.max(1, r * 0.05); g.beginPath(); g.moveTo(0, 0); g.lineTo(0, L); g.stroke();
    const cy = L + r, gr = g.createRadialGradient(-r * 0.35, cy - r * 0.35, r * 0.1, 0, cy, r); gr.addColorStop(0, '#ffffffcc'); gr.addColorStop(0.25, color); gr.addColorStop(1, color);
    g.fillStyle = gr; g.beginPath(); g.arc(0, cy, r, 0, TAU); g.fill(); g.fillStyle = '#d4af37'; g.fillRect(-r * 0.22, cy - r * 1.12, r * 0.44, r * 0.2); g.restore();
  }
  function parol(g, x, y, r, colors, t, i) {
    const glow = 0.75 + 0.25 * Math.sin(t * 3 + i * 1.3); radialGlow(g, x, y, r * 2.4, colors[0], 0.35 * glow);
    g.save(); g.translate(x, y); g.rotate(Math.sin(t * 1.1 + i) * 0.08);
    star(g, 0, 0, r, colors[0], 5, 0.45); star(g, 0, 0, r * 0.62, colors[1], 5, 0.45); g.fillStyle = '#fff8dc'; g.globalAlpha = glow; g.beginPath(); g.arc(0, 0, r * 0.18, 0, TAU); g.fill(); g.globalAlpha = 1;
    g.strokeStyle = colors[2] || colors[1]; g.lineWidth = Math.max(1, r * 0.06);
    for (let k = 0; k < 2; k++) { g.beginPath(); g.moveTo(-r * 0.25 + k * r * 0.5, r * 0.55); for (let s = 1; s <= 8; s++) g.lineTo(-r * 0.25 + k * r * 0.5 + Math.sin(t * 3 + s + k) * r * 0.08, r * 0.55 + s * r * 0.14); g.stroke(); }
    g.restore();
  }
  function holly(g, x, y, s, rot) {
    g.save(); g.translate(x, y); g.rotate(rot); g.fillStyle = '#15803d';
    for (const a of [-0.5, 0.5, 1.6]) { g.save(); g.rotate(a); g.beginPath(); g.moveTo(0, 0); for (let k = 0; k <= 6; k++) g.lineTo((k / 6) * s, (k % 2 ? -1 : -0.55) * s * 0.28); for (let k = 6; k >= 0; k--) g.lineTo((k / 6) * s, (k % 2 ? 1 : 0.55) * s * 0.28); g.fill(); g.restore(); }
    g.fillStyle = '#dc2626'; for (const [bx, by] of [[0, -s * 0.1], [s * 0.12, s * 0.05], [-s * 0.1, s * 0.07]]) { g.beginPath(); g.arc(bx, by, s * 0.1, 0, TAU); g.fill(); }
    g.restore();
  }
  function nordicRow(g, w, y, s, a, b, t) {
    g.fillStyle = a; g.fillRect(0, y - s, w, s * 2); g.fillStyle = b;
    for (let x = -s * 2 + (((t * s * 0.3) % (s * 2)) + s * 2) % (s * 2); x < w + s; x += s * 2) { g.beginPath(); g.moveTo(x, y + s * 0.6); g.lineTo(x + s, y - s * 0.6); g.lineTo(x + s * 2, y + s * 0.6); g.lineTo(x + s * 1.6, y + s * 0.6); g.lineTo(x + s, y - s * 0.05); g.lineTo(x + s * 0.4, y + s * 0.6); g.fill(); }
  }
  function egg(g, x, y, s, colors, i, t) {
    g.save(); g.translate(x, y); g.rotate(Math.sin(t * 1.5 + i) * 0.15); g.beginPath(); g.ellipse(0, 0, s * 0.7, s, 0, 0, TAU); g.fillStyle = colors[i % colors.length]; g.fill(); g.clip();
    g.fillStyle = colors[(i + 2) % colors.length]; for (let k = -1; k <= 1; k++) g.fillRect(-s, k * s * 0.5 - s * 0.08, s * 2, s * 0.16);
    g.fillStyle = '#ffffffaa'; for (let k = 0; k < 4; k++) { g.beginPath(); g.arc(-s * 0.45 + k * s * 0.3, -s * 0.25, s * 0.06, 0, TAU); g.fill(); } g.restore();
  }
  function crescent(g, x, y, r, color = '#fde68a') { radialGlow(g, x, y, r * 2.8, 'rgba(253,230,138,0.3)'); g.save(); g.fillStyle = color; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); g.globalCompositeOperation = 'destination-out'; g.beginPath(); g.arc(x + r * 0.45, y - r * 0.15, r * 0.88, 0, TAU); g.fill(); g.restore(); }
  function hangingLanterns(g, w, h, t, color = '#fbbf24', n = 7) {
    const u = Math.min(w, h);
    for (let i = 0; i < n; i++) {
      const x = ((i + 0.5) / n) * w, L = h * (0.08 + rnd(i, 91) * 0.15), s = u * 0.035, fl = 0.8 + 0.2 * Math.sin(t * 6 + i * 2);
      g.save(); g.translate(x, 0); g.rotate(Math.sin(t * 1.2 + i) * 0.06); g.strokeStyle = '#fde68a88'; g.lineWidth = Math.max(1, u * 0.002); g.beginPath(); g.moveTo(0, 0); g.lineTo(0, L); g.stroke();
      radialGlow(g, 0, L + s, s * 2.5, `rgba(251,191,36,${0.4 * fl})`); g.fillStyle = color; g.beginPath(); g.moveTo(-s * 0.5, L); g.lineTo(s * 0.5, L); g.lineTo(s * 0.7, L + s); g.lineTo(s * 0.5, L + s * 2); g.lineTo(-s * 0.5, L + s * 2); g.lineTo(-s * 0.7, L + s); g.closePath(); g.fill();
      g.fillStyle = `rgba(255,251,235,${fl})`; g.fillRect(-s * 0.25, L + s * 0.6, s * 0.5, s * 0.8); g.restore();
    }
  }
  function diyas(g, w, h, t, n = 9) {
    const u = Math.min(w, h), y = h * 0.9;
    for (let i = 0; i < n; i++) {
      const x = ((i + 0.5) / n) * w, s = u * 0.04, fl = Math.sin(t * 9 + i * 2) * 0.12;
      radialGlow(g, x, y - s * 0.9, s * 2.6, 'rgba(255,170,40,0.45)'); g.fillStyle = '#b45309'; g.beginPath(); g.ellipse(x, y, s, s * 0.4, 0, 0, Math.PI); g.fill(); g.fillStyle = '#f59e0b'; g.beginPath(); g.ellipse(x, y, s, s * 0.18, 0, 0, TAU); g.fill();
      g.save(); g.translate(x, y - s * 0.15); g.rotate(fl); const gr = g.createRadialGradient(0, -s * 0.5, 0, 0, -s * 0.5, s * 0.6); gr.addColorStop(0, '#fffbeb'); gr.addColorStop(0.5, '#fbbf24'); gr.addColorStop(1, 'rgba(234,88,12,0)'); g.fillStyle = gr; g.beginPath(); g.moveTo(0, -s * 1.2); g.quadraticCurveTo(s * 0.35, -s * 0.4, 0, 0); g.quadraticCurveTo(-s * 0.35, -s * 0.4, 0, -s * 1.2); g.fill(); g.restore();
    }
  }
  function rangoli(g, x, y, r, colors, t) { g.save(); g.translate(x, y); g.rotate(t * 0.1); for (let ring = 3; ring >= 1; ring--) { g.fillStyle = colors[ring % colors.length]; for (let k = 0; k < 8 * ring; k++) { g.save(); g.rotate((k / (8 * ring)) * TAU); g.beginPath(); g.ellipse(0, -r * ring * 0.3, r * 0.09 * ring, r * 0.1 * ring, 0, 0, TAU); g.fill(); g.restore(); } } g.fillStyle = colors[0]; g.beginPath(); g.arc(0, 0, r * 0.15, 0, TAU); g.fill(); g.restore(); }
  function shamrock(g, x, y, s, color = '#22c55e') { for (const a of [0, TAU / 3, (2 * TAU) / 3]) heart(g, x + Math.sin(a) * s * 0.4, y - Math.cos(a) * s * 0.4, s * 0.75, color); g.strokeStyle = color; g.lineWidth = Math.max(1, s * 0.1); g.beginPath(); g.moveTo(x, y + s * 0.2); g.quadraticCurveTo(x + s * 0.2, y + s * 0.7, x + s * 0.35, y + s * 0.9); g.stroke(); }
  function chalkDoodles(g, w, h, t) {
    const u = Math.min(w, h); g.strokeStyle = 'rgba(255,255,255,0.5)'; g.lineWidth = Math.max(1, u * 0.003); g.lineCap = 'round';
    for (let i = 0; i < 10; i++) {
      const x = rnd(i, 101) * w, y = rnd(i, 102) * h, s = u * (0.03 + rnd(i, 103) * 0.03); g.save(); g.translate(x, y); g.rotate(Math.sin(t * 0.5 + i) * 0.1); g.beginPath();
      switch (i % 5) {
        case 0: for (let k = 0; k < 10; k++) { const a = (k / 10) * TAU - Math.PI / 2, rr = k % 2 ? s * 0.45 : s; g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); } g.closePath(); break;
        case 1: g.arc(0, 0, s * 0.7, 0, TAU); g.moveTo(-s, 0); g.lineTo(s, 0); break;
        case 2: g.moveTo(-s, s * 0.5); g.lineTo(0, -s * 0.6); g.lineTo(s, s * 0.5); g.closePath(); break;
        case 3: g.moveTo(-s, 0); g.lineTo(s, 0); g.moveTo(0, -s); g.lineTo(0, s); break;
        default: g.rect(-s * 0.6, -s * 0.8, s * 1.2, s * 1.6); g.moveTo(-s * 0.4, -s * 0.3); g.lineTo(s * 0.4, -s * 0.3); g.moveTo(-s * 0.4, s * 0.1); g.lineTo(s * 0.4, s * 0.1);
      }
      g.stroke(); g.restore();
    }
  }
  function planePath(g, w, h, t) {
    const u = Math.min(w, h), q = (t % 8) / 8, bx = (s) => [w * (0.05 + 0.9 * s), h * (0.7 - Math.sin(s * Math.PI) * 0.45)];
    g.setLineDash([u * 0.015, u * 0.015]); g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = Math.max(1, u * 0.004);
    g.beginPath(); for (let s = 0; s <= q; s += 0.01) { const [x, y] = bx(s); s ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); g.setLineDash([]);
    const [x, y] = bx(q), [x2, y2] = bx(Math.min(1, q + 0.01)), s = u * 0.035; g.save(); g.translate(x, y); g.rotate(Math.atan2(y2 - y, x2 - x)); g.fillStyle = '#ffffff';
    g.beginPath(); g.moveTo(s, 0); g.lineTo(-s * 0.6, -s * 0.18); g.lineTo(-s * 0.6, s * 0.18); g.closePath(); g.fill(); g.beginPath(); g.moveTo(s * 0.1, 0); g.lineTo(-s * 0.3, -s * 0.7); g.lineTo(-s * 0.1, 0); g.lineTo(-s * 0.3, s * 0.7); g.closePath(); g.fill(); g.restore();
  }
  function rainbowArcs(g, w, h, t) { const u = Math.min(w, h); ['#ef4444', '#f97316', '#facc15', '#22c55e', '#3b82f6', '#8b5cf6'].forEach((c, k) => { g.strokeStyle = c; g.lineWidth = u * 0.035; g.beginPath(); g.arc(w / 2, h * 1.05, u * (0.75 - k * 0.035) + Math.sin(t + k) * u * 0.004, Math.PI, 0); g.stroke(); }); }
  function stadium(g, w, h, t) {
    gradient(g, w, h, ['#020617', '#0f172a', '#14532d'], 90); const u = Math.min(w, h);
    for (const x of [w * 0.12, w * 0.88]) { radialGlow(g, x, h * 0.12, u * 0.35, 'rgba(255,255,255,0.35)', 0.8 + 0.2 * Math.sin(t * 2 + x)); g.fillStyle = 'rgba(255,255,255,0.05)'; g.beginPath(); g.moveTo(x, h * 0.12); g.lineTo(w / 2 - u * 0.3, h); g.lineTo(w / 2 + u * 0.3, h); g.fill(); }
    g.fillStyle = '#166534'; g.fillRect(0, h * 0.72, w, h * 0.28); g.strokeStyle = 'rgba(255,255,255,0.6)'; g.lineWidth = Math.max(1, u * 0.004); g.beginPath(); g.moveTo(w / 2, h * 0.72); g.lineTo(w / 2, h); g.stroke(); g.beginPath(); g.ellipse(w / 2, h * 0.86, u * 0.14, u * 0.06, 0, 0, TAU); g.stroke();
  }
  const snow = (n, seed, size = 0.012) => (g, w, h, t) => particles(g, w, h, t, n, { speed: 0.08, size, sway: 0.02, seed }, snowflake);

  const themes = {
    snowyNight: { cat: 'Christmas', name: 'Snowy Christmas night', emoji: '🏘', words: ['Merry Christmas', 'Peace on earth'],
      bg(g, w, h, t) { gradient(g, w, h, ['#0b1026', '#1e2a5a', '#3b4a8a'], 90); twinkles(g, w, h, t, 40, '#ffffff', 0.006, 111, [0, 0, 1, 0.55]); moon(g, w * 0.8, h * 0.2, Math.min(w, h) * 0.07); village(g, w, h, t); },
      overlay: snow(80, 112),
      title: { font: 'Mountains of Christmas', color: '#ffffff', stroke: '#1e2a5a', strokeWidth: 4, shadow: 20, shadowColor: '#93c5fd88', weight: 700 }, sub: { font: 'Montserrat', color: '#dbeafe', weight: 600, letterSpacing: 4 } },
    xmasLights: { cat: 'Christmas', name: 'Christmas lights', emoji: '💡', words: ['Happy Holidays', 'Warm wishes to you'],
      bg(g, w, h, t) { gradient(g, w, h, ['#1a0505', '#450a0a', '#052e16'], 110); decor(g, 'bokeh', w, h, t, 1.2); },
      overlay(g, w, h, t) { stringLights(g, w, h, t, ['#ef4444', '#facc15', '#22c55e', '#60a5fa', '#f472b6']); stringLights(g, w, h, t + 2, ['#facc15', '#ef4444', '#60a5fa', '#22c55e'], { y0: 0.9, sag: -0.05, n: 16 }); },
      title: { font: 'Lobster', color: '#fef3c7', stroke: '#7f1d1d', strokeWidth: 5, shadow: 22, shadowColor: '#facc1588', weight: 400 }, sub: { font: 'Montserrat', color: '#fde68a', weight: 600, letterSpacing: 3 } },
    candyCane: { cat: 'Christmas', name: 'Candy cane stripes', emoji: '🍭', words: ['Sweet Christmas', 'Ho ho ho!'],
      bg(g, w, h, t) { stripes(g, w, h, t * 0.5, '#ffffff', '#dc2626'); radialGlow(g, w / 2, h / 2, Math.min(w, h) * 0.45, 'rgba(255,255,255,0.85)'); },
      overlay: snow(50, 113),
      title: { font: 'Luckiest Guy', color: '#dc2626', stroke: '#ffffff', strokeWidth: 8, shadow: 10, shadowColor: '#00000044', weight: 400 }, sub: { font: 'Fredoka', color: '#166534', weight: 700, stroke: '#ffffff', strokeWidth: 5 } },
    xmasTrees: { cat: 'Christmas', name: 'Christmas tree forest', emoji: '🎄', words: ['Merry & Bright', 'Season’s greetings'],
      bg(g, w, h, t) { gradient(g, w, h, ['#082f49', '#0c4a6e', '#bae6fd'], 90); const u = Math.min(w, h); g.fillStyle = '#f8fafc'; g.fillRect(0, h * 0.86, w, h * 0.14); for (let i = 0; i < 7; i++) xmasTree(g, (0.07 + i * 0.145) * w, h * 0.87, u * (0.16 + rnd(i, 114) * 0.1), t, i); },
      overlay: snow(70, 115),
      title: { font: 'Berkshire Swash', color: '#ffffff', stroke: '#14532d', strokeWidth: 5, shadow: 16, shadowColor: '#00000066', weight: 400 }, sub: { font: 'Fredoka', color: '#fef9c3', weight: 600 } },
    ornaments: { cat: 'Christmas', name: 'Gold & red ornaments', emoji: '🔴', words: ['Merry Christmas', 'and a Happy New Year'],
      bg(g, w, h, t) { gradient(g, w, h, ['#3f0d12', '#7f1d1d', '#3f0d12'], 120); radialGlow(g, w / 2, h * 0.55, Math.min(w, h) * 0.6, 'rgba(250,204,21,0.18)'); twinkles(g, w, h, t, 30, '#fde68a', 0.008, 116); },
      overlay(g, w, h, t) { const u = Math.min(w, h), cols = ['#facc15', '#dc2626', '#d4af37', '#ffffff', '#b91c1c']; for (let i = 0; i < 9; i++) bauble(g, ((i + 0.5) / 9) * w, u * (0.035 + rnd(i, 117) * 0.02), cols[i % 5], t, i); },
      title: { font: 'Playfair Display', color: '#fde68a', stroke: '#000000', strokeWidth: 0, shadow: 20, shadowColor: '#00000099', weight: 800, letterSpacing: 2 }, sub: { font: 'Montserrat', color: '#fef3c7', weight: 500, letterSpacing: 5 } },
    winterWonder: { cat: 'Christmas', name: 'Winter wonderland', emoji: '❄️', words: ['Winter Wonderland', 'Let it snow'],
      bg(g, w, h, t) { gradient(g, w, h, ['#e0f2fe', '#bae6fd', '#7dd3fc'], 100); radialGlow(g, w / 2, h / 2, Math.min(w, h) * 0.55, 'rgba(255,255,255,0.75)'); },
      overlay(g, w, h, t) { particles(g, w, h, t, 26, { speed: 0.05, size: 0.04, sway: 0.03, seed: 118 }, snowflake); twinkles(g, w, h, t, 30, '#ffffff', 0.014, 119); },
      title: { font: 'Cinzel Decorative', color: '#0c4a6e', stroke: '#ffffff', strokeWidth: 6, shadow: 10, shadowColor: '#0c4a6e44', weight: 700 }, sub: { font: 'Quicksand', color: '#075985', weight: 700 } },
    nordic: { cat: 'Christmas', name: 'Nordic sweater', emoji: '🧶', words: ['Cozy Christmas', 'Stay warm'],
      bg(g, w, h, t) { g.fillStyle = '#b91c1c'; g.fillRect(0, 0, w, h); const u = Math.min(w, h); pattern(g, w, h, t, '#ffffff', 'stars', 0.18); nordicRow(g, w, h * 0.1, u * 0.04, '#ffffff', '#b91c1c', t); nordicRow(g, w, h * 0.9, u * 0.04, '#ffffff', '#b91c1c', -t); },
      overlay: snow(40, 120),
      title: { font: 'Bungee', color: '#ffffff', stroke: '#7f1d1d', strokeWidth: 4, shadow: 10, weight: 400 }, sub: { font: 'Fredoka', color: '#fee2e2', weight: 700 } },
    hollyFrame: { cat: 'Christmas', name: 'Holly frame', emoji: '🌿', words: ['Season’s Greetings', 'From our home to yours'],
      bg(g, w, h, t) { gradient(g, w, h, ['#fffbeb', '#fef3c7', '#fde68a'], 100); },
      overlay(g, w, h, t) { const u = Math.min(w, h); goldFrame(g, w, h, t, '#b45309'); for (const [x, y, r] of [[0.07, 0.1, 0.6], [0.93, 0.1, 2.5], [0.07, 0.9, -0.6], [0.93, 0.9, 3.7]]) for (let k = 0; k < 3; k++) holly(g, x * w + (k - 1) * u * 0.05 * Math.cos(r), y * h + (k - 1) * u * 0.05 * Math.sin(r), u * 0.09, r + k * 0.6 + Math.sin(t + k) * 0.04); },
      title: { font: 'Great Vibes', color: '#991b1b', stroke: '#ffffff', strokeWidth: 0, shadow: 6, shadowColor: '#00000022', weight: 400 }, sub: { font: 'Montserrat', color: '#166534', weight: 600, letterSpacing: 4 } },
    parol: { cat: 'Christmas', name: 'Parol (Filipino star lanterns)', emoji: '⭐', words: ['Maligayang Pasko!', 'Merry Christmas'],
      bg(g, w, h, t) { gradient(g, w, h, ['#0b1026', '#1e1b4b', '#4c1d95'], 90); twinkles(g, w, h, t, 40, '#fff7d6', 0.006, 121); },
      overlay(g, w, h, t) { const u = Math.min(w, h), sets = [['#ef4444', '#facc15', '#ffffff'], ['#22c55e', '#facc15', '#ef4444'], ['#3b82f6', '#ffffff', '#facc15'], ['#f472b6', '#facc15', '#ffffff'], ['#facc15', '#ef4444', '#22c55e']]; for (let i = 0; i < 5; i++) { const x = ((i + 0.5) / 5) * w, y = h * (0.16 + (i % 2) * 0.1); g.strokeStyle = '#fde68a66'; g.lineWidth = Math.max(1, u * 0.002); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, y - u * 0.07); g.stroke(); parol(g, x, y, u * 0.075, sets[i], t, i); } },
      title: { font: 'Lobster', color: '#fde68a', stroke: '#7c2d12', strokeWidth: 5, shadow: 24, shadowColor: '#f59e0b88', weight: 400 }, sub: { font: 'Fredoka', color: '#ffffff', weight: 700 } },
    silentNight: { cat: 'Christmas', name: 'Silent night star', emoji: '🌟', words: ['O Holy Night', 'Joy to the world'],
      bg(g, w, h, t) { gradient(g, w, h, ['#020617', '#172554', '#1e3a8a'], 90); twinkles(g, w, h, t, 70, '#ffffff', 0.005, 122); const u = Math.min(w, h); sunRays(g, w, h, t, w * 0.5, h * 0.2, 'rgba(253,230,138,0.06)'); radialGlow(g, w * 0.5, h * 0.2, u * 0.2, 'rgba(253,230,138,0.8)'); star(g, w * 0.5, h * 0.2, u * 0.05, '#fffbeb', 4, 0.25); g.fillStyle = '#0b1026'; g.beginPath(); g.moveTo(0, h); for (let x = 0; x <= w; x += w / 20) g.lineTo(x, h * 0.82 - Math.sin((x / w) * 5) * h * 0.05); g.lineTo(w, h); g.fill(); },
      overlay(g, w, h, t) { shootingStars(g, w, h, t, 2, '253,230,138'); },
      title: { font: 'Cinzel', color: '#fef3c7', stroke: '#000000', strokeWidth: 0, shadow: 26, shadowColor: '#fde68a88', weight: 700, letterSpacing: 4 }, sub: { font: 'Montserrat', color: '#bfdbfe', weight: 500, letterSpacing: 5 } },
    santaRed: { cat: 'Christmas', name: 'Santa suit red', emoji: '🎅', words: ['Ho Ho Ho!', 'Santa is coming'],
      bg(g, w, h, t) { gradient(g, w, h, ['#991b1b', '#dc2626', '#991b1b'], 90); const u = Math.min(w, h); g.fillStyle = '#111827'; g.fillRect(0, h * 0.62, w, u * 0.09); g.fillStyle = '#facc15'; g.fillRect(w / 2 - u * 0.09, h * 0.62 - u * 0.015, u * 0.18, u * 0.12); g.fillStyle = '#111827'; g.fillRect(w / 2 - u * 0.055, h * 0.62 + u * 0.012, u * 0.11, u * 0.065); g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(0, h); for (let x = 0; x <= w; x += w / 24) g.lineTo(x, h * 0.88 + Math.sin((x / w) * 14 + t) * u * 0.02); g.lineTo(w, h); g.fill(); },
      overlay: snow(60, 123),
      title: { font: 'Luckiest Guy', color: '#ffffff', stroke: '#7f1d1d', strokeWidth: 6, shadow: 14, weight: 400 }, sub: { font: 'Fredoka', color: '#fef2f2', weight: 700 } },
    gingerbread: { cat: 'Christmas', name: 'Gingerbread & cookies', emoji: '🍪', words: ['Merry Christmas', 'Baked with love'],
      bg(g, w, h, t) { gradient(g, w, h, ['#92400e', '#b45309', '#78350f'], 110); pattern(g, w, h, t, '#fef3c7', 'hearts', 0.16); },
      overlay(g, w, h, t) { particles(g, w, h, t, 18, { speed: 0.05, size: 0.03, sway: 0.03, seed: 131 }, (g2, x, y, s, i, tt) => { g2.save(); g2.translate(x, y); g2.rotate(tt * 0.5 + i); star(g2, 0, 0, s, '#d97706', 5, 0.5); g2.strokeStyle = '#ffffff'; g2.lineWidth = Math.max(1, s * 0.08); g2.beginPath(); g2.arc(0, 0, s * 0.45, 0, TAU); g2.stroke(); g2.restore(); }); particles(g, w, h, t, 40, { speed: 0.07, size: 0.01, seed: 132 }, snowflake); },
      title: { font: 'Chewy', color: '#ffffff', stroke: '#7c2d12', strokeWidth: 7, shadow: 12, weight: 400 }, sub: { font: 'Fredoka', color: '#fef3c7', weight: 700 } },
    xmasGreen: { cat: 'Christmas', name: 'Evergreen & gold', emoji: '🌲', words: ['Merry Christmas', 'Joy & peace'],
      bg(g, w, h, t) { gradient(g, w, h, ['#022c22', '#14532d', '#052e16'], 120); radialGlow(g, w / 2, h / 2, Math.min(w, h) * 0.55, 'rgba(250,204,21,0.18)'); },
      overlay(g, w, h, t) { decor(g, 'goldDust', w, h, t, 1); goldFrame(g, w, h, t); },
      title: { font: 'Great Vibes', color: '#fde68a', stroke: '#000000', strokeWidth: 0, shadow: 18, shadowColor: '#00000099', weight: 400 }, sub: { font: 'Cinzel', color: '#fef9c3', weight: 700, letterSpacing: 4 } },
    newYearGold: { cat: 'Holidays', name: 'New Year gold & champagne', emoji: '🥂', words: ['Happy New Year', 'Cheers!'],
      bg(g, w, h, t) { gradient(g, w, h, ['#0a0a0a', '#1c1917', '#0a0a0a'], 120); decor(g, 'bokeh', w, h, t, 0.9); },
      overlay(g, w, h, t) { particles(g, w, h, t, 70, { speed: 0.1, size: 0.012, seed: 133 }, confettiPiece(['#fde68a', '#facc15', '#d4af37', '#ffffff'])); decor(g, 'glitter', w, h, t, 0.6); },
      title: { font: 'Abril Fatface', color: '#fde68a', stroke: '#000000', strokeWidth: 0, shadow: 24, shadowColor: '#facc1566', weight: 400, letterSpacing: 2 }, sub: { font: 'Montserrat', color: '#fafaf9', weight: 600, letterSpacing: 6 } },
    countdown: { cat: 'Holidays', name: 'Countdown fireworks', emoji: '🎆', words: ['3 · 2 · 1 · Happy New Year!', 'Welcome to the new year'],
      bg(g, w, h, t) { gradient(g, w, h, ['#020617', '#312e81', '#0f172a'], 90); twinkles(g, w, h, t, 40, '#ffffff', 0.006, 134); },
      overlay(g, w, h, t) { fireworks(g, w, h, t, ['#f472b6', '#facc15', '#22d3ee', '#a78bfa', '#4ade80'], 7); },
      title: { font: 'Bungee', color: '#ffffff', stroke: '#000000', strokeWidth: 0, shadow: 26, shadowColor: '#a78bfaaa', weight: 400 }, sub: { font: 'Montserrat', color: '#e0e7ff', weight: 600, letterSpacing: 4 } },
    easter: { cat: 'Holidays', name: 'Easter eggs', emoji: '🐣', words: ['Happy Easter', 'Hop into spring'],
      bg(g, w, h, t) { gradient(g, w, h, ['#fef9c3', '#dcfce7', '#e0f2fe'], 100); const u = Math.min(w, h); g.fillStyle = '#86efac'; g.beginPath(); g.moveTo(0, h); for (let k = 0; k <= 40; k++) g.lineTo((k / 40) * w, h * 0.86 - (k % 2) * u * 0.03); g.lineTo(w, h); g.fill(); for (let i = 0; i < 6; i++) egg(g, (0.1 + i * 0.16) * w, h * 0.87, u * 0.05, ['#f9a8d4', '#a5b4fc', '#fde68a', '#6ee7b7', '#fdba74'], i, t); },
      overlay(g, w, h, t) { particles(g, w, h, t, 24, { speed: 0.04, size: 0.02, sway: 0.04, seed: 124 }, petal('#fbcfe8')); },
      title: { font: 'Sniglet', color: '#db2777', stroke: '#ffffff', strokeWidth: 7, shadow: 8, shadowColor: '#00000022', weight: 800 }, sub: { font: 'Fredoka', color: '#7c3aed', weight: 600, stroke: '#ffffff', strokeWidth: 4 } },
    thanksgiving: { cat: 'Holidays', name: 'Thanksgiving', emoji: '🦃', words: ['Give Thanks', 'Grateful, thankful, blessed'],
      bg(g, w, h, t) { gradient(g, w, h, ['#78350f', '#b45309', '#f59e0b'], 100); const u = Math.min(w, h); pumpkin(g, u * 0.13, h - u * 0.1, u * 0.08); pumpkin(g, w - u * 0.15, h - u * 0.09, u * 0.07); },
      overlay(g, w, h, t) { particles(g, w, h, t, 26, { speed: 0.05, size: 0.026, sway: 0.05, seed: 125 }, leaf(['#ea580c', '#facc15', '#b91c1c', '#92400e'])); },
      title: { font: 'Kaushan Script', color: '#fffbeb', stroke: '#78350f', strokeWidth: 5, shadow: 12, weight: 400 }, sub: { font: 'Montserrat', color: '#fef3c7', weight: 600, letterSpacing: 3 } },
    lunarNewYear: { cat: 'Holidays', name: 'Lunar New Year', emoji: '🧧', words: ['Happy Lunar New Year', 'Wishing you prosperity'],
      bg(g, w, h, t) { gradient(g, w, h, ['#7f1d1d', '#b91c1c', '#7f1d1d'], 90); pattern(g, w, h, t, '#facc15', 'dots', 0.12); radialGlow(g, w / 2, h / 2, Math.min(w, h) * 0.5, 'rgba(250,204,21,0.2)'); },
      overlay(g, w, h, t) { hangingLanterns(g, w, h, t, '#dc2626'); decor(g, 'goldDust', w, h, t, 0.8); },
      title: { font: 'Cinzel Decorative', color: '#fde047', stroke: '#7f1d1d', strokeWidth: 4, shadow: 18, shadowColor: '#00000088', weight: 700 }, sub: { font: 'Montserrat', color: '#fef3c7', weight: 600, letterSpacing: 4 } },
    eid: { cat: 'Holidays', name: 'Ramadan & Eid', emoji: '🌙', words: ['Eid Mubarak', 'Peace and blessings'],
      bg(g, w, h, t) { gradient(g, w, h, ['#022c22', '#064e3b', '#0f172a'], 100); twinkles(g, w, h, t, 50, '#fde68a', 0.007, 126, [0, 0, 1, 0.6]); crescent(g, w * 0.78, h * 0.25, Math.min(w, h) * 0.09); },
      overlay(g, w, h, t) { hangingLanterns(g, w, h, t, '#fbbf24', 6); },
      title: { font: 'Cinzel Decorative', color: '#fde68a', stroke: '#000000', strokeWidth: 0, shadow: 22, shadowColor: '#fbbf2488', weight: 700 }, sub: { font: 'Montserrat', color: '#d1fae5', weight: 500, letterSpacing: 4 } },
    diwali: { cat: 'Holidays', name: 'Diwali lights', emoji: '🪔', words: ['Happy Diwali', 'Festival of lights'],
      bg(g, w, h, t) { gradient(g, w, h, ['#3b0764', '#701a75', '#9a3412'], 110); rangoli(g, w / 2, h * 0.5, Math.min(w, h) * 0.32, ['#facc15', '#ec4899', '#22d3ee', '#f97316'], t); g.fillStyle = 'rgba(59,7,100,0.55)'; g.fillRect(0, 0, w, h); },
      overlay(g, w, h, t) { diyas(g, w, h, t); decor(g, 'goldDust', w, h, t, 0.7); },
      title: { font: 'Yeseva One', color: '#fde68a', stroke: '#7c2d12', strokeWidth: 4, shadow: 22, shadowColor: '#f59e0b88', weight: 400 }, sub: { font: 'Montserrat', color: '#fce7f3', weight: 600, letterSpacing: 3 } },
    stPatrick: { cat: 'Holidays', name: 'St. Patrick’s Day', emoji: '☘️', words: ['Happy St. Patrick’s Day', 'Lucky you!'],
      bg(g, w, h, t) { gradient(g, w, h, ['#14532d', '#16a34a', '#14532d'], 120); },
      overlay(g, w, h, t) { particles(g, w, h, t, 22, { speed: 0.05, size: 0.035, sway: 0.04, seed: 127 }, (g2, x, y, s, i) => shamrock(g2, x, y, s, ['#4ade80', '#bbf7d0', '#22c55e'][i % 3])); decor(g, 'goldDust', w, h, t, 0.5); },
      title: { font: 'Lilita One', color: '#ffffff', stroke: '#14532d', strokeWidth: 6, shadow: 12, weight: 400 }, sub: { font: 'Fredoka', color: '#fde68a', weight: 700 } },
    independence: { cat: 'Holidays', name: 'Independence Day fireworks', emoji: '🎇', words: ['Happy Independence Day', 'Celebrate freedom'],
      bg(g, w, h, t) { gradient(g, w, h, ['#020617', '#1e3a8a', '#0f172a'], 90); twinkles(g, w, h, t, 30, '#ffffff', 0.006, 128); },
      overlay(g, w, h, t) { fireworks(g, w, h, t, ['#ef4444', '#ffffff', '#3b82f6', '#facc15'], 6); },
      title: { font: 'Anton', color: '#ffffff', stroke: '#b91c1c', strokeWidth: 5, shadow: 20, shadowColor: '#3b82f6aa', weight: 400, letterSpacing: 4 }, sub: { font: 'Montserrat', color: '#bfdbfe', weight: 700, letterSpacing: 3 } },
    fathersDay: { cat: 'Love & family', name: 'Father’s Day', emoji: '👔', words: ['Happy Father’s Day', 'Best dad ever'],
      bg(g, w, h, t) { gradient(g, w, h, ['#0c4a6e', '#1e3a8a', '#0f172a'], 120); geoShapes(g, w, h, t, ['#38bdf855', '#fbbf2455', '#ffffff33'], 12); },
      overlay(g, w, h, t) { twinkles(g, w, h, t, 18, '#fbbf24', 0.012, 129); },
      title: { font: 'Bebas Neue', color: '#fbbf24', stroke: '#000000', strokeWidth: 0, shadow: 18, shadowColor: '#00000099', weight: 400, letterSpacing: 6 }, sub: { font: 'Montserrat', color: '#e0f2fe', weight: 600, letterSpacing: 4 } },
    genderReveal: { cat: 'Love & family', name: 'Boy or girl? (reveal)', emoji: '🎈', words: ['Boy or Girl?', 'The big reveal'],
      bg(g, w, h, t) { gradient(g, w, h, ['#bfdbfe', '#fbcfe8'], 0); pattern(g, w, h, t, '#ffffff', 'hearts', 0.25); },
      overlay(g, w, h, t) { balloons(g, w, h, t, ['#93c5fd', '#f9a8d4', '#ffffff', '#60a5fa', '#f472b6'], 10); },
      title: { font: 'Fredoka', color: '#ffffff', stroke: '#db2777', strokeWidth: 7, shadow: 10, shadowColor: '#2563eb55', weight: 700 }, sub: { font: 'Fredoka', color: '#1d4ed8', weight: 600, stroke: '#ffffff', strokeWidth: 4 } },
    friendship: { cat: 'Love & family', name: 'Friends forever', emoji: '🤝', words: ['Best Friends', 'Memories together'],
      bg(g, w, h, t) { gradient(g, w, h, ['#fde68a', '#fca5a5', '#c4b5fd'], 135); pattern(g, w, h, t, '#ffffff', 'stars', 0.25); },
      overlay(g, w, h, t) { decor(g, 'confetti', w, h, t, 0.5); },
      title: { font: 'Permanent Marker', color: '#ffffff', stroke: '#7c3aed', strokeWidth: 6, shadow: 10, weight: 400 }, sub: { font: 'Fredoka', color: '#7c2d12', weight: 700, stroke: '#ffffff', strokeWidth: 4 } },
    school: { cat: 'Celebrations', name: 'Back to school (chalkboard)', emoji: '✏️', words: ['Back to School', 'Let’s learn!'],
      bg(g, w, h, t) { gradient(g, w, h, ['#14532d', '#166534', '#14532d'], 100); chalkDoodles(g, w, h, t); const u = Math.min(w, h); g.strokeStyle = '#92400e'; g.lineWidth = u * 0.03; g.strokeRect(u * 0.015, u * 0.015, w - u * 0.03, h - u * 0.03); },
      overlay(g, w, h, t) { chalkDoodles(g, w, h, t + 30); },
      title: { font: 'Gochi Hand', color: '#ffffff', stroke: '#000000', strokeWidth: 0, shadow: 6, shadowColor: '#00000088', weight: 400 }, sub: { font: 'Patrick Hand', color: '#fde68a', weight: 400 } },
    sports: { cat: 'Celebrations', name: 'Game day stadium', emoji: '🏟', words: ['GAME DAY', 'Let’s go team!'],
      bg: stadium, overlay(g, w, h, t) { decor(g, 'confetti', w, h, t, 0.6); },
      title: { font: 'Russo One', color: '#ffffff', stroke: '#1d4ed8', strokeWidth: 6, shadow: 18, shadowColor: '#00000099', weight: 400, letterSpacing: 3 }, sub: { font: 'Montserrat', color: '#fde68a', weight: 800, letterSpacing: 3 } },
    travel: { cat: 'Celebrations', name: 'Travel adventure', emoji: '✈️', words: ['Adventure Awaits', 'Our trip'],
      bg(g, w, h, t) { gradient(g, w, h, ['#0ea5e9', '#38bdf8', '#7dd3fc'], 90); clouds(g, w, h, t); },
      overlay: planePath,
      title: { font: 'Permanent Marker', color: '#ffffff', stroke: '#0369a1', strokeWidth: 5, shadow: 12, weight: 400 }, sub: { font: 'Fredoka', color: '#075985', weight: 700, stroke: '#ffffff', strokeWidth: 4 } },
    rainbow: { cat: 'Celebrations', name: 'Rainbow & pride', emoji: '🌈', words: ['Love is Love', 'Be proud, be you'],
      bg(g, w, h, t) { gradient(g, w, h, ['#e0f2fe', '#fdf2f8'], 90); rainbowArcs(g, w, h, t); clouds(g, w, h, t); },
      overlay(g, w, h, t) { decor(g, 'glitter', w, h, t, 0.6); },
      title: { font: 'Rowdies', color: '#7c3aed', stroke: '#ffffff', strokeWidth: 7, shadow: 10, shadowColor: '#00000033', weight: 700 }, sub: { font: 'Fredoka', color: '#db2777', weight: 700, stroke: '#ffffff', strokeWidth: 4 } },
    party: { cat: 'Celebrations', name: 'Party night', emoji: '🪩', words: ['LET’S PARTY', 'Tonight!'],
      bg(g, w, h, t) { gradient(g, w, h, ['#1e1b4b', '#581c87', '#0f172a'], 120); const u = Math.min(w, h); for (let i = 0; i < 4; i++) { const a = t * 0.8 + i * 1.6; radialGlow(g, w / 2 + Math.cos(a) * w * 0.35, h * 0.3 + Math.sin(a * 1.3) * h * 0.2, u * 0.35, ['rgba(236,72,153,0.4)', 'rgba(34,211,238,0.4)', 'rgba(250,204,21,0.35)', 'rgba(167,139,250,0.4)'][i]); } },
      overlay(g, w, h, t) { decor(g, 'confetti', w, h, t, 0.7); decor(g, 'glitter', w, h, t, 0.5); },
      title: { font: 'Monoton', color: '#f0abfc', stroke: '#000000', strokeWidth: 0, shadow: 28, shadowColor: '#ec4899', weight: 400 }, sub: { font: 'Audiowide', color: '#67e8f9', weight: 400, letterSpacing: 4 } },
    spa: { cat: 'Elegant', name: 'Calm & spa', emoji: '🕯', words: ['Relax', 'Breathe in, breathe out'],
      bg(g, w, h, t) { gradient(g, w, h, ['#f5f5f4', '#e7e5e4', '#d6d3d1'], 110); blobs(g, w, h, t * 0.5, ['#a7f3d0', '#fde68a', '#e9d5ff'], 4); },
      overlay(g, w, h, t) { decor(g, 'bokeh', w, h, t, 0.4); },
      title: { font: 'Cormorant Garamond', color: '#44403c', stroke: '#000000', strokeWidth: 0, shadow: 0, weight: 700, letterSpacing: 6 }, sub: { font: 'Montserrat', color: '#78716c', weight: 500, letterSpacing: 6 } },
    marble: { cat: 'Elegant', name: 'White marble & gold', emoji: '🤍', words: ['Elegance', 'Simply beautiful'],
      bg(g, w, h, t) { gradient(g, w, h, ['#ffffff', '#f4f4f5', '#e4e4e7'], 135); const u = Math.min(w, h); g.strokeStyle = 'rgba(113,113,122,0.18)'; g.lineWidth = Math.max(1, u * 0.002); for (let i = 0; i < 9; i++) { g.beginPath(); let x = rnd(i, 141) * w, y = 0; g.moveTo(x, y); for (let k = 0; k < 12; k++) { x += (rnd(i * 17 + k, 142) - 0.4) * w * 0.08; y += h / 12; g.lineTo(x, y); } g.stroke(); } },
      overlay(g, w, h, t) { goldFrame(g, w, h, t); decor(g, 'goldDust', w, h, t, 0.4); },
      title: { font: 'Playfair Display', color: '#a16207', stroke: '#000000', strokeWidth: 0, shadow: 4, shadowColor: '#00000022', weight: 800, letterSpacing: 3 }, sub: { font: 'Montserrat', color: '#52525b', weight: 500, letterSpacing: 6 } },
  };

  // ── generated backgrounds: style × palette ──
  const PALS = [
    ['Sunset', ['#ff7a18', '#ff3d77', '#7c3aed'], '#fff7ed'], ['Ocean', ['#0ea5e9', '#0369a1', '#082f49'], '#e0f2fe'], ['Candy', ['#f9a8d4', '#c4b5fd', '#a5f3fc'], '#831843'],
    ['Mint', ['#6ee7b7', '#14b8a6', '#064e3b'], '#ecfdf5'], ['Midnight gold', ['#0a0a0a', '#1c1917', '#a16207'], '#fde68a'], ['Royal', ['#4c1d95', '#1e3a8a', '#0f172a'], '#e9d5ff'],
    ['Forest', ['#14532d', '#166534', '#3f6212'], '#ecfccb'], ['Rose', ['#fda4af', '#e11d48', '#4c0519'], '#fff1f2'], ['Neon', ['#0f0a1f', '#7e22ce', '#06b6d4'], '#f0abfc'],
    ['Peach', ['#fed7aa', '#fdba74', '#fb7185'], '#7c2d12'], ['Lavender', ['#ede9fe', '#c4b5fd', '#8b5cf6'], '#3b0764'], ['Charcoal', ['#18181b', '#3f3f46', '#71717a'], '#f4f4f5'],
  ];
  const dark = (p) => p[0] === 'Midnight gold' || p[0] === 'Royal' || p[0] === 'Neon' || p[0] === 'Charcoal' || p[0] === 'Forest' || p[0] === 'Ocean';
  const STYLES = [
    ['Flowing gradient', (c) => (g, w, h, t) => gradient(g, w, h, c, 90 + Math.sin(t * 0.3) * 40)],
    ['Soft glow', (c) => (g, w, h, t) => { gradient(g, w, h, [c[2], c[1], c[2]], 90); radialGlow(g, w / 2, h / 2, Math.min(w, h) * (0.55 + 0.05 * Math.sin(t)), c[0]); }],
    ['Moving blobs', (c) => (g, w, h, t) => { gradient(g, w, h, [c[0], c[2]], 120); blobs(g, w, h, t, [c[0], c[1], c[2], c[1]], 5); }],
    ['Aurora', (c) => (g, w, h, t) => { gradient(g, w, h, ['#020617', c[2], '#020617'], 90); auroraBands(g, w, h, t, c); }],
    ['Waves', (c) => (g, w, h, t) => { gradient(g, w, h, [c[0], c[1]], 90); waves(g, w, h, t, [c[1] + 'aa', c[2] + 'cc', c[2]]); }],
    ['Shapes', (c) => (g, w, h, t) => { gradient(g, w, h, [c[0], c[1]], 135); geoShapes(g, w, h, t, ['#ffffffaa', c[2], '#00000055']); }],
    ['Stripes', (c) => (g, w, h, t) => { stripes(g, w, h, t * 0.4, c[0], c[1]); radialGlow(g, w / 2, h / 2, Math.min(w, h) * 0.5, clear(c[2]).replace(',0)', ',0.35)')); }],
    ['Bokeh', (c) => (g, w, h, t) => { gradient(g, w, h, [c[2], c[1]], 100); decor(g, 'bokeh', w, h, t, 1); }],
    ['Sunburst', (c) => (g, w, h, t) => { gradient(g, w, h, [c[0], c[1]], 90); sunRays(g, w, h, t, w / 2, h / 2, 'rgba(255,255,255,0.12)'); radialGlow(g, w / 2, h / 2, Math.min(w, h) * 0.3, c[0]); }],
    ['Stars', (c) => (g, w, h, t) => { gradient(g, w, h, [c[2], c[1]], 90); twinkles(g, w, h, t, 60, '#ffffff', 0.008, 151); pattern(g, w, h, t, '#ffffff', 'stars', 0.07); }],
    ['Hearts', (c) => (g, w, h, t) => { gradient(g, w, h, [c[0], c[1]], 120); pattern(g, w, h, t, '#ffffff', 'hearts', 0.16); }],
    ['Retro grid', (c) => (g, w, h, t) => { gradient(g, w, h, [c[2], c[1]], 90); synthGrid(g, w, h, t, c[0]); }],
  ];
  const OVERLAYS = ['snow', 'confetti', 'stars', 'glitter', 'bubbles', 'hearts', 'petals', 'leaves', 'shootingStars', 'goldDust', 'bokeh', 'sakura'];
  const TFONTS = ['Montserrat', 'Bebas Neue', 'Pacifico', 'Fredoka', 'Playfair Display', 'Righteous', 'Lobster', 'Poppins', 'Abril Fatface', 'Great Vibes', 'Bungee', 'Quicksand'];
  const generated = {};
  STYLES.forEach(([sn, mk], si) => PALS.forEach((p, pi) => {
    const ov = OVERLAYS[(si * 5 + pi * 7) % OVERLAYS.length], font = TFONTS[(si * 7 + pi * 5) % TFONTS.length], dk = dark(p) || ['Aurora', 'Stars', 'Retro grid'].includes(sn);
    generated[`g_${si}_${pi}`] = {
      cat: 'More backgrounds', name: `${sn} · ${p[0]}`, emoji: '🎨', words: ['Your Title Here', 'Add your words'], tags: `${sn} ${p[0]} ${ov}`.toLowerCase(),
      bg: mk(p[1]), overlay(g, w, h, t) { decor(g, ov, w, h, t, 0.8); },
      title: { font, color: dk ? '#ffffff' : p[2], stroke: dk ? '#000000' : '#ffffff', strokeWidth: dk ? 0 : 5, shadow: 16, shadowColor: dk ? p[1][0] + 'aa' : '#00000033', weight: ['Montserrat', 'Fredoka', 'Playfair Display', 'Poppins', 'Quicksand'].includes(font) ? 800 : 400 },
      sub: { font: 'Montserrat', color: dk ? p[2] : p[2], weight: 600, letterSpacing: 3, stroke: dk ? '#000000' : '#ffffff', strokeWidth: dk ? 0 : 3 },
    };
  }));
  return { themes, generated };
}
