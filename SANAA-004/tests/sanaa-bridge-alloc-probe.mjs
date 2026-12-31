// SANAA-004 allocation probe (child process of sanaa-bridge-perf.mjs).
// Run with a small young generation so any per-call allocation shows up as
// GC events:
//   node --max-semi-space-size=1 SANAA-004/tests/sanaa-bridge-alloc-probe.mjs <mode> [calls]
//
// modes:
//   bridge    each zero-allocation bridge path gets its own small loop
//             (isBlocked, queryCircle, raycast2D, groundHeightAt,
//             time.update, camera.getGuards); every loop must show 0 GC events
//   noop      empty loop (baseline: must be 0 GC events)
//   control   fresh object per call (must be > 0 GC events: proves the
//             counter detects allocations)
//   p14a      P1.4a v1.4.2 resolveMove via the bridge (observation only;
//             the frozen P1.4a module allocates its frozen result objects)
//
// Prints one JSON line with gcEvents (PerformanceObserver 'gc' entries during
// the measured loops) after 50,000 warm-up calls per loop.

import { PerformanceObserver } from 'node:perf_hooks';
import { createRequire } from 'node:module';
import { makeSyntheticCity } from './fixtures/city.mjs';

const require = createRequire(import.meta.url);
const bridgeModule = require('../dev/js/sanaa-bridge.js');
const collisionModule = require('../dev/js/vendor/P1.4a/sanaa-collision.js');

const mode = process.argv[2] || 'bridge';
const calls = Number(process.argv[3] || 200000);
const WARMUP = 50000;
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

const { world, meta } = makeSyntheticCity();
const bridge = bridgeModule.createSanaaBridge(world, { collision: collisionModule });

const pts = meta.samplePoints;
const ptsX = Float64Array.from(pts.map((p) => p.x));
const ptsZ = Float64Array.from(pts.map((p) => p.z));
const ptLen = ptsX.length;
// Mixed point set: free sample points plus obstacle-centre points (hits),
// so the hit as well as the miss path is exercised.
const hitCount = Math.min(64, world.obstacles.length);
const mixX = new Float64Array(ptLen + hitCount);
const mixZ = new Float64Array(ptLen + hitCount);
mixX.set(ptsX, 0);
mixZ.set(ptsZ, 0);
for (let h = 0; h < hitCount; h += 1) {
  const ob = world.obstacles[h];
  mixX[ptLen + h] = (ob.minX + ob.maxX) / 2;
  mixZ[ptLen + h] = (ob.minZ + ob.maxZ) / 2;
}
const mixLen = mixX.length;
const rays = meta.sampleRays;
const raysX0 = Float64Array.from(rays.map((r) => r.x0));
const raysZ0 = Float64Array.from(rays.map((r) => r.z0));
const raysX1 = Float64Array.from(rays.map((r) => r.x1));
const raysZ1 = Float64Array.from(rays.map((r) => r.z1));
const rayLen = raysX0.length;

let escape = null;

const components = [];

if (mode === 'noop') {
  components.push({
    name: 'noop',
    run: (n) => {
      let s = 0;
      for (let k = 0; k < n; k += 1) s += k & 1;
      return s;
    },
  });
} else if (mode === 'control') {
  components.push({
    name: 'control',
    run: (n) => {
      let s = 0;
      for (let k = 0; k < n; k += 1) {
        const o = { hit: (k & 1) === 0, nx: 0.1, nz: 0.2, depth: 0.3 };
        escape = o;
        s += o.hit ? 1 : 0;
      }
      return s;
    },
  });
} else if (mode === 'p14a') {
  const prev = { x: 0, y: 0, z: 0 };
  const next = { x: 0.1, y: 0, z: 0 };
  components.push({
    name: 'p14aResolveMove',
    run: (n) => {
      let s = 0;
      for (let k = 0; k < n; k += 1) s += bridge.collision.resolveMove(prev, next).ok ? 1 : 0;
      return s;
    },
  });
} else {
  const isBlocked = bridge.collision.isBlocked;
  const queryCircle = bridge.collision.queryCircle;
  const raycast2D = bridge.collision.raycast2D;
  const groundHeightAt = bridge.world.groundHeightAt;
  const timeUpdate = bridge.time.update;
  const getGuards = bridge.camera.getGuards;

  let idx = 0;
  let idxMix = 0;
  components.push({
    name: 'isBlocked',
    run: (n) => {
      let s = 0;
      for (let k = 0; k < n; k += 1) {
        if (idxMix === mixLen) idxMix = 0;
        s += isBlocked(mixX[idxMix], mixZ[idxMix], 0) ? 1 : 0;
        idxMix += 1;
      }
      return s;
    },
  });
  components.push({
    name: 'queryCircle',
    run: (n) => {
      let s = 0;
      for (let k = 0; k < n; k += 1) {
        if (idxMix === mixLen) idxMix = 0;
        s += queryCircle(mixX[idxMix], mixZ[idxMix], 0.35, 0).hit ? 1 : 0;
        idxMix += 1;
      }
      return s;
    },
  });
  components.push({
    name: 'raycast2D',
    run: (n) => {
      let s = 0;
      for (let k = 0; k < n; k += 1) {
        if (idx === rayLen) idx = 0;
        s += raycast2D(raysX0[idx], raysZ0[idx], raysX1[idx], raysZ1[idx], 0).hit ? 1 : 0;
        idx += 1;
      }
      return s;
    },
  });
  components.push({
    name: 'groundHeightAt',
    run: (n) => {
      let s = 0;
      for (let k = 0; k < n; k += 1) {
        if (idx === ptLen) idx = 0;
        s += groundHeightAt(ptsX[idx], ptsZ[idx], 0) === null ? 0 : 1;
        idx += 1;
      }
      return s;
    },
  });
  components.push({
    name: 'timeUpdate',
    run: (n) => {
      let s = 0;
      for (let k = 0; k < n; k += 1) s += timeUpdate(1 / 60) > 0 ? 1 : 0;
      return s;
    },
  });
  components.push({
    name: 'getGuards',
    run: (n) => {
      let s = 0;
      for (let k = 0; k < n; k += 1) s += getGuards().dragging ? 1 : 0;
      return s;
    },
  });
}

const out = {
  mode,
  calls,
  warmup: WARMUP,
  components: {},
  gcEvents: 0,
  ms: 0,
  escape: 0,
};

for (const component of components) {
  let sink = component.run(WARMUP);
  await delay(15);
  let gcEvents = 0;
  const observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      if (entry.entryType === 'gc') gcEvents += 1;
    }
  });
  observer.observe({ entryTypes: ['gc'] });
  const t0 = performance.now();
  sink += component.run(calls);
  const t1 = performance.now();
  await delay(50);
  observer.disconnect();
  out.components[component.name] = { gcEvents, ms: Number((t1 - t0).toFixed(3)), sink: sink % 1000003 };
  out.gcEvents += gcEvents;
  out.ms = Number((out.ms + (t1 - t0)).toFixed(3));
}
out.escape = escape ? 1 : 0;

console.log(JSON.stringify(out));
process.exit(0);
