// Responsive shell. Three layouts, chosen from the window size (not the device name):
//  • desktop  — the full three-column editor
//  • compact  — tablets / small laptops: the Inspector becomes a slide-in drawer
//  • mobile   — phones: viewer on top, timeline below, a bottom bar, and the media / AI /
//               effects / inspector panels open as bottom sheets.
import { h } from '../core/util.js';
import { store } from '../core/store.js';

const MOBILE = '(max-width: 760px), (max-height: 520px) and (pointer: coarse)';
const COMPACT = '(max-width: 1180px)';
let mode = '', sheet = null, nav, bg, navBtns = {}, showLeftFn = () => {}, exportFn = () => {};

export const isMobile = () => mode === 'mobile';

export function initResponsive({ showLeft, exportDialog }) {
  showLeftFn = showLeft; exportFn = exportDialog;
  const app = document.getElementById('app');
  bg = h('div#sheet-bg', { onclick: () => closeSheet() });
  const item = (k, ic, label, fn) => (navBtns[k] = h('button', { onclick: fn, 'aria-label': label }, h('span.ic', ic), h('span.lb', label)));
  nav = h('nav#mnav',
    item('media', '📁', 'Media', () => toggleSheet('left', 'media')),
    item('ai', '✨', 'AI tools', () => toggleSheet('left', 'ai')),
    item('library', '🎨', 'Effects', () => toggleSheet('left', 'library')),
    item('inspect', '🎛', 'Inspector', () => toggleSheet('right')),
    item('export', '⬇', 'Export', () => { closeSheet(); exportFn(); }));
  app.append(nav); document.body.append(bg);
  for (const [id, title] of [['left', ''], ['right', 'Inspector']]) {
    const el = document.getElementById(id);
    el.prepend(h('div.sheet-hd', h('span.grab'), h('b', title), h('button.ibtn.sheet-x', { onclick: () => closeSheet(), 'aria-label': 'Close panel' }, '✕')));
  }
  // drawer toggle for compact (tablet) layout
  const tb = document.getElementById('topbar');
  tb.append(h('button.btn.small.only-compact', { onclick: () => toggleSheet('right'), title: 'Show / hide the Inspector' }, '🎛 Inspector'));

  document.addEventListener('fc:tab', () => { if (mode === 'mobile') openSheet('left'); });
  document.addEventListener('fc:inspector', () => { if (mode !== 'desktop') openSheet('right'); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheet) closeSheet(); });
  // swipe a sheet down by its header to close it
  for (const id of ['left', 'right']) {
    const hd = document.querySelector(`#${id} .sheet-hd`); let y0 = null;
    hd.addEventListener('pointerdown', (e) => { if (e.target.closest('button')) return; y0 = e.clientY; hd.setPointerCapture(e.pointerId); });
    hd.addEventListener('pointerup', (e) => { if (y0 != null && e.clientY - y0 > 60) closeSheet(); y0 = null; });
  }
  const mq = [matchMedia(MOBILE), matchMedia(COMPACT)];
  const apply = () => setMode(mq[0].matches ? 'mobile' : mq[1].matches ? 'compact' : 'desktop');
  for (const m of mq) m.addEventListener?.('change', apply);
  apply();
  // keep the tap target for the playhead roomy on touch screens
  document.documentElement.classList.toggle('touch', matchMedia('(pointer: coarse)').matches);
}

function setMode(m) {
  if (m === mode) return;
  mode = m; closeSheet();
  const b = document.body;
  b.classList.toggle('mobile', m === 'mobile'); b.classList.toggle('compact', m === 'compact');
  const root = document.documentElement.style;
  if (m === 'mobile') root.setProperty('--tl-h', Math.round(Math.max(200, innerHeight * 0.36)) + 'px');
  else root.removeProperty('--tl-h');
  if (m === 'mobile' && store.ui.pxPerSec > 60) store.ui.pxPerSec = 40;
  requestAnimationFrame(() => dispatchEvent(new Event('resize')));
}

function openSheet(which, tab) {
  if (mode === 'desktop') { if (tab) showLeftFn(tab); return; }
  if (tab) showLeftFn(tab);
  sheet = which;
  document.body.classList.toggle('sheet-left', which === 'left');
  document.body.classList.toggle('sheet-right', which === 'right');
  for (const [k, btn] of Object.entries(navBtns)) btn.classList.toggle('on', which === 'right' ? k === 'inspect' : k === (tab || currentTab()));
  dispatchEvent(new Event('resize'));
}
function currentTab() { const on = document.querySelector('#left .left-tabs button.on'); return on ? ({ Media: 'media', Library: 'library' }[on.textContent] || 'ai') : ''; }
export function closeSheet() {
  sheet = null; document.body.classList.remove('sheet-left', 'sheet-right');
  for (const btn of Object.values(navBtns)) btn.classList.remove('on');
}
function toggleSheet(which, tab) {
  if (mode === 'compact' && which === 'left') { if (tab) showLeftFn(tab); return; }
  const same = sheet === which && (!tab || currentTab() === tab);
  if (same) closeSheet(); else openSheet(which, tab);
}
