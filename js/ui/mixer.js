// Audio mixer: channel strips (gain fader, pan, mute/solo, meters) + master with LUFS.
import { h, clamp } from '../core/util.js';
import { store } from '../core/store.js';
import { getTrack } from '../core/model.js';
import { audio } from '../engine/audio.js';
import { BUS_DEFS, ensureBuses } from '../engine/audiofx.js';
const fxUI = () => import('./audioFxUI.js');

let root, meters = {}, sig = '';

export function initMixer(el) {
  root = h('div.mixer'); el.appendChild(root);
  store.on('project', () => { if (mixSig() !== sig) build(); });
  build(); loop();
}
const dbPct = (db) => clamp((db + 60) / 60, 0, 1) * 100;
const mixSig = () => { const p = store.project; return p.tracks.map((t) => t.id + t.name + t.muted + t.solo + (t.bus || '') + (t.fx?.length || 0)).join() + p.master.gainDb + (p.master.fx?.length || 0) + JSON.stringify(Object.values(p.buses || {}).map((b) => [b.gainDb, b.muted, b.fx?.length])); };

function strip(name, gainDb, pan, onGain, onPan, extra, id, cls = '') {
  const mb = h('div.mbar', h('i'), h('b')); meters[id] = mb;
  const lab = h('div.db', `${gainDb.toFixed(1)} dB`);
  const fader = h('input.fader', { type: 'range', min: -40, max: 12, step: 0.5, value: gainDb, title: 'Double-click to reset' });
  fader.addEventListener('pointerdown', () => store.beginGesture(`${name} gain`));
  fader.addEventListener('input', () => { onGain(Number(fader.value)); lab.textContent = `${Number(fader.value).toFixed(1)} dB`; audio.updateBuses(store.project); });
  fader.addEventListener('change', () => store.endGesture());
  fader.addEventListener('dblclick', () => { onGain(0); fader.value = 0; lab.textContent = '0.0 dB'; audio.updateBuses(store.project); });
  const panEl = pan == null ? null : h('input', { type: 'range', min: -100, max: 100, step: 1, value: pan, title: 'Pan (dbl-click center)', style: { width: '64px', flex: 'none' } });
  if (panEl) {
    panEl.addEventListener('pointerdown', () => store.beginGesture(`${name} pan`));
    panEl.addEventListener('input', () => { onPan(Number(panEl.value)); audio.updateBuses(store.project); });
    panEl.addEventListener('change', () => store.endGesture());
    panEl.addEventListener('dblclick', () => { onPan(0); panEl.value = 0; audio.updateBuses(store.project); });
  }
  return h('div.strip' + cls, h('div.nm', name), panEl ? h('div.small.faint', 'Pan') : null, panEl, h('div.fader-wrap', fader, mb), lab, extra);
}

function build() {
  const p = store.project; meters = {}; root.innerHTML = '';
  sig = mixSig();
  for (const t of p.tracks) {
    const upd = (patch, label) => { store.commit(label, (pp) => Object.assign(getTrack(pp, t.id), patch)); };
    const isA = t.kind === 'audio';
    if (!isA && t.kind !== 'video') continue;
    const btns = h('div.row', h('button.ibtn' + (t.muted ? '.on' : ''), { style: { color: t.muted ? 'var(--bad)' : '' }, onclick: () => { upd({ muted: !t.muted }, 'Mute'); audio.updateBuses(store.project); } }, 'M'),
      isA ? h('button.ibtn' + (t.solo ? '.on' : ''), { style: { color: t.solo ? 'var(--warn)' : '' }, onclick: () => { upd({ solo: !t.solo }, 'Solo'); audio.updateBuses(store.project); } }, 'S') : null,
      h('button.ibtn' + (t.fx?.length ? '.on' : ''), { title: `Track effects${t.fx?.length ? ` (${t.fx.length})` : ''}`, onclick: () => fxUI().then((m) => m.openTrackFx(t.id)) }, 'fx'),
      t.bus ? h('span.small.faint', { title: `Routed to the ${BUS_DEFS[t.bus]} bus` }, BUS_DEFS[t.bus]?.[0] || '') : null);
    root.appendChild(strip(isA ? t.name : `${t.name} (emb.)`, t.gainDb || 0, t.pan || 0, (v) => store.commit('Track gain', (pp) => (getTrack(pp, t.id).gainDb = v)), (v) => store.commit('Track pan', (pp) => (getTrack(pp, t.id).pan = v)), btns, t.id));
  }
  for (const [bid, name] of Object.entries(BUS_DEFS)) {
    const b = p.buses?.[bid]; if (!b && !p.tracks.some((t) => t.bus === bid)) continue;
    const ub = (fn) => store.commit(`${name} bus`, (pp) => { ensureBuses(pp); fn(pp.buses[bid]); });
    const btns = h('div.row', h('button.ibtn' + (b?.muted ? '.on' : ''), { style: { color: b?.muted ? 'var(--bad)' : '' }, onclick: () => { ub((bb) => (bb.muted = !bb.muted)); audio.updateBuses(store.project); } }, 'M'),
      h('button.ibtn' + (b?.fx?.length ? '.on' : ''), { title: 'Bus effects', onclick: () => fxUI().then((m) => m.openBusFx(bid)) }, 'fx'));
    root.appendChild(strip(`${name.toUpperCase()} BUS`, b?.gainDb || 0, null, (v) => ub((bb) => (bb.gainDb = v)), null, btns, 'bus:' + bid, '.bus'));
  }
  root.appendChild(h('div.strip', { style: { justifyContent: 'center' } }, h('button.btn.small', { title: 'Dialogue / Music / SFX submixes and routing', onclick: () => fxUI().then((m) => m.openBuses()) }, '🎚 Buses…'), h('button.btn.small' + (p.master.fx?.length ? '.on' : ''), { onclick: () => fxUI().then((m) => m.openBusFx('master')) }, 'Master fx')));
  const lufs = h('div.lufs.small'); meters.lufs = lufs;
  root.appendChild(strip('MASTER', p.master.gainDb, null, (v) => store.commit('Master gain', (pp) => (pp.master.gainDb = v)), null, lufs, 'master', '.master'));
}

function loop() {
  const m = audio.meters();
  if (m && root.isConnected) {
    const on = store.ui.playing;
    for (const [id, el] of Object.entries(meters)) {
      if (id === 'lufs') continue;
      const db = id === 'master' ? Math.max(m.L, m.R) : m.tracks?.[id] ?? -90;
      el.firstChild.style.height = (on ? dbPct(db) : 0) + '%';
      if (id === 'master') el.lastChild.style.bottom = dbPct(Math.max(m.holdL, m.holdR)) + '%';
    }
    if (meters.lufs) meters.lufs.innerHTML = `S <b>${m.shortTerm > -69 ? m.shortTerm.toFixed(1) : '—'}</b><br>I <b>${m.integrated > -69 ? m.integrated.toFixed(1) : '—'}</b> LUFS`;
  }
  requestAnimationFrame(loop);
}
