// Dialogs for the built-in AI tools: voiceover recorder, screen recorder, object tracker, and a floating task card.
import { h, clamp } from '../core/util.js';
import { store } from '../core/store.js';
import { clipEnd } from '../core/model.js';
import { modal, toast } from './common.js';

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Floating progress card for long jobs started outside the AI panel (one at a time). */
let running = null;
export async function runTask(label, fn) {
  if (running) { toast(`Wait for “${running}” to finish`); return null; }
  running = label;
  const ac = new AbortController();
  const bar = h('i'), msg = h('div.tf-msg', 'Starting…');
  const stop = h('button.ibtn', { title: 'Cancel', onclick: () => { ac.abort(); msg.textContent = 'Cancelling…'; } }, '✕');
  const card = h('div.task-float', h('div.tf-hd', h('b', label), h('span.grow'), h('span.small.muted', 'on this device'), stop), h('div.progress', bar), msg);
  document.body.appendChild(card);
  const log = (m) => { msg.textContent = String(m).split('\n').pop(); };
  const progress = (f, m) => { bar.style.width = Math.round(clamp(f, 0.02, 1) * 100) + '%'; if (m) log(m); };
  try { const r = await fn({ log, progress, signal: ac.signal }); progress(1); toast(`${label} done`, 'ok'); return r; }
  catch (e) { if (ac.signal.aborted) { toast(`${label} cancelled`); return null; } console.error(e); toast(`${label}: ${e.message}`, 'err', 6000); return null; }
  finally { running = null; setTimeout(() => card.remove(), 600); }
}

// ── voiceover recorder ───────────────────────────────────────────────
export async function recordVoiceDialog() {
  const { startVoiceover } = await import('../ai/voice.js');
  const lvl = h('i'), meter = h('div.vu', lvl), timer = h('div.rec-time', '0:00');
  const status = h('div.small.muted', 'Records your microphone at the playhead onto the VO track.');
  const clean = h('input', { type: 'checkbox', checked: true });
  let rec = null, iv = null, closeFn = () => {};
  const btn = h('button.btn.primary.rec-btn', { onclick: async () => {
    if (rec) {
      btn.disabled = true; clearInterval(iv); status.textContent = clean.checked ? 'Removing background noise…' : 'Saving…';
      try { const id = await rec.stop(); rec = null; if (id) store.select([id]); toast('Voiceover added on the VO track', 'ok'); closeFn(true); }
      catch (e) { toast(e.message, 'err', 6000); btn.disabled = false; }
      return;
    }
    try {
      rec = await startVoiceover({ at: store.ui.time, clean: clean.checked, onLevel: (l) => (lvl.style.width = Math.min(100, l * 160) + '%') });
      btn.textContent = '■ Stop & add to timeline'; btn.classList.add('recording'); status.textContent = '● Recording — speak now';
      iv = setInterval(() => (timer.textContent = fmt(rec.elapsed())), 250);
    } catch (e) { toast('Microphone: ' + (e.name === 'NotAllowedError' ? 'permission denied' : e.message), 'err', 6000); }
  } }, '● Start recording');
  await modal('🎙 Record voiceover', h('div.rec-box', status, h('div.row', timer, meter), h('label.chk.small', clean, 'Remove background noise (built-in AI)'), btn),
    [{ label: 'Close', onClick: () => { if (rec) { rec.cancel(); rec = null; } clearInterval(iv); } }], { sticky: true, onOpen: (bg, close) => (closeFn = close) });
  clearInterval(iv); if (rec) rec.cancel();
}

// ── screen recorder ──────────────────────────────────────────────────
export async function screenRecordDialog({ cam = false } = {}) {
  const { startScreenRecording } = await import('../ai/voice.js');
  const mic = h('input', { type: 'checkbox', checked: true }), webcam = h('input', { type: 'checkbox', checked: cam });
  const ok = await modal('🖥 Record screen', h('div', h('div.small.muted', { style: { marginBottom: '8px' } }, 'Pick a window, tab or the whole screen. The recording lands on the timeline at the playhead (webcam as picture-in-picture).'),
    h('label.chk', mic, 'Microphone'), h('br'), h('label.chk', webcam, 'Webcam (picture-in-picture)')), [{ label: 'Cancel', value: false }, { label: '● Start', primary: true, value: true }]);
  if (!ok) return;
  let job;
  try { job = await startScreenRecording({ mic: mic.checked, cam: webcam.checked, at: store.ui.time }); }
  catch (e) { toast(e.name === 'NotAllowedError' ? 'Screen sharing was cancelled' : e.message, 'err', 6000); return; }
  const t = h('b', '0:00'); const stop = h('button.btn.small', { onclick: () => job.stop() }, '■ Stop');
  const float = h('div.rec-float', h('span.rec-dot'), 'Recording ', t, stop); document.body.appendChild(float);
  const iv = setInterval(() => (t.textContent = fmt(job.elapsed())), 300);
  try { const id = await job.finished; if (id) store.select([id]); toast('Screen recording added to the timeline', 'ok'); }
  catch (e) { toast(e.message, 'err', 6000); }
  finally { clearInterval(iv); float.remove(); }
}

// ── object tracker ───────────────────────────────────────────────────
const MODES = { follow: 'Text / sticker follows it', blur: 'Blur it (faces, plates)', pixelate: 'Pixelate it', spotlight: 'Spotlight it', camera: 'Follow-cam (keep it centered)' };
export async function trackerDialog({ mode = 'follow' } = {}) {
  const p = store.project; const T = store.ui.time;
  const under = (c) => c.type === 'video' && c.start <= T && T < clipEnd(c);
  const vids = Object.values(p.clips).filter((c) => c.type === 'video');
  const order = (c) => p.tracks.findIndex((t) => t.id === c.trackId);
  const src = store.selectedClips.find((c) => c.type === 'video') || vids.filter(under).sort((a, b) => order(a) - order(b))[0] || vids[0];
  if (!src) { toast('Add a video clip to the timeline first', 'err'); return; }
  const a = p.assets[src.assetId]; const rate = Math.max(0.01, src.props.speed.v);
  const st = under(src) ? src.in + (T - src.start) * rate : src.in;
  const { frameReader, motionTrack } = await import('../ai/vision.js');
  let id;
  try { const fr = await frameReader(a, 640); id = await fr.at(st); fr.close(); } catch (e) { toast(e.message, 'err'); return; }
  const W = id.width, H = id.height; const bgc = h('canvas', { width: W, height: H }); bgc.getContext('2d').putImageData(id, 0, 0);
  const cv = h('canvas.track-cv', { width: W, height: H }); const x = cv.getContext('2d');
  let rect = null, drag = null;
  const draw = () => { x.clearRect(0, 0, W, H); x.drawImage(bgc, 0, 0); if (rect) { x.fillStyle = '#0009'; x.fillRect(0, 0, W, H); x.drawImage(bgc, rect.x, rect.y, rect.w, rect.h, rect.x, rect.y, rect.w, rect.h); x.strokeStyle = '#ffd400'; x.lineWidth = 2; x.strokeRect(rect.x, rect.y, rect.w, rect.h); } };
  const pos = (e) => { const b = cv.getBoundingClientRect(); return [clamp(((e.clientX - b.left) / b.width) * W, 0, W), clamp(((e.clientY - b.top) / b.height) * H, 0, H)]; };
  cv.addEventListener('pointerdown', (e) => { try { cv.setPointerCapture(e.pointerId); } catch {} drag = pos(e); e.preventDefault(); });
  cv.addEventListener('pointermove', (e) => { if (!drag) return; const [px, py] = pos(e); rect = { x: Math.min(drag[0], px), y: Math.min(drag[1], py), w: Math.abs(px - drag[0]), h: Math.abs(py - drag[1]) }; draw(); });
  cv.addEventListener('pointerup', () => (drag = null));
  draw();
  const modeSel = h('select', Object.entries(MODES).map(([k, v]) => h('option', { value: k, selected: k === mode }, v)));
  const targets = Object.values(p.clips).filter((c) => c.id !== src.id && ['text', 'shape', 'image', 'video'].includes(c.type) && c.start < clipEnd(src) && clipEnd(c) > src.start);
  const sel0 = store.selectedClips.find((c) => targets.includes(c));
  const tgtSel = h('select', h('option', { value: '' }, '➕ New label (“👇 Look”)'), targets.map((c) => h('option', { value: c.id, selected: c === sel0 }, `${c.type === 'text' ? '🅣 ' : c.type === 'shape' ? '⬟ ' : '🖼 '}${c.name}`)));
  const zoom = h('input', { type: 'number', value: 160, min: 110, max: 400, step: 10, style: { width: '70px' } });
  [modeSel, tgtSel, zoom].forEach((el) => el.addEventListener('keydown', (e) => e.stopPropagation()));
  const tgtRow = h('div.row.small', 'Follower:', tgtSel), zoomRow = h('div.row.small', 'Zoom %', zoom);
  const upd = () => { tgtRow.classList.toggle('hidden', modeSel.value !== 'follow'); zoomRow.classList.toggle('hidden', modeSel.value !== 'camera'); };
  modeSel.addEventListener('change', upd); upd();
  const res = await modal('🎯 Track an object', h('div', h('div.small.muted', { style: { marginBottom: '6px' } }, `Drag a box around the object in “${src.name}” (frame at the playhead). Small, detailed boxes track best.`), cv, h('div.row.small', { style: { marginTop: '8px' } }, 'Use the path to:', modeSel), tgtRow, zoomRow),
    [{ label: 'Cancel', value: null }, { label: '🎯 Track', primary: true, onClick: () => (rect && rect.w > 4 && rect.h > 4 ? { region: { x: rect.x / W, y: rect.y / H, w: rect.w / W, h: rect.h / H }, mode: modeSel.value, target: tgtSel.value, zoom: Number(zoom.value) || 160 } : (toast('Drag a box around the object first'), false)) }], { width: '720px' });
  if (!res) return;
  await runTask('Motion tracking', ({ log, progress }) => motionTrack({ sourceClipId: src.id, targetClipId: res.target || null, region: res.region, refTime: st, mode: res.mode, zoom: res.zoom, log, onProgress: progress }));
}

// ── remove an object from video / smart extend ───────────────────────
/** Draw a box around something in the clip under the playhead; it is tracked and filled in on every frame. */
export async function removeObjectDialog(clipId = null) {
  const p = store.project, T = store.ui.time;
  const under = (c) => c.type === 'video' && c.start <= T && T < clipEnd(c);
  const order = (c) => p.tracks.findIndex((t) => t.id === c.trackId);
  const src = (clipId && p.clips[clipId]) || store.selectedClips.find((c) => c.type === 'video') || Object.values(p.clips).filter(under).sort((a, b) => order(a) - order(b))[0];
  if (!src || src.type !== 'video') { toast('Select a video clip (or put the playhead over one)', 'err'); return; }
  const a = p.assets[src.assetId], rate = Math.max(0.01, src.props.speed.v);
  const st = under(src) ? src.in + (T - src.start) * rate : src.in;
  const { frameReader } = await import('../ai/vision.js');
  let id; try { const fr = await frameReader(a, 640); id = await fr.at(st); fr.close(); } catch (e) { toast(e.message, 'err'); return; }
  const W = id.width, H = id.height, bgc = h('canvas', { width: W, height: H }); bgc.getContext('2d').putImageData(id, 0, 0);
  const cv = h('canvas.track-cv', { width: W, height: H, style: { width: '100%', cursor: 'crosshair', touchAction: 'none' } }), x = cv.getContext('2d');
  let rect = null, drag = null;
  const draw = () => { x.clearRect(0, 0, W, H); x.drawImage(bgc, 0, 0); if (rect) { x.fillStyle = 'rgba(244,63,94,0.35)'; x.fillRect(rect.x, rect.y, rect.w, rect.h); x.strokeStyle = '#f43f5e'; x.lineWidth = 2; x.setLineDash([6, 4]); x.strokeRect(rect.x, rect.y, rect.w, rect.h); x.setLineDash([]); } };
  const pos = (e) => { const b = cv.getBoundingClientRect(); return [clamp(((e.clientX - b.left) / b.width) * W, 0, W), clamp(((e.clientY - b.top) / b.height) * H, 0, H)]; };
  cv.addEventListener('pointerdown', (e) => { try { cv.setPointerCapture(e.pointerId); } catch {} drag = pos(e); e.preventDefault(); });
  cv.addEventListener('pointermove', (e) => { if (!drag) return; const [px, py] = pos(e); rect = { x: Math.min(drag[0], px), y: Math.min(drag[1], py), w: Math.abs(px - drag[0]), h: Math.abs(py - drag[1]) }; draw(); });
  cv.addEventListener('pointerup', () => (drag = null));
  draw();
  const res = await modal('🧽 Remove an object', h('div',
    h('div.small.muted', { style: { marginBottom: '6px' } }, `Drag a box around what to remove in “${src.name}” (a person walking by, a sign, a logo, a microphone…). Keep it snug.`),
    cv,
    h('div.small.faint', { style: { marginTop: '6px' } }, 'Works best when the object moves and the background shows behind it in other frames; areas never seen are painted in from around them. Up to 20 s per clip, on this device. The result is a separate layer: delete it to undo.')),
  [{ label: 'Cancel', value: null }, { label: '🧽 Remove', primary: true, onClick: () => (rect && rect.w > 3 && rect.h > 3 ? { x: rect.x / W, y: rect.y / H, w: rect.w / W, h: rect.h / H } : (toast('Drag a box around the object first'), false)) }], { width: '680px' });
  if (!res) return;
  await runTask('Remove object', async ({ log, progress, signal }) => { const { removeObject } = await import('../ai/objectRemoval.js'); return removeObject(src.id, res, st, { log, onProgress: progress, signal }); });
}
export async function smartExtendRun(clipId = null, side = 'end') {
  const c = (clipId && store.project.clips[clipId]) || store.selectedClips.find((x) => x.type === 'video');
  if (!c) { toast('Select a video clip', 'err'); return; }
  try { const { smartExtend } = await import('../ai/objectRemoval.js'); smartExtend(c.id, { side, log: (m) => toast(m, 'ok', 7000) }); } catch (e) { toast(e.message, 'err', 5000); }
}
