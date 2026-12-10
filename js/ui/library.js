// Library: text presets, transitions, effects, LUT looks, stickers/shapes, generators.
// Click applies to the selection / playhead; drag onto timeline clips.
import { h } from '../core/util.js';
import { store } from '../core/store.js';
import { EFFECT_DEFS, TRANSITIONS, TRANSITION_GROUPS, TEXT_PRESETS, LUT_PRESETS, FILTERS, FILTER_CATS } from '../core/defs.js';
import { transitionCard, effectCard, filterCard } from './fxPreview.js';
import { openThemePicker, themeLibraryCards } from './themePicker.js';
import { stickerLibrary } from './stickerPicker.js';
import { titleTemplatesList } from './titleTemplatesUI.js';
import { newEffect } from '../core/model.js';
import * as ops from '../core/ops.js';
import { section, toast } from './common.js';
import { textCard, insertText, openTextPicker, TEXT_GROUPS, TEXT_TEMPLATES, templateCard, insertTemplate } from './textPicker.js';
import { isDesignKey, DESIGN_COUNT } from '../core/textDesigns.js';

export function initLibrary(el) {
  const body = h('div.tab-body');
  el.appendChild(body);
  const item = (label, sw, onClick, drag) => {
    const it = h('div.lib-item', { draggable: !!drag, onclick: onClick, title: drag ? 'Click to apply · drag onto a clip' : 'Click to add' }, h('span.sw', { style: { background: sw.bg || 'var(--bg)' } }, sw.ic || ''), label);
    if (drag) it.addEventListener('dragstart', (e) => e.dataTransfer.setData(drag[0], drag[1]));
    return it;
  };
  const needSel = () => { if (!store.ui.selection.size) { toast('Select a clip on the timeline first'); return false; } return true; };

  const textSect = () => {
    const order = [...new Set([...TEXT_GROUPS.flatMap(([, ks]) => ks), ...Object.keys(TEXT_PRESETS)])].filter((k) => TEXT_PRESETS[k] && !isDesignKey(k));
    const tpl = h('div.txt-grid.lib-txt', Object.keys(TEXT_TEMPLATES).map((k) => templateCard(k, { compact: true, onPick: (key) => insertTemplate(key) })));
    const grid = h('div.txt-grid.lib-txt', order.map((k) => { const el = textCard(k, { compact: true, onPick: (key) => insertText(key) }); el.draggable = true; el.addEventListener('dragstart', (e) => e.dataTransfer.setData('fc/text', k)); return el; }));
    return section('Text & Titles', [h('button.btn.primary.txt-open', { onclick: openTextPicker, title: 'Type your words and see them in every style' }, '𝐓 Add text… (type & preview)'), h('button.btn.txt-open', { onclick: () => { openTextPicker(); setTimeout(() => document.querySelector('.design-lib .design-search')?.focus(), 80); }, title: 'Thousands of animated designs: search, filter, shuffle' }, `🎨 Browse ${DESIGN_COUNT.toLocaleString()} designs…`), h('div.small.faint', { style: { margin: '6px 0' } }, 'Click a style to add it at the playhead · hover to see it move · drag onto the timeline'), h('div.txt-gh', 'Text styles (no background)'), grid, h('div.txt-gh', { style: { marginTop: '10px' } }, '✨ Animated posters (with background)'), tpl], { key: 'lib-text' });
  };
  let txt = textSect(); body.appendChild(txt);
  store.on('project', () => { const s = store.project.settings; const k = s.width + 'x' + s.height; if (k !== txt._k) { const n = textSect(); n._k = k; txt.replaceWith(n); txt = n; } });
  txt._k = store.project.settings.width + 'x' + store.project.settings.height;
  body.appendChild(section('⭐ My title templates', titleTemplatesList(), { key: 'lib-my-titles' }));

  const themeSect = () => section('🎨 Themes & backgrounds', [
    h('button.btn.primary.txt-open', { onclick: openThemePicker, title: 'Bigger previews, and type your own title' }, '🎨 Open themes… (type your title)'),
    h('div.small.faint', { style: { margin: '6px 0' } }, 'Christmas, New Year, birthday, wedding and more. 🖼 Background goes behind your photos, ✨ Overlay adds moving decorations on top, 🎬 Title card adds a 5 s title. Hover to preview.'),
    h('div.txt-grid.lib-txt.theme-lib', themeLibraryCards()),
  ], { key: 'lib-themes' });
  let thm = themeSect(); txt.after(thm);
  store.on('project', () => { const s = store.project.settings, k = s.width + 'x' + s.height; if (k !== thm._k) { const n = themeSect(); n._k = k; thm.replaceWith(n); thm = n; } });
  thm._k = store.project.settings.width + 'x' + store.project.settings.height;
  const subhead = (t) => h('div.txt-gh', { style: { margin: '10px 0 6px' } }, t);
  const hint = (t) => h('div.small.faint', { style: { margin: '2px 0 4px' } }, t);
  const addTr = (k) => { if (needSel()) { ops.setTransition(k); toast(`${TRANSITIONS[k]} added to the start of the selected clip`, 'ok'); } };
  const seenTr = new Set(TRANSITION_GROUPS.flatMap(([, ks]) => ks));
  const trGroups = [...TRANSITION_GROUPS, ['More', Object.keys(TRANSITIONS).filter((k) => !seenTr.has(k))]].filter(([, ks]) => ks.length);
  body.appendChild(section(`Transitions (${Object.keys(TRANSITIONS).length})`, [
    hint('Select a clip, then click a transition: it plays between that clip and the one before it. Hover to preview.'),
    trGroups.map(([g, ks]) => [subhead(g), h('div.txt-grid.lib-txt', ks.filter((k) => TRANSITIONS[k]).map((k) => transitionCard(k, () => addTr(k))))]),
  ], { key: 'lib-trans' }));

  const useFilter = (k) => { const r = ops.applyFilter(k); toast(r.clips ? `${FILTERS[k].name} filter on ${r.clips} clip${r.clips > 1 ? 's' : ''}: change Intensity in the Inspector` : `${FILTERS[k].name} filter layer added over everything from the playhead: stretch it on the timeline, change Intensity in the Inspector`, 'ok', 5000); };
  body.appendChild(section(`🎞 Filters (${Object.keys(FILTERS).length})`, [
    hint('Select clips to filter them, or select nothing to add a filter layer over everything. Hover to compare with the original.'),
    FILTER_CATS.map((cat) => [subhead(cat), h('div.txt-grid.lib-txt', Object.keys(FILTERS).filter((k) => FILTERS[k].cat === cat).map((k) => filterCard(k, () => useFilter(k))))]),
  ], { key: 'lib-filters' }));

  const FX_ORDER = ['Decor', 'Sparkle', 'Celebrate', 'Animation', 'Comics', 'Split', 'Screen', 'Retro', 'Texture', 'Distort', 'Filters', 'Overlay', 'Stylize', 'Motion', 'Color', 'Blur', 'Detail', 'Keying', 'Mask', 'Privacy', 'Light', 'Lens & blur', 'Time', 'Layer', 'Portrait'];
  const FX_HIDE = new Set(['cutout', 'redact', 'wheels', 'hsl', 'filter', 'animIn', 'animOut', 'combo']); // need extra setup: use the Inspector / AI panel
  const cats = {};
  for (const [k, d] of Object.entries(EFFECT_DEFS)) if (!FX_HIDE.has(k)) (cats[d.cat] ||= []).push(k);
  const catNames = Object.keys(cats).sort((x, y) => (FX_ORDER.indexOf(x) + 99) % 99 - (FX_ORDER.indexOf(y) + 99) % 99);
  const addFx = (k) => {
    const sel = [...store.ui.selection].map((i) => store.project.clips[i]).filter((c) => c && c.type !== 'audio');
    if (sel.length) { ops.addEffect(k); toast(`${EFFECT_DEFS[k].name} added: adjust it in the Inspector`, 'ok'); return; }
    const at = store.ui.time, end = Math.max(at + 5, ops.projectEnd ? ops.projectEnd() : at + 5);
    ops.addGenerated('adjustment', { name: EFFECT_DEFS[k].name, duration: end - at, fx: [{ type: k }] }, at);
    toast(`${EFFECT_DEFS[k].name} effect layer added over everything from the playhead: stretch it on the timeline`, 'ok', 5000);
  };
  body.appendChild(section(`Effects (${Object.keys(EFFECT_DEFS).length})`, [
    hint('Select a clip to put the effect on it, or select nothing to add an effect layer over everything. Hover to preview. Clip animations are in the Inspector › 🎬 Animation.'),
    catNames.map((cat) => [subhead(cat), h('div.txt-grid.lib-txt', cats[cat].map((k) => effectCard(k, () => addFx(k))))]),
  ], { key: 'lib-fx' }));

  body.appendChild(section('Color Looks (LUTs)', h('div.lib-grid', Object.entries(LUT_PRESETS).map(([k, n]) => item(n, { ic: '🎞', bg: lutSwatch(k) }, () => {
    if (!needSel()) return;
    store.commit(`Look: ${n}`, (p) => { for (const c of store.selectedClips) { const cl = p.clips[c.id]; if (!cl || cl.type === 'audio') continue; let fx = cl.effects.find((f) => f.type === 'lut'); if (!fx) { fx = newEffect('lut'); cl.effects.push(fx); } fx.data.preset = k; fx.data.cube = null; } });
  }))), { key: 'lib-lut' }));

  body.appendChild(section('😊 Stickers', stickerLibrary(), { key: 'lib-stickers' }));
  body.appendChild(section('Shapes', [
    h('div.lib-grid', [['rect', '▭'], ['ellipse', '◯'], ['triangle', '△'], ['star', '★'], ['arrow', '➜']].map(([k, ic]) => item(k[0].toUpperCase() + k.slice(1), { ic, bg: '#3a2a4a' }, () => ops.addGenerated('shape', { name: k, shape: { kind: k, w: k === 'arrow' ? 420 : 300, h: k === 'arrow' ? 160 : 300 } }), ['fc/gen', JSON.stringify({ type: 'shape', opts: { name: k, shape: { kind: k } } })]))),
    h('div.lib-grid', { style: { marginTop: '6px' } },
      item('Mosaic banner', { ic: '🧩', bg: '#b45309' }, () => ops.addGenerated('shape', { name: 'Mosaic banner', shape: { kind: 'mosaic', w: 1920, h: 240, tile: 120, palette: 'fiesta', seed: 11 } }), ['fc/gen', JSON.stringify({ type: 'shape', opts: { name: 'Mosaic banner', shape: { kind: 'mosaic', w: 1920, h: 240, tile: 120 } } })]),
      item('Mosaic background', { ic: '🧩', bg: '#0e7490' }, () => ops.addGenerated('shape', { name: 'Mosaic background', shape: { kind: 'mosaic', w: 1920, h: 1080, tile: 135, palette: 'fiesta', seed: 23 } }), ['fc/gen', JSON.stringify({ type: 'shape', opts: { name: 'Mosaic background', shape: { kind: 'mosaic', w: 1920, h: 1080, tile: 135 } } })])),
  ], { key: 'lib-stk' }));

  body.appendChild(section('Generators', h('div.lib-grid',
    item('Adjustment Layer', { ic: '◐', bg: '#5a4520' }, () => ops.addGenerated('adjustment', { name: 'Adjustment' }), ['fc/gen', JSON.stringify({ type: 'adjustment', opts: { name: 'Adjustment' } })]),
    item('Color Solid', { ic: '■', bg: '#1e1e2e' }, () => ops.addGenerated('solid', { name: 'Solid', color: '#1e1e2e' }), ['fc/gen', JSON.stringify({ type: 'solid', opts: { name: 'Solid' } })]),
    item('Captions track', { ic: '💬', bg: '#4a2040' }, () => document.dispatchEvent(new CustomEvent('fc:tab', { detail: 'ai' }))),
    item('Lower third', { ic: '▁', bg: '#6c5ce7' }, () => ops.addTextClip('lowerThird'), ['fc/text', 'lowerThird']),
    ...GEN_ITEMS.map(([name, ic, bg, opts]) => item(name, { ic, bg }, () => ops.addGenerated('shape', structuredClone(opts)), ['fc/gen', JSON.stringify({ type: 'shape', opts })]))), { key: 'lib-gen' }));
}
const GEN_ITEMS = [
  ['Audio visualizer', '📊', '#0b7285', { name: 'Audio visualizer', duration: 10, pos: [0, 330], shape: { kind: 'visualizer', style: 'bars', bars: 48, w: 1400, h: 260, fill: '#8b7cf6', stroke: '#ffffff', strokeWidth: 0 } }],
  ['Circle visualizer', '🔵', '#5f3dc4', { name: 'Circle visualizer', duration: 10, shape: { kind: 'visualizer', style: 'circle', bars: 72, w: 700, h: 700, fill: '#f783ac', stroke: '#ffffff', strokeWidth: 0 } }],
  ['Countdown', '⏱', '#c92a2a', { name: 'Countdown', duration: 10, shape: { kind: 'countdown', style: 'seconds', from: 10, ring: true, w: 520, h: 360, fill: '#ffffff', stroke: '#000000', strokeWidth: 6 } }],
  ['Timer (counts up)', '⏲', '#2b8a3e', { name: 'Timer', duration: 30, pos: [700, -420], shape: { kind: 'countdown', style: 'mmss', up: true, from: 3600, w: 360, h: 120, fill: '#ffffff', stroke: '#000000', strokeWidth: 4 } }],
  ['Progress bar', '▬', '#e67700', { name: 'Progress bar', duration: 30, pos: [0, 520], shape: { kind: 'progress', style: 'bar', w: 1920, h: 16, fill: '#ff6b6b', stroke: '#ffffff', strokeWidth: 0, radius: 0 } }],
];
function lutSwatch(k) {
  const m = { tealOrange: 'linear-gradient(135deg,#0f766e,#f97316)', filmWarm: 'linear-gradient(135deg,#7c4a1e,#f5c78a)', coolNight: 'linear-gradient(135deg,#0b1d4a,#5b8bd6)', bleach: 'linear-gradient(135deg,#444,#c9c2b0)', vintage: 'linear-gradient(135deg,#6b5a3e,#d8c8a0)', mono: 'linear-gradient(135deg,#111,#eee)', crossProcess: 'linear-gradient(135deg,#1f6f4a,#f0e060)', moody: 'linear-gradient(135deg,#1a2e22,#6f8a70)', golden: 'linear-gradient(135deg,#a85a12,#ffd27a)', cyber: 'linear-gradient(135deg,#3b0a6b,#22d3ee)' };
  return m[k];
}
