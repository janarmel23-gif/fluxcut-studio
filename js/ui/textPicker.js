// Add Text picker: every text style shown as a real preview (rendered by the same engine as the
// video, at its real position on screen), animated on hover, with your own words typed in.
import { h, fmtTC, uid } from '../core/util.js';
import { store } from '../core/store.js';
import { TEXT_PRESETS } from '../core/defs.js';
import { newClip, newTrack } from '../core/model.js';
import * as ops from '../core/ops.js';
import { renderFrame, clearTextCache } from '../engine/renderer.js';
import { modal, toast } from './common.js';
import { ensureFont } from '../core/fonts.js';
import { DESIGN_COUNT, DESIGN_FAMILIES, designKey, designSpec, designTags, isDesignKey } from '../core/textDesigns.js';

export const TEXT_GROUPS = [
  ['🧩 LOVE-style mosaic font (no background, goes on your photo)', ['loveFont', 'loveFontPop', 'loveFontBounce', 'loveSub', 'mosaic', 'mosaicPop', 'mosaicBubble', 'mosaicBlock']],
  ['✨ Text effects (word art)', ['art3d', 'artComic', 'artGold', 'artChrome', 'artCandy', 'artFire', 'artIce', 'artRetro', 'artDouble', 'artXmas', 'artNeonBlue', 'artSticker']],
  ['Titles', ['title', 'neon', 'typewriter', 'hook']],
  ['Subtitles & labels', ['subtitle', 'mosaicSub', 'lowerThird', 'callout', 'step', 'keys', 'speedBadge']],
];
const grouped = () => {
  const seen = new Set(TEXT_GROUPS.flatMap(([, ks]) => ks));
  const more = Object.keys(TEXT_PRESETS).filter((k) => !seen.has(k) && !isDesignKey(k));
  return [...TEXT_GROUPS.map(([n, ks]) => [n, ks.filter((k) => TEXT_PRESETS[k])]), ...(more.length ? [['More', more]] : [])];
};

/** Font size that keeps a line inside maxW (bold display fonts are ~0.68 em per capital). */
const fitSize = (txt, max, maxW) => Math.round(Math.min(max, maxW / (Math.max(1, String(txt).length) * 0.68)));
// ── multi-layer templates (poster looks), filled with your words ──
export const TEXT_TEMPLATES = {
  mosaicPoster: {
    name: 'Mosaic poster (animated)', sample: ['LOVE', 'THE PHILIPPINES'],
    layers(W, H, [l1, l2]) {
      const m = Math.min(W, H), tile = Math.round(m * 0.125), bh = tile * 2;
      return [
        { type: 'solid', name: 'Poster background', color: '#ffffff' },
        { type: 'shape', name: 'Tile banner (top)', y: -H / 2 + bh / 2, shape: { kind: 'mosaic', w: W, h: bh, tile, palette: 'fiesta', seed: 11, motion: 'scroll', speed: 1, radius: 0 } },
        { type: 'shape', name: 'Tile banner (bottom)', y: H / 2 - bh / 2, shape: { kind: 'mosaic', w: W, h: bh, tile, palette: 'tropical', seed: 23, motion: 'scroll', speed: -1, radius: 0 } },
        { type: 'text', preset: 'mosaic', name: 'Mosaic word', content: l1, y: -m * 0.06, text: { size: fitSize(l1, m * 0.36, W * 0.88), strokeWidth: 0, shadow: 0, letterSpacing: 6 } },
        { type: 'text', preset: 'mosaicSub', name: 'Poster subtitle', content: l2, y: m * 0.15, text: { size: fitSize(l2, m * 0.1, W * 0.9), bg: '#ffffff', bgOpacity: 0, color: '#2e3192', letterSpacing: 3, weight: 700 } },
      ];
    },
  },
  mosaicTiles: {
    name: 'Title on moving tiles', sample: ['MABUHAY', 'OUR PRESENTATION'],
    layers(W, H, [l1, l2]) {
      const m = Math.min(W, H);
      return [
        { type: 'shape', name: 'Tile background', shape: { kind: 'mosaic', w: W, h: H, tile: Math.round(m * 0.14), palette: 'fiesta', seed: 31, motion: 'shuffle', speed: 0.6, radius: 0 } },
        { type: 'shape', name: 'White card', shape: { kind: 'rect', w: Math.round(W * 0.78), h: Math.round(m * 0.5), radius: Math.round(m * 0.05), fill: '#ffffff', stroke: '#ffffff', strokeWidth: 0 } },
        { type: 'text', preset: 'mosaicPop', name: 'Mosaic word', content: l1, y: -m * 0.05, text: { size: fitSize(l1, m * 0.2, W * 0.7), strokeWidth: 0, shadow: 0 } },
        { type: 'text', preset: 'mosaicSub', name: 'Card subtitle', content: l2, y: m * 0.12, text: { size: fitSize(l2, m * 0.065, W * 0.7), bg: '#ffffff', bgOpacity: 0, color: '#2e3192', letterSpacing: 2 } },
      ];
    },
  },
};
/** Build clips for a template (bottom layer first). */
function templateClips(key, W, H, words, start = 0, dur = 5) {
  const T = TEXT_TEMPLATES[key], lines = [words[0]?.trim() || T.sample[0], words[1]?.trim() || T.sample[1]];
  return T.layers(W, H, lines).map((L) => {
    const kind = L.type === 'text' ? 'text' : 'video';
    let c;
    if (L.type === 'text') { const pr = TEXT_PRESETS[L.preset]; c = newClip('text', { name: L.name, start, duration: dur, text: { ...structuredClone(pr.text), ...(L.text || {}), content: L.content } }); }
    else if (L.type === 'shape') c = newClip('shape', { name: L.name, start, duration: dur, shape: L.shape });
    else c = newClip('solid', { name: L.name, start, duration: dur, color: L.color });
    c.props.x.v = L.x || 0; c.props.y.v = L.y || 0;
    return { kind, clip: c };
  });
}

const STILL_AT = 2.0; // seconds into the 4 s clip: intro animation done, outro not started
let seq = 0;
const cards = new Set();

/** A live preview card for one style. `getText` returns the user's words ('' = the style's sample). */
export function textCard(key, { getText = () => '', onPick, compact = false } = {}) {
  const pr = TEXT_PRESETS[key];
  const { width: W, height: H } = store.project.settings;
  const cw = compact ? 300 : 400, chh = Math.round((cw * H) / W);
  const cv = h('canvas.txt-cv', { width: cw, height: chh });
  const clipId = `preview_${key}_${++seq}`;
  let raf = 0, t0 = 0;
  const build = () => {
    const tr = newTrack('text'); tr.id = 'pv_' + clipId;
    const c = newClip('text', { trackId: tr.id, start: 0, duration: 4, name: pr.name, text: structuredClone(pr.text) });
    c.id = clipId; c.props.x.v = pr.x || 0; c.props.y.v = pr.y || 0;
    const words = getText().trim(); if (words) c.text.content = words;
    return { settings: { width: W, height: H, background: 'rgba(0,0,0,0)', fps: 30 }, tracks: [tr], clips: { [c.id]: c }, assets: {}, markers: [] };
  };
  let proj = build();
  const draw = (t) => {
    const g = cv.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height); // transparent background never clears by itself
    try { renderFrame(cv, proj, t); } catch (e) { console.warn('text preview', e); }
  };
  const card = {
    refresh() { clearTextCache(clipId); proj = build(); if (!raf) draw(STILL_AT); },
    stop() { cancelAnimationFrame(raf); raf = 0; },
  };
  const el = h('div.txt-card' + (compact ? '.compact' : ''), {
    tabIndex: 0, role: 'button', title: `Add “${pr.name}” at the playhead`,
    onclick: () => onPick?.(key),
    onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick?.(key); } },
    onpointerenter: () => { if (raf) return; t0 = performance.now(); const loop = (now) => { draw(((now - t0) / 1000) % 4); raf = requestAnimationFrame(loop); }; raf = requestAnimationFrame(loop); },
    onpointerleave: () => { card.stop(); draw(STILL_AT); },
  }, h('div.txt-stage', cv), h('div.txt-nm', pr.name, h('span.txt-add', '+ Add')));
  el._card = card; cards.add(card);
  draw(STILL_AT);
  // fonts may still be loading: redraw once this style's font is ready
  ensureFont(pr.text.font, pr.text.weight || 400).then(() => card.refresh()).catch(() => {});
  return el;
}
/** Preview card for a multi-layer template. getWords() → [line1, line2]. */
export function templateCard(key, { getWords = () => ['', ''], onPick, compact = false } = {}) {
  const T = TEXT_TEMPLATES[key];
  const { width: W, height: H } = store.project.settings;
  const cw = compact ? 300 : 400, chh = Math.round((cw * H) / W);
  const cv = h('canvas.txt-cv', { width: cw, height: chh });
  let raf = 0, t0 = 0, proj, ids = [];
  const build = () => {
    for (const id of ids) clearTextCache(id);
    const layers = templateClips(key, W, H, getWords(), 0, 4);
    const tracks = [], clips = {};
    ids = [];
    for (const { kind, clip } of layers) { const tr = newTrack(kind); tracks.unshift(tr); clip.trackId = tr.id; clip.id = `pv_${key}_${++seq}`; clips[clip.id] = clip; ids.push(clip.id); }
    proj = { settings: { width: W, height: H, background: 'rgba(0,0,0,0)', fps: 30 }, tracks, clips, assets: {}, markers: [] };
  };
  build();
  const draw = (t) => { const g = cv.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height); try { renderFrame(cv, proj, t); } catch (e) { console.warn('template preview', e); } };
  const card = { refresh() { build(); if (!raf) draw(STILL_AT); }, stop() { cancelAnimationFrame(raf); raf = 0; } };
  const el = h('div.txt-card.tpl' + (compact ? '.compact' : ''), {
    tabIndex: 0, role: 'button', title: `Add “${T.name}” at the playhead (several layers, grouped)`,
    onclick: () => onPick?.(key), onkeydown: (e) => { if (e.key === 'Enter') onPick?.(key); },
    onpointerenter: () => { if (raf) return; t0 = performance.now(); const loop = (now) => { draw(((now - t0) / 1000) % 4); raf = requestAnimationFrame(loop); }; raf = requestAnimationFrame(loop); },
    onpointerleave: () => { card.stop(); draw(STILL_AT); },
  }, h('div.txt-stage', cv), h('div.txt-nm', T.name, h('span.txt-add', '+ Add')));
  el._card = card; cards.add(card);
  draw(STILL_AT);
  document.fonts?.load?.('700 40px "Fredoka"').then(() => card.refresh()).catch(() => {});
  return el;
}

/** Insert a template at the playhead: each layer on its own track, grouped so they move together. */
export function insertTemplate(key, words = ['', '']) {
  const p0 = store.project, at = store.ui.time, { width: W, height: H } = p0.settings, gid = uid('grp');
  let titleId = null;
  store.commit(`Add ${TEXT_TEMPLATES[key].name}`, (p) => {
    for (const { kind, clip } of templateClips(key, W, H, words, ops.snapTime ? ops.snapTime(at) : at, 5)) {
      const tr = ops.addTrackTo(p, kind); clip.trackId = tr.id; clip.groupId = gid; p.clips[clip.id] = clip;
      if (clip.type === 'text' && !titleId) titleId = clip.id;
    }
  });
  if (titleId) store.select([titleId]);
  document.dispatchEvent(new CustomEvent('fc:inspector'));
  setTimeout(() => { const ta = [...document.querySelectorAll('#right textarea')].find((t) => t.offsetParent); if (ta) { ta.focus(); ta.select(); } }, 60);
  toast(`${TEXT_TEMPLATES[key].name} added for 5 s. The layers are grouped; click a word to change it`, 'ok', 5000);
}

document.fonts?.addEventListener?.('loadingdone', () => { for (const c of cards) c.refresh(); });
const forget = (root) => root.querySelectorAll('.txt-card').forEach((el) => { el._card?.stop(); clearTextCache(); cards.delete(el._card); });

/** Insert a style at the playhead with the given words, then put the cursor in the Inspector's text box. */
export function insertText(key, words = '') {
  ops.addTextClip(key);
  const id = store.primaryClip?.id;
  if (id && words.trim()) { store.commit('Edit text', (p) => { if (p.clips[id]) p.clips[id].text.content = words.trim(); }); clearTextCache(id); }
  document.dispatchEvent(new CustomEvent('fc:inspector'));
  setTimeout(() => {
    const ta = [...document.querySelectorAll('#right textarea')].find((t) => t.offsetParent);
    if (ta) { ta.focus(); ta.select(); ta.scrollIntoView({ block: 'nearest' }); }
  }, 60);
  toast(`${TEXT_PRESETS[key]?.name || 'Text'} added at ${fmtTC(store.ui.time, store.project.settings.fps).slice(0, 8)} for 4 s. ${words.trim() ? 'Change it any time' : 'Type your words'} in the Inspector`, 'ok', 4000);
}

/** The big picker: type your words, see them in every style, click one to add it. */
export function openTextPicker() {
  const inp = h('input.txt-words', { type: 'text', placeholder: 'Type your text here (optional), e.g. OUR JOURNEY', maxlength: 200 });
  const inp2 = h('input.txt-words.second', { type: 'text', placeholder: 'Second line (optional): used by subtitles and posters, e.g. THE PHILIPPINES', maxlength: 200 });
  for (const i of [inp, inp2]) i.addEventListener('keydown', (e) => e.stopPropagation());
  const at = h('div.small.muted', `Goes on the timeline at ${fmtTC(store.ui.time, store.project.settings.fps).slice(0, 8)} (the red playhead) for 4 seconds. Hover a style to see it move.`);
  let close = () => {};
  const SUBS = new Set(['loveSub', 'mosaicSub', 'subtitle']);
  const wordsFor = (k) => (SUBS.has(k) && inp2.value.trim() ? inp2.value : inp.value);
  const pick = (key) => { const words = wordsFor(key); forget(body); close(); insertText(key, words); };
  const pickTpl = (key) => { const words = [inp.value, inp2.value]; forget(body); close(); insertTemplate(key, words); };
  const all = [];
  const tplGroup = h('div.txt-group', h('div.txt-gh', '✨ Animated posters (several layers)'),
    h('div.txt-grid', Object.keys(TEXT_TEMPLATES).map((k) => { const el = templateCard(k, { getWords: () => [inp.value, inp2.value], onPick: pickTpl }); all.push(el); return el; })));
  const groups = grouped().map(([name, keys]) => h('div.txt-group', h('div.txt-gh', name),
    h('div.txt-grid', keys.map((k) => { const el = textCard(k, { getText: () => wordsFor(k), onPick: pick }); all.push(el); return el; }))));
  let tm = 0;
  for (const i of [inp, inp2]) i.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(() => all.forEach((el) => el._card.refresh()), 120); });
  const lib = designLibrary({ getText: () => inp.value, onPick: pick, all });
  const body = h('div.txt-picker', inp, inp2, at, lib, groups[0], tplGroup, groups.slice(1));
  modal('𝐓 Add text', body, [{ label: 'Cancel' }], {
    width: 'min(960px, 96vw)',
    onOpen: (bg, c) => { close = c; setTimeout(() => inp.focus(), 30); },
  }).then(() => forget(body));
}

/** 🎨 Design library: thousands of animated designs, filtered by family or search, loaded as you scroll. */
export function designLibrary({ getText = () => '', onPick, all = [], compact = false } = {}) {
  const MIXED = [...Array(DESIGN_COUNT).keys()].map((j) => (j * 1015) % DESIGN_COUNT); // varied looks, colors and fonts side by side
  let fam = 'all', q = '', order = MIXED, shown = 0;
  const grid = h('div.txt-grid' + (compact ? '.lib-txt' : ''));
  const more = h('div.design-more.small.muted', 'Loading more…');
  const count = h('span.small.muted');
  const search = h('input.design-search', { type: 'search', placeholder: `🔎 Search ${DESIGN_COUNT.toLocaleString()} designs: neon, gold, 3D, mosaic, christmas, pop…` });
  search.addEventListener('keydown', (e) => e.stopPropagation());
  const chips = h('div.design-chips');
  const BATCH = compact ? 12 : 16;
  const add = () => {
    const next = order.slice(shown, shown + BATCH); shown += next.length;
    for (const i of next) { const key = designKey(i); const el = textCard(key, { getText, onPick, compact }); el.draggable = true; el.addEventListener('dragstart', (e) => e.dataTransfer.setData('fc/text', key)); grid.append(el); all.push(el); }
    more.style.display = shown < order.length ? '' : 'none';
  };
  const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting) && shown < order.length) add(); }, { rootMargin: '400px' });
  const reset = () => {
    grid.querySelectorAll('.txt-card').forEach((el) => { el._card?.stop(); cards.delete(el._card); const k = all.indexOf(el); if (k >= 0) all.splice(k, 1); });
    grid.innerHTML = ''; shown = 0;
    const s = q.toLowerCase().split(/\s+/).filter(Boolean);
    order = MIXED.filter((i) => (fam === 'all' || designSpec(i).family === fam) && (!s.length || ((t) => s.every((w) => t.includes(w)))(designTags(i))));
    count.textContent = `${order.length.toLocaleString()} design${order.length === 1 ? '' : 's'}`;
    add();
  };
  const renderChips = () => { chips.innerHTML = ''; for (const [k, label] of [['all', 'All'], ...Object.entries(DESIGN_FAMILIES)]) chips.append(h('button.btn.small' + (fam === k ? '.on' : ''), { onclick: () => { fam = k; renderChips(); reset(); } }, label)); };
  let tm = 0;
  search.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(() => { q = search.value.trim(); reset(); }, 200); });
  const shuffle = h('button.btn.small', { title: 'Show the designs in a random order', onclick: () => { for (let k = order.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [order[k], order[j]] = [order[j], order[k]]; } grid.querySelectorAll('.txt-card').forEach((el) => { el._card?.stop(); cards.delete(el._card); }); grid.innerHTML = ''; shown = 0; add(); } }, '🎲 Shuffle');
  renderChips(); reset(); io.observe(more);
  return h('div.txt-group.design-lib', h('div.txt-gh', `🎨 Design library: ${DESIGN_COUNT.toLocaleString()} animated text designs`), h('div.row', { style: { gap: '6px', marginBottom: '6px' } }, search, shuffle, count), chips, grid, more);
}
