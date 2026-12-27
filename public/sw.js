/**
 * Service Worker for AI Photography Director.
 *
 * - App shell (same-origin): stale-while-revalidate, keyed by CACHE_NAME.
 * - MediaPipe WASM / model assets (cross-origin CDN): cache-first, keyed by
 *   MEDIAPIPE_CACHE, so iPhone Safari loads faster and weak networks don't
 *   break model loading.
 *
 * Only GET requests are touched. Cross-origin hosts other than the two MediaPipe
 * CDN hosts below are never cached and fall straight through to the network.
 */

const CACHE_NAME = 'ai-photo-director-v3';
const MEDIAPIPE_CACHE = 'mediapipe-assets-v1';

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

// Cross-origin hosts allowed to be cached, with the file extensions we cache.
const MEDIAPIPE_HOSTS = {
  'cdn.jsdelivr.net': /\.(wasm|js|mjs)$/i,
  'storage.googleapis.com': /\.(task|tflite)$/i,
};

function isMediapipeAsset(url) {
  const extRe = MEDIAPIPE_HOSTS[url.hostname];
  return Boolean(extRe && extRe.test(url.pathname));
}

function isCacheableResponse(response) {
  // `response.ok` is false for opaque cross-origin responses (status 0), so also
  // accept `response.type === 'opaque'` (no CORS) so CDN assets can be cached.
  return Boolean(response) && (response.ok || response.type === 'opaque');
}

function cachePut(cache, request, response) {
  try {
    cache.put(request, response.clone());
  } catch {
    // Opaque or otherwise non-cacheable responses must not break the fetch flow.
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_NAME && k !== MEDIAPIPE_CACHE)
            .map((k) => caches.delete(k))
        )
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

  // --- Same-origin: app shell + API (stale-while-revalidate) ---
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const networkFetch = fetch(request)
          .then((response) => {
            if (response && response.ok) {
              caches.open(CACHE_NAME).then((cache) => cachePut(cache, request, response));
            }
            return response;
          })
          .catch(() => cached);
        return cached || networkFetch;
      })
    );
    return;
  }

  // --- Cross-origin MediaPipe assets: cache-first ---
  if (isMediapipeAsset(url)) {
    event.respondWith(
      caches.open(MEDIAPIPE_CACHE).then((cache) => {
        return cache.match(request).then((cached) => {
          const networkFetch = fetch(request)
            .then((response) => {
              if (isCacheableResponse(response)) {
                cachePut(cache, request, response);
              }
              return response;
            })
            .catch(() => cached);
          return cached || networkFetch;
        });
      })
    );
    return;
  }

  // --- Other cross-origin: network only, never cached ---
  return;
});
