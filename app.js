// Bonnen-app — hoofdlogica en schermen.
import * as db from './db.js';
import { detectCrop, freeCanvas, loadImage, renderOutput, renderPreview, rotateRect, canvasToBlob, enhance } from './imaging.js';
import {
  detectAmount, detectDate, detectSupplier, expiryDate, fold, formatCents, fromISODate, isExpired,
  nlDate, parseAmount, quarterIdxOfDate, quarterOf, suggestCategory, toISODate, vatFromText,
} from './parse.js';
import { CATEGORIES, buildReport, categoryOf, computeItem, effectiveVatMode } from './fiscaal.js';
import { enqueueOcr, recognize, setOcrHandler } from './ocr.js';
import { ZipWriter, readZip } from './zip.js';

const VERSION = '1.2.0';
const MAX_NOTE = 255;
const DEFAULTS = {
  retention: 3, grayscale: true, overview: true, name: '', installTipDismissed: false, lastBackup: null,
  btwStatus: 'plichtig', rechtsvorm: 'ib', auto: '',
};

const $ = (id) => document.getElementById(id);
const state = {
  items: [],
  byId: new Map(),
  settings: { ...DEFAULTS },
  thumbUrls: new Map(),
  query: '',
  filter: null,
  reorder: false,
  detailId: null,
  ocrActive: null,
  exportResult: null,
  backup: null,
  updateReg: null,
  wantReload: false,
};

// ---------- kleine hulpjes ----------

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function icon(id) {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  s.setAttribute('aria-hidden', 'true');
  const u = document.createElementNS(ns, 'use');
  u.setAttribute('href', `#${id}`);
  s.append(u);
  return s;
}

function uid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

function plural(n, one, many) { return `${n} ${n === 1 ? one : many}`; }

function formatBytes(b) {
  if (b < 1024 * 1024) return `${Math.max(1, Math.round(b / 1024))} kB`;
  return `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}

const fmtShort = new Intl.DateTimeFormat('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' });
const fmtShortY = new Intl.DateTimeFormat('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' });
const fmtMonth = new Intl.DateTimeFormat('nl-NL', { month: 'long', year: 'numeric' });
const fmtLong = new Intl.DateTimeFormat('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });

function shortDate(iso) {
  const d = fromISODate(iso);
  if (!d) return 'Geen datum';
  return d.getFullYear() === new Date().getFullYear() ? fmtShort.format(d) : fmtShortY.format(d);
}

function quarterLabel(q) { return q ? `${q.q}e kwartaal ${q.year}` : 'Zonder datum'; }
function quarterShort(q) { return q ? `Q${q.q} ${q.year}` : '?'; }

function quarterFromIdx(idx) {
  const year = Math.floor(idx / 4);
  const q = (idx % 4) + 1;
  return { year, q, idx, key: `${year}-Q${q}` };
}

function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

function fiscalSettings() {
  const s = state.settings;
  return { btwStatus: s.btwStatus || 'plichtig', rechtsvorm: s.rechtsvorm || 'ib', auto: s.auto || '' };
}

function retentionQuarters() {
  const n = Number(state.settings.retention);
  return Number.isFinite(n) && n >= 0 ? n : 3;
}

function capitalize(t) { return t ? t.charAt(0).toUpperCase() + t.slice(1) : t; }

/** Datum en tijd voor in een bestandsnaam: 2026-12-15 1752 */
function fileStamp(d = new Date()) {
  return `${toISODate(d)} ${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
}

function sortItems() {
  state.items.sort((a, b) => a.pos - b.pos || (a.createdAt < b.createdAt ? -1 : 1));
}

// ---------- melding, bezig, dialoog ----------

let toastTimer = null;
function toast(text, ms = 2800) {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

function busy(text) {
  if (text === false) { $('busy').hidden = true; return; }
  $('busy-text').textContent = text;
  $('busy').hidden = false;
}

function ask(text, { ok = 'OK', cancel = 'Annuleren', danger = false } = {}) {
  return new Promise((resolve) => {
    $('modal-text').textContent = text;
    const okBtn = $('modal-ok');
    const cancelBtn = $('modal-cancel');
    okBtn.textContent = ok;
    okBtn.classList.toggle('danger-ok', danger);
    cancelBtn.textContent = cancel || '';
    cancelBtn.hidden = cancel === null;
    okBtn.parentElement.style.gridTemplateColumns = cancel === null ? '1fr' : '';
    $('modal').hidden = false;
    const done = (v) => {
      $('modal').hidden = true;
      okBtn.onclick = null;
      cancelBtn.onclick = null;
      resolve(v);
    };
    okBtn.onclick = () => done(true);
    cancelBtn.onclick = () => done(false);
    okBtn.focus();
  });
}

function showError(err) {
  console.error(err);
  ask(err && err.message ? err.message : 'Er ging iets mis.', { cancel: null });
}

// ---------- schermen ----------

function showView(id) {
  $(id).hidden = false;
}
function hideView(id) {
  $(id).hidden = true;
}

// ---------- volgorde ----------

/** Positie om een bon met deze datum chronologisch in te voegen. */
function posForDate(date, excludeId) {
  const list = state.items.filter((i) => i.id !== excludeId);
  if (!list.length) return 0;
  const idx = list.findIndex((i) => (i.date || '') > (date || ''));
  if (idx === -1) return list[list.length - 1].pos + 1000;
  if (idx === 0) return list[0].pos - 1000;
  const a = list[idx - 1].pos;
  const b = list[idx].pos;
  if (b - a < 1e-6) {
    renumber();
    return posForDate(date, excludeId);
  }
  return (a + b) / 2;
}

function renumber() {
  sortItems();
  state.items.forEach((it, i) => { it.pos = i * 1000; });
  db.putItems(state.items).catch(showError);
}

async function sortAllByDate() {
  state.items.sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.createdAt < b.createdAt ? -1 : 1));
  state.items.forEach((it, i) => { it.pos = i * 1000; });
  await db.putItems(state.items);
  render();
  toast('Alle bonnen staan weer op datum');
}

function groupSiblings(it) {
  const key = quarterOf(it.date)?.key || 'none';
  return state.items.filter((x) => (quarterOf(x.date)?.key || 'none') === key);
}

async function moveItem(id, dir) {
  const it = state.byId.get(id);
  if (!it) return;
  const sib = groupSiblings(it);
  const i = sib.indexOf(it);
  const j = i + dir;
  if (j < 0 || j >= sib.length) {
    toast(dir < 0 ? 'Dit is al de eerste bon van het kwartaal' : 'Dit is al de laatste bon van het kwartaal');
    return;
  }
  const other = sib[j];
  [it.pos, other.pos] = [other.pos, it.pos];
  if (it.pos === other.pos) { renumber(); return moveItem(id, dir); }
  it.updatedAt = other.updatedAt = new Date().toISOString();
  await db.putItems([it, other]);
  sortItems();
  render();
}

// ---------- gegevens ----------

async function loadAll() {
  const [items, settings] = await Promise.all([db.getAllItems(), db.getSettings()]);
  state.items = items || [];
  state.byId = new Map(state.items.map((i) => [i.id, i]));
  state.settings = { ...DEFAULTS, ...settings };
  sortItems();
}

async function setSetting(key, value) {
  state.settings[key] = value;
  await db.setSetting(key, value);
}

async function saveItem(it) {
  it.updatedAt = new Date().toISOString();
  state.byId.set(it.id, it);
  await db.putItem(it);
}

function newItem(fields) {
  const now = new Date().toISOString();
  const it = {
    id: uid(),
    kind: 'image',
    createdAt: now,
    updatedAt: now,
    date: toISODate(new Date()),
    dateSource: 'today',
    supplier: '',
    supplierManual: false,
    amountCents: null,
    amountManual: false,
    annotation: '',
    text: '',
    ocrStatus: 'pending',
    pos: 0,
    pages: 1,
    width: 0,
    height: 0,
    bytes: 0,
    exportedAt: null,
    exportName: null,
    category: '',
    categorySource: '',
    vatMode: '',
    vatModeSource: '',
    vat21Cents: null,
    vat9Cents: null,
    businessPct: 100,
    vatDeductOverride: null,
    ...fields,
  };
  it.pos = posForDate(it.date, it.id);
  return it;
}

function insertItem(it) {
  state.items.push(it);
  state.byId.set(it.id, it);
  sortItems();
}

function removeFromState(ids) {
  const set = new Set(ids);
  state.items = state.items.filter((i) => !set.has(i.id));
  for (const id of ids) {
    state.byId.delete(id);
    const u = state.thumbUrls.get(id);
    if (u) { URL.revokeObjectURL(u); state.thumbUrls.delete(id); }
  }
}

async function thumbUrl(id) {
  if (state.thumbUrls.has(id)) return state.thumbUrls.get(id);
  const t = await db.getThumb(id);
  if (!t) return '';
  const url = URL.createObjectURL(new Blob([t.data], { type: t.type || 'image/jpeg' }));
  state.thumbUrls.set(id, url);
  return url;
}

/** Btw-tarief en categorie uit de herkende tekst, zonder handmatige keuzes te overschrijven. */
function applyTextHints(it) {
  if (it.vatModeSource !== 'manual') {
    const v = vatFromText(it.text, it.amountCents);
    if (v) {
      it.vatMode = v.vatMode;
      it.vat21Cents = v.vat21Cents ?? null;
      it.vat9Cents = v.vat9Cents ?? null;
      it.vatModeSource = 'ocr';
    }
  }
  if (!it.category) {
    const c = suggestCategory(`${it.supplier || ''}\n${it.text || ''}`);
    if (c) { it.category = c; it.categorySource = 'ocr'; }
  }
}

function guessFileDate(file) {
  const today = new Date();
  const d = file && file.lastModified ? new Date(file.lastModified) : null;
  if (d && !Number.isNaN(d.getTime())) {
    const min = new Date(today.getFullYear() - 3, today.getMonth(), today.getDate());
    if (d >= min && d <= new Date(today.getTime() + 86400000)) return toISODate(d);
  }
  return toISODate(today);
}

// ---------- lijst ----------

function haystack(it) {
  return fold([
    it.annotation, it.supplier, it.text, nlDate(it.date), it.date, shortDate(it.date),
    it.amountCents != null ? formatCents(it.amountCents) : '',
    it.amountCents != null ? (it.amountCents / 100).toFixed(2) : '',
    it.kind === 'pdf' ? 'pdf factuur' : 'bon foto',
    it.exportedAt ? 'verstuurd' : 'niet verstuurd',
    it.annotation ? '' : 'zonder toelichting',
    it.category ? categoryOf(it).label : 'zonder categorie',
  ].join('\n'));
}

function visibleItems() {
  let list = state.items;
  if (state.filter === 'nonote') list = list.filter((i) => !i.annotation);
  if (state.filter === 'unsent') list = list.filter((i) => !i.exportedAt);
  if (state.filter === 'nocat') list = list.filter((i) => !i.category);
  const q = fold(state.query).trim();
  if (!q) return list;
  const terms = q.split(/\s+/);
  return list.filter((it) => {
    const h = haystack(it);
    return terms.every((t) => h.includes(t));
  });
}

function isFiltered() { return !!(state.query || state.filter); }

function renderChips() {
  const counts = {
    nonote: state.items.filter((i) => !i.annotation).length,
    unsent: state.items.filter((i) => !i.exportedAt).length,
    nocat: state.items.filter((i) => !i.category).length,
  };
  document.querySelectorAll('.chip').forEach((c) => {
    const f = c.dataset.filter;
    c.classList.toggle('on', state.filter === f);
    c.setAttribute('aria-pressed', state.filter === f ? 'true' : 'false');
    const label = { nonote: 'Zonder toelichting', unsent: 'Niet verstuurd', nocat: 'Zonder categorie' }[f];
    c.textContent = label;
    const n = el('span', 'n', String(counts[f]));
    c.append(n);
  });
  document.querySelector('.chips').hidden = !state.items.length;
}

function render() {
  renderBanners();
  renderList();
}

function renderList() {
  const list = $('list');
  const keepScroll = list.scrollTop;
  list.textContent = '';
  $('empty').hidden = state.items.length > 0;
  renderChips();
  $('btn-reorder').hidden = state.items.length < 2 || isFiltered();
  $('btn-reorder').classList.toggle('active', state.reorder);
  $('btn-reorder').textContent = state.reorder ? 'Gereed' : 'Volgorde';
  $('reorder-bar').hidden = !state.reorder || isFiltered();
  const items = visibleItems();

  if (isFiltered()) {
    const head = el('div', 'group-head');
    head.append(el('b', null, plural(items.length, 'resultaat', 'resultaten')));
    list.append(head);
    if (items.length) {
      const g = el('div', 'group');
      for (const it of items) g.append(rowFor(it, false));
      list.append(g);
    }
    list.scrollTop = keepScroll;
    return;
  }

  const groups = new Map();
  for (const it of items) {
    const q = quarterOf(it.date);
    const key = q ? q.key : '0000';
    if (!groups.has(key)) groups.set(key, { q, items: [] });
    groups.get(key).items.push(it);
  }
  const keys = [...groups.keys()].sort().reverse();
  for (const key of keys) {
    const g = groups.get(key);
    const unsent = g.items.filter((i) => !i.exportedAt).length;
    const head = el('div', 'group-head');
    head.append(el('b', null, quarterLabel(g.q)));
    head.append(el('span', null, `${plural(g.items.length, 'bon', 'bonnen')}${unsent && unsent < g.items.length ? ` · ${unsent} niet verstuurd` : unsent === g.items.length ? ' · niet verstuurd' : ' · verstuurd'}`));
    list.append(head);
    const box = el('div', 'group');
    g.items.forEach((it, i) => box.append(rowFor(it, state.reorder, i === 0, i === g.items.length - 1)));
    list.append(box);
  }
  list.scrollTop = keepScroll;
}

function rowFor(it, reorder, isFirst, isLast) {
  const row = el(reorder ? 'div' : 'button', 'row');
  if (!reorder) row.type = 'button';
  row.dataset.id = it.id;
  const img = el('img', 'thumb');
  img.alt = '';
  img.decoding = 'async';
  thumbUrl(it.id).then((u) => { if (u) img.src = u; });
  const body = el('div', 'body');
  const l1 = el('div', 'l1');
  l1.append(el('span', 'date', shortDate(it.date)));
  l1.append(el('span', 'supplier', it.supplier || (it.kind === 'pdf' ? 'PDF-factuur' : '')));
  const l2 = el('div', `l2${it.annotation ? '' : ' muted'}`, it.annotation || 'Nog geen toelichting');
  const badges = el('div', 'badges');
  if (it.category) badges.append(el('span', 'badge cat', categoryOf(it).label));
  if (it.exportedAt) badges.append(el('span', 'badge ok', 'Verstuurd'));
  if (it.kind === 'pdf') badges.append(el('span', 'badge', it.pages > 1 ? `PDF · ${it.pages} p.` : 'PDF'));
  if (it.ocrStatus === 'pending') badges.append(el('span', 'badge busy', state.ocrActive === it.id ? 'Tekst lezen…' : 'Wacht op lezen'));
  if (it.ocrStatus === 'failed') badges.append(el('span', 'badge fail', 'Tekst niet gelezen'));
  body.append(l1, l2, badges);
  const right = el('div', 'right');
  if (it.amountCents != null) right.append(el('span', 'amount', `€ ${formatCents(it.amountCents)}`));
  if (reorder) {
    const mv = el('div', 'move');
    const up = el('button');
    up.type = 'button';
    up.setAttribute('aria-label', 'Eerder');
    up.append(icon('i-up'));
    up.disabled = isFirst;
    up.onclick = (e) => { e.stopPropagation(); moveItem(it.id, -1); };
    const down = el('button');
    down.type = 'button';
    down.setAttribute('aria-label', 'Later');
    down.append(icon('i-down'));
    down.disabled = isLast;
    down.onclick = (e) => { e.stopPropagation(); moveItem(it.id, 1); };
    mv.append(up, down);
    right.append(mv);
  } else {
    right.append(icon('i-chev'));
    row.onclick = () => openDetail(it.id);
  }
  row.append(img, body, right);
  return row;
}

function updateRow(id) {
  const old = document.querySelector(`.row[data-id="${CSS.escape(id)}"]`);
  const it = state.byId.get(id);
  if (!old || !it) { render(); return; }
  if (state.reorder) { render(); return; }
  old.replaceWith(rowFor(it, false));
}

function flashRow(id) {
  requestAnimationFrame(() => {
    const r = document.querySelector(`.row[data-id="${CSS.escape(id)}"]`);
    if (r) { r.scrollIntoView({ block: 'center', behavior: 'smooth' }); r.classList.add('flash'); }
  });
}

// ---------- meldingen bovenaan ----------

function retentionStatus() {
  const R = retentionQuarters();
  const now = new Date();
  const expired = [];
  const expiredUnsent = [];
  for (const it of state.items) {
    if (isExpired(it.date, R, now)) (it.exportedAt ? expired : expiredUnsent).push(it);
  }
  const boundary = quarterFromIdx(quarterIdxOfDate(now) - R);
  const boundaryDate = new Date(boundary.year, (boundary.q - 1) * 3, 1);
  return { expired, expiredUnsent, boundaryDate, R };
}

function banner(text, action, onAction, cls = '') {
  const b = el('div', `banner ${cls}`);
  b.append(el('p', null, text));
  if (action) {
    const btn = el('button', null, action);
    btn.type = 'button';
    btn.onclick = onAction;
    b.append(btn);
  }
  return b;
}

function renderBanners() {
  const box = $('banners');
  box.textContent = '';
  if (state.updateReg) {
    box.append(banner('Er is een nieuwe versie van de app.', 'Vernieuwen', applyUpdate, 'info'));
  }
  if (!isStandalone() && !state.settings.installTipDismissed) {
    box.append(banner(state.items.length
      ? 'Tip: gebruik de app vanaf je beginscherm. Bonnen in de browser staan daar los van; verhuis ze met een back-up.'
      : 'Tip: zet de app eerst op je beginscherm (Deel → Zet op beginscherm) en gebruik hem vanaf daar.', 'Begrepen', async () => {
      await setSetting('installTipDismissed', true);
      renderBanners();
    }, 'info'));
  }
  const { expired, expiredUnsent, boundaryDate, R } = retentionStatus();
  if (expired.length) {
    box.append(banner(`${plural(expired.length, 'verstuurde bon is', 'verstuurde bonnen zijn')} van vóór ${fmtLong.format(boundaryDate)} (ouder dan ${plural(R, 'kwartaal', 'kwartalen')}).`, 'Opruimen', purge));
  }
  if (expiredUnsent.length) {
    box.append(banner(`${plural(expiredUnsent.length, 'oude bon is', 'oude bonnen zijn')} nog niet verstuurd. Die blijven staan tot ze in een PDF naar de accountant zijn gegaan.`));
  }
  // Herinnering aan een back-up: pas als er al een maand bonnen zijn en de laatste back-up
  // ouder is dan 30 dagen.
  const last = state.settings.lastBackup ? new Date(state.settings.lastBackup).getTime() : 0;
  const oldest = state.items.reduce((m, i) => Math.min(m, Date.parse(i.createdAt) || Date.now()), Date.now());
  const month = 30 * 86400000;
  if (state.items.length && Date.now() - oldest > month && Date.now() - last > month) {
    box.append(banner('Je bonnen staan alleen op deze telefoon. Maak af en toe een back-up.', 'Back-up', () => openSettings()));
  }
}

async function purge() {
  const { expired, boundaryDate } = retentionStatus();
  if (!expired.length) return;
  const ok = await ask(`${plural(expired.length, 'verstuurde bon', 'verstuurde bonnen')} van vóór ${fmtLong.format(boundaryDate)} uit de app verwijderen?\n\nDe PDF's die je naar de accountant hebt gestuurd blijven het bewijs. Bewaar die 7 jaar.`, { ok: 'Opruimen', danger: true });
  if (!ok) return;
  const ids = expired.map((i) => i.id);
  await db.deleteRecords(ids);
  removeFromState(ids);
  render();
  toast(`${plural(ids.length, 'bon', 'bonnen')} opgeruimd`);
}

// ---------- toevoegen ----------

function isPdf(f) { return f.type === 'application/pdf' || /\.pdf$/i.test(f.name || ''); }
function isImage(f) { return (f.type || '').startsWith('image/') || /\.(jpe?g|png|heic|heif|webp|gif|bmp)$/i.test(f.name || ''); }

async function handleFiles(files) {
  let lastId = null;
  let added = 0;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const label = files.length > 1 ? `${i + 1} van ${files.length}` : '';
    try {
      let id = null;
      if (isPdf(f)) id = await addPdf(f);
      else if (isImage(f)) id = await addImage(f, label);
      else toast(`${f.name || 'Dit bestand'} wordt niet ondersteund`);
      if (id) { lastId = id; added++; }
    } catch (err) {
      busy(false);
      await ask(`${f.name ? `${f.name}: ` : ''}${err.message || err}`, { cancel: null });
    }
  }
  if (state.query) { state.query = ''; $('search').value = ''; }
  state.filter = null;
  render();
  if (added === 1 && lastId) {
    flashRow(lastId);
    openDetail(lastId);
  } else if (added > 1) {
    toast(`${added} bonnen toegevoegd`);
    flashRow(lastId);
  }
}

async function addImage(file, label) {
  busy('Foto openen…');
  let img;
  try {
    img = await loadImage(file);
  } finally {
    busy(false);
  }
  const choice = await cropDialog(img, label);
  if (!choice) return null;
  busy('Bon opslaan…');
  try {
    const out = await renderOutput(img, choice.rect, choice.rotation, { grayscale: !!state.settings.grayscale });
    freeCanvas(out.canvas);
    const data = await out.blob.arrayBuffer();
    const thumb = await out.thumb.arrayBuffer();
    const date = guessFileDate(file);
    const it = newItem({ kind: 'image', date, dateSource: 'file', width: out.width, height: out.height, bytes: data.byteLength, ocrStatus: 'pending' });
    await db.addRecord(it, { type: 'image/jpeg', data }, { type: 'image/jpeg', data: thumb });
    insertItem(it);
    enqueueOcr(it.id);
    return it.id;
  } finally {
    busy(false);
  }
}

async function addPdf(file) {
  busy('PDF inlezen…');
  try {
    const [{ importPdf }, { buildPdfFromJpegs }] = await Promise.all([import('./pdfin.js'), import('./pdfout.js')]);
    const buf = await file.arrayBuffer();
    const info = await importPdf(buf, { grayscale: !!state.settings.grayscale, buildPdfFromJpegs });
    const thumb = await info.thumb.arrayBuffer();
    const text = (info.text || '').slice(0, 8000);
    const hasText = text.replace(/\s/g, '').length > 20;
    const date = hasText ? detectDate(text) : null;
    const it = newItem({
      kind: 'pdf',
      date: date || guessFileDate(file),
      dateSource: date ? 'pdf' : 'file',
      supplier: hasText ? detectSupplier(text) : '',
      amountCents: hasText ? detectAmount(text) : null,
      text,
      ocrStatus: hasText ? 'done' : 'pending',
      pages: info.pages,
      bytes: info.data.byteLength,
      width: Math.round(info.pageWidth),
      height: Math.round(info.pageHeight),
      sourceName: file.name || '',
    });
    if (hasText) applyTextHints(it);
    await db.addRecord(it, { type: 'application/pdf', data: info.data }, { type: 'image/jpeg', data: thumb });
    insertItem(it);
    if (!hasText) enqueueOcr(it.id);
    if (info.converted) toast(`Grote PDF verkleind naar ${formatBytes(info.data.byteLength)}`);
    return it.id;
  } finally {
    busy(false);
  }
}

// ---------- bijsnijden ----------

function cropDialog(img, label) {
  return new Promise((resolve) => {
    let rotation = 0;
    let auto = detectCrop(img);
    let rect = { ...auto };
    let drag = null;
    const wrap = $('crop-wrap');
    const cv = $('crop-canvas');
    const box = $('crop-rect');
    $('crop-title').textContent = label ? `Bijsnijden (${label})` : 'Bijsnijden';

    const place = () => {
      box.style.left = `${rect.x0 * 100}%`;
      box.style.top = `${rect.y0 * 100}%`;
      box.style.width = `${(rect.x1 - rect.x0) * 100}%`;
      box.style.height = `${(rect.y1 - rect.y0) * 100}%`;
    };
    const layout = () => {
      const stage = $('crop-stage');
      const sw = stage.clientWidth - 48;
      const sh = stage.clientHeight - 48;
      if (!cv.width || sw <= 0 || sh <= 0) return;
      const s = Math.min(sw / cv.width, sh / cv.height);
      wrap.style.width = `${Math.floor(cv.width * s)}px`;
      wrap.style.height = `${Math.floor(cv.height * s)}px`;
      place();
    };
    const draw = () => {
      const pc = renderPreview(img, rotation, 1400);
      cv.width = pc.width;
      cv.height = pc.height;
      cv.getContext('2d').drawImage(pc, 0, 0);
      freeCanvas(pc);
      layout();
    };
    const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
    const onDown = (e) => {
      const h = e.target.closest('[data-h]');
      const inRect = e.target.closest('#crop-rect');
      if (!h && !inRect) return;
      e.preventDefault();
      const b = wrap.getBoundingClientRect();
      drag = { id: e.pointerId, mode: h ? h.dataset.h : 'move', sx: e.clientX, sy: e.clientY, start: { ...rect }, bw: b.width, bh: b.height };
      try { wrap.setPointerCapture(e.pointerId); } catch { /* niet ondersteund */ }
    };
    const onMove = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      e.preventDefault();
      const dx = (e.clientX - drag.sx) / drag.bw;
      const dy = (e.clientY - drag.sy) / drag.bh;
      const s = drag.start;
      const MIN = 0.05;
      let { x0, y0, x1, y1 } = s;
      if (drag.mode === 'move') {
        const w = x1 - x0; const h = y1 - y0;
        x0 = clamp(s.x0 + dx, 0, 1 - w); y0 = clamp(s.y0 + dy, 0, 1 - h);
        x1 = x0 + w; y1 = y0 + h;
      } else {
        const m = drag.mode;
        if (m === 'tl' || m === 'bl' || m === 'ml') x0 = clamp(s.x0 + dx, 0, s.x1 - MIN);
        if (m === 'tr' || m === 'br' || m === 'mr') x1 = clamp(s.x1 + dx, s.x0 + MIN, 1);
        if (m === 'tl' || m === 'tr' || m === 'tm') y0 = clamp(s.y0 + dy, 0, s.y1 - MIN);
        if (m === 'bl' || m === 'br' || m === 'bm') y1 = clamp(s.y1 + dy, s.y0 + MIN, 1);
      }
      rect = { x0, y0, x1, y1 };
      place();
    };
    const onUp = (e) => { if (drag && e.pointerId === drag.id) drag = null; };

    const noScroll = (e) => e.preventDefault();
    wrap.addEventListener('touchmove', noScroll, { passive: false });
    wrap.addEventListener('pointerdown', onDown);
    wrap.addEventListener('pointermove', onMove);
    wrap.addEventListener('pointerup', onUp);
    wrap.addEventListener('pointercancel', onUp);
    window.addEventListener('resize', layout);

    const close = (val) => {
      wrap.removeEventListener('touchmove', noScroll);
      wrap.removeEventListener('pointerdown', onDown);
      wrap.removeEventListener('pointermove', onMove);
      wrap.removeEventListener('pointerup', onUp);
      wrap.removeEventListener('pointercancel', onUp);
      window.removeEventListener('resize', layout);
      hideView('view-crop');
      cv.width = 0; cv.height = 0;
      resolve(val);
    };
    $('crop-save').onclick = () => close({ rect: { ...rect }, rotation });
    $('crop-cancel').onclick = () => close(null);
    $('crop-rotl').onclick = () => { rotation = (rotation + 270) % 360; rect = rotateRect(rect, false); auto = rotateRect(auto, false); draw(); };
    $('crop-rotr').onclick = () => { rotation = (rotation + 90) % 360; rect = rotateRect(rect, true); auto = rotateRect(auto, true); draw(); };
    $('crop-full').onclick = () => { rect = { x0: 0, y0: 0, x1: 1, y1: 1 }; place(); };
    $('crop-auto').onclick = () => { rect = { ...auto }; place(); };

    showView('view-crop');
    requestAnimationFrame(() => requestAnimationFrame(draw));
  });
}

// ---------- tekstherkenning ----------

setOcrHandler(async (id) => {
  const it = state.byId.get(id);
  if (!it || it.ocrStatus === 'done') return;
  const file = await db.getFile(id);
  if (!file) return;
  state.ocrActive = id;
  updateRow(id);
  let text = '';
  try {
    if (file.type === 'application/pdf') {
      const { renderPdfPages, extractPdfText } = await import('./pdfin.js');
      text = await extractPdfText(file.data);
      if (text.replace(/\s/g, '').length <= 20) {
        // Geen tekst in de PDF (een scan): pagina's lezen met tekstherkenning.
        text = '';
        const canvases = await renderPdfPages(file.data, 1500, 3);
        for (const c of canvases) {
          enhance(c, { grayscale: true });
          text += `${await recognize(c)}\n`;
          freeCanvas(c);
        }
      }
    } else {
      text = await recognize(new Blob([file.data], { type: file.type }));
    }
    const cur = state.byId.get(id);
    if (!cur) return;
    cur.text = text.trim().slice(0, 8000);
    cur.ocrStatus = 'done';
    const changed = [];
    if (cur.dateSource !== 'manual') {
      const d = detectDate(cur.text);
      if (d && d !== cur.date) {
        cur.date = d;
        cur.dateSource = 'ocr';
        cur.pos = posForDate(d, cur.id);
        changed.push(`datum ${nlDate(d)}`);
      }
    }
    if (!cur.supplierManual && !cur.supplier) {
      const s = detectSupplier(cur.text);
      if (s) { cur.supplier = s; changed.push(s); }
    }
    if (!cur.amountManual && cur.amountCents == null) {
      const a = detectAmount(cur.text);
      if (a != null) { cur.amountCents = a; changed.push(`€ ${formatCents(a)}`); }
    }
    applyTextHints(cur);
    await saveItem(cur);
    sortItems();
  } catch (e) {
    console.warn('Tekstherkenning mislukt', e);
    const cur = state.byId.get(id);
    if (cur) { cur.ocrStatus = 'failed'; await saveItem(cur); }
  } finally {
    state.ocrActive = null;
    render();
    if (state.detailId === id) refreshDetailAfterOcr(id);
  }
});

// ---------- detailscherm ----------

let saveTimer = null;
let pendingSave = null;

function scheduleSave(it) {
  pendingSave = it;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 400);
}

async function flushSave() {
  clearTimeout(saveTimer);
  const it = pendingSave;
  pendingSave = null;
  if (it && state.byId.has(it.id)) {
    try { await saveItem(it); } catch (e) { showError(e); }
  }
}

function dateHint(it) {
  switch (it.dateSource) {
    case 'ocr': return 'Datum herkend op de bon. Klopt hij niet? Pas hem aan.';
    case 'pdf': return 'Datum herkend in de PDF. Klopt hij niet? Pas hem aan.';
    case 'manual': return '';
    default: return it.ocrStatus === 'pending' ? 'De tekst wordt nog gelezen; datum en bedrag kunnen nog worden ingevuld.' : 'Datum niet herkend: dit is de datum van de foto. Pas hem zo nodig aan.';
  }
}

function fillDetail(it) {
  $('f-annotation').value = it.annotation || '';
  updateCounter();
  $('f-date').value = it.date || '';
  $('f-amount').value = it.amountCents != null ? formatCents(it.amountCents) : '';
  $('f-supplier').value = it.supplier || '';
  $('f-hint').textContent = dateHint(it);
  fillDetailStatus(it);
  fillDetailText(it);
  fillDetailFiscal(it);
  $('detail-title').textContent = it.kind === 'pdf' ? 'Factuur' : 'Bon';
}

function fillCategoryOptions() {
  const sel = $('f-category');
  if (sel.options.length > 1) return;
  for (const c of CATEGORIES) {
    const o = el('option', null, c.label);
    o.value = c.id;
    sel.append(o);
  }
}

function fillDetailFiscal(it) {
  fillCategoryOptions();
  const active = document.activeElement;
  if (active !== $('f-category')) $('f-category').value = it.category || '';
  $('f-cat-hint').textContent = it.category && it.categorySource === 'ocr' ? 'Voorgesteld op basis van de bon. Klopt het niet? Kies een andere.' : '';
  const mode = effectiveVatMode(it);
  document.querySelectorAll('input[name="vatmode"]').forEach((r) => { r.checked = r.value === mode; });
  $('f-mixed').hidden = mode !== 'mixed';
  if (mode === 'mixed') {
    if (active !== $('f-vat21')) $('f-vat21').value = it.vat21Cents != null ? formatCents(it.vat21Cents) : '';
    if (active !== $('f-vat9')) $('f-vat9').value = it.vat9Cents != null ? formatCents(it.vat9Cents) : '';
  }
  const share = String(Number.isFinite(it.businessPct) ? it.businessPct : 100);
  const sel = $('f-share');
  if (![...sel.options].some((o) => o.value === share)) {
    const o = el('option', null, `${share}%`);
    o.value = share;
    sel.append(o);
  }
  sel.value = share;
  renderCalc(it);
}

function renderCalc(it) {
  const s = fiscalSettings();
  const r = computeItem(it, s);
  const box = $('f-calc');
  box.textContent = '';
  const ok = $('f-vatok');
  ok.checked = !!(r.ok ? r.vatOk : computeItem({ ...it, amountCents: 0 }, s).vatOk);
  ok.disabled = s.btwStatus !== 'plichtig';
  if (!r.ok) {
    box.append(el('span', 'why', 'Vul het bedrag in, dan rekent de app de btw en het aftrekbare deel uit.'));
    return;
  }
  const l1 = el('div');
  l1.append('Btw ', el('b', null, `€ ${formatCents(r.vatTotal)}`), ' · terug te vragen ', el('b', null, `€ ${formatCents(r.reclaim)}`));
  box.append(l1);
  if (r.vatWhy) box.append(el('div', 'why', `${capitalize(r.vatWhy)}.`));
  const l2 = el('div');
  if (r.isAsset) l2.append('Investering ', el('b', null, `€ ${formatCents(r.asset)}`), ': de boekhouder schrijft dit af');
  else l2.append('Fiscaal aftrekbaar ', el('b', null, `€ ${formatCents(r.deductible)}`));
  box.append(l2);
  if (r.pctWhy) box.append(el('div', 'why', `${capitalize(r.pctWhy)}.`));
  for (const n of r.notes) {
    if (n.startsWith('Bedrijfsmiddel')) continue;
    box.append(el('div', 'why', n));
  }
  if (it.category === 'auto' && s.auto === 'prive') box.append(el('div', 'why', 'Zet het zakelijke deel op het percentage zakelijke kilometers (woon-werk telt voor de btw als privé).'));
}

function fillDetailText(it) {
  $('f-text').textContent = it.text || (it.ocrStatus === 'pending' ? 'De tekst wordt gelezen…' : 'Geen tekst herkend.');
}

function fillDetailStatus(it) {
  const s = $('f-status');
  s.textContent = '';
  if (it.exportedAt) {
    const d = new Date(it.exportedAt);
    s.append(el('span', null, `Verstuurd op ${fmtLong.format(d)}${it.exportName ? ` in ‘${it.exportName}’` : ''}. `));
    const b = el('button', 'linkish', 'Toch nog niet verstuurd');
    b.type = 'button';
    b.onclick = async () => {
      it.exportedAt = null;
      it.exportName = null;
      await saveItem(it);
      fillDetailStatus(it);
      render();
    };
    s.append(b);
  } else {
    s.append(el('span', 'muted', 'Nog niet verstuurd.'));
  }
}

function refreshDetailAfterOcr(id) {
  const it = state.byId.get(id);
  if (!it) return;
  const active = document.activeElement;
  if (active !== $('f-date')) $('f-date').value = it.date || '';
  if (active !== $('f-supplier') && !$('f-supplier').value) $('f-supplier').value = it.supplier || '';
  if (active !== $('f-amount') && !$('f-amount').value && it.amountCents != null) $('f-amount').value = formatCents(it.amountCents);
  $('f-hint').textContent = dateHint(it);
  fillDetailText(it);
  fillDetailFiscal(it);
}

function updateCounter() {
  const n = $('f-annotation').value.length;
  $('f-count').textContent = String(n);
  $('f-count').parentElement.classList.toggle('full', n >= MAX_NOTE);
}

let previewToken = 0;
async function renderDetailPreview(it) {
  const token = ++previewToken;
  const box = $('detail-preview');
  box.textContent = '';
  box.classList.remove('zoomed');
  const file = await db.getFile(it.id);
  if (token !== previewToken) return;
  if (!file) { box.append(el('div', 'placeholder', 'Bestand niet gevonden')); return; }
  if (file.type === 'application/pdf') {
    box.append(el('div', 'placeholder', 'PDF laden…'));
    try {
      const { renderPdfPages } = await import('./pdfin.js');
      const width = Math.min(1600, Math.round(box.clientWidth * (window.devicePixelRatio || 2)));
      const canvases = await renderPdfPages(file.data, width, 6);
      if (token !== previewToken) { canvases.forEach(freeCanvas); return; }
      box.textContent = '';
      canvases.forEach((c) => box.append(c));
    } catch (e) {
      box.textContent = '';
      box.append(el('div', 'placeholder', e.message || 'PDF kan niet worden getoond'));
    }
  } else {
    const url = URL.createObjectURL(new Blob([file.data], { type: file.type }));
    const img = el('img');
    img.alt = 'Bon';
    img.onload = () => setTimeout(() => URL.revokeObjectURL(url), 1000);
    img.src = url;
    box.append(img);
  }
}

function clearDetailPreview() {
  previewToken++;
  const box = $('detail-preview');
  box.querySelectorAll('canvas').forEach(freeCanvas);
  box.textContent = '';
}

function openDetail(id) {
  const it = state.byId.get(id);
  if (!it) return;
  state.detailId = id;
  fillDetail(it);
  showView('view-detail');
  $('view-detail').querySelector('.scroll').scrollTop = 0;
  renderDetailPreview(it);
}

async function closeDetail() {
  await flushSave();
  const id = state.detailId;
  state.detailId = null;
  hideView('view-detail');
  clearDetailPreview();
  render();
  if (id) flashRow(id);
}

function currentDetail() { return state.detailId ? state.byId.get(state.detailId) : null; }

function wireDetail() {
  $('detail-back').onclick = closeDetail;
  $('detail-done').onclick = closeDetail;
  $('detail-preview').onclick = () => $('detail-preview').classList.toggle('zoomed');
  $('f-annotation').addEventListener('input', () => {
    const it = currentDetail();
    if (!it) return;
    const v = $('f-annotation').value.slice(0, MAX_NOTE);
    it.annotation = v;
    updateCounter();
    scheduleSave(it);
  });
  $('f-supplier').addEventListener('input', () => {
    const it = currentDetail();
    if (!it) return;
    it.supplier = $('f-supplier').value.trim().slice(0, 80);
    it.supplierManual = true;
    scheduleSave(it);
  });
  $('f-amount').addEventListener('change', () => {
    const it = currentDetail();
    if (!it) return;
    const raw = $('f-amount').value.trim();
    if (!raw) {
      it.amountCents = null;
    } else {
      const c = parseAmount(raw);
      if (c == null) { toast('Dat bedrag begrijp ik niet. Gebruik bijvoorbeeld 12,50'); return; }
      it.amountCents = c;
      $('f-amount').value = formatCents(c);
    }
    it.amountManual = true;
    renderCalc(it);
    scheduleSave(it);
  });
  $('f-category').addEventListener('change', () => {
    const it = currentDetail();
    if (!it) return;
    it.category = $('f-category').value;
    it.categorySource = 'manual';
    fillDetailFiscal(it);
    scheduleSave(it);
  });
  document.querySelectorAll('input[name="vatmode"]').forEach((radio) => radio.addEventListener('change', () => {
    const it = currentDetail();
    if (!it || !radio.checked) return;
    const before = computeItem(it, fiscalSettings());
    it.vatMode = radio.value;
    it.vatModeSource = 'manual';
    if (radio.value === 'mixed' && it.vat21Cents == null && it.vat9Cents == null) {
      it.vat21Cents = before.vat21 || 0;
      it.vat9Cents = before.vat9 || 0;
    }
    fillDetailFiscal(it);
    scheduleSave(it);
  }));
  for (const [id, key] of [['f-vat21', 'vat21Cents'], ['f-vat9', 'vat9Cents']]) {
    $(id).addEventListener('change', () => {
      const it = currentDetail();
      if (!it) return;
      const raw = $(id).value.trim();
      const c = raw ? parseAmount(raw) : 0;
      if (c == null) { toast('Dat bedrag begrijp ik niet. Gebruik bijvoorbeeld 1,71'); return; }
      it[key] = c;
      it.vatModeSource = 'manual';
      $(id).value = formatCents(c);
      renderCalc(it);
      scheduleSave(it);
    });
  }
  $('f-share').addEventListener('change', () => {
    const it = currentDetail();
    if (!it) return;
    const n = Number($('f-share').value);
    it.businessPct = Number.isFinite(n) ? n : 100;
    renderCalc(it);
    scheduleSave(it);
  });
  $('f-vatok').addEventListener('change', () => {
    const it = currentDetail();
    if (!it) return;
    const rule = computeItem({ ...it, amountCents: it.amountCents ?? 0, vatDeductOverride: null }, fiscalSettings()).ruleVatOk;
    const want = $('f-vatok').checked;
    it.vatDeductOverride = want === rule ? null : want;
    renderCalc(it);
    scheduleSave(it);
  });
  $('f-date').addEventListener('change', async () => {
    const it = currentDetail();
    if (!it) return;
    const v = $('f-date').value;
    if (!fromISODate(v)) return;
    it.date = v;
    it.dateSource = 'manual';
    it.pos = posForDate(v, it.id);
    $('f-hint').textContent = '';
    sortItems();
    scheduleSave(it);
    await flushSave();
  });
  $('f-up').onclick = async () => { const it = currentDetail(); if (it) { await flushSave(); await moveItem(it.id, -1); toast('Bon één plek eerder gezet'); } };
  $('f-down').onclick = async () => { const it = currentDetail(); if (it) { await flushSave(); await moveItem(it.id, 1); toast('Bon één plek later gezet'); } };
  $('f-reocr').onclick = async () => {
    const it = currentDetail();
    if (!it) return;
    it.ocrStatus = 'pending';
    await saveItem(it);
    fillDetailText(it);
    enqueueOcr(it.id);
    render();
    toast('De tekst wordt opnieuw gelezen');
  };
  $('f-delete').onclick = async () => {
    const it = currentDetail();
    if (!it) return;
    const ok = await ask(it.exportedAt
      ? 'Deze bon verwijderen? Hij is al verstuurd; de PDF die je hebt verstuurd blijft gewoon bestaan.'
      : 'Deze bon verwijderen? Hij is nog niet verstuurd en dit kan niet ongedaan worden gemaakt.', { ok: 'Verwijderen', danger: true });
    if (!ok) return;
    pendingSave = null;
    await db.deleteRecords([it.id]);
    removeFromState([it.id]);
    state.detailId = null;
    hideView('view-detail');
    clearDetailPreview();
    render();
    toast('Bon verwijderd');
  };
}

// ---------- naar de accountant ----------

function exportOrder(list) {
  return [...list].sort((a, b) => {
    const qa = quarterOf(a.date)?.idx ?? 0;
    const qb = quarterOf(b.date)?.idx ?? 0;
    return qa - qb || a.pos - b.pos;
  });
}

function currentSelection() {
  const mode = document.querySelector('input[name="sel"]:checked')?.value || 'unsent';
  let list = state.items;
  let title = 'Bonnen';
  const today = toISODate(new Date());
  let period = '';
  if (mode === 'unsent') {
    list = list.filter((i) => !i.exportedAt);
    title = `Bonnen nog niet verstuurd (t/m ${nlDate(today)})`;
  } else if (mode === 'quarter') {
    const key = $('sel-quarter').value;
    list = list.filter((i) => quarterOf(i.date)?.key === key);
    const [y, q] = key.split('-Q');
    title = `Bonnen ${q}e kwartaal ${y}`;
    period = key;
  } else if (mode === 'month') {
    const key = $('sel-month').value;
    list = list.filter((i) => (i.date || '').slice(0, 7) === key);
    const d = fromISODate(`${key}-01`);
    title = `Bonnen ${d ? fmtMonth.format(d) : key}`;
    period = key;
  } else if (mode === 'range') {
    let from = $('sel-from').value;
    let to = $('sel-to').value;
    if (from && to && from > to) [from, to] = [to, from];
    list = list.filter((i) => (!from || i.date >= from) && (!to || i.date <= to));
    title = `Bonnen ${from ? nlDate(from) : 'begin'} t/m ${to ? nlDate(to) : nlDate(today)}`;
    period = `${from || 'begin'} tot ${to || today}`;
  }
  const clean = (t) => t.replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim();
  const stamp = fileStamp();
  return {
    mode,
    list: exportOrder(list),
    title,
    fileName: `${clean(['Bonnen', period, stamp].filter(Boolean).join(' '))}.pdf`,
    xlsxName: `${clean(['Btw-rapport', period, stamp].filter(Boolean).join(' '))}.xlsx`,
  };
}

function fillExportOptions() {
  const qMap = new Map();
  const mMap = new Map();
  for (const it of state.items) {
    const q = quarterOf(it.date);
    if (q) {
      const e = qMap.get(q.key) || { q, n: 0, unsent: 0 };
      e.n++; if (!it.exportedAt) e.unsent++;
      qMap.set(q.key, e);
    }
    const mk = (it.date || '').slice(0, 7);
    if (mk) {
      const e = mMap.get(mk) || { n: 0, unsent: 0 };
      e.n++; if (!it.exportedAt) e.unsent++;
      mMap.set(mk, e);
    }
  }
  const qs = $('sel-quarter');
  qs.textContent = '';
  for (const [key, e] of [...qMap.entries()].sort().reverse()) {
    const o = el('option', null, `${quarterShort(e.q)} · ${e.n}${e.unsent && e.unsent < e.n ? `, ${e.unsent} nieuw` : ''}`);
    o.value = key;
    qs.append(o);
  }
  const ms = $('sel-month');
  ms.textContent = '';
  for (const [key, e] of [...mMap.entries()].sort().reverse()) {
    const d = fromISODate(`${key}-01`);
    const o = el('option', null, `${d ? fmtMonth.format(d) : key} · ${e.n}${e.unsent && e.unsent < e.n ? `, ${e.unsent} nieuw` : ''}`);
    o.value = key;
    ms.append(o);
  }
  const now = new Date();
  const qStart = new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1);
  if (!$('sel-from').value) $('sel-from').value = toISODate(qStart);
  if (!$('sel-to').value) $('sel-to').value = toISODate(now);
  $('cnt-unsent').textContent = `(${state.items.filter((i) => !i.exportedAt).length})`;
}

function updateExportSummary() {
  const { list } = currentSelection();
  const bytes = list.reduce((a, i) => a + (i.bytes || 0), 0) + list.length * 2500 + ($('opt-overview').checked ? 15000 : 0) + 20000;
  if (!list.length) {
    $('export-summary').textContent = 'Geen bonnen in deze selectie.';
  } else {
    const first = list.reduce((a, i) => (i.date < a ? i.date : a), list[0].date);
    const last = list.reduce((a, i) => (i.date > a ? i.date : a), list[0].date);
    $('export-summary').textContent = `${plural(list.length, 'bon', 'bonnen')} van ${nlDate(first)} t/m ${nlDate(last)} · ongeveer ${formatBytes(bytes)}`;
  }
  const warns = [];
  const pending = list.filter((i) => i.ocrStatus === 'pending').length;
  const noNote = list.filter((i) => !i.annotation).length;
  const sent = list.filter((i) => i.exportedAt).length;
  if (noNote) warns.push(`${plural(noNote, 'bon heeft', 'bonnen hebben')} nog geen toelichting.`);
  if (pending) warns.push(`Van ${plural(pending, 'bon', 'bonnen')} wordt de tekst nog gelezen.`);
  if (sent) warns.push(`${plural(sent, 'bon is', 'bonnen zijn')} al eerder verstuurd.`);
  $('export-warn').textContent = warns.join(' ');
  $('btn-make').disabled = !list.length;
  renderExportReport(list);
}

function renderExportReport(list) {
  const rep = buildReport(list, fiscalSettings());
  const t = rep.totals;
  $('rep-vat').textContent = `€ ${formatCents(t.reclaim)}`;
  const parts = [];
  if (rep.rate[21].reclaim) parts.push(`21%: € ${formatCents(rep.rate[21].reclaim)}`);
  if (rep.rate[9].reclaim) parts.push(`9%: € ${formatCents(rep.rate[9].reclaim)}`);
  $('rep-vat-split').textContent = parts.join(' · ');
  $('rep-cost').textContent = `€ ${formatCents(t.deductible)}`;
  $('rep-asset').textContent = t.asset ? `Plus € ${formatCents(t.asset)} aan investeringen (afschrijven)` : '';
  const tb = $('rep-cats');
  tb.textContent = '';
  for (const c of rep.categories) {
    const tr = el('tr');
    tr.append(el('td', null, `${c.label} (${c.count})`), el('td', null, `€ ${formatCents(c.reclaim)}`), el('td', null, c.onlyAssets ? 'afschrijven' : `€ ${formatCents(c.deductible)}`));
    tb.append(tr);
  }
  if (rep.categories.length > 1) {
    const tr = el('tr', 'total');
    tr.append(el('td', null, 'Totaal'), el('td', null, `€ ${formatCents(t.reclaim)}`), el('td', null, `€ ${formatCents(t.deductible)}`));
    tb.append(tr);
  }
  $('rep-warn').textContent = rep.warnings.join(' ');
  return rep;
}

function openExport() {
  fillExportOptions();
  $('opt-overview').checked = !!state.settings.overview;
  $('export-result').hidden = true;
  state.exportResult = null;
  updateExportSummary();
  showView('view-export');
}

async function rasterizeForExport(data) {
  const { renderPdfPages } = await import('./pdfin.js');
  const canvases = await renderPdfPages(data, 1240, 50);
  const out = [];
  for (const c of canvases) {
    enhance(c, { grayscale: !!state.settings.grayscale });
    const b = await canvasToBlob(c, 'image/jpeg', 0.72);
    out.push(new Uint8Array(await b.arrayBuffer()));
    freeCanvas(c);
  }
  return out;
}

async function makeExport() {
  const sel = currentSelection();
  if (!sel.list.length) { toast('Geen bonnen in deze selectie'); return; }
  await flushSave();
  busy(`PDF maken… 0 van ${sel.list.length}`);
  try {
    const [{ buildBundle }, { buildReportWorkbook }] = await Promise.all([import('./pdfout.js'), import('./rapport.js')]);
    const report = buildReport(sel.list, fiscalSettings());
    const name = (state.settings.name || '').trim();
    const subtitle = [name, plural(sel.list.length, 'bon', 'bonnen'), `gemaakt op ${nlDate(toISODate(new Date()))}`].filter(Boolean).join('  ·  ');
    const { bytes, pages } = await buildBundle(sel.list, (id) => db.getFile(id), {
      title: sel.title,
      subtitle,
      author: name,
      overview: $('opt-overview').checked,
      rasterize: rasterizeForExport,
      report,
      onProgress: (i, n) => busy(`PDF maken… ${i} van ${n}`),
    });
    busy('Excel-rapport maken…');
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const xlsx = buildReportWorkbook(report, { title: sel.title, name, createdAt: new Date() });
    state.exportResult = { blob, name: sel.fileName, xlsx, xlsxName: sel.xlsxName, ids: sel.list.map((i) => i.id), pages };
    $('res-name').textContent = sel.fileName;
    $('res-meta').textContent = `PDF · ${plural(sel.list.length, 'bon', 'bonnen')} · ${plural(pages, 'pagina', "pagina's")} · ${formatBytes(blob.size)}`;
    $('res-xlsx-name').textContent = sel.xlsxName;
    $('res-xlsx-meta').textContent = `Excel · btw € ${formatCents(report.totals.reclaim)} terug · aftrekbaar € ${formatCents(report.totals.deductible)} · ${formatBytes(xlsx.size)}`;
    const allSent = sel.list.every((i) => i.exportedAt);
    $('btn-mark').disabled = allSent;
    $('btn-mark').textContent = allSent ? 'Al gemarkeerd als verstuurd' : `Markeer ${plural(sel.list.length, 'bon', 'bonnen')} als verstuurd`;
    $('export-result').hidden = false;
    $('export-result').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) {
    showError(e);
  } finally {
    busy(false);
  }
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = el('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Deelmenu (Mail, Bewaar in Bestanden, …) of, als dat niet kan, downloaden. */
async function shareOrDownload(blob, name, type) {
  return shareFiles([{ blob, name, type }]);
}

async function shareFiles(list) {
  const files = list.map((f) => new File([f.blob], f.name, { type: f.type }));
  if (navigator.canShare && navigator.canShare({ files })) {
    try {
      await navigator.share({ files, title: list.map((f) => f.name).join(', ') });
      return true;
    } catch (e) {
      if (e && e.name === 'AbortError') return false;
    }
  }
  list.forEach((f, i) => setTimeout(() => downloadBlob(f.blob, f.name), i * 400));
  return true;
}

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

async function markExported() {
  const r = state.exportResult;
  if (!r) return;
  const now = new Date().toISOString();
  const changed = [];
  for (const id of r.ids) {
    const it = state.byId.get(id);
    if (it && !it.exportedAt) { it.exportedAt = now; it.exportName = r.name; it.updatedAt = now; changed.push(it); }
  }
  await db.putItems(changed);
  $('btn-mark').disabled = true;
  $('btn-mark').textContent = 'Gemarkeerd als verstuurd';
  render();
  toast(`${plural(changed.length, 'bon', 'bonnen')} gemarkeerd als verstuurd`);
}

function wireExport() {
  $('btn-export').onclick = () => {
    if (!state.items.length) { toast('Er zijn nog geen bonnen'); return; }
    openExport();
  };
  $('export-close').onclick = () => { hideView('view-export'); render(); };
  document.querySelectorAll('input[name="sel"]').forEach((r) => r.addEventListener('change', updateExportSummary));
  const pick = (value) => { const r = document.querySelector(`input[name="sel"][value="${value}"]`); if (r) r.checked = true; updateExportSummary(); };
  $('sel-quarter').addEventListener('change', () => pick('quarter'));
  $('sel-month').addEventListener('change', () => pick('month'));
  $('sel-from').addEventListener('change', () => pick('range'));
  $('sel-to').addEventListener('change', () => pick('range'));
  $('opt-overview').addEventListener('change', updateExportSummary);
  $('btn-make').onclick = makeExport;
  $('btn-share').onclick = async () => {
    const r = state.exportResult;
    if (r) await shareFiles([{ blob: r.blob, name: r.name, type: 'application/pdf' }, { blob: r.xlsx, name: r.xlsxName, type: XLSX_TYPE }]);
  };
  $('btn-share-pdf').onclick = async () => {
    const r = state.exportResult;
    if (r) await shareOrDownload(r.blob, r.name, 'application/pdf');
  };
  $('btn-share-xlsx').onclick = async () => {
    const r = state.exportResult;
    if (r) await shareOrDownload(r.xlsx, r.xlsxName, XLSX_TYPE);
  };
  $('btn-mark').onclick = markExported;
}

// ---------- instellingen, opslag en back-up ----------

async function fillSettings() {
  const s = state.settings;
  $('s-name').value = s.name || '';
  $('s-gray').checked = !!s.grayscale;
  $('s-overview').checked = !!s.overview;
  $('s-retention').value = String(retentionQuarters());
  $('s-btw').value = s.btwStatus || 'plichtig';
  $('s-rechtsvorm').value = s.rechtsvorm || 'ib';
  $('s-auto').value = s.auto || '';
  const sentCount = state.items.filter((i) => i.exportedAt).length;
  $('s-purge-sent').textContent = `Verstuurde bonnen nu verwijderen (${sentCount})`;
  $('s-purge-sent').disabled = !sentCount;
  fillRetentionHint();
  const bytes = state.items.reduce((a, i) => a + (i.bytes || 0), 0);
  let txt = `${plural(state.items.length, 'bon', 'bonnen')} · ${formatBytes(bytes)}`;
  try {
    if (navigator.storage && navigator.storage.persisted) {
      const p = await navigator.storage.persisted();
      txt += p ? ' · beschermd tegen automatisch opruimen.' : '. Zet de app op het beginscherm, dan is de opslag beter beschermd.';
    }
  } catch { /* niet beschikbaar */ }
  $('s-storage').textContent = txt;
  $('s-lastbackup').textContent = s.lastBackup ? `Laatste back-up: ${fmtLong.format(new Date(s.lastBackup))}.` : 'Er is nog geen back-up gemaakt.';
  $('s-version').textContent = `Versie ${VERSION}${isStandalone() ? ' · geïnstalleerd op het beginscherm' : ''}`;
  $('s-backup-share').hidden = !state.backup;
}

function fillRetentionHint() {
  const nR = Number($('s-retention').value);
  const R = Number.isFinite(nR) && nR >= 0 ? nR : 3;
  const now = new Date();
  const q = quarterFromIdx(quarterIdxOfDate(now));
  const until = quarterFromIdx(q.idx + R);
  const sample = `${q.year}-${String((q.q - 1) * 3 + 1).padStart(2, '0')}-01`;
  const exp = expiryDate(sample, R);
  $('s-retention-hint').textContent = `Bonnen uit ${quarterShort(q)} blijven in de app tot en met ${quarterShort(until)}; vanaf ${fmtLong.format(exp)} kun je ze opruimen. Alleen verstuurde bonnen, en pas nadat je op ‘Opruimen’ tikt.`;
}

function openSettings() {
  fillSettings();
  showView('view-settings');
}

const BACKUP_README = `Back-up van de Bonnen-app

In de map 'bonnen' staan alle bonnen (JPEG) en facturen (PDF).
In 'bonnen.json' staan de gegevens: datum, winkel, bedrag, toelichting en of de bon is verstuurd.

Terugzetten: open de Bonnen-app, ga naar Instellingen en kies 'Back-up terugzetten'.
Bonnen die al in de app staan, worden overgeslagen.
`;

async function makeBackup() {
  if (!state.items.length) { toast('Er zijn nog geen bonnen om te bewaren'); return; }
  await flushSave();
  busy('Back-up maken…');
  try {
    const zip = new ZipWriter();
    const meta = { app: 'bonnen-app', format: 1, version: VERSION, createdAt: new Date().toISOString(), settings: { ...state.settings }, items: [] };
    for (const it of state.items) {
      const file = await db.getFile(it.id);
      if (!file) continue;
      const thumb = await db.getThumb(it.id);
      const ext = file.type === 'application/pdf' ? 'pdf' : 'jpg';
      const path = `bonnen/${it.date || 'zonder-datum'}_${it.id.slice(0, 8)}.${ext}`;
      zip.add(path, file.data, new Date(it.updatedAt || Date.now()));
      let thumbPath = null;
      if (thumb) { thumbPath = `miniaturen/${it.id}.jpg`; zip.add(thumbPath, thumb.data); }
      meta.items.push({ ...it, file: path, fileType: file.type, thumb: thumbPath });
    }
    const enc = new TextEncoder();
    zip.add('bonnen.json', enc.encode(JSON.stringify(meta, null, 1)));
    zip.add('LEESMIJ.txt', enc.encode(BACKUP_README));
    const blob = zip.finish();
    state.backup = { blob, name: `Bonnen back-up ${toISODate(new Date())}.zip` };
    $('s-backup-share').hidden = false;
    $('s-backup-share').textContent = `Back-up delen of bewaren… (${formatBytes(blob.size)})`;
    toast('Back-up klaar. Tik op ‘Back-up delen of bewaren’ en kies bijvoorbeeld Bewaar in Bestanden.', 4200);
  } catch (e) {
    showError(e);
  } finally {
    busy(false);
  }
}

async function shareBackup() {
  const b = state.backup;
  if (!b) return;
  const ok = await shareOrDownload(b.blob, b.name, 'application/zip');
  if (ok) {
    await setSetting('lastBackup', new Date().toISOString());
    fillSettings();
    renderBanners();
  }
}

async function restoreBackup(file) {
  busy('Back-up lezen…');
  try {
    const zip = await readZip(file);
    const metaBuf = await zip.read('bonnen.json');
    if (!metaBuf) throw new Error('Dit is geen back-up van de bonnen-app.');
    const meta = JSON.parse(new TextDecoder().decode(metaBuf));
    if (meta.app !== 'bonnen-app' || !Array.isArray(meta.items)) throw new Error('Dit is geen back-up van de bonnen-app.');
    let added = 0; let skipped = 0;
    const wasEmpty = state.items.length === 0;
    for (const m of meta.items) {
      if (!m || !m.id || state.byId.has(m.id)) { skipped++; continue; }
      const data = await zip.read(m.file);
      if (!data) { skipped++; continue; }
      const thumb = m.thumb ? await zip.read(m.thumb) : null;
      const { file: _f, fileType, thumb: _t, ...item } = m;
      if (!wasEmpty || typeof item.pos !== 'number') item.pos = posForDate(item.date, item.id);
      await db.addRecord(item, { type: fileType || 'image/jpeg', data }, thumb ? { type: 'image/jpeg', data: thumb } : null);
      insertItem(item);
      if (item.ocrStatus === 'pending') enqueueOcr(item.id);
      added++;
      busy(`Back-up terugzetten… ${added}`);
    }
    if (meta.settings && wasEmpty) {
      for (const k of ['name', 'grayscale', 'overview', 'retention']) if (k in meta.settings) await setSetting(k, meta.settings[k]);
    }
    renumber();
    render();
    fillSettings();
    await ask(`${plural(added, 'bon', 'bonnen')} teruggezet.${skipped ? ` ${plural(skipped, 'bon stond', 'bonnen stonden')} er al.` : ''}`, { cancel: null });
  } catch (e) {
    showError(e);
  } finally {
    busy(false);
  }
}

function wireSettings() {
  $('btn-settings').onclick = openSettings;
  $('settings-close').onclick = () => { hideView('view-settings'); render(); };
  $('s-name').addEventListener('change', () => setSetting('name', $('s-name').value.trim()));
  $('s-gray').addEventListener('change', () => setSetting('grayscale', $('s-gray').checked));
  $('s-overview').addEventListener('change', () => setSetting('overview', $('s-overview').checked));
  $('s-retention').addEventListener('change', async () => {
    const n = Number($('s-retention').value);
    await setSetting('retention', Number.isFinite(n) && n >= 0 ? n : 3);
    fillRetentionHint();
    renderBanners();
  });
  $('s-btw').addEventListener('change', () => setSetting('btwStatus', $('s-btw').value));
  $('s-rechtsvorm').addEventListener('change', () => setSetting('rechtsvorm', $('s-rechtsvorm').value));
  $('s-auto').addEventListener('change', () => setSetting('auto', $('s-auto').value));
  $('s-purge-sent').onclick = async () => {
    const sent = state.items.filter((i) => i.exportedAt);
    if (!sent.length) return;
    const ok = await ask(`${plural(sent.length, 'verstuurde bon', 'verstuurde bonnen')} nu uit de app verwijderen?\n\nDe PDF's en Excel-bestanden die je hebt bewaard blijven je bewijs. Dit kan niet ongedaan worden gemaakt.`, { ok: 'Verwijderen', danger: true });
    if (!ok) return;
    const ids = sent.map((i) => i.id);
    await db.deleteRecords(ids);
    removeFromState(ids);
    fillSettings();
    render();
    toast(`${plural(ids.length, 'bon', 'bonnen')} verwijderd`);
  };
  $('s-backup').onclick = makeBackup;
  $('s-backup-share').onclick = shareBackup;
  $('s-restore').onclick = () => $('file-restore').click();
  $('file-restore').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (f) restoreBackup(f);
  });
}

// ---------- updates (service worker) ----------

function applyUpdate() {
  const reg = state.updateReg;
  if (reg && reg.waiting) {
    state.wantReload = true;
    reg.waiting.postMessage('SKIP_WAITING');
  } else {
    location.reload();
  }
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    const mark = () => { state.updateReg = reg; renderBanners(); };
    if (reg.waiting && navigator.serviceWorker.controller) mark();
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      if (!nw) return;
      nw.addEventListener('statechange', () => {
        if (nw.state === 'installed' && navigator.serviceWorker.controller) mark();
      });
    });
    setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
  }).catch((e) => console.warn('Service worker niet geregistreerd', e));
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (state.wantReload) location.reload();
  });
}

// ---------- opstarten ----------

function wireList() {
  $('btn-camera').onclick = () => $('file-camera').click();
  $('btn-add').onclick = () => $('file-add').click();
  for (const id of ['file-camera', 'file-add']) {
    $(id).addEventListener('change', (e) => {
      const files = [...(e.target.files || [])];
      e.target.value = '';
      if (files.length) handleFiles(files);
    });
  }
  let searchTimer = null;
  $('search').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.query = $('search').value;
      if (state.query) state.reorder = false;
      renderList();
    }, 120);
  });
  $('btn-reorder').onclick = () => { state.reorder = !state.reorder; renderList(); };
  document.querySelectorAll('.chip').forEach((c) => {
    c.addEventListener('click', () => {
      state.filter = state.filter === c.dataset.filter ? null : c.dataset.filter;
      if (state.filter) state.reorder = false;
      renderList();
    });
  });
  $('btn-sortdate').onclick = async () => {
    const ok = await ask('Alle bonnen weer in volgorde van datum zetten? Handmatige verschuivingen gaan dan verloren.', { ok: 'Op datum' });
    if (ok) sortAllByDate();
  };
}

async function start() {
  window.__bonnenStarted = true;
  document.getElementById('boot-error')?.remove();
  wireList();
  wireDetail();
  wireExport();
  wireSettings();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushSave(); });
  window.addEventListener('pagehide', () => { flushSave(); });
  try {
    await loadAll();
  } catch (e) {
    showError(new Error(`De opslag op deze telefoon kan niet worden geopend. ${e.message || ''}`));
    return;
  }
  render();
  // Tekst lezen dat nog niet gelukt is (bijvoorbeeld omdat de app werd gesloten) opnieuw proberen.
  for (const it of state.items) if (it.ocrStatus === 'pending' || it.ocrStatus === 'failed') enqueueOcr(it.id);
  registerServiceWorker();
  // Vraag de browser de gegevens niet automatisch op te ruimen.
  try {
    if (navigator.storage && navigator.storage.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch { /* niet beschikbaar */ }
}

start();
