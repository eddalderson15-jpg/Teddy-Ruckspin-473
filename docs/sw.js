// Opens from the cache at once, then refreshes it, so a new release shows on the next launch.
const CACHE = 'engine-iron-1';
const FILES = ['./', 'app.css', 'app.js', 'model.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/apple-touch-icon.png',
  'fonts/barlow-latin-400-normal.woff2', 'fonts/barlow-latin-600-normal.woff2', 'fonts/barlow-condensed-latin-800-normal.woff2'];

self.addEventListener('install', e => e.waitUntil(
  caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));

self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('engine-iron-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const req = e.request.mode === 'navigate' ? './' : url.href;
  const cached = caches.match(req);
  const fresh = fetch(req, { cache: 'no-cache' }).then(async r => {
    if (r.ok && !r.redirected) { const c = await caches.open(CACHE); await c.put(req, r.clone()); }
    return r;
  });
  e.waitUntil(fresh.catch(() => {}));
  e.respondWith(cached.then(r => r || fresh));
});
