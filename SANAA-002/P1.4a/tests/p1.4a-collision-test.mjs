import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = fs.readFileSync(path.join(root, 'dev/js/sanaa-collision.js'), 'utf8');
const { createCollisionSystem, PLAYER_RADIUS, GROUND_EPS, MAX_RESOLVE_ITERS, MAX_SUBSTEP_DIST } = createRequire(import.meta.url)('../dev/js/sanaa-collision.js');
const base = { x: 0, y: 0, z: 0 };
const openDeps = { bounds: { minX: -2, maxX: 2, minZ: -2, maxZ: 2 }, isBlocked: () => false, queryCircle: () => ({ blocked: false }), groundHeightAt: () => 0 };

 test('contract constants and frozen public surface', () => {
  assert.equal(PLAYER_RADIUS, 0.35);
  assert.equal(GROUND_EPS, 0.05);
  assert.equal(MAX_RESOLVE_ITERS, 3);
  assert.equal(MAX_SUBSTEP_DIST, 0.35);
  const collision = createCollisionSystem(openDeps);
  assert.equal(collision.version, '1.4.0');
  assert.equal(Object.isFrozen(collision) && Object.isFrozen(collision.AREA), true);
});

test('small movement resolves without mutation and returns deeply frozen result', () => {
  const collision = createCollisionSystem(openDeps);
  const prev = { x: 0, y: 0, z: 0 }, next = { x: 0.2, y: 0, z: 0 };
  const result = collision.resolve(prev, next);
  assert.equal(result.ok, true);
  assert.deepEqual(result.position, next);
  assert.deepEqual(prev, { x: 0, y: 0, z: 0 });
  assert.equal(Object.isFrozen(result) && Object.isFrozen(result.position) && Object.isFrozen(result.normal), true);
  assert.equal(result.grounded, true);
});

test('large movement is subdivided and cannot tunnel through a thin obstacle', () => {
  const collision = createCollisionSystem({
    ...openDeps,
    queryCircle: (p) => p.x > 0.8 ? { blocked: true, normal: { x: -1, y: 0, z: 0 }, depth: p.x - 0.8 } : { blocked: false },
  });
  const result = collision.resolve(base, { x: 1.8, y: 0, z: 0 });
  assert.equal(result.ok, true);
  assert.equal(result.position.x <= 0.8 + 1e-9, true);
});

test('raycast2D is used and pushes a swept contact out safely', () => {
  let calls = 0;
  const collision = createCollisionSystem({
    ...openDeps,
    raycast2D: (_from, to) => { calls++; return to.x > 0.4 ? { blocked: true, normal: { x: -1, y: 0, z: 0 }, depth: to.x - 0.4 } : { blocked: false }; },
    queryCircle: () => ({ blocked: false }),
  });
  const result = collision.resolve(base, { x: 1, y: 0, z: 0 });
  assert.equal(result.ok, true);
  assert.equal(calls > 0, true);
  assert.equal(result.position.x <= 0.4 + 1e-9, true);
});

test('world bounds keep the player radius inside all four edges', () => {
  const collision = createCollisionSystem({ ...openDeps, bounds: { minX: -1, maxX: 1, minZ: -1, maxZ: 1 } });
  const result = collision.resolve({ x: 0, y: 0, z: 0 }, { x: 4, y: 0, z: -4 });
  assert.equal(result.ok, true);
  assert.deepEqual(result.position, { x: 1 - PLAYER_RADIUS, y: 0, z: -1 + PLAYER_RADIUS });
});

test('refY is passed to groundHeightAt and grounded is explicit', () => {
  let received;
  const collision = createCollisionSystem({ ...openDeps, groundHeightAt: (x, z, refY) => { received = [x, z, refY]; return 0; } });
  const result = collision.resolve({ x: 0, y: 0.2, z: 0 }, { x: 0, y: 0.02, z: 0 });
  assert.deepEqual(received, [0, 0, 0.2]);
  assert.equal(result.grounded, true);
  const airborne = collision.resolve({ x: 0, y: 0.2, z: 0 }, { x: 0, y: 0.3, z: 0 });
  assert.equal(airborne.grounded, false);
});

test('invalid contact values fail closed to the previous position', () => {
  const collision = createCollisionSystem({ ...openDeps, queryCircle: () => ({ blocked: true, normal: { x: NaN, y: 0, z: 0 }, depth: 1 }) });
  const result = collision.resolve(base, { x: 1, y: 0, z: 0 });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'invalid_query');
  assert.deepEqual(result.position, base);
});

test('bridge exceptions fail closed without throwing or partial writes', () => {
  for (const key of ['queryCircle', 'isBlocked', 'groundHeightAt', 'raycast2D']) {
    const deps = { ...openDeps, [key]: () => { throw new Error(key); } };
    const result = createCollisionSystem(deps).resolve(base, { x: 0.2, y: 0, z: 0 });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'bridge_exception');
    assert.deepEqual(result.position, base);
  }
});

test('three failed push-outs return the previous position', () => {
  const collision = createCollisionSystem({ ...openDeps, queryCircle: () => ({ blocked: true, normal: { x: 1, y: 0, z: 0 }, depth: 0.1 }) });
  const result = collision.resolve(base, { x: 0.2, y: 0, z: 0 });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'unresolved_collision');
  assert.deepEqual(result.position, base);
});

test('inputs and returned vectors remain independent and outputs are immutable', () => {
  const collision = createCollisionSystem(openDeps);
  const prev = { x: 0, y: 0, z: 0 }, next = { x: 0.2, y: 0, z: 0 };
  const result = collision.resolve(prev, next);
  next.x = 9; prev.x = 8;
  assert.equal(result.position.x, 0.2);
  assert.throws(() => { result.position.x = 4; }, TypeError);
  assert.equal(/requestAnimationFrame|setInterval|setTimeout|addEventListener|https?:\/\//.test(source), false);
});
