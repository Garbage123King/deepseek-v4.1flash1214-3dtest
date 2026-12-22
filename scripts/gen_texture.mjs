/**
 * Build-time texture compression step.
 * Generates a tileable RGBA noise atlas and encodes it to BC3 / DXT5 (with a full mip chain),
 * which is embedded as base64 into the bundle. Sampling a single compressed atlas replaces
 * several large procedural noise evaluations in the fragment shaders.
 *
 * Channels: R low-frequency fbm, G higher-frequency fbm, B ridged noise, A cellular (Worley) F1.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SIZE = 256;

function hash2(ix, iy, seed = 0) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul(seed | 0, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Value noise that tiles seamlessly with integer period. */
function tileNoise(x, y, period, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const X0 = ((ix % period) + period) % period;
  const Y0 = ((iy % period) + period) % period;
  const X1 = (X0 + 1) % period;
  const Y1 = (Y0 + 1) % period;
  const a = hash2(X0, Y0, seed);
  const b = hash2(X1, Y0, seed);
  const c = hash2(X0, Y1, seed);
  const d = hash2(X1, Y1, seed);
  const top = a + (b - a) * ux;
  const bot = c + (d - c) * ux;
  return top + (bot - top) * uy;
}

function tileFbm(u, v, basePeriod, octaves, seed, ridged = false) {
  let amp = 1;
  let norm = 0;
  let sum = 0;
  let period = basePeriod;
  for (let o = 0; o < octaves; o++) {
    let n = tileNoise(u * period, v * period, period, seed + o * 101);
    if (ridged) n = 1 - Math.abs(n * 2 - 1);
    sum += n * amp;
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return sum / norm;
}

function tileWorley(u, v, cells, seed) {
  const x = u * cells;
  const y = v * cells;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let best = 99;
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const cx = ix + ox;
      const cy = iy + oy;
      const wx = ((cx % cells) + cells) % cells;
      const wy = ((cy % cells) + cells) % cells;
      const px = cx + 0.15 + 0.7 * hash2(wx, wy, seed);
      const py = cy + 0.15 + 0.7 * hash2(wx, wy, seed + 57);
      const d = Math.hypot(px - x, py - y);
      if (d < best) best = d;
    }
  }
  return Math.min(1, best);
}

function buildLevel() {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE;
      const v = y / SIZE;
      const r = tileFbm(u, v, 4, 5, 11);
      const g = tileFbm(u, v, 12, 4, 37);
      const b = tileFbm(u, v, 6, 4, 71, true);
      const a = 1 - tileWorley(u, v, 9, 113);
      const i = (y * SIZE + x) * 4;
      data[i] = Math.max(0, Math.min(255, Math.round((r - 0.5) * 1.75 * 255 + 128)));
      data[i + 1] = Math.max(0, Math.min(255, Math.round((g - 0.5) * 1.8 * 255 + 128)));
      data[i + 2] = Math.max(0, Math.min(255, Math.round((b - 0.5) * 1.9 * 255 + 128)));
      data[i + 3] = Math.max(0, Math.min(255, Math.round((a - 0.5) * 1.7 * 255 + 128)));
    }
  }
  return data;
}

function to565(r, g, b) {
  return ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
}
function expand565(c) {
  const r = (c >> 11) & 31;
  const g = (c >> 5) & 63;
  const b = c & 31;
  return [(r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2)];
}

function encodeBC3(data, width, height) {
  const bw = Math.max(1, Math.ceil(width / 4));
  const bh = Math.max(1, Math.ceil(height / 4));
  const out = new Uint8Array(bw * bh * 16);
  let p = 0;
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      // gather 4x4 texels (clamp edge)
      const px = [];
      let minR = 255, maxR = 0, minG = 255, maxG = 0, minB = 255, maxB = 0;
      let minA = 255, maxA = 0;
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          const sx = Math.min(width - 1, bx * 4 + x);
          const sy = Math.min(height - 1, by * 4 + y);
          const i = (sy * width + sx) * 4;
          const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
          px.push([r, g, b, a]);
          if (r < minR) minR = r; if (r > maxR) maxR = r;
          if (g < minG) minG = g; if (g > maxG) maxG = g;
          if (b < minB) minB = b; if (b > maxB) maxB = b;
          if (a < minA) minA = a; if (a > maxA) maxA = a;
        }
      }
      // --- alpha block (BC4, 8-alpha interpolation mode: a0 > a1) ---
      const a0 = maxA, a1 = minA;
      out[p++] = a0;
      out[p++] = a1;
      const aPal = [a0, a1];
      for (let k = 1; k <= 6; k++) aPal.push(Math.round(((7 - k) * a0 + k * a1) / 7));
      aPal.push(0, 255);
      const aIdx = [];
      for (let i = 0; i < 16; i++) {
        let best = 0, bd = 1e9;
        for (let j = 0; j < 8; j++) {
          const d = Math.abs(px[i][3] - aPal[j]);
          if (d < bd) { bd = d; best = j; }
        }
        aIdx.push(best);
      }
      for (let i = 0; i < 16; i += 8) {
        // 8 indices × 3 bits = 24 bits little-endian, 3 bytes
        let bits = 0n;
        for (let k = 0; k < 8; k++) bits |= BigInt(aIdx[i + k]) << BigInt(k * 3);
        out[p++] = Number(bits & 0xffn);
        out[p++] = Number((bits >> 8n) & 0xffn);
        out[p++] = Number((bits >> 16n) & 0xffn);
      }
      // --- colour block (BC1 4-colour mode) ---
      const c0 = to565(maxR, maxG, maxB);
      const c1 = to565(minR, minG, minB);
      out[p++] = c0 & 0xff; out[p++] = (c0 >> 8) & 0xff;
      out[p++] = c1 & 0xff; out[p++] = (c1 >> 8) & 0xff;
      const e0 = expand565(c0);
      const e1 = expand565(c1);
      const palette = [
        e0, e1,
        [Math.round((2 * e0[0] + e1[0]) / 3), Math.round((2 * e0[1] + e1[1]) / 3), Math.round((2 * e0[2] + e1[2]) / 3)],
        [Math.round((e0[0] + 2 * e1[0]) / 3), Math.round((e0[1] + 2 * e1[1]) / 3), Math.round((e0[2] + 2 * e1[2]) / 3)],
      ];
      // 16 × 2-bit indices, little-endian, row-major
      let cbits = 0n;
      for (let i = 0; i < 16; i++) {
        let best = 0, bd = 1e9;
        for (let j = 0; j < 4; j++) {
          const dr = px[i][0] - palette[j][0], dg = px[i][1] - palette[j][1], db = px[i][2] - palette[j][2];
          const d = dr * dr + dg * dg + db * db;
          if (d < bd) { bd = d; best = j; }
        }
        cbits |= BigInt(best) << BigInt(i * 2);
      }
      for (let k = 0; k < 4; k++) out[p++] = Number((cbits >> BigInt(k * 8)) & 0xffn);
    }
  }
  return out;
}

function downsample(data, size) {
  const next = new Uint8Array((size / 2) * (size / 2) * 4);
  const ns = size / 2;
  for (let y = 0; y < ns; y++) {
    for (let x = 0; x < ns; x++) {
      for (let c = 0; c < 4; c++) {
        const i00 = ((y * 2) * size + x * 2) * 4 + c;
        const i10 = i00 + 4;
        const i01 = i00 + size * 4;
        const i11 = i01 + 4;
        next[(y * ns + x) * 4 + c] = Math.round((data[i00] + data[i10] + data[i01] + data[i11]) / 4);
      }
    }
  }
  return next;
}

const mips = [];
let level = buildLevel();
let size = SIZE;
while (size >= 4) {
  const encoded = encodeBC3(level, size, size);
  mips.push({ width: size, height: size, byteLength: encoded.length, data: encoded });
  if (size === 4) break;
  level = downsample(level, size);
  size /= 2;
}

const totalBytes = mips.reduce((a, m) => a + m.byteLength, 0);
const merged = new Uint8Array(totalBytes);
const mipOffsets = [];
let off = 0;
for (const m of mips) {
  merged.set(m.data, off);
  mipOffsets.push({ width: m.width, height: m.height, offset: off, byteLength: m.byteLength });
  off += m.byteLength;
}
const b64 = Buffer.from(merged).toString('base64');

const outDir = resolve(__dirname, '../src/generated');
mkdirSync(outDir, { recursive: true });
const banner = `// AUTO-GENERATED by scripts/gen_texture.mjs — do not edit by hand.
// Tileable RGBA noise atlas compressed as BC3 (DXT5) with mip chain.
`;
const ts = `${banner}export const NOISE_ATLAS_SIZE = ${SIZE};
export const NOISE_ATLAS_MIP_OFFSETS = ${JSON.stringify(mipOffsets)} as const;
export const NOISE_ATLAS_BASE64 = '${b64}';
`;
writeFileSync(resolve(outDir, 'noiseAtlas.ts'), ts, 'utf8');

const preview = {
  source: 'procedural',
  format: 'BC3 / DXT5 (RGBA S3TC)',
  size: SIZE,
  mips: mips.length,
  rawBytes: SIZE * SIZE * 4,
  compressedBytes: totalBytes,
  ratio: +(SIZE * SIZE * 4 / totalBytes).toFixed(2),
  base64KB: +(b64.length / 1024).toFixed(1),
};
console.log('Noise atlas encoded:', JSON.stringify(preview));
