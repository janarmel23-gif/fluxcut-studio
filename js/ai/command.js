// AI command bar — an offline natural-language command engine. It understands plain English (and some
// Tagalog/Taglish) and runs the built-in AI tools in order. No cloud model, no account, no subscription.
//   e.g.  remove silences, add captions then translate them to tagalog
//         make chill music 60s; add sound effects; export
import { store } from '../core/store.js';
import { clipHasAudio, trackClips } from '../core/model.js';
import { LUT_PRESETS, TRANSITIONS, EFFECT_DEFS } from '../core/defs.js';
import * as ops from '../core/ops.js';
import { LANGS, whisperLang } from './translate.js';
import { copilotParse } from './copilot.js';

const S = () => store.project;
const pick = (pred) => { const s = store.selectedClips.filter(pred); return (s.length ? s : Object.values(S().clips).filter(pred)).map((c) => c.id); };
const speechy = (c) => clipHasAudio(S(), c) && !S().assets[c.assetId]?.sfx && !S().assets[c.assetId]?.music && c.audio.stem !== 'music';
const isVideo = (c) => c.type === 'video';
const visual = (c) => c.type === 'video' || c.type === 'image';
const sel = () => store.selectedClips.map((c) => c.id);
const mainVideoTrack = () => S().tracks.filter((t) => t.kind === 'video').slice(-1)[0];
const ev = (name, detail) => document.dispatchEvent(new CustomEvent(name, { detail }));

// ── argument helpers ─────────────────────────────────────────────────
export function secondsIn(t) { const s = t.match(/(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?|segundo)\b/), m = t.match(/(\d+(?:\.\d+)?)\s*(?:m|min|mins|minutes?|minuto)\b/); return s ? +s[1] : m ? +m[1] * 60 : null; }
const timecode = (t) => { const m = t.match(/\b(?:(\d+):)?(\d{1,2}):(\d{2})(?:\.(\d+))?\b/); if (m) return +(m[1] || 0) * 3600 + +m[2] * 60 + +m[3] + (m[4] ? +('0.' + m[4]) : 0); return secondsIn(t); };
const dbIn = (t) => { const m = t.match(/(-?\d+(?:\.\d+)?)\s*db\b/); return m ? +m[1] : null; };
const xIn = (t) => { const m = t.match(/(\d+(?:\.\d+)?)\s*(?:x|×)\b/) || t.match(/\b(?:x|×)\s*(\d+(?:\.\d+)?)\b/); return m ? +m[1] : null; };
const pctIn = (t) => { const m = t.match(/(\d+(?:\.\d+)?)\s*%/); return m ? +m[1] : null; };
const LANG_ALIASES = { tagalog: 'tl', filipino: 'tl', pilipino: 'tl', pinoy: 'tl', taglish: 'tl', bisaya: 'ceb', cebuano: 'ceb', ilocano: 'ilo', ilokano: 'ilo', espanol: 'es', español: 'es', spanish: 'es', nihongo: 'ja', japanese: 'ja', korean: 'ko', hangul: 'ko', chinese: 'zh', mandarin: 'zh', bahasa: 'id', indonesian: 'id', malay: 'ms', english: 'en', ingles: 'en', arabic: 'ar', hindi: 'hi', french: 'fr', german: 'de', italian: 'it', portuguese: 'pt', brazilian: 'pt', russian: 'ru', vietnamese: 'vi', thai: 'th', turkish: 'tr' };
export function langIn(t) {
  for (const [k, v] of Object.entries(LANG_ALIASES)) if (new RegExp(`\\b${k}\\b`).test(t)) return v;
  for (const [code, name] of Object.entries(LANGS)) { const n = name.toLowerCase().replace(/\s*\(.*\)/, ''); if (new RegExp(`\\b${n}\\b`).test(t)) return code; }
  return null;
}
const LANG_WORDS = [...Object.keys(LANG_ALIASES), ...Object.values(LANGS).map((n) => n.toLowerCase().replace(/\s*\(.*\)/, ''))].join('|');
const aspectIn = (t) => (/9\s*:\s*16|vertical|portrait|tik ?tok|\breels?\b|\bshorts?\b|\bstory\b/.test(t) ? '9:16' : /1\s*:\s*1|square/.test(t) ? '1:1' : /4\s*:\s*5/.test(t) ? '4:5' : /16\s*:\s*9|landscape|horizontal|widescreen|youtube/.test(t) ? '16:9' : null);
const moodIn = (t) => (/chill|lo-?fi|relax|study|calm/.test(t) ? 'chill' : /epic|cinematic|trailer|dramatic|orchestra/.test(t) ? 'epic' : /gaming|edm|hype|energetic|electronic|dubstep|intense/.test(t) ? 'gaming' : /corporate|tutorial|business|presentation|explainer|background/.test(t) ? 'corporate' : /suspense|mystery|horror|dark|tense|scary|sad/.test(t) ? 'suspense' : /happy|acoustic|cheerful|fun|cute|kids/.test(t) ? 'happy' : /upbeat|pop|vlog/.test(t) ? 'upbeat' : null);
const LOOKS = [[/teal|orange|cinematic|hollywood|movie/, 'tealOrange'], [/black (and|&) white|b ?& ?w|mono(chrome)?|gr[ae]yscale|noir/, 'mono'], [/vintage|retro|old film|80s|90s/, 'vintage'], [/warm|film look|kodak/, 'filmWarm'], [/cool|night|cold|blue/, 'coolNight'], [/golden|sunset|summer/, 'golden'], [/cyber|neon|synthwave/, 'cyber'], [/moody|green/, 'moody'], [/bleach/, 'bleach'], [/cross ?process/, 'crossProcess']];

// ── the command table (order matters: specific → general) ────────────
const COMMANDS = [];
const def = (id, title, example, re, run, opt = {}) => COMMANDS.push({ id, title, example, re, run, ...opt });
const AI = () => import('./ai.js'), TR = () => import('./translate.js'), VO = () => import('./voice.js'), AU = () => import('./audiotools.js'), VI = () => import('./vision.js'), CR = () => import('./creator.js'), TU = () => import('./tutorial.js'), HL = () => import('./highlights.js');

def('help', 'Show what I can do', 'help', /^(help|\?|commands|what can you do|tulong)\b/, async () => helpText());
def('undo', 'Undo', 'undo', /^(undo|ibalik)\b/, async () => { store.undo(); return 'Undone'; });
def('redo', 'Redo', 'redo', /^redo\b/, async () => { store.redo(); return 'Redone'; });
def('goto', 'Jump to a time', 'go to 1:30', /\b(go|jump|seek|skip|punta)\b.*\b(\d+:\d{2}|\d+\s*(s|sec|seconds?|m|min))\b/, async (x) => { const { transport } = await import('../engine/playback.js'); const t = timecode(x.t); transport.seek(t); return `At ${t.toFixed(1)} s`; });
def('play', 'Play / pause', 'play', /^(play|pause|stop|resume)\b(?!.*\b(music|sound|song)\b)/, async () => { const { transport } = await import('../engine/playback.js'); transport.toggle(); return 'OK'; });
def('split', 'Split at the playhead', 'split here', /^(split|cut|hatiin)\b.*\b(here|playhead|now|dito)\b|^(split|hatiin)$/, async () => { ops.splitAt(); return 'Split'; });
def('delete', 'Delete selected clips', 'delete selected', /^(delete|remove|tanggalin|alisin)\b.*\b(selected|selection|this clip|these clips)\b/, async () => { ops.deleteSelected(); return 'Deleted'; });
def('killmark', 'Mark a kill at the playhead', '+1 kill', /^\+\s*1\b|\b(plus one|add|mark)\b.*\bkill\b(?!.*counter)/, async () => { (await CR()).addKillMarker(); return 'Kill marked — say "kill counter" when done'; });
def('killcounter', 'Kill counter overlay', 'add a kill counter', /\bkill\s*(counter|count|tracker|feed counter)\b|\bcount\b.*\bkills\b/, async (x) => `${await (await CR()).killCounter(pick(isVideo), { log: x.log })} kills counted`);
def('marker', 'Add a marker', 'add marker', /\b(add|put|drop|place|lagyan)\b.*\bmarker\b|^markers?$/, async () => { ops.addMarker(); return 'Marker added'; });
def('silence', 'Remove silences / dead air', 'remove silences', /silen|dead ?air|\bpauses\b|tahimik|walang (sound|tunog|salita)/, async (x) => `${(+(await (await AI()).removeSilences(pick(speechy), { log: x.log })) || 0).toFixed(1)}s of silence removed`);
def('fillers', 'Remove filler words (um, uh)', 'remove filler words', /filler|\bums?\b|\buhs?\b|\bahh?s?\b|\berm\b/, async (x) => `${await (await AI()).removeFillers(pick(speechy), { log: x.log })} filler word(s) removed`);
def('deadtime', 'Speed up boring parts', 'speed up dead time 6x', /dead ?time|boring (parts?|bits)|speed up (the )?(boring|slow|waiting|loading|install|typing)|bilisan ang (boring|mabagal)/, async (x) => `Saved ${(await (await TU()).speedUpDeadTime(pick(isVideo), { speed: xIn(x.t) || 6, log: x.log, onProgress: x.progress })).toFixed(1)} s`);
def('srt', 'Export subtitles (.srt / .vtt)', 'export srt', /\b(export|save|download|i-export)\b.*\b(srt|vtt|subtitles?|captions?)\b|^(srt|vtt)$/, async (x) => `${(await TR()).exportSubtitles({ format: /vtt/.test(x.t) ? 'vtt' : 'srt' })} subtitle lines exported`);
def('speech2en', 'Speech in any language → English subtitles', 'translate the speech to english', /\b(speech|audio|voice|dialogue|what (they|he|she|i) (say|said))\b.*\b(to|in|into)\s+english\b|\btranslate\b.*\b(speech|audio|voice|dialogue)\b.*\benglish\b/, async (x) => `${await (await TR()).speechToEnglish(sel(), { log: x.log, onProgress: x.progress })} English subtitle lines`);
def('translatedesign', 'Translate the whole design', 'translate the design to spanish', /translate (the |this |my )?(whole |entire |full )?(design|video|project|everything|all (the )?(text|titles))/, async () => { (await import('../ui/canvaTools.js')).openTranslateDesign(); return 'Translate the design: pick the language'; });
def('translate', 'Translate captions', 'translate captions to tagalog', new RegExp(`translat|isalin|\\b(subtitles?|captions?|cc)\\b.*\\b(in|to|into|sa)\\s+(${LANG_WORDS})\\b`), async (x) => {
  const to = langIn(x.t.replace(/\bfrom\s+\w+/, '')); if (!to) throw new Error('Which language? e.g. "translate captions to Spanish"');
  const from = (x.t.match(/\bfrom\s+(\w+)/) && langIn(x.t.match(/\bfrom\s+(\w+)/)[1])) || 'en'; const T = await TR();
  if (to === 'en' && from === 'en') return `${await T.speechToEnglish(sel(), { log: x.log, onProgress: x.progress })} English subtitle lines`;
  if (!T.timelineCues().length) { x.log('No captions yet — transcribing first…'); await (await AI()).autoCaptions(pick(speechy), { log: x.log, model: from === 'en' ? undefined : 'Xenova/whisper-tiny', language: whisperLang(from) }); }
  return `${await T.translateCaptions({ to, from, log: x.log, onProgress: x.progress })} lines translated to ${LANGS[to]}`;
});
def('captions', 'Auto captions', 'add captions', /caption|subtitle|transcri|\bcc\b|lagyan ng (caption|subtitle)/, async (x) => {
  const style = /keyword|important word/.test(x.t) ? 'keywords' : /karaoke/.test(x.t) ? 'karaoke' : /\bpop\b/.test(x.t) ? 'pop' : /box/.test(x.t) ? 'boxed' : /plain|simple/.test(x.t) ? 'plain' : 'highlight';
  const lang = langIn(x.t); return `${await (await AI()).autoCaptions(pick(speechy), { style, model: lang && lang !== 'en' ? 'Xenova/whisper-tiny' : undefined, language: whisperLang(lang), log: x.log })} caption words`;
});
def('voicepreset', 'Voice polish preset (EQ + compressor)', 'make my voice sound like a podcast', /\b(podcast|broadcast|radio|gaming mic|tutorial) (voice|sound|audio)\b|\bvoice preset\b|\bmake (my|the) voice (sound )?(like|better|pro)/, async (x) => { const { applyVoicePreset } = await import('../engine/loudness.js'); const k = /podcast|broadcast|radio/.test(x.t) ? 'podcast' : /gaming/.test(x.t) ? 'gaming' : /tutorial/.test(x.t) ? 'tutorial' : 'natural'; return `${applyVoicePreset(k, sel())} clip(s) polished`; });
def('denoise', 'AI noise removal', 'clean the voice', /noise|denois|hiss|\bhum\b|background (sound|hum)|clean (up )?(the |my )?(audio|voice|sound|dialogue|mic)|ingay|linisin/, async (x) => {
  const V = await VO(); const strength = /strong|heavy|max|lots/.test(x.t) ? 85 : /light|gentle|subtle|little/.test(x.t) ? 35 : 60; const ids = pick(speechy); if (!ids.length) throw new Error('No clips with voice');
  for (let i = 0; i < ids.length; i++) await V.denoiseClip(ids[i], { strength, log: x.log, onProgress: (f) => x.progress((i + f) / ids.length) });
  return `${ids.length} clip(s) cleaned`;
});
def('screenrec', 'Record screen (+ mic / webcam)', 'record my screen with webcam', /\brecord\b.*\b(screen|desktop|monitor|webcam|camera|facecam)\b/, async (x) => { ev('fc:record', { kind: 'screen', cam: /webcam|camera|face/.test(x.t) }); return 'Recorder opened'; });
def('say', 'AI voiceover from a script', 'say "Welcome back to the channel!"', /\b(say|read|narrate|speak|voice ?over|text to speech|tts|basahin)\b/, async (x) => {
  if (!x.q) { if (/record|mic|my voice/.test(x.t)) { ev('fc:record', { kind: 'voice' }); return 'Recorder opened'; } throw new Error('Put the script in quotes, e.g. say "Welcome to my channel"'); }
  const voice = /british|uk\b/.test(x.t) ? (/male|man|guy/.test(x.t) && !/female/.test(x.t) ? 'bm_george' : 'bf_emma') : /deep/.test(x.t) ? 'am_fenrir' : /energetic|hype/.test(x.t) ? 'am_puck' : /\b(male|man|guy|boy)\b/.test(x.t) ? 'am_michael' : /soft|calm/.test(x.t) ? 'af_nicole' : 'af_heart';
  await (await VO()).speak(x.q, { voice, speed: /fast/.test(x.t) ? 1.15 : /slow/.test(x.t) ? 0.88 : 1, onStatus: x.log }); return 'Voiceover added on the VO track';
});
def('record', 'Record a voiceover', 'record voiceover', /\brecord\b|\bmic\b.*\brecord/, async () => { ev('fc:record', { kind: 'voice' }); return 'Recorder opened'; });
def('snapbeats', 'Snap cuts to the beat', 'snap cuts to beats', /\b(snap|sync|align|cut)\b.*\b(to|on|with) (the )?beats?\b/, async () => { (await AI()).snapCutsToBeats(); return 'Cuts snapped to beats'; });
def('sfx', 'Auto sound design (whooshes, pops)', 'add sound effects', /sound design|sound effects?|\bsfx\b|whoosh/, async (x) => `${await (await AU()).autoSoundDesign({ log: x.log })} sound effect(s) added`);
def('sync', 'Auto-sync separate audio to camera', 'sync the mic audio', /\b(sync|synch|align|i-sync)\b.*\b(audio|mic|sound|clips?|camera|recording)\b/, async (x) => { const r = await (await AU()).syncAudio(sel(), { log: x.log, muteReference: /mute/.test(x.t) }); return r.map((q) => `${q.name} ${q.offset >= 0 ? '+' : ''}${q.offset.toFixed(2)} s`).join(', '); });
def('duck', 'Auto-duck music under voice', 'duck the music', /\bduck|lower the music (under|when|during|while)|music (lower|quieter|softer) (under|when|during|while)/, async (x) => { (await AI()).autoDuck({ amount: dbIn(x.t) ?? -15, log: x.log }); return 'Music ducked under dialogue'; });
def('loudness', 'Normalize loudness', 'normalize loudness for youtube', /normali[sz]|loudness|\blufs\b|even out (the )?volume|volume level/, async (x) => { const { normalizeLoudness } = await import('../engine/loudness.js'); const m = x.t.match(/(-\d+(?:\.\d+)?)\s*lufs/); const tgt = m ? +m[1] : /podcast|twitch/.test(x.t) ? -16 : /broadcast|tv/.test(x.t) ? -23 : -14; const r = await normalizeLoudness(tgt, { onProgress: x.progress }); return `Mix at ${r.measured.integrated.toFixed(1)} LUFS (target ${tgt})`; });
def('volume', 'Change volume', 'make the music quieter by 6 db', /volume|louder|quieter|softer|lakasan|hinaan/, async (x) => { const d = dbIn(x.t) != null ? Math.abs(dbIn(x.t)) : 3; const dir = /quiet|soft|lower|down|hinaan|reduce/.test(x.t) ? -1 : 1; const ids = sel().length ? sel() : /music/.test(x.t) ? Object.values(S().clips).filter((c) => S().assets[c.assetId]?.music || c.audio.stem === 'music').map((c) => c.id) : []; if (!ids.length) throw new Error('Select the clips first'); store.commit('Volume', (p) => { for (const id of ids) { const v = p.clips[id].props.volume; v.v = Math.max(-60, Math.min(24, v.v + dir * d)); } }); return `${dir > 0 ? '+' : '−'}${d} dB on ${ids.length} clip(s)`; });
def('comment', 'Add a review comment here', 'comment: the logo is too small', /^(add (a )?)?(review )?(comment|note|feedback)\b\s*[:,-]?/, async (x) => {
  const text = (x.raw.replace(/^\s*(add (a )?)?(review )?(comment|note|feedback)\b\s*[:,-]?\s*/i, '') || '').trim(); if (!text) throw new Error('Say what the comment is, e.g. “comment: logo too small”');
  const R = await import('../core/review.js'), { reviewAuthor } = await import('../ui/reviewPanel.js');
  const c = R.newComment({ t: store.ui.time, author: reviewAuthor(), text }); store.commit('Add comment', (p) => R.ensureComments(p).push(c)); store.setUI({ reviewSel: c.id });
  document.dispatchEvent(new CustomEvent('fc:tab', { detail: 'review' })); return 'Comment added';
});
def('removeobj', 'Remove an object from the video', 'remove the person walking by', /\b(remove|erase|delete|get rid of|clean ?up|paint out)\b.*\b(object|person|people|man|woman|guy|car|sign|logo|watermark|mic(rophone)?|boom|thing|someone|passer-?by|walking|photobomb)/, async () => { const { removeObjectDialog } = await import('../ui/aiDialogs.js'); await removeObjectDialog(); return 'Draw a box around it'; });
def('extend', 'Smart extend a clip', 'extend this clip to fill the gap', /\b(smart )?extend\b.*\b(clip|shot|video|gap|end|start)\b|\bfill (the )?gap\b/, async (x) => { const c = store.selectedClips.find((q) => q.type === 'video'); if (!c) throw new Error('Select the video clip to extend'); const { smartExtend } = await import('./objectRemoval.js'); const p = smartExtend(c.id, { side: /\b(start|beginning|before)\b/.test(x.t) ? 'start' : 'end', seconds: secondsIn(x.t), log: x.log }); return `Extended by ${p.extra.toFixed(2)} s`; });
def('remix', 'Fit the music to a length', 'fit the music to 30s', /\b(fit|remix|stretch|shorten|extend|cut|trim|make)\b.*\b(music|song|soundtrack|bgm|track)\b.*\b(to|into)\b.*\d|\b(music|song)\b.*\b(fit|match)\b.*\b(video|timeline|length)\b/, async (x) => {
  const c = store.selectedClips.find((q) => q.type === 'audio') || Object.values(S().clips).find((q) => S().assets[q.assetId]?.music) || Object.values(S().clips).find((q) => q.type === 'audio' && !S().assets[q.assetId]?.sfx);
  if (!c) throw new Error('Select a music clip');
  const vis = Object.values(S().clips).filter((q) => q.type !== 'audio'); const vEnd = vis.length ? Math.max(...vis.map((q) => q.start + q.duration)) : 0;
  const t = timecode(x.t) || (vEnd - c.start > 1 ? vEnd - c.start : null); if (!t) throw new Error('Say how long, e.g. “fit the music to 30s”');
  await (await AU()).remixMusic(c.id, t, { log: x.log }); return `Music fitted to ${t.toFixed(1)} s`;
});
def('fade', 'Fade audio in / out', 'fade out the music', /fade (in|out)/, async (x) => { const s = secondsIn(x.t) || 1.5; const ids = sel().length ? sel() : Object.values(S().clips).filter((c) => S().assets[c.assetId]?.music).map((c) => c.id); if (!ids.length) throw new Error('Select the clips to fade'); store.commit('Fade', (p) => { for (const id of ids) { const c = p.clips[id]; if (/fade in/.test(x.t)) c.audio.fadeIn = Math.min(s, c.duration / 2); if (/fade out/.test(x.t)) c.audio.fadeOut = Math.min(s, c.duration / 2); } }); return 'Fade added'; });
def('beats', 'Detect beats', 'detect beats', /\b(detect|find|mark|show|get)\b.*\b(beats?|bpm|tempo)\b|beat markers?/, async (x) => { const a = store.selectedClips.find((c) => c.type === 'audio' || c.type === 'video')?.assetId || Object.values(S().assets).find((q) => q.kind === 'audio' && !q.internal && !q.sfx)?.id; if (!a) throw new Error('Import or select a music track'); const r = await (await AI()).detectBeats(a, { log: x.log }); return `${r.bpm} BPM`; });
def('stems', 'Separate vocals / music', 'separate the vocals', /\bstems?\b|separate (the )?(vocals|voice|music)|isolate (the )?(vocals|voice)|remove (the )?vocals|karaoke version/, async () => { const c = store.selectedClips.find((q) => clipHasAudio(S(), q)); if (!c) throw new Error('Select a clip with audio'); (await AI()).stemSplit(c.id); return 'Stems on new tracks'; });
def('music', 'Generate royalty-free music', 'add chill music 60s', /^(music|bgm|songs?|musika)\b|\b(add|make|generate|compose|create|put|lagyan|gawa|gumawa)\b\s+(\S+\s+){0,3}(music|songs?|soundtrack|bgm|beat|musika|kanta|tugtog)\b/, async (x) => { const r = await (await AU()).makeMusic({ mood: moodIn(x.t) || 'upbeat', seconds: secondsIn(x.t) || undefined, bpm: +(x.t.match(/(\d{2,3})\s*bpm/) || [])[1] || undefined, log: x.log }); return `Music added (${r.bpm} BPM)`; });
def('reel', 'Highlight reel from a long video', 'make a highlight reel', /highlight reel|best (moments|plays|parts) (reel|montage|compilation)|montage of (the )?(best|highlights)|compilation/, async (x) => buildHighlightReel(x));
def('highlights', 'Find highlights', 'find the highlights', /highlights?|best (moments|parts|clips|plays)|clutch moments/, async (x) => { const a = bigVideo(); if (!a) throw new Error('Import a gameplay or stream video first'); const hl = await (await HL()).detectHighlights(a.id, { preset: gameIn(x.t), log: x.log, onProgress: x.progress }); ev('fc:tab', 'highlights'); return `${hl.length} highlight(s) — review them in 🎮 Highlights`; });
// v2.7 · AI Agent: analysis report, platform versions, checkpoints, media folders
def('analyzemedia', 'Analyze all media (report)', 'analyze my media', /\banaly[sz]e\b.*\b(media|files|footage|clips|everything|imports?)\b|\bmedia (report|analysis)\b/, async (x) => { const M = await import('./mediaReport.js'); const r = await M.analyzeMedia(null, { onProgress: (f, m) => { x.progress(f); if (m) x.log(m); } }); document.dispatchEvent(new CustomEvent('fc:tab', { detail: 'agent' })); return M.reportLines(r).join('\n'); });
def('platforms', 'Versions for every platform', 'make versions for youtube, tiktok and reels', /\b(all|every|multi(ple)?|each)[- ]?(social )?platforms?\b|\bversions? for\b.*\b(youtube|tik ?tok|reels|instagram|facebook|shorts)\b|\bmulti-?platform\b/, async () => { (await import('../ui/platforms.js')).openPlatforms(); return 'Pick the platforms'; });
def('exportcheck', 'Export check', 'check my video before export', /\b(export check|pre-?flight|ready to (export|publish|upload))\b|\bcheck\b.*\b(before|for) (export|exporting|publishing|upload(ing)?)\b|\bcheck (my|the) (video|edit) for (problems|errors|issues)\b/, async () => { (await import('../ui/exportCheck.js')).openExportCheck(); return 'Opened the Export check: it looks for gaps, black or flash frames, loudness, text that is cut off or too small, and offline files.'; });
def('compareversions', 'Compare versions', 'compare with the last checkpoint', /\bcompare\b.*\b(versions?|checkpoints?|before|edits?)\b|\b(a\/b|side by side)\b.*\b(versions?|checkpoints?|edits?)\b/, async () => { (await import('../ui/compareVersions.js')).openCompare(); return 'Opened Compare versions: pick two versions, scrub or play, then keep one or take only its music or titles.'; });
def('checkpoint', 'Save a checkpoint', 'save a checkpoint', /\b(save|make|create|add)\b.*\bcheckpoint\b|\bcheckpoint\b.*\b(now|here)\b/, async (x) => { const C = await import('../core/checkpoints.js'); const q = x.q || `Checkpoint ${new Date().toLocaleTimeString()}`; await C.saveCheckpoint(q); return `Saved checkpoint “${q}” (AI Agent tab → Checkpoints to restore it)`; });
def('restorecp', 'Restore a checkpoint', 'restore a previous version', /\brestore\b.*\b(checkpoint|previous version|earlier version|version)\b|\b(go back|revert)\b.*\b(previous|earlier|last) (version|checkpoint)\b/, async () => { document.dispatchEvent(new CustomEvent('fc:tab', { detail: 'agent' })); const C = await import('../core/checkpoints.js'); const l = await C.listCheckpoints(); return l.length ? `${l.length} checkpoint(s): ${l.slice(0, 5).map((c) => `“${c.label}”`).join(', ')}. Pick one in AI Agent → Checkpoints.` : 'No checkpoints yet. Say “save a checkpoint” first.'; });
def('sortmedia', 'Sort media into folders', 'sort my media into folders', /\b(sort|organi[sz]e|tidy|arrange)\b.*\b(media|files|imports?|folders?|library)\b/, async () => `Sorted ${await (await import('../ui/mediaBin.js')).sortMedia()} file(s) into folders`);
def('folderedit', 'Auto-edit a folder with the AI team', 'auto edit a folder', /\b(folder|ai team|agents?)\b.*\b(edit|auto|make)|\b(auto ?-?edit|edit)\b.*\b(folder|ai team)\b/, async () => { (await import('../ui/agentStudio.js')).openFolderAutoEdit(); return 'Pick a folder for the AI team'; });
def('autoedit', 'AI auto-edit (rough cut)', 'make a 30s tiktok from my clips', /auto ?edit|rough cut|edit (this|it|everything|my (video|clips)) for me|\b(make|create|gumawa)\b.*\b(tik ?tok|reel|short|vlog|montage|promo)\b|\b(make|create|gumawa)\b.*\bvideo\b.*\b(from|of|with|using)\b.*\b(clips?|footage|photos?|pictures?|videos?)\b/, async (x) => { await (await AI()).autoEdit({ prompt: x.raw, log: x.log, progress: x.progress }); return 'Rough cut ready'; }, { destructive: 'The AI rough cut replaces the current timeline (undo with Ctrl+Z).' });
def('autozoom', 'Auto-zoom on clicks & typing', 'auto zoom on clicks', /auto ?zoom|zoom (in )?(on|to|into) (the )?(clicks?|cursor|mouse|action|typing)|follow (the )?(cursor|mouse)/, async (x) => { const r = await (await TU()).autoZoom(pick(isVideo), { clickSound: /sound/.test(x.t), log: x.log, onProgress: x.progress }); return `${r.zooms} zoom(s)`; });
def('magnify', 'Magnifier on clicks', 'magnify the clicks', /magnif|\blens\b(?![ -]?(flare|distort))|loupe/, async (x) => `${await (await CR()).spotlightClicks(pick(isVideo), { kind: 'magnifier', log: x.log, onProgress: x.progress })} moment(s)`);
def('spotlight', 'Spotlight on clicks', 'spotlight the clicks', /spotlight|highlight (the )?(clicks?|cursor|mouse)/, async (x) => `${await (await CR()).spotlightClicks(pick(isVideo), { kind: 'spotlight', log: x.log, onProgress: x.progress })} moment(s)`);
def('redact', 'Blur passwords, emails & keys', 'blur passwords and emails', /\b(blur|hide|redact|pixelate|censor|takpan)\b.*\b(password|e-?mails?|keys?|tokens?|sensitive|private|personal|credit|phone|address|secret)/, async (x) => { const r = await (await TU()).redactSensitive(pick(isVideo), { mode: /blur/.test(x.t) ? 'blur' : 'pixelate', log: x.log, onProgress: x.progress }); return `${Array.isArray(r) ? r.reduce((n, q) => n + (q.regions || q.count || 0), 0) : r} region(s) hidden`; });
def('track', 'Track an object (follow / blur / follow-cam)', 'blur the face', /\b(track|follow|sundan)\b.*\b(object|face|player|person|car|ball|it|this|him|her|logo)\b|motion track|\bblur\b.*\b(face|plate|license|logo|person|kid)\b|keep (it|him|her|the \w+) (in frame|centered|centred)/, async (x) => { ev('fc:track', { mode: /blur/.test(x.t) ? 'blur' : /pixel/.test(x.t) ? 'pixelate' : /spotlight/.test(x.t) ? 'spotlight' : /camera|\bcam\b|zoom|frame|center|centre/.test(x.t) ? 'camera' : 'follow' }); return 'Draw a box around the object'; });
def('chapters', 'Auto chapters', 'add chapters', /chapters?/, async (x) => { const T = await TU(); const w = await T.timelineTranscript({ log: x.log }); const ch = T.detectChapters(w); if (!ch.length) throw new Error('Not enough speech to find chapters'); T.applyChapters(ch, { markers: true, titles: !/markers? only/.test(x.t) }); x.log(T.youtubeChapters(ch)); return `${ch.length} chapter(s) — YouTube list is in the log`; });
def('shake', 'Add camera shake', 'add camera shake', /\b(add|put|lagyan)\b.*\bshake\b/, async () => { ops.addEffect('cameraShake', pick(visual)); return 'Camera shake added'; });
def('stabilize', 'Stabilize shaky footage', 'stabilize', /stabili[sz]|shaky|steady|smooth (out )?(the )?(camera|footage|video)/, async (x) => { const V = await VI(); const ids = pick(isVideo).filter((id) => { const c = S().clips[id]; return c.duration < 240; }); if (!ids.length) throw new Error('Select video clips under 4 minutes'); for (let i = 0; i < ids.length; i++) await V.stabilize(ids[i], { strength: /strong|max|very/.test(x.t) ? 90 : /light|gentle|subtle/.test(x.t) ? 30 : 60, log: x.log, onProgress: (f) => x.progress((i + f) / ids.length) }); return `${ids.length} clip(s) stabilized`; });
def('colormatch', 'Match colors between shots', 'match colors', /colou?r ?match|match (the )?(colou?rs?|look|grade|shots?)/, async (x) => { const s = sel(); const T = store.ui.time; const ref = s[0] || Object.values(S().clips).find((c) => visual(c) && c.start <= T && T < c.start + c.duration)?.id; if (!ref) throw new Error('Select the reference shot first'); return `${await (await VI()).colorMatch(s.length > 1 ? s.slice(1) : pick(visual), ref, { log: x.log, onProgress: x.progress })} clip(s) matched`; });
def('magic', 'Magic Enhance (light, noise, detail)', 'enhance the video', /magic enhance|enhance (the |my |this )?(video|clip|photo|picture|footage|quality|everything|all|it)|improve (the )?(quality|video|picture)|low ?light|too dark|grainy|noisy (video|footage|picture)|pagandahin/, async (x) => { const r = await (await import('./magicEnhance.js')).magicEnhanceAll(pick(visual), { onProgress: (f, m) => { x.progress(f); x.log(m); } }); return `✨ Enhanced ${r.done} of ${r.total} clip(s)`; });
def('studio', 'Studio Sound (voice)', 'studio sound', /studio (sound|quality|voice)|enhance (the |my )?(voice|audio|speech|sound)|podcast (sound|quality)/, async (x) => { const c = ops.soundClips(sel())[0] || ops.soundClips(Object.keys(S().clips))[0]; if (!c) throw new Error('Add a clip with a voice first'); const r = await (await import('./studioSound.js')).studioSound(c.id, { preset: /voice ?-?over|narrat/.test(x.t) ? 'voiceover' : /natural/.test(x.t) ? 'natural' : 'podcast', log: x.log, onProgress: x.progress }); return `✨ Studio Sound on ${c.name} (${r.gain >= 0 ? '+' : ''}${r.gain} dB)`; });
def('template', 'Start from a template', 'use a template', /\btemplates?\b/, async () => { (await import('../ui/designPicker.js')).openTemplatesPicker(); return 'Templates opened'; });
def('grid', 'Photo grid / collage / frames', 'make a photo collage', /\b(collage|photo grid|grid of|2 ?x ?2|polaroids?|picture[ -]in[ -]picture|pip|side by side|frames? layout)\b/, async (x) => { const F = await import('../core/frames.js'); const key = /polaroid/.test(x.t) ? 'polaroids' : /picture[ -]in|pip/.test(x.t) ? 'pip' : /side by side/.test(x.t) ? 'split2' : /3|three/.test(x.t) ? 'cols3' : 'grid4'; const sel = store.selectedClips.filter(visual).map((c) => c.assetId); const pics = sel.length ? sel : Object.values(S().assets).filter((a) => (a.kind === 'image' || a.kind === 'video') && !a.internal).map((a) => a.id); F.insertLayout(key, { assetIds: pics }); return `${F.LAYOUTS[key].name} added at the playhead`; });
def('magicwrite', 'Magic Write (AI text)', 'write a title about our trip', /magic write|write (me )?(a |an |some )?(title|hook|caption|tagline|slogan|call to action|description)|(gumawa|isulat) ng (title|pamagat|caption)/, async (x) => { const q = x.raw.replace(/^.*?\b(about|for|on|tungkol sa)\b\s*/i, '').trim(); (await import('../ui/canvaTools.js')).openMagicWrite(q === x.raw.trim() ? '' : q); return 'Magic Write opened'; });
def('draw', 'Draw on the picture', 'draw on the video', /\b(draw|drawing|doodle|sketch on|highlighter|pen tool|iguhit)\b/, async () => { (await import('../ui/drawTool.js')).openDraw(); return 'Draw: pen, marker and highlighter on the picture'; });
def('mockup', 'Device mockup (phone, laptop…)', 'put it in a phone mockup', /mock ?-?ups?|in a (phone|laptop|tablet|tv|browser)|(phone|laptop|tablet|browser) (frame|screen)/, async (x) => { const F = await import('../core/frames.js'); const k = /laptop|computer/.test(x.t) ? 'laptop' : /tablet|ipad/.test(x.t) ? 'tablet' : /\btv\b|television/.test(x.t) ? 'tv' : /browser|website|web ?page/.test(x.t) ? 'browser' : 'phone'; const sel = store.selectedClips.filter(visual); if (sel.length) { for (const c of sel) F.setDevice(c.id, k); } else F.insertMockup(k); return `${F.DEVICES[k].name} mockup`; });
def('chart', 'Animated chart', 'add a bar chart', /\b(chart|graph|pie|donut|bar graph|line graph|tsart)\b/, async () => { (await import('../ui/chartDialog.js')).openChartDialog(); return 'Chart editor opened'; });
def('autocolor', 'Auto color correction', 'fix the colors', /auto ?colou?r|colou?r correct|fix (the )?(colou?rs?|white balance|exposure|lighting)|colou?r grade|ayusin (ang )?kulay|brighten/, async (x) => `${await (await VI()).autoColor(pick(visual), { log: x.log, onProgress: x.progress })} clip(s) corrected`);
def('look', 'Apply a look (LUT)', 'make it cinematic', /\b(look|filter|lut|style|vibe)\b|cinematic|black (and|&) white|vintage|retro|noir|monochrome|grayscale|teal|golden hour|neon/, async (x) => { const preset = (LOOKS.find(([re]) => re.test(x.t)) || [])[1]; if (!preset) throw new Error(`Looks: ${Object.values(LUT_PRESETS).join(', ')}`); const ids = pick(visual); if (!ids.length) throw new Error('No video or photo clips'); const { newEffect } = await import('../core/model.js'); store.commit(`Look: ${LUT_PRESETS[preset]}`, (p) => { for (const id of ids) { const c = p.clips[id]; c.effects = c.effects.filter((f) => f.type !== 'lut'); const f = newEffect('lut'); f.data.preset = preset; c.effects.push(f); } }); return `${LUT_PRESETS[preset]} on ${ids.length} clip(s)`; });
def('scenes', 'Split at scene changes', 'split scenes', /scenes?|split\b.*\bshots?|shot (changes?|detection)/, async (x) => `${await (await VI()).splitScenes(pick(isVideo), { log: x.log, onProgress: x.progress })} cut(s)`);
def('slowmo', 'Smart slow motion', 'slow motion here', /slow ?(-|\s)?(mo|motion)|bagalan|super slow/, async (x) => { const f = pctIn(x.t) ? pctIn(x.t) / 100 : xIn(x.t) && xIn(x.t) < 1 ? xIn(x.t) : 0.35; return `${await (await VI()).smartSlowMo(pick(isVideo), { factor: f, atPlayhead: /here|playhead|now|this|dito/.test(x.t), log: x.log, onProgress: x.progress })} moment(s)`; });
def('meme', 'Meme mode (zoom + shake + text)', 'meme it', /meme|funny edit|\bbruh\b|make it funny/, async (x) => `${await (await CR()).memeMode(pick(isVideo), { log: x.log, onProgress: x.progress })} meme moment(s)`);
def('speed', 'Change clip speed', 'speed 2x', /\bspeed\b|\b\d+(\.\d+)?\s*x\b|bilisan/, async (x) => { const v = xIn(x.t) || (/bilisan|faster/.test(x.t) ? 1.5 : null); if (!v) throw new Error('Say a speed, e.g. "speed 2x"'); const cs = store.selectedClips.filter(visual); if (!cs.length) throw new Error('Select the clips to speed up'); for (const c of cs) ops.setClipSpeed(c, v); return `${cs.length} clip(s) at ${v}×`; });
def('transitions', 'Add transitions', 'add dissolve transitions', /transitions?/, async (x) => { const t = transIn(x.t) || (/whip|fast|energetic/.test(x.t) ? 'whipPan' : /glitch/.test(x.t) ? 'glitch' : /zoom/.test(x.t) ? 'zoomIn' : 'dissolve'); const tr = mainVideoTrack(); const ids = trackClips(S(), tr?.id).slice(1).map((c) => c.id); if (!ids.length) throw new Error('Put 2+ clips on the main video track first'); ops.setTransition(t, secondsIn(x.t) || 0.5, ids); return `${TRANSITIONS[t]} on ${ids.length} cut(s)`; });
def('thumbnail', 'Make a thumbnail', 'make a thumbnail "I BEAT THE GAME"', /thumbnail/, async (x) => { (await import('../ui/thumbnail.js')).openThumbnailMaker(x.q ? { title: x.q } : {}); return 'Thumbnail maker opened'; });
def('title', 'Add a title', 'add title "Day 1 in Tokyo"', /\b(add|put|insert|create|lagyan)\b.*\b(title|text|heading|lower ?third)\b|^title\b/, async (x) => { ops.addTextClip(/lower ?third/.test(x.t) ? 'lowerThird' : /hook/.test(x.t) ? 'hook' : 'title'); const c = store.selectedClips[0]; if (c && x.q) store.commit('Edit title', (p) => { p.clips[c.id].text.content = x.q; p.clips[c.id].name = x.q.slice(0, 30); }); return 'Title added'; });
def('brand', 'Apply brand kit (logo, colors)', 'apply my brand kit', /brand ?kit|add (my )?logo|watermark/, async () => { const B = await import('../ui/brandKit.js'); await B.applyBrandKit(await B.loadBrandKit()); return 'Brand kit applied'; });
def('bgremove', 'Remove photo background', 'remove the background', /\b(remove|cut ?out|erase|alisin)\b.*\bbackground\b/, async (x) => { const c = store.selectedClips.find((q) => q.type === 'image'); if (!c) throw new Error('Select a photo clip'); await (await AI()).removeBackgroundFor(c.id, { log: x.log }); return 'Background removed'; });
def('kenburns', 'Animate photos (Ken Burns)', 'animate the photos', /ken ?burns|pan and zoom|animate (the |my )?(photos?|pictures?|images?)/, async () => { const ids = pick((c) => c.type === 'image'); if (!ids.length) throw new Error('No photos on the timeline'); ops.kenBurns(ids); return `${ids.length} photo(s) animated`; });
def('gaps', 'Close gaps', 'close gaps', /\b(close|remove|delete|tanggalin)\b.*\bgaps?\b/, async () => { store.commit('Close gaps', (p) => { const tr = p.tracks.filter((t) => t.kind === 'video').slice(-1)[0]; if (!tr) return; const before = Object.fromEntries(trackClips(p, tr.id).map((c) => [c.id, c.start])); ops.compact(p, tr.id); for (const c of trackClips(p, tr.id)) { const d = c.start - before[c.id]; if (!d || !c.linkId) continue; for (const o of Object.values(p.clips)) if (o.id !== c.id && o.linkId === c.linkId) o.start += d; } }); return 'Gaps closed on the main track'; });
def('mute', 'Mute / unmute selected', 'mute', /^(un)?mute\b/, async (x) => { const un = /^unmute/.test(x.t); const ids = sel(); if (!ids.length) throw new Error('Select clips first'); store.commit(un ? 'Unmute' : 'Mute', (p) => { for (const id of ids) p.clips[id].audio.muted = !un; }); return un ? 'Unmuted' : 'Muted'; });
def('freeze', 'Freeze frame', 'freeze frame', /freeze/, async () => { ev('fc:freeze'); return 'Freeze frame added'; });
def('reframe', 'Reframe to another aspect ratio', 'make it vertical', /reframe|vertical|portrait|square|9\s*:\s*16|1\s*:\s*1|4\s*:\s*5|16\s*:\s*9|landscape|aspect/, async (x) => { const a = aspectIn(x.t); if (!a) throw new Error('Which shape? vertical 9:16, square 1:1, 4:5 or 16:9'); await (await AI()).autoReframe(a, { log: x.log }); return `Reframed to ${a}`; });
def('export', 'Export the video', 'export', /\b(export|render|i-export)\b|download (the )?video|save (as )?(an? )?(mp4|video)/, async () => { ev('fc:export'); return 'Export opened'; });
def('offline', 'Built-in AI & offline models', 'download offline models', /offline|subscription|\bmodels?\b|download (the )?ai|built-?in ai|no internet/, async () => { ev('fc:tab', 'ai'); ev('fc:builtin-ai'); return 'Opened ✨ AI › Built-in AI'; });
// any effect by its name ("add lens flare", "apply tilt-shift", "put a drop shadow on the title") — last, so specific commands win
const plainName = (n) => n.toLowerCase().replace(/\s*\(.*?\)\s*/g, ' ').replace(/[^a-z0-9/ -]+/g, ' ').trim();
const FX_NAMES = Object.entries(EFFECT_DEFS).filter(([k, d]) => d.name && !['filter', 'combo', 'animIn', 'animOut', 'wheels', 'cutout', 'redact', 'trackMatte', 'mask'].includes(k)).flatMap(([k, d]) => plainName(d.name).split(/\s*\/\s*/).filter((n) => n.length > 2).map((n) => [n, k])).sort((a, b) => b[0].length - a[0].length);
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[ -]/g, '[ -]?');
export function effectIn(t) { for (const [n, k] of FX_NAMES) if (new RegExp(`\\b${escRe(n)}\\b`).test(t)) return k; return null; }
export function transIn(t) {
  const names = Object.entries(TRANSITIONS).flatMap(([k, n]) => [[plainName(n), k], [k.replace(/([A-Z0-9])/g, ' $1').toLowerCase().trim(), k]]).sort((a, b) => b[0].length - a[0].length);
  for (const [n, k] of names) if (n.length > 2 && new RegExp(`\\b${escRe(n)}\\b`).test(t)) return k;
  return null;
}
def('effect', 'Add an effect by name', 'add lens flare', new RegExp(`\\b(add|apply|put|use|give( it)?|lagyan)\\b.*\\b(${FX_NAMES.map(([n]) => escRe(n)).join('|')})\\b`), async (x) => {
  const k = effectIn(x.t); const def = EFFECT_DEFS[k];
  const layer = ['dropShadowFx', 'strokeFx'].includes(k);
  const ids = pick(layer ? (c) => c.type === 'text' || c.type === 'shape' || visual(c) : (c) => visual(c) || c.type === 'adjustment');
  if (!ids.length) throw new Error('Add a clip first');
  ops.addEffect(k, ids); return `${def.name} added to ${ids.length} clip${ids.length === 1 ? '' : 's'}`;
});

function bigVideo() { const s = store.selectedClips.find(isVideo); if (s) return S().assets[s.assetId]; return Object.values(S().assets).filter((a) => a.kind === 'video' && !a.internal).sort((a, b) => (b.duration || 0) - (a.duration || 0))[0] || null; }
const gameIn = (t) => (/moba|league|dota|mobile legends|\bml\b/.test(t) ? 'moba' : /racing|sports?|football|basketball|fifa|nba/.test(t) ? 'racing' : 'fps');
async function buildHighlightReel(x) {
  const a = bigVideo(); if (!a) throw new Error('Import a long gameplay / stream video first'); const H = await HL();
  const hls = a.highlights?.length ? a.highlights : await H.detectHighlights(a.id, { preset: gameIn(x.t), log: x.log, onProgress: (f) => x.progress(f * 0.8) });
  if (!hls.length) throw new Error('No highlights found');
  const { newProject } = await import('../core/model.js'); const storage = await import('../core/storage.js');
  const p = newProject(`${S().name} – Highlights`); p.kind = 'reel'; p.parentId = S().id; p.settings = { ...S().settings, ...(aspectIn(x.t) === '9:16' ? { width: 1080, height: 1920, aspect: '9:16' } : {}) }; p.master = structuredClone(S().master);
  const res = await H.buildReel(p, a.id, hls.filter((q) => q.status !== 'rejected'), {}); await storage.saveProject(p);
  ev('fc:openproject', p); return `Reel: ${res.count} moments — opened as a new project`;
}

// ── parsing & running ────────────────────────────────────────────────
const VERBS = '(?:add|remove|cut|delete|trim|make|create|generate|translate|clean|denoise|stabili[sz]e|colou?r|grade|split|slow|speed|export|sync|duck|normali[sz]e|detect|find|reframe|track|follow|blur|pixelate|redact|spotlight|magnify|zoom|record|say|read|narrate|apply|put|insert|caption|subtitle|transcribe|mark|undo|redo|play|pause|go|jump|mute|unmute|fade|close|snap|separate|meme|count|lagyan|tanggalin|alisin|gawin|gawing|isalin|linisin|bagalan|bilisan|gumawa|i-export|i-sync|enhance|improve|pagandahin)';
const SPLIT = new RegExp(`\\s*(?:;|\\n|\\bthen\\b|\\bafter that\\b|\\btapos\\b|\\bpagkatapos\\b|,\\s*(?:and\\s+)?(?=${VERBS}\\b)|\\band\\s+(?=${VERBS}\\b)|\\bat\\s+(?=${VERBS}\\b))\\s*`, 'i');

/** "remove silences, then add captions" → [{cmd, t, raw, q}] (unknown clauses have cmd = null). */
export function parseCommand(text) {
  const quotes = []; const prot = String(text || '').replace(/["“”]([^"“”]*)["“”]/g, (_, s) => `⟦${quotes.push(s) - 1}⟧`);
  return prot.split(SPLIT).map((s) => s.trim()).filter(Boolean).map((clause) => {
    const qi = clause.match(/⟦(\d+)⟧/); const q = qi ? quotes[+qi[1]] : (clause.match(/(?:say|read|narrate|title|basahin)\s*:\s*(.+)$/i) || [])[1] || null;
    const raw = clause.replace(/⟦(\d+)⟧/g, (_, i) => `"${quotes[+i]}"`); const t = clause.replace(/⟦\d+⟧/g, ' ').toLowerCase().replace(/\s+/g, ' ').trim();
    return { cmd: COMMANDS.find((c) => c.re.test(t)) || null, t, raw, q };
  }).flatMap(splitAnd);
}
/** "remove silences and filler words" → two steps, when every part is a different known command. */
function splitAnd(step) {
  if (!/\s(and|at)\s/.test(step.t) || step.q) return [step];
  const parts = step.t.split(/\s+(?:and|at)\s+/); const verb = (parts[0].match(new RegExp(`^${VERBS}\\b`, 'i')) || [])[0];
  const steps = parts.map((t, i) => { const tt = i && verb && !new RegExp(`^${VERBS}\\b`, 'i').test(t) ? `${verb} ${t}` : t; return { cmd: COMMANDS.find((c) => c.re.test(tt)) || null, t: tt, raw: tt, q: null }; });
  return steps.every((s) => s.cmd) && new Set(steps.map((s) => s.cmd.id)).size === steps.length ? steps : [step];
}

function lev(a, b) { if (Math.abs(a.length - b.length) > 2) return 9; const d = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { let prev = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; } } return d[b.length]; }
const stem = (w) => w.replace(/(ing|ed|es|s)$/, '');
const words = (s) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length > 1).map(stem);
/** Fuzzy suggestions for a partial / unknown command. */
export function suggest(text, n = 6) {
  const q = words(text || ''); if (!q.length) return COMMANDS.filter((c) => FEATURED.includes(c.id)).map(({ id, title, example }) => ({ id, title, example }));
  return COMMANDS.filter((c) => c.id !== 'help').map((c) => { const w = new Set([...words(c.title), ...words(c.example), ...words(c.id)]); let s = 0; for (const x of q) for (const y of w) if (y === x) s += 2; else if (y.startsWith(x) || x.startsWith(y) || (x.length > 3 && lev(x, y) <= (x.length > 5 ? 2 : 1))) s += 1; if (c.re.test(text.toLowerCase())) s += 3; return { c, s }; })
    .filter((r) => r.s > 0).sort((a, b) => b.s - a.s).slice(0, n).map(({ c }) => ({ id: c.id, title: c.title, example: c.example }));
}
const FEATURED = ['silence', 'captions', 'translate', 'denoise', 'music', 'sfx', 'autozoom', 'highlights', 'meme', 'stabilize', 'autocolor', 'say'];
export const allCommands = () => COMMANDS.map(({ id, title, example, destructive }) => ({ id, title, example, destructive }));
export function helpText() { return 'I run on this device — no account needed. Try:\n' + COMMANDS.filter((c) => c.id !== 'help').map((c) => `• ${c.example}  — ${c.title}`).join('\n'); }

/** Run a command line. confirm(msg) is asked before destructive steps. Returns [{clause, ok, result|error}]. */
export async function runCommand(text, { log = () => {}, progress = () => {}, confirm = async () => true, agent = true } = {}) {
  const steps = parseCommand(text); const out = [];
  if (!steps.length) throw new Error('Type a command, e.g. "remove silences and add captions"');
  const unknown = steps.filter((s) => !s.cmd);
  // not understood → ask the AI agent (Claude or on-device LLM, if switched on) for a plan of known commands
  if (unknown.length === steps.length && agent && !/^help$/i.test(text.trim())) {
    const A = await import('./agent.js');
    if (A.agentEnabled()) {
      const plan = await A.planRequest(text, allCommands().filter((c) => c.id !== 'help'), { log, onProgress: (f, m) => { progress(f * 0.2); if (m) log(m); } });
      if (plan.reply) log('🤖 ' + plan.reply);
      if (!plan.steps.length) return [{ clause: text, ok: false, error: plan.reply || 'nothing to do' }];
      log(`Plan: ${plan.steps.map((s, i) => `${i + 1}. ${s}`).join('  ')}`);
      const all = [];
      for (let i = 0; i < plan.steps.length; i++) {
        try { all.push(...(await runCommand(plan.steps[i], { log, confirm, agent: false, progress: (f) => progress(0.2 + ((i + f) / plan.steps.length) * 0.8) }))); }
        catch (e) { log(`✗ ${plan.steps[i]}: ${e.message}`); all.push({ clause: plan.steps[i], ok: false, error: e.message }); }
      }
      return all;
    }
  }
  if (unknown.length === steps.length) { const sg = suggest(text, 4); throw new Error(`I didn't get “${unknown[0].raw}”.${sg.length ? ' Try: ' + sg.map((s) => `"${s.example}"`).join(', ') : ' Type "help" to see everything I can do.'}`); }
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (!s.cmd) { log(`? Skipped “${s.raw}” (not understood)`); out.push({ clause: s.raw, ok: false, error: 'not understood' }); continue; }
    if (s.cmd.destructive && Object.keys(S().clips).length && !(await confirm(s.cmd.destructive))) { log(`– Skipped ${s.cmd.title}`); continue; }
    log(`▶ ${s.cmd.title}${steps.length > 1 ? ` (${i + 1}/${steps.length})` : ''}`);
    try { const r = await s.cmd.run({ t: s.t, raw: s.raw, q: s.q, log, confirm, progress: (f) => progress((i + Math.max(0, Math.min(1, f))) / steps.length) }); log(`✓ ${typeof r === 'string' ? r : s.cmd.title}`); out.push({ clause: s.raw, ok: true, result: r }); }
    catch (e) { console.error(e); log(`✗ ${s.cmd.title}: ${e.message}`); out.push({ clause: s.raw, ok: false, error: e.message }); }
    progress((i + 1) / steps.length);
  }
  return out;
}

// v2.7 · Timeline co-pilot, last: only requests that name a clip ("the third clip", "this clip", "the intro") reach it
def('copilot', 'Edit a clip by name (co-pilot)', 'remove the third clip', { test: (t) => !!copilotParse(t), source: 'copilot' }, async (x) => (await import('./copilot.js')).copilotRun(x.raw, { log: x.log, confirm: x.confirm }));
