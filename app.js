// Lutrin — lecteur de partitions PDF
// Lecture page par page, plein écran, zoom, curseur, 2 pages, annotations au stylet.

import * as pdfjsLib from './lib/pdf.min.mjs';
import { getStroke } from './lib/perfect-freehand.mjs';

const APP_VERSION = '55';

// Dans l'application Android native, l'objet « LutrinNative » est fourni par l'application
// (voir android-native/) ; dans Chrome il n'existe pas et tout fonctionne comme avant.
const NATIVE = typeof window.LutrinNative !== 'undefined';
// Dossiers, fichiers et partage de l'application native (reproduit les fonctions de Chrome)
const nativeFs = NATIVE ? await import('./native.js') : null;

pdfjsLib.GlobalWorkerOptions.workerSrc = './lib/pdf.worker.min.mjs';

const $ = (id) => document.getElementById(id);
const els = {
  library: $('library'), reader: $('reader'),
  tabs: $('tabs'), btnOpenBig: $('btnOpenBig'), btnBack: $('btnBack'), btnFull: $('btnFull'),
  fileInput: $('fileInput'), recentTitle: $('recentTitle'), recentList: $('recentList'),
  docTitle: $('docTitle'), pageInfo: $('pageInfo'),
  viewer: $('viewer'), strip: $('strip'), toast: $('toast'),
  btnSlider: $('btnSlider'), navbar: $('navbar'), pageSlider: $('pageSlider'),
  navNum: $('navNum'), navTotal: $('navTotal'), slidePreview: $('slidePreview'), pvPaper: $('pvPaper'), pvNum: $('pvNum'), btnExitFull: $('btnExitFull'),
  btnSpread: $('btnSpread'), spreadMenu: $('spreadMenu'),
  btnUndo: $('btnUndo'), btnRedo: $('btnRedo'), btnUndoFloat: $('btnUndoFloat'), btnPen: $('btnPen'), penDot: $('penDot'),
  annotPanel: $('annotPanel'), annotColors: $('annotColors'), annotWidth: $('annotWidth'), annotWidthLabel: $('annotWidthLabel'),
  annotOpacity: $('annotOpacity'), opacityRow: $('opacityRow'), annotPreview: $('annotPreview'),
  annotFh: $('annotFh'), fhRow: $('fhRow'), annotTemp: $('annotTemp'),
  btnSaveFile: $('btnSaveFile'), libExport: $('libExport'), libImport: $('libImport'), libExportStatus: $('libExportStatus'),
  selBar: $('selBar'), selCount: $('selCount'), selDelete: $('selDelete'), selClose: $('selClose'),
  btnExport: $('btnExport'), exportDialog: $('exportDialog'), exportTitle: $('exportTitle'), exportName: $('exportName'),
  exportStatus: $('exportStatus'), exportDir: $('exportDir'), exportChangeDir: $('exportChangeDir'),
  exportSave: $('exportSave'), exportShare: $('exportShare'), exportCancel: $('exportCancel'),
  expSaved: $('expSaved'), expTemp: $('expTemp'), expSavedRow: $('expSavedRow'), expTempRow: $('expTempRow'),
  btnPages: $('btnPages'), pagesView: $('pagesView'), pagesGrid: $('pagesGrid'), pagesCount: $('pagesCount'),
  pagesAll: $('pagesAll'), pagesExtract: $('pagesExtract'), pagesClose: $('pagesClose'),
  pagesAdd: $('pagesAdd'), pagesAddInput: $('pagesAddInput'), pagesChanges: $('pagesChanges'),
  pagesApply: $('pagesApply'), pagesDiscard: $('pagesDiscard'), pagesRestore: $('pagesRestore'),
  dialog: $('dialog'), dialogTitle: $('dialogTitle'), dialogText: $('dialogText'), dialogButtons: $('dialogButtons'),
  updateBanner: $('updateBanner'), version: $('version'), btnAllowLocal: $('btnAllowLocal'), offlineState: $('offlineState'),
};
els.version.textContent = 'version ' + APP_VERSION;

// État hors ligne, affiché sous le numéro de version (aide au dépannage)
// Pose une question au service worker (copie hors ligne) et attend sa réponse
function askSW(sw, msg, ms = 4000) {
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    const t = setTimeout(() => resolve(null), ms);
    ch.port1.onmessage = (e) => { clearTimeout(t); resolve(e.data); };
    sw.postMessage(msg, [ch.port2]);
  });
}
let repairTried = false;
async function showOfflineStatus() {
  let text;
  if (NATIVE) {                                   // application native : rien à télécharger, toujours prête
    let space = '';
    try { const est = await navigator.storage.estimate(); space = ` · données : ${Math.round(est.usage / 1e6)} Mo`; } catch (_) {}
    let perfText = '';
    try { perfText = localStorage.getItem('lutrin.perf') || ''; } catch (_) {}
    els.offlineState.textContent = `Application native ${window.LutrinNative.version()} · fonctionne sans Internet ✓${space}` + (perfText ? '\n' + perfText : '');
    return;
  }
  try {
    const brands = navigator.userAgentData && navigator.userAgentData.brands
      ? navigator.userAgentData.brands.filter((b) => !/not|chromium/i.test(b.brand)).map((b) => `${b.brand} ${b.version}`).join(', ')
      : '';
    const browser = brands || (navigator.userAgent.match(/(SamsungBrowser|EdgA|OPR|Firefox|Chrome)\/[\d]+/) || ['navigateur inconnu'])[0];
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
    let state2 = reg && reg.active ? await askSW(reg.active, 'check') : null;
    // Des fichiers manquent et Internet est là : réparation automatique
    if (state2 && state2.missing.length && navigator.onLine && !repairTried) {
      repairTried = true;
      els.offlineState.textContent = `Hors ligne : réparation en cours (${state2.missing.length} fichiers manquants)…`;
      state2 = (await askSW(reg.active, 'repair', 120000)) || state2;
    }
    const ready = !!(state2 && !state2.missing.length);
    const persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false;
    let space = '';
    if (navigator.storage && navigator.storage.estimate) {
      const est = await navigator.storage.estimate();
      space = ` · données : ${Math.round(est.usage / 1e6)} Mo`;
    }
    text = (ready ? 'Hors ligne : prêt ✓' : 'Hors ligne : pas prêt ✗') + ' · ' + browser + (persisted ? ' · stockage protégé' : '') + space;
    if (!ready) {          // détail pour le dépannage
      const sw = !reg ? 'aucun service worker' : reg.active ? 'actif' + (navigator.serviceWorker.controller ? '' : ' (ne contrôle pas la page)')
        : reg.waiting ? 'en attente' : reg.installing ? 'installation en cours…' : 'inactif';
      text += ` · SW : ${sw} · caches : ${(await caches.keys()).join(', ') || 'aucun'}`;
      if (state2 && state2.missing.length) text += ` · ${state2.missing.length} fichiers manquants (${state2.missing.slice(0, 3).join(', ')}${state2.missing.length > 3 ? '…' : ''})`;
      if (state2 && state2.errors && state2.errors.length) text += ' · échecs : ' + state2.errors.slice(0, 3).join(' ; ');
      if (!navigator.onLine) text += ' · (réparation possible une fois connecté)';
      const w = reg && (reg.installing || reg.waiting);
      if (w && !w._suivi) { w._suivi = true; w.addEventListener('statechange', () => setTimeout(showOfflineStatus, 500)); }
    }
  } catch (e) { text = 'Hors ligne : état inconnu'; }
  let perfText = '';
  try { perfText = localStorage.getItem('lutrin.perf') || ''; } catch (_) {}
  const trace = traceText();
  els.offlineState.textContent = text + (perfText ? '\n' + perfText : '') + (trace ? '\n' + trace : '');
}
setTimeout(showOfflineStatus, 1500);
if (!NATIVE && 'serviceWorker' in navigator) navigator.serviceWorker.ready.then(() => setTimeout(showOfflineStatus, 3000));

/* =====================================================================
   Stockage local (IndexedDB) : les PDF ouverts sont gardés dans l'app
   pour pouvoir les rouvrir hors ligne, et la dernière page lue.
   ===================================================================== */
const db = {
  _p: null,
  open() {
    if (!this._p) this._p = new Promise((resolve, reject) => {
      const req = indexedDB.open('lutrin', 3);
      req.onupgradeneeded = (e) => {
        const d = req.result;
        if (e.oldVersion < 1) {
          d.createObjectStore('files');                 // id -> Blob du PDF
          d.createObjectStore('meta', { keyPath: 'id' }); // id -> infos
        }
        if (e.oldVersion < 2) d.createObjectStore('annots');  // id -> annotations
        if (e.oldVersion < 3) d.createObjectStore('kv');      // réglages (dossier d'enregistrement…)
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this._p;
  },
  async tx(store, mode, fn) {
    const d = await this.open();
    return new Promise((resolve, reject) => {
      const t = d.transaction(store, mode);
      const r = fn(t.objectStore(store));
      t.oncomplete = () => resolve(r && r.result);
      t.onerror = () => reject(t.error);
    });
  },
  get: async (s, k) => {
    const v = await db.tx(s, 'readonly', (st) => st.get(k));
    return nativeFs ? nativeFs.rehydrate(v) : v;        // poignées de dossiers / fichiers de l'application native
  },
  put: (s, v, k) => db.tx(s, 'readwrite', (st) => st.put(v, k)),
  del: (s, k) => db.tx(s, 'readwrite', (st) => st.delete(k)),
  all: (s) => db.tx(s, 'readonly', (st) => st.getAll()),
};

// Demande au navigateur de ne pas effacer nos données en cas de manque de place
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

// Identifiant unique d'un PDF = empreinte de son contenu.
// Ainsi, rouvrir le même fichier (même depuis Drive) retrouve ses infos.
async function fingerprint(buf) {
  const h = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(h)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* =====================================================================
   Bibliothèque
   ===================================================================== */
async function refreshLibrary() {
  let list = [];
  try { list = await db.all('meta'); } catch (e) { console.warn(e); }
  list.sort((a, b) => b.lastOpened - a.lastOpened);
  els.recentTitle.hidden = list.length === 0;
  els.recentList.replaceChildren(...list.map((m) => {
    const li = document.createElement('li');
    const open = document.createElement('button');
    open.className = 'open';
    open.innerHTML = `<span class="name"></span><span class="meta"></span>`;
    open.querySelector('.name').textContent = m.name.replace(/\.pdf$/i, '');
    open.querySelector('.meta').textContent =
      `${m.numPages || '?'} pages · lu le ${new Date(m.lastOpened).toLocaleDateString('fr-FR')}`;
    open.onclick = () => openFromLibrary(m.id);
    const del = document.createElement('button');
    del.className = 'del'; del.textContent = '×'; del.setAttribute('aria-label', 'Retirer de la liste');
    del.onclick = async () => {
      if (!confirm(`Retirer « ${m.name} » de la liste ?\nSes annotations enregistrées dans l'app seront aussi supprimées.\n(Le fichier PDF original n'est pas supprimé.)`)) return;
      await db.del('meta', m.id); await db.del('files', m.id); await db.del('annots', m.id);
      { const i = tabs.findIndex((t) => t.id === m.id); if (i >= 0) tabs.splice(i, 1); }
      refreshLibrary();
    };
    li.append(open, del);
    return li;
  }));
}

// Ouvre le sélecteur d'Android. Avec showOpenFilePicker, Lutrin garde un accès au fichier
// d'origine, pour pouvoir y sauvegarder les annotations ensuite.
async function pickFile() {
  if ('showOpenFilePicker' in window) {
    try {
      const [h] = await window.showOpenFilePicker({ id: 'lutrin-open', types: [{ description: 'Partition PDF', accept: { 'application/pdf': ['.pdf'] } }] });
      openFile(await h.getFile(), undefined, h);
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return;     // choix annulé
      console.warn('sélecteur', e);                  // sinon : sélecteur classique
    }
  }
  els.fileInput.value = ''; els.fileInput.click();
}
els.btnOpenBig.onclick = pickFile;

els.fileInput.onchange = () => {
  const file = els.fileInput.files[0];
  if (file) openFile(file);
};

// Ouvre un fichier PDF (choisi, partagé ou ouvert avec Lutrin) et le garde dans la bibliothèque
async function openFile(file, name = file.name, handle = null) {
  try {
    let buf = await file.arrayBuffer();
    const fp = await fingerprint(buf);
    let meta = await db.get('meta', fp);
    if (!meta) {
      // Fichier déjà sauvegardé par Lutrin (annotations écrites dedans) : on rouvre sa partition
      meta = (await db.all('meta')).find((m) => m.savedHash === fp) || null;
      if (meta) buf = await (await db.get('files', meta.id)).arrayBuffer();
    } else if (!(await db.get('files', fp))) await db.put('files', file, fp);
    if (!meta) {
      // Nouveau fichier : s'il contient des annotations Lutrin, elles redeviennent modifiables
      const imported = await importLutrinAnnots(buf).catch((e) => { console.warn('import', e); return null; });
      meta = { id: fp, name, lastPage: 1 };
      if (imported) {
        meta.savedHash = fp;
        buf = imported.clean.buffer.slice(imported.clean.byteOffset, imported.clean.byteOffset + imported.clean.byteLength);
        await db.put('annots', { pages: imported.pages }, fp);
        await db.put('files', new Blob([buf], { type: 'application/pdf' }), fp);
      } else await db.put('files', file, fp);
    }
    meta.name = name || meta.name || 'partition.pdf';
    meta.lastOpened = Date.now();
    await db.put('meta', meta);
    if (handle) await db.put('kv', handle, 'handle:' + meta.id).catch(() => {});
    await openDocument(meta, buf);
  } catch (e) {
    console.error(e);
    alert("Impossible d'ouvrir ce fichier.\n" + (e.message || e));
  }
}

async function openFromLibrary(id) {
  try {
    const meta = await db.get('meta', id);
    const blob = await db.get('files', id);
    if (!meta || !blob) throw new Error('Fichier introuvable dans la bibliothèque.');
    meta.lastOpened = Date.now();
    db.put('meta', meta);
    await openDocument(meta, await blob.arrayBuffer());
  } catch (e) {
    console.error(e);
    alert("Impossible d'ouvrir ce fichier.\n" + (e.message || e));
  }
}

/* =====================================================================
   Lecteur
   ===================================================================== */
const GAP = 32;   // espace entre deux pages pendant le glissement (px)

const state = {
  pdf: null, meta: null, page: 1, numPages: 0,
  units: [],            // vues successives : [[1],[2],…] ou [[1,2],[3,4],…] ou [[1],[2,3],…]
  u: 0,                 // vue affichée (state.page = première page de cette vue)
  docToken: 0,          // change à chaque ouverture, pour ignorer les rendus périmés
  cache: new Map(),     // "page@LxH" -> Promise<canvas>
  slots: [],            // 3 emplacements : précédente, courante, suivante
  viewW: 0, viewH: 0,
};

// Crée les 3 emplacements de page dans la "bande" qui glisse
for (let i = -1; i <= 1; i++) {
  const s = document.createElement('div');
  s.className = 'slot';
  s.style.left = `calc(${i * 100}% + ${i * GAP}px)`;
  els.strip.append(s);
  state.slots.push(s);
}
state.slots.forEach((sl, i) => { sl.dataset.pos = ['prev', 'cur', 'next'][i]; });
els.strip.classList.add('idle');

/* ---------- Onglets : partitions ouvertes en parallèle (perdus à la fermeture de l'application) ---------- */
const tabs = [];                                         // { id, name }
async function renderTabs() {
  const alive = [];
  for (const t of tabs) if (await db.get('meta', t.id).catch(() => null)) alive.push(t);
  tabs.splice(0, tabs.length, ...alive);
  els.tabs.hidden = tabs.length < 2;
  els.tabs.replaceChildren(...tabs.map((t) => {
    const on = state.meta && state.meta.id === t.id;
    const d = document.createElement('div'); d.className = 'tab' + (on ? ' on' : '');
    const b = document.createElement('button'); b.className = 'tname'; b.textContent = t.name.replace(/\.pdf$/i, '');
    b.onclick = () => switchTab(t.id);
    const x = document.createElement('button'); x.className = 'tclose'; x.textContent = '×'; x.setAttribute('aria-label', 'Fermer cet onglet');
    x.onclick = (e) => { e.stopPropagation(); closeTab(t.id); };
    d.append(b, x);
    if (on) setTimeout(() => d.scrollIntoView({ block: 'nearest', inline: 'nearest' }), 0);
    return d;
  }));
}
// Réordonner les onglets : appui long sur un onglet, puis glisser vers sa nouvelle place
{
  let drag = null, justDragged = false;
  const tabEls = () => [...els.tabs.querySelectorAll('.tab')];
  els.tabs.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.tab');
    if (!el || e.target.closest('.tclose') || e.button > 0) return;
    drag = { el, id: tabs[tabEls().indexOf(el)] && tabs[tabEls().indexOf(el)].id, x0: e.clientX, on: false, pid: e.pointerId };
    drag.timer = setTimeout(() => {
      if (!drag) return;
      drag.on = true; el.classList.add('lift');
      try { el.setPointerCapture(drag.pid); } catch (_) {}
      if (navigator.vibrate) try { navigator.vibrate(15); } catch (_) {}
    }, 350);
  });
  els.tabs.addEventListener('pointermove', (e) => {
    if (!drag) return;
    if (!drag.on) { if (Math.abs(e.clientX - drag.x0) > 10) { clearTimeout(drag.timer); drag = null; } return; }
    drag.el.style.transform = `translateX(${e.clientX - drag.x0}px)`;
  });
  const end = (e) => {
    if (!drag) return;
    clearTimeout(drag.timer);
    const d = drag; drag = null;
    if (!d.on) return;
    justDragged = true; setTimeout(() => { justDragged = false; }, 400);
    const r = d.el.getBoundingClientRect(), mid = r.left + r.width / 2;
    const others = tabEls().filter((t) => t !== d.el);
    const from = tabEls().indexOf(d.el);
    const to = others.filter((t) => { const q = t.getBoundingClientRect(); return q.left + q.width / 2 < mid; }).length;
    if (e.type !== 'pointercancel' && to !== from) { const [t] = tabs.splice(from, 1); tabs.splice(to, 0, t); }
    renderTabs();
  };
  els.tabs.addEventListener('pointerup', end);
  els.tabs.addEventListener('pointercancel', end);
  els.tabs.addEventListener('touchmove', (e) => { if (drag && drag.on) e.preventDefault(); }, { passive: false });
  els.tabs.addEventListener('click', (e) => { if (justDragged) { e.stopPropagation(); e.preventDefault(); } }, true);
  els.tabs.addEventListener('contextmenu', (e) => e.preventDefault());
}

async function switchTab(id) {
  if (state.meta && state.meta.id === id) return;
  annotFlush();
  await openFromLibrary(id);
}
async function closeTab(id) {
  const i = tabs.findIndex((t) => t.id === id);
  if (i < 0) return;
  const wasActive = state.meta && state.meta.id === id;
  if (wasActive && hasTemp()) { const r = await resolveTemp(true); if (r === 'cancel') return; }
  tabs.splice(i, 1);
  if (!wasActive) { renderTabs(); return; }
  annotFlush();
  if (tabs.length) await openFromLibrary(tabs[Math.min(i, tabs.length - 1)].id);
  else { renderTabs(); navBack(); }
}

async function openDocument(meta, buf) {
  if (state.pdf && hasTemp()) await resolveTemp(false);   // autre partition ouverte pendant le mode temporaire
  const token = ++state.docToken;
  if (state.pdf) { state.pdf.destroy(); state.pdf = null; }
  state.cache.clear();
  state.slots.forEach((s) => s.replaceChildren());
  clearHires();
  view.z = 1; view.pending = null;

  showReader(true);
  els.docTitle.textContent = meta.name.replace(/\.pdf$/i, '');
  document.title = 'Lutrin – ' + els.docTitle.textContent;
  els.pageInfo.textContent = '';
  els.viewer.classList.add('loading');

  let pdf;
  try {
    pdf = await pdfjsLib.getDocument({
      data: new Uint8Array(buf),
      standardFontDataUrl: './lib/standard_fonts/',
    }).promise;
  } catch (e) {
    els.viewer.classList.remove('loading');
    if (token === state.docToken) navBack();   // retour à la bibliothèque
    if (e && e.name === 'PasswordException') throw new Error('Ce PDF est protégé par un mot de passe.');
    throw e;
  }
  if (token !== state.docToken) { pdf.destroy(); return; }

  state.pdf = pdf;
  state.meta = meta;
  { const t = tabs.find((x) => x.id === meta.id); if (t) t.name = meta.name; else tabs.push({ id: meta.id, name: meta.name }); }
  renderTabs();
  state.numPages = pdf.numPages;
  if (meta.numPages !== pdf.numPages) { meta.numPages = pdf.numPages; db.put('meta', meta); }
  perfReset();
  await annotLoad(meta.id);
  if (token !== state.docToken) return;
  els.viewer.classList.remove('loading');
  measure();
  buildUnits();
  setUnit(unitOf(Math.min(Math.max(1, meta.lastPage || 1), state.numPages)));
  updateSpreadMenu();
  updateSaveButton();
  showPage();
}

function showReader(on) {
  if (on && els.reader.hidden) {
    els.library.hidden = true;
    els.reader.hidden = false;
    // Le bouton « retour » d'Android ramènera à la bibliothèque
    navPush({ reader: true });
    keepScreenOn(true);
  } else if (!on && !els.reader.hidden) {
    setImmersive(false);
    closePanels();
    annotFlush();
    perfSave();
    els.reader.hidden = true;
    els.library.hidden = false;
    keepScreenOn(false);
    if (state.pdf) { state.pdf.destroy(); state.pdf = null; }
    state.docToken++;
    state.cache.clear();
    state.slots.forEach((s) => s.replaceChildren());
    refreshLibrary();
    showOfflineStatus();
    document.title = 'Lutrin';
  }
}

// « Retour » : Chrome passe par l'historique du navigateur ; l'application native appelle directement
// onBack() (l'historique du navigateur ignore les étapes créées sans toucher de l'utilisateur).
function navPush(state) { if (!NATIVE) history.pushState(state, ''); }
function navBack() { if (NATIVE) onBack(); else history.back(); }
els.btnBack.onclick = () => navBack();
window.addEventListener('popstate', () => onBack());
// Appelé par l'application Android quand on touche « retour » : renvoie true si Lutrin l'a traité
window.lutrinBack = () => {
  if (!els.dialog.hidden) return true;                 // boîte de dialogue ouverte : on répond d'abord
  if (!els.exportDialog.hidden) { els.exportCancel.click(); return true; }
  if (!els.annotPanel.hidden || !els.spreadMenu.hidden) { closePanels(); return true; }
  if (document.body.classList.contains('immersive')) { setImmersive(false); return true; }
  if (!els.pagesView.hidden || !els.reader.hidden) { onBack(); return true; }
  return false;
};
async function onBack() {
  if (!els.pagesView.hidden) {                         // « retour » depuis les miniatures
    if (pv.modified) {
      navPush({ pages: true }, '');
      const r = await ask('Pages modifiées', 'Enregistrer les changements dans la partition ?',
        [{ label: 'Annuler', value: 'cancel', subtle: true }, { label: 'Abandonner', value: 'drop' }, { label: 'Enregistrer', value: 'save', primary: true }]);
      if (r === 'cancel') return;
      if (r === 'save') await applyArrangement(); else setModified(false);
      navBack();
      return;
    }
    closePagesView();
    return;
  }
  if (els.reader.hidden) return;
  if (hasTemp()) {
    navPush({ reader: true }, '');     // on reste sur la partition le temps de répondre
    const r = await resolveTemp(true);
    if (r !== 'cancel') navBack();
    return;
  }
  showReader(false);
}

/* ---------- Rendu des pages ---------- */
function measure() {
  const r = els.viewer.getBoundingClientRect();
  const w = Math.round(r.width), h = Math.round(r.height);
  document.body.classList.toggle('landscape', w > h);
  const changed = w !== state.viewW || h !== state.viewH;
  state.viewW = w; state.viewH = h;
  return changed;
}

/* ---------- Relevé des ralentissements (aide au dépannage) ----------
   Chaque blocage de plus de 50 ms est attribué à ce que Lutrin faisait à ce moment-là. */
const perf = { acts: [], counts: {}, n: 0, max: 0, turns: 0, jank: 0, worst: 0, swipes: 0, missed: 0, waits: 0, lost: 0 };
function track(label, fn) {             // mesure une activité (synchrone ou non)
  const a = { label, t0: performance.now(), t1: Infinity };
  perf.acts.push(a); if (perf.acts.length > 60) perf.acts.shift();
  const end = () => { a.t1 = performance.now(); };
  try {
    const r = fn();
    if (r && typeof r.then === 'function') return r.finally(end);
    end(); return r;
  } catch (e) { end(); throw e; }
}
try {
  new PerformanceObserver((list) => {
    if (els.reader.hidden) return;
    for (const e of list.getEntries()) {
      const s0 = e.startTime, s1 = e.startTime + e.duration;
      // activité qui occupe la plus grande part du blocage (sinon : travail du navigateur)
      let best = null, bestOv = 0;
      for (const x of perf.acts) {
        const ov = Math.min(x.t1 === Infinity ? s1 : x.t1, s1) - Math.max(x.t0, s0);
        if (ov > bestOv) { bestOv = ov; best = x; }
      }
      const label = best && bestOv > e.duration * 0.3 ? best.label : 'affichage / mémoire du navigateur';
      perf.counts[label] = (perf.counts[label] || 0) + 1;
      perf.n++; perf.max = Math.max(perf.max, Math.round(e.duration));
    }
  }).observe({ type: 'longtask' });
} catch (_) { /* non disponible */ }
function perfReset() { perf.counts = {}; perf.n = 0; perf.max = 0; perf.turns = 0; perf.jank = 0; perf.worst = 0; perf.swipes = 0; perf.missed = 0; perf.waits = 0; perf.lost = 0; }
// Saccades : mesure l'intervalle entre deux images pendant qu'une page tourne
function watchTurn() {
  const t0 = performance.now();
  let last = t0, worst = 0;
  const f = (t) => {
    worst = Math.max(worst, t - last); last = t;
    if (t - t0 < 500) { requestAnimationFrame(f); return; }
    perf.turns++;
    if (worst > 50) { perf.jank++; perf.worst = Math.max(perf.worst, Math.round(worst)); }
    perfSaveSoon();
  };
  requestAnimationFrame(f);
}
let perfTimer = 0;
function perfSaveSoon() { clearTimeout(perfTimer); perfTimer = setTimeout(perfSave, 2000); }
function perfSave() {
  if (!perf.n && !perf.turns) return;
  const detail = Object.entries(perf.counts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} : ${v}`).join(', ');
  const t = `Dernière lecture : ${perf.turns} pages tournées, ${perf.jank} saccadées` + (perf.jank ? ` (pire image ${perf.worst} ms)` : '') +
    ` · ${perf.swipes} glissement${perf.swipes > 1 ? 's' : ''}, ${perf.missed} sans effet` +
    ` · ${perf.waits} page${perf.waits > 1 ? 's' : ''} pas encore prête${perf.waits > 1 ? 's' : ''}` + (perf.lost ? ` · ${perf.lost} effacée${perf.lost > 1 ? 's' : ''} par Android` : '') +
    ` · ${perf.n} blocage${perf.n > 1 ? 's' : ''}` + (perf.n ? ` (max ${perf.max} ms) — ${detail}` : '');
  try { localStorage.setItem('lutrin.perf', t); } catch (_) {}
}

/* ---------- Vues : 1 page, ou 2 pages côte à côte en paysage ---------- */
function spreadMode() { return (state.meta && state.meta.spread) || 'single'; }
function isLandscape() { return state.viewW > state.viewH; }

function buildUnits() {
  const N = state.numPages;
  const mode = isLandscape() ? spreadMode() : 'single';
  const units = [];
  let i = 1;
  if (mode === 'cover') { units.push([1]); i = 2; }        // 1 seule, puis 2-3, 4-5…
  if (mode === 'single') for (; i <= N; i++) units.push([i]);
  else for (; i <= N; i += 2) units.push(i + 1 <= N ? [i, i + 1] : [i]);
  state.units = units;
  state.layoutLandscape = isLandscape();
}
function unitOf(n) { return Math.max(0, state.units.findIndex((un) => un.includes(n))); }
function unitLabel(u) { return state.units[u].join('-'); }
function setUnit(u) { state.u = u; state.page = state.units[u][0]; }

// Recalcule les vues (changement de mode ou d'orientation) en restant sur la même page
function rebuildLayout() {
  if (!state.pdf) return;
  const page = state.page;
  buildUnits();
  setUnit(unitOf(page));
  if (finishAnim) finishAnim();
  setStrip(0, false);
  // Image provisoire immédiate, faite avec les pages déjà dessinées
  const temp = quickUnit(state.units[state.u]);
  state.cache.clear();
  clearHires();
  view.z = 1; view.pending = null;
  state.slots.forEach((sl) => { sl.replaceChildren(); delete sl.dataset.unit; });
  if (temp) { setSlotCanvas(state.slots[1], temp); state.slots[1].dataset.unit = temp.dataset.unit; }
  showPage();
}

// Assemble une vue à partir des pages déjà affichées (découpe ou juxtaposition),
// sans attendre le rendu du PDF. Renvoie null s'il manque une page.
function quickUnit(pages) {
  const src = new Map();
  for (const slot of state.slots) {
    const c = slot.firstChild;
    if (!c || !c._parts) continue;
    const cssW = parseFloat(c.style.width), cssH = parseFloat(c.style.height), bk = c.width / cssW;
    c._parts.forEach((pt, i) => {
      const next = c._parts[i + 1];
      const w = (next ? next.x : cssW) - pt.x;
      src.set(pt.n, { c, sx: pt.x * bk, sw: w * bk, sh: c.height, ratio: w / cssH, s: pt.s / cssH });
    });
  }
  if (!pages.every((n) => src.has(n))) return null;
  const parts = pages.map((n) => src.get(n));
  const sumRatio = parts.reduce((a, q) => a + q.ratio, 0);
  const h = Math.min(state.viewH, state.viewW / sumRatio);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const c = document.createElement('canvas');
  c.width = Math.floor(sumRatio * h * dpr); c.height = Math.floor(h * dpr);
  c.style.width = Math.floor(sumRatio * h) + 'px'; c.style.height = Math.floor(h) + 'px';
  const ctx = c.getContext('2d', { alpha: false });
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  let x = 0;
  c._parts = parts.map((q, i) => {
    const w = q.ratio * h;
    ctx.drawImage(q.c, q.sx, 0, q.sw, q.sh, x * dpr, 0, w * dpr, h * dpr);
    const part = { n: pages[i], x, s: q.s * h };
    x += w;
    return part;
  });
  c.dataset.unit = pages.join('-');
  c.dataset.temp = '1';      // provisoire : sera remplacée par le vrai rendu
  return c;
}

/* Les vues sont dessinées une à une, dans l'ordre de priorité :
   courante, suivante, précédente, suivante+1… Une vue qu'on a déjà
   dépassée n'est plus dessinée inutilement. */
const renderQueue = [];
let rendering = false;
let lastTouch = 0;
const isCalm = () => pointers.size === 0 && !finishAnim && !drawing && performance.now() - lastTouch > 400;
const waitCalm = () => new Promise((res) => { const check = () => (isCalm() ? res() : setTimeout(check, 250)); check(); });

// Ordre de préparation : page actuelle, suivante, celle d'après, précédente, puis le reste.
// Les 4 premières sont dessinées tout de suite ; les autres quand on ne touche plus l'écran.
function priority(u) {
  const d = u - state.u;
  if (d >= 0) return d <= 2 ? d : 2 * d;
  return 2 - d;                            // précédente : 3, avant-précédente : 4…
}

function cacheKey(u) { return `${unitLabel(u)}@${state.viewW}x${state.viewH}`; }

function renderUnit(u) {
  const key = cacheKey(u);
  if (state.cache.has(key)) return state.cache.get(key);
  let job;
  const p = new Promise((resolve, reject) => {
    job = { u, pages: state.units[u], key, resolve, reject, token: state.docToken, pdf: state.pdf, W: state.viewW, H: state.viewH };
  });
  p.catch(() => { if (state.cache.get(key) === p) state.cache.delete(key); });
  state.cache.set(key, p);
  renderQueue.push(job);
  pumpRenders();
  return p;
}

async function pumpRenders() {
  if (rendering) return;
  rendering = true;
  while (renderQueue.length) {
    renderQueue.sort((a, b) => priority(a.u) - priority(b.u));
    // Les vues lointaines attendent que vous ne touchiez plus l'écran :
    // un dessin en cours ne doit jamais retarder un changement de page
    if (priority(renderQueue[0].u) > 3 && !isCalm()) { await waitCalm(); continue; }
    const job = renderQueue.shift();
    if (job.token !== state.docToken || !state.cache.has(job.key)) { job.reject(new Error('stale')); continue; }
    try { job.resolve(await track('dessin d\'une page', () => drawUnit(job))); } catch (e) { job.reject(e); }
  }
  rendering = false;
}

// Dessine une vue (1 ou 2 pages, mises à la même hauteur) dans un seul canvas.
// c._parts garde la position de chaque page, pour le zoom net (et plus tard les annotations).
async function drawUnit({ pdf, pages, W, H }) {
  const pp = await Promise.all(pages.map((n) => pdf.getPage(n)));
  const bases = pp.map((pg) => pg.getViewport({ scale: 1 }));
  const H0 = Math.max(...bases.map((b) => b.height));
  const norm = bases.map((b) => H0 / b.height);
  const TW = bases.reduce((sum, b, i) => sum + b.width * norm[i], 0);
  const fit = Math.min(W / TW, H / H0);                   // vue entière visible
  const dpr = Math.min(window.devicePixelRatio || 1, 2);   // au-delà, l'œil ne voit pas la différence
  let k = fit * dpr;
  const MAX_PIXELS = 8e6;                                    // limite mémoire / fluidité
  if (TW * H0 * k * k > MAX_PIXELS) k = Math.sqrt(MAX_PIXELS / (TW * H0));
  const c = document.createElement('canvas');
  c.width = Math.floor(TW * k);
  c.height = Math.floor(H0 * k);
  c.style.width = Math.floor(TW * fit) + 'px';
  c.style.height = Math.floor(H0 * fit) + 'px';
  c.dataset.unit = pages.join('-');
  const ctx = c.getContext('2d', { alpha: false });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  const parts = [];
  let x = 0;
  for (let i = 0; i < pp.length; i++) {
    const vp = pp[i].getViewport({ scale: norm[i] * k, offsetX: x * k });
    // useRequestAnimationFrame : le dessin cède la main à chaque image, l'animation reste fluide
    await pp[i].render({ canvasContext: ctx, viewport: vp, background: 'rgba(0,0,0,0)', useRequestAnimationFrame: true }).promise;
    parts.push({ n: pages[i], x: x * fit, s: norm[i] * fit });   // en px à l'écran (zoom 1)
    x += bases[i].width * norm[i];
    if (i < pp.length - 1) {          // fin trait gris entre deux pages
      ctx.fillStyle = '#c8c8c8';
      ctx.fillRect(Math.round(x * k) - 1, 0, Math.max(1, Math.round(dpr)), c.height);
    }
  }
  c._parts = parts;
  c.addEventListener('contextrestored', () => redrawLost(c));
  return c;
}

function fillSlot(slot, u) {
  const label = u >= 0 && u < state.units.length ? unitLabel(u) : '';
  if (slot.dataset.unit === label && ((slot.firstChild && !slot.firstChild.dataset.temp) || !label)) return;   // déjà en place
  // On garde l'ancienne image de la même vue en attendant la nouvelle (pas d'écran vide)
  const keep = label && slot.firstChild && slot.firstChild.dataset.unit === label;
  slot.dataset.unit = label;
  if (!keep) slot.replaceChildren();
  if (!label) return;
  if (!keep) placeholderFor(slot, u, label);
  renderUnit(u).then((c) => {
    if (slot.dataset.unit === label && c.parentNode !== slot) { setSlotCanvas(slot, c); applyAll(); }
  }).catch((e) => { if (e.message !== 'stale') console.warn('rendu', label, e); });
}

// Feuille blanche aux bonnes dimensions pendant que la page se dessine
// (avec la miniature du curseur en flou si elle est déjà connue)
async function placeholderFor(slot, u, label) {
  const pages = state.units[u], token = state.docToken;
  let pp;
  try { pp = await Promise.all(pages.map((n) => state.pdf.getPage(n))); } catch (_) { return; }
  if (token !== state.docToken || slot.dataset.unit !== label || slot.firstChild) return;   // la page est arrivée entre-temps
  const bases = pp.map((pg) => pg.getViewport({ scale: 1 }));
  const H0 = Math.max(...bases.map((b) => b.height));
  const ws = bases.map((b) => b.width * H0 / b.height), TW = ws.reduce((a, b) => a + b, 0);
  const fit = Math.min(state.viewW / TW, state.viewH / H0);
  const d = document.createElement('div');
  d.className = 'ph';
  d.dataset.unit = label; d.dataset.temp = '1';
  d.style.width = Math.floor(TW * fit) + 'px'; d.style.height = Math.floor(H0 * fit) + 'px';
  pages.forEach((n, i) => {
    const box = preview.cache.get(n), src = box && box.querySelector('canvas');
    if (!src) return;
    const c = document.createElement('canvas');
    c.width = src.width; c.height = src.height;
    c.getContext('2d').drawImage(src, 0, 0);
    c.style.left = (ws.slice(0, i).reduce((a, b) => a + b, 0) / TW * 100) + '%';
    c.style.width = (ws[i] / TW * 100) + '%';
    d.append(c);
  });
  slot.replaceChildren(d);
  if (slot === state.slots[1] && perf.turns > 0) { perf.waits++; perfSaveSoon(); }   // la page d'ouverture ne compte pas
  applyAll();
}

// Si Android efface une page dessinée (manque de mémoire graphique), on la redessine
async function redrawLost(c) {
  for (const [k, pr] of [...state.cache]) { try { if ((await pr) === c) state.cache.delete(k); } catch (_) {} }
  for (const sl of state.slots) if (sl.firstChild === c) delete sl.dataset.unit;
  perf.lost++; perfSaveSoon();
  showPage();
}

let prepareTimer = 0;
function showPage() { return track('changement de page', showPageInner); }
function showPageInner() {
  if (!state.pdf) return;
  const u = state.u;
  // Libère les vues éloignées pour économiser la mémoire
  const keepKeys = new Set();
  // On garde 2 vues avant et après (compromis fluidité / mémoire graphique de la tablette)
  for (let i = u - 2; i <= u + 2; i++) if (i >= 0 && i < state.units.length) keepKeys.add(cacheKey(i));
  for (const [k, pr] of state.cache) if (!keepKeys.has(k)) {
    state.cache.delete(k);
    pr.then((c) => { if (!c.isConnected) { c.width = 0; c.height = 0; } }).catch(() => {});   // libère la mémoire tout de suite
  }
  fillSlot(state.slots[1], u);
  fillSlot(state.slots[2], u + 1);
  fillSlot(state.slots[0], u - 1);
  // Vues plus lointaines : préparées seulement quand on ne tourne plus de page
  clearTimeout(prepareTimer);
  prepareTimer = setTimeout(() => {
    if (state.u !== u || !state.pdf) return;
    if (u - 2 >= 0) renderUnit(u - 2).catch(() => {});
  }, 700);
  if (u + 2 < state.units.length) renderUnit(u + 2).catch(() => {});   // celle d'après : tout de suite
  applyAll();
  updateNav();
  if (sel && !state.units[u].includes(sel.n)) clearSelection();
  els.pageInfo.textContent = `${unitLabel(u)} / ${state.numPages}`;
  rememberPage();
}

let saveTimer = 0;
function rememberPage() {
  clearTimeout(saveTimer);
  const meta = state.meta, page = state.page;
  saveTimer = setTimeout(() => { if (meta) { meta.lastPage = page; db.put('meta', meta); } }, 600);
}

/* ---------- Zoom ----------
   « view » décrit la page courante : niveau de zoom z (1 = page entière)
   et position L, T du coin haut-gauche de la page dans la zone d'affichage. */
const ZMAX = 5;
const view = { z: 1, L: 0, T: 0, pending: null };

function canvasSize(slot) {
  const c = slot && slot.firstChild;
  if (!c || !c.style.width) return null;
  return { w: parseFloat(c.style.width), h: parseFloat(c.style.height) };
}

// Empêche de sortir de la page ; centre la page si elle est plus petite que l'écran
function clampView(v, size) {
  const W = state.viewW, H = state.viewH;
  const pw = size.w * v.z, ph = size.h * v.z;
  const L = pw <= W ? (W - pw) / 2 : Math.min(0, Math.max(W - pw, v.L));
  const T = ph <= H ? (H - ph) / 2 : Math.min(0, Math.max(H - ph, v.T));
  return { z: v.z, L, T };
}

// Arrivée sur une page voisine, au même zoom : en haut à gauche (page suivante)
// ou en bas à droite (page précédente)
function entryView(size, forward) {
  const far = forward ? 1e9 : -1e9;
  return clampView({ z: view.z, L: far, T: far }, size);
}

function applySlot(slot, v, animate) {
  const c = slot.firstChild, size = canvasSize(slot);
  if (!size) return;
  const x0 = (state.viewW - size.w) / 2, y0 = (state.viewH - size.h) / 2;
  const tf = v.z === 1 ? '' : `translate(${v.L - x0}px, ${v.T - y0}px) scale(${v.z})`;
  c.classList.toggle('zanim', !!animate);
  c.style.transform = tf;
  const svg = slot.querySelector('svg.annot');      // annotations : même position que la page
  if (svg) {
    svg.classList.toggle('zanim', !!animate);
    svg.style.left = x0 + 'px'; svg.style.top = y0 + 'px';
    svg.style.width = size.w + 'px'; svg.style.height = size.h + 'px';
    svg.style.transform = tf;
  }
}

function applyAll(animate) {
  const [prev, cur, next] = state.slots;
  const sc = canvasSize(cur);
  if (sc) {
    if (view.pending) { Object.assign(view, entryView(sc, view.pending === 'next')); view.pending = null; }
    Object.assign(view, clampView(view, sc));
    applySlot(cur, view, animate);
  }
  const sp = canvasSize(prev); if (sp) applySlot(prev, entryView(sp, false));
  const sn = canvasSize(next); if (sn) applySlot(next, entryView(sn, true));
  scheduleHires();
}

function setView(v, animate) {
  view.z = v.z; view.L = v.L; view.T = v.T;
  applyAll(animate);
}

function resetZoom(animate) {
  const size = canvasSize(state.slots[1]);
  view.pending = null;
  if (size) setView(clampView({ z: 1, L: 0, T: 0 }, size), animate);
  else { view.z = 1; scheduleHires(); }
}

// Zoom autour d'un point (sx, sy) de l'écran, à partir d'un état de départ « from »
function zoomAround(from, z, sx0, sy0, sx = sx0, sy = sy0) {
  const u = (sx0 - from.L) / from.z, w = (sy0 - from.T) / from.z;
  return { z, L: sx - u * z, T: sy - w * z };
}

/* Version nette de la partie visible quand on est zoomé : la page de base
   est dessinée pour la taille « page entière » et deviendrait floue. */
const hires = { box: $('hires'), tasks: [], gen: 0, timer: 0, shown: null };
function cancelHiresTasks() { hires.gen++; hires.tasks.forEach((t) => t.cancel()); hires.tasks = []; }

function clearHires() {
  clearTimeout(hires.timer);
  cancelHiresTasks();
  hires.box.replaceChildren();
  hires.shown = null;
}

function scheduleHires() {
  clearTimeout(hires.timer);
  cancelHiresTasks();
  if (view.z <= 1.01 || !state.pdf) { clearHires(); return; }
  const h = hires.shown;
  if (h) {      // en attendant la nouvelle image, on déplace l'ancienne
    const k = view.z / h.z;
    hires.box.style.transform = `translate(${view.L - h.L * k}px, ${view.T - h.T * k}px) scale(${k})`;
  }
  hires.timer = setTimeout(renderHires, 160);
}

async function renderHires() { return track('zoom net', renderHiresInner); }
async function renderHiresInner() {
  const cur = state.slots[1].firstChild, size = canvasSize(state.slots[1]);
  if (!size || !state.pdf || !cur._parts) return;
  const gen = ++hires.gen, u = state.u, token = state.docToken, v = { z: view.z, L: view.L, T: view.T };
  const still = () => gen === hires.gen && u === state.u && token === state.docToken &&
    v.z === view.z && v.L === view.L && v.T === view.T;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = state.viewW, H = state.viewH;
  const c = document.createElement('canvas');
  c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
  c.style.width = W + 'px'; c.style.height = H + 'px';
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(v.L * dpr, v.T * dpr, size.w * v.z * dpr, size.h * v.z * dpr);
  for (const part of cur._parts) {
    const page = await state.pdf.getPage(part.n);
    if (!still()) return;
    const vp = page.getViewport({ scale: part.s * v.z * dpr, offsetX: (v.L + part.x * v.z) * dpr, offsetY: v.T * dpr });
    const task = page.render({ canvasContext: ctx, viewport: vp, background: 'rgba(0,0,0,0)' });
    hires.tasks.push(task);
    try { await task.promise; } catch (_) { return; }   // annulé : la vue a changé
    if (!still()) return;
  }
  hires.tasks = [];
  const slot = state.slots[1];
  if (hires.box.parentNode !== slot) slot.insertBefore(hires.box, slot.querySelector('svg.annot'));
  for (const old of hires.box.children) { old.width = 0; old.height = 0; }
  hires.box.replaceChildren(c);
  hires.box.style.transform = '';
  hires.shown = v;
}

/* ---------- Changement de page avec animation ---------- */
let finishAnim = null;     // si une animation est en cours : fonction pour la terminer tout de suite

// Au repos, les pages voisines sont rangées SOUS la page actuelle (cachées mais dans l'écran) :
// la carte graphique les affiche déjà, elles sont prêtes dès que le doigt bouge (plus d'écran gris).
let idleTimer = 0;
function setStrip(px, animate) {
  clearTimeout(idleTimer);
  if (px === 0 && !animate) els.strip.classList.add('idle');
  else {
    els.strip.classList.remove('idle');
    if (px === 0) idleTimer = setTimeout(() => els.strip.classList.add('idle'), 260);   // après le retour en place
  }
  els.strip.classList.toggle('anim', !!animate);
  els.strip.style.transform = `translate3d(${px}px,0,0)`;
}
function markSlots() { state.slots.forEach((sl, i) => { sl.dataset.pos = ['prev', 'cur', 'next'][i]; }); }

function goTo(delta) {
  if (!state.pdf) return;
  if (finishAnim) finishAnim();          // on enchaîne sans attendre la fin de l'animation
  const target = state.u + delta;
  if (target < 0 || target >= state.units.length) { setStrip(0, true); return; }
  watchTurn();
  clearHires();
  setStrip(-delta * (state.viewW + GAP), true);
  const done = () => {
    if (finishAnim !== done) return;
    finishAnim = null;
    els.strip.removeEventListener('transitionend', done);
    clearTimeout(fallback);
    // On fait tourner les emplacements au lieu de tout redessiner
    if (delta > 0) state.slots.push(state.slots.shift());
    else state.slots.unshift(state.slots.pop());
    state.slots.forEach((s, i) => { s.style.left = `calc(${(i - 1) * 100}% + ${(i - 1) * GAP}px)`; });
    markSlots();
    if (view.z > 1.01) view.pending = delta > 0 ? 'next' : 'prev';
    setStrip(0, false);
    setUnit(target);
    showPage();
  };
  finishAnim = done;
  const fallback = setTimeout(done, 350);
  els.strip.addEventListener('transitionend', done);
}

function goToPage(n) {
  if (!state.pdf) return;
  n = Math.min(Math.max(1, n), state.numPages);
  const u = unitOf(n);
  if (u === state.u) return;
  if (finishAnim) finishAnim();
  clearHires();
  if (view.z > 1.01) view.pending = 'next';    // on arrive en haut de la page
  setUnit(u); showPage();
}

/* ---------- Gestes au doigt ----------
   - glisser horizontalement : page suivante / précédente
   - zoomé : glisser déplace la page ; arrivé au bord, un nouveau glissement tourne la page
   - pincer à deux doigts : zoom
   - toucher le bord gauche / droit : page précédente / suivante
   - double toucher au centre : retour à la page entière si zoomé,
     sinon zoom au niveau précédent à l'endroit touché
   - toucher simple au centre en plein écran : bouton pour en sortir     */
const EDGE = 0.25;           // 25 % de largeur de chaque côté
const DOUBLE_TAP_MS = 420;   // délai maximal entre les deux touchers
// Distance à parcourir pour tourner la page (volontairement assez grande,
// pour ne pas tourner la page sans le vouloir)
const swipeMin = () => Math.max(80, state.viewW * 0.12);        // page entière
const panTurnMin = () => Math.max(150, state.viewW * 0.25);     // zoomé, au bord de la page

// Dernier niveau de zoom utilisé, pour le double toucher
let lastZoom = 2;
try { lastZoom = Math.min(ZMAX, Math.max(1.2, parseFloat(localStorage.getItem('lutrin.zoom')) || 2)); } catch (_) {}
function rememberZoom() {
  if (view.z > 1.05) {
    lastZoom = view.z;
    try { localStorage.setItem('lutrin.zoom', String(lastZoom)); } catch (_) {}
  }
}

const pointers = new Map();  // doigts posés : id -> {x, y}
let gesture = null;          // geste à un doigt
let pinch = null;            // geste à deux doigts
let multiTouch = false;      // vrai jusqu'à ce que tous les doigts soient levés après un pincement
let lastCenterTap = { t: 0, x: 0, y: 0 };

let frameJob = null, frameReq = 0;
function onFrame(fn) {       // une seule mise à jour par image affichée
  frameJob = fn;
  if (!frameReq) frameReq = requestAnimationFrame(() => { frameReq = 0; const f = frameJob; frameJob = null; if (f) f(); });
}

function viewerPoint(x, y) {
  const r = els.viewer.getBoundingClientRect();
  return { x: x - r.left, y: y - r.top };
}

els.viewer.addEventListener('pointerdown', (e) => {
  lastTouch = performance.now();
  if (e.pointerType === 'pen') { if (!drawing) penDown(e); return; }
  if (penBusy()) return;          // paume posée pendant l'écriture : ignorée
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  try { els.viewer.setPointerCapture(e.pointerId); } catch (_) {}
  if (pointers.size === 2) { startPinch(); return; }
  if (pointers.size > 2 || multiTouch) return;
  if (finishAnim) finishAnim();
  const size = canvasSize(state.slots[1]);
  const pw = size ? size.w * view.z : 0;
  gesture = {
    id: e.pointerId, x0: e.clientX, y0: e.clientY, t0: performance.now(),
    mode: null, dx: 0, vx: 0, lastX: e.clientX, lastT: performance.now(), hist: [[performance.now(), e.clientX]],
    L0: view.L, T0: view.T,
    edgeL: !size || pw <= state.viewW || view.L >= -1,                  // bord gauche visible
    edgeR: !size || pw <= state.viewW || view.L <= state.viewW - pw + 1, // bord droit visible
  };
});

function startPinch() {
  if (gesture && gesture.dx) setStrip(0, true);
  gesture = null;
  multiTouch = true;
  const [a, b] = [...pointers.values()];
  const m = viewerPoint((a.x + b.x) / 2, (a.y + b.y) / 2);
  pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx0: m.x, my0: m.y, from: { z: view.z, L: view.L, T: view.T } };
  view.pending = null;
}

els.viewer.addEventListener('pointermove', (e) => {
  if (drawing && e.pointerId === drawing.id) { penMove(e); return; }
  if (!pointers.has(e.pointerId)) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

  if (pinch && pointers.size >= 2) {
    const [a, b] = [...pointers.values()];
    const m = viewerPoint((a.x + b.x) / 2, (a.y + b.y) / 2);
    const z = Math.min(ZMAX, Math.max(0.7, pinch.from.z * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d0));
    const v = zoomAround(pinch.from, z, pinch.mx0, pinch.my0, m.x, m.y);
    onFrame(() => setView(v));
    return;
  }

  const g = gesture;
  if (!g || e.pointerId !== g.id || multiTouch) return;
  const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
  if (!g.mode) {
    if (view.z > 1.01) { if (Math.hypot(dx, dy) > 14) g.mode = 'pan'; }       // (tolère un doigt qui tremble pendant un toucher)
    else if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) g.mode = 'turn';
  }
  const now = performance.now();
  // Vitesse du doigt sur les 100 dernières ms (le doigt ralentit souvent juste avant de se lever)
  g.hist.push([now, e.clientX]);
  while (g.hist.length > 2 && now - g.hist[0][0] > 100) g.hist.shift();
  const [t0, x0] = g.hist[0];
  g.vx = (e.clientX - x0) / Math.max(16, now - t0);
  g.lastX = e.clientX; g.lastT = now;

  if (g.mode === 'turn') {
    const atEnd = (dx > 0 && state.u === 0) || (dx < 0 && state.u === state.units.length - 1);
    g.dx = atEnd ? dx * 0.3 : dx;      // effet "élastique" en début/fin de partition
    onFrame(() => setStrip(g.dx, false));
  } else if (g.mode === 'pan') {
    const size = canvasSize(state.slots[1]);
    if (!size) return;
    const want = { z: view.z, L: g.L0 + dx, T: g.T0 + dy };
    const c = clampView(want, size);
    let over = want.L - c.L;           // ce qui dépasse du bord : sert à tourner la page
    if (!((over > 0 && g.edgeL) || (over < 0 && g.edgeR))) over = 0;
    if ((over > 0 && state.u === 0) || (over < 0 && state.u === state.units.length - 1)) over *= 0.3;
    g.dx = over;
    onFrame(() => { setView(c); setStrip(over, false); });
  }
});

function endPointer(e) {
  if (drawing && e.pointerId === drawing.id) { penUp(e); return; }
  if (!pointers.has(e.pointerId)) return;
  pointers.delete(e.pointerId);

  if (pinch) {
    if (pointers.size < 2) {
      pinch = null;
      if (view.z < 1.05) resetZoom(true); else { rememberZoom(); applyAll(); }
    }
    return;
  }
  if (multiTouch) { if (pointers.size === 0) multiTouch = false; return; }

  const g = gesture;
  if (!g || e.pointerId !== g.id) return;
  gesture = null;
  if (e.type === 'pointercancel') { if (g.dx) setStrip(0, true); return; }

  if (g.mode) {
    // Page entière : un coup rapide suffit. Zoomé : il faut tirer franchement au-delà du bord.
    const min = g.mode === 'pan' ? panTurnMin() : swipeMin();
    const flick = g.mode === 'turn' && Math.abs(g.vx) > 0.45 && Math.abs(g.dx) > 35;
    if (g.mode === 'turn') perf.swipes++;
    if (g.dx <= -min || (flick && g.vx < 0 && g.dx < 0)) goTo(+1);
    else if (g.dx >= min || (flick && g.vx > 0 && g.dx > 0)) goTo(-1);
    else if (g.dx) {
      setStrip(0, true);
      const atEnd = (g.dx > 0 && state.u === 0) || (g.dx < 0 && state.u === state.units.length - 1);
      if (g.mode === 'turn' && !atEnd) { perf.missed++; perfSaveSoon(); }   // glissement sans effet
    }
    return;
  }

  const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
  const isTap = Math.hypot(dx, dy) < 22 && performance.now() - g.t0 < 450;
  if (!isTap) return;

  const p = viewerPoint(e.clientX, e.clientY);
  const fx = p.x / state.viewW;
  // Page entière : les bords tournent la page. Zoomé : on ne tourne pas la page par un toucher (on glisse),
  // pour que le double toucher « dézoomer » fonctionne partout sur l'écran.
  if (view.z <= 1.01) {
    if (fx < EDGE) { goTo(-1); return; }
    if (fx > 1 - EDGE) { goTo(+1); return; }
  }

  const now = performance.now();
  if (now - lastCenterTap.t < DOUBLE_TAP_MS &&
      Math.hypot(e.clientX - lastCenterTap.x, e.clientY - lastCenterTap.y) < 90) {
    // Double toucher
    lastCenterTap.t = 0;
    clearTimeout(singleTapTimer);
    if (view.z > 1.01) { rememberZoom(); resetZoom(true); }
    else {
      const size = canvasSize(state.slots[1]);
      if (size) setView(clampView(zoomAround(view, lastZoom, p.x, p.y), size), true);
    }
  } else {
    lastCenterTap = { t: now, x: e.clientX, y: e.clientY };
    // Toucher simple (si aucun second toucher ne suit)
    clearTimeout(singleTapTimer);
    singleTapTimer = setTimeout(() => {
      if (document.body.classList.contains('immersive')) showExitButton();
    }, DOUBLE_TAP_MS);
  }
}
let singleTapTimer = 0;
els.viewer.addEventListener('pointerup', endPointer);
els.viewer.addEventListener('pointercancel', endPointer);

// Molette (souris / pavé tactile) : zoom
els.viewer.addEventListener('wheel', (e) => {
  if (!state.pdf) return;
  e.preventDefault();
  const p = viewerPoint(e.clientX, e.clientY);
  const z = Math.min(ZMAX, Math.max(1, view.z * Math.exp(-e.deltaY * 0.002)));
  if (z === 1) resetZoom(); else { setView(zoomAround(view, z, p.x, p.y)); rememberZoom(); }
}, { passive: false });

/* ---------- Affichage 2 pages ---------- */
function updateSpreadMenu() {
  const mode = spreadMode();
  els.spreadMenu.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
  els.btnSpread.classList.toggle('on', mode !== 'single');
}
els.btnSpread.onclick = (e) => {
  e.stopPropagation();
  updateSpreadMenu();
  const open = els.spreadMenu.hidden;
  closePanels();
  els.spreadMenu.hidden = !open;
};
els.spreadMenu.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || !state.meta) return;
  els.spreadMenu.hidden = true;
  if (b.dataset.mode === spreadMode()) return;
  state.meta.spread = b.dataset.mode;          // mémorisé pour cette partition
  db.put('meta', state.meta);
  updateSpreadMenu();
  rebuildLayout();
});
// Toucher ailleurs ferme le menu
document.addEventListener('pointerdown', (e) => {
  if (!els.spreadMenu.hidden && !els.spreadMenu.contains(e.target) && !els.btnSpread.contains(e.target)) els.spreadMenu.hidden = true;
}, true);

/* ---------- Curseur de navigation ---------- */
let sliderOn = false;
try { sliderOn = localStorage.getItem('lutrin.curseur') === '1'; } catch (_) {}

function showSlider(on) {
  sliderOn = on;
  try { localStorage.setItem('lutrin.curseur', on ? '1' : '0'); } catch (_) {}
  els.navbar.hidden = !on;
  els.btnSlider.classList.toggle('on', on);
}
els.btnSlider.onclick = () => showSlider(!sliderOn);

function updateNav() {
  els.pageSlider.max = state.numPages;
  els.pageSlider.value = state.page;
  els.navNum.textContent = unitLabel(state.u);
  els.navTotal.textContent = state.numPages;
}

// Pendant qu'on fait glisser le curseur : aperçu de la page visée (comme dans Xodo).
// La page affichée ne change qu'au moment où l'on lâche.
const preview = { cache: new Map(), token: -1, want: 0, busy: false };

function sliderPreview(n) {
  if (preview.token !== state.docToken) { preview.cache.clear(); preview.token = state.docToken; }
  preview.want = n;
  els.slidePreview.hidden = false;
  els.pvNum.textContent = n === state.page ? `${n} (page actuelle)` : `${n} / ${state.numPages}`;
  // la carte suit le pouce du curseur
  const r = els.pageSlider.getBoundingClientRect(), rr = els.reader.getBoundingClientRect();
  const max = +els.pageSlider.max || 1, frac = max > 1 ? (n - 1) / (max - 1) : 0;
  const x = r.left - rr.left + 14 + frac * (r.width - 28);
  const w = els.slidePreview.offsetWidth || 170;
  els.slidePreview.style.left = Math.max(8, Math.min(rr.width - w - 8, x - w / 2)) + 'px';
  if (preview.cache.has(n)) els.pvPaper.replaceChildren(preview.cache.get(n));
  else { els.pvPaper.replaceChildren(); drawPreviews(); }
}

async function drawPreviews() {
  if (preview.busy) return;
  preview.busy = true;
  const token = state.docToken;
  while (preview.want && !preview.cache.has(preview.want) && token === state.docToken && state.pdf) {
    const n = preview.want;                      // seulement la dernière page demandée
    try {
      const page = await state.pdf.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const vp = page.getViewport({ scale: (150 / base.width) * dpr });
      const c = document.createElement('canvas');
      c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      const ctx = c.getContext('2d', { alpha: false });
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const box = document.createElement('div');
      box.className = 'pv-page';
      box.style.aspectRatio = `${base.width} / ${base.height}`;
      const svg = document.createElementNS(SVGNS, 'svg');
      svg.setAttribute('class', 'annot thumb-annot');
      svg.setAttribute('viewBox', `0 0 ${base.width} ${base.height}`);
      const it = { src: 'cur', page: n };
      svg.append(...strokesOf(it, 'saved').map((st) => strokeEl(st)), ...strokesOf(it, 'tmp').map((st) => strokeEl(st)));
      box.append(c, svg);
      if (token !== state.docToken) break;
      preview.cache.set(n, box);
      if (preview.cache.size > 60) preview.cache.delete(preview.cache.keys().next().value);
      if (preview.want === n && !els.slidePreview.hidden) els.pvPaper.replaceChildren(box);
    } catch (e) { console.warn('aperçu', n, e); break; }
  }
  preview.busy = false;
}

function endSlide() {
  els.slidePreview.hidden = true;
  preview.want = 0;
  goToPage(+els.pageSlider.value);
}
els.pageSlider.addEventListener('input', () => {
  const n = +els.pageSlider.value;
  els.navNum.textContent = n;
  sliderPreview(n);
});
els.pageSlider.addEventListener('pointerdown', () => sliderPreview(+els.pageSlider.value));
els.pageSlider.addEventListener('change', endSlide);
els.pageSlider.addEventListener('pointerup', () => setTimeout(() => { if (!els.slidePreview.hidden) endSlide(); }, 50));
els.pageSlider.addEventListener('pointercancel', () => { els.slidePreview.hidden = true; preview.want = 0; });

// Clavier et pédales Bluetooth (qui envoient généralement flèches ou Page suiv./préc.)
document.addEventListener('keydown', (e) => {
  if (els.reader.hidden) return;
  if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); goTo(+1); }
  else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) { e.preventDefault(); goTo(-1); }
  else if (e.key === 'Home') goToPage(1);
  else if (e.key === 'End') goToPage(state.numPages);
});

/* ---------- Plein écran ---------- */
function setImmersive(on) {
  document.body.classList.toggle('immersive', on);
  if (NATIVE) {                                   // barres Android masquées par l'application elle-même
    try { window.LutrinNative.setImmersive(on); } catch (_) {}
    if (!on) els.btnExitFull.classList.remove('show');
    return;
  }
  try {
    if (on && !document.fullscreenElement && document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
    } else if (!on && document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
  } catch (_) { /* plein écran non disponible : on masque quand même les barres */ }
  if (!on) els.btnExitFull.classList.remove('show');
}
els.btnFull.onclick = () => setImmersive(true);

// Petit bouton discret pour quitter le plein écran, visible 3 secondes
let exitTimer = 0;
function showExitButton() {
  els.btnExitFull.classList.add('show');
  clearTimeout(exitTimer);
  exitTimer = setTimeout(() => els.btnExitFull.classList.remove('show'), 3000);
}
els.btnExitFull.onclick = () => setImmersive(false);

// Si Android quitte le plein écran (geste retour), on réaffiche les menus
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement && document.body.classList.contains('immersive')) {
    document.body.classList.remove('immersive');
  }
});

let toastTimer = 0;
function toast(msg, ms = 900) {
  els.toast.textContent = msg;
  els.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('show'), ms);
}

/* ---------- Taille d'écran / rotation ---------- */
let resizeTimer = 0;
new ResizeObserver(() => {
  if (!state.pdf) return;
  const oldW = state.viewW, oldH = state.viewH;
  const cur = canvasSize(state.slots[1]);
  if (!measure()) return;
  if (isLandscape() !== state.layoutLandscape && spreadMode() !== 'single') {
    rebuildLayout();          // passage portrait <-> paysage : 1 page <-> 2 pages
    return;
  }
  if (finishAnim) finishAnim();
  setStrip(0, false);
  clearHires();
  // Point de la page au centre de l'écran, pour garder le zoom au même endroit
  const rel = cur && view.z > 1.01
    ? { u: (oldW / 2 - view.L) / (view.z * cur.w), w: (oldH / 2 - view.T) / (view.z * cur.h) } : null;
  // 1) Tout de suite : on étire les pages déjà dessinées à la nouvelle taille
  for (const slot of state.slots) {
    const c = slot.firstChild;
    if (!c || !c.width) continue;
    const ratio = c.width / c.height;
    const h = Math.min(state.viewH, state.viewW / ratio);
    const f = Math.floor(h * ratio) / parseFloat(c.style.width);
    c.style.width = Math.floor(h * ratio) + 'px';
    c.style.height = Math.floor(h) + 'px';
    if (c._parts) c._parts = c._parts.map((pt) => ({ n: pt.n, x: pt.x * f, s: pt.s * f }));
  }
  const size = canvasSize(state.slots[1]);
  if (rel && size) {
    view.L = state.viewW / 2 - rel.u * view.z * size.w;
    view.T = state.viewH / 2 - rel.w * view.z * size.h;
  }
  applyAll();
  // 2) Quand l'écran ne bouge plus : on redessine nettement, en arrière-plan
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    state.slots.forEach((sl) => { delete sl.dataset.unit; });
    showPage();
  }, 300);
}).observe(els.viewer);

/* ---------- Garder l'écran allumé pendant la lecture ---------- */
let wakeLock = null;
async function keepScreenOn(on) {
  if (NATIVE) { try { window.LutrinNative.keepScreenOn(on); } catch (_) {} return; }
  try {
    if (on && 'wakeLock' in navigator && document.visibilityState === 'visible') {
      wakeLock = await navigator.wakeLock.request('screen');
    } else if (!on && wakeLock) {
      await wakeLock.release(); wakeLock = null;
    }
  } catch (_) {}
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !els.reader.hidden) keepScreenOn(true);
});

/* =====================================================================
   Mode hors ligne (service worker) et mises à jour
   ===================================================================== */
if (!NATIVE && 'serviceWorker' in navigator) {
  let applying = false;
  // Applique la nouvelle version : tout de suite si on est sur la bibliothèque,
  // sinon on affiche le bandeau (pour ne pas recharger pendant qu'on joue).
  const offerUpdate = (reg) => {
    if (!reg.waiting || !navigator.serviceWorker.controller) return;
    if (els.reader.hidden) { applying = true; reg.waiting.postMessage('skipWaiting'); }
    else els.updateBanner.hidden = false;
  };
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    offerUpdate(reg);
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      nw && nw.addEventListener('statechange', () => { if (nw.state === 'installed') offerUpdate(reg); });
    });
    els.updateBanner.onclick = () => {
      applying = true;
      if (reg.waiting) reg.waiting.postMessage('skipWaiting'); else location.reload();
    };
    // Vérifie s'il y a une nouvelle version à chaque retour dans l'app
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') reg.update().then(() => offerUpdate(reg)).catch(() => {});
    });
    // En revenant à la bibliothèque, on applique une mise à jour en attente
    window.addEventListener('popstate', () => setTimeout(() => offerUpdate(reg), 300));
  }).catch((e) => console.warn('SW', e));
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!applying) return;
    applying = false;
    location.reload();
  });
}

/* =====================================================================
   Annotations au stylet
   - le stylet dessine (stylo, surligneur, gomme) ; le doigt navigue
   - traits enregistrés en coordonnées de page PDF (unités PDF, origine en haut à gauche)
   - un trait : { t: 'pen'|'hl', c: couleur, w: épaisseur, o: opacité, p: [x0,y0,x1,y1,…],
                  q: [pression0, pression1, …] si effet manuscrit, sp: 1 si pression simulée }
   ===================================================================== */
const SVGNS = 'http://www.w3.org/2000/svg';

const COLORS = {
  pen: [['#000000', 'Noir'], ['#ffffff', 'Blanc'], ['#e53935', 'Rouge'], ['#1e63d6', 'Bleu'], ['#2e9d43', 'Vert']],
  hl: [['#ffeb3b', 'Jaune'], ['#ff80ab', 'Rose'], ['#a5f28a', 'Vert clair']],
};
const WIDTHS = {            // en unités PDF (1/72 de pouce)
  pen: { min: 0.3, max: 8, step: 0.1 },
  hl: { min: 4, max: 28, step: 0.5 },
  eraser: { min: 2, max: 40, step: 1 },
};

const annot = {
  tool: 'pen',
  settings: {
    pen: { color: '#000000', width: 1.4, opacity: 1, fh: true },   // fh : effet manuscrit (pression)
    hl: { color: '#ffeb3b', width: 12, opacity: 0.4 },
    eraser: { width: 10 },
  },
  docId: null,
  strokes: {},       // page -> [traits] enregistrés
  tmp: {},           // page -> [traits] temporaires (jamais enregistrés)
  temp: false,       // mode temporaire actif
  hist: { undo: [], redo: [] },      // historique des annotations enregistrées
  tmpHist: { undo: [], redo: [] },   // historique des annotations temporaires
  saveTimer: 0,
};
try {
  const saved = JSON.parse(localStorage.getItem('lutrin.outils') || 'null');
  if (saved) { annot.tool = saved.tool || 'pen'; Object.assign(annot.settings, saved.settings || {}); }
  if (annot.settings.pen.fh === undefined) annot.settings.pen.fh = true;
} catch (_) {}
function saveToolSettings() {
  try { localStorage.setItem('lutrin.outils', JSON.stringify({ tool: annot.tool, settings: annot.settings })); } catch (_) {}
}

/* ---------- Chargement / sauvegarde ---------- */
async function annotLoad(docId) {
  annotFlush();
  sel = null; els.selBar.hidden = true;
  annot.docId = docId;
  annot.hist = { undo: [], redo: [] };
  annot.tmp = annot.carryTmp || {}; annot.carryTmp = null; annot.tmpHist = { undo: [], redo: [] };
  let rec = null;
  try { rec = await db.get('annots', docId); } catch (e) { console.warn(e); }
  annot.strokes = (rec && rec.pages) || {};
  updateUndoButtons();
}
function annotSaveSoon() {
  clearTimeout(annot.saveTimer);
  annot.saveTimer = setTimeout(annotFlush, 400);
}
function annotFlush() {
  clearTimeout(annot.saveTimer);
  annot.saveTimer = 0;
  if (!annot.docId || !annot.dirty) return;
  annot.dirty = false;
  db.put('annots', { pages: annot.strokes }, annot.docId).catch((e) => console.warn('sauvegarde annotations', e));
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') annotFlush(); });

/* ---------- Dessin SVG ---------- */
const fmt = (v) => Math.round(v * 100) / 100;
function pathD(p) {
  const n = p.length / 2;
  if (n === 1) return `M${fmt(p[0])} ${fmt(p[1])}L${fmt(p[0])} ${fmt(p[1])}`;
  let d = `M${fmt(p[0])} ${fmt(p[1])}`;
  for (let i = 1; i < n - 1; i++) {      // courbe lissée passant par les milieux
    const x = p[2 * i], y = p[2 * i + 1], nx = p[2 * i + 2], ny = p[2 * i + 3];
    d += `Q${fmt(x)} ${fmt(y)} ${fmt((x + nx) / 2)} ${fmt((y + ny) / 2)}`;
  }
  return d + `L${fmt(p[2 * n - 2])} ${fmt(p[2 * n - 1])}`;
}
// Effet manuscrit : contour à épaisseur variable selon la pression (bibliothèque perfect-freehand)
function freehandOutline(s, last = true) {
  const pts = [];
  // La pression transmise par les stylets est souvent dans une plage étroite : on l'amplifie
  const boost = (q) => Math.min(1, Math.max(0.1, (q - 0.08) / 0.75));
  let len = 0;
  for (let i = 0; i < s.p.length; i += 2) {
    pts.push([s.p[i], s.p[i + 1], s.sp ? 0.5 : boost(s.q[i / 2] ?? 0.5)]);
    if (i) len += Math.hypot(s.p[i] - s.p[i - 2], s.p[i + 1] - s.p[i - 1]);
  }
  // Point ou tout petit trait : un vrai point rond (les pointes affinées d'un trait manuscrit le feraient disparaître)
  if (last && len < s.w * 0.6) {
    const x = s.p[0], y = s.p[1], r = s.w * 0.75, out = [];
    for (let k = 0; k < 20; k++) out.push([x + r * Math.cos(k * Math.PI / 10), y + r * Math.sin(k * Math.PI / 10)]);
    return out;
  }
  const short = last && len < s.w * 10;    // (seulement une fois le trait terminé : pendant le tracé, pas de point qui apparaît puis disparaît)
  // petit trait : pointes proportionnées à sa longueur, pression ignorée
  const k = !last ? 1 : len < s.w * 3 ? 0 : short ? Math.max(0.15, len / (s.w * 10)) : 1;     // (très court : extrémités rondes sans pointe)
  if (short) for (const p of pts) p[2] = 0.5;
  return getStroke(pts, {
    size: s.w * (short ? 1.3 : 1.08), thinning: short ? 0 : 0.7, smoothing: 0.5, streamline: 0.3,
    simulatePressure: !!s.sp, last,
    start: { taper: s.w * 3 * k, cap: true },      // trait légèrement affiné en début et en fin
    end: { taper: s.w * 4.5 * k, cap: true },
  });
}
function outlineD(pts) {
  if (!pts.length) return '';
  let d = `M${fmt(pts[0][0])} ${fmt(pts[0][1])}Q`;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % pts.length];
    d += `${fmt(x0)} ${fmt(y0)} ${fmt((x0 + x1) / 2)} ${fmt((y0 + y1) / 2)} `;
  }
  return d + 'Z';
}
function strokeD(s, last) { return s.q ? outlineD(freehandOutline(s, last)) : pathD(s.p); }

function strokeEl(s, last = true) {
  const el = document.createElementNS(SVGNS, 'path');
  el.setAttribute('d', strokeD(s, last));
  if (s.q) {
    el.setAttribute('class', 'fh');
    el.style.fill = s.c;
    if (s.o < 1) el.setAttribute('fill-opacity', s.o);
    return el;
  }
  el.setAttribute('stroke', s.c);
  el.setAttribute('stroke-width', s.w);
  if (s.o < 1) el.setAttribute('stroke-opacity', s.o);
  if (s.t === 'hl') el.setAttribute('class', 'hl');
  return el;
}
function storeOf(temp) { return temp ? annot.tmp : annot.strokes; }
function histOf(temp) { return temp ? annot.tmpHist : annot.hist; }
function hasTemp() { return Object.values(annot.tmp).some((l) => l.length); }

function drawPageGroup(g, n) {
  g.replaceChildren(...(annot.strokes[n] || []).map((s) => strokeEl(s)), ...(annot.tmp[n] || []).map((s) => strokeEl(s)));
  if (sel && sel.n === n) g.append(selectionRect());
}
// Calque d'annotations posé sur l'image d'une vue (1 ou 2 pages)
function makeLayer(c) { return track('annotations', () => makeLayerInner(c)); }
function makeLayerInner(c) {
  const svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('class', 'annot');
  const w = parseFloat(c.style.width), h = parseFloat(c.style.height);
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  for (const part of c._parts || []) {
    const g = document.createElementNS(SVGNS, 'g');
    g.dataset.page = part.n;
    g.setAttribute('transform', `translate(${part.x} 0) scale(${part.s})`);
    drawPageGroup(g, part.n);
    svg.append(g);
  }
  return svg;
}
function setSlotCanvas(slot, c) {
  slot.replaceChildren(c, makeLayer(c));
  hires.shown = null;
}
function refreshPage(n) {
  document.querySelectorAll(`svg.annot g[data-page="${n}"]`).forEach((g) => drawPageGroup(g, n));
}

/* ---------- Position du stylet -> page et coordonnées PDF ---------- */
function hitTest(clientX, clientY, forcePage) {
  const c = state.slots[1].firstChild;
  if (!c || !c._parts) return null;
  const p = viewerPoint(clientX, clientY);
  const ux = (p.x - view.L) / view.z, uy = (p.y - view.T) / view.z;   // en px de la vue au zoom 1
  const cssW = parseFloat(c.style.width);
  let part = null;
  if (forcePage != null) part = c._parts.find((pt) => pt.n === forcePage);
  else {
    for (let i = 0; i < c._parts.length; i++) {
      const pt = c._parts[i], end = i + 1 < c._parts.length ? c._parts[i + 1].x : cssW;
      if (ux >= pt.x && ux < end) { part = pt; break; }
    }
    if (!part) part = ux < 0 ? c._parts[0] : c._parts[c._parts.length - 1];
  }
  if (!part) return null;
  return { n: part.n, x: (ux - part.x) / part.s, y: uy / part.s, s: part.s };
}

/* ---------- Gestes du stylet ---------- */
let drawing = null;     // trait ou gommage en cours
let penUpAt = 0;        // pour ignorer la paume juste après l'écriture
const penBusy = () => !!drawing || performance.now() - penUpAt < 300;

function penDown(e) {
  if (!state.pdf) return;
  if (finishAnim) finishAnim();
  closePanels();
  try { els.viewer.setPointerCapture(e.pointerId); } catch (_) {}
  const hit = hitTest(e.clientX, e.clientY);
  if (!hit) return;
  const tool = (e.buttons & 32) || e.button === 5 ? 'eraser' : annot.tool;   // bouton gomme du stylet
  drawing = { id: e.pointerId, tool, n: hit.n, last: hit, changes: new Map(), temp: annot.temp,
    t0: performance.now(), ts: Date.now(), scale: hit.s * view.z };
  if (tool === 'eraser') { clearSelection(); eraseSegment(hit, hit); return; }
  const st = annot.settings[tool];
  drawing.stroke = { t: tool, c: st.color, w: st.width, o: st.opacity, p: [hit.x, hit.y] };
  if (tool === 'pen' && st.fh) drawing.stroke.q = [e.pressure || 0.5];
  const g = state.slots[1].querySelector(`svg.annot g[data-page="${hit.n}"]`);
  drawing.el = strokeEl(drawing.stroke, false);
  if (g) g.append(drawing.el);
}

function penMove(e) {
  const d = drawing;
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
  for (const ev of evs.length ? evs : [e]) {
    if (d.tool === 'eraser') {
      const hit = hitTest(ev.clientX, ev.clientY);
      if (!hit) continue;
      const prev = hit.n === d.last.n ? d.last : hit;
      eraseSegment(prev, hit);
      d.last = hit;
    } else {
      const hit = hitTest(ev.clientX, ev.clientY, d.n);
      if (!hit) continue;
      const p = d.stroke.p, lx = p[p.length - 2], ly = p[p.length - 1];
      if (Math.hypot(hit.x - lx, hit.y - ly) < 0.4) continue;
      p.push(hit.x, hit.y);
      if (d.stroke.q) d.stroke.q.push(ev.pressure || 0.5);
    }
  }
  if (d.el) onFrame(() => { if (d.el) d.el.setAttribute('d', strokeD(d.stroke, false)); });
}

function penUp(e) {
  const d = drawing;
  drawing = null;
  penUpAt = performance.now();
  if (e.type === 'pointercancel' && d.tool !== 'eraser') { if (d.el) d.el.remove(); return; }
  if (d.tool === 'eraser') {
    const st = storeOf(d.temp);
    if (d.changes.size) pushUndo({ temp: d.temp, changes: [...d.changes].map(([n, before]) => ({ n, before, after: st[n] || [] })) });
    return;
  }
  const s = d.stroke;
  // Petit toucher du stylet : sélection d'une annotation (ou un simple point s'il n'y a rien dessous)
  const ext = Math.max(...[0, 2].map((o) => { const v = s.p.filter((_, i) => i % 2 === o / 2); return Math.max(...v) - Math.min(...v); }));
  if (ext * d.scale < 6 && performance.now() - d.t0 < 350) {
    const hitS = strokeAt(d.temp, d.n, s.p[0], s.p[1], 12 / d.scale);
    if (hitS || sel) {
      if (d.el) d.el.remove();
      if (hitS) selectAt(d.temp, d.n, hitS); else clearSelection();
      return;
    }
  }
  clearSelection();
  s.ts = d.ts;
  const dense = densify(s.p, s.q, 1);
  s.p = dense.p.map((v) => Math.round(v * 20) / 20);
  if (s.q) {
    s.q = dense.q.map((v) => Math.round(v * 100) / 100);
    if (s.q.every((v) => v === s.q[0])) s.sp = 1;         // pas de pression transmise : simulée
  }
  if (s.p.length === 2) { s.p.push(s.p[0], s.p[1]); if (s.q) s.q.push(s.q[0]); }   // simple point
  const st = storeOf(d.temp);
  const before = st[d.n] || [];
  st[d.n] = [...before, s];
  refreshPage(d.n);
  pushUndo({ temp: d.temp, changes: [{ n: d.n, before, after: st[d.n] }] });
}

// Ajoute des points pour que deux points consécutifs soient à moins de « step » (utile pour gommer précisément)
function densify(p, q, step) {
  const out = [p[0], p[1]], oq = q ? [q[0]] : null;
  for (let i = 2; i < p.length; i += 2) {
    const x0 = out[out.length - 2], y0 = out[out.length - 1], x1 = p[i], y1 = p[i + 1];
    const k = Math.floor(Math.hypot(x1 - x0, y1 - y0) / step);
    for (let j = 1; j <= k; j++) {
      const t = j / (k + 1);
      out.push(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
      if (oq) oq.push(q[i / 2 - 1] + (q[i / 2] - q[i / 2 - 1]) * t);
    }
    out.push(x1, y1);
    if (oq) oq.push(q[i / 2]);
  }
  return { p: out, q: oq };
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

// Gomme partielle : retire les points touchés et coupe les traits en morceaux
function eraseSegment(a, b) {
  const n = b.n, st = storeOf(drawing.temp), list = st[n];   // en mode temporaire, la gomme ne touche que les traits temporaires
  if (!list || !list.length) return;
  const r = annot.settings.eraser.width / 2;
  let changed = false;
  const out = [];
  for (const s of list) {
    const reach = r + s.w / 2;
    let hit = false;
    const pieces = [];
    let cur = [], curQ = [];
    for (let i = 0; i < s.p.length; i += 2) {
      if (distToSegment(s.p[i], s.p[i + 1], a.x, a.y, b.x, b.y) <= reach) {
        hit = true;
        if (cur.length >= 4) pieces.push([cur, curQ]);
        cur = []; curQ = [];
      } else { cur.push(s.p[i], s.p[i + 1]); if (s.q) curQ.push(s.q[i / 2]); }
    }
    if (!hit) { out.push(s); continue; }
    changed = true;
    if (cur.length >= 4) pieces.push([cur, curQ]);
    for (const [p, q] of pieces) out.push(s.q ? { ...s, p, q } : { ...s, p });
  }
  if (!changed) return;
  if (!drawing.changes.has(n)) drawing.changes.set(n, list);
  st[n] = out;
  refreshPage(n);
}


/* ---------- Sélection d'un bloc d'écriture (toucher du stylet) ---------- */
let sel = null;    // { n: page, temp, set: Set(traits) }

function strokeBox(s) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < s.p.length; i += 2) {
    x0 = Math.min(x0, s.p[i]); x1 = Math.max(x1, s.p[i]);
    y0 = Math.min(y0, s.p[i + 1]); y1 = Math.max(y1, s.p[i + 1]);
  }
  const m = s.w / 2;
  return { x0: x0 - m, y0: y0 - m, x1: x1 + m, y1: y1 + m };
}
const boxGap = (a, b) => Math.max(0, a.x0 - b.x1, b.x0 - a.x1, a.y0 - b.y1, b.y0 - a.y1);

// Trait touché (le plus récent en premier), dans la couche active
function strokeAt(temp, n, x, y, tol) {
  const list = storeOf(temp)[n] || [];
  for (let k = list.length - 1; k >= 0; k--) {
    const s = list[k], reach = s.w / 2 + tol;
    for (let i = 0; i < s.p.length; i += 2) {
      const ax = s.p[i], ay = s.p[i + 1], bx = s.p[i + 2] ?? ax, by = s.p[i + 3] ?? ay;
      if (distToSegment(x, y, ax, ay, bx, by) <= reach) return s;
    }
  }
  return null;
}

// Bloc : traits écrits à la suite (moins de 2,5 s d'écart) et proches les uns des autres
function blockOf(temp, n, s) {
  const list = storeOf(temp)[n] || [];
  const k = list.indexOf(s);
  const block = [s];
  if (s.ts == null) return block;
  let box = strokeBox(s);
  const near = (a, b) => a.ts != null && b.ts != null && Math.abs(a.ts - b.ts) < 2500;
  for (let i = k - 1; i >= 0 && near(list[i], list[i + 1]) && boxGap(strokeBox(list[i]), box) < 40; i--) {
    block.push(list[i]); box = union(box, strokeBox(list[i]));
  }
  for (let i = k + 1; i < list.length && near(list[i - 1], list[i]) && boxGap(strokeBox(list[i]), box) < 40; i++) {
    block.push(list[i]); box = union(box, strokeBox(list[i]));
  }
  return block;
}
const union = (a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });

function selectAt(temp, n, s) {
  const prev = sel;
  if (prev && prev.n === n && prev.temp === temp && prev.set.has(s) && prev.set.size > 1) sel = { n, temp, set: new Set([s]) };   // second toucher : ce trait seul
  else sel = { n, temp, set: new Set(blockOf(temp, n, s)) };
  if (prev && prev.n !== n) refreshPage(prev.n);
  refreshPage(n);
  els.selCount.textContent = sel.set.size === 1 ? '1 trait sélectionné' : `${sel.set.size} traits sélectionnés`;
  els.selBar.hidden = false;
}
function clearSelection() {
  if (!sel) return;
  const n = sel.n;
  sel = null;
  els.selBar.hidden = true;
  refreshPage(n);
}
function selectionRect() {
  let box = null;
  for (const s of sel.set) box = box ? union(box, strokeBox(s)) : strokeBox(s);
  const r = document.createElementNS(SVGNS, 'rect');
  const pad = 3;
  r.setAttribute('x', box.x0 - pad); r.setAttribute('y', box.y0 - pad);
  r.setAttribute('width', box.x1 - box.x0 + 2 * pad); r.setAttribute('height', box.y1 - box.y0 + 2 * pad);
  r.setAttribute('class', 'sel');
  r.setAttribute('vector-effect', 'non-scaling-stroke');
  return r;
}
function deleteSelection() {
  if (!sel) return;
  const { n, temp, set } = sel;
  const st = storeOf(temp), before = st[n] || [];
  const after = before.filter((s) => !set.has(s));
  sel = null; els.selBar.hidden = true;
  st[n] = after;
  refreshPage(n);
  pushUndo({ temp, changes: [{ n, before, after }] });
}
els.selDelete.onclick = deleteSelection;
els.selClose.onclick = clearSelection;
document.addEventListener('keydown', (e) => {
  if (sel && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); deleteSelection(); }
  else if (sel && e.key === 'Escape') clearSelection();
});

/* ---------- Annuler / rétablir ----------
   Une entrée : { temp, changes: [{ n: page, before: [traits], after: [traits] }] }
   En mode temporaire, annuler ne concerne que les traits temporaires. */
function pushUndo(entry) {
  const h = histOf(entry.temp);
  h.undo.push(entry);
  if (h.undo.length > 300) h.undo.shift();
  h.redo = [];
  if (!entry.temp) { annot.dirty = true; annotSaveSoon(); markFileDirty(); }
  updateUndoButtons();
}
function applyChanges(entry, which) {
  clearSelection();
  const st = storeOf(entry.temp);
  for (const ch of entry.changes) { st[ch.n] = ch[which]; refreshPage(ch.n); }
  if (!entry.temp) { annot.dirty = true; annotSaveSoon(); markFileDirty(); }
  updateUndoButtons();
}
function undo() {
  const h = histOf(annot.temp), entry = h.undo.pop();
  if (!entry) return;
  h.redo.push(entry);
  applyChanges(entry, 'before');
  showChangedPage(entry.changes);
}
function redo() {
  const h = histOf(annot.temp), entry = h.redo.pop();
  if (!entry) return;
  h.undo.push(entry);
  applyChanges(entry, 'after');
  showChangedPage(entry.changes);
}
// Si le trait annulé est sur une autre page, on y retourne
function showChangedPage(changes) {
  const n = changes[0].n;
  if (state.units[state.u] && !state.units[state.u].includes(n)) goToPage(n);
}
function updateUndoButtons() {
  const h = histOf(annot.temp);
  els.btnUndo.disabled = !h.undo.length;
  els.btnRedo.disabled = !h.redo.length;
  els.btnUndoFloat.classList.toggle('show', h.undo.length > 0);
}

/* ---------- Mode temporaire ---------- */
function setTempMode(on) {
  clearSelection();
  annot.temp = on;
  document.body.classList.toggle('temp-mode', on);
  els.annotTemp.checked = on;
  updateUndoButtons();
}
// Demande quoi faire des annotations temporaires. Renvoie 'keep', 'erase' ou 'cancel'.
async function resolveTemp(allowCancel = true) {
  if (!hasTemp()) return 'erase';
  const buttons = [{ label: 'Effacer', value: 'erase' }, { label: 'Garder', value: 'keep', primary: true }];
  if (allowCancel) buttons.unshift({ label: 'Annuler', value: 'cancel', subtle: true });
  const r = await ask('Annotations temporaires',
    'Voulez-vous garder les annotations faites en mode temporaire (elles seront enregistrées), ou les effacer ?', buttons);
  if (r === 'cancel') return r;
  if (r === 'keep') {          // elles rejoignent les annotations enregistrées (annulable)
    const changes = Object.entries(annot.tmp).filter(([, l]) => l.length).map(([n, l]) => {
      const before = annot.strokes[n] || [];
      return { n: +n, before, after: [...before, ...l] };
    });
    for (const ch of changes) annot.strokes[ch.n] = ch.after;
    pushUndo({ temp: false, changes });
  }
  annot.tmp = {};
  annot.tmpHist = { undo: [], redo: [] };
  document.querySelectorAll('svg.annot g[data-page]').forEach((g) => drawPageGroup(g, +g.dataset.page));
  updateUndoButtons();
  return r;
}
els.annotTemp.addEventListener('change', async () => {
  if (els.annotTemp.checked) { setTempMode(true); toast('Mode temporaire : rien ne sera enregistré', 2000); return; }
  els.annotTemp.checked = true;                 // reste coché tant que l'utilisateur n'a pas répondu
  const r = await resolveTemp(true);
  if (r !== 'cancel') setTempMode(false);
});

/* ---------- Boîte de dialogue ---------- */
let askCurrent = null;
function closeAsk(value) {           // ferme la boîte de dialogue sans réponse de l'utilisateur
  if (!askCurrent) return;
  const r = askCurrent; askCurrent = null;
  els.dialog.hidden = true; r(value);
}
function ask(title, text, buttons) {
  return new Promise((resolve) => {
    askCurrent = resolve;
    els.dialogTitle.textContent = title;
    els.dialogText.textContent = text;
    els.dialogButtons.replaceChildren(...buttons.map((b) => {
      const el = document.createElement('button');
      el.textContent = b.label;
      el.className = b.primary ? 'primary-btn' : b.subtle ? 'subtle-btn' : '';
      el.onclick = () => { askCurrent = null; els.dialog.hidden = true; resolve(b.value); };
      return el;
    }));
    els.dialog.hidden = false;
  });
}

els.btnUndo.onclick = undo;
els.btnRedo.onclick = redo;
els.btnUndoFloat.onclick = undo;
document.addEventListener('keydown', (e) => {
  if (els.reader.hidden || !(e.ctrlKey || e.metaKey)) return;
  if (e.key === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
  else if (e.key === 'y' || (e.key === 'Z' && e.shiftKey)) { e.preventDefault(); redo(); }
});

/* ---------- Panneau des outils ---------- */
function closePanels() {
  els.annotPanel.hidden = true;
  els.spreadMenu.hidden = true;
}
els.btnPen.onclick = (e) => {
  e.stopPropagation();
  const open = els.annotPanel.hidden;
  closePanels();
  if (open) { buildPanel(); els.annotPanel.hidden = false; }
};
document.addEventListener('pointerdown', (e) => {
  if (!els.annotPanel.hidden && !els.annotPanel.contains(e.target) && !els.btnPen.contains(e.target)) els.annotPanel.hidden = true;
}, true);

function buildPanel() {
  const tool = annot.tool, st = annot.settings[tool];
  els.annotPanel.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === tool));
  // couleurs
  els.annotColors.replaceChildren(...(COLORS[tool] || []).map(([col, name]) => {
    const b = document.createElement('button');
    b.className = 'swatch' + (st.color === col ? ' on' : '');
    b.style.background = col;
    b.title = name; b.setAttribute('aria-label', name);
    b.onclick = () => { st.color = col; saveToolSettings(); buildPanel(); };
    return b;
  }));
  els.annotColors.hidden = !COLORS[tool];
  // épaisseur
  const wr = WIDTHS[tool];
  Object.assign(els.annotWidth, { min: wr.min, max: wr.max, step: wr.step });
  els.annotWidth.value = st.width;
  // transparence (0 % = opaque)
  els.opacityRow.hidden = tool === 'eraser';
  if (st.opacity != null) els.annotOpacity.value = Math.round((1 - st.opacity) * 100);
  els.annotWidthLabel.textContent = tool === 'eraser' ? 'Taille de la gomme' : 'Épaisseur';
  els.fhRow.hidden = tool !== 'pen';
  els.annotFh.checked = !!annot.settings.pen.fh;
  updatePreview();
}
function updatePreview() {
  const tool = annot.tool, st = annot.settings[tool];
  const c = state.slots[1] && state.slots[1].firstChild;
  const scale = (c && c._parts ? c._parts[0].s : 1.4);        // taille réelle à l'écran (zoom 1)
  const path = els.annotPreview.querySelector(':scope > path');
  const dot = els.annotPreview.querySelector('circle');
  path.setAttribute('display', tool === 'eraser' ? 'none' : 'inline');
  dot.setAttribute('display', tool === 'eraser' ? 'inline' : 'none');
  if (tool === 'eraser') { dot.setAttribute('r', Math.max(2, st.width * scale / 2)); return; }
  if (tool === 'pen' && st.fh) {     // aperçu du trait manuscrit, pression simulée qui varie
    const pts = [];
    for (let i = 0; i <= 60; i++) {
      const x = 14 + i * 3.53, y = 26 - 10 * Math.sin(i / 9) + 4 * Math.sin(i / 3);
      pts.push(x, y);
    }
    const q = pts.filter((_, i) => i % 2 === 0).map((_, i) => 0.25 + 0.6 * Math.abs(Math.sin(i / 14)));
    const d = strokeD({ p: pts, q, w: Math.max(0.5, st.width * scale) });
    path.setAttribute('d', d);
    path.setAttribute('fill', st.color); path.setAttribute('fill-opacity', st.opacity);
    path.setAttribute('stroke', 'none');
  } else {
    path.setAttribute('d', 'M14 30 C 60 6, 100 44, 140 24 S 210 14, 226 22');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', st.color);
    path.setAttribute('stroke-width', Math.max(0.5, st.width * scale));
    path.setAttribute('stroke-opacity', st.opacity);
  }
  path.setAttribute('class', tool === 'hl' ? 'hl' : '');
  updatePenButton();
}
function updatePenButton() {
  const st = annot.settings[annot.tool];
  els.penDot.style.background = annot.tool === 'eraser' ? 'transparent' : st.color;
  els.penDot.classList.toggle('eraser', annot.tool === 'eraser');
}
els.annotPanel.querySelectorAll('[data-tool]').forEach((b) => {
  b.onclick = () => { annot.tool = b.dataset.tool; saveToolSettings(); buildPanel(); updatePenButton(); };
});
els.annotWidth.addEventListener('input', () => {
  annot.settings[annot.tool].width = +els.annotWidth.value; saveToolSettings(); updatePreview();
});
els.annotFh.addEventListener('change', () => {
  annot.settings.pen.fh = els.annotFh.checked; saveToolSettings(); updatePreview();
});
els.annotOpacity.addEventListener('input', () => {
  annot.settings[annot.tool].opacity = 1 - els.annotOpacity.value / 100; saveToolSettings(); updatePreview();
});
updatePenButton();
updateUndoButtons();

/* =====================================================================
   Export : copie du PDF avec les annotations intégrées (pdf-lib)
   ===================================================================== */
let pdfLibPromise = null;
const loadPdfLib = () => (pdfLibPromise ||= import('./lib/pdf-lib.esm.min.js'));

function hexToRgb(PDFLib, hex) {
  const v = parseInt(hex.slice(1), 16);
  return PDFLib.rgb(((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255);
}

// Construit le PDF annoté pour les pages demandées (numéros 1..N, dans l'ordre)
/* Sources de pages : 'cur' = la partition ouverte ; les autres = PDF ajoutés dans la vue miniatures.
   Un élément = { src, page } (page numérotée à partir de 1 dans sa source). */
const sources = new Map();    // clé -> { pdf (pdf.js), bytes, name, annots }
function sourcePdfJs(key) { return key === 'cur' ? state.pdf : sources.get(key).pdf; }
async function sourceBytes(key) {
  if (key === 'cur') return (await db.get('files', state.meta.id)).arrayBuffer();
  return sources.get(key).bytes.slice(0);
}
function strokesOf(it, kind) {
  if (it.src === 'cur') return (kind === 'saved' ? annot.strokes : annot.tmp)[it.page] || [];
  return kind === 'saved' ? sources.get(it.src).annots[it.page] || [] : [];
}

// Construit un PDF avec les pages demandées, dans l'ordre.
// bake = true : annotations dessinées dans le PDF (export) ; sinon elles sont renvoyées à part (réorganisation)
async function buildFromItems(items, { bake = true, saved = true, temp = true } = {}) {
  const PDFLib = await loadPdfLib();
  const srcDocs = new Map();
  const loadSrc = async (key) => {
    if (!srcDocs.has(key)) srcDocs.set(key, await PDFLib.PDFDocument.load(await sourceBytes(key), { ignoreEncryption: true }));
    return srcDocs.get(key);
  };
  const allCur = items.length === state.numPages && items.every((it, i) => it.src === 'cur' && it.page === i + 1);
  let out, outPages;
  if (allCur) { out = await loadSrc('cur'); outPages = out.getPages(); }
  else {
    out = await PDFLib.PDFDocument.create();
    const copied = new Map();          // une seule copie par source (ressources partagées non dupliquées)
    for (const key of new Set(items.map((it) => it.src))) {
      const idx = [...new Set(items.filter((it) => it.src === key).map((it) => it.page - 1))];
      const pgs = await out.copyPages(await loadSrc(key), idx);
      idx.forEach((k, i) => copied.set(`${key}:${k}`, pgs[i]));
    }
    outPages = items.map((it) => {
      const pg = copied.get(`${it.src}:${it.page - 1}`);
      out.addPage(pg);
      return pg;
    });
  }
  const newSaved = {}, newTmp = {};
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const sv = strokesOf(it, 'saved'), tp = strokesOf(it, 'tmp');
    if (!bake) { if (sv.length) newSaved[i + 1] = sv; if (tp.length) newTmp[i + 1] = tp; continue; }
    const strokes = [...(saved ? sv : []), ...(temp ? tp : [])];
    if (!strokes.length) continue;
    const vp = (await sourcePdfJs(it.src).getPage(it.page)).getViewport({ scale: 1 });
    const page = outPages[i];
    // Isole le contenu d'origine (q … Q) pour que nos traits ne soient pas décalés
    page.node.normalize();
    const start = out.context.register(out.context.contentStream([PDFLib.pushGraphicsState()]));
    const end = out.context.register(out.context.contentStream([PDFLib.popGraphicsState()]));
    page.node.wrapContentStreams(start, end);
    for (const st of strokes) drawStrokeOnPdf(PDFLib, page, vp, st);
  }
  return { bytes: await out.save(), saved: newSaved, tmp: newTmp };
}
async function buildAnnotatedPdf(pages, opts = { saved: true, temp: true }) {
  return (await buildFromItems(pages.map((n) => ({ src: 'cur', page: n })), opts)).bytes;
}

// Coordonnées de l'écran (page à l'échelle 1) -> coordonnées PDF (tient compte de la rotation)
function toSvgPdf(vp, x, y) {
  const [px, py] = vp.convertToPdfPoint(x, y);
  return `${fmt(px)} ${fmt(-py)}`;     // drawSvgPath inverse l'axe vertical
}
function drawStrokeOnPdf(PDFLib, page, vp, s) {
  const color = hexToRgb(PDFLib, s.c);
  const blendMode = s.t === 'hl' ? PDFLib.BlendMode.Multiply : undefined;
  if (s.q) {                                     // trait manuscrit : contour rempli
    const pts = freehandOutline(s, true);
    if (pts.length < 3) return;
    let d = `M${toSvgPdf(vp, pts[0][0], pts[0][1])}`;
    for (let i = 1; i < pts.length; i++) d += ` L${toSvgPdf(vp, pts[i][0], pts[i][1])}`;
    page.drawSvgPath(d + ' Z', { x: 0, y: 0, color, opacity: s.o, borderWidth: 0, blendMode });
  } else {
    let d = `M${toSvgPdf(vp, s.p[0], s.p[1])}`;
    for (let i = 2; i < s.p.length; i += 2) d += ` L${toSvgPdf(vp, s.p[i], s.p[i + 1])}`;
    page.drawSvgPath(d, {
      x: 0, y: 0, borderColor: color, borderWidth: s.w, borderOpacity: s.o,
      borderLineCap: PDFLib.LineCapStyle.Round, blendMode,
    });
  }
}

/* ---------- Titre de la partition : texte du PDF, sinon reconnaissance (OCR) ---------- */
const cleanTitle = (t) => t.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/[^\p{L}\p{N}\s'’\-,.!&()]/gu, ' ')
  .replace(/\s+/g, ' ').replace(/^[\s.,\-]+|[\s.,\-]+$/g, '').slice(0, 80);
const NUMBER_RE = /^(?:n[°o.]?\s*)?(\d{1,4})\s*[.)\-]?$/i;

// Choisit parmi des lignes { text, size } : le titre (texte le plus gros), sinon un numéro
function pickTitle(lines) {
  let title = null, number = null;
  for (const l of lines.sort((a, b) => b.size - a.size)) {
    const t = l.text.trim();
    const num = t.match(NUMBER_RE);
    if (num) { if (!number) number = num[1]; continue; }
    const letters = (t.match(/\p{L}/gu) || []).length;
    if (letters >= 3 && letters / t.replace(/\s/g, '').length > 0.6) {
      if (!title) title = cleanTitle(t.replace(/^(?:n[°o.]?\s*)?\d{1,4}\s*[.)\-]?\s*(?=\p{L})/iu, ''));   // « 12. Ave verum » ou « 12 Ave verum » -> « Ave verum »
    }
    if (title) break;
  }
  return title || number || null;
}

async function titleFromText(n, pdf = state.pdf) {
  const page = await pdf.getPage(n);
  const vp = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  const rows = [];
  for (const it of tc.items) {
    if (!it.str || !it.str.trim()) continue;
    const size = Math.hypot(it.transform[2], it.transform[3]);
    const [, y] = vp.convertToViewportPoint(it.transform[4], it.transform[5]);
    if (y > vp.height * 0.4) continue;                 // titre : en haut de la page
    let row = rows.find((r) => Math.abs(r.y - y) < size * 0.6 && Math.abs(r.size - size) < size * 0.25);
    if (!row) rows.push(row = { y, size, parts: [] });
    row.parts.push([it.transform[4], it.str]);
  }
  if (!tc.items.some((it) => it.str && it.str.trim())) return undefined;   // pas de texte : scan
  return pickTitle(rows.map((r) => ({ size: r.size, text: r.parts.sort((a, b) => a[0] - b[0]).map((p) => p[1]).join(' ') })));
}

let ocrWorker = null, ocrIdle = 0;
async function getOcrWorker() {
  clearTimeout(ocrIdle);
  if (!ocrWorker) {
    const { default: Tesseract } = await import('./lib/tesseract/tesseract.esm.min.js');
    const base = new URL('./lib/tesseract/', location.href).href;
    ocrWorker = Tesseract.createWorker('fra', 1, {
      workerPath: base + 'worker.min.js', corePath: base, langPath: base + 'lang',
      workerBlobURL: false, gzip: true, cacheMethod: 'none',
    });
  }
  const w = await ocrWorker;
  ocrIdle = setTimeout(() => { w.terminate(); ocrWorker = null; }, 60000);   // libère la mémoire
  return w;
}

async function titleFromOcr(n, pdf = state.pdf) {
  const page = await pdf.getPage(n);
  const base = page.getViewport({ scale: 1 });
  const scale = 1600 / base.width;
  const vp = page.getViewport({ scale });
  const c = document.createElement('canvas');
  c.width = Math.round(vp.width); c.height = Math.round(vp.height * 0.4);    // haut de la page seulement
  const ctx = c.getContext('2d', { alpha: false });
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  const w = await getOcrWorker();
  const { data } = await w.recognize(c, {}, { blocks: true, text: false });
  const lines = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs) for (const l of p.lines) {
    const words = l.words.filter((wd) => wd.confidence >= 55);
    if (!words.length) continue;
    const hs = words.map((wd) => wd.bbox.y1 - wd.bbox.y0).sort((a, b) => a - b);
    lines.push({ text: words.map((wd) => wd.text).join(' '), size: hs[Math.floor(hs.length / 2)] });
  }
  return pickTitle(lines);
}

async function detectTitle(n, pdf = state.pdf) {
  try {
    const t = await titleFromText(n, pdf);
    if (t !== undefined) return t;            // PDF avec du texte (même si aucun titre trouvé)
    return await titleFromOcr(n, pdf);
  } catch (e) { console.warn('titre', e); return null; }
}

// Télécharge à l'avance les fichiers de reconnaissance, pour qu'elle marche hors ligne
function prefetchOcr() {
  if (!navigator.onLine) return;
  const simd = WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
  const files = ['tesseract.esm.min.js', 'worker.min.js', 'lang/fra.traineddata.gz',
    simd ? 'tesseract-core-simd-lstm.wasm.js' : 'tesseract-core-lstm.wasm.js', '../pdf-lib.esm.min.js'];
  for (const f of files) fetch('./lib/tesseract/' + f).catch(() => {});
}
if (!NATIVE) setTimeout(() => (window.requestIdleCallback || setTimeout)(prefetchOcr), 8000);

/* ---------- Enregistrer / partager ---------- */
const canPickDir = 'showDirectoryPicker' in window;

async function getSaveDir(forcePick) {
  let dir = forcePick ? null : await db.get('kv', 'saveDir').catch(() => null);
  if (dir) {
    let perm = await dir.queryPermission({ mode: 'readwrite' });
    if (perm !== 'granted') perm = await dir.requestPermission({ mode: 'readwrite' });
    if (perm !== 'granted') dir = null;
  }
  if (!dir) {
    dir = await window.showDirectoryPicker({ id: 'lutrin-export', mode: 'readwrite' });
    await db.put('kv', dir, 'saveDir');
  }
  return dir;
}
async function showSaveDirName() {
  if (!canPickDir) { els.exportDir.textContent = 'Téléchargements'; els.exportChangeDir.hidden = true; return; }
  const dir = await db.get('kv', 'saveDir').catch(() => null);
  els.exportDir.textContent = dir ? dir.name : 'à choisir au premier enregistrement';
}

const pdfName = () => {
  const base = cleanTitle(els.exportName.value) || 'partition';
  return base.replace(/\.pdf$/i, '') + '.pdf';
};

let exportJob = null;   // { items: [{ src, page }] }
async function openExport(items, defaultName) {
  closePanels();
  exportJob = { items, typed: false };
  // Choix des annotations à intégrer (les temporaires ne sont jamais enregistrées dans votre partition)
  els.expSaved.checked = true; els.expTemp.checked = true;
  els.expSavedRow.hidden = !items.some((it) => strokesOf(it, 'saved').length);
  els.expTempRow.hidden = !items.some((it) => strokesOf(it, 'tmp').length);
  const whole = items.length === state.numPages && items.every((it, i) => it.src === 'cur' && it.page === i + 1);
  els.exportTitle.textContent = whole ? 'Enregistrer une copie annotée' : `Enregistrer ${items.length} page${items.length > 1 ? 's' : ''}`;
  els.exportName.value = defaultName;
  els.exportStatus.textContent = 'Recherche du titre sur la première page…';
  els.exportDialog.hidden = false;
  showSaveDirName();
  const job = exportJob;
  const title = await detectTitle(items[0].page, sourcePdfJs(items[0].src));
  if (exportJob !== job) return;
  if (title && !job.typed) els.exportName.value = title;
  els.exportStatus.textContent = title ? 'Nom proposé d\'après la première page. Vous pouvez le modifier.'
    : 'Aucun titre trouvé : nom du fichier d\'origine. Vous pouvez le modifier.';
}
els.exportName.addEventListener('input', () => { if (exportJob) exportJob.typed = true; });
els.exportCancel.onclick = () => { exportJob = null; els.exportDialog.hidden = true; };
els.exportChangeDir.onclick = async () => {
  try { await getSaveDir(true); showSaveDirName(); } catch (_) { /* choix annulé */ }
};

async function exportFile() {
  els.exportStatus.textContent = 'Préparation du PDF…';
  const { bytes } = await buildFromItems(exportJob.items, { saved: els.expSaved.checked, temp: els.expTemp.checked });
  return new File([bytes], pdfName(), { type: 'application/pdf' });
}

els.exportSave.onclick = async () => {
  const job = exportJob;
  if (!job) return;
  try {
    if (!canPickDir) {                        // pas d'accès aux dossiers : téléchargement simple
      const file = await exportFile();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(file); a.download = file.name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      els.exportDialog.hidden = true; toast('Enregistré dans Téléchargements', 2500);
      if (!els.pagesView.hidden) navBack();
      return;
    }
    const dir = await getSaveDir(false);      // avant tout calcul : le toucher autorise le choix du dossier
    const name = pdfName();
    let exists = false;
    try { await dir.getFileHandle(name); exists = true; } catch (_) {}
    if (exists) {
      els.exportDialog.hidden = true;
      const r = await ask('Fichier existant', `« ${name} » existe déjà dans « ${dir.name} ». Le remplacer ?`,
        [{ label: 'Annuler', value: 'no', subtle: true }, { label: 'Remplacer', value: 'yes', primary: true }]);
      if (r !== 'yes') { els.exportDialog.hidden = false; return; }
      els.exportDialog.hidden = false;
    }
    const file = await exportFile();
    const fh = await dir.getFileHandle(name, { create: true });
    const wr = await fh.createWritable();
    await wr.write(file); await wr.close();
    exportJob = null; els.exportDialog.hidden = true;
    toast(`Enregistré dans « ${dir.name} »`, 2500);
    if (!els.pagesView.hidden) navBack();
  } catch (e) {
    if (e && e.name === 'AbortError') { els.exportStatus.textContent = 'Choix du dossier annulé.'; return; }
    console.error(e);
    els.exportStatus.textContent = 'Échec de l\'enregistrement : ' + (e.message || e);
  }
};

els.exportShare.onclick = async () => {
  if (!exportJob) return;
  try {
    const file = await exportFile();
    if (!navigator.canShare || !navigator.canShare({ files: [file] })) {
      els.exportStatus.textContent = 'Le partage n\'est pas disponible sur cet appareil.'; return;
    }
    // Le titre sert d'objet au mail : sans « .pdf » (le fichier joint garde son extension)
    await navigator.share({ files: [file], title: file.name.replace(/\.pdf$/i, '') });
    exportJob = null; els.exportDialog.hidden = true;
    if (!els.pagesView.hidden) navBack();
  } catch (e) {
    if (e && e.name === 'AbortError') { els.exportStatus.textContent = ''; return; }
    console.error(e);
    els.exportStatus.textContent = 'Échec du partage : ' + (e.message || e);
  }
};

// Accès pour les tests automatiques
window.__lutrin = {
  buildAnnotatedPdf, buildFromItems, detectTitle,
  simulateSave: async () => {      // comme « Sauvegarder », sans le sélecteur de fichier
    const b = await buildPdfWithInk();
    state.meta.savedHash = await fingerprint(b); state.meta.fileDirty = false;
    await db.put('meta', state.meta); updateSaveButton();
    return b;
  },
};

els.btnExport.onclick = () => {
  if (!state.pdf) return;
  openExport(Array.from({ length: state.numPages }, (_, i) => ({ src: 'cur', page: i + 1 })), state.meta.name.replace(/\.pdf$/i, ''));
};

/* =====================================================================
   Vue d'ensemble des pages : extraction, réorganisation, ajout de PDF
   - toucher une page : la cocher
   - appui long + glisser : déplacer la page (ou toutes les pages cochées)
   - « + » : ajouter les pages d'autres PDF
   Les changements ne sont appliqués à la partition qu'après « Enregistrer ».
   ===================================================================== */
const pv = { items: [], chosen: new Set(), observer: null, queue: [], busy: false, token: 0, modified: false, nextKey: 0, suppressClick: false };

function openPagesView() {
  if (!state.pdf) return;
  closePanels();
  clearSelection();
  resetDraft();
  els.pagesView.hidden = false;
  navPush({ pages: true }, '');          // « retour » ferme la vue
  const cur = els.pagesGrid.querySelector(`.thumb[data-key="${state.page}"]`);
  if (cur) cur.scrollIntoView({ block: 'center' });
}

// (Re)part de la partition telle qu'elle est enregistrée
function resetDraft() {
  sources.clear();
  pv.chosen = new Set();
  pv.items = Array.from({ length: state.numPages }, (_, i) => ({ key: String(i + 1), src: 'cur', page: i + 1 }));
  pv.nextKey = state.numPages + 1;
  pv.token++;
  pv.queue = [];
  if (pv.observer) pv.observer.disconnect();
  pv.observer = new IntersectionObserver((entries) => {
    for (const en of entries) if (en.isIntersecting) { queueThumb(en.target); pv.observer.unobserve(en.target); }
  }, { root: els.pagesGrid, rootMargin: '400px' });
  els.pagesGrid.replaceChildren(...pv.items.map(makeCard));
  renumber();
  setModified(false);
  updatePagesBar();
  db.get('kv', 'backup:' + state.meta.id).then((b) => { els.pagesRestore.hidden = !b; }).catch(() => {});
}

function closePagesView() {
  els.pagesView.hidden = true;
  pv.token++;
  if (pv.observer) pv.observer.disconnect();
  els.pagesGrid.replaceChildren();
  sources.clear();
}

function makeCard(item) {
  const card = document.createElement('button');
  card.className = 'thumb';
  card.dataset.key = item.key;
  card.innerHTML = '<span class="paper"></span><span class="check"></span><span class="num"></span><span class="src"></span>';
  if (item.src !== 'cur') card.querySelector('.src').textContent = sources.get(item.src).name.replace(/\.pdf$/i, '') + ' · p. ' + item.page;
  card.onclick = () => {
    if (pv.suppressClick) { pv.suppressClick = false; return; }
    toggleThumb(item.key, card);
  };
  pv.observer.observe(card);
  return card;
}
function renumber() {
  const cards = new Map([...els.pagesGrid.children].map((c) => [c.dataset.key, c]));
  pv.items.forEach((it, i) => { const c = cards.get(it.key); if (c) c.querySelector('.num').textContent = i + 1; });
}
function toggleThumb(key, card) {
  if (pv.chosen.has(key)) pv.chosen.delete(key); else pv.chosen.add(key);
  card.classList.toggle('on', pv.chosen.has(key));
  updatePagesBar();
}
function updatePagesBar() {
  const k = pv.chosen.size;
  els.pagesCount.textContent = k ? (k === 1 ? '1 page cochée' : `${k} pages cochées`) : `${pv.items.length} pages`;
  els.pagesExtract.disabled = !k;
  els.pagesExtract.textContent = k ? `Extraire (${k})` : 'Extraire';
}
function setModified(on) {
  pv.modified = on;
  els.pagesChanges.hidden = !on;
}

els.pagesAll.onclick = () => {
  const all = pv.chosen.size < pv.items.length;
  pv.chosen = all ? new Set(pv.items.map((it) => it.key)) : new Set();
  els.pagesGrid.querySelectorAll('.thumb').forEach((c) => c.classList.toggle('on', all));
  updatePagesBar();
};
els.pagesClose.onclick = () => navBack();
els.pagesExtract.onclick = () => {
  const items = pv.items.filter((it) => pv.chosen.has(it.key)).map(({ src, page }) => ({ src, page }));
  if (!items.length) return;
  const base = state.meta.name.replace(/\.pdf$/i, '');
  const allCur = items.every((it) => it.src === 'cur');
  const label = !allCur ? 'extrait' : items.length === 1 ? `p${items[0].page}` : `p${items[0].page}-${items[items.length - 1].page}`;
  openExport(items, `${base} ${label}`);
};
els.btnPages.onclick = openPagesView;

/* ---------- Miniatures (dessinées une à une, avec les annotations) ---------- */
function queueThumb(card) { pv.queue.push(card); pumpThumbs(); }
async function pumpThumbs() {
  if (pv.busy) return;
  pv.busy = true;
  const token = pv.token;
  while (pv.queue.length && token === pv.token) {
    const card = pv.queue.shift();
    const item = pv.items.find((it) => it.key === card.dataset.key);
    if (!item) continue;
    try {
      const page = await sourcePdfJs(item.src).getPage(item.page);
      if (token !== pv.token) break;
      const base = page.getViewport({ scale: 1 });
      const paper = card.querySelector('.paper');
      const cssW = paper.clientWidth || 160;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const vp = page.getViewport({ scale: (cssW / base.width) * dpr });
      const c = document.createElement('canvas');
      c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      const ctx = c.getContext('2d', { alpha: false });
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      if (token !== pv.token) break;
      const svg = document.createElementNS(SVGNS, 'svg');
      svg.setAttribute('class', 'annot thumb-annot');
      svg.setAttribute('viewBox', `0 0 ${base.width} ${base.height}`);
      const g = document.createElementNS(SVGNS, 'g');
      g.replaceChildren(...strokesOf(item, 'saved').map((st) => strokeEl(st)), ...strokesOf(item, 'tmp').map((st) => strokeEl(st)));
      svg.append(g);
      paper.style.aspectRatio = `${base.width} / ${base.height}`;
      paper.replaceChildren(c, svg);
    } catch (e) { console.warn('miniature', item, e); }
  }
  pv.busy = false;
}

/* ---------- Glisser-déposer (appui long) ---------- */
let lp = null;      // appui en cours, avant le début du glissement
let drag = null;    // glissement en cours
const LONG_PRESS_MS = 450;

els.pagesGrid.addEventListener('contextmenu', (e) => e.preventDefault());
els.pagesGrid.addEventListener('pointerdown', (e) => {
  const card = e.target.closest('.thumb');
  if (!card || drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
  lp = { card, key: card.dataset.key, x0: e.clientX, y0: e.clientY, id: e.pointerId };
  lp.timer = setTimeout(() => startDrag(lp.x0, lp.y0), LONG_PRESS_MS);
});
els.pagesGrid.addEventListener('pointermove', (e) => {
  if (drag && e.pointerId === drag.id) { moveDrag(e.clientX, e.clientY); return; }
  if (lp && e.pointerId === lp.id && Math.hypot(e.clientX - lp.x0, e.clientY - lp.y0) > 10) cancelPress();
});
function endPress(e) {
  if (drag && e.pointerId === drag.id) { endDrag(e.type === 'pointerup'); return; }
  if (lp && e.pointerId === lp.id) cancelPress();
}
els.pagesGrid.addEventListener('pointerup', endPress);
els.pagesGrid.addEventListener('pointercancel', endPress);
// Pendant un glissement, la liste ne doit pas défiler sous le doigt
els.pagesGrid.addEventListener('touchmove', (e) => { if (drag) e.preventDefault(); }, { passive: false });

function cancelPress() { if (lp) clearTimeout(lp.timer); lp = null; }

function startDrag(x, y) {
  const press = lp;
  lp = null;
  if (!press) return;
  const keys = pv.chosen.has(press.key) && pv.chosen.size > 1
    ? pv.items.filter((it) => pv.chosen.has(it.key)).map((it) => it.key)   // toutes les pages cochées
    : [press.key];
  drag = { id: press.id, keys: new Set(keys), target: null, x, y, scroll: 0 };
  try { els.pagesGrid.setPointerCapture(press.id); } catch (_) {}
  if (navigator.vibrate) navigator.vibrate(25);
  pv.suppressClick = true;
  for (const c of els.pagesGrid.children) if (drag.keys.has(c.dataset.key)) c.classList.add('dragging');
  // « fantôme » qui suit le doigt
  const ghost = document.createElement('div');
  ghost.className = 'drag-ghost';
  const src = press.card.querySelector('.paper canvas');
  if (src) {
    const c = document.createElement('canvas');
    c.width = src.width; c.height = src.height;
    c.getContext('2d').drawImage(src, 0, 0);
    ghost.append(c);
  }
  if (keys.length > 1) { const b = document.createElement('span'); b.className = 'count'; b.textContent = keys.length; ghost.append(b); }
  document.body.append(ghost);
  drag.ghost = ghost;
  moveDrag(x, y);
  autoScroll();
}

function moveDrag(x, y) {
  drag.x = x; drag.y = y;
  drag.ghost.style.left = x + 'px'; drag.ghost.style.top = y + 'px';
  const r = els.pagesGrid.getBoundingClientRect();
  drag.scroll = y < r.top + 70 ? -12 : y > r.bottom - 70 ? 12 : 0;
  const el = document.elementFromPoint(x, y);
  const card = el && el.closest('.thumb');
  if (!card || drag.keys.has(card.dataset.key)) return;
  const cr = card.getBoundingClientRect();
  const after = x > cr.left + cr.width / 2;
  if (drag.target && drag.target.card !== card) drag.target.card.classList.remove('drop-before', 'drop-after');
  card.classList.toggle('drop-before', !after);
  card.classList.toggle('drop-after', after);
  drag.target = { card, key: card.dataset.key, after };
}

function autoScroll() {
  if (!drag) return;
  if (drag.scroll) { els.pagesGrid.scrollTop += drag.scroll; moveDrag(drag.x, drag.y); }
  requestAnimationFrame(autoScroll);
}

function endDrag(commit) {
  const d = drag;
  drag = null;
  d.ghost.remove();
  for (const c of els.pagesGrid.children) c.classList.remove('dragging', 'drop-before', 'drop-after');
  if (commit && d.target) moveItems(d.keys, d.target.key, d.target.after);
  setTimeout(() => { pv.suppressClick = false; }, 50);
}

function moveItems(keys, targetKey, after) {
  const moving = pv.items.filter((it) => keys.has(it.key));
  const rest = pv.items.filter((it) => !keys.has(it.key));
  const idx = rest.findIndex((it) => it.key === targetKey);
  if (idx < 0) return;
  const at = after ? idx + 1 : idx;
  const next = [...rest.slice(0, at), ...moving, ...rest.slice(at)];
  if (next.every((it, i) => it === pv.items[i])) return;     // rien n'a bougé
  pv.items = next;
  const cards = new Map([...els.pagesGrid.children].map((c) => [c.dataset.key, c]));
  for (const it of pv.items) els.pagesGrid.append(cards.get(it.key));   // déplace sans redessiner
  renumber();
  setModified(true);
}

/* ---------- Ajouter un PDF ---------- */
els.pagesAdd.onclick = () => { els.pagesAddInput.value = ''; els.pagesAddInput.click(); };
els.pagesAddInput.onchange = async () => {
  const files = [...els.pagesAddInput.files];
  let added = 0;
  for (const file of files) {
    try {
      const bytes = await file.arrayBuffer();
      const id = await fingerprint(bytes);
      const rec = await db.get('annots', id).catch(() => null);      // ses annotations, s'il est déjà dans Lutrin
      const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(bytes.slice(0)), standardFontDataUrl: './lib/standard_fonts/' }).promise;
      const key = 's' + pv.nextKey++;
      sources.set(key, { pdf, bytes, name: file.name, annots: (rec && rec.pages) || {} });
      const newItems = Array.from({ length: pdf.numPages }, (_, i) => ({ key: key + ':' + (i + 1), src: key, page: i + 1 }));
      pv.items.push(...newItems);
      els.pagesGrid.append(...newItems.map(makeCard));
      added += newItems.length;
    } catch (e) {
      console.error(e);
      await ask('Fichier illisible', `« ${file.name} » n'a pas pu être ajouté.`, [{ label: 'OK', value: 'ok', primary: true }]);
    }
  }
  if (!added) return;
  renumber();
  setModified(true);
  updatePagesBar();
  toast(added === 1 ? '1 page ajoutée à la fin' : `${added} pages ajoutées à la fin`, 2000);
  els.pagesGrid.lastElementChild.scrollIntoView({ block: 'end', behavior: 'smooth' });
};

/* ---------- Enregistrer les modifications dans la partition ---------- */
async function applyArrangement() {
  els.pagesApply.disabled = true;
  els.pagesApply.textContent = 'Enregistrement…';
  try {
    const items = pv.items.map(({ src, page }) => ({ src, page }));
    const { bytes, saved, tmp } = await buildFromItems(items, { bake: false });
    annotFlush();
    const old = state.meta, oldId = old.id;
    const oldBlob = await db.get('files', oldId);
    const newId = await fingerprint(bytes);
    // Version de secours (une seule est gardée)
    await db.put('kv', { meta: { ...old }, blob: oldBlob, annots: annot.strokes }, 'backup:' + newId);
    if (newId !== oldId) await db.del('kv', 'backup:' + oldId);
    const meta = { ...old, id: newId, numPages: items.length, lastPage: 1, lastOpened: Date.now(), fileDirty: true };
    const fileHandle = await db.get('kv', 'handle:' + oldId).catch(() => null);
    if (fileHandle && newId !== oldId) await db.put('kv', fileHandle, 'handle:' + newId);
    await db.put('files', new Blob([bytes], { type: 'application/pdf' }), newId);
    await db.put('annots', { pages: saved }, newId);
    await db.put('meta', meta);
    if (newId !== oldId) { await db.del('meta', oldId); await db.del('files', oldId); await db.del('annots', oldId); }
    // Rouvre la partition modifiée ; les annotations temporaires suivent leurs pages
    annot.docId = null;
    annot.tmp = {};
    annot.carryTmp = tmp;
    await openDocument(meta, bytes.buffer.slice(0));
    resetDraft();
    toast('Partition modifiée. La version précédente est conservée.', 2800);
  } catch (e) {
    console.error(e);
    await ask('Échec', 'Les modifications n\'ont pas pu être enregistrées : ' + (e.message || e), [{ label: 'OK', value: 'ok', primary: true }]);
  } finally {
    els.pagesApply.disabled = false;
    els.pagesApply.textContent = 'Enregistrer';
  }
}
els.pagesApply.onclick = applyArrangement;
els.pagesDiscard.onclick = () => resetDraft();

async function restoreBackup() {
  const b = await db.get('kv', 'backup:' + state.meta.id).catch(() => null);
  if (!b) return;
  const r = await ask('Version précédente',
    `Revenir à la version de « ${b.meta.name.replace(/\.pdf$/i, '')} » d'avant la dernière réorganisation ? Les annotations faites depuis seront perdues.`,
    [{ label: 'Annuler', value: 'no', subtle: true }, { label: 'Revenir', value: 'yes', primary: true }]);
  if (r !== 'yes') return;
  const curId = state.meta.id;
  annotFlush();
  await db.put('files', b.blob, b.meta.id);
  await db.put('annots', { pages: b.annots }, b.meta.id);
  await db.put('meta', { ...b.meta, lastOpened: Date.now() });
  if (b.meta.id !== curId) { await db.del('meta', curId); await db.del('files', curId); await db.del('annots', curId); }
  await db.del('kv', 'backup:' + curId);
  const fileHandle = await db.get('kv', 'handle:' + curId).catch(() => null);
  if (fileHandle && b.meta.id !== curId) await db.put('kv', fileHandle, 'handle:' + b.meta.id);
  annot.docId = null; annot.tmp = {};
  await openDocument(b.meta, await b.blob.arrayBuffer());
  resetDraft();
  toast('Version précédente restaurée', 2200);
}
els.pagesRestore.onclick = restoreBackup;

/* =====================================================================
   Sauvegarde dans le fichier PDF d'origine (comme Xodo)
   Les traits deviennent des annotations PDF standard « Ink », lisibles et
   modifiables dans Xodo, Acrobat… Chacune garde aussi le trait Lutrin exact
   (clé /LutrinStroke) : en rouvrant le fichier, Lutrin les rend modifiables.
   ===================================================================== */
const LUTRIN_NM = 'lutrin:';

// PDF propre (sans annotations Lutrin) + annotations Ink pour les traits enregistrés
async function buildPdfWithInk() {
  const src = await (await db.get('files', state.meta.id)).arrayBuffer();
  return buildInkPdf(src, annot.strokes, state.pdf);
}

// PDF d'origine + annotations « Ink » (traits Lutrin conservés dedans). strokesByPage : { n: [traits] }
async function buildInkPdf(src, strokesByPage, pdfjsDoc) {
  const PDFLib = await loadPdfLib();
  const { PDFName, PDFString, PDFArray } = PDFLib;
  const doc = await PDFLib.PDFDocument.load(src, { ignoreEncryption: true });
  const ctx = doc.context;
  const pages = doc.getPages();
  let k = 0;
  for (let i = 0; i < pages.length; i++) {
    const strokes = strokesByPage[i + 1] || [];
    if (!strokes.length) continue;
    const vp = (await pdfjsDoc.getPage(i + 1)).getViewport({ scale: 1 });
    const page = pages[i];
    let annots = page.node.lookup(PDFName.of('Annots'));
    if (!(annots instanceof PDFArray)) { annots = ctx.obj([]); page.node.set(PDFName.of('Annots'), annots); }
    for (const s of strokes) annots.push(ctx.register(inkAnnot(PDFLib, ctx, vp, s, `${LUTRIN_NM}${i + 1}:${k++}`)));
  }
  return doc.save({ useObjectStreams: false });   // annotations lisibles telles quelles (détection rapide à la réouverture)
}

function inkAnnot(PDFLib, ctx, vp, s, nm) {
  const { PDFName, PDFString } = PDFLib;
  const toPdf = (x, y) => vp.convertToPdfPoint(x, y);
  const pts = [];
  for (let i = 0; i < s.p.length; i += 2) pts.push(toPdf(s.p[i], s.p[i + 1]));
  const outline = s.q ? freehandOutline(s, true).map(([x, y]) => toPdf(x, y)) : null;
  const all = outline || pts;
  const m = s.w / 2 + 1;
  const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  const rect = [Math.min(...xs) - m, Math.min(...ys) - m, Math.max(...xs) + m, Math.max(...ys) + m].map((v) => Math.round(v * 100) / 100);
  const v = parseInt(s.c.slice(1), 16);
  const rgb = [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255].map((x) => Math.round(x * 1000) / 1000);
  // Apparence : ce que les lecteurs PDF affichent
  const f = (n) => (Math.round(n * 100) / 100).toString();
  let ops = 'q /GS0 gs ';
  if (outline && outline.length > 2) {
    ops += `${rgb.join(' ')} rg ${f(outline[0][0])} ${f(outline[0][1])} m `;
    for (let i = 1; i < outline.length; i++) ops += `${f(outline[i][0])} ${f(outline[i][1])} l `;
    ops += 'h f Q';
  } else {
    ops += `${rgb.join(' ')} RG ${f(s.w)} w 1 J 1 j ${f(pts[0][0])} ${f(pts[0][1])} m `;
    for (let i = 1; i < pts.length; i++) ops += `${f(pts[i][0])} ${f(pts[i][1])} l `;
    ops += 'S Q';
  }
  const gs = ctx.obj({ Type: 'ExtGState', CA: s.o, ca: s.o, BM: s.t === 'hl' ? 'Multiply' : 'Normal' });
  const ap = ctx.stream(ops, { Type: 'XObject', Subtype: 'Form', BBox: rect, Resources: { ExtGState: { GS0: gs } } });
  const apRef = ctx.register(ap);
  const dict = ctx.obj({
    Type: 'Annot', Subtype: 'Ink', Rect: rect, F: 4,
    InkList: [pts.flat().map((n) => Math.round(n * 100) / 100)],
    C: rgb, CA: s.o, BS: { W: s.w },
    AP: { N: apRef },
  });
  dict.set(PDFName.of('NM'), PDFString.of(nm));
  dict.set(PDFName.of('T'), PDFString.of('Lutrin'));
  dict.set(PDFName.of('LutrinStroke'), PDFLib.PDFHexString.fromText(JSON.stringify(s)));   // hexadécimal : aucun caractère à échapper
  return dict;
}

// Lit les annotations Lutrin d'un PDF : renvoie { pages, clean } (PDF sans elles), ou null s'il n'y en a pas
async function importLutrinAnnots(buf) {
  const head = new TextDecoder('latin1').decode(new Uint8Array(buf));
  if (!head.includes('LutrinStroke')) return null;            // test rapide, sans analyser le PDF
  const PDFLib = await loadPdfLib();
  const { PDFName, PDFArray } = PDFLib;
  const doc = await PDFLib.PDFDocument.load(buf.slice(0), { ignoreEncryption: true });
  const pages = {};
  let found = 0;
  doc.getPages().forEach((page, i) => {
    const annots = page.node.lookup(PDFName.of('Annots'));
    if (!(annots instanceof PDFArray)) return;
    const keep = [];
    for (let j = 0; j < annots.size(); j++) {
      const ref = annots.get(j);
      const a = page.doc.context.lookup(ref);
      const data = a && a.get && a.get(PDFName.of('LutrinStroke'));
      if (data) {
        try { (pages[i + 1] ||= []).push(JSON.parse(data.decodeText())); found++; } catch (_) {}
      } else keep.push(ref);
    }
    page.node.set(PDFName.of('Annots'), page.doc.context.obj(keep));
  });
  if (!found) return null;
  return { pages, clean: await doc.save() };
}

/* ---------- Bouton « Sauvegarder » ---------- */
function markFileDirty() {
  if (!state.meta || state.meta.fileDirty) return;
  state.meta.fileDirty = true;
  db.put('meta', state.meta);
  updateSaveButton();
}
function updateSaveButton() {
  els.btnSaveFile.classList.toggle('dirty', !!(state.meta && state.meta.fileDirty));
}

async function saveToFile() {
  if (!state.pdf) return;
  annotFlush();
  let handle = await db.get('kv', 'handle:' + state.meta.id).catch(() => null);
  let target = '';
  try {
    if (handle) {
      let perm = await handle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted' && handle._native === 'path') {
        // Autorisation unique d'Android : sans elle, Lutrin ne peut pas modifier le fichier d'origine
        const r = await ask('Autorisation unique',
          "Pour enregistrer directement dans le fichier d'origine, sans jamais vous demander où il est, Android demande une autorisation unique : « Accès à tous les fichiers ».\n\n" +
          "Touchez Autoriser, activez « Lutrin » dans la liste, puis revenez à Lutrin.",
          [{ label: 'Plus tard', value: 'no', subtle: true }, { label: 'Autoriser', value: 'yes', primary: true }]);
        if (r === 'yes') perm = await handle.requestPermission();
      } else if (perm !== 'granted') perm = await handle.requestPermission({ mode: 'readwrite' });
      if (perm !== 'granted') handle = null;
    }
    if (!handle && NATIVE) {
      // Android ne donne souvent que le droit de LIRE un fichier reçu par « Ouvrir avec » : on enregistre alors
      // dans le dossier d'enregistrement habituel, sous le même nom (la version précédente est remplacée).
      let dir = await db.get('kv', 'saveDir').catch(() => null);
      if (dir && (await dir.queryPermission()) !== 'granted') dir = null;
      if (!dir) {
        const r = await ask("Dossier de vos partitions",
          "Choisissez, une seule fois, le dossier où se trouvent vos partitions (par exemple « scan », celui synchronisé avec Drive). " +
          "Pour chaque partition, Lutrin retrouvera le fichier d'origine dans ce dossier (ou ses sous-dossiers) et le remplacera par la version annotée, puis ne vous le demandera plus.",
          [{ label: 'Annuler', value: 'no', subtle: true }, { label: 'Choisir le dossier', value: 'yes', primary: true }]);
        if (r !== 'yes') return;
        dir = await getSaveDir(true);
      }
      const fname = /\.pdf$/i.test(state.meta.name) ? state.meta.name : state.meta.name + '.pdf';
      // on cherche d'abord le fichier du même nom dans le dossier choisi et ses sous-dossiers : il est remplacé sur place
      const findIn = async (d, depth) => {
        try { return { dir: d, handle: await d.getFileHandle(fname) }; } catch (_) { /* pas ici */ }
        if (depth > 0 && d.subdirNames) {
          for (const n of await d.subdirNames()) {
            const r = await findIn(await d.getDirectoryHandle(n), depth - 1).catch(() => null);
            if (r) return r;
          }
        }
        return null;
      };
      const hit = await findIn(dir, 4);
      handle = hit ? hit.handle : await dir.getFileHandle(fname, { create: true });
      target = hit ? hit.dir.name : dir.name;
      await db.put('kv', handle, 'handle:' + state.meta.id).catch(() => {});      // la fois suivante : emplacement connu, aucune recherche
    } else if (!handle) {
      if (!('showOpenFilePicker' in window)) { toast('Sauvegarde dans le fichier non disponible sur cet appareil', 3000); return; }
      const r = await ask('Où est ce fichier ?',
        `Lutrin ne sait pas encore où se trouve « ${state.meta.name} ». Choisissez ce fichier PDF dans vos dossiers : Lutrin y enregistrera vos annotations (et s'en souviendra).`,
        [{ label: 'Annuler', value: 'no', subtle: true }, { label: 'Choisir le fichier', value: 'yes', primary: true }]);
      if (r !== 'yes') return;
      [handle] = await window.showOpenFilePicker({ id: 'lutrin-open', types: [{ description: 'Partition PDF', accept: { 'application/pdf': ['.pdf'] } }] });
      if ((await handle.requestPermission({ mode: 'readwrite' })) !== 'granted') throw new Error('Autorisation d\'écriture refusée');
      await db.put('kv', handle, 'handle:' + state.meta.id);
    }
    els.btnSaveFile.classList.add('busy');
    const bytes = await buildPdfWithInk();
    const w = await handle.createWritable();
    await w.write(bytes); await w.close();
    state.meta.savedHash = await fingerprint(bytes);
    state.meta.fileDirty = false;
    await db.put('meta', state.meta);
    updateSaveButton();
    toast(target ? `Annotations enregistrées dans « ${target} »` : `Annotations enregistrées dans « ${handle.name} »`, 2500);
  } catch (e) {
    if (e && e.name === 'AbortError') return;
    console.error(e);
    await ask('Échec de la sauvegarde', 'Le fichier n\'a pas pu être modifié : ' + (e.message || e) +
      '\nVos annotations restent enregistrées dans Lutrin.', [{ label: 'OK', value: 'ok', primary: true }]);
  } finally {
    els.btnSaveFile.classList.remove('busy');
  }
}
els.btnSaveFile.onclick = saveToFile;

/* ---------- Export de toute la bibliothèque (transfert vers la future application native) ----------
   Chaque partition est écrite en PDF AVEC ses annotations (traits Lutrin conservés), dans un dossier,
   avec un petit fichier d'index (dernière page lue, affichage 2 pages…). */
async function exportLibrary() {
  if (!('showDirectoryPicker' in window)) {
    await ask('Export impossible', "Ce navigateur ne peut pas écrire dans un dossier. Utilisez Chrome sur la tablette.", [{ label: 'OK', value: 'ok', primary: true }]);
    return;
  }
  let root;
  try { root = await window.showDirectoryPicker({ id: 'lutrin-export-biblio', mode: 'readwrite' }); }
  catch (e) { return; }                                       // choix annulé
  await exportLibraryTo(root);
}

async function exportLibraryTo(root) {
  const metas = (await db.all('meta')).sort((a, b) => b.lastOpened - a.lastOpened);
  if (!metas.length) { toast('Bibliothèque vide', 2000); return; }
  const dir = await root.getDirectoryHandle('Lutrin-bibliotheque', { create: true });
  const index = [], failed = [], used = new Set();
  els.libExport.disabled = true;
  const t0 = Date.now();
  for (let i = 0; i < metas.length; i++) {
    const m = metas[i];
    els.libExportStatus.textContent = `Export ${i + 1} / ${metas.length} : ${m.name}`;
    await new Promise((r) => setTimeout(r, 30));              // laisse l'écran se rafraîchir
    try {
      const blob = await db.get('files', m.id);
      if (!blob) throw new Error('fichier absent');
      const bytes = await blob.arrayBuffer();
      const rec = await db.get('annots', m.id).catch(() => null);
      const strokes = (rec && rec.pages) || {};
      const hasInk = Object.values(strokes).some((l) => l.length);
      let out = bytes;
      if (hasInk) {
        const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(bytes.slice(0)), standardFontDataUrl: './lib/standard_fonts/' }).promise;
        try { out = (await buildInkPdf(bytes, strokes, pdf)).buffer; } finally { pdf.destroy(); }
      }
      let base = (cleanTitle(m.name.replace(/\.pdf$/i, '')) || 'partition').slice(0, 90), name = base + '.pdf', n = 2;
      while (used.has(name.toLowerCase())) name = `${base} (${n++}).pdf`;
      used.add(name.toLowerCase());
      const fh = await dir.getFileHandle(name, { create: true });
      const w = await fh.createWritable();
      await w.write(out); await w.close();
      index.push({ file: name, name: m.name, lastPage: m.lastPage || 1, spread: m.spread || 'single', numPages: m.numPages || 0,
        lastOpened: m.lastOpened || 0, annotated: hasInk });
    } catch (e) {
      console.warn('export', m.name, e);
      failed.push(`${m.name} (${e.message || e})`);
    }
  }
  const fh = await dir.getFileHandle('lutrin-bibliotheque.json', { create: true });
  const w = await fh.createWritable();
  await w.write(JSON.stringify({ version: 1, date: Date.now(), partitions: index }, null, 1)); await w.close();
  els.libExport.disabled = false;
  els.libExportStatus.textContent = '';
  const sec = Math.round((Date.now() - t0) / 1000);
  await ask('Export terminé',
    `${index.length} partition${index.length > 1 ? 's' : ''} exportée${index.length > 1 ? 's' : ''} avec leurs annotations dans le dossier « Lutrin-bibliotheque » (${sec} s).` +
    (failed.length ? `\n\nNon exportées : ${failed.join(' ; ')}` : '') +
    "\n\nGardez ce dossier : la future application native pourra le réimporter d'un coup.",
    [{ label: 'OK', value: 'ok', primary: true }]);
}
els.libExport.onclick = exportLibrary;

// Import d'une bibliothèque exportée (dossier « Lutrin-bibliotheque » + lutrin-bibliotheque.json) : sert au passage de la version Chrome à l'application native
async function importLibraryFrom(root) {
  // cherche lutrin-bibliotheque.json dans le dossier choisi, puis dans ses sous-dossiers (3 niveaux)
  const find = async (d, depth) => {
    try { return { dir: d, file: await d.getFileHandle('lutrin-bibliotheque.json') }; } catch (_) { /* pas ici */ }
    if (depth > 0 && d.subdirNames) {
      for (const n of await d.subdirNames()) {
        const r = await find(await d.getDirectoryHandle(n), depth - 1).catch(() => null);
        if (r) return r;
      }
    }
    return null;
  };
  const found = await find(root, 3);
  if (!found) { await ask('Dossier non reconnu', `Je ne trouve pas « lutrin-bibliotheque.json » dans « ${root.name || 'ce dossier'} » ni dans ses sous-dossiers.\n\nL'avez-vous créé avec « Exporter toute la bibliothèque… » dans la version Chrome ? Choisissez alors le dossier « Lutrin-bibliotheque » (ou celui qui le contient).`, [{ label: 'OK', value: 'ok', primary: true }]); return; }
  const dir = found.dir, indexFile = found.file;
  let list;
  try { list = JSON.parse(await (await indexFile.getFile()).text()).partitions || []; }
  catch (e) { await ask('Index illisible', String(e.message || e), [{ label: 'OK', value: 'ok', primary: true }]); return; }
  let added = 0, already = 0; const failed = [];
  els.libImport.disabled = true;
  for (let i = 0; i < list.length; i++) {
    const it = list[i];
    els.libExportStatus.textContent = `Import ${i + 1} / ${list.length} : ${it.name}`;
    await new Promise((r) => setTimeout(r, 30));
    try {
      const file = await (await dir.getFileHandle(it.file)).getFile();
      let buf = await file.arrayBuffer();
      const fp = await fingerprint(buf);
      if (await db.get('meta', fp) || (await db.all('meta')).some((m) => m.savedHash === fp)) { already++; continue; }
      const imported = await importLutrinAnnots(buf).catch(() => null);
      const meta = { id: fp, name: it.name || it.file, lastPage: it.lastPage || 1, lastOpened: it.lastOpened || 0 };
      if (it.spread) meta.spread = it.spread;
      if (it.numPages) meta.numPages = it.numPages;
      if (imported) {
        meta.savedHash = fp;
        buf = imported.clean.buffer.slice(imported.clean.byteOffset, imported.clean.byteOffset + imported.clean.byteLength);
        await db.put('annots', { pages: imported.pages }, fp);
        await db.put('files', new Blob([buf], { type: 'application/pdf' }), fp);
      } else await db.put('files', new Blob([buf], { type: 'application/pdf' }), fp);
      await db.put('meta', meta);
      added++;
    } catch (e) { console.warn('import', it.name, e); failed.push(`${it.name} (${e.message || e})`); }
  }
  els.libImport.disabled = false;
  els.libExportStatus.textContent = '';
  await ask('Import terminé', `${added} partition${added > 1 ? 's' : ''} ajoutée${added > 1 ? 's' : ''}` + (already ? `, ${already} déjà présente${already > 1 ? 's' : ''}` : '') + '.' +
    (failed.length ? `\n\nNon importées : ${failed.join(' ; ')}` : ''), [{ label: 'OK', value: 'ok', primary: true }]);
  await refreshLibrary();
}
if (NATIVE) {
  els.libImport.hidden = false;
  els.libImport.onclick = async () => {
    let root; try { root = await window.showDirectoryPicker({ id: 'lutrin-import-biblio', mode: 'read' }); } catch (e) { return; }
    await importLibraryFrom(root);
  };
}
window.__lutrinLib = { exportLibraryTo, importLibraryFrom, db };

/* =====================================================================
   PDF reçus de l'extérieur
   ===================================================================== */
// « Ouvrir avec → Lutrin » (si Chrome le permet sur cet appareil)
let launchQueueDelivered = false;
if ('launchQueue' in window) {
  window.launchQueue.setConsumer(async (params) => {
    const handle = params.files && params.files[0];
    // (interrupteur réservé aux tests automatiques : ignore la méthode de Chrome pour vérifier le serveur local)
    let ignore = false; try { ignore = localStorage.getItem('lutrin.test.nolq') === '1'; } catch (_) {}
    if (handle && !ignore) { launchQueueDelivered = true; window.__lutrinSource = 'Chrome (launchQueue)'; openFile(await handle.getFile(), undefined, handle); }
  });
}

// PDF remis par l'application Android Lutrin via un petit serveur local (127.0.0.1, sans Internet).
// Indispensable hors connexion : Chrome ne transmet lui-même le fichier qu'après avoir vérifié
// l'application sur Internet, ce qui échoue sans réseau (ex. juste après l'allumage de la tablette).
// Permission « appareils / réseau local » de Chrome (nom variable selon la version)
async function localPermission() {
  for (const name of ['loopback-network', 'local-network-access']) {
    try { return { name, state: (await navigator.permissions.query({ name })).state }; } catch (_) { /* nom inconnu */ }
  }
  return { name: '', state: 'inconnue' };
}
const displayMode = () => ['standalone', 'fullscreen', 'minimal-ui', 'browser'].find((m) => matchMedia(`(display-mode: ${m})`).matches) || '?';

// Bouton de la bibliothèque : déclenche la demande d'autorisation de Chrome (une seule fois suffit)
async function refreshAllowButton() {
  const p = await localPermission();
  els.btnAllowLocal.hidden = !(p.name && p.state !== 'granted');
}
els.btnAllowLocal.onclick = async () => {
  try { await fetchLocalPdf('http://127.0.0.1:9/autorisation'); } catch (_) { /* port fermé : seul compte l'affichage de la demande */ }
  await refreshAllowButton();
  const p = await localPermission();
  if (p.state === 'granted') toast('Autorisation accordée ✓', 2500);
  else if (p.state === 'denied') await ask('Autorisation refusée',
    "Chrome a refusé. Pour l'autoriser : menu ⋮ de Chrome → Paramètres → Paramètres des sites → « Apps sur l'appareil » (ou « Réseau local ») → ditgnou.github.io → Autoriser.",
    [{ label: 'OK', value: 'ok', primary: true }]);
  showOfflineStatus();
};
if (!NATIVE) setTimeout(refreshAllowButton, 1200);

// Dernière tentative « Ouvrir avec » : affichée en bas de la bibliothèque (aide au dépannage)
function traceSave(t) { try { localStorage.setItem('lutrin.trace', JSON.stringify(t)); } catch (_) {} }
function traceText() {
  try {
    const t = JSON.parse(localStorage.getItem('lutrin.trace') || 'null');
    if (!t) return '';
    const h = new Date(t.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    return `Dernier « Ouvrir avec » (${h}) : mode ${t.mode} · réseau local : ${t.perm} · ${t.result || 'en cours…'}`;
  } catch (_) { return ''; }
}

async function fetchLocalPdf(href) {
  try { return await fetch(href, { cache: 'no-store', targetAddressSpace: 'loopback' }); }
  catch (e) {                                   // certains Chrome rejettent cette option : on réessaie sans
    if (e instanceof TypeError && /targetAddressSpace/.test(e.message)) return fetch(href, { cache: 'no-store' });
    throw e;
  }
}

// PDF remis par l'application Android Lutrin via un petit serveur local (127.0.0.1, sans Internet).
// Indispensable hors connexion : Chrome ne transmet lui-même le fichier qu'après avoir vérifié
// l'application sur Internet, ce qui échoue sans réseau (ex. juste après l'allumage de la tablette).
async function openFromLocalServer() {
  const param = new URLSearchParams(location.search).get('pdf');
  if (!param) return;
  history.replaceState(null, '', location.pathname);
  let url;
  try { url = new URL(param); } catch (_) { return; }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') return;      // uniquement la tablette elle-même
  // En mode application, Chrome livre déjà le fichier (launchQueue) : on lui laisse un instant
  await new Promise((r) => setTimeout(r, 900));
  if (launchQueueDelivered) return;

  const perm0 = await localPermission();
  const trace = { at: Date.now(), mode: displayMode(), perm: perm0.state, result: '' };
  traceSave(trace);
  let done = false;

  const attempt = async () => {
    const t0 = performance.now();
    try {
      const res = await fetchLocalPdf(url.href);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const blob = await res.blob();
      if (done) return true;
      done = true;
      closeAsk('auto');
      const sec = ((performance.now() - t0) / 1000).toFixed(1);
      trace.result = `reçu via le serveur local en ${sec} s ✓`;
      traceSave(trace);
      window.__lutrinSource = 'serveur local (' + Math.round(blob.size / 1024) + ' Ko)';
      const name = decodeURIComponent(url.pathname.split('/').pop() || 'partition.pdf');
      await openFile(new File([blob], name, { type: 'application/pdf' }));
      return true;
    } catch (e) {
      console.warn('PDF local', e);
      trace.perm = (await localPermission()).state;
      trace.result = `échec après ${((performance.now() - t0) / 1000).toFixed(1)} s : ${e.name}: ${String(e.message).slice(0, 90)}`;
      traceSave(trace);
      return false;
    }
  };

  toast('Ouverture de la partition…', 6000);
  const first = attempt();
  // Réponse lente (demande de Chrome sans réponse ?) ou refusée : on explique, sans jamais rester muet
  const quick = await Promise.race([first, new Promise((r) => setTimeout(() => r('lent'), 4000))]);
  if (quick === true) return;
  while (!done) {
    const perm = await localPermission();
    const text = perm.state === 'denied'
      ? "Chrome a REFUSÉ à Lutrin l'accès à l'application Android.\n\nPour l'autoriser : dans Chrome, touchez le menu ⋮ → Paramètres → Paramètres des sites → « Apps sur l'appareil » (ou « Réseau local »), ouvrez ditgnou.github.io, choisissez Autoriser, puis touchez Réessayer."
      : "Pour ouvrir la partition sans Internet, Chrome doit autoriser Lutrin à la recevoir de l'application Android.\n\nTouchez Réessayer : si Chrome affiche une demande, touchez Autoriser. Sinon, choisissez le fichier à la main.";
    const r = await ask('PDF pas encore reçu', text, [
      { label: 'Choisir le fichier', value: 'pick', subtle: true },
      { label: 'Fermer', value: 'close' },
      { label: 'Réessayer', value: 'retry', primary: true },
    ]);
    if (done || r === 'auto' || r === 'close') return;
    if (r === 'pick') { pickFile(); return; }
    toast('Nouvel essai…', 3000);
    if (await attempt()) return;
  }
}

// Application native : PDF reçus par « Ouvrir avec » / « Partager » (servis par l'application sous /__native/doc/)
window.lutrinIncoming = async () => {
  if (!NATIVE) return;
  for (;;) {
    const raw = window.LutrinNative.takePendingOpen();
    if (!raw) return;
    const { token, name, uri, writable, path } = JSON.parse(raw);
    try {
      const res = await fetch('/__native/doc/' + token, { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const blob = await res.blob();
      window.__lutrinSource = 'application native (' + Math.round(blob.size / 1024) + ' Ko)';
      // Si Android a donné un droit d'écriture durable sur ce fichier, « Sauvegarder » pourra y écrire directement
      // Sinon, si Android permet de retrouver le fichier d'origine, on en garde le chemin (voir « Sauvegarder »)
      const handle = writable && uri ? new nativeFs.NativeFileHandle(uri, name)
        : path ? new nativeFs.NativePathHandle(path, name) : null;
      await openFile(new File([blob], name, { type: 'application/pdf' }), undefined, handle);
    } catch (e) {
      console.warn('PDF reçu', e);
      await ask('PDF illisible', "Lutrin n'a pas pu lire ce fichier : " + (e.message || e), [{ label: 'OK', value: 'ok', primary: true }]);
    }
  }
};

// « Partager → Lutrin » : le service worker a mis le fichier de côté
async function openSharedFile() {
  if (!new URLSearchParams(location.search).has('partage')) return;
  history.replaceState(null, '', location.pathname);
  try {
    const inbox = await caches.open('lutrin-inbox');
    const res = await inbox.match('./inbox.pdf');
    if (!res) return;
    const name = decodeURIComponent(res.headers.get('X-Name') || 'partition.pdf');
    const blob = await res.blob();
    await inbox.delete('./inbox.pdf');
    openFile(new File([blob], name, { type: 'application/pdf' }));
  } catch (e) { console.warn(e); }
}

// Hors ligne, Chrome ouvre Lutrin comme une simple page (barre d'adresse en haut) et ne lui
// transmet pas le PDF d'« Ouvrir avec » : on explique quoi faire.

refreshLibrary();
if (NATIVE) window.lutrinIncoming();
openSharedFile();
openFromLocalServer();
showSlider(sliderOn);

// Application native : mises à jour automatiques (téléchargées quand il y a de la connexion, prises en compte au lancement suivant)
async function nativeAutoUpdate(report) {
  if (!NATIVE) return;
  const say = (t) => { if (report) report(t); };
  if (!navigator.onLine) { say('Pas de connexion Internet.'); return; }
  try {
    const base = 'https://ditgnou.github.io/lutrin/';
    const sw = await (await fetch(base + 'sw.js?r=' + Date.now(), { cache: 'no-store' })).text();
    const remote = (sw.match(/const VERSION = '(lutrin-v\d+)'/) || [])[1];
    const current = window.LutrinNative.webVersion();
    const num = v => parseInt(String(v).replace(/\D/g, ''), 10) || 0;
    if (!remote) throw new Error('version du site illisible');
    if (num(remote) <= num(current)) { say('Déjà à jour (version ' + num(current) + ').'); return; }
    const files = ['index.html', 'app.js', 'native.js', 'style.css', 'manifest.webmanifest'];
    const got = {};
    for (const f of files) {
      const r = await fetch(base + f + '?v=' + remote, { cache: 'no-store' });
      if (!r.ok) throw new Error(f + ' ' + r.status);
      got[f] = await r.text();
      if (got[f].length < 200) throw new Error(f + ' trop court');
    }
    if (!got['app.js'].includes("APP_VERSION = '" + num(remote) + "'")) throw new Error('app.js incohérent');
    if (!window.LutrinNative.updateBegin()) throw new Error('début impossible');
    for (const f of files) if (!window.LutrinNative.updatePut(f, got[f])) throw new Error('écriture ' + f);
    if (!window.LutrinNative.updateCommit(remote)) throw new Error('validation impossible');
    window.__lutrinUpdate = remote;
    if (report) say('Version ' + num(remote) + ' téléchargée.'); else toast('Mise à jour téléchargée : elle sera active au prochain lancement.', 5000);
    return remote;
  } catch (e) {
    console.warn('mise à jour automatique', e);
    window.__lutrinUpdateError = String(e && e.message || e);
    say('Échec : ' + window.__lutrinUpdateError);
  }
}
if (NATIVE) setTimeout(nativeAutoUpdate, 6000);
window.__lutrinNativeAutoUpdate = nativeAutoUpdate;
if (NATIVE) {
  els.btnUpdate = document.getElementById('btnUpdate'); els.btnUpdate.hidden = false;
  els.btnUpdate.onclick = async () => {
    els.btnUpdate.disabled = true; els.libExportStatus.textContent = 'Recherche…';
    const got = await nativeAutoUpdate((t) => { els.libExportStatus.textContent = t; });
    els.btnUpdate.disabled = false;
    if (got) {
      const r = await ask('Mise à jour prête', 'Lutrin doit redémarrer pour utiliser la nouvelle version.', [{ label: 'Plus tard', value: 'no', subtle: true }, { label: 'Redémarrer', value: 'yes', primary: true }]);
      if (r === 'yes') window.LutrinNative.restartApp();
    }
  };
}
