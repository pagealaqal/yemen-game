'use strict';

/*
 * SANAA-003 bridge adapter.
 *
 * sanaa-bridge.js does not exist in the repository yet and the P1.4a
 * collision package is unmerged, so this adapter is the injectable seam
 * between the player controller and whatever collision implementation
 * (collision v1.4.2 interface) is supplied later. It validates every
 * value crossing that seam and fails closed: any doubt means the move
 * is rejected and the previous position is returned exactly.
 *
 * Isolated and deterministic: no rendering, no page integration, no I/O.
 *
 * Zero allocations in the update path (contract #855, section seven):
 * resolveMove/isBlocked/groundHeightAt reuse preallocated scratch and
 * result objects and allocate nothing per call. The result object is
 * therefore reused across calls: read it immediately, and copy any
 * values that must be retained beyond the next call. Scratch objects
 * passed to the underlying collision must not be retained or mutated
 * by it beyond the call.
 */

(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.SanaaBridgeAdapter = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  // Normal-move cap per frame, from the SANAA-003 contract: 32 * 0.35.
  var MAX_MOVE_PER_FRAME = 32 * 0.35; // 11.2 world units
  var EPSILON = 1e-9;

  function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
  }

  function isValidPosition(value) {
    return Boolean(
      value &&
        typeof value === 'object' &&
        isFiniteNumber(value.x) &&
        isFiniteNumber(value.y) &&
        isFiniteNumber(value.z)
    );
  }

  function distanceXYZ(ax, ay, az, bx, by, bz) {
    var dx = bx - ax;
    var dy = by - ay;
    var dz = bz - az;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  function pickFunction(sources, names) {
    for (var i = 0; i < sources.length; i += 1) {
      var source = sources[i];
      if (!source || typeof source !== 'object') continue;
      for (var j = 0; j < names.length; j += 1) {
        if (typeof source[names[j]] === 'function') {
          return source[names[j]].bind(source);
        }
      }
    }
    return null;
  }

  /*
   * options may supply the collision functions directly
   * ({ resolveMove, isBlocked, groundHeightAt }) or as one injected
   * collision object ({ collision: { resolveMove, isBlocked, ... } }).
   * Ground height may be named groundHeightAt or getGroundHeight.
   */
  function createBridgeAdapter(options) {
    var opts = options && typeof options === 'object' ? options : {};
    var sources = [opts, opts.collision];
    var underlyingResolveMove = pickFunction(sources, ['resolveMove']);
    var underlyingIsBlocked = pickFunction(sources, ['isBlocked']);
    var underlyingGroundHeight = pickFunction(sources, [
      'groundHeightAt',
      'getGroundHeight'
    ]);

    // Preallocated scratch/result objects: the update path allocates
    // nothing per call (see header). resultPosition is the position
    // object inside result whenever result.position is not null.
    var callPrev = { x: 0, y: 0, z: 0 };
    var callProposed = { x: 0, y: 0, z: 0 };
    var checkPos = { x: 0, y: 0, z: 0 };
    var resultPosition = { x: 0, y: 0, z: 0 };
    var result = {
      ok: false,
      reason: null,
      blocked: true,
      position: null,
      groundY: null,
      degraded: false,
      degradedReason: null
    };

    function fillResult(ok, reason, blocked, hasPosition, x, y, z, groundY, degraded, degradedReason) {
      result.ok = ok;
      result.reason = reason;
      result.blocked = blocked;
      if (hasPosition) {
        resultPosition.x = x;
        resultPosition.y = y;
        resultPosition.z = z;
        result.position = resultPosition;
      } else {
        result.position = null;
      }
      result.groundY = groundY;
      result.degraded = degraded;
      result.degradedReason = degradedReason;
      return result;
    }

    function rejected(reason, hasPrev, prevX, prevY, prevZ, degraded, degradedReason) {
      return fillResult(
        false, reason, true, hasPrev, prevX, prevY, prevZ, null,
        degraded === true, degradedReason || null
      );
    }

    // Fail closed: an unknown or invalid answer counts as blocked.
    function isBlocked(position) {
      if (!isValidPosition(position)) return true;
      if (!underlyingIsBlocked) return true;
      checkPos.x = position.x;
      checkPos.y = position.y;
      checkPos.z = position.z;
      var answer;
      try {
        answer = underlyingIsBlocked(checkPos);
      } catch (error) {
        void error;
        return true;
      }
      return answer !== false;
    }

    function isBlockedXYZ(x, y, z) {
      checkPos.x = x;
      checkPos.y = y;
      checkPos.z = z;
      return isBlocked(checkPos);
    }

    // Null means "unknown"; callers must not invent a ground height.
    function groundHeightAt(position) {
      if (!isValidPosition(position)) return null;
      if (!underlyingGroundHeight) return null;
      checkPos.x = position.x;
      checkPos.y = position.y;
      checkPos.z = position.z;
      var answer;
      try {
        answer = underlyingGroundHeight(checkPos);
      } catch (error) {
        void error;
        return null;
      }
      return isFiniteNumber(answer) ? answer : null;
    }

    /*
     * resolveMove(prevPos, proposedPos) -> reused result object:
     *   { ok: true, reason: null, position, blocked: false, groundY,
     *     degraded, degradedReason }
     *   { ok: false, reason, blocked: true, position: exact prevPos
     *     values, groundY: null, degraded, degradedReason }
     * The underlying collision may return a bare position or an object
     * { ok, position, blocked, groundY, degraded, degradedReason }; both
     * shapes are validated. Degradation reported by the collision layer
     * (for example degradedReason 'missing_raycast2d' from collision
     * v1.4.2) is never swallowed at this seam: losing it would hide,
     * silently, that penetration protection is reduced. Only a strict
     * boolean true counts, the reason passes through verbatim when it
     * is a non-empty string, and both fields are always present
     * (false/null when none was reported).
     */
    function resolveMove(prevPos, proposedPos) {
      if (!isValidPosition(prevPos)) {
        return rejected('invalid-previous-position', false, 0, 0, 0, false, null);
      }
      var prevX = prevPos.x;
      var prevY = prevPos.y;
      var prevZ = prevPos.z;
      if (!isValidPosition(proposedPos)) {
        return rejected('invalid-proposed-position', true, prevX, prevY, prevZ, false, null);
      }
      if (
        distanceXYZ(prevX, prevY, prevZ, proposedPos.x, proposedPos.y, proposedPos.z) >
        MAX_MOVE_PER_FRAME + EPSILON
      ) {
        return rejected('move-cap-exceeded', true, prevX, prevY, prevZ, false, null);
      }
      if (!underlyingResolveMove) {
        return rejected('collision-unavailable', true, prevX, prevY, prevZ, false, null);
      }

      callPrev.x = prevX;
      callPrev.y = prevY;
      callPrev.z = prevZ;
      callProposed.x = proposedPos.x;
      callProposed.y = proposedPos.y;
      callProposed.z = proposedPos.z;
      var raw;
      try {
        raw = underlyingResolveMove(callPrev, callProposed);
      } catch (error) {
        void error;
        return rejected('collision-error', true, prevX, prevY, prevZ, false, null);
      }

      var degraded = Boolean(
        raw && typeof raw === 'object' && raw.degraded === true
      );
      var degradedReason =
        degraded &&
        typeof raw.degradedReason === 'string' &&
        raw.degradedReason
          ? raw.degradedReason
          : null;

      var nextX;
      var nextY;
      var nextZ;
      var groundY = null;
      if (isValidPosition(raw)) {
        nextX = raw.x;
        nextY = raw.y;
        nextZ = raw.z;
      } else if (raw && typeof raw === 'object') {
        if (raw.ok === false || raw.blocked === true) {
          return rejected(
            typeof raw.reason === 'string' && raw.reason
              ? raw.reason
              : 'blocked',
            true, prevX, prevY, prevZ, degraded, degradedReason
          );
        }
        if (!isValidPosition(raw.position)) {
          return rejected('invalid-collision-result', true, prevX, prevY, prevZ, degraded, degradedReason);
        }
        nextX = raw.position.x;
        nextY = raw.position.y;
        nextZ = raw.position.z;
        if (isFiniteNumber(raw.groundY)) groundY = raw.groundY;
      } else {
        return rejected('invalid-collision-result', true, prevX, prevY, prevZ, degraded, degradedReason);
      }

      if (
        distanceXYZ(prevX, prevY, prevZ, nextX, nextY, nextZ) >
        MAX_MOVE_PER_FRAME + EPSILON
      ) {
        return rejected('move-cap-exceeded', true, prevX, prevY, prevZ, degraded, degradedReason);
      }
      if (underlyingIsBlocked && isBlockedXYZ(nextX, nextY, nextZ)) {
        return rejected('blocked', true, prevX, prevY, prevZ, degraded, degradedReason);
      }
      if (groundY === null) {
        checkPos.x = nextX;
        checkPos.y = nextY;
        checkPos.z = nextZ;
        groundY = groundHeightAt(checkPos);
      }

      return fillResult(
        true, null, false, true, nextX, nextY, nextZ, groundY,
        degraded, degradedReason
      );
    }

    return Object.freeze({
      resolveMove: resolveMove,
      isBlocked: isBlocked,
      groundHeightAt: groundHeightAt,
      hasCollision: Boolean(underlyingResolveMove),
      hasBlockedCheck: Boolean(underlyingIsBlocked),
      hasGroundHeight: Boolean(underlyingGroundHeight)
    });
  }

  return Object.freeze({
    MAX_MOVE_PER_FRAME: MAX_MOVE_PER_FRAME,
    isValidPosition: isValidPosition,
    createBridgeAdapter: createBridgeAdapter
  });
});
