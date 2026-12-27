const CACHE_NAME = 'ai-photo-director-v2';
const APP_SHELL = [
  '/',
  '/index.html',
  '/config.json',
  '/ui.config.json',
  '/poses.config.json',
  '/rules/video-rules.json',
  '/manifest.webmanifest',
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/assets/poses/portrait_half_stand_45.svg',
  '/assets/poses/portrait_half_stand_relaxed.svg',
  '/assets/poses/portrait_full_stand_natural.svg',
  '/assets/poses/portrait_full_stand_stride.svg',
  '/assets/poses/portrait_half_sit_natural.svg',
  '/assets/poses/portrait_full_sit_relaxed.svg',
  '/assets/poses/selfie_front_handheld_natural.svg',
  '/assets/poses/selfie_front_tripod_confident.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});
