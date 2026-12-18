// Inspector / Effect Controls: context-sensitive panels for the selected clip(s):
// transform, opacity & blend, speed/time-remap, effect stack, color, audio, text, captions, transitions.
import { h, clamp, uid } from '../core/util.js';
import { store } from '../core/store.js';
import { val } from '../core/keyframes.js';
import { ANIM_GROUPS, COMBO_GROUPS, EFFECT_DEFS, TRANSITIONS, BLEND_MODES, LUT_PRESETS, TEXT_ANIMS, CAPTION_STYLES, FONTS, LETTER_MOTIONS, TILE_MOTIONS, STEMS } from '../core/defs.js';
import { newEffect, clipHasAudio, isVisual, maxDuration } from '../core/model.js';
import * as ops from '../core/ops.js';
import { section, propRow, field, selectEl, numInput, textInput, colorInput, checkbox, toast, rangeInput } from './common.js';
import { parseCube } from '../engine/gl.js';
import { clearTextCache, clipGeometry } from '../engine/renderer.js';
import { MOSAIC_PALETTE_NAMES } from '../engine/mosaic.js';
import { GENERATOR_KINDS } from '../engine/fxPack.js';
import { THEMES } from '../engine/themes.js';
import { animCard } from './fxPreview.js';
import { PRESETS_3D } from '../core/space3d.js';
import { srcTime } from '../core/model.js';
import { VOICE_PRESETS } from '../engine/loudness.js';
import { VOICE_FX } from '../engine/audio.js';
import { afxStack, afxSig } from './audioFxUI.js';
import { proSignature, masksPanel, curvesEditor, qualifierExtras, cornerPinExtras, trackMatteExtras, depthExtras, cutoutExtras, enhanceExtras, enhancePanel, cstExtras, colorPanel, aiVisualPanel, motionBlurPanel, parentPanel } from './inspectorPro.js';
import { fontButton } from './fontPicker.js';

let body, refreshers = [], sig = '', vsig = '';

export function initInspector(el) {
  body = h('div.tab-body');
  el.appendChild(body);
  store.on('selection', () => rebuild());
  // Rebuild only when the set of controls changes. Value changes (typing, sliders) never rebuild while
  // the user is working in the panel; changes from elsewhere (undo, viewer edits) rebuild when idle.
  store.on('project', () => { const s = signature(); if (s !== sig || (valueSig() !== vsig && !body.contains(document.activeElement))) rebuild(); else { vsig = valueSig(); refresh(); } });
  store.on('time', () => refresh());
  // new text clip → cursor straight into its text box with the placeholder selected, so typing replaces it
  store.on('focusText', (id) => setTimeout(() => {
    if (store.primaryClip?.id !== id) return;
    const ta = [...body.querySelectorAll('textarea')].find((t) => t.offsetParent); if (!ta) return;
    ta.scrollIntoView({ block: 'nearest' }); ta.focus(); ta.select();
  }, 60));
  store.on('ui', (p) => { if (!p) return; if ('maskEdit' in p || 'viewerTool' in p) { const sg = signature(); if (sg !== sig) { rebuild(); return; } } if ('graphProp' in p) refresh(); });
  rebuild();
}
function refresh() { for (const r of refreshers) r(); }
function signature() {
  const c = store.primaryClip;
  if (!c) { const p = store.project; return 'none' + JSON.stringify(p.settings) + p.master.gainDb; }
  return [c.id, c.type, c.effects.map((f) => f.id + f.enabled + f.type + (f.data?.preset || '') + (f.data?.shape || '') + (f.data?.cubeName || '') + (f.data?.matteAssetId || '') + (f.data?.mode || '') + (f.data?.style || '') + (f.data?.regions ? JSON.stringify(f.data.regions) : '')).join(), JSON.stringify(c.audio.voice || null), c.audio.vfx || '', c.transitionIn?.type, !!c.transitionIn, c.audio.detached, c.audio.stem, c.uniform, c.fit, c.blend, c.reverse, c.frameBlend, c.props.speed.k?.length, store.ui.selection.size, c.text ? [c.text.fill, c.text.letters, c.text.motion, !!c.text.grad, !!c.text.glow, (c.text.wrap ?? 90) > 0, c.text.boxW > 0].join(':') : '', c.caption ? c.caption.words.length + c.caption.style : '', c.shape ? c.shape.kind : '', c.solid?.color, c.linkId, c.audio.fadeCurve, c.enabled, proSignature(c), afxSig(c, { clipId: c.id })].join('|');
}

/** Values shown in text / shape controls (not refreshed live, so they rebuild when changed elsewhere). */
function valueSig() { const c = store.primaryClip; return c ? JSON.stringify([c.text || null, c.shape || null]) : ''; }
const cid = () => store.primaryClip?.id;
const upd = (label, fn) => store.commit(label, (p) => { const c = p.clips[cid()]; if (c) fn(c, p); });

export function rebuild() {
  refreshers = []; sig = signature(); vsig = valueSig();
  body.innerHTML = '';
  const c = store.primaryClip;
  if (!c) {
    body.appendChild(projectSettings());
    return;
  }
  const ref = (key, fxId) => ({ clipId: c.id, key, fxId });
  const hdr = h('div.pad.row', { style: { borderBottom: '1px solid var(--line)' } },
    h('b.grow', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, c.name),
    h('span.faint.small', c.type.toUpperCase()), store.ui.selection.size > 1 ? h('span.faint.small', ` +${store.ui.selection.size - 1}`) : null);
  body.appendChild(hdr);
  if (ops.isStill(c)) body.appendChild(durationPanel(c));

  if (c.type === 'text' || c.type === 'caption') body.appendChild(textPanel(c));
  if (c.type === 'caption') body.appendChild(captionPanel(c));
  if (c.type === 'shape') body.appendChild(shapePanel(c));
  if (c.type === 'solid') body.appendChild(section('Solid', field('Color', colorInput(c.solid.color, (v) => upd('Solid color', (cl) => (cl.solid.color = v)))), { key: 'solid' }));

  if (isVisual(c) && c.type !== 'adjustment') {
    const R = refreshers;
    body.appendChild(section('Motion', [
      propRow(ref('x'), { label: 'Position X', min: -2000, max: 2000, step: 1, def: 0 }, R),
      propRow(ref('y'), { label: 'Position Y', min: -2000, max: 2000, step: 1, def: 0 }, R),
      propRow(ref('scaleX'), { label: c.uniform ? 'Scale' : 'Scale X', min: 0, max: 400, step: 0.5, def: 100, hardMin: 0 }, R),
      !c.uniform ? propRow(ref('scaleY'), { label: 'Scale Y', min: 0, max: 400, step: 0.5, def: 100, hardMin: 0 }, R) : null,
      h('div.row', { style: { margin: '2px 0 4px 22px' } }, checkbox('Uniform scale', c.uniform, (v) => upd('Uniform scale', (cl) => { cl.uniform = v; if (!v) cl.props.scaleY = structuredClone(cl.props.scaleX); }))),
      propRow(ref('rotation'), { label: 'Rotation', min: -360, max: 360, step: 0.5, def: 0 }, R),
      propRow(ref('anchorX'), { label: 'Anchor X', min: -1000, max: 1000, step: 1, def: 0 }, R),
      propRow(ref('anchorY'), { label: 'Anchor Y', min: -1000, max: 1000, step: 1, def: 0 }, R),
      (c.type === 'video' || c.type === 'image') ? field('Fit', selectEl({ fit: 'Fit (letterbox)', fill: 'Fill (crop)', stretch: 'Stretch', none: 'Native size' }, c.fit, (v) => upd('Fit mode', (cl) => (cl.fit = v)))) : null,
      h('div.row.wrap', { style: { marginTop: '6px' } },
        h('button.btn.small', { onclick: () => upd('Reset transform', (cl) => { for (const k of ['x', 'y', 'rotation', 'anchorX', 'anchorY']) cl.props[k] = { v: 0, k: [] }; cl.props.scaleX = { v: 100, k: [] }; cl.props.scaleY = { v: 100, k: [] }; }) }, 'Reset'),
        (c.type === 'image' || c.type === 'video') ? h('button.btn.small', { onclick: () => ops.kenBurns([c.id]) }, '🎞 Ken Burns') : null,
        h('button.btn.small', { title: 'Fill frame', onclick: () => upd('Fill frame', (cl) => (cl.fit = 'fill')) }, 'Fill frame')),
    ], { key: 'motion' }));
    body.appendChild(space3dPanel(c, ref, R));
    body.appendChild(section('Opacity & Blend', [
      propRow(ref('opacity'), { label: 'Opacity', min: 0, max: 100, step: 1, def: 100, hardMin: 0, hardMax: 100 }, R),
      field('Blend mode', selectEl(Object.fromEntries(Object.keys(BLEND_MODES).map((k) => [k, k.replace(/([A-Z])/g, ' $1').replace(/^./, (s) => s.toUpperCase())])), c.blend, (v) => upd('Blend mode', (cl) => (cl.blend = v)))),
    ], { key: 'opacity' }));
    if (c.type === 'video' || c.type === 'image') body.appendChild(cropPanel(c));
    if (c.type !== 'null') body.appendChild(masksPanel(c, refreshers));
    body.appendChild(motionBlurPanel(c, refreshers));
    body.appendChild(parentPanel(c));
  }
  if (c.type === 'adjustment') {
    body.appendChild(section('Adjustment Layer', [
      h('div.small.muted', 'Applies its effect stack to every track below it.'),
      propRow(ref('opacity'), { label: 'Opacity', min: 0, max: 100, step: 1, def: 100, hardMin: 0, hardMax: 100 }, refreshers),
      field('Blend mode', selectEl(Object.fromEntries(Object.keys(BLEND_MODES).map((k) => [k, k])), c.blend, (v) => upd('Blend mode', (cl) => (cl.blend = v)))),
    ], { key: 'adj' }));
  }
  if (c.type === 'video' || c.type === 'audio') body.appendChild(speedPanel(c, ref));
  if (isVisual(c) && c.type !== 'adjustment') body.appendChild(animationPanel(c));
  if (isVisual(c)) body.appendChild(effectsPanel(c));
  if (c.type === 'video') { const cp = colorPanel(c); if (cp) body.appendChild(cp); }
  if (c.type === 'video' || c.type === 'image') { const en = enhancePanel(c); if (en) body.appendChild(en); const ai = aiVisualPanel(c); if (ai) body.appendChild(ai); }
  if (clipHasAudio(store.project, c) || c.type === 'audio') { body.appendChild(audioPanel(c, ref)); body.appendChild(section(`Audio Effects (${c.audio.fx?.length || 0})`, afxStack({ clipId: c.id }, refreshers), { key: 'afx' })); }
  else if (c.type === 'video' && c.audio.detached) body.appendChild(section('Audio', h('div.small.muted', 'Audio is detached to an audio track. Select the linked audio clip to edit it.'), { key: 'audio' }));
  body.appendChild(transitionPanel(c));
}

/** Type how long a photo (or title) stays on screen instead of trimming it by hand. */
function durationPanel(c) {
  const p = store.project;
  const ids = () => [...store.ui.selection].filter((id) => ops.isStill(store.project.clips[id]));
  const ripple = () => store.ui.durRipple !== false;
  const photos = Object.values(p.clips).filter((x) => x.type === 'image').length;
  const what = c.type === 'image' ? 'photo' : 'clip';
  const msg = h('div.small.muted', 'Type 5, 5s, 1:30 or 2m');
  const read = () => { const v = ops.parseDuration(inp.value); if (!(v > 0)) { msg.textContent = '⚠ Type a length like 5, 5s, 1:30 or 2m'; msg.classList.add('warn'); return null; } msg.classList.remove('warn'); msg.textContent = 'Type 5, 5s, 1:30 or 2m'; return v; };
  const apply = (v) => { if (!(v > 0)) return; const n = ops.setDurations(ids().length ? ids() : [c.id], v, ripple()); if (n > 1) toast(`${n} clips set to ${ops.fmtDuration(v)}`, 'ok'); };
  const inp = h('input', { type: 'text', value: ops.fmtDuration(c.duration), style: { width: '90px' }, title: 'How long it stays on screen', inputmode: 'decimal' });
  inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { const v = read(); if (v) { apply(v); inp.blur(); } } });
  inp.addEventListener('change', () => { const v = read(); if (v) apply(v); });
  refreshers.push(() => { const cl = store.project.clips[c.id]; if (cl && document.activeElement !== inp) inp.value = ops.fmtDuration(cl.duration); });
  const quick = h('div.row.wrap', { style: { gap: '4px', marginTop: '4px' } }, [['3s', 3], ['5s', 5], ['10s', 10], ['15s', 15], ['30s', 30], ['1 min', 60]].map(([l, v]) =>
    h('button.btn.small', { onclick: () => { inp.value = ops.fmtDuration(v); apply(v); } }, l)));
  const sel = ids().length;
  const newDef = h('input', { type: 'text', value: ops.fmtDuration(ops.photoDuration(p)), style: { width: '70px' }, title: 'Length given to photos you add from now on' });
  newDef.addEventListener('keydown', (e) => e.stopPropagation());
  newDef.addEventListener('change', () => { const v = ops.parseDuration(newDef.value); if (v > 0) { store.commit('Default photo length', (pp) => (pp.settings.photoDuration = v)); toast(`New photos will be ${ops.fmtDuration(v)}`, 'ok'); } else newDef.value = ops.fmtDuration(ops.photoDuration(store.project)); });
  return section('⏱ Duration', [
    field(sel > 1 ? `Length (${sel} selected)` : 'Length', h('div.row', inp, h('button.btn.small.primary', { onclick: () => { const v = read(); if (v) apply(v); } }, 'Set'))),
    quick, msg,
    h('div.row', { style: { margin: '6px 0 2px' } }, checkbox('Move the clips after it (no gaps, no overlaps)', ripple(), (v) => store.setUI({ durRipple: v }))),
    photos > 1 ? h('div.row.wrap', { style: { gap: '4px', marginTop: '6px' } },
      h('button.btn.small', { title: 'Every photo in the project gets this length', onclick: () => { const v = read(); if (!v) return; const n = ops.setAllPhotoDurations(v, ripple()); toast(`All ${n} photos set to ${ops.fmtDuration(v)}`, 'ok'); } }, `🖼 All ${photos} photos`),
      h('button.btn.small', { title: 'Put all photos one after another on one track, earliest first, with this length and no gaps', onclick: () => { const v = read(); if (!v) return; const n = ops.lineUpPhotos(v); toast(`${n} photos lined up, ${ops.fmtDuration(v)} each`, 'ok'); } }, '⇶ Line up all photos')) : null,
    field('New photos', h('div.row', newDef, h('span.small.muted', 'default length'))),
  ], { key: 'duration' });
}

function projectSettings() {
  const p = store.project, s = p.settings;
  const wrap = h('div');
  wrap.appendChild(h('div.empty-insp', h('div', { style: { fontSize: '28px' } }, '🎛'), h('div', 'Select a clip to edit its properties, keyframes and effects.')));
  wrap.appendChild(section('Sequence Settings', [
    field('Resolution', h('div.row', numInput(s.width, (v) => store.commit('Width', (pp) => (pp.settings.width = clamp(Math.round(v), 16, 7680))), { step: 2 }), '×', numInput(s.height, (v) => store.commit('Height', (pp) => (pp.settings.height = clamp(Math.round(v), 16, 7680))), { step: 2 }))),
    field('Frame rate', selectEl({ 23.976: '23.976', 24: '24', 25: '25', 29.97: '29.97', 30: '30', 50: '50', 60: '60' }, String(s.fps), (v) => store.commit('Frame rate', (pp) => (pp.settings.fps = Number(v))))),
    field('Photo length', (() => { const i = h('input', { type: 'text', value: ops.fmtDuration(ops.photoDuration(p)), style: { width: '80px' }, title: 'Length given to new photos: 5, 5s, 1:30 or 2m' }); i.addEventListener('keydown', (e) => e.stopPropagation()); i.addEventListener('change', () => { const v = ops.parseDuration(i.value); if (v > 0) store.commit('Default photo length', (pp) => (pp.settings.photoDuration = v)); else i.value = ops.fmtDuration(ops.photoDuration(store.project)); }); return i; })()),
    field('Background', colorInput(s.background, (v) => store.commit('Background', (pp) => (pp.settings.background = v)))),
    field('Master gain', h('div.row', rangeInput(p.master.gainDb, -30, 12, 0.5, (v) => store.commit('Master gain', (pp) => (pp.master.gainDb = v)), 'Master gain'), h('span.small.muted', `${p.master.gainDb} dB`))),
  ], { key: 'seq' }));
  return wrap;
}

function cropPanel(c) {
  const r = (k, label) => field(label, h('div.row', rangeInput(c.crop[k], 0, 90, 0.5, (v) => upd('Crop', (cl) => (cl.crop[k] = v)), 'Crop'), h('span.small.muted', { style: { width: '34px', textAlign: 'right' } }, `${c.crop[k]}%`)));
  return section('Crop', [r('l', 'Left'), r('r', 'Right'), r('t', 'Top'), r('b', 'Bottom'), h('button.btn.small', { onclick: () => upd('Reset crop', (cl) => (cl.crop = { l: 0, t: 0, r: 0, b: 0 })) }, 'Reset crop')], { key: 'crop' });
}

function speedPanel(c, ref) {
  const a = store.project.assets[c.assetId];
  const ramp = !!c.props.speed.k?.length;
  return section('Speed & Time Remapping', [
    h('div.row.wrap', { style: { marginBottom: '6px' } }, [0.25, 0.5, 1, 1.5, 2, 4].map((s) => h('button.btn.small' + (!ramp && Math.abs(c.props.speed.v - s) < 1e-3 ? '.on' : ''), { onclick: () => ops.setClipSpeed(c, s) }, s + '×'))),
    propRow(ref('speed'), { label: 'Speed (velocity)', min: 0.05, max: 8, step: 0.01, def: 1, hardMin: 0.05, hardMax: 16, onAfter: () => { const cl = store.project.clips[c.id]; const md = maxDuration(cl, a); if (cl.duration > md) store.commit('Fit speed', (p) => (p.clips[c.id].duration = md)); } }, refreshers),
    h('div.small.faint', { style: { margin: '2px 0 6px' } }, 'Keyframe Speed (⏱) to build velocity ramps; right-click the label to open its curve in the Graph Editor.'),
    h('div.row.wrap',
      h('button.btn.small', { onclick: () => speedRamp(c, 'montage') }, '⚡ Ramp: Montage'),
      h('button.btn.small', { onclick: () => speedRamp(c, 'hero') }, '🦸 Hero time'),
      h('button.btn.small', { onclick: () => speedRamp(c, 'bullet') }, '🎯 Bullet'),
      ramp ? h('button.btn.small', { onclick: () => upd('Clear speed ramp', (cl) => (cl.props.speed = { v: 1, k: [] })) }, 'Clear ramp') : null),
    h('div.row', { style: { marginTop: '6px', gap: '14px' } },
      checkbox('Reverse', c.reverse, (v) => upd('Reverse', (cl) => (cl.reverse = v))),
      c.type === 'video' ? h('label.chk', { title: 'How in-between frames are made: for slow motion, and with Smooth motion also for a higher export frame rate (e.g. 24 → 60 fps)' }, 'In-between frames ', selectEl({ off: 'Repeat', blend: 'Blend', optical: 'Optical flow (slow-mo)', smooth: 'Smooth motion (always)' }, c.frameBlend === 'smooth' ? 'smooth' : c.frameBlend === 'optical' ? 'optical' : c.frameBlend ? 'blend' : 'off', (v) => upd('In-between frames', (cl) => (cl.frameBlend = v === 'off' ? false : v === 'blend' ? true : v)))) : null),
  ], { key: 'speed' });
}
function speedRamp(c, kind) {
  const presets = { montage: [[0, 1], [0.35, 3], [0.5, 0.3], [0.7, 0.3], [1, 2.5]], hero: [[0, 1], [0.4, 1], [0.5, 0.2], [0.75, 0.2], [0.85, 1], [1, 1]], bullet: [[0, 2], [0.45, 2], [0.5, 0.15], [0.8, 0.15], [1, 2]] };
  upd('Speed ramp', (cl, p) => {
    cl.props.speed = { v: 1, k: presets[kind].map(([u, v]) => ({ t: u * cl.duration, v, ease: 'easeInOut' })) };
    const md = maxDuration(cl, p.assets[cl.assetId]); if (cl.duration > md) cl.duration = md;
  });
}

// ── animation (In / Out / Combo), like CapCut's Animation tab ───────
function animationPanel(c) {
  const tab = store.ui.animTab || 'animIn';
  const fx = c.effects.find((f) => f.type === tab);
  const cur = fx?.data?.style || null;
  const ids = [...store.ui.selection].length ? [...store.ui.selection] : [c.id];
  const tabs = h('div.seg.anim-tabs', [['animIn', 'In'], ['animOut', 'Out'], ['combo', 'Combo']].map(([k, n]) => {
    const has = c.effects.some((f) => f.type === k);
    return h('button.btn.small' + (k === tab ? '.on' : ''), { onclick: () => { store.ui.animTab = k; store.emit('selection'); } }, n + (has ? ' •' : ''));
  }));
  const groups = tab === 'combo' ? COMBO_GROUPS : ANIM_GROUPS;
  const grid = groups.map(([g, ks]) => [h('div.txt-gh', { style: { margin: '8px 0 4px' } }, g), h('div.txt-grid.lib-txt.anim-grid', ks.map((k) => animCard(tab, k, () => ops.setAnim(tab, k, ids), { on: k === cur })))]);
  const ref = (key) => ({ clipId: c.id, fxId: fx.id, key });
  const ctl = fx ? h('div', { style: { marginBottom: '6px' } },
    tab === 'combo'
      ? [propRow(ref('speed'), { ...EFFECT_DEFS.combo.params.speed }, refreshers), propRow(ref('amount'), { ...EFFECT_DEFS.combo.params.amount }, refreshers)]
      : propRow(ref('dur'), { ...EFFECT_DEFS[tab].params.dur, label: 'Duration (s)' }, refreshers),
    h('button.btn.small', { onclick: () => ops.setAnim(tab, null, ids) }, '✕ Remove')) : null;
  return section('🎬 Animation', [
    tabs,
    h('div.small.faint', { style: { margin: '6px 0' } }, tab === 'animIn' ? 'How the clip appears. Hover a card to preview, click to use.' : tab === 'animOut' ? 'How the clip leaves. Hover a card to preview, click to use.' : 'A moving loop for the whole clip. Hover a card to preview, click to use.'),
    ctl, grid,
  ], { key: 'anim' });
}

// ── 3D: turn around X / Y, move in depth (perspective camera, core/space3d.js) ──
function space3dPanel(c, ref, R) {
  const set3 = (name, rx, ry, z) => upd(`3D: ${name}`, (cl) => { cl.props.rotX = { v: rx, k: [] }; cl.props.rotY = { v: ry, k: [] }; cl.props.z = { v: z, k: [] }; });
  return section('🧊 3D', [
    propRow(ref('rotX'), { label: 'Tilt (X)', min: -180, max: 180, step: 0.5, def: 0 }, R),
    propRow(ref('rotY'), { label: 'Turn (Y)', min: -180, max: 180, step: 0.5, def: 0 }, R),
    propRow(ref('z'), { label: 'Depth (Z)', min: -1500, max: 5000, step: 1, def: 0 }, R),
    h('div.row.wrap', { style: { marginTop: '6px', gap: '4px' } }, PRESETS_3D.map(([n, rx, ry, z]) => h('button.btn.small', { title: `Tilt ${rx}°, turn ${ry}°, depth ${z}`, onclick: () => set3(n, rx, ry, z) }, n))),
    field('Camera lens', selectEl({ 50: 'Wide (strong depth)', 100: 'Normal', 200: 'Long (flat)' }, String(store.project.settings.perspective || 100), (v) => store.commit('3D camera lens', (p) => { p.settings.perspective = Number(v); }))),
    h('div.small.faint', { style: { marginTop: '4px' } }, 'Every value can be keyframed (⏱). Positive depth moves the layer away from the camera. The lens is shared by the whole project.'),
  ], { key: 'space3d' });
}

// ── effects stack ────────────────────────────────────────────────────
function effectsPanel(c) {
  const list = h('div');
  const addSel = selectEl({ '': '+ Add effect…', ...Object.fromEntries(Object.entries(EFFECT_DEFS).map(([k, d]) => [k, `${d.cat} › ${d.name}`])) }, '', (v) => { if (v) { ops.addEffect(v, [c.id]); } });
  c.effects.forEach((fx, i) => list.appendChild(effectCard(c, fx, i)));
  const quick = h('div.row.wrap', { style: { marginBottom: '6px' } },
    h('button.btn.small', { onclick: () => ops.addEffect('color', [c.id]) }, '🎨 Color'),
    h('button.btn.small', { onclick: () => ops.addEffect('lut', [c.id]) }, '🎞 LUT'),
    h('button.btn.small', { onclick: () => ops.addEffect('curves', [c.id]) }, '📈 Curves'),
    h('button.btn.small', { title: 'Select one colour and correct only it', onclick: () => ops.addEffect('qualifier', [c.id]) }, '🎯 Qualifier'),
    h('button.btn.small', { onclick: () => ops.addEffect('cornerPin', [c.id]) }, '⌗ Corner pin'),
    h('button.btn.small', { onclick: () => ops.addEffect('chromaKey', [c.id]) }, '🟩 Key'),
    h('button.btn.small', { onclick: () => ops.addEffect('mask', [c.id]) }, '◯ Mask'),
    h('button.btn.small', { onclick: () => ops.addEffect('gaussianBlur', [c.id]) }, '💧 Blur'),
    h('button.btn.small', { onclick: () => ops.addEffect('cameraShake', [c.id]) }, '📳 Shake'),
    h('button.btn.small', { onclick: () => ops.addEffect('zoomPunch', [c.id]) }, '💥 Punch'),
    h('button.btn.small', { title: 'How the clip appears', onclick: () => ops.addEffect('animIn', [c.id]) }, '▶ Anim In'),
    h('button.btn.small', { title: 'How the clip leaves', onclick: () => ops.addEffect('animOut', [c.id]) }, '⏹ Anim Out'));
  return section(`Effects (${c.effects.length})`, [quick, addSel, list, c.effects.length ? h('div.small.faint', { style: { marginTop: '4px' } }, 'Drag cards to reorder · toggle with the checkbox · stack runs top → bottom') : null], { key: 'fx' });
}

function effectCard(c, fx, i) {
  const def = EFFECT_DEFS[fx.type];
  const ref = (key) => ({ clipId: c.id, fxId: fx.id, key });
  const upFx = (label, fn) => upd(label, (cl) => { const f = cl.effects.find((x) => x.id === fx.id); if (f) fn(f, cl); });
  const enabled = h('input', { type: 'checkbox', checked: fx.enabled, title: 'Enable/disable', onchange: (e) => upFx('Toggle effect', (f) => (f.enabled = e.target.checked)) });
  const card = h('div.fx-card' + (fx.enabled ? '' : '.off'), { draggable: true },
    h('div.fx-hd', enabled, h('span.grow', def.name),
      h('button.ibtn', { title: 'Move up', onclick: () => move(-1) }, '↑'), h('button.ibtn', { title: 'Move down', onclick: () => move(1) }, '↓'),
      h('button.ibtn', { title: 'Reset', onclick: () => upFx('Reset effect', (f) => { const n = newEffect(fx.type); f.params = n.params; }) }, '↺'),
      h('button.ibtn', { title: 'Duplicate', onclick: () => upd('Duplicate effect', (cl) => cl.effects.splice(i + 1, 0, { ...structuredClone(fx), id: uid('fx') })) }, '⧉'),
      h('button.ibtn', { title: 'Remove', onclick: () => upd('Remove effect', (cl) => (cl.effects = cl.effects.filter((x) => x.id !== fx.id))) }, '✕')),
    h('div.fx-bd', fxBody(c, fx, ref, upFx)));
  const move = (d) => upd('Reorder effects', (cl) => { const j = i + d; if (j < 0 || j >= cl.effects.length) return; const [f] = cl.effects.splice(i, 1); cl.effects.splice(j, 0, f); });
  card.addEventListener('dragstart', (e) => { e.dataTransfer.setData('fc/fxreorder', String(i)); });
  card.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('fc/fxreorder')) { e.preventDefault(); card.classList.add('dragover'); } });
  card.addEventListener('dragleave', () => card.classList.remove('dragover'));
  card.addEventListener('drop', (e) => { e.preventDefault(); card.classList.remove('dragover'); const from = Number(e.dataTransfer.getData('fc/fxreorder')); if (from === i || isNaN(from)) return; upd('Reorder effects', (cl) => { const [f] = cl.effects.splice(from, 1); cl.effects.splice(i, 0, f); }); });
  return card;
}

function fxBody(c, fx, ref, upFx) {
  const def = EFFECT_DEFS[fx.type]; const out = [];
  if (fx.type === 'wheels') out.push(colorWheels(c, fx, upFx));
  if (fx.type === 'lut') {
    out.push(field('Look', selectEl({ ...LUT_PRESETS, ...(fx.data.cube ? { __cube: `Custom: ${fx.data.cubeName}` } : {}) }, fx.data.cube ? '__cube' : fx.data.preset, (v) => upFx('LUT preset', (f) => { if (v !== '__cube') { f.data.preset = v; f.data.cube = null; f.data.cubeName = ''; } }))));
    const fileIn = h('input', { type: 'file', accept: '.cube', style: { display: 'none' }, onchange: async (e) => { const file = e.target.files[0]; if (!file) return; const txt = await file.text(); try { parseCube(txt); upFx('Load LUT', (f) => { f.data.cube = txt; f.data.cubeName = file.name; }); toast(`Loaded ${file.name}`, 'ok'); } catch (err) { toast(err.message, 'err'); } } });
    out.push(h('div.row', { style: { margin: '4px 0' } }, h('button.btn.small', { onclick: () => fileIn.click() }, '📂 Load .cube LUT'), fileIn));
  }
  if (fx.type === 'chromaKey') out.push(field('Key color', h('div.row', colorInput(fx.data.color, (v) => upFx('Key color', (f) => (f.data.color = v))), h('button.btn.small', { onclick: () => upFx('Key color', (f) => (f.data.color = '#00ff00')) }, 'Green'), h('button.btn.small', { onclick: () => upFx('Key color', (f) => (f.data.color = '#0047bb')) }, 'Blue'))));
  if (fx.type === 'mask') out.push(field('Shape', h('div.row', selectEl({ ellipse: 'Ellipse', rect: 'Rectangle' }, fx.data.shape, (v) => upFx('Mask shape', (f) => (f.data.shape = v))), checkbox('Invert', fx.data.invert, (v) => upFx('Invert mask', (f) => (f.data.invert = v))))));
  if (fx.type === 'cutout') out.push(cutoutExtras(c, fx, upFx));
  if (fx.type === 'enhance') out.push(enhanceExtras(c, fx));
  if (fx.type === 'cst') out.push(cstExtras(c, fx, upFx));
  if (fx.type === 'curves') out.push(curvesEditor(c, fx, refreshers));
  if (fx.type === 'qualifier') out.push(qualifierExtras(c, fx, upFx));
  if (fx.type === 'cornerPin') out.push(cornerPinExtras(c, fx, upFx));
  if (fx.type === 'trackMatte') out.push(trackMatteExtras(c, fx, upFx));
  if (def.depth) out.push(depthExtras(c, fx, upFx));
  if (fx.type === 'redact') out.push(redactRegions(c, fx, upFx));
  for (const [k, lab] of Object.entries(def.colors || {})) out.push(field(lab, colorInput(fx.data[k] || '#ffffff', (v) => upFx(lab, (f) => (f.data[k] = v)))));
  for (const [k, ch] of Object.entries(def.choices || {})) out.push(field(ch.label, selectEl(ch.options, fx.data[k] ?? Object.keys(ch.options)[0], (v) => upFx(ch.label, (f) => (f.data[k] = v)))));
  if (fx.type === 'zoomPunch') out.push(checkbox('Punch on beat markers', fx.data.onBeats, (v) => upFx('Punch on beats', (f) => (f.data.onBeats = v))));
  for (const [k, p] of Object.entries(def.params)) {
    if (fx.type === 'wheels') continue;
    out.push(propRow(ref(k), { label: p.label, min: p.min, max: p.max, step: p.step, def: p.def }, refreshers));
  }
  if (fx.type === 'wheels') for (const [k, p] of Object.entries(def.params)) if (k.endsWith('Lum')) out.push(propRow(ref(k), { label: p.label, min: p.min, max: p.max, step: p.step, def: p.def }, refreshers));
  return out;
}

function colorWheels(c, fx, upFx) {
  const wrap = h('div.wheel-wrap');
  for (const [k, label] of EFFECT_DEFS.wheels.wheels) {
    const size = 84; const cv = h('canvas', { width: size * 2, height: size * 2, style: { width: size + 'px', height: size + 'px' } });
    const x = cv.getContext('2d');
    const draw = () => {
      const f = store.project.clips[c.id]?.effects.find((e) => e.id === fx.id); if (!f) return;
      const local = store.ui.time - c.start;
      const hue = val(f.params[k + 'Hue'], local), amt = val(f.params[k + 'Amt'], local);
      const r = size - 4;
      x.clearRect(0, 0, size * 2, size * 2);
      for (let a = 0; a < 360; a += 2) { x.beginPath(); x.moveTo(size, size); x.arc(size, size, r, ((a - 1) * Math.PI) / 180, ((a + 2) * Math.PI) / 180); x.fillStyle = `hsl(${a},80%,55%)`; x.fill(); }
      const g = x.createRadialGradient(size, size, 0, size, size, r); g.addColorStop(0, 'rgba(40,40,50,1)'); g.addColorStop(1, 'rgba(40,40,50,0)'); x.fillStyle = g; x.beginPath(); x.arc(size, size, r, 0, 7); x.fill();
      const px = size + Math.cos((hue * Math.PI) / 180) * r * (amt / 100), py = size + Math.sin((hue * Math.PI) / 180) * r * (amt / 100);
      x.strokeStyle = '#fff'; x.lineWidth = 3; x.beginPath(); x.arc(px, py, 7, 0, 7); x.stroke();
    };
    const pick = (e) => {
      const rc = cv.getBoundingClientRect(); const dx = e.clientX - rc.left - size / 2, dy = e.clientY - rc.top - size / 2;
      const hue = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360, amt = clamp((Math.hypot(dx, dy) / (size / 2 - 2)) * 100, 0, 100);
      upFx('Color wheel', (f, cl) => { const lt = store.ui.time - cl.start; setV(f.params[k + 'Hue'], lt, Math.round(hue)); setV(f.params[k + 'Amt'], lt, Math.round(amt)); });
    };
    cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); store.beginGesture('Color wheel'); pick(e); const mv = (ev) => pick(ev); const up = () => { cv.removeEventListener('pointermove', mv); cv.removeEventListener('pointerup', up); store.endGesture(); }; cv.addEventListener('pointermove', mv); cv.addEventListener('pointerup', up); });
    cv.addEventListener('dblclick', () => upFx('Reset wheel', (f) => { f.params[k + 'Amt'] = { v: 0, k: [] }; }));
    refreshers.push(draw); draw();
    wrap.appendChild(h('div.wheel', cv, label));
  }
  return wrap;
}
// ── text placement relative to the photo / video under it (or the frame when there is none) ──
const geoEnv = () => { const p = store.project; return { project: p, assets: p.assets, W: p.settings.width, H: p.settings.height, scale: 1, beats: [] }; };
/** The topmost photo / video showing under clip `c` at the playhead: its box in frame units, centered coords. */
function pictureUnder(c) {
  const p = store.project, t = store.ui.time, myIdx = p.tracks.findIndex((x) => x.id === c.trackId);
  for (let i = myIdx + 1; i < p.tracks.length; i++) {
    const tr = p.tracks[i]; if (tr.hidden || tr.kind === 'audio') continue;
    const o = Object.values(p.clips).find((q) => q.trackId === tr.id && (q.type === 'image' || q.type === 'video') && t >= q.start && t < q.start + q.duration);
    if (!o) continue;
    const g = clipGeometry(o, t - o.start, geoEnv()), w = g.cw * Math.abs(g.sx), hh = g.ch * Math.abs(g.sy);
    const W = p.settings.width, H = p.settings.height;
    const x0 = Math.max(-W / 2, g.x + g.cx * g.sx - w / 2), x1 = Math.min(W / 2, g.x + g.cx * g.sx + w / 2);
    const y0 = Math.max(-H / 2, g.y + g.cy * g.sy - hh / 2), y1 = Math.min(H / 2, g.y + g.cy * g.sy + hh / 2);
    if (x1 - x0 > 10 && y1 - y0 > 10) return { x0, x1, y0, y1 };
  }
  return null;
}
function refBox(c) { const S = store.project.settings; return pictureUnder(c) || { x0: -S.width / 2, x1: S.width / 2, y0: -S.height / 2, y1: S.height / 2 }; }
function textHalf(c) { const g = clipGeometry(c, store.ui.time - c.start, geoEnv()); return [g.cw * Math.abs(g.sx) / 2, g.ch * Math.abs(g.sy) / 2]; }
/** Line the text box up on the left, center or right of the photo under it (text lines follow the same side). */
function alignClipX(id, side) {
  const c = store.project.clips[id]; if (!c) return;
  const b = refBox(c), [hw] = textHalf(c), m = (b.x1 - b.x0) * 0.04;
  const x = side === 'left' ? b.x0 + m + hw : side === 'right' ? b.x1 - m - hw : (b.x0 + b.x1) / 2;
  store.commit(side === 'center' ? 'Center text' : `Align text ${side}`, (p) => {
    const cl = p.clips[id]; setV(cl.props.x, store.ui.time - cl.start, Math.round(x));
    if (cl.text) cl.text.align = side;
  });
}
function alignClipY(id, side) {
  const c = store.project.clips[id]; if (!c) return;
  const b = refBox(c), [, hh] = textHalf(c), m = (b.y1 - b.y0) * 0.05;
  const y = side === 'top' ? b.y0 + m + hh : side === 'bottom' ? b.y1 - m - hh : (b.y0 + b.y1) / 2;
  store.commit(side === 'middle' ? 'Center text vertically' : `Text to ${side}`, (p) => { const cl = p.clips[id]; setV(cl.props.y, store.ui.time - cl.start, Math.round(y)); });
}
function nudgeClip(id, dx, dy) {
  store.commit('Nudge', (p) => {
    const cl = p.clips[id]; if (!cl) return; const t = store.ui.time - cl.start;
    if (dx) setV(cl.props.x, t, Math.round(val(cl.props.x, t) + dx));
    if (dy) setV(cl.props.y, t, Math.round(val(cl.props.y, t) + dy));
  });
}
/** Set the wrap width so the text fits inside the photo under it, then center it on the photo. */
function fitWrapToPicture(id) {
  const c = store.project.clips[id]; if (!c) return;
  const pic = pictureUnder(c); if (!pic) return toast('No photo or video under this text at the playhead', 'err');
  const pct = clamp(Math.round(((pic.x1 - pic.x0) * 0.9 / store.project.settings.width) * 100), 20, 100); // wrap % is of the frame, as seen on screen
  const sc = Math.max(0.05, Math.abs(val(c.props.scaleX, store.ui.time - c.start)) / 100);
  store.commit('Fit text to photo', (p) => { const cl = p.clips[id]; cl.text.wrap = pct; cl.text.boxW = Math.round(((pic.x1 - pic.x0) * 0.92) / sc); setV(cl.props.x, store.ui.time - cl.start, Math.round((pic.x0 + pic.x1) / 2)); });
  // a single long word can't wrap: shrink the letters until the widest line fits too (measured after the next draw)
  const target = (pic.x1 - pic.x0) * 0.92;
  const shrink = async (tries) => {
    await new Promise((r) => setTimeout(r, 150));
    const cl = store.project.clips[id]; if (!cl?.text) return;
    const w = textHalf(cl)[0] * 2;
    if (w > target + 4 && tries > 0) {
      const size = Math.max(12, Math.floor(cl.text.size * (target / w) * 0.98));
      if (size < cl.text.size) { store.commit('Fit text to photo', (p) => { p.clips[id].text.size = size; }); return shrink(tries - 1); }
    }
    toast(`Text fits the photo (size ${store.project.clips[id].text.size}) — drag the box’s side handles to adjust`, 'ok');
  };
  shrink(4);
}
function setV(prop, t, v) { if (prop.k && prop.k.length) { const ex = prop.k.find((k) => Math.abs(k.t - t) < 1 / 120); if (ex) ex.v = v; else { prop.k.push({ t, v, ease: 'linear' }); prop.k.sort((a, b) => a.t - b.t); } } else prop.v = v; }

// ── audio ────────────────────────────────────────────────────────────
/** Music remix: make the song exactly N seconds (cuts / loops whole bars, keeps the real ending). */
function fitMusicRow(c) {
  const vis = Object.values(store.project.clips).filter((q) => q.type !== 'audio');
  const vEnd = vis.length ? Math.max(...vis.map((q) => q.start + q.duration)) : 0;
  let target = Math.round((vEnd > c.start + 1 ? vEnd - c.start : c.duration) * 10) / 10;
  const go = async (t) => {
    try { const { remixMusic } = await import('../ai/audiotools.js'); await remixMusic(c.id, t, { log: (m) => toast(m, 'ok', 5000) }); }
    catch (e) { toast(e.message, 'err'); }
  };
  return field('Fit to length', h('div.row', { title: 'Makes the song exactly this long: whole bars are cut or looped in the middle on the beat, the intro and the real ending stay' },
    numInput(target, (v) => (target = v), { step: 0.5, min: 1 }), h('span.small.muted', 's'),
    h('button.btn.small', { onclick: () => go(target) }, '🎵 Fit'),
    vEnd > c.start + 1 ? h('button.btn.small', { title: 'Fit the song to the end of the video', onclick: () => go(vEnd - c.start) }, 'To video end') : null));
}
function audioPanel(c, ref) {
  const A = c.audio;
  const ua = (label, fn) => upd(label, (cl) => fn(cl.audio, cl));
  return section('Audio', [
    propRow(ref('volume'), { label: 'Volume (dB)', min: -60, max: 12, step: 0.1, def: 0, hardMin: -60, hardMax: 24 }, refreshers),
    propRow(ref('pan'), { label: 'Pan', min: -100, max: 100, step: 1, def: 0, hardMin: -100, hardMax: 100 }, refreshers),
    field('Fade in (s)', numInput(A.fadeIn, (v) => ua('Fade in', (a) => (a.fadeIn = clamp(v, 0, c.duration))), { step: 0.05, min: 0 })),
    field('Fade out (s)', numInput(A.fadeOut, (v) => ua('Fade out', (a) => (a.fadeOut = clamp(v, 0, c.duration))), { step: 0.05, min: 0 })),
    field('Fade curve', selectEl({ power: 'Constant power', linear: 'Linear' }, A.fadeCurve, (v) => ua('Fade curve', (a) => (a.fadeCurve = v)))),
    field('Stem', selectEl(STEMS, A.stem, (v) => ua('Stem', (a) => (a.stem = v)))),
    field('Noise reduction', h('div.row', rangeInput(A.denoise, 0, 100, 1, (v) => ua('Noise reduction', (a) => (a.denoise = v)), 'Noise reduction'), h('span.small.muted', `${A.denoise}%`))),
    c.type === 'audio' ? fitMusicRow(c) : null,
    voiceControls(A, ua, c.id),
    voiceFxControls(A, ua),
    h('div.row.wrap', { style: { marginTop: '6px' } },
      checkbox('Mute clip', A.muted, (v) => ua('Mute clip', (a) => (a.muted = v))),
      c.type === 'video' ? h('button.btn.small', { onclick: () => { ops.detachAudio([c.id]); toast('Audio detached to its own track (linked).', 'ok'); } }, '🔊↧ Detach audio') : null,
      h('button.btn.small', { onclick: () => upd('Clear volume envelope', (cl) => (cl.props.volume = { v: val(cl.props.volume, store.ui.time - cl.start), k: [] })) }, 'Clear envelope')),
    h('div.small.faint', { style: { marginTop: '6px' } }, 'Timeline: drag the yellow line for gain, Ctrl+click to add envelope points, drag white squares for fades, double-click a point to delete.'),
  ], { key: 'audio' });
}

// ── text / captions / shapes ────────────────────────────────────────
function textPanel(c) {
  const T = c.text; const ut = (label, fn) => { upd(label, (cl) => fn(cl.text)); clearTextCache(c.id); };
  return section(c.type === 'caption' ? 'Caption Style' : 'Text', [
    c.type === 'text' ? textInput(T.content, (v) => ut('Edit text', (t) => (t.content = v)), { multiline: true, rows: 3, live: true }) : null,
    c.type === 'text' ? field('Left / right', h('div.row.wrap', { style: { gap: '4px' } },
      h('button.btn.small', { title: 'Line the text up on the left side of the photo (or frame)', onclick: () => alignClipX(c.id, 'left') }, '⇤ Left'),
      h('button.btn.small.primary', { title: 'Center the text left–right on the photo (or frame)', onclick: () => alignClipX(c.id, 'center') }, '⬌ Center'),
      h('button.btn.small', { title: 'Line the text up on the right side of the photo (or frame)', onclick: () => alignClipX(c.id, 'right') }, 'Right ⇥'),
      h('button.btn.small', { title: 'Move left a little (hold Shift: more)', onclick: (e) => nudgeClip(c.id, e.shiftKey ? -100 : -20, 0) }, '◀'),
      h('button.btn.small', { title: 'Move right a little (hold Shift: more)', onclick: (e) => nudgeClip(c.id, e.shiftKey ? 100 : 20, 0) }, '▶'))) : null,
    c.type === 'text' ? field('Up / down', h('div.row.wrap', { style: { gap: '4px' } },
      h('button.btn.small', { title: 'Put the text near the top of the photo (or frame)', onclick: () => alignClipY(c.id, 'top') }, '⤒ Top'),
      h('button.btn.small', { title: 'Center the text top–bottom on the photo (or frame)', onclick: () => alignClipY(c.id, 'middle') }, '⬍ Middle'),
      h('button.btn.small', { title: 'Put the text near the bottom of the photo (or frame)', onclick: () => alignClipY(c.id, 'bottom') }, 'Bottom ⤓'),
      h('button.btn.small', { title: 'Move up a little (hold Shift: more)', onclick: (e) => nudgeClip(c.id, 0, e.shiftKey ? -100 : -20) }, '▲'),
      h('button.btn.small', { title: 'Move down a little (hold Shift: more)', onclick: (e) => nudgeClip(c.id, 0, e.shiftKey ? 100 : 20) }, '▼'),
      h('button.btn.small', { title: 'Exact middle of the photo (or frame)', onclick: () => { alignClipX(c.id, 'center'); alignClipY(c.id, 'middle'); } }, '✛ Both'))) : null,
    c.type === 'text' && T.boxW > 0 ? field('Box width', h('div.row.wrap', { style: { gap: '4px' } },
      numInput(T.boxW, (v) => ut('Text box width', (t) => (t.boxW = clamp(Math.round(v), 20, 8000))), { step: 10 }),
      h('button.btn.small', { title: 'Let the box fit the text again (wraps at the Wrap width)', onclick: () => ut('Auto box width', (t) => delete t.boxW) }, '↔ Auto'),
      h('button.btn.small', { title: 'Make the box fit inside the photo under it', onclick: () => fitWrapToPicture(c.id) }, '⧉ Fit photo'),
      h('div.small.muted', { style: { width: '100%' } }, 'Drag the side handles of the box in the viewer to change its width — both sides move together.'))) : null,
    c.type === 'text' && !(T.boxW > 0) ? field('Wrap text', h('div.row.wrap', { style: { gap: '4px' } }, checkbox('On', (T.wrap ?? 90) > 0, (v) => ut('Wrap text', (t) => (t.wrap = v ? 90 : 0))),
      (T.wrap ?? 90) > 0 ? rangeInput(T.wrap ?? 90, 20, 100, 1, (v) => ut('Wrap width', (t) => (t.wrap = v)), 'Wrap width (% of the frame)') : null,
      (T.wrap ?? 90) > 0 ? h('span.small.muted', `${T.wrap ?? 90}%`) : null,
      h('button.btn.small', { title: 'Wrap the text so it fits inside the photo under it', onclick: () => fitWrapToPicture(c.id) }, '⧉ Fit photo'))) : null,
    field('Font', fontButton(T.font, (v) => ut('Font', (t) => (t.font = v)), T.content)),
    field('Size / weight', h('div.row', numInput(T.size, (v) => ut('Font size', (t) => (t.size = clamp(v, 6, 600))), { step: 1 }), selectEl({ 400: 'Regular', 500: 'Medium', 600: 'Semi', 700: 'Bold', 800: 'Extra', 900: 'Black' }, String(T.weight), (v) => ut('Weight', (t) => (t.weight = Number(v)))))),
    field('Color', h('div.row', colorInput(T.color, (v) => ut('Text color', (t) => (t.color = v))), checkbox('Italic', T.italic, (v) => ut('Italic', (t) => (t.italic = v))), selectEl({ left: 'Left', center: 'Center', right: 'Right' }, T.align, (v) => ut('Align', (t) => (t.align = v))))),
    c.type === 'text' ? field('Fill', h('div.row', selectEl({ solid: 'Solid color', mosaic: '🧩 Mosaic tiles' }, T.fill || 'solid', (v) => ut('Text fill', (t) => (t.fill = v))),
      T.fill === 'mosaic' ? selectEl(MOSAIC_PALETTE_NAMES, T.palette || 'fiesta', (v) => ut('Tile colors', (t) => (t.palette = v))) : null)) : null,
    c.type === 'text' && T.fill === 'mosaic' ? field('Tiles', h('div.row', rangeInput(Math.round((T.tileSize || 1) * 100), 40, 250, 5, (v) => ut('Tile size', (t) => (t.tileSize = v / 100)), 'Tile size'), h('button.btn.small', { title: 'New random tile pattern', onclick: () => ut('Shuffle tiles', (t) => (t.seed = 1 + Math.floor(Math.random() * 99999))) }, '🎲 Shuffle'))) : null,
    c.type === 'text' ? field('Moving letters', h('div.row', selectEl(LETTER_MOTIONS, T.letters || 'none', (v) => ut('Moving letters', (t) => (t.letters = v))),
      T.fill === 'mosaic' ? selectEl(TILE_MOTIONS, T.motion || 'none', (v) => ut('Moving tiles', (t) => (t.motion = v))) : null)) : null,
    c.type === 'text' && ((T.letters && T.letters !== 'none') || (T.fill === 'mosaic' && T.motion && T.motion !== 'none')) ? field('Motion speed', rangeInput(Math.round((T.motionSpeed || 1) * 100), 20, 300, 10, (v) => ut('Motion speed', (t) => (t.motionSpeed = v / 100)), 'Motion speed')) : null,
    field('Stroke', h('div.row', colorInput(T.stroke, (v) => ut('Stroke color', (t) => (t.stroke = v))), numInput(T.strokeWidth, (v) => ut('Stroke width', (t) => (t.strokeWidth = clamp(v, 0, 40))), { step: 0.5 }))),
    field('Outline 2', h('div.row', colorInput(T.stroke2 || '#ff4d6d', (v) => ut('Outline 2 color', (t) => (t.stroke2 = v))), numInput(T.stroke2Width || 0, (v) => ut('Outline 2 width', (t) => (t.stroke2Width = clamp(v, 0, 40))), { step: 0.5 }))),
    c.type === 'text' && (T.fill || 'solid') !== 'mosaic' ? field('Gradient', h('div.row', checkbox('On', !!T.grad, (v) => ut('Gradient', (t) => (t.grad = v ? [t.color || '#ffffff', '#ffd43b'] : null))),
      T.grad ? T.grad.map((gc, i) => colorInput(gc, (v) => ut('Gradient color', (t) => { t.grad = [...t.grad]; t.grad[i] = v; }))) : null)) : null,
    field('3D depth', h('div.row', colorInput(T.extrudeColor || '#111111', (v) => ut('3D color', (t) => (t.extrudeColor = v))), rangeInput(T.extrude || 0, 0, 40, 1, (v) => ut('3D depth', (t) => (t.extrude = v)), '3D depth'))),
    field('Neon glow', h('div.row', checkbox('On', !!T.glow, (v) => ut('Neon glow', (t) => (t.glow = v))), T.glow ? colorInput(T.glowColor || T.color || '#22d3ee', (v) => ut('Glow color', (t) => (t.glowColor = v))) : null)),
    field('Background', h('div.row', colorInput(T.bg, (v) => ut('Background', (t) => (t.bg = v))), rangeInput(T.bgOpacity, 0, 100, 1, (v) => ut('Background opacity', (t) => (t.bgOpacity = v)), 'Background opacity'))),
    field('Shadow / glow', h('div.row', colorInput(T.shadowColor || '#000000', (v) => ut('Shadow color', (t) => (t.shadowColor = v))), rangeInput(T.shadow, 0, 80, 1, (v) => ut('Shadow', (t) => (t.shadow = v)), 'Shadow'))),
    field('Spacing', h('div.row', numInput(T.letterSpacing, (v) => ut('Letter spacing', (t) => (t.letterSpacing = v)), { step: 0.5 }), numInput(T.lineHeight, (v) => ut('Line height', (t) => (t.lineHeight = v)), { step: 0.05 }))),
    field('Animate in', selectEl(TEXT_ANIMS, T.animIn, (v) => ut('Animation in', (t) => (t.animIn = v)))),
    field('Animate out', selectEl(TEXT_ANIMS, T.animOut, (v) => ut('Animation out', (t) => (t.animOut = v)))),
    field('Anim duration', numInput(T.animDur, (v) => ut('Animation duration', (t) => (t.animDur = clamp(v, 0, 5))), { step: 0.05 })),
  ], { key: 'text' });
}

function captionPanel(c) {
  const C = c.caption; const uc = (label, fn) => { upd(label, (cl) => fn(cl.caption)); clearTextCache(c.id); };
  const list = h('div', { style: { maxHeight: '220px', overflow: 'auto', marginTop: '6px' } });
  C.words.forEach((w, i) => {
    list.appendChild(h('div.row', { style: { margin: '2px 0' } },
      h('span.faint.small', { style: { width: '42px', cursor: 'pointer' }, onclick: () => store.setTime(c.start + w.start) }, (c.start + w.start).toFixed(2)),
      textInput(w.text, (v) => uc('Edit caption word', (cc) => { if (v.trim()) cc.words[i].text = v; else cc.words.splice(i, 1); })),
      h('button.ibtn', { title: 'Delete word', onclick: () => uc('Delete caption word', (cc) => cc.words.splice(i, 1)) }, '✕')));
  });
  const fullText = textInput(C.words.map((w) => w.text).join(' '), (v) => uc('Rewrite captions', (cc) => {
    const nw = v.trim().split(/\s+/).filter(Boolean); if (!nw.length) return;
    const t0 = cc.words[0]?.start ?? 0, t1 = cc.words[cc.words.length - 1]?.end ?? c.duration;
    if (nw.length === cc.words.length) cc.words.forEach((w, i) => (w.text = nw[i]));
    else { const d = (t1 - t0) / nw.length; cc.words = nw.map((t, i) => ({ text: t, start: t0 + i * d, end: t0 + (i + 1) * d - 0.02 })); }
  }), { multiline: true, rows: 3 });
  return section(`Captions (${C.words.length} words)`, [
    field('Style', selectEl(CAPTION_STYLES, C.style, (v) => uc('Caption style', (cc) => (cc.style = v)))),
    field('Highlight', colorInput(C.highlight, (v) => uc('Highlight color', (cc) => (cc.highlight = v)))),
    C.style === 'keywords' ? field('Keywords', textInput((C.keywords || []).join(', '), (v) => uc('Caption keywords', (cc) => { cc.keywords = v.split(/[,;]+/).map((x) => x.trim()).filter(Boolean); }), { placeholder: 'Always highlight, e.g. FluxCut, free' })) : null,
    field('Words / line', numInput(C.maxWords, (v) => uc('Words per line', (cc) => (cc.maxWords = clamp(Math.round(v), 1, 12))), { step: 1 })),
    h('div.small.muted', { style: { marginTop: '6px' } }, 'Full text (word timings are kept when the word count matches):'), fullText, list,
  ], { key: 'captions' });
}

function shapePanel(c) {
  const S = c.shape; const us = (label, fn) => { upd(label, (cl) => fn(cl.shape)); clearTextCache(c.id); };
  if (S.kind === 'theme') return section('🎨 Theme layer', [
    field('Theme', selectEl(Object.fromEntries(Object.entries(THEMES).map(([k, t]) => [k, `${t.emoji} ${t.name}`])), S.theme, (v) => us('Theme', (s) => (s.theme = v)))),
    field('Layer', selectEl({ bg: '🖼 Background (behind)', overlay: '✨ Overlay (decorations on top)' }, S.part, (v) => us('Theme layer', (s) => (s.part = v)))),
    h('div.small.muted', 'Tip: set its length in ⏱ Duration, or drag its edges on the timeline. Overlays are see-through, so your photos show underneath.'),
  ], { key: 'shape' });
  if (GENERATOR_KINDS[S.kind]) return section(`📊 ${GENERATOR_KINDS[S.kind]}`, [
    S.kind === 'visualizer' ? field('Style', selectEl({ bars: 'Bars', mirror: 'Mirrored bars', circle: 'Circle', wave: 'Waveform' }, S.style || 'bars', (v) => us('Visualizer style', (s) => (s.style = v)))) : null,
    S.kind === 'visualizer' ? field('Bars', numInput(S.bars || 48, (v) => us('Bars', (s) => (s.bars = clamp(Math.round(v), 4, 160))), { step: 1 })) : null,
    S.kind === 'visualizer' ? field('Sound', selectEl({ '': 'Auto (music under it)', ...Object.fromEntries(Object.values(store.project.clips).filter((x) => x.type === 'audio' || (x.type === 'video' && store.project.assets[x.assetId]?.hasAudio)).map((x) => [x.id, x.name || 'clip'])) }, S.audioClip || '', (v) => us('Visualizer sound', (s) => (s.audioClip = v || null)))) : null,
    S.kind === 'countdown' ? field('Counts', selectEl({ down: 'Down to zero', up: 'Up (timer)' }, S.up ? 'up' : 'down', (v) => us('Count direction', (s) => (s.up = v === 'up')))) : null,
    S.kind === 'countdown' ? field(S.up ? 'Stops at (s)' : 'From (s)', numInput(S.from ?? Math.round(c.duration), (v) => us('Countdown from', (s) => (s.from = clamp(v, 0, 359999))), { step: 1, min: 0 })) : null,
    S.kind === 'countdown' ? field('Format', selectEl({ seconds: '10', mmss: '0:10', hhmmss: '00:00:10', tenths: '9.5' }, S.style || 'mmss', (v) => us('Countdown format', (s) => (s.style = v)))) : null,
    S.kind === 'countdown' ? checkbox('Ring around it', !!S.ring, (v) => us('Countdown ring', (s) => (s.ring = v))) : null,
    S.kind === 'progress' ? field('Style', selectEl({ bar: 'Bar', pill: 'Rounded', circle: 'Circle' }, S.style || 'bar', (v) => us('Progress style', (s) => (s.style = v)))) : null,
    field('Size', h('div.row', numInput(S.w, (v) => us('Width', (s) => (s.w = clamp(v, 4, 4000))), { step: 1 }), '×', numInput(S.h, (v) => us('Height', (s) => (s.h = clamp(v, 4, 4000))), { step: 1 }))),
    field('Colour', colorInput(S.fill, (v) => us('Colour', (s) => (s.fill = v)))),
    S.kind === 'countdown' ? field('Outline', h('div.row', colorInput(S.stroke, (v) => us('Outline', (s) => (s.stroke = v))), numInput(S.strokeWidth || 0, (v) => us('Outline width', (s) => (s.strokeWidth = clamp(v, 0, 40))), { step: 1 }))) : null,
    h('div.small.muted', S.kind === 'progress' ? 'Fills from start to end of the clip: stretch the clip to the video length.' : S.kind === 'countdown' ? 'Counts in real seconds from the start of the clip.' : 'Moves with the music under it (or the sound you pick).'),
  ], { key: 'shape' });
  return section('Shape / Sticker', [
    field('Kind', selectEl({ rect: 'Rectangle', ellipse: 'Ellipse', triangle: 'Triangle', star: 'Star', arrow: 'Arrow', mosaic: '🧩 Mosaic tiles', sticker: 'Sticker (emoji)' }, S.kind, (v) => us('Shape kind', (s) => (s.kind = v)))),
    S.kind === 'mosaic' ? field('Tiles', h('div.row', selectEl(MOSAIC_PALETTE_NAMES, S.palette || 'fiesta', (v) => us('Tile colors', (s) => (s.palette = v))), numInput(S.tile || 90, (v) => us('Tile size', (s) => (s.tile = clamp(v, 10, 600))), { step: 5 }), h('button.btn.small', { title: 'New random tile pattern', onclick: () => us('Shuffle tiles', (s) => (s.seed = 1 + Math.floor(Math.random() * 99999))) }, '🎲'))) : null,
    S.kind === 'mosaic' ? field('Moving tiles', h('div.row', selectEl({ none: 'Still', scroll: 'Scroll sideways', shuffle: 'Shuffle colors' }, S.motion || 'none', (v) => us('Moving tiles', (s) => (s.motion = v))), numInput(S.speed || 1, (v) => us('Tile speed', (s) => (s.speed = clamp(v, 0.1, 5))), { step: 0.1 }))) : null,
    S.kind === 'sticker' ? field('Emoji', textInput(S.emoji, (v) => us('Sticker', (s) => (s.emoji = v || '⭐')))) : null,
    field('Size', h('div.row', numInput(S.w, (v) => us('Width', (s) => (s.w = clamp(v, 4, 4000))), { step: 1 }), '×', numInput(S.h, (v) => us('Height', (s) => (s.h = clamp(v, 4, 4000))), { step: 1 }))),
    S.kind !== 'sticker' && S.kind !== 'mosaic' ? field('Fill', colorInput(S.fill, (v) => us('Fill', (s) => (s.fill = v)))) : null,
    S.kind !== 'sticker' ? field('Stroke', h('div.row', colorInput(S.stroke, (v) => us('Stroke', (s) => (s.stroke = v))), numInput(S.strokeWidth, (v) => us('Stroke width', (s) => (s.strokeWidth = clamp(v, 0, 100))), { step: 1 }))) : null,
    S.kind === 'rect' ? field('Corner radius', numInput(S.radius, (v) => us('Radius', (s) => (s.radius = clamp(v, 0, 1000))), { step: 1 })) : null,
  ], { key: 'shape' });
}

function transitionPanel(c) {
  const tr = c.transitionIn;
  return section('Transition In', [
    field('Type', selectEl({ '': 'None', ...TRANSITIONS }, tr?.type || '', (v) => ops.setTransition(v || null, tr?.duration || 0.6, [c.id]))),
    tr ? field('Duration (s)', numInput(tr.duration, (v) => upd('Transition duration', (cl) => (cl.transitionIn.duration = clamp(v, 0.05, Math.min(5, cl.duration)))), { step: 0.05 })) : null,
    h('div.small.faint', 'Centered on the cut with the previous clip on this track. Audio clips get a constant-power crossfade.'),
  ], { key: 'transition' });
}

// ── voice changer (CapCut-style voice filters) ─────────────────────────
function voiceFxControls(A, ua) {
  const cur = A.vfx || '';
  const btn = (k, label) => h('button.btn.small' + (cur === k ? '.on' : ''), { onclick: () => ua(k ? `Voice changer: ${VOICE_FX[k].label}` : 'Voice changer off', (a) => { a.vfx = k || null; }) }, label);
  return h('div.voice-box', h('div.small', { style: { margin: '8px 0 4px' } }, h('b', '🎭 Voice changer'), h('span.muted', ' · press play to hear it')),
    h('div.row.wrap', { style: { gap: '4px' } }, btn('', 'Original'), Object.entries(VOICE_FX).map(([k, v]) => btn(k, v.label))));
}

// ── voice cleanup (per clip) ─────────────────────────────────────────
function voiceControls(A, ua, clipId) {
  const V = A.voice || {}; const on = !!V.enabled;
  const preset = selectEl({ custom: 'Preset…', ...Object.fromEntries(Object.entries(VOICE_PRESETS).filter(([k]) => k !== 'off').map(([k, v]) => [k, v.label])) }, 'custom', (k) => { if (k !== 'custom') ua('Voice preset', (a) => (a.voice = structuredClone(VOICE_PRESETS[k].v))); });
  const sl = (key, label, min, max, step, def) => field(label, h('div.row', rangeInput(V[key] ?? def, min, max, step, (v) => ua(`Voice ${label}`, (a) => { a.voice = { enabled: true, ...(a.voice || {}), [key]: v }; }), `Voice ${label}`), h('span.small.muted', String(V[key] ?? def))));
  return h('div.voice-box', h('div.row', checkbox('🎙 Voice cleanup', on, (v) => ua('Voice cleanup', (a) => { a.voice = v ? { ...(VOICE_PRESETS.natural.v), ...(a.voice || {}), enabled: true } : { ...(a.voice || {}), enabled: false }; })), preset),
    h('div.row.wrap', { style: { gap: '4px', margin: '4px 0' } },
      h('button.btn.small.primary', { title: 'AI noise removal + voice polish + loudness level, in one click (on this device)', onclick: () => { const id = clipId || cid(); if (id) import('./clipToolbar.js').then((m) => m.runStudio(id, A.studio?.preset || 'podcast')); } }, '✨ Studio Sound'),
      A.studio ? h('span.small.muted', `on: ${A.studio.preset}, ${A.studio.gain >= 0 ? '+' : ''}${A.studio.gain} dB`) : h('span.small.faint', 'Makes a voice sound studio-recorded')),
    on ? h('div', sl('hp', 'Low cut (Hz)', 20, 200, 5, 80), sl('deess', 'De-esser', 0, 100, 1, 50), sl('warmth', 'Warmth (dB)', -6, 6, 0.5, 1), sl('presence', 'Presence (dB)', -6, 8, 0.5, 3), sl('comp', 'Leveler', 0, 100, 1, 50)) : null);
}

// ── redaction regions ────────────────────────────────────────────────
function redactRegions(c, fx, upFx) {
  const regs = fx.data.regions || []; const st = srcTime(c, clamp(store.ui.time - c.start, 0, c.duration));
  const pct = (v) => Math.round(v * 1000) / 10;
  const num = (rg, key, label) => h('label.small', label, numInput(pct(rg[key]), (v) => upFx('Edit region', (f) => { const r = f.data.regions.find((x) => x.id === rg.id); if (r) r[key] = clamp(v / 100, 0, 1); }), { step: 0.5, width: '52px' }));
  const tnum = (rg, key, label) => h('label.small', label, numInput(Math.round(rg[key] * 10) / 10, (v) => upFx('Edit region time', (f) => { const r = f.data.regions.find((x) => x.id === rg.id); if (r) r[key] = Math.max(0, v); }), { step: 0.1, width: '60px' }));
  return h('div.redact-box',
    field('Mode', selectEl({ pixelate: 'Pixelate', blur: 'Blur', black: 'Black box' }, fx.data.mode || 'pixelate', (v) => upFx('Redact mode', (f) => (f.data.mode = v)))),
    h('div.small.muted', `${regs.length} region(s) · times are in source seconds (now ${st.toFixed(1)}s)`),
    h('div.redact-list', regs.map((rg) => h('div.redact-reg' + (st >= rg.t0 && st <= rg.t1 ? '.on' : ''),
      h('div.row', h('b.small.grow', rg.label || 'Region'), h('button.ibtn', { title: 'Jump to start', onclick: () => store.setTime(c.start + (rg.t0 - c.in) / Math.max(0.01, c.props.speed.v)) }, '▶'), h('button.ibtn', { title: 'Delete', onclick: () => upFx('Delete region', (f) => (f.data.regions = f.data.regions.filter((x) => x.id !== rg.id))) }, '✕')),
      h('div.row.wrap', num(rg, 'x', 'X%'), num(rg, 'y', 'Y%'), num(rg, 'w', 'W%'), num(rg, 'h', 'H%')),
      h('div.row.wrap', tnum(rg, 't0', 'from'), tnum(rg, 't1', 'to'))))),
    h('div.row', h('button.btn.small', { onclick: () => upFx('Add region', (f) => { (f.data.regions ||= []).push({ id: uid('rg'), t0: Math.max(0, st - 1), t1: st + 3, x: 0.4, y: 0.45, w: 0.2, h: 0.1, label: 'Manual' }); }) }, '+ Region at playhead'),
      h('button.btn.small', { onclick: () => upFx('Extend regions', (f) => { for (const r of f.data.regions || []) { r.t0 = c.in; r.t1 = c.in + 1e6; } }) }, 'Whole clip')));
}
