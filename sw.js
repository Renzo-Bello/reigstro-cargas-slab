const CACHE_NAME = 'strengthlab-pilot-shell-v65';
const APP_SHELL = [
  './',
  './index.html',
  './pilot/browser.css?v=app-ui-21',
  './pilot/rutina-excel.js?v=correcciones-1',
  './pilot/rutina-doc.js?v=documento-1',
  './pilot/browser.js?v=app-ui-21',
  './pilot/progression.mjs?v=progresion-2',
  './assets/app-enhancements.css?v=app-ui-21',
  './assets/app-enhancements.js?v=interfaz-1',
  './assets/progress.css?v=app-ui-21',
  './assets/progress.js?v=app-ui-21',
  './assets/motion.js?v=dinamica-1',
  './assets/motion.css?v=app-ui-21',
  './assets/progress-overview.js?v=dinamica-1',
  './assets/progress-overview.css?v=app-ui-21',
  './assets/menu.css?v=app-ui-21',
  './assets/effort.js?v=app-ui-21',
  './assets/effort.css?v=app-ui-21',
  './assets/cardio.js?v=cardio-2',
  './assets/videollamada.js?v=recordatorios-1',
  './assets/engagement.js?v=app-ui-21',
  './assets/recordatorios.js?v=app-ui-21',
  './assets/recordatorios.css?v=app-ui-21',
  './assets/engagement.css?v=app-ui-21',
  './assets/set-keypad.js?v=teclado-1',
  './assets/set-keypad.css?v=teclado-1',
  './assets/registro.css?v=app-ui-21',
  './assets/encuesta-semanal.js?v=app-ui-21',
  './assets/exercise-detail.css?v=app-ui-21',
  './assets/tecnica-plus.css?v=app-ui-21',
  './assets/app-ui.css?v=app-ui-21',
  './assets/coach-ui.css?v=app-ui-21',
  './assets/video-player.css?v=app-ui-21',
  './assets/video-player.js?v=app-1',
  './assets/tecnica-plus.js?v=app-ui-21',
  './assets/muscle-atlas-data.js?v=20261125-atlas',
  './assets/exercise-muscles.js?v=fotos-2',
  './assets/exercise-detail.js?v=app-ui-21',
  './assets/marcas.js?v=app-ui-21',
  './assets/registro-dia.js?v=portadas-1',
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
  // Los navegadores solicitan fragmentos del video al reproducir o adelantar.
  if (url.pathname.startsWith('/assets/videos/') || request.headers.has('range')) return;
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
// Avisos para el entrenador: un cliente activó su cuenta, empezó o terminó un entrenamiento.
self.addEventListener('push', event => {
  let notice = {};
  try {
    notice = event.data ? event.data.json() : {};
  } catch (error) {
    notice = {};
  }
  event.waitUntil(self.registration.showNotification(notice.title || 'StrengthLab', {
    body: notice.body || 'Tienes novedades de tus clientes.',
    icon: './favicon.png',
    badge: './favicon-32.png',
    tag: notice.tag || 'strengthlab-aviso',
    data: {
      client: typeof notice.client === 'string' ? notice.client : '',
      kind: notice.kind === 'reminder' ? 'reminder' : '',
      open: notice.open === 'registro' ? 'registro' : ''
    }
  }));
});
// Tocar el aviso abre la app (o la trae al frente) en la ficha de ese cliente.
self.addEventListener('notificationclick', event => {
  const data = event.notification.data || {};
  // La rutina del entreno queda en la barra: tocarla abre el registro de ese día.
  if (data.kind === 'workout') {
    const day = data.day || {};
    const hash = day.quarter ? '#entreno=' + [day.quarter, day.mode, day.month, day.week, day.day].join('-') : '#entreno';
    event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windows => {
      const open = windows.find(item => item.url.startsWith(self.registration.scope));
      if (!open) return self.clients.openWindow(new URL('./' + hash, self.registration.scope).href);
      open.postMessage({ type: 'strengthlab-open-workout', day });
      return open.focus();
    }));
    return;
  }
  event.notification.close();
  // Recordatorio diario del cliente: abre la app (en un día de entreno, directo al registro).
  if (data.kind === 'reminder') {
    const hash = data.open === 'registro' ? '#entreno' : '';
    event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windows => {
      const open = windows.find(item => item.url.startsWith(self.registration.scope));
      if (!open) return self.clients.openWindow(new URL('./' + hash, self.registration.scope).href);
      if (hash) open.postMessage({ type: 'strengthlab-open-workout', day: null });
      return open.focus();
    }));
    return;
  }
  const client = data.client;
  const target = new URL(client ? './#registros=' + encodeURIComponent(client) : './', self.registration.scope).href;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windows => {
    const open = windows.find(item => item.url.startsWith(self.registration.scope));
    if (!open) return self.clients.openWindow(target);
    if (client) open.postMessage({ type: 'strengthlab-open-client', client });
    return open.focus();
  }));
});
