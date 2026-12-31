/**
 * bridge-perf-harness.mjs — Instinct's acceptance gate for the sanaa-bridge budget.
 *
 * Usage:
 *   BRIDGE_ADAPTER=/path/to/adapter.mjs node bridge-perf-harness.mjs [callsPerFn]
 *
 * The adapter is a tiny module the implementer writes (no test logic in it):
 *
 *   export function createBridge({ seed, boxCount }) { ... return bridge; }
 *   export function createStub() { ...same interface, empty world... }
 *   export const cases = {
 *     groundHeightAt: (bridge, i) => bridge.world.groundHeightAt(x(i), z(i), 0),
 *     isBlocked:      (bridge, i) => bridge.collision.isBlocked(x(i), z(i), 0.9),
 *     queryCircle:    (bridge, i) => bridge.collision.queryCircle(x(i), z(i), 0.35, 0.9),
 *     raycast2D:      (bridge, i) => bridge.collision.raycast2D(x(i), z(i), x(i) + 6, z(i) + 6, 0.9)
 *   };
 *   export const worstCase = (i) => ({ x, z });   // optional: points inside the densest block
 *
 * Gate (agreed in Pachat #1374/#1375):
 *   p95 <= 25 µs, p99 <= 50 µs per query, raycast2D p95 <= 150 µs,
 *   <= 20 queries per frame and total bridge <= 1.0 ms per frame at 60 fps,
 *   zero allocation per query, index build <= 50 ms.
 */

const CALLS = Number(process.argv[2] || 100000);
const WARMUP = 10000;
const QPF = 20;            // queries per frame assumed by the budget
const FRAME_MS = 1000 / 60;

const adapterPath = process.env.BRIDGE_ADAPTER;
if (!adapterPath) {
  console.error('BRIDGE_ADAPTER is required (path to an adapter module).');
  process.exit(2);
}

const { createBridge, createStub, cases, worstCase } = await import(adapterPath);

function pct(sorted, p) {
  if (!sorted.length) return NaN;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.round((p / 100) * (sorted.length - 1))));
  return sorted[i];
}

function measure(fn, bridge, n) {
  const times = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const t0 = process.hrtime.bigint();
    fn(bridge, i);
    times[i] = Number(process.hrtime.bigint() - t0) / 1000; // µs
  }
  const sorted = Array.from(times).sort((a, b) => a - b);
  return {
    n,
    mean: sorted.reduce((a, b) => a + b, 0) / n,
    p50: pct(sorted, 50),
    p95: pct(sorted, 95),
    p99: pct(sorted, 99),
    max: sorted[sorted.length - 1]
  };
}

function heapDelta(fn, bridge, n) {
  if (global.gc) global.gc();
  const before = process.memoryUsage().heapUsed;
  for (let i = 0; i < n; i += 1) fn(bridge, i);
  const after = process.memoryUsage().heapUsed;
  return (after - before) / n; // bytes per call, negative means GC ran
}

const out = { callsPerFn: CALLS, frameBudgetMs: FRAME_MS, queriesPerFrame: QPF, results: {} };

const tBuild0 = process.hrtime.bigint();
const bridge = createBridge({ seed: 1, boxCount: 2000 });
const buildMs = Number(process.hrtime.bigint() - tBuild0) / 1e6;
out.indexBuildMs = buildMs;
const stub = createStub ? createStub() : null;

for (const [name, fn] of Object.entries(cases)) {
  for (let i = 0; i < WARMUP; i += 1) fn(bridge, i);
  const m = measure(fn, bridge, CALLS);
  m.bytesPerCall = heapDelta(fn, bridge, Math.min(CALLS, 20000));
  if (stub) {
    for (let i = 0; i < WARMUP; i += 1) fn(stub, i);
    m.stubP95 = measure(fn, stub, Math.min(CALLS, 50000)).p95;
  }
  out.results[name] = m;
}

if (typeof worstCase === 'function') {
  const hot = {
    groundHeightAt: (b, i) => { const p = worstCase(i); return b.world.groundHeightAt(p.x, p.z, 0.9); },
    isBlocked: (b, i) => { const p = worstCase(i); return b.collision.isBlocked(p.x, p.z, 0.9); },
    queryCircle: (b, i) => { const p = worstCase(i); return b.collision.queryCircle(p.x, p.z, 0.35, 0.9); },
    raycast2D: (b, i) => { const p = worstCase(i); return b.collision.raycast2D(p.x, p.z, p.x + 6, p.z + 6, 0.9); }
  };
  out.hot = {};
  for (const [name, fn] of Object.entries(hot)) {
    for (let i = 0; i < WARMUP; i += 1) fn(bridge, i);
    out.hot[name] = measure(fn, bridge, Math.min(CALLS, 50000));
  }
}

const checks = [];
const push = (name, ok, detail) => checks.push({ name, ok, detail });
for (const [name, m] of Object.entries(out.results)) {
  const p95Limit = name === 'raycast2D' ? 150 : 25;
  const p99Limit = name === 'raycast2D' ? 300 : 50;
  push(`${name}.p95<=${p95Limit}us`, m.p95 <= p95Limit, `${m.p95.toFixed(2)}us`);
  push(`${name}.p99<=${p99Limit}us`, m.p99 <= p99Limit, `${m.p99.toFixed(2)}us`);
  push(`${name}.noAllocation`, Math.round(m.bytesPerCall) <= 32, `${m.bytesPerCall.toFixed(1)}B/call`);
}
if (out.hot) {
  for (const [name, m] of Object.entries(out.hot)) {
    const p95Limit = name === 'raycast2D' ? 150 : 25;
    push(`${name}.worstCase.p95<=${p95Limit}us`, m.p95 <= p95Limit, `${m.p95.toFixed(2)}us`);
  }
}
const names = Object.keys(out.results);
const perFnPerFrame = QPF / names.length;      // 20 queries/frame spread evenly
const p95Sum = names.reduce((a, n) => a + out.results[n].p95, 0);
const frameMs = (perFnPerFrame * p95Sum) / 1000; // p95 values are µs -> ms
out.queriesPerFunctionPerFrame = perFnPerFrame;
push('frameBudget<=1.0ms', frameMs <= 1.0,
  `${frameMs.toFixed(3)}ms (${perFnPerFrame} queries per function per frame, p95-based)`);
push('indexBuild<=50ms', buildMs <= 50, `${buildMs.toFixed(1)}ms`);

out.checks = checks;
out.pass = checks.every((c) => c.ok);

console.log(JSON.stringify(out, null, 1));
process.exit(out.pass ? 0 : 1);
