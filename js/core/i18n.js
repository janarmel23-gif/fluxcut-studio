// @ts-check
// Interface languages. English text is the key: t('Save') gives the translation, or the English when a
// language has no entry yet. Dictionaries are locales/<lang>.json, loaded before the interface is built.
// ui/i18nDom.js translates the interface as it appears (text, tooltips, placeholders).
export const LANGS = { en: 'English', tl: 'Tagalog (Filipino)', es: 'Español' };
const KEY = 'fc-lang';
/** @type {Record<string, string>} */ let dict = {};
let lang = 'en';
/** @type {Set<string>} */ export const missing = new Set();

/** Saved choice, else the browser's language. */
export function preferredLang() {
  try { const s = localStorage.getItem(KEY); if (s && s in LANGS) return s; } catch {}
  const nav = (typeof navigator !== 'undefined' && (navigator.languages?.[0] || navigator.language) || 'en').toLowerCase();
  if (nav.startsWith('fil') || nav.startsWith('tl')) return 'tl';
  if (nav.startsWith('es')) return 'es';
  return 'en';
}
export const currentLang = () => lang;
export function setLangPref(l) { try { localStorage.setItem(KEY, l); } catch {} }
/** Use a dictionary directly (tests, or after loading). @param {string} l @param {Record<string, string>} d */
export function useDict(l, d) { lang = l; dict = d || {}; missing.clear(); }
/** Load locales/<lang>.json (English needs nothing). */
export async function loadLang(l = preferredLang()) {
  if (l === 'en' || !(l in LANGS)) { useDict('en', {}); return 'en'; }
  try { const r = await fetch(new URL(`../../locales/${l}.json`, import.meta.url)); if (!r.ok) throw new Error(String(r.status)); useDict(l, await r.json()); return l; }
  catch { useDict('en', {}); return 'en'; }
}
/** Exact phrase only. @param {string} s */
export const lookup = (s) => (lang === 'en' ? undefined : dict[s]);
/** Translate, keeping leading symbols / emoji / checkboxes and a trailing count like " (46)".
 *  Unknown phrases come back unchanged (and are listed in `missing` for translators).
 *  @param {string} s @param {Record<string, string|number>} [vars] */
export function t(s, vars) {
  let out = s;
  if (lang !== 'en' && s) {
    const hit = dict[s];
    if (hit != null) out = hit;
    else {
      const m = /^([^\p{L}\p{N}]*)(.+?)(\s*\(\d+\))?$/u.exec(s), tr = m && dict[m[2]];
      if (tr != null) out = m[1] + tr + (m[3] || '');
      else if (/\p{L}{2}/u.test(s)) missing.add(s.trim());
    }
  }
  if (vars) for (const [k, v] of Object.entries(vars)) out = out.split(`{${k}}`).join(String(v));
  return out;
}
