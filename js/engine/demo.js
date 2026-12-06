// Generates royalty-free demo media locally (no downloads): two animated clips (one with
// speech-like audio and pauses), two photos (one on a green backdrop) and a 120 BPM track.
import { canvas, sleep } from '../core/util.js';

function wav(buffer) {
  const ch = buffer.numberOfChannels, sr = buffer.sampleRate, n = buffer.length;
  const out = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const ws = (o, s) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  ws(0, 'RIFF'); out.setUint32(4, 36 + n * ch * 2, true); ws(8, 'WAVE'); ws(12, 'fmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true);
  out.setUint16(22, ch, true); out.setUint32(24, sr, true); out.setUint32(28, sr * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true); ws(36, 'data'); out.setUint32(40, n * ch * 2, true);
  const data = [...Array(ch)].map((_, i) => buffer.getChannelData(i)); let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const v = Math.max(-1, Math.min(1, data[c][i])); out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true); o += 2; }
  return new Blob([out], { type: 'audio/wav' });
}

async function music(seconds = 24, bpm = 120) {
  const sr = 44100, ctx = new OfflineAudioContext(2, sr * seconds, sr); const beat = 60 / bpm;
  const master = ctx.createGain(); master.gain.value = 0.55; master.connect(ctx.destination);
  const kick = (t) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.15); g.gain.setValueAtTime(1, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.3); o.connect(g).connect(master); o.start(t); o.stop(t + 0.32); };
  const noise = ctx.createBuffer(1, sr, sr); const nd = noise.getChannelData(0); for (let i = 0; i < sr; i++) nd[i] = Math.random() * 2 - 1;
  const hat = (t, v = 0.25) => { const s = ctx.createBufferSource(); s.buffer = noise; const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7000; const g = ctx.createGain(); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.05); s.connect(f).connect(g).connect(master); s.start(t); s.stop(t + 0.06); };
  const snare = (t) => { const s = ctx.createBufferSource(); s.buffer = noise; const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1800; const g = ctx.createGain(); g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.18); s.connect(f).connect(g).connect(master); s.start(t); s.stop(t + 0.2); };
  const notes = [55, 55, 65.4, 49]; const chords = [[220, 277, 330], [220, 277, 330], [261.6, 329.6, 392], [196, 246.9, 293.7]];
  for (let b = 0, t = 0; t < seconds - 0.1; b++, t = b * beat) {
    kick(t); hat(t + beat / 2); if (b % 2 === 1) snare(t); hat(t + beat / 4, 0.1); hat(t + (3 * beat) / 4, 0.1);
    const bar = Math.floor(b / 4) % 4;
    const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sawtooth'; o.frequency.value = notes[bar]; const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 400;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + beat * 0.9); o.connect(lp).connect(g).connect(master); o.start(t); o.stop(t + beat);
    if (b % 4 === 0) for (const f of chords[bar]) { const p = ctx.createOscillator(), pg = ctx.createGain(), pan = ctx.createStereoPanner(); p.type = 'triangle'; p.frequency.value = f; pan.pan.value = (f % 3) - 1; pg.gain.setValueAtTime(0.0001, t); pg.gain.exponentialRampToValueAtTime(0.05, t + 0.3); pg.gain.exponentialRampToValueAtTime(0.0001, t + beat * 4); p.connect(pg).connect(pan).connect(master); p.start(t); p.stop(t + beat * 4); }
  }
  return new File([wav(await ctx.startRendering())], 'Demo Beat 120bpm.wav', { type: 'audio/wav' });
}

function photo(kind) {
  const c = canvas(1600, 1067), x = c.getContext('2d');
  if (kind === 'landscape') {
    const sky = x.createLinearGradient(0, 0, 0, 700); sky.addColorStop(0, '#1b2a6b'); sky.addColorStop(0.55, '#e0607e'); sky.addColorStop(1, '#ffc27a'); x.fillStyle = sky; x.fillRect(0, 0, 1600, 1067);
    x.fillStyle = '#fff3c4'; x.beginPath(); x.arc(1080, 560, 110, 0, 7); x.fill();
    const mtn = (col, base, amp, seed) => { x.fillStyle = col; x.beginPath(); x.moveTo(0, 1067); for (let i = 0; i <= 1600; i += 20) x.lineTo(i, base - Math.abs(Math.sin(i * 0.004 + seed) * amp + Math.sin(i * 0.013 + seed * 2) * amp * 0.3)); x.lineTo(1600, 1067); x.fill(); };
    mtn('#5b3a6e', 720, 240, 1); mtn('#3a2550', 800, 170, 3); mtn('#1f1430', 900, 110, 5);
    x.fillStyle = 'rgba(255,255,255,0.08)'; for (let i = 0; i < 120; i++) x.fillRect(Math.random() * 1600, Math.random() * 380, 2, 2);
    // blemish to clean up
    x.fillStyle = '#111'; x.beginPath(); x.arc(380, 260, 16, 0, 7); x.fill();
  } else {
    x.fillStyle = '#00b140'; x.fillRect(0, 0, 1600, 1067);
    const g = x.createRadialGradient(760, 460, 40, 800, 540, 330); g.addColorStop(0, '#ffffff'); g.addColorStop(0.4, '#f472b6'); g.addColorStop(1, '#6d28d9');
    x.fillStyle = g; x.beginPath(); x.roundRect ? x.roundRect(560, 260, 480, 560, 60) : x.rect(560, 260, 480, 560); x.fill();
    x.fillStyle = '#ffffff'; x.font = 'bold 72px Inter, sans-serif'; x.textAlign = 'center'; x.fillText('GLOW', 800, 580); x.font = '32px Inter, sans-serif'; x.fillText('serum · 30ml', 800, 630);
  }
  return new Promise((res) => c.toBlob((b) => res(new File([b], kind === 'landscape' ? 'Demo Landscape.jpg' : 'Demo Product (green screen).png', { type: b.type })), kind === 'landscape' ? 'image/jpeg' : 'image/png', 0.92));
}

async function clip(kind, seconds = 5) {
  const W = 1280, H = 720, c = canvas(W, H), x = c.getContext('2d');
  const stream = c.captureStream(30);
  let actx = null;
  if (kind === 'talk') { // speech-like formant bursts with pauses (for silence/caption demos)
    actx = new AudioContext(); const dest = actx.createMediaStreamDestination(); const t0 = actx.currentTime + 0.1;
    const phrases = [[0.3, 1.6], [2.3, 3.4], [4.1, 4.8]];
    for (const [a, b] of phrases) for (let t = a; t < b; t += 0.18) {
      const o = actx.createOscillator(), f = actx.createBiquadFilter(), g = actx.createGain(); o.type = 'sawtooth'; o.frequency.value = 120 + Math.random() * 60; f.type = 'bandpass'; f.frequency.value = 500 + Math.random() * 1500; f.Q.value = 3;
      g.gain.setValueAtTime(0.0001, t0 + t); g.gain.exponentialRampToValueAtTime(0.6, t0 + t + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t0 + t + 0.16);
      o.connect(f).connect(g).connect(dest); o.start(t0 + t); o.stop(t0 + t + 0.18);
    }
    for (const tr of dest.stream.getAudioTracks()) stream.addTrack(tr);
  }
  const mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find((m) => MediaRecorder.isTypeSupported(m));
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6e6 });
  const chunks = []; rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise((r) => (rec.onstop = r));
  const start = performance.now(); rec.start(200);
  await new Promise((resolve) => {
    const frame = () => {
      const t = (performance.now() - start) / 1000;
      if (kind === 'talk') {
        const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#2b2d42'); g.addColorStop(1, '#3d405b'); x.fillStyle = g; x.fillRect(0, 0, W, H);
        const cx = W / 2 + Math.sin(t * 0.8) * 60, talking = [[0.3, 1.6], [2.3, 3.4], [4.1, 4.8]].some(([a, b]) => t > a && t < b);
        x.fillStyle = '#f4a261'; x.beginPath(); x.arc(cx, 300, 110, 0, 7); x.fill(); x.fillStyle = '#264653'; x.beginPath(); x.ellipse(cx, 640, 220, 200, 0, Math.PI, 0); x.fill();
        x.fillStyle = '#222'; x.beginPath(); x.arc(cx - 38, 280, 10, 0, 7); x.arc(cx + 38, 280, 10, 0, 7); x.fill();
        x.beginPath(); x.ellipse(cx, 350, 34, talking ? 8 + Math.abs(Math.sin(t * 22)) * 16 : 4, 0, 0, 7); x.fill();
        x.fillStyle = '#ffffffaa'; x.font = '28px Inter, sans-serif'; x.fillText('Demo talking clip', 40, 60);
      } else {
        const hue = (t * 40) % 360; x.fillStyle = `hsl(${hue},55%,18%)`; x.fillRect(0, 0, W, H);
        for (let i = 0; i < 14; i++) { const a = t * (0.5 + i * 0.07) + i; x.fillStyle = `hsla(${(hue + i * 25) % 360},80%,60%,0.85)`; x.beginPath(); x.arc(W / 2 + Math.cos(a) * (120 + i * 22), H / 2 + Math.sin(a * 1.3) * (80 + i * 14), 18 + (i % 4) * 10, 0, 7); x.fill(); }
        if (t > seconds / 2) { x.fillStyle = '#fff'; x.fillRect(0, 0, W, 6); }
        x.fillStyle = '#ffffffcc'; x.font = 'bold 54px Inter, sans-serif'; x.fillText('MOTION', 60, H - 70);
      }
      if (t >= seconds) { resolve(); return; }
      requestAnimationFrame(frame);
    };
    frame();
  });
  rec.stop(); await done; actx?.close();
  const ext = mime.includes('mp4') ? 'mp4' : 'webm';
  return new File([new Blob(chunks, { type: mime.split(';')[0] })], kind === 'talk' ? `Demo Talking.${ext}` : `Demo Motion.${ext}`, { type: mime.split(';')[0] });
}

export async function generateDemoMedia(onStatus = () => {}) {
  onStatus('Rendering demo clips (≈5s)…');
  const [a, b] = await Promise.all([clip('talk', 5), clip('motion', 5)]);
  onStatus('Rendering photos & music…');
  const [p1, p2, m] = await Promise.all([photo('landscape'), photo('product'), music(24, 120)]);
  await sleep(10);
  return [a, b, p1, p2, m];
}
