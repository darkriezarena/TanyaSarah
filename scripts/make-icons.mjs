// Generate PWA PNG icons without external dependencies.
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

function crc32(buf) {
  let c;
  const table = [];
  for (let n = 0; n < 256; n++) {
    c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}

function inRect(x, y, x0, y0, x1, y1) {
  return x >= x0 && x < x1 && y >= y0 && y < y1;
}

function makeIcon(size) {
  const s = size / 512;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      // background: dark navy with a soft gold glow top-right
      let r = 11, g = 13, b = 18;
      const glow = Math.max(0, 1 - Math.hypot(x - size * 0.85, y - size * 0.1) / (size * 0.9));
      r += glow * 40; g += glow * 34; b += glow * 18;

      const X = x / s, Y = y / s;
      // rounded card frame
      const d = Math.abs(X - 256) + Math.abs(Y - 256);
      const edge = Math.max(Math.abs(X - 256), Math.abs(Y - 256));
      if (edge > 236 && d < 480) { r = 28; g = 36; b = 52; }
      if (edge > 246) { r = 11; g = 13; b = 18; }

      // candle 1 (gold, up)
      if ((inRect(X, Y, 146, 116, 160, 408) || inRect(X, Y, 112, 168, 194, 344))) { r = 242; g = 193; b = 78; }
      // candle 2 (green, up)
      if ((inRect(X, Y, 274, 84, 288, 330) || inRect(X, Y, 240, 128, 322, 300))) { r = 53; g = 196; b = 106; }
      // candle 3 (red, down)
      if ((inRect(X, Y, 388, 214, 402, 462) || inRect(X, Y, 354, 268, 436, 420))) { r = 240; g = 85; b = 77; }

      const i = y * (size * 4 + 1) + 1 + x * 4;
      raw[i] = Math.min(255, r);
      raw[i + 1] = Math.min(255, g);
      raw[i + 2] = Math.min(255, b);
      raw[i + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
  return png;
}

mkdirSync('public/icons', { recursive: true });
for (const size of [192, 512]) {
  writeFileSync(`public/icons/icon-${size}.png`, makeIcon(size));
  console.log(`public/icons/icon-${size}.png`);
}
