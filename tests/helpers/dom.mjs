// Minimal browser stand-ins so engine modules run under `node --test`.
// Canvases get a *recording* 2D context: every draw call and state change is logged, which makes
// renderer output comparable against a golden display list without a real graphics stack.
let nextId = 1, log = [];
const r3 = (v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v);
const fmt = (v) => {
  if (v == null) return String(v);
  if (typeof v === 'number') return String(r3(v));
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'boolean') return String(v);
  if (v.__tag) return v.__tag;
  if (Array.isArray(v)) return '[' + v.map(fmt).join(',') + ']';
  return typeof v;
};

function makeGradient(kind) {
  const g = { __tag: `${kind}#${nextId++}` };
  g.addColorStop = (o, c) => log.push(`${g.__tag}.stop(${r3(o)},${c})`);
  return g;
}

function makeCtx(cv) {
  const st = { globalAlpha: 1, globalCompositeOperation: 'source-over', filter: 'none', font: '10px sans-serif', fillStyle: '#000000', strokeStyle: '#000000', lineWidth: 1, textAlign: 'start', textBaseline: 'alphabetic', imageSmoothingEnabled: true, imageSmoothingQuality: 'low', shadowBlur: 0, shadowColor: 'rgba(0, 0, 0, 0)', shadowOffsetX: 0, shadowOffsetY: 0, lineCap: 'butt', lineJoin: 'miter', miterLimit: 10, letterSpacing: '0px', direction: 'inherit', globalCompositeOp: null };
  const stack = [];
  const fontPx = () => Number((/([\d.]+)px/.exec(st.font) || [0, 10])[1]);
  const special = {
    save: () => { stack.push({ ...st }); log.push(`${cv.__tag}.save()`); },
    restore: () => { const s = stack.pop(); if (s) Object.assign(st, s); log.push(`${cv.__tag}.restore()`); },
    measureText: (t) => { const s = fontPx(); return { width: r3(String(t).length * s * 0.55), actualBoundingBoxAscent: s * 0.78, actualBoundingBoxDescent: s * 0.22, actualBoundingBoxLeft: 0, actualBoundingBoxRight: String(t).length * s * 0.55, fontBoundingBoxAscent: s * 0.9, fontBoundingBoxDescent: s * 0.25 }; },
    createLinearGradient: (...a) => { const g = makeGradient('lin'); log.push(`${cv.__tag}.createLinearGradient(${a.map(fmt)})=${g.__tag}`); return g; },
    createRadialGradient: (...a) => { const g = makeGradient('rad'); log.push(`${cv.__tag}.createRadialGradient(${a.map(fmt)})=${g.__tag}`); return g; },
    createConicGradient: (...a) => { const g = makeGradient('con'); log.push(`${cv.__tag}.createConicGradient(${a.map(fmt)})=${g.__tag}`); return g; },
    createPattern: (img, rep) => { const g = makeGradient('pat'); log.push(`${cv.__tag}.createPattern(${fmt(img)},${rep})=${g.__tag}`); return g; },
    getImageData: (x, y, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(Math.max(0, w * h * 4)) }),
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(Math.max(0, w * h * 4)) }),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    isPointInPath: () => false,
    getContextAttributes: () => ({ alpha: true }),
  };
  return new Proxy(st, {
    get(t, k) {
      if (k === 'canvas') return cv;
      if (k in special) return special[k];
      if (k in t) return t[k];
      if (typeof k === 'symbol') return undefined;
      return (...a) => { log.push(`${cv.__tag}.${k}(${a.map(fmt).join(',')})`); };
    },
    set(t, k, v) { t[k] = v; log.push(`${cv.__tag}.${k}=${fmt(v)}`); return true; },
  });
}

export function fakeCanvas(w = 300, h = 150) {
  const c = { __tag: `c${nextId++}`, style: {}, _w: w | 0, _h: h | 0 };
  Object.defineProperty(c, 'width', { get: () => c._w, set: (v) => { c._w = Math.max(0, v | 0); log.push(`${c.__tag}.width=${c._w}`); } });
  Object.defineProperty(c, 'height', { get: () => c._h, set: (v) => { c._h = Math.max(0, v | 0); log.push(`${c.__tag}.height=${c._h}`); } });
  c.getContext = (type) => (type === '2d' ? (c._ctx2d ||= makeCtx(c)) : null);
  c.toDataURL = () => 'data:image/png;base64,';
  c.convertToBlob = async () => new Blob([]);
  return c;
}

export function installDom() {
  const g = globalThis;
  g.window ??= g;
  g.document ??= { createElement: (tag) => (tag === 'canvas' ? fakeCanvas() : { style: {}, setAttribute() {}, appendChild() {}, addEventListener() {} }), fonts: { check: () => true, load: async () => [], ready: Promise.resolve() }, addEventListener() {}, dispatchEvent() {} };
  g.OffscreenCanvas ??= function (w, h) { return fakeCanvas(w, h); };
  if (!g.localStorage) { const m = new Map(); g.localStorage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), clear: () => m.clear() }; }
  g.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 0);
  g.CustomEvent ??= class CustomEvent { constructor(type, o = {}) { this.type = type; this.detail = o.detail; } };
}

/** Start a fresh recording; ids restart so logs are reproducible. */
export function resetLog() { log = []; nextId = 1000; }
export const takeLog = () => { const l = log; log = []; return l; };
