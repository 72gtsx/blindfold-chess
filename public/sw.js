// Lets the app open offline. The speech model is not cached here: Vosk stores its own copy.
const CACHE = 'blindfold-v3';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('blindfold-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/model/')) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const fixed = /\/(assets|stockfish)\//.test(url.pathname);
    const hit = await cache.match(e.request, { ignoreSearch: true });
    if (fixed && hit) return hit;
    try {
      const res = await fetch(e.request);
      if (res.ok) e.waitUntil(cache.put(e.request, res.clone()));
      return res;
    } catch (err) {
      if (hit) return hit;
      throw err;
    }
  })());
});
