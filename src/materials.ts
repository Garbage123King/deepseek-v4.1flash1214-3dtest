import * as THREE from 'three/webgpu';
import {
  Fn,
  attribute,
  cameraPosition,
  clamp,
  color,
  cos,
  dot,
  float,
  hash,
  instanceIndex,
  length,
  max,
  mix,
  normalize,
  positionLocal,
  positionWorld,
  normalWorld,
  pow,
  sin,
  smoothstep,
  vec2,
  vec3,
  vec4,
  uv,
} from 'three/tsl';
import { U } from './uniforms';
import { causticPattern } from './tsl-utils';

type AtlasNode = any;

/* ------------------------------------------------------------------ */
/*  Terrain — mossy forest floor, bare rock, wet banks and river bed   */
/* ------------------------------------------------------------------ */

export function createTerrainMaterial(atlas: AtlasNode) {
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.9 });
  m.name = 'Terrain_PBR';
  m.fog = true;

  const p = positionWorld;
  const nW = normalWorld;

  const s1 = atlas.sample(p.xz.mul(0.058).add(vec2(0.13, 0.41)));
  const s2 = atlas.sample(p.xz.mul(0.19).add(vec2(0.57, 0.23)));
  const s3 = atlas.sample(p.xz.mul(0.62).add(vec2(0.11, 0.73)));

  const low = s1.r, mid = s1.g, hi = s1.b, cell = s1.a;

  // --- forest floor ---
  const grassA = color('#263f1e');
  const grassB = color('#5b6e2f');
  const mossA = color('#3a5a28');
  const mossB = color('#7b9242');
  const soilA = color('#3a2c20');
  const soilB = color('#6a5137');

  const vegT = smoothstep(0.28, 0.76, low.mul(0.62).add(mid.mul(0.42)).add(s2.r.mul(0.25)).sub(0.16));
  let col = mix(grassA, grassB, vegT);
  col = mix(col, mix(mossA, mossB, smoothstep(0.3, 0.8, s2.g.add(cell.mul(0.35)).sub(0.12))), smoothstep(0.42, 0.72, mid.mul(0.6).add(s3.r.mul(0.4))).mul(0.85));
  col = col.mul(float(0.72).add(smoothstep(0.55, 0.9, cell).mul(0.4)));
  col = col.add(color('#7e8a38').mul(smoothstep(0.68, 0.92, s3.g.mul(0.55).add(s2.g.mul(0.45))).mul(0.2)));

  // --- bare soil patches on gentler ground ---
  const soilMask = smoothstep(0.58, 0.82, s2.b.mul(0.55).add(s3.a.mul(0.35)).add(low.mul(0.25)).sub(0.1));
  col = mix(col, mix(soilA, soilB, smoothstep(0.25, 0.8, s3.g)), soilMask.mul(0.6));

  // --- rock on steep faces / outcrops ---
  const rockA = color('#4b4d47');
  const rockB = color('#8a8272');
  const rockMask = clamp(
    smoothstep(0.86, 0.62, nW.y).add(smoothstep(0.72, 0.94, hi.mul(0.6).add(low.mul(0.4))).mul(0.28)),
    0.0, 1.0,
  );
  const rockBase = mix(rockA, rockB, smoothstep(0.28, 0.8, mid.mul(0.55).add(s3.b.mul(0.42)).add(0.08)));
  const rockStrata = float(0.72).add(smoothstep(0.42, 0.86, hi).mul(0.48));
  const rockMoss = smoothstep(0.42, 0.82, s2.g.mul(0.55).add(nW.y.mul(0.55)).add(cell.mul(0.2)).sub(0.1));
  const rockCol = mix(rockBase.mul(rockStrata), mix(mossA, mossB, s3.r), rockMoss.mul(0.72));
  col = mix(col, rockCol, rockMask);

  // --- river bed & wet zone ---
  const depthBelow = float(0.0).sub(p.y);
  const bedMask = smoothstep(0.16, -0.28, p.y);
  const wetBand = smoothstep(0.62, 0.04, p.y.add(s2.r.sub(0.5).mul(0.25)));

  const sandCol = mix(color('#4f4a38'), color('#837758'), smoothstep(0.32, 0.74, s3.g));
  const pebbleCol = mix(color('#414c42'), color('#66685c'), smoothstep(0.3, 0.8, hi.mul(0.55).add(s2.b.mul(0.45))));
  const bedBase = mix(sandCol, pebbleCol, smoothstep(0.5, 0.78, s3.a));
  const deepTint = smoothstep(0.45, 2.3, depthBelow);
  const bedCol = mix(bedBase.mul(0.86), color('#12211d'), deepTint.mul(0.76).add(smoothstep(0.48, 0.82, low).mul(0.28)));
  col = mix(col, bedCol, bedMask);
  col = col.mul(float(1.0).sub(wetBand.mul(0.34)).add(wetBand.mul(bedMask).mul(0.12)));

  m.colorNode = col;

  const roughFloor = mix(float(0.94), float(0.8), rockMask);
  const roughWet = mix(roughFloor, float(0.3), wetBand.mul(rockMask.oneMinus().mul(0.75).add(0.25)));
  m.roughnessNode = mix(roughWet, float(0.46), bedMask);

  // Caustics on the submerged bed
  const cP = p.xz.mul(0.95).add(vec2(low.sub(0.5).mul(0.8), mid.sub(0.5).mul(0.6)));
  const cs = causticPattern(cP, U.time);
  const causticCol = mix(color('#8ff5d8'), color('#fff0c6'), cs.mul(0.45));
  const depthFade = smoothstep(3.0, 0.2, depthBelow).mul(0.45).add(0.55);
  m.emissiveNode = causticCol.mul(cs).mul(bedMask).mul(U.caustics).mul(depthFade).mul(0.22);

  return m;
}

/* ------------------------------------------------------------------ */
/*  Rocks — wet stone with mossy crowns and caustic-lit submerged base */
/* ------------------------------------------------------------------ */

export function createRockMaterial(atlas: AtlasNode) {
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.86 });
  m.name = 'Rock_PBR';
  m.fog = true;

  const p = positionWorld;
  const nW = normalWorld;
  const s1 = atlas.sample(vec2(p.x.mul(0.22).add(p.z.mul(0.13)), p.y.mul(0.34).add(p.z.mul(0.09)).add(0.21)));
  const s2 = atlas.sample(vec2(p.x.mul(0.085).sub(p.z.mul(0.06)), p.y.mul(0.14).add(p.z.mul(0.16)).add(0.47)));
  const s3 = atlas.sample(p.xz.mul(0.78).add(p.y.mul(0.31)).add(vec2(0.3, 0.1)));

  const rockA = color('#45463f');
  const rockB = color('#8d8575');
  let col = mix(rockA, rockB, smoothstep(0.28, 0.82, s1.g.mul(0.55).add(s2.r.mul(0.55)).add(0.03)));
  col = col.mul(float(0.68).add(smoothstep(0.45, 0.88, s1.b).mul(0.52)));
  // dark mineral veins
  col = mix(col, color('#2b2e2b'), smoothstep(0.74, 0.92, s3.a).mul(0.35));

  const mossA = color('#2d4a24');
  const mossB = color('#789346');
  const mossMask = smoothstep(0.36, 0.8, nW.y.mul(0.62).add(s2.g.mul(0.55)).add(s3.a.mul(0.18)).sub(0.1)).mul(smoothstep(-0.2, 0.42, p.y));
  const mossCol = mix(mossA, mossB, smoothstep(0.3, 0.82, s3.g.mul(0.55).add(s1.r.mul(0.45)).sub(0.05)));
  col = mix(col, mossCol, mossMask.mul(0.9));

  const subMask = smoothstep(0.06, -0.22, p.y);
  // only the tide line is mirror-wet; fully submerged stone stays matte so caustics read clearly
  const wet = smoothstep(0.48, 0.02, p.y.add(s2.b.sub(0.5).mul(0.3))).mul(float(1.0).sub(subMask.mul(0.9)));
  col = col.mul(float(1.0).sub(wet.mul(0.5)));

  // submerged stone: cool algae palette with strong mottled contrast
  const subTone = smoothstep(0.24, 0.82, s1.g.mul(0.45).add(s2.r.mul(0.35)).add(s3.b.mul(0.3)).sub(0.06));
  const subCol = mix(color('#1f3a38'), color('#7aa08c'), subTone)
    .mul(float(0.62).add(smoothstep(0.42, 0.86, s3.a).mul(0.62)))
    .add(color('#3d7a72').mul(smoothstep(0.62, 0.9, s2.g).mul(0.22)));
  col = mix(col, subCol, subMask);

  m.colorNode = col;

  const roughDry = mix(float(0.86), float(0.95), mossMask);
  const roughWet = mix(roughDry, float(0.18), wet);
  m.roughnessNode = mix(roughWet, float(0.82), subMask);

  const cs = causticPattern(p.xz.mul(1.0).add(p.y.mul(0.22)).add(vec2(0.2, 0.4)), U.time);
  m.emissiveNode = mix(color('#96ffdd'), color('#fff3cf'), cs.mul(0.45)).mul(cs).mul(subMask).mul(U.caustics).mul(0.3);

  return m;
}

/* ------------------------------------------------------------------ */
/*  Foliage — vertex-coloured needles, fronds, grass; wind + backlight */
/* ------------------------------------------------------------------ */

export interface FoliageOptions {
  sway: number;
  translucency: number;
  roughness: number;
  side?: THREE.Side;
}

export function createFoliageMaterial(atlas: AtlasNode, opts: FoliageOptions) {
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: opts.roughness, side: opts.side ?? THREE.DoubleSide });
  m.name = 'Foliage_PBR';
  m.fog = true;

  const vCol = attribute('color', 'vec3');
  const leafMask = attribute('aLeaf', 'float');

  // local-space noise breaks up flat vertex gradients; two samples from the compressed atlas
  const n1 = atlas.sample(positionLocal.xz.mul(2.3).add(vec2(positionLocal.y.mul(1.7), 0.37))).r;
  const n2 = atlas.sample(positionLocal.xy.mul(5.1).add(vec2(positionLocal.z.mul(2.9), 0.61))).g;
  const variation = n1.mul(0.6).add(n2.mul(0.4)).sub(0.5);
  const tint = float(1.0).add(variation.mul(0.9));
  // fake crown self-occlusion: darker near the trunk and toward the bottom of each blade
  const innerShade = mix(float(0.56), float(1.02), smoothstep(0.015, 0.17, length(positionLocal.xz)));
  const heightShade = mix(float(0.82), float(1.06), smoothstep(0.0, 1.0, positionLocal.y));
  const occlusion = mix(float(1.0), innerShade.mul(heightShade), leafMask);
  m.colorNode = vCol.mul(mix(float(1.0), tint, leafMask)).mul(occlusion);
  m.roughnessNode = mix(float(0.88), float(opts.roughness), leafMask);

  const viewDir = normalize(positionWorld.sub(cameraPosition));
  const back = pow(max(dot(viewDir, U.sunDir), 0.0), 2.4);
  const forwardScatter = pow(max(dot(viewDir.negate(), U.sunDir), 0.0), 3.0).mul(0.08);
  m.emissiveNode = vCol.mul(U.sunColor).mul(leafMask).mul(back.add(forwardScatter)).mul(opts.translucency);

  if (opts.sway > 0) {
    const rnd = hash(instanceIndex);
    const phase = rnd.mul(6.2831).add(positionLocal.x.mul(2.1)).add(positionLocal.z.mul(2.7));
    const h = max(positionLocal.y, 0.0);
    const bend = h.mul(h).mul(U.wind).mul(opts.sway);
    const osc = sin(U.time.mul(1.22).add(phase)).add(sin(U.time.mul(2.15).add(phase.mul(1.7))).mul(0.34));
    const swayX = osc.mul(0.86);
    const swayZ = cos(U.time.mul(0.92).add(phase.mul(0.8))).mul(0.46).mul(osc.add(0.35));
    const anchor = leafMask.mul(0.82).add(0.18);
    m.positionNode = positionLocal.add(vec3(swayX, 0.0, swayZ).mul(bend).mul(anchor));
  }
  return m;
}

/* ------------------------------------------------------------------ */
/*  Sky dome                                                           */
/* ------------------------------------------------------------------ */

export function createSkyMaterial(atlas: AtlasNode) {
  const m = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
  m.name = 'Sky_Dome';

  const colNode = Fn(() => {
    const dir = normalize(positionLocal);
    const h = dir.y;

    const ground = color('#13231f');
    const horizon = U.skyHorizon;
    const midSky = U.skyMid;
    const zenith = U.skyZenith;

    const groundMix = mix(ground, horizon.mul(0.85), smoothstep(-0.24, 0.0, h));
    const lowMix = mix(groundMix, midSky, smoothstep(0.0, 0.26, h));
    const highMix = mix(lowMix, zenith, smoothstep(0.2, 0.82, h));
    const c = highMix.toVar();

    // warm band near the sun azimuth, hugging the horizon
    const flatDir = normalize(vec3(dir.x, 0.001, dir.z));
    const flatSun = normalize(vec3(U.sunDir.x, 0.001, U.sunDir.z));
    const sunAz = pow(max(dot(flatDir, flatSun), 0.0), 3.5);
    c.addAssign(U.sunGlow.mul(sunAz).mul(smoothstep(0.0, 0.36, h).oneMinus().mul(smoothstep(0.42, 0.02, h))).mul(0.3));

    // high wispy clouds projected on a virtual plane
    const cuv = dir.xz.div(max(h, 0.05).add(0.14)).mul(0.3).add(vec2(U.time.mul(0.003), 0.17));
    const cn = atlas.sample(cuv);
    const cn2 = atlas.sample(cuv.mul(vec2(2.3, 1.55)).add(vec2(0.31, 0.47)));
    const cloudShape = cn.r.mul(0.52).add(cn.g.mul(0.3)).add(cn2.g.mul(0.22));
    const cloudMask = smoothstep(0.54, 0.82, cloudShape).mul(smoothstep(0.01, 0.16, h)).mul(smoothstep(0.92, 0.38, h));
    const sd0 = max(dot(dir, U.sunDir), 0.0);
    const cloudCol = mix(color('#a2b7c2'), U.sunGlow.mul(1.28), pow(sd0, 3.0).mul(0.68).add(0.12));
    c.assign(mix(c, cloudCol, cloudMask.mul(0.4)));

    // sun halo + disc
    const sd = max(dot(dir, U.sunDir), 0.0);
    const glow = pow(sd, 18.0).mul(0.12).add(pow(sd, 80.0).mul(0.46)).add(pow(sd, 560.0).mul(2.4));
    const disc = smoothstep(0.99962, 0.9999, sd);
    c.addAssign(U.sunGlow.mul(glow).mul(1.15));
    c.addAssign(U.sunColor.mul(disc).mul(18.0));

    return c;
  })();

  m.colorNode = colNode;
  return m;
}

/* ------------------------------------------------------------------ */
/*  Volumetric light shafts (additive crossed cards aligned to the sun) */
/* ------------------------------------------------------------------ */

export function createShaftMaterial(atlas: AtlasNode, seed: number, submerged = false) {
  const m = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  m.name = submerged ? 'Underwater_Shaft' : 'Volumetric_Shaft';

  const uvN = uv();
  const edgeX = smoothstep(0.02, 0.36, uvN.x).mul(smoothstep(0.98, 0.64, uvN.x));
  const nA = atlas.sample(vec2(uvN.x.mul(1.1).add(seed * 0.37), uvN.y.mul(1.25).sub(U.time.mul(submerged ? 0.022 : 0.016)))).g;
  const nB = atlas.sample(vec2(uvN.x.mul(2.6).add(seed * 0.71), uvN.y.mul(2.0).sub(U.time.mul(submerged ? 0.036 : 0.028)))).r;
  const filaments = smoothstep(0.38, 0.84, nA.mul(0.58).add(nB.mul(0.42))).mul(0.8).add(0.2);

  if (submerged) {
    // suspended beams that only exist when the lens is under water
    const edgeY = smoothstep(0.0, 0.16, uvN.y).mul(smoothstep(1.0, 0.78, uvN.y));
    const fade = max(edgeX.mul(edgeY).mul(filaments), 0.0);
    m.colorNode = mix(color('#8fe9f2'), color('#fff2d4'), 0.32).mul(1.05);
    m.opacityNode = fade.mul(U.uwShafts).mul(0.12);
  } else {
    const edgeY = smoothstep(0.0, 0.13, uvN.y).mul(smoothstep(1.0, 0.62, uvN.y));
    // fade toward the viewer-facing ends
    const fade = max(edgeX.mul(edgeY).mul(filaments), 0.0);
    m.colorNode = mix(U.sunGlow, U.sunColor, 0.55).mul(1.45);
    m.opacityNode = fade.mul(U.shafts).mul(0.2);
  }
  return m;
}

/* ------------------------------------------------------------------ */
/*  Low river mist layers                                              */
/* ------------------------------------------------------------------ */

export function createMistMaterial(atlas: AtlasNode, seed: number, opacity: number) {
  const m = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  m.name = 'River_Mist';

  const uvN = uv();
  const edge = smoothstep(0.0, 0.26, uvN.x).mul(smoothstep(1.0, 0.74, uvN.x)).mul(smoothstep(0.0, 0.3, uvN.y)).mul(smoothstep(1.0, 0.68, uvN.y));
  const driftA = vec2(U.time.mul(0.011).add(seed * 0.29), U.time.mul(0.005));
  const driftB = vec2(U.time.mul(-0.006), U.time.mul(0.009).add(seed * 0.41));
  const n1 = atlas.sample(uvN.mul(vec2(1.5, 0.85)).add(driftA).add(seed)).r;
  const n2 = atlas.sample(uvN.mul(vec2(3.1, 1.7)).add(driftB).add(seed * 0.7)).g;
  const wisp = smoothstep(0.38, 0.78, n1.mul(0.66).add(n2.mul(0.34)));
  const alpha = edge.mul(wisp).mul(U.mist).mul(opacity);

  m.colorNode = mix(U.fogColor.mul(1.08), U.sunGlow.mul(1.15), 0.24);
  m.opacityNode = alpha;
  return m;
}

/* ------------------------------------------------------------------ */
/*  Distant mountain ridges                                            */
/* ------------------------------------------------------------------ */

export function createMountainMaterial(near: boolean) {
  const m = new THREE.MeshBasicNodeMaterial({ fog: true, side: THREE.DoubleSide });
  m.name = near ? 'Ridge_Near' : 'Ridge_Far';
  const base = near ? color('#3d5a58') : color('#537578');
  m.colorNode = Fn(() => {
    const h = smoothstep(0.0, 0.9, positionWorld.y.mul(0.045));
    return mix(base, color('#22383c'), h.mul(near ? 0.3 : 0.45));
  })();
  return m;
}
