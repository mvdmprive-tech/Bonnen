// Herkenning van datum, bedrag en winkel uit de tekst van een bon of factuur,
// plus kleine hulpfuncties voor datums, kwartalen en bedragen.
// Alles hier is puur (geen DOM), zodat het ook buiten de browser te testen is.

const MONTHS = {
  jan: 1, januari: 1, january: 1,
  feb: 2, februari: 2, february: 2,
  mrt: 3, maa: 3, maart: 3, mar: 3, march: 3,
  apr: 4, april: 4,
  mei: 5, may: 5,
  jun: 6, juni: 6, june: 6,
  jul: 7, juli: 7, july: 7,
  aug: 8, augustus: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  okt: 10, oct: 10, oktober: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

/** Kleine letters, zonder accenten (é → e), voor zoeken en herkennen. */
export function fold(s) {
  return (s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

export function pad2(n) {
  return String(n).padStart(2, '0');
}

/** Datum als 'JJJJ-MM-DD' in lokale tijd. */
export function toISODate(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** 'JJJJ-MM-DD' → Date (lokale middernacht), of null. */
export function fromISODate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** 'JJJJ-MM-DD' → 'DD-MM-JJJJ' (Nederlandse notatie). */
export function nlDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
}

function validDate(y, m, d) {
  if (y < 2000 || y > 2099 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return dt;
}

function fullYear(y) {
  const n = +y;
  if (String(y).length === 2) return 2000 + n;
  return n;
}

// Typische OCR-fouten in cijfergroepen herstellen: O→0, l/I/|→1, S→5, B→8.
function fixDigits(s) {
  return s.replace(/[OoDQ]/g, '0').replace(/[lI|!]/g, '1').replace(/[S]/g, '5').replace(/[B]/g, '8');
}

const DATE_DMY = /(?<![\dA-Za-z])([\dOoIl|]{1,2})\s?[-/.]\s?([\dOoIl|]{1,2})\s?[-/.]\s?((?:20)?[\dOoIl|]{2})(?![\d])/g;
const DATE_YMD = /(?<!\d)(20\d{2})\s?[-/.]\s?(\d{1,2})\s?[-/.]\s?(\d{1,2})(?!\d)/g;
const DATE_TEXT = /(?<!\d)(\d{1,2})\s*[.\-\s]\s*(januari|january|februari|february|maart|march|april|augustus|august|september|oktober|october|november|december|jan|feb|mrt|maa|mar|apr|mei|may|juni|june|jun|juli|july|jul|aug|sept|sep|okt|oct|nov|dec)\.?(?:\s*[.\-\s]\s*(\d{4}|\d{2})(?![\d:.,]))?(?![a-z])/gi;

/**
 * Zoekt de meest waarschijnlijke bon- of factuurdatum.
 * @returns {string|null} 'JJJJ-MM-DD'
 */
export function detectDate(text, { today = new Date() } = {}) {
  if (!text) return null;
  const lines = text.split(/\r?\n/);
  const todayMid = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const maxFuture = new Date(todayMid.getTime() + 2 * 86400000);
  const minPast = new Date(todayMid.getFullYear() - 3, todayMid.getMonth(), todayMid.getDate());
  const candidates = [];
  let order = 0;

  lines.forEach((line, li) => {
    const f = fold(line);
    let ctx = 0;
    if (/factuurdatum|invoice date|orderdatum|bondatum|aankoopdatum|transactiedatum|datum\s*:/.test(f)) ctx += 5;
    else if (/datum|date|dag/.test(f)) ctx += 3;
    if (/verval|due|geldig|houdbaar|tht|uiterlijk|leverdatum|delivery|periode|t\/m|tot en met|geboort/.test(f)) ctx -= 6;
    if (/\b\d{1,2}:\d{2}(?::\d{2})?\b/.test(line)) ctx += 2;
    // De regel ervoor kan het label bevatten ("Factuurdatum" en datum op volgende regel).
    if (li > 0 && /factuurdatum|invoice date|^\s*datum\s*:?\s*$/.test(fold(lines[li - 1]))) ctx += 3;

    const push = (dt, pos, bonus = 0) => {
      if (!dt) return;
      let score = ctx + bonus;
      if (dt > maxFuture) score -= 20;
      if (dt < minPast) score -= 8;
      candidates.push({ iso: toISODate(dt), score, order: order++ + pos / 1000 });
    };

    for (const m of line.matchAll(DATE_DMY)) {
      const d = +fixDigits(m[1]);
      const mo = +fixDigits(m[2]);
      const y = fullYear(fixDigits(m[3]));
      push(validDate(y, mo, d), m.index);
    }
    for (const m of line.matchAll(DATE_YMD)) {
      push(validDate(+m[1], +m[2], +m[3]), m.index, 1);
    }
    for (const m of line.matchAll(DATE_TEXT)) {
      const mo = MONTHS[fold(m[2])];
      let y;
      let bonus = 1;
      if (m[3]) y = fullYear(m[3]);
      else {
        // Geen jaartal: neem het jaar waarin de datum het dichtst bij vandaag in het verleden ligt.
        y = todayMid.getFullYear();
        const probe = validDate(y, mo, +m[1]);
        if (probe && probe > maxFuture) y -= 1;
        bonus = -1;
      }
      push(validDate(y, mo, +m[1]), m.index, bonus);
    }
  });

  if (!candidates.length) return null;
  candidates.sort((a, b) => b.score - a.score || a.order - b.order);
  return candidates[0].score > -10 ? candidates[0].iso : null;
}

/** Tekst als '1.234,56' / '1234.56' / '23,45' → centen (integer), of null. */
export function parseAmount(str) {
  if (str == null) return null;
  let s = String(str).trim().replace(/[€\s]|eur(o)?/gi, '');
  if (!s) return null;
  let neg = false;
  if (/^-|-$/.test(s)) { neg = true; s = s.replace(/-/g, ''); }
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  let intPart; let decPart = '';
  const dec = Math.max(lastComma, lastDot);
  if (dec >= 0 && s.length - dec - 1 <= 2 && s.length - dec - 1 > 0) {
    intPart = s.slice(0, dec).replace(/[.,]/g, '');
    decPart = s.slice(dec + 1);
  } else {
    intPart = s.replace(/[.,]/g, '');
  }
  if (!/^\d+$/.test(intPart || '0') || !/^\d*$/.test(decPart)) return null;
  const cents = parseInt(intPart || '0', 10) * 100 + parseInt((decPart + '00').slice(0, 2), 10);
  if (!Number.isFinite(cents)) return null;
  return neg ? -cents : cents;
}

/** Centen → '1.234,56' */
export function formatCents(c) {
  if (c == null || !Number.isFinite(c)) return '';
  const neg = c < 0;
  const abs = Math.abs(Math.round(c));
  const euros = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${neg ? '-' : ''}${euros},${pad2(abs % 100)}`;
}

const AMOUNT_RE = /(?<![\d.,])(-?\d{1,3}(?:\.\d{3})+|-?\d+)\s?[,.]\s?(\d{2})(?![\d%]|[.,]\d)/g;

/**
 * Zoekt het totaalbedrag van een bon of factuur.
 * @returns {number|null} centen
 */
export function detectAmount(text) {
  if (!text) return null;
  const lines = text.split(/\r?\n/);
  const found = [];
  const totalWord = (f) => /(^|[^a-z])(totaal|total|totale|tot\.)([^a-z]|$)/.test(f) && !/sub\s?-?tota/.test(f);
  lines.forEach((line, li) => {
    const f = fold(line);
    let ctx = 0;
    if (/te betalen|te voldoen|amount due|totaal te|totaalbedrag|eindtotaal|grand total/.test(f)) ctx = 7;
    else if (totalWord(f)) ctx = 6;
    else if (/(^|[^a-z])(pin|pinnen|betaald|paid|maestro|v pay|vpay|visa|mastercard|contactloos|bankpas|ideal)([^a-z]|$)/.test(f)) ctx = 3;
    else if (/sub\s?-?tota/.test(f)) ctx = 2;
    else if (/bedrag/.test(f)) ctx = 2;
    if (/btw|vat|tax|%|excl|netto/.test(f) && ctx < 6) ctx -= 4;
    if (/wisselgeld|retour|change|terug|korting|discount|spaar|bespaard|statiegeld/.test(f)) ctx -= 6;
    if (/contant|cash/.test(f)) ctx -= 2;
    if (ctx <= 0 && li > 0) {
      const prev = fold(lines[li - 1]);
      if (/te betalen|totaalbedrag/.test(prev) || (totalWord(prev) && !/\d[,.]\d{2}/.test(prev))) ctx = 5;
    }
    for (const m of line.matchAll(AMOUNT_RE)) {
      const cents = parseAmount(`${m[1]},${m[2]}`);
      if (cents == null || cents <= 0 || cents > 10000000) continue;
      found.push({ cents, score: ctx, li });
    }
  });
  const good = found.filter((x) => x.score >= 3);
  if (!good.length) return null;
  good.sort((a, b) => b.score - a.score || b.cents - a.cents);
  return good[0].cents;
}

const SUPPLIER_STOP = /kassabon|kassa|bon\s?nr|bonnummer|datum|date|tijd|time|tel[:.\s]|telefoon|btw|vat|kvk|iban|factuur|invoice|pagina|page|welkom|bedankt|dank u|filiaal|adres|klant|order|bestel|aan:|to:|http|@|^\s*\d/;
const MAIL_DOMAINS = /^(gmail|hotmail|outlook|live|icloud|me|yahoo|ziggo|kpnmail|kpn|xs4all|planet|home|belastingdienst|kvk|google|apple|microsoft)$/;

/** Gok voor de winkel of leverancier (eerste bruikbare regel, of de domeinnaam). */
export function detectSupplier(text) {
  if (!text) return '';
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  for (const line of lines.slice(0, 8)) {
    const f = fold(line);
    const letters = (line.match(/[A-Za-zÀ-ÿ]/g) || []).length;
    if (letters < 3 || letters / line.length < 0.55) continue;
    if (SUPPLIER_STOP.test(f)) continue;
    if (/^[a-z]{1,2}( [a-z]{1,2})*$/i.test(line)) continue; // losse letters (ruis)
    return tidyName(line).slice(0, 60);
  }
  const dm = /\b(?:www\.)?([a-z0-9][a-z0-9-]{1,40})\.(nl|com|be|de|eu|net|org|shop|store|io)\b/i.exec(text);
  if (dm && !MAIL_DOMAINS.test(dm[1].toLowerCase())) {
    const n = dm[1].replace(/-/g, ' ');
    return n.charAt(0).toUpperCase() + n.slice(1);
  }
  return '';
}

function tidyName(line) {
  let s = line.replace(/[|_*=~#<>]+/g, ' ').replace(/\s+/g, ' ').trim();
  // GEHEEL IN HOOFDLETTERS → Elk Woord Met Hoofdletter (behalve korte afkortingen).
  if (s.length > 4 && s === s.toUpperCase() && /[A-Z]{3}/.test(s)) {
    s = s.toLowerCase().replace(/(^|[\s\-/&.])([a-zà-ÿ])/g, (m, a, b) => a + b.toUpperCase());
  }
  return s;
}

/** Kwartaal van een 'JJJJ-MM-DD'-datum. idx = jaar*4 + (kwartaal-1), handig om te rekenen. */
export function quarterOf(iso) {
  const d = fromISODate(iso);
  if (!d) return null;
  const q = Math.floor(d.getMonth() / 3) + 1;
  return { year: d.getFullYear(), q, idx: d.getFullYear() * 4 + (q - 1), key: `${d.getFullYear()}-Q${q}` };
}

export function quarterIdxOfDate(date) {
  return date.getFullYear() * 4 + Math.floor(date.getMonth() / 3);
}

/**
 * Mag een bon uit de app worden opgeruimd?
 * Een bon blijft staan tot en met `retention` volle kwartalen na het kwartaal van de bon.
 * Voorbeeld met 3: een bon uit Q1 2027 blijft t/m Q4 2027 en mag vanaf 1 januari 2028 weg.
 */
export function isExpired(iso, retention, now = new Date()) {
  const q = quarterOf(iso);
  if (!q) return false;
  return quarterIdxOfDate(now) > q.idx + retention;
}

/** Vanaf welke datum mag een bon weg? (eerste dag van het kwartaal ná de bewaarperiode) */
export function expiryDate(iso, retention) {
  const q = quarterOf(iso);
  if (!q) return null;
  const idx = q.idx + retention + 1;
  const y = Math.floor(idx / 4);
  const m = (idx % 4) * 3;
  return new Date(y, m, 1);
}

/**
 * Zoekt btw-bedragen per tarief op een bon of factuur, bijvoorbeeld
 * 'BTW 9% over 18,96   1,71' of 'BTW 21%  10,50' of een tabel '21% 8,68 41,31 49,99'.
 * @returns {{vat21: number|null, vat9: number|null, zero: boolean}|null} bedragen in centen
 */
export function detectVat(text) {
  if (!text) return null;
  const lines = text.split(/\r?\n/);
  const found = { 21: null, 9: null };
  let zero = false;
  lines.forEach((line, li) => {
    const f = fold(line);
    const prev = li > 0 ? fold(lines[li - 1]) : '';
    const ctx = /btw|b\.t\.w|vat|omzetbelasting|tarief/.test(f) || /btw|vat/.test(prev);
    if (/verlegd|reverse charge|btw\s*0\s?%|0\s?%\s*btw|vrijgesteld van (btw|omzetbelasting)/.test(f)) zero = true;
    const totalLine = /totaal|total|incl|te betalen|excl/.test(f);
    for (const rate of [21, 9]) {
      const re = new RegExp(`(?<![\\d,.])${rate}(?:[,.]0{1,2})?\\s?%`);
      if (!re.test(line)) continue;
      const cleaned = line.replace(re, ' ');
      const amounts = [...cleaned.matchAll(AMOUNT_RE)].map((m) => parseAmount(`${m[1]},${m[2]}`)).filter((a) => a != null && a > 0);
      if (!amounts.length) continue;
      let vat = null;
      // Een bedrag dat precies de btw is over een ander bedrag (excl. of incl. btw) op dezelfde regel.
      for (const a of amounts) {
        for (const b of amounts) {
          if (a >= b) continue;
          const tol = Math.max(2, Math.round(a * 0.01));
          if (Math.abs(a - Math.round((b * rate) / 100)) <= tol || Math.abs(a - Math.round((b * rate) / (100 + rate))) <= tol) {
            vat = a;
            break;
          }
        }
        if (vat != null) break;
      }
      if (vat == null && ctx && !totalLine && amounts.length === 1) vat = amounts[0];
      if (vat != null && found[rate] == null) found[rate] = vat;
    }
  });
  if (found[21] == null && found[9] == null && !zero) return null;
  return { vat21: found[21], vat9: found[9], zero };
}

/** Btw-instelling voor een bon op basis van de herkende btw-regels en het totaal. */
export function vatFromText(text, totalCents) {
  const d = detectVat(text);
  if (!d) return null;
  const { vat21, vat9, zero } = d;
  const known = Number.isFinite(totalCents);
  if (vat21 != null && vat9 != null) return { vatMode: 'mixed', vat21Cents: vat21, vat9Cents: vat9 };
  if (vat21 != null) {
    if (!known || Math.abs(Math.round((totalCents * 21) / 121) - vat21) <= 2) return { vatMode: '21' };
    return { vatMode: 'mixed', vat21Cents: vat21, vat9Cents: 0 };
  }
  if (vat9 != null) {
    if (!known || Math.abs(Math.round((totalCents * 9) / 109) - vat9) <= 2) return { vatMode: '9' };
    return { vatMode: 'mixed', vat21Cents: 0, vat9Cents: vat9 };
  }
  if (zero) return { vatMode: '0' };
  return null;
}

const CATEGORY_HINTS = [
  ['auto', /\b(shell|esso|texaco|tinq|tango|q8|avia|gulf|argos|bp|total ?energies)\b|brandstof|euro ?95|\be10\b|diesel|benzine|\blpg\b|laadpaal|parkeer|parking|q-park|apcoa|wasstraat|carwash|\bapk\b|garage|autoschade|banden/],
  ['telecom', /\b(kpn|vodafone|odido|t-mobile|ziggo|tele2|simyo|lebara|lycamobile|youfone|hollandsnieuwe)\b|mobiel abonnement|internetabonnement/],
  ['verzekeringen', /verzekering|assurantie|polis(nummer)?\b|premie/],
  ['representatie', /restaurant|\bcaf[eé]\b|eetcaf[eé]|lunchroom|brasserie|bistro|pizzeria|trattoria|grand ?caf[eé]|horeca|bediening|fooi|\bbar\b|tafel ?\d/],
  ['software', /\b(adobe|microsoft|office ?365|google workspace|dropbox|jetbrains|github|canva|zoom\.us|1password|apple\.com\/bill|app store)\b|licentie|software|abonnement .*app/],
  ['hardware', /\b(laptop|notebook|macbook|ipad|monitor|beeldscherm|toetsenbord|webcam|printer|harde schijf|ssd|usb-c hub|docking ?station)\b/],
  ['kantoor', /printpapier|papier a4|\bnietjes\b|nietmachine|balpen|\bpennen\b|\bmappen\b|ordner|enveloppen|post-it|plakband|kantoorartikel|inktcartridge|\binkt\b|cartridge|\btoner\b|schrift|notitieblok|staples|office centre|bruna/],
  ['advies', /advies|consult|accountant|administratiekantoor|notaris|juridisch|belastingadvies/],
];

/** Voorstel voor de kostencategorie op basis van de tekst van de bon (of leeg). */
export function suggestCategory(text) {
  const f = fold(text || '');
  if (!f.trim()) return '';
  for (const [id, re] of CATEGORY_HINTS) if (re.test(f)) return id;
  return '';
}
