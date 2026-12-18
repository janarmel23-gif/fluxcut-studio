// Floating clip toolbar (v2): appears over the program monitor when a clip is selected, like the
// context toolbar of modern editors. Split, ripple-trim to the playhead, volume / mute / fades, speed,
// punch-in, 3D, copy transition to every cut, detach audio, duplicate and delete: the everyday edits
// in one place, each an ordinary undoable edit. Slider drags are one undo step.
import { h, clamp } from '../core/util.js';
import { store } from '../core/store.js';
import { val, setVal } from '../core/keyframes.js';
import { clipEnd, isVisual } from '../core/model.js';
import * as ops from '../core/ops.js';
import { toast } from './common.js';
import { icon, iconBtn } from './icons.js';
import { has3D, PRESETS_3D } from '../core/space3d.js';
import { setMagicStrength, removeMagic } from '../core/magicPlan.js';
import { FRAME_SHAPES, setFrameShape, fillFrame, DEVICES, setDevice } from '../core/frames.js';
import { runtime } from '../engine/media.js';

// heavy tools load on first use
const task = (label, fn) => import('./aiDialogs.js').then((m) => m.runTask(label, fn));
const magicMod = () => import('../ai/magicEnhance.js');
const studioMod = () => import('../ai/studioSound.js');
/** ✨ Magic Enhance a clip (shows what it did). */
export const runMagic = (clipId, strength = 100) => task('✨ Magic Enhance', async ({ log, progress }) => {
  log('Looking at light, noise and detail…'); progress(0.2);
  const plan = await (await magicMod()).magicEnhance(clipId, { strength });
  log('✓ ' + plan.report.join(' · ')); toast('✨ ' + plan.report.join(' · '), 'ok', 7000); return plan;
});
export const runMagicAll = () => task('✨ Magic Enhance all clips', async ({ log, progress, signal }) => {
  const r = await (await magicMod()).magicEnhanceAll(null, { onProgress: (f, m) => { progress(f); log(m); }, signal });
  log(`✓ Enhanced ${r.done} of ${r.total} clips${r.failed ? ` (${r.failed} could not be read)` : ''}`); return r;
});
/** ✨ Studio Sound on a clip with a voice. */
export const runStudio = (clipId, preset = 'podcast') => task('✨ Studio Sound', async ({ log, progress }) => (await studioMod()).studioSound(clipId, { preset, log, onProgress: progress }));

let bar, pop = null, popKey = null, busy = false, splitBtns = [], onToggle = () => {}, shown = false;
const builders = {};

/** Height the viewer keeps free at the top so the toolbar never covers the picture. */
export const toolbarSpace = () => (shown ? (document.body.classList.contains('mobile') ? 44 : 48) : 0);

/** @param {HTMLElement} stage @param {() => void} [toggled] called when the toolbar shows or hides (the viewer re-fits) */
export function initClipToolbar(stage, toggled) {
  if (toggled) onToggle = toggled;
  bar = h('div.ctb.hidden', { role: 'toolbar', 'aria-label': 'Clip tools' });
  // clicks and wheel on the toolbar must not reach the viewer (gizmo drags, zoom, deselect)
  for (const ev of ['pointerdown', 'dblclick', 'wheel']) bar.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });
  stage.appendChild(bar);
  const refresh = () => { if (!busy) render(); };
  store.on('selection', () => { closePop(); render(); });
  store.on('history', refresh);
  store.on('project', (e) => { if (e?.reset) refresh(); });
  store.on('ui', (patch) => { if (patch && 'workspace' in patch) render(); });
  store.on('time', () => { updateTimeState(); });
  document.addEventListener('pointerdown', (e) => { const t = /** @type {Node} */ (e.target); if (pop && !bar.contains(t) && !pop.contains(t)) closePop(); });
  render();
}

const sep = () => h('span.ctb-sep');
const fmtDb = (db) => (db <= -59.9 ? '−∞ dB' : `${db > 0 ? '+' : ''}${(Math.round(db * 10) / 10).toFixed(1)} dB`);
const underPlayhead = (c, t = store.ui.time) => c.start < t - 1e-3 && clipEnd(c) > t + 1e-3;

function render() {
  if (!bar) return;
  const c = store.primaryClip, sel = store.selectedClips;
  const show = !!c && store.ui.workspace !== 'image';
  bar.classList.toggle('hidden', !show);
  if (show !== shown) { shown = show; onToggle(); }
  splitBtns = [];
  if (!show) { closePop(); bar.replaceChildren(); return; }
  const p = store.project, t = store.ui.time;
  const sound = ops.soundClips();
  const visual = isVisual(c) && c.type !== 'adjustment';
  const pic = c.type === 'video' || c.type === 'image' || c.type === 'multicam';
  const items = [h('span.ctb-name', { title: c.name }, sel.length > 1 ? `${sel.length} clips` : c.name), sep()];

  // everyday tools stay on the bar; the rest live in More ⋯ (v2.5), so the bar fits a normal viewer
  const split = iconBtn('scissors', 'Split at the playhead (Ctrl+K)', () => ops.splitAt(store.ui.time, false), 'Split');
  splitBtns = [split];
  items.push(split);
  builders.frame = framePop; builders['3d'] = pop3d;
  if (c.frame?.placeholder) { const b = popBtn('frame', 'frame', 'Fill this frame with a photo or video', 'Fill', framePop); b.classList.add('magic'); items.push(sep(), b); }
  else if ((c.type === 'video' || c.type === 'image') && p.assets[c.assetId]) {
    const b = popBtn('enhance', 'sparkle', 'Magic Enhance: fix light, noise and blur in one click', c.magic ? 'Enhanced' : 'Enhance', enhancePop);
    b.classList.add(c.magic ? 'on' : 'magic'); items.push(sep(), b);
  }
  if (sound.length) {
    const s0 = sound[0], db = val(s0.props.volume, clamp(t - s0.start, 0, s0.duration));
    items.push(sep(), popBtn('volume', s0.audio.muted ? 'mute' : 'volume', 'Volume, mute and fades', s0.audio.muted ? 'Muted' : fmtDb(db), volumePop));
  }
  if (c.type === 'video' || c.type === 'audio') items.push(popBtn('speed', 'speed', 'Speed', `${Math.round(val(c.props.speed, 0) * 100) / 100}×`, speedPop));
  if (visual) { const b = popBtn('animate', 'play', 'Animate: record a path by dragging, or pick an entrance / exit / loop', 'Animate', animatePop); if (c.props.x.k.length || c.props.y.k.length || c.effects.some((f) => f.type === 'animIn' || f.type === 'animOut' || f.type === 'combo')) b.classList.add('on'); items.push(b); }
  if (c.type === 'text') items.push(iconBtn('sparkle', 'Magic Write: let AI write or rewrite this text', () => import('./canvaTools.js').then((m) => m.openMagicWrite()), 'Write'));
  if (c.type === 'shape' && c.shape?.kind === 'drawing') items.push(iconBtn('frame', 'Draw more on this drawing', () => import('./drawTool.js').then((m) => m.openDraw()), '✏ Draw'));
  if (c.type === 'shape' && c.shape?.kind === 'chart') items.push(iconBtn('chart', 'Edit the chart: type, numbers, colours', () => import('./chartDialog.js').then((m) => m.openChartDialog(c.id)), 'Edit chart'));
  // More ⋯
  const more = [
    { ic: 'trimStart', label: 'Trim start to playhead', kbd: 'Q', run: () => { if (!ops.trimToPlayhead('start')) toast('Put the playhead inside a clip first'); } },
    { ic: 'trimEnd', label: 'Trim end to playhead', kbd: 'W', run: () => { if (!ops.trimToPlayhead('end')) toast('Put the playhead inside a clip first'); } },
  ];
  if (c.frame || c.type === 'video' || c.type === 'image') more.push({ ic: 'frame', label: c.frame?.device ? 'Frame & mockup…' : 'Frame, shape & mockup…', pop: 'frame', on: !!c.frame && !c.frame.placeholder });
  if (visual) more.push({ ic: 'cube', label: '3D…', pop: '3d', on: has3D(c) });
  if (pic) more.push({ ic: 'zoomIn', label: c.punch ? 'Punch out' : 'Punch in (115 %)', kbd: 'Alt+Z', run: () => ops.punchIn(), on: !!c.punch });
  if (c.transitionIn) more.push({ ic: 'transition', label: `Put this transition on every cut`, run: () => { const n = ops.transitionToAll(); toast(n > 0 ? `Transition added to ${n} cut${n === 1 ? '' : 's'}` : 'No other cuts found', n > 0 ? 'ok' : ''); } });
  if (c.type === 'video' && !c.audio.detached && p.assets[c.assetId]?.hasAudio) more.push({ ic: 'unlink', label: 'Detach audio', kbd: 'Ctrl+Shift+D', run: () => toast(ops.detachAudio() ? 'Audio detached' : 'This clip has no sound') });
  more.push({ ic: 'copy', label: 'Duplicate', kbd: 'Ctrl+D', run: () => ops.duplicate() });
  const mb = popBtn('more', 'more', 'More tools: trim to playhead, frame & mockup, 3D, punch in, detach audio, duplicate', 'More', () => morePop(more));
  if (more.some((m) => m.on)) mb.classList.add('dot');
  items.push(sep(), mb,
    iconBtn('trash', 'Delete (Del). Shift+click: ripple delete (close the gap)', (e) => ops.deleteSelected(e.shiftKey)),
    iconBtn('close', 'Deselect (Esc)', () => store.clearSelection()));
  bar.replaceChildren(...items);
  if (popKey) { const k = popKey; popKey = null; pop = null; openPop(k); }
  updateTimeState();
}

function updateTimeState() {
  if (!splitBtns.length) return;
  const any = store.selectedClips.some((c) => underPlayhead(c)) || Object.values(store.project.clips).some((c) => underPlayhead(c));
  for (const b of splitBtns) b.disabled = !any;
}

// ── popovers ─────────────────────────────────────────────────────────
function popBtn(key, ic, title, label, build) {
  builders[key] = build;
  const b = h('button.ctb-btn.has-pop', { title, 'aria-label': title, 'aria-haspopup': 'true', 'data-pop': key, onclick: () => (popKey === key ? closePop() : openPop(key)) }, icon(ic), h('span', label), h('i.ctb-caret'));
  return b;
}
function openPop(key) {
  closePop();
  // tools from More ⋯ open under the More button
  const btn = bar.querySelector(`[data-pop="${key}"]`) || bar.querySelector('[data-pop="more"]'); if (!btn || !builders[key]) return;
  const c = store.primaryClip; if (!c) return;
  popKey = key; btn.classList.add('open');
  // the popover lives on the stage (not inside the bar), so a scrolling bar on phones can't clip it
  pop = h('div.ctb-pop', { role: 'dialog', 'aria-label': btn.title }, builders[key](c));
  for (const ev of ['pointerdown', 'dblclick', 'wheel']) pop.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });
  const stage = /** @type {HTMLElement} */ (bar.parentElement); stage.appendChild(pop);
  const sr = stage.getBoundingClientRect(), br = btn.getBoundingClientRect();
  pop.style.left = clamp(br.left - sr.left + br.width / 2 - pop.offsetWidth / 2, 6, Math.max(6, sr.width - pop.offsetWidth - 6)) + 'px';
  pop.style.top = (br.bottom - sr.top + 8) + 'px';
}
function closePop() {
  pop?.remove(); pop = null; popKey = null;
  bar?.querySelectorAll('.ctb-btn.open').forEach((b) => b.classList.remove('open'));
}

/** Range + value readout; a drag is one undo step. */
function slider(label, min, max, step, value, onSet, fmt, gestureLabel) {
  const out = h('span.ctb-val', fmt(value));
  const r = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), 'aria-label': label });
  r.value = String(value);
  r.addEventListener('pointerdown', () => { busy = true; store.beginGesture(gestureLabel); });
  r.addEventListener('input', () => { onSet(Number(r.value)); out.textContent = fmt(Number(r.value)); });
  const end = () => { if (!busy) return; busy = false; store.endGesture(); render(); };
  r.addEventListener('pointerup', end); r.addEventListener('change', end); r.addEventListener('pointercancel', end);
  return h('div.ctb-row', h('label', label), r, out);
}
const chips = (label, opts, cur, onPick) => h('div.ctb-row', h('label', label), h('div.ctb-chips', opts.map(([v, txt]) => h('button.ctb-chip' + (Math.abs(v - cur) < 1e-3 ? '.on' : ''), { onclick: () => onPick(v) }, txt))));

function volumePop() {
  const s0 = ops.soundClips()[0]; if (!s0) return h('div', 'No sound in the selection');
  const lt = clamp(store.ui.time - s0.start, 0, s0.duration), db = val(s0.props.volume, lt);
  const keyed = s0.props.volume.k.length > 0;
  return [
    h('div.ctb-pop-hd', icon('volume'), h('b', 'Audio'), h('span.faint', keyed ? 'keyframed: sets a key at the playhead' : '')),
    slider('Volume', -60, 12, 0.5, clamp(db, -60, 12), (v) => ops.setVolume(v, undefined, 'Volume'), fmtDb, 'Volume'),
    h('div.ctb-row', h('label', ''), h('div.ctb-chips',
      h('button.ctb-chip', { onclick: () => ops.setVolume(-6) }, '−6 dB'),
      h('button.ctb-chip' + (Math.abs(db) < 0.05 ? '.on' : ''), { onclick: () => ops.setVolume(0, undefined, 'Reset volume') }, '0 dB'),
      h('button.ctb-chip', { onclick: () => ops.setVolume(6) }, '+6 dB'),
      h('button.ctb-chip' + (s0.audio.muted ? '.on' : ''), { onclick: () => ops.setMuted(!s0.audio.muted) }, s0.audio.muted ? 'Unmute' : 'Mute'))),
    chips('Fade in', [[0, 'Off'], [0.5, '0.5 s'], [1, '1 s'], [2, '2 s']], s0.audio.fadeIn || 0, (v) => ops.setFade('in', v)),
    chips('Fade out', [[0, 'Off'], [0.5, '0.5 s'], [1, '1 s'], [2, '2 s']], s0.audio.fadeOut || 0, (v) => ops.setFade('out', v)),
    h('div.ctb-row', h('label', 'Studio'), h('div.ctb-chips', Object.entries({ natural: 'Natural', podcast: 'Podcast', voiceover: 'Voice-over' }).map(([k, n]) => h('button.ctb-chip' + (s0.audio.studio?.preset === k ? '.on' : ''), { title: `✨ Studio Sound (${n}): AI noise removal, voice polish and level, on this device`, onclick: () => { closePop(); runStudio(s0.id, k); } }, '✨ ' + n)))),
    s0.audio.studio ? h('div.ctb-hint', `Studio Sound is on: ${s0.audio.studio.preset}, level ${s0.audio.studio.gain >= 0 ? '+' : ''}${s0.audio.studio.gain} dB${s0.audio.studio.lufs != null ? ` (voice was ${s0.audio.studio.lufs} LUFS)` : ''}. Fine-tune in Inspector › Voice cleanup.`) : null,
    h('div.ctb-hint', 'Cut sound with Split (Ctrl+K) or the razor (C). In the timeline, drag the line on a clip to change its volume over time, and the corner handles to fade.'),
  ];
}

function enhancePop(c) {
  const m = c.magic;
  if (!m) return [
    h('div.ctb-pop-hd', icon('sparkle'), h('b', 'Magic Enhance'), h('span.faint', 'on this device')),
    h('div.ctb-hint', { style: { borderTop: 0, paddingTop: 0 } }, 'Looks at this clip and fixes what it finds: dark or low-light shots, white balance, noise and grain, blur and blocky low-resolution video. Everything it adds is an ordinary effect you can change.'),
    h('div.ctb-chips', h('button.ctb-chip.on', { onclick: () => { closePop(); runMagic(c.id); } }, '✨ Enhance this clip'), h('button.ctb-chip', { title: 'Every video and photo clip in the project', onclick: () => { closePop(); runMagicAll(); } }, 'Enhance all clips')),
  ];
  return [
    h('div.ctb-pop-hd', icon('sparkle'), h('b', 'Magic Enhance'), h('span.faint', m.plan.level ? `noise: ${m.plan.level}` : '')),
    h('ul.ctb-report', (m.report || []).map((r) => h('li', r))),
    slider('Strength', 0, 150, 5, m.strength ?? 100, (v) => setMagicStrength(c.id, v), (v) => `${Math.round(v)} %`, 'Magic Enhance strength'),
    h('div.ctb-chips',
      h('button.ctb-chip' + (store.ui.compare ? '.on' : ''), { title: 'Before / after split in the viewer (Shift+C). Drag the line.', onclick: () => { store.setUI({ compare: !store.ui.compare }); render(); } }, 'Before / after'),
      h('button.ctb-chip', { title: 'Look at the clip again (after a trim or a change of shot)', onclick: () => { closePop(); runMagic(c.id, m.strength ?? 100); } }, '↻ Check again'),
      h('button.ctb-chip', { title: 'Still soft? AI redraws the detail (Swin2SR). Slower; videos up to 15 s', onclick: () => { closePop(); import('./inspectorPro.js').then((x) => x.aiUpscale(c.id, 2)); } }, '🔍 AI upscale 2×'),
      h('button.ctb-chip', { onclick: () => { removeMagic(c.id); } }, 'Remove')),
  ];
}

/** Photos and videos of the project as small buttons (to fill or replace a frame). */
function mediaPicks(c) {
  const list = Object.values(store.project.assets).filter((a) => (a.kind === 'image' || a.kind === 'video') && !a.internal);
  if (!list.length) return h('div.ctb-hint', { style: { borderTop: 0 } }, 'Import photos or videos first (Media panel), or drag one from the media bin onto the frame.');
  return h('div.ctb-media', list.slice(0, 24).map((a) => {
    const r = runtime(a.id), src = r?.thumbs?.[0]?.c || r?.poster || r?.img, cv = h('canvas', { width: 64, height: 36 });
    if (src) { const x = cv.getContext('2d'), iw = src.width || src.naturalWidth, ih = src.height || src.naturalHeight, k = Math.max(64 / iw, 36 / ih); try { x.drawImage(src, (64 - iw * k) / 2, (36 - ih * k) / 2, iw * k, ih * k); } catch {} }
    return h('button.ctb-thumb' + (a.id === c.assetId ? '.on' : ''), { title: a.name, onclick: () => { fillFrame(c.id, a.id); } }, cv);
  }));
}
function framePop(c) {
  const F = c.frame;
  const setF = (k, v) => store.commit('Fit in frame', (p) => { const cl = p.clips[c.id]; if (cl?.frame) cl.frame[k] = v; });
  const shapes = h('div.ctb-chips', [...Object.entries(FRAME_SHAPES), ...(F && !F.placeholder ? [['none', 'No frame']] : [])].map(([k, n]) => h('button.ctb-chip' + (F?.shape === k ? '.on' : ''), { onclick: () => setFrameShape(c.id, k) }, n)));
  if (F?.placeholder) return [h('div.ctb-pop-hd', icon('frame'), h('b', 'Fill this frame')), mediaPicks(c), h('div.ctb-row', h('label', 'Shape'), shapes), h('div.ctb-hint', 'Tip: drag a photo or video from the media bin straight onto the frame.')];
  return [
    h('div.ctb-pop-hd', icon('frame'), h('b', 'Frame'), h('span.faint', F ? 'the picture stays inside the shape' : 'put this clip in a shape')),
    h('div.ctb-row', h('label', 'Shape'), shapes),
    F ? slider('Zoom', 100, 300, 1, Math.round((F.iz || 1) * 100), (v) => setF('iz', v / 100), (v) => `${Math.round(v)} %`, 'Zoom in frame') : null,
    F ? slider('Slide ↔', -100, 100, 1, Math.round((F.ix || 0) * 100), (v) => setF('ix', v / 100), (v) => String(Math.round(v)), 'Slide in frame') : null,
    F ? slider('Slide ↕', -100, 100, 1, Math.round((F.iy || 0) * 100), (v) => setF('iy', v / 100), (v) => String(Math.round(v)), 'Slide in frame') : null,
    F ? h('div.ctb-row', h('label', 'Replace'), mediaPicks(c)) : null,
    h('div.ctb-row', h('label', 'Mockup'), h('div.ctb-chips', ...Object.entries(DEVICES).map(([k, d]) => h('button.ctb-chip' + (F?.device === k ? '.on' : ''), { title: `Show it in a ${d.name.toLowerCase()}`, onclick: () => setDevice(c.id, k, { color: F?.deviceColor || 'dark' }) }, d.name)),
      F?.device ? h('button.ctb-chip', { onclick: () => setDevice(c.id, F.device, { color: F.deviceColor === 'light' ? 'dark' : 'light' }) }, F.deviceColor === 'light' ? 'Dark body' : 'Light body') : null,
      F?.device ? h('button.ctb-chip', { onclick: () => setDevice(c.id, null) }, 'No device') : null)),
    h('div.ctb-hint', 'Drag the corners on the picture to resize the frame. Zoom first, then slide, to choose the part that shows.'),
  ];
}

function animatePop(c) {
  const keyed = c.props.x.k.length || c.props.y.k.length;
  const anim = (kind, style) => ops.setAnim(kind, style);
  const cur = (kind) => c.effects.find((f) => f.type === kind)?.data?.style;
  const row = (label, kind, list) => h('div.ctb-row', h('label', label), h('div.ctb-chips', list.map(([k, n]) => h('button.ctb-chip' + (cur(kind) === k ? '.on' : ''), { onclick: () => anim(kind, cur(kind) === k ? null : k) }, n))));
  return [
    h('div.ctb-pop-hd', icon('play'), h('b', 'Animate')),
    h('button.ctb-big', { title: 'Then drag the layer on the picture: the video plays and its path and speed are recorded', onclick: () => { closePop(); import('./viewer.js').then((m) => { if (m.armMotionRecord(c.id)) toast('🎬 Now drag the layer on the picture. The video plays while you drag; let go to finish', '', 4500); }); } }, '🎬 Create an Animation: drag to record a path'),
    keyed ? h('div.ctb-chips', h('button.ctb-chip', { title: 'Remove the Position keyframes (the recorded path)', onclick: () => store.commit('Clear path', (p) => { const cl = p.clips[c.id]; const lt = clamp(store.ui.time - cl.start, 0, cl.duration); for (const k of ['x', 'y']) cl.props[k] = { v: val(cl.props[k], lt), k: [] }; }) }, 'Clear the path')) : null,
    row('In', 'animIn', [['fade', 'Fade'], ['rise', 'Rise'], ['pop', 'Pop'], ['slideLeft', 'Pan'], ['blur', 'Blur'], ['zoomIn', 'Zoom']]),
    row('Out', 'animOut', [['fade', 'Fade'], ['drop', 'Drop'], ['zoomOut', 'Zoom'], ['blur', 'Blur']]),
    row('Loop', 'combo', [['breathe', 'Breathe'], ['hover', 'Drift'], ['wobble', 'Wiggle'], ['heartbeat', 'Pulse'], ['spinLoop', 'Rotate'], ['float3d', '3D float']]),
    h('div.ctb-hint', 'Shift while recording keeps the path straight. All moves and timings show as keyframes you can edit.'),
  ];
}

/** More ⋯: the less frequent tools as a menu (items with pop open their own popover). */
function morePop(items) {
  return h('div.ctb-menu', { role: 'menu' }, items.map((m) => h('button.ctb-mi' + (m.on ? '.on' : ''), { role: 'menuitem', onclick: () => { if (m.pop) openPop(m.pop); else { closePop(); m.run(); } } },
    icon(m.ic), h('span', m.label), m.kbd ? h('kbd', m.kbd) : m.pop ? h('i.ctb-caret.r') : null)));
}

function speedPop(c) {
  const cur = val(c.props.speed, 0);
  const set = (s) => { for (const cl of store.selectedClips.filter((x) => x.type === 'video' || x.type === 'audio')) ops.setClipSpeed(cl, s); };
  return [
    h('div.ctb-pop-hd', icon('speed'), h('b', 'Speed')),
    chips('Slow', [[0.25, '0.25×'], [0.5, '0.5×'], [0.75, '0.75×']], cur, set),
    chips('Fast', [[1, '1×'], [1.5, '1.5×'], [2, '2×'], [4, '4×']], cur, set),
    c.type === 'video' ? chips('Frames', [[0, 'Repeat'], [1, 'Optical flow'], [2, 'Smooth motion']], c.frameBlend === 'smooth' ? 2 : c.frameBlend === 'optical' ? 1 : 0, (v) => store.commit('In-between frames', (p) => { for (const cl of store.selectedClips) if (p.clips[cl.id]?.type === 'video') p.clips[cl.id].frameBlend = v === 2 ? 'smooth' : v === 1 ? 'optical' : false; })) : null,
    h('div.ctb-hint', 'Optical flow draws real in-between frames for smooth slow motion. Smooth motion does it at any speed, so 24 or 30 fps footage plays smoothly in a 60 fps export. For a speed ramp, keyframe Speed in the Inspector.'),
  ];
}

function pop3d(c) {
  const lt = clamp(store.ui.time - c.start, 0, c.duration);
  const get = (k) => (c.props[k] ? val(c.props[k], lt) : 0);
  const set = (k, v) => store.commit(`3D ${k}`, (p) => {
    const cl = p.clips[c.id]; if (!cl) return;
    cl.props[k] ||= { v: 0, k: [] };
    if (cl.props[k].k.length) setVal(cl.props[k], clamp(store.ui.time - cl.start, 0, cl.duration), v); else cl.props[k].v = v;
  });
  const preset = (n, rx, ry, z) => store.commit(`3D: ${n}`, (p) => { const cl = p.clips[c.id]; if (!cl) return; cl.props.rotX = { v: rx, k: [] }; cl.props.rotY = { v: ry, k: [] }; cl.props.z = { v: z, k: [] }; });
  const deg = (v) => `${Math.round(v)}°`;
  return [
    h('div.ctb-pop-hd', icon('cube'), h('b', '3D'), h('span.faint', 'real perspective')),
    slider('Tilt (X)', -180, 180, 1, get('rotX'), (v) => set('rotX', v), deg, '3D tilt'),
    slider('Turn (Y)', -180, 180, 1, get('rotY'), (v) => set('rotY', v), deg, '3D turn'),
    slider('Depth (Z)', -1500, 5000, 10, get('z'), (v) => set('z', v), (v) => String(Math.round(v)), '3D depth'),
    h('div.ctb-row', h('label', 'Pose'), h('div.ctb-chips', PRESETS_3D.map(([n, rx, ry, z]) => h('button.ctb-chip', { onclick: () => preset(n, rx, ry, z) }, n)))),
    h('div.ctb-row', h('label', 'Animate'), h('div.ctb-chips',
      h('button.ctb-chip', { onclick: () => ops.setAnim('animIn', 'flipX') }, 'Flip in'),
      h('button.ctb-chip', { onclick: () => ops.setAnim('animIn', 'cubeTurn') }, 'Cube in'),
      h('button.ctb-chip', { onclick: () => ops.setAnim('animIn', 'zoom3d') }, 'Fly in'),
      h('button.ctb-chip', { onclick: () => ops.setAnim('combo', 'float3d') }, 'Float loop'),
      h('button.ctb-chip', { onclick: () => ops.setAnim('combo', 'orbit3d') }, 'Orbit loop'))),
    h('div.ctb-hint', 'More in Inspector › 🧊 3D (keyframes, camera lens) and Animation › 3D.'),
  ];
}
