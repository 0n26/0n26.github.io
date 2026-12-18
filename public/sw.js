// AnHub service worker (этап 1): кэширует только статическую оболочку сборки.
// API, защищённые ответы, плейлисты и видео никогда не кэшируются.
// Офлайн-каталог — этап 4.
const CACHE = 'anhub-shell-v1';
const SHELL = ['/', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png'];
const STATIC_RE = /\.(?:js|css|woff2?|png|svg|ico|webmanifest)$/;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Никогда не трогаем API/авторизацию/видео.
  if (/^\/(api|auth)(\/|$)/.test(url.pathname) || /\.(?:m3u8|ts|mp4|webm)$/.test(url.pathname)) return;

  if (request.mode === 'navigate') {
    // Навигация: сеть, офлайн — кэшированная оболочка.
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put('/', copy));
          return res;
        })
        .catch(() => caches.match('/')),
    );
    return;
  }

  if (STATIC_RE.test(url.pathname)) {
    event.respondWith(
      caches.match(request).then((cached) => cached ?? fetch(request).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return res;
      })),
    );
  }
});
