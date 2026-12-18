// AI Editor › professional editing skills and style recipes.
// Each skill is one thing a professional editor does to a timeline (pace, transitions on scene changes,
// Ken Burns on photos, punch-ins on jump cuts, a grade, titles, end card, audio fades…), written as plain
// rules that run on this device. Every skill explains WHY it does what it does, so the editor can teach.
// Everything it adds is normal, editable timeline data and is marked `ai: true` so it can be removed again.
import { uid, clamp, hash } from '../core/util.js';
import { P, addKey } from '../core/keyframes.js';
import { newClip, newEffect, trackClips, projectDuration } from '../core/model.js';
import { addTrackTo } from '../core/ops.js';
import { THEMES } from '../engine/themes.js';
import { themeClips } from '../ui/themePicker.js';

// ── style recipes ────────────────────────────────────────────────────
// base: the auto-edit preset that builds the first cut · opts: overrides for it
// shot: [min, max] seconds per shot · trans: transitions, rate = share of cuts that get one
// look: colour grade · motion: loop animations for shots · text: [in, out, letter motion]
// themes: title/end card themes (keys, or a theme category) · decor: moving decorations over the video
export const ED_STYLES = {
  cinematic: { name: 'Cinematic', emoji: '🎬', desc: 'Slow, wide shots, soft dissolves, teal-orange grade, letterbox', base: 'cinematic', shot: [2.8, 6], trans: ['dissolve', 'blurDissolve', 'dipBlack', 'filmBurn'], rate: 0.45, transD: 0.9, look: 'tealOrange', grain: 10, vignette: 35, letterbox: true, motion: ['kenBurnsIn', 'zoomInSlow', 'panLeft'], motionRate: 0.6, text: ['blurZoom', 'fade', 'none'], font: 'Playfair Display', themes: ['silentNight', 'gold', 'marble'], intro: 'overlay', end: ['The End', ''] },
  vlog: { name: 'Vlog', emoji: '🤳', desc: 'Natural, jump-cut punch-ins, quick cuts, captions, upbeat', base: 'tutorial', opts: { captions: true }, shot: [1.5, 4], trans: ['whipPan', 'zoomIn', 'slideLeft'], rate: 0.2, transD: 0.3, look: 'filmWarm', motion: ['breathe'], motionRate: 0.2, punchIn: true, text: ['pop', 'fade', 'popIn'], font: 'Montserrat', themes: 'Modern & fun', intro: 'overlay', end: ['Thanks for watching!', 'See you next time 👋'] },
  tiktok: { name: 'TikTok / Reels', emoji: '📱', desc: 'Vertical, hook first, fast cuts, punch zooms, bold captions', base: 'tiktok', shot: [0.7, 1.8], trans: ['zoomIn', 'whipPan', 'flash', 'glitch', 'zoomBlur', 'shake'], rate: 0.35, transD: 0.25, look: 'vivid', punch: 6, motion: ['popLoop', 'zoomInSlow', 'shakeLoop'], motionRate: 0.35, text: ['elastic', 'zoom', 'popIn'], font: 'Bebas Neue', themes: 'Modern & fun', intro: 'overlay', end: ['Follow for more', '❤️'] },
  hype: { name: 'Hype / Sports', emoji: '⚡', desc: 'Cuts on every beat, flashes, shake, speed ramps, punchy grade', base: 'montage', shot: [0.4, 1.2], trans: ['flash', 'glitch', 'zoomBlur', 'rgbSplit', 'shake', 'whipPan'], rate: 0.4, transD: 0.18, look: 'crossProcess', punch: 10, ramps: true, motion: ['earthquakeLoop', 'popLoop', 'glitchLoop'], motionRate: 0.35, text: ['glitch', 'flash', 'shake'], font: 'Russo One', themes: ['sports', 'synthwave', 'storm'], intro: 'card', end: ['GG', 'Thanks for watching'] },
  travel: { name: 'Travel', emoji: '✈️', desc: 'Ken Burns photos, smooth slides, warm golden grade, map title', base: 'cinematic', opts: { dur: 40 }, shot: [1.6, 3.5], trans: ['slideLeft', 'pushLeft', 'zoomIn', 'dissolve', 'lightLeak'], rate: 0.5, transD: 0.6, look: 'golden', vignette: 20, motion: ['kenBurnsIn', 'kenBurnsOut', 'panRight', 'panLeft'], motionRate: 0.7, text: ['rise', 'fade', 'riseIn'], font: 'Permanent Marker', themes: ['travel', 'ocean', 'summer'], intro: 'card', end: ['Until next time', '🌍'] },
  memories: { name: 'Memories slideshow', emoji: '📸', desc: 'Photos with gentle motion, dissolves, warm film look, music', base: 'promo', opts: { aspect: '16:9', cta: null }, shot: [2.5, 4.5], trans: ['dissolve', 'blurDissolve', 'dipWhite', 'lightLeak'], rate: 0.85, transD: 0.9, look: 'filmWarm', vignette: 25, grain: 6, motion: ['kenBurnsIn', 'kenBurnsOut', 'zoomInSlow', 'zoomOutSlow'], motionRate: 1, text: ['fade', 'fade', 'none'], font: 'Great Vibes', themes: ['flowers', 'gold', 'garden'], intro: 'card', end: ['Forever in our hearts', ''] },
  wedding: { name: 'Wedding', emoji: '💍', desc: 'Elegant, slow dissolves, soft bright grade, gold title card', base: 'cinematic', opts: { dur: 50 }, shot: [2.5, 5], trans: ['dissolve', 'blurDissolve', 'dipWhite'], rate: 0.6, transD: 1.1, look: 'bleach', vignette: 25, motion: ['zoomInSlow', 'kenBurnsIn'], motionRate: 0.7, text: ['blur', 'fade', 'none'], font: 'Great Vibes', themes: ['wedding', 'gold', 'marble'], decor: 'petalsFx', intro: 'card', end: ['Happily ever after', ''] },
  birthday: { name: 'Birthday', emoji: '🎂', desc: 'Bright and fun, bouncy titles, confetti, quick slides', base: 'promo', opts: { aspect: '16:9', cta: null }, shot: [1.4, 3], trans: ['slideLeft', 'zoomIn', 'bounceDrop', 'circle', 'heart'], rate: 0.6, transD: 0.45, look: 'vivid', motion: ['breathe', 'hover', 'wave'], motionRate: 0.5, text: ['bounce', 'zoom', 'bounce'], font: 'Fredoka', themes: ['birthday', 'party', 'pastel'], decor: 'confettiFx', intro: 'card', end: ['Happy Birthday!', 'Make a wish 🎉'] },
  christmas: { name: 'Christmas', emoji: '🎄', desc: 'Warm festive grade, snow, twinkling lights, Christmas title cards', base: 'promo', opts: { aspect: '16:9', cta: null }, shot: [1.8, 3.5], trans: ['dissolve', 'zoomIn', 'slideLeft', 'circle', 'lightLeak', 'dipWhite'], rate: 0.6, transD: 0.7, look: 'filmWarm', vignette: 25, motion: ['kenBurnsIn', 'zoomInSlow', 'breathe'], motionRate: 0.7, text: ['rise', 'fade', 'riseIn'], font: 'Mountains of Christmas', themes: 'Christmas', decor: 'snowFx', intro: 'card', end: ['Merry Christmas', 'and a Happy New Year'] },
  newyear: { name: 'New Year', emoji: '🎆', desc: 'Countdown energy, gold and glitter, fireworks, beat cuts', base: 'montage', opts: { dur: 30 }, shot: [0.8, 2], trans: ['flash', 'zoomIn', 'whipPan', 'lightLeak'], rate: 0.45, transD: 0.3, look: 'golden', punch: 6, motion: ['popLoop', 'zoomInSlow'], motionRate: 0.4, text: ['zoom', 'flash', 'popIn'], font: 'Abril Fatface', themes: ['newYearGold', 'countdown', 'newyear'], decor: 'glitterFx', intro: 'card', end: ['Happy New Year!', 'Cheers 🥂'] },
  promo: { name: 'Product promo', emoji: '🛍', desc: 'Clean, punchy slides, bold text, call to action end card', base: 'promo', shot: [1.2, 2.5], trans: ['slideLeft', 'pushLeft', 'zoomIn', 'squeeze', 'tiles'], rate: 0.6, transD: 0.4, look: 'golden', motion: ['kenBurnsIn', 'popLoop', 'zoomInSlow'], motionRate: 0.5, text: ['slideUp', 'zoom', 'none'], font: 'Poppins', themes: ['sale', 'geometric', 'marble'], intro: 'overlay', end: ['Shop now', 'Link in bio →'] },
  documentary: { name: 'Documentary', emoji: '🎞', desc: 'Calm pacing, interviews kept whole, B-roll cutaways, natural grade, lower-third titles', base: 'cinematic', opts: { dur: 90, letterbox: false }, shot: [3.5, 8], trans: ['dissolve', 'dipBlack'], rate: 0.25, transD: 0.8, look: 'bleach', vignette: 15, motion: ['kenBurnsIn', 'zoomInSlow', 'panRight'], motionRate: 0.45, text: ['fade', 'fade', 'none'], font: 'Merriweather', themes: ['storm', 'ocean', 'gold'], intro: 'overlay', end: ['Thank you', ''] },
  podcast: { name: 'Podcast / Interview', emoji: '🎙', desc: 'Long takes, silences removed, captions, gentle zooms on the speaker, clean audio', base: 'tutorial', opts: { captions: true }, shot: [5, 12], trans: [], rate: 0, transD: 0.3, look: null, motion: ['zoomInSlow'], motionRate: 0.15, punchIn: true, text: ['fade', 'fade', 'none'], font: 'Inter', themes: ['geometric', 'galaxy'], intro: 'overlay', end: ['Thanks for listening', 'Subscribe for more'] },
  corporate: { name: 'Corporate', emoji: '🏢', desc: 'Clean and steady, smooth slides, neutral bright grade, logo end card', base: 'promo', opts: { aspect: '16:9', cta: null }, shot: [2, 4], trans: ['slideLeft', 'pushLeft', 'dissolve'], rate: 0.45, transD: 0.5, look: null, motion: ['kenBurnsIn', 'zoomInSlow'], motionRate: 0.4, text: ['slideUp', 'fade', 'none'], font: 'Inter', themes: ['geometric', 'ocean'], intro: 'overlay', end: ['Thank you', 'www.yourcompany.com'] },
  youtube: { name: 'YouTube', emoji: '▶️', desc: 'Strong hook, jump cuts, punch-ins, captions, B-roll, subscribe end screen', base: 'tutorial', opts: { captions: true, aspect: '16:9' }, shot: [1.5, 3.5], trans: ['whipPan', 'zoomIn', 'slideLeft', 'flash'], rate: 0.25, transD: 0.3, look: 'vivid', punch: 5, motion: ['breathe', 'popLoop'], motionRate: 0.25, punchIn: true, text: ['pop', 'zoom', 'popIn'], font: 'Montserrat', themes: 'Modern & fun', intro: 'overlay', end: ['Thanks for watching!', 'Subscribe for more ▶'] },
  music: { name: 'Music video', emoji: '🎵', desc: 'Every cut on the beat, rhythm zooms, RGB and glow, neon look', base: 'montage', shot: [0.5, 1.6], trans: ['flash', 'rgbSplit', 'zoomBlur', 'glitch', 'spin'], rate: 0.35, transD: 0.2, look: 'cyber', punch: 8, motion: ['popLoop', 'tiltLoop', 'figure8'], motionRate: 0.4, text: ['glitch', 'flash', 'flicker'], font: 'Monoton', themes: ['synthwave', 'party', 'galaxy'], intro: 'overlay', end: ['', ''] },
};
/** Words in a request that name a style. */
export const STYLE_WORDS = [
  [/christmas|xmas|pasko|noel|holiday season|santa/, 'christmas'], [/new ?year|countdown|bagong taon/, 'newyear'], [/wedding|kasal|bride|groom|engagement|prenup/, 'wedding'],
  [/birthday|bday|kaarawan|party/, 'birthday'], [/travel|trip|vacation|bakasyon|tour|beach|adventure/, 'travel'], [/memor|slideshow|photos?|tribute|throwback|anniversary/, 'memories'],
  [/documentar|\bdocu\b|mini doc|interview film/, 'documentary'], [/podcast|interview|talk show|conversation/, 'podcast'], [/corporate|company|business video|explainer|presentation|training|onboarding/, 'corporate'], [/youtube|\byt\b|youtuber/, 'youtube'],
  [/cinematic|film|movie|epic/, 'cinematic'], [/vlog|day in (my|the) life|talking/, 'vlog'], [/tik ?tok|reels?|shorts?|vertical|viral/, 'tiktok'],
  [/hype|sport|gaming|game|basketball|football|highlight/, 'hype'], [/music video|beat|dance|edm|song/, 'music'], [/promo|product|ad\b|advert|sale|shop|business|brand/, 'promo'],
];
export const styleFromText = (t) => (STYLE_WORDS.find(([re]) => re.test(t)) || [])[1] || null;

// ── helpers ──────────────────────────────────────────────────────────
const mainTrack = (p) => p.tracks.filter((t) => t.kind === 'video').slice(-1)[0];
export const mainClips = (p) => { const t = mainTrack(p); return t ? trackClips(p, t.id).filter((c) => c.type !== 'audio') : []; };
const isText = (c) => c.type === 'text';
const total = (p) => projectDuration(p);
/** Pick one of `list`, favouring what the learned profile likes (weights) — deterministic per seed. */
export function pickW(list, likes = {}, seed = 0) {
  if (!list?.length) return null;
  const w = list.map((k) => 1 + Math.max(-0.8, (likes[k] || 0) * 2)); const sum = w.reduce((a, b) => a + b, 0);
  let r = hash(seed * 7.13 + list.length) * sum; for (let i = 0; i < list.length; i++) { r -= w[i]; if (r <= 0) return list[i]; } return list[list.length - 1];
}
const aiFx = (type, set = {}, data = {}) => { const fx = newEffect(type); for (const [k, v] of Object.entries(set)) if (fx.params[k]) fx.params[k].v = v; Object.assign(fx.data, data, { ai: true }); return fx; };
function rescaleKeys(c, f) { for (const pr of Object.values(c.props || {})) if (pr && Array.isArray(pr.k)) for (const k of pr.k) k.t *= f; }
/** Theme keys a style can use (a list, or every theme in a category). */
export function styleThemes(st) { return Array.isArray(st.themes) ? st.themes.filter((k) => THEMES[k]) : Object.keys(THEMES).filter((k) => THEMES[k].cat === st.themes); }
/** Shift every clip and marker at or after `at` by `d` seconds (to make room for an intro card). */
function rippleAll(p, at, d) { for (const c of Object.values(p.clips)) if (c.start >= at - 1e-3) c.start += d; for (const m of p.markers) if (m.time >= at - 1e-3) m.time += d; }
/** Add theme-card clips (background + decorations + 2 lines) on new tracks at [start, start+dur]. */
function addCard(p, key, words, start, dur) {
  const { width: W, height: H } = p.settings, gid = uid('grp');
  for (const { kind, clip } of themeClips(key, 'card', W, H, words, start, dur)) {
    const tr = p.tracks.find((t) => t.aiCard === kind && !trackClips(p, t.id).some((c) => c.start < start + dur && c.start + c.duration > start)) || Object.assign(addTrackTo(p, kind), { aiCard: kind });
    clip.trackId = tr.id; clip.groupId = gid; clip.ai = true; p.clips[clip.id] = clip;
  }
}

// ── the skills ───────────────────────────────────────────────────────
// run(p, ctx) mutates the project inside one undo step. ctx = { st, likes, profile, words, seed, notes[] }
// Return a short note of what was done (or null when there was nothing to do).
export const SKILLS = [
  { id: 'pace', icon: '⏱', name: 'Pacing', group: 'Cutting', why: 'Shot length sets the energy. Pros keep shots within a range that fits the story — short for hype, long for emotion — and never let one shot overstay.',
    run(p, { st, pace = 1 }) {
      const cs = mainClips(p); if (cs.length < 2) return null;
      const [lo, hi] = st.shot, oldEnd = total(p); let t = cs[0].start, changed = 0;
      for (const c of cs) {
        const d = c.duration, a = p.assets[c.assetId];
        let nd = pace !== 1 ? clamp(d * pace, 0.3, 15) : clamp(d, lo, hi); // asked faster / slower: scale every shot · style polish: keep shots in the style's range
        if (c.type === 'video' && a) nd = Math.min(nd, Math.max(d, (a.duration - c.in) * 0.98));
        if (Math.abs(nd - d) > 0.05) { if (c.type === 'video' && nd < d) c.in += (d - nd) * 0.3; rescaleKeys(c, nd / d); c.duration = nd; changed++; }
        if (c.transitionIn) c.transitionIn.duration = Math.min(c.transitionIn.duration, nd * 0.6);
        c.start = t; t += c.duration;
      }
      // keep full-length layers (music, looks, decorations) matching the new length
      const main = new Set(cs.map((c) => c.id));
      for (const c of Object.values(p.clips)) if (!main.has(c.id) && Math.abs(c.start + c.duration - oldEnd) < 0.6 && c.start < t) { const a = p.assets[c.assetId]; c.duration = Math.min(t - c.start, a && c.type !== 'image' && a.duration ? a.duration - c.in : Infinity); }
      return changed ? (pace !== 1 ? `${changed} shot(s) ${pace < 1 ? 'shortened' : 'lengthened'} (×${pace})` : `Re-paced ${changed} shot(s) to ${lo}–${hi}s`) : null;
    } },
  { id: 'transitions', icon: '🔀', name: 'Transitions on scene changes', group: 'Cutting', why: 'A transition should mean something: a change of place or time. Pros use them sparingly, mostly where the scene changes, and keep straight cuts inside a scene.',
    run(p, { st, likes, seed, rate }) {
      const cs = mainClips(p); if (cs.length < 2) return null;
      const want = Math.round((cs.length - 1) * clamp(rate ?? st.rate, 0, 1)), have = cs.filter((c, i) => i && c.transitionIn).length;
      const cand = cs.map((c, i) => ({ c, i, s: i && !c.transitionIn && c.duration > 0.5 && cs[i - 1].duration > 0.5 ? (c.assetId !== cs[i - 1].assetId ? 1 : 0.3) + hash(i * 3.3 + seed) * 0.5 : -1 })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
      let n = 0;
      for (const { c, i } of cand.slice(0, Math.max(0, want - have))) { c.transitionIn = { type: pickW(st.trans, likes.trans, seed + i), duration: Math.min(st.transD, c.duration * 0.6, cs[i - 1].duration * 0.6), ai: true }; n++; }
      return n ? `${n} transition(s) where the scene changes` : null;
    } },
  { id: 'punchIn', icon: '🔍', name: 'Punch-ins on jump cuts', group: 'Cutting', why: 'Two cuts of the same shot side by side look like a mistake. A 10–15% zoom on every other one turns a jump cut into a deliberate "camera B" angle.',
    run(p) {
      const cs = mainClips(p); let n = 0;
      cs.forEach((c, i) => { if (i && c.assetId && c.assetId === cs[i - 1].assetId && c.type === 'video' && !(cs[i - 1].ai_punch) && !(c.props.scaleX?.k?.length)) { c.props.scaleX = P(112); c.fit = 'fill'; c.ai_punch = true; n++; } });
      return n ? `${n} punch-in(s) on jump cuts` : null;
    } },
  { id: 'kenBurns', icon: '🖼', name: 'Ken Burns on photos', group: 'Motion', why: 'A still photo on screen feels frozen. A slow push or pan (alternating direction) keeps the eye moving — the classic documentary trick.',
    run(p) {
      let n = 0;
      mainClips(p).forEach((c, i) => { if (c.type !== 'image' || c.props.scaleX?.k?.length || c.effects.some((f) => f.type === 'combo')) return; const zi = i % 2 === 0, d = c.duration, s0 = zi ? 100 : 114, s1 = zi ? 114 : 100, dx = ((i % 3) - 1) * 40; c.props.scaleX = P(s0); addKey(c.props.scaleX, 0, s0, 'easeInOut'); addKey(c.props.scaleX, d, s1); c.props.x = P(0); addKey(c.props.x, 0, -dx / 2, 'easeInOut'); addKey(c.props.x, d, dx / 2); c.fit = 'fill'; n++; });
      return n ? `Ken Burns motion on ${n} photo(s)` : null;
    } },
  { id: 'motion', icon: '🌀', name: 'Living shots (loop motion)', group: 'Motion', why: 'Subtle constant movement — a slow push, a breathe, a beat pop — makes footage feel alive and expensive. Pros vary it so it never looks like a template.',
    run(p, { st, likes, seed }) {
      if (!st.motion?.length) return null; let n = 0;
      mainClips(p).forEach((c, i) => { if (c.effects.some((f) => f.type === 'combo') || c.props.scaleX?.k?.length || hash(i * 5.7 + seed) > st.motionRate) return; c.effects.push(aiFx('combo', { speed: 1, amount: 60 }, { style: pickW(st.motion, likes.combos, seed + i * 3) })); n++; });
      return n ? `Loop motion on ${n} shot(s)` : null;
    } },
  { id: 'ramps', icon: '🏎', name: 'Speed ramps', group: 'Motion', why: 'Fast → slow → fast inside one shot hits the viewer on the action moment. Used on a few shots only, it gives hype edits their punch.',
    run(p, { st }) {
      if (!st.ramps) return null; let n = 0;
      mainClips(p).forEach((c, i) => { const a = p.assets[c.assetId]; if (c.type !== 'video' || i % 3 !== 1 || c.duration < 0.9 || c.props.speed?.k?.length || !a || a.duration - c.in < c.duration * 1.6) return; const d = c.duration; c.props.speed = { v: 1, k: [{ t: 0, v: 2, ease: 'easeInOut' }, { t: d * 0.45, v: 0.35, ease: 'easeInOut' }, { t: d, v: 1.4, ease: 'linear' }] }; n++; });
      return n ? `Speed ramps on ${n} shot(s)` : null;
    } },
  { id: 'grade', icon: '🎨', name: 'Colour grade', group: 'Look', why: 'One consistent grade on an adjustment layer ties shots from different cameras together. Contrast and vibrance first, then the creative look, vignette to guide the eye.',
    run(p, { st, likes }) {
      const end = total(p); if (end <= 0) return null;
      for (const c of Object.values(p.clips)) if (c.type === 'adjustment' && (c.ai || c.name === 'AI Look')) delete p.clips[c.id];
      const look = (likes.looks && Object.entries(likes.looks).sort((a, b) => b[1] - a[1])[0]?.[1] > 1.2 && Object.entries(likes.looks).sort((a, b) => b[1] - a[1])[0][0]) || st.look;
      const tr = p.tracks.find((t) => t.kind === 'adjustment') || addTrackTo(p, 'adjustment');
      const adj = newClip('adjustment', { trackId: tr.id, start: 0, duration: end, name: 'AI Editor look' }); adj.ai = true;
      adj.effects.push(aiFx('color', { contrast: 8, vibrance: 12 }));
      if (look && look !== 'vivid') adj.effects.push(aiFx('lut', { intensity: 65 }, { preset: look })); else if (look === 'vivid') adj.effects.push(aiFx('color', { saturation: 118, contrast: 6 }));
      if (st.vignette) adj.effects.push(aiFx('vignette', { amount: st.vignette }));
      if (st.grain) adj.effects.push(aiFx('grain', { amount: st.grain }));
      if (st.letterbox) adj.effects.push(aiFx('letterboxFx'));
      if (st.punch && p.markers.some((m) => m.type === 'beat')) adj.effects.push(aiFx('zoomPunch', { amount: st.punch, decay: 10 }, { onBeats: true }));
      p.clips[adj.id] = adj;
      return `Grade: ${look || 'clean'}${st.letterbox ? ' + letterbox' : ''}${st.punch ? ' + beat zooms' : ''}`;
    } },
  { id: 'decor', icon: '❄️', name: 'Decorations', group: 'Look', why: 'For occasions a light layer of themed decoration (snow, petals, confetti) sets the mood instantly. Keep it subtle so faces stay the star.',
    run(p, { st }) {
      if (!st.decor) return null; const end = total(p); if (end <= 0) return null;
      for (const c of Object.values(p.clips)) if (c.ai && c.name === 'AI decorations') delete p.clips[c.id];
      const tr = addTrackTo(p, 'adjustment'); const c = newClip('adjustment', { trackId: tr.id, start: 0, duration: end, name: 'AI decorations' }); c.ai = true;
      c.effects.push(aiFx(st.decor, { amount: 60 })); p.clips[c.id] = c;
      return `Decorations: ${st.decor.replace('Fx', '')}`;
    } },
  { id: 'extraFx', icon: '🌟', name: 'Light leaks & sparkle', group: 'Look', why: 'A soft light leak or a little sparkle on top adds warmth and magic. It is seasoning: one layer, low strength, never on every video.',
    run(p, { st }) {
      const end = total(p); if (end <= 0) return null;
      for (const c of Object.values(p.clips)) if (c.ai && c.name === 'AI light & sparkle') delete p.clips[c.id];
      const festive = ['christmas', 'birthday', 'newyear', 'wedding'].some((k) => ED_STYLES[k] === st || st.name === ED_STYLES[k].name);
      const tr = addTrackTo(p, 'adjustment'); const c = newClip('adjustment', { trackId: tr.id, start: 0, duration: end, name: 'AI light & sparkle' }); c.ai = true;
      c.effects.push(aiFx('lightLeakFx', { amount: 45 })); if (festive || st.punch) c.effects.push(aiFx('sparkleFx', { amount: 50 }));
      if (p.markers.some((m) => m.type === 'beat') && !Object.values(p.clips).some((x) => x.effects.some((f) => f.type === 'zoomPunch'))) c.effects.push(aiFx('zoomPunch', { amount: st.punch || 5, decay: 10 }, { onBeats: true }));
      p.clips[c.id] = c;
      return `Light leak${c.effects.length > 1 ? ' + ' + c.effects.slice(1).map((f) => (f.type === 'zoomPunch' ? 'beat zooms' : 'sparkle')).join(' + ') : ''}`;
    } },
  { id: 'intro', icon: '🎬', name: 'Opening title', group: 'Titles', why: 'The first 2 seconds decide if people keep watching. Open with a strong title — a full title card for occasions, or bold text over the best first shot.',
    run(p, { st, likes, words, seed }) {
      if (Object.values(p.clips).some((c) => c.ai && c.name?.includes('title') && c.start < 1)) return null;
      const existing = Object.values(p.clips).find((c) => isText(c) && c.start < 1.2 && c.name === 'AI Title');
      if (st.intro === 'card') {
        const key = pickW(styleThemes(st), likes.themes, seed); if (!key) return null;
        if (existing) delete p.clips[existing.id];
        rippleAll(p, 0, 3.5); addCard(p, key, words, 0, 3.5);
        return `Title card: ${THEMES[key].name}`;
      }
      const line = words[0] || existing?.text.content || THEMES[styleThemes(st)[0]]?.words?.[0] || 'My Video';
      if (existing) delete p.clips[existing.id];
      const tr = addTrackTo(p, 'text'), m = Math.min(p.settings.width, p.settings.height);
      const tc = newClip('text', { trackId: tr.id, start: 0.2, duration: Math.min(3, total(p) * 0.5), name: 'AI title', text: { content: line, font: st.font, size: Math.round(m * 0.13), weight: 800, color: '#ffffff', stroke: '#000000', strokeWidth: 4, shadow: 18, shadowColor: '#00000099', animIn: st.text[0], animOut: st.text[1], letters: st.text[2] || 'none' } });
      tc.ai = true; p.clips[tc.id] = tc;
      return `Opening title “${line}”`;
    } },
  { id: 'endCard', icon: '🏁', name: 'End card', group: 'Titles', why: 'Never end on a hard cut to black. A short end card gives the story closure and tells viewers what to do next.',
    run(p, { st, likes, seed, words }) {
      if (!st.end || !(st.end[0] || st.end[1]) || Object.values(p.clips).some((c) => c.ai && c.name?.includes('title') && c.start > 1 && c.start >= total(p) - 3.6)) return null;
      const cs = mainClips(p); const end = cs.length ? cs[cs.length - 1].start + cs[cs.length - 1].duration : total(p);
      const key = pickW(styleThemes(st), likes.themes, seed + 17); if (!key) return null;
      addCard(p, key, [words[2] || st.end[0], words[3] || st.end[1]], end, 3);
      for (const c of Object.values(p.clips)) if (c.type === 'audio' && Math.abs(c.start + c.duration - end) < 0.6) { const a = p.assets[c.assetId]; c.duration = Math.min(end + 3 - c.start, a?.duration ? a.duration - c.in : Infinity); c.audio.fadeOut = Math.max(c.audio.fadeOut || 0, 2); }
      return `End card: “${st.end[0]}”`;
    } },
  { id: 'textPolish', icon: '🔤', name: 'Text animation & safe area', group: 'Titles', why: 'Text should never just appear. Animate it in and out in the style of the edit, and keep it inside the title-safe area so phones and TVs don’t crop it.',
    run(p, { st, likes, seed }) {
      const { width: W, height: H } = p.settings; let n = 0;
      for (const c of Object.values(p.clips)) {
        if (!isText(c) || c.ai || c.groupId) continue; const T = c.text; let ch = false;
        if (!T.animIn || T.animIn === 'none' || T.animIn === 'fade') { T.animIn = pickW([st.text[0]], likes.anims, seed); T.animOut = st.text[1]; ch = true; }
        if ((!T.letters || T.letters === 'none') && st.text[2] && st.text[2] !== 'none' && (T.content || '').length <= 22) { T.letters = st.text[2]; ch = true; }
        const mx = W * 0.4, my = H * 0.42; if (Math.abs(c.props.x.v) > mx) { c.props.x.v = Math.sign(c.props.x.v) * mx; ch = true; } if (Math.abs(c.props.y.v) > my) { c.props.y.v = Math.sign(c.props.y.v) * my; ch = true; }
        if (ch) n++;
      }
      return n ? `Animated ${n} text clip(s), kept inside the safe area` : null;
    } },
  { id: 'audioPolish', icon: '🎧', name: 'Audio fades', group: 'Sound', why: 'Every cut in the audio can click. Tiny fades on each clip remove the pops; the music fades in gently and out over the last seconds.',
    run(p) {
      let n = 0; const end = total(p);
      for (const c of Object.values(p.clips)) {
        if (c.type !== 'video' && c.type !== 'audio') continue; const music = c.type === 'audio' && (p.assets[c.assetId]?.music || c.duration > end * 0.6);
        const fi = music ? 0.5 : 0.04, fo = music ? Math.min(2.5, c.duration / 4) : 0.04;
        if ((c.audio.fadeIn || 0) < fi || (c.audio.fadeOut || 0) < fo) { c.audio.fadeIn = Math.max(c.audio.fadeIn || 0, fi); c.audio.fadeOut = Math.max(c.audio.fadeOut || 0, fo); n++; }
      }
      return n ? `Smooth fades on ${n} audio clip(s)` : null;
    } },
  { id: 'introOutro', icon: '🌅', name: 'Fade in & out of black', group: 'Cutting', why: 'Films breathe in and out: a short fade from black at the start and to black at the end feels finished instead of chopped.',
    run(p) {
      const cs = mainClips(p); if (!cs.length) return null; const f = cs[0], l = cs[cs.length - 1]; let n = 0;
      if (!f.effects.some((x) => x.type === 'animIn') && !f.transitionIn) { f.effects.push(aiFx('animIn', { dur: 0.6 }, { style: 'fade' })); n++; }
      if (!l.effects.some((x) => x.type === 'animOut')) { l.effects.push(aiFx('animOut', { dur: 0.8 }, { style: 'fade' })); n++; }
      return n ? 'Fade from / to black' : null;
    } },
];
/** Async skills that run existing tools after the main pass (each its own undo step). */
export const TOOL_SKILLS = [
  { id: 'beatCuts', icon: '🥁', name: 'Cuts on the beat', group: 'Sound', why: 'Cuts that land on the music’s beat feel “right” even when nobody notices why. The single biggest difference between amateur and pro music edits.' },
  { id: 'autoColor', icon: '🌈', name: 'Shot colour matching', group: 'Look', why: 'Fix exposure and white balance per shot before the creative grade, so every shot starts from the same place.' },
  { id: 'duck', icon: '🔉', name: 'Duck music under voices', group: 'Sound', why: 'When someone speaks the music must step back (≈ −15 dB) and come back up between sentences.' },
  { id: 'sfx', icon: '💥', name: 'Sound design', group: 'Sound', why: 'Whooshes on transitions, pops on titles, impacts on zooms — sound sells the motion you see.' },
  { id: 'captions', icon: '💬', name: 'Captions', group: 'Titles', why: 'Most social video is watched muted. Captions keep the story readable without sound.' },
];
export const ALL_SKILLS = [...SKILLS, ...TOOL_SKILLS];
/** Which skills each style uses by default. */
export function defaultSkills(styleKey) {
  const st = ED_STYLES[styleKey] || {};
  const on = new Set(['pace', 'transitions', 'punchIn', 'kenBurns', 'motion', 'grade', 'intro', 'endCard', 'textPolish', 'audioPolish', 'introOutro', 'beatCuts', 'duck']);
  if (st.ramps) on.add('ramps'); if (st.decor) on.add('decor');
  if (['tiktok', 'hype', 'music', 'birthday', 'newyear', 'promo'].includes(styleKey)) on.add('sfx');
  if (['vlog', 'tiktok', 'podcast', 'youtube'].includes(styleKey)) on.add('captions');
  if (styleKey === 'youtube') on.add('sfx');
  if (['documentary', 'podcast', 'corporate'].includes(styleKey)) on.delete('beatCuts');
  if (styleKey === 'podcast') { on.delete('transitions'); on.delete('kenBurns'); }
  if (styleKey === 'music') on.delete('endCard');
  return on;
}
