'use strict';

/*
 * SANAA-003 player controller.
 *
 * Isolated, deterministic movement logic. Every normal move is proposed
 * to an injected resolveMove(prevPos, proposedPos) (normally the bridge
 * adapter in front of the collision implementation); this module never
 * moves the player around it. Spawn/respawn is the one separate,
 * validated direct-placement path and never calls resolveMove.
 *
 * No rendering, no camera, no page integration, no I/O. Camera work is
 * deliberately absent: the camera stays static and unconnected until a
 * real player exists in the page (see the contract document).
 *
 * Zero allocations in the update path (contract #855, section seven):
 * step() reuses preallocated scratch and result objects and allocates
 * nothing per call, provided the injected resolveMove/isBlocked/
 * groundHeightAt also reuse their results (the bridge adapter does).
 * The step result object is reused across calls: read it immediately,
 * and copy any values retained beyond the next call. getState(),
 * spawn()/respawn() and normalizeInput() allocate snapshot objects and
 * are not part of the per-frame update path. Scratch objects passed to
 * the injected functions must not be retained or mutated by them.
 */

(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.SanaaPlayerController = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  var MAX_DT_SECONDS = 0.05; // same clamp as the game page
  var MAX_MOVE_PER_FRAME = 32 * 0.35; // 11.2 world units, contract cap
  var GROUNDED_EPSILON = 0.05;
  var MAX_COORDINATE = 10000;
  var EPSILON = 1e-9;

  var DEFAULT_WALK_SPEED = 4.5;
  var DEFAULT_RUN_SPEED = 9;
  var DEFAULT_JUMP_VELOCITY = 8.5;
  var DEFAULT_GRAVITY = 24;
  var MAX_FALL_SPEED = 30;

  // Animation thresholds; kept in step with sanaa-character.js.
  var IDLE_MAX_SPEED = 0.05;
  var RUN_MIN_SPEED = 7;

  var INPUT_KEYS = ['forward', 'back', 'left', 'right', 'run', 'jump'];

  function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
  }

  function isValidPosition(value) {
    return Boolean(
      value &&
        typeof value === 'object' &&
        isFiniteNumber(value.x) &&
        isFiniteNumber(value.y) &&
        isFiniteNumber(value.z) &&
        Math.abs(value.x) <= MAX_COORDINATE &&
        Math.abs(value.y) <= MAX_COORDINATE &&
        Math.abs(value.z) <= MAX_COORDINATE
    );
  }

  function copyPosition(value) {
    return { x: value.x, y: value.y, z: value.z };
  }

  function distanceXYZ(ax, ay, az, bx, by, bz) {
    var dx = bx - ax;
    var dy = by - ay;
    var dz = bz - az;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  function isGrounded(y, groundY) {
    return (
      isFiniteNumber(y) &&
      isFiniteNumber(groundY) &&
      Math.abs(y - groundY) <= GROUNDED_EPSILON
    );
  }

  // grounded: true = known ground contact, false = known airborne,
  // null = ground unknown (explicit unknown state, never invented).
  function deriveAnimationState(grounded, horizontalSpeed) {
    if (grounded === false) return 'jump';
    if (!isFiniteNumber(horizontalSpeed) || horizontalSpeed <= IDLE_MAX_SPEED) {
      return 'idle';
    }
    return horizontalSpeed <= RUN_MIN_SPEED ? 'walk' : 'run';
  }

  function emptyInput() {
    return {
      forward: false,
      back: false,
      left: false,
      right: false,
      run: false,
      jump: false
    };
  }

  // Returns a normalized complete input, or null when invalid. Missing
  // keys count as released; unknown keys or non-boolean values are invalid.
  function normalizeInput(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    var keys = Object.keys(value);
    for (var i = 0; i < keys.length; i += 1) {
      if (INPUT_KEYS.indexOf(keys[i]) === -1) return null;
      if (typeof value[keys[i]] !== 'boolean') return null;
    }
    var input = emptyInput();
    INPUT_KEYS.forEach(function (key) {
      input[key] = value[key] === true;
    });
    return input;
  }

  // Allocation-free input validation for the update path.
  function isValidInput(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    for (var key in value) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
      if (INPUT_KEYS.indexOf(key) === -1) return false;
      if (typeof value[key] !== 'boolean') return false;
    }
    return true;
  }

  function positiveOr(value, fallback) {
    return isFiniteNumber(value) && value > 0 ? value : fallback;
  }

  /*
   * options:
   *   resolveMove(prevPos, proposedPos)  injected collision seam (required
   *                                      for normal movement; without it
   *                                      every move fails closed)
   *   isBlocked(position)                optional extra guard
   *   groundHeightAt(position)           optional; may return null
   *   spawn / safePosition               validated positions
   *   walkSpeed, runSpeed, jumpVelocity, gravity, facingYaw
   */
  function createPlayerController(options) {
    var opts = options && typeof options === 'object' ? options : {};
    var resolveMove =
      typeof opts.resolveMove === 'function' ? opts.resolveMove : null;
    var isBlockedFn = typeof opts.isBlocked === 'function' ? opts.isBlocked : null;
    var groundHeightFn =
      typeof opts.groundHeightAt === 'function' ? opts.groundHeightAt : null;

    var walkSpeed = positiveOr(opts.walkSpeed, DEFAULT_WALK_SPEED);
    var runSpeed = Math.max(walkSpeed, positiveOr(opts.runSpeed, DEFAULT_RUN_SPEED));
    var jumpVelocity = positiveOr(opts.jumpVelocity, DEFAULT_JUMP_VELOCITY);
    var gravity = positiveOr(opts.gravity, DEFAULT_GRAVITY);

    var safePosition = isValidPosition(opts.safePosition)
      ? copyPosition(opts.safePosition)
      : { x: 0, y: 0, z: 0 };
    var spawnPoint = isValidPosition(opts.spawn)
      ? copyPosition(opts.spawn)
      : copyPosition(safePosition);

    var position = copyPosition(spawnPoint);
    var velocity = { x: 0, y: 0, z: 0 };
    var input = emptyInput();
    var facingYaw = isFiniteNumber(opts.facingYaw) ? opts.facingYaw : 0;
    // Input axes use a reference yaw (later: camera yaw). The character's
    // visual facing follows movement but never feeds back into the axes,
    // so strafing cannot rotate its own direction.
    var referenceYaw = facingYaw;
    var grounded = false;
    var groundKnown = false;
    var airborne = false;
    var animation = 'idle';
    // Last degradation reported by the collision seam (for example
    // degradedReason 'missing_raycast2d'). Surfaced in step results and
    // getState so reduced penetration protection is never silent.
    var degraded = false;
    var degradedReason = null;

    // Preallocated scratch/result objects for step(): no per-call
    // allocation in the update path (see header).
    var prevScratch = { x: 0, y: 0, z: 0 };
    var proposedScratch = { x: 0, y: 0, z: 0 };
    var checkScratch = { x: 0, y: 0, z: 0 };
    var stepResultObj = {
      ok: false,
      reason: null,
      position: { x: 0, y: 0, z: 0 },
      previousPosition: { x: 0, y: 0, z: 0 },
      grounded: false,
      groundKnown: false,
      groundState: 'unknown',
      animation: 'idle',
      degraded: false,
      degradedReason: null,
      dtUsed: 0,
      dtClamped: false,
      moved: 0
    };

    function lookupGroundYXYZ(x, y, z) {
      if (!groundHeightFn) return null;
      checkScratch.x = x;
      checkScratch.y = y;
      checkScratch.z = z;
      var result;
      try {
        result = groundHeightFn(checkScratch);
      } catch (error) {
        void error;
        return null;
      }
      return isFiniteNumber(result) ? result : null;
    }

    function checkBlockedXYZ(x, y, z) {
      if (!isBlockedFn) return false;
      checkScratch.x = x;
      checkScratch.y = y;
      checkScratch.z = z;
      try {
        return isBlockedFn(checkScratch) !== false;
      } catch (error) {
        void error;
        return true;
      }
    }

    function checkBlocked(pos) {
      return checkBlockedXYZ(pos.x, pos.y, pos.z);
    }

    function groundState() {
      if (!groundKnown) return 'unknown';
      return grounded ? 'grounded' : 'airborne';
    }

    function animationFor(horizontalSpeed) {
      return deriveAnimationState(
        airborne ? false : groundKnown ? grounded : null,
        horizontalSpeed
      );
    }

    // Record what the collision seam reported for this move. A bare
    // position or a malformed result reports no degradation, so the
    // last-known state clears rather than going stale.
    function recordDegradation(raw) {
      degraded = Boolean(
        raw && typeof raw === 'object' && raw.degraded === true
      );
      degradedReason =
        degraded &&
        typeof raw.degradedReason === 'string' &&
        raw.degradedReason
          ? raw.degradedReason
          : null;
    }

    function clearInput() {
      input.forward = false;
      input.back = false;
      input.left = false;
      input.right = false;
      input.run = false;
      input.jump = false;
    }

    function resetMotion() {
      velocity.x = 0;
      velocity.y = 0;
      velocity.z = 0;
      clearInput();
    }

    function refreshGroundedAfterPlacement() {
      var groundY = lookupGroundYXYZ(position.x, position.y, position.z);
      airborne = false;
      if (groundY === null) {
        // Unknown ground is an explicit unknown state: not grounded,
        // not airborne, and no ground height is invented.
        grounded = false;
        groundKnown = false;
      } else {
        groundKnown = true;
        grounded = isGrounded(position.y, groundY);
        airborne = !grounded;
      }
      animation = animationFor(0);
    }

    // Direct placement: spawn/respawn only. Never calls resolveMove.
    function placeAt(point, updateSpawnPoint) {
      if (!isValidPosition(point) || checkBlocked(point)) {
        position.x = safePosition.x;
        position.y = safePosition.y;
        position.z = safePosition.z;
        resetMotion();
        refreshGroundedAfterPlacement();
        return {
          ok: false,
          reason: 'invalid-spawn',
          usedSafePosition: true,
          position: copyPosition(position)
        };
      }
      if (updateSpawnPoint) {
        spawnPoint.x = point.x;
        spawnPoint.y = point.y;
        spawnPoint.z = point.z;
      }
      position.x = point.x;
      position.y = point.y;
      position.z = point.z;
      resetMotion();
      refreshGroundedAfterPlacement();
      return {
        ok: true,
        reason: null,
        usedSafePosition: false,
        position: copyPosition(position)
      };
    }

    function spawn(point) {
      return placeAt(point === undefined ? spawnPoint : point, true);
    }

    function respawn() {
      return placeAt(spawnPoint, false);
    }

    function setInput(partial) {
      if (!isValidInput(partial)) return { ok: false, reason: 'invalid-input' };
      // setInput merges: only the keys present change.
      for (var i = 0; i < INPUT_KEYS.length; i += 1) {
        var key = INPUT_KEYS[i];
        if (Object.prototype.hasOwnProperty.call(partial, key)) {
          input[key] = partial[key];
        }
      }
      return { ok: true, reason: null };
    }

    function releaseAllInputs() {
      clearInput();
      return { ok: true, reason: null };
    }

    function setFacingYaw(yaw) {
      if (!isFiniteNumber(yaw)) return { ok: false, reason: 'invalid-yaw' };
      facingYaw = yaw;
      referenceYaw = yaw;
      return { ok: true, reason: null };
    }

    function getState() {
      return {
        position: copyPosition(position),
        velocity: { x: velocity.x, y: velocity.y, z: velocity.z },
        grounded: grounded,
        groundKnown: groundKnown,
        groundState: groundState(),
        facingYaw: facingYaw,
        referenceYaw: referenceYaw,
        input: {
          forward: input.forward,
          back: input.back,
          left: input.left,
          right: input.right,
          run: input.run,
          jump: input.jump
        },
        animation: animation,
        degraded: degraded,
        degradedReason: degradedReason,
        spawnPoint: copyPosition(spawnPoint),
        safePosition: copyPosition(safePosition)
      };
    }

    function stepResult(ok, reason, prevX, prevY, prevZ, dtUsed, dtClamped, moved) {
      var out = stepResultObj;
      out.ok = ok;
      out.reason = reason;
      out.position.x = position.x;
      out.position.y = position.y;
      out.position.z = position.z;
      out.previousPosition.x = prevX;
      out.previousPosition.y = prevY;
      out.previousPosition.z = prevZ;
      out.grounded = grounded;
      out.groundKnown = groundKnown;
      out.groundState = groundState();
      out.animation = animation;
      out.degraded = degraded;
      out.degradedReason = degradedReason;
      out.dtUsed = dtUsed;
      out.dtClamped = dtClamped;
      out.moved = moved;
      return out;
    }

    function rejectMove(reason, prevX, prevY, prevZ, dtUsed, dtClamped) {
      position.x = prevX;
      position.y = prevY;
      position.z = prevZ;
      velocity.x = 0;
      velocity.y = 0;
      velocity.z = 0;
      var groundY = lookupGroundYXYZ(prevX, prevY, prevZ);
      airborne = false;
      if (groundY === null) {
        grounded = false;
        groundKnown = false;
      } else {
        groundKnown = true;
        grounded = isGrounded(position.y, groundY);
        airborne = !grounded;
      }
      animation = animationFor(0);
      return stepResult(false, reason, prevX, prevY, prevZ, dtUsed, dtClamped, 0);
    }

    /*
     * Advance one frame. dt is validated and clamped to MAX_DT_SECONDS.
     * When inputSnapshot is given it is the complete input for this step
     * (missing keys are released) and replaces the stored input.
     */
    function step(dt, inputSnapshot) {
      var prevX = position.x;
      var prevY = position.y;
      var prevZ = position.z;

      if (!isFiniteNumber(dt) || dt <= 0) {
        return stepResult(false, 'invalid-dt', prevX, prevY, prevZ, 0, false, 0);
      }
      var dtUsed = Math.min(dt, MAX_DT_SECONDS);
      var dtClamped = dt > MAX_DT_SECONDS;

      if (inputSnapshot !== undefined) {
        if (!isValidInput(inputSnapshot)) {
          clearInput(); // fail safe: nothing stays stuck down
          return stepResult(false, 'invalid-input', prevX, prevY, prevZ, dtUsed, dtClamped, 0);
        }
        // Snapshot is complete: missing keys are released.
        input.forward = inputSnapshot.forward === true;
        input.back = inputSnapshot.back === true;
        input.left = inputSnapshot.left === true;
        input.right = inputSnapshot.right === true;
        input.run = inputSnapshot.run === true;
        input.jump = inputSnapshot.jump === true;
      }

      var forwardAxis = (input.forward ? 1 : 0) - (input.back ? 1 : 0);
      var rightAxis = (input.right ? 1 : 0) - (input.left ? 1 : 0);
      var speed = input.run ? runSpeed : walkSpeed;

      var sinYaw = Math.sin(referenceYaw);
      var cosYaw = Math.cos(referenceYaw);
      // yaw 0 faces -z; right hand side is +x.
      var dirX = sinYaw * forwardAxis + cosYaw * rightAxis;
      var dirZ = -cosYaw * forwardAxis + sinYaw * rightAxis;
      var dirLength = Math.sqrt(dirX * dirX + dirZ * dirZ);
      var horizontalVx = 0;
      var horizontalVz = 0;
      if (dirLength > 0) {
        horizontalVx = (dirX / dirLength) * speed;
        horizontalVz = (dirZ / dirLength) * speed;
      }

      var vy = velocity.y;
      if (input.jump && grounded) {
        // Jump only from known ground contact; unknown ground fails
        // closed instead of inventing a floor to jump from.
        vy = jumpVelocity;
        grounded = false;
        airborne = true;
      }
      if (airborne || vy !== 0) {
        vy = Math.max(vy - gravity * dtUsed, -MAX_FALL_SPEED);
      } else {
        vy = 0;
      }

      var proposedX = prevX + horizontalVx * dtUsed;
      var proposedY = prevY + vy * dtUsed;
      var proposedZ = prevZ + horizontalVz * dtUsed;

      if (
        distanceXYZ(prevX, prevY, prevZ, proposedX, proposedY, proposedZ) <=
        EPSILON
      ) {
        velocity.x = 0;
        velocity.y = 0;
        velocity.z = 0;
        animation = animationFor(0);
        return stepResult(true, null, prevX, prevY, prevZ, dtUsed, dtClamped, 0);
      }

      if (!resolveMove) {
        return rejectMove('collision-unavailable', prevX, prevY, prevZ, dtUsed, dtClamped);
      }

      prevScratch.x = prevX;
      prevScratch.y = prevY;
      prevScratch.z = prevZ;
      proposedScratch.x = proposedX;
      proposedScratch.y = proposedY;
      proposedScratch.z = proposedZ;
      var raw;
      try {
        raw = resolveMove(prevScratch, proposedScratch);
      } catch (error) {
        void error;
        return rejectMove('collision-error', prevX, prevY, prevZ, dtUsed, dtClamped);
      }

      recordDegradation(raw);
      var nextX;
      var nextY;
      var nextZ;
      var resultGroundY = null;
      if (isValidPosition(raw)) {
        nextX = raw.x;
        nextY = raw.y;
        nextZ = raw.z;
      } else if (raw && typeof raw === 'object') {
        if (raw.ok === false || raw.blocked === true) {
          return rejectMove(
            typeof raw.reason === 'string' && raw.reason ? raw.reason : 'blocked',
            prevX, prevY, prevZ, dtUsed, dtClamped
          );
        }
        if (!isValidPosition(raw.position)) {
          return rejectMove('invalid-collision-result', prevX, prevY, prevZ, dtUsed, dtClamped);
        }
        nextX = raw.position.x;
        nextY = raw.position.y;
        nextZ = raw.position.z;
        if (isFiniteNumber(raw.groundY)) resultGroundY = raw.groundY;
      } else {
        return rejectMove('invalid-collision-result', prevX, prevY, prevZ, dtUsed, dtClamped);
      }

      if (
        distanceXYZ(prevX, prevY, prevZ, nextX, nextY, nextZ) >
        MAX_MOVE_PER_FRAME + EPSILON
      ) {
        return rejectMove('move-cap-exceeded', prevX, prevY, prevZ, dtUsed, dtClamped);
      }
      if (checkBlockedXYZ(nextX, nextY, nextZ)) {
        return rejectMove('blocked', prevX, prevY, prevZ, dtUsed, dtClamped);
      }

      var groundY =
        resultGroundY !== null
          ? resultGroundY
          : lookupGroundYXYZ(nextX, nextY, nextZ);
      if (groundY !== null) {
        groundKnown = true;
        if (nextY < groundY) nextY = groundY; // landing clamp
        if (vy <= 0 && isGrounded(nextY, groundY)) {
          nextY = groundY;
          vy = 0;
          grounded = true;
          airborne = false;
        } else {
          grounded = false;
          airborne = true;
        }
      } else {
        // Ground unknown after this move: explicit unknown state.
        // Airborne physics continues only if already airborne.
        groundKnown = false;
        grounded = false;
        if (vy === 0) airborne = false;
      }
      if (
        distanceXYZ(prevX, prevY, prevZ, nextX, nextY, nextZ) >
        MAX_MOVE_PER_FRAME + EPSILON
      ) {
        return rejectMove('move-cap-exceeded', prevX, prevY, prevZ, dtUsed, dtClamped);
      }

      var moved = distanceXYZ(prevX, prevY, prevZ, nextX, nextY, nextZ);
      position.x = nextX;
      position.y = nextY;
      position.z = nextZ;
      velocity.x = horizontalVx;
      velocity.y = vy;
      velocity.z = horizontalVz;
      if (dirLength > 0 && moved > EPSILON) {
        facingYaw = Math.atan2(dirX, -dirZ);
      }
      var horizontalMoved = Math.sqrt(
        (nextX - prevX) * (nextX - prevX) +
          (nextZ - prevZ) * (nextZ - prevZ)
      );
      animation = animationFor(horizontalMoved / dtUsed);
      return stepResult(true, null, prevX, prevY, prevZ, dtUsed, dtClamped, moved);
    }

    // A blocked safe position cannot be the fail-closed target: fall
    // back to the origin when it is not blocked, so neither the
    // constructor start nor a later invalid spawn settles inside an
    // obstacle. (If the origin is blocked too, no known free point
    // exists and the supplied safe position is kept as-is.)
    if (
      checkBlocked(safePosition) &&
      !checkBlockedXYZ(0, 0, 0)
    ) {
      safePosition.x = 0;
      safePosition.y = 0;
      safePosition.z = 0;
    }
    // Constructor spawn goes through the same validation as spawn():
    // a blocked start point fails closed to the safe position instead
    // of settling inside an obstacle.
    if (checkBlocked(spawnPoint)) {
      spawnPoint.x = safePosition.x;
      spawnPoint.y = safePosition.y;
      spawnPoint.z = safePosition.z;
      position.x = safePosition.x;
      position.y = safePosition.y;
      position.z = safePosition.z;
    }
    refreshGroundedAfterPlacement();

    return Object.freeze({
      step: step,
      spawn: spawn,
      respawn: respawn,
      setInput: setInput,
      releaseAllInputs: releaseAllInputs,
      setFacingYaw: setFacingYaw,
      getState: getState
    });
  }

  return Object.freeze({
    MAX_DT_SECONDS: MAX_DT_SECONDS,
    MAX_MOVE_PER_FRAME: MAX_MOVE_PER_FRAME,
    GROUNDED_EPSILON: GROUNDED_EPSILON,
    IDLE_MAX_SPEED: IDLE_MAX_SPEED,
    RUN_MIN_SPEED: RUN_MIN_SPEED,
    INPUT_KEYS: Object.freeze(INPUT_KEYS.slice()),
    isValidPosition: isValidPosition,
    isGrounded: isGrounded,
    deriveAnimationState: deriveAnimationState,
    normalizeInput: normalizeInput,
    createPlayerController: createPlayerController
  });
});
