/* Caderno Verde — Service Worker (PWA)
 * Cache dos arquivos estáticos do app para abrir offline.
 * Não faz cache do Firebase (login/dados sempre vão à rede quando há internet).
 */
'use strict';
const CACHE_NAME = 'caderno-verde-v1';
const ASSETS = [
  './',
  'index.html',
  'styles.css',
  'app.js',
  'firebase-config.js',
  'manifest.webmanifest',
  'icon-192.png',
  'icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Só intercepta arquivos do próprio site; Firebase/CDNs passam direto.
  if (url.origin !== self.location.origin || event.request.method !== 'GET') return;
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const network = fetch(event.request).then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      }).catch(() => cached);
      // Para a página principal, prefere a rede (para pegar atualizações) com fallback ao cache.
      if (event.request.mode === 'navigate') return network.catch(() => cached);
      return cached || network;
    })
  );
});
