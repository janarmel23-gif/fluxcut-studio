// Transition mixers: combine outgoing layer A (may be null) and incoming layer B
// into `ctx` for progress p ∈ [0,1].
import { hash } from '../core/util.js';

const ease = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);

export function mixTransition(ctx, A, B, type, p, w, h, t = 0) {
  const e = ease(p);
  const draw = (img, alpha = 1, x = 0, y = 0, op = 'source-over') => {
    if (!img || alpha <= 0) return;
    ctx.globalAlpha = alpha; ctx.globalCompositeOperation = op; ctx.drawImage(img, x, y); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  };
  const clipRect = (x, y, cw, ch, img) => { ctx.save(); ctx.beginPath(); ctx.rect(x, y, cw, ch); ctx.clip(); draw(img); ctx.restore(); };
  switch (type) {
    case 'dipBlack': case 'dipWhite': {
      if (p < 0.5) draw(A, 1); else draw(B, 1);
      ctx.fillStyle = type === 'dipBlack' ? '#000' : '#fff'; ctx.globalAlpha = 1 - Math.abs(p - 0.5) * 2; ctx.fillRect(0, 0, w, h); ctx.globalAlpha = 1; break;
    }
    case 'flash': draw(p < 0.5 ? A : B); ctx.fillStyle = '#fff'; ctx.globalAlpha = Math.pow(1 - Math.abs(p - 0.5) * 2, 2); ctx.fillRect(0, 0, w, h); ctx.globalAlpha = 1; break;
    case 'blurDissolve': {
      const b = Math.sin(p * Math.PI) * 18;
      ctx.filter = `blur(${b}px)`; draw(A, 1 - e); draw(B, e); ctx.filter = 'none'; break;
    }
    case 'wipeLeft': draw(A); clipRect(w * (1 - e), 0, w * e + 1, h, B); break;
    case 'wipeRight': draw(A); clipRect(0, 0, w * e, h, B); break;
    case 'wipeUp': draw(A); clipRect(0, h * (1 - e), w, h * e + 1, B); break;
    case 'wipeDown': draw(A); clipRect(0, 0, w, h * e, B); break;
    case 'circle': {
      draw(A); ctx.save(); ctx.beginPath(); ctx.arc(w / 2, h / 2, Math.hypot(w, h) / 2 * e, 0, Math.PI * 2); ctx.clip(); draw(B); ctx.restore(); break;
    }
    case 'slideLeft': draw(A); draw(B, 1, w * (1 - e), 0); break;
    case 'slideRight': draw(A); draw(B, 1, -w * (1 - e), 0); break;
    case 'pushLeft': draw(A, 1, -w * e, 0); draw(B, 1, w * (1 - e), 0); break;
    case 'pushUp': draw(A, 1, 0, -h * e); draw(B, 1, 0, h * (1 - e)); break;
    case 'whipPan': {
      const off = e * w; const blur = Math.sin(p * Math.PI) * 40;
      ctx.filter = `blur(${blur}px)`;
      for (let i = 0; i < 4; i++) { const o = i * blur * 0.6; draw(A, 0.5, -off - o, 0); draw(B, 0.5, w - off - o, 0); }
      ctx.filter = 'none'; if (p > 0.5) draw(B, (p - 0.5) * 2 * (1 - Math.sin(p * Math.PI) * 0.8), w - off, 0); break;
    }
    case 'zoomIn': case 'zoomOut': {
      const zin = type === 'zoomIn';
      const sa = zin ? 1 + e * 0.6 : 1 - e * 0.4, sb = zin ? 0.6 + 0.4 * e : 1.5 - 0.5 * e;
      const z = (img, s, a) => { if (!img) return; ctx.save(); ctx.translate(w / 2, h / 2); ctx.scale(s, s); ctx.translate(-w / 2, -h / 2); draw(img, a); ctx.restore(); };
      z(A, sa, 1 - e); z(B, sb, e); break;
    }
    case 'spin': {
      const r = (img, ang, s, a) => { if (!img) return; ctx.save(); ctx.translate(w / 2, h / 2); ctx.rotate(ang); ctx.scale(s, s); ctx.translate(-w / 2, -h / 2); draw(img, a); ctx.restore(); };
      r(A, e * Math.PI, 1 - e * 0.5, 1 - e); r(B, (e - 1) * Math.PI, 0.5 + e * 0.5, e); break;
    }
    case 'glitch': {
      const base = p < 0.5 ? A : B; draw(base);
      const other = p < 0.5 ? B : A; const k = Math.sin(p * Math.PI);
      const frame = Math.floor(t * 30);
      for (let i = 0; i < 14; i++) {
        if (hash(i * 7.1 + frame) > k) continue;
        const y = hash(i * 3.3 + frame * 1.7) * h, sh = hash(i + frame * 0.3) * h * 0.08 + 4, dx = (hash(i * 9.9 + frame) - 0.5) * w * 0.15 * k;
        const src = hash(i * 1.3 + frame) > 0.5 ? other : base; if (!src) continue;
        ctx.drawImage(src, 0, y, w, sh, dx, y, w, sh);
      }
      if (k > 0.3 && base) { ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.25 * k; ctx.drawImage(base, 8 * k, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; }
      break;
    }
    case 'slideUp': draw(A); draw(B, 1, 0, h * (1 - e)); break;
    case 'slideDown': draw(A); draw(B, 1, 0, -h * (1 - e)); break;
    case 'pushRight': draw(A, 1, w * e, 0); draw(B, 1, -w * (1 - e), 0); break;
    case 'pushDown': draw(A, 1, 0, h * e); draw(B, 1, 0, -h * (1 - e)); break;
    case 'split': { // doors open from the middle
      draw(B);
      if (A) { for (const side of [-1, 1]) { ctx.save(); ctx.beginPath(); ctx.rect(side < 0 ? 0 : w / 2, 0, w / 2, h); ctx.clip(); draw(A, 1, side * (w / 2) * e, 0); ctx.restore(); } }
      break;
    }
    case 'blinds': {
      draw(A); const n = 10, sh = h / n;
      ctx.save(); ctx.beginPath(); for (let i = 0; i < n; i++) ctx.rect(0, i * sh, w, sh * e + 0.5); ctx.clip(); draw(B); ctx.restore(); break;
    }
    case 'diamond': {
      draw(A); const r = (w + h) * 0.55 * e; ctx.save(); ctx.beginPath();
      ctx.moveTo(w / 2, h / 2 - r); ctx.lineTo(w / 2 + r, h / 2); ctx.lineTo(w / 2, h / 2 + r); ctx.lineTo(w / 2 - r, h / 2); ctx.closePath(); ctx.clip(); draw(B); ctx.restore(); break;
    }
    case 'heart': {
      draw(A); const s = Math.max(w, h) * 1.25 * e;
      ctx.save(); ctx.beginPath(); const cx = w / 2, cy = h / 2 + s * 0.08;
      ctx.moveTo(cx, cy + s * 0.35);
      ctx.bezierCurveTo(cx - s * 0.55, cy - s * 0.05, cx - s * 0.35, cy - s * 0.5, cx, cy - s * 0.22);
      ctx.bezierCurveTo(cx + s * 0.35, cy - s * 0.5, cx + s * 0.55, cy - s * 0.05, cx, cy + s * 0.35);
      ctx.closePath(); ctx.clip(); draw(B); ctx.restore(); break;
    }
    case 'clockWipe': {
      draw(A); const R = Math.hypot(w, h); ctx.save(); ctx.beginPath(); ctx.moveTo(w / 2, h / 2);
      ctx.arc(w / 2, h / 2, R, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * e); ctx.closePath(); ctx.clip(); draw(B); ctx.restore(); break;
    }
    case 'pixelate': {
      const k = Math.sin(p * Math.PI), size = Math.max(1, Math.round(k * Math.min(w, h) / 22));
      const src = p < 0.5 ? A : B; if (!src) { draw(B, e); break; }
      if (size <= 1) { draw(src); break; }
      const sw = Math.max(1, Math.round(w / size)), shh = Math.max(1, Math.round(h / size)), sm = tmp('px', sw, shh);
      sm.ctx.clearRect(0, 0, sw, shh); sm.ctx.drawImage(src, 0, 0, sw, shh);
      ctx.imageSmoothingEnabled = false; ctx.drawImage(sm.c, 0, 0, sw, shh, 0, 0, w, h); ctx.imageSmoothingEnabled = true; break;
    }
    case 'rgbSplit': {
      const k = Math.sin(p * Math.PI), src = p < 0.5 ? A : B; if (!src) { draw(B, e); break; }
      splitRGB(ctx, src, k * w * 0.03, w, h);
      if (k > 0.2) { const y = hash(Math.floor(t * 30)) * h, bh = h * 0.06 * k; ctx.drawImage(src, 0, y, w, bh, (hash(t * 7) - 0.5) * w * 0.08 * k, y, w, bh); }
      break;
    }
    case 'shake': {
      const k = Math.sin(p * Math.PI), f = Math.floor(t * 30);
      ctx.save(); ctx.translate((hash(f * 1.7) - 0.5) * w * 0.06 * k, (hash(f * 3.1) - 0.5) * h * 0.06 * k);
      draw(A, 1 - e); draw(B, e, 0, 0, A ? 'lighter' : 'source-over'); ctx.restore(); break;
    }
    case 'zoomBlur': {
      const k = Math.sin(p * Math.PI), src = p < 0.5 ? A : B;
      if (!src) { draw(B, e); break; }
      const base = p < 0.5 ? 1 + e * 0.5 : 1.5 - (e - 0.5) * 1;
      for (let i = 0; i < 6; i++) { const s = base + i * 0.04 * k; ctx.save(); ctx.translate(w / 2, h / 2); ctx.scale(s, s); ctx.translate(-w / 2, -h / 2); draw(src, i === 0 ? 1 : 0.28 * k); ctx.restore(); }
      break;
    }
    case 'squeeze': {
      const sq = (img, sx, a) => { if (!img || sx <= 0.001) return; ctx.save(); ctx.translate(w / 2, h / 2); ctx.scale(sx, 1); ctx.translate(-w / 2, -h / 2); draw(img, a); ctx.restore(); };
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h); sq(A, 1 - e, 1); sq(B, e, 1); break;
    }
    case 'bounceDrop': draw(A); draw(B, 1, 0, -h * (1 - bounceOut(p))); break;
    case 'tiles': { // colorful tiles flip in one by one
      draw(A); const cols = 8, rows = Math.max(3, Math.round((cols * h) / w)), tw = w / cols, th = h / rows;
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const i = r * cols + c, start = hash(i * 12.9898) * 0.6, q = Math.min(1, Math.max(0, (p - start) / 0.4));
        if (q <= 0 || !B) continue; const qe = bounceOut(q), dw = tw * qe, dh = th * qe;
        ctx.drawImage(B, c * tw, r * th, tw, th, c * tw + (tw - dw) / 2, r * th + (th - dh) / 2, dw + 0.5, dh + 0.5);
      }
      break;
    }
    case 'filmBurn': {
      draw(A, 1 - e); draw(B, e, 0, 0, A ? 'lighter' : 'source-over');
      const k = Math.sin(p * Math.PI), x = w * (0.2 + 0.6 * p), g = ctx.createRadialGradient(x, h * 0.45, 0, x, h * 0.45, Math.max(w, h) * 0.8);
      g.addColorStop(0, 'rgba(255,255,230,1)'); g.addColorStop(0.25, 'rgba(255,170,60,0.9)'); g.addColorStop(0.6, 'rgba(200,40,10,0.5)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = k; ctx.fillStyle = g; ctx.fillRect(0, 0, w, h); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; break;
    }
    case 'lightLeak': {
      draw(A, 1 - e); draw(B, e, 0, 0, A ? 'lighter' : 'source-over');
      const k = Math.sin(p * Math.PI), x0 = -w + p * w * 2.2, g = ctx.createLinearGradient(x0, 0, x0 + w, h);
      g.addColorStop(0, 'rgba(255,90,140,0)'); g.addColorStop(0.35, 'rgba(255,120,80,0.85)'); g.addColorStop(0.55, 'rgba(255,230,150,0.95)'); g.addColorStop(1, 'rgba(255,200,80,0)');
      ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = k; ctx.fillStyle = g; ctx.fillRect(0, 0, w, h); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; break;
    }
    case 'whipUp': {
      const off = e * h; const blur = Math.sin(p * Math.PI) * 40;
      ctx.filter = `blur(${blur}px)`;
      for (let i = 0; i < 4; i++) { const o = i * blur * 0.6; draw(A, 0.5, 0, -off - o); draw(B, 0.5, 0, h - off - o); }
      ctx.filter = 'none'; if (p > 0.5) draw(B, (p - 0.5) * 2 * (1 - Math.sin(p * Math.PI) * 0.8), 0, h - off); break;
    }
    case 'dissolve': default: draw(A, 1 - e); draw(B, e, 0, 0, A ? 'lighter' : 'source-over');
  }
}

function bounceOut(x) {
  const n = 7.5625, d = 2.75;
  if (x < 1 / d) return n * x * x;
  if (x < 2 / d) return n * (x -= 1.5 / d) * x + 0.75;
  if (x < 2.5 / d) return n * (x -= 2.25 / d) * x + 0.9375;
  return n * (x -= 2.625 / d) * x + 0.984375;
}
const tmps = {};
function tmp(key, w, h) {
  let t = tmps[key];
  if (!t) { const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h }); t = tmps[key] = { c, ctx: c.getContext('2d') }; }
  if (t.c.width !== w || t.c.height !== h) { t.c.width = w; t.c.height = h; }
  return t;
}
/** Draw `img` with its red channel shifted left and green/blue shifted right (chromatic split). */
export function splitRGB(ctx, img, off, w, h) {
  const r = tmp('splitR', w, h), cb = tmp('splitCB', w, h);
  for (const [t, col] of [[r, '#ff0000'], [cb, '#00ffff']]) {
    t.ctx.globalCompositeOperation = 'source-over'; t.ctx.clearRect(0, 0, w, h); t.ctx.drawImage(img, 0, 0, w, h);
    t.ctx.globalCompositeOperation = 'multiply'; t.ctx.fillStyle = col; t.ctx.fillRect(0, 0, w, h);
    t.ctx.globalCompositeOperation = 'destination-in'; t.ctx.drawImage(img, 0, 0, w, h);
  }
  ctx.save(); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'lighter'; ctx.drawImage(r.c, -off, 0); ctx.drawImage(cb.c, off, 0); ctx.restore();
}
