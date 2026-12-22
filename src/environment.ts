import * as THREE from 'three/webgpu';
import type { QualitySettings } from './config';
import { SHOTS, SHOT_MAP } from './config';
import {
  buildFallenLogGeometry,
  buildFernGeometry,
  buildFloatingLeafGeometry,
  buildGrassGeometry,
  buildReedsGeometry,
  buildRockGeometry,
  buildSpruceGeometry,
  buildMountainRidge,
} from './geometry';
import {
  createFoliageMaterial,
  createMistMaterial,
  createMountainMaterial,
  createRockMaterial,
  createShaftMaterial,
  createSkyMaterial,
  createTerrainMaterial,
} from './materials';
import { U } from './uniforms';
import {
  WATER_Y,
  WORLD_BOUNDS,
  clamp,
  fbm2,
  lerp,
  makeRng,
  riverCenter,
  riverHalfWidth,
  sstep,
  terrainHeight,
  terrainSlope,
} from './world';

export interface Environment {
  update(dt: number, elapsed: number, camera: THREE.PerspectiveCamera): void;
  stats(): { near: number; mid: number; far: number; totalTrees: number; grass: number; ferns: number; rocks: number };
  sky: THREE.Mesh;
  sunLight: THREE.DirectionalLight;
  fillLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
}

interface TreeDatum {
  x: number;
  y: number;
  z: number;
  h: number;
  rot: number;
  spread: number;
}

interface RockInst {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  rx: number;
  ry: number;
  rz: number;
}

const dummy = new THREE.Object3D();

function glowTexture(inner = 'rgba(255,255,255,1)', mid = 'rgba(255,255,255,0.35)') {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, inner);
  g.addColorStop(0.22, inner);
  g.addColorStop(0.45, mid);
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function mod(a: number, n: number) {
  return ((a % n) + n) % n;
}

function setLayerRecursive(obj: THREE.Object3D, layer: number) {
  obj.traverse((o) => o.layers.set(layer));
}

function distToSegment2D(px: number, pz: number, ax: number, az: number, bx: number, bz: number) {
  const vx = bx - ax, vz = bz - az;
  const l2 = vx * vx + vz * vz || 1;
  const t = clamp(((px - ax) * vx + (pz - az) * vz) / l2, 0, 1);
  return { d: Math.hypot(px - (ax + vx * t), pz - (az + vz * t)), t };
}

export function buildEnvironment(scene: THREE.Scene, atlas: any, quality: QualitySettings): Environment {
  const rng = makeRng(20261222);
  let leafMeshes: THREE.InstancedMesh | null = null;

  /* ================================================================ */
  /*  Terrain                                                          */
  /* ================================================================ */
  const terrainMat = createTerrainMaterial(atlas);
  const segX = 200, segZ = 300;
  const width = WORLD_BOUNDS.xMax - WORLD_BOUNDS.xMin;
  const depth = WORLD_BOUNDS.zMax - WORLD_BOUNDS.zMin;
  const terGeo = new THREE.PlaneGeometry(width, depth, segX, segZ);
  terGeo.rotateX(-Math.PI / 2);
  {
    const pos = terGeo.attributes.position as THREE.BufferAttribute;
    const cx0 = (WORLD_BOUNDS.xMin + WORLD_BOUNDS.xMax) / 2;
    const cz0 = (WORLD_BOUNDS.zMin + WORLD_BOUNDS.zMax) / 2;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i) + cx0;
      const z = pos.getZ(i) + cz0;
      pos.setXYZ(i, x, terrainHeight(x, z), z);
    }
    pos.needsUpdate = true;
    terGeo.computeVertexNormals();
    terGeo.computeBoundingSphere();
  }
  const terrain = new THREE.Mesh(terGeo, terrainMat);
  terrain.name = 'Terrain';
  terrain.receiveShadow = true;
  terrain.castShadow = false;
  scene.add(terrain);

  /* ================================================================ */
  /*  Sky dome                                                         */
  /* ================================================================ */
  const sky = new THREE.Mesh(new THREE.SphereGeometry(430, 48, 24), createSkyMaterial(atlas));
  sky.name = 'Sky';
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  scene.add(sky);

  /* ================================================================ */
  /*  Distant ridge silhouettes (pre-hazed, behind the terrain)        */
  /* ================================================================ */
  function addRidge(zPos: number, wid: number, baseH: number, amp: number, seed: number, hex: string) {
    const segs = 110;
    const r = buildMountainRidge(seed, wid, segs, 5.5);
    const positions: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i <= segs; i++) {
      const x = (i / segs - 0.5) * wid;
      const top = baseH + r.heights[i] * amp;
      positions.push(x, -14, 0, x, top, 0);
      if (i < segs) {
        const a = i * 2;
        indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setIndex(indices);
    const mat = new THREE.MeshBasicMaterial({ color: hex, fog: false, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(g, mat);
    mesh.position.set(riverCenter(zPos) * 0.4, 0, zPos);
    mesh.frustumCulled = false;
    mesh.renderOrder = -8;
    scene.add(mesh);
  }
  addRidge(-236, 560, 22, 44, 11, '#7b9894');
  addRidge(-194, 470, 18, 34, 29, '#5f807e');
  addRidge(-160, 390, 8, 26, 43, '#466868');

  /* ================================================================ */
  /*  Lights                                                           */
  /* ================================================================ */
  const hemiLight = new THREE.HemisphereLight(0x9fc6e2, 0x24361f, 0.62);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xffc88f, 4.6);
  sunLight.position.copy(U.sunDir.value).multiplyScalar(95).add(new THREE.Vector3(0, 0, -4));
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(quality.shadowSize, quality.shadowSize);
  const sc = sunLight.shadow.camera;
  sc.left = -46; sc.right = 46; sc.top = 46; sc.bottom = -46;
  sc.near = 1; sc.far = 230;
  sc.updateProjectionMatrix();
  sunLight.shadow.bias = -0.00055;
  sunLight.shadow.normalBias = 0.055;
  sunLight.shadow.radius = 2.2;
  sunLight.target.position.set(0, 0, -4);
  scene.add(sunLight, sunLight.target);

  const fillLight = new THREE.DirectionalLight(0x86b6d6, 0.3);
  fillLight.position.set(34, 26, 42);
  fillLight.target.position.set(0, 0, -8);
  scene.add(fillLight, fillLight.target);

  /* ================================================================ */
  /*  Tree LOD system (instanced spruces, re-bucketed as camera moves) */
  /* ================================================================ */
  const treeMatNear = createFoliageMaterial(atlas, { sway: 0.024, translucency: 0.5, roughness: 0.66 });
  const treeMatMid = createFoliageMaterial(atlas, { sway: 0.02, translucency: 0.42, roughness: 0.72 });
  const treeMatFar = createFoliageMaterial(atlas, { sway: 0.012, translucency: 0.26, roughness: 0.82 });

  const trees: TreeDatum[] = [];
  const shotClear = [
    { x: SHOT_MAP.bank.position[0], z: SHOT_MAP.bank.position[2], r: 8.2 },
    { x: SHOT_MAP.vista.position[0], z: SHOT_MAP.vista.position[2], r: 42.0 },
    { x: SHOT_MAP.canopy.position[0], z: SHOT_MAP.canopy.position[2], r: 14.0 },
    { x: SHOT_MAP.hero.position[0], z: SHOT_MAP.hero.position[2], r: 6.5 },
  ];
  const viewCorridors = [
    { cam: SHOT_MAP.vista.position, tgt: SHOT_MAP.vista.target, len: 76, radius: 14.0 },
    { cam: SHOT_MAP.canopy.position, tgt: SHOT_MAP.canopy.target, len: 28, radius: 7.2 },
    { cam: SHOT_MAP.bank.position, tgt: SHOT_MAP.bank.target, len: 17, radius: 4.0 },
  ];

  function acceptedTree(x: number, z: number, h: number) {
    for (const c of shotClear) {
      if (Math.hypot(x - c.x, z - c.z) < c.r) return false;
    }
    for (const cor of viewCorridors) {
      const ax = cor.cam[0], az = cor.cam[2], bx = cor.tgt[0], bz = cor.tgt[2];
      const res = distToSegment2D(x, z, ax, az, bx, bz);
      const along = Math.hypot(x - ax, z - az);
      if (res.d < cor.radius && along < cor.len) return false;
    }
    for (const t of trees) {
      const minD = 2.3 + (h + t.h) * 0.035;
      if (Math.hypot(x - t.x, z - t.z) < minD) return false;
      // note: min spacing scales gently with tree height so crowns just touch without merging
    }
    return true;
  }

  function pushTree(x: number, z: number, h: number) {
    const y = terrainHeight(x, z) - 0.3;
    if (!acceptedTree(x, z, h)) return;
    trees.push({ x, y, z, h, rot: rng() * Math.PI * 2, spread: 0.82 + rng() * 0.26 });
  }

  // Hero composition trees along the banks
  const framing: [number, number, number][] = [
    [riverCenter(2) - riverHalfWidth(2) - 5.2, 2.0, 20.5],
    [riverCenter(9) + riverHalfWidth(9) + 5.4, 8.0, 19.0],
    [riverCenter(-8) - riverHalfWidth(-8) - 6.4, -8.0, 22.0],
    [riverCenter(-14) + riverHalfWidth(-14) + 6.2, -15.0, 20.5],
    [riverCenter(24) - riverHalfWidth(24) - 5.8, 24.0, 21.0],
    [riverCenter(20) + riverHalfWidth(20) + 6.2, 21.0, 21.5],
    [riverCenter(-26) + riverHalfWidth(-26) + 5.4, -26.0, 22.0],
    [riverCenter(13) - riverHalfWidth(13) - 8.2, 12.5, 23.5],
  ];
  for (const [x, z, h] of framing) pushTree(x, z, h);

  // River bank bands
  for (let i = 0; i < 520; i++) {
    const z = -118 + rng() * 202;
    const side = rng() < 0.5 ? -1 : 1;
    const e = 3.4 + Math.pow(rng(), 1.5) * 26;
    const x = riverCenter(z) + side * (riverHalfWidth(z) + e);
    if (x < WORLD_BOUNDS.xMin + 2 || x > WORLD_BOUNDS.xMax - 2) continue;
    const h = 14 + rng() * 10.5 + Math.max(0, e - 12) * 0.16;
    pushTree(x, z, h);
  }
  // Hillsides & background forest
  for (let i = 0; i < 760; i++) {
    const x = WORLD_BOUNDS.xMin + 3 + rng() * (width - 6);
    const z = WORLD_BOUNDS.zMin + 6 + rng() * (depth - 14);
    const e = Math.abs(x - riverCenter(z)) - riverHalfWidth(z);
    if (e < 16) continue;
    if (terrainSlope(x, z) > 0.8) continue;
    const h = 15 + rng() * 11.5 + Math.min(e, 40) * 0.06;
    pushTree(x, z, h);
  }

  const treeGeoNear = buildSpruceGeometry(0);
  const treeGeoMid = buildSpruceGeometry(1);
  const treeGeoFar = buildSpruceGeometry(2);
  const treeMax = trees.length;
  function makeTreeLod(geo: THREE.BufferGeometry, mat: THREE.Material, name: string, shadow: boolean) {
    const m = new THREE.InstancedMesh(geo, mat, treeMax);
    m.name = name;
    m.count = 0;
    m.frustumCulled = false;
    m.castShadow = shadow;
    m.receiveShadow = true;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(m);
    return m;
  }
  const treeNear = makeTreeLod(treeGeoNear, treeMatNear, 'Spruce_LOD0', true);
  const treeMid = makeTreeLod(treeGeoMid, treeMatMid, 'Spruce_LOD1', true);
  const treeFar = makeTreeLod(treeGeoFar, treeMatFar, 'Spruce_LOD2', false);

  let lastLodX = 1e9, lastLodZ = 1e9, lastLodY = 1e9;
  const lodCounts = { near: 0, mid: 0, far: 0 };
  function updateTreeLOD(camera: THREE.PerspectiveCamera, force = false) {
    const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
    if (!force && Math.hypot(cx - lastLodX, cz - lastLodZ) < 2.2 && Math.abs(cy - lastLodY) < 4) return;
    lastLodX = cx; lastLodZ = cz; lastLodY = cy;
    let nNear = 0, nMid = 0, nFar = 0;
    const nearD = quality.nearTreeDistance;
    const midD = quality.midTreeDistance;
    for (let i = 0; i < treeMax; i++) {
      const t = trees[i];
      const dx = t.x - cx, dz = t.z - cz;
      const d = Math.hypot(dx, dz, (t.y + t.h * 0.5 - cy) * 0.65);
      dummy.position.set(t.x, t.y, t.z);
      dummy.rotation.set(0, t.rot, 0);
      dummy.scale.set(t.h * t.spread, t.h, t.h * t.spread);
      dummy.updateMatrix();
      if (d < nearD && nNear < treeMax) {
        treeNear.setMatrixAt(nNear++, dummy.matrix);
      } else if (d < midD && nMid < treeMax) {
        treeMid.setMatrixAt(nMid++, dummy.matrix);
      } else {
        treeFar.setMatrixAt(nFar++, dummy.matrix);
      }
    }
    treeNear.count = nNear; treeMid.count = nMid; treeFar.count = nFar;
    treeNear.instanceMatrix.needsUpdate = true;
    treeMid.instanceMatrix.needsUpdate = true;
    treeFar.instanceMatrix.needsUpdate = true;
    lodCounts.near = nNear; lodCounts.mid = nMid; lodCounts.far = nFar;
  }

  /* ================================================================ */
  /*  Ferns                                                            */
  /* ================================================================ */
  const fernMax = Math.max(20, Math.floor(365 * quality.fernFraction));
  const fernGeo = buildFernGeometry();
  const fernMat = createFoliageMaterial(atlas, { sway: 0.055, translucency: 0.62, roughness: 0.62 });
  const ferns = new THREE.InstancedMesh(fernGeo, fernMat, fernMax);
  ferns.name = 'Ferns';
  ferns.castShadow = false;
  ferns.receiveShadow = true;
  ferns.frustumCulled = false;
  ferns.layers.set(1);
  {
    let placed = 0, guard = 0;
    const fRng = makeRng(5521);
    const heroBiasCount = Math.floor(fernMax * 0.26);
    while (placed < fernMax && guard++ < fernMax * 30) {
      // first quarter: lush ferns hugging both banks in the hero / canopy foreground
      let z: number, e: number;
      if (placed < heroBiasCount) {
        z = -10 + fRng() * 17;
        e = -0.2 + Math.pow(fRng(), 1.15) * 7.2;
      } else {
        z = fRng() < 0.62 ? -38 + fRng() * 72 : -75 + fRng() * 160;
        e = -0.5 + Math.pow(fRng(), 1.35) * 23;
      }
      const side = fRng() < 0.5 ? -1 : 1;
      const x = riverCenter(z) + side * (riverHalfWidth(z) + e);
      if (x < WORLD_BOUNDS.xMin + 2 || x > WORLD_BOUNDS.xMax - 2) continue;
      const y = terrainHeight(x, z);
      if (y < 0.04) continue;
      if (terrainSlope(x, z) > 0.6) continue;
      if (Math.hypot(x - SHOT_MAP.bank.position[0], z - SHOT_MAP.bank.position[2]) < 2.6) continue;
      const s = 0.78 + fRng() * 0.85 + (fRng() < 0.15 ? 0.35 : 0);
      dummy.position.set(x, y - 0.03, z);
      dummy.rotation.set((fRng() - 0.5) * 0.18, fRng() * Math.PI * 2, (fRng() - 0.5) * 0.18);
      dummy.scale.set(s, s * (0.85 + fRng() * 0.3), s);
      dummy.updateMatrix();
      ferns.setMatrixAt(placed++, dummy.matrix);
    }
    ferns.count = placed;
    ferns.instanceMatrix.needsUpdate = true;
  }
  scene.add(ferns);

  /* ================================================================ */
  /*  Grass tufts                                                      */
  /* ================================================================ */
  const grassMax = Math.max(50, Math.floor(3100 * quality.grassFraction));
  const grassGeo = buildGrassGeometry();
  const grassMat = createFoliageMaterial(atlas, { sway: 0.2, translucency: 0.72, roughness: 0.58 });
  const grass = new THREE.InstancedMesh(grassGeo, grassMat, grassMax);
  grass.name = 'GrassTufts';
  grass.castShadow = false;
  grass.receiveShadow = true;
  grass.frustumCulled = false;
  grass.layers.set(1);
  {
    let placed = 0, guard = 0;
    const gRng = makeRng(7733);
    const heroBiasCount = Math.floor(grassMax * 0.3);
    while (placed < grassMax && guard++ < grassMax * 30) {
      let z: number, e: number;
      if (placed < heroBiasCount) {
        z = -12 + gRng() * 21;
        e = -0.8 + Math.pow(gRng(), 1.15) * 10.5;
      } else {
        z = gRng() < 0.66 ? -42 + gRng() * 78 : -82 + gRng() * 172;
        e = -1.2 + Math.pow(gRng(), 1.5) * 27;
      }
      const side = gRng() < 0.5 ? -1 : 1;
      const x = riverCenter(z) + side * (riverHalfWidth(z) + e);
      if (x < WORLD_BOUNDS.xMin + 2 || x > WORLD_BOUNDS.xMax - 2) continue;
      const y = terrainHeight(x, z);
      if (y < 0.05) continue;
      if (terrainSlope(x, z) > 0.62) continue;
      if (Math.hypot(x - SHOT_MAP.bank.position[0], z - SHOT_MAP.bank.position[2]) < 1.7) continue;
      const s = 0.75 + gRng() * 0.95 + Math.max(0, 1.5 - e) * 0.2;
      dummy.position.set(x, y - 0.02, z);
      dummy.rotation.set(0, gRng() * Math.PI * 2, 0);
      dummy.scale.set(s, s * (0.85 + gRng() * 0.45), s);
      dummy.updateMatrix();
      grass.setMatrixAt(placed++, dummy.matrix);
    }
    grass.count = placed;
    grass.instanceMatrix.needsUpdate = true;
  }
  scene.add(grass);

  /* ================================================================ */
  /*  Reeds / cattails at the waterline                                */
  /* ================================================================ */
  const reedMax = Math.max(20, Math.floor(130 * Math.min(1, quality.grassFraction + 0.25)));
  const reedGeo = buildReedsGeometry();
  const reedMat = createFoliageMaterial(atlas, { sway: 0.105, translucency: 0.52, roughness: 0.68 });
  const reeds = new THREE.InstancedMesh(reedGeo, reedMat, reedMax);
  reeds.name = 'Reeds';
  reeds.castShadow = false;
  reeds.receiveShadow = true;
  reeds.frustumCulled = false;
  reeds.layers.set(1);
  {
    let placed = 0, guard = 0;
    const rRng = makeRng(9831);
    while (placed < reedMax && guard++ < reedMax * 60) {
      const z = rRng() < 0.7 ? -36 + rRng() * 66 : -78 + rRng() * 156;
      const side = rRng() < 0.5 ? -1 : 1;
      const d = riverHalfWidth(z) + 0.2 + rRng() * 2.3;
      const x = riverCenter(z) + side * d;
      const y = terrainHeight(x, z);
      if (y < -0.42 || y > 0.24) continue;
      const s = 0.82 + rRng() * 0.55;
      dummy.position.set(x, Math.min(y, 0.05) - 0.03, z);
      dummy.rotation.set(0, rRng() * Math.PI * 2, 0);
      dummy.scale.set(s, s * (0.9 + rRng() * 0.22), s);
      dummy.updateMatrix();
      reeds.setMatrixAt(placed++, dummy.matrix);
    }
    reeds.count = placed;
    reeds.instanceMatrix.needsUpdate = true;
  }
  scene.add(reeds);

  /* ================================================================ */
  /*  Rocks, boulders and river pebbles                                */
  /* ================================================================ */
  const rockMat = createRockMaterial(atlas);
  const largeRocks: RockInst[] = [];
  const mediumRocks: RockInst[] = [];
  const pebbles: RockInst[] = [];

  // stream boulders: top above water, base embedded in river bed
  const streamSpecs: [number, number, number, number][] = [
    [riverCenter(5.8) + 4.1, 5.8, 1.45, 0.52],
    [riverCenter(1.2) - 2.7, 1.2, 1.32, 0.46],
    [riverCenter(15.5) + 3.4, 15.5, 1.1, 0.36],
    [riverCenter(-2.2) + 3.1, -2.2, 1.5, 0.52],
    [riverCenter(18.5) + 4.2, 18.5, 1.25, 0.42],
    [riverCenter(-9.2) - 1.9, -9.2, 1.65, 0.58],
    [riverCenter(3.4) - 4.7, 3.4, 0.95, 0.3],
    [riverCenter(-16) + 2.4, -16, 1.45, 0.5],
    [riverCenter(24) - 2.2, 24, 1.3, 0.45],
    [riverCenter(-26) - 3.2, -26, 1.5, 0.48],
    [riverCenter(34) + 2.8, 34, 1.35, 0.44],
    [riverCenter(-0.8) + 4.5, -0.8, 0.96, 0.28],
  ];
  const rcRng = makeRng(6711);
  for (const [x, z, sxz, topH] of streamSpecs) {
    const bed = terrainHeight(x, z);
    const sy = (topH - bed) / 1.35;
    largeRocks.push({
      x, y: bed + 0.45 * sy, z, sx: sxz * (0.9 + rcRng() * 0.2), sy, sz: sxz * (0.9 + rcRng() * 0.2),
      rx: (rcRng() - 0.5) * 0.16, ry: rcRng() * Math.PI * 2, rz: (rcRng() - 0.5) * 0.16,
    });
  }
  // more stream boulders upstream/downstream
  for (let i = 0; i < 14; i++) {
    const z = -70 + rcRng() * 140;
    const w = riverHalfWidth(z);
    const x = riverCenter(z) + (rcRng() * 2 - 1) * w * 0.72;
    const bed = terrainHeight(x, z);
    const topH = 0.2 + rcRng() * 0.35;
    const sy = (topH - bed) / 1.35;
    const sxz = Math.min(1.7, Math.max(0.75, sy * 0.62));
    largeRocks.push({ x, y: bed + 0.45 * sy, z, sx: sxz, sy, sz: sxz, rx: 0, ry: rcRng() * 6.28, rz: 0 });
  }
  // bank boulders (some explicit for the hero / bank compositions)
  const bankSpecs: [number, number, number, number][] = [
    [riverCenter(13) - riverHalfWidth(13) - 1.15, 13, 1.25, 0.7],
    [riverCenter(6.5) + riverHalfWidth(6.5) + 1.3, 6.5, 1.45, 0.85],
    [riverCenter(20) - riverHalfWidth(20) - 1.8, 20, 1.05, 0.65],
    [riverCenter(-7) + riverHalfWidth(-7) + 1.2, -7, 1.15, 0.75],
    [riverCenter(-12.5) + riverHalfWidth(-12.5) + 2.0, -12.5, 1.35, 0.8],
    [riverCenter(-20) - riverHalfWidth(-20) - 1.4, -20, 1.2, 0.7],
    [riverCenter(1.5) - riverHalfWidth(1.5) - 1.5, 1.5, 1.05, 0.6],
    [riverCenter(-2) + riverHalfWidth(-2) + 2.2, -2, 0.95, 0.65],
  ];
  for (const [x, z, sxz, sy] of bankSpecs) {
    const y = terrainHeight(x, z);
    largeRocks.push({ x, y: y + sy * 0.24, z, sx: sxz, sy, sz: sxz * 0.9, rx: 0.06, ry: rcRng() * 6.28, rz: -0.08 });
  }
  for (let i = 0; i < 24; i++) {
    const z = -72 + rcRng() * 144;
    const side = rcRng() < 0.5 ? -1 : 1;
    const e = 2.2 + rcRng() * 9;
    const x = riverCenter(z) + side * (riverHalfWidth(z) + e);
    const y = terrainHeight(x, z);
    if (y < 0.0) continue;
    const sy = 0.45 + rcRng() * 0.8;
    largeRocks.push({ x, y: y + sy * 0.22, z, sx: 0.7 + rcRng() * 0.7, sy, sz: 0.7 + rcRng() * 0.7, rx: 0, ry: rcRng() * 6.28, rz: 0 });
  }

  for (let i = 0; i < 170; i++) {
    const z = -78 + rcRng() * 156;
    const side = rcRng() < 0.5 ? -1 : 1;
    const e = -0.6 + rcRng() * 16;
    const x = riverCenter(z) + side * (riverHalfWidth(z) + e);
    const y = terrainHeight(x, z);
    const sx = 0.28 + rcRng() * 0.5;
    const sy = sx * (0.65 + rcRng() * 0.3);
    if (y < -0.35) {
      // resting on the bed
      mediumRocks.push({ x, y: y + sy * 0.42, z, sx, sy, sz: sx * (0.8 + rcRng() * 0.3), rx: 0, ry: rcRng() * 6.28, rz: 0 });
    } else {
      mediumRocks.push({ x, y: y + sy * 0.24, z, sx, sy, sz: sx * (0.8 + rcRng() * 0.3), rx: (rcRng() - 0.5) * 0.3, ry: rcRng() * 6.28, rz: (rcRng() - 0.5) * 0.3 });
    }
  }
  // dense river-bed pebbles (seen through the water / in the underwater shot)
  for (let i = 0; i < 560; i++) {
    const z = -58 + rcRng() * 112;
    const w = riverHalfWidth(z);
    const x = riverCenter(z) + (rcRng() * 2 - 1) * w * 1.02;
    const y = terrainHeight(x, z);
    const s = 0.09 + Math.pow(rcRng(), 1.6) * 0.24;
    pebbles.push({
      x, y: y + s * 0.22, z,
      sx: s * (0.85 + rcRng() * 0.5), sy: s * (0.5 + rcRng() * 0.22), sz: s * (0.8 + rcRng() * 0.5),
      rx: (rcRng() - 0.5) * 0.3, ry: rcRng() * 6.28, rz: (rcRng() - 0.5) * 0.3,
    });
  }

  function makeRocks(geo: THREE.BufferGeometry, list: RockInst[], name: string, castShadow: boolean) {
    const m = new THREE.InstancedMesh(geo, rockMat, Math.max(1, list.length));
    m.name = name;
    m.castShadow = castShadow;
    m.receiveShadow = true;
    m.frustumCulled = false;
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      dummy.position.set(r.x, r.y, r.z);
      dummy.rotation.set(r.rx, r.ry, r.rz);
      dummy.scale.set(r.sx, r.sy, r.sz);
      dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix);
    }
    m.count = list.length;
    m.instanceMatrix.needsUpdate = true;
    scene.add(m);
    return m;
  }
  const rocksLarge = makeRocks(buildRockGeometry(3, 3, [1, 0.82, 1]), largeRocks, 'Boulders_Large', true);
  const rocksMedium = makeRocks(buildRockGeometry(2, 7, [1, 0.74, 1]), mediumRocks, 'Rocks_Medium', false);
  const rocksPebbles = makeRocks(buildRockGeometry(1, 11, [1, 0.62, 1]), pebbles, 'Pebbles_RiverBed', false);
  rocksPebbles.layers.set(1);

  /* ================================================================ */
  /*  Fallen log on the east bank                                      */
  /* ================================================================ */
  {
    const zc = -10.5;
    const xc = riverCenter(zc) + riverHalfWidth(zc) + 3.3;
    const yc = terrainHeight(xc, zc);
    const logMat = createFoliageMaterial(atlas, { sway: 0, translucency: 0.04, roughness: 0.86 });
    const log = new THREE.Mesh(buildFallenLogGeometry(), logMat);
    log.name = 'FallenLog';
    log.position.set(xc, yc - 0.12, zc);
    log.rotation.set(0.03, 0.38, 0.06);
    log.castShadow = true;
    log.receiveShadow = true;
    scene.add(log);
  }

  /* ================================================================ */
  /*  Floating leaves drifting on the river                            */
  /* ================================================================ */
  {
    const leafMat = createFoliageMaterial(atlas, { sway: 0, translucency: 0.25, roughness: 0.5 });
    leafMat.side = THREE.DoubleSide;
    leafMat.positionNode = null;
    const leafMax = 130;
    const leaves = new THREE.InstancedMesh(buildFloatingLeafGeometry(), leafMat, leafMax);
    leaves.name = 'DriftingLeaves';
    leaves.layers.set(1);
    leaves.frustumCulled = false;
    leaves.castShadow = false;
    leaves.receiveShadow = false;
    const lRng = makeRng(3321);
    const leafData: { x: number; z: number; s: number; ph: number; rot: number; spd: number }[] = [];
    for (let i = 0; i < 64; i++) {
      const z = -40 + lRng() * 70;
      const w = riverHalfWidth(z);
      const x = riverCenter(z) + (lRng() * 2 - 1) * w * 0.8;
      leafData.push({ x, z, s: 0.62 + lRng() * 0.65, ph: lRng() * 6.28, rot: lRng() * 6.28, spd: 0.16 + lRng() * 0.18 });
    }
    for (let i = 0; i < 30; i++) {
      const z = 2 + lRng() * 26;
      const w = riverHalfWidth(z);
      const x = riverCenter(z) + (lRng() * 2 - 1) * w * 0.7;
      leafData.push({ x, z, s: 0.65 + lRng() * 0.65, ph: lRng() * 6.28, rot: lRng() * 6.28, spd: 0.14 + lRng() * 0.16 });
    }
    leaves.count = leafData.length;
    leaves.userData.data = leafData;
    scene.add(leaves);
    leafMeshes = leaves;
  }

  /* ================================================================ */
  /*  Volumetric shafts                                                */
  /* ================================================================ */
  const shaftDefs: [number, number, number, number, number][] = [
    [-4.0, 0.3, -14, 3.8, 50],
    [-10.0, 0.5, -24, 3.2, 46],
    [-0.8, 0.2, -6.5, 2.5, 34],
    [5.0, 0.4, -28, 3.9, 48],
    [-14.0, 0.7, -34, 3.4, 44],
    [6.8, 0.5, 8.0, 2.2, 30],
    [-6.5, 0.35, -44, 4.0, 52],
    [9.5, 0.6, -12, 2.8, 38],
  ];
  const shaftGroup = new THREE.Group();
  shaftGroup.name = 'VolumetricShafts';
  const upVec = new THREE.Vector3(0, 1, 0);
  const lastShaftSun = U.sunDir.value.clone();
  const shaftHandles: { holder: THREE.Group; anchor: THREE.Vector3; len: number; submerged: boolean }[] = [];
  for (let i = 0; i < Math.min(quality.shaftCount, shaftDefs.length); i++) {
    const [xOff, y, z, w, len] = shaftDefs[i];
    const target = new THREE.Vector3(riverCenter(z) + xOff, y, z);
    const q = new THREE.Quaternion().setFromUnitVectors(upVec, U.sunDir.value.clone().normalize());
    const mat = createShaftMaterial(atlas, i + 1);
    const holder = new THREE.Group();
    holder.position.copy(target).addScaledVector(U.sunDir.value, len * 0.5);
    holder.quaternion.copy(q);
    shaftHandles.push({ holder, anchor: target, len, submerged: false });
    const geo = new THREE.PlaneGeometry(w, len, 1, 1);
    for (let k = 0; k < 2; k++) {
      const card = new THREE.Mesh(geo, mat);
      card.rotation.y = k * Math.PI * 0.5;
      card.renderOrder = 4;
      card.frustumCulled = false;
      holder.add(card);
    }
    shaftGroup.add(holder);
  }
  scene.add(shaftGroup);
  setLayerRecursive(shaftGroup, 1);

  // submerged light beams descending from the surface (only visible underwater)
  const uwShaftGroup = new THREE.Group();
  uwShaftGroup.name = 'UnderwaterShafts';
  const uwEntries: [number, number, number, number][] = [
    [riverCenter(-2.0) + 0.1, -2.0, 1.25, 7.4],
    [riverCenter(-5.5) + 0.9, -5.5, 1.45, 8.2],
    [riverCenter(-9.0) - 0.9, -9.0, 1.15, 7.8],
    [riverCenter(-12.5) + 1.4, -12.5, 1.5, 8.4],
    [riverCenter(3.5) + 1.0, 3.5, 1.0, 6.8],
    [riverCenter(-7.0) - 2.2, -7.0, 1.1, 7.2],
  ];
  const uwShaftDir = U.sunDir.value.clone().normalize();
  for (let i = 0; i < Math.min(6, Math.max(3, quality.shaftCount)); i++) {
    const [x, z, w, len] = uwEntries[i];
    const entry = new THREE.Vector3(x, 0.03, z);
    const q = new THREE.Quaternion().setFromUnitVectors(upVec, uwShaftDir);
    const mat = createShaftMaterial(atlas, i + 21, true);
    const holder = new THREE.Group();
    holder.position.copy(entry).addScaledVector(uwShaftDir, -len * 0.5);
    holder.quaternion.copy(q);
    shaftHandles.push({ holder, anchor: entry, len, submerged: true });
    const geo = new THREE.PlaneGeometry(w, len, 1, 1);
    for (let k = 0; k < 2; k++) {
      const card = new THREE.Mesh(geo, mat);
      card.rotation.y = k * Math.PI * 0.5;
      card.renderOrder = 4;
      card.frustumCulled = false;
      holder.add(card);
    }
    uwShaftGroup.add(holder);
  }
  scene.add(uwShaftGroup);
  setLayerRecursive(uwShaftGroup, 1);

  /* ================================================================ */
  /*  Low river mist layers                                            */
  /* ================================================================ */
  const mistGroup = new THREE.Group();
  mistGroup.name = 'MistLayers';
  const mistDefs: [number, number, number, number, number][] = [
    [-25, 1.5, 42, 17, 0.72],
    [-12, 1.0, 38, 15, 0.62],
    [0, 1.25, 40, 16, 0.78],
    [11, 0.85, 34, 13, 0.6],
    [22, 1.65, 44, 18, 0.68],
    [36, 1.1, 36, 14, 0.58],
    [-40, 2.1, 48, 20, 0.6],
  ];
  for (let i = 0; i < mistDefs.length; i++) {
    const [z, y, w, d, op] = mistDefs[i];
    const mat = createMistMaterial(atlas, i * 3.17 + 0.7, op);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d, 1, 1), mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(riverCenter(z) + ((i % 3) - 1) * 2.6, y, z);
    m.renderOrder = 2;
    m.frustumCulled = false;
    mistGroup.add(m);
  }
  scene.add(mistGroup);
  setLayerRecursive(mistGroup, 1);

  /* ================================================================ */
  /*  Rain (dynamic line streaks wrapped around the camera)            */
  /* ================================================================ */
  const rainMax = quality.rainCount;
  const rainPos = new Float32Array(rainMax * 6);
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
  const rainMat = new THREE.LineBasicMaterial({
    color: 0xc9e2ec, transparent: true, opacity: 0.2, blending: THREE.NormalBlending, depthWrite: false, fog: true,
  });
  const rain = new THREE.LineSegments(rainGeo, rainMat);
  rain.name = 'RainStreaks';
  rain.frustumCulled = false;
  rain.renderOrder = 6;
  rain.layers.set(1);
  scene.add(rain);
  const rainRng = makeRng(4144);
  const rainBase = new Float32Array(rainMax * 5); // x, z, y, speed, length
  for (let i = 0; i < rainMax; i++) {
    rainBase[i * 5] = rainRng() * 28;
    rainBase[i * 5 + 1] = rainRng() * 28;
    rainBase[i * 5 + 2] = rainRng() * 19;
    rainBase[i * 5 + 3] = 13 + rainRng() * 10;
    rainBase[i * 5 + 4] = 0.22 + rainRng() * 0.42;
  }

  /* ================================================================ */
  /*  Fireflies / drifting spores                                       */
  /* ================================================================ */
  const glowTex = glowTexture('rgba(255,255,255,1)', 'rgba(255,255,255,0.3)');
  const fireflyCount = 190;
  const ffPos = new Float32Array(fireflyCount * 3);
  const ffCol = new Float32Array(fireflyCount * 3);
  const ffBase: { x: number; y: number; z: number; ph: number; sw: number }[] = [];
  {
    const fRng = makeRng(8812);
    const warm = new THREE.Color('#ffd18a');
    const pale = new THREE.Color('#c9ffd0');
    for (let i = 0; i < fireflyCount; i++) {
      let x: number, z: number;
      if (i < 110) {
        z = -4 + fRng() * 26;
        x = riverCenter(z) + (fRng() * 2 - 1) * 14;
      } else if (i < 160) {
        z = -42 + fRng() * 44;
        x = riverCenter(z) + (fRng() * 2 - 1) * (riverHalfWidth(z) + 10);
      } else {
        z = 15 + fRng() * 20;
        x = riverCenter(z) + (fRng() * 2 - 1) * 16;
      }
      const ground = Math.max(0.12, terrainHeight(x, z));
      const y = ground + 0.45 + Math.pow(fRng(), 1.5) * 4.2;
      ffBase.push({ x, y, z, ph: fRng() * 6.28, sw: 0.35 + fRng() * 0.75 });
      const c = fRng() < 0.72 ? warm : pale;
      ffCol[i * 3] = c.r; ffCol[i * 3 + 1] = c.g; ffCol[i * 3 + 2] = c.b;
    }
  }
  const ffGeo = new THREE.BufferGeometry();
  ffGeo.setAttribute('position', new THREE.BufferAttribute(ffPos, 3));
  ffGeo.setAttribute('color', new THREE.BufferAttribute(ffCol, 3));
  ffGeo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(fireflyCount * 2), 2));
  const ffMat = new THREE.PointsMaterial({
    size: 0.12, map: glowTex, vertexColors: true, transparent: true, opacity: 0.78,
    blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true, fog: false,
  });
  const fireflies = new THREE.Points(ffGeo, ffMat);
  fireflies.name = 'Fireflies';
  fireflies.frustumCulled = false;
  fireflies.renderOrder = 5;
  fireflies.layers.set(1);
  scene.add(fireflies);

  /* ================================================================ */
  /*  Underwater motes + bubbles (visible while submerged)             */
  /* ================================================================ */
  const uwCount = 260;
  const uwPos = new Float32Array(uwCount * 3);
  const uwCol = new Float32Array(uwCount * 3);
  const uwBase: { ox: number; oy: number; oz: number; ph: number; spd: number; bubble: boolean }[] = [];
  {
    const uRng = makeRng(9917);
    for (let i = 0; i < uwCount; i++) {
      const bubble = i >= 215;
      uwBase.push({
        ox: (uRng() * 2 - 1) * 8.5, oy: -1.9 + uRng() * 1.85, oz: (uRng() * 2 - 1) * 9.0,
        ph: uRng() * 6.28, spd: 0.25 + uRng() * 0.8, bubble,
      });
      if (bubble) { uwCol[i * 3] = 0.75; uwCol[i * 3 + 1] = 0.96; uwCol[i * 3 + 2] = 1.0; }
      else { const k = 0.55 + uRng() * 0.35; uwCol[i * 3] = 0.5 * k; uwCol[i * 3 + 1] = 0.9 * k; uwCol[i * 3 + 2] = 0.82 * k; }
    }
  }
  const uwGeo = new THREE.BufferGeometry();
  uwGeo.setAttribute('position', new THREE.BufferAttribute(uwPos, 3));
  uwGeo.setAttribute('color', new THREE.BufferAttribute(uwCol, 3));
  uwGeo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(uwCount * 2), 2));
  const uwMat = new THREE.PointsMaterial({
    size: 0.058, map: glowTex, vertexColors: true, transparent: true, opacity: 0.7,
    blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true, fog: false,
  });
  const underwaterMotes = new THREE.Points(uwGeo, uwMat);
  underwaterMotes.name = 'UnderwaterMotes';
  underwaterMotes.frustumCulled = false;
  underwaterMotes.renderOrder = 5;
  underwaterMotes.visible = false;
  underwaterMotes.layers.set(1);
  scene.add(underwaterMotes);

  /* ================================================================ */
  /*  Per-frame updates                                                */
  /* ================================================================ */
  let rainTime = 0;

  function update(dt: number, elapsed: number, camera: THREE.PerspectiveCamera) {
    // sky follows the camera so the horizon stays at infinity
    sky.position.copy(camera.position);
    sunLight.position.copy(U.sunDir.value).multiplyScalar(95).add(sunLight.target.position);
    sunLight.target.updateMatrixWorld();
    // keep volumetric cards aligned when the sun sliders move
    if (lastShaftSun.dot(U.sunDir.value) < 0.99996) {
      lastShaftSun.copy(U.sunDir.value);
      const q = new THREE.Quaternion().setFromUnitVectors(upVec, U.sunDir.value);
      for (const h of shaftHandles) {
        h.holder.quaternion.copy(q);
        h.holder.position.copy(h.anchor).addScaledVector(U.sunDir.value, h.submerged ? -h.len * 0.5 : h.len * 0.5);
      }
    }
    updateTreeLOD(camera);

    const rainAmt = clamp(U.rain.value, 0, 1.6);
    const underwater = U.underwater.value;
    const wind = U.wind.value;

    // --- rain streaks
    rainTime += dt;
    const active = Math.floor(rainMax * clamp(0.2 + rainAmt, 0.32, 1.0));
    rain.visible = underwater < 0.55 && rainAmt > 0.015;
    if (rain.visible) {
      const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
      const boxX = 28, boxZ = 28, boxY = 19;
      const slopeX = 0.5 + wind * 0.85;
      const slopeZ = 0.24 + wind * 0.35;
      for (let i = 0; i < active; i++) {
        const b = i * 5;
        const x = cx + mod(rainBase[b] - cx - rainTime * (0.8 + wind * 1.6), boxX) - boxX * 0.5;
        const z = cz + mod(rainBase[b + 1] - cz - rainTime * 0.4, boxZ) - boxZ * 0.5;
        const speed = rainBase[b + 3];
        const len = rainBase[b + 4] * (0.8 + rainAmt * 0.35);
        const y = cy - 3 + mod(rainBase[b + 2] - rainTime * speed, boxY);
        const o = i * 6;
        rainPos[o] = x; rainPos[o + 1] = y; rainPos[o + 2] = z;
        rainPos[o + 3] = x + slopeX * len * 0.42; rainPos[o + 4] = y - len; rainPos[o + 5] = z + slopeZ * len * 0.42;
      }
      rainGeo.setDrawRange(0, active * 2);
      (rainGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      rainMat.opacity = 0.07 + clamp(rainAmt, 0, 1) * 0.2;
    }

    // --- fireflies
    const ffOpacity = clamp(U.fireflies.value, 0, 1.5) * (underwater > 0.5 ? 0.1 : 0.6);
    fireflies.visible = ffOpacity > 0.02;
    if (fireflies.visible) {
      for (let i = 0; i < fireflyCount; i++) {
        const f = ffBase[i];
        const tt = elapsed * 0.42 + f.ph;
        ffPos[i * 3] = f.x + Math.sin(tt * 0.7) * f.sw + Math.sin(tt * 1.9) * 0.16;
        ffPos[i * 3 + 1] = f.y + Math.sin(tt * 1.15) * 0.32;
        ffPos[i * 3 + 2] = f.z + Math.cos(tt * 0.62) * f.sw;
      }
      (ffGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      ffMat.opacity = 0.14 + clamp(U.fireflies.value, 0, 1) * 0.5;
      ffMat.size = 0.082 + 0.014 * Math.sin(elapsed * 1.3);
    }

    // --- underwater motes and rising bubbles
    underwaterMotes.visible = underwater > 0.35;
    if (underwaterMotes.visible) {
      const c = camera.position;
      const fwd = new THREE.Vector3();
      camera.getWorldDirection(fwd);
      const centerX = c.x + fwd.x * 3.5;
      const centerZ = c.z + fwd.z * 3.5;
      for (let i = 0; i < uwCount; i++) {
        const m = uwBase[i];
        if (m.bubble) {
          const yy = -2.65 + mod(m.oy + 2.0 + elapsed * m.spd * 0.5, 2.45);
          uwPos[i * 3] = centerX + m.ox * 0.85 + Math.sin(elapsed * 1.5 + m.ph) * 0.1;
          uwPos[i * 3 + 1] = yy;
          uwPos[i * 3 + 2] = centerZ + m.oz * 0.85 + Math.cos(elapsed * 1.2 + m.ph) * 0.1;
        } else {
          uwPos[i * 3] = centerX + m.ox + Math.sin(elapsed * 0.25 + m.ph) * 0.45;
          uwPos[i * 3 + 1] = clamp(m.oy + c.y * 0.15 + Math.sin(elapsed * 0.4 + m.ph * 1.4) * 0.22, -2.6, -0.1);
          uwPos[i * 3 + 2] = centerZ + m.oz + Math.cos(elapsed * 0.22 + m.ph) * 0.45;
        }
      }
      (uwGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      uwMat.opacity = 0.38 + underwater * 0.3;
    }

    // --- drifting leaves
    if (leafMeshes) {
      const data = leafMeshes.userData.data as { x: number; z: number; s: number; ph: number; rot: number; spd: number }[];
      for (let i = 0; i < data.length; i++) {
        const l = data[i];
        let z = l.z + (elapsed * l.spd * (0.8 + wind * 0.5)) % 110;
        if (z > 72) z -= 110;
        if (z < -78) z += 110;
        const x = l.x + Math.sin(elapsed * 0.22 + l.ph) * 0.55;
        dummy.position.set(x, WATER_Y + 0.018 + Math.sin(elapsed * 1.15 + l.ph) * 0.006, z);
        dummy.rotation.set(Math.sin(elapsed * 0.85 + l.ph) * 0.12, l.rot + elapsed * 0.12 + Math.sin(elapsed * 0.3 + l.ph) * 0.3, Math.cos(elapsed * 0.7 + l.ph) * 0.12);
        dummy.scale.setScalar(l.s);
        dummy.updateMatrix();
        leafMeshes.setMatrixAt(i, dummy.matrix);
      }
      leafMeshes.instanceMatrix.needsUpdate = true;
    }
  }

  updateTreeLOD({ position: new THREE.Vector3(0, 1.3, 15.5) } as any, true);

  return {
    update,
    sky,
    sunLight,
    fillLight,
    hemiLight,
    stats: () => ({
      near: lodCounts.near, mid: lodCounts.mid, far: lodCounts.far, totalTrees: trees.length,
      grass: grass.count, ferns: ferns.count, rocks: largeRocks.length + mediumRocks.length + pebbles.length,
    }),
  };
}
