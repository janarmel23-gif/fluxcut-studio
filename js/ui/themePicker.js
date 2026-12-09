// Themes & backgrounds picker: occasion designs (Christmas, birthday, wedding…) as a background behind
// your photos, an overlay of moving decorations on top of them, or a ready title card with your words.
import { h, uid } from '../core/util.js';
import { store } from '../core/store.js';
import { newClip, newTrack, projectDuration } from '../core/model.js';
import * as ops from '../core/ops.js';
import { renderFrame, clearTextCache } from '../engine/renderer.js';
import { THEMES } from '../engine/themes.js';
import { modal, toast } from './common.js';
import { ensureFont } from '../core/fonts.js';

const fitSize = (txt, max, maxW) => Math.round(Math.min(max, maxW / (Math.max(1, String(txt).length) * 0.6)));
let seq = 0;

/** Clips for a theme. mode: 'bg' | 'overlay' | 'card'. Bottom layer first. */
export function themeClips(key, mode, W, H, words = [], start = 0, dur = 5) {
  const T = THEMES[key], m = Math.min(W, H);
  const layer = (part) => ({ kind: 'video', clip: newClip('shape', { name: `${T.name} ${part === 'bg' ? 'background' : 'overlay'}`, start, duration: dur, shape: { kind: 'theme', theme: key, part, w: W, h: H, fill: '#000000', stroke: '#000000', strokeWidth: 0 } }) });
  if (mode === 'bg') return [layer('bg')];
  if (mode === 'overlay') return [layer('overlay')];
  const l1 = words[0]?.trim() || T.words[0], l2 = words[1]?.trim() || T.words[1];
  const title = newClip('text', { name: `${T.name} title`, start, duration: dur, text: { content: l1, size: fitSize(l1, m * 0.16, W * 0.86), ...T.title, letterSpacing: T.title.letterSpacing || 0, animIn: 'pop', animOut: 'fade' } });
  title.props.y.v = -m * 0.04;
  const sub = newClip('text', { name: `${T.name} subtitle`, start, duration: dur, text: { content: l2, size: fitSize(l2, m * 0.06, W * 0.8), weight: 600, ...T.sub, animIn: 'slideUp', animOut: 'fade' } });
  sub.props.y.v = m * 0.11;
  return [layer('bg'), layer('overlay'), { kind: 'text', clip: title }, { kind: 'text', clip: sub }];
}

/** Live preview of a theme as a title card; hover to play. */
function themeCard(key, { getWords = () => [], onPick, compact = false } = {}) {
  const T = THEMES[key];
  const { width: W, height: H } = store.project.settings;
  const cw = compact ? 300 : 420, ch = Math.round((cw * H) / W);
  const cv = h('canvas.txt-cv', { width: cw, height: ch });
  let proj, ids = [], raf = 0, t0 = 0;
  const build = () => {
    for (const id of ids) clearTextCache(id);
    ids = []; const tracks = [], clips = {};
    for (const { kind, clip } of themeClips(key, 'card', W, H, getWords(), 0, 4)) { const tr = newTrack(kind); tracks.unshift(tr); clip.trackId = tr.id; clip.id = `pvt_${key}_${++seq}`; clips[clip.id] = clip; ids.push(clip.id); }
    proj = { settings: { width: W, height: H, background: '#000', fps: 30 }, tracks, clips, assets: {}, markers: [] };
  };
  build();
  const draw = (t) => { try { renderFrame(cv, proj, t); } catch (e) { console.warn('theme preview', e); } };
  const btn = (label, mode, tip) => h('button.btn.small', { title: tip, onclick: (e) => { e.stopPropagation(); onPick?.(key, mode); } }, label);
  const el = h('div.txt-card.theme-card' + (compact ? '.compact' : ''), {
    onpointerenter: () => { if (raf) return; t0 = performance.now(); const f = (now) => { draw(((now - t0) / 1000) % 4 + 0.6); raf = requestAnimationFrame(f); }; raf = requestAnimationFrame(f); },
    onpointerleave: () => { cancelAnimationFrame(raf); raf = 0; draw(1.6); },
  }, h('div.txt-stage', cv), h('div.txt-nm', `${T.emoji} ${T.name}`),
  h('div.theme-btns', btn('🖼 Background', 'bg', 'A moving background behind your photos (fills the black bars around them)'), btn('✨ Overlay', 'overlay', 'See-through decorations on top of your photos'), btn('🎬 Title card', 'card', 'Background + decorations + your words, as a 5 s title')));
  el._refresh = () => { build(); if (!raf) draw(1.6); };
  el._stop = () => { cancelAnimationFrame(raf); raf = 0; };
  draw(1.6);
  Promise.all([ensureFont(T.title.font, T.title.weight || 400), ensureFont(T.sub.font, T.sub.weight || 400)]).then(() => el._refresh()).catch(() => {});
  return el;
}

/** Insert a theme at the playhead. Background/overlay last until the end of the video (at least 5 s). */
export function insertTheme(key, mode, words = []) {
  const p0 = store.project, at = store.ui.time, { width: W, height: H } = p0.settings, T = THEMES[key];
  const end = projectDuration(p0), dur = mode === 'card' ? 5 : Math.max(5, end - at);
  const gid = mode === 'card' ? uid('grp') : null;
  let firstText = null, firstId = null;
  store.commit(`Add ${T.name} ${mode === 'bg' ? 'background' : mode === 'overlay' ? 'overlay' : 'title card'}`, (p) => {
    for (const { kind, clip } of themeClips(key, mode, W, H, words, at, dur)) {
      const tr = ops.addTrackTo(p, kind);
      if (mode === 'bg') { // put the background under every picture track
        p.tracks.splice(p.tracks.indexOf(tr), 1);
        let last = -1; p.tracks.forEach((t, i) => { if (t.kind !== 'audio') last = i; });
        p.tracks.splice(last + 1, 0, tr);
      }
      clip.trackId = tr.id; if (gid) clip.groupId = gid; p.clips[clip.id] = clip;
      firstId ||= clip.id; if (clip.type === 'text' && !firstText) firstText = clip.id;
    }
  });
  store.select([firstText || firstId]);
  document.dispatchEvent(new CustomEvent('fc:inspector'));
  if (mode === 'card') setTimeout(() => { const ta = [...document.querySelectorAll('#right textarea')].find((t) => t.offsetParent); if (ta) { ta.focus(); ta.select(); } }, 60);
  const msg = mode === 'bg' ? `${T.name} background added behind your photos (${Math.round(dur)} s). Tip: photos set to “Fit” show it around them`
    : mode === 'overlay' ? `${T.name} decorations added on top of your photos (${Math.round(dur)} s)`
      : `${T.name} title card added (5 s). Click the words to change them`;
  toast(msg, 'ok', 5000);
}

export function openThemePicker() {
  const i1 = h('input.txt-words', { type: 'text', placeholder: 'Title for title cards (optional), e.g. Merry Christmas', maxlength: 120 });
  const i2 = h('input.txt-words.second', { type: 'text', placeholder: 'Second line (optional), e.g. from our family', maxlength: 160 });
  for (const i of [i1, i2]) i.addEventListener('keydown', (e) => e.stopPropagation());
  const note = h('div.small.muted', 'Each theme has three ways to use it: 🖼 Background behind your photos · ✨ Overlay of moving decorations on top · 🎬 Title card with your words. Hover a theme to see it move.');
  let close = () => {};
  const cards = Object.keys(THEMES).map((k) => themeCard(k, { getWords: () => [i1.value, i2.value], onPick: (key, mode) => { const w = [i1.value, i2.value]; cards.forEach((c) => c._stop()); close(); insertTheme(key, mode, w); } }));
  let tm = 0;
  for (const i of [i1, i2]) i.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(() => cards.forEach((c) => c._refresh()), 150); });
  const body = h('div.txt-picker', i1, i2, note, h('div.txt-grid.theme-grid', cards));
  modal('🎨 Themes & backgrounds', body, [{ label: 'Close' }], { width: 'min(1040px, 96vw)', onOpen: (bg, c) => { close = c; } }).then(() => cards.forEach((c) => c._stop()));
}

/** Small cards for the Library. */
export function themeLibraryCards() {
  return Object.keys(THEMES).map((k) => themeCard(k, { compact: true, onPick: (key, mode) => insertTheme(key, mode) }));
}
