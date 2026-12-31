(() => {
  'use strict';

  const DEFAULT_BOUNDS = Object.freeze({ minX: -1050, maxX: 750, minZ: -1050, maxZ: 1260 });
  const CONFIG = Object.freeze({
    PLAYER_RADIUS: 0.35, GROUND_EPS: 0.05, MAX_RESOLVE_ITERS: 3, MAX_SUBSTEP_DIST: 0.35, MAX_SUBSTEPS: 32, MAX_DEPTH_RATIO: 2,
  });
  const isFin = (v) => typeof v === 'number' && Number.isFinite(v);
  const validVec3 = (p) => Boolean(p && typeof p === 'object' && isFin(p.x) && isFin(p.y) && isFin(p.z));
  const validBounds = (b, r) => Boolean(b && typeof b === 'object' && isFin(b.minX) && isFin(b.maxX) && isFin(b.minZ) && isFin(b.maxZ) && b.minX + r <= b.maxX - r && b.minZ + r <= b.maxZ - r);
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const freezeRes = (ok, reason, pos, blocked, grounded, groundY, hit, nx, nz, depth, clamped, degraded, degReason) => Object.freeze({
    ok, reason: reason || null, position: Object.freeze({ x: pos.x, y: pos.y, z: pos.z }), blocked: Boolean(blocked), grounded: Boolean(grounded), groundY,
    hit: Boolean(hit), normal: Object.freeze({ x: nx, z: nz }), depth, clampedByBounds: Boolean(clamped), degraded: Boolean(degraded), degradedReason: degReason || null,
  });

  function createCollisionSystem(deps) {
    const d = deps && typeof deps === 'object' ? deps : {};
    const defaultBounds = d.bounds || DEFAULT_BOUNDS;
    const isBlockedFn = typeof d.isBlocked === 'function' ? d.isBlocked : null;
    const queryCircleFn = typeof d.queryCircle === 'function' ? d.queryCircle : null;
    const raycast2DFn = typeof d.raycast2D === 'function' ? d.raycast2D : null;
    const groundHeightAtFn = typeof d.groundHeightAt === 'function' ? d.groundHeightAt : null;
    const degraded = !raycast2DFn;
    const degReason = degraded ? 'missing_raycast2d' : null;

    const safeGround = (x, z, refY) => {
      if (!groundHeightAtFn) return { ok: false, reason: 'missing_ground_fn' };
      try { const y = groundHeightAtFn(x, z, refY); return isFin(y) ? { ok: true, y } : { ok: false, reason: 'invalid_ground_y' }; } catch (_) { return { ok: false, reason: 'ground_query_error' }; }
    };
    const safeBlocked = (x, z, y) => {
      if (!isBlockedFn) return { ok: false, reason: 'missing_blocked_fn' };
      try { const b = isBlockedFn(x, z, y); return typeof b === 'boolean' ? { ok: true, blocked: b } : { ok: false, reason: 'invalid_blocked_result' }; } catch (_) { return { ok: false, reason: 'blocked_query_error' }; }
    };
    const safeCircle = (x, z, r, y) => {
      if (!queryCircleFn) return { ok: false, reason: 'missing_circle_fn' };
      try {
        const c = queryCircleFn(x, z, r, y);
        if (!c || typeof c !== 'object' || typeof c.hit !== 'boolean') return { ok: false, reason: 'invalid_circle_result' };
        const has = (key) => Object.prototype.hasOwnProperty.call(c, key);
        if ((!has('nx') || !isFin(c.nx)) && has('nx')) return { ok: false, reason: 'invalid_circle_result' };
        if ((!has('nz') || !isFin(c.nz)) && has('nz')) return { ok: false, reason: 'invalid_circle_result' };
        if ((!has('depth') || !isFin(c.depth)) && has('depth')) return { ok: false, reason: 'invalid_circle_result' };
        if (!c.hit) return { ok: true, hit: false, nx: 0, nz: 0, depth: 0 };
        if (!has('nx') || !has('nz') || !has('depth') || c.depth < 0) return { ok: false, reason: 'invalid_circle_result' };
        if (c.depth > r * CONFIG.MAX_DEPTH_RATIO) return { ok: false, reason: 'invalid_circle_depth' };
        const nl = Math.hypot(c.nx, c.nz);
        return isFin(nl) && nl > 1e-6 ? { ok: true, hit: true, nx: c.nx / nl, nz: c.nz / nl, depth: c.depth } : { ok: false, reason: 'invalid_circle_normal' };
      } catch (_) { return { ok: false, reason: 'circle_query_error' }; }
    };
    const safeRay = (x0, z0, x1, z1, y) => {
      if (!raycast2DFn) return { ok: true, skip: true };
      try {
        const res = raycast2DFn(x0, z0, x1, z1, y);
        if (!res || typeof res !== 'object' || typeof res.hit !== 'boolean') return { ok: false, reason: 'invalid_ray_result' };
        if (!res.hit) return { ok: true, hit: false };
        return isFin(res.x) && isFin(res.z) && isFin(res.t) && res.t >= 0 && res.t <= 1 ? { ok: true, hit: true, t: res.t } : { ok: false, reason: 'invalid_ray_result' };
      } catch (_) { return { ok: false, reason: 'ray_query_error' }; }
    };

    function resolveMove(prevPos, nextPos, opts) {
      const o = opts && typeof opts === 'object' ? opts : {};
      const fb = validVec3(prevPos) ? { x: prevPos.x, y: prevPos.y, z: prevPos.z } : { x: 0, y: 0, z: 0 };
      const fail = (reason) => freezeRes(false, reason, fb, true, false, fb.y, false, 0, 0, 0, false, degraded, degReason);
      if (!validVec3(prevPos) || !validVec3(nextPos)) return fail('invalid_position');
      const r = o.radius === undefined ? CONFIG.PLAYER_RADIUS : o.radius;
      if (!isFin(r) || r <= 0 || r > 20) return fail('invalid_radius');
      const b = o.bounds || defaultBounds;
      if (!validBounds(b, r)) return fail('invalid_bounds');
      const refY = prevPos.y, minX = b.minX + r, maxX = b.maxX - r, minZ = b.minZ + r, maxZ = b.maxZ - r;
      if (prevPos.x < minX || prevPos.x > maxX || prevPos.z < minZ || prevPos.z > maxZ) return fail('prev_out_of_bounds');
      let tx = clamp(nextPos.x, minX, maxX), tz = clamp(nextPos.z, minZ, maxZ);
      let clamped = tx !== nextPos.x || tz !== nextPos.z;
      const moveDist = Math.hypot(tx - prevPos.x, tz - prevPos.z);
      if (!isFin(moveDist)) return fail('non_finite_position');
      let blocked = clamped, hitAny = false, lastNx = 0, lastNz = 0, maxDepth = 0;
      if (moveDist > 0) {
        const ray = safeRay(prevPos.x, prevPos.z, tx, tz, refY);
        if (!ray.ok) return fail(ray.reason);
        if (ray.hit) {
          const backT = Math.max(0, ray.t - Math.min(0.02, r / Math.max(moveDist, 1e-6)));
          tx = prevPos.x + (tx - prevPos.x) * backT; tz = prevPos.z + (tz - prevPos.z) * backT; blocked = true; hitAny = true;
        }
      }
      const remDist = Math.hypot(tx - prevPos.x, tz - prevPos.z);
      const steps = Math.max(1, Math.ceil(remDist / CONFIG.MAX_SUBSTEP_DIST));
      if (steps > CONFIG.MAX_SUBSTEPS) return fail('substeps_exceeded');
      let sx = prevPos.x, sz = prevPos.z;
      for (let s = 1; s <= steps; s++) {
        const f = s / steps; const rawX = prevPos.x + (tx - prevPos.x) * f, rawZ = prevPos.z + (tz - prevPos.z) * f;
        let cx = clamp(rawX, minX, maxX), cz = clamp(rawZ, minZ, maxZ);
        if (cx !== rawX || cz !== rawZ) clamped = true;
        let stepOk = false;
        for (let it = 0; it < CONFIG.MAX_RESOLVE_ITERS; it++) {
          const qc = safeCircle(cx, cz, r, refY);
          if (!qc.ok) return fail(qc.reason);
          if (!qc.hit) { stepOk = true; break; }
          hitAny = true; blocked = true; lastNx = qc.nx; lastNz = qc.nz; if (qc.depth > maxDepth) maxDepth = qc.depth;
          cx = clamp(cx + qc.nx * qc.depth, minX, maxX); cz = clamp(cz + qc.nz * qc.depth, minZ, maxZ);
          if (!isFin(cx) || !isFin(cz)) return fail('non_finite_position');
        }
        if (!stepOk) {
          const recheck = safeCircle(cx, cz, r, refY);
          if (!recheck.ok) return fail(recheck.reason);
          if (recheck.hit) return fail('resolve_exhausted');
        }
        const blk = safeBlocked(cx, cz, refY);
        if (!blk.ok) return fail(blk.reason);
        if (blk.blocked) { blocked = true; hitAny = true; break; }
        sx = cx; sz = cz;
      }
      sx = clamp(sx, minX, maxX); sz = clamp(sz, minZ, maxZ);
      const finalBlk = safeBlocked(sx, sz, refY);
      if (!finalBlk.ok || finalBlk.blocked) return fail(finalBlk.ok ? 'final_blocked' : finalBlk.reason);
      const g = safeGround(sx, sz, refY);
      if (!g.ok) return fail(g.reason);
      const grounded = prevPos.y >= nextPos.y && nextPos.y <= g.y + CONFIG.GROUND_EPS;
      return freezeRes(true, null, { x: sx, y: grounded ? g.y : nextPos.y, z: sz }, blocked, grounded, g.y, hitAny, lastNx, lastNz, maxDepth, clamped, degraded, degReason);
    }

    return Object.freeze({ version: '1.4.2', CONFIG, DEFAULT_BOUNDS, resolveMove });
  }

  const core = { version: '1.4.2', CONFIG, DEFAULT_BOUNDS, createCollisionSystem };
  if (typeof module !== 'undefined' && module.exports) module.exports = core;
  if (typeof window !== 'undefined' && !window.SanaaCollision) {
    try { Object.defineProperty(window, 'SanaaCollision', { value: Object.freeze({ ...core }), writable: false, configurable: false, enumerable: true }); } catch (err) { try { console.error('[SANAA] P1.4a-r2 collision init failed safely', err); } catch (_) {} }
  }
})();
