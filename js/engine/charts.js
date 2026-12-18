// Animated charts (v2.5, like Canva's): bar, horizontal bar, line, pie and donut charts drawn from a small table,
// growing in over `grow` seconds (bars rise one after another, the line draws itself, the pie sweeps round, the
// numbers count up). A chart is a shape clip with shape = { kind: 'chart', w, h, chart: {...} }; it stays sharp at any size.

export const CHART_TYPES = { bar: 'Bars', hbar: 'Horizontal bars', line: 'Line', pie: 'Pie', donut: 'Donut' };
export const PALETTES = {
  vivid: ['#8b7dff', '#2ee2d0', '#ff3ea5', '#ffd400', '#60a5fa', '#34d399', '#fb923c', '#f87171'],
  ocean: ['#0ea5e9', '#22d3ee', '#2dd4bf', '#38bdf8', '#818cf8', '#a5b4fc', '#5eead4', '#7dd3fc'],
  sunset: ['#f97316', '#fb7185', '#f43f5e', '#fbbf24', '#e879f9', '#fca5a5', '#fdba74', '#fde047'],
  mono: ['#f8fafc', '#cbd5e1', '#94a3b8', '#64748b', '#e2e8f0', '#475569', '#f1f5f9', '#334155'],
  forest: ['#16a34a', '#65a30d', '#84cc16', '#22c55e', '#10b981', '#4ade80', '#a3e635', '#15803d'],
};
export const defaultChart = () => ({
  type: 'bar', title: 'Sales by month', labels: ['Jan', 'Feb', 'Mar', 'Apr', 'May'], values: [12, 19, 15, 26, 31],
  palette: 'vivid', prefix: '', suffix: '', showValues: true, grow: 1.6, text: '#ffffff', grid: '#ffffff33', card: true,
});

/** "Label, 12" / "Label<tab>12" / "Label 12" per line (also "Label: 12", "Label = 12%") → { labels, values }. */
export function parseTable(text) {
  const labels = [], values = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim(); if (!line) continue;
    const m = line.match(/^(.*?)[\s,;:=\t]+([-+]?[\d.,]*\d)\s*%?\s*$/);
    if (!m) continue;
    const v = Number(m[2].replace(/,(?=\d{3}\b)/g, '').replace(',', '.')); if (!Number.isFinite(v)) continue;
    labels.push(m[1].replace(/[,;:=\t]+$/, '').trim() || `Item ${labels.length + 1}`); values.push(v);
  }
  return { labels, values };
}
/** The table back as text (for editing). */
export const tableText = (c) => c.labels.map((l, i) => `${l}, ${c.values[i]}`).join('\n');

/** A round axis top above max: 1, 2, 2.5 or 5 × a power of ten. */
export function niceMax(max) {
  if (!(max > 0)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(max))), f = max / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}
/** A number as shown on the chart, with prefix / suffix and thousands separators. */
export function fmtValue(v, c, digits = null) {
  const d = digits ?? (Math.abs(v) < 10 && v % 1 ? 1 : 0);
  return `${c.prefix || ''}${Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}${c.suffix || ''}`;
}
/** Grow-in progress of item i of n at chart time t (0–1, eased, staggered). */
export function itemProgress(t, grow, i, n) {
  if (!(grow > 0)) return 1;
  const span = grow * 0.55, delay = n > 1 ? ((grow - span) * i) / (n - 1) : 0;
  const u = Math.max(0, Math.min(1, (t - delay) / span));
  return 1 - Math.pow(1 - u, 3);
}

/** Draw the chart into a w × h box at scale k (px per chart unit), t seconds into the clip. */
export function drawChart(x, c, w, h, t = 99, k = 1) {
  const n = Math.max(0, Math.min(c.labels.length, c.values.length)), cols = PALETTES[c.palette] || PALETTES.vivid;
  const W = w * k, H = h * k, pad = Math.min(W, H) * 0.06, f = (s) => Math.max(8, s * k);
  x.save();
  if (c.card) { x.fillStyle = '#0b0b12cc'; x.beginPath(); x.roundRect ? x.roundRect(0, 0, W, H, Math.min(W, H) * 0.04) : x.rect(0, 0, W, H); x.fill(); }
  x.fillStyle = c.text || '#fff'; x.textBaseline = 'alphabetic';
  let top = pad;
  if (c.title) { x.font = `800 ${f(Math.min(w, h) * 0.075)}px Inter, Poppins, sans-serif`; x.textAlign = 'left'; x.globalAlpha = Math.min(1, t * 3); x.fillText(c.title, pad, top + f(Math.min(w, h) * 0.07)); x.globalAlpha = 1; top += f(Math.min(w, h) * 0.12); }
  const lab = f(Math.min(w, h) * 0.04), area = { x: pad, y: top, w: W - pad * 2, h: H - top - pad };
  if (!n) { x.restore(); return; }
  const max = niceMax(Math.max(...c.values.map(Math.abs), 1e-9));
  if (c.type === 'pie' || c.type === 'donut') {
    const legendW = area.w * 0.38, R = Math.min(area.w - legendW, area.h) / 2 * 0.92, cx = area.x + (area.w - legendW) / 2, cy = area.y + area.h / 2;
    const total = c.values.reduce((a, v) => a + Math.max(0, v), 0) || 1, sweep = itemProgress(t, c.grow, 0, 1);
    let a0 = -Math.PI / 2;
    c.values.slice(0, n).forEach((v, i) => {
      const a = (Math.max(0, v) / total) * Math.PI * 2 * sweep;
      x.beginPath(); x.moveTo(cx, cy); x.arc(cx, cy, R, a0, a0 + a); x.closePath(); x.fillStyle = cols[i % cols.length]; x.fill();
      if (c.showValues && a > 0.25) { const m = a0 + a / 2; x.fillStyle = '#0b0b12'; x.font = `700 ${lab}px Inter, sans-serif`; x.textAlign = 'center'; x.fillText(`${Math.round((v / total) * 100)}%`, cx + Math.cos(m) * R * (c.type === 'donut' ? 0.78 : 0.62), cy + Math.sin(m) * R * (c.type === 'donut' ? 0.78 : 0.62) + lab * 0.35); }
      a0 += a;
    });
    if (c.type === 'donut') { x.globalCompositeOperation = 'destination-out'; x.beginPath(); x.arc(cx, cy, R * 0.55, 0, Math.PI * 2); x.fill(); x.globalCompositeOperation = 'source-over'; }
    const lx = area.x + area.w - legendW + pad * 0.5, rowH = Math.min(lab * 2, area.h / n);
    c.labels.slice(0, n).forEach((l, i) => { const y = area.y + (area.h - rowH * n) / 2 + rowH * i + rowH / 2; x.globalAlpha = itemProgress(t, c.grow, i, n); x.fillStyle = cols[i % cols.length]; x.fillRect(lx, y - lab * 0.45, lab * 0.9, lab * 0.9); x.fillStyle = c.text || '#fff'; x.font = `600 ${lab}px Inter, sans-serif`; x.textAlign = 'left'; x.fillText(l, lx + lab * 1.4, y + lab * 0.35); });
    x.restore(); return;
  }
  // axes and grid
  const hb = c.type === 'hbar', axisLab = f(Math.min(w, h) * 0.034);
  const plot = hb ? { x: area.x + area.w * 0.22, y: area.y, w: area.w * 0.74, h: area.h } : { x: area.x + axisLab * 3.2, y: area.y + lab * 0.5, w: area.w - axisLab * 3.2, h: area.h - lab * 2.2 };
  x.strokeStyle = c.grid || '#ffffff33'; x.lineWidth = Math.max(1, k); x.font = `500 ${axisLab}px Inter, sans-serif`; x.fillStyle = c.text || '#fff';
  for (let g = 0; g <= 4; g++) {
    const v = (max * g) / 4;
    if (hb) { const gx = plot.x + (plot.w * g) / 4; x.beginPath(); x.moveTo(gx, plot.y); x.lineTo(gx, plot.y + plot.h); x.stroke(); }
    else { const gy = plot.y + plot.h - (plot.h * g) / 4; x.beginPath(); x.moveTo(plot.x, gy); x.lineTo(plot.x + plot.w, gy); x.stroke(); x.globalAlpha = 0.7; x.textAlign = 'right'; x.fillText(fmtValue(v, c), plot.x - axisLab * 0.5, gy + axisLab * 0.35); x.globalAlpha = 1; }
  }
  if (c.type === 'line') {
    const pts = c.values.slice(0, n).map((v, i) => [plot.x + (n > 1 ? (plot.w * i) / (n - 1) : plot.w / 2), plot.y + plot.h - (plot.h * Math.max(0, v)) / max]);
    const prog = itemProgress(t, c.grow, 0, 1) * (n - 1);
    x.strokeStyle = cols[0]; x.lineWidth = Math.max(2, 5 * k); x.lineJoin = 'round'; x.lineCap = 'round'; x.beginPath();
    pts.forEach(([px, py], i) => { if (i > prog + 1) return; if (i === 0) x.moveTo(px, py); else if (i <= prog) x.lineTo(px, py); else { const f2 = prog - (i - 1); const [ax, ay] = pts[i - 1]; x.lineTo(ax + (px - ax) * f2, ay + (py - ay) * f2); } });
    x.stroke();
    pts.forEach(([px, py], i) => {
      if (i > prog + 1e-6) return; x.fillStyle = cols[0]; x.beginPath(); x.arc(px, py, Math.max(3, 7 * k), 0, Math.PI * 2); x.fill();
      if (c.showValues) { x.fillStyle = c.text || '#fff'; x.font = `700 ${lab}px Inter, sans-serif`; x.textAlign = 'center'; x.fillText(fmtValue(c.values[i], c), px, py - lab * 0.8); }
    });
    x.font = `600 ${axisLab}px Inter, sans-serif`; x.textAlign = 'center'; x.fillStyle = c.text || '#fff';
    pts.forEach(([px], i) => x.fillText(c.labels[i], px, plot.y + plot.h + lab * 1.4));
    x.restore(); return;
  }
  const slot = (hb ? plot.h : plot.w) / n, bw = slot * 0.62;
  c.values.slice(0, n).forEach((v, i) => {
    const q = itemProgress(t, c.grow, i, n), len = ((hb ? plot.w : plot.h) * Math.max(0, v)) / max * q, col = cols[i % cols.length], shown = v * q;
    x.fillStyle = col;
    if (hb) {
      const y = plot.y + slot * i + (slot - bw) / 2; x.beginPath(); x.roundRect ? x.roundRect(plot.x, y, Math.max(0.5, len), bw, [0, bw * 0.18, bw * 0.18, 0]) : x.rect(plot.x, y, len, bw); x.fill();
      x.fillStyle = c.text || '#fff'; x.font = `600 ${lab}px Inter, sans-serif`; x.textAlign = 'right'; x.fillText(c.labels[i], plot.x - lab * 0.6, y + bw / 2 + lab * 0.35);
      if (c.showValues && q > 0.05) { x.textAlign = 'left'; x.font = `700 ${lab}px Inter, sans-serif`; x.fillText(fmtValue(shown, c), plot.x + len + lab * 0.5, y + bw / 2 + lab * 0.35); }
    } else {
      const bx = plot.x + slot * i + (slot - bw) / 2, by = plot.y + plot.h - len; x.beginPath(); x.roundRect ? x.roundRect(bx, by, bw, Math.max(0.5, len), [bw * 0.18, bw * 0.18, 0, 0]) : x.rect(bx, by, bw, len); x.fill();
      x.fillStyle = c.text || '#fff'; x.font = `600 ${axisLab}px Inter, sans-serif`; x.textAlign = 'center'; x.fillText(c.labels[i], bx + bw / 2, plot.y + plot.h + lab * 1.4);
      if (c.showValues && q > 0.05) { x.font = `700 ${lab}px Inter, sans-serif`; x.fillText(fmtValue(shown, c), bx + bw / 2, by - lab * 0.5); }
    }
  });
  x.restore();
}
