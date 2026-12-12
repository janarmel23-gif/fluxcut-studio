// Storyboard (v2.2): the scenes of the main storyline as cards above the timeline, like Canva's pages.
// Click a card to go to the scene; drag cards to reorder whole scenes (with their titles and overlays);
// hover for duplicate / delete; ＋ adds a blank scene. Shown with the 🎞 Scenes button on the timeline bar.
import { h, debounce } from '../core/util.js';
import { store } from '../core/store.js';
import { srcTime } from '../core/model.js';
import { thumbAt, runtime } from '../engine/media.js';
import { scenesOf, moveScene, duplicateScene, deleteScene, addScene } from '../core/scenes.js';

const KEY = 'fluxcut.storyboard';
let strip = null, on = false, dragFrom = -1;

export const storyboardOn = () => on;
/** Mount the strip (hidden until switched on) before `before` inside the timeline panel. */
export function initStoryboard(parent, before) {
  strip = h('div.sb-strip.hidden', { role: 'list', 'aria-label': 'Scenes' });
  parent.insertBefore(strip, before);
  const re = debounce(render, 120);
  store.on('project', re); store.on('history', re);
  store.on('time', markCurrent); store.on('selection', markCurrent);
  try { on = localStorage.getItem(KEY) === '1'; } catch {}
  apply();
}
export function toggleStoryboard(v = !on) { on = v; try { localStorage.setItem(KEY, on ? '1' : '0'); } catch {} apply(); return on; }
function apply() { strip?.classList.toggle('hidden', !on); document.dispatchEvent(new CustomEvent('fc:storyboard', { detail: on })); if (on) render(); dispatchEvent(new Event('resize')); }

const fmt = (s) => (s >= 60 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : `${Math.round(s * 10) / 10} s`);
/** Thumbnail of a scene: its picture (video frame, photo or colour); titles show as the label. */
function thumb(sc) {
  const c = h('canvas', { width: 160, height: 90 }), x = c.getContext('2d'), m = sc.main, p = store.project;
  x.fillStyle = '#111'; x.fillRect(0, 0, 160, 90);
  const pic = [m, ...sc.members].find((q) => (q.type === 'video' || q.type === 'image') && p.assets[q.assetId]);
  if (m.type === 'solid') { x.fillStyle = m.solid?.color || '#222'; x.fillRect(0, 0, 160, 90); }
  if (pic) {
    const a = p.assets[pic.assetId], r = runtime(a.id);
    const img = pic.type === 'image' ? r?.thumbs?.[0]?.c || r?.img : thumbAt(a.id, srcTime(pic, Math.min(pic.duration / 2, 1)));
    if (img) { const iw = img.width || img.naturalWidth, ih = img.height || img.naturalHeight, k = Math.max(160 / iw, 90 / ih), w = iw * k, hh = ih * k; try { x.drawImage(img, (160 - w) / 2, (90 - hh) / 2, w, hh); } catch {} }
  }
  const txt = sc.members.find((q) => q.type === 'text' || q.type === 'caption') || (m.type === 'text' ? m : null);
  if (txt) { x.fillStyle = '#0008'; x.fillRect(0, 62, 160, 28); x.fillStyle = '#fff'; x.font = '700 12px Inter'; x.textAlign = 'center'; x.fillText(String(txt.text?.content || '').split('\n')[0].slice(0, 22), 80, 80); }
  return c;
}

function render() {
  if (!strip || !on) return;
  const list = scenesOf(store.project);
  const cards = list.map((sc, i) => {
    const el = h('div.sb-card', { role: 'listitem', draggable: true, tabindex: 0, title: `Scene ${i + 1} · ${fmt(sc.duration)}${sc.members.length ? ` · ${sc.members.length} layer${sc.members.length === 1 ? '' : 's'}` : ''}. Click to go there, drag to move it`, 'data-i': i,
      onclick: () => { store.setTime(sc.start + 1e-3); store.select([sc.main.id]); },
      onkeydown: (e) => { if (e.key === 'Enter') el.click(); if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && e.altKey) { e.preventDefault(); moveScene(i, i + (e.key === 'ArrowLeft' ? -1 : 1)); } },
    },
    thumb(sc),
    h('div.sb-meta', h('b', String(i + 1)), h('span', fmt(sc.duration)), sc.members.length ? h('span.sb-layers', `+${sc.members.length}`) : null),
    h('div.sb-acts',
      h('button', { title: 'Duplicate scene', onclick: (e) => { e.stopPropagation(); duplicateScene(i); } }, '⧉'),
      h('button', { title: 'Delete scene (and close the gap)', onclick: (e) => { e.stopPropagation(); deleteScene(i); } }, '🗑')));
    el.addEventListener('dragstart', (e) => { dragFrom = i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('fc/scene', String(i)); el.classList.add('dragging'); });
    el.addEventListener('dragend', () => { dragFrom = -1; el.classList.remove('dragging'); strip.querySelectorAll('.sb-card').forEach((q) => q.classList.remove('over-l', 'over-r')); });
    el.addEventListener('dragover', (e) => { if (dragFrom < 0) return; e.preventDefault(); const r = el.getBoundingClientRect(), left = e.clientX < r.left + r.width / 2; el.classList.toggle('over-l', left); el.classList.toggle('over-r', !left); });
    el.addEventListener('dragleave', () => el.classList.remove('over-l', 'over-r'));
    el.addEventListener('drop', (e) => {
      if (dragFrom < 0) return; e.preventDefault();
      const r = el.getBoundingClientRect(), left = e.clientX < r.left + r.width / 2;
      let to = left ? i : i + 1; if (dragFrom < to) to--;
      moveScene(dragFrom, to);
    });
    return el;
  });
  strip.replaceChildren(...cards, h('button.sb-add', { title: 'Add a blank scene at the end', onclick: () => addScene() }, '＋'),
    ...(list.length ? [] : [h('div.sb-empty', 'Scenes appear here: one per clip on the main video track (the bottom one).')]));
  markCurrent();
}
function markCurrent() {
  if (!strip || !on) return;
  const t = store.ui.time, list = scenesOf(store.project);
  strip.querySelectorAll('.sb-card').forEach((el) => { const sc = list[+el.dataset.i]; el.classList.toggle('cur', !!sc && t >= sc.start && t < sc.end); el.classList.toggle('sel', !!sc && store.ui.selection.has(sc.main.id)); });
}
