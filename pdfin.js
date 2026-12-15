// Digitale facturen (PDF) inlezen met pdf.js: aantal pagina's, tekst (voor zoeken),
// voorvertoning, en zo nodig omzetten naar compacte afbeeldingen (gescande PDF's).

import { canvasToBlob, enhance, freeCanvas, makeThumb } from './imaging.js';

// Alle bestanden van de app staan in één map.
const VENDOR = new URL('./', import.meta.url).href;
let libPromise = null;

function lib() {
  if (!libPromise) {
    libPromise = import(`${VENDOR}pdf.min.mjs`).then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = `${VENDOR}pdf.worker.min.mjs`;
      return pdfjs;
    });
    libPromise.catch(() => { libPromise = null; });
  }
  return libPromise;
}

export async function openPdf(arrayBuffer) {
  const pdfjs = await lib();
  // pdf.js neemt de buffer over; geef een kopie zodat het origineel bruikbaar blijft.
  const data = new Uint8Array(arrayBuffer.slice(0));
  const task = pdfjs.getDocument({
    data,
    wasmUrl: VENDOR,
    isEvalSupported: false,
    enableXfa: false,
    useSystemFonts: true,
  });
  try {
    return await task.promise;
  } catch (e) {
    if (e && e.name === 'PasswordException') throw new Error('Deze PDF is met een wachtwoord beveiligd. Maak er een screenshot van en voeg die toe.');
    throw new Error('Deze PDF kan niet worden gelezen.');
  }
}

/** Sluit een document en de bijbehorende worker (werkt met oudere en nieuwere pdf.js). */
async function closePdf(doc) {
  try {
    if (doc.loadingTask && typeof doc.loadingTask.destroy === 'function') await doc.loadingTask.destroy();
    else if (typeof doc.destroy === 'function') await doc.destroy();
  } catch { /* al gesloten */ }
}

async function pageText(page) {
  const tc = await page.getTextContent();
  let out = '';
  let lastY = null;
  for (const it of tc.items) {
    if (!('str' in it)) continue;
    const y = it.transform ? Math.round(it.transform[5]) : null;
    if (lastY !== null && y !== null && Math.abs(y - lastY) > 2 && !out.endsWith('\n')) out += '\n';
    out += it.str;
    out += it.hasEOL ? '\n' : (it.str.endsWith(' ') ? '' : ' ');
    lastY = y;
  }
  return out.replace(/[ \t]+\n/g, '\n');
}

export async function renderPageToCanvas(doc, pageNo, targetWidth) {
  const page = await doc.getPage(pageNo);
  const vp1 = page.getViewport({ scale: 1 });
  const scale = targetWidth / vp1.width;
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, viewport, background: '#ffffff' }).promise;
  page.cleanup();
  return canvas;
}

/**
 * Leest een PDF in: pagina's, tekst en voorvertoning.
 * Is de PDF erg groot per pagina (meestal een scan), dan wordt hij omgezet naar
 * compacte JPEG-pagina's in een nieuwe PDF, zodat de bundel voor de accountant klein blijft.
 */
export async function importPdf(arrayBuffer, { grayscale = true, buildPdfFromJpegs } = {}) {
  const doc = await openPdf(arrayBuffer);
  try {
    const pages = doc.numPages;
    let text = '';
    for (let i = 1; i <= Math.min(pages, 12); i++) {
      const page = await doc.getPage(i);
      text += `${await pageText(page)}\n`;
      page.cleanup();
    }
    const first = await doc.getPage(1);
    const vp = first.getViewport({ scale: 1 });
    first.cleanup();

    let data = arrayBuffer;
    let converted = false;
    const perPage = arrayBuffer.byteLength / pages;
    if (perPage > 700_000 && buildPdfFromJpegs) {
      const jpegs = [];
      for (let i = 1; i <= pages; i++) {
        const c = await renderPageToCanvas(doc, i, 1240);
        enhance(c, { grayscale });
        const b = await canvasToBlob(c, 'image/jpeg', 0.7);
        jpegs.push({ bytes: new Uint8Array(await b.arrayBuffer()), width: c.width, height: c.height });
        freeCanvas(c);
      }
      const compact = await buildPdfFromJpegs(jpegs);
      if (compact.byteLength < arrayBuffer.byteLength) { data = compact; converted = true; }
    }

    const thumbCanvas = await renderPageToCanvas(doc, 1, 360);
    const thumb = await makeThumb(thumbCanvas);
    freeCanvas(thumbCanvas);
    return {
      data,
      converted,
      pages,
      text: text.trim(),
      pageWidth: vp.width,
      pageHeight: vp.height,
      thumb,
    };
  } finally {
    await closePdf(doc);
  }
}

/** Alleen de tekst uit een PDF halen (voor zoeken en herkennen). */
export async function extractPdfText(arrayBuffer, maxPages = 12) {
  const doc = await openPdf(arrayBuffer);
  try {
    let text = '';
    for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
      const page = await doc.getPage(i);
      text += `${await pageText(page)}\n`;
      page.cleanup();
    }
    return text.trim();
  } finally {
    await closePdf(doc);
  }
}

/** Rendert pagina's naar canvassen (voor de voorvertoning of voor tekstherkenning van scans). */
export async function renderPdfPages(arrayBuffer, targetWidth, maxPages = 20) {
  const doc = await openPdf(arrayBuffer);
  try {
    const out = [];
    for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
      out.push(await renderPageToCanvas(doc, i, targetWidth));
    }
    return out;
  } finally {
    await closePdf(doc);
  }
}
