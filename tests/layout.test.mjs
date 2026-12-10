// Panel layout model: moving panels, presets, saving and cleaning old / broken saves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './helpers/dom.mjs';
installDom();
const Ly = await import('../js/core/layout.js');

test('default: every panel on the left, Media open, Inspector on the right', () => {
  const d = Ly.defaultLayout(); assert.deepEqual(d.left, Ly.PANELS); assert.equal(d.active.left, 'media'); assert.equal(d.active.right, 'inspector'); assert.equal(d.dual, false);
});
test('moving a panel: one place only, opens there, the old dock falls back', () => {
  let L = Ly.movePanel(Ly.defaultLayout(), 'media', 'right');
  assert.ok(!L.left.includes('media')); assert.deepEqual(L.right, ['media']); assert.equal(L.active.right, 'media'); assert.equal(L.active.left, L.left[0]);
  L = Ly.movePanel(L, 'library', 'right', 0); assert.deepEqual(L.right, ['library', 'media']);
  L = Ly.movePanel(L, 'library', 'float'); assert.deepEqual(L.float, ['library']); assert.equal(L.active.right, 'inspector');
  L = Ly.movePanel(L, 'media', 'left', 0); assert.equal(L.left[0], 'media'); assert.equal(L.active.right, 'inspector');
  assert.equal(Ly.dockOf(L, 'library'), 'float');
  assert.equal(Ly.movePanel(L, 'nope', 'right'), L, 'unknown panel ignored');
});
test('broken or old saves are cleaned: unknown panels dropped, missing ones back, sizes in range', () => {
  const L = Ly.normalizeLayout({ left: ['media', 'media', 'gone'], right: ['review'], float: ['xyz'], sizes: { left: 9999, right: 'x', tl: 50 }, active: { left: 'gone', right: 'review' }, dual: 1 });
  assert.deepEqual(L.right, ['review']); assert.equal(L.float.length, 0);
  assert.deepEqual([...L.left].sort(), Ly.PANELS.filter((p) => p !== 'review').sort());
  assert.deepEqual(L.sizes, { left: 560, right: 340, tl: 160 }); assert.equal(L.active.left, 'media'); assert.equal(L.active.right, 'review'); assert.equal(L.dual, true);
  assert.deepEqual(Ly.normalizeLayout(null), Ly.defaultLayout()); assert.deepEqual(Ly.normalizeLayout('junk'), Ly.defaultLayout());
});
test('every preset is a valid layout', () => {
  for (const k of Object.keys(Ly.PRESETS)) {
    const L = Ly.presetLayout(k); const all = [...L.left, ...L.right, ...L.float];
    assert.equal(all.length, Ly.PANELS.length, k); assert.equal(new Set(all).size, Ly.PANELS.length, k);
  }
  assert.deepEqual(Ly.presetLayout('effects').right, ['library']); assert.equal(Ly.presetLayout('assembly').dual, true);
});
test('save and load round-trip', () => {
  const L = Ly.movePanel(Ly.defaultLayout(), 'review', 'right'); Ly.saveLayout(L);
  assert.deepEqual(Ly.loadLayout(), Ly.normalizeLayout(L));
  localStorage.setItem('fc-layout', '{bad json'); assert.deepEqual(Ly.loadLayout(), Ly.defaultLayout());
});
