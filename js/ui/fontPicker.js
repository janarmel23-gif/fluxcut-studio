// Font picker: search 450+ fonts by name or style, see each one with your own words, click to use it.
// Fonts load as their rows scroll into view, so opening the list stays fast.
import { h } from '../core/util.js';
import { FONT_LIST, FONT_GROUPS, ensureFont, loadLocalFonts, localFontsSupported, hasLocalFonts } from '../core/fonts.js';
import { modal, toast } from './common.js';

const RECENT_KEY = 'fluxcut.recentFonts';
const recent = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch { return []; } };
const remember = (name) => { const r = [name, ...recent().filter((n) => n !== name)].slice(0, 12); try { localStorage.setItem(RECENT_KEY, JSON.stringify(r)); } catch {} };

/** Open the picker. onPick(name) is called with the chosen font. */
export function openFontPicker({ current = 'Inter', sample = '', onPick } = {}) {
  let group = 'all', q = '', close = () => {};
  const words = (sample || '').split('\n')[0].trim().slice(0, 40) || 'The quick brown fox 123';
  const search = h('input.font-search', { type: 'search', placeholder: `🔎 Search ${FONT_LIST.length}+ fonts (name, or a style: script, horror, retro…)` });
  const sampleIn = h('input.font-sample', { type: 'text', value: words, placeholder: 'Preview text' });
  for (const i of [search, sampleIn]) i.addEventListener('keydown', (e) => e.stopPropagation());
  const list = h('div.font-list');
  const chips = h('div.font-chips');
  const count = h('span.small.muted');
  const io = new IntersectionObserver((ents) => {
    for (const e of ents) if (e.isIntersecting) {
      const row = e.target; io.unobserve(row);
      ensureFont(row.dataset.font).then((ok) => { row.classList.toggle('failed', !ok); row.querySelector('.font-prev').style.fontFamily = `"${row.dataset.font}", sans-serif`; });
    }
  }, { root: list, rootMargin: '200px' });

  const groupNames = () => ({ all: 'All', recent: '🕘 Recent', ...Object.fromEntries(Object.entries(FONT_GROUPS).filter(([g]) => FONT_LIST.some((f) => f.group === g))), ...(hasLocalFonts() ? { Local: '🖥 My PC fonts' } : {}) });
  const renderChips = () => {
    chips.innerHTML = '';
    for (const [g, label] of Object.entries(groupNames())) chips.append(h('button.btn.small' + (group === g ? '.on' : ''), { onclick: () => { group = g; renderChips(); render(); } }, label));
    if (localFontsSupported() && !hasLocalFonts()) chips.append(h('button.btn.small', { title: 'Show the fonts installed on this computer (the browser asks first)', onclick: async () => { try { const n = await loadLocalFonts(); toast(`${n.length} fonts from this PC added`, 'ok'); group = 'Local'; renderChips(); render(); } catch (e) { toast(e.message, 'err'); } } }, '🖥 Add my PC fonts…'));
  };
  const matches = (f) => {
    if (group === 'recent' && !recent().includes(f.name)) return false;
    if (group !== 'all' && group !== 'recent' && f.group !== group) return false;
    if (!q) return true;
    const s = q.toLowerCase();
    return f.name.toLowerCase().includes(s) || (FONT_GROUPS[f.group] || f.group).toLowerCase().includes(s) || f.group.toLowerCase().includes(s);
  };
  const render = () => {
    io.disconnect(); list.innerHTML = ''; list.scrollTop = 0;
    let fonts = FONT_LIST.filter(matches);
    if (group === 'recent') { const r = recent(); fonts.sort((a, b) => r.indexOf(a.name) - r.indexOf(b.name)); }
    count.textContent = `${fonts.length} font${fonts.length === 1 ? '' : 's'}`;
    const txt = sampleIn.value || words;
    for (const f of fonts) {
      const row = h('div.font-row' + (f.name === current ? '.on' : ''), { tabIndex: 0, role: 'button', title: `Use ${f.name}`, onclick: () => choose(f.name), onkeydown: (e) => { if (e.key === 'Enter') choose(f.name); } },
        h('div.font-nm', f.name, h('span.font-grp', (FONT_GROUPS[f.group] || '🖥 This PC').replace(/^\S+\s/, ''))),
        h('div.font-prev', { style: { fontFamily: f.system ? `"${f.name}", sans-serif` : 'inherit' } }, txt));
      row.dataset.font = f.name; list.append(row);
      if (!f.system) io.observe(row);
    }
    if (!fonts.length) list.append(h('div.small.muted', { style: { padding: '20px' } }, 'No font matches. Try another word.'));
  };
  const choose = async (name) => { remember(name); close(); await ensureFont(name); onPick?.(name); };
  let tm = 0;
  search.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(() => { q = search.value.trim(); render(); }, 120); });
  sampleIn.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(() => list.querySelectorAll('.font-prev').forEach((p) => (p.textContent = sampleIn.value || words)), 80); });
  renderChips(); render();
  const body = h('div.font-picker', h('div.row', { style: { gap: '6px' } }, search, sampleIn), chips, h('div.row', count, h('span', { style: { flex: 1 } }), h('span.small.faint', 'New fonts need internet the first time')), list);
  return modal('🔤 Pick a font', body, [{ label: 'Cancel' }], { width: 'min(760px, 96vw)', onOpen: (bg, c) => { close = c; setTimeout(() => { search.focus(); list.querySelector('.font-row.on')?.scrollIntoView({ block: 'center' }); }, 40); } }).then(() => io.disconnect());
}

/** A button for forms: shows the current font in its own face, opens the picker. */
export function fontButton(current, onPick, sample = '') {
  const pick = (name) => { current = name; b.firstChild.textContent = name; b.firstChild.style.fontFamily = `"${name}", sans-serif`; onPick?.(name); };
  const b = h('button.btn.font-btn', { title: 'Pick from 450+ fonts', onclick: () => openFontPicker({ current, sample, onPick: pick }) }, h('span', { style: { fontFamily: `"${current}", sans-serif` } }, current), h('span.faint', ' ▾'));
  ensureFont(current).then(() => (b.firstChild.style.fontFamily = `"${current}", sans-serif`));
  return b;
}
