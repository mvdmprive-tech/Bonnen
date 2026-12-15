// De PDF voor de accountant maken met pdf-lib: één bon per A4-pagina, verhoudingen behouden,
// met kopregel (nummer, datum, winkel, bedrag) en de toelichting onder de bon.
// JPEG's worden ongewijzigd ingevoegd (geen hercompressie) en PDF-facturen blijven vector,
// zodat het bestand klein blijft.

import { nlDate, formatCents } from './parse.js';
import { categoryOf, pctLabel } from './fiscaal.js';

// Alle bestanden van de app staan in één map.
const VENDOR = new URL('./', import.meta.url).href;
const A4 = [595.28, 841.89];
const M = 34; // marge (≈ 12 mm)

let libPromise = null;
export function loadPdfLib() {
  if (window.PDFLib) return Promise.resolve(window.PDFLib);
  if (!libPromise) {
    libPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = `${VENDOR}pdf-lib.min.js`;
      s.onload = () => resolve(window.PDFLib);
      s.onerror = () => { libPromise = null; reject(new Error('Kan de PDF-bibliotheek niet laden')); };
      document.head.appendChild(s);
    });
  }
  return libPromise;
}

// Helvetica in PDF's kent alleen WinAnsi-tekens. Andere tekens vervangen we zo netjes mogelijk.
const WINANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');
export function sanitize(s) {
  let out = '';
  for (const ch of (s || '').normalize('NFC')) {
    const c = ch.codePointAt(0);
    if (c === 10) { out += '\n'; continue; }
    if (c === 9 || c === 13) { out += ' '; continue; }
    if ((c >= 32 && c <= 126) || (c >= 160 && c <= 255) || WINANSI_EXTRA.has(ch)) { out += ch; continue; }
    const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (base && [...base].every((b) => { const k = b.codePointAt(0); return (k >= 32 && k <= 126) || (k >= 160 && k <= 255); })) { out += base; continue; }
    if (/\p{Extended_Pictographic}|\p{M}/u.test(ch) || c === 0xfe0f || c === 0x200d) continue; // emoji weglaten
    out += '?';
  }
  return out;
}

export function wrapText(text, font, size, maxW, maxLines = Infinity) {
  const lines = [];
  const width = (t) => font.widthOfTextAtSize(t, size);
  for (const para of sanitize(text).split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    let line = '';
    for (let w of words) {
      while (width(w) > maxW && w.length > 1) {
        let k = w.length - 1;
        while (k > 1 && width(w.slice(0, k)) > maxW) k--;
        if (line) { lines.push(line); line = ''; }
        lines.push(w.slice(0, k));
        w = w.slice(k);
      }
      const t = line ? `${line} ${w}` : w;
      if (width(t) <= maxW) line = t;
      else { lines.push(line); line = w; }
    }
    lines.push(line);
  }
  while (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  if (lines.length > maxLines) {
    const cut = lines.slice(0, maxLines);
    let last = cut[maxLines - 1];
    while (last && width(`${last}…`) > maxW) last = last.slice(0, -1);
    cut[maxLines - 1] = `${last.trimEnd()}…`;
    return cut;
  }
  return lines;
}

function fitText(text, font, size, maxW) {
  let t = sanitize(text).replace(/\n/g, ' ');
  if (font.widthOfTextAtSize(t, size) <= maxW) return t;
  while (t && font.widthOfTextAtSize(`${t}…`, size) > maxW) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

function drawHeader(page, fonts, { left, right }) {
  const { rgb } = window.PDFLib;
  const [W, H] = A4;
  const y = H - M - 9;
  const rightW = right ? fonts.bold.widthOfTextAtSize(sanitize(right), 10) : 0;
  page.drawText(fitText(left, fonts.regular, 9.5, W - 2 * M - rightW - 16), { x: M, y, size: 9.5, font: fonts.regular, color: rgb(0.2, 0.2, 0.2) });
  if (right) page.drawText(sanitize(right), { x: W - M - rightW, y, size: 10, font: fonts.bold, color: rgb(0.1, 0.1, 0.1) });
  page.drawLine({ start: { x: M, y: y - 7 }, end: { x: W - M, y: y - 7 }, thickness: 0.6, color: rgb(0.8, 0.8, 0.8) });
  return y - 7 - 10; // bovenkant van het vlak voor de bon
}

function annotationBlock(page, fonts, text) {
  const { rgb } = window.PDFLib;
  const [W] = A4;
  const pad = 8;
  const size = 10.5;
  const lh = 13.5;
  const lines = wrapText(text, fonts.regular, size, W - 2 * M - 2 * pad, 8);
  const h = pad * 2 + 13 + lines.length * lh;
  const y0 = M;
  page.drawRectangle({ x: M, y: y0, width: W - 2 * M, height: h, color: rgb(0.965, 0.965, 0.965), borderColor: rgb(0.82, 0.82, 0.82), borderWidth: 0.6 });
  page.drawText('Toelichting', { x: M + pad, y: y0 + h - pad - 9, size: 9, font: fonts.bold, color: rgb(0.3, 0.3, 0.3) });
  lines.forEach((ln, i) => {
    page.drawText(ln, { x: M + pad, y: y0 + h - pad - 13 - (i + 1) * lh + 3, size, font: fonts.regular, color: rgb(0.05, 0.05, 0.05) });
  });
  return y0 + h + 12; // onderkant van het vlak voor de bon
}

/** Plaatst een object (w × h punten) zo groot mogelijk binnen het vlak, zonder vervorming. */
function fit(w, h, area, maxScale = Infinity) {
  const s = Math.min((area.right - area.left) / w, (area.top - area.bottom) / h, maxScale);
  const dw = w * s; const dh = h * s;
  return { x: area.left + (area.right - area.left - dw) / 2, y: area.top - dh, width: dw, height: dh };
}

function headerFor(item, n, total, pageInfo) {
  const parts = [`Bon ${n} van ${total}${pageInfo ? ` (${pageInfo})` : ''}`];
  if (item.date) parts.push(nlDate(item.date));
  if (item.supplier) parts.push(item.supplier);
  if (item.category) parts.push(categoryOf(item).label);
  return { left: parts.join('  ·  '), right: item.amountCents != null ? `€ ${formatCents(item.amountCents)}` : '' };
}

const money = (c) => `€ ${formatCents(c)}`;
const MODE_SHORT = { 21: '21%', 9: '9%', 0: '0%', mixed: 'gem.' };

/** Kleine tabel; eerste kolom links, de rest rechts uitgelijnd. Geeft de nieuwe y terug. */
function drawMiniTable(page, fonts, y, head, rows, widths, { boldLast = false } = {}) {
  const { rgb } = window.PDFLib;
  const size = 8.8;
  const lh = 13;
  const cellX = (i) => M + widths.slice(0, i).reduce((a, b) => a + b, 0);
  const put = (text, i, yy, font, sz, color) => {
    const t = fitText(text, font, sz, widths[i] - 6);
    const w = font.widthOfTextAtSize(t, sz);
    const x = i === 0 ? cellX(i) : cellX(i) + widths[i] - w;
    page.drawText(t, { x, y: yy, size: sz, font, color });
  };
  head.forEach((h, i) => put(h, i, y, fonts.bold, 8, rgb(0.35, 0.35, 0.35)));
  page.drawLine({ start: { x: M, y: y - 4 }, end: { x: M + widths.reduce((a, b) => a + b, 0), y: y - 4 }, thickness: 0.7, color: rgb(0.65, 0.65, 0.65) });
  y -= lh + 2;
  rows.forEach((row, ri) => {
    const last = boldLast && ri === rows.length - 1;
    if (last) page.drawLine({ start: { x: M, y: y + 9.5 }, end: { x: M + widths.reduce((a, b) => a + b, 0), y: y + 9.5 }, thickness: 0.6, color: rgb(0.45, 0.45, 0.45) });
    row.forEach((c, i) => put(c, i, y, last ? fonts.bold : fonts.regular, size, rgb(0.08, 0.08, 0.08)));
    y -= lh;
  });
  return y;
}

/** Het rapport bovenaan de overzichtspagina. Geeft de nieuwe y terug. */
function drawReportBlock(page, fonts, y, report) {
  const { rgb } = window.PDFLib;
  const [W] = A4;
  const t = report.totals;
  const lines = [
    ['Terug te vragen btw (voorbelasting)', money(t.reclaim), true],
    ['Fiscaal aftrekbare kosten', money(t.deductible), true],
  ];
  if (t.asset) lines.push(['Investeringen (afschrijven, niet in de kosten)', money(t.asset), false]);
  const boxH = 14 + lines.length * 17;
  page.drawRectangle({ x: M, y: y - boxH, width: W - 2 * M, height: boxH, color: rgb(0.89, 0.95, 0.94) });
  let yy = y - 19;
  for (const [label, value, strong] of lines) {
    page.drawText(sanitize(label), { x: M + 10, y: yy, size: 11, font: strong ? fonts.bold : fonts.regular, color: rgb(0.08, 0.08, 0.08) });
    const v = sanitize(value);
    const f = strong ? fonts.bold : fonts.regular;
    page.drawText(v, { x: W - M - 10 - f.widthOfTextAtSize(v, 12), y: yy, size: 12, font: f, color: rgb(0.05, 0.05, 0.05) });
    yy -= 17;
  }
  y -= boxH + 20;
  const r = report.rate;
  y = drawMiniTable(page, fonts, y, ['Btw-tarief', 'Grondslag excl. btw', 'Btw', 'Terug te vragen'], [
    ['21%', money(r[21].net), money(r[21].vat), money(r[21].reclaim)],
    ['9%', money(r[9].net), money(r[9].vat), money(r[9].reclaim)],
    ['0% / geen btw', money(r[0].net), '-', '-'],
  ], [190, 120, 100, 117]);
  y -= 12;
  const rows = report.categories.map((c) => [
    c.label, money(c.total), money(c.reclaim), c.onlyAssets ? 'afschrijven' : money(c.deductible), c.onlyAssets ? '-' : pctLabel(c.pct),
  ]);
  rows.push(['Totaal', money(t.total), money(t.reclaim), money(t.deductible), '']);
  y = drawMiniTable(page, fonts, y, ['Kosten per categorie', 'Bedrag incl. btw', 'Btw terug', 'Fiscaal aftrekbaar', 'Aftrekbaar'], rows, [190, 95, 85, 100, 57], { boldLast: true });
  y -= 10;
  for (const w of report.warnings) {
    for (const ln of wrapText(`Let op: ${w}`, fonts.bold, 8.5, W - 2 * M)) {
      page.drawText(ln, { x: M, y, size: 8.5, font: fonts.bold, color: rgb(0.55, 0.32, 0) });
      y -= 11;
    }
  }
  y -= 3;
  for (const a of report.assumptions) {
    for (const ln of wrapText(a, fonts.regular, 7.8, W - 2 * M)) {
      page.drawText(ln, { x: M, y, size: 7.8, font: fonts.regular, color: rgb(0.4, 0.4, 0.4) });
      y -= 10;
    }
  }
  return y - 14;
}

function drawOverview(doc, fonts, items, { title, subtitle, report }) {
  const { rgb } = window.PDFLib;
  const [W, H] = A4;
  const cols = [
    { key: 'nr', label: 'Nr', w: 18, align: 'right' },
    { key: 'date', label: 'Datum', w: 50 },
    { key: 'supplier', label: 'Winkel / leverancier', w: 98 },
    { key: 'cat', label: 'Categorie', w: 92 },
    { key: 'vat', label: 'Btw', w: 28 },
    { key: 'amount', label: 'Bedrag', w: 52, align: 'right' },
    { key: 'note', label: 'Toelichting', w: 0 },
  ];
  const gap = 7;
  const fixed = cols.reduce((a, c) => a + c.w, 0) + gap * (cols.length - 1);
  cols[cols.length - 1].w = W - 2 * M - fixed;
  const size = 8.6;
  const lh = 11;
  let page = null;
  let y = 0;
  const tableHead = () => {
    let x = M;
    for (const c of cols) {
      const t = sanitize(c.label);
      const tw = fonts.bold.widthOfTextAtSize(t, 8);
      page.drawText(t, { x: c.align === 'right' ? x + c.w - tw : x, y, size: 8, font: fonts.bold, color: rgb(0.3, 0.3, 0.3) });
      x += c.w + gap;
    }
    page.drawLine({ start: { x: M, y: y - 5 }, end: { x: W - M, y: y - 5 }, thickness: 0.8, color: rgb(0.6, 0.6, 0.6) });
    y -= 17;
  };
  const newPage = (first) => {
    page = doc.addPage(A4);
    y = H - M;
    if (first) {
      page.drawText(fitText(title, fonts.bold, 17, W - 2 * M), { x: M, y: y - 14, size: 17, font: fonts.bold, color: rgb(0.05, 0.05, 0.05) });
      y -= 32;
      if (subtitle) {
        page.drawText(fitText(subtitle, fonts.regular, 10, W - 2 * M), { x: M, y, size: 10, font: fonts.regular, color: rgb(0.35, 0.35, 0.35) });
        y -= 18;
      }
      if (report) {
        y = drawReportBlock(page, fonts, y, report);
        if (y < M + 120) { page = doc.addPage(A4); y = H - M - 10; }
        page.drawText('Bonnen', { x: M, y, size: 11, font: fonts.bold, color: rgb(0.1, 0.1, 0.1) });
        y -= 18;
      }
    } else {
      page.drawText(fitText(`${title} (vervolg)`, fonts.bold, 11, W - 2 * M), { x: M, y: y - 9, size: 11, font: fonts.bold });
      y -= 26;
    }
    tableHead();
  };
  newPage(true);
  items.forEach((it, i) => {
    const r = report ? report.rows[i].r : null;
    const cells = {
      nr: [String(i + 1)],
      date: [nlDate(it.date) || '-'],
      supplier: wrapText(it.supplier || '-', fonts.regular, size, cols[2].w, 2),
      cat: wrapText(it.category ? categoryOf(it).label : '-', fonts.regular, size, cols[3].w, 2),
      vat: [r ? (MODE_SHORT[r.mode] || '') : ''],
      amount: [it.amountCents != null ? formatCents(it.amountCents) : '-'],
      note: wrapText(it.annotation || '-', fonts.regular, size, cols[6].w, 3),
    };
    const rows = Math.max(...Object.values(cells).map((v) => v.length));
    const rowH = rows * lh + 6;
    if (y - rowH < M + 24) newPage(false);
    let x = M;
    for (const c of cols) {
      cells[c.key].forEach((ln, k) => {
        const t = sanitize(ln);
        const tw = fonts.regular.widthOfTextAtSize(t, size);
        page.drawText(t, { x: c.align === 'right' ? x + c.w - tw : x, y: y - k * lh, size, font: fonts.regular, color: rgb(0.08, 0.08, 0.08) });
      });
      x += c.w + gap;
    }
    const lastBaseline = y - (rows - 1) * lh;
    page.drawLine({ start: { x: M, y: lastBaseline - 6 }, end: { x: W - M, y: lastBaseline - 6 }, thickness: 0.4, color: rgb(0.86, 0.86, 0.86) });
    y -= rowH;
  });
}

async function placePdfPages(doc, fonts, item, bytes, n, total, onRasterFallback) {
  const { PDFDocument, degrees, rgb } = window.PDFLib;
  let src;
  try {
    src = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  } catch (e) {
    return onRasterFallback();
  }
  const count = src.getPageCount();
  let embedded;
  try {
    embedded = await doc.embedPdf(src, [...Array(count).keys()]);
  } catch (e) {
    return onRasterFallback();
  }
  embedded.forEach((ep, i) => {
    const page = doc.addPage(A4);
    const top = drawHeader(page, fonts, headerFor(item, n, total, count > 1 ? `pagina ${i + 1}/${count}` : ''));
    const bottom = i === 0 && item.annotation ? annotationBlock(page, fonts, item.annotation) : M + 4;
    const angle = ((src.getPage(i).getRotation().angle % 360) + 360) % 360;
    const swap = angle === 90 || angle === 270;
    const box = fit(swap ? ep.height : ep.width, swap ? ep.width : ep.height, { left: M, right: A4[0] - M, top, bottom });
    const s = box.width / (swap ? ep.height : ep.width);
    const dw = ep.width * s; const dh = ep.height * s;
    let opts;
    if (angle === 90) opts = { x: box.x, y: box.y + dw, width: dw, height: dh, rotate: degrees(-90) };
    else if (angle === 180) opts = { x: box.x + dw, y: box.y + dh, width: dw, height: dh, rotate: degrees(180) };
    else if (angle === 270) opts = { x: box.x + dh, y: box.y, width: dw, height: dh, rotate: degrees(90) };
    else opts = { x: box.x, y: box.y, width: dw, height: dh };
    page.drawPage(ep, opts);
    page.drawRectangle({ x: box.x, y: box.y, width: box.width, height: box.height, borderColor: rgb(0.85, 0.85, 0.85), borderWidth: 0.5 });
  });
  return count;
}

async function placeImagePage(doc, fonts, item, jpegBytes, n, total, pageInfo = '', withAnnotation = true) {
  const { rgb } = window.PDFLib;
  const img = await doc.embedJpg(jpegBytes);
  const page = doc.addPage(A4);
  const top = drawHeader(page, fonts, headerFor(item, n, total, pageInfo));
  const bottom = withAnnotation && item.annotation ? annotationBlock(page, fonts, item.annotation) : M + 4;
  // Nooit groter dan 1 pixel per punt (72 dpi), zodat kleine afbeeldingen niet uitvergroot worden.
  const box = fit(img.width, img.height, { left: M, right: A4[0] - M, top, bottom }, 1);
  page.drawImage(img, box);
  page.drawRectangle({ ...box, borderColor: rgb(0.85, 0.85, 0.85), borderWidth: 0.5 });
}

/**
 * Bouwt de PDF voor de accountant.
 * @param {Array} items  bonnen in de gewenste volgorde
 * @param {(id) => Promise<{type, data: ArrayBuffer}>} getFile
 */
export async function buildBundle(items, getFile, { title, subtitle, author, overview = true, onProgress, rasterize, report = null } = {}) {
  const PDFLib = await loadPdfLib();
  const { PDFDocument, StandardFonts, rgb } = PDFLib;
  const doc = await PDFDocument.create();
  doc.setTitle(sanitize(title || 'Bonnen'), { showInWindowTitleBar: true });
  if (author) doc.setAuthor(sanitize(author));
  doc.setSubject('Bonnen en facturen voor de administratie');
  doc.setCreator('Bonnen-app');
  doc.setProducer('Bonnen-app (pdf-lib)');
  doc.setLanguage('nl-NL');
  const now = new Date();
  doc.setCreationDate(now);
  doc.setModificationDate(now);
  const fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
  };
  if (overview) drawOverview(doc, fonts, items, { title: title || 'Bonnen', subtitle, report });

  const total = items.length;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    onProgress?.(i, total);
    const file = await getFile(it.id);
    if (!file) throw new Error(`Bestand van bon ${i + 1} ontbreekt.`);
    const bytes = new Uint8Array(file.data);
    if (file.type === 'application/pdf') {
      await placePdfPages(doc, fonts, it, bytes, i + 1, total, async () => {
        // PDF kan niet worden ingevoegd: als afbeelding(en) toevoegen.
        const jpegs = await rasterize(file.data);
        for (let p = 0; p < jpegs.length; p++) {
          await placeImagePage(doc, fonts, it, jpegs[p], i + 1, total, jpegs.length > 1 ? `pagina ${p + 1}/${jpegs.length}` : '', p === 0);
        }
        return jpegs.length;
      });
    } else {
      await placeImagePage(doc, fonts, it, bytes, i + 1, total);
    }
  }
  onProgress?.(total, total);

  // Paginanummers en titel in de voettekst.
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    const label = `pagina ${i + 1} van ${pages.length}`;
    const w = fonts.regular.widthOfTextAtSize(label, 8);
    p.drawText(label, { x: A4[0] - M - w, y: 16, size: 8, font: fonts.regular, color: rgb(0.45, 0.45, 0.45) });
    p.drawText(fitText(title || 'Bonnen', fonts.regular, 8, 300), { x: M, y: 16, size: 8, font: fonts.regular, color: rgb(0.45, 0.45, 0.45) });
  });
  const out = await doc.save({ useObjectStreams: true });
  return { bytes: out, pages: pages.length };
}

/** Maakt van JPEG-pagina's een compacte PDF (voor grote, gescande PDF-facturen). */
export async function buildPdfFromJpegs(jpegs) {
  const { PDFDocument } = await loadPdfLib();
  const doc = await PDFDocument.create();
  for (const j of jpegs) {
    const img = await doc.embedJpg(j.bytes);
    const w = 595.28; const h = (w * j.height) / j.width;
    const page = doc.addPage([w, h]);
    page.drawImage(img, { x: 0, y: 0, width: w, height: h });
  }
  const bytes = await doc.save({ useObjectStreams: true });
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}
