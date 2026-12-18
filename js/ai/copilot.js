// 🧭 Timeline co-pilot (v2.7): understands which clip you mean and edits it.
// "the third clip", "clip 2", "the last clip", "this clip" (selected, else under the playhead), "the intro" / "opening"
// (first shot), "the ending" / "outro" (last shot). Shots are the clips of the main storyline (bottom video track),
// moved together with their titles and overlays (core/scenes.js). Everything is an ordinary undoable edit; removing
// asks first. copilotParse is pure (tested); copilotRun does the edit and returns what it did, or null when the
// request is not about clips (the agent then tries its other skills).
import { store } from '../core/store.js';
import { clamp } from '../core/util.js';
import { trackClips, clipEnd, maxDuration, newEffect, clipHasAudio } from '../core/model.js';
import { EFFECT_DEFS } from '../core/defs.js';
import { mainTrack } from '../core/connect.js';
import * as ops from '../core/ops.js';
import { scenesOf, moveScene, duplicateScene } from '../core/scenes.js';

const ORD = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10, una: 1, ikalawa: 2, ikatlo: 3, ikaapat: 4 };
const NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
/** A reference to a shot inside text → { idx } (1-based), { last: k } (k-th from the end), { here: true }, or null. */
export function clipRef(t) {
  let m;
  if ((m = t.match(/\b(?:the\s+)?(second|third)\s+(?:to\s+)?last\b/))) return { last: m[1] === 'second' ? 2 : 3 };
  if (/\b(last|final)\s+(clip|shot|scene|part|one)\b|\bthe\s+(ending|outro|end part)\b|\bending\b|\boutro\b/.test(t)) return { last: 1 };
  if (/\b(intro(duction)?|opening|beginning|first part)\b/.test(t)) return { idx: 1 };
  if ((m = t.match(/\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|una|ikalawa|ikatlo|ikaapat)\b(?:\s+(?:clip|shot|scene|part|video|photo|one))?/))) return { idx: ORD[m[1]] };
  if ((m = t.match(/\b(\d{1,3})(?:st|nd|rd|th)\b/))) return { idx: +m[1] };
  if ((m = t.match(/\b(?:clip|shot|scene|part|#)\s*(?:number\s*)?(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten)\b/))) return { idx: NUM[m[1]] || +m[1] };
  if (/\b(this|that|selected|current)\s+(clip|shot|scene|one|photo|video)\b|\bthe selection\b/.test(t)) return { here: true };
  if (/\b(the (whole|entire|full) (video|edit|thing|timeline|movie)|(my|the) (video|edit|movie|film)|everything|all (of )?(the )?(clips|shots|scenes))\b/.test(t)) return { all: true };
  // v2.8: by what is said, or by what is in the picture
  if ((m = t.match(/\b(?:where|when)\s+(?:he|she|they|i|we|you|someone|somebody|[a-z]+)\s+(?:says?|said|mentions?|mentioned|talks? about|talked about|is talking about)\s+(.+?)(?=\s+(?:to the|after|before|by \d|to \d)\b|\s*$)/))) return { said: m[1].trim() };
  if ((m = t.match(/\b(?:clip|shot|scene|part|photo|video|footage|one)\s+(?:of|with|showing)\s+(?:the |a |an |some )?([a-z][a-z ]{1,30}?)(?=\s+(?:to|after|before|and|from|by|at|in|warmer|cooler|brighter|darker|louder|quieter|faster|slower|black|blurry)\b|\s*$)/))) return { content: m[1].trim() };
  if ((m = t.match(/\bthe\s+((?:[a-z-]+\s){0,2}?[a-z-]+)\s+(?:clip|shot|scene|footage|video|photo|picture|part)s?\b/)) && !NOT_CONTENT.test(m[1])) return { content: m[1].trim() };
  if (/\b(it|this one|that one)\b/.test(t)) return { it: true };
  return null;
}
const NOT_CONTENT = /\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last|final|next|previous|other|same|new|main|whole|entire|full|selected|current|this|that|b-?roll|best|intro|opening|closing|ending|end|middle|beginning|wrong|bad|good|unusable|blurry|black|dark|duplicate|\d+(st|nd|rd|th)?)\b/;

// ── v2.8: times, ranges, looks ──
const TIME = String.raw`(\d{1,2}:\d{2}(?:\.\d+)?|\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)?`;
/** "1:20" → 80, "12.5" → 12.5 (pure). */
export const secs = (s) => { const m = String(s).match(/^(\d{1,2}):(\d{2}(?:\.\d+)?)$/); return m ? +m[1] * 60 + +m[2] : parseFloat(s); };
/** A time range in text → { a, b } or { fromEnd } (the last N seconds), or null (pure). */
export function rangeOf(t) {
  let m;
  if ((m = t.match(new RegExp(String.raw`\b(?:from|between)\s+` + TIME + String.raw`\s*(?:to|and|until|till|-|–)\s*` + TIME)))) return { a: secs(m[1]), b: secs(m[2]) };
  if ((m = t.match(new RegExp(String.raw`\b(\d{1,2}:\d{2}(?:\.\d+)?)\s*(?:-|–|to)\s*(\d{1,2}:\d{2}(?:\.\d+)?)\b`)))) return { a: secs(m[1]), b: secs(m[2]) };
  if ((m = t.match(/\b(?:the )?first (\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)\b/))) return { a: 0, b: +m[1] };
  if ((m = t.match(/\b(?:the )?(?:last|final) (\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)\b/))) return { fromEnd: +m[1] };
  return null;
}
const LOOKS = [
  [/\b(black (and|&) white|b ?& ?w|b\/w|gr[ae]yscale|monochrome)\b/, 'bw'], [/\bsepia\b/, 'sepia'], [/\b(vintage|retro|old film)\b/, 'vintage'],
  [/\b(warmer|warm (it )?up|more warm|golden)\b/, 'warmer'], [/\b(cooler|colder|cool (it )?down|bluer|more blue)\b/, 'cooler'],
  [/\b(brighter|lighter|brighten)\b/, 'brighter'], [/\b(darker|darken|dimmer)\b/, 'darker'],
  [/\b(more (saturated|colou?rful|vivid)|saturate|punchier colou?rs?|more colou?r)\b/, 'saturate'], [/\b(less (saturated|colou?rful)|desaturate|muted colou?rs?)\b/, 'desaturate'],
  [/\b(more contrast|punchy)\b/, 'contrast'], [/\b(blur|blurred|blurry)\b/, 'blur'], [/\bzoom(ing)? out\b/, 'zoomOut'], [/\b(zoom|zoom in|push in|ken burns)\b/, 'zoom'], [/\b(sharpen|sharper)\b/, 'sharpen'],
];
const lookOf = (t) => LOOKS.find(([re]) => re.test(t))?.[1] || null;
/** Seconds in "by 2 s", "to 3.5 seconds", "2s" → { by } or { to }. */
export function amountOf(t) {
  const m = t.match(/\b(by|to)?\s*(\d+(?:\.\d+)?)\s*(s|sec|secs|seconds?|segundo)\b/); if (!m) return null;
  return m[1] === 'to' ? { to: +m[2] } : { by: +m[2] };
}
/**
 * What to do (pure). Returns { action, ref, ref2?, where?, amount?, speed? } or null.
 * actions: remove, move, swap, shorten, lengthen, speed, mute, unmute, louder, quieter, duplicate, goto, select, broll, syncMusic, ending, intro, best, unusable
 */
export function copilotParse(text) {
  const raw = String(text || '').trim();
  const t = ` ${raw.toLowerCase().replace(/[“”"']/g, '').replace(/\s+/g, ' ').trim()} `;
  let m;
  // v2.8 ─ undo, ranges, choosing footage
  if (/^(undo|revert|take (that|it) back)( that| it| this| the last (one|change|edit|thing))?( please)?$/.test(t.trim())) return { action: 'undo' };
  // v2.9 ─ editing by what is said
  if (/\b(remove|cut|delete|take out|get rid of|drop|clean up|tanggalin)\b.*\b(ums?|uhs?|ahs?|erms?|filler( words)?|fillers|(long |awkward )?pauses|silences?|dead air)\b/.test(t)) return { action: 'fillers', ums: /\b(ums?|uhs?|ahs?|erms?|filler|fillers)\b/.test(t), pauses: /\b(pauses?|silences?|dead air)\b/.test(t) };
  if ((m = t.match(/\b(?:cut|delete|remove|drop|trim)\s+(?:off\s+)?(?:everything|all|the rest|whatever comes|what comes|anything)\s+(after|before)\s+(?:he|she|they|i|we|you|someone|somebody|[a-z]+)\s+(?:says?|said|mentions?|mentioned)\s+(.+?)\s*$/))) return { action: 'cutSaidSide', side: m[1], phrase: m[2] };
  if ((m = t.match(/\bkeep only (?:the )?(?:parts?|bits|sections?|moments?|sentences?)\s+(?:about|on|that (?:mention|talk about)|mentioning|where (?:he|she|they|i|we|you|someone) (?:talks?|talked|speaks?) about)\s+(?:the |our |my |a |an )?(.+?)\s*$/))) return { action: 'keepAbout', topic: m[1] };
  const rg = rangeOf(t);
  if (rg) {
    if (/\b(cut|delete|remove|drop|trim|get rid of|tanggalin)\b/.test(t)) return { action: 'cutRange', range: rg };
    if ((m = t.match(/\b(\d+(?:\.\d+)?)\s*x\b/)) && /\bspeed|faster|slower|slow|fast\b/.test(t)) return { action: 'speedRange', range: rg, speed: +m[1] };
    if (/\b(speed up|faster|fast forward)\b/.test(t)) return { action: 'speedRange', range: rg, speed: 2 };
    if (/\b(slow (it )?down|slower|slow motion|slow-mo)\b/.test(t)) return { action: 'speedRange', range: rg, speed: 0.5 };
  }
  const FOOT = String.raw`(?:clips?|shots?|videos?|footage|photos?|pictures?|ones|scenes?)`;
  if ((m = t.match(new RegExp(String.raw`\b(?:use|keep|include) only (?:the )?([a-z][a-z -]{1,30}?) ${FOOT}\b`)) || t.match(new RegExp(String.raw`\bonly (?:use|keep|include) (?:the )?([a-z][a-z -]{1,30}?) ${FOOT}\b`)))) return { action: 'useOnly', topic: m[1].trim() };
  if ((m = t.match(new RegExp(String.raw`\b(?:dont|do not|never) (?:use|include|show|want) (?:the |any )?([a-z][a-z -]{1,30}?) ${FOOT}\b`)) || t.match(new RegExp(String.raw`\b(?:skip|leave out|exclude) (?:the |all |any )?([a-z][a-z -]{1,30}?) ${FOOT}\b`)))) {
    const topic = m[1].trim();
    if (/\b(blurry|blurred|black|dark|duplicate|repeated|bad|unusable|shaky|useless)\b/.test(topic)) return { action: 'unusable' };
    const r = clipRef(` the ${topic} clip `); if (r?.idx || r?.last) return { action: 'remove', ref: r };
    return { action: 'dontUse', topic };
  }
  if (/\b(add|more|extra|insert)\b.*\bb-?\s?roll\b|\bb-?\s?roll\b.*\b(more|add)\b/.test(t)) return { action: 'broll' };
  if (/\b(sync|synchroni[sz]e|match|fit|align)\b.*\b(mp3|music|song|track|audio|beat)\b.*\b(with|to)\b.*\b(video|clips?|edit|timeline|length)\b|\bfit the (music|song) to the video\b/.test(t)) return { action: 'syncMusic' };
  if (/\b(best|top|strongest|most interesting)\b.*\b(scenes?|shots?|moments?|parts?)\b/.test(t) && /\b(find|show|pick|keep|use|get|select|make)\b/.test(t)) return { action: 'best', keep: /\bkeep|use|make\b/.test(t) };
  if (/\b(remove|delete|drop|cut|get rid of)\b.*\b(unusable|bad|blurry|blurred|black|dark|duplicate|repeated|repetitive|useless|shaky) (shots?|clips?|scenes?|parts?|footage)\b/.test(t)) return { action: 'unusable' };
  const tweak = /\b(louder|quieter|softer|shorter|longer|faster|slower|mute|unmute|fade|volume)\b/.test(t) || !!lookOf(t);
  if (!tweak && /\b(add|make|create|give( it)?)\b.*\b(cinematic|professional|nice|better|strong|proper)?\s*(ending|end card|outro|closing)\b/.test(t) && !clipRef(t.replace(/\b(ending|outro)\b/, ''))?.idx) return { action: 'ending', style: (t.match(/\b(cinematic|professional|fun|elegant)\b/) || [])[1] || null };
  if (!tweak && /\b(add|make|create)\b.*\b(engaging|strong|catchy|better|cinematic)?\s*(intro(duction)?|opening( title)?|hook)\b/.test(t) && !/\b(shorten|trim|cut|remove|delete|move)\b/.test(t)) return { action: 'intro' };
  const ref = clipRef(t); if (!ref) return null;
  const amount = amountOf(t);
  // v2.8 ─ looks and effects, text, fades on a clip
  const look = lookOf(t);
  if (/\b(remove|clear|reset|take off|undo|no more|get rid of)\b.*\b(effects?|looks?|filters?|colou?r (grade|correction)|grade)\b/.test(t) || (look && /\b(remove|clear|take off|get rid of|no more)\b/.test(t))) return { action: 'look', ref, look: 'reset', only: look };
  if ((m = raw.match(/\b(?:text|title|caption|words?|wording|heading)\b.*?\bto\b\s+(.+)$/i)) && /\b(change|set|make|replace|edit|update|rename)\b/.test(t) && !ref.all && !ref.it) return { action: 'text', ref, value: m[1].trim().replace(/^["“']+|["”'.]+$/g, '') };
  if ((m = t.match(/\bfade (in|out)\b|\bfade[sd]? (?:it |the [a-z ]+? )?(in|out)\b/))) return { action: 'fade', ref, which: m[1] || m[2] };
  if (look && !/\b(remove|delete|drop|cut out)\b/.test(t)) return { action: 'look', ref, look };
  if (/\b(remove|delete|drop|cut out|get rid of|tanggalin|alisin|burahin)\b/.test(t)) return { action: 'remove', ref };
  if ((/\bswap\b|\bswitch\b|\bexchange\b/.test(t)) && /\band\b|\bwith\b/.test(t)) { const [a, b] = t.split(/\band\b|\bwith\b/); const r1 = clipRef(a), r2 = clipRef(b); if (r1 && r2) return { action: 'swap', ref: r1, ref2: r2 }; }
  if ((m = t.match(/\b(move|put|place|bring)\b(.*)\b(after|before|to the (?:start|end|beginning)|at the (?:start|end|beginning)|first|last)\b(.*)/))) {
    const where = m[3].includes('start') || m[3].includes('beginning') || m[3] === 'first' ? 'start' : m[3].includes('end') || m[3] === 'last' ? 'end' : m[3];
    const r1 = clipRef(m[2]) || ref, r2 = where === 'after' || where === 'before' ? clipRef(m[4]) : null;
    return { action: 'move', ref: r1, where, ref2: r2 };
  }
  if (/\b(shorten|shorter|trim|tighten|cut down|reduce|ikli|paikliin)\b/.test(t)) return { action: 'shorten', ref, amount };
  if (/\b(lengthen|longer|extend|hold)\b/.test(t)) return { action: 'lengthen', ref, amount };
  if ((m = t.match(/\b(\d+(?:\.\d+)?)\s*x\b/)) && /\bspeed|faster|slower|slow|fast\b/.test(t)) return { action: 'speed', ref, speed: +m[1] };
  if (/\b(speed up|faster)\b/.test(t)) return { action: 'speed', ref, speed: 1.5 };
  if (/\b(slow (it )?down|slower|slow motion|slow-mo)\b/.test(t)) return { action: 'speed', ref, speed: 0.5 };
  if (/\bunmute\b/.test(t)) return { action: 'unmute', ref };
  if (/\bmute\b|\bsilence\b/.test(t)) return { action: 'mute', ref };
  if (/\b(louder|turn up|volume up)\b/.test(t)) return { action: 'louder', ref };
  if (/\b(quieter|softer|turn down|volume down|lower the volume)\b/.test(t)) return { action: 'quieter', ref };
  if (/\b(duplicate|copy|repeat)\b/.test(t)) return { action: 'duplicate', ref };
  if (/\b(go to|jump to|show me|play)\b/.test(t)) return { action: 'goto', ref };
  if (/\bselect\b/.test(t)) return { action: 'select', ref };
  return null;
}

/** Shot index (0-based) for a reference, from the timeline's context: selection, playhead, storyline. */
export const WHOLE = -2;
export function resolve(ref, shots, { selectedId = null, time = 0, memoId = null } = {}) {
  if (!ref || !shots.length) return -1;
  if (ref.all) return WHOLE;
  if (ref.it) { // a follow-up: the clip just edited, else the selection, else the whole video
    let i = memoId ? shots.findIndex((s) => s.id === memoId) : -1;
    if (i < 0 && selectedId) i = shots.findIndex((s) => s.id === selectedId || s.members.some((m) => m.id === selectedId));
    return i < 0 ? WHOLE : i;
  }
  if (ref.here) {
    let i = selectedId ? shots.findIndex((s) => s.id === selectedId || s.members.some((m) => m.id === selectedId)) : -1;
    if (i < 0) i = shots.findIndex((s) => time >= s.start && time < s.end);
    return i;
  }
  if (ref.last) return shots.length - ref.last;
  return ref.idx >= 1 && ref.idx <= shots.length ? ref.idx - 1 : -1;
}

const name = (i) => `shot ${i + 1}`, Name = (i) => `Shot ${i + 1}`;
const fmt = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
/** The clip the co-pilot edited last ("make it shorter" right after means that clip). */
let memo = null;
export const copilotMemo = { get: () => memo, set: (v) => (memo = v), clear: () => (memo = null) };
const MEMO_MS = 10 * 60e3;
export { pictureEnd, fitTails } from '../core/scenes.js';
import { pictureEnd, fitTails } from '../core/scenes.js';
/** Run a co-pilot request. Returns a sentence about what was done, or null if it was not a clip request. */
export async function copilotRun(text, { log = () => {}, confirm = async () => true, finder = null, plan = null, onPlan = () => {} } = {}) {
  const q = copilotParse(text); if (!q) return null;
  const p = store.project, shots = scenesOf(p);
  const ctx = { selectedId: store.primaryClip?.id || null, time: store.ui.time, memoId: memo && Date.now() - memo.at < MEMO_MS ? memo.clipId : null };
  const F = finder || (await import('./copilotFind.js'));
  const verb = String(text).trim().split(/\s+/)[0].toLowerCase();
  // "the beach shot" / "where she says hello" → a shot number (or a question when two shots fit)
  for (const k of ['ref', 'ref2']) {
    const r = q[k]; if (!r || !(r.content || r.said)) continue;
    if (r.said && k === 'ref' && q.action === 'remove' && /\b(part|bit|sentence|line|moment|where|when)\b/i.test(text)) return cutSaid(r.said, F, { log, confirm });
    let pick;
    if (r.said) { const hits = await F.saidFinder(r.said, { log }); const at = [...new Set(hits.map((x) => shots.findIndex((s) => x.start >= s.start - 0.05 && x.start < s.end)).filter((i) => i >= 0))]; pick = !at.length ? { none: true } : at.length > 1 ? { ask: at } : { i: at[0] }; }
    else pick = F.pickOne(await F.contentFinder(r.content, shots, { log, p }));
    const what = r.said ? `where “${r.said}” is said` : `“${r.content}”`;
    if (pick.none) return `I couldn’t find a shot ${r.said ? what : `that looks like ${what}`} on the main track${r.said ? '' : ' (the image model recognises things and places, not particular people)'}. Say its number instead, e.g. “${verb} shot 2”.`;
    if (pick.ask) return `More than one shot fits ${what}: ${pick.ask.map((i) => `${name(i)} (“${shots[i].main.name}”)`).join(', ')}. Which one? Say e.g. “${verb} ${name(pick.ask[0])}”.`;
    q[k] = { idx: pick.i + 1 }; log(`${what} → ${name(pick.i)}`);
  }
  const need = (ref, { whole = false } = {}) => {
    const i = resolve(ref, shots, ctx);
    if (i === WHOLE && whole) return i;
    if (i < 0) throw new Error(ref?.here || ref?.it || ref?.all ? 'Which clip? Select one, or say its number (“clip 3”)' : `There ${shots.length === 1 ? 'is only 1 shot' : `are ${shots.length} shots`} on the main track`);
    return i;
  };
  const remember = (i) => { if (i >= 0 && shots[i]) memo = { clipId: shots[i].main.id, at: Date.now() }; };
  return runAction(q, { p, shots, need, remember, log, confirm, F, plan, onPlan });
}

async function runAction(q, { p, shots, need, remember, log, confirm, F, plan, onPlan }) {
  const mainIds = () => shots.map((s) => s.main.id);
  switch (q.action) {
    case 'undo': {
      const last = store.undoStack.at(-1); if (!last) return 'There is nothing to undo.';
      store.undo(); memo = null; return `Undid “${last.label}”.`;
    }
    case 'remove': {
      const i = need(q.ref); const sc = shots[i];
      if (!(await confirm(`Remove ${name(i)} (“${sc.main.name}”)${sc.members.length ? ` and its ${sc.members.length} title(s)/overlay(s)` : ''}, and close the gap?`))) return 'Kept it.';
      const { deleteScene } = await import('../core/scenes.js');
      const tails = () => Object.values(store.project.clips).filter((c) => c.type === 'audio' || c.type === 'adjustment').map((c) => [c.id, c.duration]);
      const before = new Map(tails()); deleteScene(i); // one undo step; music that ran to the end is fitted inside it
      const fit = tails().some(([id, d]) => before.has(id) && Math.abs(before.get(id) - d) > 1e-3);
      memo = null;
      return `Removed ${name(i)} (“${sc.main.name}”) and closed the gap${fit ? '; the music now ends with the picture' : ''}.`;
    }
    case 'move': {
      const i = need(q.ref); let to;
      if (q.where === 'start') to = 0; else if (q.where === 'end') to = shots.length - 1;
      else { const j = need(q.ref2); to = q.where === 'after' ? (j >= i ? j : j + 1) : (j > i ? j - 1 : j); }
      if (to === i) return `${Name(i)} is already there.`;
      memo = { clipId: shots[i].main.id, at: Date.now() };
      moveScene(i, clamp(to, 0, shots.length - 1)); return `Moved ${name(i)} to position ${clamp(to, 0, shots.length - 1) + 1}.`;
    }
    case 'swap': { const i = need(q.ref), j = need(q.ref2); if (i === j) return 'That is the same shot.'; const [a, b] = i < j ? [i, j] : [j, i]; store.beginGesture('Swap shots'); moveScene(b, a); moveScene(a + 1, b); store.endGesture(); return `Swapped shots ${a + 1} and ${b + 1}.`; }
    case 'shorten': case 'lengthen': {
      const i = need(q.ref, { whole: true });
      if (i === WHOLE) return tightenAll(q, shots);
      remember(i);
      const c = shots[i].main, a = p.assets[c.assetId], d0 = c.duration;
      let nd = q.amount?.to ?? (q.amount?.by != null ? d0 + (q.action === 'shorten' ? -q.amount.by : q.amount.by) : d0 * (q.action === 'shorten' ? 0.7 : 1.3));
      nd = clamp(nd, 0.3, c.type === 'video' && a ? maxDuration(c, a) : 600);
      if (Math.abs(nd - d0) < 0.02) return `${Name(i)} can't get ${q.action === 'shorten' ? 'shorter' : 'longer'} (it is ${d0.toFixed(1)} s${c.type === 'video' ? ', the whole source' : ''}).`;
      const delta = nd - d0, end = clipEnd(c);
      let fit = 0;
      store.commit(q.action === 'shorten' ? 'Shorten shot' : 'Lengthen shot', (pp) => {
        const oldEnd = pictureEnd(pp), cl = pp.clips[c.id]; cl.duration = nd; cl.audio.fadeOut = Math.min(cl.audio.fadeOut, nd);
        for (const o of Object.values(pp.clips)) if (o.id !== c.id && o.start >= end - 0.05) o.start = Math.max(0, o.start + delta);
        for (const m of shots[i].members) { const mm = pp.clips[m.id]; if (mm && clipEnd(mm) > cl.start + nd) mm.duration = Math.max(0.2, cl.start + nd - mm.start); }
        fit = fitTails(pp, oldEnd);
      });
      return `${q.action === 'shorten' ? 'Shortened' : 'Lengthened'} ${name(i)} from ${d0.toFixed(1)} s to ${nd.toFixed(1)} s; the rest moved ${delta < 0 ? 'up' : 'along'}${fit ? ', and the music now ends with the picture' : ''}.`;
    }
    case 'speed': { const i = need(q.ref), c = shots[i].main; remember(i); if (c.type !== 'video') return 'Only video clips have a speed.'; ops.setClipSpeed(c, q.speed); return `${Name(i)} now plays at ${q.speed}×.`; }
    case 'mute': case 'unmute': {
      const i = need(q.ref, { whole: true }); remember(i);
      ops.setMuted(q.action === 'mute', i === WHOLE ? mainIds() : [shots[i].main.id]);
      return `${q.action === 'mute' ? 'Muted' : 'Unmuted'} ${i === WHOLE ? 'every shot' : name(i)}.`;
    }
    case 'louder': case 'quieter': {
      const i = need(q.ref, { whole: true }); remember(i); const ids = i === WHOLE ? mainIds() : [shots[i].main.id], d = q.action === 'louder' ? 6 : -6;
      store.commit(q.action === 'louder' ? 'Louder' : 'Quieter', (pp) => { for (const id of ids) { const c = pp.clips[id]; if (c?.props.volume) c.props.volume.v = clamp((c.props.volume.v || 0) + d, -60, 12); } });
      return i === WHOLE ? `Every shot ${d > 0 ? 'louder' : 'quieter'} by 6 dB.` : `${Name(i)} volume ${(store.project.clips[ids[0]].props.volume.v > 0 ? '+' : '')}${store.project.clips[ids[0]].props.volume.v} dB.`;
    }
    case 'duplicate': { const i = need(q.ref); remember(i); duplicateScene(i); return `Duplicated ${name(i)} right after itself.`; }
    case 'goto': { const i = need(q.ref); remember(i); store.setTime(shots[i].start); return `Playhead on ${name(i)} (${shots[i].start.toFixed(1)} s).`; }
    case 'select': { const i = need(q.ref); remember(i); store.select([shots[i].main.id]); store.setTime(shots[i].start); return `Selected ${name(i)}.`; }
    // ── v2.8 ──
    case 'look': {
      const i = need(q.ref, { whole: true }); remember(i);
      const ids = (i === WHOLE ? shots : [shots[i]]).map((s) => s.main.id).filter((id) => p.clips[id]?.type !== 'audio');
      let n = 0; store.commit(q.look === 'reset' ? 'Remove looks' : `Look: ${LOOK_NAMES[q.look]}`, (pp) => { n = applyLook(pp, ids, q.look, q.only); });
      const who = i === WHOLE ? `all ${ids.length} shots` : name(i);
      if (q.look === 'reset') return n ? `Removed ${q.only ? LOOK_NAMES[q.only] : 'the looks and effects'} from ${who}.` : `${who[0].toUpperCase() + who.slice(1)} had nothing to remove.`;
      return `${LOOK_DONE[q.look]} ${who}.`;
    }
    case 'text': {
      const i = need(q.ref); remember(i); const sc = shots[i];
      const tx = [sc.main, ...sc.members].filter((c) => c.type === 'text');
      if (!tx.length) return `${Name(i)} has no text on it. Select the shot and use T (Text) to add a title, or ask “add an intro”.`;
      store.commit('Change text', (pp) => { pp.clips[tx[0].id].text.content = q.value; });
      return `The text on ${name(i)} now says “${q.value}”${tx.length > 1 ? ` (it has ${tx.length} texts; I changed the first)` : ''}.`;
    }
    case 'fade': {
      let i = need(q.ref, { whole: true }); if (i === WHOLE) i = q.which === 'in' ? 0 : shots.length - 1; remember(i);
      const c = shots[i].main;
      store.beginGesture(q.which === 'in' ? 'Fade in' : 'Fade out');
      ops.setAnim(q.which === 'in' ? 'animIn' : 'animOut', 'fade', [c.id]); ops.setFade(q.which, 1, [c.id]);
      store.endGesture();
      return `${Name(i)} now fades ${q.which}${p.clips[c.id] && clipHasAudio(p, c) ? ' (picture and sound)' : ''}.`;
    }
    case 'cutRange': {
      const pe = pictureEnd(p), end = Math.max(pe, ...Object.values(p.clips).map(clipEnd), 0);
      let a = q.range.a, b = q.range.b; if (q.range.fromEnd != null) { a = pe - q.range.fromEnd; b = pe; }
      a = Math.max(0, a); b = Math.min(b, end); if (!(b - a > 0.05)) return `There is nothing between ${fmt(Math.max(0, a))} and ${fmt(Math.max(0, b))} (the video is ${pe.toFixed(1)} s).`;
      if (!(await confirm(`Cut ${fmt(a)}–${fmt(b)} (${(b - a).toFixed(1)} s) out of the video and close the gap?`))) return 'Kept it.';
      memo = null;
      store.commit('Cut a range', (pp) => { const oldEnd = pictureEnd(pp); rippleCut(pp, a, b); fitTails(pp, oldEnd); });
      return `Cut ${fmt(a)}–${fmt(b)} out (${(b - a).toFixed(1)} s); everything after it moved up.`;
    }
    case 'speedRange': {
      const pe = pictureEnd(p); let a = q.range.a, b = q.range.b; if (q.range.fromEnd != null) { a = pe - q.range.fromEnd; b = pe; }
      const { respeedRanges } = await import('./tutorial.js');
      const hit = shots.filter((s) => s.main.type === 'video' && s.end > a + 0.05 && s.start < b - 0.05).reverse();
      if (!hit.length) return `There is no video between ${fmt(a)} and ${fmt(b)} to change the speed of.`;
      let saved = 0;
      store.commit(q.speed > 1 ? 'Speed up a range' : 'Slow down a range', (pp) => {
        const oldEnd = pictureEnd(pp);
        for (const s of hit) { const c = pp.clips[s.main.id]; if (!c) continue; const rate = Math.max(0.01, c.props.speed.v); const sa = c.in + (Math.max(a, c.start) - c.start) * rate, sb = c.in + (Math.min(b, clipEnd(c)) - c.start) * rate; saved += respeedRanges(pp, c.id, [[sa, sb]], q.speed * rate, { mute: q.speed > 2, badge: false }); }
        fitTails(pp, oldEnd);
      });
      if (!saved) return `That stretch is too short to change (it needs at least half a second of video).`;
      return `${fmt(a)}–${fmt(b)} now plays at ${q.speed}× (the video is ${Math.abs(saved).toFixed(1)} s ${saved > 0 ? 'shorter' : 'longer'}).`;
    }
    case 'fillers': {
      const words = await F.transcriptWords({ log }), rs = F.fillerRanges(words, { ums: q.ums, pauses: q.pauses });
      const what = q.ums && q.pauses ? 'ums and long pauses' : q.ums ? 'ums and uhs' : 'long pauses';
      if (!rs.length) return `No ${what} found in what is said.`;
      const total = rs.reduce((s, [a, b]) => s + b - a, 0);
      if (!(await confirm(`Cut ${rs.length} bit(s) of ${what} (${total.toFixed(1)} s in all)?`))) return 'Kept them.';
      store.commit(`Cut ${what}`, (pp) => { const oldEnd = pictureEnd(pp); for (const [a, b] of [...rs].reverse()) rippleCut(pp, a, b); fitTails(pp, oldEnd); });
      memo = null; return `Cut ${rs.length} bit(s) of ${what}, ${total.toFixed(1)} s in all. The video is now ${pictureEnd(store.project).toFixed(1)} s.`;
    }
    case 'cutSaidSide': {
      const words = await F.transcriptWords({ log }), hits = F.findPhrase(words, q.phrase), pe = pictureEnd(p);
      if (!hits.length) return `I couldn’t find “${q.phrase}” in what is said.`;
      if (hits.length > 1) return `“${q.phrase}” is said ${hits.length} times (at ${hits.slice(0, 4).map((x) => fmt(x.start)).join(', ')}). Which one? Say e.g. “cut from ${fmt(hits[0].sentEnd + 0.2)} to ${fmt(pe)}”.`;
      const h0 = hits[0], [a, b] = q.side === 'after' ? [h0.sentEnd + 0.2, pe] : [0, Math.max(0, h0.sentStart - 0.1)];
      if (b - a < 0.1) return `There is nothing ${q.side} that.`;
      if (!(await confirm(`Cut everything ${q.side} “${h0.text.slice(0, 80)}” (${fmt(a)}–${fmt(b)}, ${(b - a).toFixed(1)} s)?`))) return 'Kept it.';
      store.commit(`Cut everything ${q.side} a line`, (pp) => { const oldEnd = pictureEnd(pp); rippleCut(pp, a, b); fitTails(pp, oldEnd); });
      memo = null; return `Cut ${fmt(a)}–${fmt(b)} (${(b - a).toFixed(1)} s), everything ${q.side} “${h0.text.slice(0, 60)}”.`;
    }
    case 'keepAbout': {
      const words = await F.transcriptWords({ log }), pe = pictureEnd(p), { cut, kept } = F.keepAboutRanges(words, q.topic, pe);
      if (!kept.length) return `Nothing said mentions “${q.topic}”, so I changed nothing (I match the words that are said, not their meaning).`;
      if (!cut.length) return `Everything already is about “${q.topic}”.`;
      const len = (rs) => rs.reduce((s, [a, b]) => s + Math.min(b, pe) - a, 0);
      if (!(await confirm(`Keep the ${kept.length} part(s) that mention “${q.topic}” (${len(kept).toFixed(1)} s) and cut the rest (${len(cut).toFixed(1)} s)?`))) return 'Kept everything.';
      store.commit(`Keep only “${q.topic}”`, (pp) => { const oldEnd = pictureEnd(pp); for (const [a, b] of [...cut].reverse()) rippleCut(pp, a, b); fitTails(pp, oldEnd); });
      memo = null; return `Kept ${kept.length} part(s) about “${q.topic}” (${len(kept).toFixed(1)} s) and cut ${len(cut).toFixed(1)} s.`;
    }
    case 'useOnly': case 'dontUse': return chooseFootage(q, { p, shots, log, confirm, F, plan, onPlan });
    case 'broll': return addBroll(log);
    case 'syncMusic': return syncMusic(log);
    case 'best': return bestScenes(q.keep, log);
    case 'unusable': return removeUnusable(confirm, log);
    case 'ending': case 'intro': {
      const brain = await import('./editorBrain.js'); const style = q.style === 'cinematic' ? 'cinematic' : brain.state.style || brain.suggestStyle();
      const ids = q.action === 'ending' ? ['endCard', 'introOutro'] : ['intro'];
      const notes = []; await brain.polish(style, new Set(ids), { log: (m) => notes.push(m), words: q.action === 'intro' ? [store.project.name] : [] });
      return notes.filter((n) => n.includes('↳')).map((n) => n.split('\n')[0]).join(' · ') || (q.action === 'ending' ? 'Added an end card and a fade out.' : 'Added an opening title.');
    }
  }
  return null;
}

// ── v2.8 helpers ─────────────────────────────────────────────────────
const LOOK_NAMES = { warmer: 'warmer colour', cooler: 'cooler colour', brighter: 'brightness', darker: 'darkness', saturate: 'more colour', desaturate: 'less colour', contrast: 'contrast', bw: 'black and white', sepia: 'sepia', vintage: 'vintage', blur: 'blur', zoom: 'slow zoom', zoomOut: 'slow zoom out', sharpen: 'sharpening' };
const LOOK_DONE = { warmer: 'Warmed up', cooler: 'Cooled down', brighter: 'Brightened', darker: 'Darkened', saturate: 'More colour on', desaturate: 'Less colour on', contrast: 'More contrast on', bw: 'Black and white on', sepia: 'Sepia on', vintage: 'Vintage look on', blur: 'Blurred', zoom: 'A slow zoom in on', zoomOut: 'A slow zoom out on', sharpen: 'Sharpened' };
const COLOR_STEP = { warmer: ['temperature', 20], cooler: ['temperature', -20], brighter: ['brightness', 12], darker: ['brightness', -12], saturate: ['saturation', 25], desaturate: ['saturation', -25], contrast: ['contrast', 15] };
const FX_LOOK = { bw: ['bwFx'], sepia: ['sepiaFx'], vintage: ['vintageFx'], blur: ['gaussianBlur'], zoom: ['slowZoom', { amount: 15 }], zoomOut: ['slowZoom', { amount: -15 }], sharpen: ['sharpen'] };
/** Apply a look to clips (pure on p; inside a commit). look 'reset' removes looks (all, or `only` one). Returns clips changed. */
export function applyLook(p, ids, look, only = null) {
  let n = 0;
  for (const id of ids) {
    const c = p.clips[id]; if (!c?.effects) continue;
    if (look === 'reset') {
      const before = c.effects.length; const types = only ? (FX_LOOK[only] ? [FX_LOOK[only][0]] : []) : Object.values(FX_LOOK).map((x) => x[0]);
      c.effects = c.effects.filter((f) => !types.includes(f.type));
      let changed = c.effects.length !== before;
      const col = c.effects.find((f) => f.type === 'color');
      if (col && (!only || COLOR_STEP[only])) for (const k of only ? [COLOR_STEP[only][0]] : Object.keys(col.params)) { const d = EFFECT_DEFS.color.params[k]; if (d && col.params[k] && col.params[k].v !== d.def) { col.params[k].v = d.def; changed = true; } }
      if (changed) n++; continue;
    }
    if (COLOR_STEP[look]) {
      const [k, d] = COLOR_STEP[look], def = EFFECT_DEFS.color.params[k];
      let fx = c.effects.find((f) => f.type === 'color'); if (!fx) { fx = newEffect('color'); c.effects.push(fx); }
      fx.enabled = true; fx.params[k].v = clamp((fx.params[k].v ?? def.def) + d, def.min, def.max); n++;
    } else if (FX_LOOK[look]) {
      const [type, params] = FX_LOOK[look];
      let fx = c.effects.find((f) => f.type === type); if (!fx) { fx = newEffect(type); c.effects.push(fx); }
      fx.enabled = true; if (params) for (const [k, v] of Object.entries(params)) if (fx.params[k]) fx.params[k].v = v; n++;
    }
  }
  return n;
}
/** Ripple-delete [a, b) on every unlocked track (pure on p). Music, adjustment layers and texts that run across the
 *  whole range get shorter instead of being split, so the music keeps playing without a jump. */
export function rippleCut(p, a, b) {
  const len = b - a, locked = new Set(p.tracks.filter((t) => t.locked).map((t) => t.id));
  for (const c of Object.values(p.clips)) {
    if (locked.has(c.trackId)) continue;
    const e = clipEnd(c); if (e <= a + 1e-3 || c.start >= b - 1e-3) continue;
    if (c.start < a - 1e-3 && e > b + 1e-3 && ((c.type === 'audio' && !c.linkId) || c.type === 'adjustment' || c.type === 'text')) { c.duration -= len; continue; }
    let mid = c;
    if (c.start < a - 1e-3) mid = ops.splitClipAt(p, c, a); if (!mid) continue;
    if (clipEnd(mid) > b + 1e-3) {
      const r = ops.splitClipAt(p, mid, b);
      if (r && mid === c) { delete p.clips[r.id]; r.id = c.id; p.clips[c.id] = r; continue; } // the part after the cut keeps the clip's id
    }
    delete p.clips[mid.id];
  }
  for (const c of Object.values(p.clips)) if (!locked.has(c.trackId) && c.start >= b - 1e-3) c.start = Math.max(0, c.start - len);
  if (p.markers) p.markers = p.markers.filter((m) => m.time < a || m.time >= b).map((m) => (m.time >= b ? { ...m, time: m.time - len } : m));
}
/** Shorten / lengthen the whole video: every shot (with its titles) scaled by the same factor, in place. */
function tightenAll(q, shots) {
  if (!shots.length) return 'There are no shots on the main track.';
  const T = shots.at(-1).end - shots[0].start;
  let f = q.amount?.to != null ? q.amount.to / T : q.amount?.by != null ? (T + (q.action === 'shorten' ? -q.amount.by : q.amount.by)) / T : q.action === 'shorten' ? 0.8 : 1.2;
  f = clamp(f, 0.2, 3);
  if (Math.abs(f - 1) < 0.01) return `The video is already ${T.toFixed(1)} s.`;
  const pe0 = pictureEnd(store.project);
  store.commit(q.action === 'shorten' ? 'Shorten the video' : 'Lengthen the video', (pp) => {
    const oldEnd = pictureEnd(pp), segs = []; let t = shots[0].start;
    for (const s of shots) { // new length of every shot (a video can't get longer than its source)
      const c = pp.clips[s.main.id]; if (!c) continue; const a = pp.assets[c.assetId];
      const nd = clamp(c.duration * f, 0.5, c.type === 'video' && a ? maxDuration(c, a) : 600);
      segs.push({ o0: c.start, o1: clipEnd(c), n0: t, k: nd / c.duration }); c.start = t; c.duration = nd; c.audio.fadeOut = Math.min(c.audio.fadeOut, nd); t += nd;
    }
    const last = segs.at(-1), map = (x) => { // old time → new time, along the shots
      if (x <= segs[0].o0) return x;
      for (const g of segs) if (x <= g.o1 + 1e-6) return g.n0 + (Math.max(x, g.o0) - g.o0) * g.k;
      return x - last.o1 + last.n0 + (last.o1 - last.o0) * last.k;
    };
    const mainIds = new Set(shots.map((s) => s.main.id));
    for (const c of Object.values(pp.clips)) {
      if (mainIds.has(c.id)) continue;
      const s0 = map(c.start);
      if (c.type === 'audio' && !c.linkId) { c.start = s0; continue; } // music keeps its speed; fitted below
      c.duration = Math.max(0.2, map(clipEnd(c)) - s0); c.start = s0;
    }
    if (pp.markers) for (const m of pp.markers) m.time = map(m.time);
    fitTails(pp, oldEnd);
  });
  return `${q.action === 'shorten' ? 'Shortened' : 'Lengthened'} the whole video from ${pe0.toFixed(1)} s to ${pictureEnd(store.project).toFixed(1)} s (every shot by the same share, with its titles and overlays${q.action === 'lengthen' ? '; videos can’t get longer than their source' : ''}).`;
}
/** "the part where she says hello" → cut that sentence out. */
async function cutSaid(phrase, F, { log, confirm }) {
  const hits = await F.saidFinder(phrase, { log });
  if (!hits.length) return `I couldn’t find “${phrase}” in what is said on the timeline.`;
  if (hits.length > 1) return `“${phrase}” is said ${hits.length} times: ${hits.slice(0, 4).map((x) => `${fmt(x.sentStart)} “${x.text.slice(0, 60)}”`).join('; ')}. Which one? Say e.g. “cut from ${fmt(Math.max(0, hits[0].sentStart - 0.1))} to ${fmt(hits[0].sentEnd + 0.15)}”.`;
  const h = hits[0], a = Math.max(0, h.sentStart - 0.1), b = h.sentEnd + 0.15;
  if (!(await confirm(`Cut “${h.text.slice(0, 120)}” (${fmt(a)}–${fmt(b)}) out of the video?`))) return 'Kept it.';
  store.commit('Cut what was said', (pp) => { const oldEnd = pictureEnd(pp); rippleCut(pp, a, b); fitTails(pp, oldEnd); });
  memo = null;
  return `Cut “${h.text.slice(0, 80)}” (${fmt(a)}–${fmt(b)}, ${(b - a).toFixed(1)} s).`;
}
/** "use only the wedding clips" / "don't use the beach shots": on the plan's media list when a plan is waiting, else on the timeline. */
async function chooseFootage(q, { p, shots, log, confirm, F, plan, onPlan }) {
  if (plan?.media) {
    const { scoreMedia } = await import('./mediaPick.js');
    const r = await scoreMedia(q.topic, { onStatus: log });
    for (const it of plan.media.items) {
      if (it.kind === 'audio') continue;
      const x = r.items.find((y) => y.id === it.id); if (!x) continue;
      const hit = x.use && x.fits;
      if (q.action === 'useOnly') { it.use = hit; it.why = hit ? x.why : `not “${q.topic}”`; } else if (hit) { it.use = false; it.why = `you said not to use “${q.topic}”`; }
    }
    onPlan(plan);
    const u = plan.media.items.filter((x) => x.use).length;
    return `Updated the plan’s media: will use ${u}, will skip ${plan.media.items.length - u}. Check the list, then approve.`;
  }
  if (!shots.length) return 'There are no shots on the timeline yet.';
  const hits = new Set(F.matching(await F.contentFinder(q.topic, shots, { log, p })));
  const drop = shots.map((s, i) => i).filter((i) => (q.action === 'useOnly' ? !hits.has(i) : hits.has(i)));
  if (!hits.size) return `None of the shots look like “${q.topic}”${q.action === 'useOnly' ? ', so I changed nothing' : ''} (the image model recognises things and places, not particular people).`;
  if (!drop.length) return q.action === 'useOnly' ? `Every shot already matches “${q.topic}”.` : 'Nothing to remove.';
  if (drop.length === shots.length) return `That would remove every shot, so I changed nothing.`;
  if (!(await confirm(`Remove ${drop.length} shot(s) ${q.action === 'useOnly' ? `that don’t look like “${q.topic}”` : `that look like “${q.topic}”`}: ${drop.map((i) => `${i + 1} (${shots[i].main.name})`).join(', ')}?`))) return 'Kept them.';
  const { deleteScene } = await import('../core/scenes.js'); const oldEnd = pictureEnd(store.project);
  store.beginGesture(q.action === 'useOnly' ? `Use only ${q.topic}` : `Don’t use ${q.topic}`); for (const i of [...drop].reverse()) deleteScene(i); store.commit('Fit music to the new length', (pp) => fitTails(pp, oldEnd)); store.endGesture();
  memo = null;
  return `Removed ${drop.length} shot(s): ${drop.map((i) => i + 1).join(', ')}. ${shots.length - drop.length} left.`;
}

// ── bigger co-pilot jobs ─────────────────────────────────────────────
/** The media report, made (again) when files were added since. */
export async function ensureReport(log = () => {}) {
  const p = store.project, rep = p.mediaReport, ids = Object.values(p.assets).filter((a) => !a.internal).map((a) => a.id);
  if (rep && ids.every((id) => rep.items.some((x) => x.id === id))) return rep;
  const { analyzeMedia } = await import('./mediaReport.js');
  return analyzeMedia(null, { onProgress: (f, m) => m && log(m) });
}
/** Put unused videos (B-roll) over the longest shots as 2–3 s cutaways, on a track above the storyline. */
export async function addBroll(log = () => {}) {
  const p = store.project, main = mainTrack(p); if (!main) throw new Error('Put some clips on the timeline first');
  const used = new Set(Object.values(p.clips).map((c) => c.assetId)), shots = trackClips(p, main.id).filter((c) => c.duration >= 3);
  const rep = p.mediaReport; const role = (id) => rep?.items.find((x) => x.id === id)?.role;
  const pool = Object.values(p.assets).filter((a) => !a.internal && a.kind === 'video' && (!used.has(a.id) || role(a.id) === 'broll')).sort((a, b) => (role(b.id) === 'broll') - (role(a.id) === 'broll'));
  if (!pool.length) return 'No unused videos to use as B-roll. Import more footage (or mark clips as B-roll in the analysis).';
  if (!shots.length) return 'The shots are too short for cutaways (they need 3 s or more).';
  const targets = [...shots].sort((a, b) => b.duration - a.duration).slice(0, Math.min(pool.length * 2, 6));
  let n = 0;
  store.commit('Add B-roll cutaways', (pp) => {
    targets.forEach((s, i) => {
      const a = pool[i % pool.length], len = clamp(s.duration * 0.4, 2, 3.2), at = s.start + (s.duration - len) / 2;
      const src = a.videoAnalysis?.shots?.length ? [...a.videoAnalysis.shots].sort((x, y) => y.score - x.score)[i % a.videoAnalysis.shots.length].s : 0;
      const tr = ops.overlayTrack(pp, at, len, 'video');
      const ids = ops._addAssetClip(pp, a, tr.id, at, { duration: Math.min(len, Math.max(0.5, (a.duration || len) - src)), in: src });
      for (const id of ids) { const c = pp.clips[id]; if (c?.type === 'video') { c.audio.muted = true; c.transitionIn = { type: 'dissolve', duration: 0.3 }; c.broll = true; n++; } else if (c) delete pp.clips[id]; }
    });
  });
  log(`B-roll: ${n} cutaway(s)`);
  return `Added ${n} B-roll cutaway${n === 1 ? '' : 's'} (muted, with dissolves) over the longest shots.`;
}
/** Fit the music to the video: start it with the picture, cut or loop it to the length, fade the end, cut on its beats. */
export async function syncMusic(log = () => {}) {
  const p = store.project, total = Math.max(...Object.values(p.clips).filter((c) => c.type !== 'audio').map(clipEnd), 0);
  const music = Object.values(p.clips).filter((c) => c.type === 'audio' && !p.assets[c.assetId]?.sfx).sort((a, b) => b.duration - a.duration)[0];
  if (!music) return 'There is no music on the timeline yet (add an MP3 or ask for music).';
  if (!(total > 0)) return 'There is no video to fit the music to.';
  store.commit('Line the music up with the video', (pp) => { const m = pp.clips[music.id]; m.start = 0; });
  let how = '';
  try { const AT = await import('./audiotools.js'); await AT.remixMusic(music.id, total, { log }); how = 'cut or looped on whole bars'; }
  catch (e) { store.commit('Fit the music to the video', (pp) => { const m = pp.clips[music.id]; m.duration = Math.min(m.duration, total); }); how = 'trimmed'; log(e.message); }
  store.commit('Fade out the music', (pp) => { const m = pp.clips[music.id]; if (m) { m.audio.fadeOut = Math.min(2.5, m.duration / 3); m.audio.fadeIn = Math.max(m.audio.fadeIn || 0, 0.3); } });
  let beats = '';
  try { const AI = await import('./ai.js'); await AI.detectBeats(music.assetId, { log }); AI.snapCutsToBeats(); beats = ', and the cuts now land on its beats'; } catch { /* no clear beat */ }
  return `The music starts with the video and is ${how} to ${total.toFixed(1)} s, with a fade at the end${beats}.`;
}
/** A new timeline "Best scenes" with the highest-scoring shots of every video, in recording order. */
export async function bestScenes(keep = true, log = () => {}) {
  const rep = await ensureReport(log);
  const vids = Object.values(store.project.assets).filter((a) => a.kind === 'video' && a.videoAnalysis?.shots?.length && !rep.items.find((x) => x.id === a.id)?.flags.includes('duplicate'));
  const picks = vids.flatMap((a) => a.videoAnalysis.shots.filter((s) => s.e - s.s >= 0.8).map((s) => ({ a, s: s.s, e: Math.min(s.e, s.s + 5), score: s.score }))).sort((x, y) => y.score - x.score).slice(0, 10);
  if (!picks.length) return 'No video scenes found yet: import some footage first.';
  const lines = picks.map((q, i) => `${i + 1}. ${q.a.name} ${q.s.toFixed(1)}–${q.e.toFixed(1)} s`);
  if (!keep) return `Best scenes:\n${lines.join('\n')}\nSay “keep the best scenes” to make a timeline of them.`;
  const T = await import('../core/timelines.js'); const id = T.newTimeline({ name: 'Best scenes' }); T.openTimeline(id);
  store.commit('Best scenes', (pp) => {
    const main = mainTrack(pp); let t = 0;
    for (const q of picks.sort((x, y) => (x.a.createdAt || 0) - (y.a.createdAt || 0) || x.s - y.s)) { const ids = ops._addAssetClip(pp, q.a, main.id, t, { in: q.s, duration: q.e - q.s }); const c = pp.clips[ids[0]]; if (c && t > 0) c.transitionIn = { type: 'dissolve', duration: 0.4 }; t += q.e - q.s; }
  });
  return `Made a “Best scenes” timeline with the ${picks.length} strongest moments (motion, sharpness and exposure):\n${lines.join('\n')}`;
}
/** Remove shots that are mostly black, blurry, or a duplicate of another shot (rules from the media report). */
export async function removeUnusable(confirm = async () => true, log = () => {}) {
  const rep = await ensureReport(log);
  const shots = scenesOf(store.project), bad = [];
  const over = (rng, a, b) => rng.reduce((s, [x, y]) => s + Math.max(0, Math.min(y, b) - Math.max(x, a)), 0);
  const seenAssets = new Set();
  shots.forEach((sc, i) => {
    const c = sc.main, it = rep.items.find((x) => x.id === c.assetId); if (!it || c.type !== 'video') return;
    const a = c.in, b = c.in + c.duration * Math.abs(c.props.speed.v || 1), len = Math.max(0.01, b - a);
    const why = over(it.black || [], a, b) / len > 0.6 ? 'black' : over(it.blurry || [], a, b) / len > 0.6 ? 'blurry' : it.dupOf && seenAssets.has(it.dupOf) ? 'duplicate' : null;
    seenAssets.add(c.assetId); if (why) bad.push([i, why]);
  });
  if (!bad.length) return 'Every shot passed: nothing mostly black, blurry or duplicated.';
  if (!(await confirm(`Remove ${bad.length} shot(s): ${bad.map(([i, w]) => `shot ${i + 1} (${w})`).join(', ')}?`))) return 'Kept them.';
  const { deleteScene } = await import('../core/scenes.js');
  const oldEnd = pictureEnd(store.project);
  store.beginGesture('Remove unusable shots'); for (const [i] of [...bad].sort((x, y) => y[0] - x[0])) deleteScene(i); store.commit('Fit music to the new length', (pp) => fitTails(pp, oldEnd)); store.endGesture();
  return `Removed ${bad.length} unusable shot(s): ${bad.map(([i, w]) => `${i + 1} (${w})`).join(', ')}.`;
}
