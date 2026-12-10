// Asks before converting a video the browser can't play, then runs the converter with a progress window.
import { h } from '../core/util.js';
import { modal } from './common.js';
import { runTask } from './aiDialogs.js';

/** Resolves to the converted File, or null when the person says no. */
export async function offerConvert(file, why = '') {
  const { convertFile, CONVERTER_MB } = await import('../engine/convert.js');
  let fullRes = false;
  const mb = (file.size / 1e6).toFixed(file.size > 1e9 ? 0 : 1);
  const body = h('div',
    h('p', h('b', file.name), ` (${mb} MB) can’t be played by this browser. It is probably ProRes, DNxHR, CineForm or another camera / broadcast format.`),
    h('p', 'FluxCut can convert it on this device into an MP4 (H.264) you can edit. Nothing is uploaded.'),
    h('label.row', { style: { gap: '6px', margin: '6px 0' } },
      h('input', { type: 'checkbox', onchange: (e) => (fullRes = e.target.checked) }),
      'Keep full resolution (slower; otherwise up to 1920 px wide, which edits smoothly)'),
    h('div.small.muted', `The first conversion downloads the converter once (about ${CONVERTER_MB} MB, FFmpeg under the GPL licence, from jsDelivr); after that it works offline. Big files take a while: the converter uses one CPU core.`),
    why && !/browser can’t play/.test(why) ? h('div.small.faint', { style: { marginTop: '6px' } }, `Browser said: ${why}`) : null);
  const ok = await modal('Convert this video?', body, [{ label: 'Not now', value: false }, { label: '🔄 Convert on this device', primary: true, value: true }], { width: '500px' });
  if (!ok) return null;
  return runTask(`Convert ${file.name}`, async ({ log, progress, signal }) => {
    const t0 = performance.now();
    const out = await convertFile(file, { fullRes, signal, onProgress: (f, text) => { if (f != null) progress(f); if (text && f == null) log(text); } });
    log(`✓ Converted in ${Math.round((performance.now() - t0) / 1000)} s → ${(out.size / 1e6).toFixed(1)} MB`);
    return out;
  });
}
