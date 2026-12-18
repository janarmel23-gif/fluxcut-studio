// 🤖 AI Team (v2.6): auto-edit a whole folder the way a small editing team would, step by step, in plain sight.
// Five agents each own part of the job and use FluxCut's own tools, so every step is a real, undoable edit:
//   🎬 Director  reads the folder, picks the style, frame shape, length and title
//   ✂ Editor     builds the first cut, then pacing, cuts on the beat, punch-ins, speed ramps, transitions, motion
//   🎨 Colorist  colour-matches every shot, applies the style's grade (and Magic Enhance when asked)
//   🎵 Sound     music levels and fades, ducking under voices, sound design
//   📝 Titles    opening title, text polish, decorations, end card (and captions when asked)
// The Editor and the Colorist work at the same time, then Sound and Titles do (they need the final timing).
// The UI (ui/agentStudio.js) gives each agent a cursor that moves to what it works on; this file is the plan.
import { store } from '../core/store.js';
import { newProject, trackClips } from '../core/model.js';
import { mainTrack } from '../core/connect.js';
import { ED_STYLES, styleFromText, defaultSkills, mainClips, ALL_SKILLS } from './editorSkills.js';

export const AGENTS = {
  director: { name: 'Director', emoji: '🎬', color: '#8b7dff', role: 'Plans the edit' },
  editor: { name: 'Editor', emoji: '✂', color: '#2ee2d0', role: 'Cuts, pacing, transitions' },
  colorist: { name: 'Colorist', emoji: '🎨', color: '#ff3ea5', role: 'Colour and look' },
  sound: { name: 'Sound', emoji: '🎵', color: '#ffd400', role: 'Music and sound' },
  titles: { name: 'Titles', emoji: '📝', color: '#34d399', role: 'Titles and text' },
};
/** Which agent runs each AI Editor skill, in the order they work. */
export const AGENT_SKILLS = {
  editor: ['pace', 'beatCuts', 'punchIn', 'ramps', 'transitions', 'kenBurns', 'motion', 'introOutro'],
  colorist: ['autoColor', 'grade', 'extraFx'],
  sound: ['audioPolish', 'duck', 'sfx'],
  titles: ['intro', 'textPolish', 'decor', 'endCard', 'captions'],
};

const cap = (s) => s.replace(/\b\p{L}/gu, (m) => m.toUpperCase());
/** A title from a folder name: "2026_12_boracay-trip (final)" → "Boracay Trip". */
export function titleFromFolder(name) {
  const t = String(name || '').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[\[(].*?[\])]/g, ' ').replace(/[_\-.]+/g, ' ')
    .replace(/\b(19|20)\d{2}\b|\b\d{1,2}\b|\b(final|edit|export|raw|footage|videos?|clips?|media|files?|new folder|copy)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  return t ? cap(t.toLowerCase()) : '';
}

/**
 * Plan an edit from what is in the folder. assets: [{ kind, name, width, height, duration }].
 * Returns { style, aspect, dur, title, counts, music, why[] }. opts override style / aspect / dur ('auto' = decide).
 */
export function planFolder(assets, { folderName = '', style = 'auto', aspect = 'auto', dur = 'auto' } = {}) {
  const vids = assets.filter((a) => a.kind === 'video'), pics = assets.filter((a) => a.kind === 'image'), auds = assets.filter((a) => a.kind === 'audio');
  const music = auds.filter((a) => (a.duration || 0) >= 20).sort((a, b) => b.duration - a.duration)[0] || null;
  const visual = [...vids, ...pics], why = [];
  const vertical = visual.filter((a) => a.height > a.width).length, longTalk = vids.some((a) => (a.duration || 0) >= 60);
  let st = style !== 'auto' && ED_STYLES[style] ? style : null;
  if (!st) { st = styleFromText(String(folderName).toLowerCase().replace(/[_\-.]+/g, ' ')); if (st) why.push(`the folder name sounds like ${ED_STYLES[st].name.toLowerCase()}`); }
  if (!st && visual.length && pics.length / visual.length >= 0.7) { st = 'memories'; why.push('it is mostly photos'); }
  if (!st && visual.length && vertical / visual.length >= 0.6) { st = 'tiktok'; why.push('most shots are vertical'); }
  if (!st && longTalk) { st = 'vlog'; why.push('there is a long recording (someone talking?)'); }
  if (!st && music && vids.length >= 6) { st = 'music'; why.push('lots of short clips and a song'); }
  if (!st) { st = 'cinematic'; why.push('a calm, cinematic cut suits mixed footage'); }
  let asp = aspect !== 'auto' ? aspect : st === 'tiktok' || (visual.length && vertical / visual.length >= 0.6) ? '9:16' : '16:9';
  if (aspect === 'auto') why.push(asp === '9:16' ? 'vertical 9:16 for phones' : 'landscape 16:9');
  let d = dur !== 'auto' ? Number(dur) : null;
  if (!d) { const est = vids.reduce((s, a) => s + Math.min(a.duration || 0, 8), 0) + pics.length * 3; d = Math.round(Math.max(10, Math.min(st === 'tiktok' ? 45 : 90, music ? Math.min(est, music.duration) : est))); }
  const title = titleFromFolder(folderName) || ED_STYLES[st].name;
  return { style: st, aspect: asp, dur: d, title, music, counts: { videos: vids.length, photos: pics.length, music: music ? 1 : 0, audio: auds.length }, why };
}

/** The AI Editor skills each agent will run for this style (only what the style uses, plus the options). */
export function agentWork(styleKey, { captions = false } = {}) {
  const on = defaultSkills(styleKey); if (captions) on.add('captions'); on.add('autoColor');
  const out = {}; for (const [ag, list] of Object.entries(AGENT_SKILLS)) out[ag] = list.filter((id) => on.has(id));
  return out;
}

/**
 * Run the team. files: File[] from the folder. ui: { agent(key) → { do(label, fn, { target, why }), say(text) }, gate(), done(...) }.
 * Every edit is an ordinary undo step; `mark` (returned) is where the auto-edit started, for "Undo the whole edit".
 */
export async function runFolderEdit({ files, folderName = 'Folder', style = 'auto', aspect = 'auto', dur = 'auto', enhance = false, captions = false }, ui) {
  const Dir = ui.agent('director'), Ed = ui.agent('editor'), Col = ui.agent('colorist'), Snd = ui.agent('sound'), Tit = ui.agent('titles');
  const { importFiles } = await import('../ui/mediaBin.js');
  // the first cut rebuilds the timeline, so the team always works in its own project (unless this one is empty)
  const fresh = Object.keys(store.project.clips).length > 0 || Object.values(store.project.assets).some((a) => !a.internal);
  if (fresh) await Dir.do(`Opening a new project “${titleFromFolder(folderName) || folderName}”`, async () => { const { openImportedProject } = await import('../ui/projects.js'); await openImportedProject(newProject(titleFromFolder(folderName) || folderName)); }, { target: 'rail' });
  await Dir.do(`Importing ${files.length} file${files.length === 1 ? '' : 's'} from “${folderName}”`, () => importFiles(files), { target: 'media' });
  const assets = Object.values(store.project.assets).filter((a) => !a.internal);
  if (!assets.some((a) => a.kind === 'video' || a.kind === 'image')) throw new Error('The folder has no videos or photos the editor can open');
  const plan = planFolder(assets, { folderName, style, aspect, dur });
  const S = ED_STYLES[plan.style];
  Dir.say(`${plan.counts.videos} video${plan.counts.videos === 1 ? '' : 's'}, ${plan.counts.photos} photo${plan.counts.photos === 1 ? '' : 's'}${plan.music ? `, music “${plan.music.name}”` : ', no music'} → ${S.emoji} ${S.name}, ${plan.aspect}, about ${plan.dur} s. Why: ${plan.why.join('; ')}.`);
  await ui.gate();
  const mark = store.undoStack.length;
  const brain = await import('./editorBrain.js');
  const prompt = `${plan.aspect === '9:16' ? 'vertical' : plan.aspect === '1:1' ? 'square' : 'landscape'} ${plan.dur}s`;
  await Ed.do(`Building the first cut (${S.name})`, async () => { await brain.aiEdit({ styleKey: plan.style, prompt, words: [plan.title], skills: new Set() }); const n = mainClips(store.project).length; return `${n} shot${n === 1 ? '' : 's'} on the timeline`; }, { target: 'timelineSweep', why: S.desc });
  (await import('../ui/timeline.js')).zoomFit?.();
  const work = agentWork(plan.style, { captions });
  const skill = (agent, id) => agent.do(skillLabel(id), async () => { const notes = []; await brain.polish(plan.style, new Set([id]), { words: [plan.title], log: (m) => notes.push(m) }); return noteOf(notes); }, { target: TARGET[id] || 'timeline', why: whyOf(id) });
  // Editor ∥ Colorist, then Sound ∥ Titles (they need the final timing)
  const editorJob = (async () => { for (const id of work.editor) await skill(Ed, id); })();
  const coloristJob = (async () => {
    for (const id of work.colorist) await skill(Col, id);
    if (enhance) await Col.do('Magic Enhance on every shot', async () => { const ids = mainClips(store.project).filter((c) => c.type === 'video' || c.type === 'image').map((c) => c.id); const r = await (await import('./magicEnhance.js')).magicEnhanceAll(ids); return `${r.done} shot(s) enhanced`; }, { target: 'enhance' });
  })();
  await Promise.all([editorJob, coloristJob]);
  const soundJob = (async () => { for (const id of work.sound.filter((x) => x !== 'sfx')) await skill(Snd, id); })();
  const titleJob = (async () => { for (const id of work.titles) await skill(Tit, id); })();
  await Promise.all([soundJob, titleJob]);
  if (work.sound.includes('sfx')) await skill(Snd, 'sfx'); // last: whooshes and pops go on the final transitions and titles
  (await import('../ui/timeline.js')).zoomFit?.();
  const main = mainTrack(store.project), n = main ? trackClips(store.project, main.id).length : 0;
  Dir.say(`Done: ${n} shot${n === 1 ? '' : 's'}, ${S.name} style. Press Play to watch it, change anything you like, or undo the whole edit.`);
  return { plan, mark };
}

const LABELS = { pace: 'Pacing the shots', beatCuts: 'Cutting on the beat', punchIn: 'Punch-ins on jump cuts', ramps: 'Speed ramps', transitions: 'Transitions on scene changes', kenBurns: 'Ken Burns on photos', motion: 'Camera motion', introOutro: 'Fade in and out',
  autoColor: 'Matching the colour of every shot', grade: 'Applying the look', extraFx: 'Finishing effects', audioPolish: 'Music levels and fades', duck: 'Ducking music under voices', sfx: 'Sound design',
  intro: 'Opening title', textPolish: 'Polishing the text', decor: 'Decorations', endCard: 'End card', captions: 'Captions' };
const skillLabel = (id) => LABELS[id] || id;
/** The result line of a skill from the AI Editor's log ("🌈 Name: result\n ↳ why"), not its progress lines. */
export function noteOf(lines) { const r = lines.find((m) => m.includes('↳ why')) || ''; const first = r.split('\n')[0]; return first ? first.replace(/^\S+\s+[^:]+:\s*/, '') : null; }
// where each agent's cursor goes for a skill (ui/agentStudio.js knows how to find these on screen)
export const TARGET = { pace: 'timelineSweep', beatCuts: 'timelineSweep', punchIn: 'timelineClips', ramps: 'timelineClips', transitions: 'timelineCuts', kenBurns: 'timelineClips', motion: 'viewer', introOutro: 'timelineEnds',
  autoColor: 'viewer', grade: 'inspector', extraFx: 'viewer', audioPolish: 'audioTrack', duck: 'audioTrack', sfx: 'audioTrack', intro: 'addText', textPolish: 'viewer', decor: 'viewer', endCard: 'timelineEnd', captions: 'viewer' };
const whyOf = (id) => ALL_SKILLS.find((s) => s.id === id)?.why || '';
