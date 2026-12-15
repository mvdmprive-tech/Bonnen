// Beeldbewerking: foto inlezen, bon automatisch vinden, bijsnijden, draaien,
// grijstinten + contrast, en klein maar leesbaar opslaan als JPEG.

export const OUTPUT = {
  maxArea: 1_900_000, // max. aantal pixels per bon (≈ 800 × 2400 of 1150 × 1650)
  maxSide: 3200,      // langste zijde in pixels
  quality: 0.72,      // JPEG-kwaliteit
  thumbW: 180,
  thumbH: 260,
};

export async function loadImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    if (!img.naturalWidth || !img.naturalHeight) throw new Error('leeg');
    return img;
  } catch (e) {
    throw new Error('Deze afbeelding kan niet worden geopend.');
  } finally {
    // De afbeelding is gedecodeerd; de URL mag pas weg als we klaar zijn met tekenen.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

export function canvasToBlob(canvas, type = 'image/jpeg', quality = OUTPUT.quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Afbeelding maken mislukt'))), type, quality);
  });
}

export function freeCanvas(c) {
  if (c) { c.width = 0; c.height = 0; }
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

/** Otsu-drempel: scheidt donker (tekst, tafel) van licht (papier). */
function otsu(hist, n) {
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sumB = 0; let wB = 0; let best = 0; let thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = n - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; thr = t; }
  }
  return thr;
}

/**
 * Zoekt de bon op de foto: het grootste lichte vlak (papier) tegen een donkerdere achtergrond.
 * Geeft een rechthoek terug als fractie van de afbeelding: { x0, y0, x1, y1 } (0..1).
 */
export function detectCrop(img) {
  const W = img.naturalWidth || img.width;
  const H = img.naturalHeight || img.height;
  const S = 320;
  const scale = Math.min(1, S / Math.max(W, H));
  const w = Math.max(8, Math.round(W * scale));
  const h = Math.max(8, Math.round(H * scale));
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  freeCanvas(c);
  const n = w * h;
  const lum = new Uint8Array(n);
  const hist = new Uint32Array(256);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const l = (data[j] * 77 + data[j + 1] * 150 + data[j + 2] * 29) >> 8;
    lum[i] = l;
    hist[l]++;
  }
  const thr = otsu(hist, n);
  const full = { x0: 0, y0: 0, x1: 1, y1: 1 };
  // Weinig contrast tussen bon en achtergrond: niets bijsnijden.
  let loMean = 0; let hiMean = 0; let loN = 0; let hiN = 0;
  for (let t = 0; t < 256; t++) {
    if (t <= thr) { loMean += t * hist[t]; loN += hist[t]; } else { hiMean += t * hist[t]; hiN += hist[t]; }
  }
  if (!loN || !hiN) return full;
  if (hiMean / hiN - loMean / loN < 45) return full;

  // Grootste samenhangende lichte vlak (4-buren), met een open structuur zodat tekst geen gaten maakt.
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) mask[i] = lum[i] > thr ? 1 : 0;
  // Sluiten (dilatie gevolgd door erosie) van 1 pixel om tekstregels op te vullen.
  const dil = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      dil[i] = mask[i] || (x > 0 && mask[i - 1]) || (x < w - 1 && mask[i + 1]) || (y > 0 && mask[i - w]) || (y < h - 1 && mask[i + w]) ? 1 : 0;
    }
  }
  const label = new Int32Array(n).fill(-1);
  const queue = new Int32Array(n);
  let bestArea = 0; let bb = null;
  let comp = 0;
  for (let start = 0; start < n; start++) {
    if (!dil[start] || label[start] !== -1) continue;
    let head = 0; let tail = 0;
    queue[tail++] = start;
    label[start] = comp;
    let area = 0; let minX = w; let minY = h; let maxX = 0; let maxY = 0;
    let touchesBorder = 0;
    while (head < tail) {
      const i = queue[head++];
      area++;
      const x = i % w; const y = (i / w) | 0;
      if (mask[i]) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touchesBorder++;
      if (x > 0) { const k = i - 1; if (dil[k] && label[k] === -1) { label[k] = comp; queue[tail++] = k; } }
      if (x < w - 1) { const k = i + 1; if (dil[k] && label[k] === -1) { label[k] = comp; queue[tail++] = k; } }
      if (y > 0) { const k = i - w; if (dil[k] && label[k] === -1) { label[k] = comp; queue[tail++] = k; } }
      if (y < h - 1) { const k = i + w; if (dil[k] && label[k] === -1) { label[k] = comp; queue[tail++] = k; } }
    }
    if (area > bestArea) { bestArea = area; bb = { minX, minY, maxX, maxY, touchesBorder }; }
    comp++;
  }
  if (!bb || bestArea < 0.06 * n) return full;
  const bw = bb.maxX - bb.minX + 1;
  const bh = bb.maxY - bb.minY + 1;
  if (bw / w > 0.97 && bh / h > 0.97) return full;
  // Precies op de rand van het papier: een rand van de tafel in de PDF is lelijk en kost ruimte.
  const mx = 0;
  const my = 0;
  return {
    x0: Math.max(0, (bb.minX - mx) / w),
    y0: Math.max(0, (bb.minY - my) / h),
    x1: Math.min(1, (bb.maxX + 1 + mx) / w),
    y1: Math.min(1, (bb.maxY + 1 + my) / h),
  };
}

/** Rechthoek (fracties) in het gedraaide beeld → rechthoek in pixels van de originele afbeelding. */
export function rotatedRectToSource(r, rotation, W, H) {
  const { x0, y0, x1, y1 } = r;
  switch (((rotation % 360) + 360) % 360) {
    case 90: return { x: y0 * W, y: (1 - x1) * H, w: (y1 - y0) * W, h: (x1 - x0) * H };
    case 180: return { x: (1 - x1) * W, y: (1 - y1) * H, w: (x1 - x0) * W, h: (y1 - y0) * H };
    case 270: return { x: (1 - y1) * W, y: x0 * H, w: (y1 - y0) * W, h: (x1 - x0) * H };
    default: return { x: x0 * W, y: y0 * H, w: (x1 - x0) * W, h: (y1 - y0) * H };
  }
}

/** Rechthoek (fracties) meedraaien als de gebruiker het beeld 90° draait. */
export function rotateRect(r, clockwise) {
  return clockwise
    ? { x0: 1 - r.y1, y0: r.x0, x1: 1 - r.y0, y1: r.x1 }
    : { x0: r.y0, y0: 1 - r.x1, x1: r.y1, y1: 1 - r.x0 };
}

/** Voorvertoning van het (gedraaide) beeld, passend binnen maxSide. */
export function renderPreview(img, rotation, maxSide = 1400) {
  const W = img.naturalWidth; const H = img.naturalHeight;
  const rot = ((rotation % 360) + 360) % 360;
  const rw = rot % 180 === 0 ? W : H;
  const rh = rot % 180 === 0 ? H : W;
  const s = Math.min(1, maxSide / Math.max(rw, rh));
  const c = makeCanvas(rw * s, rh * s);
  const ctx = c.getContext('2d');
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((rot * Math.PI) / 180);
  ctx.drawImage(img, (-W * s) / 2, (-H * s) / 2, W * s, H * s);
  return c;
}

function drawRotatedCrop(img, src, rotation, scale) {
  const rot = ((rotation % 360) + 360) % 360;
  const rw = rot % 180 === 0 ? src.w : src.h;
  const rh = rot % 180 === 0 ? src.h : src.w;
  const c = makeCanvas(rw * scale, rh * scale);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((rot * Math.PI) / 180);
  const dw = src.w * scale; const dh = src.h * scale;
  ctx.drawImage(img, src.x, src.y, src.w, src.h, -dw / 2, -dh / 2, dw, dh);
  return c;
}

/** Grijstinten en automatisch contrast: papier wordt wit, tekst donker. */
export function enhance(canvas, { grayscale = true } = {}) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  const hist = new Uint32Array(256);
  for (let j = 0; j < d.length; j += 4) hist[(d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8]++;
  const total = d.length / 4;
  const pct = (p) => {
    let acc = 0;
    for (let t = 0; t < 256; t++) { acc += hist[t]; if (acc >= p * total) return t; }
    return 255;
  };
  // Witpunt: de piek van het papier (de meest voorkomende lichte grijswaarde) en iets daaronder,
  // zodat ook papier met een schaduw of verloop wit wordt. Zwartpunt: de donkerste 1,5%.
  const sm = new Float64Array(256);
  for (let t = 0; t < 256; t++) {
    let a = 0; let k = 0;
    for (let u = Math.max(0, t - 3); u <= Math.min(255, t + 3); u++) { a += hist[u]; k++; }
    sm[t] = a / k;
  }
  const thr = otsu(hist, total);
  let peak = Math.min(255, thr + 1);
  for (let t = peak; t < 256; t++) if (sm[t] > sm[peak]) peak = t;
  let knee = peak;
  while (knee > thr && sm[knee] > sm[peak] * 0.3) knee--;
  knee = Math.max(knee, peak - 45); // nooit te ver onder het papier: vage tekst moet blijven staan
  let lo = pct(0.015);
  let hi = knee;
  // Weinig tekst op veel papier (bijv. een gescande factuur): het zwartpunt valt dan in het papier.
  if (hi - lo < 60) lo = Math.max(0, hi - 160);
  hi = Math.max(hi, lo + 60);
  const lut = new Uint8Array(256);
  for (let t = 0; t < 256; t++) {
    const f = Math.min(1, Math.max(0, (t - lo) / (hi - lo)));
    lut[t] = Math.round(255 * f ** 1.25); // iets donkerdere middentonen: vage tekst wordt beter leesbaar
  }
  if (grayscale) {
    for (let j = 0; j < d.length; j += 4) {
      const v = lut[(d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8];
      d[j] = v; d[j + 1] = v; d[j + 2] = v;
    }
  } else {
    for (let j = 0; j < d.length; j += 4) {
      d[j] = lut[d[j]]; d[j + 1] = lut[d[j + 1]]; d[j + 2] = lut[d[j + 2]];
    }
  }
  ctx.putImageData(img, 0, 0);
}

/**
 * Snijdt uit, draait, verkleint en verbetert de bon. Geeft JPEG-blob + afmetingen.
 * @param {HTMLImageElement} img
 * @param {{x0,y0,x1,y1}} rect  fracties in het gedraaide beeld
 */
export async function renderOutput(img, rect, rotation, { grayscale = true } = {}) {
  const W = img.naturalWidth; const H = img.naturalHeight;
  const src = rotatedRectToSource(rect, rotation, W, H);
  src.x = Math.max(0, Math.floor(src.x)); src.y = Math.max(0, Math.floor(src.y));
  src.w = Math.max(1, Math.min(W - src.x, Math.round(src.w)));
  src.h = Math.max(1, Math.min(H - src.y, Math.round(src.h)));
  const area = src.w * src.h;
  const s = Math.min(1, Math.sqrt(OUTPUT.maxArea / area), OUTPUT.maxSide / Math.max(src.w, src.h));
  let canvas;
  if (s < 0.5) {
    // In twee stappen verkleinen: scherpere tekst dan in één keer.
    const s1 = Math.min(1, s * 2, Math.sqrt(8_000_000 / area));
    const mid = drawRotatedCrop(img, src, rotation, s1);
    canvas = makeCanvas(mid.width * (s / s1), mid.height * (s / s1));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(mid, 0, 0, canvas.width, canvas.height);
    freeCanvas(mid);
  } else {
    canvas = drawRotatedCrop(img, src, rotation, s);
  }
  enhance(canvas, { grayscale });
  const blob = await canvasToBlob(canvas, 'image/jpeg', OUTPUT.quality);
  const thumb = await makeThumb(canvas);
  const out = { blob, thumb, width: canvas.width, height: canvas.height, canvas };
  return out;
}

export async function makeThumb(source, maxW = OUTPUT.thumbW, maxH = OUTPUT.thumbH) {
  const sw = source.naturalWidth || source.width;
  const sh = source.naturalHeight || source.height;
  const s = Math.min(1, maxW / sw, maxH / sh);
  const c = makeCanvas(sw * s, sh * s);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(source, 0, 0, c.width, c.height);
  const b = await canvasToBlob(c, 'image/jpeg', 0.65);
  freeCanvas(c);
  return b;
}
