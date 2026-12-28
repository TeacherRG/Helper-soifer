// Веб-версия «Дня софера» без интернета: файлы приложения — из кэша, обновляются в фоне.
// В приложении для Android не используется (там всё и так лежит в телефоне).
const CACHE = 'sofer-day-v20';
const SHELL = ['./', 'index.html', 'app.js', 'manifest.webmanifest', 'data/letters.json', 'icons/icon-192.png', 'icons/icon-512.png', 'fonts/StamAshkenazCLM.ttf'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) =>
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  const photo = u.hostname === 'blogger.googleusercontent.com' || u.hostname === 'files.niflaot.app';
  if (e.request.method !== 'GET' || (u.origin !== location.origin && !photo)) return;
  e.respondWith(
    caches.open(CACHE).then(async (c) => {
      const hit = await c.match(e.request, { ignoreSearch: u.origin === location.origin });
      const net = fetch(e.request).then((r) => {
        if (r.ok || r.type === 'opaque') c.put(e.request, r.clone());
        return r;
      }).catch(() => hit);
      return hit || net;
    }),
  );
});
