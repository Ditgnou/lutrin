// Service worker de Lutrin : permet à l'app de fonctionner hors ligne.
// IMPORTANT : à chaque nouvelle version de l'app, augmenter le numéro ci-dessous.
const VERSION = 'lutrin-v11';

const ASSETS = [
  "./",
  "index.html",
  "style.css",
  "app.js",
  "manifest.webmanifest",
  "lib/pdf.min.mjs",
  "lib/pdf.worker.min.mjs",
  "lib/perfect-freehand.mjs",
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
  // { cache: 'reload' } : on prend les fichiers sur le serveur, jamais une copie
  // gardée par le navigateur (sinon une mise à jour rapprochée récupère l'ancien code)
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' })))));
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

  // PDF reçu via « Partager → Lutrin » : on le met de côté, puis on ouvre l'app
  if (req.method === 'POST' && new URL(req.url).pathname.endsWith('/share-target')) {
    e.respondWith((async () => {
      try {
        const form = await req.formData();
        const file = form.getAll('pdf').find((f) => f && f.size);
        if (file) {
          const inbox = await caches.open('lutrin-inbox');
          await inbox.put('./inbox.pdf', new Response(file, {
            headers: { 'Content-Type': 'application/pdf', 'X-Name': encodeURIComponent(file.name || 'partition.pdf') },
          }));
        }
      } catch (err) { /* rien reçu */ }
      return Response.redirect('./?partage=1', 303);
    })());
    return;
  }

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
