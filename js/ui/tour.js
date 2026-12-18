// A short first-run tour: import → timeline → trim → text → export. Skippable; Help → Take the tour replays it.
import { h } from '../core/util.js';

const DONE = 'fc-tour-done';
const STEPS = [
  { sel: '.bin-drop', tab: 'media', title: '1 · Bring in your media', text: 'Drop videos, photos and music anywhere in the window, or click here. Your files stay on this device.' },
  { sel: '#timeline .tl-scroll', title: '2 · Build it on the timeline', text: 'Drag clips here in the order you want. Drag a clip to move it, drag its edges to make it shorter or longer.' },
  { sel: '#timeline button[title^="Split at playhead"]', title: '3 · Cut out what you don’t need', text: 'Move the red playhead, press Split (Ctrl+K), then select the part you don’t want and press Delete.' },
  { sel: '#timeline .add-text-btn', title: '4 · Add words', text: 'Titles, captions and lower thirds: type once and see every style before you insert it.' },
  { sel: '#viewer .viewer-stage', title: '5 · The clip toolbar', text: 'Select a clip and a toolbar appears above the picture: Split, Enhance, Volume and fades, Speed, Animate, and More ⋯ for trim to playhead, frames and mockups, 3D and punch-in. Layers with a recorded path show it in pink: drag its points.' },
  { sel: '#timeline button[title^="Frames & grids"]', title: '6 · Frames, templates, drawing and charts', text: '📐 Frames puts photos and videos in shapes, grids and phone or laptop mockups; 🧩 Templates gives you a ready-made edit; ✏ Draw and 📊 Chart add drawings and animated charts; 🎞 Scenes shows your story as cards you can drag.' },
  { sel: '#topbar .export-btn', title: '7 · Export', text: 'When it looks right, export an MP4 for YouTube, Shorts, TikTok or Instagram. Stuck? Press Ctrl+J and type what you want: any command, effect or AI tool.' },
];
let active = null;
/** Where the steps about the new tools start (What's new › Show me). */
export const NEW_TOOLS_STEP = 4;
export const tourDone = () => { try { return !!localStorage.getItem(DONE); } catch { return true; } };

export function startTour(from = 0) {
  active?.end(false);
  let i = from;
  const hole = h('div.tour-hole'), card = h('div.tour-card', { role: 'dialog', 'aria-live': 'polite' });
  document.body.append(hole, card);
  const end = (finished = true) => { hole.remove(); card.remove(); removeEventListener('resize', place); document.removeEventListener('keydown', onKey, true); active = null; if (finished) try { localStorage.setItem(DONE, '1'); } catch {} };
  const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(); } else if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); go(i + 1); } else if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); go(i - 1); } };
  function place() {
    const st = STEPS[i], el = [...document.querySelectorAll(st.sel)].find((x) => x.offsetParent);
    const r = el ? el.getBoundingClientRect() : { left: innerWidth / 2 - 100, top: innerHeight / 2 - 40, width: 200, height: 80 };
    const pad = 6; Object.assign(hole.style, { left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px' });
    const cw = 300, ch = card.offsetHeight || 170;
    let x = r.left + r.width + 16, y = r.top;
    if (x + cw > innerWidth - 8) x = r.left - cw - 16;
    if (x < 8) { x = Math.min(Math.max(8, r.left), innerWidth - cw - 8); y = r.top + r.height + 14 + ch > innerHeight ? r.top - ch - 14 : r.top + r.height + 14; }
    card.style.left = x + 'px'; card.style.top = Math.max(8, Math.min(y, innerHeight - ch - 8)) + 'px';
  }
  function go(n) {
    if (n >= STEPS.length) return end(); if (n < 0) return; i = n; const st = STEPS[i];
    if (st.tab) document.dispatchEvent(new CustomEvent('fc:tab', { detail: st.tab }));
    card.replaceChildren(h('h3', st.title), h('div.small', st.text),
      h('div.row', h('div.tour-dots', STEPS.map((_, k) => h('i' + (k === i ? '.on' : '')))), h('span.grow'),
        h('button.btn.small', { onclick: () => end() }, 'Skip'),
        i > 0 ? h('button.btn.small', { onclick: () => go(i - 1) }, 'Back') : null,
        h('button.btn.small.primary', { onclick: () => go(i + 1) }, i === STEPS.length - 1 ? 'Start editing' : 'Next')));
    requestAnimationFrame(place); setTimeout(() => card.querySelector('.primary')?.focus(), 30);
  }
  addEventListener('resize', place); document.addEventListener('keydown', onKey, true);
  active = { end }; go(i);
}
