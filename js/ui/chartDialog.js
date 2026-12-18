// 📊 Chart editor (v2.5): type, title, numbers (typed, or pasted from a spreadsheet), colours, value labels and
// grow-in time, with a live preview that plays the animation. Adds a chart layer at the playhead, or updates one.
import { h } from '../core/util.js';
import { store } from '../core/store.js';
import { newClip } from '../core/model.js';
import { overlayTrack } from '../core/ops.js';
import { modal, toast, selectEl, checkbox, textInput } from './common.js';
import { CHART_TYPES, PALETTES, defaultChart, parseTable, tableText, drawChart } from '../engine/charts.js';

/** Open the editor for chart clip `clipId`, or for a new chart when there is none. */
export function openChartDialog(clipId = null) {
  const c0 = clipId ? store.project.clips[clipId] : null;
  const C = structuredClone(c0?.shape?.chart || defaultChart());
  let close = () => {}, raf = 0, t0 = performance.now();
  const prev = h('canvas.chart-prev', { width: 640, height: 360 });
  const paint = () => { const x = prev.getContext('2d'), t = ((performance.now() - t0) / 1000) % ((C.grow || 0) + 1.6); x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, 640, 360); x.fillStyle = '#2a2a38'; x.fillRect(0, 0, 640, 360); drawChart(x, C, 640, 360, t, 1); raf = requestAnimationFrame(paint); };
  const replay = () => { t0 = performance.now(); };
  const data = h('textarea', { rows: 6, spellcheck: false, placeholder: 'One row per line: label, number\nJan, 12\nFeb, 19\n(or paste two columns from a spreadsheet)' });
  data.value = tableText(C);
  data.addEventListener('keydown', (e) => e.stopPropagation());
  data.addEventListener('input', () => { const r = parseTable(data.value); if (r.values.length) { C.labels = r.labels; C.values = r.values; note.textContent = `${r.values.length} row${r.values.length === 1 ? '' : 's'}`; } else note.textContent = 'Type a label and a number on each line'; });
  const note = h('span.small.faint', `${C.values.length} rows`);
  const typeChips = h('div.ctb-chips', Object.entries(CHART_TYPES).map(([k, n]) => h('button.ctb-chip' + (C.type === k ? '.on' : ''), { 'data-k': k, onclick: (e) => { C.type = k; typeChips.querySelectorAll('.ctb-chip').forEach((b) => b.classList.toggle('on', b.dataset.k === k)); replay(); } }, n)));
  const title = textInput(C.title, (v) => { C.title = v; }, { placeholder: 'Title (optional)' });
  title.addEventListener('input', () => { C.title = title.value; });
  const field = (label, el) => h('label.chart-f', h('span', label), el);
  const body = h('div.chart-dlg',
    h('div.chart-left', prev, h('div.row', { style: { gap: '6px', marginTop: '6px' } }, h('button.btn.small', { onclick: replay }, '↻ Replay'), h('span.small.faint', 'Preview of the animation'))),
    h('div.chart-right',
      field('Type', typeChips), field('Title', title),
      field('Numbers', h('div', data, note)),
      field('Colours', selectEl(Object.fromEntries(Object.keys(PALETTES).map((k) => [k, k[0].toUpperCase() + k.slice(1)])), C.palette, (v) => { C.palette = v; })),
      h('div.row', { style: { gap: '8px' } }, field('Before', textInput(C.prefix, (v) => (C.prefix = v), { placeholder: '$', live: true })), field('After', textInput(C.suffix, (v) => (C.suffix = v), { placeholder: '%', live: true }))),
      field('Grow in', selectEl({ 0: 'No animation', 1: '1 s', 1.6: '1.6 s', 2.5: '2.5 s', 4: '4 s' }, String(C.grow), (v) => { C.grow = Number(v); replay(); })),
      h('div.row.wrap', { style: { gap: '10px' } }, checkbox('Show the numbers', C.showValues, (v) => (C.showValues = v)), checkbox('Dark card behind it', C.card, (v) => (C.card = v)))));
  const save = () => {
    if (!C.values.length) { toast('Add at least one row: a label and a number'); return false; }
    if (c0 && store.project.clips[clipId]) { store.commit('Edit chart', (p) => { const cl = p.clips[clipId]; cl.shape.chart = structuredClone(C); cl.name = C.title || 'Chart'; }); toast('Chart updated', 'ok'); return; }
    let id = null;
    store.commit('Add chart', (p) => {
      const W = p.settings.width, H = p.settings.height, w = Math.round(Math.min(W * 0.72, H * 1.15)), hh = Math.round(w * 0.58), at = store.ui.time;
      const tr = overlayTrack(p, at, 5, 'video');
      const cl = newClip('shape', { trackId: tr.id, start: at, duration: 5, name: C.title || 'Chart', shape: { kind: 'chart', w, h: hh, chart: structuredClone(C), fill: 'none', stroke: '#000000', strokeWidth: 0 } });
      p.clips[cl.id] = cl; id = cl.id;
    });
    store.select([id]); toast('📊 Chart added at the playhead. Select it and use Edit chart to change the numbers', 'ok', 4000);
  };
  modal(c0 ? '📊 Edit chart' : '📊 Add a chart', body, [{ label: 'Cancel' }, { label: c0 ? 'Update chart' : 'Add chart', primary: true, onClick: save }],
    { width: 'min(980px, 96vw)', onOpen: (bg, cl) => { close = cl; paint(); new MutationObserver((_, o) => { if (!bg.isConnected) { cancelAnimationFrame(raf); o.disconnect(); } }).observe(document.body, { childList: true }); } });
  return () => close();
}
