// Magic Enhance plan → effects (v2.1). Light on purpose (no analysis code), so the toolbar and Inspector can change the
// strength or remove it instantly. The analysis that makes the plan is in ai/magicEnhance.js.
import { clamp } from './util.js';
import { store } from './store.js';
import { newEffect } from './model.js';
import { P } from './keyframes.js';

/** The plan at a strength (0–150 %): every change is scaled from "no change". */
export function scalePlan(plan, strength = 100) {
  const s = clamp(strength, 0, 150) / 100, c = plan.color, r1 = (v) => Math.round(v), r2 = (v) => Math.round(v * 100) / 100;
  const color = {};
  for (const [k, v] of Object.entries(c)) color[k] = k === 'saturation' ? r1(100 + (v - 100) * s) : k === 'exposure' ? r2(v * s) : r1(v * s);
  return { color, denoise: r1(clamp(plan.denoise * s, 0, 100)), spatial: r1(clamp((plan.spatial || 0) * s, 0, 100)), clean: r1(clamp(plan.clean * s, 0, 100)), detail: r1(clamp(plan.detail * s, 0, 100)), srcScale: plan.srcScale };
}

/** Put the scaled plan on a clip (inside a commit): temporal denoise → Enhance → colour, ahead of the clip's own effects. */
export function applyPlan(clip, plan, strength) {
  const v = scalePlan(plan, strength);
  const keep = clip.effects.filter((f) => !f.data?.magic && !(f.type === 'color' && f.data?.auto === 'auto') && f.type !== 'enhance');
  const front = [];
  if (v.denoise > 0 || v.spatial > 0) { const fx = newEffect('denoiseFx'); fx.params.amount = P(v.denoise); fx.params.spatial = P(v.spatial); fx.data = { ...fx.data, magic: true }; front.push(fx); }
  if (v.clean > 0 || v.detail > 0) { const fx = newEffect('enhance'); fx.params.clean = P(v.clean); fx.params.detail = P(v.detail); fx.data = { ...fx.data, srcScale: plan.srcScale || 1, auto: 'Magic Enhance', magic: true }; front.push(fx); }
  const cfx = newEffect('color'); for (const [k, val] of Object.entries(v.color)) if (cfx.params[k]) cfx.params[k] = P(val); cfx.data = { ...cfx.data, auto: 'magic', magic: true }; front.push(cfx);
  clip.effects = [...front, ...keep];
  clip.magic = { plan, strength, report: plan.report, at: Date.now() };
}

/** Change the strength of a Magic Enhance already on the clip (instant, one undo step per change). */
export function setMagicStrength(clipId, strength, label = 'Magic Enhance strength') {
  const c = store.project.clips[clipId]; if (!c?.magic) return false;
  store.commit(label, (p) => { const cl = p.clips[clipId]; if (cl?.magic) applyPlan(cl, cl.magic.plan, strength); });
  return true;
}
/** Take Magic Enhance off a clip (its own effects only). */
export function removeMagic(clipId) {
  const c = store.project.clips[clipId]; if (!c?.magic) return false;
  store.commit('Remove Magic Enhance', (p) => { const cl = p.clips[clipId]; if (!cl) return; cl.effects = cl.effects.filter((f) => !f.data?.magic); delete cl.magic; });
  return true;
}
