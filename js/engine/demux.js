// Streaming demuxers for MP4/MOV (incl. fragmented MP4) and Matroska/WebM (incl. OBS .mkv
// and MediaRecorder WebM). They read File/Blob slices on demand, so multi-GB, multi-hour
// recordings never have to be loaded into memory. No DOM access: usable in workers.
//
//   const dm = await openDemuxer(file);
//   dm.duration, dm.video {codec, description, width, height}, dm.audio {codec, sampleRate, channels}
//   for await (const pk of dm.read({ t0, t1, audio: true, video: true, videoMode: 'all' | 'gop' })) …
//   await decodeAudioRange(dm, t0, t1)  → { sampleRate, channels: Float32Array[], t0 }

const u16 = (b, o) => (b[o] << 8) | b[o + 1];
const u24 = (b, o) => (b[o] << 16) | (b[o + 1] << 8) | b[o + 2];
const u32 = (b, o) => b[o] * 16777216 + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]);
const i32 = (b, o) => (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3];
const u64 = (b, o) => u32(b, o) * 4294967296 + u32(b, o + 4);
const cc4 = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
const hex2 = (n) => n.toString(16).padStart(2, '0');
const pad2 = (n) => String(n).padStart(2, '0');

/** Cached random-access reader over a Blob. */
export class BlobReader {
  constructor(blob) { this.blob = blob; this.size = blob.size; this.buf = null; this.bpos = 0; }
  has(pos, len) { return this.buf && pos >= this.bpos && pos + len <= this.bpos + this.buf.length; }
  /** Bytes [pos, pos+len). Uses (and refills) a read-ahead window of `ahead` bytes. */
  async read(pos, len, ahead = 0) {
    len = Math.max(0, Math.min(len, this.size - pos));
    if (this.has(pos, len)) return this.buf.subarray(pos - this.bpos, pos - this.bpos + len);
    if (ahead > len) {
      this.buf = new Uint8Array(await this.blob.slice(pos, Math.min(this.size, pos + ahead)).arrayBuffer()); this.bpos = pos;
      return this.buf.subarray(0, len);
    }
    return new Uint8Array(await this.blob.slice(pos, pos + len).arrayBuffer());
  }
}

export async function openDemuxer(blob) {
  const r = new BlobReader(blob);
  const head = await r.read(0, 16);
  if (head.length >= 4 && u32(head, 0) === 0x1a45dfa3) return openMKV(r);
  if (head.length >= 12 && cc4(head, 0) === 'RIFF' && cc4(head, 8) === 'WAVE') return openWAV(r);
  if (head.length >= 8 && ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'styp', 'moof'].includes(cc4(head, 4))) return openMP4(r);
  throw new Error('Unsupported container (expected MP4/MOV or MKV/WebM)');
}

// ── codec strings ────────────────────────────────────────────────────
function avcCodec(c) { return `avc1.${hex2(c[1])}${hex2(c[2])}${hex2(c[3])}`; }
function hevcCodec(c) {
  const space = c[1] >> 6, tier = (c[1] >> 5) & 1, prof = c[1] & 31;
  let compat = u32(c, 2), rev = 0; for (let i = 0; i < 32; i++) { rev = (rev << 1) | (compat & 1); compat >>>= 1; }
  const cons = []; for (let i = 6; i < 12; i++) cons.push(c[i]); while (cons.length && cons[cons.length - 1] === 0) cons.pop();
  return `hvc1.${['', 'A', 'B', 'C'][space]}${prof}.${(rev >>> 0).toString(16)}.${tier ? 'H' : 'L'}${c[12]}${cons.map((x) => '.' + x.toString(16).toUpperCase()).join('')}`;
}
function av1Codec(c) {
  const prof = c[1] >> 5, lvl = c[1] & 31, tier = c[2] >> 7, hbd = (c[2] >> 6) & 1, twelve = (c[2] >> 5) & 1;
  return `av01.${prof}.${pad2(lvl)}${tier ? 'H' : 'M'}.${twelve ? 12 : hbd ? 10 : 8}`;
}
function aacCodec(asc) { let aot = asc ? asc[0] >> 3 : 2; if (aot === 31 && asc.length > 1) aot = 32 + (((asc[0] & 7) << 3) | (asc[1] >> 5)); return `mp4a.40.${aot || 2}`; }

// ═════════════════════════════ MP4 / MOV ═════════════════════════════
function* boxes(b, start, end) {
  let p = start;
  while (p + 8 <= end) {
    let size = u32(b, p); const type = cc4(b, p + 4); let hl = 8;
    if (size === 1) { size = u64(b, p + 8); hl = 16; } else if (size === 0) size = end - p;
    if (size < hl || p + size > end) break;
    yield { type, start: p, hs: p + hl, end: p + size };
    p += size;
  }
}
const child = (b, bx, type) => { if (!bx) return null; for (const c of boxes(b, bx.hs, bx.end)) if (c.type === type) return c; return null; };
const path = (b, bx, ...ts) => ts.reduce((x, t) => child(b, x, t), bx);

function parseEsds(b, bx) { // → { oti, asc }
  let p = bx.hs + 4;
  const len = () => { let n = 0; for (let i = 0; i < 4; i++) { const v = b[p++]; n = (n << 7) | (v & 0x7f); if (!(v & 0x80)) break; } return n; };
  let oti = 0x40, asc = null;
  while (p < bx.end) {
    const tag = b[p++]; const l = len(); const end = p + l;
    if (tag === 3) { p += 2; const f = b[p++]; if (f & 0x80) p += 2; if (f & 0x40) p += 1 + b[p]; if (f & 0x20) p += 2; continue; }
    if (tag === 4) { oti = b[p]; p += 13; continue; }
    if (tag === 5) { asc = b.slice(p, end); break; }
    p = end;
  }
  return { oti, asc };
}

async function openMP4(r) {
  let pos = 0, moov = null; const moofs = [];
  while (pos + 8 <= r.size) {
    const hd = await r.read(pos, 16); let size = u32(hd, 0); const type = cc4(hd, 4);
    if (size === 1) size = u64(hd, 8); else if (size === 0) size = r.size - pos;
    if (size < 8) break;
    if (type === 'moov') moov = { b: await r.read(pos, size), hl: u32(hd, 0) === 1 ? 16 : 8 };
    else if (type === 'moof') moofs.push({ pos, b: await r.read(pos, size) });
    pos += size;
  }
  if (!moov) throw new Error('MP4 has no moov box (incomplete recording?)');
  const b = moov.b, root = { hs: moov.hl, end: b.length };
  const mvhd = child(b, root, 'mvhd'); const mv = b[mvhd.hs];
  const movieTs = mv === 1 ? u32(b, mvhd.hs + 20) : u32(b, mvhd.hs + 12);
  const movieDur = mv === 1 ? u64(b, mvhd.hs + 24) : u32(b, mvhd.hs + 16);
  const trex = {}; const mvex = child(b, root, 'mvex');
  if (mvex) for (const t of boxes(b, mvex.hs, mvex.end)) if (t.type === 'trex') trex[u32(b, t.hs + 4)] = { dur: u32(b, t.hs + 12), size: u32(b, t.hs + 16), flags: u32(b, t.hs + 20) };
  const tracks = [];
  for (const trak of boxes(b, root.hs, root.end)) {
    if (trak.type !== 'trak') continue;
    const tkhd = child(b, trak, 'tkhd'); const tid = b[tkhd.hs] === 1 ? u32(b, tkhd.hs + 20) : u32(b, tkhd.hs + 12);
    const mdhd = path(b, trak, 'mdia', 'mdhd'); const mvv = b[mdhd.hs];
    const ts = mvv === 1 ? u32(b, mdhd.hs + 20) : u32(b, mdhd.hs + 12);
    const hdlr = path(b, trak, 'mdia', 'hdlr'); const handler = cc4(b, hdlr.hs + 8);
    if (handler !== 'vide' && handler !== 'soun') continue;
    const stbl = path(b, trak, 'mdia', 'minf', 'stbl'); const stsd = child(b, stbl, 'stsd');
    const e = stsd.hs + 8; const fmt = cc4(b, e + 4); const eEnd = e + u32(b, e);
    const t = { kind: handler === 'vide' ? 'video' : 'audio', id: tid, timescale: ts, format: fmt };
    if (t.kind === 'video') {
      t.width = u16(b, e + 32); t.height = u16(b, e + 34);
      const cbx = { hs: e + 86, end: eEnd };
      const avcC = child(b, cbx, 'avcC'), hvcC = child(b, cbx, 'hvcC'), vpcC = child(b, cbx, 'vpcC'), av1C = child(b, cbx, 'av1C');
      if (avcC) { t.description = b.slice(avcC.hs, avcC.end); t.codec = avcCodec(t.description); }
      else if (hvcC) { t.description = b.slice(hvcC.hs, hvcC.end); t.codec = hevcCodec(t.description); }
      else if (av1C) { t.description = b.slice(av1C.hs, av1C.end); t.codec = av1Codec(t.description); }
      else if (vpcC) { const v = vpcC.hs + 4; t.codec = `vp09.${pad2(b[v])}.${pad2(b[v + 1])}.${pad2(b[v + 2] >> 4)}`; }
      else if (fmt === 'vp08') t.codec = 'vp8';
      else t.codec = null;
      // colour tags (nclx in MP4, nclc in QuickTime): primaries, transfer, matrix — HLG = 18, PQ = 16
      const colr = child(b, cbx, 'colr');
      if (colr && (cc4(b, colr.hs) === 'nclx' || cc4(b, colr.hs) === 'nclc')) t.color = { primaries: u16(b, colr.hs + 4), transfer: u16(b, colr.hs + 6), matrix: u16(b, colr.hs + 8) };
    } else {
      const ver = u16(b, e + 16);
      t.channels = u16(b, e + 24); const bits = u16(b, e + 26); t.sampleRate = u32(b, e + 32) / 65536;
      let cs = e + 36; let pcmFlags = null;
      if (ver === 1) cs = e + 52;
      else if (ver === 2) { const dv = new DataView(b.buffer, b.byteOffset + e + 40, 8); t.sampleRate = dv.getFloat64(0); t.channels = u32(b, e + 48); t.bits = u32(b, e + 56); pcmFlags = u32(b, e + 60); cs = e + 72; }
      t.bits ||= bits;
      const cbx = { hs: cs, end: eEnd };
      let esds = child(b, cbx, 'esds'); const wave = child(b, cbx, 'wave'); if (!esds && wave) esds = child(b, wave, 'esds');
      if (fmt === 'mp4a' && esds) { const { oti, asc } = parseEsds(b, esds); if (oti === 0x6b || oti === 0x69) t.codec = 'mp3'; else { t.codec = aacCodec(asc); t.description = asc; } }
      else if (fmt === 'mp4a') t.codec = 'mp4a.40.2';
      else if (fmt === 'Opus') t.codec = 'opus';
      else if (fmt === '.mp3') t.codec = 'mp3';
      else if (fmt === 'fLaC') { const d = child(b, cbx, 'dfLa'); if (d) { const body = b.slice(d.hs + 4, d.end); t.description = new Uint8Array(body.length + 4); t.description.set([0x66, 0x4c, 0x61, 0x43]); t.description.set(body, 4); } t.codec = 'flac'; }
      else if (['sowt', 'twos', 'in24', 'in32', 'fl32', 'fl64', 'lpcm', 'raw '].includes(fmt)) {
        const be = fmt === 'twos' || ((fmt === 'in24' || fmt === 'in32' || fmt === 'fl32' || fmt === 'fl64') && !child(b, wave || cbx, 'enda'));
        t.pcm = fmt === 'lpcm' ? { bits: t.bits, float: !!(pcmFlags & 1), le: !(pcmFlags & 2) } : { bits: { sowt: 16, twos: 16, in24: 24, in32: 32, fl32: 32, fl64: 64, 'raw ': 8 }[fmt], float: fmt.startsWith('fl'), le: !be };
        t.codec = 'pcm';
      } else t.codec = null;
    }
    // edit list → presentation offset
    let shift = 0; const elst = path(b, trak, 'edts', 'elst');
    if (elst) {
      const v = b[elst.hs], n = u32(b, elst.hs + 4); let p = elst.hs + 8;
      for (let k = 0; k < n; k++) {
        const segDur = v === 1 ? u64(b, p) : u32(b, p); const mt = v === 1 ? u64(b, p + 8) : i32(b, p + 4); p += v === 1 ? 20 : 12;
        if (mt === -1 || mt === 0xffffffff) { shift += segDur / movieTs; continue; }
        shift -= mt / ts; break;
      }
    }
    t.shift = shift;
    buildMP4Samples(b, stbl, t);
    tracks.push(t);
  }
  if (moofs.length) appendFragments(moofs, tracks, trex);
  for (const t of tracks) finalizeTrack(t);
  const video = tracks.find((t) => t.kind === 'video' && t.n) || null, audio = tracks.find((t) => t.kind === 'audio' && t.n) || null;
  const duration = Math.max(movieDur / movieTs || 0, ...tracks.map((t) => t.duration || 0));
  return new MP4Demuxer(r, video, audio, duration);
}

function buildMP4Samples(b, stbl, t) {
  t.list = { offs: [], sizes: [], dts: [], cto: [], key: [] };
  const stsz = child(b, stbl, 'stsz'); if (!stsz) return;
  const cSize = u32(b, stsz.hs + 4), N = u32(b, stsz.hs + 8);
  const stco = child(b, stbl, 'stco'), co64 = child(b, stbl, 'co64'); const co = stco || co64; if (!co || !N) return;
  const nCh = u32(b, co.hs + 4); const chunkOff = (i) => (stco ? u32(b, co.hs + 8 + i * 4) : u64(b, co.hs + 8 + i * 8));
  const stsc = child(b, stbl, 'stsc'); const nSc = u32(b, stsc.hs + 4);
  const stts = child(b, stbl, 'stts'); const nTs = u32(b, stts.hs + 4);
  if (t.pcm && cSize > 0) { // PCM: one pseudo-packet per chunk (avoid per-frame tables)
    const bpf = t.channels * (t.pcm.bits / 8); let frame = 0;
    const delta = nTs ? u32(b, stts.hs + 12) : 1;
    for (let e = 0; e < nSc; e++) {
      const first = u32(b, stsc.hs + 8 + e * 12), spc = u32(b, stsc.hs + 12 + e * 12);
      const next = e + 1 < nSc ? u32(b, stsc.hs + 8 + (e + 1) * 12) : nCh + 1;
      for (let ch = first; ch < next; ch++) { const frames = spc * (cSize === 1 ? 1 : cSize / bpf) * (delta || 1); t.list.offs.push(chunkOff(ch - 1)); t.list.sizes.push(Math.round(frames * bpf)); t.list.dts.push(frame); t.list.cto.push(0); t.list.key.push(1); frame += frames; }
    }
    t.timescale = t.sampleRate; return;
  }
  const sizes = new Array(N); for (let i = 0; i < N; i++) sizes[i] = cSize || u32(b, stsz.hs + 12 + i * 4);
  const offs = new Array(N); let si = 0;
  for (let e = 0; e < nSc && si < N; e++) {
    const first = u32(b, stsc.hs + 8 + e * 12), spc = u32(b, stsc.hs + 12 + e * 12);
    const next = e + 1 < nSc ? u32(b, stsc.hs + 8 + (e + 1) * 12) : nCh + 1;
    for (let ch = first; ch < next && si < N; ch++) { let off = chunkOff(ch - 1); for (let k = 0; k < spc && si < N; k++) { offs[si] = off; off += sizes[si]; si++; } }
  }
  const dts = new Array(N); let d = 0; si = 0;
  for (let e = 0; e < nTs; e++) { const cnt = u32(b, stts.hs + 8 + e * 8), del = u32(b, stts.hs + 12 + e * 8); for (let k = 0; k < cnt && si < N; k++) { dts[si++] = d; d += del; } }
  while (si < N) dts[si++] = d;
  const cto = new Array(N).fill(0); const ctts = child(b, stbl, 'ctts');
  if (ctts) { const v = b[ctts.hs]; const n = u32(b, ctts.hs + 4); si = 0; for (let e = 0; e < n; e++) { const cnt = u32(b, ctts.hs + 8 + e * 8); const off = v === 1 ? i32(b, ctts.hs + 12 + e * 8) : u32(b, ctts.hs + 12 + e * 8); for (let k = 0; k < cnt && si < N; k++) cto[si++] = off; } }
  const key = new Array(N).fill(t.kind === 'audio' ? 1 : 0); const stss = child(b, stbl, 'stss');
  if (stss) { const n = u32(b, stss.hs + 4); for (let k = 0; k < n; k++) key[u32(b, stss.hs + 8 + k * 4) - 1] = 1; } else key.fill(1);
  Object.assign(t.list, { offs, sizes, dts, cto, key });
}

function appendFragments(moofs, tracks, trex) {
  const byId = Object.fromEntries(tracks.map((t) => [t.id, t]));
  const nextDts = {};
  for (const { pos, b } of moofs) {
    const root = { hs: 8, end: b.length };
    for (const traf of boxes(b, root.hs, root.end)) {
      if (traf.type !== 'traf') continue;
      const tfhd = child(b, traf, 'tfhd'); const fl = u24(b, tfhd.hs + 1); const tid = u32(b, tfhd.hs + 4);
      const t = byId[tid]; if (!t) continue;
      let p = tfhd.hs + 8; let base = pos;
      if (fl & 1) { base = u64(b, p); p += 8; } if (fl & 2) p += 4;
      const dflt = { ...(trex[tid] || { dur: 0, size: 0, flags: 0 }) };
      if (fl & 8) { dflt.dur = u32(b, p); p += 4; } if (fl & 0x10) { dflt.size = u32(b, p); p += 4; } if (fl & 0x20) { dflt.flags = u32(b, p); p += 4; }
      const tfdt = child(b, traf, 'tfdt'); let d = tfdt ? (b[tfdt.hs] === 1 ? u64(b, tfdt.hs + 4) : u32(b, tfdt.hs + 4)) : nextDts[tid] || 0;
      for (const trun of boxes(b, traf.hs, traf.end)) {
        if (trun.type !== 'trun') continue;
        const v = b[trun.hs], tf = u24(b, trun.hs + 1), n = u32(b, trun.hs + 4); let q = trun.hs + 8;
        let off = base; if (tf & 1) { off = base + i32(b, q); q += 4; }
        let first = null; if (tf & 4) { first = u32(b, q); q += 4; }
        for (let k = 0; k < n; k++) {
          const dur = tf & 0x100 ? u32(b, (q += 4) - 4) : dflt.dur;
          const size = tf & 0x200 ? u32(b, (q += 4) - 4) : dflt.size;
          let flags = tf & 0x400 ? u32(b, (q += 4) - 4) : dflt.flags; if (k === 0 && first != null) flags = first;
          const ct = tf & 0x800 ? (v ? i32(b, q) : u32(b, q)) : 0; if (tf & 0x800) q += 4;
          const L = t.list; L.offs.push(off); L.sizes.push(size); L.dts.push(d); L.cto.push(ct); L.key.push(t.kind === 'audio' ? 1 : (flags >> 16) & 1 ? 0 : 1);
          off += size; d += dur;
        }
      }
      nextDts[tid] = d;
    }
  }
}

function finalizeTrack(t) {
  const L = t.list; const N = L.offs.length; t.n = N;
  t.offs = Float64Array.from(L.offs); t.sizes = Uint32Array.from(L.sizes); t.key = Uint8Array.from(L.key);
  t.dts = new Float64Array(N); t.pts = new Float64Array(N);
  for (let i = 0; i < N; i++) { t.dts[i] = L.dts[i] / t.timescale + t.shift; t.pts[i] = (L.dts[i] + L.cto[i]) / t.timescale + t.shift; }
  t.durs = new Float64Array(N); for (let i = 0; i < N; i++) t.durs[i] = i + 1 < N ? Math.max(0, t.dts[i + 1] - t.dts[i]) : (N > 1 ? t.durs[i - 1] : 0.02);
  if (t.pcm && N) for (let i = 0; i < N; i++) t.durs[i] = t.sizes[i] / (t.channels * (t.pcm.bits / 8)) / t.sampleRate;
  t.duration = N ? Math.max(t.pts[N - 1] + t.durs[N - 1], t.dts[N - 1] + t.durs[N - 1]) : 0;
  if (t.kind === 'video') { const k = []; for (let i = 0; i < N; i++) if (t.key[i]) k.push(i); t.keys = Int32Array.from(k); }
  delete t.list;
}
const bsearch = (arr, x) => { let lo = 0, hi = arr.length - 1, ans = 0; while (lo <= hi) { const m = (lo + hi) >> 1; if (arr[m] <= x) { ans = m; lo = m + 1; } else hi = m - 1; } return ans; };

class MP4Demuxer {
  constructor(r, video, audio, duration) {
    this.format = 'mp4'; this.r = r; this.duration = duration;
    this.video = video ? { codec: video.codec, description: video.description, width: video.width, height: video.height, frames: video.n, keyframes: video.keys.length, color: video.color || null } : null;
    this.audio = audio ? { codec: audio.codec, description: audio.description, sampleRate: audio.sampleRate, channels: audio.channels, pcm: audio.pcm } : null;
    this._v = video; this._a = audio;
  }
  async *read({ t0 = 0, t1 = Infinity, audio = true, video = true, videoMode = 'all', gopFrames = 3 } = {}) {
    const A = audio && this._a, V = video && this._v;
    let ai = A ? Math.max(0, bsearch(A.dts, t0) - 1) : 0, aEnd = A ? A.n : 0;
    let vi = 0, vEnd = V ? V.n : 0, vList = null, vk = 0;
    if (V) {
      const i = bsearch(V.dts, t0); let k = bsearch(V.keys, i); while (k > 0 && V.keys[k] > i) k--; vi = V.keys[k] ?? 0;
      if (videoMode === 'gop') { vList = []; for (let kk = k; kk < V.keys.length; kk++) { const s = V.keys[kk]; if (V.dts[s] > t1) break; const e = Math.min(V.n, s + 1 + gopFrames, V.keys[kk + 1] ?? V.n); for (let j = s; j < e; j++) vList.push(j); } }
    }
    while (true) {
      const vIdx = V ? (vList ? vList[vk] : vi) : undefined;
      const vOk = V && vIdx != null && vIdx < vEnd && V.dts[vIdx] <= t1;
      const aOk = A && ai < aEnd && A.dts[ai] <= t1;
      if (!vOk && !aOk) break;
      const useV = vOk && (!aOk || V.offs[vIdx] <= A.offs[ai]);
      if (useV) {
        const data = await this.r.read(V.offs[vIdx], V.sizes[vIdx], 4 << 20);
        yield { kind: 'video', data: data.slice(), ts: V.pts[vIdx], dts: V.dts[vIdx], dur: V.durs[vIdx], key: !!V.key[vIdx], gopStart: vList ? V.key[vIdx] === 1 : undefined };
        if (vList) vk++; else vi++;
      } else {
        const data = await this.r.read(A.offs[ai], A.sizes[ai], 4 << 20);
        yield { kind: 'audio', data: data.slice(), ts: A.pts[ai], dur: A.durs[ai], key: true };
        ai++;
      }
    }
  }
}

// ═════════════════════════════ Matroska / WebM ═════════════════════════════
const ID = { EBML: 0x1a45dfa3, Segment: 0x18538067, SeekHead: 0x114d9b74, Info: 0x1549a966, Tracks: 0x1654ae6b, Cluster: 0x1f43b675, Cues: 0x1c53bb6b, Tags: 0x1254c367, Chapters: 0x1043a770, Attachments: 0x1941a469,
  TimecodeScale: 0x2ad7b1, Duration: 0x4489, TrackEntry: 0xae, TrackNumber: 0xd7, TrackType: 0x83, CodecID: 0x86, CodecPrivate: 0x63a2, DefaultDuration: 0x23e383, Video: 0xe0, Audio: 0xe1, PixelWidth: 0xb0, PixelHeight: 0xba,
  SamplingFrequency: 0xb5, Channels: 0x9f, BitDepth: 0x6264, Timecode: 0xe7, SimpleBlock: 0xa3, BlockGroup: 0xa0, Block: 0xa1, BlockDuration: 0x9b, ReferenceBlock: 0xfb, CuePoint: 0xbb, CueTime: 0xb3, CueTrackPositions: 0xb7, CueClusterPosition: 0xf1,
  Seek: 0x4dbb, SeekID: 0x53ab, SeekPosition: 0x53ac };
const TOP = new Set([ID.Cluster, ID.Cues, ID.Tags, ID.Chapters, ID.Attachments, ID.SeekHead, ID.Info, ID.Tracks, ID.EBML, ID.Segment]);

function vintId(b, p) { const f = b[p]; const len = f >= 0x80 ? 1 : f >= 0x40 ? 2 : f >= 0x20 ? 3 : f >= 0x10 ? 4 : 0; if (!len) return null; let v = 0; for (let i = 0; i < len; i++) v = v * 256 + b[p + i]; return { v, len }; }
function vintSize(b, p) {
  const f = b[p]; let len = 1, mask = 0x80; while (len <= 8 && !(f & mask)) { len++; mask >>= 1; } if (len > 8) return null;
  let v = f & (mask - 1), allOnes = v === mask - 1; for (let i = 1; i < len; i++) { v = v * 256 + b[p + i]; if (b[p + i] !== 0xff) allOnes = false; }
  return { v: allOnes ? -1 : v, len };
}
const uint = (b, p, n) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + b[p + i]; return v; };
const flt = (b, p, n) => { const dv = new DataView(b.buffer, b.byteOffset + p, n); return n === 4 ? dv.getFloat32(0) : dv.getFloat64(0); };
const str = (b, p, n) => { let s = ''; for (let i = 0; i < n && b[p + i]; i++) s += String.fromCharCode(b[p + i]); return s; };

/** Parse children of [p, end) in buffer b → [{id, p (data start), size, hl}] (unknown size → -1). */
function children(b, p, end) {
  const out = [];
  while (p < end) { const id = vintId(b, p); if (!id) break; const sz = vintSize(b, p + id.len); if (!sz) break; const hl = id.len + sz.len; out.push({ id: id.v, p: p + hl, size: sz.v, hl, start: p }); if (sz.v < 0) break; p += hl + sz.v; }
  return out;
}

async function openMKV(r) {
  // header region: everything up to the first Cluster
  const headLen = Math.min(r.size, 2 << 20); const b = await r.read(0, headLen);
  let p = 0; const ebml = children(b, 0, 64)[0]; p = ebml.p + ebml.size;
  const seg = children(b, p, p + 16)[0]; if (!seg || seg.id !== ID.Segment) throw new Error('Not a Matroska file');
  const segStart = seg.p; let tcScale = 1e6, duration = 0, cuesPos = null; const tracks = [];
  let q = segStart, firstCluster = null;
  while (q < headLen - 12) {
    const id = vintId(b, q); if (!id) break; const sz = vintSize(b, q + id.len); if (!sz) break; const dp = q + id.len + sz.len;
    if (id.v === ID.Cluster) { firstCluster = q; break; }
    if (sz.v < 0 || dp + sz.v > headLen) break;
    if (id.v === ID.Info) for (const c of children(b, dp, dp + sz.v)) { if (c.id === ID.TimecodeScale) tcScale = uint(b, c.p, c.size); if (c.id === ID.Duration) duration = flt(b, c.p, c.size); }
    if (id.v === ID.SeekHead) for (const s of children(b, dp, dp + sz.v)) if (s.id === ID.Seek) { let sid = 0, spos = 0; for (const c of children(b, s.p, s.p + s.size)) { if (c.id === ID.SeekID) sid = uint(b, c.p, c.size); if (c.id === ID.SeekPosition) spos = uint(b, c.p, c.size); } if (sid === ID.Cues) cuesPos = segStart + spos; }
    if (id.v === ID.Tracks) for (const te of children(b, dp, dp + sz.v)) {
      if (te.id !== ID.TrackEntry) continue; const t = {};
      for (const c of children(b, te.p, te.p + te.size)) {
        if (c.id === ID.TrackNumber) t.num = uint(b, c.p, c.size); else if (c.id === ID.TrackType) t.type = uint(b, c.p, c.size);
        else if (c.id === ID.CodecID) t.codecId = str(b, c.p, c.size); else if (c.id === ID.CodecPrivate) t.priv = b.slice(c.p, c.p + c.size);
        else if (c.id === ID.DefaultDuration) t.defDur = uint(b, c.p, c.size) / 1e9;
        else if (c.id === ID.Video) for (const v of children(b, c.p, c.p + c.size)) { if (v.id === ID.PixelWidth) t.width = uint(b, v.p, v.size); if (v.id === ID.PixelHeight) t.height = uint(b, v.p, v.size); }
        else if (c.id === ID.Audio) for (const a of children(b, c.p, c.p + c.size)) { if (a.id === ID.SamplingFrequency) t.sampleRate = flt(b, a.p, a.size); if (a.id === ID.Channels) t.channels = uint(b, a.p, a.size); if (a.id === ID.BitDepth) t.bits = uint(b, a.p, a.size); }
      }
      tracks.push(t);
    }
    q = dp + sz.v;
  }
  if (firstCluster == null) firstCluster = q;
  const vt = tracks.find((t) => t.type === 1), at = tracks.find((t) => t.type === 2);
  const dm = new MKVDemuxer(r, segStart, firstCluster, tcScale / 1e9, vt ? mkvVideo(vt) : null, at ? mkvAudio(at) : null, vt?.num, at?.num);
  if (cuesPos != null && cuesPos < r.size) await dm.loadCues(cuesPos).catch(() => {});
  dm.duration = duration ? (duration * tcScale) / 1e9 : await dm.scanLastTime();
  return dm;
}
function mkvVideo(t) {
  const id = t.codecId || ''; let codec = null, description;
  if (id === 'V_MPEG4/ISO/AVC' && t.priv) { codec = avcCodec(t.priv); description = t.priv; }
  else if (id === 'V_MPEGH/ISO/HEVC' && t.priv) { codec = hevcCodec(t.priv); description = t.priv; }
  else if (id === 'V_VP8') codec = 'vp8';
  else if (id === 'V_VP9') codec = 'vp09.00.10.08';
  else if (id === 'V_AV1') { if (t.priv && t.priv.length >= 4) { codec = av1Codec(t.priv); description = t.priv; } else codec = 'av01.0.08M.08'; }
  return { codec, description, width: t.width, height: t.height, defDur: t.defDur };
}
function mkvAudio(t) {
  const id = t.codecId || ''; let codec = null, description, pcm;
  if (id === 'A_OPUS') { codec = 'opus'; description = t.priv; }
  else if (id.startsWith('A_AAC')) { codec = aacCodec(t.priv); description = t.priv; }
  else if (id === 'A_VORBIS') { codec = 'vorbis'; description = t.priv; }
  else if (id === 'A_MPEG/L3') codec = 'mp3';
  else if (id === 'A_FLAC') { codec = 'flac'; description = t.priv; }
  else if (id === 'A_PCM/INT/LIT') { codec = 'pcm'; pcm = { bits: t.bits || 16, float: false, le: true }; }
  else if (id === 'A_PCM/INT/BIG') { codec = 'pcm'; pcm = { bits: t.bits || 16, float: false, le: false }; }
  else if (id === 'A_PCM/FLOAT/IEEE') { codec = 'pcm'; pcm = { bits: t.bits || 32, float: true, le: true }; }
  return { codec, description, sampleRate: t.sampleRate || 48000, channels: t.channels || 2, pcm, defDur: t.defDur };
}

class MKVDemuxer {
  constructor(r, segStart, firstCluster, tcs, video, audio, vnum, anum) {
    this.format = 'mkv'; this.r = r; this.segStart = segStart; this.firstCluster = firstCluster; this.tcs = tcs;
    this.video = video; this.audio = audio; this.vnum = vnum; this.anum = anum; this.cues = null; this.duration = 0;
  }
  async loadCues(pos) {
    const hd = await this.r.read(pos, 16); const id = vintId(hd, 0); if (!id || id.v !== ID.Cues) return;
    const sz = vintSize(hd, id.len); if (!sz || sz.v < 0) return;
    const b = await this.r.read(pos + id.len + sz.len, sz.v); const cues = [];
    for (const cp of children(b, 0, b.length)) {
      if (cp.id !== ID.CuePoint) continue; let t = 0, cpos = null;
      for (const c of children(b, cp.p, cp.p + cp.size)) { if (c.id === ID.CueTime) t = uint(b, c.p, c.size); if (c.id === ID.CueTrackPositions) for (const x of children(b, c.p, c.p + c.size)) if (x.id === ID.CueClusterPosition) cpos = uint(b, x.p, x.size); }
      if (cpos != null) cues.push({ t: t * this.tcs, pos: this.segStart + cpos });
    }
    cues.sort((a, b2) => a.t - b2.t); this.cues = cues.length ? cues : null;
  }
  /** Cluster at byte position → its timecode (seconds) or null if not a cluster. */
  async clusterTime(pos) {
    const b = await this.r.read(pos, 32); const id = vintId(b, 0); if (!id || id.v !== ID.Cluster) return null;
    const sz = vintSize(b, id.len); if (!sz) return null; const p = id.len + sz.len;
    const c = vintId(b, p); if (!c || c.v !== ID.Timecode) return null; const cs = vintSize(b, p + c.len); if (!cs || cs.v > 8) return null;
    return uint(b, p + c.len + cs.len, cs.v) * this.tcs;
  }
  /** Find the next cluster start at/after byte `pos` (scan for sync ID). */
  async nextCluster(pos, limit = 8 << 20) {
    const end = Math.min(this.r.size, pos + limit);
    for (let p = pos; p < end; p += 1 << 20) {
      const b = await this.r.read(p, Math.min((1 << 20) + 4, end - p));
      for (let i = 0; i + 4 <= b.length; i++) if (b[i] === 0x1f && b[i + 1] === 0x43 && b[i + 2] === 0xb6 && b[i + 3] === 0x75) { const t = await this.clusterTime(p + i); if (t != null) return { pos: p + i, t }; }
    }
    return null;
  }
  async seekCluster(t) {
    if (t <= 0) return this.firstCluster;
    if (this.cues) { let best = this.cues[0].pos; for (const c of this.cues) { if (c.t <= t) best = c.pos; else break; } return best; }
    let lo = this.firstCluster, hi = this.r.size, best = this.firstCluster;
    for (let it = 0; it < 28 && hi - lo > 1 << 16; it++) {
      const mid = Math.floor((lo + hi) / 2); const c = await this.nextCluster(mid, 4 << 20);
      if (!c || c.pos >= hi) { hi = mid; continue; }
      if (c.t <= t) { best = c.pos; lo = c.pos + 4; } else hi = mid;
    }
    return best;
  }
  async scanLastTime() {
    const tail = Math.max(this.firstCluster, this.r.size - (4 << 20));
    let last = null, p = tail;
    while (true) { const c = await this.nextCluster(p, this.r.size - p); if (!c) break; last = c; p = c.pos + 4; }
    if (!last) return 0;
    let maxT = last.t;
    for await (const pk of this.blocks(last.pos)) maxT = Math.max(maxT, pk.ts + (pk.dur || 0));
    return maxT;
  }
  /** Iterate blocks from cluster position `pos` in file order. */
  async *blocks(pos) {
    const r = this.r; let p = pos; let clusterTC = 0; const CH = 4 << 20;
    while (p < r.size) {
      let b = await r.read(p, 16, CH); const id = vintId(b, 0); if (!id) return; const sz = vintSize(b, id.len); if (!sz) return;
      const hl = id.len + sz.len;
      if (id.v === ID.Cluster) { p += hl; continue; } // descend (works for known & unknown size)
      if (id.v === ID.Timecode) { b = await r.read(p + hl, sz.v, CH); clusterTC = uint(b, 0, sz.v) * this.tcs; p += hl + sz.v; continue; }
      if (sz.v < 0) { p += hl; continue; }
      if (id.v === ID.SimpleBlock || id.v === ID.BlockGroup) {
        const data = await r.read(p + hl, sz.v, Math.max(CH, sz.v + 64));
        let blk = data, bdur = null, ref = false;
        if (id.v === ID.BlockGroup) { blk = null; for (const c of children(data, 0, data.length)) { if (c.id === ID.Block) blk = data.subarray(c.p, c.p + c.size); if (c.id === ID.BlockDuration) bdur = uint(data, c.p, c.size) * this.tcs; if (c.id === ID.ReferenceBlock) ref = true; } }
        if (blk) {
          const tn = vintSize(blk, 0); const track = tn.v; const rel = (blk[tn.len] << 24 >> 16) | blk[tn.len + 1]; const flags = blk[tn.len + 2];
          const key = id.v === ID.SimpleBlock ? !!(flags & 0x80) : !ref; const lacing = (flags >> 1) & 3; const off = tn.len + 3;
          const ts = clusterTC + rel * this.tcs;
          const frames = lacing ? delace(blk, off, lacing) : [blk.subarray(off)];
          const isA = track === this.anum, isV = track === this.vnum;
          if (isA || isV) {
            const tr = isA ? this.audio : this.video; const fd = tr.defDur || (bdur ? bdur / frames.length : null);
            for (let i = 0; i < frames.length; i++) yield { kind: isA ? 'audio' : 'video', data: frames[i], ts: ts + (fd ? fd * i : 0), dur: fd || bdur || 0, key };
          }
        }
        p += hl + sz.v; continue;
      }
      if (TOP.has(id.v) && id.v !== ID.Cluster) { if (id.v === ID.Cues || id.v === ID.Tags || id.v === ID.Chapters || id.v === ID.Attachments || id.v === ID.SeekHead) { p += hl + sz.v; continue; } return; }
      p += hl + sz.v; // other cluster children (Position, PrevSize, …)
    }
  }
  async *read({ t0 = 0, t1 = Infinity, audio = true, video = true, videoMode = 'all', gopFrames = 3 } = {}) {
    const start = await this.seekCluster(Math.max(0, t0 - 0.5));
    let sinceKey = Infinity, gotKey = false; const pendA = [];
    for await (const pk of this.blocks(start)) {
      if (pk.ts > t1 + 0.5) break;
      if (pk.kind === 'audio') { if (!audio || pk.ts < t0 - 0.1 || pk.ts > t1) continue; pk.data = pk.data.slice(); yield pk; continue; }
      if (!video) { if (!audio) break; continue; }
      if (pk.key) { gotKey = true; sinceKey = 0; } else sinceKey++;
      if (!gotKey) continue;
      if (pk.ts > t1 && pk.key) continue;
      if (videoMode === 'gop' && sinceKey > gopFrames) continue;
      pk.data = pk.data.slice(); pk.gopStart = pk.key; yield pk;
    }
    void pendA;
  }
}
function delace(b, p, lacing) {
  const n = b[p] + 1; p++; const sizes = [];
  if (lacing === 1) { for (let i = 0; i < n - 1; i++) { let s = 0, v; do { v = b[p++]; s += v; } while (v === 255); sizes.push(s); } }
  else if (lacing === 3) { let s = vintSize(b, p); p += s.len; sizes.push(s.v); for (let i = 1; i < n - 1; i++) { const d = vintSize(b, p); p += d.len; const bias = Math.pow(2, 7 * d.len - 1) - 1; s = { v: sizes[i - 1] + d.v - bias }; sizes.push(s.v); } }
  else if (lacing === 2) { const each = Math.floor((b.length - p) / n); for (let i = 0; i < n - 1; i++) sizes.push(each); }
  const used = sizes.reduce((a, c) => a + c, 0); sizes.push(b.length - p - used);
  const out = []; for (const s of sizes) { out.push(b.subarray(p, p + s)); p += s; } return out;
}

// ═════════════════════════════ WAV (long mic tracks) ═════════════════════════════
async function openWAV(r) {
  let p = 12, fmt = null, data = null;
  while (p + 8 <= r.size && !(fmt && data)) {
    const h = await r.read(p, 8); const id = cc4(h, 0); const size = h[4] | (h[5] << 8) | (h[6] << 16) | (h[7] * 16777216);
    if (id === 'fmt ') { const f = await r.read(p + 8, Math.min(size, 40)); const tag = f[0] | (f[1] << 8); fmt = { tag, channels: f[2] | (f[3] << 8), sampleRate: f[4] | (f[5] << 8) | (f[6] << 16) | (f[7] * 16777216), bits: f[14] | (f[15] << 8) }; if (tag === 0xfffe && f.length >= 26) fmt.tag = f[24] | (f[25] << 8); }
    else if (id === 'data') data = { pos: p + 8, size: Math.min(size || r.size - p - 8, r.size - p - 8) };
    p += 8 + size + (size & 1);
  }
  if (!fmt || !data) throw new Error('Invalid WAV file');
  const pcm = { bits: fmt.bits, float: fmt.tag === 3, le: true }, bpf = fmt.channels * (fmt.bits / 8);
  const duration = data.size / bpf / fmt.sampleRate;
  return {
    format: 'wav', duration, video: null, audio: { codec: 'pcm', pcm, sampleRate: fmt.sampleRate, channels: fmt.channels },
    async *read({ t0 = 0, t1 = Infinity, audio = true } = {}) {
      if (!audio) return; const step = fmt.sampleRate; // 1 s packets
      let f = Math.max(0, Math.floor(t0 * fmt.sampleRate)); const fEnd = Math.min(Math.floor(data.size / bpf), Math.ceil(Math.min(t1, duration) * fmt.sampleRate));
      while (f < fEnd) { const n = Math.min(step, fEnd - f); const d = await r.read(data.pos + f * bpf, n * bpf, 4 << 20); yield { kind: 'audio', data: d.slice(), ts: f / fmt.sampleRate, dur: n / fmt.sampleRate, key: true }; f += n; }
    },
  };
}

// ═════════════════════════════ decoding helpers ═════════════════════════════
function pcmToPlanar(data, pcm, channels) {
  const bps = pcm.bits / 8, n = Math.floor(data.length / (bps * channels)); const out = Array.from({ length: channels }, () => new Float32Array(n));
  const dv = new DataView(data.buffer, data.byteOffset, data.length);
  for (let i = 0; i < n; i++) for (let c = 0; c < channels; c++) {
    const o = (i * channels + c) * bps; let v;
    if (pcm.float) v = bps === 4 ? dv.getFloat32(o, pcm.le) : dv.getFloat64(o, pcm.le);
    else if (bps === 2) v = dv.getInt16(o, pcm.le) / 32768;
    else if (bps === 3) { const b0 = data[o], b1 = data[o + 1], b2 = data[o + 2]; let x = pcm.le ? b0 | (b1 << 8) | (b2 << 16) : b2 | (b1 << 8) | (b0 << 16); if (x & 0x800000) x -= 0x1000000; v = x / 8388608; }
    else if (bps === 4) v = dv.getInt32(o, pcm.le) / 2147483648;
    else v = (data[o] - 128) / 128;
    out[c][i] = v;
  }
  return out;
}
/** AudioData → planar Float32Array[] (handles interleaved/int formats). */
export function audioDataToPlanar(ad) {
  const ch = ad.numberOfChannels, n = ad.numberOfFrames; const out = [];
  try { for (let c = 0; c < ch; c++) { const a = new Float32Array(n); ad.copyTo(a, { planeIndex: c, format: 'f32-planar' }); out.push(a); } return out; }
  catch {
    out.length = 0; const f = ad.format || '';
    const planar = f.endsWith('-planar'); const base = f.replace('-planar', '');
    const T = base === 'f32' ? Float32Array : base === 's16' ? Int16Array : base === 's32' ? Int32Array : Uint8Array;
    const sc = base === 'f32' ? 1 : base === 's16' ? 1 / 32768 : base === 's32' ? 1 / 2147483648 : 1 / 128;
    if (planar) for (let c = 0; c < ch; c++) { const tmp = new T(n); ad.copyTo(tmp, { planeIndex: c }); const a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = base === 'u8' ? (tmp[i] - 128) * sc : tmp[i] * sc; out.push(a); }
    else { const tmp = new T(n * ch); ad.copyTo(tmp, { planeIndex: 0 }); for (let c = 0; c < ch; c++) { const a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = base === 'u8' ? (tmp[i * ch + c] - 128) * sc : tmp[i * ch + c] * sc; out.push(a); } }
    return out;
  }
}

/** Streaming audio decoder over a demuxer. onPCM(planar Float32Array[], ts, sampleRate). */
export async function decodeAudioStream(dm, { t0 = 0, t1 = Infinity, onPCM, packets } = {}) {
  const A = dm.audio; if (!A || !A.codec) throw new Error('No decodable audio track');
  const src = packets || dm.read({ t0, t1, audio: true, video: false });
  if (A.codec === 'pcm') { for await (const pk of src) if (pk.kind === 'audio') onPCM(pcmToPlanar(pk.data, A.pcm, A.channels), pk.ts, A.sampleRate); return; }
  if (typeof AudioDecoder === 'undefined') throw new Error('WebCodecs AudioDecoder unavailable');
  const cfg = { codec: A.codec, sampleRate: Math.round(A.sampleRate), numberOfChannels: A.channels }; if (A.description) cfg.description = A.description;
  const sup = await AudioDecoder.isConfigSupported(cfg).catch(() => ({ supported: false }));
  if (!sup.supported) throw new Error(`Audio codec ${A.codec} not supported by this browser`);
  let err = null;
  const dec = new AudioDecoder({ output: (ad) => { try { onPCM(audioDataToPlanar(ad), ad.timestamp / 1e6, ad.sampleRate); } finally { ad.close(); } }, error: (e) => (err = e) });
  dec.configure(cfg);
  for await (const pk of src) {
    if (pk.kind !== 'audio') continue; if (err) throw err;
    dec.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.round(pk.ts * 1e6), duration: pk.dur ? Math.round(pk.dur * 1e6) : undefined, data: pk.data }));
    while (dec.decodeQueueSize > 32) await new Promise((r) => setTimeout(r, 1));
  }
  await dec.flush(); dec.close(); if (err) throw err;
}

/** Decode [t0, t1] → { sampleRate, channels: Float32Array[], t0 } trimmed to the exact range. */
export async function decodeAudioRange(dm, t0, t1) {
  const parts = []; let sr = dm.audio?.sampleRate || 48000;
  await decodeAudioStream(dm, { t0: Math.max(0, t0 - 0.05), t1: t1 + 0.05, onPCM: (pl, ts, rate) => { sr = rate; parts.push({ pl, ts }); } });
  const ch = Math.min(2, Math.max(1, parts[0]?.pl.length || dm.audio.channels || 1));
  const n = Math.max(1, Math.round((t1 - t0) * sr)); const out = Array.from({ length: ch }, () => new Float32Array(n));
  for (const { pl, ts } of parts) {
    const o = Math.round((ts - t0) * sr);
    for (let c = 0; c < ch; c++) { const s = pl[Math.min(c, pl.length - 1)]; const a = Math.max(0, -o), b = Math.min(s.length, n - o); if (b > a) out[c].set(s.subarray(a, b), o + a); }
  }
  return { sampleRate: sr, channels: out, t0 };
}

/** Configure a VideoDecoder for a demuxer's video track (returns null if unsupported). */
export async function videoDecoderConfig(dm) {
  const V = dm.video; if (!V || !V.codec || typeof VideoDecoder === 'undefined') return null;
  const base = { codec: V.codec, codedWidth: V.width, codedHeight: V.height, optimizeForLatency: true };
  if (V.description) base.description = V.description;
  for (const hw of ['prefer-hardware', 'no-preference', 'prefer-software']) {
    const cfg = { ...base, hardwareAcceleration: hw };
    const s = await VideoDecoder.isConfigSupported(cfg).catch(() => ({ supported: false }));
    if (s.supported) return cfg;
  }
  return null;
}
