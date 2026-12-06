// 💻 Offline setup and online/offline switching. Saves everything FluxCut needs from the internet (editor
// libraries, fonts and the built-in AI models) so it works with no connection at all, then follows the
// connection by itself: online and offline both just work, and anything unfinished resumes when the
// internet is back. The installed PC app saves everything the first time it opens and shows an
// Online / Offline indicator; in a browser tab or on a phone the pack only runs when you ask
// (✨ AI › Built-in AI).
import { h } from '../core/util.js';
import { toast } from './common.js';
import { isStandalone } from './pwa.js';
import { LOCAL_MODELS, packMB, packStatus, packComplete, runOfflinePack, storageUsage, fmtMB, offlineOnly, setOfflineOnly } from '../ai/offline.js';

const ua = navigator.userAgent;
const mobileDevice = navigator.userAgentData?.mobile ?? (/Android|iPhone|iPad|iPod|Mobile|Silk|Kindle/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1));
/** Running as the installed app on a desktop or laptop (Windows, macOS, Linux, ChromeOS). */
export const isPCInstall = () => !mobileDevice && (isStandalone() || matchMedia('(display-mode: window-controls-overlay)').matches);

const bc = 'BroadcastChannel' in self ? new BroadcastChannel('fluxcut-offline') : null;
let running = false, remote = false, remoteTimer = 0, stopAsked = false, view = null, card = null, chip = null;
let online = navigator.onLine, netTimer = 0, resume = null; // resume: a pack to finish once the internet is back
let choice = {}, cloudChk = null; // what you picked in the card (kept across redraws)
const changed = () => document.dispatchEvent(new CustomEvent('fc:offline-pack', { detail: view }));
/** Connected right now (a Wi-Fi blip of a second or two does not count). */
export const isOnline = () => online;

export function initOfflineSetup() {
  bc?.addEventListener('message', (e) => {
    const d = e.data || {};
    // another FluxCut window is saving; if it closes mid-way, stop showing its progress
    if (d.type === 'progress' && !running) { remote = true; view = d.p; clearTimeout(remoteTimer); remoteTimer = setTimeout(() => { remote = false; render(); }, 90000); render(); }
    else if (d.type === 'done') { remote = false; clearTimeout(remoteTimer); render(); changed(); }
  });
  addEventListener('online', onConnection); addEventListener('offline', onConnection);
  document.addEventListener('fc:offline', (e) => { if (cloudChk) cloudChk.checked = !e.detail; }); // switched in ✨ AI › Built-in AI
  if (!isPCInstall()) return; // browser tab or phone: the pack only runs when asked
  chip = h('button.btn.small.offline-chip', { onclick: () => openOfflineCard() });
  const tb = document.getElementById('topbar'); tb.insertBefore(chip, tb.querySelector('.export-btn'));
  updateChip();
  const s = packStatus();
  if (packComplete() || s?.userPaused) return; // done, or you paused it (click the indicator to finish)
  const next = { level: s?.level || 'full', llm: !!s?.llm };
  if (!navigator.onLine) { resume = next; return; } // opened offline: starts by itself once connected
  const metered = navigator.connection?.saveData || /cellular/.test(navigator.connection?.type || '');
  if (metered) { openOfflineCard(); return; } // data saver / mobile data: ask first
  setTimeout(() => startOfflinePack(next.level, { llm: next.llm, show: !s }), 2500); // first launch shows the card; resumes run quietly
}

// The connection changed. Wait a moment so a short drop doesn't flash messages, then switch over.
function onConnection() {
  clearTimeout(netTimer);
  netTimer = setTimeout(() => {
    if (navigator.onLine === online) return;
    online = navigator.onLine;
    document.dispatchEvent(new CustomEvent('fc:connection', { detail: { online } }));
    render();
    if (!online) {
      toast(packComplete() ? '✈ Offline: everything keeps working. All tools and AI are saved on this device.'
        : '✈ Offline: FluxCut keeps working. AI parts not saved for offline use yet wait for the internet.', '', 6000);
      return;
    }
    const s = packStatus();
    const next = resume || (isPCInstall() && !packComplete() && !s?.userPaused ? { level: s?.level || 'full', llm: !!s?.llm } : null);
    toast(`● Back online${next && !running && !remote ? ': finishing the offline setup' : ''}${offlineOnly() ? '' : '. Cloud AI is available again'}`, 'ok', 4000);
    if (next && !running && !remote) { resume = null; startOfflinePack(next.level, { llm: next.llm, show: false }); }
  }, 2000);
}

/** Save everything for offline use (shows the progress card). */
export async function startOfflinePack(level = 'full', { llm = false, show = true } = {}) {
  if (running || remote) { if (show) openOfflineCard(); return; }
  if (!navigator.onLine) { resume = { level, llm }; if (show) openOfflineCard(); return; } // starts once connected
  const u = await storageUsage(); const free = u?.quota ? u.quota - u.used : Infinity;
  if (free < packMB(level, llm) * 1.1e6) {
    if (llm && free >= packMB(level) * 1.1e6) llm = false;
    else if (level === 'full' && free >= packMB('standard') * 1.1e6) level = 'standard';
    else { toast(`Not enough free disk space for offline mode (needs about ${fmtMB(packMB('standard') * 1e6)})`, 'err', 8000); return; }
    toast('Not enough space for everything, so saving a smaller pack', '', 6000);
  }
  const run = async () => {
    running = true; stopAsked = false; resume = null; view = { frac: 0, items: [], msg: 'Starting…' };
    if (show) openOfflineCard(); render();
    try {
      const r = await runOfflinePack({ level, llm,
        shouldStop: () => (stopAsked ? 'user' : !navigator.onLine ? 'offline' : false), // the internet dropped: pause, resume later
        onProgress: (p) => { view = p; render(); bc?.postMessage({ type: 'progress', p }); } });
      if (r.ok) toast(`✓ FluxCut now works fully offline${isPCInstall() ? ' on this PC' : ''}`, 'ok', 7000);
      else if (r.offline || (!r.paused && !navigator.onLine)) { resume = { level, llm }; toast('✈ No internet, so the offline setup is paused. It carries on by itself when you are back online.', '', 7000); }
      else if (!r.paused) { resume = { level, llm }; toast(`Offline setup: ${r.failed.length} part(s) could not be saved. They are retried the next time you connect or open FluxCut.`, 'err', 8000); }
    } catch (e) { console.error(e); toast('Offline setup: ' + e.message, 'err', 8000); }
    finally { running = false; stopAsked = false; bc?.postMessage({ type: 'done' }); render(); changed(); }
  };
  if (navigator.locks?.request) await navigator.locks.request('fluxcut-offline-pack', { ifAvailable: true }, async (lock) => { if (!lock) { remote = true; if (show) openOfflineCard(); render(); return; } await run(); });
  else await run();
}

// top-bar indicator (installed PC app): connection + whether everything is saved for offline use
function updateChip() {
  if (!chip) return;
  const done = packComplete(); let cls, extra, tip;
  if (running || remote) { cls = 'busy'; extra = `saving for offline ${Math.round((view?.frac || 0) * 100)}%`; tip = 'Saving everything so FluxCut also works without internet. Click for details.'; }
  else if (online) { cls = done ? 'ok' : 'warn'; extra = done ? 'offline-ready' : 'finish offline setup'; tip = done ? 'Connected. Everything is also saved on this PC, so FluxCut keeps working if the internet drops.' : 'Connected. Some parts are not saved for offline use yet. Click to finish.'; }
  else { cls = done ? 'off' : 'warn'; extra = done ? 'everything works' : 'some AI needs setup'; tip = done ? 'No internet. Everything is saved on this PC, so every tool and AI feature keeps working.' : 'No internet. Editing and export keep working; AI parts not saved yet need the internet once.'; }
  chip.className = `btn small offline-chip ${cls}${online ? '' : ' offline'}`; chip.title = tip;
  chip.replaceChildren(h('span.net-dot'), online ? 'Online' : 'Offline', h('span.oc-extra', ' · ' + extra));
}

export function openOfflineCard() {
  if (!card) { card = h('div.offline-card'); document.body.appendChild(card); }
  card.classList.remove('hidden'); render();
}
const closeCard = () => card?.classList.add('hidden');
const ICON = { done: '✓', busy: '⬇', failed: '✗', pending: '•' };

// connection line + "may cloud AI be used while online" (off = offline-only mode, the default)
function connectionBox() {
  const cloud = cloudChk = h('input', { type: 'checkbox', checked: !offlineOnly() });
  cloud.addEventListener('change', () => {
    setOfflineOnly(!cloud.checked); document.dispatchEvent(new CustomEvent('fc:offline', { detail: !cloud.checked }));
    toast(cloud.checked ? 'Cloud AI allowed while online (Claude in 🎬 Director, your own API key). Offline, the built-in AI takes over.' : 'Built-in AI only: nothing leaves this device, online or offline', 'ok', 6000);
  });
  return h('div.oc-net',
    h('div.oc-conn' + (online ? '.on' : ''), h('span.net-dot'), online ? 'Online now' : 'Offline now: FluxCut keeps working', h('span.faint', online ? ' · switches to offline by itself if the internet drops' : ' · switches back by itself')),
    h('label.chk.small', cloud, 'Use cloud AI when online (Claude, your own key). Off: everything stays on this device.'));
}

function render() {
  updateChip();
  if (!card || card.classList.contains('hidden')) return;
  card.innerHTML = '';
  const put = (...els) => card.append(...els.filter((e) => e != null && e !== false)); // DOM append() would print null as text
  const where = isPCInstall() ? 'this PC' : 'this device';
  const hd = h('div.oc-hd', h('b', '💻 Online & offline'), h('span.grow'), h('button.ibtn', { title: running ? 'Hide (keeps going in the background)' : 'Close', onclick: closeCard }, running ? '–' : '✕'));
  const s = packStatus();
  if (running || remote) {
    const v = view || { frac: 0, items: [] }; const pc = Math.round((v.frac || 0) * 100);
    put(hd,
      h('div.small.muted', `Saving everything once so FluxCut also works on ${where} with no internet. You can keep editing meanwhile.`),
      h('div.progress', h('i', { style: { width: Math.max(2, pc) + '%' } })),
      h('div.oc-num', `${pc}%`, v.totalMB ? h('span.faint', ` · ${fmtMB((v.doneMB || 0) * 1e6)} of ${fmtMB(v.totalMB * 1e6)}`) : null),
      h('div.oc-msg', v.msg || ''),
      h('div.oc-items', (v.items || []).map((it) => h('div.oc-item.' + it.state, h('span.st', ICON[it.state] || '•'), h('span.grow', it.name), h('span.faint', fmtMB(it.mb * 1e6))))),
      running ? h('div.row', { style: { marginTop: '6px' } }, h('span.small.faint.grow', 'Already-saved parts are skipped.'), h('button.btn.small', { disabled: stopAsked, onclick: () => { stopAsked = true; render(); } }, stopAsked ? 'Pausing after this part…' : '⏸ Pause'))
        : h('div.small.faint', 'Running in another FluxCut window.'),
      connectionBox());
    return;
  }
  if (packComplete()) {
    put(hd, h('div.oc-done', `✓ Everything is saved. FluxCut works online and fully offline on ${where}.`),
      h('div.small.muted', `${s.level === 'full' ? 'All AI models, including translation for 100 languages' : 'Essential AI models'}${s.llm ? ' + the local language model' : ''}, editor libraries and fonts · saved ${new Date(s.at).toLocaleDateString()}`),
      connectionBox(),
      h('div.row', { style: { marginTop: '8px' } },
        s.level !== 'full' ? h('button.btn.small', { onclick: () => startOfflinePack('full', { llm: s.llm }) }, `+ All languages (${fmtMB(LOCAL_MODELS.translateAll.mb * 1e6)})`) : null,
        h('span.grow'), h('button.btn.small', { title: 'Re-check every part and fetch anything missing', disabled: !online, onclick: () => startOfflinePack(s.level, { llm: s.llm }) }, '↻ Check again'), h('button.btn.small', { onclick: closeCard }, 'Close')));
    return;
  }
  const level = () => choice.level || s?.level || 'full';
  const opt = (k, title, desc) => h('label.oc-opt', h('input', { type: 'radio', name: 'oc-level', checked: level() === k, onchange: () => (choice.level = k) }), h('div', h('b', `${title} · ${fmtMB(packMB(k) * 1e6)}`), h('div.small.muted', desc)));
  const llm = h('input', { type: 'checkbox', checked: choice.llm ?? !!s?.llm, onchange: () => (choice.llm = llm.checked) });
  put(hd,
    h('div.small.muted', 'FluxCut works online and offline. Download everything once (editor libraries, fonts and the built-in AI models) and it needs no internet at all; when you are online it simply keeps going.'),
    s?.failed?.length ? h('div.small.warn', `Last time ${s.failed.length} part(s) could not be saved. Starting again retries them.`) : null,
    s?.userPaused ? h('div.small.warn', 'Paused. Already-saved parts are kept.') : null,
    !online ? h('div.small.warn', resume ? 'Waiting for the internet: setup starts by itself when you are back online.' : 'You are offline right now. Start the setup and it begins as soon as the internet is back.') : null,
    opt('full', 'Everything (recommended)', 'Captions in 99 languages, AI voice, text recognition, background removal, and translation for 100 languages including Tagalog.'),
    opt('standard', 'Essentials', 'Everything except the 100-language translator.'),
    navigator.gpu ? h('label.chk.small', { style: { marginTop: '4px' } }, llm, `Also the local language model for the Director (+${fmtMB(LOCAL_MODELS.llm.mb * 1e6)}, runs on your GPU)`) : null,
    connectionBox(),
    h('div.row', { style: { marginTop: '8px' } }, h('span.grow'), h('button.btn.small', { onclick: closeCard }, 'Later'), h('button.btn.ai', { onclick: () => startOfflinePack(level(), { llm: llm.checked }) }, online ? '⬇ Start' : '⬇ Start when online')));
}
