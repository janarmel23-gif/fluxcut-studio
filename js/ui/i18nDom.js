// Translates the interface in place as it appears (core/i18n.js): text nodes, titles, placeholders and
// aria-labels whose text is a known phrase. Nothing runs in English. Typed content (text fields, project and
// clip names, captions) is left alone.
import { t, currentLang } from '../core/i18n.js';

const SKIP = 'script,style,textarea,input,canvas,svg,code,pre,kbd,.tc,.cn-name,.media-item .nm,.tl-tab,.hist-item,.no-i18n,[contenteditable]';
const done = new WeakMap(); // node → translated text (so we don't redo or loop)
const ATTRS = ['title', 'placeholder', 'aria-label'];

function textNode(n) {
  const v = n.nodeValue; if (!v || done.get(n) === v || !/\p{L}{2}/u.test(v)) return;
  const p = n.parentElement; if (!p || p.closest(SKIP)) return;
  const s = v.trim(), tr = t(s);
  if (tr !== s) { const out = v.replace(s, tr); done.set(n, out); n.nodeValue = out; } else done.set(n, v);
}
function element(el) {
  if (el.closest(SKIP) && !el.matches('input,textarea')) return;
  for (const a of ATTRS) { const v = el.getAttribute?.(a); if (v && /\p{L}{2}/u.test(v)) { const tr = t(v.trim()); if (tr !== v.trim()) el.setAttribute(a, tr); } }
}
export function translateTree(root) {
  if (currentLang() === 'en' || !root) return;
  if (root.nodeType === 3) { textNode(root); return; }
  if (root.nodeType !== 1) return;
  element(root);
  for (const el of root.querySelectorAll('[title],[placeholder],[aria-label]')) element(el);
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) textNode(n);
}
let queued = new Set(), timer = 0;
export function startDomTranslation() {
  if (currentLang() === 'en') return;
  document.documentElement.lang = currentLang() === 'tl' ? 'fil' : currentLang();
  translateTree(document.body);
  const flush = () => { timer = 0; const q = queued; queued = new Set(); for (const n of q) if (n.isConnected) translateTree(n); };
  new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === 'childList') m.addedNodes.forEach((n) => queued.add(n));
      else if (m.type === 'characterData') queued.add(m.target);
      else if (m.type === 'attributes') queued.add(m.target);
    }
    if (!timer) timer = requestAnimationFrame(flush);
  }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}
