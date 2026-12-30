'use strict';

/*
 * SANAA-003 trial page application.
 *
 * Wires together (all unchanged, as-is):
 *   - SanaaPlayerController  (../dev/js/sanaa-player-controller.js)
 *   - SanaaCharacter         (../dev/js/sanaa-character.js)
 *   - SanaaBridgeAdapter     (../dev/js/sanaa-bridge-adapter.js)
 * with the trial visual adapter (./sanaa-player-visual.js), the approved
 * rigged GLB loaded through the local Three r160 GLTFLoader
 * (./loaders/GLTFLoader.js), a flat-ground collision stub, a simple chase
 * camera, touch + keyboard input and a small HUD.
 *
 * URL parameters:
 *   sim=1     do not start the requestAnimationFrame loop; the automated
 *             test drives frames with window.__trial.step(dt)
 *   dpr=1.5   cap devicePixelRatio (default min(devicePixelRatio, 2))
 *   npclazy=0 use the reviewed eager NPC cast module (sanaa-npc-cast.js)
 *             instead of the lazy-loading one (sanaa-npc-cast-lazy.js);
 *             lazy loading is the default on this perf-trial branch.
 */

import * as THREE from 'three';
import { GLTFLoader } from './loaders/GLTFLoader.js';
import { ASSET_CONFIG } from './sanaa-asset-config.js';
import { createPlayerVisual } from './sanaa-player-visual.js';

const params = new URLSearchParams(location.search);
const SIM_MODE = params.get('sim') === '1';
const USE_NPCS = params.get('npcs') !== '0';
// Perf-trial branch: the NPC cast module is chosen here so both versions can
// be compared from the same commit (`?npclazy=0` = reviewed eager module).
const NPC_CAST_MODULE =
  params.get('npclazy') === '0' ? './sanaa-npc-cast.js' : './sanaa-npc-cast-lazy.js';
const DPR_CAP = (() => {
  const raw = Number(params.get('dpr'));
  return Number.isFinite(raw) && raw > 0 ? raw : 2;
})();

const SanaaPlayerController = globalThis.SanaaPlayerController;
const SanaaCharacter = globalThis.SanaaCharacter;
const SanaaBridgeAdapter = globalThis.SanaaBridgeAdapter;

const dom = {
  canvas: document.getElementById('view'),
  overlay: document.getElementById('overlay'),
  overlayText: document.getElementById('overlay-text'),
  hudState: document.getElementById('hud-state'),
  hudSpeed: document.getElementById('hud-speed'),
  hudYaw: document.getElementById('hud-yaw'),
  hudClip: document.getElementById('hud-clip'),
  hudFps: document.getElementById('hud-fps'),
  hudDraws: document.getElementById('hud-draws'),
  hudNpc: document.getElementById('hud-npc'),
  btnNpc: document.getElementById('btn-npc')
};

const state = {
  ready: false,
  error: null,
  consoleErrors: [],
  simTime: 0,
  facingYaw: 0,
  fps: 0,
  frames: 0,
  fpsWindowStart: 0,
  lastAnimation: 'idle',
  lastResult: null,
  lastSpeed: 0,
  visual: null,
  npcCast: null,
  materialProtection: null,
  info: null,
  simMode: SIM_MODE,
  rafId: 0,
  lastFrameTime: 0
};

// ---- input ---------------------------------------------------------------
const physical = {
  forward: false,
  back: false,
  left: false,
  right: false,
  run: false,
  jump: false
};
let physicalRunToggle = false;
let testInput = null;

function activeInput() {
  return testInput || physical;
}

// ---- renderer / scene ------------------------------------------------------
const renderer = new THREE.WebGLRenderer({
  canvas: dom.canvas,
  antialias: true,
  powerPreference: 'high-performance'
});
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, DPR_CAP));
renderer.setSize(window.innerWidth, window.innerHeight, false);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x93a7ba);
scene.fog = new THREE.Fog(0x93a7ba, 20, 55);

// Viewer-side material protection (trial only): a simple equirect gradient
// environment + a metalness clamp applied on load (applyMaterialProtection).
// The GLB files are never modified on disk; the approved player GLB keeps
// metallicFactor = 1.0, so every viewer that shows it needs this protection.
function makeEnvironmentTexture() {
  const w = 64;
  const h = 32;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0.0, '#dce8f5');
  g.addColorStop(0.45, '#e8eef5');
  g.addColorStop(0.52, '#c2b494');
  g.addColorStop(1.0, '#8a7a5c');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
scene.environment = makeEnvironmentTexture();

const camera = new THREE.PerspectiveCamera(
  45,
  window.innerWidth / Math.max(1, window.innerHeight),
  0.05,
  120
);

// Lights (simple studio-ish daylight; materials come from the GLB unchanged).
const hemi = new THREE.HemisphereLight(0xdfefff, 0x8a6f4d, 1.0);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff1d6, 2.2);
sun.position.set(4, 8, 5);
scene.add(sun);
const fill = new THREE.DirectionalLight(0xffffff, 0.45);
fill.position.set(-5, 3, -4);
scene.add(fill);

// Flat ground (y = 0) with a light 1 m checker grid for motion feedback.
function makeGroundTexture() {
  const size = 512;
  const cell = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  for (let y = 0; y < size; y += cell) {
    for (let x = 0; x < size; x += cell) {
      const even = ((x / cell + y / cell) & 1) === 0;
      ctx.fillStyle = even ? '#c9b791' : '#bfac86';
      ctx.fillRect(x, y, cell, cell);
    }
  }
  ctx.strokeStyle = 'rgba(120,100,70,0.35)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= size; i += cell) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(size, i);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(30, 30);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  return tex;
}
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(60, 60),
  new THREE.MeshStandardMaterial({
    map: makeGroundTexture(),
    roughness: 0.95,
    metalness: 0
  })
);
ground.rotation.x = -Math.PI / 2;
ground.position.y = 0;
ground.name = 'ground';
scene.add(ground);

// ---- controller + flat-ground collision stub + bridge adapter -------------
function createFlatCollision() {
  const result = {
    ok: true,
    reason: null,
    blocked: false,
    position: { x: 0, y: 0, z: 0 },
    groundY: 0,
    degraded: false,
    degradedReason: null
  };
  return {
    resolveMove(prev, proposed) {
      result.ok = true;
      result.reason = null;
      result.blocked = false;
      result.position.x = proposed.x;
      result.position.y = proposed.y < 0 ? 0 : proposed.y;
      result.position.z = proposed.z;
      result.groundY = 0;
      result.degraded = false;
      result.degradedReason = null;
      return result;
    },
    groundHeightAt() {
      return 0;
    }
  };
}

if (!SanaaPlayerController || !SanaaBridgeAdapter || !SanaaCharacter) {
  state.error = 'تعذر تحميل ملفات المتحكم (dev/js)';
}

let controller = null;
let adapter = null;
if (SanaaPlayerController && SanaaBridgeAdapter && SanaaCharacter) {
  adapter = SanaaBridgeAdapter.createBridgeAdapter({
    collision: createFlatCollision()
  });
  controller = SanaaPlayerController.createPlayerController({
    resolveMove: adapter.resolveMove,
    groundHeightAt: adapter.groundHeightAt,
    spawn: { x: 0, y: 0, z: 0 },
    safePosition: { x: 0, y: 0, z: 0 },
    facingYaw: 0
  });
}

// ---- camera (simple chase behind the character) ---------------------------
const cameraState = {
  yaw: 0,
  position: new THREE.Vector3(0, ASSET_CONFIG.followHeight, ASSET_CONFIG.followDistance),
  view: 'follow',
  fov: 45
};

const CLOSE_VIEWS = {
  hem: { target: [0, 0.24, 0], offset: [0.55, 0.34, -0.95], fov: 30 },
  hemSide: { target: [0, 0.24, 0], offset: [0.95, 0.30, -0.15], fov: 30 },
  neck: { target: [0, 1.36, 0], offset: [0.42, 1.42, -0.70], fov: 26 },
  shoulders: { target: [0, 1.38, 0], offset: [0.58, 1.55, -0.78], fov: 28 },
  upperBack: { target: [0, 1.38, 0], offset: [0.50, 1.55, 0.85], fov: 28 }
};

function localToWorldOffset(out, yaw, lx, ly, lz) {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  // wrapper.rotation.y = -yaw
  out.set(lx * cos - lz * sin, ly, lx * sin + lz * cos);
  return out;
}

const _camTarget = new THREE.Vector3();
const _camDesired = new THREE.Vector3();
const _camTmp = new THREE.Vector3();

function shortestAngle(a) {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
}

function updateCamera(dt, pos) {
  const view = cameraState.view;
  if (view !== 'follow') {
    const def = CLOSE_VIEWS[view];
    if (!def) return;
    const yaw = state.facingYaw;
    localToWorldOffset(_camTmp, yaw, def.offset[0], def.offset[1], def.offset[2]);
    camera.position.set(pos.x + _camTmp.x, pos.y + _camTmp.y, pos.z + _camTmp.z);
    localToWorldOffset(_camTmp, yaw, def.target[0], def.target[1], def.target[2]);
    camera.lookAt(pos.x + _camTmp.x, pos.y + _camTmp.y, pos.z + _camTmp.z);
    if (camera.fov !== def.fov) {
      camera.fov = def.fov;
      camera.updateProjectionMatrix();
    }
    return;
  }
  if (camera.fov !== 45) {
    camera.fov = 45;
    camera.updateProjectionMatrix();
  }
  const step = typeof dt === 'number' && dt > 0 ? dt : 1 / 60;
  const yawDiff = shortestAngle(state.facingYaw - cameraState.yaw);
  cameraState.yaw += yawDiff * (1 - Math.exp(-5 * step));
  const fx = Math.sin(cameraState.yaw);
  const fz = -Math.cos(cameraState.yaw);
  _camTarget.set(pos.x, pos.y + ASSET_CONFIG.followTargetHeight, pos.z);
  _camDesired.set(
    _camTarget.x - fx * ASSET_CONFIG.followDistance,
    pos.y + ASSET_CONFIG.followHeight,
    _camTarget.z - fz * ASSET_CONFIG.followDistance
  );
  const alpha = 1 - Math.exp(-9 * step);
  cameraState.position.lerp(_camDesired, alpha);
  camera.position.copy(cameraState.position);
  camera.lookAt(_camTarget);
}

// ---- simulation step --------------------------------------------------------
function angleFromStepResult(result) {
  if (!result || !result.ok || !(result.moved > 1e-9)) return null;
  const dx = result.position.x - result.previousPosition.x;
  const dz = result.position.z - result.previousPosition.z;
  const horizontal = Math.hypot(dx, dz);
  if (horizontal <= 1e-9) return null;
  return Math.atan2(dx, -dz);
}

function stepSim(dt) {
  if (!controller || !state.visual) return null;
  const input = activeInput();
  const result = controller.step(dt, input);
  const turned = angleFromStepResult(result);
  if (turned !== null) state.facingYaw = turned;
  state.lastResult = result;
  state.lastAnimation = result.animation;

  const dx = result.position.x - result.previousPosition.x;
  const dz = result.position.z - result.previousPosition.z;
  const dtUsed = result.dtUsed > 0 ? result.dtUsed : dt;
  state.lastSpeed = Math.sqrt(dx * dx + dz * dz) / dtUsed;

  state.visual.sync(result, state.facingYaw, dt);
  updateCamera(dt, result.position);
  if (state.npcCast) state.npcCast.update(dt, camera);
  state.simTime += dt;

  // Physical jump is a single-frame trigger; test input stays as set.
  if (!testInput && physical.jump) physical.jump = false;

  renderer.render(scene, camera);
  updateHud(result, dt);
  return result;
}

// ---- HUD --------------------------------------------------------------------
const hudState = { lastUpdate: 0 };
function updateHud(result, dt) {
  // FPS over a rolling ~0.5 s window.
  const now = performance.now();
  state.frames += 1;
  if (!state.fpsWindowStart) state.fpsWindowStart = now;
  const elapsed = now - state.fpsWindowStart;
  if (elapsed >= 500) {
    state.fps = Math.round((state.frames * 1000) / elapsed);
    state.frames = 0;
    state.fpsWindowStart = now;
  }
  if (now - hudState.lastUpdate < 120 && result) return;
  hudState.lastUpdate = now;
  if (!result) return;
  const stats = state.visual ? state.visual.getStats() : null;
  dom.hudState.textContent = result.animation + ' · ' + result.groundState;
  dom.hudSpeed.textContent = state.lastSpeed.toFixed(2);
  dom.hudYaw.textContent = (((state.facingYaw * 180) / Math.PI + 360) % 360).toFixed(0) + '°';
  dom.hudClip.textContent = stats ? String(stats.activeClip) : '-';
  dom.hudFps.textContent = String(state.fps);
  dom.hudDraws.textContent = String(renderer.info.render.calls);
  if (dom.hudNpc) {
    dom.hudNpc.textContent = state.npcCast
      ? (state.npcCast.isVisible() ? String(state.npcCast.getStats().count) : 'off')
      : '-';
  }
}

// ---- loading ------------------------------------------------------------------
function showOverlay(text) {
  dom.overlayText.textContent = text;
  dom.overlay.style.display = 'flex';
}
function hideOverlay() {
  dom.overlay.style.display = 'none';
}

function fail(message) {
  state.error = message;
  state.consoleErrors.push(message);
  showOverlay(message);
  console.error('[trial] ' + message);
}

async function onLoaded(gltf) {
  try {
    const npcModule = await import(NPC_CAST_MODULE);
    const visual = createPlayerVisual({
      THREE,
      gltf,
      config: ASSET_CONFIG,
      descriptor: SanaaCharacter.CHARACTER_DESCRIPTOR
    });
    state.visual = visual;
    scene.add(visual.root);

    // Initial placement from the controller spawn state (yaw 0, origin).
    const initialResult = {
      ok: true,
      position: controller.getState().position,
      previousPosition: { x: 0, y: 0, z: 0 },
      grounded: true,
      groundState: 'grounded',
      animation: 'idle',
      moved: 0
    };
    visual.sync(initialResult, 0, 0);

    const bindBounds = visual.measureBindBounds();
    const glStats = renderer.getContext();
    const debugExt = glStats.getExtension('WEBGL_debug_renderer_info');
    const visualStats = visual.getStats();

    state.info = {
      threeRevision: THREE.REVISION,
      webgl2: renderer.capabilities.isWebGL2,
      glRenderer: debugExt
        ? glStats.getParameter(debugExt.UNMASKED_RENDERER_WEBGL)
        : glStats.getParameter(glStats.RENDERER),
      glVersion: glStats.getParameter(glStats.VERSION),
      devicePixelRatio: window.devicePixelRatio,
      usedPixelRatio: renderer.getPixelRatio(),
      canvas: [renderer.domElement.width, renderer.domElement.height],
      glbPath: ASSET_CONFIG.glbPath,
      bindBounds,
      visual: visualStats,
      descriptor: {
        id: SanaaCharacter.CHARACTER_DESCRIPTOR.id,
        heightUnits: SanaaCharacter.CHARACTER_DESCRIPTOR.proportions.heightUnits,
        capsuleRadius: SanaaCharacter.CHARACTER_DESCRIPTOR.proportions.capsuleRadiusUnits
      },
      controller: {
        maxDt: SanaaPlayerController.MAX_DT_SECONDS,
        walkSpeed: 4.5,
        runSpeed: 9,
        jumpVelocity: 8.5,
        gravity: 24
      }
    };
    // Viewer-side metallic protection for the player materials.
    state.materialProtection = npcModule.applyMaterialProtection(THREE, visual.root, 0.6);

    // Trial-only NPC cast (pass 3 files, used exactly as delivered).
    // cameraStart tells the lazy module which LOD each NPC draws at spawn
    // (the spawn camera sits at cameraState.position = (0, height, distance)).
    if (USE_NPCS && Array.isArray(ASSET_CONFIG.npcCast) && ASSET_CONFIG.npcCast.length) {
      showOverlay('جارٍ تحميل الشخصيات… 0/' + ASSET_CONFIG.npcCast.length * 3);
      state.npcCast = await npcModule.createNpcCast({
        THREE,
        loader,
        entries: ASSET_CONFIG.npcCast,
        lodDistances: ASSET_CONFIG.npcLodDistances,
        cameraStart: { x: cameraState.position.x, z: cameraState.position.z },
        onProgress: (done, total) => {
          dom.overlayText.textContent = 'جارٍ تحميل الشخصيات… ' + done + '/' + total;
        }
      });
      scene.add(state.npcCast.root);
      state.info.npcs = state.npcCast.getStats();
      state.info.materialProtection = state.materialProtection;
      if (dom.btnNpc) dom.btnNpc.classList.add('active');
    }

    state.ready = true;
    window.__trial.ready = true;
    window.__trial.info = state.info;
    hideOverlay();
    updateCamera(1 / 60, initialResult.position);
    renderer.render(scene, camera);
    updateHud(initialResult, 1 / 60);
    if (!SIM_MODE) startLoop();
  } catch (error) {
    fail('فشل إعداد الشخصية: ' + (error && error.message ? error.message : String(error)));
    window.__trial.ready = true;
  }
}

const loader = new GLTFLoader();
if (!state.error) {
  showOverlay('جارٍ تحميل الشخصية… 0%');
  loader.load(
    ASSET_CONFIG.glbPath,
    onLoaded,
    (event) => {
      if (event && event.total > 0) {
        const pct = Math.min(100, Math.round((event.loaded / event.total) * 100));
        dom.overlayText.textContent = 'جارٍ تحميل الشخصية… ' + pct + '%';
      }
    },
    (error) => {
      fail('تعذر تحميل ملف GLB: ' + (error && error.message ? error.message : String(error)));
    }
  );
} else {
  showOverlay(state.error);
}

// ---- keyboard + touch input ---------------------------------------------------
const KEY_FORWARD = ['KeyW', 'ArrowUp'];
const KEY_BACK = ['KeyS', 'ArrowDown'];
const KEY_LEFT = ['KeyA', 'ArrowLeft'];
const KEY_RIGHT = ['KeyD', 'ArrowRight'];
const KEY_RUN = ['ShiftLeft', 'ShiftRight'];
const keys = new Set();

function syncKeysToPhysical() {
  if (testInput) return;
  physical.forward = KEY_FORWARD.some((k) => keys.has(k));
  physical.back = KEY_BACK.some((k) => keys.has(k));
  physical.left = KEY_LEFT.some((k) => keys.has(k));
  physical.right = KEY_RIGHT.some((k) => keys.has(k));
  physical.run = physicalRunToggle || KEY_RUN.some((k) => keys.has(k));
}

window.addEventListener('keydown', (event) => {
  if (event.repeat) return;
  keys.add(event.code);
  if (event.code === 'Space') {
    physical.jump = true;
    event.preventDefault();
  }
  if (
    KEY_FORWARD.includes(event.code) ||
    KEY_BACK.includes(event.code) ||
    KEY_LEFT.includes(event.code) ||
    KEY_RIGHT.includes(event.code)
  ) {
    event.preventDefault();
  }
  syncKeysToPhysical();
});
window.addEventListener('keyup', (event) => {
  keys.delete(event.code);
  syncKeysToPhysical();
});
window.addEventListener('blur', () => {
  keys.clear();
  physical.jump = false;
  syncKeysToPhysical();
});

const touchState = { forward: false, back: false, left: false, right: false, jump: false };
function refreshTouchInput() {
  if (testInput) return;
  physical.forward = touchState.forward || KEY_FORWARD.some((k) => keys.has(k));
  physical.back = touchState.back || KEY_BACK.some((k) => keys.has(k));
  physical.left = touchState.left || KEY_LEFT.some((k) => keys.has(k));
  physical.right = touchState.right || KEY_RIGHT.some((k) => keys.has(k));
  physical.run = physicalRunToggle || KEY_RUN.some((k) => keys.has(k));
}

for (const button of document.querySelectorAll('[data-input]')) {
  const name = button.getAttribute('data-input');
  const isRun = name === 'run';
  const setActive = (on) => button.classList.toggle('active', on);
  button.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    try {
      button.setPointerCapture(event.pointerId);
    } catch (error) {
      void error;
    }
    if (isRun) {
      physicalRunToggle = !physicalRunToggle;
      setActive(physicalRunToggle);
    } else if (name === 'jump') {
      physical.jump = true;
      setActive(true);
    } else {
      touchState[name] = true;
      setActive(true);
    }
    refreshTouchInput();
  });
  const release = () => {
    if (isRun) return; // toggle stays until next tap
    if (name === 'jump') {
      setActive(false);
      return;
    }
    touchState[name] = false;
    setActive(false);
    refreshTouchInput();
  };
  button.addEventListener('pointerup', release);
  button.addEventListener('pointercancel', release);
  button.addEventListener('lostpointercapture', release);
  button.addEventListener('contextmenu', (event) => event.preventDefault());
}

if (dom.btnNpc) {
  dom.btnNpc.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    if (!state.npcCast) return;
    const visible = state.npcCast.setVisible(!state.npcCast.isVisible());
    dom.btnNpc.classList.toggle('active', visible);
    if (state.ready) renderer.render(scene, camera);
  });
  dom.btnNpc.addEventListener('contextmenu', (event) => event.preventDefault());
}

// ---- main loop ------------------------------------------------------------------
function startLoop() {
  if (state.rafId) return;
  state.lastFrameTime = performance.now();
  const frame = (now) => {
    if (state.simMode) {
      state.rafId = 0;
      return;
    }
    const rawDt = (now - state.lastFrameTime) / 1000;
    state.lastFrameTime = now;
    const dt = Math.max(0, Math.min(0.05, rawDt));
    if (dt > 0) stepSim(dt);
    state.rafId = requestAnimationFrame(frame);
  };
  state.rafId = requestAnimationFrame(frame);
}

function stopLoop() {
  if (state.rafId) cancelAnimationFrame(state.rafId);
  state.rafId = 0;
}

window.addEventListener('resize', () => {
  const w = window.innerWidth;
  const h = Math.max(1, window.innerHeight);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
  if (state.ready) renderer.render(scene, camera);
});

// ---- test / diagnostics API -------------------------------------------------------
function sha256Hex(buffer) {
  return crypto.subtle.digest('SHA-256', buffer).then((digest) =>
    Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
  );
}

function cloneResult(result) {
  if (!result) return null;
  return {
    ok: result.ok,
    reason: result.reason,
    position: { x: result.position.x, y: result.position.y, z: result.position.z },
    previousPosition: {
      x: result.previousPosition.x,
      y: result.previousPosition.y,
      z: result.previousPosition.z
    },
    grounded: result.grounded,
    groundKnown: result.groundKnown,
    groundState: result.groundState,
    animation: result.animation,
    degraded: result.degraded,
    degradedReason: result.degradedReason,
    dtUsed: result.dtUsed,
    dtClamped: result.dtClamped,
    moved: result.moved
  };
}

window.__trial = {
  ready: false,
  error: null,
  info: null,
  config: ASSET_CONFIG,
  state,

  setInput(partial) {
    if (!testInput) {
      testInput = { forward: false, back: false, left: false, right: false, run: false, jump: false };
    }
    if (partial && typeof partial === 'object') {
      for (const key of ['forward', 'back', 'left', 'right', 'run', 'jump']) {
        if (Object.prototype.hasOwnProperty.call(partial, key)) {
          testInput[key] = partial[key] === true;
        }
      }
    }
    return { ...testInput };
  },
  clearInput() {
    testInput = null;
  },
  step(dt) {
    if (!state.ready || !controller) return null;
    const result = stepSim(typeof dt === 'number' ? dt : 1 / 60);
    return cloneResult(result);
  },
  setSimMode(enabled) {
    state.simMode = Boolean(enabled);
    if (state.simMode) stopLoop();
    else if (state.ready) startLoop();
  },
  getFps() {
    return state.fps;
  },
  getSnapshot() {
    const visualStats = state.visual ? state.visual.getStats() : null;
    return {
      simTime: state.simTime,
      position: controller ? controller.getState().position : null,
      facingYaw: state.facingYaw,
      lastAnimation: state.lastAnimation,
      speed: state.lastSpeed,
      fps: state.fps,
      drawCalls: renderer.info.render.calls,
      trianglesRendered: renderer.info.render.triangles,
      visual: visualStats,
      clips: state.visual ? state.visual.getClipState() : null,
      lastResult: cloneResult(state.lastResult)
    };
  },
  getClipState() {
    return state.visual ? state.visual.getClipState() : null;
  },
  setNpcs(visible) {
    if (!state.npcCast) return null;
    const v = state.npcCast.setVisible(visible);
    if (dom.btnNpc) dom.btnNpc.classList.toggle('active', v);
    if (state.ready) renderer.render(scene, camera);
    return { visible: v };
  },
  setNpcLodOverride(level) {
    if (!state.npcCast) return null;
    const v = state.npcCast.setLodOverride(level === null || level === undefined ? null : Number(level));
    if (state.ready) renderer.render(scene, camera);
    return { lodOverride: v };
  },
  getStats() {
    return {
      visual: state.visual ? state.visual.getStats() : null,
      npcs: state.npcCast ? state.npcCast.getStats() : null,
      info: state.info,
      render: {
        calls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        points: renderer.info.render.points,
        lines: renderer.info.render.lines,
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures
      }
    };
  },
  debugPose(clip, time) {
    if (!state.visual) return null;
    state.visual.debugPose(clip, time);
    if (state.lastResult) {
      updateCamera(0, state.lastResult.position);
    }
    renderer.render(scene, camera);
    return state.visual.getClipState();
  },
  setCameraView(name) {
    if (name !== 'follow' && !CLOSE_VIEWS[name]) throw new Error('unknown camera view: ' + name);
    cameraState.view = name;
    if (state.lastResult) updateCamera(0, state.lastResult.position);
    if (state.ready) renderer.render(scene, camera);
    return name;
  },
  resetPose(x = 0, z = 0) {
    if (!controller) return null;
    controller.spawn({ x, y: 0, z });
    controller.setFacingYaw(0);
    state.facingYaw = 0;
    cameraState.yaw = 0;
    cameraState.position.set(x, ASSET_CONFIG.followHeight, z + ASSET_CONFIG.followDistance);
    const result = stepSim(0.000001);
    return cloneResult(result);
  },
  measureBindBounds() {
    return state.visual ? state.visual.measureBindBounds() : null;
  },
  measureSkinnedBounds() {
    return state.visual ? state.visual.measureSkinnedBounds() : null;
  },
  measureFootContact() {
    return state.visual ? state.visual.measureFootContact() : null;
  },
  async hashLoadedGlb() {
    const response = await fetch(ASSET_CONFIG.glbPath, { cache: 'no-store' });
    const buffer = await response.arrayBuffer();
    const hash = await sha256Hex(buffer);
    return { bytes: buffer.byteLength, sha256: hash, status: response.status };
  },
  captureDataURL(mime, quality) {
    if (!state.ready || !state.visual) return null;
    renderer.render(scene, camera);
    return renderer.domElement.toDataURL(mime || 'image/jpeg', quality || 0.9);
  }
};

if (state.simMode) showOverlay('وضع الاختبار — بلا حلقة إطارات');
