import { riverCenter } from './world';

export type QualityName = 'low' | 'medium' | 'high' | 'ultra';

export interface QualitySettings {
  pixelRatioCap: number;
  shadowSize: number;
  aoScale: number;
  aoSamples: number;
  godraySteps: number;
  reflectionScale: number;
  rainCount: number;
  grassFraction: number;
  fernFraction: number;
  shaftCount: number;
  nearTreeDistance: number;
  midTreeDistance: number;
  textureAnisotropy: number;
}

export const QUALITY: Record<QualityName, QualitySettings> = {
  low: {
    pixelRatioCap: 0.85,
    shadowSize: 1024,
    aoScale: 0.35,
    aoSamples: 8,
    godraySteps: 10,
    reflectionScale: 0.28,
    rainCount: 700,
    grassFraction: 0.38,
    fernFraction: 0.42,
    shaftCount: 5,
    nearTreeDistance: 19,
    midTreeDistance: 46,
    textureAnisotropy: 2,
  },
  medium: {
    pixelRatioCap: 1.0,
    shadowSize: 2048,
    aoScale: 0.5,
    aoSamples: 12,
    godraySteps: 14,
    reflectionScale: 0.38,
    rainCount: 1200,
    grassFraction: 0.62,
    fernFraction: 0.7,
    shaftCount: 7,
    nearTreeDistance: 36,
    midTreeDistance: 70,
    textureAnisotropy: 4,
  },
  high: {
    pixelRatioCap: 1.25,
    shadowSize: 2048,
    aoScale: 0.5,
    aoSamples: 12,
    godraySteps: 14,
    reflectionScale: 0.45,
    rainCount: 1800,
    grassFraction: 0.9,
    fernFraction: 0.95,
    shaftCount: 6,
    nearTreeDistance: 41,
    midTreeDistance: 78,
    textureAnisotropy: 8,
  },
  ultra: {
    pixelRatioCap: 1.5,
    shadowSize: 4096,
    aoScale: 0.75,
    aoSamples: 16,
    godraySteps: 18,
    reflectionScale: 0.56,
    rainCount: 2400,
    grassFraction: 1.0,
    fernFraction: 1.0,
    shaftCount: 8,
    nearTreeDistance: 48,
    midTreeDistance: 90,
    textureAnisotropy: 8,
  },
};

export interface ForestParams {
  // atmosphere & light
  exposure: number;
  sunIntensity: number;
  sunAzimuth: number;
  sunElevation: number;
  fogDensity: number;
  godRays: number;
  mist: number;
  shafts: number;
  // grade
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  aoStrength: number;
  saturation: number;
  contrast: number;
  vignette: number;
  grain: number;
  chromatic: number;
  fovScale: number;
  // weather & life
  rain: number;
  wind: number;
  timeScale: number;
  fireflies: number;
  // water
  waveHeight: number;
  reflection: number;
  refraction: number;
  clarity: number;
  shorelineFoam: number;
  rainRipples: number;
  caustics: number;
  underwaterFog: number;
  // lens
  autoQuality: boolean;
  resolution: number;
}

export const DEFAULT_PARAMS: ForestParams = {
  exposure: 0.9,
  sunIntensity: 4.6,
  sunAzimuth: 20,
  sunElevation: 13.5,
  fogDensity: 0.0125,
  godRays: 1.1,
  mist: 0.5,
  shafts: 0.75,
  bloomStrength: 0.6,
  bloomRadius: 0.64,
  bloomThreshold: 0.76,
  aoStrength: 0.95,
  saturation: 1.2,
  contrast: 1.16,
  vignette: 0.6,
  grain: 0.034,
  chromatic: 0.28,
  fovScale: 1.0,
  rain: 0.45,
  wind: 0.6,
  timeScale: 1.0,
  fireflies: 0.55,
  waveHeight: 0.55,
  reflection: 1.05,
  refraction: 0.48,
  clarity: 0.82,
  shorelineFoam: 0.6,
  rainRipples: 0.7,
  caustics: 0.62,
  underwaterFog: 0.105,
  autoQuality: true,
  resolution: 0.92,
};

export interface CameraShot {
  id: string;
  title: string;
  kicker: string;
  desc: string;
  fov: number;
  position: [number, number, number];
  target: [number, number, number];
  underwater?: boolean;
}

export const SHOTS: CameraShot[] = [
  {
    id: 'hero',
    title: '溯流',
    kicker: 'SHOT 01 · EYE LEVEL',
    desc: '贴近水面的低机位，晨光穿过冷杉林，在薄雾与溪面之间切出金色的光路。',
    fov: 52,
    position: [riverCenter(16) + 0.5, 1.26, 16.5],
    target: [riverCenter(-8) - 1.0, 1.9, -8],
  },
  {
    id: 'vista',
    title: '俯瞰',
    kicker: 'SHOT 02 · AERIAL VISTA',
    desc: '从河谷西侧的高处俯瞰，河流在苔藓、巨石与层叠树冠之间蜿蜒向北。',
    fov: 45,
    position: [riverCenter(36) - 24, 31.5, 39.0],
    target: [riverCenter(-11) + 9.0, 0.0, -11.0],
  },
  {
    id: 'bank',
    title: '河湾',
    kicker: 'SHOT 03 · RIVER BEND',
    desc: '东岸河湾的浅滩，水汽氤氲，倒木与蕨丛在侧逆光里泛着湿润的光泽。',
    fov: 43,
    position: [riverCenter(-5) + 12.5, 2.25, -5],
    target: [riverCenter(-22) - 3, 0.4, -24],
  },
  {
    id: 'underwater',
    title: '深潜',
    kicker: 'SHOT 04 · UNDERWATER',
    desc: '沉入溪流之下。焦散在卵石与巨石上流动，折射的阳光在水面织成一扇摇曳的窗。',
    fov: 66,
    position: [riverCenter(11.8) - 0.6, -1.12, 11.8],
    target: [riverCenter(-4) - 0.5, 2.6, -3.0],
    underwater: true,
  },
  {
    id: 'canopy',
    title: '林冠',
    kicker: 'SHOT 05 · CANOPY',
    desc: '升起至林冠层，薄雾在树干之间流淌，丁达尔光束自高处倾泻进河谷。',
    fov: 52,
    position: [riverCenter(19) + 1.2, 14.6, 20.0],
    target: [riverCenter(-15) - 1.0, 4.0, -20.0],
  },
];

export const SHOT_MAP: Record<string, CameraShot> = Object.fromEntries(SHOTS.map((s) => [s.id, s]));
