// @ts-check
// Expressions: a small, safe formula language for any keyframeable value (no eval, no access to anything but
// the names below). Numbers, + - * / % ^, comparisons (== != < <= > >=), && || !, a ? b : c, parentheses
// and these functions / names. Booleans are 1 / 0.
//
//   value  the keyframed value        time   timeline seconds      local  seconds since the clip started
//   fps  duration  index (track number from the top)   beat (1 on a beat marker, fading to 0)  beatIndex
//   audio  bass  mid  high  (0..1 loudness of the timeline's sound right now)   PI  E
//   sin cos tan asin acos atan atan2 abs sign min max clamp lerp linear ease floor ceil round sqrt pow exp log
//   mod noise wiggle(freq, amount[, octaves]) random(seed) valueAt(t)

export const VARS = ['value', 'time', 'local', 'fps', 'duration', 'index', 'beat', 'beatIndex', 'audio', 'bass', 'mid', 'high', 'PI', 'E'];
const M = Math;
/** 32-bit hash → [0, 1) */
export function hash01(a, b = 0) {
  let h = (Math.imul((a | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b | 0, 0xc2b2ae35)) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d) >>> 0; h ^= h >>> 12; h = Math.imul(h, 0x297a2d39) >>> 0; h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
/** Smooth 1-D value noise in [-1, 1]. */
export function noise1(x, seed = 0) {
  const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
  const a = hash01(i, seed) * 2 - 1, b = hash01(i + 1, seed) * 2 - 1;
  return a + (b - a) * u;
}
/** name → [min args, max args, fn(ctx, ...args)] */
const FUNCS = {
  sin: [1, 1, (_, x) => M.sin(x)], cos: [1, 1, (_, x) => M.cos(x)], tan: [1, 1, (_, x) => M.tan(x)],
  asin: [1, 1, (_, x) => M.asin(x)], acos: [1, 1, (_, x) => M.acos(x)], atan: [1, 1, (_, x) => M.atan(x)], atan2: [2, 2, (_, y, x) => M.atan2(y, x)],
  abs: [1, 1, (_, x) => M.abs(x)], sign: [1, 1, (_, x) => M.sign(x)], floor: [1, 1, (_, x) => M.floor(x)], ceil: [1, 1, (_, x) => M.ceil(x)],
  round: [1, 2, (_, x, d = 0) => { const k = 10 ** d; return M.round(x * k) / k; }], sqrt: [1, 1, (_, x) => M.sqrt(x)], pow: [2, 2, (_, a, b) => a ** b],
  exp: [1, 1, (_, x) => M.exp(x)], log: [1, 1, (_, x) => M.log(x)], mod: [2, 2, (_, a, b) => ((a % b) + b) % b],
  min: [1, 16, (_, ...a) => M.min(...a)], max: [1, 16, (_, ...a) => M.max(...a)],
  clamp: [3, 3, (_, x, a, b) => M.min(M.max(x, a), b)], lerp: [3, 3, (_, a, b, t) => a + (b - a) * t],
  linear: [5, 5, (_, t, t0, t1, v0, v1) => (t1 === t0 ? v1 : v0 + (v1 - v0) * M.min(1, M.max(0, (t - t0) / (t1 - t0))))],
  ease: [5, 5, (_, t, t0, t1, v0, v1) => { const u = t1 === t0 ? 1 : M.min(1, M.max(0, (t - t0) / (t1 - t0))); return v0 + (v1 - v0) * u * u * (3 - 2 * u); }],
  noise: [1, 1, (c, x) => noise1(x, c.seed)],
  wiggle: [2, 3, (c, freq, amount, oct = 1) => { let s = 0, a = 1, f = freq, n = 0; for (let o = 0; o < M.min(4, M.max(1, oct)); o++) { s += a * noise1(c.time * f, c.seed + o * 101); n += a; a *= 0.5; f *= 2; } return (amount * s) / n; }],
  random: [0, 1, (c, s = 0) => hash01(c.seed, M.floor(s * 1000))],
  valueAt: [1, 1, (c, t) => (c.valueAt ? c.valueAt(t) : c.value)],
};
export const FUNC_NAMES = Object.keys(FUNCS);

export class ExprError extends Error {}
const TOK = /\s*(?:(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)|([A-Za-z_]\w*)|(<=|>=|==|!=|&&|\|\||[-+*/%^(),?:<>!]))/y;
function tokenize(src) {
  const out = []; TOK.lastIndex = 0; let i = 0;
  while (i < src.length) {
    if (/^\s*$/.test(src.slice(i))) break;
    TOK.lastIndex = i; const m = TOK.exec(src);
    if (!m) throw new ExprError(`Can’t read “${src.slice(i).trim().slice(0, 12)}”`);
    out.push(m[1] != null ? { t: 'n', v: parseFloat(m[1]) } : m[2] != null ? { t: 'id', v: m[2] } : { t: 'op', v: m[3] });
    i = TOK.lastIndex;
    if (out.length > 400) throw new ExprError('Expression is too long');
  }
  return out;
}
const BIN = { '||': [2, 0], '&&': [3, 0], '==': [4, 0], '!=': [4, 0], '<': [5, 0], '<=': [5, 0], '>': [5, 0], '>=': [5, 0], '+': [6, 0], '-': [6, 0], '*': [7, 0], '/': [7, 0], '%': [7, 0], '^': [8, 1] };
const OPS = {
  '||': (a, b) => (a || b ? 1 : 0), '&&': (a, b) => (a && b ? 1 : 0), '==': (a, b) => (a === b ? 1 : 0), '!=': (a, b) => (a !== b ? 1 : 0),
  '<': (a, b) => (a < b ? 1 : 0), '<=': (a, b) => (a <= b ? 1 : 0), '>': (a, b) => (a > b ? 1 : 0), '>=': (a, b) => (a >= b ? 1 : 0),
  '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b, '%': (a, b) => a % b, '^': (a, b) => a ** b,
};

/** @typedef {(c: Record<string, any>) => number} Compiled */
/** @type {Map<string, Compiled | ExprError>} */ const cache = new Map();

/** Parse and compile to a function of the context. Throws ExprError with a readable message. @param {string} src @returns {Compiled} */
export function compileExpr(src) {
  const hit = cache.get(src); if (hit instanceof ExprError) throw hit; if (hit) return hit;
  try {
    if (typeof src !== 'string' || !src.trim()) throw new ExprError('Empty expression');
    if (src.length > 1000) throw new ExprError('Expression is too long');
    const toks = tokenize(src); let i = 0, depth = 0;
    const peek = () => toks[i], eat = (v) => { const t = toks[i]; if (!t || t.v !== v) throw new ExprError(`Expected “${v}”${t ? ` before “${t.v}”` : ' at the end'}`); i++; };
    const expr = (minP = 0) => {
      if (++depth > 64) throw new ExprError('Expression is nested too deeply');
      let left = unary();
      for (;;) {
        const t = peek(); if (!t || t.t !== 'op') break;
        if (t.v === '?' && minP <= 1) { i++; const a = expr(0); eat(':'); const b = expr(1); const c0 = left; left = (c) => (c0(c) ? a(c) : b(c)); continue; }
        const b = BIN[t.v]; if (!b || b[0] < minP) break; // left-assoc ops parse their right side at prec+1, ^ at prec
        i++; const right = expr(b[1] ? b[0] : b[0] + 1), l = left, op = OPS[t.v]; left = (c) => op(l(c), right(c));
      }
      depth--; return left;
    };
    const unary = () => {
      const t = peek(); if (!t) throw new ExprError('Unexpected end');
      if (t.t === 'op' && (t.v === '-' || t.v === '+' || t.v === '!')) { i++; const a = expr(9); return t.v === '-' ? (c) => -a(c) : t.v === '!' ? (c) => (a(c) ? 0 : 1) : a; }
      if (t.t === 'n') { i++; const v = t.v; return () => v; }
      if (t.t === 'op' && t.v === '(') { i++; const a = expr(0); eat(')'); return a; }
      if (t.t === 'id') {
        i++;
        if (peek()?.v === '(') {
          const f = FUNCS[t.v]; if (!f) throw new ExprError(`Unknown function “${t.v}”`);
          i++; const args = [];
          if (peek()?.v !== ')') { args.push(expr(0)); while (peek()?.v === ',') { i++; args.push(expr(0)); } }
          eat(')');
          if (args.length < f[0] || args.length > f[1]) throw new ExprError(`${t.v}() takes ${f[0] === f[1] ? f[0] : `${f[0]} to ${f[1]}`} value${f[1] > 1 ? 's' : ''}`);
          const fn = f[2]; return (c) => fn(c, ...args.map((a) => a(c)));
        }
        if (t.v === 'PI') return () => Math.PI; if (t.v === 'E') return () => Math.E;
        if (!VARS.includes(String(t.v))) throw new ExprError(`Unknown name “${t.v}”`);
        const k = t.v; return (c) => +c[k] || 0;
      }
      throw new ExprError(`Unexpected “${t.v}”`);
    };
    const fn = expr(0);
    if (i < toks.length) throw new ExprError(`Unexpected “${toks[i].v}”`);
    cache.set(src, fn); return fn;
  } catch (e) {
    const err = e instanceof ExprError ? e : new ExprError(String(e?.message || e));
    if (cache.size > 500) cache.clear(); cache.set(src, err); throw err;
  }
}
/** Evaluate; non-finite results are errors. @param {string} src @param {Record<string, any>} ctx */
export function evalExpr(src, ctx) {
  const v = compileExpr(src)(ctx);
  if (!Number.isFinite(v)) throw new ExprError('The result isn’t a number (divide by zero?)');
  return v;
}
/** Seed for a property's wiggle / random: stable across saves. */
export const exprSeed = (prop) => (prop.seed != null ? prop.seed : Math.floor(hash01(String(prop.expr).length, String(prop.expr).charCodeAt(0) || 0) * 1e6));

/** Ready-made expressions (value = what the keyframes say). */
export const EXPR_PRESETS = [
  { name: 'Pulse to the beat', expr: 'value * (1 + 0.15 * beat)', tip: 'Scale, opacity… jump on every beat marker (AI → Beat sync adds them)' },
  { name: 'Glow with the music', expr: 'value + 60 * audio', tip: 'Follows how loud the sound is right now' },
  { name: 'Bounce with the bass', expr: 'value * (1 + 0.25 * bass)', tip: 'Kick drums and bass make it grow' },
  { name: 'Wiggle', expr: 'value + wiggle(2, 30)', tip: 'Random smooth shake: 2 times a second, up to 30' },
  { name: 'Handheld drift', expr: 'value + wiggle(0.6, 12, 2)', tip: 'Slow, natural camera drift' },
  { name: 'Loop every 2 s', expr: 'valueAt(mod(local, 2))', tip: 'Repeats the first 2 seconds of keyframes forever' },
  { name: 'Spin forever', expr: 'value + 90 * local', tip: '90° a second (rotation)' },
  { name: 'Swing', expr: 'value + 15 * sin(local * 2 * PI)', tip: 'Back and forth once a second' },
  { name: 'Fade in over 1 s', expr: 'value * clamp(local / 1, 0, 1)', tip: 'Opacity from 0 to its value in the first second' },
];
