// Het btw- en kostenrapport als Excel-bestand: werkblad 'Rapport' (samenvatting voor de
// boekhouder) en werkblad 'Bonnen' (alle bonnen met btw per tarief en aftrekbaar deel).

import { buildXlsx, S, excelDate, colName } from './xlsx.js';
import { CATEGORIES, pctLabel } from './fiscaal.js';
import { nlDate } from './parse.js';

const eur = (c) => Math.round(c) / 100;
const MODE_LABEL = { 21: '21%', 9: '9%', 0: '0%', mixed: 'gemengd' };

/**
 * @param report  uitkomst van buildReport()
 * @param meta    { title, period, name, createdAt (Date) }
 */
export function buildReportWorkbook(report, meta) {
  const bonnen = bonnenSheet(report);
  const rapport = rapportSheet(report, meta, bonnen.ref);
  return buildXlsx([rapport, bonnen.sheet], { title: meta.title, author: meta.name || '', app: "J'es bonnen" });
}

function bonnenSheet(report) {
  const head = ['Nr', 'Datum', 'Winkel / leverancier', 'Categorie', 'Toelichting', 'Bedrag incl. btw', 'Btw-tarief',
    'Btw 21%', 'Btw 9%', 'Grondslag 0%', 'Zakelijk deel', 'Terug te vragen btw', 'Kosten (excl. terug te vragen btw)',
    'Aftrekbaar %', 'Fiscaal aftrekbaar', 'Investering (afschrijven)', 'Opmerking', 'Status'];
  const rows = [head.map((h) => ({ v: h, s: S.header }))];
  report.rows.forEach(({ item, r }, i) => {
    const note = [r.vatWhy, r.pctWhy, ...r.notes].filter(Boolean).join('; ');
    rows.push([
      { v: i + 1, s: S.int },
      excelDate(item.date) != null ? { v: excelDate(item.date), s: S.date } : '',
      item.supplier || '',
      r.category.label,
      { v: item.annotation || '', s: S.wrap },
      r.ok ? { v: eur(r.total), s: S.money } : '',
      MODE_LABEL[r.mode] || '',
      r.ok ? { v: eur(r.vat21), s: S.money } : '',
      r.ok ? { v: eur(r.vat9), s: S.money } : '',
      r.ok ? { v: eur(r.net0), s: S.money } : '',
      r.ok ? { v: r.share, s: S.pct } : '',
      r.ok ? { v: eur(r.reclaim), s: S.money } : '',
      r.ok ? { v: eur(r.cost), s: S.money } : '',
      r.ok && !r.isAsset ? { v: r.pct, s: S.pct } : '',
      r.ok ? { v: eur(r.deductible), s: S.money } : '',
      r.ok ? { v: eur(r.asset), s: S.money } : '',
      { v: note, s: S.wrap },
      item.exportedAt ? `verstuurd ${nlDate((item.exportedAt || '').slice(0, 10))}` : 'nieuw',
    ]);
  });
  const n = report.rows.length;
  const last = n + 1;
  const sum = (col, cents) => ({ f: `SUM(${col}2:${col}${last})`, v: eur(cents), s: S.totalMoney });
  const t = report.totals;
  rows.push([
    { v: 'Totaal', s: S.totalText }, { v: '', s: S.totalText }, { v: '', s: S.totalText }, { v: '', s: S.totalText }, { v: '', s: S.totalText },
    sum('F', t.total), { v: '', s: S.totalText },
    sum('H', report.rate[21].vat), sum('I', report.rate[9].vat), sum('J', report.rate[0].net),
    { v: '', s: S.totalText }, sum('L', t.reclaim), sum('M', t.cost), { v: '', s: S.totalText },
    sum('O', t.deductible), sum('P', t.asset), { v: '', s: S.totalText }, { v: '', s: S.totalText },
  ]);
  return {
    sheet: {
      name: 'Bonnen',
      rows,
      cols: [5, 11, 24, 24, 36, 12, 9, 10, 10, 11, 9, 13, 15, 10, 13, 13, 44, 16],
      freeze: 1,
      autoFilter: `A1:${colName(head.length - 1)}${last}`,
    },
    ref: { first: 2, last },
  };
}

function rapportSheet(report, meta, ref) {
  const t = report.totals;
  const rows = [];
  const R = (row) => rows.push(row);
  const blank = () => rows.push(null);
  const created = meta.createdAt || new Date();
  const stamp = `${nlDate(created.toISOString().slice(0, 10))} ${String(created.getHours()).padStart(2, '0')}:${String(created.getMinutes()).padStart(2, '0')}`;
  R([{ v: 'Btw- en kostenrapport', s: S.title }]);
  R([{ v: meta.title || '', s: S.bold }]);
  if (meta.name) R([meta.name]);
  R([`${t.count} ${t.count === 1 ? 'bon' : 'bonnen'} · gemaakt op ${stamp}`]);
  blank();

  R([{ v: 'Voor de boekhouder', s: S.bold }]);
  const b = `Bonnen!`;
  R(['Terug te vragen btw (voorbelasting)', { f: `${b}L${ref.last + 1}`, v: eur(t.reclaim), s: S.boldMoney }]);
  R(['Fiscaal aftrekbare kosten', { f: `${b}O${ref.last + 1}`, v: eur(t.deductible), s: S.boldMoney }]);
  R(['Investeringen (afschrijven, niet in de kosten)', { f: `${b}P${ref.last + 1}`, v: eur(t.asset), s: S.money }]);
  R(['Totaal uitgegeven (incl. btw)', { f: `${b}F${ref.last + 1}`, v: eur(t.total), s: S.money }]);
  blank();

  R(['Btw per tarief', 'Grondslag (excl. btw)', 'Btw', 'Terug te vragen', 'Niet terug te vragen'].map((h) => ({ v: h, s: S.header })));
  const first = rows.length + 1;
  for (const k of [21, 9, 0]) {
    const x = report.rate[k];
    const r = rows.length + 1;
    R([
      `${k}%`,
      { v: eur(x.net), s: S.money },
      { v: eur(x.vat), s: S.money },
      { v: eur(x.reclaim), s: S.money },
      { f: `C${r}-D${r}`, v: eur(x.vat - x.reclaim), s: S.money },
    ]);
  }
  const lastRate = rows.length;
  R([
    { v: 'Totaal', s: S.totalText },
    { f: `SUM(B${first}:B${lastRate})`, v: eur(report.rate[21].net + report.rate[9].net + report.rate[0].net), s: S.totalMoney },
    { f: `SUM(C${first}:C${lastRate})`, v: eur(report.rate[21].vat + report.rate[9].vat), s: S.totalMoney },
    { f: `SUM(D${first}:D${lastRate})`, v: eur(t.reclaim), s: S.totalMoney },
    { f: `SUM(E${first}:E${lastRate})`, v: eur(report.rate[21].vat + report.rate[9].vat - t.reclaim), s: S.totalMoney },
  ]);
  blank();

  R(['Kosten per categorie', 'Aantal', 'Bedrag incl. btw', 'Terug te vragen btw', 'Kosten', 'Aftrekbaar %', 'Fiscaal aftrekbaar', 'Investering', 'Niet aftrekbaar']
    .map((h) => ({ v: h, s: S.header })));
  const cFirst = rows.length + 1;
  const byId = new Map(report.categories.map((c) => [c.id, c]));
  const list = [...CATEGORIES.map((c) => byId.get(c.id) || { id: c.id, label: c.label, count: 0, total: 0, reclaim: 0, cost: 0, deductible: 0, asset: 0, nonDeductible: 0, pct: null }),
    ...(byId.has('') ? [byId.get('')] : [])];
  for (const c of list) {
    R([
      c.label,
      { v: c.count, s: S.int },
      { v: eur(c.total), s: S.money },
      { v: eur(c.reclaim), s: S.money },
      { v: eur(c.cost), s: S.money },
      c.count && c.pct != null ? { v: c.pct, s: S.pct } : (c.onlyAssets ? 'afschrijven' : (c.count ? pctLabel(null) : '')),
      { v: eur(c.deductible), s: S.money },
      { v: eur(c.asset), s: S.money },
      { v: eur(c.nonDeductible), s: S.money },
    ]);
  }
  const cLast = rows.length;
  const tot = (col, cents) => ({ f: `SUM(${col}${cFirst}:${col}${cLast})`, v: eur(cents), s: S.totalMoney });
  R([
    { v: 'Totaal', s: S.totalText },
    { f: `SUM(B${cFirst}:B${cLast})`, v: t.counted, s: S.totalInt },
    tot('C', t.total), tot('D', t.reclaim), tot('E', t.cost), { v: '', s: S.totalText },
    tot('G', t.deductible), tot('H', t.asset), tot('I', t.nonDeductible),
  ]);
  blank();

  if (report.warnings.length) {
    R([{ v: 'Let op', s: S.bold }]);
    for (const w of report.warnings) R([w]);
    blank();
  }
  R([{ v: 'Uitgangspunten', s: S.bold }]);
  for (const a of report.assumptions) R([{ v: a, s: S.muted }]);
  return { name: 'Rapport', rows, cols: [46, 18, 16, 18, 16, 13, 17, 13, 15] };
}
