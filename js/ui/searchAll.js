// "Search everything": menu commands, effects, transitions, filters, looks and settings that match what was typed.
import { store } from '../core/store.js';
import * as ops from '../core/ops.js';
import { EFFECT_DEFS, TRANSITIONS, FILTERS, LUT_PRESETS } from '../core/defs.js';
import { commands } from './menuRegistry.js';
import { toast } from './common.js';
import { newEffect } from '../core/model.js';

const norm = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
/** 0 = no match; higher = better. Every word of the query must start a word of the text (or appear inside it). */
export function score(text, q) {
  const t = norm(text), words = norm(q).split(' ').filter(Boolean); if (!words.length) return 0;
  const tw = t.split(' '); let s = 0;
  for (const w of words) {
    if (tw.some((x) => x === w)) s += 3; else if (tw.some((x) => x.startsWith(w))) s += 2; else if (t.includes(w)) s += 1; else return 0;
  }
  if (t.startsWith(norm(q))) s += 2;
  return s - tw.length * 0.02; // shorter names first on ties
}
const visualSel = () => { const s = store.selectedClips.filter((c) => c.type !== 'audio' && c.type !== 'caption'); return s.length ? s : null; };
const need = (fn) => () => { const s = visualSel(); if (!s) { toast('Select a clip on the timeline first'); return; } fn(s.map((c) => c.id)); };

function catalog() {
  const out = [];
  for (const c of commands()) out.push({ label: c.path.split(' › ').at(-1), where: c.path.split(' › ').slice(0, -1).join(' › '), kind: 'Command', run: c.run, key: c.path });
  for (const [k, d] of Object.entries(EFFECT_DEFS)) if (d.name && !['animIn', 'animOut', 'combo'].includes(k)) out.push({ label: d.name, where: d.cat || 'Effects', kind: 'Effect', key: 'fx:' + k, run: need((ids) => { ops.addEffect(k, ids); toast(`${d.name} added`, 'ok'); }) });
  for (const [k, n] of Object.entries(TRANSITIONS)) out.push({ label: n, where: 'Transition into the selected clip', kind: 'Transition', key: 'tr:' + k, run: need(() => { ops.setTransition(k); toast(`${n} added to the start of the selected clip`, 'ok'); }) });
  for (const [k, f] of Object.entries(FILTERS || {})) out.push({ label: f.name || k, where: `Filter · ${f.cat || ''}`, kind: 'Filter', key: 'fl:' + k, run: () => { const r = ops.applyFilter(k); toast(r.clips ? `${f.name} filter on ${r.clips} clip(s)` : `${f.name} filter layer added over everything from the playhead`, 'ok'); } });
  for (const [k, n] of Object.entries(LUT_PRESETS)) out.push({ label: n, where: 'Color look', kind: 'Look', key: 'lut:' + k, run: need((ids) => { store.commit(`Look: ${n}`, (p) => { for (const id of ids) { const cl = p.clips[id]; let fx = cl.effects.find((e) => e.type === 'lut'); if (!fx) { fx = newEffect('lut'); cl.effects.push(fx); } fx.data.preset = k; fx.data.cube = null; } }); toast(`${n} look applied`, 'ok'); }) });
  return out;
}
let cache = null, cacheN = -1;
export function searchAll(q, limit = 8) {
  if (!q || q.trim().length < 2) return [];
  if (!cache || cacheN !== commands().length) { cache = catalog(); cacheN = commands().length; }
  const seen = new Set();
  return cache.map((it) => { const s = Math.max(score(it.label, q), score(`${it.where} ${it.label}`, q) - 0.5); return { it, s: s > 0 ? s + (it.kind === 'Command' ? 0.3 : 0) : 0 }; }).filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s).map((x) => x.it).filter((it) => { const k = it.kind + norm(it.label); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, limit);
}
