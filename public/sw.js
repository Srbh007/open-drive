// Purpose: PWA service worker. Caches only the public /offline page — never API JSON or file bytes, which are
// per-user and would leak between people sharing a computer.
const CACHE_NAME = 'open-drive-v3';
const APP_SHELL = ['/offline'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL).catch(() => undefined)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((names) => Promise.all(names.filter((name) => name !== CACHE_NAME).map((name) => caches.delete(name)))),
  );
  self.clients.claim();
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'CLEAR_CACHE') event.waitUntil(caches.delete(CACHE_NAME));
});

// Only page navigations are handled: when offline they get the cached /offline page. Everything else goes
// straight to the network untouched.
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET' || event.request.mode !== 'navigate') return;
  event.respondWith(fetch(event.request).catch(() => caches.match('/offline').then((page) => page || Response.error())));
});
