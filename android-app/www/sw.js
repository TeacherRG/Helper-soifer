// Веб-версия «Кабинета софера» без интернета: файлы приложения — из кэша, обновляются в фоне.
// В приложении для Android не используется (там всё и так лежит в телефоне).
const CACHE = 'sofer-day-v61';
const SHELL = ['./', 'index.html', 'app.js', 'manifest.webmanifest', 'data/letters.json', 'icons/icon-192.png', 'icons/icon-512.png', 'fonts/StamAshkenazCLM.ttf', 'fonts/manrope-latin-wght-normal.woff2', 'fonts/manrope-cyrillic-wght-normal.woff2', 'fonts/assistant-hebrew-wght-normal.woff2', 'fonts/frank-ruhl-libre-hebrew-wght-normal.woff2'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) =>
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  const photo = u.hostname === 'blogger.googleusercontent.com' || u.hostname === 'files.niflaot.app';
  if (e.request.method !== 'GET' || (u.origin !== location.origin && !photo)) return;
  // проверка по фото (~33 МБ): из сети; иначе код и база почерка из разных выпусков могли бы смешаться в кэше
  if (u.origin === location.origin && u.pathname.includes('/check/')) return;
  // страница и код — сначала из сети (index.html и app.js всегда одного выпуска), без сети — из кэша
  const shell = u.origin === location.origin && (e.request.mode === 'navigate' || /\/(index\.html|app\.js)?$/.test(u.pathname));
  if (shell) {
    e.respondWith(
      caches.open(CACHE).then((c) =>
        fetch(e.request, { cache: 'no-cache' })
          .then((r) => {
            if (r.ok) c.put(e.request, r.clone());
            return r;
          })
          .catch(() => c.match(e.request, { ignoreSearch: true }).then((h) => h || c.match('index.html')))),
    );
    return;
  }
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
