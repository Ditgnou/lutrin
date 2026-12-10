// Lit l'état réel de la page Lutrin dans Chrome (outils de développement), pour les tests automatiques.
const http = require('http');
const WebSocket = require('ws');
const get = (url) => new Promise((res, rej) => http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => res(d)); }).on('error', rej));
const EXPR = `JSON.stringify({
  mode: ['standalone', 'fullscreen', 'minimal-ui', 'browser'].find((m) => matchMedia('(display-mode: ' + m + ')').matches),
  reader: !document.getElementById('reader').hidden,
  titre: document.getElementById('docTitle').textContent,
  biblio: document.querySelectorAll('#recentList li').length,
  page: document.getElementById('pageInfo').textContent,
  canvas: document.querySelectorAll('.slot canvas').length,
  version: (document.getElementById('version') || {}).textContent,
  source: window.__lutrinSource || '',
  dialogue: document.getElementById('dialog').hidden ? '' : document.getElementById('dialogTitle').textContent,
  url: location.href })`;

// Mode sonde : « node cdp.js sonde <url> » refait la requête depuis la page et rapporte les erreurs de Chrome
const SONDE = (url) => `(async () => {
  const out = {};
  const essais = [['cors', {}], ['no-cors', { mode: 'no-cors' }]];
  for (const [k, opts] of essais) {
    try { const c = new AbortController(); setTimeout(() => c.abort(), 8000); const r = await fetch(${JSON.stringify(url)}, Object.assign({ cache: 'no-store', signal: c.signal }, opts)); out[k] = 'HTTP ' + r.status + ' type=' + r.type; }
    catch (e) { out[k] = String(e); }
  }
  out.ua = navigator.userAgent; out.contexteSecurise = isSecureContext;
  return JSON.stringify(out);
})()`;

(async () => {
  const sonde = process.argv[2] === 'sonde' ? process.argv[3] : null;
  const evalExpr = process.argv[2] === 'eval' ? process.argv[3] : null;
  let list;
  try { list = JSON.parse(await get('http://127.0.0.1:9222/json')); } catch (e) { console.log(JSON.stringify({ erreur: 'devtools injoignable' })); return; }
  const pg = list.find((x) => x.type === 'page' && (x.url.includes('ditgnou.github.io/lutrin') || x.url.includes('appassets.androidplatform.net')));
  if (!pg) { console.log(JSON.stringify({ page: false, onglets: list.filter((x) => x.type === 'page').map((x) => x.url) })); return; }
  const ws = new WebSocket(pg.webSocketDebuggerUrl);
  const msgs = [];
  const timer = setTimeout(() => { console.log(JSON.stringify({ erreur: 'délai', messages: msgs })); process.exit(0); }, sonde || evalExpr ? 60000 : 12000);
  const send = (id, method, params = {}) => ws.send(JSON.stringify({ id, method, params }));
  ws.on('open', () => { send(10, 'Log.enable'); send(11, 'Runtime.enable'); setTimeout(() => send(1, 'Runtime.evaluate', { expression: sonde ? SONDE(sonde) : evalExpr ? evalExpr : EXPR, returnByValue: true, awaitPromise: true }), 1200); });
  ws.on('message', (m) => {
    const r = JSON.parse(m);
    if (r.method === 'Log.entryAdded' && r.params.entry.level !== 'verbose') msgs.push('[' + r.params.entry.source + '/' + r.params.entry.level + '] ' + String(r.params.entry.text).slice(0, 300));
    if (r.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(r.params.type)) msgs.push('[console/' + r.params.type + '] ' + r.params.args.map((a) => a.value || a.description || '').join(' ').slice(0, 300));
    if (r.id === 1) {
      const v = r.result && r.result.result ? r.result.result.value : JSON.stringify(r);
      if (sonde) { console.log('SONDE ' + v); msgs.forEach((x) => console.log('  CONSOLE ' + x)); } else console.log(v);
      clearTimeout(timer); ws.close(); process.exit(0);
    }
  });
  ws.on('error', (e) => { console.log(JSON.stringify({ erreur: String(e.message) })); process.exit(0); });
})();
