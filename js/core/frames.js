// Frames & grids (v2.2, Canva-style). A frame is a shape (rectangle, rounded, circle, heart, star, arch…)
// that a photo or video fills: the clip carries clip.frame = { shape, w, h, r, iz, ix, iy, placeholder }.
// The clip's own transform (position, scale, rotation, animations) moves the frame; the picture inside always
// covers it, and can be zoomed (iz ≥ 1) and slid (ix / iy, −1…1 of the overflow) without leaving the shape.
// An empty frame is a solid clip with placeholder: true, filled by dropping media on it or "Fill…".
// Grid layouts are sets of frames over a background, each on its own track, grouped.
import { store } from './store.js';
import { uid, clamp } from './util.js';
import { newClip, newTrack, clipEnd } from './model.js';

export const FRAME_SHAPES = { rect: 'Rectangle', rounded: 'Rounded', circle: 'Circle', arch: 'Arch', heart: 'Heart', star: 'Star', hex: 'Hexagon', diamond: 'Diamond' };

/** Build the frame outline as a path centred on 0,0 (w × h box). */
export function framePath(ctx, shape, w, h, r = 0) {
  const x0 = -w / 2, y0 = -h / 2;
  ctx.beginPath();
  switch (shape) {
    case 'rounded': { const rr = Math.min(r || Math.min(w, h) * 0.08, w / 2, h / 2); ctx.roundRect ? ctx.roundRect(x0, y0, w, h, rr) : ctx.rect(x0, y0, w, h); break; }
    case 'circle': ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2); break;
    case 'arch': { const rr = w / 2; ctx.moveTo(x0, h / 2); ctx.lineTo(x0, y0 + rr); ctx.arc(0, y0 + rr, rr, Math.PI, 0); ctx.lineTo(w / 2, h / 2); ctx.closePath(); break; }
    case 'heart': {
      const s = Math.min(w, h * 1.08);
      ctx.moveTo(0, h / 2);
      ctx.bezierCurveTo(-s * 0.62, h * 0.12, -s * 0.5, -h * 0.5, 0, -h * 0.22);
      ctx.bezierCurveTo(s * 0.5, -h * 0.5, s * 0.62, h * 0.12, 0, h / 2);
      ctx.closePath(); break;
    }
    case 'star': {
      for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, k = i % 2 ? 0.45 : 1; const px = Math.cos(a) * (w / 2) * k, py = Math.sin(a) * (h / 2) * k + h * 0.05; i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
      ctx.closePath(); break;
    }
    case 'hex': for (let i = 0; i < 6; i++) { const a = (i * Math.PI) / 3; const px = Math.cos(a) * (w / 2), py = Math.sin(a) * (h / 2); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); } ctx.closePath(); break;
    case 'diamond': ctx.moveTo(0, y0); ctx.lineTo(w / 2, 0); ctx.lineTo(0, h / 2); ctx.lineTo(x0, 0); ctx.closePath(); break;
    default: ctx.rect(x0, y0, w, h);
  }
}

/**
 * Where the picture goes inside a frame: it covers the w × h box (keeping its aspect sa = width / height),
 * zoomed by iz and slid by ix / iy within the overflow. → { x, y, w, h } centred box in frame units.
 */
export function coverRect(sa, w, h, iz = 1, ix = 0, iy = 0) {
  let dw, dh;
  if (sa > w / h) { dh = h; dw = h * sa; } else { dw = w; dh = w / sa; }
  const z = Math.max(1, iz || 1); dw *= z; dh *= z;
  return { x: clamp(ix || 0, -1, 1) * (dw - w) / 2, y: clamp(iy || 0, -1, 1) * (dh - h) / 2, w: dw, h: dh };
}

// ── grid layouts: cells as fractions of the frame (x, y = top-left), with a gap between them ──
export const LAYOUTS = {
  full: { name: 'Full frame', cells: [[0, 0, 1, 1]], gap: 0 },
  split2: { name: 'Side by side', cells: [[0, 0, 0.5, 1], [0.5, 0, 0.5, 1]] },
  stack2: { name: 'Top & bottom', cells: [[0, 0, 1, 0.5], [0, 0.5, 1, 0.5]] },
  cols3: { name: '3 columns', cells: [[0, 0, 1 / 3, 1], [1 / 3, 0, 1 / 3, 1], [2 / 3, 0, 1 / 3, 1]] },
  grid4: { name: '2 × 2 grid', cells: [[0, 0, 0.5, 0.5], [0.5, 0, 0.5, 0.5], [0, 0.5, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]] },
  big2: { name: 'Big + 2', cells: [[0, 0, 2 / 3, 1], [2 / 3, 0, 1 / 3, 0.5], [2 / 3, 0.5, 1 / 3, 0.5]] },
  big3: { name: 'Big + 3 below', cells: [[0, 0, 1, 0.62], [0, 0.62, 1 / 3, 0.38], [1 / 3, 0.62, 1 / 3, 0.38], [2 / 3, 0.62, 1 / 3, 0.38]] },
  pip: { name: 'Picture in picture', cells: [[0, 0, 1, 1, 'rect', 0], [0.66, 0.06, 0.28, 0.28 * 16 / 9, 'circle', 0]], gap: 0 },
  polaroids: { name: 'Three polaroids', cells: [[0.06, 0.16, 0.27, 0.6, 'rounded', -6], [0.365, 0.12, 0.27, 0.6, 'rounded', 2], [0.67, 0.18, 0.27, 0.6, 'rounded', 7]], gap: 0 },
};

/** Frame boxes of a layout in project px (x, y = centre, around the frame centre), with gap and outer margin. */
export function layoutBoxes(key, W, H, gap = null) {
  const L = LAYOUTS[key] || LAYOUTS.full; const g = gap ?? (L.gap ?? Math.round(Math.min(W, H) * 0.018));
  return L.cells.map(([cx, cy, cw, ch, shape = 'rect', rot = 0]) => {
    const left = cx * W, top = cy * H, w = cw * W, hh = ch * H;
    // gaps: half on each inner side, full on the outer edges
    const gl = cx <= 1e-6 ? g : g / 2, gr = cx + cw >= 1 - 1e-6 ? g : g / 2, gt = cy <= 1e-6 ? g : g / 2, gb = cy + ch >= 1 - 1e-6 ? g : g / 2;
    const bw = Math.max(20, w - gl - gr), bh = Math.max(20, hh - gt - gb);
    return { x: Math.round(left + gl + bw / 2 - W / 2), y: Math.round(top + gt + bh / 2 - H / 2), w: Math.round(bw), h: Math.round(bh), shape, rot };
  });
}

const PLACEHOLDER = '#2b2b38';
/** A frame clip (inside a commit): filled with the asset, or an empty placeholder. */
export function makeFrameClip(p, { trackId, start, duration, box, shape, asset = null, name }) {
  const c = asset ? newClip(asset.kind === 'image' ? 'image' : 'video', { assetId: asset.id, trackId, start, duration: asset.kind === 'video' ? Math.min(duration, asset.duration || duration) : duration, name: name || asset.name })
    : newClip('solid', { trackId, start, duration, name: name || 'Frame', color: PLACEHOLDER });
  if (!asset) c.solid = { color: PLACEHOLDER };
  c.props.x.v = box.x; c.props.y.v = box.y; if (box.rot) c.props.rotation.v = box.rot;
  c.frame = { shape: shape || box.shape || 'rect', w: box.w, h: box.h, r: 0, iz: 1, ix: 0, iy: 0, placeholder: !asset };
  return c;
}

/** Put a frame or a grid at the playhead. assetIds fill the cells in order (the rest stay empty). Returns the clip ids. */
export function insertLayout(key, { at = store.ui.time, duration = 5, assetIds = [], shape = null, background = '#f4f1ea', size = null } = {}) {
  const ids = [];
  store.commit(`Add ${LAYOUTS[key]?.name || 'frame'}`, (p) => {
    const W = p.settings.width, H = p.settings.height, boxes = layoutBoxes(key, W, H);
    if (size && boxes.length === 1) { boxes[0].w = size[0]; boxes[0].h = size[1]; }
    const grp = boxes.length > 1 ? uid('grp') : null;
    const addTrack = () => { const t = newTrack('video', `V${p.tracks.filter((x) => x.kind === 'video').length + 1}`); p.tracks.splice(0, 0, t); return t; };
    if (background && boxes.length > 1 && LAYOUTS[key]?.gap !== 0 || (background && key === 'polaroids')) {
      const bg = newClip('solid', { trackId: addTrack().id, start: at, duration, name: 'Background', color: background }); bg.solid = { color: background }; bg.groupId = grp; p.clips[bg.id] = bg; ids.push(bg.id);
    }
    boxes.forEach((box, i) => {
      const a = assetIds[i] ? p.assets[assetIds[i]] : null;
      const c = makeFrameClip(p, { trackId: addTrack().id, start: at, duration, box, shape: shape || box.shape, asset: a && (a.kind === 'image' || a.kind === 'video') ? a : null, name: `Frame ${i + 1}` });
      c.groupId = grp; p.clips[c.id] = c; ids.push(c.id);
    });
  });
  store.select(ids.filter((id) => store.project.clips[id]?.frame));
  return ids;
}

/** Turn the selected picture clip into a framed one (or change its shape). */
export function setFrameShape(clipId, shape) {
  store.commit(`Frame: ${FRAME_SHAPES[shape] || shape}`, (p) => {
    const c = p.clips[clipId]; if (!c) return;
    if (shape === 'none') { delete c.frame; return; }
    if (c.frame) { c.frame.shape = shape; return; }
    const W = p.settings.width, H = p.settings.height, a = p.assets[c.assetId];
    const ar = a?.width && a?.height ? a.width / a.height : W / H;
    const side = Math.round(Math.min(W, H) * 0.7);
    const w = shape === 'circle' || shape === 'star' || shape === 'hex' || shape === 'heart' || shape === 'diamond' ? side : ar >= 1 ? Math.round(side * Math.min(ar, 1.6)) : side;
    const h = shape === 'arch' ? Math.round(side * 1.15) : shape === 'circle' || shape === 'star' || shape === 'hex' || shape === 'heart' || shape === 'diamond' ? side : ar >= 1 ? side : Math.round(side / Math.max(ar, 0.6));
    c.frame = { shape, w, h, r: 0, iz: 1, ix: 0, iy: 0, placeholder: false };
    c.props.scaleX.v = 100; c.props.scaleY.v = 100;
  });
}

/** Fill a frame (or replace its picture) with a media asset, keeping the frame, place and timing. */
export function fillFrame(clipId, assetId) {
  const p0 = store.project, a = p0.assets[assetId], c0 = p0.clips[clipId];
  if (!a || !c0?.frame || (a.kind !== 'image' && a.kind !== 'video')) return false;
  store.commit(`Fill frame with ${a.name}`, (p) => {
    const c = p.clips[clipId];
    c.type = a.kind === 'image' ? 'image' : 'video'; c.assetId = a.id; c.in = 0; c.name = a.name;
    if (a.kind === 'video' && a.duration) c.duration = Math.min(c.duration, a.duration);
    delete c.solid; c.frame.placeholder = false; c.frame.ix = 0; c.frame.iy = 0; c.frame.iz = 1;
    c.fit = 'fit';
  });
  return true;
}

/** Empty frames (placeholders) on the timeline, in time then top-to-bottom order. */
export const emptyFrames = (p = store.project) => Object.values(p.clips).filter((c) => c.frame?.placeholder).sort((a, b) => a.start - b.start || p.tracks.findIndex((t) => t.id === a.trackId) - p.tracks.findIndex((t) => t.id === b.trackId));

/** Fill every empty frame with the given assets in order (one undo step). Returns how many were filled. */
export function fillEmptyFrames(assetIds) {
  const list = emptyFrames(); const pics = assetIds.filter((id) => ['image', 'video'].includes(store.project.assets[id]?.kind));
  const n = Math.min(list.length, pics.length); if (!n) return 0;
  store.beginGesture('Fill frames');
  for (let i = 0; i < n; i++) fillFrame(list[i].id, pics[i]);
  store.endGesture();
  return n;
}
export { clipEnd };

// ── device mockups (v2.3): a frame whose screen sits in a phone, tablet, laptop, TV or browser window ──
// h: screen height as a fraction of the project height; aspect: screen width / height; r: screen corner radius (× screen width)
export const DEVICES = {
  phone: { name: 'Phone', aspect: 9 / 19.5, h: 0.74, r: 0.11 },
  tablet: { name: 'Tablet', aspect: 4 / 3, h: 0.62, r: 0.03 },
  laptop: { name: 'Laptop', aspect: 16 / 10, h: 0.52, r: 0.01 },
  tv: { name: 'TV', aspect: 16 / 9, h: 0.6, r: 0.004 },
  browser: { name: 'Browser window', aspect: 16 / 10, h: 0.62, r: 0.004 },
};
/** Screen size (px) of a device in a W × H project. */
export function deviceBox(device, W, H) {
  const D = DEVICES[device] || DEVICES.phone; let h = Math.round(H * D.h), w = Math.round(h * D.aspect);
  if (w > W * 0.8) { w = Math.round(W * 0.8); h = Math.round(w / D.aspect); }
  return { w, h };
}
export const deviceScreenR = (F) => (DEVICES[F.device]?.r || 0) * F.w;
const rr = (x, X, Y, w, h, r) => { x.beginPath(); x.roundRect ? x.roundRect(X, Y, w, h, r) : x.rect(X, Y, w, h); };
/** Draw a device around a w × h screen centred on 0,0. part 'back' = body (behind the picture), 'front' = details over it. */
export function drawDevice(x, F, part) {
  const w = F.w, h = F.h, d = F.device, light = F.deviceColor === 'light';
  const body = light ? '#e8e8ee' : '#141418', edge = light ? '#b9b9c4' : '#3a3a44';
  x.save();
  if (part === 'back') {
    x.shadowColor = '#00000066'; x.shadowBlur = Math.min(w, h) * 0.08; x.shadowOffsetY = Math.min(w, h) * 0.03;
    x.fillStyle = body; x.strokeStyle = edge; x.lineWidth = Math.max(1, w * 0.004);
    if (d === 'phone') { const b = w * 0.045; rr(x, -w / 2 - b, -h / 2 - b, w + 2 * b, h + 2 * b, w * 0.15); x.fill(); x.shadowColor = 'transparent'; x.stroke(); }
    else if (d === 'tablet') { const b = w * 0.05; rr(x, -w / 2 - b, -h / 2 - b, w + 2 * b, h + 2 * b, w * 0.06); x.fill(); x.shadowColor = 'transparent'; x.stroke(); }
    else if (d === 'laptop') {
      const b = w * 0.03, bb = w * 0.05; rr(x, -w / 2 - b, -h / 2 - b, w + 2 * b, h + b + bb, w * 0.03); x.fill(); x.shadowColor = 'transparent'; x.stroke();
      const y0 = h / 2 + bb, bw = w * 1.24; x.fillStyle = light ? '#d4d4dc' : '#2a2a31';
      x.beginPath(); x.moveTo(-bw / 2, y0); x.lineTo(bw / 2, y0); x.lineTo(bw / 2 - w * 0.02, y0 + w * 0.035); x.lineTo(-bw / 2 + w * 0.02, y0 + w * 0.035); x.closePath(); x.fill();
      x.fillStyle = edge; rr(x, -w * 0.08, y0, w * 0.16, w * 0.012, w * 0.006); x.fill();
    } else if (d === 'tv') {
      const b = w * 0.012; rr(x, -w / 2 - b, -h / 2 - b, w + 2 * b, h + 2 * b, w * 0.008); x.fill(); x.shadowColor = 'transparent';
      x.fillStyle = edge; for (const sx of [-0.32, 0.32]) { x.beginPath(); x.moveTo(sx * w - w * 0.01, h / 2 + b); x.lineTo(sx * w - w * 0.04, h / 2 + b + w * 0.07); x.lineTo(sx * w + w * 0.04, h / 2 + b + w * 0.07); x.lineTo(sx * w + w * 0.01, h / 2 + b); x.fill(); }
    } else if (d === 'browser') {
      const bar = Math.max(18, h * 0.075); x.fillStyle = light ? '#f2f2f6' : '#26262e'; rr(x, -w / 2, -h / 2 - bar, w, h + bar, w * 0.012); x.fill(); x.shadowColor = 'transparent';
      ['#ff5f57', '#febc2e', '#28c840'].forEach((c, i) => { x.fillStyle = c; x.beginPath(); x.arc(-w / 2 + bar * (0.6 + i * 0.55), -h / 2 - bar / 2, bar * 0.17, 0, Math.PI * 2); x.fill(); });
      x.fillStyle = light ? '#ffffff' : '#3a3a44'; rr(x, -w * 0.25, -h / 2 - bar * 0.75, w * 0.5, bar * 0.5, bar * 0.25); x.fill();
    }
  } else if (d === 'phone') { x.fillStyle = '#050507'; rr(x, -w * 0.16, -h / 2 + w * 0.035, w * 0.32, w * 0.09, w * 0.045); x.fill(); }
  else if (d === 'tablet') { x.fillStyle = edge; x.beginPath(); x.arc(0, -h / 2 - w * 0.025, w * 0.008, 0, Math.PI * 2); x.fill(); }
  else if (d === 'laptop') { x.fillStyle = edge; x.beginPath(); x.arc(0, -h / 2 - w * 0.015, w * 0.005, 0, Math.PI * 2); x.fill(); }
  x.restore();
}

/** Put the selected picture clip in a device (or take it out: device null), or add an empty mockup at the playhead. */
export function setDevice(clipId, device, { color = 'dark' } = {}) {
  store.commit(device ? `Mockup: ${DEVICES[device]?.name || device}` : 'Remove mockup', (p) => {
    const c = p.clips[clipId]; if (!c) return;
    if (!device) { if (c.frame) { delete c.frame.device; delete c.frame.deviceColor; c.frame.shape = 'rect'; } return; }
    const { w, h } = deviceBox(device, p.settings.width, p.settings.height);
    c.frame = { ...(c.frame || { iz: 1, ix: 0, iy: 0, placeholder: false }), shape: 'rounded', w, h, r: 0, device, deviceColor: color };
    c.props.scaleX.v = 100; c.props.scaleY.v = 100; c.props.rotation.v = c.props.rotation.k?.length ? c.props.rotation.v : 0;
    if (device === 'laptop' || device === 'browser') c.props.y.v = Math.round(-p.settings.height * 0.03); else c.props.y.v = 0;
  });
}
export function insertMockup(device, { at = store.ui.time, duration = 5, assetId = null } = {}) {
  store.beginGesture(`Add ${DEVICES[device]?.name || 'device'} mockup`);
  const ids = insertLayout('full', { at, duration, assetIds: assetId ? [assetId] : [], background: null, size: [10, 10] });
  const id = ids.find((x) => store.project.clips[x]?.frame); if (id) setDevice(id, device);
  store.endGesture();
  return id;
}
