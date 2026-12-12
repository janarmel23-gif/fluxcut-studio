// Live preview cards for transitions and effects: drawn with the real engine on two sample
// pictures, so you can see each one before adding it. Hover a card to play it.
import { h } from '../core/util.js';
import { EFFECT_DEFS, TRANSITIONS, ANIM_LABELS, COMBO_LABELS, FILTERS } from '../core/defs.js';
import { newEffect } from '../core/model.js';
import { mixTransition } from '../engine/transitions.js';
import { applyEffects, motionMods, applyAnimPx } from '../engine/renderer.js';
import { mapper3D, drawMesh } from '../core/space3d.js';

const W = 240, H = 135;
const mk = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; c._ctx = c.getContext('2d'); return c; };
let samples = null;
/** Two colorful sample "photos": a beach (A) and a sunset over hills (B). */
function sample() {
  if (samples) return samples;
  const a = mk(), g = a._ctx;
  let gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, '#3b82c4'); gr.addColorStop(0.55, '#9fd3f0'); g.fillStyle = gr; g.fillRect(0, 0, W, H);
  g.fillStyle = '#ffd34d'; g.beginPath(); g.arc(W * 0.78, H * 0.25, 16, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#1aa3b8'; g.fillRect(0, H * 0.55, W, H * 0.15);
  g.fillStyle = '#e9cf98'; g.fillRect(0, H * 0.7, W, H * 0.3);
  g.strokeStyle = '#7a4a22'; g.lineWidth = 5; g.beginPath(); g.moveTo(W * 0.2, H * 0.92); g.quadraticCurveTo(W * 0.24, H * 0.6, W * 0.3, H * 0.32); g.stroke();
  g.fillStyle = '#2f9e44'; for (let i = 0; i < 6; i++) { g.save(); g.translate(W * 0.3, H * 0.32); g.rotate(-2.6 + i * 0.95); g.beginPath(); g.ellipse(18, 0, 22, 5, 0, 0, Math.PI * 2); g.fill(); g.restore(); }
  g.fillStyle = '#e8590c'; g.beginPath(); g.arc(W * 0.55, H * 0.8, 6, 0, Math.PI * 2); g.fill(); g.fillRect(W * 0.55 - 5, H * 0.8, 10, 16);
  g.fillStyle = '#d6336c'; g.beginPath(); g.arc(W * 0.63, H * 0.8, 6, 0, Math.PI * 2); g.fill(); g.fillRect(W * 0.63 - 5, H * 0.8, 10, 16);
  const b = mk(), k = b._ctx;
  gr = k.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, '#5b2a86'); gr.addColorStop(0.5, '#f76707'); gr.addColorStop(0.75, '#ffd8a8'); k.fillStyle = gr; k.fillRect(0, 0, W, H);
  k.fillStyle = '#fff3bf'; k.beginPath(); k.arc(W * 0.5, H * 0.62, 20, 0, Math.PI * 2); k.fill();
  k.fillStyle = '#3b2154'; k.beginPath(); k.moveTo(0, H); k.lineTo(0, H * 0.7); k.lineTo(W * 0.25, H * 0.48); k.lineTo(W * 0.45, H * 0.72); k.lineTo(W * 0.7, H * 0.45); k.lineTo(W, H * 0.68); k.lineTo(W, H); k.fill();
  k.fillStyle = '#20123a'; k.fillRect(0, H * 0.86, W, H * 0.14);
  samples = { a, b };
  return samples;
}

function card(name, draw, { onPick, drag, loop = 1.6, still = 0.5, title } = {}) {
  const cv = mk();
  let raf = 0, t0 = 0;
  const paint = (t) => { cv._ctx.setTransform(1, 0, 0, 1, 0, 0); cv._ctx.globalAlpha = 1; cv._ctx.globalCompositeOperation = 'source-over'; cv._ctx.filter = 'none'; cv._ctx.clearRect(0, 0, W, H); try { draw(cv._ctx, t); } catch (e) { console.warn('preview', name, e); } };
  const el = h('div.txt-card.compact.fx-prev', {
    tabIndex: 0, role: 'button', title: title || `${name}: click to add · drag onto a clip`, draggable: !!drag,
    onclick: () => onPick?.(), onkeydown: (e) => { if (e.key === 'Enter') onPick?.(); },
    onpointerenter: () => { if (raf) return; t0 = performance.now(); const f = (now) => { paint(((now - t0) / 1000) % loop); raf = requestAnimationFrame(f); }; raf = requestAnimationFrame(f); },
    onpointerleave: () => { cancelAnimationFrame(raf); raf = 0; paint(still); },
  }, h('div.txt-stage', cv), h('div.txt-nm', name, h('span.txt-add', '+ Add')));
  if (drag) el.addEventListener('dragstart', (e) => e.dataTransfer.setData(drag[0], drag[1]));
  paint(still);
  return el;
}

/** Transition card: plays picture A → picture B. */
export function transitionCard(key, onPick) {
  const { a, b } = sample();
  return card(TRANSITIONS[key] || key, (ctx, t) => {
    // 0–0.3 s hold A, 0.3–1.3 s transition, 1.3–1.6 s hold B
    const p = Math.min(1, Math.max(0, (t - 0.3) / 1.0));
    mixTransition(ctx, a, b, key, p, W, H, t);
  }, { onPick, drag: ['fc/transition', key], loop: 1.6, still: 0.8 });
}

/** Effect card: the effect on picture A (motion effects move it; time effects play on hover). */
/** Draw picture `img` moved by motion mods `m` (preview space is 1/8 of 1080p). */
function drawMoved(ctx, img, m, t, work) {
  ctx.fillStyle = '#16161d'; ctx.fillRect(0, 0, W, H);
  let src = img;
  if (m.px) { work._ctx.setTransform(1, 0, 0, 1, 0, 0); work._ctx.globalCompositeOperation = 'copy'; work._ctx.drawImage(img, 0, 0); work._ctx.globalCompositeOperation = 'source-over'; applyAnimPx(work, m.px, t); src = work; }
  ctx.save(); ctx.globalAlpha = Math.max(0, Math.min(1, m.alpha)); if (m.blur > 0.3) ctx.filter = `blur(${m.blur / 8}px)`;
  if (m.drx || m.dry || m.dz) { // real 3D: same perspective camera as the renderer, at card scale (1080p values ÷ 8)
    ctx.translate(W / 2, H / 2);
    const map = mapper3D({ x: m.dx / 8, y: m.dy / 8, z: m.dz / 8, rot: m.drot, rx: m.drx, ry: m.dry, sx: m.s * 0.8 * m.kx, sy: m.s * 0.8 * m.ky, ax: 0, ay: 0 }, W, H);
    drawMesh(ctx, src, 0, 0, W, H, -W / 2, -H / 2, W, H, map, 8); ctx.restore(); return;
  }
  ctx.translate(W / 2 + m.dx / 8, H / 2 + m.dy / 8); ctx.rotate((m.drot * Math.PI) / 180); ctx.scale(m.s * 0.8 * m.kx, m.s * 0.8 * m.ky); ctx.drawImage(src, -W / 2, -H / 2); ctx.restore();
}

/** Animation card for the Animation panel: kind = animIn | animOut | combo. */
export function animCard(kind, style, onPick, { on = false } = {}) {
  const { a } = sample(); const fx = newEffect(kind); fx.data.style = style;
  const dur = kind === 'combo' ? 3 : 1.6;
  const fake = { type: 'image', start: 0, duration: dur, effects: [fx] };
  const env = { W: 1920, H: 1080, beats: [], scale: W / 1920 }, work = mk();
  const name = (kind === 'combo' ? COMBO_LABELS : ANIM_LABELS)[style] || style;
  const el = card(name, (ctx, t) => drawMoved(ctx, a, motionMods(fake, kind === 'animOut' ? Math.min(dur, t + dur - 1.2) : t, env), t, work),
    { onPick, loop: kind === 'combo' ? 3 : 1.6, still: kind === 'animIn' ? 0.25 : kind === 'animOut' ? 0.95 : 0.6, title: `${name}: click to use · hover to preview` });
  if (on) el.classList.add('on');
  return el;
}

export function effectCard(key, onPick) {
  const def = EFFECT_DEFS[key]; const { a } = sample();
  const fx = newEffect(key);
  if (key === 'lut') fx.data.preset = 'tealOrange';
  const clipDur = 2.4;
  const fake = { type: 'image', start: 0, duration: clipDur, effects: [fx] };
  const env = { W: 1920, H: 1080, beats: [], scale: W / 1920 }; // motion values come out in 1080p pixels
  const work = mk();
  return card(def.name, (ctx, t) => {
    if (def.motion) {
      drawMoved(ctx, a, motionMods(fake, t, env), t, work); return;
    }
    work._ctx.setTransform(1, 0, 0, 1, 0, 0); work._ctx.globalCompositeOperation = 'copy'; work._ctx.drawImage(a, 0, 0); work._ctx.globalCompositeOperation = 'source-over';
    applyEffects(work, [fx], t, env, W / 1920, fake);
    ctx.drawImage(work, 0, 0);
  }, { onPick, drag: ['fc/effect', key], loop: def.motion ? clipDur : 3, still: def.motion ? (key === 'animOut' ? clipDur - 0.25 : key === 'animIn' ? 0.25 : 0.9) : 0.9 });
}

/** Filter card: the look on picture A, with a before/after split while hovering. */
export function filterCard(look, onPick) {
  const { a } = sample(); const fx = newEffect('filter'); fx.data.look = look;
  const env = { W: 1920, H: 1080, beats: [], scale: W / 1920 }, work = mk();
  const fake = { type: 'image', start: 0, duration: 3, effects: [fx] };
  work._ctx.drawImage(a, 0, 0); applyEffects(work, [fx], 0, env, W / 1920, fake);
  return card(FILTERS[look].name, (ctx, t) => {
    ctx.drawImage(work, 0, 0);
    if (t !== 0.5) { const x = W * (0.5 + 0.45 * Math.sin(t * Math.PI)); ctx.save(); ctx.beginPath(); ctx.rect(x, 0, W - x, H); ctx.clip(); ctx.drawImage(a, 0, 0); ctx.restore(); ctx.fillStyle = '#fff'; ctx.fillRect(x - 1, 0, 2, H); }
  }, { onPick, drag: ['fc/filter', look], loop: 2, still: 0.5, title: `${FILTERS[look].name}: click to use · hover to compare with the original` });
}
