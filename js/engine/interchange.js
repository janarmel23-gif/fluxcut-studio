// Timeline interchange for other editors:
//  • FCPXML 1.10 (Final Cut Pro, DaVinci Resolve) · Premiere Pro XML (xmeml 4; Premiere, Resolve, Avid)
//  • OpenTimelineIO JSON (.otio) · CMX 3600 EDL (one video track + audio)
// Exports positions, trims, constant speed / reverse, volume, enabled state and markers. Media is referenced
// by file name (the browser never sees full paths) so the other app asks to relink. Compound and multicam
// clips are flattened first; titles, shapes and other generated clips are counted as skipped.
import { flatProject } from '../core/compound.js';
import { trackClips, clipEnd, projectDuration, srcSpan } from '../core/model.js';

const esc = (s) => String(s ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
const fileUrl = (a, localhost = false) => `file://${localhost ? 'localhost' : ''}/${encodeURIComponent(a.name || a.id)}`;
const MEDIA = new Set(['video', 'audio', 'image']);

/** Frame rate as editors write it: integer timebase + NTSC flag (23.976, 29.97, 59.94). */
export function rateOf(fps) {
  const ntsc = Math.abs(fps - Math.round(fps)) > 0.001;
  const tb = Math.round(ntsc ? fps * 1.001 : fps);
  return { fps: ntsc ? tb / 1.001 : tb, tb, ntsc };
}
/** Non-drop-frame timecode for a frame count. */
export function tcOf(frames, tb) {
  const f = Math.max(0, Math.round(frames)); const p2 = (n) => String(n).padStart(2, '0');
  return `${p2(Math.floor(f / (tb * 3600)))}:${p2(Math.floor(f / (tb * 60)) % 60)}:${p2(Math.floor(f / tb) % 60)}:${p2(f % tb)}`;
}

/** Collect exportable items per track (bottom-up video, then audio) in frames of the sequence rate. */
export function collect(project) {
  const p = flatProject(project); const R = rateOf(p.settings.fps || 30); const F = (t) => Math.round(t * R.fps);
  let skipped = 0;
  const item = (c, a, t) => {
    const start = F(c.start), dur = Math.max(1, F(clipEnd(c)) - start), still = a.kind === 'image';
    const span = still ? c.duration : srcSpan(c);
    let speed = still ? 1 : span / Math.max(1e-6, c.duration); speed = Math.abs(speed - 1) < 1e-3 ? 1 : +speed.toFixed(4);
    if (c.reverse && !still) speed = -speed;
    return { c, a, track: t, start, dur, in: still ? 0 : F(c.in), span: still ? dur : Math.max(1, F(span)), speed, still, enabled: c.enabled !== false && !t.hidden, volDb: c.props?.volume?.v || 0, name: c.name || a.name };
  };
  const video = [], audio = [], linked = [];
  for (const t of p.tracks.filter((x) => x.kind !== 'audio').reverse()) {
    const items = [], link = [];
    for (const c of trackClips(p, t.id)) {
      const a = p.assets[c.assetId];
      if (!MEDIA.has(c.type) || !a || c.type === 'audio') { if (c.type !== 'audio' && c.type !== 'null' && c.type !== 'adjustment') skipped++; continue; }
      const it = item(c, a, t); items.push(it);
      if (c.type === 'video' && a.hasAudio && !c.audio?.detached && !c.audio?.muted) { it.linked = true; link.push({ ...it, linked: true }); }
    }
    video.push({ track: t, items });
    if (link.length) linked.push({ track: { id: t.id + ':a', name: `${t.name} audio`, kind: 'audio' }, items: link });
  }
  for (const t of p.tracks.filter((x) => x.kind === 'audio')) {
    const items = [];
    for (const c of trackClips(p, t.id)) { const a = p.assets[c.assetId]; if (c.type !== 'audio' || !a) continue; const it = item(c, a, t); it.enabled = it.enabled && !t.muted && !c.audio?.muted; items.push(it); }
    audio.push({ track: t, items });
  }
  audio.unshift(...linked);
  const markers = (p.markers || []).filter((m) => m.type !== 'beat').map((m) => ({ f: F(m.time), dur: Math.max(0, F(m.duration || 0)), label: m.label || (m.type === 'chapter' ? 'Chapter' : 'Marker'), note: m.note || '', color: m.color, type: m.type }));
  return { p, R, F, video, audio, markers, skipped, total: Math.max(1, F(projectDuration(p))) };
}

// ── FCPXML 1.10 ──────────────────────────────────────────────────────
export function toFCPXML(C) {
  const { p, R } = C; const W = p.settings.width, H = p.settings.height;
  const T = (f) => (f === 0 ? '0s' : R.ntsc ? `${f * 1001}/${R.tb * 1000}s` : `${f * 100}/${R.tb * 100}s`);
  const fd = R.ntsc ? `1001/${R.tb * 1000}s` : `100/${R.tb * 100}s`;
  const res = [`<format id="r1" name="FFVideoFormat${H}p${R.tb}" frameDuration="${fd}" width="${W}" height="${H}" colorSpace="1-1-1 (Rec. 709)"/>`];
  const ids = new Map(); let n = 2;
  const ref = (a) => {
    if (ids.has(a.id)) return ids.get(a.id);
    let fmt = '';
    if (a.kind !== 'audio') { const fid = 'r' + n++; fmt = ` format="${fid}"`; res.push(a.kind === 'image' ? `<format id="${fid}" name="FFVideoFormatRateUndefined" width="${a.width || W}" height="${a.height || H}"/>` : `<format id="${fid}" frameDuration="${fd}" width="${a.width || W}" height="${a.height || H}"/>`); }
    const id = 'r' + n++; ids.set(a.id, id);
    const durF = a.kind === 'image' ? 0 : Math.round((a.duration || 0) * R.fps);
    res.push(`<asset id="${id}" name="${esc(a.name)}" uid="${esc(a.id)}" start="0s" duration="${T(durF)}" hasVideo="${a.kind !== 'audio' ? 1 : 0}" hasAudio="${a.kind === 'audio' || a.hasAudio ? 1 : 0}"${fmt}${a.kind === 'audio' || a.hasAudio ? ' audioSources="1" audioChannels="2" audioRate="48000"' : ''}>\n        <media-rep kind="original-media" src="${esc(fileUrl(a))}"/>\n      </asset>`);
    return id;
  };
  const body = (it) => {
    const parts = [];
    if (it.speed !== 1) { const a0 = it.speed > 0 ? it.in : it.in + it.span, a1 = it.speed > 0 ? it.in + it.span : it.in; parts.push(`<timeMap><timept time="0s" value="${T(a0)}" interp="linear"/><timept time="${T(it.dur)}" value="${T(a1)}" interp="linear"/></timeMap>`); }
    if (it.volDb && (it.c.type === 'audio' || it.linked)) parts.push(`<adjust-volume amount="${it.volDb.toFixed(1)}dB"/>`);
    return parts.join('');
  };
  const startAttr = (it) => (it.speed !== 1 ? '' : ` start="${T(it.in)}"`);
  const clipEl = (it, lane) => {
    const r = ref(it.a), common = `ref="${r}" lane="${lane}" offset="${T(it.start)}" name="${esc(it.name)}"${startAttr(it)} duration="${T(it.dur)}"${it.enabled ? '' : ' enabled="0"'}`;
    const inner = body(it);
    if (it.still) return `<video ${common.replace(startAttr(it), '')}/>`;
    if (it.c.type === 'audio') return it.a.kind === 'audio' ? `<asset-clip ${common} tcFormat="NDF">${inner}</asset-clip>` : `<audio ${common} role="dialogue">${inner}</audio>`;
    return it.linked ? `<asset-clip ${common} tcFormat="NDF">${inner}</asset-clip>` : `<video ${common}>${inner}</video>`;
  };
  const conn = [];
  C.video.forEach((tr, i) => tr.items.forEach((it) => conn.push(clipEl(it, i + 1))));
  C.audio.filter((tr) => !String(tr.track.id).endsWith(':a')).forEach((tr, j) => tr.items.forEach((it) => conn.push(clipEl(it, -(j + 1)))));
  for (const m of C.markers) conn.push(m.type === 'chapter' ? `<chapter-marker start="${T(m.f)}" duration="${fd}" value="${esc(m.label)}"/>` : `<marker start="${T(m.f)}" duration="${m.dur ? T(m.dur) : fd}" value="${esc(m.label)}"${m.note ? ` note="${esc(m.note)}"` : ''}/>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE fcpxml>
<fcpxml version="1.10">
  <resources>
      ${res.join('\n      ')}
  </resources>
  <library>
    <event name="FluxCut Studio">
      <project name="${esc(p.name)}">
        <sequence format="r1" duration="${T(C.total)}" tcStart="0s" tcFormat="NDF" audioLayout="stereo" audioRate="48k">
          <spine>
            <gap name="Gap" offset="0s" start="0s" duration="${T(C.total)}">
              ${conn.join('\n              ')}
            </gap>
          </spine>
        </sequence>
      </project>
    </event>
  </library>
</fcpxml>
`;
}

// ── Premiere Pro XML (xmeml 4) ───────────────────────────────────────
export function toXMEML(C) {
  const { p, R } = C; const W = p.settings.width, H = p.settings.height;
  const rateX = `<rate><timebase>${R.tb}</timebase><ntsc>${R.ntsc ? 'TRUE' : 'FALSE'}</ntsc></rate>`;
  const files = new Map(); let fileN = 1, itemN = 1;
  const fileEl = (it) => {
    const a = it.a; if (files.has(a.id)) return `<file id="${files.get(a.id)}"/>`;
    const id = `file-${fileN++}`; files.set(a.id, id);
    const durF = a.kind === 'image' ? C.total : Math.round((a.duration || 0) * R.fps);
    const vid = a.kind !== 'audio' ? `<video><samplecharacteristics>${rateX}<width>${a.width || W}</width><height>${a.height || H}</height></samplecharacteristics></video>` : '';
    const aud = a.kind === 'audio' || a.hasAudio ? '<audio><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics><channelcount>2</channelcount></audio>' : '';
    return `<file id="${id}"><name>${esc(a.name)}</name><pathurl>${esc(fileUrl(a, true))}</pathurl>${rateX}<duration>${durF}</duration><media>${vid}${aud}</media></file>`;
  };
  const speedFx = (it, media) => (it.speed === 1 ? '' : `<filter><effect><name>Time Remap</name><effectid>timeremap</effectid><effectcategory>motion</effectcategory><effecttype>motion</effecttype><mediatype>${media}</mediatype><parameter authoringApp="PremierePro"><parameterid>variablespeed</parameterid><name>variablespeed</name><valuemin>0</valuemin><valuemax>1</valuemax><value>0</value></parameter><parameter authoringApp="PremierePro"><parameterid>speed</parameterid><name>speed</name><valuemin>-100000</valuemin><valuemax>100000</valuemax><value>${(Math.abs(it.speed) * 100).toFixed(2)}</value></parameter><parameter authoringApp="PremierePro"><parameterid>reverse</parameterid><name>reverse</name><value>${it.speed < 0 ? 'TRUE' : 'FALSE'}</value></parameter><parameter authoringApp="PremierePro"><parameterid>frameblending</parameterid><name>frameblending</name><value>FALSE</value></parameter></effect></filter>`);
  const levelFx = (it) => (it.volDb ? `<filter><effect><name>Audio Levels</name><effectid>audiolevels</effectid><effectcategory>audiolevels</effectcategory><effecttype>audiolevels</effecttype><mediatype>audio</mediatype><parameter><parameterid>level</parameterid><name>Level</name><valuemin>0</valuemin><valuemax>3.98109</valuemax><value>${Math.pow(10, it.volDb / 20).toFixed(5)}</value></parameter></effect></filter>` : '');
  const clipItem = (it, media) => {
    const assetDur = it.a.kind === 'image' ? C.total : Math.round((it.a.duration || 0) * R.fps);
    return `<clipitem id="clipitem-${itemN++}"><name>${esc(it.name)}</name><enabled>${it.enabled ? 'TRUE' : 'FALSE'}</enabled><duration>${assetDur}</duration>${rateX}<start>${it.start}</start><end>${it.start + it.dur}</end><in>${it.in}</in><out>${it.in + (it.still ? it.dur : it.span)}</out>${fileEl(it)}${media === 'audio' ? '<sourcetrack><mediatype>audio</mediatype><trackindex>1</trackindex></sourcetrack>' : ''}${speedFx(it, media)}${media === 'audio' ? levelFx(it) : ''}</clipitem>`;
  };
  const vTracks = C.video.map((tr) => `<track>${tr.items.map((it) => clipItem(it, 'video')).join('')}<enabled>${tr.track.hidden ? 'FALSE' : 'TRUE'}</enabled><locked>FALSE</locked></track>`).join('\n');
  const aTracks = C.audio.map((tr) => `<track>${tr.items.map((it) => clipItem(it, 'audio')).join('')}<enabled>${tr.track.muted ? 'FALSE' : 'TRUE'}</enabled><locked>FALSE</locked></track>`).join('\n');
  const marks = C.markers.map((m) => `<marker><comment>${esc(m.note)}</comment><name>${esc(m.label)}</name><in>${m.f}</in><out>${m.dur ? m.f + m.dur : -1}</out></marker>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE xmeml>
<xmeml version="4">
<sequence id="sequence-1">
<name>${esc(p.name)}</name>
<duration>${C.total}</duration>
${rateX}
<timecode>${rateX}<string>00:00:00:00</string><frame>0</frame><displayformat>NDF</displayformat></timecode>
<media>
<video>
<format><samplecharacteristics>${rateX}<width>${W}</width><height>${H}</height><anamorphic>FALSE</anamorphic><pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance></samplecharacteristics></format>
${vTracks}
</video>
<audio>
<numOutputChannels>2</numOutputChannels>
<format><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics></format>
${aTracks}
</audio>
</media>
${marks}
</sequence>
</xmeml>
`;
}

// ── OpenTimelineIO ───────────────────────────────────────────────────
const OTIO_COLORS = { '#f59e0b': 'ORANGE', '#ef4444': 'RED', '#22c55e': 'GREEN', '#3b82f6': 'BLUE', '#a855f7': 'PURPLE', '#ec4899': 'PINK', '#22d3ee': 'CYAN', '#eab308': 'YELLOW', '#ffffff': 'WHITE' };
export function toOTIO(C) {
  const { p, R } = C;
  const RT = (v) => ({ OTIO_SCHEMA: 'RationalTime.1', rate: R.fps, value: v });
  const TR = (s, d) => ({ OTIO_SCHEMA: 'TimeRange.1', start_time: RT(s), duration: RT(d) });
  const base = (name) => ({ name, effects: [], markers: [], enabled: true, metadata: {} });
  const clip = (it) => ({
    OTIO_SCHEMA: 'Clip.1', ...base(it.name), enabled: it.enabled, source_range: TR(it.in, it.dur),
    media_reference: { OTIO_SCHEMA: 'ExternalReference.1', name: it.a.name, target_url: fileUrl(it.a), available_range: it.still ? null : TR(0, Math.round((it.a.duration || 0) * R.fps)), metadata: {} },
    effects: it.speed !== 1 ? [{ OTIO_SCHEMA: 'LinearTimeWarp.1', name: 'Speed', effect_name: 'LinearTimeWarp', time_scalar: it.speed, metadata: {} }] : [],
    metadata: { fluxcut: { clipId: it.c.id, volumeDb: it.volDb } },
  });
  const track = (tr, kind) => {
    const children = []; let pos = 0;
    for (const it of tr.items) {
      if (it.start < pos) continue; // overlapping clip on one track: not representable
      if (it.start > pos) children.push({ OTIO_SCHEMA: 'Gap.1', ...base(''), source_range: TR(0, it.start - pos) });
      children.push(clip(it)); pos = it.start + it.dur;
    }
    return { OTIO_SCHEMA: 'Track.1', ...base(tr.track.name), enabled: kind === 'Audio' ? !tr.track.muted : !tr.track.hidden, kind, source_range: null, children };
  };
  const markers = C.markers.map((m) => ({ OTIO_SCHEMA: 'Marker.2', name: m.label, color: OTIO_COLORS[(m.color || '').toLowerCase()] || 'ORANGE', marked_range: TR(m.f, m.dur), comment: m.note, metadata: {} }));
  const tl = { OTIO_SCHEMA: 'Timeline.1', name: p.name, global_start_time: RT(0), metadata: { fluxcut: { width: p.settings.width, height: p.settings.height } },
    tracks: { OTIO_SCHEMA: 'Stack.1', ...base('tracks'), markers, source_range: null, children: [...C.video.map((t) => track(t, 'Video')), ...C.audio.map((t) => track(t, 'Audio'))] } };
  return JSON.stringify(tl, null, 2);
}

// ── CMX 3600 EDL ─────────────────────────────────────────────────────
export function toEDL(C) {
  const { p, R } = C; const tc = (f) => tcOf(f, R.tb); const REC0 = 3600 * R.tb; // record timecode starts at 01:00:00:00
  const v = C.video.find((t) => t.items.length)?.items || [];
  const a = C.audio.find((t) => !String(t.track.id).endsWith(':a') && t.items.length)?.items || [];
  const events = [...v.map((it) => ({ it, ch: it.linked ? 'AA/V' : 'V' })), ...a.map((it) => ({ it, ch: 'AA' }))].sort((x, y) => x.it.start - y.it.start || (x.ch === 'AA' ? 1 : -1));
  const out = [`TITLE: ${p.name.replace(/[\r\n]+/g, ' ').slice(0, 70)}`, 'FCM: NON-DROP FRAME', ''];
  events.forEach(({ it, ch }, i) => {
    const reel = ((it.a.name || 'AX').replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 8) || 'AX').toUpperCase();
    const srcIn = it.in, srcOut = it.in + (it.still ? it.dur : Math.round(it.dur * Math.abs(it.speed)));
    out.push(`${String(i + 1).padStart(3, '0')}  ${reel.padEnd(8)} ${ch.padEnd(5)} C        ${tc(srcIn)} ${tc(srcOut)} ${tc(REC0 + it.start)} ${tc(REC0 + it.start + it.dur)}`);
    if (it.speed !== 1) out.push(`M2   ${reel.padEnd(8)}       ${(it.speed < 0 ? '-' : '') + (R.tb * Math.abs(it.speed)).toFixed(1).padStart(5, '0')}                ${tc(srcIn)}`);
    out.push(`* FROM CLIP NAME: ${it.a.name}`);
    if (!it.enabled) out.push('* DISABLED IN FLUXCUT');
    out.push('');
  });
  for (const m of C.markers) out.push(`* LOC: ${tc(REC0 + m.f)} ${(m.type === 'chapter' ? 'BLUE' : 'YELLOW').padEnd(7)} ${m.label}${m.note ? ' — ' + m.note : ''}`);
  return out.join('\r\n') + '\r\n';
}

/** format: 'fcpxml' | 'xmeml' | 'otio' | 'edl' → { text, ext, mime, count, skipped } */
export function exportInterchange(project, format) {
  const C = collect(project);
  const count = [...C.video, ...C.audio.filter((t) => !String(t.track.id).endsWith(':a'))].reduce((n, t) => n + t.items.length, 0);
  const meta = { count, skipped: C.skipped };
  switch (format) {
    case 'xmeml': return { text: toXMEML(C), ext: 'xml', mime: 'application/xml', ...meta };
    case 'otio': return { text: toOTIO(C), ext: 'otio', mime: 'application/json', ...meta };
    case 'edl': return { text: toEDL(C), ext: 'edl', mime: 'text/plain', ...meta };
    default: return { text: toFCPXML(C), ext: 'fcpxml', mime: 'application/xml', ...meta };
  }
}
