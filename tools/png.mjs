// Minimaler PNG-Decoder für den Wartungs-Check (Node, ohne Abhängigkeiten):
// 8 Bit je Kanal, Farbtypen 2 (RGB), 3 (Palette, auch mit tRNS) und 6 (RGBA), ohne Interlacing.
import { inflateSync } from 'node:zlib';

/** PNG-Datei -> { width, height, rgba: Uint8Array } */
export function decodePng(buf) {
  const b = Buffer.from(buf);
  if (b.readUInt32BE(0) !== 0x89504e47) throw new Error('kein PNG');
  let pos = 8, width = 0, height = 0, depth = 0, type = 0, interlace = 0, plte = null, trns = null;
  const idat = [];
  while (pos < b.length) {
    const len = b.readUInt32BE(pos), name = b.toString('ascii', pos + 4, pos + 8), data = b.subarray(pos + 8, pos + 8 + len);
    if (name === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; type = data[9]; interlace = data[12]; }
    else if (name === 'PLTE') plte = data;
    else if (name === 'tRNS') trns = data;
    else if (name === 'IDAT') idat.push(data);
    else if (name === 'IEND') break;
    pos += 12 + len;
  }
  const bpp = { 2: 3, 3: 1, 6: 4 }[type];
  if (depth !== 8 || !bpp || interlace) throw new Error(`PNG-Format nicht unterstützt (Tiefe ${depth}, Typ ${type}, Interlace ${interlace})`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * bpp, px = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, o = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[o + x - bpp] : 0, up = y ? px[o - stride + x] : 0, c = x >= bpp && y ? px[o - stride + x - bpp] : 0;
      let v = raw[src + x];
      if (f === 1) v += a;
      else if (f === 2) v += up;
      else if (f === 3) v += (a + up) >> 1;
      else if (f === 4) { const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
      px[o + x] = v;
    }
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    if (type === 6) rgba.set(px.subarray(i * 4, i * 4 + 4), i * 4);
    else if (type === 2) { rgba.set(px.subarray(i * 3, i * 3 + 3), i * 4); rgba[i * 4 + 3] = 255; }
    else { const k = px[i]; rgba.set(plte.subarray(k * 3, k * 3 + 3), i * 4); rgba[i * 4 + 3] = trns && k < trns.length ? trns[k] : 255; }
  }
  return { width, height, rgba };
}
