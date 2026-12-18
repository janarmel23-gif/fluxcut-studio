// ✅ Export check window (v2.9): runs engine/preflight.js on the whole edit and lists the problems, each with Fix
// (one undo step) or Show (puts the playhead there). "Fix all" applies every safe fix, then checks again.
import { h } from '../core/util.js';
import { store } from '../core/store.js';
import { modal, toast, selectEl, checkbox } from './common.js';

const ICON = { error: '⛔', warn: '⚠', info: 'ℹ' };
const TARGET_KEY = 'fc-check-target';

/** Open the window. Resolves when it closes, with the last result. */
export function openExportCheck({ onExport = null } = {}) {
  let target = localStorage.getItem(TARGET_KEY) || (store.project.settings.height > store.project.settings.width ? 'tiktok' : 'youtube');
  const st = { picture: true, sound: true, running: false, ac: null, last: null };
  const list = h('div.ec-list'), status = h('div.small.muted', 'Press Check to look at the whole video.'), bar = h('i');
  const runBtn = h('button.btn.primary', { onclick: () => run() }, '✅ Check');
  const fixAllBtn = h('button.btn', { disabled: true, onclick: () => fixAll() }, '🛠 Fix all safe ones');
  async function run() {
    if (st.running) { st.ac?.abort(); return; }
    st.running = true; st.ac = new AbortController(); runBtn.textContent = '⏹ Stop'; fixAllBtn.disabled = true; list.replaceChildren();
    try {
      const PF = await import('../engine/preflight.js');
      const r = await PF.runExportCheck({ target, picture: st.picture, sound: st.sound, signal: st.ac.signal, onProgress: (f, m) => { bar.style.width = Math.round(f * 100) + '%'; if (m) status.textContent = m; } });
      st.last = r; render(r, PF);
    } catch (e) { status.textContent = e.message === 'Cancelled' ? 'Stopped.' : `Could not finish: ${e.message}`; }
    finally { st.running = false; runBtn.textContent = '✅ Check again'; bar.style.width = '0'; }
  }
  function render(r, PF) {
    const n = r.issues.filter((i) => i.sev !== 'info').length;
    status.textContent = n ? `${n} thing${n === 1 ? '' : 's'} to look at${r.loudness && Number.isFinite(r.loudness.integrated) ? ` · loudness ${r.loudness.integrated.toFixed(1)} LUFS, peak ${r.loudness.peakDb.toFixed(1)} dB` : ''}.`
      : `✓ Ready to export: no problems found${r.loudness && Number.isFinite(r.loudness.integrated) ? ` (loudness ${r.loudness.integrated.toFixed(1)} LUFS)` : ''}.`;
    list.replaceChildren(...r.issues.map((it) => {
      const row = h('div.ec-row.' + it.sev, h('span.ec-ic', ICON[it.sev]), h('div.ec-txt', it.text));
      if (it.at != null) row.append(h('button.btn.small', { onclick: () => store.setTime(it.at) }, 'Show'));
      if (it.fix && it.fix.kind !== 'goto') row.append(h('button.btn.small.ai', { onclick: async (e) => { e.currentTarget.disabled = true; try { const msg = await PF.applyFix(it); row.classList.add('fixed'); row.querySelector('.ec-txt').textContent = `✓ ${msg}`; } catch (err) { toast(err.message, 'warn'); } } }, 'Fix'));
      return row;
    }));
    fixAllBtn.disabled = !r.issues.some((i) => i.fix && PF.SAFE_FIXES.has(i.fix.kind));
  }
  async function fixAll() {
    const r = st.last; if (!r) return; const PF = await import('../engine/preflight.js');
    fixAllBtn.disabled = true; status.textContent = 'Fixing…';
    const done = await fixIssues(r.issues, PF);
    toast(`Fixed ${done.length}: ${done.join(' · ')}`, 'ok', 5000);
    run();
  }
  const body = h('div.ec',
    h('div.small.muted', 'Looks at the whole video before you export it: gaps and black frames, flash frames, sound that is too loud or too quiet for the platform, text that is cut off, under the app’s buttons or too small on a phone, offline files, and music running past the end. Everything runs on this device.'),
    h('div.row.wrap', { style: { gap: '10px', alignItems: 'center', margin: '6px 0' } },
      h('label.small', 'For ', selectEl({ youtube: 'YouTube (−14 LUFS)', tiktok: 'TikTok / Reels / Shorts (−14 LUFS)', podcast: 'Podcast (−16 LUFS)', broadcast: 'Broadcast (−23 LUFS)' }, target, (v) => { target = v; localStorage.setItem(TARGET_KEY, v); })),
      checkbox('Picture', st.picture, (v) => (st.picture = v)), checkbox('Sound', st.sound, (v) => (st.sound = v))),
    h('div.aie-bar', bar), status, list);
  const buttons = [{ label: 'Close' }];
  if (onExport) buttons.unshift({ label: 'Export…', value: 'export' });
  const pr = modal('✅ Export check', body, buttons, { width: 'min(640px, 94vw)', onOpen: (bg) => { const f = bg.querySelector('.mf'); f?.prepend(runBtn, fixAllBtn); } });
  setTimeout(run, 50);
  return pr.then((v) => { st.ac?.abort(); if (v === 'export') onExport?.(); return st.last; });
}

/** Apply every safe fix (once per kind for whole-video fixes). Returns what was done. */
export async function fixIssues(issues, PF) {
  const done = [], once = new Set();
  // gaps from the end backwards first (closing one never moves an earlier one), then the rest
  const order = [...issues].sort((a, b) => (b.fix?.kind === 'closeGap') - (a.fix?.kind === 'closeGap') || (a.fix?.kind === 'closeGap' ? b.fix.a - a.fix.a : 0));
  for (const it of order) {
    if (!it.fix || !PF.SAFE_FIXES.has(it.fix.kind)) continue;
    if ((it.fix.kind === 'loudness' || it.fix.kind === 'fitTail') && once.has(it.fix.kind)) continue; once.add(it.fix.kind);
    try { const m = await PF.applyFix(it); if (m) done.push(m); } catch (e) { done.push(`couldn’t: ${e.message}`); }
  }
  return done;
}
