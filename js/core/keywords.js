// Caption keywords (v2.7): which words of a caption matter, for the "Keywords" caption style.
// Rules, not guesses: numbers, money and percentages; names (capitalised mid-sentence); emphasis words; long
// content words; plus any words you add yourself (caption.keywords). Small common words never count.
const STOP = new Set(('a an the and or but so if then than to of in on at by for from with without into onto about as is are was were be been being am ' +
  'i you he she it we they me him her us them my your his its our their this that these those there here what which who whom whose when where why how ' +
  'do does did done have has had will would can could should may might must shall just very really also too not no yes oh ok okay well like get got go going ' +
  'ang ng sa na at mga ay si ni ko mo ka siya kami tayo kayo sila ito iyan iyon po lang din rin pa ba kasi pero kung').split(/\s+/));
export const EMPHASIS = new Set(('amazing incredible best worst free new now never always secret important huge massive must love hate first last only ' +
  'biggest fastest easiest simple easy wow crazy insane perfect finally today tonight win wins winner sale save money win libre bago ngayon').split(/\s+/));
const clean = (w) => String(w || '').replace(/^[^\p{L}\p{N}$€£₱%]+|[^\p{L}\p{N}%]+$/gu, '');

/** Is words[i] a keyword? extra: words the user marked (any case). */
export function isKeyword(words, i, extra = []) {
  const raw = clean(words[i]), w = raw.toLowerCase(); if (!w) return false;
  if (extra.some((x) => String(x).toLowerCase() === w)) return true;
  if (STOP.has(w)) return false;
  if (/\d/.test(raw) || /^[$€£₱]/.test(String(words[i]))) return true;
  if (EMPHASIS.has(w)) return true;
  const prev = String(words[i - 1] || '');
  if (i > 0 && /^\p{Lu}/u.test(raw) && !/[.!?:]$/.test(prev) && raw.length > 1 && raw !== 'I') return true;
  return w.length >= 7;
}
/** Keyword flags for a whole caption, at most about a third of the words (the longest win). */
export function keywordFlags(words, extra = []) {
  const f = words.map((_, i) => isKeyword(words, i, extra)), max = Math.max(1, Math.ceil(words.length / 3));
  const on = f.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
  if (on.length > max) {
    const forced = (i) => extra.some((x) => String(x).toLowerCase() === clean(words[i]).toLowerCase()) || /\d/.test(words[i]);
    const keep = new Set(on.sort((a, b) => (forced(b) - forced(a)) || clean(words[b]).length - clean(words[a]).length).slice(0, max));
    return f.map((_, i) => keep.has(i));
  }
  return f;
}
