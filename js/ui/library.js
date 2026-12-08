// Library: text presets, transitions, effects, LUT looks, stickers/shapes, generators.
// Click applies to the selection / playhead; drag onto timeline clips.
import { h } from '../core/util.js';
import { store } from '../core/store.js';
import { EFFECT_DEFS, TRANSITIONS, TEXT_PRESETS, LUT_PRESETS, STICKERS } from '../core/defs.js';
import { newEffect } from '../core/model.js';
import * as ops from '../core/ops.js';
import { section, toast } from './common.js';

export function initLibrary(el) {
  const body = h('div.tab-body');
  el.appendChild(body);
  const item = (label, sw, onClick, drag) => {
    const it = h('div.lib-item', { draggable: !!drag, onclick: onClick, title: drag ? 'Click to apply · drag onto a clip' : 'Click to add' }, h('span.sw', { style: { background: sw.bg || 'var(--bg)' } }, sw.ic || ''), label);
    if (drag) it.addEventListener('dragstart', (e) => e.dataTransfer.setData(drag[0], drag[1]));
    return it;
  };
  const needSel = () => { if (!store.ui.selection.size) { toast('Select a clip on the timeline first'); return false; } return true; };

  body.appendChild(section('Text & Titles', h('div.lib-grid', Object.entries(TEXT_PRESETS).map(([k, p]) => item(p.name, { ic: '𝐓', bg: p.text.bg && p.text.bgOpacity ? p.text.bg : '#2a2a3a' }, () => ops.addTextClip(k), ['fc/text', k]))), { key: 'lib-text' }));

  body.appendChild(section('Transitions', h('div.lib-grid', Object.entries(TRANSITIONS).map(([k, n]) => item(n, { ic: '⇄', bg: '#2b3550' }, () => { if (needSel()) { ops.setTransition(k); toast(`${n} added to clip start`); } }, ['fc/transition', k]))), { key: 'lib-trans' }));

  const cats = {};
  for (const [k, d] of Object.entries(EFFECT_DEFS)) (cats[d.cat] ||= []).push([k, d]);
  const fxIcons = { Color: '🎨', Keying: '🟩', Blur: '💧', Detail: '🔍', Stylize: '✨', Mask: '◯', Motion: '📳' };
  body.appendChild(section('Effects', Object.entries(cats).map(([cat, list]) => [h('div.small.faint', { style: { margin: '6px 0 4px' } }, cat), h('div.lib-grid', list.map(([k, d]) => item(d.name, { ic: fxIcons[cat] }, () => { if (needSel()) { ops.addEffect(k); toast(`${d.name} added`); } }, ['fc/effect', k])))]), { key: 'lib-fx' }));

  body.appendChild(section('Color Looks (LUTs)', h('div.lib-grid', Object.entries(LUT_PRESETS).map(([k, n]) => item(n, { ic: '🎞', bg: lutSwatch(k) }, () => {
    if (!needSel()) return;
    store.commit(`Look: ${n}`, (p) => { for (const c of store.selectedClips) { const cl = p.clips[c.id]; if (!cl || cl.type === 'audio') continue; let fx = cl.effects.find((f) => f.type === 'lut'); if (!fx) { fx = newEffect('lut'); cl.effects.push(fx); } fx.data.preset = k; fx.data.cube = null; } });
  }))), { key: 'lib-lut' }));

  body.appendChild(section('Stickers & Shapes', [
    h('div.lib-grid', [['rect', '▭'], ['ellipse', '◯'], ['triangle', '△'], ['star', '★'], ['arrow', '➜']].map(([k, ic]) => item(k[0].toUpperCase() + k.slice(1), { ic, bg: '#3a2a4a' }, () => ops.addGenerated('shape', { name: k, shape: { kind: k, w: k === 'arrow' ? 420 : 300, h: k === 'arrow' ? 160 : 300 } }), ['fc/gen', JSON.stringify({ type: 'shape', opts: { name: k, shape: { kind: k } } })]))),
    h('div.lib-grid', { style: { marginTop: '6px' } },
      item('Mosaic banner', { ic: '🧩', bg: '#b45309' }, () => ops.addGenerated('shape', { name: 'Mosaic banner', shape: { kind: 'mosaic', w: 1920, h: 240, tile: 120, palette: 'fiesta', seed: 11 } }), ['fc/gen', JSON.stringify({ type: 'shape', opts: { name: 'Mosaic banner', shape: { kind: 'mosaic', w: 1920, h: 240, tile: 120 } } })]),
      item('Mosaic background', { ic: '🧩', bg: '#0e7490' }, () => ops.addGenerated('shape', { name: 'Mosaic background', shape: { kind: 'mosaic', w: 1920, h: 1080, tile: 135, palette: 'fiesta', seed: 23 } }), ['fc/gen', JSON.stringify({ type: 'shape', opts: { name: 'Mosaic background', shape: { kind: 'mosaic', w: 1920, h: 1080, tile: 135 } } })])),
    h('div.row.wrap', { style: { marginTop: '8px', gap: '4px' } }, STICKERS.map((s) => h('button.btn', { style: { fontSize: '18px', padding: '2px 6px' }, onclick: () => ops.addGenerated('shape', { name: `Sticker ${s}`, duration: 3, shape: { kind: 'sticker', emoji: s, w: 220, h: 220 } }) }, s))),
  ], { key: 'lib-stk' }));

  body.appendChild(section('Generators', h('div.lib-grid',
    item('Adjustment Layer', { ic: '◐', bg: '#5a4520' }, () => ops.addGenerated('adjustment', { name: 'Adjustment' }), ['fc/gen', JSON.stringify({ type: 'adjustment', opts: { name: 'Adjustment' } })]),
    item('Color Solid', { ic: '■', bg: '#1e1e2e' }, () => ops.addGenerated('solid', { name: 'Solid', color: '#1e1e2e' }), ['fc/gen', JSON.stringify({ type: 'solid', opts: { name: 'Solid' } })]),
    item('Captions track', { ic: '💬', bg: '#4a2040' }, () => document.dispatchEvent(new CustomEvent('fc:tab', { detail: 'ai' }))),
    item('Lower third', { ic: '▁', bg: '#6c5ce7' }, () => ops.addTextClip('lowerThird'), ['fc/text', 'lowerThird'])), { key: 'lib-gen' }));
}
function lutSwatch(k) {
  const m = { tealOrange: 'linear-gradient(135deg,#0f766e,#f97316)', filmWarm: 'linear-gradient(135deg,#7c4a1e,#f5c78a)', coolNight: 'linear-gradient(135deg,#0b1d4a,#5b8bd6)', bleach: 'linear-gradient(135deg,#444,#c9c2b0)', vintage: 'linear-gradient(135deg,#6b5a3e,#d8c8a0)', mono: 'linear-gradient(135deg,#111,#eee)', crossProcess: 'linear-gradient(135deg,#1f6f4a,#f0e060)', moody: 'linear-gradient(135deg,#1a2e22,#6f8a70)', golden: 'linear-gradient(135deg,#a85a12,#ffd27a)', cyber: 'linear-gradient(135deg,#3b0a6b,#22d3ee)' };
  return m[k];
}
