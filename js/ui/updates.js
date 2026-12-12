// App updates for the installed PC app (and the website): every deploy writes version.json.
// The app remembers the version it started with, checks for a newer one now and then
// (and when it comes back online or to the front), and shows "Update now", which saves
// your project and restarts on the new version. Help › Check for updates does it on demand.
import { h } from '../core/util.js';
import { toast } from './common.js';

let running = null;      // version the open app was loaded with
let banner = null, timer = 0, offered = '';
const CHECK_EVERY = 15 * 60 * 1000;

async function fetchVersion() {
  const r = await fetch(`version.json?t=${Date.now()}`, { cache: 'no-store' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const v = await r.json();
  if (!v || !v.version) throw new Error('no version');
  return v;
}
export const currentVersion = () => running;
export const fmtVersion = (v) => (v ? `${v.release ? 'v' + v.release + ' · ' : ''}${new Date(v.date).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} (${v.version})` : 'development copy');

export function initUpdates() {
  // the version this window runs: the service worker answers from the network when online,
  // from its saved copy when offline, so it matches the app files that were just loaded
  fetchVersion().then((v) => { running = v; }).catch(() => {}).finally(() => {
    timer = setInterval(() => checkForUpdates(false), CHECK_EVERY);
    setTimeout(() => checkForUpdates(false), 20000);
  });
  addEventListener('online', () => setTimeout(() => checkForUpdates(false), 3000));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkForUpdates(false); });
}

/** Look for a newer version. manual = from the menu: always says what it found. */
let lastAuto = 0;
export async function checkForUpdates(manual = true) {
  if (!manual) { if (Date.now() - lastAuto < 60000) return null; lastAuto = Date.now(); } // automatic checks: at most once a minute
  if (!navigator.onLine) { if (manual) toast('You are offline. FluxCut checks for updates when you are back online', 'warn', 5000); return null; }
  let latest;
  try { latest = await fetchVersion(); }
  catch { if (manual) toast(running ? 'Could not reach the update server. Try again in a moment' : 'This copy has no version info (local development copy). Updates work in the installed app and on the website', 'warn', 6000); return null; }
  if (!running) { running = latest; if (manual) toast(`You have the latest version: ${fmtVersion(latest)}`, 'ok', 5000); return null; }
  if (latest.version === running.version) { if (manual) toast(`You have the latest version: ${fmtVersion(running)}`, 'ok', 5000); return null; }
  showBanner(latest);
  return latest;
}

function showBanner(v) {
  if (banner && offered === v.version) { banner.classList.remove('hidden'); return; }
  banner?.remove(); offered = v.version;
  const note = v.message ? h('span.upd-msg', `“${v.message}”`) : null;
  banner = h('div.update-bar', { role: 'status' },
    h('span.upd-ic', '✨'),
    h('div.upd-txt', h('b', 'A new version of FluxCut is ready'), h('span.small', ` · ${fmtVersion(v)} `), note),
    h('button.btn.small.primary', { onclick: () => applyUpdate() }, 'Update now'),
    h('button.btn.small', { onclick: () => banner.classList.add('hidden'), title: 'Hide until the next check' }, 'Later'));
  document.body.appendChild(banner);
}

/** Save the project, fetch the new app files, restart. */
export async function applyUpdate() {
  const btns = banner?.querySelectorAll('button'); btns?.forEach((b) => (b.disabled = true));
  toast('Saving your project and updating…', '', 6000);
  try { await new Promise((res) => { document.dispatchEvent(new CustomEvent('fc:save-now', { detail: { done: res } })); setTimeout(res, 4000); }); } catch {}
  try {
    const reg = await navigator.serviceWorker?.getRegistration?.();
    if (reg) {
      await reg.update().catch(() => {});
      const w = reg.installing || reg.waiting;
      if (w) await new Promise((res) => { if (w.state === 'activated') return res(); w.addEventListener('statechange', () => { if (w.state === 'activated' || w.state === 'redundant') res(); }); setTimeout(res, 8000); });
    }
  } catch {}
  location.reload();
}
