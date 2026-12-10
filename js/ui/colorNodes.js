// Color workspace: node-based grade of the selected clip (engine/grade.js).
// Node graph (drag to move, drag from a node's right dot to another node to connect, click a link to remove it,
// double-click a node to bypass it), then the selected node's tools: wheels, primaries, qualifier, window, LUT…
import { h, clamp } from '../core/util.js';
import { store } from '../core/store.js';
import { toast, selectEl, modal, contextMenu } from './common.js';
import { LUT_PRESETS, BLEND_MODES } from '../core/defs.js';
import { CST_SOURCES, CST_TONEMAPS } from '../engine/colorspace.js';
import { isVisual } from '../core/model.js';
import {
  NODE_KINDS, WHEELS, PRIMARIES, newGrade, addSerial, addParallel, removeNode, connect, disconnect, compileGrade, savedGrades, saveGrade, deleteSavedGrade,
} from '../engine/grade.js';

let root, graphEl, toolsEl, headEl, sel = null, clip = null, gradeClipboard = null, lastClipId = null;
const NW = 60, NH = 32;

export function initColorNodes(el) {
  root = el;
  headEl = h('div.cn-head'); graphEl = h('div.cn-graph'); toolsEl = h('div.cn-tools');
  root.append(headEl, graphEl, toolsEl);
  const refresh = () => { if (!root.classList.contains('hidden') && !store.inGesture) render(); };
  store.on('project', refresh); store.on('selection', refresh); store.on('ui', refresh);
  render();
}

const cur = () => (clip && store.project.clips[clip.id]) || null;
const grade = () => cur()?.grade || null;
function setGrade(label, fn) {
  const id = clip.id;
  store.commit(label, (p) => { const c = p.clips[id]; const g = fn(c.grade ? structuredClone(c.grade) : null); c.grade = g; });
}
function setNode(label, nodeId, fn) {
  const id = clip.id;
  store.commit(label, (p) => { const n = p.clips[id]?.grade?.nodes.find((x) => x.id === nodeId); if (n) fn(n); });
}
/** Slider edits: one history step per drag. */
const live = (label, fn) => (v) => { if (!store.inGesture) store.beginGesture(label); fn(v); };
const done = () => store.endGesture();

function render() {
  clip = store.primaryClip;
  headEl.replaceChildren(); graphEl.replaceChildren(); toolsEl.replaceChildren();
  if (!clip || !isVisual(clip) || clip.type === 'adjustment') { headEl.append(h('div.small.dim', { style: { padding: '8px 10px' } }, 'Color nodes: select a video or photo clip to grade it.')); return; }
  if (clip.id !== lastClipId) { sel = null; lastClipId = clip.id; }
  const g = grade();
  headEl.append(h('b.small', 'Color nodes'), h('span.dim.small.cn-name', clip.name), h('span.grow'), gradeMenuBtn());
  if (!g) {
    graphEl.append(h('div.cn-empty', h('p.small.dim', 'Build a grade from nodes: correctors in a row, parallel nodes mixed together, layers with blend modes, LUT and color-space nodes.'),
      h('button.btn.primary', { onclick: () => { setGrade('Start node grade', () => newGrade()); sel = grade()?.out || null; } }, '+ Start a node grade')));
    return;
  }
  if (!sel || !g.nodes.some((n) => n.id === sel)) sel = g.out || g.nodes[0]?.id || null;
  graphEl.append(toolbar(g), graph(g));
  const n = g.nodes.find((x) => x.id === sel);
  if (n) toolsEl.append(nodeTools(n));
  if (!compileGrade(g)) toolsEl.prepend(h('div.cn-warn.small', 'This grade isn’t connected from the clip (in) to the output (out), so it does nothing yet.'));
}

function toolbar(g) {
  const add = (label, tip, fn) => h('button.ibtn', { title: tip, onclick: fn }, label);
  const serial = (kind) => () => { let id; setGrade('Add node', (gr) => { const r = addSerial(gr, sel, kind); id = r.id; return r.grade; }); sel = id; render(); };
  return h('div.cn-bar',
    add('+ Serial', 'Add a corrector after the selected node (Alt+S in Resolve)', serial('corrector')),
    add('+ Parallel', 'Add a node next to the selected one, fed by the same picture, mixed equally', () => { let id; setGrade('Add parallel node', (gr) => { const r = addParallel(gr, sel, 'parallel'); id = r.id; return r.grade; }); sel = id; render(); }),
    add('+ Layer', 'Add a node on top of the selected one, stacked with a blend mode', () => { let id; setGrade('Add layer node', (gr) => { const r = addParallel(gr, sel, 'layer'); id = r.id; return r.grade; }); sel = id; render(); }),
    add('LUT', 'Add a LUT node', serial('lut')), add('CST', 'Add a color space transform node (log / HDR → Rec.709)', serial('cst')), add('Grain', 'Add a film grain / halation node', serial('grain')),
    h('span.grow'),
    add(g.nodes.find((n) => n.id === sel)?.enabled === false ? '◉ On' : '◌ Bypass', 'Turn the selected node off / on (double-click a node)', () => sel && setNode('Bypass node', sel, (n) => { n.enabled = n.enabled === false; })),
    add('🗑', 'Delete the selected node', () => { if (!sel) return; setGrade('Delete node', (gr) => removeNode(gr, sel)); sel = null; render(); }));
}

// ── graph (SVG) ──────────────────────────────────────────────────────
const SVGNS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}, ...kids) => { const e = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v)); e.append(...kids); return e; };
function layout(g) {
  const pos = new Map(); let maxX = 60, minY = 0, maxY = 60;
  for (const n of g.nodes) { const [x, y] = n.pos || [90, 40]; pos.set(n.id, [x, y]); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  const midY = (minY + maxY) / 2;
  pos.set('in', [0, midY]); pos.set('out', [maxX + 90, midY]);
  return { pos, box: [-12, minY - 14, maxX + 90 + NW + 24, maxY - minY + NH + 28] };
}
function graph(g) {
  const { pos, box } = layout(g);
  const svg = s('svg', { class: 'cn-svg', viewBox: box.join(' '), preserveAspectRatio: 'xMidYMid meet' });
  const toSvg = (e) => { const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY; return pt.matrixTransform(svg.getScreenCTM().inverse()); };
  const port = (id, side) => { const [x, y] = pos.get(id); return [side === 'out' ? x + NW : x, y + NH / 2]; };
  const curve = ([x1, y1], [x2, y2]) => `M${x1},${y1} C${x1 + 30},${y1} ${x2 - 30},${y2} ${x2},${y2}`;
  // links (+ the link from the output node to "out")
  const links = [...g.edges.map((e) => [e[0], e[1]]), ...(g.out ? [[g.out, 'out']] : [])];
  for (const [a, b] of links) {
    if (!pos.has(a) || !pos.has(b)) continue;
    const p = s('path', { d: curve(port(a, 'out'), port(b, 'in')), class: 'cn-link' });
    p.append(s('title', {}, 'Click to remove this link'));
    p.addEventListener('click', () => setGrade('Remove link', (gr) => disconnect(gr, a, b)));
    svg.append(p);
  }
  const temp = s('path', { class: 'cn-link temp', d: '' }); svg.append(temp);
  const startLink = (from, e) => {
    e.stopPropagation(); svg.setPointerCapture(e.pointerId); const a = port(from, 'out');
    const mv = (ev) => { const q = toSvg(ev); temp.setAttribute('d', curve(a, [q.x, q.y])); };
    const up = (ev) => {
      svg.removeEventListener('pointermove', mv); svg.removeEventListener('pointerup', up); temp.setAttribute('d', '');
      const q = toSvg(ev), hit = [...pos].find(([id, [x, y]]) => id !== 'in' && q.x >= x - 10 && q.x <= x + NW + 4 && q.y >= y - 6 && q.y <= y + NH + 6);
      if (!hit) return;
      const next = connect(g, from, hit[0]); if (!next) { toast('That link would make a loop', 'warn'); return; }
      setGrade('Connect nodes', () => next);
    };
    svg.addEventListener('pointermove', mv); svg.addEventListener('pointerup', up);
  };
  const box2 = (id, label, sub, cls, onDown) => {
    const [x, y] = pos.get(id);
    const gEl = s('g', { class: 'cn-node ' + cls, transform: `translate(${x},${y})` },
      s('rect', { width: NW, height: NH, rx: 6 }), s('text', { x: NW / 2, y: 14, 'text-anchor': 'middle', class: 'cn-l' }, label), s('text', { x: NW / 2, y: 26, 'text-anchor': 'middle', class: 'cn-s' }, sub));
    if (id !== 'in') gEl.append(s('circle', { cx: 0, cy: NH / 2, r: 4, class: 'cn-port' }));
    if (id !== 'out') { const o = s('circle', { cx: NW, cy: NH / 2, r: 5, class: 'cn-port out' }); o.append(s('title', {}, 'Drag to another node to connect')); o.addEventListener('pointerdown', (e) => startLink(id, e)); gEl.append(o); }
    if (onDown) gEl.addEventListener('pointerdown', onDown);
    svg.append(gEl); return gEl;
  };
  box2('in', 'Clip', 'in', 'io');
  box2('out', 'Output', 'out', 'io');
  for (const n of g.nodes) {
    const k = NODE_KINDS[n.kind] || NODE_KINDS.corrector;
    const el = box2(n.id, n.label || '', k.short + (n.qualifier?.on ? ' ◐' : '') + (n.mask?.shape && n.mask.shape !== 'none' ? ' ◯' : ''), `${n.kind}${n.id === sel ? ' sel' : ''}${n.enabled === false ? ' off' : ''}`, (e) => {
      if (e.target.classList.contains('out')) return;
      sel = n.id; svg.setPointerCapture(e.pointerId);
      const q0 = toSvg(e), p0 = [...(n.pos || [90, 40])]; let moved = false;
      const mv = (ev) => { const q = toSvg(ev), dx = q.x - q0.x, dy = q.y - q0.y; if (!moved && Math.hypot(dx, dy) < 3) return; if (!moved) { moved = true; store.beginGesture('Move node'); }
        setNode('Move node', n.id, (x) => { x.pos = [Math.round(p0[0] + dx), Math.round(p0[1] + dy)]; }); el.setAttribute('transform', `translate(${p0[0] + dx},${p0[1] + dy})`); };
      const up = () => { svg.removeEventListener('pointermove', mv); svg.removeEventListener('pointerup', up); if (moved) done(); render(); };
      svg.addEventListener('pointermove', mv); svg.addEventListener('pointerup', up);
    });
    el.addEventListener('dblclick', () => setNode('Bypass node', n.id, (x) => { x.enabled = x.enabled === false; }));
    el.append(s('title', {}, `${k.label}${n.enabled === false ? ' (bypassed)' : ''} — drag to move, double-click to bypass`));
  }
  return svg;
}

// ── tools of the selected node ───────────────────────────────────────
function slider(label, value, d, onLive, title) {
  const out = h('span.cn-v', fmt(value, d.step));
  const r = h('input', { type: 'range', min: d.min, max: d.max, step: d.step, value, title: title || label });
  r.addEventListener('input', () => { out.textContent = fmt(+r.value, d.step); onLive(+r.value); });
  r.addEventListener('change', done);
  r.addEventListener('dblclick', () => { r.value = d.def; onLive(d.def); done(); render(); });
  return h('label.cn-row', h('span.cn-k', label), r, out);
}
const fmt = (v, step) => (step < 1 ? (+v).toFixed(2) : String(Math.round(v)));
const check = (label, on, fn) => h('label.cn-check', h('input', { type: 'checkbox', checked: !!on, onchange: (e) => fn(e.target.checked) }), label);

function nodeTools(n) {
  const k = NODE_KINDS[n.kind] || NODE_KINDS.corrector, wrap = h('div');
  const P = n.params || {};
  const param = (key) => live('Color node', (v) => setNode('Color node', n.id, (x) => { x.params[key] = v; }));
  wrap.append(h('div.cn-title', h('b', `${n.label} · ${k.label}`), n.enabled === false ? h('span.dim.small', ' (bypassed)') : null));
  if (n.kind === 'corrector') {
    wrap.append(wheels(n));
    const lum = h('div.cn-grid');
    for (const [w, label] of WHEELS) lum.append(slider(label + ' luma', P[w + 'Lum'] || 0, { min: -100, max: 100, step: 1, def: 0 }, param(w + 'Lum')));
    wrap.append(lum, h('div.cn-sub', 'Primaries'));
    for (const [key, d] of Object.entries(PRIMARIES)) wrap.append(slider(d.label, P[key] ?? d.def, d, param(key)));
    wrap.append(qualifierTools(n), windowTools(n));
  } else if (n.kind === 'lut') {
    const file = h('input', { type: 'file', accept: '.cube', style: { display: 'none' }, onchange: async (e) => { const f = e.target.files[0]; if (!f) return; const text = await f.text(); if (!/LUT_3D_SIZE/.test(text)) { toast('That isn’t a 3D .cube LUT', 'err'); return; } setNode('Load LUT', n.id, (x) => { x.params.cube = text; x.params.cubeName = f.name; }); } });
    wrap.append(h('label.cn-row', h('span.cn-k', 'Look'), selectEl({ ...LUT_PRESETS, ...(P.cube ? { _cube: P.cubeName || '.cube file' } : {}) }, P.cube ? '_cube' : P.preset || 'tealOrange', (v) => setNode('LUT look', n.id, (x) => { if (v !== '_cube') { x.params.preset = v; delete x.params.cube; delete x.params.cubeName; } }))),
      h('button.btn.small', { onclick: () => file.click() }, 'Load .cube LUT…'), file,
      slider('Intensity', P.intensity ?? 100, { min: 0, max: 100, step: 1, def: 100 }, param('intensity')));
  } else if (n.kind === 'cst') {
    wrap.append(h('label.cn-row', h('span.cn-k', 'From'), selectEl(CST_SOURCES, P.source || 'slog3', (v) => setNode('Color space', n.id, (x) => { x.params.source = v; }))),
      h('label.cn-row', h('span.cn-k', 'Tone map'), selectEl(CST_TONEMAPS, P.tonemap || 'filmic', (v) => setNode('Color space', n.id, (x) => { x.params.tonemap = v; }))),
      slider('Exposure', P.exposure || 0, { min: -4, max: 4, step: 0.05, def: 0 }, param('exposure')),
      slider('Saturation', P.saturation ?? 100, { min: 0, max: 200, step: 1, def: 100 }, param('saturation')));
  } else if (n.kind === 'grain') {
    wrap.append(slider('Grain', P.amount ?? 25, { min: 0, max: 100, step: 1, def: 25 }, param('amount')), slider('Grain size', P.size ?? 1.5, { min: 1, max: 6, step: 0.1, def: 1.5 }, param('size')),
      slider('Halation', P.halation || 0, { min: 0, max: 150, step: 1, def: 0 }, param('halation'), 'Red glow around bright highlights, like film'));
  } else if (n.kind === 'layer') {
    wrap.append(h('p.small.dim', 'The last input is on top of the others.'), h('label.cn-row', h('span.cn-k', 'Blend'), selectEl(Object.fromEntries(Object.keys(BLEND_MODES).map((b) => [b, b[0].toUpperCase() + b.slice(1).replace(/([A-Z])/g, ' $1')])), n.blend || 'normal', (v) => setNode('Layer blend', n.id, (x) => { x.blend = v; }))));
  } else if (n.kind === 'parallel') wrap.append(h('p.small.dim', 'Mixes its inputs equally. Each input node grades the same picture, so their corrections add up without affecting each other.'));
  return wrap;
}

function wheels(n) {
  const wrap = h('div.wheel-wrap.cn-wheels');
  for (const [w, label] of WHEELS) {
    const size = 64, cv = h('canvas', { width: size * 2, height: size * 2, style: { width: size + 'px', height: size + 'px' }, title: `${label}: drag to tint, double-click to reset` }), x = cv.getContext('2d');
    const draw = (hue, amt) => {
      const r = size - 4; x.clearRect(0, 0, size * 2, size * 2);
      for (let a = 0; a < 360; a += 3) { x.beginPath(); x.moveTo(size, size); x.arc(size, size, r, ((a - 1.5) * Math.PI) / 180, ((a + 3) * Math.PI) / 180); x.fillStyle = `hsl(${a},80%,55%)`; x.fill(); }
      const gr = x.createRadialGradient(size, size, 0, size, size, r); gr.addColorStop(0, 'rgba(40,40,50,1)'); gr.addColorStop(1, 'rgba(40,40,50,0)'); x.fillStyle = gr; x.beginPath(); x.arc(size, size, r, 0, 7); x.fill();
      const px = size + Math.cos((hue * Math.PI) / 180) * r * (amt / 100), py = size + Math.sin((hue * Math.PI) / 180) * r * (amt / 100);
      x.strokeStyle = '#fff'; x.lineWidth = 3; x.beginPath(); x.arc(px, py, 7, 0, 7); x.stroke();
    };
    draw(n.params[w + 'Hue'] ?? 0, n.params[w + 'Amt'] || 0);
    const pick = (e) => {
      const rc = cv.getBoundingClientRect(), dx = e.clientX - rc.left - size / 2, dy = e.clientY - rc.top - size / 2;
      const hue = Math.round(((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360), amt = Math.round(clamp((Math.hypot(dx, dy) / (size / 2 - 2)) * 100, 0, 100));
      setNode('Color wheel', n.id, (q) => { q.params[w + 'Hue'] = hue; q.params[w + 'Amt'] = amt; }); draw(hue, amt);
    };
    cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); store.beginGesture('Color wheel'); pick(e); const mv = (ev) => pick(ev); const up = () => { cv.removeEventListener('pointermove', mv); cv.removeEventListener('pointerup', up); done(); }; cv.addEventListener('pointermove', mv); cv.addEventListener('pointerup', up); });
    cv.addEventListener('dblclick', () => setNode('Reset wheel', n.id, (q) => { q.params[w + 'Amt'] = 0; q.params[w + 'Lum'] = 0; }));
    wrap.append(h('div.wheel', cv, label));
  }
  return wrap;
}
function qualifierTools(n) {
  const q = n.qualifier || {}, on = !!q.on;
  const set = (key) => live('Qualifier', (v) => setNode('Qualifier', n.id, (x) => { x.qualifier = { ...(x.qualifier || {}), [key]: v }; }));
  const box = h('div.cn-box', h('div.cn-sub', check('Only a color range (HSL qualifier)', on, (v) => setNode('Qualifier', n.id, (x) => { x.qualifier = { hue: 25, hueWidth: 40, satMin: 15, satMax: 100, lumMin: 5, lumMax: 95, softness: 20, ...(x.qualifier || {}), on: v }; }))));
  if (on) box.append(
    slider('Hue', q.hue ?? 25, { min: 0, max: 360, step: 1, def: 25 }, set('hue')), slider('Hue width', q.hueWidth ?? 40, { min: 1, max: 180, step: 1, def: 40 }, set('hueWidth')),
    slider('Sat min', q.satMin ?? 15, { min: 0, max: 100, step: 1, def: 15 }, set('satMin')), slider('Sat max', q.satMax ?? 100, { min: 0, max: 100, step: 1, def: 100 }, set('satMax')),
    slider('Luma min', q.lumMin ?? 5, { min: 0, max: 100, step: 1, def: 5 }, set('lumMin')), slider('Luma max', q.lumMax ?? 95, { min: 0, max: 100, step: 1, def: 95 }, set('lumMax')),
    slider('Softness', q.softness ?? 20, { min: 0, max: 100, step: 1, def: 20 }, set('softness')),
    check('Invert (everything else)', q.invert, (v) => setNode('Qualifier', n.id, (x) => { x.qualifier.invert = v; })));
  return box;
}
function windowTools(n) {
  const m = n.mask || {}, shape = m.shape || 'none';
  const set = (key) => live('Window', (v) => setNode('Window', n.id, (x) => { x.mask = { ...(x.mask || {}), [key]: v }; }));
  const box = h('div.cn-box', h('label.cn-row', h('span.cn-k', 'Window'), selectEl({ none: 'None (whole picture)', ellipse: 'Circle / ellipse', rect: 'Rectangle' }, shape, (v) => setNode('Window', n.id, (x) => { x.mask = { x: 50, y: 50, w: 50, h: 50, rotation: 0, feather: 20, ...(x.mask || {}), shape: v }; }))));
  if (shape !== 'none') box.append(
    slider('Centre X %', m.x ?? 50, { min: 0, max: 100, step: 0.5, def: 50 }, set('x')), slider('Centre Y %', m.y ?? 50, { min: 0, max: 100, step: 0.5, def: 50 }, set('y')),
    slider('Width %', m.w ?? 50, { min: 1, max: 200, step: 0.5, def: 50 }, set('w')), slider('Height %', m.h ?? 50, { min: 1, max: 200, step: 0.5, def: 50 }, set('h')),
    slider('Rotation', m.rotation || 0, { min: -180, max: 180, step: 1, def: 0 }, set('rotation')), slider('Softness', m.feather ?? 20, { min: 0, max: 100, step: 1, def: 20 }, set('feather')),
    check('Invert (outside the window)', m.invert, (v) => setNode('Window', n.id, (x) => { x.mask.invert = v; })));
  return box;
}

// ── grade menu: copy / paste / save / apply to the same source / remove ──
function gradeMenuBtn() {
  return h('button.ibtn', { title: 'Copy, paste, save and share grades', onclick: (e) => {
    const g = grade(), c = cur();
    const items = [
      ['Copy grade', !!g, () => { gradeClipboard = structuredClone(g); toast('Grade copied', 'ok', 1500); }],
      ['Paste grade', !!gradeClipboard, () => { setGrade('Paste grade', () => structuredClone(gradeClipboard)); sel = null; }],
      ['Save grade…', !!g, () => saveDlg(g)],
      ['Saved grades…', savedGrades().length > 0, () => savedDlg()],
      ['Apply to every clip of this source', !!g && !!c?.assetId, () => {
        let n = 0; store.commit('Apply grade to source', (p) => { for (const x of Object.values(p.clips)) if (x.id !== c.id && x.assetId === c.assetId) { x.grade = structuredClone(g); n++; } });
        toast(n ? `Grade applied to ${n} other clip${n > 1 ? 's' : ''} of “${store.project.assets[c.assetId]?.name || 'this source'}”` : 'No other clip uses this source', n ? 'ok' : '');
      }],
      ['Remove grade', !!g, () => { setGrade('Remove grade', () => null); sel = null; }],
    ];
    const r = e.currentTarget.getBoundingClientRect();
    contextMenu(Math.max(4, r.right - 230), r.bottom + 2, items.map(([label, ok, fn]) => ({ label, action: fn, disabled: !ok })));
  } }, 'Grade ▾');
}
function thumb() {
  const out = document.querySelector('#viewer canvas.out'); if (!out?.width) return '';
  const c = document.createElement('canvas'); c.width = 96; c.height = Math.round((96 * out.height) / out.width); c.getContext('2d').drawImage(out, 0, 0, c.width, c.height);
  try { return c.toDataURL('image/jpeg', 0.7); } catch { return ''; }
}
function saveDlg(g) {
  const name = h('input', { value: `Grade ${savedGrades().length + 1}`, style: { width: '100%' } });
  modal('Save grade', h('div', h('p.small.dim', 'Saved grades are kept in this browser and can be applied to any clip in any project.'), name), [
    { label: 'Cancel' }, { label: 'Save', primary: true, onClick: () => { saveGrade(name.value.trim() || 'Grade', g, thumb()); toast('Grade saved', 'ok'); } }]);
}
function savedDlg() {
  const list = h('div.cn-saved');
  const fill = () => list.replaceChildren(...savedGrades().map((s) => h('div.cn-saved-item',
    s.thumb ? h('img', { src: s.thumb }) : h('div.cn-thumb'), h('span.grow', s.name),
    h('button.btn.small', { onclick: () => { setGrade('Apply saved grade', () => structuredClone(s.grade)); sel = null; toast(`“${s.name}” applied`, 'ok', 1500); } }, 'Apply'),
    h('button.ibtn', { title: 'Delete', onclick: () => { deleteSavedGrade(s.name); fill(); } }, '🗑'))));
  fill();
  modal('Saved grades', list, [{ label: 'Close' }]);
}
