// Service worker de Nutrición.
// Objetivo: que la app abra y funcione (registro, historial, comidas guardadas,
// búsqueda en SARA2/BAM, gráficos) aunque el teléfono esté en modo avión.
// Lo que SIGUE necesitando internet siempre: buscar en USDA, Open Food Facts,
// y la estimación por foto/texto con Claude — son APIs externas, no se cachean.

const CACHE_NAME = 'nutricion-cache-v2'; // subir el número cuando cambie qué se cachea

const ARCHIVOS_APP = [
  './',
  './alimentos-argentina.json',
  './alimentos-mexico.json',
  './manifest.json'
];

self.addEventListener('install', (evento) => {
  self.skipWaiting();
  evento.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ARCHIVOS_APP))
  );
});

self.addEventListener('activate', (evento) => {
  evento.waitUntil(
    caches.keys().then((nombres) =>
      Promise.all(nombres.filter((n) => n !== CACHE_NAME).map((n) => caches.delete(n)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (evento) => {
  const url = new URL(evento.request.url);

  // Solo intervenimos pedidos al propio origen (la app y los JSON de alimentos).
  // USDA, Open Food Facts y Claude van siempre directo a la red, sin caché.
  if (url.origin !== self.location.origin) return;
  if (evento.request.method !== 'GET') return;

  // La página (index.html): primero la red, así una versión nueva se ve al abrir la app la PRIMERA vez
  // (Hugo, 15-dic: escaneó después de un cambio y seguía viendo la versión vieja guardada).
  // Si en 3 s no hay respuesta (sin señal, modo avión), se usa la copia guardada.
  const esPagina = evento.request.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('.html');
  if (esPagina) {
    evento.respondWith(paginaRedPrimero(evento.request));
    return;
  }

  // Tablas de alimentos y demás: primero lo guardado (son pesadas y casi no cambian), se refrescan en segundo plano.
  evento.respondWith(
    caches.match(evento.request).then((cacheado) => {
      const actualizarDesdeRed = fetch(evento.request).then((resp) => {
        if (resp && resp.ok) {
          const copia = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(evento.request, copia));
        }
        return resp;
      }).catch(() => null);
      return cacheado || actualizarDesdeRed;
    })
  );
});

async function paginaRedPrimero(request) {
  const cache = await caches.open(CACHE_NAME);
  const desdeRed = fetch(request, { cache: 'no-cache' }).then((resp) => {
    if (resp && resp.ok) cache.put(request, resp.clone());
    return resp;
  });
  desdeRed.catch(() => {}); // si gana el tope, que el error tardío no quede suelto
  const conTope = Promise.race([
    desdeRed,
    new Promise((_, rechazar) => setTimeout(() => rechazar(new Error('sin respuesta en 3 s')), 3000))
  ]);
  try {
    return await conTope;
  } catch (e) {
    const guardada = (await cache.match(request)) || (await cache.match('./'));
    if (guardada) return guardada;
    return desdeRed; // primera visita sin nada guardado: esperar a la red lo que tarde
  }
}
