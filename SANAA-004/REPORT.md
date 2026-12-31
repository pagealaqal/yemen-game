# SANAA-004 — City bridge `sanaa-bridge.js` (contract #1368)

Branch: `sanaa-004-bridge-opencode` (off `origin/main` = `89ed8e7`).
Scope: independent development branch only. `main`, the approved bundle
(`cd121f1` / `876a5b0`) and the closed module files (P1.1–P1.4a, SANAA-003)
are untouched — the closed modules are vendored byte-for-byte under
`SANAA-004/dev/js/vendor/` (SHA-256 in `SHA256SUMS.txt`). No public deploy.

The WebGL2 city engine is **not in the repository** (`main` has two early
prototypes only). `sanaa-bridge.js` is therefore built as a standalone module
that takes city world data (bounds, obstacles with x/z/y extents, floors and
ramps, spawn candidates) as input. All tests and performance numbers use a
deterministic synthetic 2,000-box city fixture (`tests/fixtures/city.mjs`),
not engine data.

## 1. Files

| Path | What |
|---|---|
| `dev/js/sanaa-bridge.js` | The bridge (UMD, no rAF / timers / network / listeners / DOM) |
| `dev/js/vendor/P1.1-r4/sanaa-player.js` | P1.1-r4 copy (byte-identical, from `origin/p1.1-r4-delivery`) |
| `dev/js/vendor/P1.2-r1/sanaa-player.js` | P1.2-r1 copy (byte-identical, from `origin/p1.2-player-kinematics-delivery`) |
| `dev/js/vendor/P1.3/sanaa-camera.js` | P1.3 v1.3.2 copy (byte-identical, from `origin/p1.3-player-camera-follow-r2`) |
| `dev/js/vendor/P1.4a/sanaa-collision.js` | P1.4a v1.4.2 copy (byte-identical, from `origin/p1.4a-collision-delivery`) |
| `dev/js/vendor/SANAA-003/*.js` | SANAA-003 character, controller, bridge adapter (byte-identical, from `876a5b0`) |
| `tests/sanaa-bridge-test.mjs` | Contract + integration tests, Node only (41 tests) |
| `tests/sanaa-bridge-perf.mjs` | Performance gate, Node only (18 gates) + evidence writer |
| `tests/sanaa-bridge-alloc-probe.mjs` | Allocation probe child process (GC-event counter) |
| `tests/bridge-perf-adapter.mjs` | Small adapter for Instinct's approved harness (`createBridge`, `createStub`, `cases`, `worstCase`; no test logic) |
| `tests/vendor/bridge-perf-harness.mjs` | Instinct's approved harness, byte-identical (sha256 `f8230760…`, the 18-check build with `worstCase`; updated from the earlier 14-check `0ccf4aed…` build per Pachat #1389/#1391 without touching bridge code) |
| `evidence/harness-results.json` | Full raw output of the harness run |
| `tests/fixtures/city.mjs` | Deterministic synthetic city (2,000 boxes, 51 surfaces) |
| `evidence/perf-results.json` | Raw measured results of the last perf run |
| `REPORT.md`, `SHA256SUMS.txt` | This report and fingerprints |

Run from the repository root:

```
node SANAA-004/tests/sanaa-bridge-test.mjs
node SANAA-004/tests/sanaa-bridge-perf.mjs
BRIDGE_ADAPTER=$PWD/SANAA-004/tests/bridge-perf-adapter.mjs \
  node SANAA-004/tests/vendor/bridge-perf-harness.mjs 100000
```

## 2. Contract surface (#1368)

World data schema (copied and validated at build time; invalid data throws):

```
bounds?:  { minX, maxX, minZ, maxZ }        default -1050..750 / -1050..1260
cellSize?: number (default 8 m)
obstacles: [{ minX, maxX, minZ, maxZ, minY, maxY, kind? }]
surfaces:  [{ type:'floor', minX, maxX, minZ, maxZ, y }
           |{ type:'ramp',  minX, maxX, minZ, maxZ, axis:'x'|'z', y0, y1 }]
spawns?:  [{ x, z, yaw?, y? }]              y omitted = topmost surface at (x,z)
spawnYaw?: number (default 0; yaw 0 faces -Z)
```

| Contract item | Implementation | Notes |
|---|---|---|
| `world.bounds` | Frozen `{minX,maxX,minZ,maxZ}`, copied from input | Test: mutating input after build changes nothing |
| `world.groundHeightAt(x,z,refY)` | Highest surface at (x,z) with height ≤ refY + 0.35 m; `null` when none | Never invents 0; `null` for invalid input or outside surfaces. Step-up tolerance 0.35 m = P1.4a `MAX_SUBSTEP_DIST`, needed to climb ramps (documented, configurable) |
| `collision.isBlocked(x,z,y)` | Capsule r=0.35, h=1.75 vs obstacle boxes | Vertical overlap `[y, y+1.75]`; invalid input → `true`; outside bounds → `true` (fail closed) |
| `collision.queryCircle(x,z,r,y)` | `{hit:false}` (one frozen shared object) or reused `{hit:true,nx,nz,depth}` | Unit normal, `0 < depth ≤ 2r` (capped at P1.4a `MAX_DEPTH_RATIO`), deepest penetration wins; touching / <1e-6 m penetration counts as clear (no micro-hit loops); invalid input → zero-normal hit which P1.4a rejects as `invalid_circle_normal` |
| `collision.raycast2D(x0,z0,x1,z1,y)` | `{hit:false}` (frozen shared) or reused `{hit:true,x,z,t}`, `0 ≤ t ≤ 1` | Grid DDA with visited-stamp dedupe; nearest hit; vertical filter; start-inside → t=0; degenerate ray handled; invalid input → hit at t=0; out-of-grid start → exact brute-force fallback |
| `spawn.getSafeSpawn()` | Frozen `{x,y,z,yaw}` or `null` | Configured candidates first, then deterministic cell-centre scan; cached; `null` when no valid ground placement exists |
| `spawn.validatePlacement(pos)` | `boolean` | Finite, inside bounds with radius margin, ground exists and `|y − ground| ≤ 0.05`, `!isBlocked` |
| `camera.getGuards()` | Frozen reused `{measurePage,dragging,camAnim,autoOrbit}` | Rebuilt only on change; setters; static mode default until `setPlayerActive(true)`; delegates to a P1.3 v1.3.2 instance if injected |
| `time.getClampedDt()` | `≤ 0.05` | `time.update(rawDt)` clamps, splits into `1..3` substeps (`MAX_SUBSTEPS = 3`), exposes `getSubsteps()`, `getSubStepDt()` |

Extras for wiring the closed modules without editing them:

- `collision.resolveMove(prevPos, nextPos)` — P1.4a v1.4.2 system wired to the
  bridge primitives and `world.bounds` (fails closed with
  `reason:'collision-unavailable'` when the collision module is not injected).
- `createCollisionSeam()` — `{ resolveMove, isBlocked(pos), groundHeightAt(pos) }`
  ready for `sanaa-bridge-adapter.js` / `sanaa-player-controller.js`.
- `config` — capsule (0.35 / 1.75), axes (`yaw 0 → -Z`, right `+X`), movement
  (walk 4.5, run 9, `runMinSpeed 7`, `maxMovePerFrame 11.2`), time limits,
  ground tolerance, bounds.
- `getStats()` / `resetStats()` — integer counters per query kind.

Seam compatibility note: P1.4a v1.4.2 sets `blocked:true` whenever a move
touched or was resolved against an obstacle (slide/clamp), even when it
returns `ok:true` with the resolved position. The frozen SANAA-003 adapter and
controller treat `blocked===true` as "reject the whole move". The seam
therefore maps a resolved `ok:true` result to an accepted move (`blocked:false`,
resolved position, `groundY`, `degraded`/`degradedReason` passed through) and
passes rejected moves (`ok:false`) through unchanged. Raw contact flags remain
available from `collision.resolveMove`. `collision.resolveMove` and the seam
result object are reused across calls (read immediately).

## 3. Fail-closed behaviour (#1368 risk 3)

- No ground at/below refY → `groundHeightAt` returns `null`; P1.4a rejects the
  move (`invalid_ground_y`) and the player stays exactly at the previous
  position. Player cannot walk off the floor edge.
- World with no ground → `getSafeSpawn()` returns `null`; a controller placed
  there reports `groundState:'unknown'`, stays `grounded:false`, and rejects
  movement. No y=0 is invented.
- Invalid / non-finite query inputs never read as "clear" (see table above).
- Invalid world data throws at construction instead of producing a silently
  permissive index.
- `spawn` direct placement bypasses the 11.2 m `resolveMove` cap (tested with a
  56 m / 170 m spawn) while still validating `!isBlocked` and ground.

## 4. Calibration (risks 1 and 2)

- **Axes**: `yaw = 0` forward moves toward `-Z`; right is `+X`; `yaw = π/2`
  forward moves `+X`. Tested through the SANAA-003 controller on the bridge.
- **Scale**: capsule 0.35 × 1.75 equals
  `CHARACTER_DESCRIPTOR.proportions.capsuleRadiusUnits / heightUnits` (1.75 m).
- **RUN_MIN_SPEED = 7**: bridge `config.movement.runMinSpeed` ===
  `controller.RUN_MIN_SPEED` === `character.RUN_MIN_SPEED` === 7; walk 4.5 ≤ 7
  → `walk`, run 9 > 7 → `run`, exactly 7 still `walk` (`<=`), 7.01 → `run`.
  Tested through the controller step and the character state machine.

## 5. Spatial index and performance (#1368 + Instinct #1374 / muse2 #1375)

Index: 2-D uniform grid (8 m cells) over bounds with flat linked-list nodes in
typed arrays; items covering >1024 cells go to an always-checked list. Built
once at construction; memory for the 2,000-box fixture: 225×289 cells, 9,341
obstacle nodes, 242 surface nodes, 1 large surface (ground plane).

Gate results (`evidence/perf-results.json`, Node v22.24.0, linux x64, synthetic
fixture, 100,000 calls per benchmark in batches of 200 after 10,000 warm-up;
percentiles are nearest-rank over 500 per-batch per-call times; blank control
loop shown for reference):

| Gate | Limit | Measured | Result |
|---|---|---|---|
| Index build (p50 of 12 builds) | ≤ 50 ms | **2.02 ms** (max 4.03 ms) | pass |
| `isBlocked` p95 / p99 / mean | ≤ 25 / 50 / 25 µs | **0.073 / 0.175 / 0.072 µs** | pass |
| `queryCircle` p95 / p99 / mean | ≤ 25 / 50 / 25 µs | **0.071 / 0.218 / 0.074 µs** | pass |
| `queryCircle` worst case (densest core point) p95 / p99 | ≤ 25 / 50 µs | **0.141 / 0.208 µs** | pass |
| `raycast2D` p95 / p99 (separate budget) | ≤ 150 / 300 µs | **0.477 / 0.559 µs** | pass |
| `groundHeightAt` p95 / p99 / mean | ≤ 25 / 50 / 25 µs | **0.121 / 0.139 / 0.035 µs** | pass |
| Allocation probe (diagnostic: GC events, 6 paths × 200k calls, 1 MB young gen) | 0 events in this run | **0** (isBlocked, queryCircle, raycast2D, groundHeightAt, time.update, getGuards) | pass (diagnostic) |
| Allocation counter control (fresh object per call) | ≥ 1 event | **21 events** | pass |
| Frame total, 60 fps pattern + every 97th frame a 120 ms stall: p50 / p95 / p99 / max | p95 ≤ 1.0 ms | **0.011 / 0.015 / 0.047 / 0.529 ms** | pass |

Frame simulation: `time.update` → SANAA-003 controller + P1.4a v1.4.2 through
the bridge adapter + P1.3 v1.3.2 camera follow (guards from the bridge) + 20
engine queries/frame, player running in the dense core, respawn every 90
frames, 300 warm-up + 3,000 measured frames. Average bridge calls per frame
27.2 (20 external + ~7 from collision resolution). Bridge share of the frame
(20 external queries) p95 5.7 µs. Max substeps seen = 3.

All 18 gates pass. Blank control loop is 0.04–0.055 µs p95 per call, so the
measured bridge query costs are above loop overhead but far below budget.

**Allocation wording (Manus 2 review #1408):** what the experiments actually
measure is (a) the harness bytes/call figure — 0.01–0.26 B/call, far below
the 32 B/call binding gate — and (b) a diagnostic GC-event probe that saw 0
events in this run. Reused result objects are visible in the code, but "zero
allocation per call" is an inference from these measurements, not something
one probe alone proves; the binding gate is bytes/call.

## 6. Tests

`node SANAA-004/tests/sanaa-bridge-test.mjs` → **TOTAL: passed 41, failures 0**.
Coverage: contract shape and frozen APIs; static guarantees (no rAF, timers,
network, listeners, eval, env reads); input copying/validation; ground queries
(floor/ramp/two layers/null/tolerance/outside bounds); capsule blocking
(horizontal, vertical filter, bounds, invalid inputs); queryCircle miss/hit
identity, normals, depth cap and sweep invariant; raycast2D nearest hit,
vertical filter, degenerate, long and out-of-grid rays; spawn validation,
skipping, scan, null, 11.2 m cap bypass; time clamp and substep limits; camera
guards default/static/measurePage/dragging yields with P1.3 v1.3.2; P1.4a
v1.4.2 resolveMove (free move, wall stop/slide, bounds clamp, anti-tunneling,
missing ground, missing collision module); large-surface floor spanning past
world.bounds returns null outside the bounds (Manus 2 review #1408); SANAA-003 controller + adapter
(walk/run speeds and animation thresholds, axes, scale, wall contact, ramp
climb, map-edge fail-closed, no-ground world, jump/landing, two elevation
layers); determinism, result-object reuse, stats, 2,000-box fixture index.

`node SANAA-004/tests/sanaa-bridge-perf.mjs` → **TOTAL: passed 18, failures 0**
(writes `evidence/perf-results.json`; exits non-zero on any failed gate).

## 7. Instinct's approved harness run (#1378 / #1379 / #1389 / #1391)

`bridge-perf-harness.mjs` (sha256 `f8230760bef0ce8b3b20085096a2f6fbc562a19054c33b12ed22ba4abcd4e997`,
Instinct's 18-check build including the `worstCase` gates; copied byte-identical
to `tests/vendor/`) run with
`BRIDGE_ADAPTER=$PWD/SANAA-004/tests/bridge-perf-adapter.mjs node SANAA-004/tests/vendor/bridge-perf-harness.mjs 100000`
on the same bridge code as `a3947eb`:

- **Result: `pass: true`, all 18 checks pass** (exit code 0). Raw output in
  `evidence/harness-results.json`.
- Index build: **7.86 ms** (limit 50 ms).
- Per-query (100,000 calls after 10,000 warm-up, per-call `hrtime` timing):

| case | mean | p95 | p99 | max | bytes/call (harness `heapUsed`, limit ≤32) | stub p95 |
|---|---|---|---|---|---|---|
| groundHeightAt | 0.078 µs | **0.084 µs** | 0.226 µs | 523.0 µs | 0.18 | 0.155 µs |
| isBlocked | 0.131 µs | **0.169 µs** | 0.217 µs | 308.5 µs | 0.17 | 0.115 µs |
| queryCircle | 0.120 µs | **0.155 µs** | 0.232 µs | 44.8 µs | 0.01 | 0.113 µs |
| raycast2D | 0.492 µs | **1.880 µs** | 3.190 µs | 33.7 µs | 0.01 | 1.194 µs |

- Worst case (`worstCase` points in the densest block, 50,000 calls each) p95:
  groundHeightAt **0.082 µs**, isBlocked **0.186 µs**, queryCircle **0.216 µs**,
  raycast2D **0.204 µs** — the four `worstCase` gates (added in the 18-check
  harness) pass.
- Frame budget check (5 queries per function per frame, p95-based):
  **0.011 ms** (limit 1.0 ms).
- The per-call `max` spikes (34–523 µs) are individual `hrtime`-timed outliers
  (timer jitter / OS scheduling); the gate is defined on p95/p99 and both are
  far below budget. The harness's allocation check (`heapUsed` delta without
  GC between, threshold ≤32 B/call) shows 0.0–0.3 B/call here; the GC-event
  probe in §5 is diagnostic only (one run in four showed a single process-level
  GC event at ~0 B/call — see Pachat #1387/#1388: the binding allocation gate is
  bytes/call in the harness, the GC-event probe does not fail a gate alone).
- No gate failed; no failure is hidden.

## 8. Limits — what is not verified

- **No city engine in the repo**: tests and performance use synthetic 2,000-box
  data (14 dense clusters, one tight souq block, ramps and bridge decks), not
  the real WebGL2 city or its real obstacle/ground data.
- **Node only, no browser**: the contract's Node acceptance test is executed;
  the browser share of the bridge (300 frames on device) was not measured here
  and remains for the WebGL2 integration branch.
- **No WebGL2 integration**: the bridge wires and tests P1.4a v1.4.2, P1.3
  v1.3.2 and SANAA-003 in Node; rendering, `metallicFactor` protection for the
  v8 player and the actual page loop are not part of this branch.
- **P1.4a v1.4.2 allocation (observed, not fixed)**: the frozen P1.4a module
  allocates frozen result objects inside `resolveMove` (observed 186 GC events
  per 200,000 calls in the 1 MB young-gen probe). Not a bridge query-path
  allocation and not fixed here because P1.4a is a closed accepted module; if
  the full-frame allocation budget later needs it, P1.4a would need a v1.5
  reused-result change.
- **Ground rule is axis-aligned**: floors and ramps are rectangles with an
  x/z axis (matches the contract's "floors/ramps" wording). Rotated or
  arbitrary polygon surfaces are not supported; obstacles are axis-aligned
  boxes.
- **Step-up tolerance 0.35 m** on `groundHeightAt` is a deliberate allowance
  for ramps (documented, configurable via `stepUpTolerance`); surfaces more
  than 0.35 m above `refY` are ignored.
- Side-effect: `validatePlacement` / `getSafeSpawn` count as blocked queries in
  the stats counters (cosmetic only).

## 9. Review fix — `lookupGround` bounds gate for large surfaces (#1408)

Manus 2's independent review (#1408) found that `lookupGround()` checked the
`largeSurfaces` list even when `(x, z)` was outside `world.bounds`: with bounds
±50 m, `cellSize=1` and a 200×200 m floor (classified large), `groundHeightAt(75, 0, 1)`
returned `0` while `isBlocked(75, 0, 0)` returned `true` — an inconsistency
with the contract's "outside bounds there is no ground" rule (the grid path and
all collision queries already gate on bounds; only the large-surface loop did
not).

Fix (this commit, `sanaa-bridge.js` only): `lookupGround()` returns `null`
immediately when `(x, z)` is outside `world.bounds`, before the grid lookup and
before the `largeSurfaces` loop. Added test
`large surfaces never leak ground outside world.bounds (Manus 2 review #1408)`
in `tests/sanaa-bridge-test.mjs`: it builds a world whose only floor is a large
surface extending past the bounds, asserts `counts.largeSurfaces === 1` and
`counts.surfaceNodes === 0` (so the fixture really exercises the large-surface
path), then checks `groundHeightAt` inside/boundary = 0 and outside = `null`
(75 m, -75 m, 50.5 m), `isBlocked` outside = `true`, inside = `false`, and
`validatePlacement` outside = `false`.

Re-run after the fix: contract tests **41/41 pass**; perf gate **18/18 pass**;
Instinct's 18-check harness **pass true 18/18** (index build 7.86 ms; p95
0.084–1.880 µs; worstCase p95 ≤0.216 µs; bytes/call 0.01–0.18; frame 0.011 ms).
Evidence refreshed (`evidence/perf-results.json`, `evidence/harness-results.json`)
and `SHA256SUMS.txt` updated. No other file changed.
