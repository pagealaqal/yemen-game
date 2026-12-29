(() => {
  'use strict';

  const PLAYER_RADIUS = 0.35;
  const GROUND_EPS = 0.05;
  const MAX_RESOLVE_ITERS = 3;
  const MAX_SUBSTEP_DIST = 0.35;
  const AREA = Object.freeze({ minX: -1050, maxX: 750, minZ: -1050, maxZ: 1260 });
  const finite = (value) => typeof value === 'number' && Number.isFinite(value);
  const finiteVec = (value) => Boolean(value && typeof value === 'object' && finite(value.x) && finite(value.y) && finite(value.z));
  const cloneVec = (value) => ({ x: value.x, y: value.y, z: value.z });
  const freezeVec = (value) => Object.freeze({ x: value.x, y: value.y, z: value.z });
  const freezeResult = (result) => Object.freeze({
    ...result,
    position: freezeVec(result.position),
    normal: freezeVec(result.normal),
  });
  const defaultBounds = () => AREA;
  const defaultIsBlocked = () => false;
  const defaultQueryCircle = () => ({ blocked: false, normal: { x: 0, y: 0, z: 0 }, depth: 0 });
  const defaultGroundHeightAt = () => 0;

  function readBounds(source) {
    const bounds = typeof source === 'function' ? source() : source;
    if (!bounds || !finite(bounds.minX) || !finite(bounds.maxX) || !finite(bounds.minZ) || !finite(bounds.maxZ) || bounds.minX > bounds.maxX || bounds.minZ > bounds.maxZ) return null;
    return bounds;
  }

  function clampToBounds(position, bounds, radius) {
    return {
      x: Math.min(bounds.maxX - radius, Math.max(bounds.minX + radius, position.x)),
      y: position.y,
      z: Math.min(bounds.maxZ - radius, Math.max(bounds.minZ + radius, position.z)),
    };
  }

  function readHit(raw) {
    if (raw === false || raw == null) return { blocked: false, normal: { x: 0, y: 0, z: 0 }, depth: 0 };
    if (typeof raw === 'boolean') return { blocked: raw, normal: { x: 0, y: 0, z: 0 }, depth: raw ? 0 : 0 };
    if (!raw || typeof raw !== 'object') return null;
    const blocked = raw.blocked === undefined ? true : raw.blocked;
    const normal = raw.normal || { x: 0, y: 0, z: 0 };
    const depth = raw.depth === undefined ? 0 : raw.depth;
    if (typeof blocked !== 'boolean' || !finiteVec(normal) || !finite(depth) || depth < 0) return null;
    return { blocked, normal: cloneVec(normal), depth };
  }

  function createCollisionSystem(dependencies, options) {
    const deps = dependencies && typeof dependencies === 'object' ? dependencies : {};
    const opts = options && typeof options === 'object' ? options : {};
    const radius = opts.radius === undefined ? PLAYER_RADIUS : opts.radius;
    const maxIterations = opts.maxIterations === undefined ? MAX_RESOLVE_ITERS : opts.maxIterations;
    const boundsSource = deps.bounds || defaultBounds;
    const isBlocked = typeof deps.isBlocked === 'function' ? deps.isBlocked : defaultIsBlocked;
    const queryCircle = typeof deps.queryCircle === 'function' ? deps.queryCircle : defaultQueryCircle;
    const raycast2D = typeof deps.raycast2D === 'function' ? deps.raycast2D : null;
    const groundHeightAt = typeof deps.groundHeightAt === 'function' ? deps.groundHeightAt : defaultGroundHeightAt;

    function fail(prev, reason) {
      return freezeResult({ ok: false, reason, position: cloneVec(prev), normal: { x: 0, y: 0, z: 0 }, depth: 0, grounded: false, blocked: true, iterations: 0 });
    }

    function resolve(prevPos, nextPos) {
      if (!finiteVec(prevPos) || !finiteVec(nextPos) || !finite(radius) || radius <= 0 || !Number.isInteger(maxIterations) || maxIterations < 1 || maxIterations > MAX_RESOLVE_ITERS) return fail(finiteVec(prevPos) ? prevPos : { x: 0, y: 0, z: 0 }, 'invalid_input');
      const bounds = (() => { try { return readBounds(boundsSource); } catch (_) { return null; } })();
      if (!bounds || bounds.maxX - bounds.minX < radius * 2 || bounds.maxZ - bounds.minZ < radius * 2) return fail(prevPos, 'invalid_bounds');
      const distance = Math.hypot(nextPos.x - prevPos.x, nextPos.z - prevPos.z);
      if (!finite(distance)) return fail(prevPos, 'non_finite');
      const steps = Math.max(1, Math.ceil(distance / MAX_SUBSTEP_DIST));
      let current = cloneVec(prevPos), lastNormal = { x: 0, y: 0, z: 0 }, lastDepth = 0, iterations = 0;
      for (let step = 1; step <= steps; step++) {
        const t = step / steps;
        let candidate = { x: prevPos.x + (nextPos.x - prevPos.x) * t, y: prevPos.y + (nextPos.y - prevPos.y) * t, z: prevPos.z + (nextPos.z - prevPos.z) * t };
        candidate = clampToBounds(candidate, bounds, radius);
        if (raycast2D) {
          let rayHit;
          try { rayHit = readHit(raycast2D(current, candidate, radius)); } catch (_) { return fail(prevPos, 'bridge_exception'); }
          if (rayHit === null) return fail(prevPos, 'invalid_raycast');
          if (rayHit.blocked && finiteVec(rayHit.normal) && rayHit.depth > 0) {
            candidate.x += rayHit.normal.x * rayHit.depth;
            candidate.z += rayHit.normal.z * rayHit.depth;
            candidate = clampToBounds(candidate, bounds, radius);
            lastNormal = rayHit.normal; lastDepth = rayHit.depth;
          }
        }
        let accepted = false;
        for (let attempt = 0; attempt < maxIterations; attempt++) {
          iterations++;
          let hit;
          try { hit = readHit(queryCircle(candidate, radius)); } catch (_) { return fail(prevPos, 'bridge_exception'); }
          if (hit === null) return fail(prevPos, 'invalid_query');
          if (!hit.blocked) { accepted = true; break; }
          if (!finiteVec(hit.normal) || !finite(hit.depth) || hit.depth <= 0) return fail(prevPos, 'invalid_contact');
          candidate.x += hit.normal.x * hit.depth;
          candidate.z += hit.normal.z * hit.depth;
          candidate = clampToBounds(candidate, bounds, radius);
          lastNormal = hit.normal; lastDepth = hit.depth;
        }
        if (!accepted) return fail(prevPos, 'unresolved_collision');
        let finalBlocked;
        try { finalBlocked = isBlocked(candidate, radius); } catch (_) { return fail(prevPos, 'bridge_exception'); }
        if (typeof finalBlocked !== 'boolean') return fail(prevPos, 'invalid_blocked_result');
        if (finalBlocked) return fail(prevPos, 'final_collision');
        current = candidate;
      }
      let groundY;
      try { groundY = groundHeightAt(current.x, current.z, prevPos.y); } catch (_) { return fail(prevPos, 'bridge_exception'); }
      if (!finite(groundY)) return fail(prevPos, 'invalid_ground');
      const grounded = current.y <= groundY + GROUND_EPS && prevPos.y >= current.y;
      return freezeResult({ ok: true, reason: 'resolved', position: current, normal: lastNormal, depth: lastDepth, grounded, blocked: false, iterations });
    }

    return Object.freeze({ version: '1.4.0', PLAYER_RADIUS, GROUND_EPS, MAX_RESOLVE_ITERS, MAX_SUBSTEP_DIST, AREA, resolve });
  }

  const core = Object.freeze({ version: '1.4.0', PLAYER_RADIUS, GROUND_EPS, MAX_RESOLVE_ITERS, MAX_SUBSTEP_DIST, AREA, createCollisionSystem });
  if (typeof module !== 'undefined' && module.exports) module.exports = core;
  if (typeof window !== 'undefined' && !window.SanaaCollision) Object.defineProperty(window, 'SanaaCollision', { value: core, writable: false, configurable: false, enumerable: true });
})();
