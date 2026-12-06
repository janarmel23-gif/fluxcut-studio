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
    case 'dissolve': default: draw(A, 1 - e); draw(B, e, 0, 0, A ? 'lighter' : 'source-over');
  }
}
