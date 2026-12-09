// AI Editor › learning. The editor keeps a style profile in this browser and learns it from:
//   • your finished edits ("Learn from this edit", and automatically each time you export a video)
//   • reference videos edited by pros (it measures their cut rhythm: shot length, cuts per minute)
//   • your 👍 / 👎 on its edits (which styles and skills you like)
// The profile is plain numbers (favourite transitions, animations, fonts, looks, themes, pacing…), so it
// can be shown, exported as a "skill pack", shared and imported. Nothing leaves this device.
import { store } from '../core/store.js';
import { trackClips } from '../core/model.js';
import { getAnalysis } from './analysis.js';

const KEY = 'fluxcut.aiEditor.profile', AUTO = 'fluxcut.aiEditor.autoLearn';
const BAGS = ['trans', 'anims', 'letters', 'combos', 'effects', 'looks', 'fonts', 'themes', 'styles', 'skills'];
const fresh = () => ({ v: 1, lessons: 0, shotLen: null, transRate: null, cutsPerMin: null, ...Object.fromEntries(BAGS.map((b) => [b, {}])), refs: [], history: [] });
let cache = null;
export function profile() { if (cache) return cache; try { cache = { ...fresh(), ...JSON.parse(localStorage.getItem(KEY) || '{}') }; for (const b of BAGS) cache[b] ||= {}; } catch { cache = fresh(); } return cache; }
function save() { try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch {} document.dispatchEvent(new CustomEvent('fc:ai-profile')); }
export const autoLearn = () => { try { return localStorage.getItem(AUTO) !== '0'; } catch { return true; } };
export const setAutoLearn = (on) => { try { localStorage.setItem(AUTO, on ? '1' : '0'); } catch {} };
/** How much the profile should steer the edit: 0 (nothing learned) … 0.7 (many lessons). */
export const confidence = () => Math.min(0.7, profile().lessons * 0.08);
export function level() { const n = profile().lessons; return n >= 25 ? 'Expert' : n >= 12 ? 'Pro' : n >= 5 ? 'Skilled' : n >= 1 ? 'Learning' : 'New'; }

const bump = (bag, k, w) => { if (k == null || k === '' || k === 'none') return; bag[k] = Math.round(((bag[k] || 0) * 0.9 + w) * 1000) / 1000; };
const blend = (old, v, w) => (v == null || !isFinite(v) ? old : old == null ? v : old + (v - old) * w);
const note = (P, text) => { P.history.unshift({ at: Date.now(), text }); P.history.length = Math.min(P.history.length, 30); };

/** Measure an edit: shot lengths, transitions, animations, fonts, looks, effects, themes. */
export function measure(p = store.project) {
  const main = p.tracks.filter((t) => t.kind === 'video').slice(-1)[0];
  const shots = main ? trackClips(p, main.id).filter((c) => c.type === 'video' || c.type === 'image') : [];
  const out = { shots: shots.length, shotLen: null, transRate: null, trans: {}, anims: {}, letters: {}, combos: {}, effects: {}, looks: {}, fonts: {}, themes: {} };
  if (shots.length >= 2) { const ls = shots.map((c) => c.duration).sort((a, b) => a - b); out.shotLen = ls[ls.length >> 1]; out.transRate = shots.slice(1).filter((c) => c.transitionIn).length / (shots.length - 1); }
  for (const c of Object.values(p.clips)) {
    if (c.transitionIn?.type) out.trans[c.transitionIn.type] = (out.trans[c.transitionIn.type] || 0) + 1;
    if (c.type === 'text' && c.text) { const T = c.text; if (T.animIn) out.anims[T.animIn] = (out.anims[T.animIn] || 0) + 1; if (T.letters) out.letters[T.letters] = (out.letters[T.letters] || 0) + 1; if (T.font) out.fonts[T.font] = (out.fonts[T.font] || 0) + 1; }
    if (c.shape?.kind === 'theme' && c.shape.theme) out.themes[c.shape.theme] = 1;
    for (const f of c.effects || []) {
      if (f.enabled === false) continue;
      if (f.type === 'combo') out.combos[f.data.style] = (out.combos[f.data.style] || 0) + 1;
      else if (f.type === 'lut') out.looks[f.data.preset] = (out.looks[f.data.preset] || 0) + 1;
      else if (f.type !== 'animIn' && f.type !== 'animOut') out.effects[f.type] = (out.effects[f.type] || 0) + 1;
    }
  }
  return out;
}
const top = (bag, n = 3) => Object.entries(bag || {}).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k]) => k);

/** Learn from an edit you made (or finished). weight 1 = a normal lesson. Returns a summary sentence. */
export function learnFromProject(p = store.project, { weight = 1, why = 'your edit' } = {}) {
  const m = measure(p); if (m.shots < 2 && !Object.keys(m.anims).length) throw new Error('Put at least a few clips on the timeline first');
  const P = profile(), w = Math.min(0.5, 0.25 * weight + 0.25 / (P.lessons + 1));
  P.shotLen = blend(P.shotLen, m.shotLen, w); P.transRate = blend(P.transRate, m.transRate, w);
  for (const b of ['trans', 'anims', 'letters', 'combos', 'effects', 'looks', 'fonts', 'themes']) for (const [k, n] of Object.entries(m[b])) bump(P[b], k, weight * Math.min(1, 0.4 + n * 0.15));
  P.lessons++; const s = `Learned from ${why}: shots ≈ ${m.shotLen ? m.shotLen.toFixed(1) + 's' : '—'}, transitions on ${m.transRate != null ? Math.round(m.transRate * 100) + '%' : '—'} of cuts${top(m.trans, 2).length ? ` (${top(m.trans, 2).join(', ')})` : ''}${top(m.fonts, 1).length ? `, font ${top(m.fonts, 1)[0]}` : ''}`;
  note(P, s); save(); return s;
}
/** Learn the cut rhythm of a reference video (e.g. a pro edit you like): shot length + cuts per minute. */
export async function learnFromReference(asset, { log = () => {}, onProgress = () => {} } = {}) {
  if (!asset || asset.kind !== 'video') throw new Error('Select a video clip (a reference edit you like) on the timeline or in Media');
  log(`Studying the editing of “${asset.name}”…`);
  const an = await getAnalysis(store, asset, 'video', onProgress);
  const shots = an?.shots || []; if (shots.length < 3) throw new Error('Could not find enough cuts in that video to learn from');
  const ls = shots.map((s) => s.e - s.s).filter((d) => d > 0.15).sort((a, b) => a - b), med = ls[ls.length >> 1], cpm = (shots.length / Math.max(1, asset.duration)) * 60;
  const P = profile(), w = 0.35;
  P.shotLen = blend(P.shotLen, med, w); P.cutsPerMin = blend(P.cutsPerMin, cpm, w);
  P.refs.unshift({ name: asset.name, shotLen: +med.toFixed(2), cutsPerMin: Math.round(cpm), at: Date.now() }); P.refs.length = Math.min(P.refs.length, 12);
  P.lessons++; const s = `Learned from “${asset.name}”: ${shots.length} shots, median ${med.toFixed(1)}s per shot, ${Math.round(cpm)} cuts per minute`;
  note(P, s); save(); return s;
}
/** 👍 / 👎 on an AI edit. */
export function feedback(styleKey, good, skills = []) {
  const P = profile(), w = good ? 1 : -0.8; bump(P.styles, styleKey, w); for (const s of skills) bump(P.skills, s, w * 0.5);
  if (good) { try { learnFromProject(store.project, { weight: 0.6, why: 'an edit you liked' }); return; } catch {} }
  P.lessons += good ? 0 : 1; note(P, `${good ? '👍 Liked' : '👎 Disliked'} the ${styleKey} edit`); save();
}
/** Steer a style with what was learned: pacing toward your shot length, favourites first. */
export function tune(st) {
  const P = profile(), c = confidence(); const out = { ...st };
  if (P.shotLen && c > 0) { const mid = (st.shot[0] + st.shot[1]) / 2, target = mid + (P.shotLen - mid) * c; const k = target / mid; out.shot = [Math.max(0.3, st.shot[0] * k), Math.max(0.6, st.shot[1] * k)]; }
  if (P.transRate != null && c > 0) out.rate = st.rate + (P.transRate - st.rate) * c;
  const favT = top(P.trans, 2).filter((k) => P.trans[k] > 1.2); if (favT.length) out.trans = [...new Set([...favT, ...st.trans])];
  const favF = top(P.fonts, 1).filter((k) => P.fonts[k] > 2); if (favF.length && c > 0.3) out.font = favF[0];
  return out;
}
/** Plain-language description of the learned style. */
export function describe() {
  const P = profile(); if (!P.lessons) return 'I haven’t learned your style yet. Edit something and press “Learn from this edit”, export a video, or show me a reference video you like.';
  const parts = [];
  if (P.shotLen) parts.push(`shots of about ${P.shotLen.toFixed(1)}s${P.shotLen < 1.2 ? ' (fast, energetic)' : P.shotLen > 3.5 ? ' (slow, cinematic)' : ''}`);
  if (P.transRate != null) parts.push(`transitions on ${Math.round(P.transRate * 100)}% of cuts`);
  const L = (b, label) => { const t = top(P[b], 3); if (t.length) parts.push(`${label} ${t.join(', ')}`); };
  L('trans', 'favourite transitions:'); L('anims', 'text animations:'); L('fonts', 'fonts:'); L('looks', 'looks:'); L('combos', 'motion:'); L('effects', 'effects:');
  const likes = top(P.styles, 2).filter((k) => P.styles[k] > 0); if (likes.length) parts.push(`styles you like: ${likes.join(', ')}`);
  if (P.refs.length) parts.push(`studied ${P.refs.length} reference video(s)`);
  return `Level: ${level()} (${P.lessons} lesson${P.lessons === 1 ? '' : 's'}). Your style — ${parts.join(' · ')}.`;
}
export const likes = () => { const P = profile(); return { trans: P.trans, anims: P.anims, combos: P.combos, looks: P.looks, themes: P.themes, fonts: P.fonts }; };
export function exportPack() { return JSON.stringify({ kind: 'fluxcut-ai-editor-skills', ...profile() }, null, 1); }
export function importPack(text) {
  const d = JSON.parse(text); if (d.kind !== 'fluxcut-ai-editor-skills') throw new Error('That is not a FluxCut AI Editor skill pack');
  const P = profile(), w = 0.5;
  P.shotLen = blend(P.shotLen, d.shotLen, w); P.transRate = blend(P.transRate, d.transRate, w); P.cutsPerMin = blend(P.cutsPerMin, d.cutsPerMin, w);
  for (const b of BAGS) for (const [k, v] of Object.entries(d[b] || {})) if (typeof v === 'number') P[b][k] = (P[b][k] || 0) * 0.5 + v * 0.5;
  P.refs = [...(d.refs || []), ...P.refs].slice(0, 12); P.lessons += Math.max(1, Math.round((d.lessons || 1) / 2));
  note(P, `Imported a skill pack (${d.lessons || 0} lessons)`); save(); return describe();
}
export function resetProfile() { cache = fresh(); save(); }
