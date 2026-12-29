/* Caderno Verde — Service Worker (PWA)
 * - Arquivos do app: cache versionado (trocar a versão força atualização).
 * - Bibliotecas de CDN (Firebase, KaTeX, Mermaid, JSZip, html2canvas,
 *   Tesseract, PDF.js e suas fontes/mapas): cache em tempo de
 *   execução, para abrir offline de verdade.
 * - Dados/login do Firebase NUNCA vão para o cache (só os arquivos .js).
 * - Nova versão: página e código sempre da mesma versão (cache
 *   versionado). O app avisa "nova versão disponível" com lembrete
 *   gentil e só troca inteira quando a pessoa toca em atualizar
 *   (mensagem SKIP_WAITING), sem interromper quem está digitando.
 */
'use strict';
/* Versão única do app: troque SÓ este carimbo a cada publicação. */
const APP_VERSION = '2026-12-29-3';
const CACHE_NAME = 'caderno-verde-' + APP_VERSION;
const DRIVE_CACHE_NAME = 'caderno-verde-drive-files-v1';
const RUNTIME_CACHE = 'caderno-verde-cdn-v1';
const CDN_MAX_ENTRIES = 60; // limite simples do cache de bibliotecas
const ASSETS = [
  './',
  'index.html',
  'styles.css?v=2026-12-29-3',
  'app.js?v=2026-12-29-3',
  'store.js?v=2026-12-29-3',
  'firebase-config.js',
  'manifest.webmanifest',
  'icon.svg',
  'icon-192.png',
  'icon-512.png'
];
/* Só bibliotecas conhecidas entram no cache de CDN. */
const CDN_HOSTS = ['cdn.jsdelivr.net', 'www.gstatic.com'];
const CDN_PATH_OK = /\.(js|mjs|css|woff2?|ttf|png|svg|bcmap|pfb)(\?.*)?$/i;

/* Mantém o cache de CDN enxuto: apaga as entradas mais antigas. */
async function trimCache(cache, maxEntries) {
  try {
    const keys = await cache.keys();
    if (keys.length <= maxEntries) return;
    await Promise.all(keys.slice(0, keys.length - maxEntries).map((k) => cache.delete(k)));
  } catch (e) { /* cache é só reserva: falhar aqui não quebra o app */ }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      // addAll falha inteiro se um arquivo faltar (ex.: ícones PNG ainda não
      // subidos): adiciona um a um, ignorando os que derem erro.
      .then((cache) => Promise.all(ASSETS.map((asset) =>
        cache.add(asset).catch(() => {}))))
  );
  // Sem skipWaiting aqui: a troca espera o toque em "Atualizar" no app.
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys
        .filter((k) => k !== CACHE_NAME && k !== RUNTIME_CACHE && k !== DRIVE_CACHE_NAME)
        .map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET') return;

  // Bibliotecas de CDN: cache primeiro, atualiza em segundo plano.
  if (CDN_HOSTS.includes(url.hostname) && CDN_PATH_OK.test(url.pathname)) {
    event.respondWith(
      caches.open(RUNTIME_CACHE).then((cache) =>
        cache.match(event.request).then((cached) => {
          const network = fetch(event.request).then((response) => {
            if (response && (response.ok || response.type === 'opaque')) {
              cache.put(event.request, response.clone()).then(() => trimCache(cache, CDN_MAX_ENTRIES));
            }
            return response;
          }).catch(() => cached);
          return cached || network;
        })
      )
    );
    return;
  }

  // O próprio sw.js nunca vem do cache: é ele que anuncia versão nova.
  if (url.pathname.endsWith('/sw.js') || url.pathname.endsWith('sw.js')) return;

  // Página (navegação): rede primeiro, sem cache HTTP, para a versão
  // nova chegar na abertura. A página nova pede styles/app com a
  // versão dela no endereço (?v=...), então página, código e estilo
  // andam sempre juntos — nunca mistura versão nova com velha.
  // Sem internet, cai para a cópia guardada (offline continua abrindo).
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(new Request(event.request.url, { cache: 'no-cache', credentials: 'same-origin' }))
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('index.html', copy)).catch(() => {});
          }
          return response;
        })
        .catch(() => caches.open(CACHE_NAME).then((cache) =>
          cache.match('index.html', { ignoreSearch: true })))
    );
    return;
  }

  // Arquivos do próprio site: cache da versão, casando o endereço
  // EXATO, com o ?v= junto. Nunca ignorar o ?v=: era isso que
  // segurava a versão velha no aparelho — a página nova (rede
  // primeiro, acima) pedia styles.css?v=novo e o service worker
  // antigo devolvia a cópia velha guardada, então fechar/abrir não
  // mostrava a atualização (print dele em 2026-12-21, "nao
  // alterou"). Arquivo de versão nova não está no cache antigo:
  // vem da rede e entra nele; offline, a cópia exata da versão
  // instalada continua abrindo.
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(event.request);
      if (cached) return cached;
      const response = await fetch(event.request);
      if (response && response.ok) {
        cache.put(event.request, response.clone()).catch(() => {});
      }
      return response;
    })
  );
});

/* Clique na notificação de lembrete: soneca avisa o app aberto; sem app
 * aberto, abre o Caderno Verde já com o pedido de soneca na URL. */
self.addEventListener('notificationclick', (event) => {
  const data = event.notification.data || {};
  event.notification.close();
  const snoozeMin = event.action === 'snooze10' ? 10 : 0;
  const snoozeTomorrow = event.action === 'snoozeTomorrow';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      const open = clients.find((c) => c.url.includes('caderno-verde') || c.url.endsWith('/'));
      if (snoozeTomorrow && data.noteId) {
        if (open) {
          open.postMessage({ type: 'cv-snooze-tomorrow', noteId: data.noteId });
          return open.focus();
        }
        return self.clients.openWindow('./index.html?snooze=tomorrow&note=' + encodeURIComponent(data.noteId));
      }
      if (snoozeMin && data.noteId) {
        if (open) {
          open.postMessage({ type: 'cv-snooze', noteId: data.noteId, minutes: snoozeMin });
          return open.focus();
        }
        return self.clients.openWindow('./index.html?snooze=' + encodeURIComponent(data.noteId) + '&min=' + snoozeMin);
      }
      if (open) {
        if (data.noteId) open.postMessage({ type: 'cv-open-note', noteId: data.noteId });
        return open.focus();
      }
      return self.clients.openWindow('./index.html' + (data.noteId ? '?note=' + encodeURIComponent(data.noteId) : ''));
    })
  );
});
