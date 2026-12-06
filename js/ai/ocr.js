// On-screen text recognition (Tesseract.js, lazy-loaded from CDN on first use, runs locally)
// + detectors for sensitive strings (emails, API keys/tokens, card numbers, phones, IPs, passwords).
import { reportDownload } from './offline.js';

const TESS = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.esm.min.js';
let worker = null, loading = null;
export const ocrLoaded = () => !!worker;
export async function releaseOCR() { const w = worker; worker = null; loading = null; try { await w?.terminate(); } catch {} }

async function getWorker(onStatus = () => {}) {
  if (worker) return worker;
  loading ||= (async () => {
    onStatus('Downloading OCR engine (first run only)…');
    const T = await import(/* @vite-ignore */ TESS);
    const createWorker = T.createWorker || T.default?.createWorker;
    worker = await createWorker('eng', 1, { logger: (m) => { if (m.status && m.progress != null && /load|download/i.test(m.status)) { onStatus(`${m.status} ${Math.round(m.progress * 100)}%`); const sz = /traineddata/.test(m.status) ? 11e6 : 4e6; reportDownload({ status: 'progress', file: 'ocr:' + m.status, loaded: m.progress * sz, total: sz }); } } });
    return worker;
  })();
  return loading;
}

/** Grayscale + invert dark regions (terminals, dark-mode IDEs) to dark-on-light + upscale small frames:
 *  Tesseract is trained on dark text on light paper. Returns { canvas, scale }. */
function prepare(src) {
  const scale = src.width < 1600 ? 2 : 1; const W = src.width * scale, H = src.height * scale;
  const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, W, H);
  const img = x.getImageData(0, 0, W, H), d = img.data; const g = new Uint8ClampedArray(W * H);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
  const T = 48 * scale, tw = Math.ceil(W / T), th = Math.ceil(H / T), mean = new Float32Array(tw * th);
  for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) { let s2 = 0, n = 0; for (let y = ty * T; y < Math.min(H, ty * T + T); y += 2) for (let xx = tx * T; xx < Math.min(W, tx * T + T); xx += 2) { s2 += g[y * W + xx]; n++; } mean[ty * tw + tx] = s2 / n; }
  for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) { const j = y * W + xx; const v = mean[((y / T) | 0) * tw + ((xx / T) | 0)] < 110 ? 255 - g[j] : g[j]; d[j * 4] = d[j * 4 + 1] = d[j * 4 + 2] = v; }
  x.putImageData(img, 0, 0);
  return { canvas: c, scale };
}

/** OCR a canvas → lines [{ text, words:[{text, x0,y0,x1,y1, conf}] }] in the input canvas' pixels. */
export async function recognizeLines(cv, { onStatus } = {}) {
  const w = await getWorker(onStatus);
  const { canvas: pc, scale } = prepare(cv);
  const { data } = await w.recognize(pc);
  const box = (x) => ({ text: x.text, conf: x.confidence, x0: x.bbox.x0 / scale, y0: x.bbox.y0 / scale, x1: x.bbox.x1 / scale, y1: x.bbox.y1 / scale });
  const lines = (data.lines || []).map((l) => ({ text: l.text.trim(), words: (l.words || []).map(box) }));
  if (!lines.length && data.words) lines.push({ text: data.words.map((x) => x.text).join(' '), words: data.words.map(box) });
  return lines;
}

const luhn = (s) => { const d = s.replace(/\D/g, ''); if (d.length < 13 || d.length > 19) return false; let sum = 0, alt = false; for (let i = d.length - 1; i >= 0; i--) { let n = +d[i]; if (alt) { n *= 2; if (n > 9) n -= 9; } sum += n; alt = !alt; } return sum % 10 === 0; };
export const SENSITIVE = {
  email: { label: 'Emails', re: /[A-Za-z0-9._%+-]{2,}@[A-Za-z0-9-]{2,}(?:\.[A-Za-z0-9.-]+)?/ }, // lenient: OCR often drops '.' or letters of the TLD
  apikey: { label: 'API keys / tokens', re: /\b(sk-[A-Za-z0-9_-]{12,}|sk-ant-[A-Za-z0-9_-]{8,}|AKIA[0-9A-Z]{12,}|gh[pousr]_[A-Za-z0-9]{16,}|xox[baprs]-[A-Za-z0-9-]{8,}|AIza[0-9A-Za-z_-]{20,}|eyJ[A-Za-z0-9_-]{15,}|[A-Fa-f0-9]{32,}|[A-Za-z0-9_\-]{36,})\b/ },
  card: { label: 'Card numbers', re: /\b(?:\d[ -]?){13,19}\b/, check: luhn },
  phone: { label: 'Phone numbers', re: /(?:\+\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/ },
  ip: { label: 'IP addresses', re: /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/ },
  password: { label: 'Passwords / secrets fields', re: /(password|passwd|pwd|secret|token|api[_ ]?key)\s*[:=]?\s*\S+|[•●*]{4,}/i },
};

/** Lines → boxes (canvas px) of words that match the enabled detectors. */
export function findSensitive(lines, kinds = Object.keys(SENSITIVE)) {
  const out = [];
  for (const l of lines) for (const k of kinds) {
    const d = SENSITIVE[k]; const m = l.text.match(d.re); if (!m || (d.check && !d.check(m[0]))) continue;
    // pick the words that overlap the match text
    const toks = m[0].split(/\s+/).map((t) => t.toLowerCase()); const ws = l.words.filter((w) => toks.some((t) => t && (w.text.toLowerCase().includes(t) || t.includes(w.text.toLowerCase()))));
    const use = ws.length ? ws : l.words; if (!use.length) continue;
    if (k === 'password' && ws.length) { const i = l.words.indexOf(ws[0]); use.push(...l.words.slice(i + 1, i + 4)); }
    out.push({ kind: k, text: m[0], x0: Math.min(...use.map((w) => w.x0)), y0: Math.min(...use.map((w) => w.y0)), x1: Math.max(...use.map((w) => w.x1)), y1: Math.max(...use.map((w) => w.y1)) });
  }
  return out;
}
