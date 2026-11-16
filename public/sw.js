// Purpose: PWA service worker. Caches the public /offline page and immutable build assets (/_next/static/, /icons/) —
// never API JSON, file bytes or page HTML, which are per-user and would leak between people sharing a computer.
const CACHE_NAME = 'open-drive-v4';
const STATIC_CACHE_NAME = 'open-drive-static-v1';
const APP_SHELL = ['/offline'];
const KNOWN_CACHES = [CACHE_NAME, STATIC_CACHE_NAME];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL).catch(() => undefined)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((names) => Promise.all(names.filter((name) => !KNOWN_CACHES.includes(name)).map((name) => caches.delete(name)))),
  );
  self.clients.claim();
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'CLEAR_CACHE') event.waitUntil(Promise.all(KNOWN_CACHES.map((name) => caches.delete(name))));
});

// Build assets are content-hashed and public, so they are safe to serve cache-first.
function isImmutableAsset(url) {
  return url.origin === self.location.origin && (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/'));
}

async function cacheFirst(request) {
  const cache = await caches.open(STATIC_CACHE_NAME);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok && response.status === 200) cache.put(request, response.clone()).catch(() => undefined);
  return response;
}

// Navigations get the cached /offline page when offline; immutable assets are cache-first; everything else
// goes straight to the network untouched.
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('/offline').then((page) => page || Response.error())));
    return;
  }
  if (isImmutableAsset(new URL(request.url))) event.respondWith(cacheFirst(request));
});
