// AI Editor › brain. A built-in editor you talk to: it builds a full edit in a style (cutting, motion,
// transitions, grade, titles, end card, decorations, sound), polishes an edit you already made, changes it
// on request ("faster", "more effects", "add a Christmas theme", "make it cinematic") and learns your style.
// It runs on this device. Requests it doesn't recognise go to the command engine (which can use the optional
// Claude / on-device agent if you switched one on).
import { store } from '../core/store.js';
import { clipHasAudio } from '../core/model.js';
import { ED_STYLES, SKILLS, TOOL_SKILLS, ALL_SKILLS, defaultSkills, styleFromText, mainClips } from './editorSkills.js';
import * as L from './editorLearn.js';

export const state = { style: null, last: null };
const S = () => store.project;
const visuals = () => Object.values(S().assets).filter((a) => !a.internal && (a.kind === 'video' || a.kind === 'image'));

/** A good starting style for what's imported (and the time of year). */
export function suggestStyle(now = new Date()) {
  const m = now.getMonth(), d = now.getDate();
  if (m === 11 && d <= 27) return 'christmas';
  if ((m === 11 && d > 27) || (m === 0 && d <= 3)) return 'newyear';
  const v = visuals(), photos = v.filter((a) => a.kind === 'image').length, music = Object.values(S().assets).some((a) => a.kind === 'audio' && !a.internal);
  const speech = v.some((a) => a.audioAnalysis?.hasSpeechLike);
  const fav = Object.entries(L.profile().styles).filter(([k, s]) => s > 1 && ED_STYLES[k]).sort((a, b) => b[1] - a[1])[0];
  if (fav) return fav[0];
  if (photos && photos >= v.length * 0.6) return 'memories';
  if (speech) return 'vlog';
  if (music && v.length >= 6) return 'music';
  return 'cinematic';
}

function overridesFrom(prompt) {
  const t = (prompt || '').toLowerCase(), o = {};
  const ds = t.match(/(\d+(?:\.\d+)?)\s*(s|sec|secs|seconds|segundo)\b/), dm = t.match(/(\d+(?:\.\d+)?)\s*(m|min|mins|minutes|minuto)\b/);
  if (ds) o.dur = +ds[1]; else if (dm) o.dur = +dm[1] * 60;
  if (/9:16|vertical|portrait|tik ?tok|reels?|shorts/.test(t)) o.aspect = '9:16'; else if (/1:1|square/.test(t)) o.aspect = '1:1'; else if (/4:5/.test(t)) o.aspect = '4:5'; else if (/16:9|landscape|widescreen|youtube/.test(t)) o.aspect = '16:9';
  if (/fast|energetic|hype|quick|punchy/.test(t)) o.energy = 1.3; if (/slow|calm|chill|relax|gentle|emotional/.test(t)) o.energy = 0.7;
  if (/no music/.test(t)) o.noMusic = true;
  return o;
}
const quotes = (t) => [...String(t || '').matchAll(/["“]([^"”]+)["”]/g)].map((m) => m[1]);

/** Run the editing skills on the current timeline. opts: { pace, rate, words, only:[ids] } */
export async function polish(styleKey, skills = defaultSkills(styleKey), { words = [], pace, rate, motionRate, log = () => {}, progress = () => {} } = {}) {
  const base = ED_STYLES[styleKey] || ED_STYLES.cinematic, st = { ...L.tune(base), ...(motionRate != null ? { motionRate } : {}) };
  const ctx = { st, likes: L.likes(), words, seed: Math.floor(Date.now() / 1000) % 10000, pace: pace ?? 1, rate };
  const on = (id) => skills.has(id), notes = [];
  if (!mainClips(S()).length && !skills.has('intro')) throw new Error('Put some clips on the timeline first (or ask me to “edit my video”)');
  const beats = S().markers.some((m) => m.type === 'beat');
  const runSync = (ids, label) => {
    const list = SKILLS.filter((s) => ids.includes(s.id) && on(s.id)); if (!list.length) return;
    store.commit(label, (p) => { for (const s of list) { try { const r = s.run(p, ctx); if (r) notes.push([s, r]); } catch (e) { console.error(e); notes.push([s, `skipped (${e.message})`]); } } });
  };
  if (!(beats && on('beatCuts')) || pace != null) runSync(['pace'], `AI Editor: pacing (${base.name})`);
  if (on('beatCuts') && beats) { try { (await import('./ai.js')).snapCutsToBeats(); notes.push([TOOL_SKILLS[0], 'Cuts snapped to the beat']); } catch (e) { log('Beat cuts skipped: ' + e.message); } }
  progress(0.4);
  runSync(['punchIn', 'kenBurns', 'motion', 'ramps', 'transitions', 'introOutro', 'audioPolish', 'textPolish', 'grade', 'decor', 'extraFx', 'intro', 'endCard'], `AI Editor: ${base.name} polish`);
  progress(0.6);
  const vis = mainClips(S()).filter((c) => c.type === 'video' || c.type === 'image').map((c) => c.id);
  const tools = [
    ['autoColor', async () => vis.length && `${await (await import('./vision.js')).autoColor(vis, { log })} shot(s) colour-matched`],
    ['duck', async () => { const hasMusic = Object.values(S().clips).some((c) => c.type === 'audio'), hasVoice = Object.values(S().clips).some((c) => c.type === 'video' && clipHasAudio(S(), c) && S().assets[c.assetId]?.audioAnalysis?.hasSpeechLike); if (!hasMusic || !hasVoice) return null; (await import('./ai.js')).autoDuck({ amount: -15, log }); return 'Music ducked under voices'; }],
    ['sfx', async () => `${await (await import('./audiotools.js')).autoSoundDesign({ log })} sound effect(s)`],
    ['captions', async () => { const ids = Object.values(S().clips).filter((c) => c.type === 'video' && clipHasAudio(S(), c) && S().assets[c.assetId]?.audioAnalysis?.hasSpeechLike).map((c) => c.id); if (!ids.length) return null; return `${await (await import('./ai.js')).autoCaptions(ids, { style: styleKey === 'tiktok' ? 'pop' : 'highlight', log })} caption words`; }],
  ];
  let i = 0;
  for (const [id, fn] of tools) { i++; if (!on(id)) continue; try { const r = await fn(); if (r) notes.push([ALL_SKILLS.find((s) => s.id === id), r]); } catch (e) { log(`${id} skipped: ${e.message}`); } progress(0.6 + (0.4 * i) / tools.length); }
  for (const [s, r] of notes) log(`${s.icon} ${s.name}: ${r}\n   ↳ why: ${s.why}`);
  state.style = styleKey; state.last = { style: styleKey, skills: [...skills], at: Date.now() };
  return notes.length;
}

/** Build a complete edit from the imported media in a style, then polish it like a pro. */
export async function aiEdit({ styleKey, prompt = '', words, skills, assetIds = null, log = () => {}, progress = () => {} } = {}) {
  if (!visuals().length) throw new Error('Import some videos or photos first (Media tab), then ask me again');
  styleKey = styleKey || styleFromText((prompt || '').toLowerCase()) || state.style || suggestStyle();
  const base = ED_STYLES[styleKey], st = L.tune(base); words = words || quotes(prompt);
  log(`🎬 Editing in the ${base.emoji} ${base.name} style${L.confidence() ? ` — tuned to your learned style (${L.level()})` : ''}`);
  log(`Plan: ${base.desc}. Shots ${st.shot[0].toFixed(1)}–${st.shot[1].toFixed(1)}s.`);
  const AI = await import('./ai.js');
  await AI.autoEdit({ presetKey: base.base, prompt: '', log: (m) => { if (!/^Style: /.test(m)) log(m); }, progress: (f) => progress(f * 0.6), options: { ...(base.opts || {}), ...overridesFrom(prompt), ...(assetIds ? { assetIds } : {}), cut: st.shot, trans: [], transP: 0, look: null, grain: false, letterbox: false, punch: false, ramps: false, kenBurns: false, title: null, cta: null, captions: false } });
  await polish(styleKey, skills || defaultSkills(styleKey), { words, log, progress: (f) => progress(0.6 + f * 0.4) });
  progress(1);
  return styleKey;
}

/** Put words on the opening title: on the AI title card if there is one, else as a new animated title. */
export async function setTitle(words, styleKey = state.style || suggestStyle(), { log = () => {}, progress = () => {} } = {}) {
  const p = S(), card = Object.values(p.clips).filter((c) => c.ai && c.type === 'text' && c.start < 1).sort((a, b) => a.start - b.start || (b.text.size || 0) - (a.text.size || 0));
  if (card.length) {
    store.commit('AI Editor: title words', (pp) => { card.forEach((c, i) => { if (words[i] != null) pp.clips[c.id].text.content = words[i]; }); });
    return `Changed the title to “${words.join(' / ')}”.`;
  }
  const st = ED_STYLES[styleKey], prev = st.intro; st.intro = 'overlay';
  try { await polish(styleKey, new Set(['intro']), { words, log, progress }); } finally { st.intro = prev; }
  return `Added the title “${words[0]}”.`;
}

/** Remove what the AI Editor added: 'effects' | 'transitions' | 'titles' | 'all'. */
export function removeAI(kind = 'all') {
  let n = 0;
  store.commit(`AI Editor: remove ${kind === 'all' ? 'AI additions' : 'AI ' + kind}`, (p) => {
    for (const c of Object.values(p.clips)) {
      if ((kind === 'all' || kind === 'effects') && c.ai && c.type === 'adjustment') { delete p.clips[c.id]; n++; continue; }
      if ((kind === 'all' || kind === 'titles') && c.ai && c.type !== 'adjustment') { delete p.clips[c.id]; n++; continue; }
      if (kind === 'all' || kind === 'effects') { const b = c.effects.length; c.effects = c.effects.filter((f) => !f.data?.ai); n += b - c.effects.length; if (c.ai_punch) { c.props.scaleX.v = 100; delete c.ai_punch; } }
      if ((kind === 'all' || kind === 'transitions') && c.transitionIn?.ai) { c.transitionIn = null; n++; }
    }
  });
  return n;
}

const HELP = `I'm your built-in AI editor — I run on this device. Try:
• edit my video (or: make a christmas video "Merry Christmas" "From the Santos family")
• make it cinematic / make it a tiktok / wedding style
• polish my edit like a pro
• faster · slower · more transitions · fewer transitions · more effects · less effects
• add a christmas theme · add title "Our Trip"
• learn my style · learn from this reference video · what have you learned?
• I like it 👍 / I don't like it 👎 · undo
Anything else (remove silences, add captions, make music…) goes to the command engine.`;

/** Understand one chat message and act on it. Returns the reply text. */
export async function chat(text, { log = () => {}, progress = () => {}, confirm = async () => true } = {}) {
  const raw = String(text || '').trim(), t = raw.toLowerCase(); if (!t) return HELP;
  const words = quotes(raw), sk = styleFromText(t), cur = state.style || suggestStyle(), has = mainClips(S()).length > 0;
  if (/^(help|\?|what can you do|commands|tulong)\b/.test(t)) return HELP;
  if (/^(hi|hello|hey|kumusta|yo|good (morning|evening|afternoon))\b/.test(t)) return `Hi! ${visuals().length ? `I see ${visuals().length} video/photo file(s). Say “edit my video” and I'll make a ${ED_STYLES[suggestStyle()].name} edit, or pick a style below.` : 'Import some videos or photos, then say “edit my video”.'}`;
  if (/^undo\b|^ibalik/.test(t)) { store.undo(); return 'Undone.'; }
  if (/^redo\b/.test(t)) { store.redo(); return 'Redone.'; }
  if (/learn|study|aral/.test(t) && /reference|this video|pro (video|edit)|that video|youtube|example/.test(t)) {
    const c = store.selectedClips.find((x) => x.type === 'video'); const a = c ? S().assets[c.assetId] : Object.values(S().assets).filter((x) => x.kind === 'video' && !x.internal).sort((x, y) => (y.duration || 0) - (x.duration || 0))[0];
    return await L.learnFromReference(a, { log, onProgress: progress });
  }
  if (/\b(learn|remember|study|save)\b.*\b(my|this|style|edit)\b|\blearn\b$/.test(t)) return L.learnFromProject(S());
  if (/what.*(learn|know|remember)|my style|show (my )?(profile|style)|skill level/.test(t)) return L.describe();
  if (/(don'?t|do not) like|\bbad\b|\bugly\b|\bhate\b|👎|not (good|nice)|ayoko|pangit/.test(t)) { if (state.last) L.feedback(state.last.style, false, state.last.skills); return 'Got it — I’ll steer away from that. Say “undo” to go back, or try another style.'; }
  if (/\b(i like|love it|like it|good job|great|perfect|nice|awesome|ganda)\b|👍|❤️/.test(t)) { if (state.last) L.feedback(state.last.style, true, state.last.skills); return `Thanks! I learned from this edit. ${L.describe()}`; }
  if (/\b(remove|delete|clear|no|without|less|fewer|tanggal)\b.*\b(ai )?(effects?|fx|decorations?|animations?)\b|too much/.test(t)) return `Removed ${removeAI('effects')} AI effect(s).`;
  if (/\b(remove|delete|no|without|tanggal)\b.*\btransitions?\b/.test(t)) return `Removed ${removeAI('transitions')} AI transition(s).`;
  if (/\b(remove|delete|no|without)\b.*\b(titles?|cards?|intro|end card)\b/.test(t)) return `Removed ${removeAI('titles')} AI title clip(s).`;
  if (/\b(remove|undo|delete|reset)\b.*\b(everything|all) (you|ai)\b|\bstart over\b/.test(t)) return `Removed ${removeAI('all')} AI addition(s).`;
  if (has && /\b(faster|quicker|more energ|speed up the (pace|edit|cuts)|shorter (shots|clips)|bilisan)\b/.test(t)) { await polish(cur, new Set(['pace']), { pace: 0.7, log, progress }); return 'Faster pacing: every shot is now about 30% shorter.'; }
  if (has && /\b(slower|calmer|more relaxed|longer (shots|clips)|slow (it )?down|bagalan)\b/.test(t)) { await polish(cur, new Set(['pace']), { pace: 1.4, log, progress }); return 'Slower pacing: shots are longer where the footage allows it.'; }
  if (has && /\bmore transitions?\b/.test(t)) { await polish(cur, new Set(['transitions']), { rate: Math.min(1, (ED_STYLES[cur].rate || 0.4) + 0.35), log, progress }); return 'Added more transitions (still mostly on scene changes).'; }
  if (has && /\b(fewer|less) transitions?\b/.test(t)) { removeAI('transitions'); await polish(cur, new Set(['transitions']), { rate: Math.max(0.1, (ED_STYLES[cur].rate || 0.4) * 0.4), log, progress }); return 'Fewer transitions — straight cuts inside scenes.'; }
  if (has && /\b(more|add|extra)\b.*\b(effects?|animations?|motion|movement)\b|\bfancier\b|\bmore (life|energy)\b/.test(t)) { const n = await polish(sk || cur, new Set(['motion', 'kenBurns', 'decor', 'extraFx', 'textPolish']), { motionRate: 1, log, progress }); return n > 1 ? 'More life: loop motion on the shots that had none, light leaks, sparkle and decorations (see the notes).' : 'Added a light leak layer — every shot already has motion. Try another style (“make it hype”) for a stronger look.'; }
  if (/\b(theme|title card|intro card|background)\b/.test(t) && (sk || /theme/.test(t))) { const k = sk || cur; await polish(k, new Set(['intro', 'decor', 'endCard']), { words, log, progress }); return `Added a ${ED_STYLES[k].emoji} ${ED_STYLES[k].name} title card, decorations and end card. Change the words by clicking the title on the timeline.`; }
  if (/\b(title|heading)\b/.test(t) && words.length) return setTitle(words, cur, { log, progress });
  if (has && sk && /\b(make it|turn it|change|style|look|restyle|like a|into|gawing)\b/.test(t) && !/\b(new|from scratch|again|re-?edit)\b/.test(t)) { await polish(sk, new Set(['transitions', 'motion', 'kenBurns', 'grade', 'decor', 'textPolish', 'introOutro']), { words, log, progress }); return `Restyled your edit as ${ED_STYLES[sk].emoji} ${ED_STYLES[sk].name}: ${ED_STYLES[sk].desc}.`; }
  if (/polish|professional|\bpro\b|improve|better|enhance|fix (my|the) edit|finish|ayusin|gandahan/.test(t) && has) { const n = await polish(sk || cur, defaultSkills(sk || cur), { words, log, progress }); return `Polished with ${n} professional technique(s). The reasons are in the notes above — say “undo” if you don't like it.`; }
  if (/\b(edit|make|create|build|auto ?edit|gawa|gumawa|produce)\b/.test(t) || (sk && !has)) {
    if (has && !(await confirm('Replace the timeline with a new AI edit? You can undo it with Ctrl+Z.'))) return 'OK, I left your timeline alone. Say “polish my edit” to improve it instead.';
    const k = await aiEdit({ styleKey: sk || undefined, prompt: raw, words, log, progress });
    return `Done — a ${ED_STYLES[k].emoji} ${ED_STYLES[k].name} edit. Watch it, then tell me what to change (“faster”, “more effects”, “fewer transitions”…) or say 👍 so I learn what you like.`;
  }
  // everything else → the command engine (silences, captions, music, colour, export…)
  const { runCommand } = await import('./command.js');
  const res = await runCommand(raw, { log, progress, confirm });
  return res.map((r) => (r.ok ? `✓ ${typeof r.result === 'string' ? r.result : r.clause}` : `✗ ${r.clause}: ${r.error}`)).join('\n') || 'Done.';
}

// learn automatically from every finished (exported) video
document.addEventListener('fc:exported', () => { if (L.autoLearn()) try { L.learnFromProject(S(), { weight: 0.8, why: 'a video you exported' }); } catch {} });
