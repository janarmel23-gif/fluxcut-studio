// Brand kit: watermark / logo, intro & outro clips, brand fonts and colours — saved once in
// this browser and applied to any project in one click.
import { h, uid } from '../core/util.js';
import { store } from '../core/store.js';
import { newClip, newTrack, projectDuration, clipEnd } from '../core/model.js';
import { FONTS } from '../core/defs.js';
import * as storage from '../core/storage.js';
import { importFile } from '../engine/media.js';
import { modal, toast, selectEl, checkbox, colorInput, rangeInput } from './common.js';
import { fontButton } from './fontPicker.js';

const DEF = { watermark: null, wmPos: 'br', wmSize: 12, wmOpacity: 80, intro: null, outro: null, font: 'Montserrat', colors: ['#6c5ce7', '#ffd400', '#ffffff'], restyle: true };
export async function loadBrandKit() { return { ...DEF, ...((await storage.getMeta('brandKit').catch(() => null)) || {}) }; }

/** Asset picker: choose from project assets of `kinds`, or upload a new file. → asset JSON | null */
function assetField(label, kit, key, kinds, accept) {
  const info = h('span.small.muted', kit[key]?.name || 'none');
  const opts = Object.values(store.project.assets).filter((a) => kinds.includes(a.kind) && !a.internal);
  const sel = selectEl({ '': '— pick from project —', ...Object.fromEntries(opts.map((a) => [a.id, a.name])) }, '', (v) => { if (!v) return; kit[key] = structuredClone(store.project.assets[v]); info.textContent = kit[key].name; });
  const up = h('button.btn.small', { onclick: () => { const i = h('input', { type: 'file', accept, onchange: async () => { const f = i.files[0]; if (!f) return; try { kit[key] = await importFile(f); info.textContent = kit[key].name; } catch (e) { toast(e.message, 'err'); } } }); i.click(); } }, 'Upload…');
  const clr = h('button.ibtn', { title: 'Clear', onclick: () => { kit[key] = null; info.textContent = 'none'; } }, '✕');
  return h('div.field', h('label', label), h('div.row.wrap', sel, up, clr, info));
}

export async function brandKitDialog() {
  const kit = await loadBrandKit();
  const body = h('div.brand',
    assetField('Watermark / logo', kit, 'watermark', ['image'], 'image/*'),
    h('div.field', h('label', 'Placement'), h('div.row.wrap', selectEl({ tl: 'Top-left', tr: 'Top-right', bl: 'Bottom-left', br: 'Bottom-right' }, kit.wmPos, (v) => (kit.wmPos = v)), h('span.small.muted', 'size %'), rangeInput(kit.wmSize, 4, 30, 1, (v) => (kit.wmSize = v)), h('span.small.muted', 'opacity'), rangeInput(kit.wmOpacity, 10, 100, 1, (v) => (kit.wmOpacity = v)))),
    assetField('Intro clip', kit, 'intro', ['video', 'image'], 'video/*,image/*'),
    assetField('Outro / end screen', kit, 'outro', ['video', 'image'], 'video/*,image/*'),
    h('div.field', h('label', 'Brand font'), fontButton(kit.font || 'Inter', (v) => { kit.font = v; })),
    h('div.field', h('label', 'Brand colours'), h('div.row', kit.colors.map((c, i) => colorInput(c, (v) => (kit.colors[i] = v))), h('span.small.faint', 'primary · accent · text'))),
    checkbox('Restyle existing titles with brand font & colours when applying', kit.restyle, (v) => (kit.restyle = v)),
    h('div.small.faint', { style: { marginTop: '6px' } }, 'Saved in this browser only. Apply it to any project from File → Apply brand kit.'));
  const r = await modal('Brand kit', body, [{ label: 'Cancel', value: null }, { label: 'Save', value: 'save' }, { label: 'Save & apply to this project', primary: true, value: 'apply' }], { width: '600px' });
  if (!r) return;
  await storage.setMeta('brandKit', kit); toast('Brand kit saved', 'ok');
  if (r === 'apply') applyBrandKit(kit);
}

export async function applyBrandKit(kit) {
  kit ||= await loadBrandKit();
  if (!kit.watermark && !kit.intro && !kit.outro && !kit.restyle) { toast('Brand kit is empty — set it up in File → Brand kit…'); return; }
  store.commit('Apply brand kit', (p) => {
    const W = p.settings.width, H = p.settings.height;
    const vtrack = () => { let t = p.tracks.find((x) => x.kind === 'video' && x.name === 'V1') || p.tracks.filter((x) => x.kind === 'video').pop(); if (!t) { t = newTrack('video', 'V1'); p.tracks.push(t); } return t; };
    const addAsset = (a) => { if (!p.assets[a.id]) p.assets[a.id] = structuredClone(a); return p.assets[a.id]; };
    // remove a previously applied kit
    for (const c of Object.values(p.clips)) if (c.brand) delete p.clips[c.id];
    const content = Object.values(p.clips); const D0 = projectDuration(p);
    if (kit.intro) {
      const a = addAsset(kit.intro); const d = a.kind === 'image' ? 3 : Math.min(a.duration || 3, 20);
      for (const c of content) c.start += d; for (const m of p.markers) m.time += d;
      const c = newClip(a.kind, { assetId: a.id, trackId: vtrack().id, start: 0, duration: d, name: 'Intro' }); c.brand = 'intro'; p.clips[c.id] = c;
    }
    const D = projectDuration(p);
    if (kit.outro) { const a = addAsset(kit.outro); const d = a.kind === 'image' ? 5 : Math.min(a.duration || 5, 30); const c = newClip(a.kind, { assetId: a.id, trackId: vtrack().id, start: D, duration: d, name: 'Outro' }); c.brand = 'outro'; if (content.length) c.transitionIn = { type: 'dissolve', duration: 0.5 }; p.clips[c.id] = c; }
    if (kit.watermark) {
      const a = addAsset(kit.watermark); let t = p.tracks.find((x) => x.name === 'BRAND'); if (!t) { t = newTrack('video', 'BRAND'); p.tracks.unshift(t); }
      const intro = Object.values(p.clips).find((c) => c.brand === 'intro'); const s0 = intro ? clipEnd(intro) : 0;
      const c = newClip('image', { assetId: a.id, trackId: t.id, start: s0, duration: Math.max(1, (D0 || D) ), name: 'Watermark' }); c.brand = 'watermark';
      const w = (W * kit.wmSize) / 100, sc = w / (a.width || 512), hh = (a.height || 512) * sc; c.fit = 'none'; c.props.scaleX.v = sc * 100;
      const m = Math.round(Math.min(W, H) * 0.035);
      c.props.x.v = (kit.wmPos.endsWith('r') ? 1 : -1) * (W / 2 - w / 2 - m); c.props.y.v = (kit.wmPos.startsWith('b') ? 1 : -1) * (H / 2 - hh / 2 - m); c.props.opacity.v = kit.wmOpacity;
      p.clips[c.id] = c;
    }
    if (kit.restyle) for (const c of Object.values(p.clips)) if ((c.type === 'text' || c.type === 'caption') && c.text) {
      c.text.font = kit.font;
      if (c.type === 'caption' && c.caption) c.caption.highlight = kit.colors[1];
      else if (c.text.bgOpacity > 40) c.text.bg = kit.colors[0];
      else if (c.text.color.toLowerCase() !== '#ffffff') c.text.color = kit.colors[1];
    }
  });
  toast('Brand kit applied (undo with Ctrl+Z)', 'ok');
}
export { uid };
