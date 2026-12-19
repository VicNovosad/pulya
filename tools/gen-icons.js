// Рисует иконку приложения (расчерченная пуля на синем) и сохраняет PNG нужных размеров.
// Запуск: node tools/gen-icons.js
const zlib = require('node:zlib');
const fs = require('node:fs');
const path = require('node:path');

const BG = [31, 61, 153], FG = [251, 252, 247];

function crc32(buf) {
  let c, crc = ~0;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return ~crc >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(size, rgb) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    rgb.copy(raw, y * (size * 3 + 1) + 1, y * size * 3, (y + 1) * size * 3);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))
  ]);
}
function distSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - ax - dx * t, py - ay - dy * t);
}

// Всё в долях стороны: квадрат листа, диагонали, внутренние рамки и кружок в центре.
function coverage(x, y) {
  const a = 0.2, b = 0.8, c = 0.5, w = 0.016, thin = 0.009;
  const hub = Math.hypot(x - c, y - c);
  if (hub < 0.085) return Math.abs(hub - 0.085 + w) < w ? 1 : 0; // кольцо, внутри пусто
  let d = Math.min(
    distSeg(x, y, a, a, b, a), distSeg(x, y, b, a, b, b), distSeg(x, y, b, b, a, b), distSeg(x, y, a, b, a, a),
    distSeg(x, y, a, a, b, b), distSeg(x, y, b, a, a, b)
  );
  if (d < w) return 1;
  for (const s of [0.4, 0.7]) {
    const lo = c - (c - a) * s, hi = c + (b - c) * s;
    d = Math.min(distSeg(x, y, lo, lo, hi, lo), distSeg(x, y, hi, lo, hi, hi), distSeg(x, y, hi, hi, lo, hi), distSeg(x, y, lo, hi, lo, lo));
    if (d < thin) return 0.75;
  }
  return 0;
}

function render(size) {
  const SS = 4, rgb = Buffer.alloc(size * size * 3);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let cov = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      cov += coverage((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size);
    }
    cov /= SS * SS;
    for (let k = 0; k < 3; k++) rgb[(y * size + x) * 3 + k] = Math.round(BG[k] + (FG[k] - BG[k]) * cov);
  }
  return png(size, rgb);
}

const out = path.join(__dirname, '..', 'pulya');
for (const size of [180, 192, 512]) {
  fs.writeFileSync(path.join(out, `icon-${size}.png`), render(size));
  console.log(`icon-${size}.png`);
}
