// 🧠 AI Agent panel (v2.7): one place for the built-in editing agent.
//   Chat      ask in plain words; clip requests go to the timeline co-pilot, the rest to the AI Editor and Ask AI
//   Analyze   a report of every file (scenes, best moments, black/blurry parts, duplicates, clipping, sound and silence, roles)
//   Plan      "edit my video …" makes a plan first; nothing changes until you press Approve
//   Run       step by step, with Pause, Stop (keeps what is done) and Undo the agent's edit (back to the checkpoint)
//   History   every agent action, kept with the project; checkpoints you can restore after a reload
//   v2.8   the plan lists which files it will use or skip and why (image model, names, speech, quality); the
//          co-pilot does looks, text, fades, time ranges, clips by content, follow-ups; agents' cursors; Stop mid-step
//   v2.9   export check as the last step, talk to the agent (hold 🎙 / F8), edit by what is said, recipes,
//          compare checkpoints side by side
// Everything runs in this browser, on FluxCut's own timeline: no files leave the computer.
import { h } from '../core/util.js';
import { store } from '../core/store.js';
import { section, toast, confirmDlg, checkbox } from './common.js';
import { ED_STYLES, defaultSkills, styleFromText } from '../ai/editorSkills.js';
import { AGENTS, AGENT_SKILLS, TARGET, planFolder } from '../ai/agentTeam.js';
import * as CP from '../core/checkpoints.js';

const SETTINGS_KEY = 'fc-agent-settings', RECIPES_KEY = 'fc-agent-recipes';
// ── v2.9 recipes: an approved plan saved under a name, to run again on new footage ──
export const listRecipes = () => { try { return JSON.parse(localStorage.getItem(RECIPES_KEY) || '[]'); } catch { return []; } };
const saveRecipes = (l) => localStorage.setItem(RECIPES_KEY, JSON.stringify(l.slice(0, 30)));
/** A recipe from a plan (pure). */
export const recipeFromPlan = (plan, name) => ({ id: 'rc' + Date.now().toString(36), name, style: plan.style, aspect: plan.aspect, dur: plan.dur, prompt: plan.prompt, steps: plan.steps.filter((s) => !s.off).map((s) => s.id), at: Date.now() });
/** The plan a recipe makes for this project (pure apart from reading it). */
export function planFromRecipe(r, p = store.project) {
  const plan = planFromInstruction(r.prompt, p, r.style);
  plan.aspect = r.aspect; plan.dur = r.dur; plan.recipe = r.name;
  for (const s of plan.steps) s.off = !r.steps.includes(s.id);
  if (r.steps.includes('magic') && !plan.steps.some((s) => s.id === 'magic')) plan.steps.splice(plan.steps.length - 1, 0, { agent: 'colorist', id: 'magic', label: 'Magic Enhance on every shot' });
  return plan;
}
export const agentSettings = () => ({ approve: true, askRemove: true, cursors: true, ...(JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')) });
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
  steps.push({ agent: 'director', id: 'check', label: 'Export check: fix gaps, loudness and text placement' }); // v2.9
  return { ...plan, steps, prompt: text, words: (String(text).match(/["“]([^"”]+)["”]/g) || []).map((q) => q.slice(1, -1)) };
}
const LABEL = { pace: 'Pace the shots', beatCuts: 'Cut on the beat', punchIn: 'Punch-ins on jump cuts', ramps: 'Speed ramps', transitions: 'Transitions on scene changes', kenBurns: 'Ken Burns on photos', motion: 'Camera motion', introOutro: 'Fade in and out',
  autoColor: 'Match the colour of every shot', grade: 'Apply the look', extraFx: 'Finishing effects', audioPolish: 'Music levels and fades', duck: 'Duck music under voices', sfx: 'Sound design',
  intro: 'Opening title', textPolish: 'Polish the text', decor: 'Decorations', endCard: 'End card', captions: 'Captions' };
// which agent's cursor shows a chat edit, and where it goes
const CURSOR_AGENT = { look: 'colorist', fade: 'editor', text: 'titles', louder: 'sound', quieter: 'sound', mute: 'sound', unmute: 'sound', syncMusic: 'sound', ending: 'titles', intro: 'titles' };
const CURSOR_TARGET = { look: 'viewer', text: 'viewer', louder: 'audioTrack', quieter: 'audioTrack', syncMusic: 'audioTrack', cutRange: 'timelineCuts', speedRange: 'timelineClips', ending: 'timelineEnd', intro: 'addText', broll: 'timelineClips' };
const STEP_TARGET = { cut: 'timelineSweep', clean: 'timelineClips', magic: 'enhance', check: 'timelineSweep' };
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
  const stopBtn = h('button.btn.small', { disabled: true, onclick: () => { st.stop = true; st.paused = false; st.abort?.abort(); setStatus('Stopping…'); } }, '⏹ Stop');
  const undoBtn = h('button.btn.small', { disabled: true, title: 'Back to the checkpoint saved before the agent started', onclick: async () => {
    if (!st.cp || !(await confirmDlg('Undo the agent’s edit?', 'The timeline goes back to how it was before the agent started (media stays). This is one undo step.', 'Undo it'))) return;
    try { await CP.restoreCheckpoint(st.cp.id); say('ai', '↺ Back to how it was before the agent started.'); undoBtn.disabled = true; renderCps(); } catch (e) { toast(e.message, 'warn'); }
  } }, '↺ Undo agent edit');
  const gate = async () => { while (st.paused && !st.stop) await new Promise((r) => setTimeout(r, 150)); if (st.stop) throw new Error('Stopped. What is done stays on the timeline.'); };

  async function act(label, fn, { run = false } = {}) {
    if (st.busy) { toast('The agent is still working…'); return; }
    st.busy = true; st.stop = false; st.paused = false; notesEl = null; progress(0.03); setStatus(label);
    st.abort = new AbortController(); store.stopSignal = st.abort.signal; // v2.8: Stop also works in the middle of a step
    pauseBtn.disabled = !run; stopBtn.disabled = false; pauseBtn.textContent = '⏸ Pause';
    const thinking = say('ai', '…', null, false); thinking.classList.add('thinking');
    try { const reply = await fn(); thinking.remove(); say('ai', reply || 'Done.'); }
    catch (e) { console.error(e); thinking.remove(); say('ai', (st.stop ? '⏹ ' : '⚠ ') + e.message); }
    finally { store.stopSignal = null; if (store.inGesture) store.endGesture(); st.busy = false; st.abort = null; pauseBtn.disabled = true; stopBtn.disabled = true; progress(1); setTimeout(() => progress(0), 800); setStatus('Ready'); renderHistory(); }
  }

  // ── chat ──
  async function send(text) {
    text = (text ?? input.value).trim(); if (!text) return; input.value = ''; say('me', text);
    const CO = await import('../ai/copilot.js'), cp = CO.copilotParse(text);
    if (isEditRequest(text) && !cp) return proposePlan(text);
    act(text, async () => {
      const run = () => CO.copilotRun(text, { log, confirm, plan: st.plan, onPlan: () => renderPlan() });
      const shows = cp && agentSettings().cursors && !['undo', 'useOnly', 'dontUse', 'best', 'goto', 'select'].includes(cp.action);
      const r = shows ? await (await import('./agentStudio.js')).withCursor(CURSOR_AGENT[cp.action] || 'editor', CURSOR_TARGET[cp.action] || 'timelineClips', 'Editing', run) : await run();
      if (r) return r;
      const B = await import('../ai/editorBrain.js'); return B.chat(text, { log, progress, confirm });
    });
  }
  const input = h('textarea.aie-in', { rows: 2, placeholder: 'Ask the agent… “make the third clip warmer”, “remove the beach shot”, “cut from 0:10 to 0:15”, “remove the ums and long pauses”, “edit my wedding video into a 60 s documentary” · hold 🎙 or F8 to talk' });
  input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
  // ── talk to the agent (v2.9): hold the mic button or F8, speak, let go ──
  let voice = null;
  const micBtn = h('button.btn.ag-mic', { title: 'Hold to talk (or hold F8). Your speech is turned into text on this device.', 'aria-label': 'Hold to talk', onpointerdown: (e) => { e.preventDefault(); startTalk(); }, onpointerup: () => stopTalk(), onpointerleave: () => { if (voice) stopTalk(); } }, '🎙');
  async function startTalk() {
    if (voice || micBtn.classList.contains('on')) return;
    micBtn.classList.add('on'); setStatus('🎙 Listening… let go to send');
    try { const V = await import('../ai/voiceInput.js'), v = await V.startVoice(); if (micBtn.classList.contains('on')) voice = v; else { v.cancel(); setStatus('Ready'); } }
    catch (e) { micBtn.classList.remove('on'); setStatus('Ready'); toast('Microphone: ' + (e.name === 'NotAllowedError' ? 'permission denied' : e.message), 'warn', 5000); }
  }
  async function stopTalk() {
    micBtn.classList.remove('on'); const v = voice; voice = null; if (!v) return;
    try {
      setStatus('Turning your words into text…'); const buf = await v.stop(); if (!buf) { setStatus('Ready'); toast('Hold the button while you speak'); return; }
      const V = await import('../ai/voiceInput.js'), text = await V.speechToText(buf, { onStatus: (m) => setStatus(m) }); setStatus('Ready');
      if (!text) { toast('I didn’t catch that. Hold the button and speak.'); return; }
      send(text);
    } catch (e) { setStatus('Ready'); toast(e.message, 'warn', 5000); }
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'F8' && !e.repeat) { e.preventDefault(); startTalk(); } }, true);
  document.addEventListener('keyup', (e) => { if (e.key === 'F8') { e.preventDefault(); stopTalk(); } }, true);
  const chips = h('div.aie-chips', ['🔎 Analyze my media', '✨ Edit my video', '🎯 Find the best scenes', '🧹 Remove unusable shots', '🗣 Remove the ums and long pauses', '🎞 Add more B-roll', '🎵 Sync the music with the video', '✂ Shorten the introduction', '🎬 Add a cinematic ending', '✅ Check my video before export']
    .map((c) => h('button.btn.small', { onclick: () => (c.startsWith('🔎') ? analyze() : send(c.replace(/^\S+\s/, ''))) }, c)));

  // ── analysis ──
  const reportEl = h('div.ag-report');
  async function analyze() {
    act('Analysing media', async () => {
      const { analyzeMedia, reportLines } = await import('../ai/mediaReport.js');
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
    plan.mediaP = pickMedia(plan);
    say('ai', `Here is my plan: ${S.emoji} ${S.name}, ${plan.aspect}, about ${plan.dur} s, ${plan.steps.length} steps. Why: ${plan.why.join('; ')}.${agentSettings().approve ? ' Nothing changes until you approve it.' : ''}`);
    renderPlan();
    if (!agentSettings().approve) runPlan();
  }
  // v2.8: which files suit this edit (use / skip, with a reason each; you can change any of them)
  async function pickMedia(plan, { content } = {}) {
    plan.media = { busy: true, items: [], status: 'reading the files…' }; if (st.plan === plan) renderPlan();
    const upd = (m) => { if (plan.media?.busy) { plan.media.status = m; const s = planEl.querySelector('.ag-media-status'); if (s) s.textContent = m; } };
    try {
      const { ensureReport } = await import('../ai/copilot.js'); await ensureReport(upd);
      const MP = await import('../ai/mediaPick.js'), useModel = content ?? (await MP.imageModelReady());
      const r = await MP.scoreMedia(plan.prompt, { content: useModel, onStatus: upd, onProgress: (f) => upd(`looking at the shots ${Math.round(f * 100)}%`) });
      plan.media = { ...r, busy: false, triedModel: useModel };
    } catch (e) { console.warn(e); plan.media = { busy: false, items: [], note: `Couldn’t check the files (${e.message}); every file will be used.` }; }
    if (st.plan === plan) renderPlan();
  }
  function mediaBox(plan) {
    const M = plan.media; if (!M) return null;
    if (M.busy) return h('div.ag-media', h('div.small.muted', '🗂 Choosing the files for this edit… ', h('span.ag-media-status', M.status || '')));
    if (!M.items.length) return M.note ? h('div.ag-media', h('div.small.faint', M.note)) : null;
    const sum = h('b'), upd = () => { const u = M.items.filter((x) => x.use).length; sum.textContent = `🗂 Will use ${u} · will skip ${M.items.length - u}`; };
    const rows = [...M.items].sort((a, b) => b.use - a.use || (a.kind === 'audio') - (b.kind === 'audio')).map((x) => {
      const ic = h('span', x.use ? '✅' : '⏭');
      return h('label.ag-mi', { title: x.why }, h('input', { type: 'checkbox', checked: x.use, onchange: (e) => { x.use = e.target.checked; ic.textContent = x.use ? '✅' : '⏭'; upd(); } }), ic,
        h('span.ellipsis', { style: { flex: '0 1 auto', minWidth: '40px' } }, x.name), h('span.small.faint.ellipsis', { style: { flex: 1 } }, x.why));
    });
    upd();
    return h('div.ag-media', h('div.row', { style: { gap: '6px', alignItems: 'baseline' } }, sum, M.topic ? h('span.small.faint', `subject: “${M.topic}”`) : null),
      M.note ? h('div.small.faint', M.note) : null,
      M.topic && !M.triedModel ? h('button.btn.small', { title: 'Uses the on-device image model (the same as ✨ Find shot). The first time it downloads once; your media is not uploaded.', onclick: () => { plan.mediaP = pickMedia(plan, { content: true }); } }, `🔎 Also match by what is in the shots (“${M.topic}”)`) : null,
      h('div.ag-mlist', rows));
  }
  function renderPlan() {
    planEl.innerHTML = ''; const plan = st.plan; if (!plan) { planEl.append(h('div.small.muted', 'Ask the agent to edit, and its plan appears here for you to approve.')); return; }
    const styleSel = h('select', { onchange: () => { st.plan = planFromInstruction(plan.prompt, store.project, styleSel.value); renderPlan(); } }, ...Object.entries(ED_STYLES).map(([k, s]) => h('option', { value: k, selected: k === plan.style }, `${s.emoji} ${s.name}`)));
    planEl.append(h('div.row', { style: { gap: '6px', alignItems: 'center' } }, h('span.small', 'Style'), styleSel),
      mediaBox(plan),
      h('ol.ag-steps', ...plan.steps.map((s, i) => h('li', { 'data-i': i }, h('label.chk.small', h('input', { type: 'checkbox', checked: !s.off, onchange: (e) => { s.off = !e.target.checked; } }), `${AGENTS[s.agent].emoji} ${s.label}`)))),
      h('div.row', { style: { gap: '6px' } }, h('button.btn.ai', { style: { flex: 1 }, onclick: runPlan }, '✔ Approve and edit'),
        h('button.btn', { title: 'Save this plan (style, shape, length, steps) as a recipe to run again on new footage', onclick: async () => { const { promptDlg } = await import('./common.js'); const n = await promptDlg('Recipe name', plan.recipe || `My ${ED_STYLES[plan.style].name.toLowerCase()} style`); if (!n) return; saveRecipes([recipeFromPlan(plan, n), ...listRecipes().filter((r) => r.name !== n)]); renderRecipes(); toast(`Recipe “${n}” saved`, 'ok'); } }, '💾 Recipe'),
        h('button.btn', { onclick: () => { st.plan = null; renderPlan(); say('ai', 'Plan cancelled. Nothing was changed.'); } }, 'Cancel')));
  }
  function runPlan() {
    const plan = st.plan; if (!plan) return;
    act('Editing', async () => {
      if (plan.media?.busy) { setStatus('Choosing the files…'); await plan.mediaP; }
      const keep = plan.media?.items?.length ? plan.media.items.filter((x) => x.use).map((x) => x.id) : null;
      if (keep && !keep.some((id) => ['video', 'image'].includes(store.project.assets[id]?.kind))) throw new Error('Tick at least one video or photo in the media list first.');
      st.cp = await CP.saveCheckpoint(`Before AI edit (${ED_STYLES[plan.style].name})`, { auto: true }); renderCps(); // always: “Undo agent edit” goes back to it
      undoBtn.disabled = false;
      const B = await import('../ai/editorBrain.js'), steps = plan.steps.filter((s) => !s.off), lis = planEl.querySelectorAll('.ag-steps li');
      const prompt = `${plan.aspect === '9:16' ? 'vertical' : plan.aspect === '1:1' ? 'square' : 'landscape'} ${plan.dur}s`, words = plan.words.length ? plan.words : [plan.title];
      let done = 0;
      for (const s of steps) {
        await gate();
        const li = lis[plan.steps.indexOf(s)]; li?.classList.add('now'); setStatus(`${AGENTS[s.agent].name}: ${s.label}`); log(`${AGENTS[s.agent].emoji} ${s.label}`);
        const doStep = () => runStep(s, { B, plan, prompt, words, keep });
        if (agentSettings().cursors) await (await import('./agentStudio.js')).withCursor(s.agent, STEP_TARGET[s.id] || TARGET[s.id] || 'viewer', s.label, doStep); else await doStep();
        li?.classList.remove('now'); li?.classList.add('done'); done++; progress(done / steps.length);
        CP.logAI(s.agent, s.label);
      }
      (await import('./timeline.js')).zoomFit?.();
      st.plan = null; renderPlan();
      return `Done: ${done} step${done === 1 ? '' : 's'}, ${ED_STYLES[plan.style].name} style${keep ? ` from ${keep.length} file${keep.length === 1 ? '' : 's'}` : ''}. Press Play to watch. “↺ Undo agent edit” takes you back to before.`;
    }, { run: true });
  }
  async function runStep(s, { B, plan, prompt, words, keep }) {
    if (s.id === 'cut') await B.aiEdit({ styleKey: plan.style, prompt, words, skills: new Set(), assetIds: keep, log: () => {} });
    else if (s.id === 'check') {
      const PF = await import('../engine/preflight.js'), { fixIssues } = await import('./exportCheck.js');
      const r = await PF.runExportCheck({ target: plan.aspect === '9:16' ? 'tiktok' : 'youtube', step: 1, signal: st.abort?.signal, onProgress: (f, m) => { if (m) setStatus(m); } });
      const done = await fixIssues(r.issues, PF), left = r.issues.filter((i) => i.sev !== 'info' && (!i.fix || !PF.SAFE_FIXES.has(i.fix.kind)));
      log(`   ✅ ${done.length ? `Fixed: ${done.join('; ')}` : 'Nothing needed fixing'}${left.length ? `. Still to look at: ${left.map((i) => i.text).join('; ')}` : ''}`);
    }
    else if (s.id === 'clean') { const { removeUnusable } = await import('../ai/copilot.js'); log('   ' + (await removeUnusable(async () => true, (m) => setStatus(m)))); }
    else if (s.id === 'magic') { const { mainTrack } = await import('../core/connect.js'); const { trackClips } = await import('../core/model.js'); const m = mainTrack(store.project); const ids = m ? trackClips(store.project, m.id).filter((c) => c.type !== 'audio').map((c) => c.id) : []; await (await import('../ai/magicEnhance.js')).magicEnhanceAll(ids); }
    else { const notes = []; await B.polish(plan.style, new Set([s.id]), { words, log: (m) => notes.push(m) }); const r = notes.find((n) => n.includes('↳')); if (r) log('   ' + r.split('\n')[0]); }
  }

  // ── recipes (v2.9) ──
  const rcEl = h('div.ag-recipes');
  function runRecipe(r) {
    if (st.busy) { toast('The agent is still working…'); return; }
    say('ai', `📒 Running your recipe “${r.name}” (${ED_STYLES[r.style]?.name || r.style}, ${r.aspect}, ${r.dur === 'auto' ? 'length from the media' : `${r.dur} s`}).`);
    const plan = planFromRecipe(r); st.plan = plan; plan.mediaP = pickMedia(plan); renderPlan(); runPlan();
  }
  async function recipeOnFolder(r) {
    const D = await import('./dropFiles.js'); let files = [], name = 'Folder';
    try {
      if (window.showDirectoryPicker) { const d = await window.showDirectoryPicker({ id: 'fluxcut-recipe', mode: 'read' }); files = await D.filesFromDirectory(d); name = d.name; }
      else { files = await new Promise((res) => { const inp = h('input', { type: 'file', multiple: true, webkitdirectory: true, style: { display: 'none' } }); inp.addEventListener('change', () => { name = (inp.files[0]?.webkitRelativePath || '').split('/')[0] || name; res(D.filesFromInput(inp.files)); inp.remove(); }); document.body.appendChild(inp); inp.click(); }); }
    } catch (e) { if (e?.name !== 'AbortError') toast(e.message, 'warn'); return; }
    if (!files.some((f) => /^(video|image)\//.test(f.type) || /\.(mp4|mov|webm|m4v|jpe?g|png|heic|webp)$/i.test(f.name))) { toast('No videos or photos in that folder', 'warn'); return; }
    const { titleFromFolder } = await import('../ai/agentTeam.js'), { newProject } = await import('../core/model.js');
    const used = Object.keys(store.project.clips).length > 0 || Object.values(store.project.assets).some((a) => !a.internal);
    if (used) { const { openImportedProject } = await import('./projects.js'); await openImportedProject(newProject(titleFromFolder(name) || name)); }
    say('ai', `📁 Importing ${files.length} file(s) from “${name}”${used ? ' into a new project' : ''}…`);
    await (await import('./mediaBin.js')).importFiles(files);
    runRecipe(r);
  }
  function renderRecipes() {
    const list = listRecipes(); rcEl.innerHTML = '';
    if (!list.length) { rcEl.append(h('div.small.muted', 'No recipes yet. When a plan looks right, press 💾 Recipe to keep it, then run it on new footage with one click.')); return; }
    for (const r of list) rcEl.append(h('div.ag-recipe', h('div', { style: { flex: 1, minWidth: 0 } }, h('div.ellipsis', `📒 ${r.name}`), h('div.small.faint', `${ED_STYLES[r.style]?.emoji || ''} ${ED_STYLES[r.style]?.name || r.style} · ${r.aspect} · ${r.dur === 'auto' ? 'auto length' : `${r.dur} s`} · ${r.steps.length} steps`)),
      h('button.btn.small', { title: 'Run it on the media in this project', onclick: () => runRecipe(r) }, '▶'),
      h('button.btn.small', { title: 'Pick a folder and run it there (a new project if this one is in use)', onclick: () => recipeOnFolder(r) }, '📁'),
      h('button.btn.small', { title: 'Delete recipe', onclick: () => { saveRecipes(listRecipes().filter((x) => x.id !== r.id)); renderRecipes(); } }, '✕')));
  }

  // ── checkpoints ──
  const cpEl = h('div.ag-cps');
  async function renderCps() {
    const list = await CP.listCheckpoints(); cpEl.innerHTML = '';
    cpEl.append(list.length ? h('button.btn.small', { style: { marginRight: '4px' }, title: 'Two versions side by side; keep one, or take only its music or titles', onclick: () => import('./compareVersions.js').then((m) => m.openCompare()) }, '🔀 Compare') : '', h('button.btn.small', { onclick: async () => { const { promptDlg } = await import('./common.js'); const n = await promptDlg('Checkpoint name', `Checkpoint ${new Date().toLocaleTimeString()}`); if (n) { await CP.saveCheckpoint(n); renderCps(); toast('Checkpoint saved'); } } }, '💾 Save checkpoint'));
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
    checkbox('Show the agents’ cursors while they work', S0.cursors, (v) => setSetting('cursors', v)),
    h('div.small.faint', { style: { marginTop: '6px' } }, 'The agent works on this computer with FluxCut’s own analysis and timeline. Claude or a local model (✨ AI tab → AI agent) can be added for open-ended requests; your media is never uploaded.'));

  el.classList.add('ag-panel');
  el.append(
    h('div.ag-top', h('div.row', { style: { gap: '6px', alignItems: 'center' } }, h('b', '🧠 AI Agent'), status), h('div.aie-bar', bar),
      h('div.row.wrap', { style: { gap: '4px' } }, h('button.btn.small', { onclick: analyze }, '🔎 Analyze'), h('button.btn.small', { onclick: () => send('edit my video') }, '✨ Auto edit'),
        h('button.btn.small', { onclick: () => import('./agentStudio.js').then((m) => m.openFolderAutoEdit()) }, '📁 Folder'), h('button.btn.small', { onclick: () => import('./platforms.js').then((m) => m.openPlatforms()) }, '📱 Platforms'), pauseBtn, stopBtn, undoBtn)),
    chatEl, chips, h('div.row', { style: { gap: '4px' } }, input, micBtn, h('button.btn.ai', { onclick: () => send() }, 'Send')), mark,
    section('📋 Plan', planEl, { open: true }), section('📒 Recipes', rcEl), section('🔎 Media analysis', reportEl), section('💾 Checkpoints', cpEl), section('🕘 AI history', histEl), section('⚙ Agent settings', settingsEl));
  say('ai', 'Hi! I am the built-in editing agent. Ask me to edit (“edit my wedding video into a 60 s film”), or point at clips: “make the third clip warmer”, “remove the beach shot”, “cut from 0:10 to 0:15”, then “make it shorter”. Hold 🎙 (or F8) to talk. Press 🔎 Analyze to see what I know about your files.', null, false);
  renderPlan(); renderReport(); renderCps(); renderHistory(); renderRecipes();
  let lastPid = store.project.id;
  store.on('project', () => {
    if (store.project.id !== lastPid) { lastPid = store.project.id; st.plan = null; st.cp = null; undoBtn.disabled = true; renderPlan(); renderCps(); renderHistory(); }
    if (!st.busy) renderReport();
  });
  store.on('aiHistory', () => { if (!st.busy) renderHistory(); });
  document.addEventListener('fc:agent-ask', (e) => { send(e.detail); });
}
