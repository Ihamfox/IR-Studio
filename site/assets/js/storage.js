import { createExport, parseImport } from './signals.js';

const DEFAULT_KEY = 'ir-studio.library.v1';

/** Local, persistent command storage. A failed save never changes the prior library. */
export class LibraryStore {
  constructor(storage, key = DEFAULT_KEY, { allowDemo = false } = {}) {
    if (storage === undefined) {
      try { storage = globalThis.localStorage; } catch { storage = null; }
    }
    this.storage = storage;
    this.key = key;
    this.allowDemo = allowDemo;
  }

  _requireStorage() {
    if (!this.storage?.getItem || !this.storage?.setItem) {
      const error = new Error('Le stockage local est indisponible. Autorisez les données du site pour conserver vos commandes.');
      error.code = 'STORAGE_UNAVAILABLE';
      throw error;
    }
  }

  _checkSources(signals) {
    if (!this.allowDemo && signals.some((signal) => signal.source === 'demo')) {
      const error = new Error('Les signaux de démonstration restent séparés de votre bibliothèque réelle.');
      error.code = 'DEMO_SIGNAL';
      throw error;
    }
    return signals;
  }

  load() {
    this._requireStorage();
    let content;
    try {
      content = this.storage.getItem(this.key);
    } catch {
      const error = new Error('Le navigateur refuse la lecture du stockage local.');
      error.code = 'STORAGE_UNAVAILABLE';
      throw error;
    }
    if (content === null) return [];
    try {
      return this._checkSources(parseImport(content));
    } catch (cause) {
      const error = new Error(`La bibliothèque enregistrée ne peut pas être chargée : ${cause.message}`);
      error.code = 'STORAGE_INVALID';
      error.cause = cause;
      throw error;
    }
  }

  save(signals) {
    this._requireStorage();
    const exported = createExport(signals);
    this._checkSources(exported.signals);
    const content = JSON.stringify(exported);
    try {
      this.storage.setItem(this.key, content);
    } catch (cause) {
      const error = new Error('Enregistrement impossible : stockage plein ou bloqué. Exportez vos commandes avant de quitter cette page.');
      error.code = 'STORAGE_WRITE_FAILED';
      error.cause = cause;
      throw error;
    }
  }
}
