// Service worker: bewaart de app (en de tekstherkenning) op de telefoon, zodat hij ook
// zonder internet werkt. Gegevens van bonnen komen hier niet langs; die staan in IndexedDB.
// Nieuwe versie uitrollen: verhoog VERSION. De app toont dan een melding 'Vernieuwen'.

const VERSION = '1.2.0';
const CACHE = `bonnen-${VERSION}`;
const CORE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './app.css',
  './app.js',
  './db.js',
  './imaging.js',
  './ocr.js',
  './parse.js',
  './pdfin.js',
  './pdfout.js',
  './zip.js',
  './fiscaal.js',
  './xlsx.js',
  './rapport.js',
  './icon-180.png',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './pdf-lib.min.js',
  './pdf.min.mjs',
  './pdf.worker.min.mjs',
  './tesseract.min.js',
  './tesseract-worker.min.js',
  './tesseract-core-simd-lstm.wasm.js',
  './tesseract-core-relaxedsimd-lstm.wasm.js',
  './nld.traineddata.gz',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(CORE)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('bonnen-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      const cached = await caches.match('./index.html');
      if (cached) return cached;
      return fetch(req);
    })());
    return;
  }

  event.respondWith((async () => {
    const cached = await caches.match(req, { ignoreSearch: true });
    if (cached) return cached;
    const res = await fetch(req);
    if (res.ok && res.type === 'basic') {
      const cache = await caches.open(CACHE);
      cache.put(req, res.clone());
    }
    return res;
  })());
});
