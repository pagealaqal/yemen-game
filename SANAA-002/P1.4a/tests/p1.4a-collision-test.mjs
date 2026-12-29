import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(root, 'dev/js/sanaa-collision.js'), 'utf8');
const { createCollisionSystem, CONFIG, DEFAULT_BOUNDS, version } = createRequire(import.meta.url)('../dev/js/sanaa-collision.js');
const noRay = (extra = {}) => ({ isBlocked: () => false, queryCircle: () => ({ hit: false, nx: 0, nz: 0, depth: 0 }), groundHeightAt: () => 0.06, ...extra });
const fullDeps = (extra = {}) => noRay({ raycast2D: () => ({ hit: false }), ...extra });
const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

test('exports, deep freeze, non-mutation, raycast2D degraded disclosure, and static guarantees', () => {
  assert.equal(version, '1.4.2');
  assert.deepEqual(CONFIG, { PLAYER_RADIUS: 0.35, GROUND_EPS: 0.05, MAX_RESOLVE_ITERS: 3, MAX_SUBSTEP_DIST: 0.35, MAX_SUBSTEPS: 32, MAX_DEPTH_RATIO: 2 });
  assert.deepEqual(DEFAULT_BOUNDS, { minX: -1050, maxX: 750, minZ: -1050, maxZ: 1260 });
  const prev = { x: 0, y: 0.06, z: 0 }, next = { x: 1, y: 0.06, z: 2 };
  const rOk = createCollisionSystem(fullDeps()).resolveMove(prev, next);
  assert.equal(rOk.ok && !rOk.degraded && rOk.degradedReason === null && rOk.grounded && !rOk.blocked, true);
  assert.equal(Object.isFrozen(rOk) && Object.isFrozen(rOk.position) && Object.isFrozen(rOk.normal), true);
  assert.deepEqual([prev.x, prev.y, prev.z, next.x, next.y, next.z], [0, 0.06, 0, 1, 0.06, 2]);
  const rDeg = createCollisionSystem(noRay()).resolveMove(prev, next);
  assert.equal(rDeg.ok && rDeg.degraded === true && rDeg.degradedReason === 'missing_raycast2d', true);
  assert.equal(/requestAnimationFrame|setInterval|setTimeout|addEventListener|preventDefault|stopPropagation|https?:\/\/|fetch\(|child_process|eval\(|process\.env/.test(src), false);
});

test('bounds clamp on all 4 sides and reject prevPos outside bounds', () => {
  const sys = createCollisionSystem(fullDeps()), b = { minX: -10, maxX: 10, minZ: -10, maxZ: 10 }, r = CONFIG.PLAYER_RADIUS;
  assert.equal(near(sys.resolveMove({ x: 0, y: 0.06, z: 0 }, { x: -20, y: 0.06, z: 0 }, { bounds: b }).position.x, -10 + r), true);
  assert.equal(near(sys.resolveMove({ x: 0, y: 0.06, z: 0 }, { x: 20, y: 0.06, z: 0 }, { bounds: b }).position.x, 10 - r), true);
  assert.equal(near(sys.resolveMove({ x: 0, y: 0.06, z: 0 }, { x: 0, y: 0.06, z: -20 }, { bounds: b }).position.z, -10 + r), true);
  assert.equal(near(sys.resolveMove({ x: 0, y: 0.06, z: 0 }, { x: 0, y: 0.06, z: 20 }, { bounds: b }).position.z, 10 - r), true);
  const outPrev = sys.resolveMove({ x: -20, y: 0.06, z: 0 }, { x: -19, y: 0.06, z: 0 }, { bounds: b });
  assert.equal(outPrev.ok === false && outPrev.reason === 'prev_out_of_bounds' && outPrev.position.x === -20 && outPrev.blocked, true);
});

test('anti-tunneling (substeps & raycast2D) and hard MAX_SUBSTEPS=32 cap', () => {
  const rSub = createCollisionSystem(noRay({ isBlocked: (x, z) => z >= 2.0 && z <= 2.2 })).resolveMove({ x: 0, y: 0.06, z: 0 }, { x: 0, y: 0.06, z: 5 });
  assert.equal(rSub.ok && rSub.blocked && rSub.position.z < 2.0, true);
  const rRay = createCollisionSystem(fullDeps({ raycast2D: (x0, z0, x1, z1) => ({ hit: true, x: 0, z: 2.0, t: (2.0 - z0) / (z1 - z0) }) })).resolveMove({ x: 0, y: 0.06, z: 0 }, { x: 0, y: 0.06, z: 10 });
  assert.equal(rRay.ok && rRay.blocked && rRay.hit && rRay.position.z < 2.0, true);
  const rCap = createCollisionSystem(noRay()).resolveMove({ x: 0, y: 0.06, z: 0 }, { x: 0, y: 0.06, z: 20 });
  assert.equal(rCap.ok === false && rCap.reason === 'substeps_exceeded' && rCap.position.z === 0, true);
});

test('grounding respects descending/GROUND_EPS and passes refY for two elevation layers', () => {
  const seen = [];
  const sys = createCollisionSystem(fullDeps({ groundHeightAt: (x, z, refY) => { seen.push(refY); return refY > 3 ? 5.0 : 0.06; } }));
  const up = sys.resolveMove({ x: 0, y: 0.06, z: 0 }, { x: 0, y: 0.1, z: 0.5 });
  const deck = sys.resolveMove({ x: 0, y: 5.02, z: 0 }, { x: 0, y: 5.01, z: 0.5 });
  assert.equal(up.ok && !up.grounded && near(up.position.y, 0.1) && deck.ok && deck.grounded && near(deck.position.y, 5.0), true);
  assert.deepEqual(seen, [0.06, 5.02]);
});

test('full rollback on later substep exhaustion, depth cap, bad/throwing deps, and invalid inputs', () => {
  // Reproduces Cue #787: substep 1 passes (z<0.6), later substep exhausts 3 iters -> MUST return exact prevPos (z=0).
  const rLater = createCollisionSystem(fullDeps({ queryCircle: (x, z) => (z >= 0.6 ? { hit: true, nx: 0, nz: -1, depth: 0.01 } : { hit: false, nx: 0, nz: 0, depth: 0 }) })).resolveMove({ x: 0, y: 0.06, z: 0 }, { x: 0, y: 0.06, z: 1 });
  assert.equal(rLater.ok === false && rLater.reason === 'resolve_exhausted' && rLater.blocked && rLater.position.z === 0, true);
  // Reproduces muse2 #789: absurd depth=1e9 rejected cleanly with ok:false and prevPos.
  let once = true;
  const rHuge = createCollisionSystem(fullDeps({ queryCircle: () => (once ? (once = false, { hit: true, nx: 1, nz: 0, depth: 1e9 }) : { hit: false, nx: 0, nz: 0, depth: 0 }) })).resolveMove({ x: 0, y: 0.06, z: 0 }, { x: 0.5, y: 0.06, z: 0 });
  assert.equal(rHuge.ok === false && rHuge.reason === 'invalid_circle_depth' && rHuge.position.x === 0, true);
  const badDeps = [
    fullDeps({ queryCircle: () => ({ hit: true, nx: 0, nz: 0, depth: 0.2 }) }),
    fullDeps({ queryCircle: () => ({ hit: true, nx: 1, nz: 0, depth: NaN }) }),
    fullDeps({ queryCircle: () => { throw new Error('boom'); } }),
    fullDeps({ groundHeightAt: () => Infinity }),
    fullDeps({ isBlocked: () => { throw new Error('boom'); } }),
    fullDeps({ raycast2D: () => ({ hit: true, x: 0, z: 0, t: NaN }) }),
  ];
  for (const deps of badDeps) {
    const r = createCollisionSystem(deps).resolveMove({ x: 2, y: 0.06, z: 3 }, { x: 2.2, y: 0.06, z: 3 });
    assert.equal(r.ok === false && r.blocked && r.position.x === 2 && r.position.z === 3, true);
  }
  for (const bad of [{ hit: false, nx: NaN, nz: 0, depth: 0 }, { hit: false, nx: 0, nz: Infinity, depth: 0 }, { hit: false, nx: 0, nz: 0, depth: NaN }]) {
    const r = createCollisionSystem(fullDeps({ queryCircle: () => bad })).resolveMove({ x: 2, y: 0.06, z: 3 }, { x: 2.2, y: 0.06, z: 3 });
    assert.equal(r.ok === false && r.reason === 'invalid_circle_result' && r.position.x === 2 && r.position.z === 3, true);
  }
  const bareNoHit = createCollisionSystem(fullDeps({ queryCircle: () => ({ hit: false }) })).resolveMove({ x: 2, y: 0.06, z: 3 }, { x: 2.2, y: 0.06, z: 3 });
  assert.equal(bareNoHit.ok && bareNoHit.position.x > 2 && bareNoHit.reason === null, true);
  const hitMissing = createCollisionSystem(fullDeps({ queryCircle: () => ({ hit: true, nx: 1, nz: 0 }) })).resolveMove({ x: 2, y: 0.06, z: 3 }, { x: 2.2, y: 0.06, z: 3 });
  assert.equal(hitMissing.ok === false && hitMissing.reason === 'invalid_circle_result' && hitMissing.position.x === 2, true);
  assert.equal(createCollisionSystem(fullDeps()).resolveMove({ x: NaN, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }).ok, false);
  assert.equal(createCollisionSystem(fullDeps()).resolveMove({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { radius: -1 }).ok, false);
  assert.equal(createCollisionSystem(fullDeps()).resolveMove({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { bounds: { minX: 0, maxX: 0.2, minZ: 0, maxZ: 10 } }).ok, false);
});
