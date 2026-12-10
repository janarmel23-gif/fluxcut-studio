// AI command bar (Ctrl+J or "/"): type what you want in plain words — runs the built-in AI tools on this device.
import { h } from '../core/util.js';
import { toast, confirmDlg } from './common.js';
import { runCommand, suggest, parseCommand } from '../ai/command.js';
import { offlineOnly } from '../ai/offline.js';
import { searchAll } from './searchAll.js';

const HIST = 'fluxcut.cmdHistory';
const history = () => { try { return JSON.parse(localStorage.getItem(HIST) || '[]'); } catch { return []; } };
const remember = (t) => { try { localStorage.setItem(HIST, JSON.stringify([t, ...history().filter((x) => x !== t)].slice(0, 12))); } catch {} };
const EXAMPLES = ['remove silences and filler words', 'add captions then translate them to tagalog', 'clean the voice', 'add chill music 60s', 'add sound effects', 'auto zoom on clicks', 'find the highlights', 'meme it', 'stabilize', 'fix the colors', 'say "Welcome back to my channel!"', 'blur the face', 'slow motion here', 'make it vertical'];
let open = null, busy = false;

export function openCommandBar(initial = '') {
  if (open) { open.input.focus(); if (initial) { open.input.value = initial; open.refresh(); } return; }
  let idx = -1, items = [];
  const input = h('input.cb-input', { type: 'text', placeholder: `Search any command or effect, or tell the AI what to do… e.g. “${EXAMPLES[Math.floor(Math.random() * EXAMPLES.length)]}”`, autocomplete: 'off', spellcheck: false, enterkeyhint: 'go' });
  const list = h('div.cb-list'), logEl = h('div.cb-log.hidden'), bar = h('i'), prog = h('div.progress.cb-prog.hidden', bar);
  const runBtn = h('button.btn.ai', { onclick: () => go() }, 'Run');
  const foot = h('div.cb-foot', h('span', `🔒 Runs on this device · no account or subscription${offlineOnly() ? ' · offline-only mode on' : ''}`), h('span.grow'), h('span.only-desktop', 'Enter run · ↑↓ pick · Esc close'));
  const box = h('div.cmdbar', { onmousedown: (e) => e.stopPropagation() }, h('div.cb-row', h('span.cb-ic', '✨'), input, runBtn), prog, logEl, list, foot);
  const bg = h('div.cmdbar-bg', { onmousedown: () => { if (!busy) close(); } }, box);
  const log = (m) => { logEl.classList.remove('hidden'); logEl.textContent += (logEl.textContent ? '\n' : '') + m; logEl.scrollTop = 1e9; };
  const setP = (f) => { prog.classList.remove('hidden'); bar.style.width = Math.round(Math.max(0.02, f) * 100) + '%'; };
  function refresh() {
    const t = input.value.trim(); list.innerHTML = ''; idx = -1;
    const steps = t ? parseCommand(t) : [];
    const plan = steps.length ? h('div.cb-plan', steps.map((s) => h('span.cb-step' + (s.cmd ? '' : '.bad'), s.cmd ? s.cmd.title : `? ${s.raw}`))) : null;
    if (plan) list.appendChild(plan);
    const hist = t ? [] : history().slice(0, 5).map((x) => ({ example: x, title: 'Recent' }));
    // "search everything": commands, effects, transitions, filters and looks you can run straight away
    const found = searchAll(t, steps.some((s) => s.cmd) ? 4 : 7).map((x) => ({ ...x, direct: true }));
    items = [...found, ...hist, ...suggest(t, t ? 5 : 10)];
    let k = 0;
    if (found.length) list.appendChild(h('div.cb-sec', 'Run now'));
    items.forEach((it, i) => {
      if (it.direct) { list.appendChild(h('div.cb-item.direct', { onmousedown: (e) => { e.preventDefault(); runDirect(it); }, onmouseenter: () => mark(i) }, h('b', it.label), h('span', it.where), h('span.cb-kind', it.kind))); k++; return; }
      if (i === k && found.length) list.appendChild(h('div.cb-sec', t ? 'Ask the AI' : 'Try'));
      list.appendChild(h('div.cb-item', { onmousedown: (e) => { e.preventDefault(); input.value = it.example; refresh(); input.focus(); }, onmouseenter: () => mark(i) }, h('b', it.example), h('span', it.title)));
    });
  }
  const runDirect = (it) => { close(); try { it.run(); } catch (e) { toast(e.message, 'err'); } };
  const mark = (i) => { idx = i; [...list.querySelectorAll('.cb-item')].forEach((el, k) => el.classList.toggle('on', k === i)); };
  async function go() {
    const t = input.value.trim(); if (!t || busy) return;
    busy = true; runBtn.disabled = true; input.disabled = true; logEl.textContent = ''; setP(0.02); remember(t);
    try {
      const res = await runCommand(t, { log, progress: setP, confirm: (msg) => confirmDlg('Continue?', msg, 'Continue') });
      const ok = res.filter((r) => r.ok).length, bad = res.filter((r) => !r.ok).length;
      setP(1); toast(bad ? `${ok} done, ${bad} failed — see the log` : `Done: ${res.map((r) => (typeof r.result === 'string' ? r.result : '')).filter(Boolean).join(' · ') || 'OK'}`, bad ? 'err' : 'ok', 4500);
      if (!bad) { input.value = ''; refresh(); }
    } catch (e) { log('✗ ' + e.message); toast(e.message, 'err', 6000); }
    finally { busy = false; runBtn.disabled = false; input.disabled = false; input.focus(); setTimeout(() => prog.classList.add('hidden'), 1200); }
  }
  function close() { if (busy) { toast('Still working — it will finish in the background of this dialog'); return; } bg.remove(); document.removeEventListener('keydown', onKey, true); open = null; }
  const onKey = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); return; }
    if (e.target !== input) return;
    const n = list.querySelectorAll('.cb-item').length;
    if (e.key === 'ArrowDown' && n) { e.preventDefault(); mark((idx + 1) % n); }
    else if (e.key === 'ArrowUp' && n) { e.preventDefault(); mark((idx - 1 + n) % n); }
    else if (e.key === 'Tab' && n) { e.preventDefault(); const it = items[Math.max(0, idx)]; if (!it.direct) { input.value = it.example; refresh(); } }
    else if (e.key === 'Enter') { e.preventDefault(); if (idx >= 0 && items[idx]?.direct) runDirect(items[idx]); else if (!parseCommand(input.value.trim()).some((s) => s.cmd) && items[0]?.direct && idx < 0) runDirect(items[0]); else if (idx >= 0 && items[idx] && items[idx].example !== input.value) { input.value = items[idx].example; refresh(); } else go(); }
    e.stopPropagation();
  };
  input.addEventListener('input', refresh);
  document.addEventListener('keydown', onKey, true);
  document.body.appendChild(bg); open = { input, refresh };
  if (initial) input.value = initial;
  refresh(); setTimeout(() => input.focus(), 20);
}

export function initCommandBar() {
  // Ctrl+J and / are bound in the shortcut registry (shortcuts.js → askAI), so users can rebind them
  document.addEventListener('fc:command', (e) => openCommandBar(e.detail || ''));
}
