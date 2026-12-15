// Opslag op het toestel (IndexedDB). Niets verlaat de telefoon.
// Stores:
//   items    – gegevens per bon (datum, winkel, bedrag, toelichting, herkende tekst, volgorde, status)
//   files    – de bon zelf: { id, type, data: ArrayBuffer } (JPEG of PDF)
//   thumbs   – kleine voorvertoning: { id, type, data: ArrayBuffer }
//   settings – instellingen: { key, value }

const DB_NAME = 'bonnen-app';
const DB_VERSION = 1;
let dbPromise = null;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('items')) db.createObjectStore('items', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('thumbs')) db.createObjectStore('thumbs', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => db.close();
        resolve(db);
      };
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('De opslag is geblokkeerd. Sluit andere vensters van de app en probeer opnieuw.'));
    });
    dbPromise.catch(() => { dbPromise = null; });
  }
  return dbPromise;
}

/**
 * Voert `fn(stores)` uit binnen één transactie. `fn` mag alleen IndexedDB-verzoeken doen
 * (geen andere awaits), anders sluit de transactie te vroeg.
 */
async function run(storeNames, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(storeNames, mode);
    const stores = {};
    for (const n of storeNames) stores[n] = t.objectStore(n);
    let result;
    try {
      result = fn(stores);
    } catch (e) {
      try { t.abort(); } catch { /* al afgebroken */ }
      reject(e);
      return;
    }
    t.oncomplete = () => {
      if (result && typeof result === 'object' && 'result' in result && 'readyState' in result) resolve(result.result);
      else resolve(result);
    };
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Opslaan is afgebroken'));
  });
}

export function getAllItems() {
  return run(['items'], 'readonly', (s) => s.items.getAll());
}

export function getItem(id) {
  return run(['items'], 'readonly', (s) => s.items.get(id));
}

export function putItem(item) {
  return run(['items'], 'readwrite', (s) => { s.items.put(item); });
}

export function putItems(items) {
  return run(['items'], 'readwrite', (s) => { for (const it of items) s.items.put(it); });
}

/** Nieuwe bon met bestand en voorvertoning in één keer opslaan. */
export function addRecord(item, file, thumb) {
  return run(['items', 'files', 'thumbs'], 'readwrite', (s) => {
    s.items.put(item);
    s.files.put({ id: item.id, type: file.type, data: file.data });
    if (thumb) s.thumbs.put({ id: item.id, type: thumb.type, data: thumb.data });
  });
}

export function replaceFile(id, file, thumb) {
  return run(['files', 'thumbs'], 'readwrite', (s) => {
    s.files.put({ id, type: file.type, data: file.data });
    if (thumb) s.thumbs.put({ id, type: thumb.type, data: thumb.data });
  });
}

export function getFile(id) {
  return run(['files'], 'readonly', (s) => s.files.get(id));
}

export function getThumb(id) {
  return run(['thumbs'], 'readonly', (s) => s.thumbs.get(id));
}

export function getAllThumbs() {
  return run(['thumbs'], 'readonly', (s) => s.thumbs.getAll());
}

export function deleteRecords(ids) {
  return run(['items', 'files', 'thumbs'], 'readwrite', (s) => {
    for (const id of ids) {
      s.items.delete(id);
      s.files.delete(id);
      s.thumbs.delete(id);
    }
  });
}

export async function getSettings() {
  const rows = await run(['settings'], 'readonly', (s) => s.settings.getAll());
  const out = {};
  for (const r of rows || []) out[r.key] = r.value;
  return out;
}

export function setSetting(key, value) {
  return run(['settings'], 'readwrite', (s) => { s.settings.put({ key, value }); });
}
