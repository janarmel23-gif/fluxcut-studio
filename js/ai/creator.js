// Creator effects, built in (no downloads, no account):
//  • Click spotlight / magnifier for tutorials (follows the clicks found by screen analysis)
//  • Meme mode for gaming clips (zoom punch + shake + impact sound + meme text on the loudest moments)
//  • Kill counter (+ DOUBLE/TRIPLE KILL banners) from kill markers or the HUD kill-feed analysis
import { store } from '../core/store.js';
import { uid, clamp } from '../core/util.js';
import { P, addKey, val } from '../core/keyframes.js';
import { newClip, newEffect, newTrack, trackClips, clipEnd, srcSpan } from '../core/model.js';
import { runAnalysis, loadAnalysis } from '../engine/longmedia.js';
import { computeSignals } from './highlights.js';
import { screenAnalysis } from './tutorial.js';
import { sfxAsset } from './sfx.js';
import { freeAudioTrack } from './audiotools.js';
import { HOP } from './features.js';

const videoClips = (ids) => (ids?.length ? ids.map((id) => store.project.clips[id]) : Object.values(store.project.clips)).filter((c) => c && c.type === 'video' && store.project.assets[c.assetId]);
function textTrack(p, name) { let t = p.tracks.find((x) => x.kind === 'text' && x.name === name); if (!t) { t = newTrack('text', name); p.tracks.unshift(t); } return t; }
function sfxClip(p, asset, t, vol = -6, tag = 'creator') { const dur = Math.max(0.05, asset.duration || 0.5); const tr = freeAudioTrack(p, 'SFX', t, dur); const c = newClip('audio', { assetId: asset.id, trackId: tr.id, start: Math.max(0, t), duration: dur, name: asset.name.replace(/^SFX – |\.wav$/g, '') }); c.props.volume = P(vol); c.autoSfx = tag; p.clips[c.id] = c; return c; }

// ── click spotlight / magnifier ──────────────────────────────────────
export async function spotlightClicks(clipIds, { kind = 'spotlight', hold = 1.2, dim = 55, radius = 14, zoom = 2, log = () => {}, onProgress } = {}) {
  const clips = videoClips(clipIds); if (!clips.length) throw new Error('Select a screen-recording clip');
  const plans = [];
  for (const c of clips) {
    const a = store.project.assets[c.assetId]; log(`Finding clicks: ${a.name}`);
    const sc = await screenAnalysis(a, { onProgress }); const s0 = c.in, s1 = c.in + srcSpan(c);
    const clicks = (sc.clicks || []).filter((k) => k.t >= s0 && k.t <= s1).sort((x, y) => x.t - y.t);
    const segs = []; for (const k of clicks) { const L = segs[segs.length - 1]; if (L && k.t - L.pts[L.pts.length - 1].t < hold + 0.4) L.pts.push(k); else segs.push({ pts: [k] }); }
    plans.push({ id: c.id, segs }); log(`  ${clicks.length} click(s)`);
  }
  if (!plans.some((pl) => pl.segs.length)) throw new Error('No mouse clicks were detected in this recording');
  store.commit(kind === 'magnifier' ? 'Magnify clicks' : 'Spotlight clicks', (p) => {
    for (const { id, segs } of plans) {
      const c = p.clips[id]; const rate = Math.max(0.01, c.props.speed.v); const lt = (st) => clamp((st - c.in) / rate, 0, c.duration);
      c.effects = c.effects.filter((f) => !(f.type === kind && f.data?.auto));
      if (!segs.length) continue; // no clicks in this clip → leave it untouched
      const fx = newEffect(kind); fx.data = { ...(fx.data || {}), auto: true }; c.effects.push(fx);
      const amt = kind === 'magnifier' ? fx.params.radius : fx.params.dim, on = kind === 'magnifier' ? radius : dim;
      if (kind === 'magnifier') fx.params.zoom = P(zoom); else fx.params.radius = P(radius);
      fx.params.x = P(50); fx.params.y = P(50); amt.v = 0; amt.k = []; addKey(amt, 0, 0);
      for (const sg of segs) {
        const a0 = lt(sg.pts[0].t), a1 = lt(sg.pts[sg.pts.length - 1].t + hold);
        addKey(amt, Math.max(0, a0 - 0.35), 0, 'easeOut'); addKey(amt, Math.max(0, a0 - 0.02), on, 'linear'); addKey(amt, a1, on, 'easeIn'); addKey(amt, Math.min(c.duration, a1 + 0.35), 0);
        sg.pts.forEach((k, i) => { const t = lt(k.t); if (i === 0) { addKey(fx.params.x, Math.max(0, a0 - 0.36), k.x * 100, 'hold'); addKey(fx.params.y, Math.max(0, a0 - 0.36), k.y * 100, 'hold'); } addKey(fx.params.x, t, Math.round(k.x * 1000) / 10, 'easeInOut'); addKey(fx.params.y, t, Math.round(k.y * 1000) / 10, 'easeInOut'); });
      }
    }
  });
  const n = plans.reduce((s, pl) => s + pl.segs.length, 0); log(`✓ ${kind === 'magnifier' ? 'Magnifier' : 'Spotlight'} on ${n} click moment(s) — tweak in Inspector › Effects`); return n;
}

// ── peaks shared by meme mode ────────────────────────────────────────
async function actionPeaks(c, count, spacing, onProgress) {
  const p = store.project; const a = p.assets[c.assetId]; const rate = Math.max(0.01, c.props.speed.v);
  const mk = p.markers.filter((m) => (m.type === 'marker' || m.type === 'highlight' || m.type === 'kill') && m.time >= c.start && m.time < clipEnd(c)).map((m) => m.time);
  if (mk.length) return mk.slice(0, Math.max(count, mk.length));
  const an = await runAnalysis(a, { mode: 'highlight', onProgress }); const { score } = computeSignals(an, { duration: a.duration || an.until }); const sc = Array.from(score);
  const s0 = c.in, s1 = c.in + srcSpan(c), out = [];
  for (let k = 0; k < count; k++) {
    let bi = -1, bv = 0.6; for (let i = Math.ceil((s0 + 0.5) / HOP); i < Math.floor((s1 - 0.8) / HOP); i++) if (sc[i] > bv) { bv = sc[i]; bi = i; }
    if (bi < 0) break; out.push(c.start + (bi * HOP - c.in) / rate); for (let i = Math.max(0, bi - Math.round(spacing / HOP)); i < Math.min(sc.length, bi + Math.round(spacing / HOP)); i++) sc[i] = 0;
  }
  return out.sort((x, y) => x - y);
}

// ── meme mode ────────────────────────────────────────────────────────
export const MEME_TEXT = ['BRUH 💀', 'NO WAY 😳', 'EMOTIONAL DAMAGE', 'SHEEESH 🔥', 'WHAT?!', 'OH NO 😭', 'GG', 'BIG BRAIN 🧠', 'SUS 👀', 'LET HIM COOK 🍳', 'CRAZY 🤯', 'NOT LIKE THIS 😩', 'CLUTCH 😤', 'BONK', 'W'];
export async function memeMode(clipIds, { count = 4, zoom = 135, shake = 40, sound = true, text = true, log = () => {}, onProgress } = {}) {
  const clips = videoClips(clipIds); if (!clips.length) throw new Error('Select a gameplay clip');
  const plans = [];
  for (const c of clips) { log(`Finding the funniest/loudest moments: ${c.name}`); const ts = await actionPeaks(c, count, 5, onProgress); plans.push({ id: c.id, ts }); log(`  ${ts.length} moment(s)`); }
  if (!plans.some((x) => x.ts.length)) throw new Error('No big moments found — drop markers (M) where you want the meme moments');
  const boom = sound ? await sfxAsset('impact') : null; let n = 0, ti = Math.floor(Math.random() * MEME_TEXT.length);
  store.commit('Meme mode', (p) => {
    const W = p.settings.width, H = p.settings.height;
    for (let { id, ts } of plans) {
      const c = p.clips[id]; ts = ts.filter((t) => t >= c.start && t <= c.start + c.duration); if (!ts.length) continue;
      const canZoom = !c.props.scaleX.k?.length; const base = c.props.scaleX.v;
      let fx = c.effects.find((f) => f.type === 'cameraShake' && f.data?.meme); if (!fx) { fx = newEffect('cameraShake'); fx.data = { ...(fx.data || {}), meme: true }; fx.params.intensity = P(0); c.effects.push(fx); }
      if (canZoom) c.uniform = true;
      for (const t of ts) {
        const l = t - c.start; if (l < 0 || l > c.duration) continue; n++;
        if (canZoom) { addKey(c.props.scaleX, Math.max(0, l - 0.02), base, 'hold'); addKey(c.props.scaleX, l, (base * zoom) / 100, 'hold'); addKey(c.props.scaleX, Math.min(c.duration, l + 0.75), (base * zoom) / 100, 'easeOut'); addKey(c.props.scaleX, Math.min(c.duration, l + 0.95), base); }
        addKey(fx.params.intensity, Math.max(0, l - 0.02), 0, 'hold'); addKey(fx.params.intensity, l, shake, 'easeOut'); addKey(fx.params.intensity, Math.min(c.duration, l + 0.6), 0);
        if (text) {
          const tr = textTrack(p, 'MEME'); const content = MEME_TEXT[ti++ % MEME_TEXT.length];
          const m = newClip('text', { trackId: tr.id, start: t, duration: 1.1, name: content, text: { content, font: 'Impact', size: 130, weight: 900, color: '#ffffff', stroke: '#000000', strokeWidth: 9, shadow: 10, animIn: 'pop', animOut: 'fade', animDur: 0.2 } });
          m.props.y.v = -H * 0.28; m.props.x.v = Math.round(((ti % 3) - 1) * W * 0.12); m.props.rotation.v = ((ti % 2) * 2 - 1) * 5; m.autoMeme = true; p.clips[m.id] = m;
        }
        if (boom) sfxClip(p, boom, t, -4, 'meme');
      }
    }
  });
  log(`✓ Meme mode: ${n} moment(s) (zoom punch, shake${sound ? ', impact sound' : ''}${text ? ', meme text' : ''})`); return n;
}

// ── kill counter ─────────────────────────────────────────────────────
/** Mark a kill at the playhead (used by the counter). */
export function addKillMarker(t = store.ui.time) { store.commit('Kill marker', (p) => p.markers.push({ id: uid('mk'), time: Math.round(t * 1000) / 1000, type: 'kill', label: 'Kill', color: '#ef4444' })); }
async function hudKills(c) {
  const a = store.project.assets[c.assetId]; const an = await loadAnalysis(a, 'highlight'); if (!an?.roi?.length) return [];
  const rate = Math.max(0.01, c.props.speed.v), s0 = c.in, s1 = c.in + srcSpan(c); const out = [];
  for (const r of an.roi) {
    if (!r.t.length) continue; const nov = r.novelty; let m = 0; for (const v of nov) m += v; m /= nov.length; let sd = 0; for (const v of nov) sd += (v - m) ** 2; sd = Math.sqrt(sd / nov.length) || 1;
    let last = -1e9; for (let i = 1; i < nov.length - 1; i++) if (nov[i] > m + 3 * sd && nov[i] >= nov[i - 1] && nov[i] >= nov[i + 1] && r.t[i] - last > 0.8 && r.t[i] >= s0 && r.t[i] <= s1) { out.push(c.start + (r.t[i] - c.in) / rate); last = r.t[i]; }
  }
  return out.sort((x, y) => x - y);
}
const STREAK = { 2: 'DOUBLE KILL', 3: 'TRIPLE KILL', 4: 'QUAD KILL', 5: 'ACE 🔥' };
export async function killCounter(clipIds, { label = '☠', position = 'top-right', sound = true, streaks = true, log = () => {} } = {}) {
  const clips = videoClips(clipIds); if (!clips.length) throw new Error('Select the gameplay clip');
  const p = store.project; const c0 = clips[0]; const start = Math.min(...clips.map((c) => c.start)), end = Math.max(...clips.map(clipEnd));
  let times = p.markers.filter((m) => m.type === 'kill' && m.time >= start && m.time < end).map((m) => m.time).sort((x, y) => x - y);
  if (!times.length) { for (const c of clips) times.push(...(await hudKills(c))); times.sort((x, y) => x - y); if (times.length) log(`Found ${times.length} kill(s) from the HUD kill-feed analysis`); }
  if (!times.length) throw new Error('No kills marked yet — put the playhead on each kill and press "+1 kill" (or set a kill-feed HUD region in Highlights first)');
  const ding = sound ? await sfxAsset('hit') : null;
  store.commit('Kill counter', (pp) => {
    for (const c of Object.values(pp.clips)) if (c.autoKill || c.autoSfx === 'kill') delete pp.clips[c.id];
    const W = pp.settings.width, H = pp.settings.height; const tr = textTrack(pp, 'HUD');
    const pos = { 'top-right': [W * 0.38, -H * 0.4], 'top-left': [-W * 0.38, -H * 0.4], 'bottom-right': [W * 0.38, H * 0.38], 'bottom-left': [-W * 0.38, H * 0.38], top: [0, -H * 0.4] }[position] || [W * 0.38, -H * 0.4];
    times.forEach((t, i) => {
      const t1 = i + 1 < times.length ? times[i + 1] : end; const content = `${label} ${i + 1}`;
      const k = newClip('text', { trackId: tr.id, start: t, duration: Math.max(0.2, t1 - t), name: content, text: { content, font: 'Bebas Neue', size: 72, weight: 900, color: '#ffffff', bg: '#e11d48', bgOpacity: 92, shadow: 8, animIn: 'pop', animOut: i + 1 === times.length ? 'fade' : 'none', animDur: 0.18 } });
      k.props.x.v = pos[0]; k.props.y.v = pos[1]; k.autoKill = true; pp.clips[k.id] = k;
      if (ding) sfxClip(pp, ding, t, -8, 'kill');
    });
    if (streaks) { // multi-kill banners: kills within 4 s of each other
      let run = 1;
      for (let i = 1; i <= times.length; i++) {
        if (i < times.length && times[i] - times[i - 1] <= 4) { run++; continue; }
        if (run >= 2) { const t = times[i - 1]; const text = STREAK[Math.min(run, 5)]; const b = newClip('text', { trackId: textTrack(pp, 'HUD 2').id, start: t, duration: 1.6, name: text, text: { content: text, font: 'Bebas Neue', size: 120, weight: 900, color: '#ffd400', stroke: '#000000', strokeWidth: 8, shadow: 20, shadowColor: '#ff4d00', animIn: 'zoom', animOut: 'fade' } }); b.props.y.v = -H * 0.22; b.autoKill = true; pp.clips[b.id] = b; }
        run = 1;
      }
    }
  });
  log(`✓ Kill counter: ${times.length} kill(s)${c0 ? '' : ''}`); return times.length;
}
