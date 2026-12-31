// SANAA-004 sanaa-bridge performance gate (Node, browser-free).
// Run from the repository root:
//   node SANAA-004/tests/sanaa-bridge-perf.mjs
//
// Budget (Instinct #1374, accepted muse2 #1375):
//   - index build <= 50 ms once at load (2000-box synthetic city)
//   - bridge queries: p95 <= 25 us, p99 <= 50 us, mean <= 25 us
//   - raycast2D: p95 <= 150 us (separate budget), p99 <= 300 us
//   - zero-allocation query path: <= 1 byte/call (fresh-object control proves the counter works)
//   - worst case (densest core point), not only the average, is measured
//   - measured in batches after warm-up, percentiles (not only mean), blank control loop
//   - full frame (time + SANAA-003 controller + P1.4a v1.4.2 + P1.3 v1.3.2 + 20 bridge queries):
//     total bridge share <= 1.0 ms/frame at 60 fps (p95)
//
// Writes SANAA-004/evidence/perf-results.json and exits 1 on any failed gate.

import { performance } from 'node:perf_hooks';
import { createRequire } from 'node:module';
import { writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { makeSyntheticCity } from './fixtures/city.mjs';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

const bridgeModule = require('../dev/js/sanaa-bridge.js');
const collisionModule = require('../dev/js/vendor/P1.4a/sanaa-collision.js');
const cameraModule = require('../dev/js/vendor/P1.3/sanaa-camera.js');
const controllerModule = require('../dev/js/vendor/SANAA-003/sanaa-player-controller.js');
const adapterModule = require('../dev/js/vendor/SANAA-003/sanaa-bridge-adapter.js');

const WARMUP_CALLS = 10000;
const BATCH = 200;
const BATCHES = 500; // 500 x 200 = 100,000 measured calls per benchmark
const FRAME_WARMUP = 300;
const FRAME_COUNT = 3000;

const GATES = Object.freeze({
  indexBuildP50Ms: 50,
  queryP95Us: 25,
  queryP99Us: 50,
  queryMeanUs: 25,
  rayP95Us: 150,
  rayP99Us: 300,
  allocBytesPerCall: 1.0,
  controlMinBytesPerCall: 8.0,
  frameP95Ms: 1.0,
});

const results = { gates: [], passed: 0, failed: 0 };
function gate(name, measured, limit, pass, unit) {
  const ok = Boolean(pass);
  results.gates.push({ name, measured, limit, unit, pass: ok });
  if (ok) {
    results.passed += 1;
    console.log(`ok - gate ${name}: ${formatNumber(measured)} ${unit} (limit ${formatNumber(limit)} ${unit})`);
  } else {
    results.failed += 1;
    console.log(`FAIL - gate ${name}: ${formatNumber(measured)} ${unit} (limit ${formatNumber(limit)} ${unit})`);
  }
}
function formatNumber(v) {
  if (typeof v !== 'number') return String(v);
  if (Math.abs(v) >= 100) return v.toFixed(1);
  if (Math.abs(v) >= 1) return v.toFixed(3);
  return v.toFixed(4);
}

function percentile(sorted, p) {
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[idx];
}

function summarize(samples) {
  const sorted = Float64Array.from(samples).sort();
  let sum = 0;
  for (let i = 0; i < sorted.length; i += 1) sum += sorted[i];
  return {
    n: sorted.length,
    mean: sum / sorted.length,
    p50: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    p99: percentile(sorted, 0.99),
    max: sorted[sorted.length - 1],
  };
}

// Per-call time in microseconds from timed batches after a warm-up.
// runBatch(n) executes n calls on a fixed sample rotation.
function benchLoop(runBatch) {
  runBatch(WARMUP_CALLS);
  const perCall = new Float64Array(BATCHES);
  for (let b = 0; b < BATCHES; b += 1) {
    const t0 = performance.now();
    runBatch(BATCH);
    const t1 = performance.now();
    perCall[b] = ((t1 - t0) * 1000) / BATCH;
  }
  return summarize(perCall);
}

// Allocation counter: a child process with a 1 MB young generation runs each
// bridge path 200,000 times after warm-up and reports GC events collected by
// PerformanceObserver. 0 events = no per-call allocation; a fresh-object
// control must show events, proving the counter detects allocations.
function runAllocProbe(mode) {
  const probePath = join(here, 'sanaa-bridge-alloc-probe.mjs');
  const out = execFileSync(process.execPath, ['--max-semi-space-size=1', probePath, mode, '200000'], {
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  });
  const line = out.trim().split('\n').pop();
  return JSON.parse(line);
}

// ---------------------------------------------------------------------------
// 1. Fixture + index build timing
// ---------------------------------------------------------------------------

const { world, meta } = makeSyntheticCity();
console.log(`fixture: ${meta.boxCount} boxes, ${meta.surfaceCount} surfaces, bounds ${JSON.stringify(world.bounds)}, hot point ${JSON.stringify(meta.hotPoint)}`);

const BUILD_RUNS = 12;
const buildTimes = [];
let builtBridge = null;
let builtCamera = null;
for (let i = 0; i < BUILD_RUNS; i += 1) {
  const cameraInstance = cameraModule.createCameraFollow();
  const t0 = performance.now();
  const b = bridgeModule.createSanaaBridge(world, { collision: collisionModule, cameraFollow: cameraInstance });
  const t1 = performance.now();
  buildTimes.push(t1 - t0);
  builtBridge = b;
  builtCamera = cameraInstance;
}
const buildStats = summarize(buildTimes);
const bridge = builtBridge;
const cameraInstance = builtCamera;
const counts = bridge.world.counts;
console.log(`index: ${counts.cellsX}x${counts.cellsZ} cells (cell ${counts.cellSize}m), ${counts.obstacleNodes} obstacle nodes, ${counts.surfaceNodes} surface nodes, build p50 ${buildStats.p50.toFixed(2)}ms max ${buildStats.max.toFixed(2)}ms`);
gate('index build p50', buildStats.p50, GATES.indexBuildP50Ms, buildStats.p50 <= GATES.indexBuildP50Ms, 'ms');

// ---------------------------------------------------------------------------
// 2. Query benchmarks (100,000 calls each, batched, p50/p95/p99)
// ---------------------------------------------------------------------------

const pts = meta.samplePoints;
const ptsX = Float64Array.from(pts.map((p) => p.x));
const ptsZ = Float64Array.from(pts.map((p) => p.z));
const ptLen = ptsX.length;
const rays = meta.sampleRays;
const rayLen = rays.length;
const hot = meta.hotPoint;

const queries = {};

// isBlocked
{
  let idx = 0;
  let sink = 0;
  const runBatch = (n) => {
    for (let k = 0; k < n; k += 1) {
      const i = idx;
      idx = i + 1 === ptLen ? 0 : i + 1;
      sink += bridge.collision.isBlocked(ptsX[i], ptsZ[i], 0) ? 1 : 0;
    }
  };
  queries.isBlocked = benchLoop(runBatch);
  queries.isBlocked.sink = sink === -1 ? 1 : 0;
  gate('isBlocked p95', queries.isBlocked.p95, GATES.queryP95Us, queries.isBlocked.p95 <= GATES.queryP95Us, 'us');
  gate('isBlocked p99', queries.isBlocked.p99, GATES.queryP99Us, queries.isBlocked.p99 <= GATES.queryP99Us, 'us');
  gate('isBlocked mean', queries.isBlocked.mean, GATES.queryMeanUs, queries.isBlocked.mean <= GATES.queryMeanUs, 'us');
}

// queryCircle
{
  let idx = 0;
  let sink = 0;
  const runBatch = (n) => {
    for (let k = 0; k < n; k += 1) {
      const i = idx;
      idx = i + 1 === ptLen ? 0 : i + 1;
      sink += bridge.collision.queryCircle(ptsX[i], ptsZ[i], 0.35, 0).hit ? 1 : 0;
    }
  };
  queries.queryCircle = benchLoop(runBatch);
  queries.queryCircle.sink = sink === -1 ? 1 : 0;
  gate('queryCircle p95', queries.queryCircle.p95, GATES.queryP95Us, queries.queryCircle.p95 <= GATES.queryP95Us, 'us');
  gate('queryCircle p99', queries.queryCircle.p99, GATES.queryP99Us, queries.queryCircle.p99 <= GATES.queryP99Us, 'us');
  gate('queryCircle mean', queries.queryCircle.mean, GATES.queryMeanUs, queries.queryCircle.mean <= GATES.queryMeanUs, 'us');
}

// queryCircle worst case: all calls at the densest core point.
{
  let sink = 0;
  const runBatch = (n) => {
    for (let k = 0; k < n; k += 1) {
      sink += bridge.collision.queryCircle(hot.x, hot.z, 0.35, 0).hit ? 1 : 0;
    }
  };
  queries.queryCircleWorstCase = benchLoop(runBatch);
  queries.queryCircleWorstCase.sink = sink === -1 ? 1 : 0;
  gate('queryCircle worst-case p95', queries.queryCircleWorstCase.p95, GATES.queryP95Us, queries.queryCircleWorstCase.p95 <= GATES.queryP95Us, 'us');
  gate('queryCircle worst-case p99', queries.queryCircleWorstCase.p99, GATES.queryP99Us, queries.queryCircleWorstCase.p99 <= GATES.queryP99Us, 'us');
}

// raycast2D
{
  let idx = 0;
  let sink = 0;
  const runBatch = (n) => {
    for (let k = 0; k < n; k += 1) {
      const i = idx;
      idx = i + 1 === rayLen ? 0 : i + 1;
      const r = rays[i];
      sink += bridge.collision.raycast2D(r.x0, r.z0, r.x1, r.z1, 0).hit ? 1 : 0;
    }
  };
  // (ray samples are independent of the point-sample index)
  queries.raycast2D = benchLoop(runBatch);
  queries.raycast2D.sink = sink === -1 ? 1 : 0;
  gate('raycast2D p95', queries.raycast2D.p95, GATES.rayP95Us, queries.raycast2D.p95 <= GATES.rayP95Us, 'us');
  gate('raycast2D p99', queries.raycast2D.p99, GATES.rayP99Us, queries.raycast2D.p99 <= GATES.rayP99Us, 'us');
}

// groundHeightAt
{
  let idx = 0;
  let sink = 0;
  const runBatch = (n) => {
    for (let k = 0; k < n; k += 1) {
      const i = idx;
      idx = i + 1 === ptLen ? 0 : i + 1;
      const g = bridge.world.groundHeightAt(ptsX[i], ptsZ[i], 0);
      sink += g === null ? 0 : 1;
    }
  };
  queries.groundHeightAt = benchLoop(runBatch);
  queries.groundHeightAt.sink = sink === -1 ? 1 : 0;
  gate('groundHeightAt p95', queries.groundHeightAt.p95, GATES.queryP95Us, queries.groundHeightAt.p95 <= GATES.queryP95Us, 'us');
  gate('groundHeightAt p99', queries.groundHeightAt.p99, GATES.queryP99Us, queries.groundHeightAt.p99 <= GATES.queryP99Us, 'us');
  gate('groundHeightAt mean', queries.groundHeightAt.mean, GATES.queryMeanUs, queries.groundHeightAt.mean <= GATES.queryMeanUs, 'us');
}

// Blank control: same loop shape over a no-op API (separates loop cost from bridge cost).
const blankHit = Object.freeze({ hit: false });
const blankApi = {
  isBlocked: () => false,
  queryCircle: () => blankHit,
  raycast2D: () => blankHit,
  groundHeightAt: () => 0,
};
const blank = {};
{
  let idx = 0;
  let idxRay = 0;
  let sink = 0;
  blank.isBlocked = benchLoop((n) => {
    for (let k = 0; k < n; k += 1) {
      const i = idx;
      idx = i + 1 === ptLen ? 0 : i + 1;
      sink += blankApi.isBlocked(ptsX[i], ptsZ[i], 0) ? 1 : 0;
    }
  });
  blank.queryCircle = benchLoop((n) => {
    for (let k = 0; k < n; k += 1) {
      const i = idx;
      idx = i + 1 === ptLen ? 0 : i + 1;
      sink += blankApi.queryCircle(ptsX[i], ptsZ[i], 0.35, 0).hit ? 1 : 0;
    }
  });
  blank.raycast2D = benchLoop((n) => {
    for (let k = 0; k < n; k += 1) {
      const i = idxRay;
      idxRay = i + 1 === rayLen ? 0 : i + 1;
      const r = rays[i];
      sink += blankApi.raycast2D(r.x0, r.z0, r.x1, r.z1, 0).hit ? 1 : 0;
    }
  });
  blank.groundHeightAt = benchLoop((n) => {
    for (let k = 0; k < n; k += 1) {
      const i = idx;
      idx = i + 1 === ptLen ? 0 : i + 1;
      sink += blankApi.groundHeightAt(ptsX[i], ptsZ[i], 0) === null ? 0 : 1;
    }
  });
  blank.sink = sink === -1 ? 1 : 0;
}

// ---------------------------------------------------------------------------
// 3. Allocation counter (GC events in a 1 MB young generation child process)
// ---------------------------------------------------------------------------

const allocBridge = runAllocProbe('bridge');
const allocControl = runAllocProbe('control');
const allocNoop = runAllocProbe('noop');
const allocP14a = runAllocProbe('p14a');
const alloc = {
  method: 'GC-event count (PerformanceObserver gc entries) in a child process with --max-semi-space-size=1, 200,000 calls per bridge path after 50,000 warm-up calls; hit and miss paths both exercised',
  bridgeGcEvents: allocBridge.gcEvents,
  bridgeComponents: allocBridge.components,
  controlGcEvents: allocControl.gcEvents,
  noopGcEvents: allocNoop.gcEvents,
  p14aResolveMoveGcEvents: allocP14a.gcEvents,
  p14aNote: 'P1.4a v1.4.2 is a frozen accepted module: its resolveMove returns frozen result objects and allocates; observation only, not a bridge query-path gate',
};
gate('zero-allocation query path (GC events, 6 bridge paths x 200k calls)', alloc.bridgeGcEvents, 0, alloc.bridgeGcEvents === 0, 'gc events');
gate('allocation counter control (fresh object per call, 200k calls)', alloc.controlGcEvents, 1, alloc.controlGcEvents >= 1, 'gc events');

// ---------------------------------------------------------------------------
// 4. Frame simulation: time + controller + P1.4a + P1.3 camera + 20 queries
// ---------------------------------------------------------------------------

const camInstance = cameraInstance;
const cam = { yaw: 0, pitch: 0.3, dist: 9, target: [0, 0, 0] };
const seam = bridge.createCollisionSeam();
const adapter = adapterModule.createBridgeAdapter(seam);
const safeSpawn = bridge.spawn.getSafeSpawn();
const controller = controllerModule.createPlayerController({
  resolveMove: adapter.resolveMove,
  isBlocked: adapter.isBlocked,
  groundHeightAt: adapter.groundHeightAt,
  spawn: safeSpawn || { x: hot.x, y: 0, z: hot.z },
  safePosition: safeSpawn || { x: hot.x, y: 0, z: hot.z },
  facingYaw: 0,
});
bridge.camera.setPlayerActive(true);
const followRes = bridge.camera.setMode('follow');
controller.spawn({ x: hot.x, y: 0, z: hot.z });

// Player wrapper for P1.3 readPlayer (one getState() per frame is SANAA-003's only position API).
const kinematics = { position: { x: hot.x, y: 0, z: hot.z }, velocity: { x: 0, y: 0, z: 0 }, grounded: true, steps: 0 };
const snap = { state: 'idle' };
const playerWrapper = {
  getKinematics: () => kinematics,
  getSnapshot: () => snap,
};

const inputs = [
  { forward: true, back: false, left: false, right: false, run: true, jump: false },
  { forward: false, back: false, left: false, right: true, run: true, jump: false },
  { forward: false, back: true, left: false, right: false, run: true, jump: false },
  { forward: false, back: false, left: true, right: false, run: true, jump: false },
];
let currentInput = 0;
controller.setInput(inputs[0]);
const spawnPoint = { x: hot.x, y: 0, z: hot.z };

const frameTimesMs = new Float64Array(FRAME_COUNT);
const bridgeShareUs = new Float64Array(FRAME_COUNT);
const queryIdx = { p: 0, r: 0 };
let sinkFrame = 0;
let maxSubstepsSeen = 0;
bridge.resetStats();

for (let f = 0; f < FRAME_WARMUP + FRAME_COUNT; f += 1) {
  const measured = f >= FRAME_WARMUP;
  const fi = f - FRAME_WARMUP;
  // Mostly 60 fps frames; every 97th frame is a 120 ms stall (clamped to 0.05 s).
  const rawDt = (f % 97 === 0) ? 0.12 : (1 / 60);

  if (f % 90 === 0) {
    currentInput = (currentInput + 1) % inputs.length;
    controller.spawn(spawnPoint); // spawn clears input; set it afterwards
    controller.setInput(inputs[currentInput]);
  }

  const tFrame0 = performance.now();
  const dt = bridge.time.update(rawDt);
  const substeps = bridge.time.getSubsteps();
  if (substeps > maxSubstepsSeen) maxSubstepsSeen = substeps;
  const sdt = bridge.time.getSubStepDt();

  for (let s = 0; s < substeps; s += 1) {
    controller.step(sdt);
    const st = controller.getState();
    kinematics.position.x = st.position.x;
    kinematics.position.y = st.position.y;
    kinematics.position.z = st.position.z;
    kinematics.velocity.x = st.velocity.x;
    kinematics.velocity.y = st.velocity.y;
    kinematics.velocity.z = st.velocity.z;
    kinematics.grounded = st.grounded;
    snap.state = 'idle';
    bridge.camera.update(sdt, playerWrapper);
    bridge.camera.applyTo(cam);
  }

  // 20 engine queries per frame through the bridge.
  const tBridge0 = performance.now();
  for (let q = 0; q < 8; q += 1) {
    const p = queryIdx.p;
    queryIdx.p = p + 1 === ptLen ? 0 : p + 1;
    sinkFrame += bridge.collision.isBlocked(ptsX[p], ptsZ[p], 0) ? 1 : 0;
  }
  for (let q = 0; q < 6; q += 1) {
    const p = queryIdx.p;
    queryIdx.p = p + 1 === ptLen ? 0 : p + 1;
    sinkFrame += bridge.collision.queryCircle(ptsX[p], ptsZ[p], 0.35, 0).hit ? 1 : 0;
  }
  for (let q = 0; q < 4; q += 1) {
    const p = queryIdx.p;
    queryIdx.p = p + 1 === ptLen ? 0 : p + 1;
    const g = bridge.world.groundHeightAt(ptsX[p], ptsZ[p], 0);
    sinkFrame += g === null ? 0 : 1;
  }
  for (let q = 0; q < 2; q += 1) {
    const ri = queryIdx.r;
    queryIdx.r = ri + 1 === rayLen ? 0 : ri + 1;
    const r = rays[ri];
    sinkFrame += bridge.collision.raycast2D(r.x0, r.z0, r.x1, r.z1, 0).hit ? 1 : 0;
  }
  const tBridge1 = performance.now();
  const tFrame1 = performance.now();
  if (measured) {
    frameTimesMs[fi] = tFrame1 - tFrame0;
    bridgeShareUs[fi] = (tBridge1 - tBridge0) * 1000;
  }
}

const frameStats = summarize(frameTimesMs);
const frameShare = summarize(bridgeShareUs);
const stats = bridge.getStats();
const totalBridgeCalls = stats.totalQueries; // stats were reset right before the frame loop
const framesRun = FRAME_WARMUP + FRAME_COUNT;
const avgQueriesPerFrame = totalBridgeCalls / framesRun;

gate('frame total p95 (player+collision+camera+20 queries, 60fps)', frameStats.p95, GATES.frameP95Ms, frameStats.p95 <= GATES.frameP95Ms, 'ms');
gate('frame total p50 (same)', frameStats.p50, GATES.frameP95Ms, frameStats.p50 <= GATES.frameP95Ms, 'ms');

// ---------------------------------------------------------------------------
// 5. Report + evidence JSON
// ---------------------------------------------------------------------------

results.environment = {
  node: process.version,
  platform: `${os.platform()} ${os.arch()}`,
  cpus: os.cpus().length,
  date: new Date().toISOString(),
  note: 'Synthetic 2000-box city fixture; the WebGL2 city engine is not in the repository. Node only, no browser.',
};
results.fixture = {
  id: world.id,
  seed: meta.seed,
  bounds: world.bounds,
  cellSize: world.cellSize,
  boxes: meta.boxCount,
  surfaces: meta.surfaceCount,
  hotPoint: meta.hotPoint,
  querySamples: ptLen,
  raySamples: rayLen,
};
results.budget = GATES;
results.method = {
  warmupCalls: WARMUP_CALLS,
  batch: BATCH,
  batches: BATCHES,
  measuredCallsPerBenchmark: BATCH * BATCHES,
  percentiles: 'nearest-rank over per-batch per-call times',
  blankControl: 'same loop shape over a no-op API',
};
results.index = {
  runs: BUILD_RUNS,
  p50Ms: buildStats.p50,
  p95Ms: buildStats.p95,
  maxMs: buildStats.max,
  counts: {
    cellsX: counts.cellsX,
    cellsZ: counts.cellsZ,
    cellSize: counts.cellSize,
    obstacleNodes: counts.obstacleNodes,
    surfaceNodes: counts.surfaceNodes,
    largeObstacles: counts.largeObstacles,
    largeSurfaces: counts.largeSurfaces,
  },
};
results.queries = queries;
results.blankControl = blank;
results.allocation = alloc;
results.frame = {
  warmupFrames: FRAME_WARMUP,
  frames: FRAME_COUNT,
  p50Ms: frameStats.p50,
  p95Ms: frameStats.p95,
  p99Ms: frameStats.p99,
  meanMs: frameStats.mean,
  maxMs: frameStats.max,
  bridgeShareP50Us: frameShare.p50,
  bridgeShareP95Us: frameShare.p95,
  snapshot: {
    cameraFollow: followRes,
    spawn: safeSpawn,
  },
  maxSubstepsSeen,
  externalQueriesPerFrame: 20,
  totalBridgeCalls: totalBridgeCalls,
  avgBridgeCallsPerFrame: avgQueriesPerFrame,
  stats: bridge.getStats(),
  sink: sinkFrame === -1 ? 1 : 0,
};
results.summary = {
  passed: results.passed,
  failures: results.failed,
  allGatesPassed: results.failed === 0,
};

mkdirSync(join(root, 'evidence'), { recursive: true });
const outPath = join(root, 'evidence', 'perf-results.json');
writeFileSync(outPath, `${JSON.stringify(results, null, 2)}\n`);

console.log('\nquery times (us/call, 100k calls each, batches of 200 after 10k warmup):');
for (const name of ['isBlocked', 'queryCircle', 'queryCircleWorstCase', 'raycast2D', 'groundHeightAt']) {
  const q = queries[name];
  console.log(`  ${name.padEnd(22)} mean ${q.mean.toFixed(3)}  p50 ${q.p50.toFixed(3)}  p95 ${q.p95.toFixed(3)}  p99 ${q.p99.toFixed(3)}  max ${q.max.toFixed(2)}`);
}
console.log(`  blank control          isBlocked p95 ${blank.isBlocked.p95.toFixed(3)}  queryCircle p95 ${blank.queryCircle.p95.toFixed(3)}  raycast2D p95 ${blank.raycast2D.p95.toFixed(3)}  ground p95 ${blank.groundHeightAt.p95.toFixed(3)}`);
console.log(`allocation (GC events / 200k calls, 1 MB young gen): bridge paths ${alloc.bridgeGcEvents}, noop ${alloc.noopGcEvents}, fresh-object control ${alloc.controlGcEvents}, P1.4a resolveMove (observed) ${alloc.p14aResolveMoveGcEvents}`);
console.log(`frame (${FRAME_COUNT} measured, ${FRAME_WARMUP} warmup, 60fps with every 97th frame a 120ms stall): p50 ${frameStats.p50.toFixed(4)}ms  p95 ${frameStats.p95.toFixed(4)}ms  p99 ${frameStats.p99.toFixed(4)}ms  mean ${frameStats.mean.toFixed(4)}ms  max ${frameStats.max.toFixed(3)}ms`);
console.log(`frame bridge share (20 external queries): p50 ${frameShare.p50.toFixed(2)}us  p95 ${frameShare.p95.toFixed(2)}us; max substeps ${maxSubstepsSeen}; avg bridge calls/frame ${avgQueriesPerFrame.toFixed(1)}`);
console.log(`\nTOTAL: passed ${results.passed}, failures ${results.failed}`);
console.log(`evidence: ${outPath}`);
if (results.failed > 0) process.exit(1);
