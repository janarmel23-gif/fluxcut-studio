// FluxCut Studio service worker: makes the app installable and usable offline.
// App files are network-first (always fresh when online, cached copy when offline);
// pinned CDN libraries and fonts are cache-first in their own cache, which app updates keep,
// so the installed app stays fully offline-capable after updating. Media never goes through
// here — it lives in IndexedDB / OPFS / linked files. AI model weights keep their own caches.
const CACHE = 'fluxcut-v26'; // 2.4.0
const CDN_CACHE = 'fluxcut-cdn';
const CORE = ['./', 'index.html', 'css/app.css', 'css/pro.css', 'js/main.js', 'manifest.webmanifest', 'assets/icon.svg', 'assets/icon-192.png', 'assets/icon-512.png'];
const CDN = ['fonts.googleapis.com', 'fonts.gstatic.com', 'cdn.jsdelivr.net', 'esm.sh', 'esm.run', 'unpkg.com'];
const MAX_CDN_BYTES = 64e6; // AI runtimes (~22 MB wasm) are cached for offline use

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await c.addAll(CORE);
    // Every app file (list written at deploy time), so all tools, including lazily loaded ones,
    // work offline right after install. Missing list (local dev) → app files cache as they load.
    try { const r = await fetch('precache.json', { cache: 'no-store' }); if (r.ok) await Promise.all((await r.json()).map((u) => c.add(u).catch(() => {}))); } catch {}
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const cdn = await caches.open(CDN_CACHE);
    for (const k of await caches.keys()) {
      if (!k.startsWith('fluxcut-') || k === CACHE || k === CDN_CACHE) continue;
      // older versions kept CDN files in the app cache: move them over instead of losing them
      try { const old = await caches.open(k); for (const req of await old.keys()) if (new URL(req.url).origin !== self.location.origin && !(await cdn.match(req))) { const r = await old.match(req); if (r) await cdn.put(req, r); } } catch {}
      await caches.delete(k);
    }
    await self.clients.claim();
  })());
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
    // no-cache: always ask the server (cheap 304 when unchanged), so a new version shows up
    // on the next launch instead of after the browser's 10-minute HTTP cache
    const res = req.mode === 'navigate' ? await fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }) : await fetch(req, { cache: req.cache === 'no-store' ? 'no-store' : 'no-cache' });
    if (res.ok && res.type === 'basic' && !req.url.includes('version.json')) cache.put(req, res.clone()).catch(() => {});
    else if (res.ok && req.url.includes('version.json')) cache.put(new URL('version.json', self.location).href, res.clone()).catch(() => {});
    return res;
  } catch (err) {
    const hit = (await cache.match(req)) || (await cache.match(req, { ignoreSearch: true })) || (req.url.includes('version.json') ? await cache.match(new URL('version.json', self.location).href) : null);
    if (hit) return hit;
    if (req.mode === 'navigate') { const shell = (await cache.match('index.html')) || (await cache.match('./')); if (shell) return shell; }
    throw err;
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(CDN_CACHE);
  const hit = await cache.match(req);
  // an opaque copy (saved from a <link>) can't answer a CORS request such as fetch(): get a readable one
  if (hit && !(req.mode === 'cors' && hit.type === 'opaque')) return hit;
  let res;
  try { res = await fetch(req); } catch (err) { if (hit) return hit; throw err; }
  const len = Number(res.headers.get('content-length') || 0);
  if ((res.ok || res.type === 'opaque') && len < MAX_CDN_BYTES) cache.put(req, res.clone()).catch(() => {});
  return res;
}
