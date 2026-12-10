// Media runtime: import, blob URLs, decoded audio, waveform peaks, filmstrip thumbnails,
// and a per-clip <video> element pool slaved to the timeline clock.
import { uid, canvas, Emitter } from '../core/util.js';
import { putMedia, getMedia, deleteMedia, LINK_BYTES } from '../core/storage.js';
import { LARGE_BYTES, LARGE_SECONDS, demuxerFor, restoreCached, loadProxy, forgetDemuxer } from './longmedia.js';

export const mediaEvents = new Emitter();
const rt = new Map(); // assetId -> runtime record
let decodeCtx;
const getDecodeCtx = () => (decodeCtx ||= new OfflineAudioContext(2, 48000, 48000));

export function kindOf(file) {
  const t = file.type || '';
  const n = (file.name || '').toLowerCase();
  if (t.startsWith('video/') || /\.(mp4|webm|mov|m4v|mkv|ogv|3gp|mxf|avi|mts|m2ts|mpg|mpeg|m2v|vob|wmv|asf|flv|dv|r3d|braw|ari|crm)$/.test(n)) return 'video';
  if (t.startsWith('image/') || /\.(png|jpe?g|jfif|pjpe?g?|webp|gif|svg|bmp|ico|avif|heic|heif|tiff?)$/.test(n)) return 'image';
  if (t.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|aac|flac|opus)$/.test(n)) return 'audio';
  return null;
}

export const runtime = (id) => rt.get(id);

/** Import a File/Blob → asset metadata (blob stored in IndexedDB). */
const isHeicName = (f) => /image\/hei[cf]/i.test(f.type || '') || /\.(heic|heif)$/i.test(f.name || '');
/** Look inside the file: phone transfers and chat apps often save HEIC photos with a .jpg name. */
async function isHeic(f) {
  if (isHeicName(f)) return true;
  if (!(f.type || '').startsWith('image/') && !/\.(jpe?g|png|jfif)$/i.test(f.name || '')) return false;
  try {
    const b = new Uint8Array(await f.slice(0, 32).arrayBuffer());
    const tag = String.fromCharCode(...b.subarray(4, 12));
    return tag.startsWith('ftyp') && /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(tag.slice(4));
  } catch { return false; }
}
/** Load an image element; never hangs: rejects on a broken file or after a timeout. */
export function loadImage(url, ms = 20000) {
  return new Promise((res, rej) => {
    const img = new Image(); img.decoding = 'async';
    const done = (ok) => { clearTimeout(tm); img.onload = img.onerror = null; ok ? res(img) : rej(new Error('cannot read this picture')); };
    const tm = setTimeout(() => done(false), ms);
    // don't wait on img.decode(): it can stall while the window is minimized or in a background tab
    img.onload = () => { const ok = img.naturalWidth > 0 || img.width > 0 || /svg/i.test(url); if (ok || !img.decode) return done(ok); Promise.race([img.decode().catch(() => {}), new Promise((r) => setTimeout(r, 1500))]).then(() => done(img.naturalWidth > 0 || img.width > 0)); };
    img.onerror = () => done(false);
    img.src = url;
  });
}
/** iPhone Safari can't hold canvases bigger than ~16.7 MP, and huge photos slow down playback. */
const MAX_PX = 16e6, MAX_EDGE = 8192;
const fitScale = (w, h) => Math.min(1, Math.sqrt(MAX_PX / (w * h)), MAX_EDGE / Math.max(w, h));
async function toBlobFrom(src, w, h, type) {
  const k = fitScale(w, h), c = canvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
  const g = c.getContext('2d'); if (type === 'image/jpeg') { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); }
  g.drawImage(src, 0, 0, c.width, c.height);
  return new Promise((r) => c.toBlob(r, type, 0.92));
}
/** Very large photos (48 MP iPhone, panoramas): keep a copy that every device can play smoothly. */
async function shrinkIfHuge(file) {
  if (/svg|gif/i.test(file.type) || /\.(svg|gif)$/i.test(file.name || '')) return file;
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const w = img.naturalWidth, h = img.naturalHeight;
    if (fitScale(w, h) >= 1) return file;
    const type = /png|webp/i.test(file.type) ? 'image/png' : 'image/jpeg';
    const blob = await toBlobFrom(img, w, h, type);
    if (!blob) return file;
    return new File([blob], (file.name || 'photo').replace(/\.[^.]+$/, '') + (type === 'image/png' ? '.png' : '.jpg'), { type, lastModified: file.lastModified });
  } finally { URL.revokeObjectURL(url); }
}
const RAW = /\.(dng|cr2|cr3|nef|arw|orf|rw2|raf|psd|tiff?)$/i;
/** Newer decoder (libheif 1.19: iOS 17/18 48 MP and grid photos) first, the older one as a fallback. */
export const HEIC_LIB = 'https://cdn.jsdelivr.net/npm/heic-to@1.6.7/+esm';
export const HEIC_LIB_OLD = 'https://cdn.jsdelivr.net/npm/heic2any@0.0.4/+esm';
/** iPhone photos (HEIC/HEIF) → JPEG, so they work in every browser and in the export. */
export async function heicToJpeg(file) {
  let blob = null;
  try { // Safari / iPhone decode HEIC natively
    const bmp = await createImageBitmap(file);
    blob = await toBlobFrom(bmp, bmp.width, bmp.height, 'image/jpeg'); bmp.close?.();
  } catch {}
  let loaded = false;
  if (!blob) { // Chrome / Edge / Firefox: free on-device decoder (saved for offline use by the offline setup)
    try {
      const { heicTo } = await import(/* @vite-ignore */ HEIC_LIB); loaded = true;
      blob = await heicTo({ blob: file, type: 'image/jpeg', quality: 0.93 });
    } catch (e) { console.warn('heic-to', e); blob = null; }
  }
  if (!blob) {
    try {
      const { default: heic2any } = await import(/* @vite-ignore */ HEIC_LIB_OLD); loaded = true;
      const out = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.93 }); blob = Array.isArray(out) ? out[0] : out;
    } catch (e) { console.warn('heic2any', e); blob = null; }
  }
  if (!(blob instanceof Blob) || !blob.size) throw new Error(loaded ? 'this iPhone photo (HEIC) could not be converted. On the iPhone, share it as JPG or set Camera › Formats › Most Compatible' : 'iPhone photo (HEIC): the decoder needs internet the first time');
  return new File([blob], (file.name || 'photo').replace(/\.(heic|heif|jpe?g|jfif|png)$/i, '') + '.jpg', { type: 'image/jpeg', lastModified: file.lastModified });
}

export async function importFile(file, extra = {}) {
  if (!extra.kind && await isHeic(file)) { file = await heicToJpeg(file); extra = { ...extra, handle: null }; }
  const kind = extra.kind || kindOf(file);
  if (!kind) throw new Error(RAW.test(file.name || '') ? 'RAW/TIFF/PSD photos cannot be opened in a browser. Save it as JPG or PNG first' : `this file type isn't supported (${file.name})`);
  if (kind === 'image' && !extra.internal) {
    const before = file;
    try { file = await shrinkIfHuge(file); }
    catch { throw new Error(RAW.test(file.name || '') ? 'TIFF photos cannot be opened in this browser. Save it as JPG or PNG first' : 'this picture is damaged or in a format this browser cannot read. Open it and save it again as JPG'); }
    if (file !== before) extra = { ...extra, handle: null };
  }
  if (kind === 'video' && /\.(r3d|braw|ari|arx|crm|nev|mcraw|cine)$/i.test(file.name || '')) throw new Error('camera RAW video can’t be opened in a browser. Export a ProRes or H.264 file from the camera software first');
  if (kind === 'video' && !extra.internal && /\.(mxf|avi|mts|m2ts|mpg|mpeg|m2v|vob|wmv|asf|flv|dv)$/i.test(file.name || '')) { const e = new Error('this browser can’t play this kind of video'); e.convertible = true; throw e; }
  const id = extra.id || uid('ast');
  const asset = { id, name: file.name || `${kind}-${id.slice(-4)}`, kind, mime: file.type, size: file.size, duration: kind === 'image' ? Infinity : 0, width: 0, height: 0, hasAudio: false, internal: !!extra.internal, createdAt: Date.now(), ...extra.meta };
  const link = extra.handle && file.size > LINK_BYTES;
  if (link) asset.linked = true;
  await putMedia(id, file, { handle: link ? extra.handle : null, onProgress: extra.onProgress });
  let r;
  try {
    r = await ensureRuntime(asset, file);
    // ProRes / DNxHR in a .mov: Chrome plays the sound but has no picture (0 × 0)
    if (kind === 'video' && !extra.internal && !(r.meta?.width > 0)) throw new Error('this browser can play the sound of this video but not its picture');
  } catch (e) { // don't keep the bytes of a file that can't be used; ProRes / DNxHR in a .mov can be converted
    rt.delete(id); await deleteMedia(id).catch(() => {});
    if (kind === 'video') e.convertible = true;
    throw e;
  }
  Object.assign(asset, r.meta);
  return asset;
}

/** Load (or reuse) runtime resources for an asset. */
export function ensureRuntime(asset, blobHint) {
  let r = rt.get(asset.id);
  if (r) return r.ready;
  r = { asset, url: null, blob: null, img: null, audio: null, peaks: null, thumbs: [], meta: {}, videoPool: new Map() };
  rt.set(asset.id, r);
  r.ready = (async () => {
    const blob = blobHint || (await getMedia(asset.id));
    if (!(blob instanceof Blob)) { r.missing = true; r.offline = blob || { missing: true }; mediaEvents.emit('updated', asset.id); return r; }
    r.blob = blob; r.url = URL.createObjectURL(blob);
    if (asset.kind === 'image') {
      const img = await loadImage(r.url).catch(() => null);
      if (!img) { r.missing = true; r.offline = { broken: true }; mediaEvents.emit('updated', asset.id); return r; }
      r.img = img;
      r.meta = { width: img.naturalWidth || 1024, height: img.naturalHeight || 1024, duration: Infinity };
      makeImageThumb(r);
    } else if (asset.kind === 'video') {
      const v = await loadVideo(r.url);
      const large = !!asset.large || blob.size > LARGE_BYTES || v.duration > LARGE_SECONDS;
      r.meta = { width: v.videoWidth, height: v.videoHeight, duration: v.duration, large };
      r.probe = v; asset.large = large;
      if (large) { // never decode a multi-hour soundtrack in one go: probe, then stream segments on demand
        demuxerFor(asset, blob).then((dm) => { asset.hasAudio = !!dm.audio; r.meta.hasAudio = !!dm.audio; r.meta.container = dm.format; }).catch((e) => { console.warn('demux probe failed', e); asset.hasAudio = false; r.meta.hasAudio = false; })
          .finally(() => { mediaEvents.emit('updated', asset.id); restoreCached(asset); });
        loadProxy(asset);
      } else decodeAudio(r).then(() => { asset.hasAudio = !!r.audio; r.meta.hasAudio = !!r.audio; mediaEvents.emit('updated', asset.id); restoreCached(asset); });
      makeFilmstrip(r, v).then(() => mediaEvents.emit('updated', asset.id));
    } else if (asset.kind === 'audio') {
      const big = !!asset.large || blob.size > LARGE_BYTES;
      const dm = big ? await demuxerFor(asset, blob).catch(() => null) : null;
      if (dm && dm.audio) { asset.large = true; r.meta = { duration: dm.duration, hasAudio: true, large: true }; restoreCached(asset); }
      else { await decodeAudio(r); r.meta = { duration: r.audio ? r.audio.duration : 0, hasAudio: !!r.audio }; }
    }
    mediaEvents.emit('updated', asset.id);
    return r;
  })();
  return r.ready;
}

function loadVideo(url) {
  return new Promise((res, rej) => {
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
    v.onloadeddata = async () => {
      // MediaRecorder WebM files often report Infinity duration until scanned to the end
      if (!isFinite(v.duration)) {
        await new Promise((r2) => { const fin = () => { v.removeEventListener('durationchange', chk); r2(); }; const chk = () => { if (isFinite(v.duration)) fin(); }; v.addEventListener('durationchange', chk); v.currentTime = 1e7; setTimeout(fin, 4000); });
        v.currentTime = 0; await new Promise((r2) => { v.addEventListener('seeked', r2, { once: true }); setTimeout(r2, 1500); });
      }
      res(v);
    };
    v.onerror = () => rej(new Error('Cannot decode this video here. iPhone videos in HEVC (High Efficiency) need HEVC support: on Windows install "HEVC Video Extensions" from the Microsoft Store and use Edge or Chrome, or set iPhone › Settings › Camera › Formats › Most Compatible.'));
  });
}

async function decodeAudio(r) {
  try {
    const buf = await r.blob.arrayBuffer();
    r.audio = await getDecodeCtx().decodeAudioData(buf);
    computePeaks(r);
  } catch { r.audio = null; }
}

function computePeaks(r) {
  const a = r.audio, rate = 200; // peaks per second
  const n = Math.ceil(a.duration * rate), spp = a.sampleRate / rate;
  const min = new Float32Array(n), max = new Float32Array(n);
  const chs = [...Array(a.numberOfChannels)].map((_, i) => a.getChannelData(i));
  for (let i = 0; i < n; i++) {
    let lo = 0, hi = 0; const s0 = Math.floor(i * spp), s1 = Math.min(a.length, Math.floor((i + 1) * spp));
    for (let s = s0; s < s1; s += 2) { let v = 0; for (const c of chs) v += c[s]; v /= chs.length; if (v < lo) lo = v; if (v > hi) hi = v; }
    min[i] = lo; max[i] = hi;
  }
  r.peaks = { rate, min, max };
}

function makeImageThumb(r) {
  const h = 72, w = Math.max(1, Math.round((r.img.naturalWidth / (r.img.naturalHeight || 1)) * h)) || 128;
  const c = canvas(w, h); c.getContext('2d').drawImage(r.img, 0, 0, w, h);
  r.thumbs = [{ t: 0, c }]; r.poster = c;
}

async function makeFilmstrip(r, v) {
  const h = 72, w = Math.round((v.videoWidth / v.videoHeight) * h) || 128;
  const n = Math.min(40, Math.max(2, Math.ceil(v.duration / 1.5)));
  const vv = await loadVideo(r.url);
  for (let i = 0; i < n; i++) {
    const t = Math.min(v.duration - 0.05, (i + 0.5) * (v.duration / n));
    await seekExact(vv, t);
    const c = canvas(w, h); c.getContext('2d').drawImage(vv, 0, 0, w, h);
    r.thumbs.push({ t, c });
    if (i === 0) { r.poster = c; mediaEvents.emit('updated', r.asset.id); }
  }
  vv.removeAttribute('src'); vv.load();
}

export function seekExact(v, t) {
  return new Promise((res) => {
    if (Math.abs(v.currentTime - t) < 0.001 && v.readyState >= 2) { res(); return; }
    let done = false;
    const fin = () => { if (done) return; done = true; v.removeEventListener('seeked', fin); res(); };
    v.addEventListener('seeked', fin);
    v.currentTime = t;
    setTimeout(fin, 1500);
  });
}

export function thumbAt(assetId, t) {
  const r = rt.get(assetId); if (!r || !r.thumbs.length) return null;
  let best = r.thumbs[0];
  for (const th of r.thumbs) if (Math.abs(th.t - t) < Math.abs(best.t - t)) best = th;
  return best.c;
}

// ── per-clip video elements ──────────────────────────────────────────
const _frameFns = new Set();
const _onFrame = () => { for (const f of _frameFns) { try { f(); } catch (e) { console.warn(e); } } };
/** Called when a pooled <video> has a new frame (seeked / loaded). Returns an unsubscribe function. */
export function onVideoFrame(fn) { _frameFns.add(fn); return () => _frameFns.delete(fn); }

let useProxies = true;
/** Toggle proxy playback (export always uses originals: keys ending in '!x'). */
export function setUseProxies(on) {
  useProxies = !!on;
  for (const r of rt.values()) for (const [k, v] of r.videoPool) if (!k.endsWith('!x')) { v.pause(); v.removeAttribute('src'); v.load(); r.videoPool.delete(k); }
  _onFrame();
}
export const proxiesOn = () => useProxies;
export function videoFor(key, asset) {
  const r = rt.get(asset.id); if (!r || !r.url) return null;
  let v = r.videoPool.get(key);
  if (!v) {
    v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = useProxies && r.proxyUrl && !key.endsWith('!x') ? r.proxyUrl : r.url;
    v.addEventListener('seeked', () => _onFrame());
    v.addEventListener('loadeddata', () => _onFrame());
    v._lastUse = performance.now();
    r.videoPool.set(key, v);
  }
  v._lastUse = performance.now();
  return v;
}

/** Bring a pooled video element to source time `t` (paused: seek; playing: drift-correct). */
export function syncVideo(v, t, playing, rate = 1) {
  if (!v) return;
  t = Math.max(0, Math.min(t, (v.duration || 1e9) - 0.001));
  if (!playing) {
    if (!v.paused) v.pause();
    if (Math.abs(v.currentTime - t) > 0.012 && !v.seeking) v.currentTime = t;
    else if (v.seeking) v._pendingSeek = t;
    return;
  }
  const r = Math.max(0.0625, Math.min(16, rate));
  if (Math.abs(v.playbackRate - r) > 0.01) v.playbackRate = r;
  const drift = v.currentTime - t;
  if (Math.abs(drift) > 0.2 && !v.seeking) v.currentTime = t;
  if (v.paused && !v._playReq) { v._playReq = v.play().catch(() => {}).finally(() => (v._playReq = null)); }
}

export function pauseAllVideos(exceptKeys) {
  for (const r of rt.values()) for (const [k, v] of r.videoPool) if (!exceptKeys || !exceptKeys.has(k)) { if (!v.paused) v.pause(); }
}

/** Free decoders that haven't been used for a while. */
const poolTimer = setInterval(() => {
  const now = performance.now();
  for (const r of rt.values()) for (const [k, v] of r.videoPool) {
    if (now - v._lastUse > 20000) { v.pause(); v.removeAttribute('src'); v.load(); r.videoPool.delete(k); }
  }
}, 5000);
poolTimer?.unref?.(); // Node (tests): don't keep the process alive

/** Create an image asset from a canvas (freeze frame, mattes, patches, flattened docs). */
export async function assetFromCanvas(c, name, opts = {}) {
  const blob = await new Promise((res) => c.toBlob(res, opts.type || 'image/png', 0.95));
  const file = new File([blob], name, { type: blob.type });
  return importFile(file, { internal: opts.internal });
}

/** Re-request permission for linked (on-disk) files, or relink an offline asset to a new File. */
export async function reconnectMedia(asset, file) {
  if (file) await putMedia(asset.id, file, { handle: file._handle || null });
  const b = file || (await getMedia(asset.id, { request: true }));
  if (!(b instanceof Blob)) return false;
  const old = rt.get(asset.id); if (old?.url) URL.revokeObjectURL(old.url);
  rt.delete(asset.id); forgetDemuxer(asset.id);
  await ensureRuntime(asset, b); mediaEvents.emit('updated', asset.id); return true;
}
export const offlineAssets = (project) => Object.values(project.assets).filter((a) => rt.get(a.id)?.missing);
