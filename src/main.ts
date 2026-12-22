import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Pane } from 'tweakpane';
import {
  DEFAULT_PARAMS,
  QUALITY,
  SHOTS,
  SHOT_MAP,
  type CameraShot,
  type ForestParams,
  type QualityName,
} from './config';
import { buildEnvironment } from './environment';
import { createPost } from './post';
import { createNoiseAtlas } from './texture';
import { U } from './uniforms';
import { createWater } from './water';
import { clamp, lerp, sstep } from './world';

const canvas = document.getElementById('scene') as HTMLCanvasElement;
const loader = document.getElementById('loader')!;
const loaderFill = document.getElementById('loader-fill')!;
const loaderStep = document.getElementById('loader-step')!;
const loaderPct = document.getElementById('loader-pct')!;
const fatal = document.getElementById('fatal')!;
const fatalMsg = document.getElementById('fatal-msg')!;
const statusText = document.getElementById('status-text')!;
const perfFps = document.getElementById('perf-fps')!;
const perfMs = document.getElementById('perf-ms')!;
const perfGpu = document.getElementById('perf-gpu')!;
const perfTri = document.getElementById('perf-tri')!;
const guiPanel = document.getElementById('gui-panel')!;
const modeKicker = document.getElementById('mode-kicker')!;
const modeTitle = document.getElementById('mode-title')!;
const modeDesc = document.getElementById('mode-desc')!;
const diveBadge = document.getElementById('dive-badge')!;
const btnTour = document.getElementById('btn-tour')!;
const tourLabel = document.getElementById('tour-label')!;
const presetButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.preset-btn[data-preset]'));

const url = new URLSearchParams(location.search);
const shotMode = url.has('shot');
const qualityName = (url.get('quality') as QualityName) || 'high';
const quality = QUALITY[qualityName] || QUALITY.high;
const params: ForestParams = { ...DEFAULT_PARAMS };
if (url.get('auto') === '0' || shotMode) params.autoQuality = false;
// allow any exposed parameter to be seeded from the query string (useful for deep links & QA)
for (const key of Object.keys(DEFAULT_PARAMS) as (keyof ForestParams)[]) {
  if (!url.has(key)) continue;
  const raw = url.get(key)!;
  if (typeof DEFAULT_PARAMS[key] === 'boolean') {
    (params as any)[key] = raw === '1' || raw === 'true';
  } else {
    const n = Number(raw);
    if (Number.isFinite(n)) (params as any)[key] = n;
  }
}
if (url.get('ui') === '0' || url.get('clean') === '1') document.body.classList.add('clean-ui');
if (url.get('ui') === 'hidden') document.body.classList.add('ui-hidden');
if (url.get('panel') === '0' || (url.get('panel') !== '1' && window.innerWidth < 860 && !shotMode)) guiPanel.classList.add('hidden');

function setLoader(step: string, pct: number) {
  loaderStep.textContent = step;
  loaderPct.textContent = `${Math.round(pct)}%`;
  loaderFill.style.width = `${pct}%`;
}
const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
function showFatal(err: unknown) {
  console.error('[Verdant] fatal', err);
  const msg = err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err);
  fatalMsg.textContent = msg.slice(0, 1200);
  fatal.classList.add('show');
  loader.classList.add('done');
}
window.addEventListener('error', (e) => {
  if (!(window as any).__forest?.ready) console.error('[Verdant] window error:', e.message);
});
window.addEventListener('unhandledrejection', (e) => {
  if (!(window as any).__forest?.ready) console.error('[Verdant] unhandled rejection:', e.reason);
});

async function init() {
  try {
    setLoader('连接图形设备', 8);
    await nextFrame();

    // Check adapter capability for the BC3 compressed atlas before creating the renderer
    let bcSupported: boolean | undefined = undefined;
    const forceWebGL = url.has('webgl');
    if (!forceWebGL && (navigator as any).gpu) {
      try {
        const adapter = await (navigator as any).gpu.requestAdapter();
        if (adapter) bcSupported = adapter.features?.has?.('texture-compression-bc') ?? false;
      } catch {
        bcSupported = undefined;
      }
    }

    setLoader('初始化 WebGPU 渲染器', 18);
    await nextFrame();

    const renderer: any = new THREE.WebGPURenderer({
      canvas,
      antialias: true,
      forceWebGL: forceWebGL || !(navigator as any).gpu,
    } as any);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.info.autoReset = false;
    try {
      await renderer.init();
    } catch (e) {
      showFatal(new Error('WebGPU 初始化失败。请使用支持 WebGPU 的 Chrome/Edge 并开启硬件加速。\n' + (e instanceof Error ? e.message : String(e))));
      return;
    }
    const backendName = renderer.backend?.isWebGPUBackend ? 'WEBGPU' : 'WEBGL2';

    const scene = new THREE.Scene();
    const dayFog = new THREE.Color('#7a9fa2');
    const underwaterFogColor = new THREE.Color('#0a4852');
    scene.fog = new THREE.FogExp2(dayFog.getHex(), params.fogDensity);

    const camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.08, 720);

    setLoader('解压程序化纹理图集', 30);
    await nextFrame();
    const atlas = createNoiseAtlas(renderer, quality.textureAnisotropy, bcSupported);

    setLoader('种植冷杉林与灌木', 44);
    await nextFrame();
    const env = buildEnvironment(scene, atlas.node, quality);

    setLoader('注入河流与雨幕', 66);
    await nextFrame();
    const water = createWater(atlas.node, 1280, 720, quality.reflectionScale);
    scene.add(water.mesh);
    // Layer 1 holds small/cheap detail (grass, ferns, pebbles, particles, rain). The planar
    // reflection's virtual camera ignores it, cutting reflection-pass geometry substantially.
    camera.layers.enable(1);
    const reflectionCamera = water.mirror.reflector.getVirtualCamera(camera);
    reflectionCamera.layers.disable(1);

    setLoader('编译体积光与后期管线', 82);
    await nextFrame();
    const post = createPost(renderer, scene, camera, quality);

    setLoader('校准镜头与光学', 92);
    await nextFrame();

    // ------------------------------------------------------------ controls
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.065;
    controls.rotateSpeed = 0.55;
    controls.zoomSpeed = 0.72;
    controls.panSpeed = 0.65;
    controls.minDistance = 0.9;
    controls.maxDistance = 78;
    controls.minPolarAngle = 0.06;
    controls.maxPolarAngle = Math.PI * 0.62;
    controls.screenSpacePanning = true;

    // ------------------------------------------------------------ state
    let simTime = 0;
    let lastNow = performance.now();
    let uwSmooth = 0;
    let autoScale = 1;
    let lastDpr = 0, lastW = 0, lastH = 0;
    let needsResize = true;
    let currentShot: CameraShot = SHOT_MAP[url.get('preset') || 'hero'] || SHOTS[0];
    let tween: null | {
      t: number; dur: number;
      p0: THREE.Vector3; p1: THREE.Vector3;
      t0: THREE.Vector3; t1: THREE.Vector3;
      f0: number; f1: number; lift: number;
    } = null;
    let tourActive = false;
    let tourClock = 0;
    let frozen = false;

    type PaneBinding = { refresh: () => void };
    const bindings: PaneBinding[] = [];
    let pane: any = null;

    const dbSize = new THREE.Vector2();

    function resize(force = false) {
      const w = window.innerWidth, h = window.innerHeight;
      const dpr = clamp(Math.min(window.devicePixelRatio || 1, quality.pixelRatioCap) * params.resolution * autoScale, 0.42, 2.2);
      if (!force && w === lastW && h === lastH && Math.abs(dpr - lastDpr) < 0.002) return;
      lastW = w; lastH = h; lastDpr = dpr;
      renderer.setPixelRatio(dpr);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.getDrawingBufferSize(dbSize);
      U.resolution.value.set(dbSize.x, dbSize.y);
      water.resize(dbSize.x, dbSize.y, quality.reflectionScale);
    }

    function updateMarker(shot: CameraShot) {
      modeKicker.textContent = shot.kicker;
      modeTitle.textContent = shot.title;
      modeDesc.textContent = shot.desc;
      for (const b of presetButtons) b.classList.toggle('active', b.dataset.preset === shot.id);
    }

    function stopTour() {
      if (!tourActive) return;
      tourActive = false;
      btnTour.classList.remove('playing');
      tourLabel.textContent = '巡游';
    }

    function snapUnderwater() {
      const target = camera.position.y < -0.015 ? 1 : 0;
      uwSmooth = target;
      U.underwater.value = target;
      diveBadge.classList.toggle('show', target > 0.5);
    }

    function applyShot(shot: CameraShot, immediate = false) {
      if (!shot) return;
      currentShot = shot;
      updateMarker(shot);
      const p1 = new THREE.Vector3(...shot.position);
      const t1 = new THREE.Vector3(...shot.target);
      if (immediate) {
        tween = null;
        controls.enabled = true;
        camera.position.copy(p1);
        controls.target.copy(t1);
        camera.fov = shot.fov * params.fovScale;
        camera.updateProjectionMatrix();
        controls.update();
        snapUnderwater();
      } else {
        const p0 = camera.position.clone();
        const t0 = controls.target.clone();
        const dist = p0.distanceTo(p1);
        tween = {
          t: 0,
          dur: shot.underwater ? 2.9 : 2.35,
          p0, p1, t0, t1,
          f0: camera.fov,
          f1: shot.fov * params.fovScale,
          lift: shot.underwater || p0.y < 0.2 ? 0.9 : Math.min(6.5, 1.3 + dist * 0.07),
        };
        controls.enabled = false;
      }
      if (tourActive) tourClock = 0;
    }

    function toggleUnderwater() {
      stopTour();
      if (camera.position.y < 0 || currentShot.id === 'underwater') {
        applyShot(SHOT_MAP.hero, false);
      } else {
        applyShot(SHOT_MAP.underwater, false);
      }
    }

    // ------------------------------------------------------------ initial camera
    controls.target.set(...currentShot.target);
    camera.position.set(...currentShot.position);
    camera.fov = currentShot.fov;
    camera.updateProjectionMatrix();
    controls.update();
    updateMarker(currentShot);
    snapUnderwater();
    resize(true);

    // ------------------------------------------------------------ Tweakpane
    setLoader('布置调色台', 96);
    await nextFrame();
    pane = new Pane({ container: guiPanel, title: 'ATELIER · 视觉调色台' });

    const addSlider = (folder: any, obj: any, key: string, opts: any) => {
      const b: any = folder.addBinding(obj, key, opts);
      bindings.push(b as PaneBinding);
      return b;
    };
    const refreshPane = () => {
      for (const b of bindings) b.refresh();
      pane?.refresh();
    };

    const fLight = pane.addFolder({ title: '天光与大气 · Atmosphere', expanded: true });
    addSlider(fLight, params, 'sunIntensity', { label: '阳光强度', min: 0.5, max: 12, step: 0.1 });
    addSlider(fLight, params, 'sunAzimuth', { label: '太阳方位 °', min: -100, max: 100, step: 1 });
    addSlider(fLight, params, 'sunElevation', { label: '太阳高度 °', min: 4, max: 55, step: 0.5 });
    addSlider(fLight, params, 'fogDensity', { label: '晨雾浓度', min: 0, max: 0.04, step: 0.0005 });
    addSlider(fLight, params, 'godRays', { label: '体积神光', min: 0, max: 2.2, step: 0.01 });
    addSlider(fLight, params, 'shafts', { label: '光柱强度', min: 0, max: 2.2, step: 0.01 });
    addSlider(fLight, params, 'mist', { label: '河面薄雾', min: 0, max: 1.6, step: 0.01 });
    addSlider(fLight, params, 'rain', { label: '降雨强度', min: 0, max: 1.5, step: 0.01 });
    addSlider(fLight, params, 'wind', { label: '林风', min: 0, max: 1.6, step: 0.01 });
    addSlider(fLight, params, 'fireflies', { label: '萤火 / 飞絮', min: 0, max: 1.5, step: 0.01 });

    const fWater = pane.addFolder({ title: '河流与水体 · Water', expanded: true });
    addSlider(fWater, params, 'waveHeight', { label: '波浪起伏', min: 0, max: 2, step: 0.01 });
    addSlider(fWater, params, 'reflection', { label: '平面反射', min: 0, max: 1.5, step: 0.01 });
    addSlider(fWater, params, 'refraction', { label: '折射扰动', min: 0, max: 1.6, step: 0.01 });
    addSlider(fWater, params, 'clarity', { label: '清澈度 / 吸收', min: 0.15, max: 2, step: 0.01 });
    addSlider(fWater, params, 'shorelineFoam', { label: '岸线白沫', min: 0, max: 1.5, step: 0.01 });
    addSlider(fWater, params, 'rainRipples', { label: '雨点涟漪', min: 0, max: 1.6, step: 0.01 });
    addSlider(fWater, params, 'caustics', { label: '水下焦散', min: 0, max: 2, step: 0.01 });
    addSlider(fWater, params, 'underwaterFog', { label: '水下能见衰减', min: 0.03, max: 0.32, step: 0.005 });

    const fLens = pane.addFolder({ title: '镜头与调色 · Lens & Grade', expanded: false });
    addSlider(fLens, params, 'exposure', { label: '曝光', min: 0.4, max: 2.2, step: 0.01 });
    addSlider(fLens, params, 'bloomStrength', { label: '辉光强度', min: 0, max: 1.6, step: 0.01 });
    addSlider(fLens, params, 'bloomRadius', { label: '辉光半径', min: 0, max: 1, step: 0.01 });
    addSlider(fLens, params, 'bloomThreshold', { label: '辉光阈值', min: 0.2, max: 1.6, step: 0.01 });
    addSlider(fLens, params, 'aoStrength', { label: '环境光遮蔽', min: 0, max: 1.6, step: 0.01 });
    addSlider(fLens, params, 'saturation', { label: '饱和度', min: 0.3, max: 1.7, step: 0.01 });
    addSlider(fLens, params, 'contrast', { label: '对比度', min: 0.7, max: 1.45, step: 0.01 });
    addSlider(fLens, params, 'vignette', { label: '暗角', min: 0, max: 1, step: 0.01 });
    addSlider(fLens, params, 'chromatic', { label: '色散', min: 0, max: 1.5, step: 0.01 });
    addSlider(fLens, params, 'grain', { label: '胶片颗粒', min: 0, max: 0.14, step: 0.002 });
    addSlider(fLens, params, 'fovScale', { label: '焦段缩放', min: 0.7, max: 1.35, step: 0.01 });
    addSlider(fLens, params, 'timeScale', { label: '时间流速', min: 0, max: 2, step: 0.01 });

    const fPerf = pane.addFolder({ title: '性能 · Performance', expanded: false });
    addSlider(fPerf, params, 'resolution', { label: '渲染分辨率', min: 0.5, max: 1.25, step: 0.05 }).on('change', () => { needsResize = true; });
    addSlider(fPerf, params, 'autoQuality', { label: '动态分辨率' });
    fPerf.addButton({ title: '重置全部参数' }).on('click', () => {
      Object.assign(params, DEFAULT_PARAMS);
      params.autoQuality = !shotMode && url.get('auto') !== '0';
      autoScale = 1;
      needsResize = true;
      refreshPane();
    });
    fPerf.addButton({ title: '复制参数 JSON' }).on('click', () => {
      navigator.clipboard?.writeText(JSON.stringify(params, null, 2)).catch(() => {});
    });

    // ------------------------------------------------------------ UI events
    presetButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        stopTour();
        const shot = SHOT_MAP[btn.dataset.preset || 'hero'];
        if (shot) applyShot(shot, false);
      });
    });
    btnTour.addEventListener('click', () => {
      if (tourActive) {
        stopTour();
      } else {
        tourActive = true;
        tourClock = 0;
        tourLabel.textContent = '巡游中';
        btnTour.classList.add('playing');
        const idx = SHOTS.findIndex((s) => s.id === currentShot.id);
        const next = SHOTS[(idx + 1) % SHOTS.length];
        applyShot(next, false);
      }
    });
    document.getElementById('btn-panel')!.addEventListener('click', () => {
      guiPanel.classList.toggle('hidden');
    });
    document.getElementById('btn-cinema')!.addEventListener('click', () => {
      document.body.classList.toggle('ui-hidden');
    });
    controls.addEventListener('start', () => {
      stopTour();
      if (tween) {
        tween = null;
        controls.enabled = true;
      }
    });
    window.addEventListener('keydown', (e) => {
      if (e.target && (e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.key >= '1' && e.key <= '5') {
        stopTour();
        applyShot(SHOTS[parseInt(e.key, 10) - 1], false);
      } else if (e.key === 'u' || e.key === 'U') {
        toggleUnderwater();
      } else if (e.key === 'h' || e.key === 'H') {
        document.body.classList.toggle('ui-hidden');
      } else if (e.key === 'g' || e.key === 'G') {
        guiPanel.classList.toggle('hidden');
      } else if (e.key === ' ') {
        e.preventDefault();
        btnTour.click();
      } else if (e.key === 'p' || e.key === 'P') {
        frozen = !frozen;
      }
    });
    window.addEventListener('resize', () => { needsResize = true; });

    // ------------------------------------------------------------ per-frame uniform sync
    const sunDirV = new THREE.Vector3();
    const dayColor = new THREE.Color('#ffd2a1');
    const underSunColor = new THREE.Color('#a9dfe2');
    const tmpColor = new THREE.Color();
    const camDir = new THREE.Vector3();
    const sunWorld = new THREE.Vector3();

    function applyParams(under: number) {
      const az = (params.sunAzimuth * Math.PI) / 180;
      const el = (params.sunElevation * Math.PI) / 180;
      sunDirV.set(-Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();
      U.sunDir.value.copy(sunDirV);
      U.sunColor.value.copy(dayColor).lerp(underSunColor, under * 0.7);
      U.sunGlow.value.set('#ffb46a');

      env.sunLight.intensity = params.sunIntensity * (1 - under * 0.35);
      env.sunLight.color.copy(tmpColor.copy(dayColor).lerp(underSunColor, under));
      env.hemiLight.intensity = lerp(0.62, 0.52, under);
      env.fillLight.intensity = lerp(0.3, 0.26, under);

      // atmosphere uniforms
      U.time.value = simTime;
      U.fogDensity.value = params.fogDensity;
      U.fogColor.value.copy((scene.fog as any).color);
      U.godRays.value = params.godRays * lerp(1, 0.72, under);
      U.mist.value = params.mist;
      U.shafts.value = params.shafts;
      U.wind.value = params.wind;
      U.rain.value = params.rain;
      U.fireflies.value = params.fireflies;

      // water
      U.waveHeight.value = params.waveHeight;
      U.reflection.value = params.reflection;
      U.refraction.value = params.refraction;
      U.clarity.value = params.clarity;
      U.shorelineFoam.value = params.shorelineFoam;
      U.rainRipples.value = params.rainRipples;
      U.caustics.value = params.caustics;
      U.underwaterFog.value = params.underwaterFog;
      U.underwater.value = uwSmooth;
      U.uwShafts.value = uwSmooth * clamp(params.shafts, 0, 2);

      // grade
      U.exposure.value = params.exposure * (1 + under * 0.42);
      U.aoStrength.value = params.aoStrength;
      U.bloomStrength.value = params.bloomStrength;
      U.bloomRadius.value = params.bloomRadius;
      U.bloomThreshold.value = params.bloomThreshold;
      U.saturation.value = params.saturation;
      U.contrast.value = params.contrast;
      U.vignette.value = params.vignette;
      U.chromatic.value = params.chromatic;
      U.grain.value = params.grain;

      // fog
      (scene.fog as any).color.copy(dayFog).lerp(underwaterFogColor, under);
      (scene.fog as any).density = lerp(params.fogDensity, 0.018 + params.underwaterFog * 0.12, under);

      // camera fov
      if (!tween) {
        const targetFov = currentShot.fov * params.fovScale;
        if (Math.abs(camera.fov - targetFov) > 0.01) {
          camera.fov = targetFov;
          camera.updateProjectionMatrix();
        }
      }
    }

    function updateSunScreen() {
      camera.getWorldDirection(camDir);
      const facing = camDir.dot(sunDirV);
      sunWorld.copy(camera.position).addScaledVector(sunDirV, 200);
      sunWorld.project(camera);
      const sx = sunWorld.x * 0.5 + 0.5;
      const sy = sunWorld.y * 0.5 + 0.5;
      U.sunScreen.value.set(sx, sy);
      const edge = Math.max(Math.abs(sunWorld.x), Math.abs(sunWorld.y));
      U.sunScreenVisible.value = facing > 0.04 ? 1 - sstep(0.86, 1.32, edge) : 0;
    }

    // ------------------------------------------------------------ camera tween
    const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    function updateTween(dt: number) {
      if (!tween) return;
      tween.t = Math.min(1, tween.t + dt / tween.dur);
      const k = easeInOut(tween.t);
      camera.position.lerpVectors(tween.p0, tween.p1, k);
      camera.position.y += Math.sin(Math.PI * k) * tween.lift;
      controls.target.lerpVectors(tween.t0, tween.t1, k);
      camera.fov = lerp(tween.f0, tween.f1, k);
      camera.updateProjectionMatrix();
      camera.lookAt(controls.target);
      if (tween.t >= 1) {
        camera.position.copy(tween.p1);
        controls.target.copy(tween.t1);
        camera.fov = tween.f1;
        camera.updateProjectionMatrix();
        tween = null;
        controls.enabled = true;
        controls.update();
      }
    }

    // ------------------------------------------------------------ frame loop
    let fpsFrames = 0, fpsTime = 0, fpsVal = 0, fpsSmooth = 0;
    let lowTimer = 0, highTimer = 0;
    let frameCount = 0;
    let perfUiTimer = 0;
    let ready = false;
    const fpsHistory: number[] = [];

    function step(now: number, advance = true) {
      const rawDt = Math.min(0.1, Math.max(0.001, (now - lastNow) / 1000));
      const dt = Math.min(rawDt, 0.05);
      lastNow = now;

      renderer.info.reset();
      if (needsResize) {
        resize(true);
        needsResize = false;
      }

      // time
      if (!frozen) simTime += dt * params.timeScale;

      // camera
      updateTween(rawDt);
      if (controls.enabled) controls.update();

      // tour
      if (tourActive) {
        tourClock += rawDt;
        if (!tween && tourClock > 9.5) {
          const idx = SHOTS.findIndex((s) => s.id === currentShot.id);
          applyShot(SHOTS[(idx + 1) % SHOTS.length], false);
        }
      }

      // underwater transition
      const targetUW = camera.position.y < -0.012 ? 1 : 0;
      uwSmooth += (targetUW - uwSmooth) * (1 - Math.exp(-rawDt * 7.5));
      if (Math.abs(uwSmooth - targetUW) < 0.002) uwSmooth = targetUW;
      diveBadge.classList.toggle('show', uwSmooth > 0.45);

      // metrics
      if (advance) {
        fpsFrames++;
        fpsTime += rawDt;
        fpsSmooth = fpsSmooth === 0 ? 1 / rawDt : lerp(fpsSmooth, 1 / rawDt, 0.08);
        perfUiTimer += rawDt;
        if (fpsTime >= 0.5) {
          fpsVal = fpsFrames / fpsTime;
          fpsHistory.push(fpsVal);
          if (fpsHistory.length > 120) fpsHistory.shift();
          if (params.autoQuality && ready && !shotMode) {
            if (fpsVal < 28) { lowTimer += fpsTime; highTimer = 0; } else if (fpsVal > 55) { highTimer += fpsTime; lowTimer = 0; } else { lowTimer = highTimer = 0; }
            if (lowTimer > 1.8 && autoScale > 0.62) {
              autoScale = Math.max(0.62, autoScale - 0.12);
              lowTimer = 0;
              needsResize = true;
              console.info('[Verdant] auto quality → resolution scale', autoScale.toFixed(2), '@', fpsVal.toFixed(1), 'fps');
            } else if (highTimer > 6 && autoScale < 1) {
              autoScale = Math.min(1, autoScale + 0.08);
              highTimer = 0;
              needsResize = true;
            }
          }
          fpsFrames = 0;
          fpsTime = 0;
        }
      }

      const under = uwSmooth;
      applyParams(under);
      env.update(dt, simTime, camera);
      updateSunScreen();

      // refraction prepass (opaque scene without the water surface)
      water.renderRefraction(renderer, scene, camera);
      // main HDR post pipeline
      post.pipeline.render();

      frameCount++;

      if (perfUiTimer > 0.35 && advance) {
        perfUiTimer = 0;
        const info = renderer.info.render;
        perfFps.textContent = `${fpsVal.toFixed(0)} FPS`;
        perfMs.textContent = `${(1000 / Math.max(fpsVal, 1)).toFixed(1)} ms`;
        perfTri.textContent = `${((info.triangles ?? 0) / 1e6).toFixed(2)}M tris`;
      }
    }

    function loop(now: number) {
      requestAnimationFrame(loop);
      try {
        step(now, true);
      } catch (err) {
        if (!ready) {
          showFatal(err);
          throw err;
        }
      }
    }

    // ------------------------------------------------------------ warm-up render before reveal
    resize(true);
    lastNow = performance.now();
    step(lastNow, false);
    setLoader('校准镜头与光学', 99);
    await nextFrame();
    step(performance.now(), false);
    await nextFrame();
    step(performance.now(), false);

    ready = true;
    perfGpu.textContent = backendName;
    statusText.textContent = `${backendName} · LIVE`;
    setLoader('欢迎来到雾杉河谷', 100);
    loader.classList.add('done');
    requestAnimationFrame(loop);

    // ------------------------------------------------------------ public API
    const api = {
      ready: true,
      setPreset(id: string, immediate = true) {
        stopTour();
        const s = SHOT_MAP[id];
        if (s) applyShot(s, immediate);
        return s?.id;
      },
      setParams(partial: Partial<ForestParams>) {
        Object.assign(params, partial);
        if ('resolution' in partial || 'autoQuality' in partial) needsResize = true;
        refreshPane();
      },
      getParams: () => ({ ...params }),
      setTime(t: number) {
        simTime = t;
        U.time.value = t;
      },
      setFrozen(v: boolean) { frozen = v; },
      setSun(azimuth: number, elevation: number) {
        params.sunAzimuth = azimuth;
        params.sunElevation = elevation;
        refreshPane();
      },
      resize() { needsResize = true; resize(true); },
      state() {
        const info = renderer.info.render;
        return {
          preset: currentShot.id,
          camera: camera.position.toArray(),
          target: controls.target.toArray(),
          underwater: uwSmooth,
          fps: +fpsVal.toFixed(1),
          avgFps: fpsHistory.length ? +(fpsHistory.reduce((a, b) => a + b, 0) / fpsHistory.length).toFixed(1) : 0,
          frames: frameCount,
          triangles: info.triangles ?? 0,
          drawCalls: info.drawCalls ?? 0,
          backend: backendName,
          atlas: { format: atlas.label, compressed: atlas.compressed, bytes: atlas.bytes },
          lod: env.stats(),
          size: { width: lastW, height: lastH, dpr: +lastDpr.toFixed(2) },
          renderer: { toneMapping: 'ACESFilmic', shadowMap: quality.shadowSize, quality: qualityName },
        };
      },
      // exposed for debugging & the screenshot harness
      renderer, scene, camera, controls, env, water, post, params, U, atlas, quality,
      applyShot,
    };
    (window as any).__forest = api;

    // log state once ready
    console.info('[Verdant] ready', JSON.stringify(api.state()));
  } catch (err) {
    showFatal(err);
  }
}

init();
