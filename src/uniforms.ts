import { Color, Vector2, Vector3 } from 'three/webgpu';
import { uniform } from 'three/tsl';

export const INITIAL_SUN_DIR = new Vector3(-Math.sin((24 * Math.PI) / 180) * Math.cos((15 * Math.PI) / 180), Math.sin((15 * Math.PI) / 180), -Math.cos((24 * Math.PI) / 180) * Math.cos((15 * Math.PI) / 180)).normalize();

/**
 * Uniforms shared by multiple TSL materials and the post pipeline.
 * Values are driven from the Tweakpane parameter model every frame.
 */
export const U = {
  time: uniform(0),

  // Sun / atmosphere
  sunDir: uniform(INITIAL_SUN_DIR.clone()),
  sunColor: uniform(new Color('#ffc88f')),
  sunGlow: uniform(new Color('#ffb066')),
  skyZenith: uniform(new Color('#214c6b')),
  skyMid: uniform(new Color('#6e9aaa')),
  skyHorizon: uniform(new Color('#ffc58a')),
  fogColor: uniform(new Color('#7a9fa2')),
  fogDensity: uniform(0.0125),
  wind: uniform(0.6),
  rain: uniform(0.45),
  fireflies: uniform(0.65),
  mist: uniform(0.5),
  shafts: uniform(0.65),

  // Water
  waveHeight: uniform(0.72),
  reflection: uniform(1.0),
  refraction: uniform(0.7),
  clarity: uniform(1.0),
  shorelineFoam: uniform(0.6),
  rainRipples: uniform(0.8),
  caustics: uniform(0.9),
  waterLevel: uniform(0.0),
  underwaterFog: uniform(0.13),
  underwater: uniform(0.0),
  uwShafts: uniform(0.0),

  // Post
  exposure: uniform(1.08),
  godRays: uniform(0.95),
  aoStrength: uniform(0.9),
  bloomStrength: uniform(0.5),
  bloomRadius: uniform(0.62),
  bloomThreshold: uniform(0.72),
  saturation: uniform(1.08),
  contrast: uniform(1.05),
  vignette: uniform(0.4),
  grain: uniform(0.032),
  chromatic: uniform(0.32),
  sunScreen: uniform(new Vector2(0.3, 0.7)),
  sunScreenVisible: uniform(1.0),
  resolution: uniform(new Vector2(1600, 900)),
};
