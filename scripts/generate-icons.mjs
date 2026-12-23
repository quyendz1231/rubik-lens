import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// Minimal dependency-free RGBA PNG encoder
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * (width * 4 + 1);
    raw[rowOff] = 0;
    rgba.copy(raw, rowOff + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function renderRubikIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);

  // Palette for 3x3 Rubik front face on sleek dark indigo background
  const stickers = [
    [248, 250, 252], [250, 204, 21], [239, 68, 68],
    [34, 197, 94],   [56, 189, 248], [249, 115, 22],
    [59, 130, 246],  [248, 250, 252],[34, 197, 94],
  ];

  const pad = size * 0.16;
  const board = size - pad * 2;
  const gap = board * 0.055;
  const cell = (board - gap * 4) / 3;
  const cornerR = cell * 0.22;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const t = (x + y) / (size * 2);
      let r = Math.round(20 * (1 - t) + 8 * t);
      let g = Math.round(30 * (1 - t) + 12 * t);
      let b = Math.round(58 * (1 - t) + 24 * t);

      // Subtle dark cube frame
      if (x >= pad && x < size - pad && y >= pad && y < size - pad) {
        const bx = x - pad;
        const by = y - pad;
        const fr = board * 0.12;
        const dx = Math.max(fr - bx, 0, bx - (board - fr));
        const dy = Math.max(fr - by, 0, by - (board - fr));
        if (dx * dx + dy * dy <= fr * fr) {
          r = 11;
          g = 15;
          b = 26;

          // Check each 3x3 sticker cell
          for (let row = 0; row < 3; row++) {
            for (let col = 0; col < 3; col++) {
              const cx0 = gap + col * (cell + gap);
              const cy0 = gap + row * (cell + gap);
              if (bx >= cx0 && bx < cx0 + cell && by >= cy0 && by < cy0 + cell) {
                const lx = bx - cx0;
                const ly = by - cy0;
                const cdx = Math.max(cornerR - lx, 0, lx - (cell - cornerR));
                const cdy = Math.max(cornerR - ly, 0, ly - (cell - cornerR));
                if (cdx * cdx + cdy * cdy <= cornerR * cornerR) {
                  const [sr, sg, sb] = stickers[row * 3 + col];
                  const sheen = 1 + (0.5 - ly / cell) * 0.12;
                  r = Math.min(255, Math.max(0, Math.round(sr * sheen)));
                  g = Math.min(255, Math.max(0, Math.round(sg * sheen)));
                  b = Math.min(255, Math.max(0, Math.round(sb * sheen)));
                }
              }
            }
          }
        }
      }

      const idx = (y * size + x) * 4;
      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = 255;
    }
  }

  return encodePng(size, size, rgba);
}

const outDir = path.resolve(process.cwd(), 'public');
fs.writeFileSync(path.join(outDir, 'apple-touch-icon.png'), renderRubikIcon(180));
fs.writeFileSync(path.join(outDir, 'pwa-192x192.png'), renderRubikIcon(192));
fs.writeFileSync(path.join(outDir, 'pwa-512x512.png'), renderRubikIcon(512));
console.log('Generated PWA PNG icons in', outDir);
