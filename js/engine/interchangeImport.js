// Timeline import from other editors — the reverse of interchange.js:
//  • FCPXML 1.x (Final Cut Pro, DaVinci Resolve) · Premiere Pro XML (xmeml 4; Premiere, Resolve, Avid)
//  • OpenTimelineIO JSON (.otio) · CMX 3600 EDL
// Each parser turns its format into one plain description (IR), in seconds:
//   { name, fps, width, height,
//     tracks: [{ kind: 'video'|'audio', name, enabled, items: [Item] }]   (video bottom → top, then audio)
//     markers: [{ time, duration, label, note, type }] }
//   Item = { kind: 'media'|'title', file, start, dur, in, speed (negative = reversed), enabled, volDb, text, transition }
// and buildProject() turns the IR into a FluxCut project. Media is matched by file name; files that aren't in
// the app yet become offline assets that the usual Relink fixes. Works in the browser and under node (own XML parser).
import { newProject, newTrack, newClip } from '../core/model.js';
import { uid } from '../core/util.js';

// ── tiny XML reader (elements, attributes, text; enough for editor XML) ──
const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const unesc = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? m));
export function parseXML(src) {
  const root = { tag: '#root', attrs: {}, kids: [], text: '' }, stack = [root];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<![^>]*>|<\?[\s\S]*?\?>|<\/\s*([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(src))) {
    const top = stack[stack.length - 1];
    if (m[1] != null) top.text += m[1];
    else if (m[2]) { // close: pop to the matching element (tolerates stray tags)
      for (let i = stack.length - 1; i > 0; i--) if (stack[i].tag === m[2]) { stack.length = i; break; }
    } else if (m[3]) {
      const el = { tag: m[3], attrs: {}, kids: [], text: '' };
      for (const a of m[4].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) el.attrs[a[1]] = unesc(a[2] ?? a[3]);
      top.kids.push(el);
      if (!m[5]) stack.push(el);
    } else if (m[6]) top.text += unesc(m[6]);
  }
  return root;
}
const kid = (el, tag) => el?.kids.find((k) => k.tag === tag) || null;
const kids = (el, tag) => (el ? el.kids.filter((k) => k.tag === tag) : []);
const path = (el, ...tags) => tags.reduce((e, t) => kid(e, t), el);
const txt = (el) => (el ? el.text.trim() : '');
function find(el, tag) { if (!el) return null; for (const k of el.kids) { if (k.tag === tag) return k; const f = find(k, tag); if (f) return f; } return null; }
function findAll(el, tag, out = []) { if (el) for (const k of el.kids) { if (k.tag === tag) out.push(k); findAll(k, tag, out); } return out; }

/** Base file name from a URL or path (file://localhost/C%3a/clips/a.mov → a.mov). */
export function fileName(u) {
  if (!u) return '';
  let s = String(u).trim();
  try { s = decodeURIComponent(s); } catch {}
  s = s.replace(/[?#].*$/, '');
  return s.split(/[\\/]/).filter(Boolean).pop() || s;
}
const IMG = /\.(jpe?g|jfif|png|webp|gif|bmp|svg|heic|heif|avif|tiff?|psd|exr|dpx)$/i;
const AUD = /\.(mp3|wav|aiff?|m4a|aac|ogg|oga|flac|opus|wma|caf)$/i;
const VIDX = /\.(mp4|mov|m4v|mkv|webm|avi|mxf|mts|m2ts|3gp|r3d|braw|crm|ari)$/i;

// ── FCPXML ────────────────────────────────────────────────────────────
/** "1001/30000s", "3600s", "10.5s" → seconds. */
export function fcpTime(v) {
  if (v == null || v === '') return null;
  const m = /^\s*(-?\d+(?:\.\d+)?)(?:\/(\d+(?:\.\d+)?))?s?\s*$/.exec(String(v));
  if (!m) return null;
  return m[2] ? +m[1] / +m[2] : +m[1];
}
export function fromFCPXML(text) {
  const doc = parseXML(text), fx = find(doc, 'fcpxml');
  if (!fx) throw new Error('This is not an FCPXML file');
  const res = kid(fx, 'resources') || find(fx, 'resources');
  const formats = new Map(), assets = new Map(), effects = new Map();
  for (const f of kids(res, 'format')) formats.set(f.attrs.id, f);
  for (const e of kids(res, 'effect')) effects.set(e.attrs.id, e);
  for (const a of kids(res, 'asset')) {
    const rep = kid(a, 'media-rep');
    assets.set(a.attrs.id, { file: fileName(rep?.attrs.src || a.attrs.src) || a.attrs.name || a.attrs.id, name: a.attrs.name, start: fcpTime(a.attrs.start) || 0, duration: fcpTime(a.attrs.duration), hasVideo: a.attrs.hasVideo !== '0', hasAudio: a.attrs.hasAudio === '1', format: formats.get(a.attrs.format) });
  }
  // media (compound clips): flatten by treating them like a nested sequence
  const media = new Map(); for (const m of kids(res, 'media')) media.set(m.attrs.id, m);
  const project = find(fx, 'project'), seq = find(project || fx, 'sequence');
  if (!seq) throw new Error('No sequence (timeline) found in this FCPXML file');
  const fmt = formats.get(seq.attrs.format);
  const fps = fmt?.attrs.frameDuration ? 1 / fcpTime(fmt.attrs.frameDuration) : 30;
  const ir = { name: project?.attrs.name || 'Imported timeline', fps, width: +(fmt?.attrs.width || 1920), height: +(fmt?.attrs.height || 1080), tracks: [], markers: [] };
  const lanes = new Map(); // lane number → items
  const push = (lane, it) => { if (!lanes.has(lane)) lanes.set(lane, []); lanes.get(lane).push(it); };
  const CLIPS = new Set(['asset-clip', 'clip', 'video', 'audio', 'ref-clip', 'sync-clip', 'mc-clip', 'title', 'gap']);

  // Walk a container. `base` = timeline time of the container's local time 0, i.e. timeline = base + (offset - parentStart).
  const walk = (container, base, parentStart, parentLane, nested) => {
    let pending = null; // a transition waiting for the next clip in a spine
    for (const el of container.kids) {
      if (el.tag === 'spine') { walk(el, base, parentStart, parentLane + (+(el.attrs.lane || 0)), nested); continue; }
      if (el.tag === 'transition') { pending = { duration: fcpTime(el.attrs.duration) || 0, name: el.attrs.name || 'Cross Dissolve' }; continue; }
      if (el.tag === 'marker' || el.tag === 'chapter-marker') {
        const t = base + ((fcpTime(el.attrs.start) || 0) - parentStart);
        if (!nested) ir.markers.push({ time: Math.max(0, t), duration: el.tag === 'marker' && fcpTime(el.attrs.duration) > 1.5 / fps ? fcpTime(el.attrs.duration) : 0, label: el.attrs.value || '', note: el.attrs.note || '', type: el.tag === 'chapter-marker' ? 'chapter' : 'marker' });
        continue;
      }
      if (!CLIPS.has(el.tag)) continue;
      const lane = parentLane + (+(el.attrs.lane || 0));
      const start = base + ((fcpTime(el.attrs.offset) || 0) - parentStart);
      const dur = fcpTime(el.attrs.duration) || 0;
      const srcStart = fcpTime(el.attrs.start);
      const own = srcStart ?? 0; // children's offsets are in this clip's source time
      if (el.tag === 'gap') { walk(el, start, own, lane, nested); pending = null; continue; }
      const enabled = el.attrs.enabled !== '0';
      let item = null;
      if (el.tag === 'title') {
        const t = findAll(el, 'text-style').map(txt).join('') || txt(find(el, 'text')) || el.attrs.name || 'Title';
        item = { kind: 'title', start, dur, in: 0, speed: 1, enabled, volDb: 0, text: t, name: el.attrs.name };
      } else if (el.tag === 'ref-clip' && media.has(el.attrs.ref)) { // compound clip: flatten its inner spine
        const inner = find(media.get(el.attrs.ref), 'sequence');
        if (inner) walk(inner, start, own, lane, nested); pending = null; continue;
      } else {
        // the asset reference is on the element itself (asset-clip, video, audio) or on a child (clip, sync-clip)
        let refEl = el.attrs.ref && assets.has(el.attrs.ref) ? el : null, inner = 0;
        if (!refEl) {
          const c = el.kids.find((k) => (k.tag === 'video' || k.tag === 'audio' || k.tag === 'asset-clip') && assets.has(k.attrs.ref)) || find(el, 'asset-clip') || find(el, 'video');
          if (c && assets.has(c.attrs.ref)) { refEl = c; inner = (fcpTime(c.attrs.start) ?? 0) - (fcpTime(c.attrs.offset) ?? 0); }
        }
        if (refEl) {
          const a = assets.get(refEl.attrs.ref);
          let srcIn = (srcStart ?? 0) + inner - a.start, speed = 1;
          const tm = kid(el, 'timeMap');
          if (tm) {
            const pts = kids(tm, 'timept').map((p) => ({ t: fcpTime(p.attrs.time) || 0, v: fcpTime(p.attrs.value) || 0 }));
            if (pts.length >= 2) {
              const p0 = pts[0], p1 = pts[pts.length - 1];
              speed = (p1.v - p0.v) / Math.max(1e-6, p1.t - p0.t);
              srcIn = Math.min(p0.v, p1.v) - a.start;
            }
          }
          const vol = /(-?\d+(?:\.\d+)?)\s*dB/i.exec(kid(el, 'adjust-volume')?.attrs.amount || '');
          const audioOnly = el.tag === 'audio' || refEl.tag === 'audio' || (!a.hasVideo && a.hasAudio) || lane < 0;
          item = { kind: 'media', file: a.file, start, dur, in: Math.max(0, srcIn), speed: +speed.toFixed(4), enabled, volDb: vol ? +vol[1] : 0, audioOnly, hasAudio: a.hasAudio, assetDuration: a.duration, width: +(a.format?.attrs.width || 0), height: +(a.format?.attrs.height || 0), name: el.attrs.name };
          if (a.format && !a.format.attrs.frameDuration && IMG.test(a.file)) item.still = true;
        }
      }
      if (item) {
        if (pending && lane === parentLane) item.transition = { type: 'dissolve', duration: pending.duration };
        push(item.audioOnly && lane === 0 ? -0.5 : lane, item);
      }
      pending = null;
      walk(el, start, own, lane, true); // connected clips and markers inside this clip (markers on clips: timeline-level only for the top)
      for (const mk of el.kids) if (mk.tag === 'marker' || mk.tag === 'chapter-marker') ir.markers.push({ time: Math.max(0, start + ((fcpTime(mk.attrs.start) || 0) - own)), duration: 0, label: mk.attrs.value || '', note: mk.attrs.note || '', type: mk.tag === 'chapter-marker' ? 'chapter' : 'marker' });
    }
  };
  walk(seq, 0, fcpTime(seq.attrs.tcStart) || 0, 0, false);
  const order = [...lanes.keys()].sort((a, b) => a - b);
  for (const l of order.filter((l) => l >= 0)) {
    const items = lanes.get(l), vis = items.filter((i) => !i.audioOnly), aud = items.filter((i) => i.audioOnly);
    if (vis.length) ir.tracks.push({ kind: 'video', name: `V${l + 1}`, enabled: true, items: vis });
    if (aud.length) lanes.set(-0.5, [...(lanes.get(-0.5) || []), ...aud]);
  }
  const audioLanes = [...lanes.keys()].filter((l) => l < 0).sort((a, b) => b - a);
  audioLanes.forEach((l, i) => { const items = lanes.get(l).map((x) => ({ ...x, audioOnly: true })); if (items.length) ir.tracks.push({ kind: 'audio', name: `A${i + 1}`, enabled: true, items }); });
  ir.markers = dedupeMarkers(ir.markers);
  return ir;
}
const dedupeMarkers = (ms) => { const seen = new Set(); return ms.filter((m) => { const k = `${m.time.toFixed(3)}|${m.label}|${m.type}`; if (seen.has(k)) return false; seen.add(k); return true; }).sort((a, b) => a.time - b.time); };

// ── Premiere Pro XML (xmeml) ──────────────────────────────────────────
const rateFps = (r) => { const tb = +txt(kid(r, 'timebase')) || 30; return /true/i.test(txt(kid(r, 'ntsc'))) ? tb / 1.001 : tb; };
export function fromXMEML(text) {
  const doc = parseXML(text), xm = find(doc, 'xmeml');
  if (!xm) throw new Error('This is not a Premiere / Final Cut 7 XML file');
  const seq = find(xm, 'sequence'); if (!seq) throw new Error('No sequence found in this XML file');
  const fps = rateFps(kid(seq, 'rate')), F = (n) => +n / fps;
  const sc = path(seq, 'media', 'video', 'format', 'samplecharacteristics');
  const ir = { name: txt(kid(seq, 'name')) || 'Imported timeline', fps, width: +txt(kid(sc, 'width')) || 1920, height: +txt(kid(sc, 'height')) || 1080, tracks: [], markers: [] };
  const files = new Map(); // id → { file, duration, hasAudio, hasVideo }
  for (const f of findAll(seq, 'file')) {
    const id = f.attrs.id; if (!id || (files.has(id) && !f.kids.length)) continue;
    if (!f.kids.length) continue;
    const media = kid(f, 'media'), r = kid(f, 'rate');
    files.set(id, { file: fileName(txt(kid(f, 'pathurl'))) || txt(kid(f, 'name')) || id, duration: kid(f, 'duration') ? +txt(kid(f, 'duration')) / (r ? rateFps(r) : fps) : null, hasVideo: !!kid(media, 'video'), hasAudio: !!kid(media, 'audio'), width: +txt(path(media, 'video', 'samplecharacteristics', 'width')) || 0, height: +txt(path(media, 'video', 'samplecharacteristics', 'height')) || 0 });
  }
  const readTrack = (tr, kind) => {
    const items = [], all = tr.kids.filter((k) => k.tag === 'clipitem' || k.tag === 'transitionitem' || k.tag === 'generatoritem');
    for (let i = 0; i < all.length; i++) {
      const el = all[i]; if (el.tag === 'transitionitem') continue;
      let start = +txt(kid(el, 'start')), end = +txt(kid(el, 'end'));
      const inF = +txt(kid(el, 'in')) || 0, outF = +txt(kid(el, 'out')) || 0;
      let transition = null;
      const prevT = all[i - 1]?.tag === 'transitionitem' ? all[i - 1] : null, nextT = all[i + 1]?.tag === 'transitionitem' ? all[i + 1] : null;
      const cut = (t) => { const s = +txt(kid(t, 'start')), e = +txt(kid(t, 'end')), al = txt(kid(t, 'alignment')); return al === 'start-black' ? s : al === 'end-black' ? e : al === 'start' ? s : al === 'end' ? e : Math.round((s + e) / 2); };
      if (start < 0 && prevT) start = cut(prevT);
      if (end < 0 && nextT) end = cut(nextT);
      if (prevT) transition = { type: 'dissolve', duration: F(+txt(kid(prevT, 'end')) - +txt(kid(prevT, 'start'))) };
      if (!(end > start)) continue;
      const enabled = !/false/i.test(txt(kid(el, 'enabled')));
      if (el.tag === 'generatoritem') { // titles / text generators
        const val = findAll(el, 'parameter').find((p) => /^(str|text)$/i.test(txt(kid(p, 'parameterid'))) || /text/i.test(txt(kid(p, 'name'))));
        if (kind === 'video') items.push({ kind: 'title', start: F(start), dur: F(end - start), in: 0, speed: 1, enabled, volDb: 0, text: txt(kid(val, 'value')) || txt(kid(el, 'name')) || 'Title', transition });
        continue;
      }
      const fEl = kid(el, 'file'), info = files.get(fEl?.attrs.id); if (!info) continue;
      let speed = 1, rev = false, vol = 0;
      for (const fx of findAll(el, 'effect')) {
        const id = txt(kid(fx, 'effectid'));
        const par = (pid) => kids(fx, 'parameter').find((p) => txt(kid(p, 'parameterid')) === pid);
        if (id === 'timeremap') { const s = +txt(kid(par('speed'), 'value')); if (s) speed = Math.abs(s) / 100; rev = /true/i.test(txt(kid(par('reverse'), 'value'))) || s < 0; }
        if (id === 'audiolevels' || id === 'GainAudioEffect') { const lv = +txt(kid(par('level'), 'value')); if (lv > 0) vol += 20 * Math.log10(lv); }
      }
      // in/out are in source frames; with a speed change Premiere still writes source in/out
      const srcIn = Math.min(inF, outF);
      items.push({ kind: 'media', file: info.file, start: F(start), dur: F(end - start), in: F(srcIn), speed: +(rev ? -speed : speed).toFixed(4), enabled, volDb: +vol.toFixed(2), audioOnly: kind === 'audio', hasAudio: info.hasAudio, assetDuration: info.duration, width: info.width, height: info.height, fileId: fEl.attrs.id, transition, name: txt(kid(el, 'name')) });
    }
    return items;
  };
  const vTracks = kids(path(seq, 'media', 'video'), 'track').map((t) => ({ kind: 'video', items: readTrack(t, 'video'), enabled: !/false/i.test(txt(kid(t, 'enabled'))) }));
  const aTracks = kids(path(seq, 'media', 'audio'), 'track').map((t) => ({ kind: 'audio', items: readTrack(t, 'audio'), enabled: !/false/i.test(txt(kid(t, 'enabled'))) }));
  // Premiere writes the sound of every video clip again on audio tracks: keep it on the video clip instead
  const vKeys = new Set(vTracks.flatMap((t) => t.items.filter((i) => i.kind === 'media').map((i) => `${i.fileId}|${i.start.toFixed(3)}|${i.dur.toFixed(3)}`)));
  for (const t of aTracks) t.items = t.items.filter((i) => !(vKeys.has(`${i.fileId}|${i.start.toFixed(3)}|${i.dur.toFixed(3)}`) && files.get(i.fileId)?.hasVideo));
  vTracks.forEach((t, i) => t.items.length && ir.tracks.push({ ...t, name: `V${i + 1}` }));
  aTracks.filter((t) => t.items.length).forEach((t, i) => ir.tracks.push({ ...t, name: `A${i + 1}` }));
  for (const m of kids(seq, 'marker')) { const i = +txt(kid(m, 'in')), o = +txt(kid(m, 'out')); ir.markers.push({ time: F(i), duration: o > i ? F(o - i) : 0, label: txt(kid(m, 'name')), note: txt(kid(m, 'comment')), type: 'marker' }); }
  ir.markers = dedupeMarkers(ir.markers);
  return ir;
}

// ── OpenTimelineIO ────────────────────────────────────────────────────
const rt = (r) => (r ? (+r.value || 0) / (+r.rate || 1) : 0);
export function fromOTIO(text) {
  let tl; try { tl = typeof text === 'string' ? JSON.parse(text) : text; } catch { throw new Error('This .otio file is not valid JSON'); }
  if (!/^Timeline\./.test(tl?.OTIO_SCHEMA || '')) throw new Error('This is not an OpenTimelineIO timeline');
  const stack = tl.tracks || { children: [] };
  let fps = 30; const anyRange = JSON.stringify(stack).match(/"rate":\s*([\d.]+)/); if (anyRange) fps = +anyRange[1];
  const md = tl.metadata?.fluxcut || {};
  const ir = { name: tl.name || 'Imported timeline', fps, width: md.width || 1920, height: md.height || 1080, tracks: [], markers: [] };
  const mk = (m, base) => ({ time: Math.max(0, base + rt(m.marked_range?.start_time)), duration: rt(m.marked_range?.duration), label: m.name || '', note: m.comment || '', type: 'marker' });
  for (const m of stack.markers || []) ir.markers.push(mk(m, 0));
  const vis = [], aud = [];
  for (const tr of stack.children || []) {
    if (!/^Track\./.test(tr.OTIO_SCHEMA || '')) continue;
    const kind = /audio/i.test(tr.kind) ? 'audio' : 'video', items = []; let pos = 0, pending = null;
    for (const ch of tr.children || []) {
      const s = ch.OTIO_SCHEMA || '';
      if (/^Transition\./.test(s)) { pending = { type: 'dissolve', duration: rt(ch.in_offset) + rt(ch.out_offset) }; continue; }
      const dur = rt(ch.source_range?.duration);
      if (/^Clip\./.test(s)) {
        const ref = ch.media_reference || {}, warp = (ch.effects || []).find((e) => /LinearTimeWarp|FreezeFrame/.test(e.OTIO_SCHEMA || ''));
        const speed = warp ? (/FreezeFrame/.test(warp.OTIO_SCHEMA) ? 0.01 : +warp.time_scalar || 1) : 1;
        const file = fileName(ref.target_url) || ref.name || ch.name || 'media';
        const avail = ref.available_range ? rt(ref.available_range.start_time) : 0;
        items.push({ kind: 'media', file, start: pos, dur, in: Math.max(0, rt(ch.source_range?.start_time) - avail), speed, enabled: ch.enabled !== false, volDb: ch.metadata?.fluxcut?.volumeDb || 0, audioOnly: kind === 'audio', assetDuration: ref.available_range ? rt(ref.available_range.duration) : null, transition: pending, name: ch.name });
        for (const m of ch.markers || []) ir.markers.push(mk(m, pos - rt(ch.source_range?.start_time)));
      }
      pending = null; pos += dur;
    }
    (kind === 'audio' ? aud : vis).push({ kind, name: tr.name, enabled: tr.enabled !== false, items });
  }
  vis.forEach((t, i) => t.items.length && ir.tracks.push({ ...t, name: t.name || `V${i + 1}` }));
  aud.forEach((t, i) => t.items.length && ir.tracks.push({ ...t, name: t.name || `A${i + 1}` }));
  ir.markers = dedupeMarkers(ir.markers);
  return ir;
}

// ── CMX 3600 EDL ──────────────────────────────────────────────────────
/** "01:00:10:12" or drop-frame "01:00:10;12" → frames. */
export function tcFrames(tc, tb, drop = false) {
  const m = /^(\d+):(\d+):(\d+)[:;.,](\d+)$/.exec(tc.trim()); if (!m) return NaN;
  const [h, mi, s, f] = m.slice(1).map(Number);
  if (!drop) return ((h * 60 + mi) * 60 + s) * tb + f;
  const d = Math.round(tb / 15), totalMin = h * 60 + mi; // 2 frames per minute for 29.97, 4 for 59.94, except every 10th
  return ((h * 60 + mi) * 60 + s) * tb + f - d * (totalMin - Math.floor(totalMin / 10));
}
export function fromEDL(text, { fps = null } = {}) {
  const lines = text.split(/\r?\n/);
  let title = 'Imported EDL', drop = false;
  for (const l of lines) { const t = /^TITLE:\s*(.*)$/i.exec(l); if (t) title = t[1].trim() || title; if (/^FCM:\s*DROP/i.test(l)) drop = true; }
  const tb = fps ? Math.round(fps) : drop ? 30 : 30, rate = fps || (drop ? 30 / 1.001 : 30);
  const events = []; let cur = null;
  const EV = /^(\d{3,6})\s+(\S+)\s+(\S+)\s+(C|D|W\d+|K\s*B?|K)\s*(\d+)?\s+(\d\d:\d\d:\d\d[:;]\d\d)\s+(\d\d:\d\d:\d\d[:;]\d\d)\s+(\d\d:\d\d:\d\d[:;]\d\d)\s+(\d\d:\d\d:\d\d[:;]\d\d)/;
  for (const l of lines) {
    const m = EV.exec(l.trim());
    if (m) {
      const [, num, reel, ch, type, tdur, si, so, ri, ro] = m;
      const f = (x) => tcFrames(x, tb, drop);
      cur = { num, reel, ch: ch.toUpperCase(), type: type.trim(), tdur: +tdur || 0, si: f(si), so: f(so), ri: f(ri), ro: f(ro), name: null, speed: null };
      events.push(cur); continue;
    }
    if (!cur) continue;
    const nm = /^\*\s*(FROM|TO|SOURCE)\s+(?:CLIP\s+)?NAME:\s*(.+)$/i.exec(l.trim());
    if (nm) { // a dissolve repeats the event number: FROM names the outgoing clip, TO the incoming one
      const prev = events[events.length - 2], v = nm[2].trim();
      if (/^FROM$/i.test(nm[1]) && cur.type === 'D' && prev?.num === cur.num) prev.name ||= v; else cur.name = v;
      continue;
    }
    const m2 = /^M2\s+\S+\s+(-?[\d.]+)\s/i.exec(l.trim()); if (m2) { cur.speed = +m2[1] / rate; continue; }
    if (/^\*\s*DISABLED/i.test(l.trim())) cur.disabled = true;
  }
  const markers = [];
  for (const l of lines) { const lm = /^\*\s*LOC:\s*(\d\d:\d\d:\d\d[:;]\d\d)\s+(\w+)?\s*(.*)$/i.exec(l.trim()); if (lm) markers.push({ tc: tcFrames(lm[1], tb, drop), color: lm[2], label: lm[3].trim() }); }
  const real = events.filter((e) => !/^(BL|BLK|BLACK|AX)$/i.test(e.reel) || e.name);
  const rec0 = real.length ? Math.floor(Math.min(...real.map((e) => e.ri)) / (3600 * tb)) * 3600 * tb : 0;
  const F = (fr) => fr / rate;
  const v = [], a = [];
  for (const e of real) {
    const isVideo = /V|B/.test(e.ch), isAudio = /A/.test(e.ch) && !isVideo;
    const recDur = e.ro - e.ri; if (recDur <= 0) continue;
    const speed = e.speed ?? 1;
    const item = { kind: 'media', file: e.name || e.reel, start: F(e.ri - rec0), dur: F(recDur), in: F(e.si), speed: +speed.toFixed(4), enabled: !e.disabled, volDb: 0, audioOnly: isAudio, hasAudio: /A/.test(e.ch) };
    if (e.type === 'D' && e.tdur) item.transition = { type: 'dissolve', duration: F(e.tdur) };
    // a dissolve event repeats the event number: the first line is the outgoing clip (often 0 length), skip duplicates
    (isAudio ? a : v).push(item);
  }
  const ir = { name: title, fps: rate, width: 1920, height: 1080, tracks: [], markers: markers.map((m) => ({ time: Math.max(0, F(m.tc - rec0)), duration: 0, label: m.label, note: '', type: /BLUE/i.test(m.color || '') ? 'chapter' : 'marker' })) };
  if (v.length) ir.tracks.push({ kind: 'video', name: 'V1', enabled: true, items: v });
  if (a.length) ir.tracks.push({ kind: 'audio', name: 'A1', enabled: true, items: a });
  return ir;
}

/** Linked sound written again on an audio track (same file, same place) stays with its video clip instead. */
export function dedupeLinked(ir) {
  const key = (i) => `${i.file}|${i.start.toFixed(3)}|${i.dur.toFixed(3)}`;
  const vis = new Set(ir.tracks.filter((t) => t.kind !== 'audio').flatMap((t) => t.items.filter((i) => i.kind === 'media' && !IMG.test(i.file)).map(key)));
  for (const t of ir.tracks) if (t.kind === 'audio') t.items = t.items.filter((i) => !(vis.has(key(i)) && !AUD.test(i.file)));
  ir.tracks = ir.tracks.filter((t) => t.items.length);
  return ir;
}
/** Pick the parser from the file name or contents. */
export function parseTimeline(text, name = '', opts = {}) {
  const r = detect(text, name, opts); dedupeLinked(r.ir); return r;
}
function detect(text, name, opts) {
  const n = name.toLowerCase(), head = text.slice(0, 2000);
  if (n.endsWith('.otio') || /"OTIO_SCHEMA"/.test(head)) return { format: 'otio', ir: fromOTIO(text) };
  if (n.endsWith('.edl') || (/^\s*(TITLE:|FCM:|\d{3}\s)/m.test(head) && !/</.test(head))) return { format: 'edl', ir: fromEDL(text, { fps: opts.fps }) };
  if (/<fcpxml/i.test(head) || n.endsWith('.fcpxml')) return { format: 'fcpxml', ir: fromFCPXML(text) };
  if (/<xmeml/i.test(head)) return { format: 'xmeml', ir: fromXMEML(text) };
  throw new Error('Unknown timeline format: use FCPXML, Premiere XML, OTIO or EDL');
}
export const TIMELINE_EXT = /\.(fcpxml|xml|otio|edl)$/i;

/** Every media file the timeline needs, with what it is used as. */
export function mediaList(ir) {
  const m = new Map();
  for (const t of ir.tracks) for (const it of t.items) {
    if (it.kind !== 'media') continue;
    const e = m.get(it.file) || { file: it.file, kind: null, duration: 0, width: 0, height: 0, hasAudio: false };
    const need = it.in + it.dur * Math.abs(it.speed || 1);
    e.duration = Math.max(e.duration, it.assetDuration || 0, need);
    e.kind = e.kind || (IMG.test(it.file) || it.still ? 'image' : AUD.test(it.file) || (it.audioOnly && !VIDX.test(it.file)) ? 'audio' : 'video');
    if (!it.audioOnly && e.kind === 'audio' && !AUD.test(it.file)) e.kind = 'video';
    e.width ||= it.width || 0; e.height ||= it.height || 0; e.hasAudio ||= !!it.hasAudio || it.audioOnly;
    m.set(it.file, e);
  }
  return [...m.values()];
}

const baseName = (s) => String(s || '').toLowerCase().replace(/\.[^.]+$/, '');
/**
 * Build a FluxCut project from a timeline description.
 * lookup(file, kind) → an existing asset to reuse (matched by file name), or null → an offline asset is created.
 * Returns { project, matched, missing: [file names] }.
 */
export function buildProject(ir, lookup = () => null) {
  const p = newProject(ir.name || 'Imported timeline');
  const W = Math.round(ir.width || 1920), H = Math.round(ir.height || 1080);
  Object.assign(p.settings, { width: W, height: H, fps: +(+ir.fps || 30).toFixed(3), aspect: aspectName(W, H) });
  p.tracks = [];
  const assets = new Map(), missing = [];
  for (const m of mediaList(ir)) {
    const hit = lookup(m.file, m.kind);
    if (hit) { assets.set(m.file, hit.id); p.assets[hit.id] = structuredClone(hit); continue; }
    const id = uid('ast');
    p.assets[id] = { id, name: m.file, kind: m.kind, mime: '', size: 0, duration: m.kind === 'image' ? Infinity : +m.duration.toFixed(3), width: m.width || (m.kind === 'audio' ? 0 : W), height: m.height || (m.kind === 'audio' ? 0 : H), hasAudio: m.kind !== 'image' && m.hasAudio, internal: false, createdAt: Date.now(), imported: true };
    assets.set(m.file, id); missing.push(m.file);
  }
  const vis = ir.tracks.filter((t) => t.kind !== 'audio'), aud = ir.tracks.filter((t) => t.kind === 'audio');
  const hasTitles = vis.some((t) => t.items.some((i) => i.kind === 'title'));
  const textTrack = hasTitles ? newTrack('text', 'T1') : null;
  const vt = vis.map((t, i) => ({ src: t, tr: Object.assign(newTrack('video', `V${i + 1}`), { hidden: t.enabled === false }) }));
  const at = aud.map((t, i) => ({ src: t, tr: Object.assign(newTrack('audio', `A${i + 1}`), { muted: t.enabled === false }) }));
  if (!vt.length) vt.push({ src: { items: [] }, tr: newTrack('video', 'V1') });
  if (!at.length) at.push({ src: { items: [] }, tr: newTrack('audio', 'A1') });
  p.tracks = [...(textTrack ? [textTrack] : []), ...vt.map((x) => x.tr).reverse(), ...at.map((x) => x.tr)];
  let count = 0;
  const place = (it, tr) => {
    let c;
    if (it.kind === 'title') {
      c = newClip('text', { trackId: (textTrack || tr).id, start: it.start, duration: it.dur, name: it.text.slice(0, 40), text: { content: it.text, size: 72, animIn: 'none', animOut: 'none' } });
    } else {
      const a = p.assets[assets.get(it.file)]; if (!a) return;
      const type = a.kind === 'audio' || it.audioOnly && a.kind !== 'image' && tr.kind === 'audio' ? 'audio' : a.kind === 'image' ? 'image' : 'video';
      c = newClip(type, { assetId: a.id, trackId: tr.id, start: it.start, duration: it.dur, in: type === 'image' ? 0 : it.in, name: it.name || a.name });
      const sp = Math.abs(it.speed || 1);
      if (type !== 'image' && Math.abs(sp - 1) > 1e-4) c.props.speed.v = sp;
      if (it.speed < 0 && type !== 'image') c.reverse = true;
      if (it.volDb) c.props.volume.v = it.volDb;
    }
    c.start = +c.start.toFixed(6); c.duration = Math.max(1 / (ir.fps || 30), +c.duration.toFixed(6));
    if (it.enabled === false) c.enabled = false;
    if (it.transition?.duration > 0) c.transitionIn = { type: it.transition.type || 'dissolve', duration: +Math.min(it.transition.duration, c.duration).toFixed(3) };
    p.clips[c.id] = c; count++;
  };
  for (const { src, tr } of [...vt, ...at]) for (const it of src.items) place(it, tr);
  p.markers = (ir.markers || []).map((m) => ({ id: uid('mk'), time: +m.time.toFixed(4), type: m.type === 'chapter' ? 'chapter' : 'marker', label: m.label || '', note: m.note || '', duration: m.duration || 0, color: m.type === 'chapter' ? '#3b82f6' : '#f59e0b' }));
  return { project: p, count, matched: assets.size - missing.length, missing };
}
function aspectName(w, h) {
  const r = w / h, known = { '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:5': 0.8, '4:3': 4 / 3, '21:9': 21 / 9 };
  for (const [k, v] of Object.entries(known)) if (Math.abs(r - v) < 0.02) return k;
  return 'custom';
}
/** Match by exact file name, then by name without extension (a proxy or a re-wrap often keeps the base name). */
export function assetLookup(assetList) {
  const exact = new Map(), base = new Map();
  for (const a of assetList) { if (a.internal) continue; exact.set(String(a.name).toLowerCase(), a); if (!base.has(baseName(a.name))) base.set(baseName(a.name), a); }
  return (file, kind) => {
    const a = exact.get(String(file).toLowerCase()) || base.get(baseName(file));
    if (!a) return null;
    if (kind === 'image' && a.kind !== 'image') return null;
    return a;
  };
}
