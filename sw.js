// Service worker de Lutrin : permet à l'app de fonctionner hors ligne.
// IMPORTANT : à chaque nouvelle version de l'app, augmenter le numéro ci-dessous.
const VERSION = 'lutrin-v1';

const ASSETS = [
  "./",
  "index.html",
  "style.css",
  "app.js",
  "manifest.webmanifest",
  "lib/pdf.min.mjs",
  "lib/pdf.worker.min.mjs",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png",
  "icons/apple-touch-icon.png",
  "lib/standard_fonts/FoxitDingbats.pfb",
  "lib/standard_fonts/FoxitFixed.pfb",
  "lib/standard_fonts/FoxitFixedBold.pfb",
  "lib/standard_fonts/FoxitFixedBoldItalic.pfb",
  "lib/standard_fonts/FoxitFixedItalic.pfb",
  "lib/standard_fonts/FoxitSerif.pfb",
  "lib/standard_fonts/FoxitSerifBold.pfb",
  "lib/standard_fonts/FoxitSerifBoldItalic.pfb",
  "lib/standard_fonts/FoxitSerifItalic.pfb",
  "lib/standard_fonts/FoxitSymbol.pfb",
  "lib/standard_fonts/LICENSE_FOXIT",
  "lib/standard_fonts/LICENSE_LIBERATION",
  "lib/standard_fonts/LiberationSans-Bold.ttf",
  "lib/standard_fonts/LiberationSans-BoldItalic.ttf",
  "lib/standard_fonts/LiberationSans-Italic.ttf",
  "lib/standard_fonts/LiberationSans-Regular.ttf"
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ASSETS)));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => { if (e.data === 'skipWaiting') self.skipWaiting(); });

// Fichiers servis depuis la mémoire de la tablette : l'app marche sans réseau.
// Une nouvelle version s'installe en arrière-plan ; elle prend la main au
// prochain lancement (ou tout de suite via la bannière « mise à jour »).
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      // Fichiers complémentaires éventuels gardés au premier usage
      if (res.ok && new URL(req.url).pathname.includes('/lib/')) cache.put(req, res.clone());
      return res;
    } catch (err) {
      if (req.mode === 'navigate') return (await cache.match('index.html')) || Response.error();
      throw err;
    }
  })());
});
