/**
 * Shared world description: river course, terrain height field and deterministic noise.
 * Keeping these as pure functions lets geometry builders, scattering and shaders agree
 * on where the water, banks and forest floor are.
 */

export const WATER_Y = 0;
export const WORLD_BOUNDS = {
  xMin: -72,
  xMax: 72,
  zMin: -140,
  zMax: 96,
};

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Hermite smoothstep with configurable edges (works with a > b for a reversed ramp). */
export function sstep(edge0: number, edge1: number, x: number) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Deterministic PRNG (mulberry32). */
export function makeRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash2(ix: number, iy: number) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth value noise in [-1, 1]. */
export function valueNoise2(x: number, y: number) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy) * 2 - 1;
}

/** Fractal Brownian motion in roughly [-1, 1]. */
export function fbm2(x: number, y: number, octaves = 4, lacunarity = 2.03, gain = 0.5) {
  let amp = 1;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise2(x * freq + i * 17.31, y * freq - i * 9.77) * amp;
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / norm;
}

/** The river meanders along -Z → +Z; this returns its centre line at a given z. */
export function riverCenter(z: number) {
  return 5.0 * Math.sin(z * 0.05 + 0.3) + 2.2 * Math.sin(z * 0.115 + 1.4) - 4.7;
}

/** Half width of the carved river channel. */
export function riverHalfWidth(z: number) {
  return 7.0 + 1.6 * Math.sin(z * 0.085 + 0.5);
}

/** Terrain height at world (x, z). Negative values are river bed. */
export function terrainHeight(x: number, z: number) {
  const cx = riverCenter(z);
  const w = riverHalfWidth(z);
  const d = Math.abs(x - cx);
  const e = d - w;

  const n2 = fbm2(x * 0.17 + 31.7, z * 0.17 - 12.4, 3);
  const n1 = fbm2(x * 0.045 - 4.1, z * 0.045 + 9.3, 4);

  if (e <= 0) {
    const t = clamp(d / w, 0, 1);
    const pool = 0.55 * Math.exp(-Math.pow((z - 6) / 20, 2)) * (1 - sstep(0.68, 1.0, t));
    const bed = -2.85 + 2.4 * Math.pow(t, 2.35) + pool + (1 - t) * 0.16 * n2 + (1 - t) * 0.1 * Math.sin(z * 0.55 + x * 0.8);
    return bed;
  }

  const nBank = fbm2(x * 0.11 + 5.0, z * 0.11 - 8.0, 3);
  const base = -0.45 + nBank * 0.16;
  const rise = sstep(0, 2.4, e) * 0.62 + Math.pow(Math.min(e, 16) / 16, 1.25) * 0.9;
  const hill = Math.pow(Math.max(e - 10, 0), 1.18) * 0.105;
  const ridges = (fbm2(x * 0.032 + 8.0, z * 0.03 - 3.0, 4) * 0.5 + 0.5) * sstep(6, 30, e) * 6.5;
  return base + rise + hill + ridges + n1 * sstep(0, 24, e) * 0.45;
}

/** Approximate terrain normal via central differences. */
export function terrainNormal(x: number, z: number, eps = 0.35): [number, number, number] {
  const hx = terrainHeight(x + eps, z) - terrainHeight(x - eps, z);
  const hz = terrainHeight(x, z + eps) - terrainHeight(x, z - eps);
  const nx = -hx;
  const ny = 2 * eps;
  const nz = -hz;
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}

/** Local slope in 0..1 (0 = flat, 1 = vertical). */
export function terrainSlope(x: number, z: number) {
  const n = terrainNormal(x, z);
  return 1 - n[1];
}
