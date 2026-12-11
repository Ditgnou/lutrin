// Service worker de Lutrin : permet à l'app de fonctionner hors ligne.
// IMPORTANT : à chaque nouvelle version de l'app, augmenter le numéro ci-dessous.
const VERSION = 'lutrin-v50';

// Fichiers indispensables (l'installation hors ligne échoue s'il en manque un)
const REQUIRED = [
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
  "icons/apple-touch-icon.png"
];

// Fichiers utiles mais pas indispensables (polices de secours de PDF.js)
const OPTIONAL = [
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

// Télécharge un fichier depuis le serveur (jamais une copie gardée par le navigateur),
// avec quelques nouvelles tentatives si la connexion est instable
async function fetchFresh(url) {
  let last = '';
  for (let k = 0; k < 3; k++) {
    try {
      const r = await fetch(new Request(url, { cache: 'reload' }));
      if (r.ok && !r.redirected) return r;
      last = r.redirected ? 'redirection' : 'HTTP ' + r.status;
    } catch (err) { last = err.message || String(err); }
    await new Promise((res) => setTimeout(res, 1000 * (k + 1)));
  }
  throw new Error(url + ' (' + last + ')');
}

// Copie (ou recopie) les fichiers de Lutrin. Renvoie la liste des échecs.
async function populate(onlyMissing) {
  const cache = await caches.open(VERSION);
  const errors = [];
  for (const u of REQUIRED) {
    if (onlyMissing && await cache.match(u)) continue;
    try { await cache.put(u, await fetchFresh(u)); } catch (err) { errors.push(err.message); }
  }
  for (const u of OPTIONAL) {
    if (onlyMissing && await cache.match(u)) continue;
    try { await cache.put(u, await fetchFresh(u)); } catch (_) { /* facultatif */ }
  }
  // Compte rendu lisible par l'app (affiché en bas de la bibliothèque)
  const diag = await caches.open('lutrin-diag');
  await diag.put('install', new Response(JSON.stringify({ version: VERSION, date: Date.now(), errors })));
  return errors;
}
async function missingFiles() {
  const cache = await caches.open(VERSION);
  const out = [];
  for (const u of REQUIRED) if (!(await cache.match(u))) out.push(u);
  return out;
}

self.addEventListener('install', (e) => {
  e.waitUntil(populate(false).then((errors) => { if (errors.length) throw new Error(errors.join(' ; ')); }));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    // ditgnou.github.io héberge plusieurs applis qui partagent la même mémoire :
    // on n'efface que les anciennes versions de Lutrin, jamais les copies des autres applis.
    for (const k of await caches.keys()) if (/^lutrin-v\d+$/.test(k) && k !== VERSION) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => {
  if (e.data === 'skipWaiting') { self.skipWaiting(); return; }
  const port = e.ports && e.ports[0];
  if (!port) return;
  // L'app demande l'état de la copie hors ligne, ou sa réparation
  if (e.data === 'check') e.waitUntil(missingFiles().then((missing) => port.postMessage({ version: VERSION, missing })));
  if (e.data === 'repair') e.waitUntil(populate(true).then(async (errors) => port.postMessage({ version: VERSION, errors, missing: await missingFiles() })));
});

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
  if (req.headers.get('X-Lutrin-Verif')) return;   // test d'accès à Internet : toujours le réseau
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      // Tout fichier de Lutrin chargé depuis Internet est (re)mis dans la copie hors ligne
      if (res.ok && !res.redirected) cache.put(req, res.clone());   // la copie hors ligne se recomplète d'elle-même
      return res;
    } catch (err) {
      if (req.mode === 'navigate') return (await cache.match('index.html')) || Response.error();
      throw err;
    }
  })());
});
