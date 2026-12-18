// Export dialog: video (H.264 / HEVC / AV1 / VP9 / VP8, quality steps, transparency, 10-bit HDR, straight to disk;
// ProRes / DNxHR MOV through the on-device converter),
// animated GIF, PNG / JPG / WebP image sequence (folder or ZIP), audio only (WAV / M4A / Opus),
// still image, and timeline interchange for other editors (FCPXML, Premiere XML, OpenTimelineIO, EDL).
import { h, fmtTC, downloadBlob } from '../core/util.js';
import { store } from '../core/store.js';
import { projectDuration, clipEnd } from '../core/model.js';
import { rootProject } from '../core/compound.js';
import { timelines, activeTimeline, timelineProject } from '../core/timelines.js';
import { LOUDNESS_TARGETS, normalizeLoudness } from '../engine/loudness.js';
import { exportVideo, exportStill, exportGif, exportImageSequence, exportAudio, exportStems, pickSaveHandle, writeBlobTo, canWebCodecs, canSaveToDisk, canSaveToFolder, codecSupported, resolveCodec, VIDEO_CODECS, QUALITY, suggestBitrate } from '../engine/export.js';
import { gpuAvailable } from '../engine/gl.js';
import { hdrCodecs } from '../engine/hdr.js';
import { DELIVERY, DELIVERY_MAX_MB, deliveryMB, CONVERTER_MB } from '../engine/convert.js';
import { exportDelivery } from '../engine/deliver.js';
import { deviceProfile, estimateExport, TIERS } from './deviceCheck.js';
import { toast, modal, selectEl, checkbox } from './common.js';

export const EXPORT_PRESETS = {
  custom: { label: 'Custom' },
  yt1080: { label: 'YouTube 1080p30', format: 'mp4', codec: 'h264', quality: 'high', res: 1080, fps: 30, loud: 'youtube', aspect: '16:9' },
  yt1080_60: { label: 'YouTube 1080p60 (gaming)', format: 'mp4', codec: 'h264', quality: 'high', res: 1080, fps: 60, loud: 'youtube', aspect: '16:9' },
  yt1440: { label: 'YouTube 1440p (sharper on upload)', format: 'mp4', codec: 'h264', quality: 'high', res: 1440, fps: 60, loud: 'youtube', aspect: '16:9' },
  yt4k: { label: 'YouTube 4K', format: 'mp4', codec: 'h264', quality: 'high', res: 2160, fps: 30, loud: 'youtube', aspect: '16:9', disk: true },
  yt4kHevc: { label: '4K HEVC (half the size)', format: 'mp4', codec: 'hevc', quality: 'high', res: 2160, fps: 30, loud: 'youtube', disk: true },
  any4k: { label: '4K on any computer (CPU only, no graphics card needed)', format: 'mp4', codec: 'h264', quality: 'high', res: 2160, fps: 30, loud: 'youtube', disk: true, encoder: 'cpu' },
  yt8k: { label: 'YouTube 8K (AV1, works without a graphics card)', format: 'mp4', codec: 'av1', quality: 'high', res: 4320, fps: 30, loud: 'youtube', aspect: '16:9', disk: true },
  vp9_8k: { label: '8K VP9 MP4 (CPU)', format: 'mp4', codec: 'vp9', quality: 'high', res: 4320, fps: 30, disk: true, encoder: 'cpu' },
  shorts: { label: 'Shorts / TikTok / Reels 1080×1920', format: 'mp4', codec: 'h264', quality: 'high', res: 1080, fps: 30, loud: 'tiktok', aspect: '9:16' },
  shorts60: { label: 'Shorts 60 fps (gaming)', format: 'mp4', codec: 'h264', quality: 'high', res: 1080, fps: 60, loud: 'tiktok', aspect: '9:16' },
  twitch: { label: 'Twitch / stream VOD 1080p60', format: 'mp4', codec: 'h264', quality: 'standard', res: 1080, fps: 60, loud: 'twitch', aspect: '16:9' },
  ig45: { label: 'Instagram feed 4:5', format: 'mp4', codec: 'h264', quality: 'standard', res: 1080, fps: 30, loud: 'tiktok', aspect: '4:5' },
  master: { label: 'Master file (maximum quality)', format: 'mp4', codec: 'h264', quality: 'max', res: 'project', disk: true },
  best: { label: 'Best quality — visually lossless (large file)', format: 'mp4', codec: 'h264', quality: 'best', res: 'project', disk: true },
  small: { label: 'Small file (AV1)', format: 'mp4', codec: 'av1', quality: 'standard', res: 'project' },
  alpha: { label: 'Transparent overlay (WebM + alpha)', format: 'webm', codec: 'vp9', quality: 'high', res: 'project', alpha: true },
  quick: { label: 'Quick share 720p', format: 'mp4', codec: 'h264', quality: 'draft', res: 720, fps: 30 },
};

const TABS = [['video', 'Video'], ['gif', 'GIF'], ['seq', 'Image sequence'], ['audio', 'Audio only'], ['image', 'Still image'], ['xml', 'Timeline (XML / EDL)']];
const XML_FORMATS = {
  fcpxml: 'FCPXML 1.10 — Final Cut Pro, DaVinci Resolve',
  xmeml: 'Premiere Pro XML (xmeml 4) — Premiere, Resolve, Avid',
  otio: 'OpenTimelineIO (.otio) — Resolve, Nuke Studio, Hiero',
  edl: 'CMX 3600 EDL — any editor / colour suite (one video track)',
};

const EXPORT_TABS = ['video', 'gif', 'seq', 'audio', 'image', 'xml']; // anything else (e.g. a click event) opens Video
const ASK_KEY = 'fluxcut.export.askWhere'; // ask for the folder & file name on Export (on unless turned off)
const XML_EXT = { xmeml: ['xml', 'application/xml'], otio: ['otio', 'application/json'], edl: ['edl', 'text/plain'] };
const Q_KEY = 'fluxcut.export.quality'; // the quality you last picked (Best by default)
export function exportDialog(initialTab = 'video', tlId = null) {
  const p0 = store.project, root = tlId ? timelineProject(p0, tlId) : rootProject(p0), other = !!tlId && tlId !== activeTimeline(p0), s = root.settings, dur = projectDuration(root);
  if (dur <= 0) { toast('Timeline is empty — nothing to export'); return; }
  const short = Math.min(s.width, s.height);
  const resOpts = { project: `Project (${s.width}×${s.height})`, 4320: '4320p (8K)', 2880: '2880p (5K)', 2160: '2160p (4K)', 1440: '1440p', 1080: '1080p', 720: '720p', 480: '480p', 360: '360p' };
  const dims = (key) => { if (key === 'project') return [s.width, s.height]; const k = Number(key) / short; return [Math.round((s.width * k) / 2) * 2, Math.round((s.height * k) / 2) * 2]; };
  const sel = store.selectedClips.filter((c) => root.clips[c.id]);
  const ranges = { all: `Entire sequence (${dur.toFixed(1)}s)` };
  if (root.inPoint != null && root.outPoint != null && root.outPoint > root.inPoint) ranges.inout = `In → Out (${(root.outPoint - root.inPoint).toFixed(1)}s)`;
  if (sel.length) { const a = Math.min(...sel.map((c) => c.start)), b = Math.max(...sel.map(clipEnd)); ranges.sel = `Selected clips (${(b - a).toFixed(1)}s)`; }
  const rangeOf = (k) => k === 'inout' ? [root.inPoint, root.outPoint] : k === 'sel' ? [Math.min(...sel.map((c) => c.start)), Math.max(...sel.map(clipEnd))] : [0, dur];
  const fpsOpts = { 23.976: '23.976', 24: '24', 25: '25', 29.97: '29.97', 30: '30', 50: '50', 60: '60', [s.fps]: `${s.fps} (project)` };
  const st = {
    tab: EXPORT_TABS.includes(initialTab) ? initialTab : 'video', preset: 'custom', format: 'mp4', codec: 'h264', quality: QUALITY[localStorage.getItem(Q_KEY)] ? localStorage.getItem(Q_KEY) : 'best', mbps: 0, res: 'project', encoder: 'auto', resolved: null, fps: String(s.fps), range: ranges.inout ? 'inout' : 'all', audio: true, alpha: false, loud: 'off',
    disk: canSaveToDisk() && (dur > 600 || short >= 2160),
    gifW: 480, gifFps: 12, gifDither: true, gifLoop: true, gifAlpha: false,
    seqType: 'image/png', seqRes: 'project', seqFps: String(s.fps), seqAlpha: true, seqDest: canSaveToFolder() ? 'folder' : 'zip',
    aFmt: 'wav', aBits: 24, aLoud: 'off', aDisk: false, aCh: 2, aStems: false,
    ask: canSaveToDisk() && localStorage.getItem(ASK_KEY) !== '0',
    imgType: 'image/png', imgRes: 'project', imgAlpha: false,
    xFmt: 'fcpxml',
    deliver: 'prores422hq', hdr: 'sdr', hdrBoost: false, hdrList: null,
  };
  const support = {}; // codec → bool (probed for this size)
  const body = h('div'); const prog = h('i'); const msg = h('div.small.muted');
  const tabs = h('div.tabs', { style: { margin: '-14px -16px 12px', flexWrap: 'wrap' } });
  const fld = (label, el, hint) => h('div.field', h('label', label), hint ? h('div.row', el, h('span.small.faint', hint)) : el);
  const num = (value, onChange, { min, max, step = 1, width = '80px' } = {}) => { const i = h('input', { type: 'number', value, min, max, step, style: { width } }); i.addEventListener('change', () => onChange(Number(i.value) || 0)); i.addEventListener('keydown', (e) => e.stopPropagation()); return i; };
  const set = (k, v, rerender = true) => { st[k] = v; if (rerender) render(); };
  // 5.1 in M4A / Opus only where the browser has a 6-channel encoder; otherwise a 6-channel WAV is made instead
  const enc6 = { m4a: null, opus: null };
  if (typeof AudioEncoder !== 'undefined') for (const [k, codec] of [['m4a', 'mp4a.40.2'], ['opus', 'opus']]) AudioEncoder.isConfigSupported({ codec, sampleRate: 48000, numberOfChannels: 6, bitrate: 384000 }).then((r) => { enc6[k] = !!r.supported; }, () => { enc6[k] = false; });
  const aFmtEff = () => (st.aCh === 6 && st.aFmt !== 'wav' && !enc6[st.aFmt] ? 'wav' : st.aFmt);
  const codecsFor = (fmt) => Object.fromEntries(Object.entries(VIDEO_CODECS).filter(([, c]) => c.containers.includes(fmt)).map(([k, c]) => [k, c.name + (support[k] === false ? ' — not supported here' : '')]));
  const tooBig = (w, hh) => !!deviceProfile() && w * hh > deviceProfile().maxCanvasPx;
  const recMax = () => TIERS[deviceProfile()?.tier]?.maxExport || 4320;
  const recLabel = () => (recMax() >= 4320 ? '8K' : recMax() >= 2160 ? '4K' : '1080p');
  const overRec = (w, hh) => !!deviceProfile() && Math.min(w, hh) > recMax();
  const fmtDur = (s) => (s < 60 ? `${Math.max(1, Math.round(s))} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`);
  const isDefault = () => (st.format === 'mp4' && st.codec === 'h264') || (st.format === 'webm' && st.codec === 'vp9');
  /** The codec the file will really use (the default switches to AV1/VP9 above H.264's limit). */
  const effCodec = () => (isDefault() && support[st.codec] === false && st.resolved ? st.resolved : st.codec);
  const bitrate = () => { const [w, hh] = dims(st.res); return st.mbps ? st.mbps * 1e6 : suggestBitrate(w, hh, Number(st.fps), st.quality, effCodec()); };
  const probe = async () => {
    const [w, hh] = dims(st.res);
    for (const k of Object.keys(VIDEO_CODECS)) { const f = VIDEO_CODECS[k].containers.includes(st.format) ? st.format : VIDEO_CODECS[k].containers[0]; support[k] = await codecSupported(f, k, w, hh, Number(st.fps), false, st.encoder); }
    st.resolved = await resolveCodec(st.format, w, hh, Number(st.fps), st.encoder);
    st.hdrList = st.format === 'mp4' ? await hdrCodecs(w, hh, Number(st.fps), st.encoder).catch(() => []) : [];
    if (st.tab === 'video') render();
  };
  const applyPreset = (k) => {
    st.preset = k; const pr = EXPORT_PRESETS[k];
    if (pr && k !== 'custom') Object.assign(st, { format: pr.format, codec: pr.codec, quality: pr.quality, res: String(pr.res), fps: pr.fps ? String(pr.fps) : String(s.fps), mbps: 0, alpha: !!pr.alpha, loud: pr.loud || 'off', disk: canSaveToDisk() && !!pr.disk, encoder: pr.encoder || (pr.res >= 2160 ? st.encoder : 'auto') });
    render(); probe();
  };

  // “Save to” — shared by every tab that makes one file
  const askField = () => canSaveToDisk()
    ? fld('Save to', h('div', checkbox('Ask where to save (choose the folder and file name)', st.ask, (v) => { st.ask = v; try { localStorage.setItem(ASK_KEY, v ? '1' : '0'); } catch {} render(); }),
      st.ask ? null : h('div.small.muted', 'Saves to your Downloads folder.')))
    : fld('Save to', h('span.small.muted', 'Your Downloads folder (this browser can’t ask for a folder — use Chrome or Edge for that)'));
  const containerField = () => fld('Container', selectEl({ mp4: 'MP4', webm: 'WebM', mov: 'MOV: ProRes / DNxHR (for other editors)' }, st.format, (v) => {
    st.format = v; st.preset = 'custom';
    if (v !== 'mov' && !VIDEO_CODECS[st.codec].containers.includes(v)) st.codec = v === 'mp4' ? 'h264' : 'vp9';
    if (v !== 'webm') st.alpha = false; if (v !== 'mp4') st.hdr = 'sdr';
    render(); probe();
  }));
  /** SDR / HDR10 / HLG, only where a 10-bit encoder really works at this size. */
  const hdrField = () => {
    if (st.format !== 'mp4') return null;
    if (!st.hdrList) return fld('Color', h('span.small.faint', 'Checking for 10-bit HDR…'));
    if (!st.hdrList.length) return fld('Color', h('span.small.faint', 'SDR (Rec.709). This browser has no 10-bit encoder for HDR at this size'));
    const on = st.hdr !== 'sdr', codec = st.hdrList.includes(st.codec) ? st.codec : st.hdrList[0];
    return h('div',
      fld('Color', selectEl({ sdr: 'SDR (Rec.709): plays everywhere', pq: 'HDR10 (PQ, Rec.2100, 10-bit)', hlg: 'HDR HLG (Rec.2100, 10-bit: TV broadcast, YouTube)' }, st.hdr, (v) => { st.hdr = v; if (v !== 'sdr') st.alpha = false; render(); })),
      on ? fld('', checkbox('Brighten highlights (expand bright areas into the HDR range)', st.hdrBoost, (v) => set('hdrBoost', v, false))) : null,
      on ? h('div.small.muted', `ℹ Saved as 10-bit ${VIDEO_CODECS[codec].name.split(' (')[0]}${codec !== st.codec ? ` (${VIDEO_CODECS[st.codec].name.split(' (')[0]} has no 10-bit encoder here)` : ''}. SDR white is placed at 203 nits; HDR screens show it brighter and more colourful, SDR screens tone-map it.`) : null);
  };
  const movPane = () => {
    const [w, hh] = dims(st.res); const [t0, t1] = rangeOf(st.range); const len = t1 - t0;
    const d = DELIVERY[st.deliver], mb = deliveryMB(st.deliver, w, hh, Number(st.fps), len, st.audio);
    return h('div',
      containerField(),
      fld('Codec', selectEl(Object.fromEntries(Object.entries(DELIVERY).map(([k, v]) => [k, v.name])), st.deliver, (v) => { st.deliver = v; if (!DELIVERY[v].alpha) st.alpha = false; render(); })),
      fld('Resolution', selectEl(resOpts, st.res, (v) => { st.res = v; render(); })),
      fld('Frame rate', selectEl(fpsOpts, st.fps, (v) => { st.fps = v; render(); })),
      fld('Range', selectEl(ranges, st.range, (v) => set('range', v))),
      fld('Loudness', selectEl({ off: 'Leave as is', ...Object.fromEntries(Object.entries(LOUDNESS_TARGETS).map(([k, v]) => [k, v.label])) }, st.loud, (v) => set('loud', v, false))),
      fld('Audio', checkbox('Include mixed audio (uncompressed PCM)', st.audio, (v) => set('audio', v))),
      d.alpha ? fld('Transparency', checkbox('Keep transparent areas (alpha channel)', st.alpha, (v) => set('alpha', v))) : null,
      askField(),
      h('div.small.muted', `${w}×${hh} · ${st.fps} fps · ${d.name} · ${len.toFixed(1)}s · ≈ ${mb >= 1000 ? (mb / 1000).toFixed(2) + ' GB' : mb.toFixed(0) + ' MB'}`),
      mb > DELIVERY_MAX_MB ? h('div.small.warn', `⚠ Over the ${DELIVERY_MAX_MB} MB the browser converter can hold: export a shorter range, DNxHR LB / ProRes 422, or a smaller size.`) : null,
      h('div.small.muted', `ℹ Rendered at visually lossless quality, then converted on this device. The first time downloads the converter (about ${CONVERTER_MB} MB, FFmpeg under the GPL licence, from jsDelivr); after that it works offline.`));
  };
  const videoPane = () => {
    if (st.format === 'mov') return movPane();
    const [w, hh] = dims(st.res); const [t0, t1] = rangeOf(st.range); const len = t1 - t0;
    const pr = EXPORT_PRESETS[st.preset];
    const mism = pr?.aspect && pr.aspect !== s.aspect;
    const alphaOk = st.format === 'webm' && (st.codec === 'vp9' || st.codec === 'vp8');
    const mb = bitrate() / 1e6, sizeMB = (mb * len) / 8 + (st.audio ? (0.192 * len) / 8 : 0);
    return h('div',
      fld('Preset', selectEl(Object.fromEntries(Object.entries(EXPORT_PRESETS).map(([k, v]) => [k, v.label])), st.preset, applyPreset)),
      mism ? h('div.small.warn', `⚠ This preset is ${pr.aspect} but the project is ${s.aspect}. Use ✨ AI → Auto-reframe first — exporting now keeps ${s.aspect}.`) : null,
      containerField(),
      fld('Video codec', selectEl(codecsFor(st.format), st.codec, (v) => { st.codec = v; if (v !== 'vp9' && v !== 'vp8') st.alpha = false; st.preset = 'custom'; render(); })),
      hdrField(),
      fld('Quality', selectEl(Object.fromEntries(Object.entries(QUALITY).map(([k, q]) => [k, q.name])), st.quality, (v) => { st.quality = v; localStorage.setItem(Q_KEY, v); st.mbps = 0; st.preset = 'custom'; render(); })),
      fld('Bitrate (Mbps)', num(st.mbps || '', (v) => { st.mbps = v; render(); }, { min: 0.2, max: 300, step: 0.5 }), 'blank = constant quality (sharpest — size depends on the video)'),
      fld('Resolution', selectEl(resOpts, st.res, (v) => { st.res = v; st.preset = 'custom'; if (Number(v) >= 2160 && canSaveToDisk()) st.disk = true; render(); probe(); })),
      canWebCodecs() ? fld('Encoder', selectEl({ auto: 'Auto — graphics card when it works, otherwise CPU', cpu: 'CPU only — any computer, no graphics card needed (slower)' }, st.encoder, (v) => { st.encoder = v; st.preset = 'custom'; render(); probe(); })) : null,
      isDefault() && support[st.codec] === false && st.resolved && st.resolved !== st.codec ? h('div.small.muted', `ℹ H.264 can't go up to ${w}×${hh} on this device — FluxCut will save it as ${VIDEO_CODECS[st.resolved].name.split(' (')[0]} in ${st.format.toUpperCase()} instead.`) : null,
      tooBig(w, hh) ? h('div.small.warn', `⚠ ${w}×${hh} is too big for this device's browser (max about ${Math.round(Math.sqrt(deviceProfile().maxCanvasPx * 16 / 9))}×${Math.round(Math.sqrt(deviceProfile().maxCanvasPx * 9 / 16))}). Pick 4K or smaller.`) : overRec(w, hh) ? h('div.small.muted', `ℹ Recommended on this device: up to ${recLabel()}. Larger exports work, they just take longer.`) : null,
      !gpuAvailable() ? h('div.small.muted', 'ℹ No graphics acceleration right now — effects and encoding run on the CPU. Same result, just slower.') : null,
      fld('Frame rate', selectEl(fpsOpts, st.fps, (v) => { st.fps = v; st.preset = 'custom'; render(); })),
      fld('Range', selectEl(ranges, st.range, (v) => set('range', v))),
      fld('Loudness', selectEl({ off: 'Leave as is', ...Object.fromEntries(Object.entries(LOUDNESS_TARGETS).map(([k, v]) => [k, v.label])) }, st.loud, (v) => set('loud', v, false))),
      fld('Audio', checkbox('Include mixed audio', st.audio, (v) => set('audio', v))),
      fld('Transparency', alphaOk ? checkbox('Keep transparent areas (alpha channel)', st.alpha, (v) => set('alpha', v)) : h('span.small.faint', 'Choose WebM + VP9 for a transparent video (or use Image sequence → PNG)')),
      askField(),
      canSaveToDisk() && !st.ask ? fld('', checkbox('Save straight to disk (no memory limit — best for long or 4K exports)', st.disk, (v) => set('disk', v, false))) : null,
      h('div.small.muted', `${w}×${hh} · ${st.fps} fps · ${VIDEO_CODECS[effCodec()].name.split(' (')[0]} ${st.mbps ? mb.toFixed(1) + ' Mbps' : 'constant quality'}${st.encoder === 'cpu' ? ' · CPU encoder' : ''} · ${len.toFixed(1)}s · ${st.mbps ? '' : 'roughly '}≈ ${sizeMB.toFixed(1)} MB${(() => { const e = estimateExport(w, hh, Number(st.fps), len, effCodec()); return e ? ` · about ${fmtDur(e)} on this device` : ''; })()}${canWebCodecs() ? ' · frame-accurate' : ' · real-time capture (this browser has no WebCodecs)'}`));
  };
  const gifPane = () => {
    const [t0, t1] = rangeOf(st.range);
    return h('div',
      fld('Width', selectEl({ 240: '240 px', 320: '320 px', 480: '480 px', 640: '640 px', 800: '800 px', 1080: '1080 px' }, String(st.gifW), (v) => set('gifW', Number(v)))),
      fld('Frame rate', selectEl({ 8: '8', 10: '10', 12: '12', 15: '15', 20: '20', 24: '24', 30: '30' }, String(st.gifFps), (v) => set('gifFps', Number(v)))),
      fld('Range', selectEl(ranges, st.range, (v) => set('range', v))),
      fld('Options', h('div', checkbox('Dither (smoother gradients)', st.gifDither, (v) => set('gifDither', v, false)), checkbox('Loop forever', st.gifLoop, (v) => set('gifLoop', v, false)), checkbox('Transparent background', st.gifAlpha, (v) => set('gifAlpha', v, false)))),
      askField(),
      h('div.small.muted', `${Math.round((t1 - t0) * st.gifFps)} frames · GIFs are limited to 60 s and 256 colours per frame`));
  };
  const seqPane = () => {
    const [t0, t1] = rangeOf(st.range); const n = Math.round((t1 - t0) * Number(st.seqFps));
    return h('div',
      fld('Format', selectEl({ 'image/png': 'PNG (lossless, alpha)', 'image/jpeg': 'JPG', 'image/webp': 'WebP (alpha)' }, st.seqType, (v) => set('seqType', v))),
      fld('Resolution', selectEl(resOpts, st.seqRes, (v) => set('seqRes', v))),
      fld('Frame rate', selectEl(fpsOpts, st.seqFps, (v) => set('seqFps', v))),
      fld('Range', selectEl(ranges, st.range, (v) => set('range', v))),
      st.seqType !== 'image/jpeg' ? fld('Transparency', checkbox('Keep transparent areas', st.seqAlpha, (v) => set('seqAlpha', v, false))) : null,
      fld('Save to', selectEl(canSaveToFolder() ? { folder: 'A folder on disk (any length)', zip: 'ZIP download (up to 900 frames)' } : { zip: 'ZIP download (up to 900 frames)' }, st.seqDest, (v) => set('seqDest', v))),
      h('div.small.muted', `${n} frames${st.seqDest === 'zip' && n > 900 ? ' — too many for a ZIP: pick a folder or a shorter range' : ''}`));
  };
  const audioPane = () => h('div',
    fld('Format', selectEl({ wav: 'WAV (uncompressed)', m4a: 'M4A (AAC)', opus: 'Opus (WebM)' }, st.aFmt, (v) => set('aFmt', v))),
    aFmtEff() === 'wav' || st.aStems ? fld('Bit depth', selectEl({ 16: '16-bit', 24: '24-bit' }, String(st.aBits), (v) => set('aBits', Number(v), false))) : null,
    fld('Channels', selectEl({ 2: 'Stereo', 6: '5.1 surround (L R C LFE Ls Rs)' }, String(st.aCh), (v) => set('aCh', Number(v)))),
    !st.aStems && aFmtEff() !== st.aFmt ? h('div.small', { style: { color: 'var(--warn, #e0a030)' } }, `This browser can’t encode 5.1 as ${st.aFmt === 'm4a' ? 'AAC' : 'Opus'} — it will be saved as a 6-channel WAV.`) : null,
    fld('Stems', checkbox('One WAV per bus (Dialogue · Music · SFX · Other), in a ZIP', st.aStems, (v) => set('aStems', v))),
    fld('Range', selectEl(ranges, st.range, (v) => set('range', v))),
    fld('Loudness', selectEl({ off: 'Leave as is', ...Object.fromEntries(Object.entries(LOUDNESS_TARGETS).map(([k, v]) => [k, v.label])) }, st.aLoud, (v) => set('aLoud', v, false))),
    askField(),
    canSaveToDisk() && !st.ask ? fld('', checkbox('Save straight to disk', st.aDisk, (v) => set('aDisk', v, false))) : null,
    h('div.small.muted', st.aStems ? 'Stems: every bus as its own WAV (tracks not routed to a bus go in “Other”), before the master limiter, ready to remix in another app. Route tracks in Window › Audio buses.'
      : st.aCh === 6 ? '5.1: dialogue goes to the centre, music all around, SFX to the front (change it per bus in Window › Audio buses, or per track in Track effects). Master effects apply to stereo only.'
      : 'Exports the full mix: every audio track, clip effects, track effects and the Dialogue / Music / SFX buses, 48 kHz stereo.'));
  const imagePane = () => h('div',
    fld('Format', selectEl({ 'image/png': 'PNG (lossless)', 'image/jpeg': 'JPG', 'image/webp': 'WebP' }, st.imgType, (v) => set('imgType', v))),
    fld('Resolution', selectEl(resOpts, st.imgRes, (v) => set('imgRes', v, false))),
    st.imgType !== 'image/jpeg' ? fld('Transparency', checkbox('Transparent background', st.imgAlpha, (v) => set('imgAlpha', v, false))) : null,
    askField(),
    h('div.small.muted', `Exports the frame at the playhead (${fmtTC(store.ui.time, s.fps)}). For layered photo edits use the Image workspace.`));
  const xmlPane = () => h('div',
    fld('Format', selectEl(XML_FORMATS, st.xFmt, (v) => set('xFmt', v, false))),
    askField(),
    h('div.small.muted', { style: { lineHeight: 1.5 } },
      'Sends the edit (clip positions, trims, speed changes, tracks and markers) to another editor. Media files are referenced by name, so keep them in one folder and relink in the other app. ',
      'Compound and multicam clips are flattened into their clips; titles, shapes and effects stay in FluxCut (render a transparent video or PNG sequence to take them along).'));
  const panes = { video: videoPane, gif: gifPane, seq: seqPane, audio: audioPane, image: imagePane, xml: xmlPane };
  const render = () => {
    tabs.replaceChildren(...TABS.map(([k, l]) => h('button' + (st.tab === k ? '.on' : ''), { onclick: () => { st.tab = k; render(); } }, l)));
    body.replaceChildren(panes[st.tab]());
  };
  render(); probe();

  let ctrl = null;
  const onProgress = (f, m) => { prog.style.width = Math.round((f || 0) * 100) + '%'; msg.textContent = m || ''; };
  const loudCopy = async (key) => {
    if (key === 'off') return null;
    const T = LOUDNESS_TARGETS[key]; const proj = structuredClone(root);
    msg.textContent = 'Normalizing loudness…';
    const r = await normalizeLoudness(T.lufs, { ceiling: T.peak, project: proj, signal: ctrl.signal, onProgress });
    msg.textContent = `Loudness ${r.measured.integrated.toFixed(1)} LUFS`; return proj;
  };
  const safeName = () => root.name.replace(/[^\w\- ]+/g, '').trim() || 'export';
  /** The file this tab makes: [name, ext, mime], or null (image sequences pick a folder themselves). */
  const target = () => {
    const safe = safeName();
    switch (st.tab) {
      case 'image': { const ext = st.imgType.split('/')[1].replace('jpeg', 'jpg'); return [`${safe}-${fmtTC(store.ui.time, s.fps).replace(/:/g, '-')}`, ext, st.imgType]; }
      case 'xml': { const [ext, mime] = XML_EXT[st.xFmt] || ['fcpxml', 'application/xml']; return [safe, ext, mime]; }
      case 'gif': return [safe, 'gif', 'image/gif'];
      case 'seq': return null;
      case 'audio': { if (st.aStems) return [`${safe} stems`, 'zip', 'application/zip']; const af = aFmtEff(), ext = af === 'opus' ? 'webm' : af; return [safe, ext, { wav: 'audio/wav', m4a: 'audio/mp4', webm: 'audio/webm' }[ext]]; }
      default: return [safe, st.format, { mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' }[st.format]];
    }
  };
  /** Finished file → the chosen location, or a normal download. */
  const deliver = async (handle, blob, name) => { if (handle) { await writeBlobTo(handle, blob); return `Saved “${handle.name}”`; } downloadBlob(blob, name); return null; };
  const run = async (handle) => {
    const safe = safeName();
    const [t0, t1] = rangeOf(st.range);
    switch (st.tab) {
      case 'image': {
        const [w, hh] = dims(st.imgRes); const alpha = st.imgAlpha && st.imgType !== 'image/jpeg';
        const b = await exportStill({ width: w, height: hh, type: st.imgType, transparent: alpha });
        const saved = await deliver(handle, b, `${safe}-${fmtTC(store.ui.time, s.fps).replace(/:/g, '-')}.${st.imgType.split('/')[1].replace('jpeg', 'jpg')}`); toast(saved || 'Image exported', 'ok'); return true;
      }
      case 'xml': {
        const { exportInterchange } = await import('../engine/interchange.js');
        const r = exportInterchange(store.project, st.xFmt);
        const saved = await deliver(handle, new Blob([r.text], { type: r.mime }), `${safe}.${r.ext}`);
        toast(`${saved ? saved + ' — ' : ''}Exported ${r.count} clip(s) as ${r.ext.toUpperCase()}${r.skipped ? ` · ${r.skipped} title / graphic clip(s) stay in FluxCut` : ''}`, 'ok', 6000); return true;
      }
      case 'gif': {
        const blob = await exportGif({ project: other ? root : undefined, width: st.gifW, fps: st.gifFps, t0, t1, dither: st.gifDither, loop: st.gifLoop ? 0 : -1, transparent: st.gifAlpha, signal: ctrl.signal, onProgress });
        const saved = await deliver(handle, blob, `${safe}.gif`); toast(saved ? `${saved} (${(blob.size / 1e6).toFixed(1)} MB)` : `GIF exported (${(blob.size / 1e6).toFixed(1)} MB)`, 'ok'); return true;
      }
      case 'seq': {
        let dir = null; const [w, hh] = dims(st.seqRes);
        if (st.seqDest === 'folder' && canSaveToFolder()) { try { dir = await window.showDirectoryPicker({ mode: 'readwrite' }); } catch (e) { if (e.name === 'AbortError') return false; throw e; } }
        const zip = await exportImageSequence({ project: other ? root : undefined, width: w, height: hh, fps: Number(st.seqFps), t0, t1, dir, transparent: st.seqAlpha, type: st.seqType, name: safe, signal: ctrl.signal, onProgress });
        if (zip) downloadBlob(zip, `${safe}-frames.zip`);
        toast(dir ? 'Image sequence saved to the folder' : 'Image sequence exported', 'ok'); return true;
      }
      case 'audio': {
        if (st.aStems) {
          const proj = await loudCopy(st.aLoud);
          const r = await exportStems({ project: proj || (other ? root : undefined), bits: st.aBits, channels: st.aCh, t0, t1, name: safe, signal: ctrl.signal, onProgress });
          const saved = await deliver(handle, r.blob, `${safe} stems.zip`);
          toast(`${saved ? saved + ' — ' : ''}${r.stems.length} stem${r.stems.length === 1 ? '' : 's'}: ${r.stems.join(', ')}`, 'ok', 6000); return true;
        }
        const proj = await loudCopy(st.aLoud);
        const af = aFmtEff(), ext = af === 'opus' ? 'webm' : af, mime = { wav: 'audio/wav', m4a: 'audio/mp4', webm: 'audio/webm' }[ext];
        void mime; const writable = handle ? await handle.createWritable() : null;
        const blob = await exportAudio({ project: proj || (other ? root : undefined), format: af, bits: st.aBits, channels: st.aCh, t0, t1, writable, signal: ctrl.signal, onProgress });
        if (blob) downloadBlob(blob, `${safe}.${ext}`);
        toast(blob ? `Audio exported (${(blob.size / 1e6).toFixed(1)} MB)` : `Saved “${handle.name}”`, 'ok'); return true;
      }
      default: {
        const [w, hh] = dims(st.res);
        if (tooBig(w, hh)) throw new Error(`${w}×${hh} is too big for this device — choose 4K or smaller`);
        if (st.format === 'mov') {
          const proj = await loudCopy(st.loud);
          const file = await exportDelivery({ kind: st.deliver, alpha: st.alpha, project: proj || (other ? root : undefined), width: w, height: hh, fps: Number(st.fps), t0, t1, includeAudio: st.audio, encoder: st.encoder, signal: ctrl.signal, onProgress });
          document.dispatchEvent(new CustomEvent('fc:exported'));
          const saved = await deliver(handle, file, `${safe}.mov`);
          toast(saved || `Exported ${DELIVERY[st.deliver].name} (${(file.size / 1e6).toFixed(1)} MB)`, 'ok'); return true;
        }
        const hdrOn = st.format === 'mp4' && st.hdr !== 'sdr' && st.hdrList?.length;
        if (!hdrOn && support[st.codec] === false && !(st.codec === 'h264' && !canWebCodecs()) && !(isDefault() && st.resolved)) throw new Error(`${VIDEO_CODECS[st.codec].name} can't be encoded by this browser at ${w}×${hh}${st.encoder === 'cpu' ? ' without the graphics card' : ''} — pick another codec`);
        const proj = await loudCopy(st.loud);
        const writable = handle ? await handle.createWritable() : null; // streamed straight into the chosen file
        const blob = await exportVideo({ project: proj || (other ? root : undefined), format: st.format, codec: hdrOn ? (st.hdrList.includes(st.codec) ? st.codec : st.hdrList[0]) : isDefault() && !st.alpha ? undefined : st.codec, hdr: hdrOn ? { transfer: st.hdr, boost: st.hdrBoost } : null, encoder: st.encoder, rateControl: st.mbps ? 'bitrate' : 'quality', quality: st.quality, alpha: st.alpha && st.format === 'webm', width: w, height: hh, fps: Number(st.fps), bitrate: bitrate(), t0, t1, includeAudio: st.audio, writable, signal: ctrl.signal, onProgress });
        document.dispatchEvent(new CustomEvent('fc:exported'));
        if (blob) { downloadBlob(blob, `${safe}.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`); toast(`Exported ${(blob.size / 1e6).toFixed(1)} MB`, 'ok'); }
        else toast(`Saved “${handle.name}”`, 'ok');
        return true;
      }
    }
  };
  const tlRow = timelines(p0).length > 1 ? h('label.row.small', { style: { gap: '8px', marginBottom: '8px' } }, 'Timeline',
    selectEl(Object.fromEntries(timelines(p0).map((t) => [t.id, t.name + (t.id === activeTimeline(p0) ? ' (open)' : '')])), tlId || activeTimeline(p0), (v) => { [...document.querySelectorAll('.modal-bg')].pop()?.close?.(null); exportDialog(st.tab, v); })) : null;
  modal('Export', h('div', tlRow, tabs, body, h('div.progress', prog), msg), [
    { label: '✅ Check first', title: 'Look for gaps, black or flash frames, loudness, text that is cut off or too small, and offline files', onClick: () => { if (!ctrl) import('./exportCheck.js').then((m) => m.openExportCheck()); return false; } },
    { label: 'Cancel', onClick: () => { if (ctrl) { ctrl.abort(); return false; } } },
    { label: 'Export', primary: true, onClick: async () => {
      if (ctrl) return false;
      ctrl = new AbortController();
      try {
        // ask where to save first, straight from the click (browsers only open the Save As window right after one)
        const tg = target(), wants = st.ask || (st.tab === 'audio' ? st.aDisk : st.tab === 'video' && st.disk);
        const handle = tg && wants ? await pickSaveHandle(...tg) : null;
        const ok = await run(handle); ctrl = null; return ok;
      }
      catch (e) { ctrl = null; if (e.cancelled) { msg.textContent = 'Cancelled'; return false; } console.error(e); msg.textContent = '✗ ' + e.message; toast(e.message, 'err', 6000); return false; }
    } },
  ], { width: '600px', sticky: true });
}
