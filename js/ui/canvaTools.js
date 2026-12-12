// Dialogs for the v2.3 Canva-style tools: ✨ Magic Write and 🌐 Translate the whole design.
import { h } from '../core/util.js';
import { store } from '../core/store.js';
import { modal, toast, selectEl, checkbox } from './common.js';
import * as ops from '../core/ops.js';

/** ✨ Magic Write: prompt → options; click one to put it in the selected text (or a new title). */
export function openMagicWrite(prefill = '') {
  let close = () => {}, seed = 1, busy = false;
  const sel = store.primaryClip, textClip = sel && sel.type === 'text' ? sel : null;
  const st = { kind: 'title', tone: 'friendly', lang: 'en' };
  const prompt = h('textarea', { rows: 2, placeholder: 'What is it about? e.g. "our beach trip to Palawan", "new coffee shop opening", "how to bake bread"' });
  prompt.value = prefill || (textClip ? textClip.text.content.replace(/\n/g, ' ') : '');
  const list = h('div.mw-list'), note = h('div.small.faint');
  const use = (txt) => {
    if (textClip && store.project.clips[textClip.id]) store.commit('Magic Write', (p) => { p.clips[textClip.id].text.content = txt; p.clips[textClip.id].name = txt.split('\n')[0].slice(0, 40); });
    else { const id = ops.addTextClip('title'); store.commit('Magic Write', (p) => { const c = p.clips[id]; if (c) { c.text.content = txt; c.name = txt.slice(0, 40); if (st.kind === 'description' || st.kind === 'caption') { c.text.size = Math.min(c.text.size, 56); c.text.boxW = Math.round(p.settings.width * 0.7); } } }); }
    close(); toast('✨ Text added. Click it in the picture to move or restyle it', 'ok');
  };
  const go = async () => {
    if (busy) return; const q = prompt.value.trim(); if (!q) { prompt.focus(); return; }
    busy = true; gen.disabled = true; gen.textContent = 'Writing…'; list.replaceChildren(h('div.small.muted', 'Writing…'));
    try {
      const { magicWrite } = await import('../ai/magicWrite.js');
      const r = await magicWrite(q, { ...st, seed, n: 5 });
      list.replaceChildren(...r.options.map((o) => h('button.mw-opt', { title: 'Use this', onclick: () => use(o) }, o)));
      note.textContent = r.provider === 'built-in' ? 'Written by the built-in writer (works offline). With the local AI loaded or Claude set up in 🎬 Director, Magic Write uses that.' : `Written by ${r.provider === 'claude' ? 'Claude' : 'the local AI on your GPU'}.`;
    } catch (e) { list.replaceChildren(h('div.small', String(e.message || e))); }
    busy = false; gen.disabled = false; gen.textContent = '✨ Write again'; seed++;
  };
  const gen = h('button.btn.primary', { onclick: go }, '✨ Write');
  prompt.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); go(); } });
  import('../ai/magicWrite.js').then(({ KINDS, TONES, LANGS }) => {
    opts.replaceChildren(
      selectEl(KINDS, st.kind, (v) => (st.kind = v)), selectEl(TONES, st.tone, (v) => (st.tone = v)), selectEl(LANGS, st.lang, (v) => (st.lang = v)), gen);
  });
  const opts = h('div.row.wrap', { style: { gap: '6px', margin: '6px 0' } });
  modal('✨ Magic Write', h('div.mw', h('div.small.muted', textClip ? 'Rewrites the selected text. Click an option to use it.' : 'Writes a new title. Click an option to add it at the playhead.'), prompt, opts, list, note),
    [{ label: 'Close' }], { width: 'min(560px, 94vw)', onOpen: (_, c) => { close = c; setTimeout(() => prompt.focus(), 30); if (prompt.value) go(); } });
}

/** 🌐 Translate the whole design: every title, text layer and caption of this timeline. */
export async function openTranslateDesign() {
  const { LANGS } = await import('../ai/translate.js');
  const { designTexts } = await import('../ai/translateDesign.js');
  const n = designTexts().length;
  if (!n) { toast('There is no text on this timeline to translate yet'); return; }
  const st = { from: 'en', to: 'tl', copy: true };
  const langs = Object.fromEntries(Object.entries(LANGS));
  modal('🌐 Translate the design', h('div',
    h('div.small.muted', `Translates all ${n} text${n === 1 ? '' : 's'} on this timeline (titles, text layers and captions) on this device. The first time, the translator for that language downloads once.`),
    h('div.row.wrap', { style: { gap: '8px', margin: '10px 0' } }, h('span', 'From'), selectEl(langs, st.from, (v) => (st.from = v)), h('span', 'to'), selectEl(langs, st.to, (v) => (st.to = v))),
    checkbox('Make a translated copy as a new timeline (keeps the original)', st.copy, (v) => (st.copy = v))),
  [{ label: 'Cancel' }, { label: '🌐 Translate', primary: true, onClick: () => {
    if (st.from === st.to) { toast('Pick two different languages'); return false; }
    import('./aiDialogs.js').then((m) => m.runTask('🌐 Translate design', async ({ log, progress }) => (await import('../ai/translateDesign.js')).translateDesign(st.to, { from: st.from, copy: st.copy, log, onProgress: progress })));
  } }], { width: 'min(480px, 94vw)' });
}
