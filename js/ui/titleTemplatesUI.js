// Dialogs and Library list for your own title templates (core/titleTemplates.js).
import { h } from '../core/util.js';
import { store } from '../core/store.js';
import { modal, toast, checkbox } from './common.js';
import { savedTitleTemplates, makeTitleTemplate, saveTitleTemplate, deleteTitleTemplate, insertTitleTemplate, candidateFields, templatable } from '../core/titleTemplates.js';

export const canSaveTitleTemplate = () => store.selectedClips.some(templatable);

export function saveTitleTemplateDlg() {
  const sel = store.selectedClips.filter(templatable);
  if (!sel.length) { toast('Select titles, shapes or stickers first (Shift+click for several)', 'warn'); return; }
  let tpl; try { tpl = makeTitleTemplate('', sel); } catch (e) { toast(e.message, 'err'); return; }
  const all = candidateFields(tpl.layers.map((l) => l.clip)); const on = new Set(all.filter((f) => f.key === 'text').map((f) => `${f.layer}:${f.key}`));
  const name = h('input', { value: sel.find((c) => c.type === 'text')?.text?.content?.slice(0, 30) || 'My title', style: { width: '100%' } });
  const list = h('div.tt-fields', all.length ? all.map((f) => checkbox(f.label, on.has(`${f.layer}:${f.key}`), (v) => { const k = `${f.layer}:${f.key}`; if (v) on.add(k); else on.delete(k); })) : h('p.small.dim', 'No words or colours to change: it will be inserted as it is.'));
  const skipped = store.selectedClips.length - sel.length;
  modal('Save as title template', h('div', h('p.small.dim', `${sel.length} layer${sel.length > 1 ? 's' : ''}, ${tpl.duration.toFixed(1)} s. Saved in this browser, for every project.${skipped ? ` (${skipped} video / photo clip${skipped > 1 ? 's' : ''} left out.)` : ''}`),
    h('label.small', 'Name'), name, h('div.small', { style: { margin: '10px 0 4px', fontWeight: 600 } }, 'Ask me for these each time'), list), [
    { label: 'Cancel' },
    { label: 'Save', primary: true, onClick: () => {
      const t = makeTitleTemplate(name.value.trim() || 'My title', sel, all.filter((f) => on.has(`${f.layer}:${f.key}`)));
      if (!saveTitleTemplate(t)) { toast('Couldn’t save (browser storage is full)', 'err'); return false; }
      store.emit('titleTemplates'); toast(`“${t.name}” saved: Library → My title templates`, 'ok', 3000);
    } }]);
}

export function insertTitleTemplateDlg(tpl) {
  const vals = {}; const rows = [];
  for (const f of tpl.fields) {
    const c = tpl.layers[f.layer]?.clip; if (!c) continue;
    const cur = f.key === 'text' ? c.text?.content : f.key === 'color' ? c.text?.color : c.shape?.fill;
    const k = `${f.layer}:${f.key}`; vals[k] = cur;
    const inp = f.key === 'text' ? h('textarea', { rows: 2, style: { width: '100%' } }) : h('input', { type: 'color' });
    inp.value = cur || (f.key === 'text' ? '' : '#ffffff'); inp.addEventListener('input', () => { vals[k] = inp.value; }); inp.addEventListener('keydown', (e) => e.stopPropagation());
    rows.push(h('label.small', { style: { display: 'block', marginTop: '6px' } }, f.label.replace(/^Text: .*/, 'Text'), inp));
  }
  const dur = h('input', { type: 'number', min: 0.5, max: 600, step: 0.5, value: Math.round(tpl.duration * 10) / 10, style: { width: '80px' } });
  const go = () => { const id = insertTitleTemplate(tpl, vals, Math.max(0.2, Number(dur.value) || tpl.duration)); toast(`“${tpl.name}” added`, 'ok', 1500); return id; };
  if (!rows.length) { go(); return; }
  modal(`Insert “${tpl.name}”`, h('div', ...rows, h('label.small', { style: { display: 'block', marginTop: '8px' } }, 'Length (seconds) ', dur)), [{ label: 'Cancel' }, { label: 'Insert at playhead', primary: true, onClick: () => { go(); } }]);
}

/** Library list (refreshes when templates change). */
export function titleTemplatesList() {
  const wrap = h('div.tt-list');
  const fill = () => {
    const list = savedTitleTemplates();
    wrap.replaceChildren(...(list.length ? list.map((t) => h('div.tt-item', { title: `${t.layers.length} layer(s), ${t.duration.toFixed(1)} s · click to insert at the playhead` },
      h('span.grow', { onclick: () => insertTitleTemplateDlg(t) }, '⭐ ' + t.name), h('span.faint.small', `${t.duration.toFixed(1)}s`),
      h('button.ibtn', { title: 'Delete template', onclick: (e) => { e.stopPropagation(); deleteTitleTemplate(t.id); fill(); } }, '🗑'))) : [h('p.small.dim', 'Make a title you like, select its layers, then right-click → ⭐ Save as title template. It shows up here in every project.')]),
      h('button.btn.small', { onclick: saveTitleTemplateDlg, style: { marginTop: '6px' } }, '⭐ Save selected layers as a template…'));
  };
  store.on('titleTemplates', fill); fill();
  return wrap;
}
