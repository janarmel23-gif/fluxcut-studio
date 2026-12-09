// 🤖 AI Editor panel: chat with the built-in editor, pick a style, choose which pro skills it uses,
// and see / teach what it has learned about your style.
import { h, downloadBlob } from '../core/util.js';
import { store } from '../core/store.js';
import { section, toast, confirmDlg } from './common.js';
import { ED_STYLES, ALL_SKILLS, defaultSkills } from '../ai/editorSkills.js';
import * as B from '../ai/editorBrain.js';
import * as L from '../ai/editorLearn.js';

let busy = false;
export function initAIEditorPanel(el) {
  let style = B.suggestStyle(), skills = defaultSkills(style);
  const chatEl = h('div.aie-chat'), bar = h('i');
  const say = (who, text, extra) => { const m = h('div.aie-msg.' + who, h('div.aie-bub', text), extra || null); chatEl.appendChild(m); chatEl.scrollTop = 1e9; return m; };
  let notesEl = null;
  const log = (msg) => { if (!notesEl) notesEl = say('notes', ''); notesEl.firstChild.textContent += (notesEl.firstChild.textContent ? '\n' : '') + msg; chatEl.scrollTop = 1e9; };
  const progress = (f) => { bar.style.width = Math.round(f * 100) + '%'; };
  const rate = () => h('span.aie-rate', h('button.btn.small', { onclick: (e) => { e.currentTarget.parentElement.remove(); send('I like it 👍'); } }, '👍 Like it'), h('button.btn.small', { onclick: (e) => { e.currentTarget.parentElement.remove(); send('I don\'t like it 👎'); } }, '👎 Not this'));
  async function act(label, fn, { showRate = false } = {}) {
    if (busy) { toast('The AI Editor is still working…'); return; }
    busy = true; notesEl = null; progress(0.03);
    const thinking = say('ai', '…'); thinking.classList.add('thinking');
    try { const reply = await fn(); thinking.remove(); say('ai', reply || 'Done.', showRate && B.state.last ? rate() : null); renderLearn(); }
    catch (e) { console.error(e); thinking.remove(); say('ai', '⚠ ' + e.message); }
    finally { busy = false; progress(1); setTimeout(() => progress(0), 800); }
  }
  const confirm = (msg) => confirmDlg('AI Editor', msg, 'Continue');
  function send(text) {
    text = (text ?? input.value).trim(); if (!text) return; input.value = ''; say('me', text);
    act(text, () => B.chat(text, { log, progress, confirm }), { showRate: /edit|make|create|polish|pro|restyle|style|theme|faster|slower|effects|transitions|gawa/i.test(text) });
  }
  const input = h('textarea.aie-in', { rows: 2, placeholder: 'Tell me what to do… e.g. “make a christmas video "Merry Christmas" "From our family"”, “faster”, “more effects”, “learn my style”' });
  input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
  const chips = h('div.aie-chips', ['✨ Edit my video', '🪄 Polish my edit like a pro', '🎄 Add a Christmas theme', '⚡ Faster', '🌀 More effects', '🎬 Make it cinematic', '🧠 Learn my style', '❓ What have you learned?'].map((c) => h('button.btn.small', { onclick: () => send(c.replace(/^\S+\s/, '')) }, c)));

  // styles
  const l1 = h('input', { type: 'text', placeholder: 'Title (optional), e.g. Merry Christmas' }), l2 = h('input', { type: 'text', placeholder: 'Second line (optional), e.g. From the Santos family' });
  for (const i of [l1, l2]) i.addEventListener('keydown', (e) => e.stopPropagation());
  const words = () => [l1.value.trim(), l2.value.trim()].filter((x, i) => x || i === 0).map((x) => x || '');
  const grid = h('div.preset-grid.aie-styles');
  const renderStyles = () => { grid.innerHTML = ''; for (const [k, s] of Object.entries(ED_STYLES)) grid.appendChild(h('div.preset' + (k === style ? '.on' : ''), { title: s.desc, onclick: () => { style = k; skills = defaultSkills(k); renderStyles(); renderSkills(); } }, h('b', `${s.emoji} ${s.name}`), h('span', s.desc))); };
  const editBtn = h('button.btn.ai', { style: { flex: 1, padding: '8px' }, onclick: async () => {
    if (Object.keys(store.project.clips).length && !(await confirm('This replaces the timeline with a new AI edit. You can undo it with Ctrl+Z.'))) return;
    say('me', `Edit my video in the ${ED_STYLES[style].name} style`);
    act('edit', async () => { const w = words().filter(Boolean); const k = await B.aiEdit({ styleKey: style, words: w.length ? w : undefined, skills, log, progress }); return `Done — your ${ED_STYLES[k].emoji} ${ED_STYLES[k].name} edit is on the timeline. Tell me what to change, or rate it so I learn.`; }, { showRate: true });
  } }, '✨ Edit my video');
  const polishBtn = h('button.btn', { style: { flex: 1, padding: '8px' }, onclick: () => { say('me', `Polish my edit (${ED_STYLES[style].name})`); act('polish', async () => `Polished with ${await B.polish(style, skills, { words: words().filter(Boolean), log, progress })} technique(s).`, { showRate: true }); } }, '🪄 Polish current edit');

  // skills
  const skillsEl = h('div.aie-skills');
  const renderSkills = () => {
    skillsEl.innerHTML = ''; const groups = {};
    for (const s of ALL_SKILLS) (groups[s.group] ||= []).push(s);
    for (const [g, list] of Object.entries(groups)) {
      skillsEl.appendChild(h('div.aie-g', g));
      for (const s of list) { const cb = h('input', { type: 'checkbox', checked: skills.has(s.id), onchange: () => { cb.checked ? skills.add(s.id) : skills.delete(s.id); } }); skillsEl.appendChild(h('label.aie-skill', { title: s.why }, cb, h('span', `${s.icon} ${s.name}`), h('small', s.why))); }
    }
  };

  // learning
  const learnEl = h('div.aie-learn');
  const renderLearn = () => {
    const P = L.profile(); learnEl.innerHTML = '';
    lvl.textContent = `🧠 ${L.level()} · ${P.lessons} lesson${P.lessons === 1 ? '' : 's'}`;
    const auto = h('input', { type: 'checkbox', checked: L.autoLearn(), onchange: () => L.setAutoLearn(auto.checked) });
    const file = h('input', { type: 'file', accept: '.json,application/json', style: { display: 'none' }, onchange: async () => { const f = file.files[0]; if (!f) return; try { say('ai', L.importPack(await f.text())); renderLearn(); } catch (e) { toast(e.message, 'err'); } file.value = ''; } });
    learnEl.append(
      h('div.small', L.describe()),
      h('div.row.wrap', { style: { gap: '4px', margin: '6px 0' } },
        h('button.btn.small', { onclick: () => send('learn my style') }, '📚 Learn from this edit'),
        h('button.btn.small', { title: 'Select a video edited by a pro (or one you like) on the timeline or import it first', onclick: () => send('learn from this reference video') }, '🎓 Learn from a pro video'),
        h('button.btn.small', { onclick: () => downloadBlob(new Blob([L.exportPack()], { type: 'application/json' }), 'fluxcut-ai-editor-skills.json') }, '⬇ Export skills'),
        h('button.btn.small', { onclick: () => file.click() }, '⬆ Import skills'), file,
        h('button.btn.small', { onclick: async () => { if (await confirmDlg('Forget my style?', 'The AI Editor forgets everything it learned about your style.', 'Forget')) { L.resetProfile(); renderLearn(); } } }, '🗑 Reset')),
      h('label.chk.small', auto, 'Learn automatically from every video I export'),
      P.history.length ? h('div.aie-hist', P.history.slice(0, 6).map((x) => h('div', `• ${x.text}`))) : null);
  };
  const lvl = h('span.aie-lvl');
  document.addEventListener('fc:ai-profile', () => renderLearn());

  renderStyles(); renderSkills(); renderLearn();
  el.appendChild(h('div.tab-body.aie',
    h('div.ai-hero',
      h('div.row', h('h3.grow', '🤖 AI Editor'), lvl),
      h('div.small.muted', 'A built-in editor that runs on this device. It cuts, adds motion, transitions, colour, titles, decorations and sound like a pro editor, explains every move, and learns your style from your edits.'),
      chatEl, chips, h('div.row', { style: { gap: '6px', alignItems: 'stretch' } }, input, h('button.btn.ai', { onclick: () => send() }, 'Send')), h('div.progress', bar)),
    section('🎨 Styles', [h('div.small.muted', `Suggested for now: ${ED_STYLES[style].emoji} ${ED_STYLES[style].name}`), grid, l1, l2, h('div.row', { style: { gap: '6px', marginTop: '6px' } }, editBtn, polishBtn)], { key: 'aie-styles' }),
    section('🧑‍🎓 Professional skills', [h('div.small.muted', 'What the editor does when it edits or polishes. Hover a skill to read why pros do it.'), skillsEl], { key: 'aie-skills' }),
    section('🧠 What I learned', [learnEl], { key: 'aie-learn' })));
  say('ai', `Hi! I'm your built-in AI editor. Import videos or photos, then say “edit my video”. I suggest the ${ED_STYLES[style].emoji} ${ED_STYLES[style].name} style right now. Type “help” to see everything I understand.`);
}
