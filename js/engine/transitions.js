// Transition mixers: combine outgoing layer A (may be null) and incoming layer B
// into `ctx` for progress p ∈ [0,1].
import { hash } from '../core/util.js';
import { interpolate } from './interp.js';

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
    // ── pack: 3D, organic and smart transitions ──
    case 'morphCut': { // hides a jump cut: optical-flow in-betweens from A to B, cross-fade where it can't
      const o = A && B ? interpolate(A, B, e, 'morph:' + Math.round(t * 1000)) : null;
      if (o) { ctx.drawImage(o, 0, 0, w, h); break; }
      draw(A, 1 - e); draw(B, e, 0, 0, A ? 'lighter' : 'source-over'); break;
    }
    case 'lumaWipe': { // bright parts of the new shot appear first
      if (!A) { draw(B, e); break; }
      const s = 0.12, edge = p * (1 + 2 * s) - s, ta = tmp('lwA', w, h), tb = tmp('lwB', w, h);
      ta.ctx.globalCompositeOperation = 'copy'; ta.ctx.drawImage(A, 0, 0); tb.ctx.globalCompositeOperation = 'copy'; tb.ctx.drawImage(B, 0, 0);
      const ia = ta.ctx.getImageData(0, 0, w, h), ib = tb.ctx.getImageData(0, 0, w, h), a = ia.data, b = ib.data;
      for (let i = 0; i < a.length; i += 4) {
        const L = (0.299 * b[i] + 0.587 * b[i + 1] + 0.114 * b[i + 2]) / 255, k = Math.min(1, Math.max(0, (edge - (1 - L)) / s + 0.5));
        a[i] += (b[i] - a[i]) * k; a[i + 1] += (b[i + 1] - a[i + 1]) * k; a[i + 2] += (b[i + 2] - a[i + 2]) * k; a[i + 3] += (b[i + 3] - a[i + 3]) * k;
      }
      ta.ctx.putImageData(ia, 0, 0); ctx.drawImage(ta.c, 0, 0); break;
    }
    case 'cubeSpin': { // the picture is a cube face turning away, the next face turning in
      const th = e * Math.PI / 2, d = 2.2; // camera distance in half-widths
      const face = (img, ang) => { // ang = which way the face looks (0 = at the camera); project its two vertical edges
        if (!img) return;
        const cx = Math.sin(ang), cz = Math.cos(ang); // face centre on the unit cube (half-width 1)
        if (cz <= 0.01) return;
        const ex = Math.cos(ang), ez = -Math.sin(ang); // face's horizontal direction
        const P = (sx) => { const X = cx + ex * sx, Z = cz + ez * sx, k = d / (d + 1 - Z); return [w / 2 + X * (w / 2) * k * 0.8, k * 0.8]; };
        const [xl, kl] = P(-1), [xr, kr] = P(1);
        persp(ctx, img, xl, xr, kl, kr, w, h);
      };
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
      face(A, -th); face(B, Math.PI / 2 - th); break;
    }
    case 'flip3d': { // a card flipping over: A shrinks to its edge, B opens from it
      const th = e * Math.PI, img = th < Math.PI / 2 ? A : B, ang = th < Math.PI / 2 ? th : th - Math.PI, d = 3;
      const c = Math.cos(ang), s = Math.sin(ang), P = (sx) => { const X = sx * c, Z = -sx * s, k = d / (d - Z); return [w / 2 + X * (w / 2) * k, k]; };
      const [xl, kl] = P(-1), [xr, kr] = P(1);
      if (img) persp(ctx, img, xl, xr, kl, kr, w, h);
      break;
    }
    case 'pageCurl': { // the page lifts from the bottom-right corner and peels away
      draw(B);
      if (!A) break;
      const dx = -1, dy = -0.6, len = Math.hypot(dx, dy), nx = dx / len, ny = dy / len; // fold line moves along n
      const D = (w * Math.abs(nx) + h * Math.abs(ny)) * 1.15, pos = e * D;
      const px = w + nx * pos, py = h + ny * pos; // a point on the fold line
      const lx = -ny, ly = nx; // fold line direction
      const big = Math.hypot(w, h) * 2;
      ctx.save(); ctx.beginPath(); // keep A on the not-yet-folded side
      ctx.moveTo(px + lx * big, py + ly * big); ctx.lineTo(px - lx * big, py - ly * big); ctx.lineTo(px - lx * big + nx * big, py - ly * big + ny * big); ctx.lineTo(px + lx * big + nx * big, py + ly * big + ny * big); ctx.closePath(); ctx.clip();
      draw(A); ctx.restore();
      // the flap: A's folded part mirrored over the fold line, with shading
      ctx.save(); ctx.beginPath();
      ctx.moveTo(px + lx * big, py + ly * big); ctx.lineTo(px - lx * big, py - ly * big); ctx.lineTo(px - lx * big + nx * big, py - ly * big + ny * big); ctx.lineTo(px + lx * big + nx * big, py + ly * big + ny * big); ctx.closePath(); ctx.clip();
      const m = [1 - 2 * nx * nx, -2 * nx * ny, -2 * nx * ny, 1 - 2 * ny * ny], c0 = px * nx + py * ny;
      ctx.transform(m[0], m[1], m[2], m[3], 2 * c0 * nx, 2 * c0 * ny);
      ctx.save(); ctx.beginPath(); // only the part of A that was beyond the fold
      ctx.moveTo(px + lx * big, py + ly * big); ctx.lineTo(px - lx * big, py - ly * big); ctx.lineTo(px - lx * big - nx * big, py - ly * big - ny * big); ctx.lineTo(px + lx * big - nx * big, py + ly * big - ny * big); ctx.closePath(); ctx.clip();
      draw(A); ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fillRect(-w, -h, w * 3, h * 3); ctx.restore(); ctx.restore();
      // a soft shadow along the fold, on the page underneath
      const g = ctx.createLinearGradient(px, py, px - nx * 30, py - ny * 30); g.addColorStop(0, 'rgba(0,0,0,0.35)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.save(); ctx.beginPath(); ctx.moveTo(px + lx * big, py + ly * big); ctx.lineTo(px - lx * big, py - ly * big); ctx.lineTo(px - lx * big - nx * 30, py - ly * big - ny * 30); ctx.lineTo(px + lx * big - nx * 30, py + ly * big - ny * 30); ctx.closePath(); ctx.fillStyle = g; ctx.fill(); ctx.restore();
      break;
    }
    case 'swirl': { // twist A into a whirlpool, untwist B out of it
      const img = p < 0.5 ? A : B, k = Math.sin(p * Math.PI) * 6;
      if (!img) break;
      const ti = tmp('swS', w, h); ti.ctx.globalCompositeOperation = 'copy'; ti.ctx.drawImage(img, 0, 0);
      const src = ti.ctx.getImageData(0, 0, w, h), out = ti.ctx.createImageData(w, h), s = src.data, d = out.data, R = Math.min(w, h) * 0.6, cx = w / 2, cy = h / 2;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const rx = x - cx, ry = y - cy, r = Math.hypot(rx, ry), i = (y * w + x) * 4;
        let sx = x, sy = y; if (r < R) { const a = k * (1 - r / R) ** 2, ca = Math.cos(a), sa = Math.sin(a); sx = Math.round(cx + rx * ca - ry * sa); sy = Math.round(cy + rx * sa + ry * ca); }
        if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue; const j = (sy * w + sx) * 4; d[i] = s[j]; d[i + 1] = s[j + 1]; d[i + 2] = s[j + 2]; d[i + 3] = s[j + 3];
      }
      ti.ctx.putImageData(out, 0, 0); ctx.drawImage(ti.c, 0, 0);
      const fade = 1 - Math.abs(p - 0.5) * 2; if (fade > 0.6) { ctx.globalAlpha = (fade - 0.6) * 1.5; ctx.drawImage(p < 0.5 ? (B || ti.c) : (A || ti.c), 0, 0); ctx.globalAlpha = 1; }
      break;
    }
    case 'inkReveal': { // the new shot spreads in like ink / a brush stroke
      draw(A);
      if (!B) break;
      const gw = 48, gh = Math.max(8, Math.round((48 * h) / w)), m = tmp('inkM', gw, gh), id = m.ctx.createImageData(gw, gh), md = id.data;
      for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
        const n = 0.55 * hash(Math.floor(x / 6) * 13.1 + Math.floor(y / 6) * 7.7) + 0.3 * hash(Math.floor(x / 3) * 3.3 + Math.floor(y / 3) * 9.1) + 0.15 * hash(x * 1.7 + y * 31.3);
        const r = Math.hypot((x / gw - 0.35) * (w / h), y / gh - 0.6) / 1.2, v = r * 0.65 + n * 0.35, k = Math.min(1, Math.max(0, (p * 1.3 - v) / 0.08));
        md[(y * gw + x) * 4 + 3] = k * 255;
      }
      m.ctx.putImageData(id, 0, 0);
      const tb = tmp('inkB', w, h); tb.ctx.globalCompositeOperation = 'copy'; tb.ctx.drawImage(B, 0, 0); tb.ctx.globalCompositeOperation = 'destination-in'; tb.ctx.imageSmoothingEnabled = true; tb.ctx.filter = `blur(${Math.max(1, w / 260)}px)`; tb.ctx.drawImage(m.c, 0, 0, w, h); tb.ctx.filter = 'none';
      ctx.drawImage(tb.c, 0, 0); break;
    }
    case 'smoothZoom': { // fly into the old shot and out of the new one, with motion blur — reads as one move
      const z = p < 0.5 ? 1 + ease(p * 2) * 2.5 : 3.5 - ease((p - 0.5) * 2) * 2.5, img = p < 0.5 ? A : B, blur = Math.sin(p * Math.PI);
      if (!img) break;
      for (let i = 0; i < 6; i++) { const s = z * (1 + blur * 0.06 * i); ctx.save(); ctx.globalAlpha = i ? 0.35 / i : 1; ctx.translate(w / 2, h / 2); ctx.scale(s, s); ctx.translate(-w / 2, -h / 2); ctx.drawImage(img, 0, 0); ctx.restore(); }
      break;
    }
    case 'dissolve': default: draw(A, 1 - e); draw(B, e, 0, 0, A ? 'lighter' : 'source-over');
  }
}

/** Draw img as a plane between screen x xl→xr whose edge heights are scaled kl / kr (perspective), in vertical strips. */
function persp(ctx, img, xl, xr, kl, kr, w, h) {
  if (Math.abs(xr - xl) < 0.5) return;
  const n = Math.min(160, Math.max(24, Math.round(Math.abs(xr - xl) / 6))), iw = img.width || w, ih = img.height || h;
  for (let i = 0; i < n; i++) {
    const u0 = i / n, u1 = (i + 1) / n;
    // perspective-correct texture coordinate: interpolate 1/k
    const iz0 = (1 - u0) / kl + u0 / kr, iz1 = (1 - u1) / kl + u1 / kr, s0 = (u0 / kr) / iz0, s1 = (u1 / kr) / iz1, k = 2 / (iz0 + iz1);
    const x0 = xl + (xr - xl) * u0, x1 = xl + (xr - xl) * u1, sh = h * k;
    const sx = Math.min(s0, s1) * iw, sw = Math.max(1, Math.abs(s1 - s0) * iw);
    ctx.drawImage(img, sx, 0, sw, ih, Math.min(x0, x1) - 0.5, (h - sh) / 2, Math.abs(x1 - x0) + 1, sh);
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
