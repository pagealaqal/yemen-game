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

  function distance(a, b) {
    var dx = b.x - a.x;
    var dy = b.y - a.y;
    var dz = b.z - a.z;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  function isGrounded(y, groundY) {
    return (
      isFiniteNumber(y) &&
      isFiniteNumber(groundY) &&
      Math.abs(y - groundY) <= GROUNDED_EPSILON
    );
  }

  function deriveAnimationState(grounded, horizontalSpeed) {
    if (!grounded) return 'jump';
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
    var grounded = true;
    var animation = 'idle';
    // Last degradation reported by the collision seam (for example
    // degradedReason 'missing_raycast2d'). Surfaced in step results and
    // getState so reduced penetration protection is never silent.
    var degraded = false;
    var degradedReason = null;

    function lookupGroundY(pos) {
      if (!groundHeightFn) return null;
      var result;
      try {
        result = groundHeightFn(copyPosition(pos));
      } catch (error) {
        void error;
        return null;
      }
      return isFiniteNumber(result) ? result : null;
    }

    function checkBlocked(pos) {
      if (!isBlockedFn) return false;
      try {
        return isBlockedFn(copyPosition(pos)) !== false;
      } catch (error) {
        void error;
        return true;
      }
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

    function resetMotion() {
      velocity = { x: 0, y: 0, z: 0 };
      input = emptyInput();
    }

    function refreshGroundedAfterPlacement() {
      var groundY = lookupGroundY(position);
      grounded = groundY === null ? true : isGrounded(position.y, groundY);
      animation = deriveAnimationState(grounded, 0);
    }

    // Direct placement: spawn/respawn only. Never calls resolveMove.
    function placeAt(point, updateSpawnPoint) {
      if (!isValidPosition(point) || checkBlocked(point)) {
        position = copyPosition(safePosition);
        resetMotion();
        refreshGroundedAfterPlacement();
        return {
          ok: false,
          reason: 'invalid-spawn',
          usedSafePosition: true,
          position: copyPosition(position)
        };
      }
      if (updateSpawnPoint) spawnPoint = copyPosition(point);
      position = copyPosition(point);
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
      var normalized = normalizeInput(partial);
      if (!normalized) return { ok: false, reason: 'invalid-input' };
      // setInput merges: only the keys present change.
      Object.keys(partial).forEach(function (key) {
        input[key] = partial[key];
      });
      return { ok: true, reason: null };
    }

    function releaseAllInputs() {
      input = emptyInput();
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

    function stepResult(ok, reason, prevPos, dtUsed, dtClamped, moved) {
      return {
        ok: ok,
        reason: reason,
        position: copyPosition(position),
        previousPosition: copyPosition(prevPos),
        grounded: grounded,
        animation: animation,
        degraded: degraded,
        degradedReason: degradedReason,
        dtUsed: dtUsed,
        dtClamped: dtClamped,
        moved: moved
      };
    }

    function rejectMove(reason, prevPos, dtUsed, dtClamped) {
      position = copyPosition(prevPos);
      velocity = { x: 0, y: 0, z: 0 };
      var groundY = lookupGroundY(position);
      if (groundY !== null) grounded = isGrounded(position.y, groundY);
      animation = deriveAnimationState(grounded, 0);
      return stepResult(false, reason, prevPos, dtUsed, dtClamped, 0);
    }

    /*
     * Advance one frame. dt is validated and clamped to MAX_DT_SECONDS.
     * When inputSnapshot is given it is the complete input for this step
     * (missing keys are released) and replaces the stored input.
     */
    function step(dt, inputSnapshot) {
      var prevPos = copyPosition(position);

      if (!isFiniteNumber(dt) || dt <= 0) {
        return stepResult(false, 'invalid-dt', prevPos, 0, false, 0);
      }
      var dtUsed = Math.min(dt, MAX_DT_SECONDS);
      var dtClamped = dt > MAX_DT_SECONDS;

      if (inputSnapshot !== undefined) {
        var normalized = normalizeInput(inputSnapshot);
        if (!normalized) {
          input = emptyInput(); // fail safe: nothing stays stuck down
          return stepResult(false, 'invalid-input', prevPos, dtUsed, dtClamped, 0);
        }
        input = normalized;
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
        vy = jumpVelocity;
        grounded = false;
      }
      if (!grounded) {
        vy = Math.max(vy - gravity * dtUsed, -MAX_FALL_SPEED);
      } else {
        vy = 0;
      }

      var proposed = {
        x: prevPos.x + horizontalVx * dtUsed,
        y: prevPos.y + vy * dtUsed,
        z: prevPos.z + horizontalVz * dtUsed
      };

      if (distance(prevPos, proposed) <= EPSILON) {
        velocity = { x: 0, y: 0, z: 0 };
        animation = deriveAnimationState(grounded, 0);
        return stepResult(true, null, prevPos, dtUsed, dtClamped, 0);
      }

      if (!resolveMove) {
        return rejectMove('collision-unavailable', prevPos, dtUsed, dtClamped);
      }

      var raw;
      try {
        raw = resolveMove(copyPosition(prevPos), copyPosition(proposed));
      } catch (error) {
        void error;
        return rejectMove('collision-error', prevPos, dtUsed, dtClamped);
      }

      recordDegradation(raw);
      var nextPos = null;
      var resultGroundY = null;
      if (isValidPosition(raw)) {
        nextPos = copyPosition(raw);
      } else if (raw && typeof raw === 'object') {
        if (raw.ok === false || raw.blocked === true) {
          return rejectMove(
            typeof raw.reason === 'string' && raw.reason ? raw.reason : 'blocked',
            prevPos,
            dtUsed,
            dtClamped
          );
        }
        if (!isValidPosition(raw.position)) {
          return rejectMove('invalid-collision-result', prevPos, dtUsed, dtClamped);
        }
        nextPos = copyPosition(raw.position);
        if (isFiniteNumber(raw.groundY)) resultGroundY = raw.groundY;
      } else {
        return rejectMove('invalid-collision-result', prevPos, dtUsed, dtClamped);
      }

      if (distance(prevPos, nextPos) > MAX_MOVE_PER_FRAME + EPSILON) {
        return rejectMove('move-cap-exceeded', prevPos, dtUsed, dtClamped);
      }
      if (checkBlocked(nextPos)) {
        return rejectMove('blocked', prevPos, dtUsed, dtClamped);
      }

      var groundY = resultGroundY !== null ? resultGroundY : lookupGroundY(nextPos);
      if (groundY !== null) {
        if (nextPos.y < groundY) nextPos.y = groundY; // landing clamp
        if (vy <= 0 && isGrounded(nextPos.y, groundY)) {
          nextPos.y = groundY;
          vy = 0;
          grounded = true;
        } else {
          grounded = false;
        }
      } else if (vy !== 0) {
        grounded = false;
      }
      if (distance(prevPos, nextPos) > MAX_MOVE_PER_FRAME + EPSILON) {
        return rejectMove('move-cap-exceeded', prevPos, dtUsed, dtClamped);
      }

      var moved = distance(prevPos, nextPos);
      position = nextPos;
      velocity = { x: horizontalVx, y: vy, z: horizontalVz };
      if (dirLength > 0 && moved > EPSILON) {
        facingYaw = Math.atan2(dirX, -dirZ);
      }
      var horizontalMoved = Math.sqrt(
        (nextPos.x - prevPos.x) * (nextPos.x - prevPos.x) +
          (nextPos.z - prevPos.z) * (nextPos.z - prevPos.z)
      );
      animation = deriveAnimationState(grounded, horizontalMoved / dtUsed);
      return stepResult(true, null, prevPos, dtUsed, dtClamped, moved);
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
