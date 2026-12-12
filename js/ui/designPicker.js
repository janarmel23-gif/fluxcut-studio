// Canva-style pickers (v2.2): Frames & grids, and video Templates. Each card is a small drawing of the layout,
// so it shows what you get before you click. Everything they add is ordinary clips you can change.
import { h } from '../core/util.js';
import { store } from '../core/store.js';
import { modal, toast, checkbox } from './common.js';
import { LAYOUTS, FRAME_SHAPES, framePath, layoutBoxes, insertLayout, fillEmptyFrames, emptyFrames, DEVICES, deviceBox, drawDevice, setDevice, insertMockup } from '../core/frames.js';
import { TEMPLATES, applyTemplate, sceneBoxes } from '../core/templates.js';

const pictureAssets = () => Object.values(store.project.assets).filter((a) => (a.kind === 'image' || a.kind === 'video') && !a.internal);

/** Small drawing of frame boxes on a background (cw × ch canvas). */
function sketch(boxes, W, H, { bg = '#f4f1ea', cw = 150 } = {}) {
  const ch = Math.round((cw * H) / W), c = h('canvas', { width: cw * 2, height: ch * 2 }); c.style.width = cw + 'px'; c.style.height = ch + 'px';
  const x = c.getContext('2d'), k = (cw * 2) / W;
  x.fillStyle = bg; x.fillRect(0, 0, c.width, c.height);
  const cols = ['#8b7dff', '#2ee2d0', '#f472b6', '#facc15', '#60a5fa'];
  boxes.forEach((b, i) => {
    x.save(); x.translate(c.width / 2 + b.x * k, c.height / 2 + b.y * k); if (b.rot) x.rotate((b.rot * Math.PI) / 180);
    if (b.text) { x.fillStyle = b.color || '#222'; x.font = `800 ${Math.max(10, b.size * k)}px Inter`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(b.text, 0, 0); x.restore(); return; }
    framePath(x, b.shape || 'rect', b.w * k, b.h * k, 0); x.fillStyle = cols[i % cols.length] + 'cc'; x.fill();
    x.restore();
  });
  return c;
}
const card = (title, sub, canvasEl, onPick) => h('button.dp-card', { title: `${title}: click to add at the playhead`, onclick: onPick }, canvasEl, h('b', title), sub ? h('span', sub) : null);

/** Frames & grids: single shaped frames and multi-picture layouts. */
export function openFramesPicker() {
  let close = () => {};
  const p = store.project, W = p.settings.width, H = p.settings.height;
  const sel = store.selectedClips.filter((c) => c.type === 'image' || c.type === 'video');
  let fill = pictureAssets().length > 0;
  const fillChk = checkbox('Fill with my photos and videos (in media-bin order)', fill, (v) => (fill = v));
  const done = (ids) => { close(); const n = ids.filter((id) => store.project.clips[id]?.frame?.placeholder).length; toast(n ? `Added. Drop a photo or video on each empty frame (or select one and use Fill on the toolbar)` : 'Added', 'ok', 4500); };
  const assets = () => (fill ? pictureAssets().map((a) => a.id) : []);
  const shapes = Object.entries(FRAME_SHAPES).map(([k, n]) => card(n, sel.length ? 'frame the selected clip' : 'empty frame', sketch([{ x: 0, y: 0, w: Math.min(W, H) * 0.7, h: Math.min(W, H) * (k === 'arch' ? 0.8 : 0.7), shape: k }], W, H, { bg: '#20202a' }), () => {
    if (sel.length) { import('../core/frames.js').then((F) => { for (const c of sel) F.setFrameShape(c.id, k); }); close(); toast(`${n} frame. Drag the picture's corners to resize the frame`, 'ok'); return; }
    const s = Math.round(Math.min(W, H) * 0.7);
    done(insertLayout('full', { shape: k, assetIds: assets().slice(0, 1), background: null, size: [s, k === 'arch' ? Math.round(s * 1.15) : s] }));
  }));
  const grids = Object.entries(LAYOUTS).filter(([k]) => k !== 'full').map(([k, L]) => card(L.name, `${L.cells.length} pictures`, sketch(layoutBoxes(k, W, H), W, H), () => done(insertLayout(k, { assetIds: assets() }))));
  const mock = (k) => { const { w, h: hh } = deviceBox(k, W, H), cw = 150, ch = Math.round((cw * H) / W), c = h('canvas', { width: cw * 2, height: ch * 2 }); c.style.width = cw + 'px'; c.style.height = ch + 'px'; const x = c.getContext('2d'), kk = (cw * 2) / W; x.fillStyle = '#e9e7f5'; x.fillRect(0, 0, c.width, c.height); x.translate(c.width / 2, c.height / 2 - (k === 'laptop' || k === 'browser' ? 0.03 * H * kk : 0)); x.scale(kk, kk); const F = { w, h: hh, device: k }; drawDevice(x, F, 'back'); x.fillStyle = '#8b7dffcc'; framePath(x, 'rounded', w, hh, (DEVICES[k].r || 0) * w); x.fill(); drawDevice(x, F, 'front'); return c; };
  const mockups = Object.entries(DEVICES).map(([k, d]) => card(d.name, sel.length ? 'put the selected clip in it' : 'empty screen to fill', mock(k), () => {
    if (sel.length) { for (const c of sel) setDevice(c.id, k); close(); toast(`${d.name} mockup. Use Frame on the toolbar to zoom or slide the picture on the screen`, 'ok'); return; }
    insertMockup(k, { assetId: fill ? pictureAssets()[0]?.id : null }); close(); toast(`${d.name} mockup added`, 'ok');
  }));
  const empties = emptyFrames().length;
  modal('📐 Frames, grids & mockups', h('div.dp',
    h('div.small.muted', 'Photos and videos fill the shape and stay inside it. Select a frame to zoom or slide the picture, change its shape, or fill it.'),
    h('div.row', { style: { margin: '6px 0' } }, fillChk, empties ? h('button.btn.small', { onclick: () => { const n = fillEmptyFrames(pictureAssets().map((a) => a.id)); close(); toast(n ? `Filled ${n} empty frame${n === 1 ? '' : 's'}` : 'Import photos or videos first'); } }, `Fill ${empties} empty frame${empties === 1 ? '' : 's'}`) : null),
    h('div.txt-gh', 'Grids'), h('div.dp-grid', grids),
    h('div.txt-gh', 'Mockups'), h('div.dp-grid', mockups),
    h('div.txt-gh', sel.length ? `Frame shapes (for the ${sel.length} selected clip${sel.length === 1 ? '' : 's'})` : 'Frame shapes'), h('div.dp-grid', shapes)), [{ label: 'Close' }], { width: 'min(860px, 94vw)', onOpen: (_, c) => (close = c) });
}

/** Video templates: a few ready-made edits with empty frames and text to replace. */
export function openTemplatesPicker() {
  let close = () => {};
  const p = store.project, empty = !Object.keys(p.clips).length;
  let fill = pictureAssets().length > 0;
  const cards = TEMPLATES.map((T) => {
    const [aw, ah] = T.aspect === '9:16' ? [1080, 1920] : T.aspect === '1:1' ? [1080, 1080] : [1920, 1080];
    const s0 = T.scenes[0], boxes = [...sceneBoxes(s0, aw, ah).boxes, ...(s0.texts || []).map((t) => ({ text: t.content.split('\n')[0].slice(0, 18), x: (t.x || 0) * aw, y: (t.y || 0) * ah, size: (t.size || 0.08) * ah * 0.9, color: t.color }))];
    return card(T.name, `${T.aspect} · ${T.scenes.length} scene${T.scenes.length === 1 ? '' : 's'} · ${Math.round(T.scenes.reduce((a, s) => a + s.duration, 0))} s`, sketch(boxes, aw, ah, { bg: s0.bg || '#f4f1ea', cw: T.aspect === '9:16' ? 84 : 150 }), () => {
      close();
      const r = applyTemplate(T.key, { assetIds: fill ? pictureAssets().map((a) => a.id) : [] });
      toast(`${T.name}: ${r.scenes} scenes added${r.empty ? `. Drop media on the ${r.empty} empty frame${r.empty === 1 ? '' : 's'}` : ''}, then double-click a title to change the words`, 'ok', 6000);
    });
  });
  modal('🧩 Templates', h('div.dp',
    h('div.small.muted', empty ? 'Pick one to start: it sets the frame size and adds the scenes.' : 'Pick one: its scenes are added after the end of your timeline.'),
    h('div.row', { style: { margin: '6px 0' } }, checkbox('Fill the frames with my photos and videos', fill, (v) => (fill = v))),
    h('div.dp-grid', cards)), [{ label: 'Close' }], { width: 'min(860px, 94vw)', onOpen: (_, c) => (close = c) });
}
