// Back-up als gewoon ZIP-bestand (zonder compressie). Een open formaat: ook zonder de app
// kun je de bonnen erin bekijken (map 'bonnen') en lees je de gegevens in 'bonnen.json'.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(u8) {
  let c = 0xffffffff;
  for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(d) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

export class ZipWriter {
  constructor() {
    this.parts = [];
    this.central = [];
    this.offset = 0;
    this.count = 0;
    this.enc = new TextEncoder();
  }

  add(name, data, when = new Date()) {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    const nameBytes = this.enc.encode(name);
    const crc = crc32(bytes);
    const { time, date } = dosDateTime(when);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true);
    lh.setUint16(4, 20, true);
    lh.setUint16(6, 0x0800, true); // UTF-8 namen
    lh.setUint16(8, 0, true); // opgeslagen, geen compressie
    lh.setUint16(10, time, true);
    lh.setUint16(12, date, true);
    lh.setUint32(14, crc, true);
    lh.setUint32(18, bytes.length, true);
    lh.setUint32(22, bytes.length, true);
    lh.setUint16(26, nameBytes.length, true);
    lh.setUint16(28, 0, true);
    this.parts.push(lh.buffer, nameBytes, bytes);

    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true);
    ch.setUint16(4, 20, true);
    ch.setUint16(6, 20, true);
    ch.setUint16(8, 0x0800, true);
    ch.setUint16(10, 0, true);
    ch.setUint16(12, time, true);
    ch.setUint16(14, date, true);
    ch.setUint32(16, crc, true);
    ch.setUint32(20, bytes.length, true);
    ch.setUint32(24, bytes.length, true);
    ch.setUint16(28, nameBytes.length, true);
    ch.setUint16(30, 0, true);
    ch.setUint16(32, 0, true);
    ch.setUint16(34, 0, true);
    ch.setUint16(36, 0, true);
    ch.setUint32(38, 0, true);
    ch.setUint32(42, this.offset, true);
    this.central.push(ch.buffer, nameBytes);

    this.offset += 30 + nameBytes.length + bytes.length;
    this.count++;
  }

  finish() {
    let cdSize = 0;
    for (const p of this.central) cdSize += p.byteLength;
    const eocd = new DataView(new ArrayBuffer(22));
    eocd.setUint32(0, 0x06054b50, true);
    eocd.setUint16(8, this.count, true);
    eocd.setUint16(10, this.count, true);
    eocd.setUint32(12, cdSize, true);
    eocd.setUint32(16, this.offset, true);
    return new Blob([...this.parts, ...this.central, eocd.buffer], { type: 'application/zip' });
  }
}

/** Leest een ZIP zonder compressie (zoals de back-up van deze app). */
export async function readZip(blob) {
  const tailSize = Math.min(blob.size, 65557);
  const tail = new DataView(await blob.slice(blob.size - tailSize).arrayBuffer());
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Dit is geen back-upbestand van de bonnen-app.');
  const count = tail.getUint16(eocd + 10, true);
  const cdSize = tail.getUint32(eocd + 12, true);
  const cdOffset = tail.getUint32(eocd + 16, true);
  const cd = new DataView(await blob.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
  const dec = new TextDecoder();
  const entries = new Map();
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (cd.getUint32(p, true) !== 0x02014b50) throw new Error('Het back-upbestand is beschadigd.');
    const method = cd.getUint16(p + 10, true);
    const size = cd.getUint32(p + 20, true);
    const nameLen = cd.getUint16(p + 28, true);
    const extraLen = cd.getUint16(p + 30, true);
    const commentLen = cd.getUint16(p + 32, true);
    const offset = cd.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen));
    entries.set(name, { name, method, size, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return {
    entries,
    async read(name) {
      const e = entries.get(name);
      if (!e) return null;
      if (e.method !== 0) throw new Error('Dit ZIP-bestand is gecomprimeerd; gebruik een back-up die de app zelf heeft gemaakt.');
      const lh = new DataView(await blob.slice(e.offset, e.offset + 30).arrayBuffer());
      const start = e.offset + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
      return blob.slice(start, start + e.size).arrayBuffer();
    },
  };
}
