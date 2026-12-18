// 🧠 AI Agent panel (v2.7): one place for the built-in editing agent.
//   Chat      ask in plain words; clip requests go to the timeline co-pilot, the rest to the AI Editor and Ask AI
//   Analyze   a report of every file (scenes, best moments, black/blurry parts, duplicates, clipping, sound and silence, roles)
//   Plan      "edit my video …" makes a plan first; nothing changes until you press Approve
//   Run       step by step, with Pause, Stop (keeps what is done) and Undo the agent's edit (back to the checkpoint)
//   History   every agent action, kept with the project; checkpoints you can restore after a reload
// Everything runs in this browser, on FluxCut's own timeline: no files leave the computer.
import { h } from '../core/util.js';
import { store } from '../core/store.js';
import { section, toast, confirmDlg, checkbox } from './common.js';
import { ED_STYLES, defaultSkills, styleFromText } from '../ai/editorSkills.js';
import { AGENTS, AGENT_SKILLS, planFolder } from '../ai/agentTeam.js';
import * as CP from '../core/checkpoints.js';

const SETTINGS_KEY = 'fc-agent-settings';
export const agentSettings = () => ({ approve: true, askRemove: true, ...(JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')) });
const setSetting = (k, v) => localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...agentSettings(), [k]: v }));

/** Build the plan for an instruction (pure apart from reading the project). */
export function planFromInstruction(text, p = store.project, styleKey = null) {
  const t = String(text || '').toLowerCase();
  const assets = Object.values(p.assets).filter((a) => !a.internal);
  const dur = (t.match(/\b(\d{1,3})\s*(s|sec|secs|seconds?)\b/) || [])[1] || ((t.match(/\b(\d{1,2})\s*(min|minutes?)\b/) || [])[1] * 60) || 'auto';
  const aspect = /\b(vertical|tiktok|reels?|shorts|9:16|portrait)\b/.test(t) ? '9:16' : /\b(square|1:1|instagram post)\b/.test(t) ? '1:1' : /\b(landscape|youtube|16:9|widescreen)\b/.test(t) ? '16:9' : 'auto';
  const asked = ED_STYLES[styleKey] ? styleKey : styleFromText(t);
  const plan = planFolder(assets, { folderName: p.name, style: asked || 'auto', aspect, dur: dur === 'auto' || !dur ? 'auto' : String(dur) });
  if (asked) plan.why.unshift(`you asked for ${ED_STYLES[asked].name}`);
  if (dur && dur !== 'auto') plan.why.push(`${plan.dur} s as asked`);
  const on = defaultSkills(plan.style); if (/caption|subtitle/.test(t)) on.add('captions'); on.add('autoColor');
  const steps = [{ agent: 'director', id: 'cut', label: `First cut: ${ED_STYLES[plan.style].name}, ${plan.aspect}, about ${plan.dur} s` }, { agent: 'director', id: 'clean', label: 'Drop black, blurry and duplicate shots' }];
  for (const [ag, ids] of Object.entries(AGENT_SKILLS)) for (const id of ids) if (on.has(id)) steps.push({ agent: ag, id, label: LABEL[id] || id });
  if (/\b(enhance|sharper|clean ?up|fix (the )?quality)\b/.test(t)) steps.push({ agent: 'colorist', id: 'magic', label: 'Magic Enhance on every shot' });
  return { ...plan, steps, prompt: text, words: (String(text).match(/["“]([^"”]+)["”]/g) || []).map((q) => q.slice(1, -1)) };
}
const LABEL = { pace: 'Pace the shots', beatCuts: 'Cut on the beat', punchIn: 'Punch-ins on jump cuts', ramps: 'Speed ramps', transitions: 'Transitions on scene changes', kenBurns: 'Ken Burns on photos', motion: 'Camera motion', introOutro: 'Fade in and out',
  autoColor: 'Match the colour of every shot', grade: 'Apply the look', extraFx: 'Finishing effects', audioPolish: 'Music levels and fades', duck: 'Duck music under voices', sfx: 'Sound design',
  intro: 'Opening title', textPolish: 'Polish the text', decor: 'Decorations', endCard: 'End card', captions: 'Captions' };
const isEditRequest = (t) => /\b(edit|make|create|build|cut)\b.*\b(video|edit|film|reel|vlog|movie|montage|recap|highlight|trailer|documentary|podcast|tiktok|short)\b|\b(auto[- ]?edit|edit (this|my|it|everything))\b/i.test(t);

export function initAgentPanel(el) {
  const st = { busy: false, paused: false, stop: false, plan: null, cp: null, abort: null };
  const chatEl = h('div.aie-chat.ag-chat'), bar = h('i'), status = h('span.ag-status', 'Ready'), mark = h('div.ag-mark');
  const say = (who, text, extra, keep = true) => { const m = h('div.aie-msg.' + who, h('div.aie-bub', text), extra || null); chatEl.appendChild(m); chatEl.scrollTop = 1e9; if (keep && who !== 'notes') CP.logAI(who === 'me' ? 'you' : 'agent', text); return m; };
  let notesEl = null;
  const log = (msg) => { if (!notesEl) notesEl = say('notes', ''); notesEl.firstChild.textContent += (notesEl.firstChild.textContent ? '\n' : '') + msg; chatEl.scrollTop = 1e9; };
  const progress = (f) => { bar.style.width = Math.round(f * 100) + '%'; };
  const setStatus = (s) => { status.textContent = s; };
  const confirm = (msg) => (agentSettings().askRemove ? confirmDlg('AI Agent', msg, 'Continue') : Promise.resolve(true));

  // ── controls ──
  const pauseBtn = h('button.btn.small', { disabled: true, onclick: () => { st.paused = !st.paused; pauseBtn.textContent = st.paused ? '▶ Resume' : '⏸ Pause'; setStatus(st.paused ? 'Paused: edit anything, then Resume' : 'Working…'); } }, '⏸ Pause');
  const stopBtn = h('button.btn.small', { disabled: true, onclick: () => { st.stop = true; st.paused = false; st.abort?.abort(); setStatus('Stopping after this step…'); } }, '⏹ Stop');
  const undoBtn = h('button.btn.small', { disabled: true, title: 'Back to the checkpoint saved before the agent started', onclick: async () => {
    if (!st.cp || !(await confirmDlg('Undo the agent’s edit?', 'The timeline goes back to how it was before the agent started (media stays). This is one undo step.', 'Undo it'))) return;
    try { await CP.restoreCheckpoint(st.cp.id); say('ai', '↺ Back to how it was before the agent started.'); undoBtn.disabled = true; renderCps(); } catch (e) { toast(e.message, 'warn'); }
  } }, '↺ Undo agent edit');
  const gate = async () => { while (st.paused && !st.stop) await new Promise((r) => setTimeout(r, 150)); if (st.stop) throw new Error('Stopped. What is done stays on the timeline.'); };

  async function act(label, fn, { run = false } = {}) {
    if (st.busy) { toast('The agent is still working…'); return; }
    st.busy = true; st.stop = false; st.paused = false; notesEl = null; progress(0.03); setStatus(label);
    pauseBtn.disabled = !run; stopBtn.disabled = false; pauseBtn.textContent = '⏸ Pause';
    const thinking = say('ai', '…', null, false); thinking.classList.add('thinking');
    try { const reply = await fn(); thinking.remove(); say('ai', reply || 'Done.'); }
    catch (e) { console.error(e); thinking.remove(); say('ai', (st.stop ? '⏹ ' : '⚠ ') + e.message); }
    finally { st.busy = false; st.abort = null; pauseBtn.disabled = true; stopBtn.disabled = true; progress(1); setTimeout(() => progress(0), 800); setStatus('Ready'); renderHistory(); }
  }

  // ── chat ──
  async function send(text) {
    text = (text ?? input.value).trim(); if (!text) return; input.value = ''; say('me', text);
    if (isEditRequest(text) && !/\b(this|that|selected|the (first|second|third|last)) clip\b/i.test(text)) return proposePlan(text);
    act(text, async () => {
      const { copilotRun } = await import('../ai/copilot.js');
      const r = await copilotRun(text, { log, confirm }); if (r) return r;
      const B = await import('../ai/editorBrain.js'); return B.chat(text, { log, progress, confirm });
    });
  }
  const input = h('textarea.aie-in', { rows: 2, placeholder: 'Ask the agent… “remove the third clip”, “move this clip after the intro”, “shorten the introduction”, “add more B-roll”, “sync the music with the video”, “edit my video into a 60 s documentary”' });
  input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
  const chips = h('div.aie-chips', ['🔎 Analyze my media', '✨ Edit my video', '🎯 Find the best scenes', '🧹 Remove unusable shots', '🎞 Add more B-roll', '🎵 Sync the music with the video', '✂ Shorten the introduction', '🎬 Add a cinematic ending']
    .map((c) => h('button.btn.small', { onclick: () => (c.startsWith('🔎') ? analyze() : send(c.replace(/^\S+\s/, ''))) }, c)));

  // ── analysis ──
  const reportEl = h('div.ag-report');
  async function analyze() {
    act('Analysing media', async () => {
      const { analyzeMedia, reportLines } = await import('../ai/mediaReport.js');
      st.abort = new AbortController();
      const r = await analyzeMedia(null, { signal: st.abort.signal, onProgress: (f, m) => { progress(f); if (m) setStatus(m); } });
      renderReport(); return '🔎 ' + reportLines(r).join('\n');
    });
  }
  function renderReport() {
    const r = store.project.mediaReport; reportEl.innerHTML = '';
    if (!r) { reportEl.append(h('div.small.muted', 'Not analysed yet. Press Analyze to read every file (on this computer).')); return; }
    const s = r.summary;
    reportEl.append(h('div.small', `${s.videos} video · ${s.audio} audio · ${s.images} image · ${Math.round(s.total)} s · analysed ${new Date(r.at).toLocaleTimeString()}`),
      h('div.ag-flags', ...[['black', '⬛ black'], ['blurry', '🌫 blurry'], ['duplicate', '♊ duplicate'], ['clipping', '📢 clipping']].map(([k, l]) => h('span.ag-flag' + (s[k] ? '.on' : ''), `${l} ${s[k]}`))));
    for (const it of r.items) {
      const role = { main: 'main', broll: 'B-roll', photo: 'photo', logo: 'logo', music: 'music', voiceover: 'voice-over', sfx: 'SFX' }[it.role] || '';
      const facts = [it.kind === 'image' ? `${it.width}×${it.height}` : `${it.duration.toFixed(1)} s`, it.scenes ? `${it.scenes} scenes` : '', it.soundPct != null ? `sound ${it.soundPct}%` : '', it.words ? `${it.words} words` : '', it.bpm ? `${it.bpm} BPM` : '', it.peakDb != null && Number.isFinite(it.peakDb) ? `peak ${it.peakDb} dB` : ''].filter(Boolean).join(' · ');
      reportEl.append(h('div.ag-item', { title: 'Click to show it in the Media panel', onclick: () => document.dispatchEvent(new CustomEvent('fc:reveal-asset', { detail: it.id })) },
        h('div.row', { style: { gap: '6px', alignItems: 'center' } }, h('b.ellipsis', { style: { flex: 1 } }, it.name), role && h('span.ag-role', role)),
        h('div.small.faint', facts), it.flags.length ? h('div.small.ag-warn', '⚠ ' + it.flags.join(', ')) : null));
    }
  }

  // ── plan → approve → run ──
  const planEl = h('div.ag-plan');
  function proposePlan(text) {
    if (!Object.values(store.project.assets).some((a) => !a.internal && (a.kind === 'video' || a.kind === 'image'))) { say('ai', 'Import some videos or photos first (Media tab, or 📁 Auto-edit a folder), then ask me again.'); return; }
    const plan = planFromInstruction(text); st.plan = plan;
    const S = ED_STYLES[plan.style];
    say('ai', `Here is my plan: ${S.emoji} ${S.name}, ${plan.aspect}, about ${plan.dur} s, ${plan.steps.length} steps. Why: ${plan.why.join('; ')}.${agentSettings().approve ? ' Nothing changes until you approve it.' : ''}`);
    renderPlan();
    if (!agentSettings().approve) runPlan();
  }
  function renderPlan() {
    planEl.innerHTML = ''; const plan = st.plan; if (!plan) { planEl.append(h('div.small.muted', 'Ask the agent to edit, and its plan appears here for you to approve.')); return; }
    const styleSel = h('select', { onchange: () => { st.plan = planFromInstruction(plan.prompt, store.project, styleSel.value); renderPlan(); } }, ...Object.entries(ED_STYLES).map(([k, s]) => h('option', { value: k, selected: k === plan.style }, `${s.emoji} ${s.name}`)));
    planEl.append(h('div.row', { style: { gap: '6px', alignItems: 'center' } }, h('span.small', 'Style'), styleSel),
      h('ol.ag-steps', ...plan.steps.map((s, i) => h('li', { 'data-i': i }, h('label.chk.small', h('input', { type: 'checkbox', checked: !s.off, onchange: (e) => { s.off = !e.target.checked; } }), `${AGENTS[s.agent].emoji} ${s.label}`)))),
      h('div.row', { style: { gap: '6px' } }, h('button.btn.ai', { style: { flex: 1 }, onclick: runPlan }, '✔ Approve and edit'), h('button.btn', { onclick: () => { st.plan = null; renderPlan(); say('ai', 'Plan cancelled. Nothing was changed.'); } }, 'Cancel')));
  }
  function runPlan() {
    const plan = st.plan; if (!plan) return;
    act('Editing', async () => {
      st.cp = await CP.saveCheckpoint(`Before AI edit (${ED_STYLES[plan.style].name})`, { auto: true }); renderCps(); // always: “Undo agent edit” goes back to it
      undoBtn.disabled = false;
      const B = await import('../ai/editorBrain.js'), steps = plan.steps.filter((s) => !s.off), lis = planEl.querySelectorAll('.ag-steps li');
      const prompt = `${plan.aspect === '9:16' ? 'vertical' : plan.aspect === '1:1' ? 'square' : 'landscape'} ${plan.dur}s`, words = plan.words.length ? plan.words : [plan.title];
      let done = 0;
      for (const s of steps) {
        await gate();
        const li = lis[plan.steps.indexOf(s)]; li?.classList.add('now'); setStatus(`${AGENTS[s.agent].name}: ${s.label}`); log(`${AGENTS[s.agent].emoji} ${s.label}`);
        if (s.id === 'cut') await B.aiEdit({ styleKey: plan.style, prompt, words, skills: new Set(), log: () => {} });
        else if (s.id === 'clean') { const { removeUnusable } = await import('../ai/copilot.js'); log('   ' + (await removeUnusable(async () => true, (m) => setStatus(m)))); }
        else if (s.id === 'magic') { const { mainTrack } = await import('../core/connect.js'); const { trackClips } = await import('../core/model.js'); const m = mainTrack(store.project); const ids = m ? trackClips(store.project, m.id).filter((c) => c.type !== 'audio').map((c) => c.id) : []; await (await import('../ai/magicEnhance.js')).magicEnhanceAll(ids); }
        else { const notes = []; await B.polish(plan.style, new Set([s.id]), { words, log: (m) => notes.push(m) }); const r = notes.find((n) => n.includes('↳')); if (r) log('   ' + r.split('\n')[0]); }
        li?.classList.remove('now'); li?.classList.add('done'); done++; progress(done / steps.length);
        CP.logAI(s.agent, s.label);
      }
      (await import('./timeline.js')).zoomFit?.();
      st.plan = null; renderPlan();
      return `Done: ${done} step${done === 1 ? '' : 's'}, ${ED_STYLES[plan.style].name} style. Press Play to watch. “↺ Undo agent edit” takes you back to before.`;
    }, { run: true });
  }

  // ── checkpoints ──
  const cpEl = h('div.ag-cps');
  async function renderCps() {
    const list = await CP.listCheckpoints(); cpEl.innerHTML = '';
    cpEl.append(h('button.btn.small', { onclick: async () => { const { promptDlg } = await import('./common.js'); const n = await promptDlg('Checkpoint name', `Checkpoint ${new Date().toLocaleTimeString()}`); if (n) { await CP.saveCheckpoint(n); renderCps(); toast('Checkpoint saved'); } } }, '💾 Save checkpoint'));
    if (!list.length) cpEl.append(h('div.small.muted', 'No checkpoints yet. The agent saves one before every edit.'));
    for (const c of list) cpEl.append(h('div.ag-cp', h('div', { style: { flex: 1, minWidth: 0 } }, h('div.ellipsis', `${c.auto ? '🤖' : '💾'} ${c.label}`), h('div.small.faint', `${new Date(c.at).toLocaleString()} · ${c.clips} clips`)),
      h('button.btn.small', { title: 'Restore this version (one undo step)', onclick: async () => { if (await confirmDlg('Restore checkpoint?', `The timeline goes back to “${c.label}”. Media imported since stays. You can undo this.`, 'Restore')) { await CP.restoreCheckpoint(c.id); renderCps(); toast('Restored'); } } }, '↺'),
      h('button.btn.small', { title: 'Delete checkpoint', onclick: async () => { await CP.deleteCheckpoint(c.id); renderCps(); } }, '✕')));
  }

  // ── history ──
  const histEl = h('div.ag-hist');
  function renderHistory() {
    const list = CP.aiHistory().slice(-60).reverse(); histEl.innerHTML = '';
    if (!list.length) { histEl.append(h('div.small.muted', 'Nothing yet.')); return; }
    for (const x of list) histEl.append(h('div.small', { title: new Date(x.at).toLocaleString() }, h('span.faint', `${new Date(x.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} ${AGENTS[x.who]?.emoji || (x.who === 'you' ? '🙂' : x.who === 'history' ? '💾' : '🧠')} `), String(x.text).split('\n')[0]));
  }

  // ── settings ──
  const S0 = agentSettings();
  const settingsEl = h('div',
    checkbox('Show me the plan and wait for approval', S0.approve, (v) => setSetting('approve', v)),
    checkbox('Ask before removing clips', S0.askRemove, (v) => setSetting('askRemove', v)),
    h('div.small.faint', { style: { marginTop: '6px' } }, 'The agent works on this computer with FluxCut’s own analysis and timeline. Claude or a local model (✨ AI tab → AI agent) can be added for open-ended requests; your media is never uploaded.'));

  el.classList.add('ag-panel');
  el.append(
    h('div.ag-top', h('div.row', { style: { gap: '6px', alignItems: 'center' } }, h('b', '🧠 AI Agent'), status), h('div.aie-bar', bar),
      h('div.row.wrap', { style: { gap: '4px' } }, h('button.btn.small', { onclick: analyze }, '🔎 Analyze'), h('button.btn.small', { onclick: () => send('edit my video') }, '✨ Auto edit'),
        h('button.btn.small', { onclick: () => import('./agentStudio.js').then((m) => m.openFolderAutoEdit()) }, '📁 Folder'), h('button.btn.small', { onclick: () => import('./platforms.js').then((m) => m.openPlatforms()) }, '📱 Platforms'), pauseBtn, stopBtn, undoBtn)),
    chatEl, chips, h('div.row', { style: { gap: '4px' } }, input, h('button.btn.ai', { onclick: () => send() }, 'Send')), mark,
    section('📋 Plan', planEl, { open: true }), section('🔎 Media analysis', reportEl), section('💾 Checkpoints', cpEl), section('🕘 AI history', histEl), section('⚙ Agent settings', settingsEl));
  say('ai', 'Hi! I am the built-in editing agent. Ask me to edit, or point at clips: “remove the third clip”, “move this clip after the intro”, “shorten the ending by 2 s”. Press 🔎 Analyze to see what I know about your files.', null, false);
  renderPlan(); renderReport(); renderCps(); renderHistory();
  let lastPid = store.project.id;
  store.on('project', () => {
    if (store.project.id !== lastPid) { lastPid = store.project.id; st.plan = null; st.cp = null; undoBtn.disabled = true; renderPlan(); renderCps(); renderHistory(); }
    if (!st.busy) renderReport();
  });
  store.on('aiHistory', () => { if (!st.busy) renderHistory(); });
  document.addEventListener('fc:agent-ask', (e) => { send(e.detail); });
}
