// 🧭 Timeline co-pilot (v2.7): understands which clip you mean and edits it.
// "the third clip", "clip 2", "the last clip", "this clip" (selected, else under the playhead), "the intro" / "opening"
// (first shot), "the ending" / "outro" (last shot). Shots are the clips of the main storyline (bottom video track),
// moved together with their titles and overlays (core/scenes.js). Everything is an ordinary undoable edit; removing
// asks first. copilotParse is pure (tested); copilotRun does the edit and returns what it did, or null when the
// request is not about clips (the agent then tries its other skills).
import { store } from '../core/store.js';
import { clamp } from '../core/util.js';
import { trackClips, clipEnd, maxDuration } from '../core/model.js';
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
  if (/\b(this|that|selected|current)\s+(clip|shot|scene|one|photo|video)\b|\bthe selection\b|\bit\b/.test(t)) return { here: true };
  return null;
}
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
  const t = ` ${String(text || '').toLowerCase().replace(/[“”"']/g, '').replace(/\s+/g, ' ').trim()} `;
  if (/\b(add|more|extra|insert)\b.*\bb-?\s?roll\b|\bb-?\s?roll\b.*\b(more|add)\b/.test(t)) return { action: 'broll' };
  if (/\b(sync|synchroni[sz]e|match|fit|align)\b.*\b(mp3|music|song|track|audio|beat)\b.*\b(with|to)\b.*\b(video|clips?|edit|timeline|length)\b|\bfit the (music|song) to the video\b/.test(t)) return { action: 'syncMusic' };
  if (/\b(best|top|strongest|most interesting)\b.*\b(scenes?|shots?|moments?|parts?)\b/.test(t) && /\b(find|show|pick|keep|use|get|select|make)\b/.test(t)) return { action: 'best', keep: /\bkeep|use|make\b/.test(t) };
  if (/\b(remove|delete|drop|cut|get rid of)\b.*\b(unusable|bad|blurry|blurred|black|dark|duplicate|repeated|repetitive|useless|shaky) (shots?|clips?|scenes?|parts?|footage)\b/.test(t)) return { action: 'unusable' };
  if (/\b(add|make|create|give( it)?)\b.*\b(cinematic|professional|nice|better|strong|proper)?\s*(ending|end card|outro|closing)\b/.test(t) && !clipRef(t.replace(/\b(ending|outro)\b/, ''))?.idx) return { action: 'ending', style: (t.match(/\b(cinematic|professional|fun|elegant)\b/) || [])[1] || null };
  if (/\b(add|make|create)\b.*\b(engaging|strong|catchy|better|cinematic)?\s*(intro(duction)?|opening( title)?|hook)\b/.test(t) && !/\b(shorten|trim|cut|remove|delete|move)\b/.test(t)) return { action: 'intro' };
  const ref = clipRef(t); if (!ref) return null;
  const amount = amountOf(t);
  if (/\b(remove|delete|drop|cut out|get rid of|tanggalin|alisin|burahin)\b/.test(t)) return { action: 'remove', ref };
  if ((/\bswap\b|\bswitch\b|\bexchange\b/.test(t)) && /\band\b|\bwith\b/.test(t)) { const [a, b] = t.split(/\band\b|\bwith\b/); const r1 = clipRef(a), r2 = clipRef(b); if (r1 && r2) return { action: 'swap', ref: r1, ref2: r2 }; }
  let m;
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
export function resolve(ref, shots, { selectedId = null, time = 0 } = {}) {
  if (!ref || !shots.length) return -1;
  if (ref.here) {
    let i = selectedId ? shots.findIndex((s) => s.id === selectedId || s.members.some((m) => m.id === selectedId)) : -1;
    if (i < 0) i = shots.findIndex((s) => time >= s.start && time < s.end);
    return i;
  }
  if (ref.last) return shots.length - ref.last;
  return ref.idx >= 1 && ref.idx <= shots.length ? ref.idx - 1 : -1;
}

const name = (i) => `shot ${i + 1}`;
/** Where the picture ends (music and adjustment layers don't count). */
export const pictureEnd = (p) => Object.values(p.clips).reduce((m, c) => (c.type === 'audio' || c.type === 'adjustment' ? m : Math.max(m, clipEnd(c))), 0);
/**
 * After the edit got shorter: music, sound and adjustment layers that ran to the old end of the picture end with it
 * now (audio fades out), so the video doesn't end on black with music playing. Pure on p; returns how many changed.
 */
export function fitTails(p, oldEnd) {
  const ne = pictureEnd(p); if (!(ne > 0) || ne >= oldEnd - 0.05) return 0;
  let n = 0;
  for (const c of Object.values(p.clips)) {
    if ((c.type !== 'audio' && c.type !== 'adjustment') || c.start >= ne - 0.05 || clipEnd(c) <= ne + 0.05 || clipEnd(c) < oldEnd - 0.05) continue;
    c.duration = ne - c.start; n++;
    if (c.audio) c.audio.fadeOut = Math.min(Math.max(c.audio.fadeOut || 0, 1.5), c.duration);
  }
  return n;
}
/** Run a co-pilot request. Returns a sentence about what was done, or null if it was not a clip request. */
export async function copilotRun(text, { log = () => {}, confirm = async () => true } = {}) {
  const q = copilotParse(text); if (!q) return null;
  const p = store.project, shots = scenesOf(p), ctx = { selectedId: store.primaryClip?.id || null, time: store.ui.time };
  const need = (ref) => { const i = resolve(ref, shots, ctx); if (i < 0) throw new Error(ref?.here ? 'Select a clip (or put the playhead on one) first' : `There ${shots.length === 1 ? 'is only 1 shot' : `are ${shots.length} shots`} on the main track`); return i; };
  switch (q.action) {
    case 'remove': {
      const i = need(q.ref); const sc = shots[i];
      if (!(await confirm(`Remove ${name(i)} (“${sc.main.name}”)${sc.members.length ? ` and its ${sc.members.length} title(s)/overlay(s)` : ''}, and close the gap?`))) return 'Kept it.';
      const { deleteScene } = await import('../core/scenes.js'); const oldEnd = pictureEnd(store.project);
      store.beginGesture('Remove shot'); deleteScene(i); let fit = 0; store.commit('Fit music to the new length', (pp) => { fit = fitTails(pp, oldEnd); }); store.endGesture();
      return `Removed ${name(i)} (“${sc.main.name}”) and closed the gap${fit ? '; the music now ends with the picture' : ''}.`;
    }
    case 'move': {
      const i = need(q.ref); let to;
      if (q.where === 'start') to = 0; else if (q.where === 'end') to = shots.length - 1;
      else { const j = need(q.ref2); to = q.where === 'after' ? (j >= i ? j : j + 1) : (j > i ? j - 1 : j); }
      if (to === i) return `${name(i)} is already there.`;
      moveScene(i, clamp(to, 0, shots.length - 1)); return `Moved ${name(i)} to position ${clamp(to, 0, shots.length - 1) + 1}.`;
    }
    case 'swap': { const i = need(q.ref), j = need(q.ref2); if (i === j) return 'That is the same shot.'; const [a, b] = i < j ? [i, j] : [j, i]; store.beginGesture('Swap shots'); moveScene(b, a); moveScene(a + 1, b); store.endGesture(); return `Swapped shots ${a + 1} and ${b + 1}.`; }
    case 'shorten': case 'lengthen': {
      const i = need(q.ref), c = shots[i].main, a = p.assets[c.assetId], d0 = c.duration;
      let nd = q.amount?.to ?? (q.amount?.by != null ? d0 + (q.action === 'shorten' ? -q.amount.by : q.amount.by) : d0 * (q.action === 'shorten' ? 0.7 : 1.3));
      nd = clamp(nd, 0.3, c.type === 'video' && a ? maxDuration(c, a) : 600);
      if (Math.abs(nd - d0) < 0.02) return `${name(i)} can't get ${q.action === 'shorten' ? 'shorter' : 'longer'} (it is ${d0.toFixed(1)} s${c.type === 'video' ? ', the whole source' : ''}).`;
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
    case 'speed': { const i = need(q.ref), c = shots[i].main; if (c.type !== 'video') return 'Only video clips have a speed.'; ops.setClipSpeed(c, q.speed); return `${name(i)} now plays at ${q.speed}×.`; }
    case 'mute': case 'unmute': { const i = need(q.ref); ops.setMuted(q.action === 'mute', [shots[i].main.id]); return `${q.action === 'mute' ? 'Muted' : 'Unmuted'} ${name(i)}.`; }
    case 'louder': case 'quieter': { const i = need(q.ref), c = shots[i].main; const v = clamp((c.props.volume.v || 0) + (q.action === 'louder' ? 6 : -6), -60, 12); ops.setVolume(v, [c.id], q.action === 'louder' ? 'Louder' : 'Quieter'); return `${name(i)} volume ${v > 0 ? '+' : ''}${v} dB.`; }
    case 'duplicate': { const i = need(q.ref); duplicateScene(i); return `Duplicated ${name(i)} right after itself.`; }
    case 'goto': { const i = need(q.ref); store.setTime(shots[i].start); return `Playhead on ${name(i)} (${shots[i].start.toFixed(1)} s).`; }
    case 'select': { const i = need(q.ref); store.select([shots[i].main.id]); store.setTime(shots[i].start); return `Selected ${name(i)}.`; }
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
