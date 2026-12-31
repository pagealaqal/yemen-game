// SANAA-004 sanaa-bridge contract + integration tests. Node built-ins only.
// Run from the repository root:
//   node SANAA-004/tests/sanaa-bridge-test.mjs
//
// Covers contract #1368 (world.bounds, groundHeightAt, isBlocked,
// queryCircle, raycast2D, spawn, camera guards, time), the fail-closed
// rules, calibration of axes/scale/RUN_MIN_SPEED, zero-allocation result
// reuse, and integration with P1.4a v1.4.2, P1.3 v1.3.2, SANAA-003
// controller + bridge adapter. Browser-free; synthetic worlds only (the
// WebGL2 city is not in the repository).

import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeSyntheticCity } from './fixtures/city.mjs';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

const bridgeModule = require('../dev/js/sanaa-bridge.js');
const collisionModule = require('../dev/js/vendor/P1.4a/sanaa-collision.js');
const cameraModule = require('../dev/js/vendor/P1.3/sanaa-camera.js');
const characterModule = require('../dev/js/vendor/SANAA-003/sanaa-character.js');
const controllerModule = require('../dev/js/vendor/SANAA-003/sanaa-player-controller.js');
const adapterModule = require('../dev/js/vendor/SANAA-003/sanaa-bridge-adapter.js');

const { createSanaaBridge } = bridgeModule;
const { createCollisionSystem } = collisionModule;
const { createPlayerController } = controllerModule;
const { createBridgeAdapter } = adapterModule;

const bridgeSource = readFileSync(join(root, 'dev/js/sanaa-bridge.js'), 'utf8');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`ok - ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL - ${name}: ${error.stack || error.message}`);
  }
}

function approx(actual, expected, tolerance, label) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${label}: expected ${expected} +/- ${tolerance}, got ${actual}`
  );
}

const SMALL_BOUNDS = Object.freeze({ minX: -50, maxX: 50, minZ: -50, maxZ: 50 });

// Handcrafted world: building A x=4..10 (3m tall), building B x=-10..-4
// (6m tall), both z=-4..4; flat ground y=0 covering the whole bounds.
function baseWorld(extra = {}) {
  return {
    bounds: SMALL_BOUNDS,
    obstacles: [
      { kind: 'building', minX: 4, maxX: 10, minZ: -4, maxZ: 4, minY: 0, maxY: 3 },
      { kind: 'building', minX: -10, maxX: -4, minZ: -4, maxZ: 4, minY: 0, maxY: 6 },
    ],
    surfaces: [
      { type: 'floor', minX: -50, maxX: 50, minZ: -50, maxZ: 50, y: 0 },
    ],
    spawns: [{ x: 0, z: 0, y: 0, yaw: 0 }],
    ...extra,
  };
}

function makeBridge(world, options = {}) {
  return createSanaaBridge(world, { collision: collisionModule, ...options });
}

function makeController(bridge, { spawn, safePosition, facingYaw } = {}) {
  const seam = bridge.createCollisionSeam();
  const adapter = createBridgeAdapter(seam);
  return createPlayerController({
    resolveMove: adapter.resolveMove,
    isBlocked: adapter.isBlocked,
    groundHeightAt: adapter.groundHeightAt,
    spawn: spawn || safePosition || { x: 0, y: 0, z: 0 },
    safePosition: safePosition || { x: 0, y: 0, z: 0 },
    facingYaw,
  });
}

// ---------------------------------------------------------------------------
// 1. Contract surface and static guarantees
// ---------------------------------------------------------------------------

test('contract shape: frozen world.bounds and frozen APIs; all required functions present', () => {
  const bridge = makeBridge(baseWorld());
  assert.equal(bridgeModule.VERSION, '1.0.0');
  assert.deepEqual(bridge.world.bounds, { minX: -50, maxX: 50, minZ: -50, maxZ: 50 });
  assert.equal(Object.isFrozen(bridge.world.bounds), true);
  for (const part of [bridge, bridge.world, bridge.collision, bridge.spawn, bridge.camera, bridge.time, bridge.config]) {
    assert.equal(Object.isFrozen(part), true, 'API part must be frozen');
  }
  const required = [
    ['world', 'groundHeightAt'],
    ['collision', 'isBlocked'],
    ['collision', 'queryCircle'],
    ['collision', 'raycast2D'],
    ['collision', 'resolveMove'],
    ['spawn', 'getSafeSpawn'],
    ['spawn', 'validatePlacement'],
    ['camera', 'getGuards'],
    ['time', 'getClampedDt'],
    ['time', 'update'],
    ['createCollisionSeam', 'createCollisionSeam'],
  ];
  for (const [part, fn] of required) {
    const target = part === 'createCollisionSeam' ? bridge : bridge[part];
    assert.equal(typeof target[fn], 'function', `${part}.${fn} must be a function`);
  }
  assert.deepEqual(Object.keys(bridge.world.bounds).sort(), ['maxX', 'maxZ', 'minX', 'minZ']);
  assert.equal(bridge.collision.hasSystem, true);
  assert.equal(typeof bridge.createCollisionSeam().resolveMove, 'function');
});

test('static guarantees: no rAF, timers, network, DOM listeners, eval or env reads in the bridge', () => {
  const forbidden = /requestAnimationFrame|setInterval|setTimeout|addEventListener|removeEventListener|fetch\(|WebSocket|XMLHttpRequest|eval\(|new Function|process\.env|child_process|require\(/;
  assert.equal(forbidden.test(bridgeSource), false, 'bridge source must stay loop/timer/network free');
  assert.equal(/document\.|window\.location|localStorage/.test(bridgeSource.replace("if (typeof window !== 'undefined' && !window.SanaaBridge)", '')), false);
});

test('world.bounds is copied: mutating input bounds/arrays after build changes nothing', () => {
  const input = baseWorld({ bounds: { minX: -50, maxX: 50, minZ: -50, maxZ: 50 } });
  const bridge = makeBridge(input);
  input.bounds.minX = 999;
  input.obstacles[0].minX = 999;
  input.obstacles.push({ minX: 0, maxX: 1, minZ: 0, maxZ: 1, minY: 0, maxY: 5 });
  input.surfaces[0].y = 77;
  assert.deepEqual(bridge.world.bounds, { minX: -50, maxX: 50, minZ: -50, maxZ: 50 });
  assert.equal(bridge.collision.isBlocked(3.66, 0, 0), true, 'old wall position still blocked');
  assert.equal(bridge.collision.isBlocked(0.5, 0.5, 0), false, 'pushed obstacle was never indexed');
  assert.equal(bridge.world.groundHeightAt(0, 0, 0.5), 0, 'floor height unchanged');
});

test('world data is validated at build time (fail closed at construction)', () => {
  assert.throws(() => createSanaaBridge({ bounds: { minX: 1, maxX: 0, minZ: 0, maxZ: 1 } }), /invalid bounds/);
  assert.throws(() => createSanaaBridge({ obstacles: [{ minX: 1, maxX: 0, minZ: 0, maxZ: 1, minY: 0, maxY: 1 }] }), /inverted obstacle/);
  assert.throws(() => createSanaaBridge({ obstacles: [{ minX: 0, maxX: 1, minZ: 0, maxZ: 1, minY: 0, maxY: NaN }] }), /non-finite obstacle/);
  assert.throws(() => createSanaaBridge({ surfaces: [{ type: 'slope', minX: 0, maxX: 1, minZ: 0, maxZ: 1 }] }), /unknown surface type/);
  assert.throws(() => createSanaaBridge({ surfaces: [{ type: 'ramp', minX: 0, maxX: 1, minZ: 0, maxZ: 1, axis: 'x', y0: 0 }] }), /non-finite ramp/);
  assert.throws(() => createSanaaBridge({ surfaces: [{ type: 'floor', minX: 0, maxX: 1, minZ: 0, maxZ: 1, y: 'high' }] }), /non-finite floor/);
  assert.throws(() => createSanaaBridge({ spawns: [{ x: NaN, z: 0 }] }), /invalid spawn candidate/);
  assert.throws(() => createSanaaBridge({}, { cellSize: -8 }), /invalid cellSize/);
});

// ---------------------------------------------------------------------------
// 2. groundHeightAt
// ---------------------------------------------------------------------------

test('groundHeightAt returns explicit null without ground (never invents 0)', () => {
  const bridge = makeBridge({ bounds: SMALL_BOUNDS, obstacles: [], surfaces: [], spawns: [] });
  assert.equal(bridge.world.groundHeightAt(0, 0, 0), null);
  assert.equal(bridge.world.groundHeightAt(10, 10, 100), null);
  assert.equal(bridge.world.groundHeightAt(NaN, 0, 0), null);
  assert.equal(bridge.world.groundHeightAt(0, 0, NaN), null);
  assert.equal(bridge.world.groundHeightAt(0, 0, Infinity), null);
});

test('groundHeightAt picks the nearest surface at/below refY (two elevation layers)', () => {
  const bridge = makeBridge(baseWorld({
    surfaces: [
      { type: 'floor', minX: -50, maxX: 50, minZ: -50, maxZ: 50, y: 0 },
      { type: 'floor', minX: -5, maxX: 5, minZ: -5, maxZ: 5, y: 5 },
    ],
  }));
  assert.equal(bridge.world.groundHeightAt(0, 0, 0.06), 0, 'at street level the deck 5m up is ignored');
  assert.equal(bridge.world.groundHeightAt(0, 0, 5.02), 5, 'on the deck refY=5.02 selects the deck');
  assert.equal(bridge.world.groundHeightAt(0, 0, 4.0), 0, 'refY 4.0 cannot reach the deck (beyond step tolerance)');
  assert.equal(bridge.world.groundHeightAt(20, 0, 0.5), 0, 'outside the deck footprint only the street floor');
  assert.equal(bridge.world.groundHeightAt(0, 0, -1), null, 'below all surfaces there is no ground');
});

test('groundHeightAt ramp interpolation, step-up tolerance and ramp foot', () => {
  const bridge = makeBridge(baseWorld({
    surfaces: [
      { type: 'floor', minX: -50, maxX: 50, minZ: -50, maxZ: 50, y: 0 },
      { type: 'ramp', axis: 'x', minX: 2, maxX: 6, minZ: -2, maxZ: 2, y0: 0, y1: 2 },
      { type: 'ramp', axis: 'z', minX: 20, maxX: 24, minZ: -2, maxZ: 6, y0: 1, y1: 5 },
    ],
  }));
  approx(bridge.world.groundHeightAt(2, 0, 0.06), 0, 1e-9, 'ramp start');
  approx(bridge.world.groundHeightAt(4, 0, 0.06), 0, 1e-9, 'ramp middle seen from street level is beyond step tolerance -> street floor');
  approx(bridge.world.groundHeightAt(4, 0, 1.0), 1, 1e-9, 'ramp middle from refY=1.0');
  approx(bridge.world.groundHeightAt(6, 0, 1.9), 2, 1e-9, 'ramp end');
  approx(bridge.world.groundHeightAt(22, 2, 3.1), 3, 1e-9, 'z-axis ramp middle');
  approx(bridge.world.groundHeightAt(6, 10, 0.6), 0, 1e-9, 'outside ramp footprint street floor');
  // Step tolerance: a surface 0.2m above refY is admitted (ramp climb), 0.5m is not.
  const stepWorld = makeBridge({
    bounds: SMALL_BOUNDS,
    surfaces: [{ type: 'floor', minX: -50, maxX: 50, minZ: -50, maxZ: 50, y: 0.2 }],
  });
  assert.equal(stepWorld.world.groundHeightAt(0, 0, 0), 0.2);
  const highWorld = makeBridge({
    bounds: SMALL_BOUNDS,
    surfaces: [{ type: 'floor', minX: -50, maxX: 50, minZ: -50, maxZ: 50, y: 0.5 }],
  });
  assert.equal(highWorld.world.groundHeightAt(0, 0, 0), null, '0.5m step is beyond STEP_UP_TOLERANCE');
});

test('groundHeightAt outside bounds is null (no invented floor at map edges)', () => {
  const bridge = makeBridge(baseWorld());
  assert.equal(bridge.world.groundHeightAt(1000, 0, 0), null);
  assert.equal(bridge.world.groundHeightAt(0, -1000, 0), null);
});

test('large surfaces never leak ground outside world.bounds (Manus 2 review #1408)', () => {
  const overflow = createSanaaBridge({
    bounds: { minX: -50, maxX: 50, minZ: -50, maxZ: 50 },
    cellSize: 1,
    obstacles: [],
    surfaces: [{ type: 'floor', minX: -100, maxX: 100, minZ: -100, maxZ: 100, y: 0 }],
    spawns: [{ x: 0, z: 0, y: 0, yaw: 0 }],
  }, { collision: collisionModule });
  assert.equal(overflow.world.counts.largeSurfaces, 1, 'fixture really classifies the floor as a large surface');
  assert.equal(overflow.world.counts.surfaceNodes, 0, 'no grid nodes: this is the large-surface path');
  assert.equal(overflow.world.groundHeightAt(0, 0, 1), 0, 'inside bounds the large floor still resolves');
  assert.equal(overflow.world.groundHeightAt(50, 0, 1), 0, 'the boundary itself still resolves');
  assert.equal(overflow.world.groundHeightAt(75, 0, 1), null, 'outside bounds: no ground even from a large surface');
  assert.equal(overflow.world.groundHeightAt(0, -75, 1), null);
  assert.equal(overflow.world.groundHeightAt(50.5, 0, 1), null);
  assert.equal(overflow.collision.isBlocked(75, 0, 0), true, 'collision still reads outside bounds as blocked');
  assert.equal(overflow.collision.isBlocked(0, 0, 0), false, 'inside bounds, open ground is not blocked');
  assert.equal(overflow.spawn.validatePlacement({ x: 75, y: 0, z: 0 }), false, 'placement outside bounds is rejected');
});

// ---------------------------------------------------------------------------
// 3. collision.isBlocked / queryCircle
// ---------------------------------------------------------------------------

test('isBlocked uses a 0.35 x 1.75 capsule (horizontal contact, vertical filter)', () => {
  const bridge = makeBridge(baseWorld({
    obstacles: [
      { minX: 4, maxX: 10, minZ: -4, maxZ: 4, minY: 0, maxY: 3 },
      { minX: -5, maxX: 5, minZ: -5, maxZ: 5, minY: 4.6, maxY: 4.95 }, // low slab below deck feet
      { minX: 20, maxX: 22, minZ: -2, maxZ: 2, minY: 0, maxY: 0.2 }, // curb-height block
    ],
  }));
  assert.equal(bridgeModule.CAPSULE_RADIUS, 0.35);
  assert.equal(bridgeModule.CAPSULE_HEIGHT, 1.75);
  assert.equal(bridge.collision.isBlocked(4 - 0.34, 0, 0), true, '0.34m from the wall is blocked');
  assert.equal(bridge.collision.isBlocked(4 - 0.36, 0, 0), false, '0.36m from the wall is free');
  assert.equal(bridge.collision.isBlocked(4 - 0.35, 0, 0), false, 'exact touching is free (depth 0 is not a hit)');
  assert.equal(bridge.collision.isBlocked(10 + 0.34, 0, 0), true, 'east face contact');
  assert.equal(bridge.collision.isBlocked(0, 0, 0), false, 'middle of the slab footprint at street level is free');
  assert.equal(bridge.collision.isBlocked(0, 0, 4.7), true, 'at y=4.7 the capsule intersects the slab 4.6..4.95');
  assert.equal(bridge.collision.isBlocked(0, 0, 5.0), false, 'at y=5.0 the slab is below the feet');
  assert.equal(bridge.collision.isBlocked(21, 0, 0), true, 'a 0.2m obstacle still overlaps the capsule [0, 1.75]');
  assert.equal(bridge.collision.isBlocked(7, 0, 0), true, 'center inside footprint');
});

test('isBlocked fail-closed: invalid input and outside bounds read as blocked', () => {
  const bridge = makeBridge(baseWorld());
  assert.equal(bridge.collision.isBlocked(NaN, 0, 0), true);
  assert.equal(bridge.collision.isBlocked(0, Infinity, 0), true);
  assert.equal(bridge.collision.isBlocked(0, 0, NaN), true);
  assert.equal(bridge.collision.isBlocked(0, 0, null), true);
  assert.equal(bridge.collision.isBlocked(50.1, 0, 0), true, 'outside bounds.maxX');
  assert.equal(bridge.collision.isBlocked(-50.1, 0, 0), true, 'outside bounds.minX');
  assert.equal(bridge.collision.isBlocked(0, 50.1, 0), true, 'outside bounds.maxZ');
  assert.equal(bridge.collision.isBlocked(49.9, 0, 0), false, 'inside bounds and clear is free');
});

test('queryCircle miss/hit contract, depth <= 2r, unit normals, corner and inside cases', () => {
  const bridge = makeBridge(baseWorld());
  const miss1 = bridge.collision.queryCircle(4 - 0.36, 0, 0.35, 0);
  const miss2 = bridge.collision.queryCircle(4 - 0.5, 2, 0.35, 0);
  assert.equal(miss1.hit, false);
  assert.equal(miss1, miss2, 'miss returns one shared frozen object (zero allocation)');
  assert.equal(Object.isFrozen(miss1), true);
  assert.deepEqual(Object.keys(miss1), ['hit']);

  const hit = bridge.collision.queryCircle(4 - 0.34, 0, 0.35, 0);
  assert.equal(hit.hit, true);
  approx(hit.nx, -1, 1e-9, 'normal points away from the west face');
  approx(hit.nz, 0, 1e-9, 'nz');
  approx(hit.depth, 0.01, 1e-9, 'depth = r - distance');
  assert.ok(Number.isFinite(hit.nx) && Number.isFinite(hit.nz) && Number.isFinite(hit.depth));
  assert.ok(hit.depth >= 0 && hit.depth <= 2 * 0.35 + 1e-12);

  // Corner contact: direction is the diagonal.
  const corner = bridge.collision.queryCircle(4 - 0.2, -4 - 0.2, 0.35, 0);
  assert.equal(corner.hit, true);
  approx(corner.nx, -Math.SQRT1_2, 1e-9, 'corner nx');
  approx(corner.nz, -Math.SQRT1_2, 1e-9, 'corner nz');
  approx(corner.depth, 0.35 - Math.hypot(0.2, 0.2), 1e-9, 'corner depth');

  // Center inside (deep): depth is capped at 2*r, normal is a unit axis.
  const inside = bridge.collision.queryCircle(7, 0, 0.35, 0);
  assert.equal(inside.hit, true);
  approx(Math.hypot(inside.nx, inside.nz), 1, 1e-9, 'unit normal');
  approx(inside.depth, 2 * 0.35, 1e-9, 'depth capped at 2r');
  assert.ok(inside.depth <= 2 * 0.35);

  // Hit result object is reused across calls (zero allocation).
  const second = bridge.collision.queryCircle(-4 + 0.34, 0, 0.35, 0);
  assert.equal(second, hit, 'hit returns one reused object');
  approx(second.nx, 1, 1e-9, 'east wall normal');
  assert.equal(Object.isFrozen(second), false, 'reused hit object is mutable by the bridge');
});

test('queryCircle depth invariant across a lat/long sweep and r variations', () => {
  const bridge = makeBridge(baseWorld());
  for (let i = 0; i < 400; i += 1) {
    const x = -15 + (i * 0.123) % 30;
    const z = -8 + (i * 0.071) % 16;
    const r = 0.2 + (i % 5) * 0.1;
    const res = bridge.collision.queryCircle(x, z, r, 0);
    assert.equal(typeof res.hit, 'boolean');
    if (res.hit) {
      assert.ok(Number.isFinite(res.nx) && Number.isFinite(res.nz) && Number.isFinite(res.depth));
      approx(Math.hypot(res.nx, res.nz), 1, 1e-9, 'unit normal');
      assert.ok(res.depth > 0 && res.depth <= 2 * r + 1e-12, 'depth in (0, 2r]');
    }
  }
});

test('queryCircle invalid input fails closed via a zero normal (rejected by P1.4a)', () => {
  const bridge = makeBridge(baseWorld());
  const bad = bridge.collision.queryCircle(NaN, 0, 0.35, 0);
  assert.equal(bad.hit, true);
  assert.equal(bad.nx, 0);
  assert.equal(bad.nz, 0);
  assert.equal(bad.depth, 0);
  const sys = createCollisionSystem({ queryCircle: () => bridge.collision.queryCircle(NaN, 0, 0.35, 0), isBlocked: () => false, groundHeightAt: () => 0, raycast2D: () => ({ hit: false }) });
  const r = sys.resolveMove({ x: 0, y: 0, z: 0 }, { x: 0.1, y: 0, z: 0 });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'invalid_circle_normal');
  assert.equal(r.position.x, 0);
});

// ---------------------------------------------------------------------------
// 4. raycast2D
// ---------------------------------------------------------------------------

test('raycast2D: nearest hit, t in [0,1], x/z on the segment, miss shape, vertical filter', () => {
  const bridge = makeBridge(baseWorld({
    obstacles: [
      { minX: 2, maxX: 3, minZ: -5, maxZ: 5, minY: 0, maxY: 3 },
      { minX: 5, maxX: 6, minZ: -5, maxZ: 5, minY: 0, maxY: 3 },
      { minX: 8, maxX: 9, minZ: -5, maxZ: 5, minY: 0, maxY: 0.5 }, // low wall (overfly at y=4)
      { minX: 0, maxX: 30, minZ: 10, maxZ: 12, minY: 0, maxY: 3 },
    ],
  }));
  const hit = bridge.collision.raycast2D(0, 0, 7, 0, 0);
  assert.equal(hit.hit, true);
  approx(hit.t, 2 / 7, 1e-9, 'first wall t');
  approx(hit.x, 2, 1e-9, 'hit x');
  approx(hit.z, 0, 1e-9, 'hit z');
  assert.ok(hit.t >= 0 && hit.t <= 1);

  const miss = bridge.collision.raycast2D(0, 0, 0, 8, 0);
  assert.equal(miss.hit, false);
  assert.equal(Object.isFrozen(miss), true);
  assert.equal(miss, bridge.collision.raycast2D(0, 0, 0, 8, 0), 'miss object reused');

  const diag = bridge.collision.raycast2D(0, 7, 3, 10, 0);
  assert.equal(diag.hit, true);
  approx(diag.t, 1, 1e-9, 'ray ending exactly on the wall face hits at t=1');
  approx(diag.x, 3, 1e-6, 'diag x');
  approx(diag.z, 10, 1e-6, 'diag z');

  assert.equal(bridge.collision.raycast2D(0, 0, 12, 0, 4).hit, false, 'y=4 flies over a 3m wall and a 0.5m wall');
  assert.equal(bridge.collision.raycast2D(0, 0, 12, 0, 0.4).hit, true, 'but hits the 0.5m wall at feet 0.4');

  // Start inside the wall: t=0.
  const inside = bridge.collision.raycast2D(2.5, 0, 7, 0, 0);
  assert.equal(inside.hit, true);
  approx(inside.t, 0, 1e-9, 'start inside wall hits at t=0');
  approx(inside.x, 2.5, 1e-9, 'hit at the start');

  // Zero-length ray.
  const deg = bridge.collision.raycast2D(2.5, 0, 2.5, 0, 0);
  assert.equal(deg.hit, true);
  approx(deg.t, 0, 1e-9, 'degenerate ray in wall');
  assert.equal(bridge.collision.raycast2D(0, 0, 0, 0, 0).hit, false, 'degenerate ray in the open');
});

test('raycast2D invalid input fails closed (hit at t=0)', () => {
  const bridge = makeBridge(baseWorld());
  const r = bridge.collision.raycast2D(NaN, 0, 5, 0, 0);
  assert.equal(r.hit, true);
  assert.equal(r.t, 0);
  const r2 = bridge.collision.raycast2D(0, 0, 5, 0, Infinity);
  assert.equal(r2.hit, true);
  assert.equal(r2.t, 0);
});

test('raycast2D long segment across the whole grid and out-of-grid fallback', () => {
  const bridge = makeBridge({
    bounds: SMALL_BOUNDS,
    obstacles: [{ minX: 45, maxX: 46, minZ: -1, maxZ: 1, minY: 0, maxY: 3 }],
    surfaces: [{ type: 'floor', minX: -50, maxX: 50, minZ: -50, maxZ: 50, y: 0 }],
    cellSize: 4,
  });
  const hit = bridge.collision.raycast2D(-49, 0, 49, 0, 0);
  assert.equal(hit.hit, true);
  approx(hit.x, 45, 1e-9, 'long ray hits the far wall');
  approx(hit.t, 94 / 98, 1e-9, 'long ray t');
  // Ray that starts outside the grid must still be exact.
  const outside = bridge.collision.raycast2D(-120, 0, -110, 0, 0);
  assert.equal(outside.hit, false, 'outside the grid, no wall');
  const outsideHit = bridge.collision.raycast2D(40, 0, 60, 0, 0);
  assert.equal(outsideHit.hit, true, 'ray leaving the grid hits the wall at x=45');
  approx(outsideHit.x, 45, 1e-9, 'outgoing hit x');
});

// ---------------------------------------------------------------------------
// 5. spawn
// ---------------------------------------------------------------------------

test('spawn.getSafeSpawn returns a valid frozen placement and is deterministic', () => {
  const bridge = makeBridge(baseWorld());
  const s1 = bridge.spawn.getSafeSpawn();
  const s2 = bridge.spawn.getSafeSpawn();
  assert.deepEqual(s1, { x: 0, y: 0, z: 0, yaw: 0 });
  assert.equal(Object.isFrozen(s1), true);
  assert.notEqual(s1, s2, 'each call returns its own frozen copy');
  for (const k of ['x', 'y', 'z', 'yaw']) assert.ok(Number.isFinite(s1[k]));
  assert.equal(bridge.spawn.validatePlacement(s1), true);
});

test('spawn.getSafeSpawn skips blocked / ungrounded candidates and scans when needed', () => {
  const bridge = makeBridge(baseWorld({
    spawns: [
      { x: 7, z: 0, y: 0, yaw: 1 }, // inside building A -> blocked
      { x: 30, z: 30, y: 0, yaw: 2 }, // valid
      { x: 0, z: 0, y: 0, yaw: 3 },
    ],
  }));
  const s = bridge.spawn.getSafeSpawn();
  assert.deepEqual(s, { x: 30, y: 0, z: 30, yaw: 2 });
  assert.equal(bridge.spawn.validatePlacement(s), true);

  // Only invalid candidates -> deterministic cell-center scan finds a free spot.
  const scanBridge = makeBridge(baseWorld({
    spawns: [{ x: 7, z: 0, y: 0 }, { x: 999, z: 0 }],
  }));
  const scanned = scanBridge.spawn.getSafeSpawn();
  assert.ok(scanned, 'scan must find a valid placement');
  assert.equal(scanBridge.spawn.validatePlacement(scanned), true);
  assert.equal(scanBridge.world.groundHeightAt(scanned.x, scanned.z, scanned.y), scanned.y);
});

test('spawn.getSafeSpawn without any ground returns null (fail closed, no invented y=0)', () => {
  const bridge = makeBridge({ bounds: SMALL_BOUNDS, obstacles: [], surfaces: [], spawns: [{ x: 0, z: 0 }] });
  assert.equal(bridge.spawn.getSafeSpawn(), null);
  assert.equal(bridge.spawn.validatePlacement({ x: 0, y: 0, z: 0 }), false);
});

test('spawn.validatePlacement rejects blocked, off-ground, out-of-bounds and malformed positions', () => {
  const bridge = makeBridge(baseWorld());
  assert.equal(bridge.spawn.validatePlacement({ x: 0, y: 0, z: 0 }), true);
  assert.equal(bridge.spawn.validatePlacement({ x: 7, y: 0, z: 0 }), false, 'inside building');
  assert.equal(bridge.spawn.validatePlacement({ x: 4 - 0.2, y: 0, z: 0 }), false, 'capsule overlaps wall');
  assert.equal(bridge.spawn.validatePlacement({ x: 0, y: 0.5, z: 0 }), false, '0.5m above ground');
  assert.equal(bridge.spawn.validatePlacement({ x: 0, y: -1, z: 0 }), false, 'below ground');
  assert.equal(bridge.spawn.validatePlacement({ x: 60, y: 0, z: 0 }), false, 'outside bounds');
  assert.equal(bridge.spawn.validatePlacement({ x: NaN, y: 0, z: 0 }), false);
  assert.equal(bridge.spawn.validatePlacement(null), false);
  assert.equal(bridge.spawn.validatePlacement('0,0,0'), false);
  // Empty world: no ground anywhere.
  const empty = makeBridge({ bounds: SMALL_BOUNDS, obstacles: [], surfaces: [], spawns: [] });
  assert.equal(empty.spawn.validatePlacement({ x: 0, y: 0, z: 0 }), false);
});

test('spawn direct placement bypasses the 11.2m resolveMove cap', () => {
  const bridge = makeBridge({
    bounds: { minX: -200, maxX: 200, minZ: -200, maxZ: 200 },
    obstacles: [],
    surfaces: [{ type: 'floor', minX: -200, maxX: 200, minZ: -200, maxZ: 200, y: 0 }],
    spawns: [{ x: 120, z: 120, y: 0, yaw: Math.PI }],
  });
  const safe = bridge.spawn.getSafeSpawn();
  assert.deepEqual(safe, { x: 120, y: 0, z: 120, yaw: Math.PI });
  const controller = makeController(bridge, { spawn: { x: 0, y: 0, z: 0 } });
  const placed = controller.spawn(safe);
  assert.equal(placed.ok, true);
  const st = controller.getState();
  assert.deepEqual(st.position, { x: 120, y: 0, z: 120 });
  // A direct resolveMove of the same distance fails closed on the 11.2m cap.
  const far = bridge.collision.resolveMove({ x: 0, y: 0, z: 0 }, { x: 120, y: 0, z: 120 });
  assert.equal(far.ok, false);
});

// ---------------------------------------------------------------------------
// 6. camera guards and time
// ---------------------------------------------------------------------------

test('time clamps dt to 0.05s and splits a clamped frame into at most 3 substeps', () => {
  const bridge = makeBridge(baseWorld());
  assert.equal(bridgeModule.MAX_DT, 0.05);
  assert.equal(bridgeModule.MAX_SUBSTEPS, 3);
  assert.equal(bridge.time.getClampedDt(), 0);
  assert.equal(bridge.time.update(0.016), 0.016);
  assert.equal(bridge.time.getClampedDt(), 0.016);
  assert.equal(bridge.time.getSubsteps(), 1);
  assert.equal(bridge.time.update(0.2), 0.05);
  assert.equal(bridge.time.getClampedDt(), 0.05);
  assert.ok(bridge.time.getClampedDt() <= 0.05);
  assert.equal(bridge.time.getSubsteps(), 3);
  approx(bridge.time.getSubStepDt(), 0.05 / 3, 1e-12, 'substep dt');
  assert.equal(bridge.time.update(0.0333), 0.0333);
  assert.equal(bridge.time.getSubsteps(), 2);
  assert.equal(bridge.time.update(0), 0);
  assert.equal(bridge.time.getSubsteps(), 0);
  assert.equal(bridge.time.update(NaN), 0);
  assert.equal(bridge.time.getClampedDt(), 0);
  assert.equal(bridge.time.update(-1), 0);
  for (let dt = 0.0001; dt <= 0.6; dt += 0.001) {
    const used = bridge.time.update(dt);
    assert.ok(used <= 0.05 + 1e-12, 'clamped dt never exceeds 0.05');
    assert.ok(bridge.time.getSubsteps() >= 1 && bridge.time.getSubsteps() <= 3, 'substeps in 1..3');
    assert.ok(bridge.time.getSubStepDt() <= bridgeModule.REFERENCE_STEP + 1e-9, 'substep dt within reference step');
  }
});

test('camera guards: exact shape, frozen, zero-alloc steady state, static default until player active', () => {
  const bridge = makeBridge(baseWorld());
  const g = bridge.camera.getGuards();
  assert.deepEqual(g, { measurePage: false, dragging: false, camAnim: false, autoOrbit: false });
  assert.equal(Object.isFrozen(g), true);
  assert.equal(bridge.camera.getGuards(), g, 'unchanged guards reuse one frozen object');
  assert.equal(bridge.camera.getMode(), 'static', 'camera stays static by default');
  const refused = bridge.camera.setMode('follow');
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, 'player_inactive');
  assert.equal(bridge.camera.setPlayerActive(true), true);
  assert.equal(bridge.camera.setMode('follow', { yaw: 0, pitch: 0.3, dist: 9, target: [0, 0, 0] }).ok, true);
  assert.equal(bridge.camera.getMode(), 'follow');
  assert.equal(bridge.camera.setMeasurePage(true), true);
  assert.equal(bridge.camera.getGuards().measurePage, true);
  const locked = bridge.camera.setMode('follow');
  assert.equal(locked.ok, false);
  assert.equal(bridge.camera.setMode('bogus').reason, 'invalid_mode');
  assert.equal(bridge.camera.setMeasurePage(false), false);
  assert.equal(bridge.camera.setDragging(true), true);
  assert.equal(bridge.camera.setCamAnim(true), true);
  assert.equal(bridge.camera.setAutoOrbit(true), true);
  assert.deepEqual(bridge.camera.getGuards(), { measurePage: false, dragging: true, camAnim: true, autoOrbit: true });
  bridge.camera.resetGuards();
  assert.deepEqual(bridge.camera.getGuards(), { measurePage: false, dragging: false, camAnim: false, autoOrbit: false });
  assert.equal(bridge.camera.setPlayerActive(false), false);
  assert.equal(bridge.camera.getMode(), 'static', 'deactivating the player returns the camera to static');
});

test('camera guards drive P1.3 v1.3.2 follow: dragging/measurePage yield and block applyTo', () => {
  const camInstance = cameraModule.createCameraFollow();
  const bridge = makeBridge(baseWorld(), { cameraFollow: camInstance });
  const cam = { yaw: 0, pitch: 0.3, dist: 9, target: [0, 0, 0] };
  const player = {
    getKinematics: () => ({ position: { x: 0, y: 0, z: 10 } }),
    getSnapshot: () => ({ state: 'idle' }),
  };
  assert.equal(camInstance.getMode(), 'static');
  assert.equal(bridge.camera.setPlayerActive(true), true);
  assert.equal(bridge.camera.update(0.016, player).ok, true, 'static camera update is a no-op');
  const enabled = bridge.camera.setMode('follow');
  assert.equal(enabled.ok, true);
  assert.equal(camInstance.getMode(), 'follow');

  // First follow frame with no seeded cam target starts on the player.
  assert.equal(bridge.camera.update(0.016, player).ok, true);
  assert.equal(bridge.camera.applyTo(cam).ok, true);
  approx(cam.target[0], 0, 1e-9, 'target x seeded to player x');
  approx(cam.target[1], 0 + 1.6, 1e-9, 'target y seeded to player eye height');
  approx(cam.target[2], 10, 1e-9, 'target z seeded to player z');

  // Dragging guard from the bridge yields the follow with zero mutation.
  bridge.camera.setDragging(true);
  const yielded = bridge.camera.update(0.016, player);
  assert.equal(yielded.yielded, 'dragging');
  assert.equal(bridge.camera.applyTo(cam).ok, false, 'applyTo blocked after a yielded frame');
  bridge.camera.setDragging(false);
  assert.equal(bridge.camera.update(0.016, player).ok, true);
  assert.equal(bridge.camera.applyTo(cam).ok, true);

  // measurePage guard locks follow and applyTo.
  bridge.camera.setMeasurePage(true);
  const mp = bridge.camera.update(0.016, player);
  assert.equal(mp.yielded, 'measure_page');
  assert.equal(bridge.camera.applyTo(cam).ok, false);
  assert.equal(bridge.camera.setMode('follow', cam).ok, false);
  assert.equal(bridge.camera.setMode('follow', cam).reason, 'measure_page_locked');
  bridge.camera.setMeasurePage(false);
  assert.equal(bridge.camera.update(0.016, player).ok, true);
  assert.equal(bridge.camera.applyTo(cam).ok, true);
});

// ---------------------------------------------------------------------------
// 7. P1.4a v1.4.2 integration
// ---------------------------------------------------------------------------

test('P1.4a resolveMove on bridge primitives: free move, wall stop, wall slide, bounds clamp', () => {
  const bridge = makeBridge(baseWorld());
  const free = bridge.collision.resolveMove({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 2 });
  assert.equal(free.ok, true);
  assert.equal(free.degraded, false, 'raycast2D present -> not degraded');
  assert.equal(free.degradedReason, null);
  approx(free.position.x, 1, 1e-9, 'free x');
  approx(free.position.z, 2, 1e-9, 'free z');
  assert.equal(free.grounded, true);

  // Walking straight into the wall is blocked and stops short of it.
  const intoWall = bridge.collision.resolveMove({ x: 3.6, y: 0, z: 0 }, { x: 4.5, y: 0, z: 0 });
  assert.equal(intoWall.ok, true);
  assert.equal(intoWall.blocked, true);
  assert.equal(intoWall.hit, true);
  assert.ok(intoWall.position.x < 4 - 0.35 + 1e-9, 'stops outside the wall radius');
  assert.ok(!bridge.collision.isBlocked(intoWall.position.x, intoWall.position.z, intoWall.position.y));
  assert.equal(intoWall.degraded, false);

  // Sliding parallel to the wall is allowed.
  const slide = bridge.collision.resolveMove({ x: 3.6, y: 0, z: -3 }, { x: 3.6, y: 0, z: -2 });
  assert.equal(slide.ok, true);
  approx(slide.position.z, -2, 1e-9, 'slide z');
  approx(slide.position.x, 3.6, 1e-9, 'slide x');

  // World bounds from the bridge (not P1.4a's default) clamp the move.
  const clampRes = bridge.collision.resolveMove({ x: 49, y: 0, z: 0 }, { x: 60, y: 0, z: 0 });
  assert.equal(clampRes.ok, true);
  assert.equal(clampRes.clampedByBounds, true);
  approx(clampRes.position.x, 49.65, 1e-9, 'clamped to maxX - radius');
  const outPrev = bridge.collision.resolveMove({ x: 60, y: 0, z: 0 }, { x: 59, y: 0, z: 0 });
  assert.equal(outPrev.ok, false);
  assert.equal(outPrev.reason, 'prev_out_of_bounds');
});

test('P1.4a anti-tunneling stops at a thin wall via bridge raycast2D', () => {
  const bridge = makeBridge({
    bounds: SMALL_BOUNDS,
    obstacles: [{ minX: 4, maxX: 4.2, minZ: -5, maxZ: 5, minY: 0, maxY: 3 }],
    surfaces: [{ type: 'floor', minX: -50, maxX: 50, minZ: -50, maxZ: 50, y: 0 }],
  });
  const r = bridge.collision.resolveMove({ x: 3, y: 0, z: 0 }, { x: 5, y: 0, z: 0 });
  assert.equal(r.ok, true);
  assert.equal(r.blocked, true);
  assert.ok(r.position.x <= 4 - 0.35 + 1e-9, 'never crosses the thin wall');
  assert.equal(bridge.collision.raycast2D(3, 0, 5, 0, 0).hit, true);
});

test('P1.4a fails closed on missing ground: resolveMove rejects and returns exact prevPos', () => {
  const bridge = makeBridge({
    bounds: SMALL_BOUNDS,
    obstacles: [],
    surfaces: [],
    spawns: [],
  });
  const prev = { x: 2, y: 0, z: 3 };
  const r = bridge.collision.resolveMove(prev, { x: 2.2, y: 0, z: 3 });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'invalid_ground_y');
  assert.equal(r.position.x, 2);
  assert.equal(r.position.z, 3);
  // No collision module injected: the bridge's own resolveMove fails closed.
  const bare = createSanaaBridge(baseWorld());
  const u = bare.collision.resolveMove({ x: 2, y: 0, z: 3 }, { x: 2.2, y: 0, z: 3 });
  assert.equal(u.ok, false);
  assert.equal(u.reason, 'collision-unavailable');
  assert.equal(u.blocked, true);
  assert.equal(u.position.x, 2);
  assert.equal(bare.collision.hasSystem, false);
});

// ---------------------------------------------------------------------------
// 8. SANAA-003 integration (adapter + controller)
// ---------------------------------------------------------------------------

test('controller over bridge seam: spawn, walk/run speeds and animation thresholds align with RUN_MIN_SPEED=7', () => {
  const bridge = makeBridge(baseWorld());
  const safe = bridge.spawn.getSafeSpawn();
  const controller = makeController(bridge, { spawn: safe });
  assert.equal(bridge.config.movement.runMinSpeed, 7);
  assert.equal(bridge.config.movement.runMinSpeed, controllerModule.RUN_MIN_SPEED);
  assert.equal(bridge.config.movement.runMinSpeed, characterModule.RUN_MIN_SPEED);
  assert.equal(controllerModule.RUN_MIN_SPEED, 7);
  assert.equal(characterModule.RUN_MIN_SPEED, 7);
  assert.ok(bridge.config.movement.runSpeed > 7, 'run speed is above the run threshold');
  assert.ok(bridge.config.movement.walkSpeed <= 7, 'walk speed is at/below the run threshold');
  const charState = (speed) => characterModule.transitionCharacterState(
    characterModule.createCharacterState(),
    { grounded: true, speed }
  );
  assert.equal(charState(bridge.config.movement.walkSpeed).animation, 'walk');
  assert.equal(charState(bridge.config.movement.runSpeed).animation, 'run');
  assert.equal(charState(7).animation, 'walk', 'exactly 7 is still walk (<=)');
  assert.equal(charState(7.01).animation, 'run');

  const walk = controller.step(0.05, { forward: true, back: false, left: false, right: false, run: false, jump: false });
  assert.equal(walk.ok, true);
  assert.equal(walk.animation, 'walk');
  approx(walk.moved / 0.05, 4.5, 1e-6, 'walk speed 4.5');
  const stWalk = controller.getState();
  approx(stWalk.position.z, -0.225, 1e-9, 'yaw=0 forward moves toward -Z');
  approx(stWalk.position.x, 0, 1e-9, 'no x drift');

  const run = controller.step(0.05, { forward: true, back: false, left: false, right: false, run: true, jump: false });
  assert.equal(run.ok, true);
  assert.equal(run.animation, 'run');
  approx(run.moved / 0.05, 9, 1e-6, 'run speed 9');
});

test('axes calibration: yaw=0 faces -Z, right is +X, rotation maps forward correctly', () => {
  const bridge = makeBridge(baseWorld());
  const safe = bridge.spawn.getSafeSpawn();
  assert.deepEqual(bridge.config.axes, { forwardAxis: '-Z', yawZeroFaces: '-Z', rightAxis: '+X' });

  const c0 = makeController(bridge, { spawn: safe, facingYaw: 0 });
  const fwd0 = c0.step(0.05, { forward: true, back: false, left: false, right: false, run: false, jump: false });
  assert.equal(fwd0.ok, true);
  approx(c0.getState().position.z, -0.225, 1e-9, 'yaw 0 forward -> -Z');
  approx(c0.getState().position.x, 0, 1e-9, 'yaw 0 forward -> x unchanged');

  const c1 = makeController(bridge, { spawn: safe, facingYaw: 0 });
  const right = c1.step(0.05, { forward: false, back: false, left: false, right: true, run: false, jump: false });
  assert.equal(right.ok, true);
  approx(c1.getState().position.x, 0.225, 1e-9, 'yaw 0 right -> +X');
  approx(c1.getState().position.z, 0, 1e-9, 'right -> z unchanged');

  const c2 = makeController(bridge, { spawn: safe, facingYaw: Math.PI / 2 });
  const fwd2 = c2.step(0.05, { forward: true, back: false, left: false, right: false, run: false, jump: false });
  assert.equal(fwd2.ok, true);
  approx(c2.getState().position.x, 0.225, 1e-9, 'yaw pi/2 forward -> +X');
  approx(c2.getState().position.z, 0, 1e-9, 'yaw pi/2 forward -> z unchanged');
});

test('scale calibration: capsule 0.35 x 1.75 matches the SANAA-003 character descriptor', () => {
  const bridge = makeBridge(baseWorld());
  const p = characterModule.CHARACTER_DESCRIPTOR.proportions;
  assert.equal(p.heightUnits, 1.75);
  assert.equal(p.capsuleHeightUnits, 1.75);
  assert.equal(p.capsuleRadiusUnits, 0.35);
  assert.equal(bridge.config.capsule.radius, p.capsuleRadiusUnits);
  assert.equal(bridge.config.capsule.height, p.heightUnits);
  assert.equal(bridge.config.capsule.height, p.capsuleHeightUnits);
  assert.equal(bridgeModule.CAPSULE_RADIUS, 0.35);
  assert.equal(bridgeModule.CAPSULE_HEIGHT, 1.75);
});

test('controller walk into a building stops outside it and never ends blocked', () => {
  const bridge = makeBridge(baseWorld());
  const controller = makeController(bridge, { spawn: { x: 2, y: 0, z: 0 }, facingYaw: Math.PI / 2 });
  const input = { forward: true, back: false, left: false, right: false, run: true, jump: false };
  let steps = 0;
  let stoppedFrames = 0;
  for (let i = 0; i < 60; i += 1) {
    const r = controller.step(0.05, input);
    steps += 1;
    if (r.moved < 1e-9) stoppedFrames += 1;
    const pos = controller.getState().position;
    assert.equal(bridge.collision.isBlocked(pos.x, pos.z, pos.y), false, 'player never penetrates the wall');
  }
  assert.equal(steps, 60);
  assert.ok(stoppedFrames > 40, 'once against the wall, frames stop advancing');
  const pos = controller.getState().position;
  assert.ok(pos.x < 4 - 0.35 + 1e-9, 'stopped outside the wall radius');
  approx(pos.x, 4 - 0.35, 1e-6, 'resolved contact position against the wall');
  assert.equal(controller.getState().groundState, 'grounded');
});

test('controller climbs a ramp from y=0 to y≈2 with groundState grounded', () => {
  const bridge = makeBridge(baseWorld({
    obstacles: [],
    surfaces: [
      { type: 'floor', minX: -50, maxX: 50, minZ: -50, maxZ: 50, y: 0 },
      { type: 'ramp', axis: 'x', minX: 2, maxX: 6, minZ: -2, maxZ: 2, y0: 0, y1: 2 },
    ],
  }));
  const controller = makeController(bridge, { spawn: { x: 1.5, y: 0, z: 0 }, facingYaw: Math.PI / 2 });
  const input = { forward: true, back: false, left: false, right: false, run: false, jump: false };
  let sawGroundedOnRamp = false;
  for (let i = 0; i < 14; i += 1) {
    const r = controller.step(0.05, input);
    assert.equal(r.ok, true, `step ${i} ok`);
    if (controller.getState().position.x > 2.5 && r.grounded) sawGroundedOnRamp = true;
  }
  const st = controller.getState();
  assert.ok(sawGroundedOnRamp, 'grounded on the ramp');
  assert.ok(st.position.x > 4, 'moved up the ramp');
  assert.ok(st.position.y > 0.8 && st.position.y <= 2 + 1e-9, 'y follows the ramp height');
  assert.equal(st.groundState, 'grounded');
  const expected = bridge.world.groundHeightAt(st.position.x, st.position.z, st.position.y);
  approx(st.position.y, expected, 1e-9, 'standing exactly on the ramp surface');
});

test('controller at a map edge fails closed (no ground -> move rejected, cannot leave the floor)', () => {
  const bridge = makeBridge({
    bounds: SMALL_BOUNDS,
    obstacles: [],
    surfaces: [{ type: 'floor', minX: 10, maxX: 30, minZ: -10, maxZ: 10, y: 0 }],
    spawns: [{ x: 15, z: 0, y: 0 }, { x: 0, z: 0, y: 0 }],
  });
  const safe = bridge.spawn.getSafeSpawn();
  assert.deepEqual(safe, { x: 15, y: 0, z: 0, yaw: 0 }, 'void candidate skipped, valid candidate found');
  const controller = makeController(bridge, { spawn: safe, facingYaw: -Math.PI / 2 });
  const input = { forward: true, back: false, left: false, right: false, run: true, jump: false };
  for (let i = 0; i < 40; i += 1) controller.step(0.05, input);
  const pos = controller.getState().position;
  assert.ok(pos.x >= 10, 'stays on the floor (x >= 10); missing ground fails closed');
  assert.equal(bridge.world.groundHeightAt(9.9, 0, 0), null, 'beyond the floor edge there is no ground');
  // Step attempt beyond the floor edge is rejected.
  const atEdge = controller.getState();
  const before = { ...atEdge.position };
  const edgeStep = controller.step(0.05, { forward: true, back: false, left: false, right: false, run: true, jump: false });
  assert.equal(edgeStep.ok, false, 'step past the floor edge is rejected');
  assert.deepEqual({ ...controller.getState().position }, before, 'position unchanged at the edge');
});

test('controller with no ground world reports groundState unknown and rejects movement', () => {
  const emptyBridge = makeBridge({ bounds: SMALL_BOUNDS, obstacles: [], surfaces: [], spawns: [] });
  assert.equal(emptyBridge.spawn.getSafeSpawn(), null);
  const controller = makeController(emptyBridge, { spawn: { x: 0, y: 0, z: 0 } });
  assert.equal(controller.getState().groundState, 'unknown');
  const r = controller.step(0.05, { forward: true, back: false, left: false, right: false, run: false, jump: false });
  assert.equal(r.ok, false);
  assert.deepEqual(controller.getState().position, { x: 0, y: 0, z: 0 });
  assert.equal(controller.getState().groundState, 'unknown');
});

test('controller jump from ground rises then lands back on the floor (gravity + ground query)', () => {
  const bridge = makeBridge(baseWorld({ obstacles: [] }));
  const controller = makeController(bridge, { spawn: { x: 0, y: 0, z: 0 } });
  const jump = controller.step(0.05, { forward: false, back: false, left: false, right: false, run: false, jump: true });
  assert.equal(jump.ok, true);
  assert.equal(jump.animation, 'jump');
  assert.ok(jump.position.y > 0.2, 'rises on jump');
  let landed = false;
  for (let i = 0; i < 40; i += 1) {
    const r = controller.step(0.05, { forward: false, back: false, left: false, right: false, run: false, jump: false });
    if (r.grounded) {
      landed = true;
      approx(controller.getState().position.y, 0, 1e-9, 'lands on the floor y=0');
      break;
    }
  }
  assert.equal(landed, true, 'lands back on ground within 2s');
});

test('two elevation layers: bridge deck walkable at y=5, street underneath at y=0', () => {
  const bridge = makeBridge(baseWorld({
    obstacles: [
      { minX: -6, maxX: 6, minZ: -3, maxZ: 3, minY: 4.6, maxY: 4.95 }, // deck underside slab
    ],
    surfaces: [
      { type: 'floor', minX: -50, maxX: 50, minZ: -50, maxZ: 50, y: 0 },
      { type: 'floor', minX: -6, maxX: 6, minZ: -3, maxZ: 3, y: 5 },
    ],
  }));
  assert.equal(bridge.world.groundHeightAt(0, 0, 0.06), 0, 'street under the deck');
  assert.equal(bridge.world.groundHeightAt(0, 0, 5.02), 5, 'deck');
  assert.equal(bridge.collision.isBlocked(0, 0, 0), false, 'walking under the deck is free');
  assert.equal(bridge.spawn.validatePlacement({ x: 0, y: 5, z: 0 }), true, 'spawn on the deck is valid');
  const controller = makeController(bridge, { spawn: { x: 0, y: 5, z: 0 }, facingYaw: Math.PI / 2 });
  const r = controller.step(0.05, { forward: true, back: false, left: false, right: false, run: false, jump: false });
  assert.equal(r.ok, true);
  approx(controller.getState().position.y, 5, 1e-9, 'stays on deck height y=5');
  assert.equal(controller.getState().groundState, 'grounded');
});

// ---------------------------------------------------------------------------
// 9. determinism + zero-allocation result reuse + stats
// ---------------------------------------------------------------------------

test('determinism: two bridges from the same data answer every sample identically', () => {
  const world = baseWorld();
  const a = makeBridge(world);
  const b = makeBridge(world);
  for (let i = 0; i < 100; i += 1) {
    const x = -12 + i * 0.25;
    const z = -6 + (i % 13) * 0.9;
    assert.equal(a.collision.isBlocked(x, z, 0), b.collision.isBlocked(x, z, 0));
    assert.deepEqual({ ...a.collision.queryCircle(x, z, 0.35, 0) }, { ...b.collision.queryCircle(x, z, 0.35, 0) });
    assert.deepEqual({ ...a.collision.raycast2D(x, z, x + 4, z + 2, 0) }, { ...b.collision.raycast2D(x, z, x + 4, z + 2, 0) });
    assert.equal(a.world.groundHeightAt(x, z, 0.06), b.world.groundHeightAt(x, z, 0.06));
  }
});

test('zero-allocation result reuse: miss/hit objects keep their identity and guards stay stable', () => {
  const bridge = makeBridge(baseWorld());
  const missA = bridge.collision.queryCircle(-40, -40, 0.35, 0);
  const missB = bridge.collision.queryCircle(-41, -41, 0.35, 0);
  assert.equal(missA, missB);
  const rayA = bridge.collision.raycast2D(-40, -40, -39, -40, 0);
  const rayB = bridge.collision.raycast2D(-40, -39, -39, -39, 0);
  assert.equal(rayA, rayB);
  assert.equal(bridge.camera.getGuards(), bridge.camera.getGuards());
});

test('stats counters track every query kind and reset cleanly', () => {
  const bridge = makeBridge(baseWorld());
  bridge.resetStats();
  bridge.collision.isBlocked(0, 0, 0);
  bridge.collision.queryCircle(0, 0, 0.35, 0);
  bridge.collision.queryCircle(0, 0, 0.35, 0);
  bridge.collision.raycast2D(0, 0, 3, 0, 0);
  bridge.world.groundHeightAt(0, 0, 0.06);
  bridge.collision.resolveMove({ x: 0, y: 0, z: 0 }, { x: 0.1, y: 0, z: 0 });
  const stats = bridge.getStats();
  assert.equal(stats.blockedQueries >= 1, true);
  assert.equal(stats.circleQueries >= 2, true);
  assert.equal(stats.rayQueries >= 1, true);
  assert.equal(stats.groundQueries >= 1, true);
  assert.equal(stats.resolveCalls, 1);
  assert.equal(stats.totalQueries, stats.blockedQueries + stats.circleQueries + stats.rayQueries + stats.groundQueries);
  bridge.resetStats();
  assert.equal(bridge.getStats().totalQueries, 0);
});

test('bridge index counts and build timing are exposed (grid over 2000-box fixture)', () => {
  const { world, meta } = makeSyntheticCity();
  assert.equal(meta.boxCount, 2000);
  const bridge = makeBridge(world);
  const counts = bridge.world.counts;
  assert.equal(counts.obstacles, 2000);
  assert.ok(counts.cellsX > 0 && counts.cellsZ > 0);
  assert.ok(counts.obstacleNodes > 0);
  assert.ok(Number.isFinite(counts.buildMs) && counts.buildMs >= 0);
  const safe = bridge.spawn.getSafeSpawn();
  assert.ok(safe, 'synthetic city has a safe spawn');
  assert.equal(bridge.spawn.validatePlacement(safe), true);
  assert.equal(bridge.collision.isBlocked(meta.hotPoint.x, meta.hotPoint.z, 0), false, 'hot point is a free spot');
  const box = world.obstacles[0];
  const hit = bridge.collision.raycast2D(meta.hotPoint.x, meta.hotPoint.z, (box.minX + box.maxX) / 2, (box.minZ + box.maxZ) / 2, 0);
  assert.equal(hit.hit, true, 'a ray from the hot point into a building must hit');
  assert.ok(hit.t >= 0 && hit.t <= 1);
});

console.log(`\nTOTAL: passed ${passed}, failures ${failed}`);
if (failed > 0) process.exit(1);
