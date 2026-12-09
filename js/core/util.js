// Shared helpers: ids, math, time formatting, DOM building, events.

let _idc = 0;
export const uid = (p = 'id') => `${p}_${Date.now().toString(36)}${(_idc++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => t * t * (3 - 2 * t);
export const dbToGain = (db) => (db <= -60 ? 0 : Math.pow(10, db / 20));
export const gainToDb = (g) => (g <= 0.000001 ? -120 : 20 * Math.log10(g));
export const round = (v, n = 3) => Math.round(v * 10 ** n) / 10 ** n;
export const deg2rad = (d) => (d * Math.PI) / 180;

export function fmtTC(t, fps = 30) {
  if (!isFinite(t)) t = 0;
  const neg = t < 0; t = Math.abs(t);
  const totalFrames = Math.round(t * fps);
  const f = totalFrames % fps;
  const s = Math.floor(totalFrames / fps) % 60;
  const m = Math.floor(totalFrames / fps / 60) % 60;
  const h = Math.floor(totalFrames / fps / 3600);
  const p = (n) => String(n).padStart(2, '0');
  return `${neg ? '-' : ''}${p(h)}:${p(m)}:${p(s)}:${p(f)}`;
}
export function fmtSec(t) {
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}
export const snapFrame = (t, fps) => Math.round(t * fps) / fps;

/** Tiny hyperscript: h('div.cls#id', {onclick, style:{}}, ...children) */
export function h(sel, attrs, ...children) {
  const m = sel.match(/^([a-z0-9-]*)((?:[.#][\w-]+)*)$/i);
  const el = document.createElement(m && m[1] ? m[1] : 'div');
  if (m && m[2]) for (const part of m[2].match(/[.#][\w-]+/g)) {
    if (part[0] === '.') el.classList.add(part.slice(1)); else el.id = part.slice(1);
  }
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { children.unshift(attrs); attrs = null; }
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className += ' ' + v;
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  appendKids(el, children);
  return el;
}
function appendKids(el, kids) {
  for (const c of kids) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) appendKids(el, c);
    else el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

export class Emitter {
  constructor() { this._l = {}; }
  on(ev, fn) { (this._l[ev] ||= new Set()).add(fn); return () => this._l[ev].delete(fn); }
  emit(ev, ...a) { this._l[ev]?.forEach((fn) => { try { fn(...a); } catch (e) { console.error(e); } }); }
}

export function debounce(fn, ms) {
  let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
export function rafThrottle(fn) {
  let q = false, args;
  return (...a) => { args = a; if (q) return; q = true; requestAnimationFrame(() => { q = false; fn(...args); }); };
}

export function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export function canvas(w = 1, h = 1) {
  const c = document.createElement('canvas'); c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0); return c;
}

/** Pool of scratch canvases keyed by slot name, resized on demand. */
const _pool = new Map();
let _ns = '';
/** Switch the scratch namespace (nested timelines render with their own canvases). Returns the previous one. */
export function scratchNS(ns) { const p = _ns; _ns = ns; return p; }
export function scratch(slot, w, h) {
  if (_ns) slot = _ns + slot;
  let c = _pool.get(slot);
  if (!c) { c = canvas(w, h); c._ctx = c.getContext('2d', { willReadFrequently: false }); _pool.set(slot, c); }
  w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } else c._ctx.clearRect(0, 0, w, h);
  c._ctx.setTransform(1, 0, 0, 1, 0, 0); c._ctx.globalAlpha = 1; c._ctx.globalCompositeOperation = 'source-over'; c._ctx.filter = 'none';
  return c;
}

// Seeded hash noise (deterministic per frame → camera shake, grain)
export function hash(n) { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
export function noise1(t) { const i = Math.floor(t), f = t - i; return lerp(hash(i), hash(i + 1), smooth(f)) * 2 - 1; }

export function hexToRgb(hex) {
  hex = hex.replace('#', ''); if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  const n = parseInt(hex, 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export const blobToDataURL = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
export async function dataURLToBlob(url) { return (await fetch(url)).blob(); }
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const nextFrame = () => new Promise((r) => requestAnimationFrame(r));
