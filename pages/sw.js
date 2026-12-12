const cacheName = `lagos-shell-${new URL(self.registration.scope).pathname}-__RELEASE_ID__`;
const offlineUrl = new URL('offline.html', self.registration.scope).href;

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.add(offlineUrl)));
});

self.addEventListener('activate', event => {
  const prefix = `lagos-shell-${new URL(self.registration.scope).pathname}-`;
  event.waitUntil(caches.keys().then(names => Promise.all(names.filter(name => name.startsWith(prefix) && name !== cacheName).map(name => caches.delete(name)))));
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || event.request.mode !== 'navigate' || !event.request.url.startsWith(self.registration.scope)) return;
  event.respondWith(fetch(event.request).catch(() => caches.open(cacheName).then(cache => cache.match(offlineUrl))));
});
