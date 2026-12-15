// Belastingregels voor het btw- en kostenrapport (Nederland, 2026).
// De app rekent een voorstel uit; de boekhouder controleert en beslist.
//
// Uitgangspunten:
// - Btw op zakelijke kosten is terug te vragen als voorbelasting, behalve bij de KOR of bij
//   vrijgestelde prestaties, en behalve btw op eten en drinken in de horeca.
// - Is de btw niet terug te vragen, dan hoort de btw bij de kosten.
// - Gemengde kosten (representatie, eten en drinken): 80% aftrekbaar in de inkomstenbelasting,
//   73,5% in de vennootschapsbelasting (de drempelregeling kan de boekhouder kiezen).
// - Privéauto: autokosten niet aftrekbaar van de winst (kilometervergoeding), btw over gebruik
//   en onderhoud wel voor het zakelijke deel.
// - Bedrijfsmiddelen vanaf € 450 (excl. btw) worden afgeschreven: apart vermeld, niet als kosten.

export const CATEGORIES = [
  { id: 'software', label: 'Licenties en software', vat: '21', asset: true },
  { id: 'hardware', label: 'Hardware', vat: '21', asset: true },
  { id: 'auto', label: 'Auto', vat: '21' },
  { id: 'representatie', label: 'Representatie horeca en relaties', vat: '9', limited: true, horeca: true },
  { id: 'kantoor', label: 'Kantoorartikelen', vat: '21', asset: true },
  { id: 'advies', label: 'Advies', vat: '21' },
  { id: 'verzekeringen', label: 'Verzekeringen', vat: '0' },
  { id: 'telecom', label: 'Telecom', vat: '21' },
  { id: 'overig', label: 'Overige bedrijfskosten', vat: '21', asset: true },
  { id: 'uitbesteed', label: 'Uitbesteed werk', vat: '21' },
];
export const CATEGORY_BY_ID = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));
export const NO_CATEGORY = { id: '', label: 'Geen categorie', vat: '21' };
export const ASSET_THRESHOLD = 45000; // € 450
export const FISCAL_DEFAULTS = { btwStatus: 'plichtig', rechtsvorm: 'ib', auto: '' };

export const VAT_MODES = { 21: '21%', 9: '9%', 0: '0%', mixed: 'Gemengd' };

export function categoryOf(item) {
  return CATEGORY_BY_ID[item && item.category] || NO_CATEGORY;
}

export function limitedPct(settings) {
  return settings && settings.rechtsvorm === 'bv' ? 0.735 : 0.8;
}

/** Het btw-tarief dat voor een bon geldt: gekozen of herkend, anders de standaard van de categorie. */
export function effectiveVatMode(item) {
  if (item && ['21', '9', '0', 'mixed'].includes(item.vatMode)) return item.vatMode;
  return categoryOf(item).vat || '21';
}

/** Splitst het totaalbedrag in grondslag en btw per tarief. */
export function vatSplit(item) {
  const total = item.amountCents;
  const mode = effectiveVatMode(item);
  const out = { mode, net21: 0, vat21: 0, net9: 0, vat9: 0, net0: 0, mismatch: false };
  if (!Number.isFinite(total)) return out;
  if (mode === '21') {
    out.vat21 = Math.round((total * 21) / 121);
    out.net21 = total - out.vat21;
  } else if (mode === '9') {
    out.vat9 = Math.round((total * 9) / 109);
    out.net9 = total - out.vat9;
  } else if (mode === '0') {
    out.net0 = total;
  } else {
    out.vat21 = Math.max(0, Math.round(item.vat21Cents || 0));
    out.vat9 = Math.max(0, Math.round(item.vat9Cents || 0));
    out.net21 = Math.round((out.vat21 * 100) / 21);
    out.net9 = Math.round((out.vat9 * 100) / 9);
    out.net0 = total - out.net21 - out.vat21 - out.net9 - out.vat9;
    if (out.net0 < 0) {
      // Teruggerekende grondslagen wijken door afronding een paar cent af; dat wegwerken.
      // Grotere verschillen betekenen dat de btw-bedragen niet kloppen: melden.
      if (out.net0 < -10) out.mismatch = true;
      if (out.net21 >= out.net9 && out.net21 >= -out.net0) out.net21 += out.net0;
      else if (out.net9 >= -out.net0) out.net9 += out.net0;
      out.net0 = 0;
    }
  }
  return out;
}

/** Berekent voor één bon: terug te vragen btw, kosten en fiscaal aftrekbaar deel. */
export function computeItem(item, settings = {}) {
  const s = { ...FISCAL_DEFAULTS, ...settings };
  const cat = categoryOf(item);
  const total = Number.isFinite(item.amountCents) ? item.amountCents : null;
  const notes = [];
  const base = { ok: false, total, category: cat, notes, reclaim: 0, reclaim21: 0, reclaim9: 0, deductible: 0, asset: 0, cost: 0, vatTotal: 0 };
  if (total == null) {
    notes.push('Bedrag ontbreekt: telt niet mee in het rapport.');
    return { ...base, ...vatSplit(item), mode: effectiveVatMode(item), share: 1, pct: 1, vatOk: false, ruleVatOk: false, vatWhy: '', pctWhy: '' };
  }
  const split = vatSplit(item);
  if (split.mismatch) notes.push('De btw-bedragen passen niet bij het totaal. Controleer ze.');
  const pctShare = Number.isFinite(item.businessPct) ? item.businessPct : 100;
  const share = Math.min(100, Math.max(0, pctShare)) / 100;
  const vatTotal = split.vat21 + split.vat9;

  // Mag de btw worden teruggevraagd?
  let ruleVatOk = true;
  let vatWhy = '';
  if (s.btwStatus === 'kor') { ruleVatOk = false; vatWhy = 'KOR: geen btw terugvragen'; }
  else if (s.btwStatus === 'vrijgesteld') { ruleVatOk = false; vatWhy = 'vrijgesteld van btw: geen btw terugvragen'; }
  else if (cat.horeca) { ruleVatOk = false; vatWhy = 'btw op eten en drinken in de horeca is niet terug te vragen'; }
  let vatOk = ruleVatOk;
  if (s.btwStatus === 'plichtig' && typeof item.vatDeductOverride === 'boolean' && item.vatDeductOverride !== ruleVatOk) {
    vatOk = item.vatDeductOverride;
    vatWhy = vatOk ? 'handmatig: btw wel terugvragen' : 'handmatig: btw niet terugvragen';
  }
  const reclaim21 = vatOk ? Math.round(split.vat21 * share) : 0;
  const reclaim9 = vatOk ? Math.round(split.vat9 * share) : 0;
  const reclaim = reclaim21 + reclaim9;

  // Kosten voor de winst: het zakelijke deel, zonder de btw die je terugkrijgt.
  const businessTotal = Math.round(total * share);
  const cost = businessTotal - reclaim;

  // Welk deel is fiscaal aftrekbaar?
  let pct = 1;
  let pctWhy = '';
  if (cat.limited) {
    pct = limitedPct(s);
    pctWhy = s.rechtsvorm === 'bv' ? 'gemengde kosten: 73,5% aftrekbaar' : 'gemengde kosten: 80% aftrekbaar';
  }
  if (cat.id === 'auto' && s.auto === 'prive') {
    pct = 0;
    pctWhy = 'privéauto: kosten niet aftrekbaar (kilometervergoeding)';
  }
  if (cat.id === 'auto' && !s.auto) notes.push('Kies in Instellingen of de auto zakelijk of privé is; nu gerekend als auto van de zaak.');

  // Bedrijfsmiddel van € 450 of meer: afschrijven in plaats van in één keer aftrekken.
  const price = vatOk ? total - vatTotal : total; // aanschafprijs: excl. btw als je de btw terugkrijgt
  const isAsset = !!cat.asset && price >= ASSET_THRESHOLD;
  if (isAsset) notes.push('Bedrijfsmiddel vanaf € 450: de boekhouder schrijft dit af.');
  const deductible = isAsset ? 0 : Math.round(cost * pct);
  const asset = isAsset ? cost : 0;
  const nonDeductible = total - reclaim - deductible - asset;
  if (share < 1) notes.push(`Alleen het zakelijke deel (${Math.round(share * 100)}%) telt mee.`);

  return {
    ok: true, total, category: cat, notes, mode: split.mode,
    net21: split.net21, vat21: split.vat21, net9: split.net9, vat9: split.vat9, net0: split.net0, vatTotal, price,
    share, vatOk, ruleVatOk, vatWhy, reclaim21, reclaim9, reclaim, cost, pct, pctWhy, isAsset, deductible, asset, nonDeductible,
  };
}

/** Rapport over een reeks bonnen: btw per tarief, kosten per categorie en totalen. */
export function buildReport(items, settings = {}) {
  const s = { ...FISCAL_DEFAULTS, ...settings };
  const rows = items.map((item) => ({ item, r: computeItem(item, s) }));
  const rate = {
    21: { net: 0, vat: 0, reclaim: 0 },
    9: { net: 0, vat: 0, reclaim: 0 },
    0: { net: 0, vat: 0, reclaim: 0 },
  };
  const cats = new Map();
  const totals = { count: items.length, counted: 0, total: 0, reclaim: 0, cost: 0, deductible: 0, asset: 0, nonDeductible: 0 };
  let missingAmount = 0;
  let missingCategory = 0;
  let autoUnset = false;
  let mismatches = 0;
  for (const { item, r } of rows) {
    if (!item.category) missingCategory++;
    if (!r.ok) { missingAmount++; continue; }
    if (r.notes.some((n) => n.startsWith('De btw-bedragen'))) mismatches++;
    if (r.category.id === 'auto' && !s.auto) autoUnset = true;
    totals.counted++;
    totals.total += r.total;
    totals.reclaim += r.reclaim;
    totals.cost += r.cost;
    totals.deductible += r.deductible;
    totals.asset += r.asset;
    totals.nonDeductible += r.nonDeductible;
    rate[21].net += r.net21; rate[21].vat += r.vat21; rate[21].reclaim += r.reclaim21;
    rate[9].net += r.net9; rate[9].vat += r.vat9; rate[9].reclaim += r.reclaim9;
    rate[0].net += r.net0;
    const key = r.category.id;
    if (!cats.has(key)) cats.set(key, { id: key, label: r.category.label, count: 0, total: 0, reclaim: 0, cost: 0, deductible: 0, asset: 0, nonDeductible: 0, pcts: new Set() });
    const c = cats.get(key);
    c.count++;
    c.total += r.total;
    c.reclaim += r.reclaim;
    c.cost += r.cost;
    c.deductible += r.deductible;
    c.asset += r.asset;
    c.nonDeductible += r.nonDeductible;
    if (!r.isAsset) c.pcts.add(r.pct);
  }
  const order = [...CATEGORIES.map((c) => c.id), ''];
  const categories = [...cats.values()].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)).map((c) => ({
    ...c,
    pct: c.pcts.size === 1 ? [...c.pcts][0] : null,
    onlyAssets: c.pcts.size === 0 && c.asset > 0,
  }));
  const warnings = [];
  if (missingCategory) warnings.push(`${missingCategory} ${missingCategory === 1 ? 'bon heeft' : 'bonnen hebben'} geen categorie (gerekend als volledig aftrekbaar).`);
  if (missingAmount) warnings.push(`${missingAmount} ${missingAmount === 1 ? 'bon heeft' : 'bonnen hebben'} geen bedrag en ${missingAmount === 1 ? 'telt' : 'tellen'} niet mee.`);
  if (autoUnset) warnings.push('Kies in Instellingen of de auto zakelijk of privé is. Nu gerekend als auto van de zaak.');
  if (mismatches) warnings.push(`Bij ${mismatches} ${mismatches === 1 ? 'bon passen' : 'bonnen passen'} de btw-bedragen niet bij het totaal.`);
  return { rows, rate, categories, totals, warnings, assumptions: assumptions(s), settings: s };
}

export function assumptions(s) {
  const out = [];
  if (s.btwStatus === 'kor') out.push('Btw: kleineondernemersregeling (KOR). Er wordt geen btw teruggevraagd; de btw hoort bij de kosten.');
  else if (s.btwStatus === 'vrijgesteld') out.push('Btw: vrijgesteld van btw. Er wordt geen btw teruggevraagd; de btw hoort bij de kosten.');
  else {
    out.push('Btw: btw-plichtig. Btw op zakelijke kosten is terug te vragen als voorbelasting.');
    out.push('Btw op eten en drinken in de horeca (categorie Representatie horeca en relaties) is niet terug te vragen en telt mee als kosten.');
    out.push('Relatiegeschenken: boven € 227 per persoon per jaar is de btw niet (volledig) terug te vragen. De app controleert dat niet.');
  }
  out.push(s.rechtsvorm === 'bv'
    ? 'Rechtsvorm: bv (vennootschapsbelasting). Representatie, eten en drinken: 73,5% aftrekbaar.'
    : 'Rechtsvorm: eenmanszaak of vof (inkomstenbelasting). Representatie, eten en drinken: 80% aftrekbaar; de boekhouder kan in plaats daarvan de drempel van € 5.700 (2026) toepassen.');
  if (s.auto === 'prive') out.push('Auto: privéauto. Autokosten zijn niet aftrekbaar van de winst (de boekhouder rekent met de kilometervergoeding); de btw over gebruik en onderhoud wel voor het zakelijke deel.');
  else if (s.auto === 'zakelijk') out.push('Auto: auto van de zaak. Autokosten en btw tellen volledig mee; de correctie voor privégebruik doet de boekhouder.');
  else out.push('Auto: niet ingesteld; gerekend als auto van de zaak.');
  out.push('Bedrijfsmiddelen vanaf € 450 (excl. btw) staan apart onder Investeringen: die worden afgeschreven en niet in één keer afgetrokken.');
  out.push('Bij bonnen die deels privé zijn, telt alleen het zakelijke deel mee.');
  out.push('Datum, bedrag en btw zijn deels automatisch herkend. De boekhouder controleert en beslist.');
  return out;
}

export function rateLabel(r) {
  return { 21: '21%', 9: '9%', 0: '0%', mixed: 'gemengd' }[r.mode] || '';
}

export function pctLabel(p) {
  if (p == null) return 'gemengd';
  return `${String(Math.round(p * 1000) / 10).replace('.', ',')}%`;
}
