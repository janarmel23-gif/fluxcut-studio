// Classic worker that runs FFmpeg (WebAssembly, single thread) to turn a video the browser can't play
// (ProRes, DNxHR, CineForm, MXF, AVI, MPEG-2…) into an H.264 / AAC MP4 FluxCut can edit, and to make
// ProRes / DNxHR delivery files from an export.
// FFmpeg itself (GPL-2.0-or-later, ffmpeg.wasm) is fetched from jsDelivr the first time it is used and is
// never part of this repository. The source file is mounted read-only (WORKERFS), so it isn't copied into memory.
/* global createFFmpegCore */
let core = null, logs = [], duration = 0;

async function load(coreURL, wasmURL) {
  if (core) return core;
  importScripts(coreURL);
  core = await createFFmpegCore({
    mainScriptUrlOrBlob: `${coreURL}#${btoa(JSON.stringify({ wasmURL }))}`,
    locateFile: (p) => (p.endsWith('.wasm') ? wasmURL : p),
  });
  core.setLogger(({ message }) => {
    logs.push(message); if (logs.length > 200) logs.shift();
    const d = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(message); if (d && !duration) duration = +d[1] * 3600 + +d[2] * 60 + +d[3];
    const t = /time=\s*(\d+):(\d+):([\d.]+)/.exec(message);
    if (t && duration) postMessage({ type: 'progress', value: Math.min(0.99, (+t[1] * 3600 + +t[2] * 60 + +t[3]) / duration) });
  });
  core.setProgress(({ progress }) => { if (progress > 0 && progress <= 1) postMessage({ type: 'progress', value: Math.min(0.99, progress) }); });
  return core;
}

self.onmessage = async (e) => {
  const { type, coreURL, wasmURL, file, files, args } = e.data;
  const list = files || [file];
  if (type !== 'convert') return;
  try {
    postMessage({ type: 'status', text: 'Loading the converter…' });
    const ff = await load(coreURL, wasmURL);
    logs = []; duration = 0;
    try { ff.FS.unmount('/in'); } catch {}
    try { ff.FS.mkdir('/in'); } catch {}
    ff.FS.mount(ff.FS.filesystems.WORKERFS, { files: list }, '/in');
    postMessage({ type: 'status', text: 'Converting…' });
    ff.exec(...args.map((a) => a.replace('{in2}', `/in/${list[1]?.name}`).replace('{in}', `/in/${list[0].name}`)));
    const code = ff.ret ?? 0; // ffmpeg.wasm 0.12 core keeps the exit code in .ret
    try { ff.FS.unmount('/in'); } catch {}
    ff.reset?.();
    if (code !== 0) throw new Error(lastError() || `FFmpeg stopped with code ${code}`);
    const outPath = args[args.length - 1]; // the last argument is the output file (/out.mp4, /out.mov…)
    const out = ff.FS.readFile(outPath);
    try { ff.FS.unlink(outPath); } catch {}
    postMessage({ type: 'done', data: out.buffer }, [out.buffer]);
  } catch (err) {
    postMessage({ type: 'error', message: err?.message || String(err), log: logs.slice(-12).join('\n') });
  }
};
const lastError = () => logs.slice().reverse().find((l) => /error|invalid|not supported|unknown/i.test(l)) || '';
