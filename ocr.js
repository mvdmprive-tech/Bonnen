// Tekstherkenning op het toestel met Tesseract (Nederlands). Er gaat niets naar internet:
// de herkenningssoftware en de taaldata staan bij de app zelf.

// Alle bestanden van de app staan in één map.
const VENDOR = new URL('./', import.meta.url).href;
let workerPromise = null;
let idleTimer = null;
let listeners = new Set();

export function onOcrProgress(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit(m) { for (const fn of listeners) { try { fn(m); } catch { /* negeren */ } } }

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[data-src="${src}"]`)) { resolve(); return; }
    const s = document.createElement('script');
    s.src = src;
    s.dataset.src = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`Kan ${src} niet laden`));
    document.head.appendChild(s);
  });
}

async function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      if (!window.Tesseract) await loadScript(`${VENDOR}tesseract.min.js`);
      const worker = await window.Tesseract.createWorker('nld', 1, {
        workerPath: `${VENDOR}tesseract-worker.min.js`,
        corePath: VENDOR,
        langPath: VENDOR,
        workerBlobURL: false,
        gzip: true,
        logger: (m) => emit(m),
        errorHandler: (e) => console.warn('OCR', e),
      });
      await worker.setParameters({
        preserve_interword_spaces: '1',
        user_defined_dpi: '300',
      });
      return worker;
    })();
    workerPromise.catch(() => { workerPromise = null; });
  }
  return workerPromise;
}

function scheduleIdle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(async () => {
    const p = workerPromise;
    workerPromise = null;
    if (p) { try { (await p).terminate(); } catch { /* al gestopt */ } }
  }, 90_000);
}

/** Leest de tekst van een afbeelding (Blob, canvas of ImageData). */
export async function recognize(image) {
  clearTimeout(idleTimer);
  const worker = await getWorker();
  try {
    const { data } = await worker.recognize(image);
    return (data && data.text) || '';
  } finally {
    scheduleIdle();
  }
}

// Eenvoudige wachtrij: één bon tegelijk, zodat de telefoon soepel blijft.
const queue = [];
let busy = false;
let handler = null;

export function setOcrHandler(fn) { handler = fn; }

export function enqueueOcr(id) {
  if (!queue.includes(id)) queue.push(id);
  pump();
}

export function isQueued(id) { return queue.includes(id); }

async function pump() {
  if (busy || !handler) return;
  busy = true;
  try {
    while (queue.length) {
      const id = queue[0];
      try {
        await handler(id);
      } catch (e) {
        console.warn('OCR mislukt voor', id, e);
      }
      queue.shift();
    }
  } finally {
    busy = false;
  }
}
