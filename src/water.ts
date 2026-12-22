import * as THREE from 'three/webgpu';
import {
  Fn,
  abs,
  cameraFar,
  cameraNear,
  cameraPosition,
  clamp,
  color,
  cos,
  dot,
  exp,
  float,
  floor,
  fract,
  length,
  max,
  mix,
  normalize,
  perspectiveDepthToViewZ,
  positionView,
  positionWorld,
  pow,
  reflector,
  reflect,
  screenUV,
  sin,
  smoothstep,
  texture,
  vec2,
  vec3,
} from 'three/tsl';
import { U } from './uniforms';

export interface WaterSystem {
  mesh: THREE.Mesh;
  material: THREE.NodeMaterial;
  refractionRT: THREE.RenderTarget;
  /** Render opaque scene from the active camera without water; used for refraction. */
  renderRefraction(renderer: any, scene: THREE.Scene, camera: THREE.Camera): void;
  resize(width: number, height: number, reflectionScale: number): void;
  mirror: any;
}

/**
 * Dynamic river surface built entirely with TSL:
 *  - planar reflection while viewed from above (ReflectorNode)
 *  - screen-space refraction from an off-screen pass (with depth-based Beer–Lambert absorption)
 *  - analytic + texture-gradient wave normals, rain-ring impacts, shoreline foam
 *  - Snell's window / total internal reflection when the camera is submerged
 */
export function createWater(atlas: any, initialWidth: number, initialHeight: number, reflectionScale: number): WaterSystem {
  const REFRACTION_SCALE = 0.44; // half-res-ish refraction buffer, upsampled bilinearly under distortion
  const rtW = Math.max(64, Math.floor(initialWidth * REFRACTION_SCALE));
  const rtH = Math.max(64, Math.floor(initialHeight * REFRACTION_SCALE));
  const refractionRT = new THREE.RenderTarget(rtW, rtH, {
    type: THREE.HalfFloatType,
    depthBuffer: true,
    samples: 0,
  });
  refractionRT.texture.name = 'WaterRefraction';
  refractionRT.texture.minFilter = THREE.LinearFilter;
  refractionRT.texture.magFilter = THREE.LinearFilter;
  refractionRT.texture.generateMipmaps = false;
  const depthTex = new THREE.DepthTexture(rtW, rtH);
  depthTex.type = THREE.UnsignedIntType;
  (depthTex as any).isRenderTargetTexture = true;
  refractionRT.depthTexture = depthTex;

  const refractionTexNode = texture(refractionRT.texture);
  const refractionDepthNode = texture(refractionRT.depthTexture);

  const material = new THREE.NodeMaterial();
  material.name = 'River_TSL';
  material.side = THREE.DoubleSide;
  material.fog = true;

  // ---------------------------------------------------------------- helpers
  const heightAt: any = Fn(([xz]: any) => {
    const t = U.time;
    const a = atlas.sample(xz.mul(0.085).add(vec2(t.mul(0.008), t.mul(0.04)))).r;
    const b = atlas.sample(xz.mul(0.24).add(vec2(t.mul(-0.014).add(0.37), t.mul(0.07).add(0.13)))).g;
    const c = atlas.sample(xz.mul(0.62).add(vec2(t.mul(0.03).add(0.61), t.mul(0.11).add(0.47)))).b;
    return a.mul(0.68).add(b.mul(0.25)).add(c.mul(0.07));
  });

  const cellHash: any = Fn(([cell]: any) => {
    const d = dot(cell, vec2(127.1, 311.7));
    return fract(sin(d).mul(43758.5453));
  });

  const rippleSlope: any = Fn(([p, seedOff]: any) => {
    const q = p.mul(0.62).add(seedOff);
    const cell = floor(q).toVar();
    const local = fract(q).sub(0.5).toVar();
    const rndA = cellHash(cell).toVar();
    const rndB = cellHash(cell.add(vec2(19.19, 7.31))).toVar();
    const centre = vec2(rndA.sub(0.5), rndB.sub(0.5)).mul(0.56);
    const d = local.sub(centre).toVar();
    const r = length(d).add(0.0001);
    const phase = fract(U.time.mul(0.92).add(rndA.mul(3.7)).add(rndB.mul(1.3)));
    const radius = phase.mul(0.44);
    const delta = r.sub(radius);
    const ring = smoothstep(0.07, 0.0, abs(delta)).mul(smoothstep(0.44, 0.1, radius)).mul(phase.oneMinus());
    const dir = d.div(r);
    return dir.mul(cos(delta.mul(46.0)).mul(ring)).mul(0.9);
  });

  const mirror = reflector({ resolutionScale: reflectionScale, bounces: false });

  // ---------------------------------------------------------------- shading
  const shade: any = Fn(() => {
    const p = positionWorld.xz;
    const t = U.time;
    const waveH = U.waveHeight;

    const toCam = cameraPosition.sub(positionWorld);
    const dist = length(toCam);
    const viewDir = toCam.div(dist).toVar(); // surface → camera

    // finite-difference gradient of an atlas-derived height field (flowing toward +Z)
    const eps = 0.26;
    const h0 = heightAt(p);
    const hx = heightAt(p.add(vec2(eps, 0.0)));
    const hz = heightAt(p.add(vec2(0.0, eps)));
    const g = vec2(h0.sub(hx), h0.sub(hz)).div(eps).mul(waveH).mul(1.25).toVar();

    // long, clean swell lines for readable reflections and specular highlights
    const sA = sin(p.x.mul(0.36).add(p.y.mul(0.2)).add(t.mul(1.15)));
    const sB = sin(p.x.mul(0.92).add(p.y.mul(0.6)).add(t.mul(1.8)));
    const sC = cos(p.y.mul(0.4).sub(p.x.mul(0.16)).sub(t.mul(0.92)));
    const sD = cos(p.y.mul(1.02).add(p.x.mul(0.42)).add(t.mul(1.6)));
    g.addAssign(vec2(sA.mul(0.84).add(sB.mul(0.3)), sC.mul(0.84).add(sD.mul(0.3))).mul(waveH).mul(0.04));

    // distant water calms down toward a glassy mirror: reads better and hides micro-aliasing
    g.mulAssign(mix(float(1.0), float(0.36), smoothstep(9.0, 58.0, dist)));

    // softer low-frequency normal used for the underwater Snell window
    const gSoft = g.mul(0.32).toVar();

    // rain impact rings (detail only)
    const rainSlope = rippleSlope(p, vec2(0.0, 0.0)).add(rippleSlope(p, vec2(0.37, 0.61))).add(rippleSlope(p.mul(1.37), vec2(0.73, 0.19)));
    g.addAssign(rainSlope.mul(U.rainRipples).mul(U.rain).mul(waveH).mul(0.11));

    const n = normalize(vec3(g.x.negate(), 1.0, g.y.negate())).toVar();
    const nSoft = normalize(vec3(gSoft.x.negate(), 1.0, gSoft.y.negate())).toVar();

    // ------------------------------------------------------ above-water look
    const ndv = clamp(dot(viewDir, n), 0.0, 1.0);
    const fresnel = float(0.02).add(pow(float(1.0).sub(ndv), 5.0).mul(0.98));

    const distFade = float(1.0).div(dist.mul(0.1).add(1.0));
    const reflUv = mirror.uvNode
      .add(n.xz.mul(vec2(0.024, 0.036)).mul(clamp(U.reflection, 0.0, 1.3)).mul(distFade)).toVar();
    const reflCol = mirror.sample(reflUv).rgb.mul(mix(float(0.45), float(1.0), clamp(U.reflection, 0.0, 1.0)));

    const refrUv = clamp(
      screenUV.add(n.xz.mul(vec2(0.034, 0.03)).mul(U.refraction).mul(waveH).div(dist.mul(0.16).add(0.9))),
      vec2(0.002, 0.002), vec2(0.998, 0.998),
    ).toVar();
    const refrSample = refractionTexNode.sample(refrUv);
    const depthRaw = refractionDepthNode.sample(refrUv).x;
    const sceneViewZ = perspectiveDepthToViewZ(depthRaw, cameraNear, cameraFar);
    const thickness = clamp(positionView.z.sub(sceneViewZ), 0.0, 14.0).toVar();

    // Beer–Lambert absorption + in-scatter
    const absorb = exp(thickness.mul(vec3(0.62, 0.2, 0.14).mul(U.clarity)).negate());
    const scatterCol = color('#0b4d49').mul(0.95).add(U.sunColor.mul(0.03));
    const refrCol = refrSample.rgb.mul(absorb).add(scatterCol.mul(float(1.0).sub(absorb)).mul(0.9));

    // sun glitter
    const rDir = reflect(viewDir.negate(), n);
    const sd = max(dot(rDir, U.sunDir), 0.0);
    const spec = pow(sd, 420.0).mul(3.4).add(pow(sd, 52.0).mul(0.14));
    const specDist = mix(float(1.0), float(0.3), smoothstep(10.0, 42.0, dist));
    const specCol = U.sunColor.mul(spec).mul(waveH.add(0.35)).mul(specDist);

    // shoreline + drifting foam
    const foamA = atlas.sample(p.mul(1.12).add(vec2(0.0, t.mul(-0.24)))).a;
    const foamB = atlas.sample(p.mul(2.75).add(vec2(0.31, t.mul(-0.41)))).g;
    const foamN = foamA.mul(0.6).add(foamB.mul(0.44));
    const foamShape = smoothstep(0.38, 0.76, foamN);
    const shore = smoothstep(0.68, 0.05, thickness.add(foamN.sub(0.42).mul(0.3)));
    const streaky = smoothstep(0.82, 0.96, foamN).mul(smoothstep(2.2, 0.3, thickness)).mul(0.3);
    const foamAmt = clamp(shore.add(streaky).mul(foamShape).mul(U.shorelineFoam), 0.0, 0.9);
    const foamCol = mix(color('#b9ccc4'), color('#fff2d8'), sd.mul(0.4)).mul(0.8);

    let above = mix(refrCol, reflCol, fresnel).add(specCol);
    above = mix(above, scatterCol, 0.07);
    above = mix(above, foamCol, foamAmt);

    // ------------------------------------------------------ from below (Snell window + TIR)
    // smooth "window" normal keeps the Snell boundary a clean, gently breathing oval
    const nWin = normalize(vec3(nSoft.x.mul(0.3), 1.0, nSoft.z.mul(0.3)));
    const cosUp = clamp(dot(nWin, viewDir.negate()), 0.0, 1.0);
    const windowMask = smoothstep(0.5, 0.68, cosUp).toVar();
    const winUv = clamp(
      screenUV.add(nSoft.xz.mul(vec2(0.05, 0.06)).mul(windowMask).mul(waveH)),
      vec2(0.002, 0.002), vec2(0.998, 0.998),
    );
    // 5-tap softened refraction so silhouettes seen through the Snell window feel diffused
    const winBlur = vec2(0.007, 0.007);
    const winSample = refractionTexNode.sample(winUv).rgb
      .add(refractionTexNode.sample(clamp(winUv.add(vec2(winBlur.x, 0.0)), vec2(0.002, 0.002), vec2(0.998, 0.998))).rgb)
      .add(refractionTexNode.sample(clamp(winUv.sub(vec2(winBlur.x, 0.0)), vec2(0.002, 0.002), vec2(0.998, 0.998))).rgb)
      .add(refractionTexNode.sample(clamp(winUv.add(vec2(0.0, winBlur.y)), vec2(0.002, 0.002), vec2(0.998, 0.998))).rgb)
      .add(refractionTexNode.sample(clamp(winUv.sub(vec2(0.0, winBlur.y)), vec2(0.002, 0.002), vec2(0.998, 0.998))).rgb)
      .mul(0.2);
    const winCol = winSample.mul(1.2).add(U.sunColor.mul(0.03));
    // total internal reflection outside the window: mirror-like underside of the river
    const tirCol = mix(color('#042128'), color('#0d474e'), pow(cosUp, 2.2).mul(0.55).add(0.1));
    let below = mix(tirCol, winCol, windowMask);
    const rim = smoothstep(0.44, 0.53, cosUp).mul(smoothstep(0.69, 0.55, cosUp));
    below = below.add(color('#c4ffe8').mul(rim).mul(0.3));
    below = mix(below, foamCol, foamAmt.mul(0.4));

    return mix(above, below, U.underwater);
  });

  material.colorNode = shade();

  const geometry = new THREE.PlaneGeometry(150, 250, 1, 1);
  geometry.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'RiverSurface';
  mesh.position.set(0, 0, -22);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  mesh.add(mirror.target);

  const system: WaterSystem = {
    mesh,
    material,
    refractionRT,
    mirror,
    resize(width: number, height: number, reflScale: number) {
      const w = Math.max(64, Math.floor(width * REFRACTION_SCALE));
      const h = Math.max(64, Math.floor(height * REFRACTION_SCALE));
      refractionRT.setSize(w, h);
      mirror.reflector.resolutionScale = reflScale;
    },
    renderRefraction(renderer: any, scene: THREE.Scene, camera: THREE.Camera) {
      mesh.visible = false;
      const prevTarget = renderer.getRenderTarget();
      const prevAutoClear = renderer.autoClear;
      renderer.setRenderTarget(refractionRT);
      renderer.autoClear = true;
      renderer.render(scene, camera);
      renderer.setRenderTarget(prevTarget);
      renderer.autoClear = prevAutoClear;
      mesh.visible = true;
    },
  };
  return system;
}
