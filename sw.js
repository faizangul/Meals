const CACHE = 'meals-v18';
const FILES = ['./', 'index.html', 'core.js', 'data/ingredients.json', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
// Right after a release the host can still hand out some old files. If they don't all belong to this version,
// installing fails, the phone keeps its working version, and the next check tries again.
async function install() {
  const c = await caches.open(CACHE);
  await c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })));
  const n = CACHE.split('-v')[1];
  const has = async (f, text) => (await (await c.match(f)).text()).includes(text);
  if (!(await has('./', `BUILD = ${n};`) && await has('index.html', `BUILD = ${n};`) && await has('core.js', `VERSION = ${n};`))) { await caches.delete(CACHE); throw new Error('Files from different versions'); }
  await self.skipWaiting();
}
self.addEventListener('install', (e) => e.waitUntil(install()));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(e.request, { ignoreSearch: true });
    // Each version is stored whole on install, so its files always match. Anything else comes from the network.
    return cached || fetch(e.request.url, { cache: 'no-cache' });
  })());
});
