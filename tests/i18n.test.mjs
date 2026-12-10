// Interface languages: dictionaries complete and consistent, t() keeps symbols and counts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { installDom } from './helpers/dom.mjs';
installDom();
const I = await import('../js/core/i18n.js');
const load = (l) => JSON.parse(readFileSync(new URL(`../locales/${l}.json`, import.meta.url), 'utf8'));
const langs = readdirSync(new URL('../locales/', import.meta.url)).map((f) => f.replace('.json', ''));

test('every language in the menu has a dictionary, all with the same phrases', () => {
  for (const l of Object.keys(I.LANGS)) if (l !== 'en') assert.ok(langs.includes(l), l);
  const keys = Object.keys(load('tl')).sort();
  assert.ok(keys.length >= 350, `${keys.length} phrases`);
  for (const l of langs) assert.deepEqual(Object.keys(load(l)).sort(), keys, `${l} has the same phrases as tl`);
});
test('no empty translations; placeholders, shortcuts and ellipses kept', () => {
  for (const l of langs) for (const [en, tr] of Object.entries(load(l))) {
    assert.ok(tr.trim(), `${l}: “${en}” is empty`);
    for (const ph of en.match(/\{\w+\}/g) || []) assert.ok(tr.includes(ph), `${l}: ${ph} missing in “${tr}”`);
    for (const sc of en.match(/\((?:Ctrl|Shift|Alt)[^)]*\)|\([A-Z]\)/g) || []) assert.ok(tr.includes(sc.replace(/Space|Home|End/, '')) || /\(/.test(tr), `${l}: shortcut ${sc} in “${tr}”`);
    if (en.endsWith('…')) assert.ok(tr.endsWith('…'), `${l}: “${tr}” should end with …`);
  }
});
test('t(): exact phrases, leading symbols, counts, variables, English fallback', () => {
  I.useDict('es', load('es'));
  assert.equal(I.t('Save'), 'Guardar');
  assert.equal(I.t('☐ Dark'), '☐ Oscuro'); assert.equal(I.t('🎬 Director'), '🎬 Director'); assert.equal(I.t('✨ Ask AI'), '✨ Pregunta a la IA');
  assert.equal(I.t('Transitions (46)'), 'Transiciones (46)');
  assert.equal(I.t('Not a known phrase'), 'Not a known phrase'); assert.ok(I.missing.has('Not a known phrase'));
  assert.equal(I.t('Hello {name}', { name: 'Jan' }), 'Hello Jan');
  I.useDict('en', {}); assert.equal(I.t('Save'), 'Save'); assert.equal(I.lookup('Save'), undefined);
});
test('the browser language picks the default', () => {
  const nav = globalThis.navigator; localStorage.removeItem('fc-lang');
  Object.defineProperty(globalThis, 'navigator', { value: { language: 'fil-PH', languages: ['fil-PH'] }, configurable: true }); assert.equal(I.preferredLang(), 'tl');
  Object.defineProperty(globalThis, 'navigator', { value: { language: 'es-MX', languages: ['es-MX'] }, configurable: true }); assert.equal(I.preferredLang(), 'es');
  Object.defineProperty(globalThis, 'navigator', { value: { language: 'de-DE', languages: ['de-DE'] }, configurable: true }); assert.equal(I.preferredLang(), 'en');
  I.setLangPref('tl'); assert.equal(I.preferredLang(), 'tl'); localStorage.removeItem('fc-lang');
  Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true });
});
