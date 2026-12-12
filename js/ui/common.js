// Shared UI widgets: toasts, modals, context menus, collapsible sections, keyframeable property rows.
import { h, clamp, round } from '../core/util.js';
import { store } from '../core/store.js';
import { val, setVal, isAnimated, toggleAnimation, keyAt, addKey, removeKeyAt, nextKeyTime, prevKeyTime } from '../core/keyframes.js';
import { exprScope, exprErrors } from '../engine/exprEnv.js';

export function toast(msg, kind = '', ms = 3200) {
  const el = h('div.toast' + (kind ? '.' + kind : ''), msg);
  document.getElementById('toasts').appendChild(el);
  setTimeout(() => el.remove(), ms);
}

export function modal(title, body, buttons = [{ label: 'Close' }], opts = {}) {
  return new Promise((resolve) => {
    const close = (v) => { bg.remove(); document.removeEventListener('keydown', onKey, true); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(null); } };
    const bg = h('div.modal-bg', { onmousedown: (e) => { if (e.target === bg && !opts.sticky) close(null); } },
      h('div.modal', { style: opts.width ? { width: opts.width } : null },
        h('div.mh', title), h('div.mb', body),
        buttons.length ? h('div.mf', buttons.map((b) => h('button.btn' + (b.primary ? '.primary' : ''), { onclick: async () => { if (b.onClick) { const r = await b.onClick(); if (r === false) return; close(r ?? b.value ?? b.label); } else close(b.value ?? b.label); } }, b.label))) : null));
    document.body.appendChild(bg);
    document.addEventListener('keydown', onKey, true);
    bg.close = close;
    if (opts.onOpen) opts.onOpen(bg, close);
  });
}
export async function confirmDlg(title, text, ok = 'OK') {
  return (await modal(title, h('div', text), [{ label: 'Cancel', value: false }, { label: ok, primary: true, value: true }])) === true;
}
export async function promptDlg(title, def = '') {
  const inp = h('input', { type: 'text', value: def, style: { width: '100%' } });
  // Enter confirms, like OK
  inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); inp.closest('.modal')?.querySelector('.mf .btn.primary')?.click(); } });
  const r = await modal(title, inp, [{ label: 'Cancel', value: null }, { label: 'OK', primary: true, onClick: () => inp.value }], { onOpen: () => setTimeout(() => inp.select(), 10) });
  return r;
}

export function contextMenu(x, y, items) {
  document.querySelectorAll('.ctx-menu').forEach((m) => m.remove());
  const m = h('div.ctx-menu.drop', { style: { display: 'block', left: x + 'px', top: y + 'px' } },
    items.map((it) => it === '-' ? h('div.sep') : h('div.item', { onclick: () => { m.remove(); it.action(); }, style: it.disabled ? { opacity: 0.4, pointerEvents: 'none' } : null }, it.label, it.key ? h('kbd', it.key) : null)));
  document.body.appendChild(m);
  const r = m.getBoundingClientRect();
  if (r.bottom > innerHeight) m.style.top = Math.max(4, y - r.height) + 'px';
  if (r.right > innerWidth) m.style.left = Math.max(4, x - r.width) + 'px';
  setTimeout(() => document.addEventListener('mousedown', function off(e) { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('mousedown', off); } }), 0);
}

const closedSects = new Set(JSON.parse(localStorageGet('fc.closed') || '[]'));
function localStorageGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function localStorageSet(k, v) { try { localStorage.setItem(k, v); } catch {} }
export function section(title, body, opts = {}) {
  const key = opts.key || title;
  const el = h('div.sect' + (closedSects.has(key) ? '.closed' : ''),
    h('div.hd', { onclick: (e) => { if (e.target.closest('.no-toggle')) return; el.classList.toggle('closed'); el.classList.contains('closed') ? closedSects.add(key) : closedSects.delete(key); localStorageSet('fc.closed', JSON.stringify([...closedSects])); } },
      h('span.tw', '▼'), title, h('span.sp'), opts.extra ? h('span.no-toggle', opts.extra) : null),
    h('div.bd', body));
  return el;
}

// ── property references ──────────────────────────────────────────────
export function ownerOf(p, ref) {
  if (ref.docId) return p.imageDocs[ref.docId]?.layers.find((l) => l.id === ref.clipId) || null;
  if (ref.busId) return ref.busId === 'master' ? p.master : p.buses?.[ref.busId] || null;
  if (ref.trackId) return p.tracks.find((t) => t.id === ref.trackId) || null;
  return p.clips[ref.clipId] || null;
}
/** Audio-effect params live on clip.audio.fx, track.fx, bus.fx or master.fx; timeline-level ones use timeline time. */
const timelineRef = (ref) => !!(ref.trackId || ref.busId);
export function propOf(p, ref) {
  const c = ownerOf(p, ref); if (!c) return null;
  if (ref.afxId) return (timelineRef(ref) ? c.fx : c.audio?.fx)?.find((f) => f.id === ref.afxId)?.params[ref.key] || null;
  if (ref.fxId) return c.effects.find((f) => f.id === ref.fxId)?.params[ref.key] || null;
  // 3D props (rotX / rotY / z) are made the first time they are used, so older clips stay as they were
  if (!c.props[ref.key] && (ref.key === 'rotX' || ref.key === 'rotY' || ref.key === 'z') && c.props.x) c.props[ref.key] = { v: 0, k: [] };
  return c.props[ref.key] || null;
}
export function localTime(p, ref) {
  if (ref.docId) return 0;
  if (timelineRef(ref)) return store.ui.time;
  const c = p.clips[ref.clipId]; return c ? store.ui.time - c.start : 0;
}

/** A keyframeable numeric row: [⏱] label [slider] [number] [◀◆▶] */
export function propRow(ref, spec, refreshers) {
  const { label, min = -1000, max = 1000, step = 0.1, unit = '', onAfter } = spec;
  const sw = h('button.sw-btn', { title: 'Toggle animation (stopwatch)' }, '⏱');
  const lab = h('label', { title: `${label} — drag to scrub` }, label);
  const rng = h('input', { type: 'range', min, max, step });
  const num = h('input', { type: 'number', step });
  const prev = h('button.ibtn', { title: 'Previous keyframe' }, '◀');
  const dia = h('button.ibtn.kf-dia', { title: 'Add/remove keyframe' }, '◆');
  const next = h('button.ibtn', { title: 'Next keyframe' }, '▶');
  const ex = timelineRef(ref) || ref.docId ? null : h('button.ibtn.expr-btn', { title: 'Expression: drive this value with a formula (wiggle, follow the music, pulse to the beat…)', onclick: () => import('./exprUI.js').then((m) => m.exprDialog(ref, label)) }, '=');
  const row = h('div.prop', sw, lab, rng, num, h('div.kf', prev, dia, next, ex));
  const P = () => propOf(store.project, ref);
  const T = () => localTime(store.project, ref);
  const set = (v, label2) => {
    v = clamp(Number(v), spec.hardMin ?? -1e9, spec.hardMax ?? 1e9);
    store.commit(label2 || `Change ${label}`, (p) => { const pr = propOf(p, ref); if (pr) setVal(pr, T(), v); });
    onAfter && onAfter(v);
  };
  rng.addEventListener('pointerdown', () => store.beginGesture(`Change ${label}`));
  rng.addEventListener('input', () => { store.beginGesture(`Change ${label}`); set(rng.value); });
  rng.addEventListener('change', () => store.endGesture());
  num.addEventListener('change', () => set(num.value));
  num.addEventListener('keydown', (e) => e.stopPropagation());
  sw.onclick = () => store.commit(`Animate ${label}`, (p) => { const pr = propOf(p, ref); if (pr) toggleAnimation(pr, T()); });
  dia.onclick = () => store.commit('Keyframe', (p) => { const pr = propOf(p, ref); if (!pr) return; if (keyAt(pr, T())) removeKeyAt(pr, T()); else addKey(pr, T()); });
  prev.onclick = () => { const t = prevKeyTime(P(), T()); if (t != null) jump(t); };
  next.onclick = () => { const t = nextKeyTime(P(), T()); if (t != null) jump(t); };
  const jump = (lt) => { if (ref.docId) return; if (timelineRef(ref)) { store.setTime(lt); return; } const c = store.project.clips[ref.clipId]; if (c) store.setTime(c.start + lt); };
  // drag-scrub on label
  lab.addEventListener('pointerdown', (e) => {
    e.preventDefault(); const x0 = e.clientX, v0 = val(P(), T()); lab.setPointerCapture(e.pointerId);
    store.beginGesture(`Change ${label}`);
    const mv = (ev) => { const d = (ev.clientX - x0) * Math.max(step, (max - min) / 400) * (ev.shiftKey ? 5 : 1); set(v0 + d); };
    const up = () => { lab.removeEventListener('pointermove', mv); lab.removeEventListener('pointerup', up); store.endGesture(); };
    lab.addEventListener('pointermove', mv); lab.addEventListener('pointerup', up);
  });
  lab.addEventListener('dblclick', () => { if (spec.def != null) set(spec.def, `Reset ${label}`); });
  lab.addEventListener('contextmenu', (e) => { e.preventDefault(); if (!timelineRef(ref)) store.setUI({ graphProp: { ...ref, label, min, max } }); });
  const refresh = () => {
    const pr = P(); if (!pr) return;
    if (pr.expr) exprScope(store.project, ownerOf(store.project, ref));
    const v = val(pr, T());
    if (ex) { ex.classList.toggle('on', !!pr.expr); const err = pr.expr && exprErrors.get(pr); ex.classList.toggle('err', !!err); ex.title = pr.expr ? `Expression: ${pr.expr}${err ? `\n⚠ ${err}` : ''}\n(click to edit)` : 'Expression: drive this value with a formula (wiggle, follow the music, pulse to the beat…)'; }
    if (document.activeElement !== num) num.value = round(v, step < 1 ? 2 : 0);
    if (document.activeElement !== rng || !store.inGesture) rng.value = v;
    const anim = isAnimated(pr);
    sw.classList.toggle('on', anim);
    prev.style.visibility = next.style.visibility = dia.style.visibility = anim ? 'visible' : 'hidden';
    dia.classList.toggle('on', !!keyAt(pr, T()));
    lab.style.color = store.ui.graphProp && store.ui.graphProp.key === ref.key && store.ui.graphProp.fxId === ref.fxId && store.ui.graphProp.clipId === ref.clipId ? 'var(--accent2)' : '';
  };
  lab.addEventListener('click', () => { if (!timelineRef(ref)) store.setUI({ graphProp: { ...ref, label, min, max } }); });
  refreshers.push(refresh); refresh();
  if (unit) num.title = unit;
  return row;
}

/** Static (non-animatable) field row. */
export function field(label, input) { return h('div.field', h('label', { title: label }, label), input); }

export function selectEl(options, value, onChange) {
  const s = h('select', { onchange: () => onChange(s.value) }, Object.entries(options).map(([k, v]) => h('option', { value: k, selected: k === value }, v)));
  s.addEventListener('keydown', (e) => e.stopPropagation());
  return s;
}
export function numInput(value, onChange, opts = {}) {
  const i = h('input', { type: 'number', value, step: opts.step ?? 0.1, min: opts.min, max: opts.max, style: { width: opts.width || '100%' } });
  i.addEventListener('change', () => onChange(Number(i.value)));
  i.addEventListener('keydown', (e) => e.stopPropagation());
  return i;
}
export function textInput(value, onChange, opts = {}) {
  const i = h(opts.multiline ? 'textarea' : 'input', { type: 'text', value, rows: opts.rows || 2, placeholder: opts.placeholder || '' });
  if (opts.multiline) i.value = value;
  i.addEventListener(opts.live ? 'input' : 'change', () => onChange(i.value));
  i.addEventListener('keydown', (e) => e.stopPropagation());
  return i;
}
export function colorInput(value, onChange) {
  const i = h('input', { type: 'color', value });
  i.addEventListener('pointerdown', () => store.beginGesture('Change color'));
  i.addEventListener('input', () => onChange(i.value));
  i.addEventListener('change', () => { onChange(i.value); store.endGesture(); });
  return i;
}
export function rangeInput(value, min, max, step, onChange, label = 'Change value') {
  const r = h('input', { type: 'range', min, max, step, value });
  r.addEventListener('pointerdown', () => store.beginGesture(label));
  r.addEventListener('input', () => { store.beginGesture(label); onChange(Number(r.value)); });
  r.addEventListener('change', () => store.endGesture());
  return r;
}
export function checkbox(label, checked, onChange) {
  const c = h('input', { type: 'checkbox', checked });
  c.addEventListener('change', () => onChange(c.checked));
  return h('label.chk', c, label);
}
