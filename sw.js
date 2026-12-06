// FluxCut Studio service worker: makes the app installable and usable offline.
// App files are network-first (always fresh when online, cached copy when offline);
// pinned CDN libraries and fonts are cache-first. Media never goes through here —
// it lives in IndexedDB / OPFS / linked files.
const CACHE = 'fluxcut-v1';
const CORE = ['./', 'index.html', 'css/app.css', 'js/main.js', 'manifest.webmanifest', 'assets/icon.svg', 'assets/icon-192.png', 'assets/icon-512.png'];
const CDN = ['fonts.googleapis.com', 'fonts.gstatic.com', 'cdn.jsdelivr.net', 'esm.sh', 'esm.run', 'unpkg.com'];
const MAX_CDN_BYTES = 15e6; // big model / language files keep their own caches

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('fluxcut-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) e.respondWith(networkFirst(req));
  else if (CDN.includes(url.hostname)) e.respondWith(cacheFirst(req));
});

async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(req);
    if (res.ok && res.type === 'basic') cache.put(req, res.clone()).catch(() => {});
    return res;
  } catch (err) {
    const hit = (await cache.match(req)) || (await cache.match(req, { ignoreSearch: true }));
    if (hit) return hit;
    if (req.mode === 'navigate') { const shell = await cache.match('index.html'); if (shell) return shell; }
    throw err;
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  const len = Number(res.headers.get('content-length') || 0);
  if ((res.ok || res.type === 'opaque') && len < MAX_CDN_BYTES) cache.put(req, res.clone()).catch(() => {});
  return res;
}
