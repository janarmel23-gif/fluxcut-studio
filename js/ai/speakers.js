// Speaker labels ("who speaks when"), on this device: pyannote segmentation-3.0 finds speech turns for up to
// three voices at a time; each Whisper word is then given the speaker whose turn overlaps it most.
// Long recordings are processed in 15-minute passes, so speaker numbers are consistent within a pass.
import { transformers, loadModel, toMono16k } from './models.js';

const REPO = 'onnx-community/pyannote-segmentation-3.0';
const PASS = 15 * 60;
let kit = null;
async function diarKit(onStatus) {
  if (!kit) {
    const T = await transformers();
    const model = await loadModel('AutoModelForAudioFrameClassification', REPO, { dtype: 'fp32', gpu: false, onStatus });
    const processor = await T.AutoProcessor.from_pretrained(REPO);
    kit = { model, processor };
  }
  return kit;
}
const speakerOf = (label) => { const m = /SPEAKER_(\d+)/i.exec(String(label || '')); return m ? Number(m[1]) : null; };

/** buffer: AudioBuffer → [{ start, end, speaker (1-based) }] in seconds from `from`. */
export async function diarize(buffer, { from = 0, to = buffer.duration, onStatus = () => {}, onProgress = () => {} } = {}) {
  const { model, processor } = await diarKit(onStatus);
  const out = [];
  for (let a = from; a < to - 0.1; a += PASS) {
    const b = Math.min(to, a + PASS);
    onStatus(`Finding speakers ${fmt(a - from)}–${fmt(b - from)}…`);
    const pcm = await toMono16k(buffer, a, b);
    const inputs = await processor(pcm);
    const { logits } = await model(inputs);
    const segs = processor.post_process_speaker_diarization(logits, pcm.length)[0] || [];
    for (const s of segs) {
      const label = model.config?.id2label?.[s.id] ?? s.label ?? s.id;
      const spk = typeof label === 'number' ? (label > 0 ? label : null) : speakerOf(label);
      if (spk != null) out.push({ start: a - from + s.start, end: a - from + s.end, speaker: spk });
    }
    onProgress((b - from) / Math.max(0.1, to - from));
  }
  // number speakers 1, 2, 3… in the order they are first heard (labels may be 0- or 1-based)
  const order = new Map(); for (const t of out) { if (!order.has(t.speaker)) order.set(t.speaker, order.size + 1); t.speaker = order.get(t.speaker); }
  return out;
}

/** Give each word the speaker with the largest overlap (words: [{ start, end, text }]). */
export function labelWords(words, turns) {
  return words.map((w) => {
    let best = null, ov = 0;
    for (const t of turns) { const o = Math.min(w.end, t.end) - Math.max(w.start, t.start); if (o > ov) { ov = o; best = t.speaker; } }
    if (best == null) { let d = Infinity; for (const t of turns) { const dd = Math.min(Math.abs(w.start - t.end), Math.abs(t.start - w.end)); if (dd < d) { d = dd; best = t.speaker; } } if (d > 1.5) best = null; }
    return { ...w, speaker: best };
  });
}
/** Consecutive words of one speaker → lines [{ speaker, start, end, text }]. */
export function speakerLines(words, { maxGap = 1.2 } = {}) {
  const lines = []; let cur = null;
  for (const w of words) {
    const s = w.speaker ?? (cur?.speaker ?? 1);
    if (!cur || cur.speaker !== s || w.start - cur.end > maxGap) { if (cur) lines.push(cur); cur = { speaker: s, start: w.start, end: w.end, text: w.text }; }
    else { cur.text += ' ' + w.text; cur.end = w.end; }
  }
  if (cur) lines.push(cur);
  return lines;
}
const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
