/* Офлайн-режим для установленной на экран «Домой» страницы.
   Страница отдаётся из кэша сразу и тихо обновляется в фоне,
   новая версия появляется при следующем открытии. */
const CACHE = 'pulya-v2';
// Тот же адрес, что в <link> на странице: по нему же шрифты потом ищутся в кэше.
const FONT_CSS = 'https://fonts.googleapis.com/css2?family=Caveat:wght@500;700&family=Golos+Text:wght@400;500;600&display=swap';
const SHELL = [
  './', 'index.html', 'styles.css', 'engine.js', 'app.js',
  'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'
];

/* Шрифты кладём в кэш сразу при установке: иначе они попали бы туда только со второго
   запуска, а первый запуск без сети остался бы без рукописных цифр. Неудача не мешает установке. */
async function cacheFonts(cache) {
  try {
    const res = await fetch(FONT_CSS);
    if (!res.ok) return;
    const css = await res.clone().text();
    await cache.put(FONT_CSS, res);
    const files = [...new Set([...css.matchAll(/url\((https:[^)]+)\)/g)].map((m) => m[1]))];
    await Promise.all(files.map((u) => cache.add(u).catch(() => {})));
  } catch (err) { /* без сети или без доступа к шрифтам страница покажет запасные */ }
}

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(SHELL).then(() => cacheFonts(c)))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const isFont = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (url.origin !== self.location.origin && !isFont) return;

  e.respondWith(
    caches.open(CACHE).then((cache) =>
      cache.match(req, { ignoreSearch: url.origin === self.location.origin, ignoreVary: true }).then((hit) => {
        const fresh = fetch(req).then((res) => {
          if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
          return res;
        });
        if (hit) { fresh.catch(() => {}); return hit; }
        return fresh.catch(() => cache.match('index.html'));
      })
    )
  );
});
