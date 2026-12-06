// Installable app (PWA): service worker registration, "Install app" button / instructions,
// and opening media files with FluxCut from the OS (desktop file handlers).
import { h } from '../core/util.js';
import { modal, toast } from './common.js';

let deferred = null; const buttons = new Set();
const ua = navigator.userAgent;
const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = /Android/i.test(ua);
export const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function refresh() { const show = !isStandalone() && (!!deferred || isIOS); for (const b of buttons) b.classList.toggle('hidden', !show); }

/** A button that installs the app (or explains how); hidden when already installed. */
export function installButton(cls = 'button.btn.small.install-btn') {
  const b = h(cls, { title: 'Install FluxCut as an app on this device', onclick: () => installApp() }, '⤓ Install app');
  buttons.add(b); refresh(); return b;
}

export async function installApp() {
  if (isStandalone()) { toast('FluxCut is already installed and running as an app', 'ok'); return; }
  if (deferred) {
    deferred.prompt();
    const { outcome } = await deferred.userChoice.catch(() => ({}));
    if (outcome === 'accepted') { deferred = null; refresh(); }
    return;
  }
  const steps = isIOS
    ? [h('li', 'Open this page in ', h('b', 'Safari'), '.'), h('li', 'Tap the ', h('b', 'Share'), ' button (square with an arrow).'), h('li', 'Choose ', h('b', 'Add to Home Screen'), ', then ', h('b', 'Add'), '.')]
    : isAndroid
      ? [h('li', 'Open this page in ', h('b', 'Chrome'), ', ', h('b', 'Edge'), ' or ', h('b', 'Samsung Internet'), '.'), h('li', 'Open the browser menu (⋮).'), h('li', 'Tap ', h('b', 'Install app'), ' or ', h('b', 'Add to Home screen'), '.')]
      : [h('li', 'Use ', h('b', 'Chrome'), ', ', h('b', 'Edge'), ' or another Chromium browser.'), h('li', 'Click the install icon (⊕ / 🖥) at the right end of the address bar,'), h('li', 'or open the browser menu → ', h('b', 'Install FluxCut Studio'), ' / ', h('b', 'Apps → Install this site as an app'), '.')];
  await modal('Install FluxCut Studio', h('div',
    h('p', 'Install FluxCut to get its own window and home-screen / desktop icon, launch it offline, and open video files straight from your file manager.'),
    h('ol', { style: { paddingLeft: '20px', lineHeight: 1.8 } }, steps),
    h('p.small.muted', 'Your media and projects stay on this device either way.')));
}

export function initPWA({ onFiles } = {}) {
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Service worker not registered:', e)));
  }
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; refresh(); });
  addEventListener('appinstalled', () => { deferred = null; refresh(); toast(isIOS || isAndroid ? 'FluxCut installed — find it on your home screen' : 'FluxCut installed. Open it from your desktop or Start menu: it saves everything once, then works online and offline.', 'ok', 8000); });
  matchMedia('(display-mode: standalone)').addEventListener?.('change', refresh);
  document.documentElement.classList.toggle('standalone', isStandalone());
  // "Open with FluxCut" from the OS file manager (installed desktop app)
  if ('launchQueue' in window && onFiles) {
    window.launchQueue.setConsumer(async (params) => {
      if (!params.files?.length) return;
      const files = await Promise.all(params.files.map(async (fh) => { const f = await fh.getFile(); try { f._handle = fh; } catch {} return f; }));
      onFiles(files);
    });
  }
}
