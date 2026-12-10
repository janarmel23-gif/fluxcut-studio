// Movable panels: drag a panel's tab to the other dock (or right-click it: move / float), layout presets in
// Window → Layout, sizes remembered, and the source monitor beside the program monitor (dual monitor).
// The layout itself is core/layout.js. Simple mode and phone / narrow screens always use the default layout.
import { h } from '../core/util.js';
import { contextMenu, toast } from './common.js';
import { isSimple } from './prefs.js';
import { floatPanel } from './proPanels.js';
import { PANELS, PANEL_LABELS, PRESETS, loadLayout, saveLayout, defaultLayout, movePanel, presetLayout, dockOf, normalizeLayout } from '../core/layout.js';

let L = loadLayout(), D = null, applied = '';
const fixed = () => isSimple() || document.body.classList.contains('mobile') || document.body.classList.contains('compact');
const why = () => (isSimple() ? 'Switch to Pro (top bar) to change the layout' : 'Panels can be moved on a wider window');
const eff = () => (fixed() ? { ...defaultLayout(), dual: false } : L);

/** @param {{leftTabs: HTMLElement, left: HTMLElement, buttons: Record<string, HTMLElement>, bodies: Record<string, HTMLElement>, rightPane: HTMLElement, onWorkspace: (ws: string) => void}} parts */
export function initDocking(parts) {
  D = parts;
  D.rtabs = parts.rightPane.querySelector('.tabs');
  D.inspBtn = h('button', { onclick: () => showPanel('inspector') }, 'Inspector · Effect Controls');
  D.rtabs.replaceChildren(D.inspBtn);
  for (const id of PANELS) {
    const b = D.buttons[id]; b.draggable = true; b.title = 'Drag to the other side, or right-click to move or float';
    b.addEventListener('dragstart', (e) => { e.dataTransfer.setData('fc/panel', id); e.dataTransfer.effectAllowed = 'move'; });
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); tabMenu(id, e.clientX, e.clientY); });
  }
  for (const [bar, dock] of [[D.leftTabs, 'left'], [D.rtabs, 'right']]) {
    bar.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('fc/panel')) { e.preventDefault(); bar.classList.add('drop-on'); } });
    bar.addEventListener('dragleave', () => bar.classList.remove('drop-on'));
    bar.addEventListener('drop', (e) => {
      bar.classList.remove('drop-on'); const id = e.dataTransfer.getData('fc/panel'); if (!PANELS.includes(id)) return; e.preventDefault();
      const btns = [...bar.querySelectorAll('button')].filter((b) => b !== D.inspBtn), i = btns.findIndex((b) => e.clientX < b.getBoundingClientRect().left + b.offsetWidth / 2);
      move(id, dock, i);
    });
  }
  D.left.append(D.empty = h('div.dock-empty.hidden', 'Drag a panel tab here'));
  const center = document.getElementById('center'); D.src = h('div#srcdock'); center.prepend(D.src);
  document.addEventListener('fc:prefs', () => apply());
  addEventListener('resize', () => apply());
  apply(true);
}

function apply(force = false) {
  if (!D) return;
  const E = eff(), sig = JSON.stringify([E.left, E.right, E.float, E.active, E.dual, E.sizes]);
  if (!force && sig === applied) return; applied = sig;
  const root = document.documentElement;
  if (!fixed() || force) { root.style.setProperty('--left-w', E.sizes.left + 'px'); root.style.setProperty('--right-w', E.sizes.right + 'px'); root.style.setProperty('--tl-h', E.sizes.tl + 'px'); }
  for (const id of PANELS) {
    const b = D.buttons[id], body = D.bodies[id], dock = dockOf(E, id);
    if (dock === 'float') {
      b.remove();
      if (!body.closest('.float-panel')) {
        const wrap = h('div', { style: { height: '62vh', display: 'flex', flexDirection: 'column', minHeight: 0 } });
        floatPanel('dock:' + id, PANEL_LABELS[id], wrap, { width: '380px', onClose: () => { if (!fixed() && dockOf(L, id) === 'float') move(id, 'left'); } });
        wrap.append(body);
      }
      body.classList.remove('hidden');
      continue;
    }
    if (body.closest('.float-panel')) { const fp = body.closest('.float-panel'); (dock === 'left' ? D.left : D.rightPane).append(body); fp.querySelector('.fp-head button')?.click(); }
    const bar = dock === 'left' ? D.leftTabs : D.rtabs, host = dock === 'left' ? D.left : D.rightPane;
    bar.append(b); if (body.parentElement !== host) host.append(body);
  }
  for (const id of E.left) D.leftTabs.append(D.buttons[id]); // keep the saved order
  for (const id of E.right) D.rtabs.append(D.buttons[id]);
  D.empty.classList.toggle('hidden', E.left.length > 0);
  setActive('left', E.active.left); setActive('right', E.active.right);
  document.body.classList.toggle('dual', !!E.dual);
  dispatchEvent(new Event('fc:layout'));
}
function setActive(dock, id) {
  const E = eff(), ids = dock === 'left' ? E.left : E.right;
  if (dock === 'left') for (const k of ids) { D.buttons[k].classList.toggle('on', k === id); D.bodies[k].classList.toggle('hidden', k !== id); }
  else {
    const panel = ids.includes(id) ? id : null;
    D.inspBtn.classList.toggle('on', !panel);
    for (const k of ids) { D.buttons[k].classList.toggle('on', k === panel); D.bodies[k].classList.toggle('hidden', k !== panel); D.bodies[k].classList.toggle('docked-on', k === panel); }
    D.rightPane.classList.toggle('rdock-panel', !!panel);
  }
}

/** Open a panel wherever it is (replaces showLeft). */
export function showPanel(id) {
  if (!D) return;
  const E = eff();
  if (id === 'inspector') { if (!fixed()) { L.active.right = 'inspector'; saveLayout(L); } setActive('right', 'inspector'); return; }
  const dock = dockOf(E, id);
  if (dock === 'float') { D.bodies[id].closest('.float-panel')?.focus(); return; }
  if (!fixed()) { L.active[dock] = id; saveLayout(L); }
  setActive(dock, id);
}
function move(id, dock, index = -1) {
  if (fixed()) { toast(why(), '', 2500); return; }
  L = movePanel(L, id, dock, index); saveLayout(L); apply();
}
function tabMenu(id, x, y) {
  const dock = dockOf(eff(), id);
  contextMenu(x, y, [
    ...(dock !== 'left' ? [{ label: '⇤ Move to the left side', action: () => move(id, 'left') }] : []),
    ...(dock !== 'right' ? [{ label: '⇥ Move to the right side (next to the Inspector)', action: () => move(id, 'right') }] : []),
    ...(dock !== 'float' ? [{ label: '⧉ Float in its own window', action: () => move(id, 'float') }] : []),
    '-', ...layoutItems(),
  ]);
}
/** Window → Layout items. */
export function layoutItems() {
  return [
    ...Object.entries(PRESETS).map(([k, p]) => ({ label: `Layout: ${p.name}`, action: () => applyPreset(k) })),
    { label: 'Reset layout', action: () => applyPreset('editing') },
  ];
}
export function applyPreset(key) {
  if (fixed()) { toast(why(), '', 2500); return; }
  L = presetLayout(key); saveLayout(L); applied = ''; apply(true);
  const ws = PRESETS[key]?.ws; if (ws) D.onWorkspace(ws);
  if (L.dual) D.onDual?.(true);
  toast(`Layout: ${PRESETS[key]?.name || key}`, 'ok', 1500);
}
/** Save the dock sizes after a resize drag. */
export function rememberSizes() {
  if (fixed()) return;
  const cs = getComputedStyle(document.documentElement), px = (v) => parseFloat(cs.getPropertyValue(v));
  L = normalizeLayout({ ...L, sizes: { left: px('--left-w'), right: px('--right-w'), tl: px('--tl-h') } }); saveLayout(L); applied = JSON.stringify([]);
}
export const dualOn = () => !!eff().dual;
/** Source monitor beside the program monitor. */
export function setDual(on) {
  if (on && fixed()) { toast(why(), '', 2500); return false; }
  L = normalizeLayout({ ...L, dual: !!on }); saveLayout(L); apply(); dispatchEvent(new Event('resize'));
  return true;
}
export const layoutNow = () => structuredClone(eff());
