// Projects sidebar: a slim panel on the left edge listing the project that is open now, new projects,
// recently edited ones and older ones. Click one to open it. Two modes, remembered on this device:
//   • Pinned: always visible, the editor sits beside it. On screens narrower than WIDE it is a slim strip of
//     thumbnails (the editor needs the room) that widens while the mouse is over it.
//   • Auto-hide: tucked away; it slides out when the mouse touches the left edge (or the 📁 tab is
//     clicked) and hides again when the mouse leaves.
import { h } from '../core/util.js';
import { store } from '../core/store.js';
import * as storage from '../core/storage.js';
import { openProjectById, newProjectDlg, renameProject, duplicateProject, removeProject, openProjects } from './projects.js';

const MODE_KEY = 'fluxcut.rail.mode'; // 'pinned' | 'auto'
const DAY = 86400e3, WIDE = 1520; // below this width the pinned sidebar is the slim strip
let farTimer = 0, el, listEl, search, query = '', open = false, hideTimer = 0, loading = null;

const ago = (t) => { const s = (Date.now() - t) / 1000; return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : s < 7 * 86400 ? `${Math.floor(s / 86400)} d ago` : new Date(t).toLocaleDateString(); };
const initials = (s) => (String(s).match(/[A-Za-z0-9]+/g) || ['?']).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
const mode = () => (localStorage.getItem(MODE_KEY) === 'auto' ? 'auto' : 'pinned');

const isMini = () => mode() === 'pinned' && innerWidth < WIDE;
function applyMode() {
  const pinned = mode() === 'pinned';
  document.body.classList.toggle('rail-pinned', pinned);
  document.body.classList.toggle('rail-mini', isMini()); el.classList.remove('expanded');
  document.body.classList.toggle('rail-auto', !pinned);
  el.querySelector('.rail-pin').textContent = pinned ? '📌' : '📍';
  el.querySelector('.rail-pin').title = pinned ? 'Pinned: always shown. Click to auto-hide' : 'Auto-hide: shows when the mouse touches the left edge. Click to pin';
  el.classList.toggle('open', pinned || open);
  setTimeout(() => dispatchEvent(new Event('resize')), 220); // the viewer and timeline re-measure their space
  // no slide on start-up: the editor is placed beside the sidebar at once (animations only for later changes)
  if (!document.body.classList.contains('rail-ready')) setTimeout(() => document.body.classList.add('rail-ready'), 400);
}
export function setRailMode(m) { try { localStorage.setItem(MODE_KEY, m); } catch {} open = false; applyMode(); }
export function toggleRail() { if (mode() === 'pinned') setRailMode('auto'); else setRailMode('pinned'); }

let expandTimer = 0;
function expand() { if (!isMini()) return; clearTimeout(expandTimer); expandTimer = setTimeout(() => el.classList.add('expanded'), 120); }
function collapse() { clearTimeout(expandTimer); if (el.contains(document.activeElement) && document.activeElement === search && search.value) return; el.classList.remove('expanded'); }
const keep = () => { clearTimeout(hideTimer); hideTimer = 0; };
function show() { keep(); if (open) return; open = true; el.classList.add('open'); refresh(); }
function hideSoon() {
  if (mode() === 'pinned') return;
  if (hideTimer) return; // already on its way out
  hideTimer = setTimeout(() => { hideTimer = 0; if (el.contains(document.activeElement) && document.activeElement === search && search.value) return; open = false; el.classList.remove('open'); }, 450);
}

async function refresh() {
  if (loading) return loading;
  loading = (async () => {
    const all = (await storage.listProjects().catch(() => [])).filter((p) => !p.kind || p.kind === 'edit');
    const shown = all.filter((p) => !query || p.name.toLowerCase().includes(query));
    const now = Date.now(), cur = store.project?.id;
    const groups = [
      ['Open now', shown.filter((p) => p.id === cur)],
      ['New', shown.filter((p) => p.id !== cur && p.createdAt && now - p.createdAt < DAY)],
      ['Recently edited', shown.filter((p) => p.id !== cur && !(p.createdAt && now - p.createdAt < DAY) && now - p.updatedAt < 7 * DAY)],
      ['Older', shown.filter((p) => p.id !== cur && !(p.createdAt && now - p.createdAt < DAY) && now - p.updatedAt >= 7 * DAY)],
    ];
    const act = (fn) => async (e) => { e.stopPropagation(); if (await fn()) refresh(); };
    const item = (p) => {
      const isCur = p.id === cur;
      const isNew = !isCur && p.createdAt && now - p.createdAt < DAY;
      return h('div.rail-item' + (isCur ? '.current' : ''), { title: isCur ? `“${p.name}” is open now` : `Open “${p.name}”`, onclick: async () => { if (!isCur) { await openProjectById(p.id); refresh(); if (mode() === 'auto') { open = false; el.classList.remove('open'); } else collapse(); } } },
        h('div.th', { style: p.thumb ? { backgroundImage: `url(${p.thumb})` } : {} }, isNew ? h('span.rail-new', 'NEW') : null, h('span.rail-ini', initials(p.name))),
        h('div.meta', h('div.nm', p.name), h('div.when', isCur ? 'Open now' : `Edited ${ago(p.updatedAt)}`)),
        h('div.rail-acts',
          h('button', { title: 'Rename', onclick: act(() => renameProject(p.id, p.name)) }, '✎'),
          h('button', { title: 'Duplicate', onclick: act(() => duplicateProject(p.id).then(() => true)) }, '⧉'),
          h('button.danger', { title: 'Delete permanently', onclick: act(() => removeProject(p.id, p.name)) }, '🗑')));
    };
    const out = [];
    for (const [title, items] of groups) if (items.length) out.push(h('div.rail-group', title), ...items.map(item));
    listEl.replaceChildren(...(out.length ? out : [h('div.rail-empty', query ? 'No project matches.' : 'No saved projects yet.')]));
    el.querySelector('.rail-count').textContent = `${all.length} project${all.length === 1 ? '' : 's'}`;
  })();
  try { await loading; } finally { loading = null; }
}

export function initProjectRail() {
  if (el) return;
  search = h('input.rail-search', { type: 'search', placeholder: '🔎 Find a project…', oninput: () => { query = search.value.trim().toLowerCase(); refresh(); } });
  listEl = h('div.rail-list');
  el = h('aside#projrail', { onmouseenter: () => { keep(); expand(); }, onmouseleave: () => { hideSoon(); collapse(); } },
    h('div.rail-head',
      h('b', '📁', h('span.lbl', ' Projects')), h('span.rail-count.faint'),
      h('button.rail-pin', { onclick: () => toggleRail() }),
    ),
    h('div.rail-tools',
      h('button.btn.small.primary', { onclick: async () => { if (await newProjectDlg()) refresh(); }, title: 'Start a new project' }, '＋', h('span.lbl', ' New')),
      h('button.btn.small.rail-all', { onclick: () => openProjects(), title: 'Open the full Projects window' }, 'All…')),
    search, listEl);
  // the edge tab / hot zone used in auto-hide mode
  const edge = h('div#projrail-edge', { title: 'Projects', onmouseenter: show, onclick: show, onmouseleave: hideSoon }, h('span', '📁'));
  // safety net: in auto-hide, moving well past the sidebar hides it even if a mouseleave was missed
  document.addEventListener('pointermove', (e) => { if (open && mode() === 'auto' && e.clientX > el.offsetWidth + 30 && !farTimer) farTimer = setTimeout(() => { farTimer = 0; if (open) hideSoon(); }, 60); }, { passive: true });
  document.body.append(el, edge);
  applyMode(); refresh();
  let wasMini = isMini(); addEventListener('resize', () => { if (isMini() !== wasMini) { wasMini = isMini(); applyMode(); } });
  store.on('project', (e) => { if (e?.reset) refresh(); });
  document.addEventListener('fc:projects-changed', () => refresh());
  document.addEventListener('fc:saved', () => { if (el.classList.contains('open')) refresh(); });
  setInterval(() => { if (el.classList.contains('open')) refresh(); }, 60e3); // keeps “Edited 3 min ago” current
}
