import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './helpers/dom.mjs';
installDom();
const R = await import('../js/ui/menuRegistry.js');
const S = await import('../js/ui/searchAll.js');

test('search scoring: every word must match, whole words beat prefixes', () => {
  assert.equal(S.score('Split at playhead', 'xyz'), 0);
  assert.ok(S.score('Split at playhead', 'split') > 0);
  assert.ok(S.score('Split at playhead', 'split play') > 0);
  assert.equal(S.score('Split at playhead', 'split zoom'), 0);
  assert.ok(S.score('Glow', 'glow') > S.score('Glowing edges', 'glow'));
  assert.ok(S.score('Lens Flare', 'lens fla') > 0);
  assert.equal(S.score('Lens Flare', ''), 0);
});
test('search everything finds commands, effects, transitions, filters and looks — and nothing else', () => {
  R.registerCommand('File › Export GIF / image sequence…', () => {});
  R.registerCommand('Window › Audio buses (Dialogue / Music / SFX)', () => {}, { pro: true });
  const kinds = (q) => S.searchAll(q, 5).map((x) => `${x.kind}:${x.label}`);
  assert.deepEqual(kinds('export gif'), ['Command:Export GIF / image sequence…']);
  assert.deepEqual(kinds('buses'), ['Command:Audio buses (Dialogue / Music / SFX)'], 'pro commands are still searchable');
  assert.ok(kinds('lens flare').includes('Effect:Lens Flare'));
  assert.ok(kinds('page curl').includes('Transition:Page Curl'));
  assert.ok(kinds('cube').every((k) => /cube/i.test(k)), 'only matches');
  assert.deepEqual(S.searchAll('q'), [], 'one letter is not a search');
});
