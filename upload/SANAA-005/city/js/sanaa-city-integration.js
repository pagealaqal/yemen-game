'use strict';

/*
 * SANAA-005 — city integration layer (wiring only).
 *
 * Wires, inside the existing WebGL2 city page:
 *   - the SANAA-004 bridge (sanaa-004-bridge.js, byte-identical copy of
 *     SANAA-004/dev/js/sanaa-bridge.js) built from the city's own data
 *     (recorded obstacle AABBs + ground/channel/overpass surfaces + bounds);
 *   - the closed modules (P1.4a collision + SANAA-003 character, controller,
 *     bridge adapter), loaded unmodified from js/vendor/;
 *   - the approved v8 player GLB through the trial visual adapter
 *     (sanaa-player-visual.js) and the eight SANAA-006 Yemeni NPCs through
 *     the cast module (single GLB per active character; legacy LOD support
 *     remains for older configurations, but their assets are not active);
 *   - a render layer for the skinned characters that draws into the SAME
 *     WebGL2 context during the engine's existing `draw` hook, using the
 *     engine's own camera matrices (the city engine is NOT replaced).
 *
 * This file does no city geometry or lighting changes; it reads the engine
 * state through the page's existing SANAA bridge v1 (window.SANAA) hooks
 * (update / draw / input / camera) plus the [SANAA-005-PATCH] box export.
 */

import * as THREE from 'three';
import { GLTFLoader } from './loaders/GLTFLoader.js';
import { ASSET_CONFIG } from './sanaa-asset-config.js';
import { createPlayerVisual } from './sanaa-player-visual.js';
import { applyMaterialProtection, createNpcCast } from './sanaa-npc-cast-lazy.js';
import { createVehicleCast, VEHICLE_MODEL_MAP } from './sanaa-vehicle-cast.js';

const SanaaBridgeModule = globalThis.SanaaBridge;
const SanaaCollisionModule = globalThis.SanaaCollision;
const SanaaCharacterModule = globalThis.SanaaCharacter;
const SanaaBridgeAdapterModule = globalThis.SanaaBridgeAdapter;
const SanaaPlayerControllerModule = globalThis.SanaaPlayerController;

const S = {
  ready: false,
  error: null,
  errors: [],
  consoleErrors: [],
  info: null,
  bridge: null,
  controller: null,
  visual: null,
  npcCast: null,
  vehicleCast: null,
  vehicleCastError: null,
  renderer: null,
  camera: null,
  scene: null,
  gl: null,
  canvas: null,
  autoStep: true,
  testInput: null,
  physical: {
    forward: false,
    back: false,
    left: false,
    right: false,
    run: false,
    jump: false
  },
  jumpPulse: false,
  camYaw: 0,
  camPitch: 0.19,
  camDist: 5.6,
  camTarget: [0, 1.2, 0],
  facingYaw: 0,
  spawn: null,
  lastResult: null,
  lastSnapshot: null,
  frames: 0,
  drawCalls: 0,
  fps: 0,
  fpsFrames: 0,
  fpsStart: 0,
  npcCamera: { position: { x: 0, y: 2, z: 6 } },
  dragging: null,
  stick: { active: false, pointerId: null, x: 0, y: 0, mag: 0 },
  worldSummary: null,
  viewport: null,
  perf: {
    bridge: [],
    sim: [],
    render: [],
    firstFrameMs: null,
    lastBridgeMs: 0,
    lastSimMs: 0,
    lastRenderMs: 0,
    lastTriangles: 0,
    maxSamples: 300
  }
};

const PERF_MODE = (() => {
  try {
    return new URLSearchParams(location.search).get('perf') === '1';
  } catch (_) { return false; }
})();

// On-screen controls (Pachat #1453/#1454/#1460: owner-chosen layout — analogue
// stick on the left, «جري» and «قفز» on the right; the arrow D-pad is gone).
// The stick moves the player relative to the camera yaw and turns the facing
// at most STICK_TURN_RATE rad/s (same behaviour as the hosted build #1475).
const STICK_DEADZONE = 0.2;
const STICK_TURN_RATE = 12; // rad/s

function pushPerfSample(list, value) {
  list.push(value);
  if (list.length > S.perf.maxSamples) list.shift();
}

function perfStats(list) {
  if (!list.length) return { samples: 0, mean: null, p50: null, p95: null, min: null, max: null };
  const a = list.slice().sort((x, y) => x - y);
  const sum = a.reduce((x, y) => x + y, 0);
  const q = (f) => a[Math.min(a.length - 1, Math.max(0, Math.ceil(f * a.length) - 1))];
  return {
    samples: a.length,
    mean: Number((sum / a.length).toFixed(4)),
    p50: Number(q(0.5).toFixed(4)),
    p95: Number(q(0.95).toFixed(4)),
    min: Number(a[0].toFixed(4)),
    max: Number(a[a.length - 1].toFixed(4))
  };
}

function glbResources() {
  let files = 0;
  let bytes = 0;
  try {
    const entries = performance.getEntriesByType ? performance.getEntriesByType('resource') : [];
    for (const e of entries) {
      if (!/\.glb(\?|$)/.test(e.name)) continue;
      files += 1;
      bytes += e.encodedBodySize || e.transferSize || 0;
    }
  } catch (_) {}
  return { glbFiles: files, glbBytes: bytes };
}

function perfSnapshot() {
  const npc = S.npcCast ? S.npcCast.getStats() : null;
  const vehicles = S.vehicleCast ? S.vehicleCast.getStats() : null;
  const pl = S.visual ? S.visual.getStats() : null;
  const glbs = glbResources();
  return {
    version: 1,
    perfMode: PERF_MODE,
    frames: S.frames,
    fps: S.fps,
    firstFrameMs: S.perf.firstFrameMs,
    bridgeMs: perfStats(S.perf.bridge),
    simMs: perfStats(S.perf.sim),
    renderMs: perfStats(S.perf.render),
    drawCalls: S.drawCalls,
    triangles: S.perf.lastTriangles,
    canvas: S.canvas ? [S.canvas.width, S.canvas.height] : null,
    bridgeQueries: S.bridge ? S.bridge.getStats() : null,
    assets: {
      glbFiles: glbs.glbFiles,
      glbBytes: glbs.glbBytes,
      npcLevelsLoaded: npc ? npc.loadedLevels : 0,
      npcLevelsTotal: npc ? npc.count * npc.lodsPerNpc : 0,
      vehicleModelsLoaded: vehicles ? vehicles.sourceModelsLoaded : 0,
      activeVehicleInstances: vehicles ? vehicles.activeInstances : 0
    },
    npcs: npc ? {
      count: npc.count,
      visibleTriangles: npc.visibleTriangles,
      loadedLevels: npc.loadedLevels,
      pendingLoads: npc.pendingLoads,
      failedLevels: npc.failedLevels,
      lods: (npc.perNpc || []).map((x) => x.lod)
    } : null,
    vehicles,
    player: pl ? {
      triangles: pl.triangles,
      vertices: pl.vertices,
      activeClip: pl.activeClip,
      wrapperPosition: pl.wrapperPosition
    } : null,
    note: 'Character render pass + bridge/controller/sim samples (last 300 frames). City pass timing is the engine its own; fps is device/software dependent.'
  };
}

function updatePerfPanel() {
  if (!S.perfPanel) return;
  const p = perfSnapshot();
  S.perfPanel.innerHTML =
    '<b>perf</b> fps ' + p.fps + ' · frames ' + p.frames +
    '<br>first frame ' + (p.firstFrameMs === null ? '-' : Math.round(p.firstFrameMs) + ' ms') +
    '<br>bridge ' + (p.bridgeMs.mean === null ? '-' : p.bridgeMs.mean + ' ms (p95 ' + p.bridgeMs.p95 + ')') +
    '<br>render ' + (p.renderMs.mean === null ? '-' : p.renderMs.mean + ' ms') +
    ' · draws ' + p.drawCalls + ' · tris ' + p.triangles +
    '<br>GLB ' + p.assets.glbFiles + ' files / ' + (p.assets.glbBytes / 1048576).toFixed(1) + ' MB' +
    ' · LOD ' + (p.npcs ? p.npcs.loadedLevels + '/' + p.assets.npcLevelsTotal : '-') +
    ' · مركبات ' + p.assets.vehicleModelsLoaded + '/10';
}

function fail(message, error) {
  S.error = message;
  S.errors.push(message);
  console.error('[SANAA-005] ' + message, error || '');
}

function copyResult(result) {
  if (!result) return null;
  return {
    ok: result.ok,
    reason: result.reason,
    position: {
      x: result.position.x,
      y: result.position.y,
      z: result.position.z
    },
    previousPosition: {
      x: result.previousPosition.x,
      y: result.previousPosition.y,
      z: result.previousPosition.z
    },
    grounded: result.grounded,
    groundState: result.groundState,
    animation: result.animation,
    moved: result.moved,
    dtUsed: result.dtUsed
  };
}

// ---------------------------------------------------------------------------
// World data for the SANAA-004 bridge, built from the city's own geometry.
// ---------------------------------------------------------------------------

function bridgeDeckYAt(br, x) {
  const dx = Math.abs(x - br.x);
  if (dx <= br.flatHalf) return br.deckY;
  if (dx >= br.halfSpan) return 0.06;
  const t = (dx - br.flatHalf) / (br.halfSpan - br.flatHalf);
  return 0.06 + (br.deckY - 0.06) * (0.5 + 0.5 * Math.cos(t * Math.PI));
}

function buildWorldData(SANAA, boxes) {
  const bounds = Object.assign({}, SanaaBridgeModule.DEFAULT_BOUNDS);
  const surfaces = [];
  const pushFloor = (minX, maxX, minZ, maxZ, y) => {
    if (!(maxX > minX) || !(maxZ > minZ)) return;
    surfaces.push({ type: 'floor', minX, maxX, minZ, maxZ, y });
  };
  const pushRampX = (minX, maxX, minZ, maxZ, y0, y1) => {
    if (!(maxX > minX) || !(maxZ > minZ)) return;
    surfaces.push({ type: 'ramp', axis: 'x', minX, maxX, minZ, maxZ, y0, y1 });
  };

  const saila = SANAA.world.getSaila();
  const bridges = SANAA.world.getBridges();
  const sx0 = saila.x - saila.halfWidth;
  const sx1 = saila.x + saila.halfWidth;
  const bandL = saila.x - saila.halfWidth - 1.5;
  const bandR = saila.x + saila.halfWidth + 1.5;

  // Ground floor (0.06 m in the engine) outside the Al-Saila channel band.
  pushFloor(bounds.minX, bandL, bounds.minZ, bounds.maxZ, 0.06);
  pushFloor(bandR, bounds.maxX, bounds.minZ, bounds.maxZ, 0.06);
  // Channel-edge strips (0.08 m in the engine groundHeightAt).
  pushFloor(bandL, sx0, bounds.minZ, bounds.maxZ, 0.08);
  pushFloor(sx1, bandR, bounds.minZ, bounds.maxZ, 0.08);
  // Channel band outside the channel extent (0.08 m).
  if (saila.zMin > bounds.minZ) pushFloor(sx0, sx1, bounds.minZ, saila.zMin, 0.08);
  if (saila.zMax < bounds.maxZ) pushFloor(sx0, sx1, saila.zMax, bounds.maxZ, 0.08);
  // Sunken floodway channel floor (negative depth, engine SAILA_DEPTH).
  pushFloor(sx0, sx1, saila.zMin, saila.zMax, saila.depth);

  for (const br of bridges) {
    if (!br || typeof br !== 'object') continue;
    if (br.type === 'saila') {
      pushFloor(br.x - br.halfSpan, br.x + br.halfSpan, br.z - br.halfW, br.z + br.halfW, br.deckY);
      continue;
    }
    if (br.type !== 'overpass') continue;
    // Flat deck (engine deck Y + 0.04 road surface) and 8-segment ramps each side.
    pushFloor(br.x - br.flatHalf, br.x + br.flatHalf, br.z - br.halfW, br.z + br.halfW, br.deckY + 0.04);
    const SEG = 8;
    const span = br.halfSpan - br.flatHalf;
    for (let k = 0; k < SEG; k += 1) {
      const la = br.x - br.halfSpan + span * (k / SEG);
      const lb = br.x - br.halfSpan + span * ((k + 1) / SEG);
      pushRampX(la, lb, br.z - br.halfW, br.z + br.halfW, bridgeDeckYAt(br, la) + 0.04, bridgeDeckYAt(br, lb) + 0.04);
      const ra = br.x + br.flatHalf + span * (k / SEG);
      const rb = br.x + br.flatHalf + span * ((k + 1) / SEG);
      pushRampX(ra, rb, br.z - br.halfW, br.z + br.halfW, bridgeDeckYAt(br, ra) + 0.04, bridgeDeckYAt(br, rb) + 0.04);
    }
  }

  const obstacles = [];
  const b = Array.isArray(boxes) ? boxes : [];
  for (let i = 0; i < b.length; i += 1) {
    const x = b[i];
    if (!x) continue;
    if (!(x.maxX > x.minX) || !(x.maxZ > x.minZ) || !(x.maxY > x.minY)) continue;
    if (x.maxX < bounds.minX || x.minX > bounds.maxX || x.maxZ < bounds.minZ || x.minZ > bounds.maxZ) continue;
    obstacles.push({
      kind: 'city',
      minX: x.minX,
      maxX: x.maxX,
      minZ: x.minZ,
      maxZ: x.maxZ,
      minY: x.minY,
      maxY: x.maxY
    });
  }

  // Spawn candidates: the pedestrian Bab Al-Yemen / Souq Al-Milh spine first.
  const spawns = [];
  for (let z = 44; z <= 62; z += 1) {
    for (const x of [0, 1.5, -1.5, 3, -3, 4.5, -4.5]) spawns.push({ x, z, yaw: 0 });
  }
  for (let z = 43; z >= 18; z -= 1) {
    for (const x of [0, 1.2, -1.2, 2.4, -2.4]) spawns.push({ x, z, yaw: Math.PI });
  }

  return { bounds, obstacles, surfaces, spawns, spawnYaw: 0 };
}

// ---------------------------------------------------------------------------
// NPC placement: reuse the approved trial cast offsets around the player's
// spawn, nudged onto valid ground and free of obstacles.
// ---------------------------------------------------------------------------

function placeNpcs(bridge, spawn) {
  const placed = [];
  const result = [];
  const baseEntries = ASSET_CONFIG.npcCast;
  const cos = Math.cos(spawn.yaw);
  const sin = Math.sin(spawn.yaw);
  // yaw 0 faces -Z: right = (cos, sin), forward = (sin, -cos)
  const toWorld = (ox, oz) => ({
    x: spawn.x + cos * ox + sin * (-oz),
    z: spawn.z + sin * ox + (-cos) * (-oz)
  });
  const valid = (x, z) => {
    const y = bridge.world.groundHeightAt(x, z, spawn.y);
    if (y === null || !Number.isFinite(y)) return null;
    if (Math.abs(y - spawn.y) > 0.6) return null;
    if (bridge.collision.isBlocked(x, z, y)) return null;
    for (const p of placed) {
      if (Math.hypot(p.x - x, p.z - z) < 1.25) return null;
    }
    return y;
  };

  for (let i = 0; i < baseEntries.length; i += 1) {
    const base = baseEntries[i];
    let found = null;
    // 1) the approved layout offset, 2) smaller offsets, 3) a spiral in front of the player
    // Keep the player's forward lane clear: push NPCs whose approved offset
    // sits almost on the centre line off to either side.
    const laneX = Math.abs(base.x) < 1.3 ? (base.x >= 0 ? 1.75 : -1.75) : base.x;
    const tries = [];
    for (const scale of [1, 0.8, 0.6, 0.45]) tries.push({ ox: laneX * scale, oz: base.z * scale });
    for (const t of tries) {
      const w = toWorld(t.ox, t.oz);
      const y = valid(w.x, w.z);
      if (y !== null) {
        found = { x: w.x, z: w.z, y };
        break;
      }
    }
    if (!found) {
      const startR = 3.0 + i * 0.9;
      for (let k = 0; k < 220 && !found; k += 1) {
        const r = startR + 0.45 * Math.floor(k / 12);
        const a = -Math.PI * 0.5 + ((k % 12) - 5.5) * 0.16 + (i % 3 - 1) * 0.05;
        const ox = Math.sin(a) * r * 0.6;
        const oz = -Math.cos(a) * r;
        const w = toWorld(ox, oz);
        const y = valid(w.x, w.z);
        if (y !== null) found = { x: w.x, z: w.z, y };
      }
    }
    const at = found || { x: spawn.x, z: spawn.z, y: spawn.y };
    placed.push({ x: at.x, z: at.z });
    result.push({
      stem: base.stem,
      file: base.file,
      name: base.name,
      x: at.x,
      z: at.z,
      y: at.y,
      yaw: (base.yaw || 0) + spawn.yaw,
      clip: base.clip || 'walk',
      phase: base.phase || 0
    });
  }
  return result;
}

// ---------------------------------------------------------------------------
// Input + HUD / touch controls (DOM added by this module, no page edits).
// ---------------------------------------------------------------------------

function installInput(SANAA) {
  const isKey = (e, codes, keys) => codes.includes(e.code) || keys.includes((e.key || '').toLowerCase());
  const setPhysical = (k, v) => {
    if (S.testInput) return;
    S.physical[k] = v;
  };
  SANAA.on('input', (ev) => {
    if (!ev || (ev.type !== 'keydown' && ev.type !== 'keyup' && ev.type !== 'pointerdown' &&
      ev.type !== 'pointermove' && ev.type !== 'pointerup' && ev.type !== 'pointercancel' &&
      ev.type !== 'wheel')) return;
    if (ev.type === 'keydown' || ev.type === 'keyup') {
      const down = ev.type === 'keydown';
      if (isKey(ev, ['KeyW', 'ArrowUp'], ['w', 'arrowup'])) setPhysical('forward', down);
      if (isKey(ev, ['KeyS', 'ArrowDown'], ['s', 'arrowdown'])) setPhysical('back', down);
      if (isKey(ev, ['KeyA', 'ArrowLeft'], ['a', 'arrowleft'])) setPhysical('left', down);
      if (isKey(ev, ['KeyD', 'ArrowRight'], ['d', 'arrowright'])) setPhysical('right', down);
      if (isKey(ev, ['ShiftLeft', 'ShiftRight'], ['shift'])) setPhysical('run', down);
      if (isKey(ev, ['Space'], [' '])) {
        if (down && !ev.repeat) S.jumpPulse = true;
        setPhysical('jump', down);
      }
      return;
    }
    // pointer: orbit the camera around the player (play mode captured pointer)
    if (ev.type === 'pointerdown') {
      S.dragging = { x: ev.x, y: ev.y };
    } else if (ev.type === 'pointermove') {
      if (!S.dragging) return;
      const dx = ev.x - S.dragging.x;
      const dy = ev.y - S.dragging.y;
      S.dragging.x = ev.x;
      S.dragging.y = ev.y;
      S.camYaw += dx * 0.006;
      S.camPitch = Math.max(0.08, Math.min(1.2, S.camPitch + dy * 0.003));
      if (S.controller) {
        S.facingYaw = S.camYaw;
        S.controller.setFacingYaw(S.camYaw);
      }
    } else if (ev.type === 'pointerup' || ev.type === 'pointercancel') {
      S.dragging = null;
    } else if (ev.type === 'wheel') {
      S.camDist = Math.max(3.5, Math.min(12, S.camDist + ev.deltaY * 0.01));
    }
  });
}

// The touch layer is anchored to the GAME FRAME (the canvas' container
// `#viewport-wrap`), never to the document. On a phone the document can be
// much taller than the canvas (hosted wrapper: frame 1995 px, canvas
// 342x560), and `position: fixed` on body then puts the pad far below the
// canvas off-screen — the owner's "المفاتيح لم تظهر لي" defect. The layer is
// a child of #viewport-wrap and is laid over the canvas box itself; it is
// re-measured whenever the canvas box changes.
function canvasBoxInWrap(canvas, wrap) {
  if (canvas.offsetParent === wrap || canvas.parentElement === wrap) {
    return {
      x: canvas.offsetLeft,
      y: canvas.offsetTop,
      w: canvas.offsetWidth || canvas.clientWidth,
      h: canvas.offsetHeight || canvas.clientHeight
    };
  }
  const cr = canvas.getBoundingClientRect();
  const wr = wrap.getBoundingClientRect();
  return { x: cr.left - wr.left, y: cr.top - wr.top, w: cr.width, h: cr.height };
}

function layoutHudLayer() {
  const layer = S.layer;
  if (!layer) return null;
  const canvas = S.canvas || document.getElementById('gl-canvas');
  const wrap = layer.parentElement || document.body;
  if (!canvas) return null;
  const box = canvasBoxInWrap(canvas, wrap);
  if (!(box.w > 0) || !(box.h > 0)) return null;
  layer.style.left = box.x + 'px';
  layer.style.top = box.y + 'px';
  layer.style.width = box.w + 'px';
  layer.style.height = box.h + 'px';
  if (S.perfPanel) {
    // keep the ?perf=1 panel just below the page header (the header wraps on
    // a phone, so its height is measured rather than guessed)
    const header = document.querySelector('.hud-header');
    const hr = header ? header.getBoundingClientRect() : null;
    const cr = canvas.getBoundingClientRect();
    const topPx = hr ? Math.max(8, Math.round(hr.bottom - cr.top + 6)) : 72;
    S.perfPanel.style.top = topPx + 'px';
  }
  return box;
}

function installHudLayer() {
  const wrap = document.getElementById('viewport-wrap') || document.body;
  const layer = document.createElement('div');
  layer.id = 'sanaa005-layer';
  wrap.appendChild(layer);
  S.layer = layer;
  layoutHudLayer();
  const sync = () => { layoutHudLayer(); };
  window.addEventListener('resize', sync);
  window.addEventListener('orientationchange', sync);
  window.addEventListener('scroll', sync, true);
  if (typeof ResizeObserver === 'function') {
    try {
      S.hudResizeObserver = new ResizeObserver(sync);
      const canvas = document.getElementById('gl-canvas');
      if (canvas) S.hudResizeObserver.observe(canvas);
      S.hudResizeObserver.observe(wrap);
    } catch (_) {}
  }
  S.hudSyncTimer = setInterval(sync, 1000);
  return layer;
}

function installHud() {
  const css = document.createElement('style');
  css.textContent = `
    #sanaa005-layer { position: absolute; left: 0; top: 0; width: 100%; height: 100%; z-index: 26;
      pointer-events: none; overflow: hidden; }
    #sanaa005-hud { position: absolute; left: 10px; bottom: calc(208px + env(safe-area-inset-bottom, 0px)); z-index: 25;
      font: 12px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans Arabic", sans-serif;
      color: #f2f5f8; background: rgba(16, 20, 26, 0.58); border-radius: 10px; padding: 7px 10px;
      pointer-events: none; direction: rtl; max-width: calc(100% - 200px); }
    #sanaa005-hud b { color: #ffcf5c; }
    @media (max-width: 600px) { #sanaa005-hud { display: none; } }
    #sanaa005-pad { position: absolute; inset: 0; z-index: 26; pointer-events: none; }
    #sanaa005-stick { position: absolute; left: 12px; bottom: calc(70px + env(safe-area-inset-bottom, 0px));
      width: 128px; height: 128px; border-radius: 50%; border: 1px solid rgba(255,255,255,0.24);
      background: rgba(16,20,26,0.32); pointer-events: auto; touch-action: none; -webkit-tap-highlight-color: transparent; }
    #sanaa005-stick.on { background: rgba(255, 207, 92, 0.16); }
    #sanaa005-stick-knob { position: absolute; left: 50%; top: 50%; width: 56px; height: 56px; margin: -28px 0 0 -28px;
      border-radius: 50%; background: rgba(242,245,248,0.38); border: 1px solid rgba(255,255,255,0.4);
      pointer-events: none; will-change: transform; }
    #sanaa005-actions { position: absolute; right: 10px; bottom: calc(70px + env(safe-area-inset-bottom, 0px));
      display: flex; gap: 8px; direction: ltr; pointer-events: none; }
    #sanaa005-actions button { pointer-events: auto; width: 76px; height: 76px; border-radius: 16px;
      border: 1px solid rgba(255,255,255,0.22); background: rgba(16,20,26,0.55); color: #f2f5f8;
      font: 600 15px/1 system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans Arabic", sans-serif;
      touch-action: none; -webkit-tap-highlight-color: transparent; }
    #sanaa005-actions button.on { background: rgba(255, 207, 92, 0.35); }
  `;
  document.head.appendChild(css);

  const layer = installHudLayer();

  if (PERF_MODE) {
    const css2 = document.createElement('style');
    css2.textContent = '#sanaa005-perf { position: absolute; top: 72px; left: 10px; z-index: 27; direction: ltr; text-align: left;'
      + ' font: 11px/1.55 ui-monospace, SFMono-Regular, Menlo, monospace; color: #f2f5f8; background: rgba(12, 16, 22, 0.72);'
      + ' border: 1px solid rgba(255,255,255,0.18); border-radius: 8px; padding: 6px 8px; pointer-events: none; white-space: nowrap; }';
    document.head.appendChild(css2);
    const panel = document.createElement('div');
    panel.id = 'sanaa005-perf';
    layer.appendChild(panel);
    S.perfPanel = panel;
    layoutHudLayer();
    setInterval(updatePerfPanel, 500);
  }

  const hud = document.createElement('div');
  hud.id = 'sanaa005-hud';
  hud.innerHTML = '<b>SANAA-005</b> · لاعب v8 + 10 شخصيات · WASD/الأسهم للحركة · Shift جري · Space قفز · اسحب للدوران';
  layer.appendChild(hud);
  S.hud = hud;

  const pad = document.createElement('div');
  pad.id = 'sanaa005-pad';

  // --- left: analogue stick (drag from the base centre; knob follows the finger) ---
  const stick = document.createElement('div');
  stick.id = 'sanaa005-stick';
  stick.dataset.key = 'stick';
  stick.setAttribute('role', 'application');
  stick.setAttribute('aria-label', 'عصا التحكم بالحركة');
  const knob = document.createElement('div');
  knob.id = 'sanaa005-stick-knob';
  stick.appendChild(knob);
  const setStickFromPointer = (e) => {
    const r = stick.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const travel = Math.max(1, r.width / 2 - 28); // keep the 56 px knob inside the base
    let dx = (e.clientX - cx) / travel;
    let dy = (e.clientY - cy) / travel;
    const len = Math.hypot(dx, dy);
    if (len > 1) { dx /= len; dy /= len; }
    S.stick.active = true;
    S.stick.x = dx;
    S.stick.y = dy;
    S.stick.mag = Math.min(1, len);
    knob.style.transform = 'translate(' + (dx * travel).toFixed(1) + 'px, ' + (dy * travel).toFixed(1) + 'px)';
  };
  const releaseStick = (e) => {
    if (e && e.pointerId !== undefined && S.stick.pointerId !== null && e.pointerId !== S.stick.pointerId) return;
    S.stick.active = false;
    S.stick.pointerId = null;
    S.stick.x = 0;
    S.stick.y = 0;
    S.stick.mag = 0;
    knob.style.transform = 'translate(0px, 0px)';
    stick.classList.remove('on');
  };
  stick.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    S.stick.pointerId = e.pointerId;
    stick.classList.add('on');
    setStickFromPointer(e);
    try { stick.setPointerCapture(e.pointerId); } catch (_) {}
  });
  stick.addEventListener('pointermove', (e) => {
    if (!S.stick.active || e.pointerId !== S.stick.pointerId) return;
    e.preventDefault();
    setStickFromPointer(e);
  });
  stick.addEventListener('pointerup', (e) => { e.preventDefault(); releaseStick(e); });
  stick.addEventListener('pointercancel', (e) => { releaseStick(e); });
  pad.appendChild(stick);

  // --- right: «جري» and «قفز» (76x76) ---
  const actions = document.createElement('div');
  actions.id = 'sanaa005-actions';
  const mkAction = (label, cls, key) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.dataset.key = key;
    b.id = 'sanaa005-' + key;
    if (cls) b.className = cls;
    b.setAttribute('aria-label', label);
    const down = (e) => {
      e.preventDefault();
      b.classList.add('on');
      if (key === 'jump') { S.jumpPulse = true; S.physical.jump = true; }
      else S.physical[key] = true;
      try { b.setPointerCapture(e.pointerId); } catch (_) {}
    };
    const up = (e) => {
      e.preventDefault();
      b.classList.remove('on');
      if (key === 'jump') S.physical.jump = false;
      else S.physical[key] = false;
    };
    b.addEventListener('pointerdown', down);
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    b.addEventListener('pointerleave', (e) => { if (e.buttons === 0) up(e); });
    actions.appendChild(b);
    return b;
  };
  mkAction('جري', 'run', 'run');
  mkAction('قفز', 'jump', 'jump');
  pad.appendChild(actions);

  layer.appendChild(pad);
  S.pad = pad;
}

// Analogue stick → facing yaw relative to the camera, at most STICK_TURN_RATE
// rad/s. Stick up = away from the camera, right = the player's right (the
// same axes the keyboard/arrow keys used with referenceYaw = camera yaw).
function applyStickFacing(dt) {
  const st = S.stick;
  if (!st || !st.active) return;
  const mag = Math.hypot(st.x, st.y);
  if (mag < STICK_DEADZONE) return;
  const target = S.camYaw + Math.atan2(st.x, -st.y);
  let diff = target - S.facingYaw;
  while (diff > Math.PI) diff -= 2 * Math.PI;
  while (diff < -Math.PI) diff += 2 * Math.PI;
  const step = STICK_TURN_RATE * Math.max(0, Math.min(typeof dt === 'number' ? dt : 0, 0.1));
  if (Math.abs(diff) <= step) S.facingYaw = target;
  else S.facingYaw = S.facingYaw + Math.sign(diff) * step;
  if (S.controller) S.controller.setFacingYaw(S.facingYaw);
}

function activeInput() {
  if (S.testInput) {
    return {
      forward: S.testInput.forward === true,
      back: S.testInput.back === true,
      left: S.testInput.left === true,
      right: S.testInput.right === true,
      run: S.testInput.run === true,
      jump: S.testInput.jump === true
    };
  }
  const p = S.physical;
  const stickForward = S.stick.active && Math.hypot(S.stick.x, S.stick.y) >= STICK_DEADZONE;
  return {
    forward: p.forward || stickForward,
    back: p.back,
    left: p.left,
    right: p.right,
    run: p.run,
    jump: p.jump || S.jumpPulse
  };
}

// ---------------------------------------------------------------------------
// Simulation step (live and deterministic test path share this function).
// ---------------------------------------------------------------------------

function stepSim(rawDt, input) {
  if (!S.controller) return null;
  const dt = S.bridge.time.update(rawDt);
  if (dt <= 0) return S.lastSnapshot;
  const n = S.bridge.time.getSubsteps();
  const sub = S.bridge.time.getSubStepDt();
  let result = null;
  const b0 = performance.now();
  for (let i = 0; i < n; i += 1) {
    result = S.controller.step(sub, input);
    if (!result) break;
  }
  S.perf.lastBridgeMs = performance.now() - b0;
  if (!result) return S.lastSnapshot;

  if (result.ok && result.moved > 1e-9) {
    const dx = result.position.x - result.previousPosition.x;
    const dz = result.position.z - result.previousPosition.z;
    if (Math.hypot(dx, dz) > 1e-9) S.facingYaw = Math.atan2(dx, -dz);
  }
  S.lastResult = result;
  if (S.visual) S.visual.sync(result, S.facingYaw, dt);

  const pos = result.position;
  S.camTarget = [pos.x, pos.y + 1.15, pos.z];
  if (window.SANAA && window.SANAA.camera && window.SANAA.camera.getMode() === 'play') {
    window.SANAA.camera.set({
      yaw: S.camYaw,
      pitch: S.camPitch,
      dist: S.camDist,
      target: S.camTarget
    });
  }
  // camera position in the engine convention (used for NPC LOD distances)
  const cp = Math.cos(S.camPitch);
  const sp = Math.sin(S.camPitch);
  S.npcCamera.position.x = S.camTarget[0] + Math.sin(S.camYaw) * cp * S.camDist;
  S.npcCamera.position.y = Math.max(1.8, S.camTarget[1] + sp * S.camDist);
  S.npcCamera.position.z = S.camTarget[2] + Math.cos(S.camYaw) * cp * S.camDist;
  if (S.npcCast) S.npcCast.update(dt, S.npcCamera);

  const dtUsed = result.dtUsed > 0 ? result.dtUsed : dt;
  const snap = copyResult(result);
  snap.speed = snap.moved / dtUsed;
  snap.facingYaw = S.facingYaw;
  snap.cameraPosition = [S.npcCamera.position.x, S.npcCamera.position.y, S.npcCamera.position.z];
  S.lastSnapshot = snap;
  return snap;
}

// ---------------------------------------------------------------------------
// Character render pass inside the engine's own WebGL2 context.
// ---------------------------------------------------------------------------

function logFrameStats(now) {
  S.frames += 1;
  S.fpsFrames += 1;
  if (!S.fpsStart) S.fpsStart = now;
  const elapsed = now - S.fpsStart;
  if (elapsed >= 1000) {
    S.fps = Math.round((S.fpsFrames * 1000) / elapsed);
    S.fpsFrames = 0;
    S.fpsStart = now;
    if (S.hud) {
      const st = S.visual && S.visual.getStats();
      const npc = S.npcCast && S.npcCast.getStats();
      const clip = st ? st.activeClip : '-';
      const npcTop = S.lastSnapshot ? S.lastSnapshot.animation : '-';
      S.hud.innerHTML = '<b>SANAA-005</b> · ' + npcTop + ' · ' + clip + ' · ' + S.fps + ' fps' +
        (npc ? ' · NPC ' + npc.count + ' (LOD ' + (npc.perNpc || []).map((p) => p.lod).join('') + ')' : '') +
        ' · WASD/Shift/Space · اسحب للدوران';
    }
  }
}

function renderCharacters(ctx) {
  if (!S.renderer || !S.ready) return;
  if (S.vehicleCast) S.vehicleCast.update(ctx.vehicles || [], ctx.showTraffic !== false);
  const canvas = S.canvas;
  const w = canvas.width;
  const h = canvas.height;
  if (!w || !h) return;
  const size = S.viewport;
  if (size.x !== w || size.y !== h) {
    S.renderer.setSize(w, h, false);
    S.camera.aspect = w / Math.max(1, h);
    S.camera.updateProjectionMatrix();
    size.x = w;
    size.y = h;
  }
  const cam = S.camera;
  cam.position.set(ctx.camPos[0], ctx.camPos[1], ctx.camPos[2]);
  cam.up.set(0, 1, 0);
  cam.lookAt(S.camTarget[0], S.camTarget[1], S.camTarget[2]);
  cam.updateMatrixWorld(true);

  const r0 = performance.now();
  try {
    S.renderer.resetState();
    S.renderer.render(S.scene, cam);
    S.drawCalls = S.renderer.info.render.calls;
    S.perf.lastTriangles = S.renderer.info.render.triangles;
  } catch (err) {
    if (!S.renderErrorLogged) {
      S.renderErrorLogged = true;
      fail('character render failed: ' + (err && err.message ? err.message : String(err)), err);
    }
  }
  const rms = performance.now() - r0;
  S.perf.lastRenderMs = rms;
  pushPerfSample(S.perf.render, rms);
  if (S.perf.firstFrameMs === null) {
    S.perf.firstFrameMs = Math.round(performance.now());
    if (window.__perf) window.__perf.firstFrameMs = S.perf.firstFrameMs;
  }
  if (window.__perf) {
    window.__perf.frames = S.frames;
    window.__perf.fps = S.fps;
    window.__perf.drawCalls = S.drawCalls;
    window.__perf.triangles = S.perf.lastTriangles;
    window.__perf.bridgeMsLast = Number(S.perf.lastBridgeMs.toFixed(4));
    window.__perf.renderMsLast = Number(rms.toFixed(4));
  }
  logFrameStats(ctx.now);
}

// ---------------------------------------------------------------------------
// Boot: wait for the city page (bridge v1 + box export), build everything.
// ---------------------------------------------------------------------------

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

function initRenderer() {
  const canvas = document.getElementById('gl-canvas');
  const gl = canvas.getContext('webgl2');
  if (!gl) throw new Error('WebGL2 context unavailable');
  const renderer = new THREE.WebGLRenderer({ canvas, context: gl, antialias: true });
  renderer.autoClear = false;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.setPixelRatio(1);
  renderer.setSize(canvas.width, canvas.height, false);
  S.canvas = canvas;
  S.gl = gl;
  S.renderer = renderer;
  S.viewport = { x: canvas.width, y: canvas.height };
  return renderer;
}

function initScene() {
  const scene = new THREE.Scene();
  scene.background = null;
  scene.environment = makeEnvironmentTexture();

  const hemi = new THREE.HemisphereLight(0xe8f3ff, 0x8a6f4d, 1.35);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
  sun.position.set(0.45, 0.82, 0.36);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xdfe9ff, 0.5);
  fill.position.set(-0.5, 0.35, -0.55);
  scene.add(fill);

  const camera = new THREE.PerspectiveCamera(0.72 * 180 / Math.PI, 1, 1, 7600);
  S.scene = scene;
  S.camera = camera;
  return { scene, camera };
}

async function init() {
  const SANAA = window.SANAA;
  const boxes = (window.__SANAA005_CITY && window.__SANAA005_CITY.boxes) || [];
  if (!SanaaBridgeModule || !SanaaCollisionModule || !SanaaCharacterModule ||
      !SanaaBridgeAdapterModule || !SanaaPlayerControllerModule) {
    fail('required modules missing (bridge/collision/controller/character/adapter)');
    return;
  }

  const t0 = performance.now();
  const worldData = buildWorldData(SANAA, boxes);
  const bridge = SanaaBridgeModule.createSanaaBridge(worldData, { collision: SanaaCollisionModule });
  S.bridge = bridge;
  const buildMs = bridge.world.counts.buildMs;

  const spawn = bridge.spawn.getSafeSpawn();
  if (!spawn) {
    fail('no safe spawn found near Bab Al-Yemen');
    return;
  }
  S.spawn = spawn;
  S.camYaw = spawn.yaw || 0;
  S.facingYaw = spawn.yaw || 0;
  S.camTarget = [spawn.x, spawn.y + 1.15, spawn.z];

  const seam = bridge.createCollisionSeam();
  const adapter = SanaaBridgeAdapterModule.createBridgeAdapter(seam);
  const controller = SanaaPlayerControllerModule.createPlayerController({
    resolveMove: adapter.resolveMove,
    isBlocked: adapter.isBlocked,
    groundHeightAt: adapter.groundHeightAt,
    spawn: { x: spawn.x, y: spawn.y, z: spawn.z },
    safePosition: { x: spawn.x, y: spawn.y, z: spawn.z },
    facingYaw: spawn.yaw || 0
  });
  S.controller = controller;

  installInput(SANAA);
  installHud();

  const renderer = initRenderer();
  const { scene, camera } = initScene();

  // Enter play mode through the page's own bridge (camera control + key capture).
  SANAA.camera.setMode('play');
  SANAA.camera.set({ yaw: S.camYaw, pitch: S.camPitch, dist: S.camDist, target: S.camTarget });

  S.worldSummary = {
    obstacles: worldData.obstacles.length,
    surfaces: worldData.surfaces.length,
    spawns: worldData.spawns.length,
    boxesRecorded: boxes.length,
    bridgeCounts: Object.assign({}, bridge.world.counts),
    buildMs,
    initMs: null,
    spawn,
    materialsProtection: null
  };

  // Hooks: simulate in `update` (before the engine computes its camera
  // matrices), render characters in `draw` (same context, same frame).
  SANAA.on('update', (dt) => {
    if (!S.ready) return;
    if (S.autoStep) {
      const t0 = performance.now();
      applyStickFacing(dt);
      stepSim(dt, activeInput());
      S.jumpPulse = false;
      const ms = performance.now() - t0;
      S.perf.lastSimMs = ms;
      pushPerfSample(S.perf.sim, ms);
      pushPerfSample(S.perf.bridge, S.perf.lastBridgeMs);
    }
  });
  SANAA.on('draw', (ctx) => renderCharacters(ctx));

  // Player v8 GLB through the approved trial visual adapter.
  const loader = new GLTFLoader();
  const tLoad = performance.now();
  const [gltf, npcResult, vehicleResult] = await Promise.all([
    new Promise((resolve, reject) => loader.load(ASSET_CONFIG.glbPath, resolve, undefined, reject)),
    (async () => {
      try {
        const entries = placeNpcs(bridge, spawn);
        const cp = Math.cos(S.camPitch);
        const start = {
          x: spawn.x + Math.sin(S.camYaw) * cp * S.camDist,
          z: spawn.z + Math.cos(S.camYaw) * cp * S.camDist
        };
        const cast = await createNpcCast({
          THREE,
          loader,
          entries,
          lodDistances: ASSET_CONFIG.npcLodDistances,
          cameraStart: start,
          onProgress: () => {}
        });
        return cast;
      } catch (err) {
        fail('npc cast failed: ' + (err && err.message ? err.message : String(err)), err);
        return null;
      }
    })(),
    (async () => {
      try {
        return await createVehicleCast({ loader, onProgress: () => {} });
      } catch (err) {
        S.vehicleCastError = err && err.message ? err.message : String(err);
        fail('vehicle cast failed: ' + S.vehicleCastError, err);
        return null;
      }
    })()
  ]);

  const visual = createPlayerVisual({
    THREE,
    gltf,
    config: ASSET_CONFIG,
    descriptor: SanaaCharacterModule.CHARACTER_DESCRIPTOR
  });
  S.visual = visual;
  scene.add(visual.root);
  S.worldSummary.materialsProtection = applyMaterialProtection(THREE, visual.root, 0.6);

  if (npcResult) {
    S.npcCast = npcResult;
    scene.add(npcResult.root);
  }
  if (vehicleResult) {
    S.vehicleCast = vehicleResult;
    scene.add(vehicleResult.root);
    window.__SANAA005_VEHICLE_GLB_TYPES = VEHICLE_MODEL_MAP;
    window.__SANAA005_VEHICLE_GLB_ACTIVE = true;
  }

  // Initial visual placement from the controller's spawn state.
  const initialState = controller.getState();
  visual.sync({
    position: initialState.position,
    previousPosition: initialState.position,
    grounded: true,
    animation: 'idle',
    moved: 0
  }, S.facingYaw, 0);

  const gl = S.gl;
  const debugExt = gl.getExtension('WEBGL_debug_renderer_info');
  S.info = {
    page: 'SANAA-005/city/index.html',
    threeRevision: THREE.REVISION,
    webgl2: renderer.capabilities.isWebGL2,
    glRenderer: debugExt ? gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    glVersion: gl.getParameter(gl.VERSION),
    canvas: [S.canvas.width, S.canvas.height],
    bridgeVersion: bridge.version,
    glbPath: ASSET_CONFIG.glbPath,
    loadMs: Math.round(performance.now() - tLoad),
    world: S.worldSummary,
    player: visual.getStats(),
    npcs: npcResult ? npcResult.getStats() : null,
    vehicles: vehicleResult ? vehicleResult.getStats() : null,
    vehicleCastError: S.vehicleCastError,
    npcEntries: npcResult ? npcResult.items.map((it) => ({
      name: it.name,
      x: Number(it.x.toFixed(2)),
      y: Number(it.y.toFixed(2)),
      z: Number(it.z.toFixed(2)),
      spawnLod: it.current
    })) : [],
    camera: { yaw: S.camYaw, pitch: S.camPitch, dist: S.camDist, target: S.camTarget.slice() }
  };
  S.worldSummary.initMs = Math.round(performance.now() - t0);

  S.ready = true;
  window.__SANAA005.ready = true;
  window.__SANAA005.info = S.info;
}

function whenCityReady() {
  let tries = 0;
  const timer = setInterval(() => {
    tries += 1;
    if (S.ready || S.error) {
      clearInterval(timer);
      return;
    }
    const SANAA = window.SANAA;
    const hasInput = SANAA && SANAA.world && SANAA.camera && SANAA.on;
    const boxesReady = Boolean(window.__SANAA005_CITY);
    if (hasInput && boxesReady) {
      clearInterval(timer);
      init().catch((err) => fail('init failed: ' + (err && err.message ? err.message : String(err)), err));
    } else if (tries > 2400) {
      clearInterval(timer);
      fail('city bridge/export did not become ready');
    }
  }, 50);
}

// ---------------------------------------------------------------------------
// Public debug/test surface (used by the automated verification).
// ---------------------------------------------------------------------------

window.__SANAA005 = {
  ready: false,
  error: null,
  errors: [],
  info: null,
  getState() {
    return {
      ready: S.ready,
      error: S.error,
      errors: S.errors.slice(),
      consoleErrors: S.consoleErrors.slice(),
      frames: S.frames,
      fps: S.fps,
      autoStep: S.autoStep,
      stick: { active: S.stick.active, x: S.stick.x, y: S.stick.y, mag: S.stick.mag },
      spawn: S.spawn,
      camera: {
        yaw: S.camYaw,
        pitch: S.camPitch,
        dist: S.camDist,
        target: S.camTarget.slice(),
        position: [S.npcCamera.position.x, S.npcCamera.position.y, S.npcCamera.position.z]
      },
      player: S.visual ? S.visual.getStats() : null,
      playerClips: S.visual ? S.visual.getClipState() : null,
      npcs: S.npcCast ? S.npcCast.getStats() : null,
      vehicles: S.vehicleCast ? S.vehicleCast.getStats() : null,
      vehicleCastError: S.vehicleCastError,
      bridge: S.bridge ? S.bridge.getStats() : null,
      last: S.lastSnapshot,
      drawCalls: S.drawCalls,
      world: S.worldSummary
    };
  },
  setAutoStep(on) {
    S.autoStep = Boolean(on);
    return S.autoStep;
  },
  setTestInput(input) {
    S.testInput = input && typeof input === 'object' ? input : null;
    return true;
  },
  clearTestInput() {
    S.testInput = null;
    return true;
  },
  advance(steps, dt, input) {
    const n = Math.max(1, steps | 0);
    const stepDt = typeof dt === 'number' && dt > 0 ? dt : 1 / 60;
    let snap = null;
    for (let i = 0; i < n; i += 1) {
      snap = stepSim(stepDt, input || { forward: false, back: false, left: false, right: false, run: false, jump: false });
    }
    return snap;
  },
  setCamera(yaw, pitch, dist) {
    if (typeof yaw === 'number' && Number.isFinite(yaw)) S.camYaw = yaw;
    if (typeof pitch === 'number' && Number.isFinite(pitch)) S.camPitch = Math.max(0.08, Math.min(1.2, pitch));
    if (typeof dist === 'number' && Number.isFinite(dist)) S.camDist = Math.max(3.5, Math.min(12, dist));
    if (S.controller) {
      S.facingYaw = S.camYaw;
      S.controller.setFacingYaw(S.camYaw);
    }
    if (window.SANAA && window.SANAA.camera && window.SANAA.camera.getMode() === 'play') {
      window.SANAA.camera.set({ yaw: S.camYaw, pitch: S.camPitch, dist: S.camDist, target: S.camTarget });
    }
    return { yaw: S.camYaw, pitch: S.camPitch, dist: S.camDist };
  },
  placePlayer(point) {
    if (!S.controller || !point) return null;
    const res = S.controller.spawn(point);
    return res;
  },
  respawn() {
    if (!S.controller) return null;
    const p = S.spawn;
    S.controller.setFacingYaw(p.yaw || 0);
    S.facingYaw = p.yaw || 0;
    const res = S.controller.spawn({ x: p.x, y: p.y, z: p.z });
    if (S.visual) {
      const st = S.controller.getState();
      S.visual.sync({ position: st.position, previousPosition: st.position, grounded: true, animation: 'idle', moved: 0 }, S.facingYaw, 0);
    }
    return res;
  },
  setLodOverride(level) {
    if (!S.npcCast) return null;
    return S.npcCast.setLodOverride(level === null || level === undefined ? null : level);
  },
  setNpcsVisible(visible) {
    if (!S.npcCast) return false;
    return S.npcCast.setVisible(visible);
  },
  setVehicleModelsVisible(visible) {
    if (!S.vehicleCast) return false;
    S.vehicleCast.root.visible = Boolean(visible);
    return S.vehicleCast.root.visible;
  },
  vehicleScreenBoxes() {
    if (!S.vehicleCast || !S.camera) return [];
    S.vehicleCast.root.updateMatrixWorld(true);
    const out = [];
    for (const object of S.vehicleCast.root.children) {
      if (!object.visible) continue;
      const box = new THREE.Box3().setFromObject(object);
      if (box.isEmpty()) continue;
      const points = [];
      for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
        const p = new THREE.Vector3(x, y, z).project(S.camera);
        if (Number.isFinite(p.x) && Number.isFinite(p.y) && p.z >= -1 && p.z <= 1) {
          points.push({ x: (p.x + 1) * S.canvas.width * 0.5, y: (1 - p.y) * S.canvas.height * 0.5 });
        }
      }
      if (!points.length) continue;
      const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
      out.push({
        type: object.userData.type, modelId: object.userData.modelId,
        minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys)
      });
    }
    return out;
  },
  setPlayerVisible(visible) {
    if (!S.visual) return false;
    S.visual.root.visible = Boolean(visible);
    return S.visual.root.visible;
  },
  playerScreenBox() {
    if (!S.visual || !S.camera) return null;
    const b = S.visual.measureSkinnedBounds();
    const pts = [];
    for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) {
      const p = window.__SANAA005.project(x, y, z);
      if (p) pts.push(p);
    }
    if (!pts.length) return null;
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    return {
      minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys),
      worldMin: b.min, worldMax: b.max
    };
  },
  npcScreenBoxes() {
    if (!S.npcCast || !S.camera) return [];
    return S.npcCast.items.map((it) => {
      const pts = [];
      for (const dx of [-0.35, 0.35]) for (const dz of [-0.35, 0.35]) for (const y of [it.y, it.y + 1.75]) {
        const p = window.__SANAA005.project(it.x + dx, y, it.z + dz);
        if (p) pts.push(p);
      }
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      return {
        name: it.name, x: it.x, y: it.y, z: it.z, lod: it.current,
        minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys)
      };
    });
  },
  // World/bridge queries for the automated test (same bridge the controller uses).
  query(x, z, refY) {
    if (!S.bridge) return null;
    const ref = typeof refY === 'number' && Number.isFinite(refY) ? refY : 0.06;
    const ground = S.bridge.world.groundHeightAt(x, z, ref);
    const blocked = S.bridge.collision.isBlocked(x, z, ground === null ? ref : ground);
    return { x, z, ground, blocked };
  },
  validatePlacement(pos) {
    return S.bridge ? S.bridge.spawn.validatePlacement(pos) : false;
  },
  isBlockedAt(pos) {
    if (!S.bridge) return true;
    return S.bridge.collision.isBlocked(pos.x, pos.z, pos.y);
  },
  bridgeGround(x, z, refY) {
    if (!S.bridge) return null;
    const ref = typeof refY === 'number' && Number.isFinite(refY) ? refY : 0.06;
    return S.bridge.world.groundHeightAt(x, z, ref);
  },
  collisionApi() {
    return Boolean(S.bridge && S.bridge.collision.hasSystem);
  },
  async hashLoadedGlb() {
    const res = await fetch(ASSET_CONFIG.glbPath, { cache: 'no-store' });
    const buf = await res.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', buf);
    const hex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
    return { path: ASSET_CONFIG.glbPath, bytes: buf.byteLength, sha256: hex };
  },
  async hashAsset(path) {
    const res = await fetch(path, { cache: 'no-store' });
    const buf = await res.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', buf);
    const hex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
    return { path, bytes: buf.byteLength, sha256: hex };
  },
  project(x, y, z) {
    if (!S.camera) return null;
    const v = new THREE.Vector3(x, y, z).project(S.camera);
    return { x: (v.x * 0.5 + 0.5) * S.canvas.width, y: (1 - (v.y * 0.5 + 0.5)) * S.canvas.height, z: v.z };
  }
};

window.__perf = {
  version: 1,
  frames: 0,
  fps: 0,
  drawCalls: 0,
  triangles: 0,
  bridgeMsLast: 0,
  renderMsLast: 0,
  firstFrameMs: null,
  get: perfSnapshot
};

// A wrapper page that embeds the game in an iframe cannot always read the
// game frame's `window.__perf` (cross-origin frame, sandbox without
// same-origin). A wrapper can ask for the same snapshot with
// `frame.contentWindow.postMessage({ type: 'sanaa005:perf:request' }, '*')`
// and receives `{ type: 'sanaa005:perf', snapshot }` back from this frame.
window.addEventListener('message', (ev) => {
  const data = ev && ev.data;
  if (!data || typeof data !== 'object' || data.type !== 'sanaa005:perf:request') return;
  const target = (ev.source && typeof ev.source.postMessage === 'function')
    ? ev.source
    : (window.parent && window.parent !== window ? window.parent : null);
  if (!target) return;
  try { target.postMessage({ type: 'sanaa005:perf', snapshot: perfSnapshot() }, '*'); } catch (_) {}
});

window.addEventListener('error', (ev) => {
  S.consoleErrors.push(String((ev && ev.message) || ev));
});
window.addEventListener('unhandledrejection', (ev) => {
  S.consoleErrors.push('unhandledrejection: ' + String((ev && ev.reason && ev.reason.message) || (ev && ev.reason) || ev));
});

whenCityReady();
