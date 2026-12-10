// Pro editing panels (floating, non-modal so the timeline keeps working):
//  • Source monitor: preview any clip, mark In / Out, insert (,) / overwrite (.) / replace / append onto the
//    targeted V and A tracks, make subclips, and match frame (Shift+F) from the timeline
//  • Multicam angle viewer: every camera at once, 1–9 cut live (Shift+1–9 picks the audio camera)
//  • Parenting & null objects: link a clip's transform to another clip or to an invisible null
//  • Marker list: every marker with colour, name and notes; jump, edit, delete, copy as YouTube chapters
import { h, clamp, fmtTC, uid } from '../core/util.js';
import { store } from '../core/store.js';
import { val, P } from '../core/keyframes.js';
import { newClip, newTrack, trackClips, clipEnd, srcTime, srcSpan, isVisual, projectDuration } from '../core/model.js';
import * as ops from '../core/ops.js';
import { angleAt, cutToAngle, setAudioAngle, autoSwitch, flattenMulticam } from '../core/compound.js';
import { runtime, ensureRuntime, videoFor, syncVideo, onVideoFrame } from '../engine/media.js';
import { peekFrame } from '../engine/frames.js';
import { parentChain, motionMods } from '../engine/renderer.js';
import { toast, selectEl, checkbox, modal, promptDlg } from './common.js';

const fps = () => store.project.settings.fps || 30;
const snap = (t) => Math.round(t * fps()) / fps();
const stop = (e) => e.stopPropagation();

// ── floating panels ──────────────────────────────────────────────────
const panels = new Map();
export function floatPanel(id, title, body, { width = '420px', onClose, x, y } = {}) {
  panels.get(id)?.close();
  const head = h('div.fp-head', h('b', title), h('span', { style: { flex: 1 } }), h('button.ibtn', { title: 'Close', onclick: () => close() }, '✕'));
  const el = h('div.float-panel', { style: { width, left: (x ?? Math.max(10, innerWidth - parseInt(width) - 340)) + 'px', top: (y ?? 70) + 'px' }, tabindex: -1 }, head, h('div.fp-body', body));
  head.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    const r = el.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    const mv = (ev) => { el.style.left = clamp(ev.clientX - dx, 0, innerWidth - 80) + 'px'; el.style.top = clamp(ev.clientY - dy, 0, innerHeight - 40) + 'px'; };
    const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); };
    addEventListener('pointermove', mv); addEventListener('pointerup', up);
  });
  const offs = [];
  const close = () => { if (!panels.has(id)) return; panels.delete(id); el.remove(); offs.forEach((f) => f()); onClose?.(); };
  const api = { el, close, on: (f) => offs.push(f) };
  panels.set(id, api); document.body.appendChild(el);
  return api;
}
export const panelOpen = (id) => panels.has(id);
export const closePanel = (id) => panels.get(id)?.close();
/** Like floatPanel, but docked beside the program monitor (#srcdock, dual monitor). */
export function dockPanel(id, title, body, { onClose } = {}) {
  panels.get(id)?.close();
  const host = document.getElementById('srcdock');
  const head = h('div.fp-head', h('b', title), h('span', { style: { flex: 1 } }), h('button.ibtn', { title: 'Close (turns the dual monitor off)', onclick: () => close() }, '✕'));
  const el = h('div.dock-panel', { tabindex: -1 }, head, h('div.fp-body', body));
  host.replaceChildren(el);
  const offs = [];
  const close = () => { if (!panels.has(id)) return; panels.delete(id); el.remove(); offs.forEach((f) => f()); onClose?.(); document.dispatchEvent(new CustomEvent('fc:srcdock-closed')); };
  const api = { el, close, on: (f) => offs.push(f) };
  panels.set(id, api);
  return api;
}

// ── track targeting ──────────────────────────────────────────────────
export function targets(p = store.project) {
  const t = store.ui.target || {};
  const vis = p.tracks.filter((x) => x.kind !== 'audio' && !x.locked), aud = p.tracks.filter((x) => x.kind === 'audio' && !x.locked);
  const v = vis.find((x) => x.id === t.v) || vis.filter((x) => x.kind === 'video').at(-1) || vis.at(-1) || null;
  const a = aud.find((x) => x.id === t.a) || aud[0] || null;
  return { v: v?.id || null, a: a?.id || null, useV: t.useV !== false, useA: t.useA !== false };
}
export function setTarget(patch) { store.setUI({ target: { ...targets(), ...(store.ui.target || {}), ...patch } }); }

// ── source monitor ───────────────────────────────────────────────────
const src = { assetId: null, t: 0, in: null, out: null, playing: false };
let srcVid = null, srcRefresh = null;
const srcAsset = () => store.project.assets[src.assetId] || null;
const srcRange = (a = srcAsset()) => {
  const still = a?.kind === 'image', end = still ? ops.photoDuration() : a?.duration || 0;
  const i = src.in ?? 0, o = src.out ?? end; return [i, Math.max(i + 1 / fps(), o)];
};

/** Open the source monitor on an asset (optionally at a time with In / Out marks). */
export function openSourceMonitor(assetId, { t = null, inP = null, outP = null } = {}) {
  if (assetId) Object.assign(src, { assetId, t: t ?? 0, in: inP, out: outP });
  if (!src.assetId) src.assetId = Object.values(store.project.assets).find((a) => !a.internal)?.id || null;
  if (panelOpen('source')) { srcRefresh?.(true); return; }
  const view = h('div.src-view'); const tc = h('span.tc'); const marks = h('span.small.muted');
  const scrub = h('input', { type: 'range', min: 0, max: 1, step: 0.001, style: { width: '100%' } });
  const assetSel = h('div');
  const tgt = h('div.src-targets');
  const load = () => {
    const a = srcAsset(); view.innerHTML = ''; srcVid?.pause?.(); srcVid = null;
    if (!a) { view.append(h('div.muted', { style: { padding: '30px', textAlign: 'center' } }, 'Import media, then pick a clip here.')); return; }
    const r = runtime(a.id); if (!r) { ensureRuntime(a).then(() => srcRefresh?.(true)); view.append(h('div.muted', 'Loading…')); return; }
    if (a.kind === 'image') view.append(h('img', { src: r.url, style: { maxWidth: '100%', maxHeight: '100%' } }));
    else {
      srcVid = h('video', { src: r.proxyUrl || r.url, playsInline: true, preload: 'auto', style: { maxWidth: '100%', maxHeight: '100%', background: '#000' } });
      if (a.kind === 'audio') view.append(h('div', { style: { fontSize: '42px', position: 'absolute' } }, '🎵'));
      srcVid.addEventListener('loadedmetadata', () => { srcVid.currentTime = clamp(src.t, 0, a.duration || 0); });
      srcVid.addEventListener('timeupdate', () => { src.t = srcVid.currentTime; const [, o] = srcRange(); if (!srcVid.paused && src.out != null && src.t >= o) srcVid.pause(); upd(); });
      view.append(srcVid);
    }
    upd();
  };
  const upd = () => {
    const a = srcAsset(); const dur = a?.kind === 'image' ? ops.photoDuration() : a?.duration || 0;
    tc.textContent = fmtTC(src.t, fps()) + ' / ' + fmtTC(dur, fps());
    scrub.max = Math.max(0.001, dur); if (document.activeElement !== scrub) scrub.value = src.t;
    const [i, o] = srcRange(a);
    marks.textContent = `In ${fmtTC(i, fps())} · Out ${fmtTC(o, fps())} · ${(o - i).toFixed(2)}s`;
    scrub.style.background = dur ? `linear-gradient(90deg, transparent ${(i / dur) * 100}%, rgba(139,124,246,.45) ${(i / dur) * 100}%, rgba(139,124,246,.45) ${(o / dur) * 100}%, transparent ${(o / dur) * 100}%)` : '';
  };
  const seek = (t) => { const a = srcAsset(); if (!a) return; src.t = clamp(t, 0, a.duration || 0); if (srcVid) srcVid.currentTime = src.t; upd(); };
  scrub.addEventListener('input', () => seek(Number(scrub.value)));
  const renderTargets = () => {
    const p = store.project, tg = targets(p);
    const vis = Object.fromEntries(p.tracks.filter((x) => x.kind !== 'audio' && !x.locked).map((x) => [x.id, x.name]));
    const aud = Object.fromEntries(p.tracks.filter((x) => x.kind === 'audio' && !x.locked).map((x) => [x.id, x.name]));
    tgt.replaceChildren(
      checkbox('V', tg.useV, (v) => setTarget({ useV: v })), selectEl(vis, tg.v || '', (v) => setTarget({ v })),
      checkbox('A', tg.useA, (v) => setTarget({ useA: v })), selectEl(aud, tg.a || '', (v) => setTarget({ a: v })),
      h('span.small.faint', 'target tracks'));
    const assets = Object.fromEntries(Object.values(p.assets).filter((a) => !a.internal).map((a) => [a.id, a.name]));
    assetSel.replaceChildren(selectEl(Object.keys(assets).length ? assets : { '': '(no media)' }, src.assetId || '', (id) => { Object.assign(src, { assetId: id, t: 0, in: null, out: null }); load(); }));
  };
  srcRefresh = (reload) => { renderTargets(); if (reload) load(); else upd(); };
  const play = () => { if (!srcVid) return; if (srcVid.paused) { const [i, o] = srcRange(); if (src.t >= o - 0.02 || src.t < i) seek(i); srcVid.play().catch(() => {}); } else srcVid.pause(); };
  const btn = (label, title, fn) => h('button.btn.small', { title, onclick: fn }, label);
  const body = h('div', assetSel, view, scrub, h('div.row', { style: { justifyContent: 'space-between' } }, tc, marks),
    h('div.row', { style: { flexWrap: 'wrap', gap: '4px' } },
      btn('◀|', 'Previous frame (←)', () => seek(src.t - 1 / fps())), btn('▶ / ❚❚', 'Play / pause (Space)', play), btn('|▶', 'Next frame (→)', () => seek(src.t + 1 / fps())),
      btn('[ In', 'Mark In (I)', () => { src.in = src.t; if (src.out != null && src.out <= src.in) src.out = null; upd(); }),
      btn('Out ]', 'Mark Out (O)', () => { src.out = src.t; if (src.in != null && src.in >= src.out) src.in = null; upd(); }),
      btn('✕ marks', 'Clear In / Out', () => { src.in = src.out = null; upd(); })),
    tgt,
    h('div.row', { style: { flexWrap: 'wrap', gap: '4px' } },
      h('button.btn.small.primary', { title: 'Insert at the playhead, pushing later clips right (,)', onclick: () => sourceEdit('insert') }, '⤵ Insert'),
      h('button.btn.small.primary', { title: 'Overwrite at the playhead (.)', onclick: () => sourceEdit('overwrite') }, '⬇ Overwrite'),
      btn('⇄ Replace', 'Replace the selected timeline clip with this source (source In lines up with the clip start)', () => sourceEdit('replace')),
      btn('⇥ Append', 'Add to the end of the target track', () => sourceEdit('append')),
      btn('✂ Subclip', 'Save In → Out as a subclip in the media bin', makeSubclip)));
  const pnl = (document.body.classList.contains('dual') && document.getElementById('srcdock') ? dockPanel : floatPanel)('source', 'Source monitor', body, { width: '460px', onClose: () => { srcVid?.pause?.(); srcVid = null; srcRefresh = null; } });
  pnl.el.addEventListener('keydown', (e) => {
    if (e.target.closest('input[type=text], textarea')) return;
    const k = e.key; let done = true;
    if (k === ' ') play(); else if (k === 'i' || k === 'I') { src.in = src.t; upd(); } else if (k === 'o' || k === 'O') { src.out = src.t; upd(); }
    else if (k === 'ArrowLeft') seek(src.t - (e.shiftKey ? 10 : 1) / fps()); else if (k === 'ArrowRight') seek(src.t + (e.shiftKey ? 10 : 1) / fps());
    else if (k === ',') sourceEdit('insert'); else if (k === '.') sourceEdit('overwrite'); else if (k === 'Escape') pnl.close(); else done = false;
    if (done) { e.preventDefault(); e.stopPropagation(); }
  });
  pnl.on(store.on('project', () => { if (!srcAsset()) src.assetId = null; renderTargets(); }));
  pnl.on(store.on('ui', (patch) => { if (patch && 'target' in patch) renderTargets(); }));
  renderTargets(); load(); pnl.el.focus();
}

/** Insert / overwrite / replace / append the source In→Out onto the targeted tracks. */
export function sourceEdit(mode) {
  const p = store.project, a = srcAsset();
  if (!a) { toast('Load a clip in the source monitor first (Media → right-click → Open in source monitor)'); return; }
  const [i0, o0] = srcRange(a); const dur = snap(o0 - i0); const still = a.kind === 'image';
  if (mode === 'replace') {
    const c = store.primaryClip;
    if (!c || !['video', 'image', 'audio'].includes(c.type)) { toast('Select the timeline clip to replace'); return; }
    store.commit('Replace edit', (pp) => {
      const cl = pp.clips[c.id]; cl.assetId = a.id; cl.name = a.name; cl.in = still ? 0 : (src.in ?? clamp(src.t - (store.ui.time - cl.start) * Math.max(0.01, cl.props.speed.v), 0, a.duration || 0));
      if (cl.type !== 'audio') cl.type = still ? 'image' : a.kind === 'audio' ? cl.type : 'video';
      if (!still && a.duration) cl.duration = Math.min(cl.duration, (a.duration - cl.in) / Math.max(0.01, cl.props.speed.v));
    });
    toast('Clip replaced', 'ok'); return;
  }
  const tg = targets(p);
  const wantV = tg.useV && a.kind !== 'audio' && tg.v, wantA = tg.useA && (a.kind === 'audio' || a.hasAudio) && tg.a;
  if (!wantV && !wantA) { toast('Turn on a V or A target (and unlock a track) to place the source'); return; }
  let at = snap(store.ui.time);
  if (mode === 'append') at = Math.max(0, ...[wantV, wantA].filter(Boolean).flatMap((id) => trackClips(p, id).map(clipEnd)));
  const ids = [];
  store.commit({ insert: 'Insert edit', overwrite: 'Overwrite edit', append: 'Append' }[mode], (pp) => {
    if (mode === 'insert') {
      for (const t of pp.tracks) {
        if (t.locked) continue;
        for (const c of trackClips(pp, t.id)) if (c.start < at - 1e-6 && clipEnd(c) > at + 1e-6) ops.splitClipAt(pp, c, at);
        for (const c of trackClips(pp, t.id)) if (c.start >= at - 1e-6) c.start += dur;
      }
      for (const m of pp.markers || []) if (m.time >= at - 1e-6) m.time += dur;
    }
    let v = null;
    if (wantV) {
      v = newClip(still ? 'image' : 'video', { assetId: a.id, trackId: tg.v, start: at, duration: dur, in: still ? 0 : i0, name: a.name });
      if (still) v.fit = 'fit'; pp.clips[v.id] = v; ids.push(v.id); ops.resolveOverlap(pp, v);
      if (!wantA) v.audio.detached = true;
    }
    if (wantA) {
      const au = newClip('audio', { assetId: a.id, trackId: tg.a, start: at, duration: dur, in: i0, name: v ? `${a.name} (audio)` : a.name });
      pp.clips[au.id] = au; ids.push(au.id); ops.resolveOverlap(pp, au);
      if (v) { v.audio.detached = true; const link = uid('lnk'); v.linkId = link; au.linkId = link; }
    }
  });
  store.select(ids.slice(0, 1));
  if (mode !== 'append') store.setTime(at + dur);
  toast(`${mode === 'insert' ? 'Inserted' : mode === 'append' ? 'Appended' : 'Overwrote'} ${dur.toFixed(2)}s of “${a.name}”`, 'ok', 1800);
}

/** Subclips: named In→Out ranges of an asset, shown in the media bin. */
async function makeSubclip() {
  const a = srcAsset(); if (!a || a.kind === 'image') { toast('Load a video or audio clip and mark In / Out'); return; }
  const [i, o] = srcRange(a);
  const name = await promptDlg('Subclip name', `${a.name.replace(/\.[^.]+$/, '')} ${fmtTC(i, fps())}`); if (!name) return;
  store.commit('Make subclip', (p) => { (p.subclips ||= []).push({ id: uid('sub'), assetId: a.id, in: i, out: o, name, createdAt: Date.now() }); });
  toast('Subclip added to the media bin', 'ok');
}

/** Match frame: open a timeline clip's source at the frame under the playhead, with its range marked. */
export function matchFrame(clipId) {
  const p = store.project, c = p.clips[clipId || store.primaryClip?.id];
  if (!c?.assetId || !p.assets[c.assetId]) { toast('Select a video, audio or photo clip'); return; }
  const lt = clamp(store.ui.time - c.start, 0, c.duration);
  const still = p.assets[c.assetId].kind === 'image';
  openSourceMonitor(c.assetId, { t: still ? 0 : srcTime(c, lt), inP: still ? null : c.in, outP: still ? null : c.in + srcSpan(c) });
}

// ── multicam angle viewer ────────────────────────────────────────────
export function openAngleViewer(clipId) {
  const p0 = store.project, c0 = p0.clips[clipId];
  if (!c0 || c0.type !== 'multicam') { toast('Select a multicam clip'); return; }
  const mc0 = p0.multicams[c0.multicamId]; const n = mc0.angles.length;
  const cols = n <= 1 ? 1 : n <= 4 ? 2 : 3;
  const grid = h('div.angle-grid', { style: { gridTemplateColumns: `repeat(${cols}, 1fr)` } });
  const info = h('div.small.muted');
  const cells = mc0.angles.map((ang, i) => {
    const cv = h('canvas', { width: 320, height: 180 });
    const aud = h('button.ibtn', { title: 'Use this camera\'s sound (Shift+' + (i + 1) + ')', onclick: (e) => { e.stopPropagation(); setAudioAngle(clipId, i); draw(); } }, '🔊');
    const cell = h('div.angle-cell', { title: `Cut to ${ang.name} (${i + 1})`, onclick: () => { cutToAngle(clipId, i, store.ui.time); draw(); } }, cv, h('div.angle-lbl', h('b', `${i + 1}`), ' ', ang.name, ang.audioOnly ? ' (audio)' : '', aud));
    grid.appendChild(cell); return { cv, cell, aud };
  });
  const minShot = h('input', { type: 'number', value: 2, min: 0.5, max: 10, step: 0.5, style: { width: '60px' }, onkeydown: stop });
  const body = h('div', grid, info,
    h('div.row', { style: { gap: '6px', flexWrap: 'wrap', marginTop: '6px' } },
      h('button.btn.small.ai', { onclick: async (e) => { const b = e.currentTarget; b.disabled = true; try { info.textContent = 'Listening to every camera…'; const k = await autoSwitch(clipId, { minShot: Number(minShot.value) || 2, log: (m) => (info.textContent = m) }); toast(`${k} camera switches added`, 'ok'); } catch (err) { toast(err.message, 'err', 5000); info.textContent = ''; } b.disabled = false; draw(); } }, '✨ Auto-switch (who is talking)'),
      h('span.small', 'min shot'), minShot, h('span.small.faint', 's'),
      h('button.btn.small', { onclick: () => { flattenMulticam(clipId); pnl.close(); } }, 'Flatten to clips')),
    h('div.small.faint', 'Play the timeline and press 1–9 (or click a camera) to cut live. Shift+1–9 picks which camera you hear.'));
  const pnl = floatPanel('angles', `🎥 ${mc0.name || 'Multicam'}`, body, { width: cols === 3 ? '640px' : '520px' });
  const draw = () => {
    const p = store.project, c = p.clips[clipId]; if (!c) { pnl.close(); return; }
    const mc = p.multicams[c.multicamId], t = store.ui.time, inside = t >= c.start && t < clipEnd(c);
    const mt = srcTime(c, clamp(t - c.start, 0, c.duration)), act = angleAt(c, mt), audA = mc.audioAngle ?? 0;
    info.textContent = inside ? `${fmtTC(t, fps())} · on air: ${mc.angles[act]?.name || '—'} · sound: ${mc.angles[audA]?.name || '—'}` : 'Move the playhead over the multicam clip to preview.';
    mc.angles.forEach((ang, i) => {
      const { cv, cell, aud } = cells[i] || {}; if (!cv) return;
      cell.classList.toggle('on', i === act); aud.classList.toggle('on', i === audA);
      const x = cv.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, cv.width, cv.height);
      const a = p.assets[ang.assetId]; if (!a || ang.audioOnly || a.kind !== 'video' || !inside) return;
      const st = mt - ang.offset; if (st < 0 || st > (a.duration || 0)) { x.fillStyle = '#666'; x.font = '12px Inter'; x.fillText('no picture here', 10, 20); return; }
      let img = !store.ui.playing ? peekFrame(a, st) : null;
      if (!img) { const v = videoFor(`mcview:${clipId}:${i}`, a); if (v) { syncVideo(v, st, store.ui.playing, Math.abs(c.props.speed.v)); if (v.readyState >= 2) img = v; } }
      if (img) { const iw = img.displayWidth || img.videoWidth || img.width, ih = img.displayHeight || img.videoHeight || img.height; const s = Math.min(cv.width / iw, cv.height / ih); x.drawImage(img, (cv.width - iw * s) / 2, (cv.height - ih * s) / 2, iw * s, ih * s); }
    });
  };
  let raf = 0; const loop = () => { draw(); raf = store.ui.playing ? requestAnimationFrame(loop) : 0; };
  pnl.on(store.on('time', () => { if (!raf) loop(); }));
  pnl.on(store.on('ui', (patch) => { if (patch && 'playing' in patch && store.ui.playing && !raf) loop(); }));
  pnl.on(store.on('project', draw));
  const offFrame = onVideoFrame?.(() => { if (!store.ui.playing) draw(); }); if (typeof offFrame === 'function') pnl.on(offFrame);
  const onKey = (e) => {
    if (e.target.closest?.('input, textarea, select, [contenteditable]')) return;
    const d = e.code?.startsWith('Digit') ? Number(e.code.slice(5)) : NaN;
    if (d >= 1 && d <= 9 && d <= mc0.angles.length && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault(); e.stopPropagation();
      if (e.shiftKey) setAudioAngle(clipId, d - 1); else cutToAngle(clipId, d - 1, store.ui.time);
      draw();
    }
  };
  document.addEventListener('keydown', onKey, true); pnl.on(() => document.removeEventListener('keydown', onKey, true));
  pnl.on(() => cancelAnimationFrame(raf));
  draw();
}

// ── parenting & null objects ─────────────────────────────────────────
const envOf = (p) => ({ project: p, assets: p.assets, W: p.settings.width, H: p.settings.height, scale: 1, beats: [] });
const descendants = (p, id) => { const out = new Set([id]); let grew = true; while (grew) { grew = false; for (const c of Object.values(p.clips)) if (c.parentId && out.has(c.parentId) && !out.has(c.id)) { out.add(c.id); grew = true; } } return out; };
function refOf(p, parent, t) {
  const lp = clamp(t - parent.start, 0, parent.duration), m = motionMods(parent, lp, envOf(p));
  return { x: val(parent.props.x, lp) + m.dx, y: val(parent.props.y, lp) + m.dy, rot: val(parent.props.rotation, lp) + m.drot, s: (val(parent.props.scaleX, lp) / 100) * m.s };
}
/** Link clip → parent without a jump (the parent's transform right now is the reference). */
export function setParent(clipId, parentId) {
  store.commit(parentId ? 'Parent clip' : 'Unparent clip', (p) => {
    const c = p.clips[clipId]; if (!c) return;
    if (!parentId) { bakeParents(p, c); c.parentId = null; c.parentRef = null; return; }
    const par = p.clips[parentId]; if (!par || descendants(p, clipId).has(parentId)) return;
    if (c.parentId) bakeParents(p, c);
    c.parentId = parentId; c.parentRef = refOf(p, par, store.ui.time);
  });
}
/** Unparenting keeps the clip where it is on screen at the playhead (parent motion is baked in as an offset). */
function bakeParents(p, c) {
  const t = store.ui.time, chain = parentChain(c, t, envOf(p)); if (!chain.length) return;
  const lt = clamp(t - c.start, 0, c.duration); let x = val(c.props.x, lt), y = val(c.props.y, lt), rot = 0, s = 1;
  for (const q of [...chain].reverse()) { const r = (q.rot * Math.PI) / 180, dx = (x - q.x0) * q.s, dy = (y - q.y0) * q.s; x = q.x + dx * Math.cos(r) - dy * Math.sin(r); y = q.y + dx * Math.sin(r) + dy * Math.cos(r); rot += q.rot; s *= q.s; }
  const shift = (prop, d) => { prop.v += d; for (const k of prop.k || []) k.v += d; };
  const scale = (prop, f) => { prop.v *= f; for (const k of prop.k || []) k.v *= f; };
  shift(c.props.x, x - val(c.props.x, lt)); shift(c.props.y, y - val(c.props.y, lt)); shift(c.props.rotation, rot); scale(c.props.scaleX, s); scale(c.props.scaleY, s);
}
/** An invisible null object covering [start, end) on a new top track. */
export function createNull({ start = null, duration = null, name = 'Null' } = {}) {
  let id;
  const sel = store.selectedClips.filter(isVisual);
  const s0 = start ?? (sel.length ? Math.min(...sel.map((c) => c.start)) : store.ui.time);
  const d0 = duration ?? (sel.length ? Math.max(...sel.map(clipEnd)) - s0 : Math.max(5, projectDuration(store.project) - s0));
  store.commit('Add null object', (p) => {
    const tr = newTrack('video', `Null ${p.tracks.filter((t) => t.name.startsWith('Null')).length + 1}`); p.tracks.unshift(tr);
    const c = newClip('null', { trackId: tr.id, start: s0, duration: Math.max(0.5, d0), name }); c.color = '#6b6f7a'; p.clips[c.id] = c; id = c.id;
  });
  return id;
}
export async function parentDialog(clipId) {
  const p = store.project, c = p.clips[clipId]; if (!c) return;
  if (c.parentId) { setParent(clipId, null); toast(`“${c.name}” unparented (kept in place)`, 'ok'); return; }
  const banned = descendants(p, clipId);
  const cands = Object.values(p.clips).filter((o) => !banned.has(o.id) && isVisual(o) && o.type !== 'adjustment' && o.start < clipEnd(c) && clipEnd(o) > c.start);
  const opts = { '__null': '➕ New null object (invisible controller)', ...Object.fromEntries(cands.map((o) => [o.id, `${o.type === 'null' ? '⊕' : '▢'} ${o.name} (${p.tracks.find((t) => t.id === o.trackId)?.name || ''})`])) };
  let pick = '__null'; const sel = selectEl(opts, pick, (v) => (pick = v));
  const r = await modal('Parent to…', h('div', h('p.small.muted', `“${c.name}” will move, rotate and scale with its parent, on top of its own animation. Null objects are invisible controllers: parent several clips to one null and animate the null.`), sel),
    [{ label: 'Cancel', value: null }, { label: 'Parent', primary: true, value: 'ok' }]);
  if (r !== 'ok') return;
  let parentId = pick;
  if (pick === '__null') { const others = store.selectedClips.filter((o) => isVisual(o) && o.type !== 'null'); parentId = createNull(); for (const o of others.length ? others : [c]) setParent(o.id, parentId); store.select([parentId]); toast('Null object added — animate it to move every linked clip', 'ok', 4000); return; }
  setParent(clipId, parentId); toast('Parented', 'ok');
}

// ── marker list ──────────────────────────────────────────────────────
export const MARKER_COLORS = { '#f59e0b': 'Orange', '#ef4444': 'Red', '#eab308': 'Yellow', '#22c55e': 'Green', '#22d3ee': 'Cyan', '#3b82f6': 'Blue', '#a855f7': 'Purple', '#ec4899': 'Pink', '#ffffff': 'White' };
export function openMarkers() {
  const list = h('div.marker-list'); let filt = 'all';
  const sw = (m) => h('select.mk-color', { style: { background: m.color || '#f59e0b' }, onchange: (e) => edit(m.id, { color: e.target.value }), onkeydown: stop }, Object.entries(MARKER_COLORS).map(([k, n]) => h('option', { value: k, selected: k === (m.color || '#f59e0b'), style: { background: k } }, n)));
  const edit = (id, patch) => store.commit('Edit marker', (p) => { const m = p.markers.find((x) => x.id === id); if (m) Object.assign(m, patch); });
  const render = () => {
    const ms = [...(store.project.markers || [])].filter((m) => (filt === 'all' ? m.type !== 'beat' : filt === 'beat' ? m.type === 'beat' : m.color === filt)).sort((a, b) => a.time - b.time);
    list.replaceChildren(...(ms.length ? ms.map((m) => {
      const name = h('input', { type: 'text', value: m.label || '', placeholder: m.type === 'chapter' ? 'Chapter title' : 'Marker name', onkeydown: stop, onchange: (e) => edit(m.id, { label: e.target.value }) });
      const note = h('textarea', { rows: 1, placeholder: 'Notes…', onkeydown: stop, onchange: (e) => edit(m.id, { note: e.target.value }) }); note.value = m.note || '';
      return h('div.mk-row', sw(m),
        h('a.tc', { title: 'Jump to this marker', onclick: () => store.setTime(m.time) }, fmtTC(m.time, fps())),
        h('div.mk-fields', name, note),
        h('select', { onchange: (e) => edit(m.id, { type: e.target.value }), onkeydown: stop }, ['marker', 'chapter', 'todo', 'beat'].map((t) => h('option', { value: t, selected: (m.type || 'marker') === t }, t))),
        h('button.ibtn', { title: 'Delete marker', onclick: () => store.commit('Delete marker', (p) => { p.markers = p.markers.filter((x) => x.id !== m.id); }) }, '🗑'));
    }) : [h('div.small.faint', { style: { padding: '10px' } }, 'No markers. Press M on the timeline to add one at the playhead.')]));
  };
  const filters = selectEl({ all: 'All markers', beat: 'Beat markers', ...Object.fromEntries(Object.entries(MARKER_COLORS).map(([k, n]) => [k, n])) }, filt, (v) => { filt = v; render(); });
  const chapters = () => {
    const ms = (store.project.markers || []).filter((m) => m.type === 'chapter' || (m.type === 'marker' && m.label)).sort((a, b) => a.time - b.time);
    if (!ms.length) { toast('Name some markers (or set them to “chapter”) first'); return; }
    const f = (t) => { const s = Math.floor(t), hh = Math.floor(s / 3600), mm = Math.floor(s / 60) % 60, ss = s % 60; return (hh ? `${hh}:${String(mm).padStart(2, '0')}` : `${mm}`) + ':' + String(ss).padStart(2, '0'); };
    const lines = ms[0].time > 0.5 ? ['0:00 Intro'] : []; for (const m of ms) lines.push(`${f(m.time)} ${m.label || 'Chapter'}`);
    navigator.clipboard?.writeText(lines.join('\n')).then(() => toast('YouTube chapters copied — paste them into the video description', 'ok', 4000), () => modal('YouTube chapters', h('pre', lines.join('\n'))));
  };
  const body = h('div', h('div.row', { style: { gap: '6px', marginBottom: '6px' } }, filters,
    h('button.btn.small', { onclick: () => ops.addMarker() }, '+ At playhead'),
    h('button.btn.small', { title: 'Copy chapter markers as YouTube chapters', onclick: chapters }, '▶ YouTube chapters')), list);
  const pnl = floatPanel('markers', '🏷 Markers', body, { width: '470px' });
  pnl.on(store.on('project', render)); render();
}
export { P };
