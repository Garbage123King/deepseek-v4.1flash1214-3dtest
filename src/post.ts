import * as THREE from 'three/webgpu';
import {
  Fn,
  Loop,
  cameraFar,
  cameraNear,
  clamp,
  color,
  cos,
  depthToViewZ,
  dot,
  exp,
  float,
  fract,
  int,
  length,
  max,
  mix,
  pass,
  pow,
  screenUV,
  sin,
  smoothstep,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import type { QualitySettings } from './config';
import { U } from './uniforms';

export interface PostSystem {
  pipeline: any;
  aoPass: any;
  bloomPass: any;
  scenePass: any;
}

/**
 * HDR post-production chain (TSL):
 *   scene pass → GTAO → screen-space volumetric god rays → underwater absorption & refraction
 *   wobble → bloom → split-tone / saturation / contrast / vignette / grain → ACES output.
 */
export function createPost(renderer: any, scene: THREE.Scene, camera: THREE.PerspectiveCamera, quality: QualitySettings): PostSystem {
  const pipeline = new THREE.RenderPipeline(renderer);

  const scenePass = pass(scene, camera);
  const sceneColor = scenePass.getTextureNode('output');
  const sceneDepth = scenePass.getTextureNode('depth');

  // --- ground-truth ambient occlusion ------------------------------------
  const aoPass = ao(sceneDepth, null, camera);
  aoPass.resolutionScale = quality.aoScale;
  aoPass.samples.value = quality.aoSamples;
  aoPass.radius.value = 1.15;
  aoPass.thickness.value = 1.25;
  aoPass.scale.value = 1.08;
  const aoTex = aoPass.getTextureNode();

  const steps = quality.godraySteps;

  const grade = Fn(() => {
    const uv0 = screenUV;
    const under = U.underwater;
    const aspect = U.resolution.x.div(U.resolution.y);

    // --- underwater refraction wobble + chromatic split
    const wob = under.mul(0.0024);
    const wobble = vec2(
      sin(uv0.y.mul(46.0).add(U.time.mul(1.75))).mul(wob),
      cos(uv0.x.mul(37.0).sub(U.time.mul(1.3))).add(sin(uv0.y.mul(12.0).add(U.time.mul(0.8))).mul(0.55)).mul(wob),
    );
    const baseUv = clamp(uv0.add(wobble), vec2(0.001, 0.001), vec2(0.999, 0.999)).toVar();

    const caAmt = U.chromatic.mul(0.0036).add(under.mul(0.0012));
    const caOff = uv0.sub(0.5).mul(caAmt);
    const uvR = clamp(baseUv.add(caOff), vec2(0.001, 0.001), vec2(0.999, 0.999));
    const uvB = clamp(baseUv.sub(caOff), vec2(0.001, 0.001), vec2(0.999, 0.999));
    const cR = sceneColor.sample(uvR).r;
    const cG = sceneColor.sample(baseUv).g;
    const cB = sceneColor.sample(uvB).b;
    const chroma = vec3(cR, cG, cB);

    // --- ambient occlusion
    const aoRaw = aoTex.sample(baseUv).r;
    const aoVal = mix(float(1.0), aoRaw, clamp(U.aoStrength, 0.0, 1.6));
    const sceneLit = chroma.mul(aoVal).toVar();

    // --- screen-space volumetric god rays
    const sunPos = U.sunScreen;
    const toSun = sunPos.sub(uv0).toVar();
    const accum = vec3(0.0).toVar();
    Loop(steps, ({ i }: any) => {
      const f = float(i).add(0.5).div(float(steps));
      const suv = clamp(uv0.add(toSun.mul(f.mul(0.94))), vec2(0.002, 0.002), vec2(0.998, 0.998));
      const sc = sceneColor.sample(suv).rgb;
      const lum = dot(sc, vec3(0.2126, 0.7152, 0.0722));
      const w = smoothstep(0.62, 1.75, lum).mul(float(1.0).sub(f.mul(0.86)));
      accum.addAssign(sc.mul(w));
    });
    const rays = accum.div(float(steps)).mul(U.sunColor).mul(U.sunScreenVisible).mul(U.godRays).mul(1.15);
    const lit = sceneLit.add(rays).toVar();

    // --- bloom over HDR linear light (BloomNode samples the expression in its own quad pass,
    // avoiding an extra full-resolution intermediate render target)
    const bloomPass = bloom(uv4(lit), U.bloomStrength, U.bloomRadius, U.bloomThreshold);
    const withBloom = lit.add(bloomPass.rgb).toVar();

    // --- underwater absorption & scattering
    const depthRaw = sceneDepth.sample(uv0).r;
    const viewZ = depthToViewZ(depthRaw, cameraNear, cameraFar, camera);
    const linearDist = clamp(viewZ.negate(), 0.0, 160.0);
    const fogAmt = float(1.0).sub(exp(linearDist.mul(U.underwaterFog).negate())).mul(under).toVar();
    const deepA = color('#062f39');
    const deepB = color('#146a73');
    // depth-graded water column: slightly brighter toward the surface
    const fogCol = mix(deepA, deepB, smoothstep(0.08, 0.95, uv0.y).mul(0.72).add(0.14));
    const uwTint = vec3(withBloom.x.mul(0.82), withBloom.y.mul(1.16), withBloom.z.mul(1.24));
    const uwBase = mix(withBloom, uwTint, under.mul(0.85));
    const uwFogged = mix(uwBase, fogCol, fogAmt.mul(0.82));
    let col = uwFogged.toVar();

    // --- exposure / contrast / saturation
    col.assign(col.mul(U.exposure));
    const luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col.assign(mix(vec3(luma), col, U.saturation));
    const pivot = float(0.16);
    col.assign(max(col.sub(pivot).mul(U.contrast).add(pivot), vec3(0.0)));

    // subtle split tone: cool shadows, warm highlights
    const l2 = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col.addAssign(color('#0f3b38').mul(smoothstep(0.35, 0.0, l2).mul(0.07)));
    col.addAssign(color('#ffae5e').mul(smoothstep(0.55, 1.9, l2).mul(0.05)));

    // --- vignette (stronger underwater)
    const dUV = uv0.sub(0.5).mul(vec2(1.0, 0.82));
    const vigRaw = smoothstep(0.86, 0.28, length(dUV));
    const vigAmt = clamp(U.vignette.add(under.mul(0.22)), 0.0, 1.0);
    col.assign(col.mul(mix(float(1.0), vigRaw, vigAmt)));

    // --- animated film grain
    const gSeed = dot(uv0.mul(vec2(1931.7, 1543.3)).add(U.time.mul(19.0)), vec2(12.9898, 78.233));
    const grain = fract(sin(gSeed).mul(43758.5453)).sub(0.5);
    col.addAssign(vec3(grain.mul(U.grain).mul(0.3)));

    return col;
  })();

  pipeline.outputNode = vec4(grade, 1.0);

  return { pipeline, aoPass, bloomPass: null, scenePass };
}

function uv4(v: any) {
  return vec4(v, 1.0);
}
