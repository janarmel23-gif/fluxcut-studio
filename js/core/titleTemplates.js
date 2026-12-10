// @ts-check
// Your own title templates: a group of text / shape / sticker layers saved with the fields you want to change
// each time (words, colours) and its length. Kept in this browser (localStorage), usable in every project.
// Inserting one asks for the fields, fits the length and frame size, and puts the layers above the picture.
import { store } from './store.js';
import { uid } from './util.js';
import { clipEnd } from './model.js';
import { overlayTrack } from './ops.js';

/** @typedef {import('../../types/fluxcut').Clip} Clip */
const KEY = 'fc-title-templates';
const ALLOWED = new Set(['text', 'shape', 'solid', 'caption', 'generator', 'null']);
/** Can this clip go into a template? (media clips can't: their file isn't in other projects) @param {Clip} c */
export const templatable = (c) => !!c && !c.assetId && ALLOWED.has(c.type);

export function savedTitleTemplates() { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } }
function store_(list) { try { localStorage.setItem(KEY, JSON.stringify(list)); return true; } catch { return false; } }

/** Fields a user may want to change for these layers. @param {Clip[]} clips */
export function candidateFields(clips) {
  const out = [];
  clips.forEach((c, layer) => {
    if (c.type === 'text' && c.text) {
      out.push({ layer, key: 'text', label: `Text: “${String(c.text.content || '').slice(0, 24)}”`, value: c.text.content || '' });
      if (c.text.color) out.push({ layer, key: 'color', label: `Colour of “${String(c.text.content || '').slice(0, 14)}”`, value: c.text.color });
    } else if (c.shape?.fill) out.push({ layer, key: 'fill', label: `Colour of ${c.name || 'shape'}`, value: c.shape.fill });
  });
  return out;
}

/** Build a template from clips (top → bottom order is kept). @param {string} name @param {Clip[]} clips @param {{layer:number,key:string,label:string}[]} [fields] */
export function makeTitleTemplate(name, clips, fields, p = store.project) {
  const use = clips.filter(templatable);
  if (!use.length) throw new Error('Select titles, shapes or stickers (not videos or photos)');
  const order = (c) => p.tracks.findIndex((t) => t.id === c.trackId);
  use.sort((a, b) => order(b) - order(a)); // bottom first
  const t0 = Math.min(...use.map((c) => c.start)), t1 = Math.max(...use.map(clipEnd));
  const layers = use.map((c) => { const x = structuredClone(c); x.start -= t0; x.trackId = null; delete x.connectedTo; delete x.connOffset; x.groupId = null; x.linkId = null; return { kind: p.tracks.find((t) => t.id === c.trackId)?.kind || 'text', clip: x }; });
  const all = candidateFields(layers.map((l) => l.clip));
  const f = (fields ?? all).map(({ layer, key, label }) => ({ layer, key, label }));
  return { id: uid('ttpl'), name: name || 'Title template', created: Date.now(), duration: t1 - t0, w: p.settings.width, h: p.settings.height, layers, fields: f };
}
export function saveTitleTemplate(tpl) { const list = savedTitleTemplates().filter((t) => t.name !== tpl.name); list.unshift(tpl); return store_(list); }
export function deleteTitleTemplate(id) { store_(savedTitleTemplates().filter((t) => t.id !== id)); }

/** Clips for a template with these values, starting at `at`, `duration` long, sized for W×H (no track yet). */
export function templateLayers(tpl, values = {}, at = 0, duration = tpl.duration, W = tpl.w, H = tpl.h) {
  const f = tpl.duration > 0 ? duration / tpl.duration : 1, sx = W / (tpl.w || W), sy = H / (tpl.h || H), ss = Math.min(sx, sy);
  const scaleKeys = (pr) => { if (pr?.k?.length && f !== 1) for (const k of pr.k) k.t *= f; };
  return tpl.layers.map(({ kind, clip }, layer) => {
    const c = structuredClone(clip); c.id = uid('clp');
    c.start = at + c.start * f; c.duration = c.duration * f;
    for (const pr of Object.values(c.props || {})) scaleKeys(pr);
    for (const fx of c.effects || []) for (const pr of Object.values(fx.params || {})) scaleKeys(pr);
    if (sx !== 1 || sy !== 1) {
      if (c.props?.x) { c.props.x.v *= sx; for (const k of c.props.x.k || []) k.v *= sx; }
      if (c.props?.y) { c.props.y.v *= sy; for (const k of c.props.y.k || []) k.v *= sy; }
      if (c.text?.size) c.text.size = Math.round(c.text.size * ss);
      if (c.shape?.w) { c.shape.w *= ss; c.shape.h *= ss; }
    }
    for (const fl of tpl.fields) {
      if (fl.layer !== layer || values[`${layer}:${fl.key}`] == null) continue;
      const v = values[`${layer}:${fl.key}`];
      if (fl.key === 'text' && c.text) c.text.content = String(v);
      else if (fl.key === 'color' && c.text) c.text.color = String(v);
      else if (fl.key === 'fill' && c.shape) c.shape.fill = String(v);
    }
    return { kind, clip: c };
  });
}
/** Insert at the playhead: one undo step, layers grouped and placed above the picture. */
export function insertTitleTemplate(tpl, values = {}, duration = tpl.duration, at = store.ui.time) {
  const { width: W, height: H } = store.project.settings, gid = uid('grp'); let first = null;
  store.commit(`Add “${tpl.name}”`, (p) => {
    for (const { kind, clip } of templateLayers(tpl, values, at, duration, W, H)) {
      const tr = overlayTrack(p, clip.start, clip.duration, kind === 'audio' ? 'text' : kind);
      clip.trackId = tr.id; clip.groupId = tpl.layers.length > 1 ? gid : null; p.clips[clip.id] = clip;
      if (clip.type === 'text' && !first) first = clip.id;
    }
  });
  if (first) store.select([first]);
  return first;
}
