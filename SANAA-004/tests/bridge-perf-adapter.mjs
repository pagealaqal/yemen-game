// SANAA-004 bridge-perf adapter for Instinct's approved harness
// (Pachat #1378, sha256 0ccf4aed...) — createBridge, createStub and cases
// only, no test logic.
//
// Run from the repository root:
//   BRIDGE_ADAPTER=$PWD/SANAA-004/tests/bridge-perf-adapter.mjs \
//     node SANAA-004/tests/vendor/bridge-perf-harness.mjs 100000

import { createRequire } from 'node:module';
import { makeSyntheticCity } from './fixtures/city.mjs';

const require = createRequire(import.meta.url);
const bridgeModule = require('../dev/js/sanaa-bridge.js');
const collisionModule = require('../dev/js/vendor/P1.4a/sanaa-collision.js');

// Sample coordinates from the deterministic synthetic city (module load is
// outside the harness's measured index-build window).
const fixture = makeSyntheticCity({ seed: 1, obstacles: 2000 });
const meta = fixture.meta;
const ptsX = Float64Array.from(meta.samplePoints.map((p) => p.x));
const ptsZ = Float64Array.from(meta.samplePoints.map((p) => p.z));
const ptLen = ptsX.length;
const rays = meta.sampleRays;
const rayLen = rays.length;
const hot = meta.hotPoint;

export function createBridge({ seed = 1, boxCount = 2000 } = {}) {
  const { world } = makeSyntheticCity({ seed, obstacles: boxCount });
  return bridgeModule.createSanaaBridge(world, { collision: collisionModule });
}

export function createStub() {
  return bridgeModule.createSanaaBridge({
    bounds: { minX: -1050, maxX: 750, minZ: -1050, maxZ: 1260 },
    obstacles: [],
    surfaces: [],
    spawns: [],
  }, { collision: collisionModule });
}

function pi(i) {
  const k = i % ptLen;
  return k < 0 ? k + ptLen : k;
}

export const cases = {
  groundHeightAt: (bridge, i) => {
    const p = pi(i);
    return bridge.world.groundHeightAt(ptsX[p], ptsZ[p], 0.9);
  },
  isBlocked: (bridge, i) => {
    const p = pi(i);
    return bridge.collision.isBlocked(ptsX[p], ptsZ[p], 0.9);
  },
  queryCircle: (bridge, i) => {
    const p = pi(i);
    return bridge.collision.queryCircle(ptsX[p], ptsZ[p], 0.35, 0.9);
  },
  raycast2D: (bridge, i) => {
    const k = i % rayLen;
    const r = rays[k < 0 ? k + rayLen : k];
    return bridge.collision.raycast2D(r.x0, r.z0, r.x1, r.z1, 0.9);
  },
};

// Points around the densest block (the tight souq crossing is hotPoint).
export const worstCase = (i) => {
  const k = i % 4;
  const dx = k === 0 ? 0.2 : k === 1 ? -0.2 : k === 2 ? 0.1 : -0.1;
  return { x: hot.x + dx, z: hot.z };
};
