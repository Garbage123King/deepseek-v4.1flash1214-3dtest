import * as THREE from 'three/webgpu';
import { texture } from 'three/tsl';

type TextureNode = any;
import {
  NOISE_ATLAS_BASE64,
  NOISE_ATLAS_MIP_OFFSETS,
  NOISE_ATLAS_SIZE,
} from './generated/noiseAtlas';

export interface NoiseAtlas {
  node: TextureNode;
  texture: THREE.Texture;
  compressed: boolean;
  label: string;
  bytes: number;
}

function decodeBase64(b64: string) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function hash2(ix: number, iy: number, seed = 0) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul(seed | 0, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Small runtime fallback for GPUs without BC texture support (generated on CPU). */
function buildFallbackAtlas(size = 128) {
  const data = new Uint8Array(size * size * 4);
  const n2 = (x: number, y: number, period: number, seed: number) => {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const X0 = ((ix % period) + period) % period, Y0 = ((iy % period) + period) % period;
    const X1 = (X0 + 1) % period, Y1 = (Y0 + 1) % period;
    const a = hash2(X0, Y0, seed), b = hash2(X1, Y0, seed), c = hash2(X0, Y1, seed), d = hash2(X1, Y1, seed);
    const top = a + (b - a) * ux, bot = c + (d - c) * ux;
    return top + (bot - top) * uy;
  };
  const fbm = (u: number, v: number, base: number, oct: number, seed: number, ridge = false) => {
    let amp = 1, norm = 0, sum = 0, per = base;
    for (let o = 0; o < oct; o++) {
      let n = n2(u * per, v * per, per, seed + o * 101);
      if (ridge) n = 1 - Math.abs(n * 2 - 1);
      sum += n * amp; norm += amp; amp *= 0.5; per *= 2;
    }
    return sum / norm;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const i = (y * size + x) * 4;
      data[i] = Math.max(0, Math.min(255, Math.round((fbm(u, v, 4, 4, 11) - 0.5) * 1.75 * 255 + 128)));
      data[i + 1] = Math.max(0, Math.min(255, Math.round((fbm(u, v, 12, 3, 37) - 0.5) * 1.8 * 255 + 128)));
      data[i + 2] = Math.max(0, Math.min(255, Math.round((fbm(u, v, 6, 3, 71, true) - 0.5) * 1.9 * 255 + 128)));
      data[i + 3] = Math.max(0, Math.min(255, Math.round(fbm(u, v, 9, 2, 113) * 255)));
    }
  }
  return data;
}

/**
 * Creates the shared tiling noise atlas. On WebGPU with `texture-compression-bc` the BC3 (DXT5)
 * mip chain is uploaded directly (4:1 vs RGBA8, no upload-time mip generation). Otherwise a
 * compact DataTexture fallback is generated so the scene still runs on WebGL2-only devices.
 */
export function createNoiseAtlas(renderer: any, anisotropy: number, bcSupportedOverride?: boolean): NoiseAtlas {
  let compressed = false;
  let label = 'RGBA8 128² (fallback)';
  let bytes = 0;
  let tex: THREE.Texture;

  const backend = renderer?.backend;
  const isWebGPU = !!backend?.isWebGPUBackend;
  const gl = backend?.gl ?? null;
  const bcSupported = bcSupportedOverride !== undefined
    ? bcSupportedOverride
    : isWebGPU
      ? true
      : !!gl?.getExtension?.('WEBGL_compressed_texture_s3tc');

  if (bcSupported) {
    try {
      const raw = decodeBase64(NOISE_ATLAS_BASE64);
      const mipmaps = NOISE_ATLAS_MIP_OFFSETS.map((m) => ({
        data: raw.subarray(m.offset, m.offset + m.byteLength),
        width: m.width,
        height: m.height,
      }));
      const ct = new THREE.CompressedTexture(
        mipmaps,
        NOISE_ATLAS_SIZE,
        NOISE_ATLAS_SIZE,
        THREE.RGBA_S3TC_DXT5_Format,
        THREE.UnsignedByteType,
      );
      ct.name = 'NoiseAtlas_BC3';
      ct.wrapS = ct.wrapT = THREE.RepeatWrapping;
      ct.magFilter = THREE.LinearFilter;
      ct.minFilter = THREE.LinearMipmapLinearFilter;
      ct.generateMipmaps = false;
      ct.anisotropy = anisotropy;
      ct.unpackAlignment = 1;
      ct.needsUpdate = true;
      tex = ct;
      compressed = true;
      bytes = raw.byteLength;
      label = 'BC3 256² ×7 mip';
    } catch (err) {
      console.warn('[Verdant] BC3 atlas upload failed, using fallback.', err);
      tex = makeFallback(anisotropy);
      bytes = 128 * 128 * 4;
    }
  } else {
    tex = makeFallback(anisotropy);
    bytes = 128 * 128 * 4;
  }

  return { node: texture(tex), texture: tex, compressed, label, bytes };
}

function makeFallback(anisotropy: number) {
  const data = buildFallbackAtlas(128);
  const dt = new THREE.DataTexture(data, 128, 128, THREE.RGBAFormat, THREE.UnsignedByteType);
  dt.wrapS = dt.wrapT = THREE.RepeatWrapping;
  dt.magFilter = THREE.LinearFilter;
  dt.minFilter = THREE.LinearMipmapLinearFilter;
  dt.generateMipmaps = true;
  dt.anisotropy = anisotropy;
  dt.needsUpdate = true;
  return dt;
}
