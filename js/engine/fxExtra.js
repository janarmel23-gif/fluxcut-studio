// CapCut-style video effects: Decor, Sparkle, Celebrate, Texture, Comics, Split, Screen, Retro,
// Distort and Neon. Each one works on a clip's own canvas (or an adjustment layer's copy of the frame).
import { scratch, hash, clamp } from '../core/util.js';
import { splitRGB } from './transitions.js';
import { decor } from './themes.js';

const DECOR = { heartsFx: 'hearts', snowFx: 'snow', petalsFx: 'petals', bubblesFx: 'bubbles', emojiRainFx: 'emoji', rainFx: 'rain', bokehFx: 'bokeh', starsFx: 'stars', goldDustFx: 'goldDust', confettiFx: 'confetti', fireworksFx: 'fireworks', leavesFx: 'leaves', sakuraFx: 'sakura', balloonsFx: 'balloons', butterfliesFx: 'butterflies', shootingStarsFx: 'shootingStars', lanternsFx: 'lanterns', glitterFx: 'glitter', lightningFx: 'lightning', sunbeamsFx: 'sunbeams' };
export const EXTRA_FX = new Set([...Object.keys(DECOR), 'paperFx', 'dustFx', 'halftoneFx', 'comicFx', 'sketchFx', 'splitFx', 'scanlinesFx', 'rgbScreenFx', 'recFx', 'film8mmFx', 'duotoneFx', 'rippleFx', 'fisheyeFx', 'reflectionFx', 'neonEdgeFx']);

const ctxOf = (c) => c._ctx || c.getContext('2d');
function copyBack(c, o) { const x = ctxOf(c); x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'copy'; x.drawImage(o, 0, 0); x.restore(); }
/** Keep the clip's own transparency (so effects never paint outside the picture). */
function keepAlpha(o, c) { const x = o._ctx; x.save(); x.globalCompositeOperation = 'destination-in'; x.drawImage(c, 0, 0); x.restore(); }
function fresh(name, w, h) { const o = scratch(name, w, h); o._ctx.setTransform(1, 0, 0, 1, 0, 0); o._ctx.globalAlpha = 1; o._ctx.globalCompositeOperation = 'source-over'; o._ctx.filter = 'none'; o._ctx.clearRect(0, 0, w, h); return o; }
function pixels(c) { return ctxOf(c).getImageData(0, 0, c.width, c.height); }
function lumaOf(d) { const n = d.length >> 2, L = new Float32Array(n); for (let i = 0, j = 0; i < n; i++, j += 4) L[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2]; return L; }
function sobel(L, w, h) {
  const E = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const gx = -L[i - w - 1] - 2 * L[i - 1] - L[i + w - 1] + L[i - w + 1] + 2 * L[i + 1] + L[i + w + 1];
    const gy = -L[i - w - 1] - 2 * L[i - w] - L[i - w + 1] + L[i + w - 1] + 2 * L[i + w] + L[i + w + 1];
    E[i] = Math.min(255, Math.hypot(gx, gy) * 0.5);
  }
  return E;
}
const DUO = { pinkBlue: ['#1b1464', '#ff6fb5'], orangeTeal: ['#003f4f', '#ffa94d'], purpleGold: ['#3b0a57', '#ffd43b'], redNavy: ['#0b1d51', '#ff4757'], greenYellow: ['#0b3d20', '#d8f5a2'] };
const rgb = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
let paperTex = null;

/** Run one of the extra effects. p = evaluated params, time = timeline seconds. */
export function applyExtra(c, fx, p, time, pxScale = 1) {
  const W = c.width, H = c.height, ctx = ctxOf(c), t = fx.type;
  if (W < 2 || H < 2) return;
  const amt = (p.amount ?? 100) / 100;

  if (DECOR[t]) {
    if (amt <= 0) return;
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-atop';
    decor(ctx, DECOR[t], W, H, time, amt, fx.data?.emoji || '❤️');
    ctx.restore(); return;
  }
  switch (t) {
    case 'paperFx': {
      if (!paperTex) { paperTex = document.createElement('canvas'); paperTex.width = paperTex.height = 256; const g = paperTex.getContext('2d'), id = g.createImageData(256, 256); for (let i = 0; i < id.data.length; i += 4) { const v = 200 + hash(i * 0.37) * 55; id.data[i] = v; id.data[i + 1] = v * 0.95; id.data[i + 2] = v * 0.82; id.data[i + 3] = 255; } g.putImageData(id, 0, 0); }
      const o = fresh('xPaper', W, H), x = o._ctx;
      x.filter = 'sepia(0.55) contrast(0.92) brightness(1.04)'; x.drawImage(c, 0, 0); x.filter = 'none';
      x.globalCompositeOperation = 'multiply'; x.globalAlpha = 0.6; x.fillStyle = x.createPattern(paperTex, 'repeat'); x.fillRect(0, 0, W, H);
      x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
      const g = x.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.hypot(W, H) / 2); g.addColorStop(0, 'rgba(120,80,30,0)'); g.addColorStop(1, 'rgba(90,55,20,0.55)'); x.fillStyle = g; x.fillRect(0, 0, W, H);
      keepAlpha(o, c);
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = clamp(amt, 0, 1); ctx.drawImage(o, 0, 0); ctx.restore(); return;
    }
    case 'dustFx': {
      const f = Math.floor(time * 18), u = Math.min(W, H);
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-atop';
      for (let i = 0; i < Math.round(40 * amt); i++) { ctx.fillStyle = hash(f * 3 + i) < 0.5 ? 'rgba(20,15,10,0.6)' : 'rgba(255,250,240,0.55)'; ctx.beginPath(); ctx.arc(hash(f + i * 1.3) * W, hash(f * 2 + i * 7.1) * H, u * 0.0025 * (0.5 + hash(i + f * 9)), 0, Math.PI * 2); ctx.fill(); }
      ctx.lineWidth = Math.max(1, u * 0.0016);
      for (let i = 0; i < Math.round(3 * amt); i++) if (hash(f * 1.7 + i * 11) < 0.6) { const x0 = hash(f * 0.37 + i) * W; ctx.strokeStyle = 'rgba(240,235,225,0.45)'; ctx.beginPath(); ctx.moveTo(x0, 0); ctx.lineTo(x0 + (hash(f + i) - 0.5) * W * 0.03, H); ctx.stroke(); }
      ctx.restore(); return;
    }
    case 'halftoneFx': {
      const cell = Math.max(3, (p.size || 9) * pxScale * 2), gw = Math.max(1, Math.ceil(W / cell)), gh = Math.max(1, Math.ceil(H / cell));
      const sm = scratch('xHalfS', gw, gh); sm._ctx.clearRect(0, 0, gw, gh); sm._ctx.drawImage(c, 0, 0, gw, gh); const d = sm._ctx.getImageData(0, 0, gw, gh).data;
      const mode = fx.data?.mode || 'color', o = fresh('xHalf', W, H), x = o._ctx;
      x.fillStyle = mode === 'pop' ? '#fff3bf' : '#fffdf7'; x.fillRect(0, 0, W, H);
      const pop = ['#e03131', '#1971c2', '#f08c00', '#7048e8'];
      for (let yy = 0; yy < gh; yy++) for (let xx = 0; xx < gw; xx++) {
        const j = (yy * gw + xx) * 4; if (d[j + 3] < 20) continue;
        const L = (0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2]) / 255, r = cell * 0.55 * Math.sqrt(1 - L);
        if (r < 0.4) continue;
        x.fillStyle = mode === 'mono' ? '#111' : mode === 'pop' ? pop[Math.floor(L * 3.99)] : `rgb(${d[j]},${d[j + 1]},${d[j + 2]})`;
        x.beginPath(); x.arc((xx + 0.5) * cell, (yy + 0.5) * cell, r, 0, Math.PI * 2); x.fill();
      }
      keepAlpha(o, c); copyBack(c, o); return;
    }
    case 'comicFx': case 'sketchFx': case 'neonEdgeFx': case 'duotoneFx': {
      const id = pixels(c), d = id.data, L = lumaOf(d);
      if (t === 'duotone' || t === 'duotoneFx') {
        const [a, b] = (DUO[fx.data?.mode] || DUO.pinkBlue).map(rgb), k = clamp(amt, 0, 1);
        for (let i = 0, j = 0; i < L.length; i++, j += 4) { const v = L[i] / 255; d[j] += ((a[0] + (b[0] - a[0]) * v) - d[j]) * k; d[j + 1] += ((a[1] + (b[1] - a[1]) * v) - d[j + 1]) * k; d[j + 2] += ((a[2] + (b[2] - a[2]) * v) - d[j + 2]) * k; }
        ctx.putImageData(id, 0, 0); return;
      }
      const E = sobel(L, W, H);
      if (t === 'comicFx') {
        const lv = 5, step = 255 / (lv - 1), ink = amt * 2.2;
        for (let i = 0, j = 0; i < L.length; i++, j += 4) { const e = Math.min(1, (E[i] / 255) * ink); for (let ch = 0; ch < 3; ch++) { const q = Math.round((d[j + ch] * 1.1) / step) * step; d[j + ch] = clamp(q, 0, 255) * (1 - e); } }
      } else if (t === 'sketchFx') {
        const color = fx.data?.mode === 'color', k = 0.6 + amt * 2.4;
        for (let i = 0, j = 0; i < L.length; i++, j += 4) { const v = clamp(255 - E[i] * k, 0, 255) / 255; if (color) { for (let ch = 0; ch < 3; ch++) d[j + ch] = (255 - (255 - d[j + ch]) * 0.45) * v; } else { const tone = 255 - (255 - L[i]) * 0.3 * amt, pv = Math.min(v * 247 + 8, tone); d[j] = pv; d[j + 1] = pv; d[j + 2] = pv * 0.97; } }
      } else { // neon edges: glowing coloured outlines on black
        const hue = (time * 60) % 360;
        for (let i = 0, j = 0; i < L.length; i++, j += 4) { const e = Math.min(1, E[i] / 90), x = (i % W) / W, hh = ((hue + x * 120) % 360) / 60, cc = e * 255, X = cc * (1 - Math.abs((hh % 2) - 1)); const s = Math.floor(hh); const [r, g, b] = s === 0 ? [cc, X, 0] : s === 1 ? [X, cc, 0] : s === 2 ? [0, cc, X] : s === 3 ? [0, X, cc] : s === 4 ? [X, 0, cc] : [cc, 0, X]; d[j] = r; d[j + 1] = g; d[j + 2] = b; }
      }
      ctx.putImageData(id, 0, 0);
      if (t === 'neonEdgeFx' && amt > 0) { const o = fresh('xNeon', W, H); o._ctx.filter = `blur(${Math.max(1, Math.min(W, H) * 0.006)}px) brightness(1.6)`; o._ctx.drawImage(c, 0, 0); o._ctx.filter = 'none'; ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = amt; ctx.drawImage(o, 0, 0); ctx.restore(); }
      return;
    }
    case 'splitFx': {
      const mode = fx.data?.mode || '4', [cols, rows] = { 2: [2, 1], '2v': [1, 2], 3: [3, 1], 4: [2, 2], 9: [3, 3] }[mode] || [2, 2];
      const gap = (p.gap ?? 6) * pxScale * 2, src = fresh('xSplitSrc', W, H); src._ctx.drawImage(c, 0, 0);
      const tw = (W - gap * (cols + 1)) / cols, th = (H - gap * (rows + 1)) / rows; if (tw < 1 || th < 1) return;
      const s = Math.max(tw / W, th / H), sw = tw / s, sh = th / s; // cover-crop the centre of the picture
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'copy'; ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H); ctx.globalCompositeOperation = 'source-over';
      for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++) ctx.drawImage(src, (W - sw) / 2, (H - sh) / 2, sw, sh, gap + q * (tw + gap), gap + r * (th + gap), tw, th);
      ctx.restore(); return;
    }
    case 'scanlinesFx': {
      const o = fresh('xTV', W, H), x = o._ctx;
      splitRGB(x, c, Math.max(1, W * 0.003 * amt), W, H);
      const step = Math.max(2, Math.round(H / 200)); x.fillStyle = `rgba(0,0,0,${0.35 * amt})`; for (let y = 0; y < H; y += step * 2) x.fillRect(0, y, W, step);
      const roll = ((time * 0.25) % 1) * H; const gr = x.createLinearGradient(0, roll - H * 0.1, 0, roll + H * 0.1); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, `rgba(255,255,255,${0.08 * amt})`); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gr; x.fillRect(0, roll - H * 0.1, W, H * 0.2);
      const v = x.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.4, W / 2, H / 2, Math.hypot(W, H) / 2); v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, `rgba(0,0,0,${0.7 * amt})`); x.fillStyle = v; x.fillRect(0, 0, W, H);
      x.fillStyle = `rgba(255,255,255,${0.04 * amt * hash(Math.floor(time * 24))})`; x.fillRect(0, 0, W, H);
      keepAlpha(o, c); copyBack(c, o); return;
    }
    case 'rgbScreenFx': {
      const px = Math.max(3, (p.size || 6) * pxScale * 2), gw = Math.max(1, Math.round(W / px)), gh = Math.max(1, Math.round(H / px));
      const sm = scratch('xLedS', gw, gh); sm._ctx.clearRect(0, 0, gw, gh); sm._ctx.drawImage(c, 0, 0, gw, gh);
      const o = fresh('xLed', W, H), x = o._ctx; x.imageSmoothingEnabled = false; x.drawImage(sm, 0, 0, gw, gh, 0, 0, W, H); x.imageSmoothingEnabled = true;
      x.globalCompositeOperation = 'multiply'; const cw = W / gw, ch = H / gh;
      for (let q = 0; q < gw; q++) { x.fillStyle = '#ff6060'; x.fillRect(q * cw, 0, cw / 3, H); x.fillStyle = '#60ff60'; x.fillRect(q * cw + cw / 3, 0, cw / 3, H); x.fillStyle = '#6060ff'; x.fillRect(q * cw + 2 * cw / 3, 0, cw / 3, H); }
      x.globalCompositeOperation = 'source-over'; x.fillStyle = 'rgba(0,0,0,0.5)'; for (let r = 0; r < gh; r++) x.fillRect(0, r * ch + ch * 0.82, W, ch * 0.18);
      x.globalCompositeOperation = 'screen'; x.globalAlpha = 0.35; x.filter = `blur(${px * 0.6}px)`; x.drawImage(sm, 0, 0, gw, gh, 0, 0, W, H); x.filter = 'none'; x.globalAlpha = 1;
      keepAlpha(o, c); copyBack(c, o); return;
    }
    case 'recFx': {
      const u = Math.min(W, H), m = u * 0.06, L = u * 0.08;
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-atop';
      ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = Math.max(2, u * 0.006);
      for (const [x, y, dx, dy] of [[m, m, 1, 1], [W - m, m, -1, 1], [m, H - m, 1, -1], [W - m, H - m, -1, -1]]) { ctx.beginPath(); ctx.moveTo(x, y + dy * L); ctx.lineTo(x, y); ctx.lineTo(x + dx * L, y); ctx.stroke(); }
      const fs = Math.round(u * 0.05); ctx.font = `700 ${fs}px "Roboto Mono", monospace`; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
      if (Math.floor(time * 1.6) % 2 === 0) { ctx.fillStyle = '#ff3b30'; ctx.beginPath(); ctx.arc(m * 1.6, m * 1.9, fs * 0.32, 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = '#fff'; ctx.fillText('REC', m * 1.6 + fs * 0.55, m * 1.9);
      const s = Math.floor(time), tc = `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
      ctx.textAlign = 'right'; ctx.fillText(tc, W - m * 1.4, m * 1.9);
      ctx.textAlign = 'left'; ctx.font = `600 ${Math.round(fs * 0.7)}px "Roboto Mono", monospace`; ctx.fillText('AUTO  HD', m * 1.4, H - m * 1.9);
      const bx = W - m * 1.4 - fs * 1.6, by = H - m * 1.9 - fs * 0.3; ctx.strokeRect(bx, by, fs * 1.4, fs * 0.6); ctx.fillRect(bx + fs * 1.4, by + fs * 0.18, fs * 0.12, fs * 0.24); ctx.fillRect(bx + 3, by + 3, fs * 1.0, fs * 0.6 - 6);
      ctx.restore(); return;
    }
    case 'film8mmFx': {
      const f = Math.floor(time * 18), jit = (hash(f * 1.31) - 0.5) * H * 0.012 * amt, o = fresh('x8mm', W, H), x = o._ctx;
      x.filter = `sepia(${0.32 * amt}) contrast(${1 + 0.2 * amt}) saturate(${1 + 0.05 * amt}) brightness(${0.97 + 0.06 * (hash(f * 0.7) - 0.5) * amt})`; x.drawImage(c, 0, jit); x.filter = 'none';
      x.fillStyle = 'rgba(255,190,110,' + 0.12 * amt + ')'; x.globalCompositeOperation = 'overlay'; x.fillRect(0, 0, W, H); x.globalCompositeOperation = 'source-over';
      const u = Math.min(W, H); x.lineWidth = Math.max(1, u * 0.0015);
      for (let i = 0; i < 2; i++) if (hash(f + i * 5.5) < 0.5 * amt) { const x0 = hash(f * 0.41 + i) * W; x.strokeStyle = 'rgba(30,20,10,0.5)'; x.beginPath(); x.moveTo(x0, 0); x.lineTo(x0, H); x.stroke(); }
      for (let i = 0; i < 18 * amt; i++) { x.fillStyle = hash(f * 7 + i) < 0.5 ? 'rgba(0,0,0,0.6)' : 'rgba(255,255,255,0.5)'; x.beginPath(); x.arc(hash(f + i * 2.1) * W, hash(f * 3 + i) * H, u * 0.002 * (0.5 + hash(i * f)), 0, Math.PI * 2); x.fill(); }
      const v = x.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.hypot(W, H) * 0.52); v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, `rgba(0,0,0,${0.85 * amt})`); x.fillStyle = v; x.fillRect(0, 0, W, H);
      keepAlpha(o, c); copyBack(c, o); return;
    }
    case 'rippleFx': {
      const a = (p.amount ?? 14) * pxScale * 2, sp = p.speed ?? 1.5; if (a <= 0) return;
      const src = fresh('xRipple', W, H); src._ctx.drawImage(c, 0, 0);
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H);
      const band = Math.max(1, Math.round(H / 240));
      for (let y = 0; y < H; y += band) ctx.drawImage(src, 0, y, W, band, Math.sin(y / H * 18 + time * sp * 4) * a - a, y, W + 2 * a, band);
      ctx.restore(); return;
    }
    case 'fisheyeFx': {
      const k = (p.amount ?? 50) / 100; if (Math.abs(k) < 0.01) return;
      const sd = pixels(c), s = sd.data, out = ctxOf(c).createImageData(W, H), d = out.data, cx = W / 2, cy = H / 2, R = Math.hypot(cx, cy);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const dx = (x - cx) / R, dy = (y - cy) / R, r = Math.hypot(dx, dy), f = r > 0 ? Math.pow(r, 1 + k) / r : 1;
        const sx = Math.round(cx + dx * f * R), sy = Math.round(cy + dy * f * R), j = (y * W + x) * 4;
        if (sx < 0 || sy < 0 || sx >= W || sy >= H) { d[j + 3] = 0; continue; }
        const i = (sy * W + sx) * 4; d[j] = s[i]; d[j + 1] = s[i + 1]; d[j + 2] = s[i + 2]; d[j + 3] = s[i + 3];
      }
      ctx.putImageData(out, 0, 0); return;
    }
    case 'reflectionFx': {
      const line = Math.round(H * clamp((p.split ?? 65) / 100, 0.3, 0.95)), src = fresh('xRefl', W, H); src._ctx.drawImage(c, 0, 0);
      const rh = H - line, band = Math.max(1, Math.round(H / 260));
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, line, W, rh);
      for (let y = 0; y < rh; y += band) { const sy = line - 1 - y * (line / Math.max(1, rh)) * 0.6, off = Math.sin(y * 0.12 + time * 3) * (2 + y * 0.04) * pxScale * 2; ctx.globalAlpha = 0.85 - 0.5 * (y / rh); ctx.drawImage(src, 0, Math.max(0, sy), W, band, off, line + y, W, band); }
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-atop'; const g = ctx.createLinearGradient(0, line, 0, H); g.addColorStop(0, 'rgba(20,80,140,0.25)'); g.addColorStop(1, 'rgba(10,40,90,0.55)'); ctx.fillStyle = g; ctx.fillRect(0, line, W, rh);
      ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fillRect(0, line, W, Math.max(1, band));
      ctx.restore(); return;
    }
  }
}
