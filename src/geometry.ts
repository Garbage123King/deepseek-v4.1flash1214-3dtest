import * as THREE from 'three/webgpu';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { fbm2, makeRng, sstep, valueNoise2 } from './world';

type RGB = [number, number, number];
type V3 = [number, number, number];

const TAU = Math.PI * 2;

function col(hex: string): RGB {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
}
function mixc(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
function scalec(a: RGB, s: number): RGB {
  return [a[0] * s, a[1] * s, a[2] * s];
}
function clamp01(v: number) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
function norm3(v: V3): V3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/** Simple non-indexed triangle soup with vertex colour + foliage mask. */
class GeoBuilder {
  pos: number[] = [];
  col: number[] = [];
  leaf: number[] = [];
  uv: number[] = [];

  tri(a: V3, b: V3, c: V3, ca: RGB, cb: RGB, cc: RGB, leaf = 1, ua: [number, number] = [0, 0], ub: [number, number] = [0, 0], uc: [number, number] = [0, 0]) {
    this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this.col.push(ca[0], ca[1], ca[2], cb[0], cb[1], cb[2], cc[0], cc[1], cc[2]);
    this.leaf.push(leaf, leaf, leaf);
    this.uv.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
  }

  quad(a: V3, b: V3, c: V3, d: V3, ca: RGB, cb: RGB, cc: RGB, cd: RGB, leaf = 1, ua: [number, number] = [0, 0], ub: [number, number] = [1, 0], uc: [number, number] = [1, 1], ud: [number, number] = [0, 1]) {
    this.tri(a, b, c, ca, cb, cc, leaf, ua, ub, uc);
    this.tri(a, c, d, ca, cc, cd, leaf, ua, uc, ud);
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aLeaf', new THREE.Float32BufferAttribute(this.leaf, 1));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

const BARK_LOW = col('#2b2118');
const BARK_HIGH = col('#514132');
const LEAF_DARK = col('#102b1b');
const LEAF_MID = col('#24502c');
const LEAF_LIGHT = col('#58823f');
const LEAF_GOLD = col('#8d9952');

function addTrunk(b: GeoBuilder, sides: number, rings: number, y0: number, y1: number, baseR: number, topR: number, low: RGB, high: RGB) {
  const ringIdx: V3[][] = [];
  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    const y = y0 + (y1 - y0) * t;
    const rad = THREE.MathUtils.lerp(baseR, topR, Math.pow(t, 0.85)) * (r === 0 ? 1.38 : 1);
    const ring: V3[] = [];
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * TAU;
      ring.push([Math.cos(a) * rad, y, Math.sin(a) * rad]);
    }
    ringIdx.push(ring);
  }
  for (let r = 0; r < rings; r++) {
    const t0 = r / rings;
    const t1 = (r + 1) / rings;
    const c0 = mixc(low, high, t0);
    const c1 = mixc(low, high, t1);
    for (let s = 0; s < sides; s++) {
      const s2 = (s + 1) % sides;
      const a = ringIdx[r][s], b2 = ringIdx[r][s2], c = ringIdx[r + 1][s2], d = ringIdx[r + 1][s];
      b.quad(a, d, c, b2, c0, c1, c1, c0, 0);
    }
  }
}

/** High-detail spruce: whorled boughs with feathery needle pinnae, built for near LOD. */
function buildSpruceDetailed() {
  const b = new GeoBuilder();
  const rng = makeRng(7311);
  addTrunk(b, 8, 10, 0, 1, 0.026, 0.0025, BARK_LOW, BARK_HIGH);

  const whorls = 12;
  for (let w = 0; w < whorls; w++) {
    const wt = w / (whorls - 1);
    const h = 0.13 + Math.pow(wt, 0.95) * 0.82;
    const crownR = 0.018 + 0.19 * Math.pow(1 - wt, 0.92);
    const nb = wt < 0.62 ? 7 : 5;
    for (let bi = 0; bi < nb; bi++) {
      if (wt > 0.25 && rng() < 0.09) continue; // occasional missing bough keeps the crown irregular
      const ang = (bi / nb) * TAU + w * 2.39996 + (rng() - 0.5) * 0.55;
      const L = crownR * (0.74 + rng() * 0.36) * (1 - wt * 0.1);
      const dx = Math.cos(ang);
      const dz = Math.sin(ang);
      const sx = -dz;
      const sz = dx;

      const pointAt = (u: number): V3 => {
        const r = 0.01 + L * u;
        const y = h + L * (-0.04 * u - 0.4 * u * u + 0.24 * u * u * u) - wt * 0.012 * u;
        return [dx * r, y, dz * r];
      };

      const branchDark = mixc(LEAF_DARK, LEAF_MID, 0.12 + wt * 0.34);
      const branchLight = mixc(LEAF_MID, LEAF_LIGHT, 0.25 + wt * 0.42);
      const branchGold = mixc(branchLight, LEAF_GOLD, wt * 0.26);

      // thin woody stem ribbon
      const stemSegs = 4;
      for (let s = 0; s < stemSegs; s++) {
        const u0 = s / stemSegs, u1 = (s + 1) / stemSegs;
        const p0 = pointAt(u0), p1 = pointAt(u1);
        const w0 = 0.007 * (1 - u0 * 0.75), w1 = 0.007 * (1 - u1 * 0.75);
        const a: V3 = [p0[0] - sx * w0, p0[1], p0[2] - sz * w0];
        const b2: V3 = [p0[0] + sx * w0, p0[1], p0[2] + sz * w0];
        const c: V3 = [p1[0] + sx * w1, p1[1], p1[2] + sz * w1];
        const d: V3 = [p1[0] - sx * w1, p1[1], p1[2] - sz * w1];
        const cc = scalec(branchDark, 0.7 + wt * 0.2);
        b.quad(a, b2, c, d, cc, cc, cc, cc, 0.25);
      }

      // dense, fine needle sprays shingled along the bough
      const pairs = 25;
      for (let j = 0; j < pairs; j++) {
        const u = 0.05 + (j / (pairs - 1)) * 0.93;
        const pos = pointAt(u);
        const p1 = pointAt(Math.min(1, u + 0.025));
        const p0 = pointAt(Math.max(0, u - 0.025));
        const tan = norm3([p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]]);
        const shape = 0.4 + 0.6 * Math.sin(Math.PI * Math.min(1, 0.1 + u * 0.88));
        const plen = L * 0.068 * shape * (0.82 + rng() * 0.4);

        for (const sideSign of [-1, 1]) {
          if (rng() < 0.09) continue; // airy gaps between sprays
          const len = plen * (0.8 + rng() * 0.4);
          const ldir = norm3([sx * sideSign * 0.96 + tan[0] * 0.42, -0.1 + (rng() - 0.5) * 0.14 + tan[1] * 0.32, sz * sideSign * 0.96 + tan[2] * 0.42]);
          const hw = len * 0.32 + 0.001;
          const b0: V3 = [pos[0] + tan[0] * hw, pos[1] + tan[1] * hw * 0.5 + 0.0015, pos[2] + tan[2] * hw];
          const b1: V3 = [pos[0] - tan[0] * hw, pos[1] - tan[1] * hw * 0.5, pos[2] - tan[2] * hw];
          const tip: V3 = [pos[0] + ldir[0] * len, pos[1] + ldir[1] * len, pos[2] + ldir[2] * len];
          const t0: V3 = [tip[0] + tan[0] * hw * 0.12, tip[1] + 0.002, tip[2] + tan[2] * hw * 0.12];
          const t1: V3 = [tip[0] - tan[0] * hw * 0.12, tip[1] + 0.001, tip[2] - tan[2] * hw * 0.12];

          const shade = 0.8 + rng() * 0.36;
          const baseC = scalec(mixc(branchDark, branchLight, 0.14 + u * 0.2), shade);
          const tipC = scalec(mixc(mixc(branchLight, branchGold, 0.1 + rng() * 0.24), LEAF_LIGHT, 0.25), shade);
          b.quad(b0, b1, t1, t0, baseC, baseC, tipC, tipC, 1);
        }
      }
    }
  }
  // crown tip
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI;
    const r = 0.018;
    const c = LEAF_MID;
    const t = mixc(LEAF_MID, LEAF_LIGHT, 0.4);
    b.tri([-Math.cos(a) * r, 0.94, -Math.sin(a) * r], [Math.cos(a) * r, 0.94, Math.sin(a) * r], [0, 1.018, 0], c, c, t, 1);
  }
  return b.build();
}

/**
 * Medium LOD (~1.1k triangles): layered, fringed conifer skirts. Dense enough to read as a
 * full spruce at 25–70 m without the per-needle cost of LOD0.
 */
function buildSpruceMedium() {
  const b = new GeoBuilder();
  const rng = makeRng(4421);
  addTrunk(b, 5, 3, 0, 0.93, 0.024, 0.003, BARK_LOW, BARK_HIGH);

  const tiers = 20;
  const rim = 30;
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1);
    const h = 0.105 + f * 0.835;
    const r = 0.016 + 0.185 * Math.pow(1 - f, 0.95);
    const apex: V3 = [0, h + 0.085, 0];
    const drop = 0.034 + r * 0.22;
    const inner: V3[] = [];
    const outer: V3[] = [];
    for (let i = 0; i < rim; i++) {
      const a = (i / rim) * TAU + t * 0.61 + (rng() - 0.5) * 0.09;
      const long = i % 3 !== 1;
      const jag = long ? 1.0 : 0.68;
      const rr = r * jag * (0.88 + rng() * 0.24);
      inner.push([Math.cos(a) * rr * 0.62, h - drop * 0.22 + (rng() - 0.5) * 0.006, Math.sin(a) * rr * 0.62]);
      outer.push([Math.cos(a) * rr, h - drop * (long ? 1.0 : 0.55) + (rng() - 0.5) * 0.01, Math.sin(a) * rr]);
    }
    const cApex = mixc(LEAF_DARK, LEAF_MID, 0.18 + f * 0.22);
    const cInner = mixc(LEAF_DARK, LEAF_MID, 0.34 + f * 0.28);
    const cRim = mixc(LEAF_MID, mixc(LEAF_LIGHT, LEAF_GOLD, f * 0.2), 0.4 + f * 0.3);
    for (let i = 0; i < rim; i++) {
      const i1 = (i + 1) % rim;
      const shade0 = 0.82 + 0.24 * ((i + t) % 2 === 0 ? 1 : 0.55) + rng() * 0.1;
      const shade1 = 0.82 + 0.24 * ((i + 1 + t) % 2 === 0 ? 1 : 0.55) + rng() * 0.1;
      const cr0 = scalec(cRim, shade0);
      const cr1 = scalec(cRim, shade1);
      b.tri(apex, inner[i1], inner[i], cApex, cInner, cInner, 1);
      if (Math.sin(i * 12.9898 + t * 78.233) < 0.16) continue; // ragged gaps
      b.quad(inner[i], inner[i1], outer[i1], outer[i], cInner, cInner, cr1, cr0, 1);
    }
  }
  // dark core so gaps never reveal sky through the crown
  const coreTop: V3 = [0, 0.975, 0];
  const corePts: V3[] = [];
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU;
    corePts.push([Math.cos(a) * 0.095, 0.2, Math.sin(a) * 0.095]);
  }
  const coreTopC = scalec(LEAF_DARK, 0.82);
  const coreBotC = scalec(LEAF_DARK, 0.68);
  for (let i = 0; i < 7; i++) {
    b.tri(coreTop, corePts[i], corePts[(i + 1) % 7], coreTopC, coreBotC, coreBotC, 1);
  }
  return b.build();
}

/** Far LOD (~90 triangles): nine lacy skirt tiers around a dark core; silhouettes hold up in fog. */
function buildSpruceFar() {
  const b = new GeoBuilder();
  const rng = makeRng(9917);
  addTrunk(b, 3, 1, 0, 0.96, 0.022, 0.004, BARK_LOW, BARK_HIGH);
  const dark = mixc(LEAF_DARK, col('#254a4a'), 0.26);
  const tiers = 11;
  const rim = 16;
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1);
    const h = 0.115 + f * 0.81;
    const r = 0.018 + 0.195 * Math.pow(1 - f, 0.93);
    const apex: V3 = [0, h + 0.09, 0];
    const pts: V3[] = [];
    for (let i = 0; i < rim; i++) {
      const a = (i / rim) * TAU + t * 0.7 + (rng() - 0.5) * 0.18;
      const long = i % 2 === 0;
      const rr = r * (long ? 1.0 : 0.7) * (0.88 + rng() * 0.24);
      pts.push([Math.cos(a) * rr, h - (0.04 + r * 0.22) * (long ? 1.0 : 0.64), Math.sin(a) * rr]);
    }
    const apexC = mixc(dark, LEAF_MID, 0.14 + f * 0.24);
    const rimC = mixc(dark, LEAF_MID, 0.36 + f * 0.26);
    for (let i = 0; i < rim; i++) {
      const p0 = pts[i], p1 = pts[(i + 1) % rim];
      const sh0 = 0.84 + (i % 2) * 0.22 + rng() * 0.08;
      const sh1 = 0.84 + ((i + 1) % 2) * 0.22 + rng() * 0.08;
      b.tri(apex, p1, p0, apexC, scalec(rimC, sh1), scalec(rimC, sh0), 1);
    }
  }
  const top: V3 = [0, 0.99, 0];
  const ring: V3[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU;
    ring.push([Math.cos(a) * 0.085, 0.14, Math.sin(a) * 0.085]);
  }
  for (let i = 0; i < 6; i++) {
    b.tri(top, ring[i], ring[(i + 1) % 6], scalec(dark, 0.85), scalec(dark, 0.66), scalec(dark, 0.66), 1);
  }
  return b.build();
}

export function buildSpruceGeometry(lod: 0 | 1 | 2) {
  if (lod === 0) return buildSpruceDetailed();
  if (lod === 1) return buildSpruceMedium();
  return buildSpruceFar();
}

/** Detailed fern: arching fronds with paired tapered pinnae. */
export function buildFernGeometry() {
  const b = new GeoBuilder();
  const rng = makeRng(1907);
  const fronds = 8;
  const baseDark = col('#1d3d22');
  const baseMid = col('#3e672f');
  const tipLight = col('#7c9948');
  const tipGold = col('#a3a85a');

  for (let f = 0; f < fronds; f++) {
    const ang = (f / fronds) * TAU + (rng() - 0.5) * 0.45;
    const L = 0.62 + rng() * 0.38;
    const dx = Math.cos(ang), dz = Math.sin(ang);
    const sx = -dz, sz = dx;
    const twist = (rng() - 0.5) * 0.5;
    const droop = 0.4 + rng() * 0.2;
    const height = 0.48 + rng() * 0.22;

    const pointAt = (s: number): V3 => {
      const radial = L * s * 0.96;
      const y = 0.02 + L * (0.12 + height * Math.sin(s * Math.PI * 0.82) * 0.9 - droop * s * s);
      // gentle sideways sweep
      const sw = twist * s * s * L;
      return [dx * radial + sx * sw, Math.max(0.015, y), dz * radial + sz * sw];
    };

    // rachis ribbon
    const rs = 7;
    for (let k = 0; k < rs; k++) {
      const s0 = k / rs, s1 = (k + 1) / rs;
      const p0 = pointAt(s0), p1 = pointAt(s1);
      const w0 = 0.013 * (1 - s0 * 0.7), w1 = 0.013 * (1 - s1 * 0.7);
      const dir = norm3([p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]]);
      const side = norm3([dir[2], 0, -dir[0]]);
      const c0 = mixc(baseDark, baseMid, 0.2 + s0 * 0.5);
      const c1 = mixc(baseDark, baseMid, 0.2 + s1 * 0.5);
      b.quad(
        [p0[0] - side[0] * w0, p0[1] + 0.004, p0[2] - side[2] * w0],
        [p0[0] + side[0] * w0, p0[1] + 0.004, p0[2] + side[2] * w0],
        [p1[0] + side[0] * w1, p1[1] + 0.004, p1[2] + side[2] * w1],
        [p1[0] - side[0] * w1, p1[1] + 0.004, p1[2] - side[2] * w1],
        c0, c0, c1, c1, 0.15,
      );
    }

    const pairs = 12;
    for (let j = 0; j < pairs; j++) {
      const s = 0.1 + (j / (pairs - 1)) * 0.86;
      const pos = pointAt(s);
      const p1 = pointAt(Math.min(1, s + 0.04));
      const p0 = pointAt(Math.max(0, s - 0.04));
      const tan = norm3([p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]]);
      const side = norm3([tan[2], 0, -tan[0]]);
      const shape = 0.42 + 0.58 * Math.sin(Math.PI * Math.min(1, 0.08 + s * 0.9));
      const plen = L * 0.27 * shape * (0.86 + rng() * 0.28);
      const cBase = mixc(baseDark, baseMid, 0.25 + s * 0.35 + (rng() - 0.5) * 0.12);
      const cTip = mixc(baseMid, mixc(tipLight, tipGold, rng() * 0.42 + 0.15), 0.35 + s * 0.35);

      for (const sign of [-1, 1]) {
        const len = plen * (0.88 + rng() * 0.24);
        const out: V3 = [side[0] * sign * 0.93 + tan[0] * 0.36, -0.1 + tan[1] * 0.3, side[2] * sign * 0.93 + tan[2] * 0.36];
        const w = len * 0.2;
        const b0: V3 = [pos[0] + tan[0] * w * 0.6, pos[1] + 0.006, pos[2] + tan[2] * w * 0.6];
        const b1: V3 = [pos[0] - tan[0] * w * 0.6, pos[1] + 0.004, pos[2] - tan[2] * w * 0.6];
        const midC: V3 = [pos[0] + out[0] * len * 0.58, pos[1] + out[1] * len * 0.58 + 0.012, pos[2] + out[2] * len * 0.58];
        const m0: V3 = [midC[0] + tan[0] * w, midC[1], midC[2] + tan[2] * w];
        const m1: V3 = [midC[0] - tan[0] * w, midC[1], midC[2] - tan[2] * w];
        const tip: V3 = [pos[0] + out[0] * len, pos[1] + out[1] * len, pos[2] + out[2] * len];
        b.quad(b0, b1, m1, m0, cBase, cBase, mixc(cBase, cTip, 0.55), mixc(cBase, cTip, 0.55), 1);
        b.tri(m0, m1, tip, mixc(cBase, cTip, 0.6), mixc(cBase, cTip, 0.6), cTip, 1);
      }
    }
  }
  return b.build();
}

/** Grass tuft: 11 arcing blades. Wind sway is added in the vertex shader. */
export function buildGrassGeometry() {
  const b = new GeoBuilder();
  const rng = makeRng(55021);
  const cDark = col('#233d20');
  const cMid = col('#55732e');
  const cLight = col('#9da64d');
  const cGold = col('#c2ae62');

  const blades = 11;
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * TAU + (rng() - 0.5) * 0.9;
    const off = 0.01 + rng() * 0.06;
    const dx = Math.cos(a), dz = Math.sin(a);
    const sx = -dz, sz = dx;
    const h = 0.34 + rng() * 0.42;
    const lean = 0.12 + rng() * 0.34;
    const segs = 4;
    const baseC = mixc(cDark, cMid, 0.1 + rng() * 0.25);
    const midC = mixc(cMid, cLight, rng() * 0.4);
    const tipC = mixc(cLight, cGold, 0.2 + rng() * 0.55);

    for (let s = 0; s < segs; s++) {
      const u0 = s / segs, u1 = (s + 1) / segs;
      const radial0 = off + lean * Math.pow(u0, 1.7);
      const radial1 = off + lean * Math.pow(u1, 1.7);
      const y0 = h * (u0 - 0.14 * u0 * u0);
      const y1 = h * (u1 - 0.14 * u1 * u1);
      const w0 = 0.015 * (1 - u0 * 0.8) + 0.002;
      const w1 = 0.015 * (1 - u1 * 0.8) + 0.0015;
      const cx0 = dx * radial0, cz0 = dz * radial0;
      const cx1 = dx * radial1, cz1 = dz * radial1;
      const ca = mixc(baseC, midC, clamp01(u0 * 1.5));
      const cb = mixc(baseC, midC, clamp01(u1 * 1.5));
      const cc = u1 > 0.6 ? mixc(midC, tipC, (u1 - 0.6) / 0.4) : mixc(baseC, midC, u1 * 1.5);
      b.quad(
        [cx0 - sx * w0, y0, cz0 - sz * w0],
        [cx0 + sx * w0, y0, cz0 + sz * w0],
        [cx1 + sx * w1, y1, cz1 + sz * w1],
        [cx1 - sx * w1, y1, cz1 - sz * w1],
        ca, ca, cc, cc, 1, [0, u0], [1, u0], [1, u1], [0, u1],
      );
    }
  }
  return b.build();
}

/** Tall wetland reeds with cattail seed heads. */
export function buildReedsGeometry() {
  const b = new GeoBuilder();
  const rng = makeRng(8123);
  const cDark = col('#26401f');
  const cMid = col('#5d7a32');
  const cTip = col('#b3ab60');
  const headC = col('#4c2f1c');
  const headHi = col('#805633');

  // blades
  for (let i = 0; i < 8; i++) {
    const a = (i / 10) * TAU + rng() * 0.8;
    const off = 0.02 + rng() * 0.09;
    const dx = Math.cos(a), dz = Math.sin(a);
    const sx = -dz, sz = dx;
    const h = 0.85 + rng() * 0.75;
    const lean = 0.12 + rng() * 0.25;
    const segs = 5;
    for (let s = 0; s < segs; s++) {
      const u0 = s / segs, u1 = (s + 1) / segs;
      const r0 = off + lean * Math.pow(u0, 1.8), r1 = off + lean * Math.pow(u1, 1.8);
      const y0 = h * (u0 - 0.08 * u0 * u0), y1 = h * (u1 - 0.08 * u1 * u1);
      const w0 = 0.018 * (1 - u0 * 0.82) + 0.002, w1 = 0.018 * (1 - u1 * 0.82) + 0.0015;
      const c0 = mixc(mixc(cDark, cMid, u0), cTip, Math.max(0, u0 - 0.55) * 1.1);
      const c1 = mixc(mixc(cDark, cMid, u1), cTip, Math.max(0, u1 - 0.55) * 1.1);
      b.quad(
        [dx * r0 - sx * w0, y0, dz * r0 - sz * w0],
        [dx * r0 + sx * w0, y0, dz * r0 + sz * w0],
        [dx * r1 + sx * w1, y1, dz * r1 + sz * w1],
        [dx * r1 - sx * w1, y1, dz * r1 - sz * w1],
        c0, c0, c1, c1, 1,
      );
    }
  }
  // cattail stalks
  for (let k = 0; k < 3; k++) {
    const a = rng() * TAU;
    const px = Math.cos(a) * (0.03 + rng() * 0.05);
    const pz = Math.sin(a) * (0.03 + rng() * 0.05);
    const h = 1.08 + rng() * 0.55;
    const sides = 5;
    const segs = 4;
    const rings: V3[][] = [];
    const cols: RGB[] = [];
    for (let r = 0; r <= segs; r++) {
      const t = r / segs;
      const rad = 0.009 * (1 - t * 0.55);
      const ring: V3[] = [];
      for (let s = 0; s < sides; s++) {
        const aa = (s / sides) * TAU;
        ring.push([px + Math.cos(aa) * rad, h * t, pz + Math.sin(aa) * rad]);
      }
      rings.push(ring);
      cols.push(mixc(cDark, cMid, t * 0.8));
    }
    for (let r = 0; r < segs; r++) {
      for (let s = 0; s < sides; s++) {
        const s2 = (s + 1) % sides;
        b.quad(rings[r][s], rings[r + 1][s], rings[r + 1][s2], rings[r][s2], cols[r], cols[r + 1], cols[r + 1], cols[r], 1);
      }
    }
    // seed head capsule near top
    const hb = h * 0.8, ht = h * 0.9;
    const hr = 0.023;
    for (let s = 0; s < 6; s++) {
      const a0 = (s / 6) * TAU, a1 = ((s + 1) / 6) * TAU;
      const p0: V3 = [px + Math.cos(a0) * hr, hb, pz + Math.sin(a0) * hr];
      const p1: V3 = [px + Math.cos(a1) * hr, hb, pz + Math.sin(a1) * hr];
      const p2: V3 = [px + Math.cos(a1) * hr * 1.08, ht, pz + Math.sin(a1) * hr * 1.08];
      const p3: V3 = [px + Math.cos(a0) * hr * 1.08, ht, pz + Math.sin(a0) * hr * 1.08];
      b.quad(p0, p3, p2, p1, headC, headHi, headC, headC, 1);
    }
    // tip spike
    const top: V3 = [px, h, pz];
    for (let s = 0; s < 6; s++) {
      const a0 = (s / 6) * TAU, a1 = ((s + 1) / 6) * TAU;
      b.tri([px + Math.cos(a0) * 0.008, ht, pz + Math.sin(a0) * 0.008], top, [px + Math.cos(a1) * 0.008, ht, pz + Math.sin(a1) * 0.008], cMid, cTip, cMid, 1);
    }
  }
  return b.build();
}

/** Organic boulder built from a welded, noise-displaced icosphere. */
export function buildRockGeometry(detail = 3, seed = 1, stretch: V3 = [1, 0.78, 1]) {
  let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g, 1e-4);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const off = seed * 7.13;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const big = fbm2(x * 1.35 + off, y * 1.35 + z * 0.9 - off, 3);
    const mid = fbm2(y * 2.8 + off * 1.7, z * 2.8 - x * 1.2, 3);
    const fine = valueNoise2(x * 6.5 + off, z * 6.5 + y * 4.0) * 0.06;
    const r = 1 + big * 0.38 + mid * 0.18 + fine;
    let px = x * r * stretch[0];
    let py = y * r * stretch[1];
    let pz = z * r * stretch[2];
    // flatten underside so boulders sit in the bed, and add a slight lean
    if (py < -0.42) py = -0.42 + (py + 0.42) * 0.38;
    pos.setXYZ(i, px, py, pz);
  }
  g.computeVertexNormals();
  // keep a (trivial) UV attribute so every material compiles without missing-attribute warnings
  const uvArr = new Float32Array(pos.count * 2);
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvArr, 2));
  g.computeBoundingSphere();
  return g;
}

/** Small floating / drifting leaf used on the river surface. */
export function buildFloatingLeafGeometry() {
  const b = new GeoBuilder();
  const c0 = col('#405f2a');
  const c1 = col('#84652f');
  const c2 = col('#a67c3a');
  const w = 0.055, l = 0.12;
  const p0: V3 = [0, 0.004, -l];
  const p1: V3 = [w, 0.012, -l * 0.25];
  const p2: V3 = [0, 0.004, l];
  const p3: V3 = [-w, 0.012, -l * 0.25];
  const c: V3 = [0, 0.01, 0];
  b.tri(c, p1, p0, c1, c2, c0, 1);
  b.tri(c, p2, p1, c1, c0, c2, 1);
  b.tri(c, p3, p2, c1, c2, c0, 1);
  b.tri(c, p0, p3, c1, c0, c2, 1);
  return b.build();
}

/** A weathered fallen log spanning part of the bank near the river-bend shot. */
export function buildFallenLogGeometry() {
  const b = new GeoBuilder();
  const bark0 = col('#33281d');
  const bark1 = col('#5c4a37');
  const moss = col('#4c6a30');
  const length = 7.4;
  const segs = 16;
  const sides = 9;
  const rng = makeRng(7781);
  const rings: V3[][] = [];
  const cols: RGB[][] = [];
  const centerAt = (t: number): V3 => {
    // t 0..1 along the log; slight bend and taper
    const x = (t - 0.5) * length;
    const z = Math.sin(t * Math.PI) * 0.55 + t * 0.4;
    const y = 0.44 + Math.sin(t * Math.PI) * 0.16 + Math.sin(t * 7.0) * 0.035;
    return [x, y, z];
  };
  for (let s = 0; s <= segs; s++) {
    const t = s / segs;
    const c = centerAt(t);
    const c2 = centerAt(Math.min(1, t + 0.02));
    const c1 = centerAt(Math.max(0, t - 0.02));
    const tan = norm3([c2[0] - c1[0], c2[1] - c1[1], c2[2] - c1[2]]);
    const up = norm3([-tan[2] * 0.35, 1, tan[0] * 0.35 + 0.15]);
    const side = norm3([tan[1] * up[2] - tan[2] * up[1], tan[2] * up[0] - tan[0] * up[2], tan[0] * up[1] - tan[1] * up[0]]);
    const rad = 0.39 - t * 0.11 + Math.sin(t * 23) * 0.015;
    const ring: V3[] = [];
    const ringC: RGB[] = [];
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * TAU;
      const rr = rad * (0.9 + rng() * 0.22);
      ring.push([
        c[0] + (side[0] * Math.cos(a) + up[0] * Math.sin(a)) * rr,
        c[1] + (side[1] * Math.cos(a) + up[1] * Math.sin(a)) * rr,
        c[2] + (side[2] * Math.cos(a) + up[2] * Math.sin(a)) * rr,
      ]);
      const mossy = Math.sin(a) > 0.25 && rng() > 0.28;
      const base = mixc(bark0, bark1, 0.3 + rng() * 0.5);
      ringC.push(mossy ? mixc(base, moss, 0.72 + rng() * 0.2) : base);
    }
    rings.push(ring);
    cols.push(ringC);
  }
  for (let s = 0; s < segs; s++) {
    for (let k = 0; k < sides; k++) {
      const k2 = (k + 1) % sides;
      b.quad(rings[s][k], rings[s + 1][k], rings[s + 1][k2], rings[s][k2], cols[s][k], cols[s + 1][k], cols[s + 1][k2], cols[s][k2], 0);
    }
  }
  // end caps
  const capA = centerAt(0), capB = centerAt(1);
  const woods = col('#a08a63');
  for (let k = 0; k < sides; k++) {
    const k2 = (k + 1) % sides;
    b.tri(capB, rings[segs][k], rings[segs][k2], scalec(woods, 0.8), woods, woods, 0);
    b.tri(capA, rings[0][k2], rings[0][k], scalec(woods, 0.72), woods, scalec(woods, 0.86), 0);
  }
  return b.build();
}

export function buildMountainRidge(seed: number, width: number, segments: number, peaks: number) {
  const pos: number[] = [];
  const colr: number[] = [];
  const rng = makeRng(seed);
  const heights: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const x = (t - 0.5) * width;
    const env = Math.sin(t * Math.PI);
    const n = fbm2(t * peaks + seed * 3.3, seed * 1.7, 4) * 0.5 + 0.5;
    heights.push(Math.pow(env, 0.6) * (0.35 + n * 0.85) + rng() * 0.025);
  }
  return { heights, width, segments };
}
