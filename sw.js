const CACHE_NAME = 'strengthlab-pilot-shell-v6';
const APP_SHELL = [
  './',
  './index.html',
  './pilot/browser.css?v=rutina-1',
  './pilot/rutina-excel.js?v=rutina-1',
  './pilot/browser.js?v=rutina-1',
  './assets/app-enhancements.css?v=20261204-rutina-excel',
  './assets/app-enhancements.js?v=20261129-registro-ui',
  './assets/progress.css?v=20261125-progress-tabs',
  './assets/progress.js?v=20261125-achievements',
  './assets/muscle-atlas-data.js?v=20261125-atlas',
  './assets/exercise-muscles.js',
  './assets/home-content.js',
  './favicon-32.png',
  './app-icon.svg',
  './favicon.png',
  './manifest.webmanifest'
];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('strengthlab-pilot-shell-') && key !== CACHE_NAME).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).then(response => {
      if (response.ok) caches.open(CACHE_NAME).then(cache => cache.put('./index.html', response.clone()));
      return response;
    }).catch(() => caches.match(request).then(hit => hit || caches.match('./index.html'))));
    return;
  }
  event.respondWith(caches.match(request).then(hit => hit || fetch(request).then(response => {
    if (response.ok) caches.open(CACHE_NAME).then(cache => cache.put(request, response.clone()));
    return response;
  })));
});
