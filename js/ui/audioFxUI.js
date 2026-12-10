// Audio effect stack UI (clip, track, bus, master) + the Buses panel (Dialogue / Music / SFX submixes)
// and the per-track effects panel. Parameters are keyframeable with the usual ⏱ / ◆ controls.
import { h } from '../core/util.js';
import { store } from '../core/store.js';
import { propRow, selectEl, rangeInput, section, toast } from './common.js';
import { AFX_DEFS, AFX_PRESETS, BUS_DEFS, newAudioFx, ensureBuses, eqResponse } from '../engine/audiofx.js';
import { audio, SURROUND, BUS_SURROUND } from '../engine/audio.js';
import { floatPanel } from './proPanels.js';

/** ref: { clipId } | { trackId } | { busId } ('master' = the master bus) */
export function ownerIn(p, ref) {
  if (ref.clipId) return p.clips[ref.clipId];
  if (ref.trackId) return p.tracks.find((t) => t.id === ref.trackId);
  return ref.busId === 'master' ? p.master : p.buses?.[ref.busId];
}
const listIn = (o, ref) => (ref.clipId ? o.audio?.fx : o.fx) || [];
export const afxSig = (o, ref) => listIn(o, ref).map((f) => f.id + f.type + (f.enabled !== false)).join();

export function afxStack(ref, R) {
  const o = ownerIn(store.project, ref); if (!o) return h('div');
  const list = listIn(o, ref);
  const upd = (label, fn) => store.commit(label, (p) => {
    if (ref.busId && ref.busId !== 'master') ensureBuses(p);
    const oo = ownerIn(p, ref); if (!oo) return;
    const l = ref.clipId ? (oo.audio.fx ||= []) : (oo.fx ||= []);
    fn(l, oo);
  });
  const add = h('div.row.wrap', { style: { gap: '4px', marginBottom: '4px' } },
    selectEl({ '': '+ Add audio effect…', ...Object.fromEntries(Object.entries(AFX_DEFS).map(([k, d]) => [k, `${d.icon} ${d.name}`])) }, '', (v) => { if (v) upd(`Add ${AFX_DEFS[v].name}`, (l) => l.push(newAudioFx(v))); }),
    selectEl({ '': '★ Preset chain…', ...Object.fromEntries(Object.entries(AFX_PRESETS).map(([k, d]) => [k, d.name])) }, '', (v) => { if (v) { upd(`Audio preset: ${AFX_PRESETS[v].name}`, (l) => l.push(...AFX_PRESETS[v].chain.map(([t, vals]) => newAudioFx(t, vals)))); toast(`${AFX_PRESETS[v].name} added`, 'ok'); } }));
  return h('div', add, list.length ? null : h('div.small.faint', 'No effects. They run top → bottom; every number can be keyframed (⏱).'), list.map((fx, i) => afxCard(ref, fx, i, upd, R)));
}

function afxCard(ref, fx, i, upd, R) {
  const def = AFX_DEFS[fx.type]; if (!def) return null;
  const up = (label, fn) => upd(label, (l) => { const f = l.find((x) => x.id === fx.id); if (f) fn(f); });
  const body = [];
  if (fx.type === 'eq') body.push(eqGraph(ref, fx.id, R));
  for (const [k, d] of Object.entries(def.params)) body.push(propRow({ ...ref, afxId: fx.id, key: k }, { label: d.label, min: d.min, max: d.max, step: d.step, def: d.def, hardMin: d.min, hardMax: d.max }, R));
  return h('div.fx-card' + (fx.enabled !== false ? '' : '.off'),
    h('div.fx-hd', h('input', { type: 'checkbox', checked: fx.enabled !== false, title: 'Bypass', onchange: (e) => up('Toggle audio effect', (f) => (f.enabled = e.target.checked)) }), h('span.grow', `${def.icon} ${def.name}`),
      h('button.ibtn', { title: 'Move up', onclick: () => upd('Reorder audio effects', (l) => { if (i > 0) l.splice(i - 1, 0, l.splice(i, 1)[0]); }) }, '↑'),
      h('button.ibtn', { title: 'Move down', onclick: () => upd('Reorder audio effects', (l) => { if (i < l.length - 1) l.splice(i + 1, 0, l.splice(i, 1)[0]); }) }, '↓'),
      h('button.ibtn', { title: 'Reset', onclick: () => up('Reset audio effect', (f) => { f.params = newAudioFx(fx.type).params; }) }, '↺'),
      h('button.ibtn', { title: 'Remove', onclick: () => upd('Remove audio effect', (l) => { const j = l.findIndex((x) => x.id === fx.id); if (j >= 0) l.splice(j, 1); }) }, '✕')),
    h('div.fx-bd', body));
}

const FREQS = Array.from({ length: 180 }, (_, i) => 20 * Math.pow(1000, i / 179));
function eqGraph(ref, fxId, R) {
  const cv = h('canvas.eq-cv', { width: 560, height: 220 }), x = cv.getContext('2d');
  const draw = () => {
    const o = ownerIn(store.project, ref), f = o && listIn(o, ref).find((q) => q.id === fxId); if (!f) return;
    const t = ref.clipId ? store.ui.time - o.start : store.ui.time;
    const db = eqResponse(f.params, t, FREQS), W = cv.width, H = cv.height, y = (d) => H / 2 - (d / 24) * (H / 2);
    x.fillStyle = '#0b0b10'; x.fillRect(0, 0, W, H);
    x.strokeStyle = '#1f1f2b'; x.lineWidth = 1; x.beginPath();
    for (const d of [-18, -12, -6, 6, 12, 18]) { x.moveTo(0, y(d)); x.lineTo(W, y(d)); }
    for (const fq of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) { const px = (Math.log(fq / 20) / Math.log(1000)) * W; x.moveTo(px, 0); x.lineTo(px, H); }
    x.stroke(); x.strokeStyle = '#3a3a4c'; x.beginPath(); x.moveTo(0, y(0)); x.lineTo(W, y(0)); x.stroke();
    x.fillStyle = '#6a6a7e'; x.font = '18px Inter, sans-serif';
    for (const [fq, l] of [[100, '100'], [1000, '1k'], [10000, '10k']]) x.fillText(l, (Math.log(fq / 20) / Math.log(1000)) * W + 4, H - 6);
    const grad = x.createLinearGradient(0, 0, W, 0); grad.addColorStop(0, '#22d3ee'); grad.addColorStop(1, '#8b7cf6');
    x.strokeStyle = grad; x.lineWidth = 4; x.beginPath();
    db.forEach((d, i) => { const px = (i / (FREQS.length - 1)) * W, py = Math.max(2, Math.min(H - 2, y(d))); if (i) x.lineTo(px, py); else x.moveTo(px, py); });
    x.stroke();
  };
  R.push(draw); draw();
  return cv;
}

/** A floating panel whose body rebuilds on structural changes and refreshes on edits / playhead moves. */
function livePanel(id, title, build, sigFn, opts) {
  let R = [], sig = '';
  const body = h('div');
  const render = () => { R = []; sig = sigFn(); body.innerHTML = ''; body.append(build(R)); };
  render();
  const pnl = floatPanel(id, title, body, opts);
  pnl.on(store.on('project', () => { const s = sigFn(); if (s !== sig) render(); else for (const f of R) f(); }));
  pnl.on(store.on('time', () => { for (const f of R) f(); }));
  return pnl;
}

const busOpts = () => ({ '': '→ Master', ...Object.fromEntries(Object.entries(BUS_DEFS).map(([k, v]) => [k, `→ ${v} bus`])) });
const surroundSel = (value, onChange, def = 'front') => selectEl(SURROUND, value || def, onChange);
export function setTrackSurround(trackId, mode) { store.commit('5.1 position', (p) => { const t = p.tracks.find((x) => x.id === trackId); if (t) t.surround = mode; }); }
export function setTrackBus(trackId, bus) {
  store.commit('Route track', (p) => { ensureBuses(p); const t = p.tracks.find((x) => x.id === trackId); if (t) t.bus = bus || null; });
}

export function openTrackFx(trackId) {
  const t0 = store.project.tracks.find((t) => t.id === trackId); if (!t0) return;
  return livePanel('trackfx', `Track effects · ${t0.name}`, (R) => {
    const t = store.project.tracks.find((x) => x.id === trackId); if (!t) return h('div.muted', 'Track deleted.');
    return h('div',
      h('div.row', { style: { gap: '6px', marginBottom: '6px' } }, h('span.small.muted', 'Output'), selectEl(busOpts(), t.bus || '', (v) => setTrackBus(trackId, v))),
      t.bus ? h('div.small.faint', { style: { marginBottom: '6px' } }, `5.1 position: set on the ${BUS_DEFS[t.bus] || t.bus} bus`) : h('div.row', { style: { gap: '6px', marginBottom: '6px' }, title: 'Where this track sits in a 5.1 surround export (stereo exports are not affected)' }, h('span.small.muted', '5.1 position'), surroundSel(t.surround, (v) => setTrackSurround(trackId, v))),
      afxStack({ trackId }, R),
      h('div.small.faint', { style: { marginTop: '4px' } }, 'Track effects process everything on this track, after each clip’s own effects. Keyframes use timeline time.'));
  }, () => { const t = store.project.tracks.find((x) => x.id === trackId); return t ? afxSig(t, { trackId }) + (t.bus || '') + (t.surround || '') + t.name : 'gone'; }, { width: '400px' });
}

export function openBuses() {
  return livePanel('buses', 'Audio buses · Dialogue / Music / SFX', (R) => {
    const p = store.project, buses = p.buses || {};
    const strips = h('div.bus-strips', Object.entries(BUS_DEFS).map(([bid, name]) => {
      const b = buses[bid] || { gainDb: 0, muted: false, fx: [] };
      const ub = (label, fn) => store.commit(label, (pp) => { ensureBuses(pp); fn(pp.buses[bid]); });
      const db = h('span.small.muted');
      const fader = rangeInput(b.gainDb || 0, -40, 12, 0.5, (v) => { ub(`${name} bus gain`, (bb) => (bb.gainDb = v)); audio.updateBuses(store.project); }, `${name} bus gain`);
      R.push(() => { const bb = store.project.buses?.[bid]; db.textContent = `${(bb?.gainDb || 0).toFixed(1)} dB`; if (!store.inGesture) fader.value = bb?.gainDb || 0; });
      const routed = p.tracks.filter((t) => t.bus === bid);
      return h('div.bus-strip', h('div.row', h('b.grow', name), h('button.ibtn' + (b.muted ? '.on' : ''), { title: 'Mute bus', onclick: () => { ub(`Mute ${name} bus`, (bb) => (bb.muted = !bb.muted)); audio.updateBuses(store.project); } }, 'M')),
        h('div.row', fader, db),
        h('div.row', { title: 'Where this bus sits in a 5.1 surround export' }, h('span.small.muted', '5.1'), surroundSel(b.surround, (v) => ub(`${name} bus 5.1 position`, (bb) => (bb.surround = v)), BUS_SURROUND[bid])),
        h('div.small.faint', routed.length ? routed.map((t) => t.name).join(', ') : 'No tracks routed'),
        h('button.btn.small', { onclick: () => openBusFx(bid) }, `🎛 Effects (${b.fx?.length || 0})`));
    }));
    const routing = h('div', p.tracks.filter((t) => t.kind === 'audio' || t.kind === 'video').map((t) =>
      h('div.row', { style: { gap: '6px', padding: '2px 0' } }, h('span.grow.small', t.kind === 'audio' ? t.name : `${t.name} (video sound)`), selectEl(busOpts(), t.bus || '', (v) => setTrackBus(t.id, v)),
        h('button.ibtn', { title: 'Track effects', onclick: () => openTrackFx(t.id) }, '🎛'))));
    return h('div', strips,
      h('div.row.wrap', { style: { gap: '4px', margin: '8px 0 4px' } },
        h('button.btn.small', { title: 'Route voice tracks to Dialogue, music to Music and the rest to SFX', onclick: autoRoute }, '✨ Auto-route tracks'),
        h('button.btn.small', { onclick: () => openBusFx('master') }, `🎚 Master effects (${p.master.fx?.length || 0})`)),
      section('Track routing', routing, { key: 'routing' }));
  }, () => { const p = store.project; return JSON.stringify(Object.entries(p.buses || {}).map(([k, b]) => [k, b.muted, b.surround, (b.fx || []).length])) + p.tracks.map((t) => t.id + (t.bus || '') + t.name).join() + (p.master.fx || []).length; }, { width: '520px' });
}

export function openBusFx(busId) {
  const title = busId === 'master' ? 'Master effects' : `${BUS_DEFS[busId]} bus effects`;
  return livePanel('busfx', title, (R) => h('div', afxStack({ busId }, R),
    busId === 'master' ? h('div.small.faint', { style: { marginTop: '4px' } }, 'Runs on the whole mix before the safety limiter. Use it for a final EQ, glue compression or a loudness limiter.') : null),
  () => { const o = ownerIn(store.project, { busId }); return o ? afxSig(o, { busId }) : ''; }, { width: '400px', x: 360 });
}

/** Guess bus routing from what's on each track (voice / music / effects). */
export function autoRoute() {
  let n = 0;
  store.commit('Auto-route tracks', (pp) => {
    ensureBuses(pp);
    for (const t of pp.tracks) {
      const clips = Object.values(pp.clips).filter((c) => c.trackId === t.id); if (!clips.length) continue;
      const names = clips.map((c) => (c.name + ' ' + (pp.assets[c.assetId]?.name || '')).toLowerCase()).join(' ');
      let bus = 'sfx';
      if (t.kind === 'video' || /voice|vo\b|narrat|dialog|interview|record|podcast|mic/.test(names) || clips.some((c) => c.audio?.voice)) bus = 'dialogue';
      if (/music|song|beat|track|instrumental|bgm|soundtrack|\.mp3/.test(names) || clips.some((c) => c.audio?.stem === 'music')) bus = 'music';
      if (t.kind === 'video' && !clips.some((c) => pp.assets[c.assetId]?.hasAudio)) continue;
      t.bus = bus; n++;
    }
  });
  toast(n ? `${n} track${n > 1 ? 's' : ''} routed — check the Track routing list` : 'No tracks with sound to route', n ? 'ok' : '');
}
