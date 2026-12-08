// Library: text presets, transitions, effects, LUT looks, stickers/shapes, generators.
// Click applies to the selection / playhead; drag onto timeline clips.
import { h } from '../core/util.js';
import { store } from '../core/store.js';
import { EFFECT_DEFS, TRANSITIONS, TRANSITION_GROUPS, TEXT_PRESETS, LUT_PRESETS, STICKERS } from '../core/defs.js';
import { transitionCard, effectCard } from './fxPreview.js';
import { openThemePicker, themeLibraryCards } from './themePicker.js';
import { newEffect } from '../core/model.js';
import * as ops from '../core/ops.js';
import { section, toast } from './common.js';
import { textCard, insertText, openTextPicker, TEXT_GROUPS, TEXT_TEMPLATES, templateCard, insertTemplate } from './textPicker.js';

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
    const order = [...new Set([...TEXT_GROUPS.flatMap(([, ks]) => ks), ...Object.keys(TEXT_PRESETS)])].filter((k) => TEXT_PRESETS[k]);
    const tpl = h('div.txt-grid.lib-txt', Object.keys(TEXT_TEMPLATES).map((k) => templateCard(k, { compact: true, onPick: (key) => insertTemplate(key) })));
    const grid = h('div.txt-grid.lib-txt', order.map((k) => { const el = textCard(k, { compact: true, onPick: (key) => insertText(key) }); el.draggable = true; el.addEventListener('dragstart', (e) => e.dataTransfer.setData('fc/text', k)); return el; }));
    return section('Text & Titles', [h('button.btn.primary.txt-open', { onclick: openTextPicker, title: 'Type your words and see them in every style' }, '𝐓 Add text… (type & preview)'), h('div.small.faint', { style: { margin: '6px 0' } }, 'Click a style to add it at the playhead · hover to see it move · drag onto the timeline'), h('div.txt-gh', 'Text styles (no background)'), grid, h('div.txt-gh', { style: { marginTop: '10px' } }, '✨ Animated posters (with background)'), tpl], { key: 'lib-text' });
  };
  let txt = textSect(); body.appendChild(txt);
  store.on('project', () => { const s = store.project.settings; const k = s.width + 'x' + s.height; if (k !== txt._k) { const n = textSect(); n._k = k; txt.replaceWith(n); txt = n; } });
  txt._k = store.project.settings.width + 'x' + store.project.settings.height;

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

  const FX_ORDER = ['Animation', 'Filters', 'Overlay', 'Stylize', 'Motion', 'Color', 'Blur', 'Detail', 'Keying', 'Mask', 'Privacy'];
  const FX_HIDE = new Set(['cutout', 'redact', 'wheels', 'hsl']); // need extra setup: use the Inspector / AI panel
  const cats = {};
  for (const [k, d] of Object.entries(EFFECT_DEFS)) if (!FX_HIDE.has(k)) (cats[d.cat] ||= []).push(k);
  const catNames = Object.keys(cats).sort((x, y) => (FX_ORDER.indexOf(x) + 99) % 99 - (FX_ORDER.indexOf(y) + 99) % 99);
  const addFx = (k) => { if (needSel()) { ops.addEffect(k); toast(`${EFFECT_DEFS[k].name} added: adjust it in the Inspector`, 'ok'); } };
  body.appendChild(section(`Effects (${Object.keys(EFFECT_DEFS).length})`, [
    hint('Select a clip, then click an effect. Hover to preview. Animation In/Out control how a clip appears and leaves.'),
    catNames.map((cat) => [subhead(cat), h('div.txt-grid.lib-txt', cats[cat].map((k) => effectCard(k, () => addFx(k))))]),
  ], { key: 'lib-fx' }));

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
