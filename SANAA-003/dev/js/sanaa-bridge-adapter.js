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

  function copyPosition(value) {
    return { x: value.x, y: value.y, z: value.z };
  }

  function distance(a, b) {
    var dx = b.x - a.x;
    var dy = b.y - a.y;
    var dz = b.z - a.z;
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

    /*
     * Degradation reported by the collision layer (for example
     * { degraded: true, degradedReason: 'missing_raycast2d' } from
     * collision v1.4.2) must never be swallowed at this seam: losing it
     * would hide, silently, that penetration protection is reduced.
     * Only a strict boolean true counts, and the reason is passed
     * through verbatim when it is a non-empty string.
     */
    function degradedFields(raw) {
      var degraded = Boolean(
        raw && typeof raw === 'object' && raw.degraded === true
      );
      return {
        degraded: degraded,
        degradedReason:
          degraded &&
          typeof raw.degradedReason === 'string' &&
          raw.degradedReason
            ? raw.degradedReason
            : null
      };
    }

    function rejected(reason, prevPos, degradation) {
      var fields = degradation || { degraded: false, degradedReason: null };
      return {
        ok: false,
        reason: reason,
        blocked: true,
        position: isValidPosition(prevPos) ? copyPosition(prevPos) : null,
        degraded: fields.degraded,
        degradedReason: fields.degradedReason
      };
    }

    // Fail closed: an unknown or invalid answer counts as blocked.
    function isBlocked(position) {
      if (!isValidPosition(position)) return true;
      if (!underlyingIsBlocked) return true;
      var result;
      try {
        result = underlyingIsBlocked(copyPosition(position));
      } catch (error) {
        void error;
        return true;
      }
      return result !== false;
    }

    // Null means "unknown"; callers must not invent a ground height.
    function groundHeightAt(position) {
      if (!isValidPosition(position)) return null;
      if (!underlyingGroundHeight) return null;
      var result;
      try {
        result = underlyingGroundHeight(copyPosition(position));
      } catch (error) {
        void error;
        return null;
      }
      return isFiniteNumber(result) ? result : null;
    }

    /*
     * resolveMove(prevPos, proposedPos) ->
     *   { ok: true, position, blocked: false, groundY,
     *     degraded, degradedReason }
     *   { ok: false, reason, blocked: true, position: exact prevPos copy,
     *     degraded, degradedReason }
     * The underlying collision may return a bare position or an object
     * { ok, position, blocked, groundY, degraded, degradedReason }; both
     * shapes are validated, and degradation fields are always present
     * in the result (false/null when none was reported).
     */
    function resolveMove(prevPos, proposedPos) {
      if (!isValidPosition(prevPos)) {
        return rejected('invalid-previous-position', null);
      }
      if (!isValidPosition(proposedPos)) {
        return rejected('invalid-proposed-position', prevPos);
      }
      if (distance(prevPos, proposedPos) > MAX_MOVE_PER_FRAME + EPSILON) {
        return rejected('move-cap-exceeded', prevPos);
      }
      if (!underlyingResolveMove) {
        return rejected('collision-unavailable', prevPos);
      }

      var raw;
      try {
        raw = underlyingResolveMove(copyPosition(prevPos), copyPosition(proposedPos));
      } catch (error) {
        void error;
        return rejected('collision-error', prevPos);
      }

      var position = null;
      var groundY = null;
      var degradation = degradedFields(raw);
      if (isValidPosition(raw)) {
        position = copyPosition(raw);
      } else if (raw && typeof raw === 'object') {
        if (raw.ok === false || raw.blocked === true) {
          return rejected(
            typeof raw.reason === 'string' && raw.reason
              ? raw.reason
              : 'blocked',
            prevPos,
            degradation
          );
        }
        if (!isValidPosition(raw.position)) {
          return rejected('invalid-collision-result', prevPos, degradation);
        }
        position = copyPosition(raw.position);
        if (isFiniteNumber(raw.groundY)) groundY = raw.groundY;
      } else {
        return rejected('invalid-collision-result', prevPos, degradation);
      }

      if (distance(prevPos, position) > MAX_MOVE_PER_FRAME + EPSILON) {
        return rejected('move-cap-exceeded', prevPos, degradation);
      }
      if (underlyingIsBlocked && isBlocked(position)) {
        return rejected('blocked', prevPos, degradation);
      }
      if (groundY === null) groundY = groundHeightAt(position);

      return {
        ok: true,
        position: position,
        blocked: false,
        groundY: groundY,
        degraded: degradation.degraded,
        degradedReason: degradation.degradedReason
      };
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
