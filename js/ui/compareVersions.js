// 🔀 Compare versions (v2.9): two versions of the edit side by side (the current edit or any checkpoint), on one time
// slider with Play. Then keep one, or take only its music or its titles into the current edit. Each is one undo step.
// The picture is rendered on this device from each version; playback here is picture only (no sound).
import { h } from '../core/util.js';
import { store } from '../core/store.js';
import { modal, toast, selectEl, confirmDlg } from './common.js';
import * as CP from '../core/checkpoints.js';

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export async function openCompare({ a = 'current', b = null } = {}) {
  const list = await CP.listCheckpoints();
  if (!list.length) { toast('No checkpoints yet: save one (💾 in the AI Agent panel) or let the agent make one, then compare.', 'warn', 5000); return; }
  const opts = { current: '✏ Current edit', ...Object.fromEntries(list.map((c) => [c.id, `${c.auto ? '🤖' : '💾'} ${c.label} · ${new Date(c.at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`])) };
  const side = { A: { id: a }, B: { id: b || list[0].id } };
  const { width: W, height: H } = store.project.settings, cw = 360, ch = Math.round(cw * H / W);
  const st = { t: 0, playing: false, busy: false, again: false, dur: 1 };
  const slider = h('input', { type: 'range', min: 0, max: 1000, value: 0, style: { flex: 1 }, oninput: () => { st.t = (slider.value / 1000) * st.dur; draw(); } });
  const tLbl = h('span.small.mono', '0:00');
  const playBtn = h('button.btn.small', { onclick: () => toggle() }, '▶');

  async function load(S) {
    if (S.id === 'current') { S.proj = null; S.label = 'Current edit'; return; }
    const cp = await CP.getCheckpoint(S.id); S.proj = CP.projectAt(store.project, cp.data); S.label = cp.label;
  }
  const projOf = (S) => S.proj || store.project;
  const durOf = async (pr) => (await import('../core/scenes.js')).pictureEnd(pr);
  async function draw() {
    if (st.busy) { st.again = true; return; } st.busy = true;
    try {
      const { renderFrame } = await import('../engine/renderer.js'), { prepareFrame } = await import('../engine/export.js');
      for (const S of [side.A, side.B]) { const pr = projOf(S); await prepareFrame(pr, st.t); renderFrame(S.cv, pr, st.t, { exact: true, scale: cw / W, noGpu: true }); }
      tLbl.textContent = `${fmt(st.t)} / ${fmt(st.dur)}`; slider.value = Math.round((st.t / st.dur) * 1000);
    } catch (e) { console.warn(e); }
    finally { st.busy = false; if (st.again) { st.again = false; draw(); } }
  }
  function toggle() {
    st.playing = !st.playing; playBtn.textContent = st.playing ? '⏸' : '▶'; if (!st.playing) return;
    let last = performance.now();
    const tick = async (now) => {
      if (!st.playing || !document.body.contains(slider)) return;
      st.t = Math.min(st.dur, st.t + (now - last) / 1000); last = now;
      if (!st.busy) await draw();
      if (st.t >= st.dur) { st.playing = false; playBtn.textContent = '▶'; return; }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  const panes = ['A', 'B'].map((k) => {
    const S = side[k]; S.cv = Object.assign(document.createElement('canvas'), { width: cw, height: ch, className: 'cmp-cv' });
    const sel = selectEl(opts, S.id, async (v) => { S.id = v; await refresh(); });
    const acts = h('div.row.wrap', { style: { gap: '4px' } });
    S.renderActs = () => acts.replaceChildren(...(S.id === 'current' ? [h('span.small.faint', 'This is the edit you are working on.')] : [
      h('button.btn.small.primary', { onclick: async () => { if (await confirmDlg('Use this version?', `The timeline goes back to “${S.label}”. Media imported since stays. You can undo this.`, 'Use it')) { await CP.restoreCheckpoint(S.id); toast('Done: that version is the current edit now', 'ok'); await refresh(); } } }, '✔ Use this version'),
      ...Object.entries(CP.PART_NAMES).map(([part, name]) => h('button.btn.small', { title: `Replace the current ${name} with this version’s (the rest stays)`, onclick: async () => { try { const n = await CP.takeFromCheckpoint(S.id, [part]); toast(`Took the ${name} (${n} clip${n === 1 ? '' : 's'})`, 'ok'); await refresh(); } catch (e) { toast(e.message, 'warn', 5000); } } }, `Take its ${name}`)),
    ]));
    return h('div.cmp-pane', h('div.row', { style: { gap: '6px', alignItems: 'center' } }, h('b', k), sel), S.cv, acts);
  });
  async function refresh() {
    await Promise.all([load(side.A), load(side.B)]);
    st.dur = Math.max(0.1, await durOf(projOf(side.A)), await durOf(projOf(side.B))); st.t = Math.min(st.t, st.dur);
    side.A.renderActs(); side.B.renderActs(); draw();
  }
  const body = h('div.cmp', h('div.small.muted', 'Two versions side by side: drag the slider or press Play (picture only). Keep one, or take only its music or its titles into the current edit. Each is one undo step.'),
    h('div.cmp-panes', ...panes), h('div.row', { style: { gap: '8px', alignItems: 'center', marginTop: '6px' } }, playBtn, slider, tLbl));
  const closed = modal('🔀 Compare versions', body, [{ label: 'Close' }], { width: 'min(820px, 96vw)' });
  await refresh();
  await closed; st.playing = false;
}
