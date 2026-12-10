// Keyframe graph editor: value & speed graphs with draggable keys and Bézier handles.
import { h, clamp, rafThrottle } from '../core/util.js';
import { store } from '../core/store.js';
import { val, keyBz, EASES } from '../core/keyframes.js';
import { propOf, ownerOf } from './common.js';

let root, cv, ctx, title, easeBar, mode = 'value', selKey = -1, drag = null, view = null;

export function initGraph(el) {
  title = h('span.grow.muted', 'Graph Editor');
  const modeBtn = h('button.btn.small', { onclick: () => { mode = mode === 'value' ? 'speed' : 'value'; modeBtn.textContent = mode === 'value' ? 'Value graph' : 'Speed graph'; draw(); } }, 'Value graph');
  easeBar = h('span.row', ['linear', 'easeIn', 'easeOut', 'easeInOut', 'backOut', 'hold'].map((e) => h('button.btn.small', { title: `Set outgoing interpolation: ${e}`, onclick: () => setEase(e) }, { linear: '╱', easeIn: '⌒in', easeOut: 'out⌒', easeInOut: 'S', backOut: '↷', hold: '⊓' }[e])));
  const collapse = h('button.ibtn', { title: 'Collapse', onclick: () => { root.classList.toggle('collapsed'); collapse.textContent = root.classList.contains('collapsed') ? '▴' : '▾'; requestAnimationFrame(resize); } }, '▾');
  cv = h('canvas'); ctx = cv.getContext('2d');
  root = h('div#graph.collapsed.pro-only', h('div.ghd', h('b', '📈'), title, easeBar, modeBtn, collapse), cv);
  collapse.textContent = '▴';
  el.appendChild(root);
  new ResizeObserver(resize).observe(cv);
  cv.addEventListener('pointerdown', onDown);
  cv.addEventListener('dblclick', onDbl);
  store.on('ui', (p) => { if (p && p.graphProp && root.classList.contains('collapsed')) { root.classList.remove('collapsed'); collapse.textContent = '▾'; requestAnimationFrame(resize); } draw(); }); store.on('project', draw); store.on('time', draw); store.on('selection', () => { selKey = -1; draw(); });
}
function resize() { const r = cv.getBoundingClientRect(); cv.width = Math.max(1, r.width * devicePixelRatio); cv.height = Math.max(1, r.height * devicePixelRatio); drawNow(); }
const draw = rafThrottle(() => drawNow());

function ctxInfo() {
  const g = store.ui.graphProp; if (!g) return null;
  const owner = ownerOf(store.project, g); const prop = propOf(store.project, g);
  if (!owner || !prop) return null;
  return { g, owner, prop, dur: owner.duration || 1 };
}

function computeView(info, w, hh) {
  const { prop, dur } = info; const N = 160;
  let lo = Infinity, hi = -Infinity; const ys = [];
  for (let i = 0; i <= N; i++) { const t = (i / N) * dur; const v = mode === 'value' ? val(prop, t) : (val(prop, t + 0.01) - val(prop, t - 0.01)) / 0.02; ys.push(v); lo = Math.min(lo, v); hi = Math.max(hi, v); }
  if (mode === 'value') for (const k of prop.k || []) { lo = Math.min(lo, k.v); hi = Math.max(hi, k.v); }
  if (hi - lo < 1e-6) { hi += 1; lo -= 1; }
  const pad = (hi - lo) * 0.15; lo -= pad; hi += pad;
  const L = 44, R = 10, T = 10, B = 18;
  return { lo, hi, ys, N, X: (t) => L + (t / dur) * (w - L - R), Y: (v) => T + (1 - (v - lo) / (hi - lo)) * (hh - T - B), T_: (x) => ((x - L) / (w - L - R)) * dur, V_: (y) => lo + (1 - (y - T) / (hh - T - B)) * (hi - lo) };
}

function drawNow() {
  if (!cv || root.classList.contains('collapsed')) return;
  const dpr = devicePixelRatio, w = cv.width / dpr, hh = cv.height / dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.fillStyle = '#121219'; ctx.fillRect(0, 0, w, hh);
  const info = ctxInfo();
  if (!info) { title.textContent = 'Graph Editor — click a property label'; ctx.fillStyle = '#555'; ctx.font = '11px Inter'; ctx.fillText('No property selected', 12, 24); view = null; return; }
  title.textContent = `${info.g.label}${info.prop.k?.length ? '' : ' (not animated — toggle ⏱)'}`;
  const v = (view = computeView(info, w, hh));
  // grid
  ctx.strokeStyle = '#22222e'; ctx.fillStyle = '#6a6a7e'; ctx.font = '10px Roboto Mono'; ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) { const val_ = v.lo + ((v.hi - v.lo) * i) / 4; const y = v.Y(val_); ctx.beginPath(); ctx.moveTo(40, y); ctx.lineTo(w, y); ctx.stroke(); ctx.fillText(Math.abs(val_) >= 100 ? val_.toFixed(0) : val_.toFixed(2), 2, y + 3); }
  // playhead
  const lt = info.g.docId ? 0 : store.ui.time - info.owner.start;
  if (lt >= 0 && lt <= info.dur) { ctx.fillStyle = '#ff4d6d'; ctx.fillRect(v.X(lt), 0, 1, hh); }
  // curve
  ctx.strokeStyle = mode === 'value' ? '#22d3ee' : '#f472b6'; ctx.lineWidth = 2; ctx.beginPath();
  v.ys.forEach((y, i) => { const x = v.X((i / v.N) * info.dur); i ? ctx.lineTo(x, v.Y(y)) : ctx.moveTo(x, v.Y(y)); }); ctx.stroke();
  if (mode !== 'value') return;
  const ks = info.prop.k || [];
  // handles for selected key's segment
  if (selKey >= 0 && selKey < ks.length - 1 && ks[selKey].ease !== 'hold') {
    const a = ks[selKey], b = ks[selKey + 1], bz = keyBz(a);
    const h1 = [v.X(a.t + bz[0] * (b.t - a.t)), v.Y(a.v + bz[1] * (b.v - a.v))], h2 = [v.X(a.t + bz[2] * (b.t - a.t)), v.Y(a.v + bz[3] * (b.v - a.v))];
    ctx.strokeStyle = '#facc15'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(v.X(a.t), v.Y(a.v)); ctx.lineTo(...h1); ctx.moveTo(v.X(b.t), v.Y(b.v)); ctx.lineTo(...h2); ctx.stroke();
    ctx.fillStyle = '#facc15'; for (const p of [h1, h2]) { ctx.beginPath(); ctx.arc(p[0], p[1], 4.5, 0, 7); ctx.fill(); }
  }
  ks.forEach((k, i) => {
    const x = v.X(k.t), y = v.Y(k.v);
    ctx.fillStyle = i === selKey ? '#fff' : '#ffd166'; ctx.save(); ctx.translate(x, y); ctx.rotate(Math.PI / 4); ctx.fillRect(-4.5, -4.5, 9, 9); ctx.restore();
  });
}

function setEase(e) {
  const info = ctxInfo(); if (!info || selKey < 0) return;
  store.commit('Keyframe interpolation', (p) => { const pr = propOf(p, info.g); const k = pr.k[selKey]; if (!k) return; k.ease = e; delete k.bz; });
}

function onDown(e) {
  const info = ctxInfo(); if (!info || !view || mode !== 'value') return;
  const r = cv.getBoundingClientRect(); const x = e.clientX - r.left, y = e.clientY - r.top;
  const ks = info.prop.k || [];
  // handles
  if (selKey >= 0 && selKey < ks.length - 1 && ks[selKey].ease !== 'hold') {
    const a = ks[selKey], b = ks[selKey + 1], bz = keyBz(a);
    const hs = [[view.X(a.t + bz[0] * (b.t - a.t)), view.Y(a.v + bz[1] * (b.v - a.v))], [view.X(a.t + bz[2] * (b.t - a.t)), view.Y(a.v + bz[3] * (b.v - a.v))]];
    const hi = hs.findIndex(([hx, hy]) => Math.hypot(x - hx, y - hy) < 7);
    if (hi >= 0) { drag = { type: 'handle', hi, a: { ...a }, b: { ...b }, bz: [...bz] }; store.beginGesture('Edit Bézier'); return bind(); }
  }
  const ki = ks.findIndex((k) => Math.hypot(x - view.X(k.t), y - view.Y(k.v)) < 7);
  if (ki >= 0) { selKey = ki; drag = { type: 'key', ki }; store.beginGesture('Move keyframe'); draw(); return bind(); }
  selKey = -1; draw();
}
function bind() {
  const mv = (e) => onMove(e); const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); drag = null; store.endGesture(); };
  addEventListener('pointermove', mv); addEventListener('pointerup', up);
}
function onMove(e) {
  const info = ctxInfo(); if (!info || !drag) return;
  const r = cv.getBoundingClientRect(); const x = e.clientX - r.left, y = e.clientY - r.top;
  if (drag.type === 'key') {
    store.commit('Move keyframe', (p) => {
      const pr = propOf(p, info.g); const ks = pr.k; const k = ks[drag.ki]; if (!k) return;
      const lo = drag.ki > 0 ? ks[drag.ki - 1].t + 0.005 : 0, hi = drag.ki < ks.length - 1 ? ks[drag.ki + 1].t - 0.005 : info.dur;
      k.t = clamp(view.T_(x), lo, hi); k.v = Math.round(view.V_(y) * 1000) / 1000;
    });
  } else {
    const { a, b, bz, hi } = drag;
    const u = clamp((view.T_(x) - a.t) / (b.t - a.t || 1), 0, 1); const dv = b.v - a.v || 1e-6; const w = (view.V_(y) - a.v) / dv;
    const nb = [...bz]; if (hi === 0) { nb[0] = u; nb[1] = clamp(w, -2, 3); } else { nb[2] = u; nb[3] = clamp(w, -2, 3); }
    store.commit('Edit Bézier', (p) => { const k = propOf(p, info.g).k[selKey]; if (k) { k.ease = 'bezier'; k.bz = nb.map((n) => Math.round(n * 1000) / 1000); } });
  }
}
function onDbl(e) {
  const info = ctxInfo(); if (!info || !view || mode !== 'value') return;
  const r = cv.getBoundingClientRect(); const x = e.clientX - r.left, y = e.clientY - r.top;
  const ks = info.prop.k || [];
  const ki = ks.findIndex((k) => Math.hypot(x - view.X(k.t), y - view.Y(k.v)) < 7);
  store.commit(ki >= 0 ? 'Delete keyframe' : 'Add keyframe', (p) => {
    const pr = propOf(p, info.g);
    if (ki >= 0) { if (pr.k.length === 1) pr.v = pr.k[0].v; pr.k.splice(ki, 1); selKey = -1; }
    else { const t = clamp(view.T_(x), 0, info.dur); pr.k ||= []; pr.k.push({ t, v: val(pr, t), ease: 'linear' }); pr.k.sort((a, b) => a.t - b.t); }
  });
}
export { EASES };
