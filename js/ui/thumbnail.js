// Thumbnail maker: finds striking frames (sharpness + colour + exposure), then composes a
// 1280×720 YouTube thumbnail with bold outlined text, colour pop, vignette and a sticker.
import { h, canvas, downloadBlob } from '../core/util.js';
import { store } from '../core/store.js';
import { projectDuration } from '../core/model.js';
import { exportStill } from '../engine/export.js';
import { assetFromCanvas } from '../engine/media.js';
import { modal, toast, selectEl, checkbox, rangeInput, colorInput } from './common.js';

const TW = 1280, TH = 720;
async function frameAt(t, w, hh) {
  const p = store.project.settings; const ar = p.width / p.height;
  const W = ar >= w / hh ? Math.round(hh * ar) : w, H = ar >= w / hh ? hh : Math.round(w / ar);
  const blob = await exportStill({ width: W & ~1, height: H & ~1, type: 'image/jpeg', quality: 0.92, t });
  const bmp = await createImageBitmap(blob); const c = canvas(w, hh); const x = c.getContext('2d');
  const s = Math.max(w / bmp.width, hh / bmp.height); x.drawImage(bmp, (w - bmp.width * s) / 2, (hh - bmp.height * s) / 2, bmp.width * s, bmp.height * s); bmp.close();
  return c;
}
function frameScore(c) {
  const x = c.getContext('2d', { willReadFrequently: true }); const { width: w, height: hh } = c; const d = x.getImageData(0, 0, w, hh).data;
  const g = new Float32Array(w * hh); let sat = 0, lum = 0;
  for (let i = 0, j = 0; i < d.length; i += 4, j++) { const r = d[i], gg = d[i + 1], b = d[i + 2]; g[j] = 0.299 * r + 0.587 * gg + 0.114 * b; lum += g[j]; const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b); sat += mx ? (mx - mn) / mx : 0; }
  let lap = 0; for (let y = 1; y < hh - 1; y++) for (let xx = 1; xx < w - 1; xx++) { const k = y * w + xx; const v = 4 * g[k] - g[k - 1] - g[k + 1] - g[k - w] - g[k + w]; lap += v * v; }
  const n = w * hh; lum /= n; sat /= n; lap /= n;
  return Math.log1p(lap) * 0.5 + sat * 3 - Math.abs(lum - 125) / 60;
}
/** Candidate times: highlight peaks, markers, then an even spread. */
function candidates() {
  const p = store.project; const D = projectDuration(p); const out = new Set();
  for (const m of p.markers) if (m.time < D) out.add(+m.time.toFixed(2));
  for (const c of Object.values(p.clips)) { const a = p.assets[c.assetId]; for (const hl of a?.highlights || []) { if (hl.status === 'reject') continue; const t = c.start + (hl.peak - c.in) / Math.max(0.01, c.props.speed.v); if (t >= c.start && t < c.start + c.duration) out.add(+t.toFixed(2)); } }
  for (let i = 1; i <= 14; i++) out.add(+((D * i) / 15).toFixed(2));
  return [...out].sort((a, b) => a - b).slice(0, 30);
}

export async function openThumbnailMaker({ t = store.ui.time, title = store.project.publish?.title || store.project.name } = {}) {
  if (projectDuration(store.project) <= 0) { toast('Timeline is empty'); return; }
  const words = title.replace(/[#|–-].*$/, '').trim().split(/\s+/);
  const S = { t, line1: words.slice(0, 3).join(' ').toUpperCase(), line2: words.slice(3, 6).join(' ').toUpperCase(), font: 'Bebas Neue', color: '#ffd400', color2: '#ffffff', stroke: '#000000', layout: 'left', size: 150, pop: 30, vignette: true, sticker: '', arrow: false };
  let frame = await frameAt(S.t, TW, TH);
  const cv = h('canvas', { width: TW, height: TH, style: { width: '100%', borderRadius: '6px', background: '#000' } });
  const draw = () => {
    const x = cv.getContext('2d'); x.clearRect(0, 0, TW, TH);
    x.filter = `saturate(${100 + S.pop * 1.6}%) contrast(${100 + S.pop * 0.6}%)`; x.drawImage(frame, 0, 0); x.filter = 'none';
    if (S.vignette) { const g = x.createRadialGradient(TW / 2, TH / 2, TH * 0.35, TW / 2, TH / 2, TW * 0.7); g.addColorStop(0, '#0000'); g.addColorStop(1, '#000a'); x.fillStyle = g; x.fillRect(0, 0, TW, TH); }
    const side = S.layout === 'left' ? 0 : S.layout === 'right' ? 1 : 0.5;
    if (S.layout !== 'center' && S.layout !== 'bottom') { const g = x.createLinearGradient(side ? TW : 0, 0, side ? TW * 0.35 : TW * 0.65, 0); g.addColorStop(0, '#000b'); g.addColorStop(1, '#0000'); x.fillStyle = g; x.fillRect(0, 0, TW, TH); }
    const lines = [[S.line1, S.color], [S.line2, S.color2]].filter(([s]) => s.trim());
    x.textBaseline = 'middle'; x.lineJoin = 'round';
    const maxW = S.layout === 'center' || S.layout === 'bottom' ? TW * 0.9 : TW * 0.58;
    const sizes = lines.map(([s], i) => { let fs = i ? S.size * 0.72 : S.size; x.font = `900 ${fs}px "${S.font}", Impact, sans-serif`; while (x.measureText(s).width > maxW && fs > 30) { fs -= 4; x.font = `900 ${fs}px "${S.font}", Impact, sans-serif`; } return fs; });
    const total = sizes.reduce((a, b) => a + b * 1.02, 0); let y = S.layout === 'bottom' ? TH - total - 40 + sizes[0] / 2 : (TH - total) / 2 + (sizes[0] || 0) / 2;
    lines.forEach(([s, col], i) => {
      const fs = sizes[i]; x.font = `900 ${fs}px "${S.font}", Impact, sans-serif`;
      x.textAlign = S.layout === 'left' ? 'left' : S.layout === 'right' ? 'right' : 'center';
      const X = S.layout === 'left' ? 56 : S.layout === 'right' ? TW - 56 : TW / 2;
      x.save(); x.translate(X, y); x.rotate(i === 0 && S.layout !== 'center' && S.layout !== 'bottom' ? -0.03 : 0);
      x.shadowColor = '#000c'; x.shadowBlur = 24; x.shadowOffsetY = 8; x.lineWidth = fs * 0.16; x.strokeStyle = S.stroke; x.strokeText(s, 0, 0);
      x.shadowColor = 'transparent'; x.fillStyle = col; x.fillText(s, 0, 0); x.restore();
      y += fs * 1.02 + (sizes[i + 1] ? 0 : 0);
    });
    if (S.sticker) { x.font = '200px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif'; x.textAlign = 'center'; x.shadowColor = '#000a'; x.shadowBlur = 30; x.fillText(S.sticker, S.layout === 'right' ? 200 : TW - 200, TH - 170); x.shadowColor = 'transparent'; }
    if (S.arrow) { x.save(); x.translate(S.layout === 'right' ? TW * 0.3 : TW * 0.7, TH * 0.42); x.rotate(S.layout === 'right' ? -2.5 : -0.6); x.fillStyle = '#ff2d2d'; x.strokeStyle = '#fff'; x.lineWidth = 10; x.beginPath(); x.moveTo(-120, -22); x.lineTo(40, -22); x.lineTo(40, -60); x.lineTo(130, 0); x.lineTo(40, 60); x.lineTo(40, 22); x.lineTo(-120, 22); x.closePath(); x.stroke(); x.fill(); x.restore(); }
  };
  await document.fonts?.load?.(`900 100px "${S.font}"`).catch(() => {});
  draw();
  const strip = h('div.thumb-strip', h('span.small.muted', 'Finding striking frames…'));
  (async () => {
    const scored = [];
    for (const ct of candidates()) { try { const c = await frameAt(ct, 192, 108); scored.push({ t: ct, c, s: frameScore(c) }); } catch {} }
    scored.sort((a, b) => b.s - a.s); strip.innerHTML = '';
    for (const f of scored.slice(0, 8)) { const el = h('div.thumb-pick', { title: `${f.t.toFixed(1)}s`, onclick: async () => { S.t = f.t; frame = await frameAt(f.t, TW, TH); draw(); } }); el.appendChild(f.c); strip.appendChild(el); }
    if (!scored.length) strip.textContent = 'No frames found.';
  })();
  const ti = (key, ph) => { const i = h('input', { type: 'text', value: S[key], placeholder: ph, oninput: () => { S[key] = i.value; draw(); } }); i.addEventListener('keydown', (e) => e.stopPropagation()); return i; };
  const ui = h('div.thumb-ui',
    h('div.row', ti('line1', 'BIG TEXT'), colorInput(S.color, (v) => { S.color = v; draw(); })),
    h('div.row', ti('line2', 'second line'), colorInput(S.color2, (v) => { S.color2 = v; draw(); })),
    h('div.row.wrap', selectEl({ 'Bebas Neue': 'Bebas Neue', Montserrat: 'Montserrat', Impact: 'Impact', Poppins: 'Poppins', Inter: 'Inter' }, S.font, async (v) => { S.font = v; await document.fonts?.load?.(`900 100px "${v}"`).catch(() => {}); draw(); }),
      selectEl({ left: 'Text left', right: 'Text right', center: 'Center', bottom: 'Bottom' }, S.layout, (v) => { S.layout = v; draw(); }),
      selectEl({ '': 'No sticker', '🔥': '🔥', '😱': '😱', '💀': '💀', '🤯': '🤯', '⭐': '⭐', '✅': '✅', '❌': '❌', '💰': '💰' }, '', (v) => { S.sticker = v; draw(); }),
      checkbox('Arrow', false, (v) => { S.arrow = v; draw(); }), checkbox('Vignette', true, (v) => { S.vignette = v; draw(); })),
    h('div.row', h('span.small.muted', 'Text size'), rangeInput(S.size, 60, 240, 2, (v) => { S.size = v; draw(); }), h('span.small.muted', 'Colour pop'), rangeInput(S.pop, 0, 80, 1, (v) => { S.pop = v; draw(); })),
    h('div.row', h('span.small.muted', 'Outline'), colorInput(S.stroke, (v) => { S.stroke = v; draw(); }), h('button.btn.small', { onclick: async () => { S.t = store.ui.time; frame = await frameAt(S.t, TW, TH); draw(); } }, 'Use playhead frame')));
  await modal('Thumbnail maker (1280×720)', h('div', cv, strip, ui), [
    { label: 'Close' },
    { label: 'Add to media', onClick: async () => { const a = await assetFromCanvas(cv, `${store.project.name} – thumbnail.png`); store.commit('Add thumbnail', (p) => (p.assets[a.id] = a)); toast('Thumbnail added to the media bin', 'ok'); return false; } },
    { label: 'Download JPG', primary: true, onClick: async () => { const b = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.92)); downloadBlob(b, `${store.project.name.replace(/[^\w\- ]+/g, '') || 'thumbnail'}.jpg`); if (b.size > 2e6) toast('Over 2 MB — YouTube may reject it; lower colour pop or use PNG→JPG elsewhere', 'err'); return false; } },
  ], { width: '820px' });
}
