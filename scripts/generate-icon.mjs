import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

const SIZE = 1024;
const outDir = path.resolve(process.cwd(), 'build');
fs.mkdirSync(outDir, { recursive: true });

// Precompute CRC32 table
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function clamp(v, lo = 0, hi = 255) {
  return Math.max(lo, Math.min(hi, Math.round(v)));
}

function mix(a, b, t) {
  return a + (b - a) * t;
}

// Smooth signed distance for rounded box (macOS squircle style)
function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

// Signed distance to triangle (for cute cat ears)
function sdTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const e0x = bx - ax, e0y = by - ay;
  const e1x = cx - bx, e1y = cy - by;
  const e2x = ax - cx, e2y = ay - cy;
  const v0x = px - ax, v0y = py - ay;
  const v1x = px - bx, v1y = py - by;
  const v2x = px - cx, v2y = py - cy;

  const t0 = Math.max(0, Math.min(1, (v0x * e0x + v0y * e0y) / (e0x * e0x + e0y * e0y)));
  const t1 = Math.max(0, Math.min(1, (v1x * e1x + v1y * e1y) / (e1x * e1x + e1y * e1y)));
  const t2 = Math.max(0, Math.min(1, (v2x * e2x + v2y * e2y) / (e2x * e2x + e2y * e2y)));

  const pq0x = v0x - e0x * t0, pq0y = v0y - e0y * t0;
  const pq1x = v1x - e1x * t1, pq1y = v1y - e1y * t1;
  const pq2x = v2x - e2x * t2, pq2y = v2y - e2y * t2;

  const s = Math.sign(e0x * e2y - e0y * e2x);
  const d0 = pq0x * pq0x + pq0y * pq0y;
  const d1 = pq1x * pq1x + pq1y * pq1y;
  const d2 = pq2x * pq2x + pq2y * pq2y;
  const minD = Math.min(d0, d1, d2);

  const c0 = s * (v0x * e0y - v0y * e0x);
  const c1 = s * (v1x * e1y - v1y * e1x);
  const c2 = s * (v2x * e2y - v2y * e2x);
  const minC = Math.min(c0, c1, c2);

  return -Math.sqrt(minD) * Math.sign(minC);
}

const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1));
const half = SIZE / 2;

for (let y = 0; y < SIZE; y++) {
  const rowStart = y * (SIZE * 4 + 1);
  raw[rowStart] = 0;

  for (let x = 0; x < SIZE; x++) {
    const nx = (x - half) / half; // -1 .. 1
    const ny = (y - half) / half; // -1 .. 1

    // macOS icon safe inset (~82% rounded square)
    const dBox = sdRoundedBox(nx, ny, 0.84, 0.84, 0.36);
    const alphaBox = Math.max(0, Math.min(1, 0.5 - dBox * 260));

    const idx = rowStart + 1 + x * 4;
    if (alphaBox <= 0.001) {
      raw[idx] = 0;
      raw[idx + 1] = 0;
      raw[idx + 2] = 0;
      raw[idx + 3] = 0;
      continue;
    }

    // Vibrant blue -> indigo gradient background
    const gradT = Math.max(0, Math.min(1, (nx + ny + 1.6) / 3.2));
    let r = mix(37, 79, gradT);
    let g = mix(99, 70, gradT);
    let b = mix(235, 229, gradT);

    // Subtle soft glow near top-left
    const glowDist = Math.hypot(nx + 0.3, ny + 0.35);
    const glow = Math.max(0, 1 - glowDist / 1.1) * 0.25;
    r = mix(r, 147, glow);
    g = mix(g, 197, glow);
    b = mix(b, 253, glow);

    // Outer white disk gauge ring (with a stylish open arc at top-right)
    const distCenter = Math.hypot(nx, ny - 0.04);
    const angle = Math.atan2(ny - 0.04, nx); // -PI..PI
    const inArcGap = angle > -1.05 && angle < -0.2;
    const dRing = Math.abs(distCenter - 0.55) - 0.055;
    if (!inArcGap && dRing < 0.015) {
      const a = Math.max(0, Math.min(1, (0.01 - dRing) * 140)) * 0.92;
      r = mix(r, 224, a);
      g = mix(g, 242, a);
      b = mix(b, 254, a);
    }

    // Cute cat-spirit body (white frosted emblem)
    const dBody = Math.hypot(nx, ny - 0.06) - 0.34;
    const dLeftEar = sdTriangle(nx, ny, -0.28, -0.14, -0.34, -0.44, -0.06, -0.24);
    const dRightEar = sdTriangle(nx, ny, 0.28, -0.14, 0.34, -0.44, 0.06, -0.24);
    const dPet = Math.min(dBody, dLeftEar, dRightEar);

    if (dPet < 0.015) {
      const a = Math.max(0, Math.min(1, (0.008 - dPet) * 160));
      r = mix(r, 255, a);
      g = mix(g, 255, a);
      b = mix(b, 255, a);
    }

    // Eyes (deep navy dots)
    const dEyeL = Math.hypot(nx + 0.12, ny - 0.03) - 0.042;
    const dEyeR = Math.hypot(nx - 0.12, ny - 0.03) - 0.042;
    const dEyes = Math.min(dEyeL, dEyeR);
    if (dEyes < 0.01) {
      const a = Math.max(0, Math.min(1, (0.006 - dEyes) * 180));
      r = mix(r, 30, a);
      g = mix(g, 41, a);
      b = mix(b, 59, a);
    }

    // Blush cheeks (soft pink)
    const dBlushL = Math.hypot((nx + 0.2) * 1.0, (ny - 0.11) * 1.6) - 0.055;
    const dBlushR = Math.hypot((nx - 0.2) * 1.0, (ny - 0.11) * 1.6) - 0.055;
    const dBlush = Math.min(dBlushL, dBlushR);
    if (dBlush < 0.015) {
      const a = Math.max(0, Math.min(1, (0.01 - dBlush) * 120)) * 0.65;
      r = mix(r, 244, a);
      g = mix(g, 114, a);
      b = mix(b, 182, a);
    }

    // Smile arc
    const dSmile = Math.abs(Math.hypot(nx, ny - 0.1) - 0.085) - 0.018;
    if (ny > 0.12 && Math.abs(nx) < 0.09 && dSmile < 0.01) {
      const a = Math.max(0, Math.min(1, (0.006 - dSmile) * 180));
      r = mix(r, 37, a);
      g = mix(g, 99, a);
      b = mix(b, 235, a);
    }

    // Spark dot in top-right arc gap
    const dSpark = Math.hypot(nx - 0.43, ny + 0.34) - 0.06;
    if (dSpark < 0.01) {
      const a = Math.max(0, Math.min(1, (0.006 - dSpark) * 160));
      r = mix(r, 125, a);
      g = mix(g, 211, a);
      b = mix(b, 252, a);
    }

    raw[idx] = clamp(r);
    raw[idx + 1] = clamp(g);
    raw[idx + 2] = clamp(b);
    raw[idx + 3] = clamp(alphaBox * 255);
  }
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8;
ihdr[9] = 6;

const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
  chunk('IEND', Buffer.alloc(0)),
]);

const pngPath = path.join(outDir, 'icon.png');
fs.writeFileSync(pngPath, png);
console.log(`Generated ${pngPath} (${png.length} bytes)`);
