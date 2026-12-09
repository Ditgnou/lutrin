// Lit l'état réel de la page Lutrin dans Chrome (outils de développement), pour les tests automatiques.
const http = require('http');
const WebSocket = require('ws');
const get = (url) => new Promise((res, rej) => http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => res(d)); }).on('error', rej));
const EXPR = `JSON.stringify({
  mode: ['standalone', 'fullscreen', 'minimal-ui', 'browser'].find((m) => matchMedia('(display-mode: ' + m + ')').matches),
  reader: !document.getElementById('reader').hidden,
  titre: document.getElementById('docTitle').textContent,
  page: document.getElementById('pageInfo').textContent,
  canvas: document.querySelectorAll('.slot canvas').length,
  version: (document.getElementById('version') || {}).textContent,
  dialogue: document.getElementById('dialog').hidden ? '' : document.getElementById('dialogTitle').textContent,
  url: location.href })`;
(async () => {
  let list;
  try { list = JSON.parse(await get('http://127.0.0.1:9222/json')); } catch (e) { console.log(JSON.stringify({ erreur: 'devtools injoignable' })); return; }
  const pg = list.find((x) => x.type === 'page' && x.url.includes('ditgnou.github.io/lutrin'));
  if (!pg) { console.log(JSON.stringify({ page: false, onglets: list.filter((x) => x.type === 'page').map((x) => x.url) })); return; }
  const ws = new WebSocket(pg.webSocketDebuggerUrl);
  const timer = setTimeout(() => { console.log(JSON.stringify({ erreur: 'délai' })); process.exit(0); }, 15000);
  ws.on('open', () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: EXPR, returnByValue: true } })));
  ws.on('message', (m) => {
    const r = JSON.parse(m);
    if (r.id === 1) { console.log(r.result && r.result.result ? r.result.result.value : JSON.stringify(r)); clearTimeout(timer); ws.close(); process.exit(0); }
  });
  ws.on('error', (e) => { console.log(JSON.stringify({ erreur: String(e.message) })); process.exit(0); });
})();
