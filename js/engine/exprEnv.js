// What expressions can see (core/expr.js): the clip being drawn, the timeline, beat markers and how loud the
// sound is. The renderer calls exprScope(project, clip) before it reads a clip's values; val() then evaluates
// prop.expr through the hook installed here. Errors fall back to the keyframed value and are kept for the UI.
import { setExprHook, baseVal } from '../core/keyframes.js';
import { evalExpr, exprSeed } from '../core/expr.js';
import { srcTime, clipHasAudio } from '../core/model.js';
import { runtime } from './media.js';

let scope = { project: null, clip: null };
/** @type {WeakMap<object, string>} */ export const exprErrors = new WeakMap();
export function exprScope(project, clip) { scope.project = project; scope.clip = clip; }

/** Does this property belong to the clip (its props or its effects' params)? */
function owns(clip, prop) {
  if (!clip) return false;
  for (const k in clip.props) if (clip.props[k] === prop) return true;
  for (const fx of clip.effects || []) for (const k in fx.params) if (fx.params[k] === prop) return true;
  for (const fx of clip.audio?.fx || []) for (const k in fx.params || {}) if (fx.params[k] === prop) return true;
  return false;
}

// ── loudness envelopes (per asset, 50 per second, 0..1) ─────────────
export const ENV_RATE = 50;
const envs = new Map(); let onReady = () => {};
export const setEnvReady = (fn) => { onReady = fn; };
/** Loudness (rms) and bass / mid / high bands of decoded audio, each normalised to its loud parts. */
export function computeEnvelope(buf) {
  const sr = buf.sampleRate, nch = buf.numberOfChannels, len = buf.length, ch = [];
  for (let c = 0; c < nch; c++) ch.push(buf.getChannelData(c));
  const win = Math.max(1, Math.round(sr / ENV_RATE)), n = Math.ceil(len / win);
  const out = { rms: new Float32Array(n), bass: new Float32Array(n), mid: new Float32Array(n), high: new Float32Array(n) };
  const aL = 1 - Math.exp((-2 * Math.PI * 200) / sr), aH = 1 - Math.exp((-2 * Math.PI * 2000) / sr);
  let lp = 0, lp2 = 0;
  for (let w = 0; w < n; w++) {
    let s = 0, sb = 0, sm = 0, sh = 0; const end = Math.min(len, (w + 1) * win);
    for (let i = w * win; i < end; i++) {
      let x = 0; for (let c = 0; c < nch; c++) x += ch[c][i]; x /= nch;
      lp += aL * (x - lp); lp2 += aH * (x - lp2);
      const hi = x - lp2, mid = lp2 - lp;
      s += x * x; sb += lp * lp; sm += mid * mid; sh += hi * hi;
    }
    const k = Math.max(1, end - w * win);
    out.rms[w] = Math.sqrt(s / k); out.bass[w] = Math.sqrt(sb / k); out.mid[w] = Math.sqrt(sm / k); out.high[w] = Math.sqrt(sh / k);
  }
  for (const a of Object.values(out)) {
    const sorted = Float32Array.from(a).sort(), ref = sorted[Math.floor(sorted.length * 0.98)] || sorted[sorted.length - 1] || 1;
    for (let i = 0; i < a.length; i++) a[i] = Math.min(1, a[i] / (ref || 1));
  }
  return out;
}
/** @returns {null | {rms: Float32Array, bass: Float32Array, mid: Float32Array, high: Float32Array}} */
export function envelopeOf(assetId) {
  const e = envs.get(assetId); if (e) return e === 'pending' ? null : e;
  const buf = runtime(assetId)?.audio; if (!buf) return null;
  envs.set(assetId, 'pending');
  setTimeout(() => { try { envs.set(assetId, computeEnvelope(buf)); onReady(); } catch { envs.delete(assetId); } }, 0);
  return null;
}
export const _setEnvelope = (assetId, env) => envs.set(assetId, env); // tests
/** Loudness of the timeline's sound at time T (the loudest clip playing). */
export function soundAt(p, T) {
  const r = { audio: 0, bass: 0, mid: 0, high: 0 };
  if (!p) return r;
  const muted = new Set(p.tracks.filter((t) => t.muted).map((t) => t.id));
  for (const c of Object.values(p.clips)) {
    if (c.enabled === false || c.audio?.muted || muted.has(c.trackId) || T < c.start || T >= c.start + c.duration) continue;
    if (!c.assetId || !clipHasAudio(p, c)) continue;
    const e = envelopeOf(c.assetId); if (!e) continue;
    const i = Math.floor(srcTime(c, T - c.start) * ENV_RATE); if (i < 0 || i >= e.rms.length) continue;
    r.audio = Math.max(r.audio, e.rms[i]); r.bass = Math.max(r.bass, e.bass[i]); r.mid = Math.max(r.mid, e.mid[i]); r.high = Math.max(r.high, e.high[i]);
  }
  return r;
}
function beatAt(p, T) {
  let last = -Infinity, n = 0;
  for (const m of p?.markers || []) if (m.type === 'beat' && m.time <= T + 1e-6) { n++; if (m.time > last) last = m.time; }
  return { beat: n ? Math.exp(-(T - last) * 8) : 0, beatIndex: n };
}

/** Everything an expression can read, for a property of `clip` at clip-local time t. */
export function exprContext(prop, t, base, project = scope.project, clip = scope.clip) {
  const c = owns(clip, prop) ? clip : null, T = c ? c.start + t : t;
  const ctx = { value: base, local: t, time: T, fps: project?.settings?.fps || 30, duration: c?.duration || 0, index: 0, seed: exprSeed(prop), valueAt: (tt) => baseVal(prop, tt) };
  if (c && project) { ctx.index = project.tracks.findIndex((x) => x.id === c.trackId) + 1; }
  const needs = prop.expr;
  if (/\b(audio|bass|mid|high)\b/.test(needs)) Object.assign(ctx, soundAt(project, T));
  if (/\bbeat/.test(needs)) Object.assign(ctx, beatAt(project, T));
  return ctx;
}
setExprHook((prop, t, base) => {
  try { const v = evalExpr(prop.expr, exprContext(prop, t, base)); exprErrors.delete(prop); return v; }
  catch (e) { exprErrors.set(prop, e.message); return base; }
});
