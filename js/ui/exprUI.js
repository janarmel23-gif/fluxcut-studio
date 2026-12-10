// Expression editor for one keyframeable value (the "=" button next to the keyframe buttons).
import { h } from '../core/util.js';
import { store } from '../core/store.js';
import { modal, toast, propOf, ownerOf, localTime } from './common.js';
import { compileExpr, EXPR_PRESETS, VARS, FUNC_NAMES } from '../core/expr.js';
import { exprContext, exprScope } from '../engine/exprEnv.js';
import { baseVal } from '../core/keyframes.js';

export function exprDialog(ref, label) {
  const pr0 = propOf(store.project, ref); if (!pr0) return;
  const ta = h('textarea.expr-src', { rows: 3, spellcheck: false, placeholder: 'e.g.  value + wiggle(2, 30)' }); ta.value = pr0.expr || '';
  const out = h('div.expr-out.small');
  const check = () => {
    const src = ta.value.trim(); if (!src) { out.className = 'expr-out small dim'; out.textContent = 'No expression: the keyframes (or the value) are used as they are.'; return true; }
    try {
      compileExpr(src);
      const pr = propOf(store.project, ref), t = localTime(store.project, ref), owner = ownerOf(store.project, ref);
      exprScope(store.project, ref.clipId ? owner : null);
      const v = compileExpr(src)(exprContext({ ...pr, expr: src }, t, baseVal(pr, t), store.project, owner));
      out.className = 'expr-out small ok'; out.textContent = `✓ At the playhead: ${Number.isFinite(v) ? Math.round(v * 1000) / 1000 : v}`; return true;
    } catch (e) { out.className = 'expr-out small err'; out.textContent = '⚠ ' + e.message; return false; }
  };
  ta.addEventListener('input', check); ta.addEventListener('keydown', (e) => e.stopPropagation());
  const presets = h('div.expr-presets', EXPR_PRESETS.map((p) => h('button.btn.small', { title: `${p.tip}\n${p.expr}`, onclick: () => { ta.value = p.expr; check(); ta.focus(); } }, p.name)));
  const help = h('details.small', h('summary', 'What can I use?'),
    h('p.dim', 'Names: ', h('code', VARS.join(' '))), h('p.dim', 'Functions: ', h('code', FUNC_NAMES.join(' '))),
    h('p.dim', '“value” is what the keyframes say, so expressions add to your animation. audio / bass / mid / high are 0 to 1 and follow the sound on the timeline; beat is 1 on each beat marker and fades. Example: ', h('code', 'value * (1 + 0.2 * bass)')));
  check();
  modal(`Expression · ${label}`, h('div.expr-dlg', presets, ta, out, help), [
    { label: 'Cancel' },
    ...(pr0.expr ? [{ label: 'Remove', onClick: () => { store.commit(`Remove expression (${label})`, (p) => { const pr = propOf(p, ref); if (pr) { delete pr.expr; delete pr.seed; } }); toast('Expression removed', '', 1500); } }] : []),
    { label: 'Apply', primary: true, onClick: () => {
      const src = ta.value.trim();
      if (src && !check()) return false;
      store.commit(src ? `Expression (${label})` : `Remove expression (${label})`, (p) => { const pr = propOf(p, ref); if (!pr) return; if (src) { pr.expr = src; pr.seed ??= Math.floor(Math.random() * 1e6); } else { delete pr.expr; delete pr.seed; } });
    } },
  ], { width: '520px' });
}
