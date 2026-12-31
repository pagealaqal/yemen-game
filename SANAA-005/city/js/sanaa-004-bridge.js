'use strict';

/*
 * sanaa-bridge.js — SANAA-004 city bridge (contract Gemini 2 #1368,
 * accepted #1370; performance gate Instinct #1374 / muse2 #1375).
 *
 * The single interface between the Sanaa city data (WebGL2 engine side)
 * and the closed modules (P1.1–P1.4a + SANAA-003). It owns no render
 * loop, no timers, no rAF, no network, no listeners, no DOM: the page
 * feeds world data once and calls these functions per frame.
 *
 * Contract surface (#1368):
 *   world.bounds                    frozen { minX, maxX, minZ, maxZ }
 *   world.groundHeightAt(x,z,refY)  -> number | null (null = no ground;
 *                                     0 is never invented; matches
 *                                     groundState 'unknown')
 *   collision.isBlocked(x,z,y)      -> boolean (capsule r=0.35 h=1.75)
 *   collision.queryCircle(x,z,r,y)  -> { hit:false } | { hit:true, nx, nz, depth }
 *   collision.raycast2D(x0,z0,x1,z1,y)
 *                                   -> { hit:false } | { hit:true, x, z, t }
 *   spawn.getSafeSpawn()            -> { x, y, z, yaw } | null (fail closed)
 *   spawn.validatePlacement(pos)    -> boolean
 *   camera.getGuards()              -> { measurePage, dragging, camAnim, autoOrbit }
 *   time.getClampedDt()             -> number <= 0.05
 *
 * Extras for wiring the closed modules without touching them:
 *   collision.resolveMove(prevPos, nextPos) — P1.4a v1.4.2 system wired to
 *       this bridge's primitives and world.bounds (fails closed when the
 *       collision module is not injected)
 *   collision.getSystem()                   — the P1.4a system, or null
 *   createCollisionSeam()                   — { resolveMove, isBlocked(pos),
 *       groundHeightAt(pos) } ready for SANAA-003 sanaa-bridge-adapter.js
 *       and sanaa-player-controller.js
 *   config                                  — calibration constants (axes,
 *       scale, speeds, RUN_MIN_SPEED alignment, dt/substep limits)
 *
 * Performance (#1374 accepted gate):
 *   - 2D uniform grid index, built once (gate <= 50 ms for 2000 boxes).
 *   - The query path allocates nothing per call: queryCircle/raycast2D
 *     return a frozen shared miss object or one reused hit object, so
 *     read the result immediately. isBlocked returns a boolean and
 *     groundHeightAt a number|null.
 *   - Time clamps dt to 0.05 s and splits a clamped frame into at most
 *     3 substeps (MAX_SUBSTEPS), so one slow frame cannot multiply
 *     collision work without bound.
 *
 * Fail-closed policy:
 *   - Invalid / non-finite query input never reads as "clear":
 *     isBlocked -> true; queryCircle -> a zero-normal hit (P1.4a v1.4.2
 *     rejects it as invalid_circle_normal); raycast2D -> hit at t=0;
 *     groundHeightAt -> null.
 *   - isBlocked outside world.bounds -> true (the city ends at bounds).
 *   - groundHeightAt without any surface at/below refY -> null; spawn
 *     never invents y=0; with no valid placement getSafeSpawn -> null.
 *   - World data is validated at build time; invalid data throws instead
 *     of producing a silently permissive index.
 *
 * World data schema (all plain, copied at build time):
 *   bounds?:  { minX, maxX, minZ, maxZ }        (default city bounds)
 *   cellSize?: number (default 8 m)
 *   obstacles: [{ minX, maxX, minZ, maxZ, minY, maxY, kind? }]
 *   surfaces:  [{ type:'floor', minX, maxX, minZ, maxZ, y }
 *              |{ type:'ramp',  minX, maxX, minZ, maxZ, axis:'x'|'z', y0, y1 }]
 *              (ramp y0 at the min edge of its axis, y1 at the max edge)
 *   spawns?:  [{ x, z, yaw?, y? }]  (y optional: omitted = topmost surface)
 *   spawnYaw?: number (default 0; yaw 0 faces -Z)
 */

(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.SanaaBridge = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  var VERSION = '1.0.0';
  var DEFAULT_BOUNDS = Object.freeze({ minX: -1050, maxX: 750, minZ: -1050, maxZ: 1260 });
  var DEFAULT_CELL_SIZE = 8;
  var CAPSULE_RADIUS = 0.35;
  var CAPSULE_HEIGHT = 1.75;
  var MAX_DT = 0.05;
  var MAX_SUBSTEPS = 3;
  var REFERENCE_STEP = 1 / 60;
  var STEP_UP_TOLERANCE = 0.35; // max rise admitted by groundHeightAt (ramp climb, matches P1.4a MAX_SUBSTEP_DIST)
  var PLACEMENT_EPS = 0.05; // y must sit on the ground within this (P1.4a GROUND_EPS)
  var MAX_DEPTH_RATIO = 2; // P1.4a v1.4.2 rejects depth > 2*r
  var PENETRATION_EPS = 1e-6; // penetration below this is touching/clear (no micro-hit loops)
  var MAX_MOVE_PER_FRAME = 32 * 0.35; // 11.2, SANAA-003 direct spawn path bypasses this
  var WALK_SPEED = 4.5;
  var RUN_SPEED = 9;
  var RUN_MIN_SPEED = 7; // SANAA-003 controller + character walk/run threshold
  var MAX_GRID_CELLS = 4000000;
  var LARGE_ITEM_CELLS = 1024; // items covering more cells go to an always-checked list

  function isFin(value) {
    return typeof value === 'number' && Number.isFinite(value);
  }

  function nowMs() {
    if (typeof performance !== 'undefined' && performance && typeof performance.now === 'function') {
      return performance.now();
    }
    return Date.now();
  }

  function clamp(value, lo, hi) {
    return value < lo ? lo : (value > hi ? hi : value);
  }

  function fail(message) {
    throw new Error('sanaa-bridge: ' + message);
  }

  function normalizeBounds(input) {
    var b = input && typeof input === 'object' ? input : DEFAULT_BOUNDS;
    if (!isFin(b.minX) || !isFin(b.maxX) || !isFin(b.minZ) || !isFin(b.maxZ) || b.minX >= b.maxX || b.minZ >= b.maxZ) {
      fail('invalid bounds');
    }
    return Object.freeze({ minX: b.minX, maxX: b.maxX, minZ: b.minZ, maxZ: b.maxZ });
  }

  function createSanaaBridge(worldData, options) {
    var opts = options && typeof options === 'object' ? options : {};
    var data = worldData && typeof worldData === 'object' ? worldData : {};
    var bounds = normalizeBounds(opts.bounds || data.bounds || DEFAULT_BOUNDS);
    var stepUpTolerance = isFin(opts.stepUpTolerance) && opts.stepUpTolerance >= 0 ? opts.stepUpTolerance : STEP_UP_TOLERANCE;
    var cellSize = isFin(opts.cellSize) ? opts.cellSize : (isFin(data.cellSize) ? data.cellSize : DEFAULT_CELL_SIZE);
    if (!isFin(cellSize) || cellSize <= 0 || cellSize > 512) fail('invalid cellSize');

    var nx = Math.max(1, Math.ceil((bounds.maxX - bounds.minX) / cellSize));
    var nz = Math.max(1, Math.ceil((bounds.maxZ - bounds.minZ) / cellSize));
    if (nx * nz > MAX_GRID_CELLS) fail('grid too large');
    var gridSize = nx * nz;

    var buildStart = nowMs();

    // ---- copy and validate obstacles -------------------------------------
    var obstaclesIn = Array.isArray(data.obstacles) ? data.obstacles : [];
    var obsCount = obstaclesIn.length;
    var oMinX = new Float64Array(obsCount);
    var oMaxX = new Float64Array(obsCount);
    var oMinZ = new Float64Array(obsCount);
    var oMaxZ = new Float64Array(obsCount);
    var oMinY = new Float64Array(obsCount);
    var oMaxY = new Float64Array(obsCount);
    var i;
    for (i = 0; i < obsCount; i += 1) {
      var ob = obstaclesIn[i];
      if (!ob || typeof ob !== 'object') fail('invalid obstacle at ' + i);
      if (!isFin(ob.minX) || !isFin(ob.maxX) || !isFin(ob.minZ) || !isFin(ob.maxZ) || !isFin(ob.minY) || !isFin(ob.maxY)) {
        fail('non-finite obstacle extents at ' + i);
      }
      if (ob.minX > ob.maxX || ob.minZ > ob.maxZ || ob.minY > ob.maxY) fail('inverted obstacle extents at ' + i);
      oMinX[i] = ob.minX; oMaxX[i] = ob.maxX;
      oMinZ[i] = ob.minZ; oMaxZ[i] = ob.maxZ;
      oMinY[i] = ob.minY; oMaxY[i] = ob.maxY;
    }

    // ---- copy and validate surfaces --------------------------------------
    var surfacesIn = Array.isArray(data.surfaces) ? data.surfaces : [];
    var surfCount = surfacesIn.length;
    var sType = new Uint8Array(surfCount); // 0 floor, 1 ramp
    var sAxis = new Uint8Array(surfCount); // 0 x, 1 z
    var sMinX = new Float64Array(surfCount);
    var sMaxX = new Float64Array(surfCount);
    var sMinZ = new Float64Array(surfCount);
    var sMaxZ = new Float64Array(surfCount);
    var sY0 = new Float64Array(surfCount); // floor y, or ramp y at min edge of axis
    var sY1 = new Float64Array(surfCount); // ramp y at max edge of axis
    for (i = 0; i < surfCount; i += 1) {
      var sf = surfacesIn[i];
      if (!sf || typeof sf !== 'object') fail('invalid surface at ' + i);
      if (!isFin(sf.minX) || !isFin(sf.maxX) || !isFin(sf.minZ) || !isFin(sf.maxZ) || sf.minX > sf.maxX || sf.minZ > sf.maxZ) {
        fail('invalid surface extents at ' + i);
      }
      if (sf.type === 'ramp') {
        if (!isFin(sf.y0) || !isFin(sf.y1)) fail('non-finite ramp heights at ' + i);
        if (sf.axis !== 'x' && sf.axis !== 'z') fail('invalid ramp axis at ' + i);
        sType[i] = 1;
        sAxis[i] = sf.axis === 'x' ? 0 : 1;
        sY0[i] = sf.y0; sY1[i] = sf.y1;
      } else if (sf.type === 'floor') {
        if (!isFin(sf.y)) fail('non-finite floor y at ' + i);
        sType[i] = 0;
        sAxis[i] = 0;
        sY0[i] = sf.y; sY1[i] = sf.y;
      } else {
        fail('unknown surface type at ' + i);
      }
      sMinX[i] = sf.minX; sMaxX[i] = sf.maxX;
      sMinZ[i] = sf.minZ; sMaxZ[i] = sf.maxZ;
    }

    // ---- copy and validate spawn candidates ------------------------------
    var spawnsIn = Array.isArray(data.spawns) ? data.spawns : [];
    var spawnX = []; var spawnZ = []; var spawnY = []; var spawnYaw = [];
    var defaultSpawnYaw = isFin(data.spawnYaw) ? data.spawnYaw : (isFin(opts.spawnYaw) ? opts.spawnYaw : 0);
    for (i = 0; i < spawnsIn.length; i += 1) {
      var sp = spawnsIn[i];
      if (!sp || typeof sp !== 'object' || !isFin(sp.x) || !isFin(sp.z)) fail('invalid spawn candidate at ' + i);
      if (sp.y !== undefined && sp.y !== null && !isFin(sp.y)) fail('invalid spawn y at ' + i);
      if (sp.yaw !== undefined && sp.yaw !== null && !isFin(sp.yaw)) fail('invalid spawn yaw at ' + i);
      spawnX.push(sp.x);
      spawnZ.push(sp.z);
      spawnY.push(isFin(sp.y) ? sp.y : null);
      spawnYaw.push(isFin(sp.yaw) ? sp.yaw : defaultSpawnYaw);
    }
    var spawnCount = spawnX.length;

    // ---- build obstacle index (cells cover the obstacle footprint) --------
    var oHead = new Int32Array(gridSize);
    oHead.fill(-1);
    var oNodeObsTmp = [];
    var oNodeNextTmp = [];
    var largeObstaclesTmp = [];
    var ix0, ix1, iz0, iz1, ix, iz, cell, cellsCovered;
    for (i = 0; i < obsCount; i += 1) {
      ix0 = clamp(Math.floor((oMinX[i] - bounds.minX) / cellSize), 0, nx - 1);
      ix1 = clamp(Math.floor((oMaxX[i] - bounds.minX) / cellSize), 0, nx - 1);
      iz0 = clamp(Math.floor((oMinZ[i] - bounds.minZ) / cellSize), 0, nz - 1);
      iz1 = clamp(Math.floor((oMaxZ[i] - bounds.minZ) / cellSize), 0, nz - 1);
      cellsCovered = (ix1 - ix0 + 1) * (iz1 - iz0 + 1);
      if (cellsCovered > LARGE_ITEM_CELLS) {
        largeObstaclesTmp.push(i);
      } else {
        for (iz = iz0; iz <= iz1; iz += 1) {
          for (ix = ix0; ix <= ix1; ix += 1) {
            cell = iz * nx + ix;
            oNodeObsTmp.push(i);
            oNodeNextTmp.push(oHead[cell]);
            oHead[cell] = oNodeObsTmp.length - 1;
          }
        }
      }
    }
    var oNodeObs = Int32Array.from(oNodeObsTmp);
    var oNodeNext = Int32Array.from(oNodeNextTmp);
    var largeObstacles = Int32Array.from(largeObstaclesTmp);

    // ---- build surface index ---------------------------------------------
    var sHead = new Int32Array(gridSize);
    sHead.fill(-1);
    var sNodeSurfTmp = [];
    var sNodeNextTmp = [];
    var largeSurfacesTmp = [];
    for (i = 0; i < surfCount; i += 1) {
      ix0 = clamp(Math.floor((sMinX[i] - bounds.minX) / cellSize), 0, nx - 1);
      ix1 = clamp(Math.floor((sMaxX[i] - bounds.minX) / cellSize), 0, nx - 1);
      iz0 = clamp(Math.floor((sMinZ[i] - bounds.minZ) / cellSize), 0, nz - 1);
      iz1 = clamp(Math.floor((sMaxZ[i] - bounds.minZ) / cellSize), 0, nz - 1);
      cellsCovered = (ix1 - ix0 + 1) * (iz1 - iz0 + 1);
      if (cellsCovered > LARGE_ITEM_CELLS) {
        largeSurfacesTmp.push(i);
      } else {
        for (iz = iz0; iz <= iz1; iz += 1) {
          for (ix = ix0; ix <= ix1; ix += 1) {
            cell = iz * nx + ix;
            sNodeSurfTmp.push(i);
            sNodeNextTmp.push(sHead[cell]);
            sHead[cell] = sNodeSurfTmp.length - 1;
          }
        }
      }
    }
    var sNodeSurf = Int32Array.from(sNodeSurfTmp);
    var sNodeNext = Int32Array.from(sNodeNextTmp);
    var largeSurfaces = Int32Array.from(largeSurfacesTmp);

    var buildMs = nowMs() - buildStart;

    // ---- stats (integer counters; no allocation per call) -----------------
    var statBlocked = 0;
    var statCircle = 0;
    var statRay = 0;
    var statGround = 0;
    var statSpawns = 0;
    var statResolve = 0;

    // ---- circle query scratch (zero-allocation path) ----------------------
    // Mutable numbers live in a reusable Float64Array (typed-array lanes are
    // unboxed and never allocate); the hit flag is a boolean immediate.
    // Mutable closure-scoped doubles or Smi/Double object-field transitions
    // would box HeapNumbers per call on V8.
    var cqHit = false;
    var cqD = new Float64Array(3); // 0 nx, 1 nz, 2 depth
    var qD = new Float64Array(4); // 0 x, 1 z, 2 r, 3 y (circle query args; no double args across calls)

    function considerObstacleCircle(idx) {
      var x = qD[0]; var z = qD[1]; var r = qD[2]; var y = qD[3];
      if (!(oMaxY[idx] > y && oMinY[idx] < y + CAPSULE_HEIGHT)) return;
      var minX = oMinX[idx]; var maxX = oMaxX[idx];
      var minZ = oMinZ[idx]; var maxZ = oMaxZ[idx];
      var cx = x < minX ? minX : (x > maxX ? maxX : x);
      var cz = z < minZ ? minZ : (z > maxZ ? maxZ : z);
      var dx = x - cx; var dz = z - cz;
      var d2 = dx * dx + dz * dz;
      if (d2 >= r * r) return; // touching or clear is not a hit (depth must be > 0)
      var depth, nxv, nzv;
      if (d2 > 0) {
        var d = Math.sqrt(d2);
        depth = r - d;
        if (depth <= PENETRATION_EPS) return; // touching / sub-micron float noise is clear
        nxv = dx / d; nzv = dz / d;
      } else {
        // Center inside the footprint: push out through the nearest face.
        var toLeft = x - minX; var toRight = maxX - x;
        var toMinZ = z - minZ; var toMaxZ = maxZ - z;
        var m = toLeft; nxv = -1; nzv = 0;
        if (toRight < m) { m = toRight; nxv = 1; nzv = 0; }
        if (toMinZ < m) { m = toMinZ; nxv = 0; nzv = -1; }
        if (toMaxZ < m) { m = toMaxZ; nxv = 0; nzv = 1; }
        depth = r + m;
        var cap = r * MAX_DEPTH_RATIO;
        if (depth > cap) depth = cap;
      }
      if (depth > cqD[2]) { cqHit = true; cqD[0] = nxv; cqD[1] = nzv; cqD[2] = depth; }
    }

    // Writes into the reusable cqHit/cqD scratch. Reads x, z, r, y from qD
    // and passes only integer indices to helpers (passing doubles across a
    // non-inlined JS call would box HeapNumbers on V8).
    function collectCircle() {
      var x = qD[0]; var z = qD[1]; var r = qD[2];
      cqHit = false; cqD[0] = 0; cqD[1] = 0; cqD[2] = 0;
      var maxIx = nx - 1; var maxIz = nz - 1;
      var gx0 = Math.floor((x - r - bounds.minX) / cellSize); if (gx0 < 0) gx0 = 0; else if (gx0 > maxIx) gx0 = maxIx;
      var gx1 = Math.floor((x + r - bounds.minX) / cellSize); if (gx1 < 0) gx1 = 0; else if (gx1 > maxIx) gx1 = maxIx;
      var gz0 = Math.floor((z - r - bounds.minZ) / cellSize); if (gz0 < 0) gz0 = 0; else if (gz0 > maxIz) gz0 = maxIz;
      var gz1 = Math.floor((z + r - bounds.minZ) / cellSize); if (gz1 < 0) gz1 = 0; else if (gz1 > maxIz) gz1 = maxIz;
      // A query wholly outside the grid still checks always-listed obstacles
      // only when its expanded box touches a grid cell; obstacles are
      // indexed inside bounds (clamped), so skip the grid walk in that case.
      if (x + r >= bounds.minX && x - r <= bounds.maxX && z + r >= bounds.minZ && z - r <= bounds.maxZ) {
        var cz, cx, cellIdx, node;
        for (cz = gz0; cz <= gz1; cz += 1) {
          for (cx = gx0; cx <= gx1; cx += 1) {
            cellIdx = cz * nx + cx;
            node = oHead[cellIdx];
            while (node !== -1) {
              considerObstacleCircle(oNodeObs[node]);
              node = oNodeNext[node];
            }
          }
        }
      }
      var li;
      for (li = 0; li < largeObstacles.length; li += 1) {
        considerObstacleCircle(largeObstacles[li]);
      }
    }

    var CIRCLE_MISS = Object.freeze({ hit: false });
    var circleHitObject = { hit: true, nx: 0, nz: 0, depth: 0 };

    function queryCircle(x, z, r, y) {
      statCircle += 1;
      if (!isFin(x) || !isFin(z) || !isFin(r) || !isFin(y) || r <= 0 || r > 8) {
        // Fail closed: a zero normal is rejected by P1.4a v1.4.2 as
        // invalid_circle_normal, which rejects the move.
        circleHitObject.hit = true;
        circleHitObject.nx = 0; circleHitObject.nz = 0; circleHitObject.depth = 0;
        return circleHitObject;
      }
      qD[0] = x; qD[1] = z; qD[2] = r; qD[3] = y;
      collectCircle();
      if (!cqHit) return CIRCLE_MISS;
      circleHitObject.hit = true;
      circleHitObject.nx = cqD[0]; circleHitObject.nz = cqD[1]; circleHitObject.depth = cqD[2];
      return circleHitObject;
    }

    function isBlocked(x, z, y) {
      statBlocked += 1;
      if (!isFin(x) || !isFin(z) || !isFin(y)) return true;
      if (x < bounds.minX || x > bounds.maxX || z < bounds.minZ || z > bounds.maxZ) return true;
      qD[0] = x; qD[1] = z; qD[2] = CAPSULE_RADIUS; qD[3] = y;
      collectCircle();
      return cqHit;
    }

    // ---- raycast2D scratch (zero-allocation path) -------------------------
    var RAY_MISS = Object.freeze({ hit: false });
    var rayHitObject = { hit: true, x: 0, z: 0, t: 0 };
    // rsD: 0 px, 1 pz, 2 dx, 3 dz, 4 qy, 5 bestT, 6 bestX, 7 bestZ
    var rsD = new Float64Array(8);
    var rsFound = false;

    function rayConsider(idx) {
      var qy = rsD[4];
      if (!(oMaxY[idx] > qy && oMinY[idx] < qy + CAPSULE_HEIGHT)) return;
      var px = rsD[0]; var pz = rsD[1]; var dx = rsD[2]; var dz = rsD[3];
      var tmin = 0; var tmax = 1;
      if (dx === 0) {
        if (px < oMinX[idx] || px > oMaxX[idx]) return;
      } else {
        var t1 = (oMinX[idx] - px) / dx;
        var t2 = (oMaxX[idx] - px) / dx;
        if (t1 > t2) { var tx = t1; t1 = t2; t2 = tx; }
        if (t1 > tmin) tmin = t1;
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) return;
      }
      if (dz === 0) {
        if (pz < oMinZ[idx] || pz > oMaxZ[idx]) return;
      } else {
        var u1 = (oMinZ[idx] - pz) / dz;
        var u2 = (oMaxZ[idx] - pz) / dz;
        if (u1 > u2) { var tz = u1; u1 = u2; u2 = tz; }
        if (u1 > tmin) tmin = u1;
        if (u2 < tmax) tmax = u2;
        if (tmin > tmax) return;
      }
      if (tmin <= 1 && tmin < rsD[5]) {
        rsD[5] = tmin;
        rsD[6] = px + dx * tmin;
        rsD[7] = pz + dz * tmin;
        rsFound = true;
      }
    }

    var oVisited = new Int32Array(obsCount);
    var visitStamp = 0;
    // DDA state: 0 tMaxX, 1 tMaxZ, 2 tDeltaX, 3 tDeltaZ, 4 tCur. Kept in a
    // typed array so no double local is live across the rayConsider call.
    var rayDD = new Float64Array(5);

    // Thin entry point: keeps the public signature small so V8 can inline it
    // into an optimised caller (a non-inlined call with double arguments
    // boxes HeapNumbers at the call boundary). All work happens in
    // raycastCore(), which takes no arguments and reads rsD.
    function raycast2D(x0, z0, x1, z1, y) {
      statRay += 1;
      if (!isFin(x0) || !isFin(z0) || !isFin(x1) || !isFin(z1) || !isFin(y)) {
        rayHitObject.hit = true;
        rayHitObject.x = x0; rayHitObject.z = z0; rayHitObject.t = 0;
        return rayHitObject;
      }
      rsD[0] = x0; rsD[1] = z0; rsD[2] = x1 - x0; rsD[3] = z1 - z0; rsD[4] = y;
      return raycastCore();
    }

    function raycastCore() {
      rsD[5] = 2; rsD[6] = 0; rsD[7] = 0; rsFound = false;
      var x0 = rsD[0]; var z0 = rsD[1];

      var li;
      for (li = 0; li < largeObstacles.length; li += 1) rayConsider(largeObstacles[li]);

      if (rsD[2] === 0 && rsD[3] === 0) {
        // Zero-length ray: a blocked point is a hit at t=0.
        qD[0] = x0; qD[1] = z0; qD[2] = CAPSULE_RADIUS; qD[3] = rsD[4];
        collectCircle();
        if (cqHit) {
          rayHitObject.hit = true; rayHitObject.x = x0; rayHitObject.z = z0; rayHitObject.t = 0;
          return rayHitObject;
        }
        return RAY_MISS;
      }

      var startIx = Math.floor((x0 - bounds.minX) / cellSize);
      var startIz = Math.floor((z0 - bounds.minZ) / cellSize);
      if (startIx < 0 || startIx >= nx || startIz < 0 || startIz >= nz) {
        // Outside the grid: exact fallback scan over every obstacle.
        var ai;
        for (ai = 0; ai < obsCount; ai += 1) rayConsider(ai);
      } else {
        visitStamp += 1;
        if (visitStamp >= 2147483000) { oVisited.fill(0); visitStamp = 1; }
        var ix = startIx; var iz = startIz;
        var rdx = rsD[2]; var rdz = rsD[3];
        var stepX = rdx > 0 ? 1 : (rdx < 0 ? -1 : 0);
        var stepZ = rdz > 0 ? 1 : (rdz < 0 ? -1 : 0);
        rayDD[0] = rdx !== 0
          ? (((rdx > 0 ? bounds.minX + (ix + 1) * cellSize : bounds.minX + ix * cellSize) - x0) / rdx)
          : Infinity;
        rayDD[1] = rdz !== 0
          ? (((rdz > 0 ? bounds.minZ + (iz + 1) * cellSize : bounds.minZ + iz * cellSize) - z0) / rdz)
          : Infinity;
        rayDD[2] = rdx !== 0 ? Math.abs(cellSize / rdx) : Infinity;
        rayDD[3] = rdz !== 0 ? Math.abs(cellSize / rdz) : Infinity;
        rayDD[4] = 0;
        var guard = 0;
        var maxGuard = nx + nz + 8;
        while (rayDD[4] <= 1 && guard < maxGuard) {
          guard += 1;
          if (ix >= 0 && ix < nx && iz >= 0 && iz < nz) {
            var cellIdx = iz * nx + ix;
            var node = oHead[cellIdx];
            while (node !== -1) {
              var oi = oNodeObs[node];
              if (oVisited[oi] !== visitStamp) {
                oVisited[oi] = visitStamp;
                rayConsider(oi);
              }
              node = oNodeNext[node];
            }
          }
          if (rayDD[0] < rayDD[1]) {
            if (rayDD[0] > 1) break;
            rayDD[4] = rayDD[0]; rayDD[0] += rayDD[2]; ix += stepX;
          } else {
            if (rayDD[1] > 1) break;
            rayDD[4] = rayDD[1]; rayDD[1] += rayDD[3]; iz += stepZ;
          }
        }
      }

      if (!rsFound || rsD[5] > 1) return RAY_MISS;
      rayHitObject.hit = true;
      rayHitObject.x = rsD[6]; rayHitObject.z = rsD[7]; rayHitObject.t = rsD[5];
      return rayHitObject;
    }

    // ---- ground lookup -----------------------------------------------------
    // Internal: highest surface at (x, z) whose height is <= limit, or null.
    var gsBest = new Float64Array(1);
    var gsFound = false;
    var gD = new Float64Array(3); // 0 x, 1 z, 2 limit (ground query args)

    function considerSurface(idx) {
      var x = gD[0]; var z = gD[1]; var limit = gD[2];
      if (x < sMinX[idx] || x > sMaxX[idx] || z < sMinZ[idx] || z > sMaxZ[idx]) return;
      var h;
      if (sType[idx] === 0) {
        h = sY0[idx];
      } else {
        var t;
        if (sAxis[idx] === 0) {
          var spanX = sMaxX[idx] - sMinX[idx];
          t = spanX > 0 ? (x - sMinX[idx]) / spanX : 0;
        } else {
          var spanZ = sMaxZ[idx] - sMinZ[idx];
          t = spanZ > 0 ? (z - sMinZ[idx]) / spanZ : 0;
        }
        if (t < 0) t = 0; else if (t > 1) t = 1;
        h = sY0[idx] + (sY1[idx] - sY0[idx]) * t;
      }
      if (h <= limit && (!gsFound || h > gsBest[0])) { gsBest[0] = h; gsFound = true; }
    }

    // limit = Infinity is allowed for the spawn path only (topmost surface).
    // Reads x, z, limit from gD.
    function lookupGround() {
      var x = gD[0]; var z = gD[1];
      gsFound = false; gsBest[0] = 0;
      // Contract: outside world.bounds there is no ground (groundHeightAt
      // returns null, never an invented floor). This gate must come before
      // the large-surface list too: a large surface that spans past the
      // bounds must not answer for points outside them (Manus 2 review
      // #1408: bounds +/-50, cellSize 1, floor +/-100 used to return 0 at
      // (75, 0) while isBlocked said true).
      if (x < bounds.minX || x > bounds.maxX || z < bounds.minZ || z > bounds.maxZ) return null;
      var cx = Math.floor((x - bounds.minX) / cellSize);
      if (cx < 0) cx = 0; else if (cx > nx - 1) cx = nx - 1;
      var cz = Math.floor((z - bounds.minZ) / cellSize);
      if (cz < 0) cz = 0; else if (cz > nz - 1) cz = nz - 1;
      var node = sHead[cz * nx + cx];
      while (node !== -1) {
        considerSurface(sNodeSurf[node]);
        node = sNodeNext[node];
      }
      var li;
      for (li = 0; li < largeSurfaces.length; li += 1) {
        considerSurface(largeSurfaces[li]);
      }
      return gsFound ? gsBest[0] : null;
    }

    function groundHeightAt(x, z, refY) {
      statGround += 1;
      if (!isFin(x) || !isFin(z) || !isFin(refY)) return null;
      gD[0] = x; gD[1] = z; gD[2] = refY + stepUpTolerance;
      return lookupGround();
    }

    // ---- spawn -------------------------------------------------------------
    var cachedSafeSpawn = null;
    var safeSpawnCached = false;

    function validatePlacement(pos) {
      if (!pos || typeof pos !== 'object') return false;
      if (!isFin(pos.x) || !isFin(pos.y) || !isFin(pos.z)) return false;
      var r = CAPSULE_RADIUS;
      if (pos.x < bounds.minX + r || pos.x > bounds.maxX - r || pos.z < bounds.minZ + r || pos.z > bounds.maxZ - r) return false;
      gD[0] = pos.x; gD[1] = pos.z; gD[2] = pos.y + stepUpTolerance;
      var g = lookupGround();
      if (g === null) return false;
      if (Math.abs(pos.y - g) > PLACEMENT_EPS) return false;
      if (isBlocked(pos.x, pos.z, pos.y)) return false;
      return true;
    }

    function makeSpawn(x, y, z, yaw) {
      return Object.freeze({ x: x, y: y, z: z, yaw: yaw });
    }

    function getSafeSpawn() {
      statSpawns += 1;
      if (safeSpawnCached) {
        return cachedSafeSpawn === null ? null : makeSpawn(cachedSafeSpawn.x, cachedSafeSpawn.y, cachedSafeSpawn.z, cachedSafeSpawn.yaw);
      }
      var k;
      for (k = 0; k < spawnCount; k += 1) {
        var sx = spawnX[k];
        var sz = spawnZ[k];
        var ground;
        gD[0] = sx; gD[1] = sz;
        gD[2] = spawnY[k] === null ? Infinity : spawnY[k] + stepUpTolerance;
        ground = lookupGround();
        if (ground === null) continue;
        var candidate = { x: sx, y: ground, z: sz };
        if (!validatePlacement(candidate)) continue;
        cachedSafeSpawn = { x: candidate.x, y: candidate.y, z: candidate.z, yaw: spawnYaw[k] };
        safeSpawnCached = true;
        return makeSpawn(cachedSafeSpawn.x, cachedSafeSpawn.y, cachedSafeSpawn.z, cachedSafeSpawn.yaw);
      }
      // Deterministic scan of cell centers over the whole grid (rare path,
      // cached after the first result).
      var cz; var cx;
      for (cz = 0; cz < nz; cz += 1) {
        for (cx = 0; cx < nx; cx += 1) {
          var tx = bounds.minX + (cx + 0.5) * cellSize;
          var tz = bounds.minZ + (cz + 0.5) * cellSize;
          gD[0] = tx; gD[1] = tz; gD[2] = Infinity;
          var g2 = lookupGround();
          if (g2 === null) continue;
          if (isBlocked(tx, tz, g2)) continue;
          cachedSafeSpawn = { x: tx, y: g2, z: tz, yaw: defaultSpawnYaw };
          safeSpawnCached = true;
          return makeSpawn(cachedSafeSpawn.x, cachedSafeSpawn.y, cachedSafeSpawn.z, cachedSafeSpawn.yaw);
        }
      }
      cachedSafeSpawn = null;
      safeSpawnCached = true;
      return null; // fail closed: no valid placement exists
    }

    // ---- collision system wiring (P1.4a v1.4.2) ----------------------------
    var collisionModule = opts.collision || opts.collisionModule || null;
    var collisionSystem = null;
    if (collisionModule && typeof collisionModule.createCollisionSystem === 'function') {
      collisionSystem = collisionModule.createCollisionSystem({
        bounds: bounds,
        isBlocked: isBlocked,
        queryCircle: queryCircle,
        raycast2D: raycast2D,
        groundHeightAt: groundHeightAt,
      });
    }
    var resolveOpts = Object.freeze({ radius: CAPSULE_RADIUS, bounds: bounds });

    function unavailableResult(prevPos) {
      var px = prevPos && isFin(prevPos.x) ? prevPos.x : 0;
      var py = prevPos && isFin(prevPos.y) ? prevPos.y : 0;
      var pz = prevPos && isFin(prevPos.z) ? prevPos.z : 0;
      return Object.freeze({
        ok: false,
        reason: 'collision-unavailable',
        position: Object.freeze({ x: px, y: py, z: pz }),
        blocked: true,
        grounded: false,
        groundY: null,
        hit: false,
        normal: Object.freeze({ x: 0, z: 0 }),
        depth: 0,
        clampedByBounds: false,
        degraded: true,
        degradedReason: 'collision_module_missing',
      });
    }

    function resolveMove(prevPos, nextPos, moveOpts) {
      statResolve += 1;
      if (!collisionSystem) return unavailableResult(prevPos);
      return collisionSystem.resolveMove(prevPos, nextPos, moveOpts && typeof moveOpts === 'object' ? moveOpts : resolveOpts);
    }

    // Ready-made seam for SANAA-003 sanaa-bridge-adapter.js and
    // sanaa-player-controller.js: position-shaped {x,y,z} arguments as those
    // modules expect, delegating to the contract-shaped functions above.
    // The seam result object is reused across calls (read it immediately).
    //
    // Compatibility translation: P1.4a v1.4.2 sets blocked:true whenever a
    // move touched or was resolved against an obstacle (a slide or a clamp),
    // even when it returns ok:true with the resolved position. The SANAA-003
    // adapter and controller treat blocked===true as "reject the whole move"
    // (and cannot be edited). A resolved ok:true position is already
    // collision-free and is re-checked by the adapter/controller, so the
    // seam reports it as an accepted move (blocked:false) while keeping the
    // raw contact flags available from collision.resolveMove. A rejected
    // move (ok:false) passes through unchanged and fails closed.
    var seamResult = {
      ok: false,
      reason: null,
      position: null,
      blocked: true,
      grounded: false,
      groundY: null,
      hit: false,
      normal: null,
      depth: 0,
      clampedByBounds: false,
      degraded: false,
      degradedReason: null,
    };

    function seamResolveMove(prevPos, proposedPos) {
      var raw = resolveMove(prevPos, proposedPos, resolveOpts);
      if (!raw || raw.ok !== true) return raw;
      seamResult.ok = true;
      seamResult.reason = null;
      seamResult.position = raw.position;
      seamResult.blocked = false;
      seamResult.grounded = raw.grounded;
      seamResult.groundY = raw.groundY;
      seamResult.hit = raw.hit;
      seamResult.normal = raw.normal;
      seamResult.depth = raw.depth;
      seamResult.clampedByBounds = raw.clampedByBounds;
      seamResult.degraded = raw.degraded;
      seamResult.degradedReason = raw.degradedReason;
      return seamResult;
    }

    function createCollisionSeam() {
      return Object.freeze({
        resolveMove: seamResolveMove,
        isBlocked: function (pos) {
          if (!pos || typeof pos !== 'object') return true;
          return isBlocked(pos.x, pos.z, pos.y);
        },
        groundHeightAt: function (pos) {
          if (!pos || typeof pos !== 'object') return null;
          return groundHeightAt(pos.x, pos.z, pos.y);
        },
      });
    }

    // ---- camera guards facade ----------------------------------------------
    var guardState = {
      measurePage: Boolean(opts.measurePage),
      dragging: false,
      camAnim: false,
      autoOrbit: false,
    };
    var guardsSnapshot = Object.freeze({
      measurePage: guardState.measurePage,
      dragging: guardState.dragging,
      camAnim: guardState.camAnim,
      autoOrbit: guardState.autoOrbit,
    });

    function rebuildGuards() {
      guardsSnapshot = Object.freeze({
        measurePage: guardState.measurePage,
        dragging: guardState.dragging,
        camAnim: guardState.camAnim,
        autoOrbit: guardState.autoOrbit,
      });
    }

    var cameraInstance = opts.cameraFollow && typeof opts.cameraFollow === 'object' ? opts.cameraFollow : null;
    var internalMode = 'static'; // camera stays static until the player is activated and follow is enabled
    var playerActive = false;

    function setGuard(name, on) {
      var v = Boolean(on);
      if (guardState[name] === v) return v;
      guardState[name] = v;
      rebuildGuards();
      if (name === 'measurePage' && cameraInstance && typeof cameraInstance.setMeasurePage === 'function') {
        cameraInstance.setMeasurePage(v);
      }
      return v;
    }

    function setPlayerActive(on) {
      var v = Boolean(on);
      if (v === playerActive) return playerActive;
      playerActive = v;
      if (!v) {
        if (cameraInstance && typeof cameraInstance.setMode === 'function' && cameraInstance.getMode() !== 'static') {
          cameraInstance.setMode('static');
        }
        internalMode = 'static';
      }
      return playerActive;
    }

    function getCameraMode() {
      if (cameraInstance && typeof cameraInstance.getMode === 'function') return cameraInstance.getMode();
      return internalMode;
    }

    function setCameraMode(next, cam) {
      if (next !== 'static' && next !== 'follow') return { ok: false, reason: 'invalid_mode', mode: getCameraMode() };
      if (next === 'follow') {
        if (guardState.measurePage) return { ok: false, reason: 'measure_page_locked', mode: getCameraMode() };
        if (!playerActive) return { ok: false, reason: 'player_inactive', mode: getCameraMode() };
      }
      if (cameraInstance && typeof cameraInstance.setMode === 'function') {
        var res = cameraInstance.setMode(next, cam);
        if (res && res.ok) internalMode = next;
        return res;
      }
      if (next === internalMode) return { ok: true, mode: internalMode, unchanged: true };
      internalMode = next;
      return { ok: true, mode: internalMode };
    }

    function updateCamera(dt, player) {
      if (!cameraInstance || typeof cameraInstance.update !== 'function') {
        return { ok: false, reason: 'camera_not_attached' };
      }
      return cameraInstance.update(dt, player, guardsSnapshot);
    }

    function applyCamera(cam) {
      if (!cameraInstance || typeof cameraInstance.applyTo !== 'function') {
        return { ok: false, reason: 'camera_not_attached' };
      }
      return cameraInstance.applyTo(cam);
    }

    var camera = Object.freeze({
      getGuards: function () { return guardsSnapshot; },
      getGuard: function (name) { return typeof guardState[name] === 'boolean' ? guardState[name] : false; },
      setMeasurePage: function (on) { return setGuard('measurePage', Boolean(on)); },
      setDragging: function (on) { return setGuard('dragging', Boolean(on)); },
      setCamAnim: function (on) { return setGuard('camAnim', Boolean(on)); },
      setAutoOrbit: function (on) { return setGuard('autoOrbit', Boolean(on)); },
      resetGuards: function () {
        guardState.dragging = false; guardState.camAnim = false; guardState.autoOrbit = false;
        rebuildGuards();
        return guardsSnapshot;
      },
      setPlayerActive: setPlayerActive,
      isPlayerActive: function () { return playerActive; },
      getMode: getCameraMode,
      setMode: setCameraMode,
      update: updateCamera,
      applyTo: applyCamera,
      getSnapshot: function () {
        return Object.freeze({
          mode: getCameraMode(),
          playerActive: playerActive,
          guards: guardsSnapshot,
          attached: Boolean(cameraInstance),
        });
      },
    });

    // ---- time ---------------------------------------------------------------
    var timeD = new Float64Array(2); // 0 clamped dt, 1 substep dt
    var timeSubsteps = 0;

    function updateTime(rawDt) {
      if (!isFin(rawDt) || rawDt <= 0) {
        timeD[0] = 0; timeD[1] = 0; timeSubsteps = 0;
        return 0;
      }
      var dt = rawDt > MAX_DT ? MAX_DT : rawDt;
      timeD[0] = dt;
      var n = Math.ceil(dt / REFERENCE_STEP - 1e-9);
      if (n < 1) n = 1;
      if (n > MAX_SUBSTEPS) n = MAX_SUBSTEPS;
      timeSubsteps = n;
      timeD[1] = dt / n;
      return dt;
    }

    var time = Object.freeze({
      MAX_DT: MAX_DT,
      MAX_SUBSTEPS: MAX_SUBSTEPS,
      REFERENCE_STEP: REFERENCE_STEP,
      update: updateTime,
      getClampedDt: function () { return timeD[0]; },
      getSubsteps: function () { return timeSubsteps; },
      getSubStepDt: function () { return timeD[1]; },
      reset: function () { timeD[0] = 0; timeD[1] = 0; timeSubsteps = 0; },
    });

    // ---- public frozen API --------------------------------------------------
    var counts = Object.freeze({
      obstacles: obsCount,
      surfaces: surfCount,
      spawns: spawnCount,
      cellsX: nx,
      cellsZ: nz,
      cellSize: cellSize,
      obstacleNodes: oNodeObs.length,
      surfaceNodes: sNodeSurf.length,
      largeObstacles: largeObstacles.length,
      largeSurfaces: largeSurfaces.length,
      buildMs: buildMs,
    });

    var world = Object.freeze({
      bounds: bounds,
      groundHeightAt: groundHeightAt,
      counts: counts,
    });

    var collision = Object.freeze({
      isBlocked: isBlocked,
      queryCircle: queryCircle,
      raycast2D: raycast2D,
      resolveMove: resolveMove,
      getSystem: function () { return collisionSystem; },
      hasSystem: Boolean(collisionSystem),
      createSeam: createCollisionSeam,
    });

    var spawn = Object.freeze({
      getSafeSpawn: getSafeSpawn,
      validatePlacement: validatePlacement,
    });

    var config = Object.freeze({
      capsule: Object.freeze({ radius: CAPSULE_RADIUS, height: CAPSULE_HEIGHT }),
      axes: Object.freeze({ forwardAxis: '-Z', yawZeroFaces: '-Z', rightAxis: '+X' }),
      movement: Object.freeze({
        walkSpeed: WALK_SPEED,
        runSpeed: RUN_SPEED,
        runMinSpeed: RUN_MIN_SPEED,
        maxMovePerFrame: MAX_MOVE_PER_FRAME,
      }),
      time: Object.freeze({ maxDt: MAX_DT, maxSubsteps: MAX_SUBSTEPS, referenceStep: REFERENCE_STEP }),
      ground: Object.freeze({ stepUpTolerance: stepUpTolerance, placementEps: PLACEMENT_EPS }),
      bounds: bounds,
    });

    function getStats() {
      return Object.freeze({
        blockedQueries: statBlocked,
        circleQueries: statCircle,
        rayQueries: statRay,
        groundQueries: statGround,
        spawnCalls: statSpawns,
        resolveCalls: statResolve,
        totalQueries: statBlocked + statCircle + statRay + statGround,
      });
    }

    function resetStats() {
      statBlocked = 0; statCircle = 0; statRay = 0; statGround = 0; statSpawns = 0; statResolve = 0;
    }

    return Object.freeze({
      version: VERSION,
      world: world,
      collision: collision,
      spawn: spawn,
      camera: camera,
      time: time,
      config: config,
      createCollisionSeam: createCollisionSeam,
      getStats: getStats,
      resetStats: resetStats,
    });
  }

  var core = Object.freeze({
    VERSION: VERSION,
    DEFAULT_BOUNDS: DEFAULT_BOUNDS,
    DEFAULT_CELL_SIZE: DEFAULT_CELL_SIZE,
    CAPSULE_RADIUS: CAPSULE_RADIUS,
    CAPSULE_HEIGHT: CAPSULE_HEIGHT,
    MAX_DT: MAX_DT,
    MAX_SUBSTEPS: MAX_SUBSTEPS,
    REFERENCE_STEP: REFERENCE_STEP,
    STEP_UP_TOLERANCE: STEP_UP_TOLERANCE,
    PLACEMENT_EPS: PLACEMENT_EPS,
    RUN_MIN_SPEED: RUN_MIN_SPEED,
    WALK_SPEED: WALK_SPEED,
    RUN_SPEED: RUN_SPEED,
    MAX_MOVE_PER_FRAME: MAX_MOVE_PER_FRAME,
    createSanaaBridge: createSanaaBridge,
    createBridge: createSanaaBridge,
  });

  if (typeof window !== 'undefined' && !window.SanaaBridge) {
    try {
      Object.defineProperty(window, 'SanaaBridge', {
        value: core,
        writable: false,
        configurable: false,
        enumerable: true,
      });
    } catch (err) {
      try { console.error('[SANAA] bridge init failed safely', err); } catch (_) {}
    }
  }

  return core;
});
