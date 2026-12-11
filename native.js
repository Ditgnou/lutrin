// Lutrin — couche « application Android native ».
// Reproduit pour le code de Lutrin les fonctions de fichiers de Chrome (choix d'un dossier,
// écriture dans un fichier, partage) en s'appuyant sur l'objet « LutrinNative » fourni par
// l'application Android (voir android-native/). Chargé uniquement dans l'application native.

const N = window.LutrinNative;

// ---- appels asynchrones vers l'application (sélecteurs Android) ----------------------------
let nextId = 1;
const waiting = new Map();
window.__nativeResult = (id, json) => {
  const r = waiting.get(id);
  if (r) { waiting.delete(id); r(json ? JSON.parse(json) : null); }
};
const call = (method, ...args) => new Promise((resolve) => {
  const id = nextId++;
  waiting.set(id, resolve);
  N[method](id, ...args);
});

const abort = () => new DOMException('Choix annulé', 'AbortError');
const notFound = (n) => new DOMException(`« ${n} » introuvable`, 'NotFoundError');

// ---- écriture par morceaux (les fichiers peuvent faire des dizaines de Mo) ------------------
const CHUNK = 768 * 1024;
function toBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).slice(String(r.result).indexOf(',') + 1));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}
class NativeWritable {
  constructor(begin) { this.begin = begin; this.id = null; this.failed = null; }
  async write(data) {
    if (this.id === null) {
      this.id = this.begin();
      if (this.id < 0) throw new DOMException("Impossible d'écrire dans ce fichier", 'NotAllowedError');
    }
    const blob = data instanceof Blob ? data : new Blob([data]);
    for (let i = 0; i < blob.size; i += CHUNK) {
      if (!N.writeChunk(this.id, await toBase64(blob.slice(i, i + CHUNK)))) throw new DOMException("Écriture interrompue", 'NotAllowedError');
    }
  }
  async close() {
    if (this.id === null) { this.id = this.begin(); if (this.id < 0) throw new DOMException("Impossible d'écrire dans ce fichier", 'NotAllowedError'); }
    const r = N.endWrite(this.id);
    if (r !== 'ok') throw new DOMException('Fin d\'écriture : ' + r, 'NotAllowedError');
  }
}

const mimeOf = (name) => (/\.json$/i.test(name) ? 'application/json' : /\.pdf$/i.test(name) ? 'application/pdf' : 'application/octet-stream');

// ---- dossier choisi (équivalent de FileSystemDirectoryHandle) --------------------------------
export class NativeDir {
  constructor(treeUri, name, path = []) {
    this._native = 'dir';
    this.kind = 'directory';
    this.treeUri = treeUri;
    this.name = name;
    this.path = path;
  }
  async queryPermission() { return N.hasPermission(this.treeUri) ? 'granted' : 'prompt'; }
  async requestPermission() { return N.hasPermission(this.treeUri) ? 'granted' : 'denied'; }
  async getDirectoryHandle(name, opts = {}) {
    const path = [...this.path, name];
    if (opts.create) {
      const r = N.ensureDir(this.treeUri, JSON.stringify(path));
      if (r !== 'ok') throw new DOMException(r, 'NotAllowedError');
    } else if (!N.ensureDir(this.treeUri, JSON.stringify(path)).startsWith('ok')) throw notFound(name);
    return new NativeDir(this.treeUri, name, path);
  }
  async subdirNames() { try { return JSON.parse(N.listSubdirs(this.treeUri, JSON.stringify(this.path))); } catch (_) { return []; } }
  async getFileHandle(name, opts = {}) {
    if (!opts.create && !N.fileExists(this.treeUri, JSON.stringify(this.path), name)) throw notFound(name);
    return new NativeTreeFile(this, name);
  }
}
class NativeTreeFile {
  constructor(dir, name) { this._native = 'tree'; this.kind = 'file'; this.dir = dir; this.name = name; }
  async queryPermission() { return this.dir.queryPermission(); }
  async requestPermission() { return this.dir.requestPermission(); }
  async getFile() {
    const token = N.treeFileToken(this.dir.treeUri, JSON.stringify(this.dir.path), this.name);
    if (!token) throw notFound(this.name);
    const res = await fetch('/__native/doc/' + token, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return new File([await res.blob()], this.name, { type: mimeOf(this.name) });
  }
  async createWritable() {
    return new NativeWritable(() => N.beginWriteTree(this.dir.treeUri, JSON.stringify(this.dir.path), this.name, mimeOf(this.name)));
  }
}

// ---- fichier PDF choisi ou reçu (équivalent de FileSystemFileHandle) -------------------------
export class NativeFileHandle {
  constructor(uri, name) {
    this._native = 'file';
    this.kind = 'file';
    this.uri = uri;
    this.name = name;
  }
  async queryPermission() { return N.hasPermission(this.uri) ? 'granted' : 'prompt'; }
  async requestPermission() { return N.hasPermission(this.uri) ? 'granted' : 'denied'; }
  async getFile() {
    const token = N.registerUri(this.uri);
    const res = await fetch('/__native/doc/' + token, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return new File([await res.blob()], this.name, { type: 'application/pdf' });
  }
  async createWritable() { return new NativeWritable(() => N.beginWriteUri(this.uri)); }
}

// ---- fichier d'origine retrouvé par son chemin (après l'autorisation unique « Accès à tous les fichiers ») ----
export class NativePathHandle {
  constructor(path, name) {
    this._native = 'path';
    this.kind = 'file';
    this.path = path;
    this.name = name;
  }
  async queryPermission() { return N.hasAllFiles() ? 'granted' : 'prompt'; }
  async requestPermission() {
    const r = await call('requestAllFiles');
    return r && r.granted ? 'granted' : 'denied';
  }
  async createWritable() { return new NativeWritable(() => N.beginWriteFile(this.path)); }
}

// Les poignées stockées dans la base (IndexedDB) perdent leurs méthodes : on les reconstitue
export function rehydrate(v) {
  if (v && v._native === 'dir') return new NativeDir(v.treeUri, v.name, v.path || []);
  if (v && v._native === 'tree') return new NativeTreeFile(new NativeDir(v.dir.treeUri, v.dir.name, v.dir.path || []), v.name);
  if (v && v._native === 'file') return new NativeFileHandle(v.uri, v.name);
  if (v && v._native === 'path') return new NativePathHandle(v.path, v.name);
  return v;
}

// ---- remplacements des fonctions de Chrome absentes de la vue Android ------------------------
window.showDirectoryPicker = async () => {
  const r = await call('chooseDir');
  if (!r) throw abort();
  return new NativeDir(r.uri, r.name, []);
};
window.showOpenFilePicker = async () => {
  const r = await call('pickPdf');
  if (!r) throw abort();
  return [new NativeFileHandle(r.uri, r.name)];
};

// Partage (menu d'Android : Gmail, Drive…). Le « titre » devient l'objet du message.
navigator.canShare = (data) => !!(data && data.files && data.files.length === 1);
navigator.share = async (data) => {
  const file = data.files[0];
  const id = N.beginWriteCache(file.name);
  if (id < 0) throw new Error('Préparation du partage impossible');
  const w = new NativeWritable(() => id);
  await w.write(file);
  await w.close();
  const r = N.shareCache(file.name, data.title || file.name, file.type || 'application/pdf');
  if (r !== 'ok') throw new Error(r);
};
