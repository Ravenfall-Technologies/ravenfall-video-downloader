import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const buildDir = path.join(rootDir, 'build');
const publicDir = path.join(rootDir, 'public');
const masterSvgPath = path.join(rootDir, 'assets', 'icon', 'ravenfall-icon.svg');

fs.mkdirSync(buildDir, { recursive: true });
fs.mkdirSync(publicDir, { recursive: true });

// Copy master SVG into public/ so renderer can reference the single source of truth
fs.copyFileSync(masterSvgPath, path.join(publicDir, 'ravenfall-icon.svg'));

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  const combined = Buffer.concat([typeBuf, data]);
  crcBuf.writeUInt32BE(crc32(combined), 0);
  return Buffer.concat([len, combined, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function blendPixel(buf, width, height, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= width || y >= height || a <= 0) return;
  const idx = (y * width + x) * 4;
  const srcA = a / 255;
  const dstA = buf[idx + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;
  buf[idx] = Math.round((r * srcA + buf[idx] * dstA * (1 - srcA)) / outA);
  buf[idx + 1] = Math.round((g * srcA + buf[idx + 1] * dstA * (1 - srcA)) / outA);
  buf[idx + 2] = Math.round((b * srcA + buf[idx + 2] * dstA * (1 - srcA)) / outA);
  buf[idx + 3] = Math.round(outA * 255);
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

// Matches assets/icon/ravenfall-icon.svg geometry (viewBox 0 0 256 256)
function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const scale = size / 256;
  const pad = 10 * scale;
  const radius = 56 * scale;
  const borderWidth = Math.max(1.2, 8 * scale);
  const strokeHalf = Math.max(1.0, 10 * scale);

  // Segments matching SVG path: M128 62V156 M128 156L84 112 M128 156L172 112 M72 194H184
  const segs = [
    [128 * scale, 62 * scale, 128 * scale, 156 * scale],
    [128 * scale, 156 * scale, 84 * scale, 112 * scale],
    [128 * scale, 156 * scale, 172 * scale, 112 * scale],
    [72 * scale, 194 * scale, 184 * scale, 194 * scale],
  ];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const cx = Math.max(pad + radius, Math.min(size - pad - radius, px));
      const cy = Math.max(pad + radius, Math.min(size - pad - radius, py));
      const dist = Math.hypot(px - cx, py - cy);
      const edge = radius - dist;

      if (edge > -0.75) {
        const alpha = Math.max(0, Math.min(1, edge + 0.75)) * 255;
        const t = (px + py) / (2 * size);
        const r = Math.round(27 - t * 11);
        const g = Math.round(36 - t * 14);
        const b = Math.round(50 - t * 19);
        blendPixel(buf, size, size, x, y, r, g, b, alpha);

        // Teal border stroke (#14b8a6 at 0.45 opacity)
        if (edge < borderWidth && edge >= 0) {
          blendPixel(buf, size, size, x, y, 20, 184, 166, 115);
        }
      }

      // Teal download-arrow stroke (#2dd4bf -> #14b8a6)
      let minSegDist = Infinity;
      for (const [x1, y1, x2, y2] of segs) {
        const d = distToSegment(px, py, x1, y1, x2, y2);
        if (d < minSegDist) minSegDist = d;
      }
      const strokeEdge = strokeHalf - minSegDist;
      if (strokeEdge > -0.75) {
        const sa = Math.max(0, Math.min(1, strokeEdge + 0.75)) * 255;
        const gt = Math.max(0, Math.min(1, (py - 54 * scale) / (148 * scale)));
        const r = Math.round(45 - gt * 25);
        const g = Math.round(212 - gt * 28);
        const b = Math.round(191 - gt * 25);
        blendPixel(buf, size, size, x, y, r, g, b, sa);
      }
    }
  }

  return encodePng(size, size, buf);
}

function buildIco(pngBuffers) {
  const count = pngBuffers.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);

  const entries = [];
  let offset = 6 + count * 16;

  for (const { size, data } of pngBuffers) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += data.length;
  }

  return Buffer.concat([header, ...entries, ...pngBuffers.map((p) => p.data)]);
}

const sizes = [16, 24, 32, 48, 64, 128, 256];
const rendered = sizes.map((size) => ({ size, data: renderIcon(size) }));

fs.writeFileSync(path.join(buildDir, 'icon.png'), rendered.find((r) => r.size === 256).data);
fs.writeFileSync(path.join(buildDir, 'icon-32.png'), rendered.find((r) => r.size === 32).data);
fs.writeFileSync(path.join(buildDir, 'icon-16.png'), rendered.find((r) => r.size === 16).data);
fs.writeFileSync(path.join(buildDir, 'icon.ico'), buildIco(rendered));
console.log('Generated build/icon.ico (16,24,32,48,64,128,256), build/icon.png, build/icon-32.png, build/icon-16.png, and public/ravenfall-icon.svg');
