// 📱 One-click multi-platform versions (v2.7): from the open timeline, make a copy per platform, reframe it to the
// platform's shape (auto-reframe follows the subject), cut it to the platform's length, and optionally export
// them all as MP4 one after another. The original timeline is never changed. Lengths are sensible defaults for
// each platform, not hard limits: every version is an ordinary timeline you can still change.
import { h } from '../core/util.js';
import { store } from '../core/store.js';
import { modal, toast, checkbox } from './common.js';
import { clipEnd, projectDuration } from '../core/model.js';

export const PLATFORMS = {
  youtube: { name: 'YouTube', emoji: '▶️', aspect: '16:9', max: 0, note: 'landscape, full length' },
  shorts: { name: 'YouTube Shorts', emoji: '🩳', aspect: '9:16', max: 60, note: 'vertical, up to 60 s' },
  tiktok: { name: 'TikTok', emoji: '🎵', aspect: '9:16', max: 60, note: 'vertical, up to 60 s' },
  reels: { name: 'Instagram Reels', emoji: '📸', aspect: '9:16', max: 90, note: 'vertical, up to 90 s' },
  igfeed: { name: 'Instagram feed', emoji: '🖼', aspect: '4:5', max: 60, note: '4:5, up to 60 s' },
  facebook: { name: 'Facebook', emoji: '👍', aspect: '1:1', max: 120, note: 'square, up to 2 min' },
};
const SIZE = { '16:9': [1920, 1080], '9:16': [1080, 1920], '1:1': [1080, 1080], '4:5': [1080, 1350] };

/** Cut every clip and marker of a project to `max` seconds, fading audio that gets cut (pure on p; used in a commit). */
export function cutToLength(p, max) {
  if (!(max > 0)) return 0; let n = 0;
  for (const c of Object.values(p.clips)) {
    if (c.start >= max - 0.05) { delete p.clips[c.id]; n++; continue; }
    if (clipEnd(c) > max) { c.duration = max - c.start; if (c.audio) c.audio.fadeOut = Math.min(Math.max(c.audio.fadeOut || 0, 1), c.duration); n++; }
  }
  p.markers = (p.markers || []).filter((m) => m.time < max);
  if (p.outPoint != null && p.outPoint > max) p.outPoint = max;
  return n;
}
/** Which platforms can share one version (same shape and length) → groups of keys (pure). */
export function versionGroups(keys) {
  const g = new Map(); for (const k of keys) { const P = PLATFORMS[k]; if (!P) continue; const id = `${P.aspect}|${P.max}`; (g.get(id) || g.set(id, []).get(id)).push(k); }
  return [...g.values()];
}

/** Make the versions. Returns [{ id, name, keys }]. */
export async function makeVersions(keys, { exportNow = false, log = () => {}, onProgress = () => {}, signal } = {}) {
  const T = await import('../core/timelines.js'), AI = await import('../ai/ai.js');
  const src = T.activeTimeline(), srcName = T.timelineName(src), groups = versionGroups(keys), out = [];
  if (projectDuration(store.project) <= 0) throw new Error('The timeline is empty: edit something first');
  // made last-first: each copy goes right after the original, so the tabs end up in the list's order
  for (let i = groups.length - 1; i >= 0; i--) {
    if (signal?.aborted) break;
    const g = groups[i], P = PLATFORMS[g[0]], name = `${srcName} · ${g.map((k) => PLATFORMS[k].name).join(' / ')}`;
    onProgress((groups.length - 1 - i) / groups.length, `Making ${name}`);
    if (T.activeTimeline() !== src) T.openTimeline(src);
    const id = T.duplicateTimeline(src); if (!id) throw new Error('Could not copy the timeline');
    T.renameTimeline(id, name); T.openTimeline(id);
    if (store.project.settings.aspect !== P.aspect) await AI.autoReframe(P.aspect, { log });
    if (P.max && projectDuration(store.project) > P.max + 0.05) store.commit(`Cut to ${P.max} s`, (p) => cutToLength(p, P.max));
    log(`${P.emoji} ${name}: ${P.aspect}, ${projectDuration(store.project).toFixed(1)} s`);
    out.unshift({ id, name, keys: g });
  }
  T.openTimeline(src);
  if (exportNow) {
    const { exportVideo } = await import('../engine/export.js'), { downloadBlob } = await import('../core/util.js');
    for (let i = 0; i < out.length; i++) {
      if (signal?.aborted) break;
      const v = out[i], [w, hh] = SIZE[PLATFORMS[v.keys[0]].aspect];
      const blob = await exportVideo({ project: T.timelineProject(store.project, v.id), format: 'mp4', quality: 'high', width: w, height: hh, fps: store.project.settings.fps || 30, includeAudio: true, signal,
        onProgress: (f, m) => onProgress((i + f) / out.length, `Exporting ${v.name}${m ? ` · ${m}` : ''}`) });
      if (blob) downloadBlob(blob, `${v.name.replace(/[\\/:*?"<>|]+/g, '_')}.mp4`);
      log(`⬇ ${v.name}.mp4`);
    }
  }
  onProgress(1, 'Done');
  return out;
}

export function openPlatforms() {
  const on = new Set(['youtube', 'shorts', 'reels']); let exportNow = false;
  const list = h('div.pf-list', ...Object.entries(PLATFORMS).map(([k, P]) => checkbox(h('span', `${P.emoji} ${P.name} `, h('span.small.faint', P.note)), on.has(k), (v) => { v ? on.add(k) : on.delete(k); })));
  const status = h('div.small.muted', 'Each version is a new timeline made from the open one (it is not changed). Same-shape platforms share one version.');
  const bar = h('i'), barEl = h('div.aie-bar', bar);
  const ctrl = new AbortController();
  modal('📱 Make versions for every platform', h('div', list, checkbox('Export each version as MP4 when done', false, (v) => { exportNow = v; }), barEl, status), [
    { label: 'Close', value: null, onClick: () => { ctrl.abort(); } },
    { label: '📱 Make versions', primary: true, onClick: async () => {
      if (!on.size) { toast('Pick at least one platform', 'warn'); return false; }
      const lines = [];
      try {
        const r = await makeVersions([...on], { exportNow, signal: ctrl.signal, log: (m) => { if (/^[^\w]/u.test(m)) lines.push(m); }, onProgress: (f, m) => { bar.style.width = Math.round(f * 100) + '%'; if (m) status.textContent = m; } });
        status.textContent = `Made ${r.length} version${r.length === 1 ? '' : 's'}: ${r.map((v) => v.name.split(' · ').pop()).join(', ')}. Open them from the timeline tabs.`;
        (await import('../core/checkpoints.js')).logAI('director', `📱 Platform versions: ${r.map((v) => v.name).join(', ')}`);
        toast(`${r.length} platform version${r.length === 1 ? '' : 's'} ready`, 'ok');
      } catch (e) { status.textContent = '⚠ ' + e.message; }
      return false; // keep the dialog open to show the result
    } },
  ], { width: '460px' });
}
