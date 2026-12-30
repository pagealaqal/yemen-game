// SANAA-003 player tests. Node built-ins only, no dependencies.
// Run from the repository root:
//   node SANAA-003/tests/sanaa-003-player-test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const character = require('../dev/js/sanaa-character.js');
const controllerModule = require('../dev/js/sanaa-player-controller.js');
const adapterModule = require('../dev/js/sanaa-bridge-adapter.js');

const { createPlayerController, isGrounded, MAX_MOVE_PER_FRAME } = controllerModule;
const { createBridgeAdapter } = adapterModule;

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`ok - ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL - ${name}: ${error.message}`);
  }
}

function approx(actual, expected, tolerance, label) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${label}: expected ${expected} +/- ${tolerance}, got ${actual}`
  );
}

function assertFinitePosition(position) {
  for (const axis of ['x', 'y', 'z']) {
    assert.ok(Number.isFinite(position[axis]), `position.${axis} not finite`);
  }
}

// Fake flat world: ground at y=0, a wall the player may not cross at z=-2.
function makeFakeCollision() {
  const calls = { resolveMove: 0 };
  return {
    calls,
    resolveMove(prevPos, proposedPos) {
      calls.resolveMove += 1;
      if (proposedPos.z < -2) {
        return { ok: false, reason: 'blocked', blocked: true, position: prevPos };
      }
      return { ok: true, position: proposedPos, blocked: false, groundY: 0 };
    },
    isBlocked(position) {
      return position.z < -2;
    },
    groundHeightAt() {
      return 0;
    }
  };
}

function makePlayer(extra = {}) {
  const collision = makeFakeCollision();
  const adapter = createBridgeAdapter({ collision });
  const player = createPlayerController({
    resolveMove: adapter.resolveMove,
    groundHeightAt: adapter.groundHeightAt,
    spawn: { x: 0, y: 0, z: 0 },
    safePosition: { x: 10, y: 0, z: 10 },
    ...extra
  });
  return { player, collision, adapter };
}

// --- character descriptor and state machine --------------------------------

test('character descriptor carries Yemeni wardrobe as data', () => {
  const ids = character.CHARACTER_DESCRIPTOR.wardrobe.map((item) => item.id);
  assert.deepEqual(ids, ['thobe', 'jambiya-belt', 'head-covering', 'sandals']);
  assert.equal(character.CHARACTER_DESCRIPTOR.style, 'stylized-realism');
  assert.equal(
    character.CHARACTER_DESCRIPTOR.visualStatus,
    'descriptor-only-pending-visual-review'
  );
  assert.ok(Object.isFrozen(character.CHARACTER_DESCRIPTOR));
});

test('animation states are idle/walk/run/jump with descriptors', () => {
  assert.deepEqual([...character.ANIMATION_STATES], ['idle', 'walk', 'run', 'jump']);
  for (const state of character.ANIMATION_STATES) {
    assert.equal(character.CHARACTER_DESCRIPTOR.animations[state].state, state);
    assert.equal(character.CHARACTER_DESCRIPTOR.animations[state].rootMotion, false);
  }
});

test('character state transitions follow grounded and speed', () => {
  const t = character.transitionCharacterState;
  assert.equal(t(null, { grounded: true, speed: 0 }).animation, 'idle');
  assert.equal(t(null, { grounded: true, speed: 4.5 }).animation, 'walk');
  assert.equal(t(null, { grounded: true, speed: 9 }).animation, 'run');
  assert.equal(t(null, { grounded: false, speed: 9 }).animation, 'jump');
  assert.equal(t(null, { grounded: true, speed: 0, jumping: true }).animation, 'jump');
  assert.equal(t(null, null).animation, 'idle');
  assert.equal(t(null, { grounded: true, speed: NaN }).animation, 'idle');
});

test('controller and character animation thresholds agree', () => {
  assert.equal(controllerModule.IDLE_MAX_SPEED, character.IDLE_MAX_SPEED);
  assert.equal(controllerModule.RUN_MIN_SPEED, character.RUN_MIN_SPEED);
  assert.equal(controllerModule.deriveAnimationState(true, 4.5), 'walk');
  assert.equal(controllerModule.deriveAnimationState(false, 0), 'jump');
});

// --- bridge adapter ----------------------------------------------------------

test('adapter fails closed without collision, exact prevPos', () => {
  const adapter = createBridgeAdapter({});
  const prev = { x: 1, y: 2, z: 3 };
  const result = adapter.resolveMove(prev, { x: 1, y: 2, z: 2 });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'collision-unavailable');
  assert.deepEqual(result.position, prev);
  assert.equal(adapter.isBlocked({ x: 0, y: 0, z: 0 }), true);
  assert.equal(adapter.groundHeightAt({ x: 0, y: 0, z: 0 }), null);
});

test('adapter accepts a bare position and reports ground height', () => {
  const adapter = createBridgeAdapter({
    collision: {
      resolveMove: (prev, proposed) => proposed,
      groundHeightAt: () => 0
    }
  });
  const result = adapter.resolveMove({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 });
  assert.equal(result.ok, true);
  assert.equal(result.blocked, false);
  assert.equal(result.groundY, 0);
  assert.deepEqual(result.position, { x: 0, y: 0, z: -1 });
});

test('adapter rejects blocked, invalid, throwing and over-cap results', () => {
  const prev = { x: 0, y: 0, z: 0 };
  const cases = [
    { resolveMove: () => ({ ok: false, position: prev }) },
    { resolveMove: () => ({ ok: true, blocked: true, position: prev }) },
    { resolveMove: () => ({ ok: true, position: { x: NaN, y: 0, z: 0 } }) },
    { resolveMove: () => null },
    {
      resolveMove: () => {
        throw new Error('boom');
      }
    },
    { resolveMove: () => ({ ok: true, position: { x: 50, y: 0, z: 0 } }) }
  ];
  for (const collision of cases) {
    const adapter = createBridgeAdapter({ collision });
    const result = adapter.resolveMove(prev, { x: 0, y: 0, z: -1 });
    assert.equal(result.ok, false);
    assert.deepEqual(result.position, prev);
  }
  const adapter = createBridgeAdapter({ collision: makeFakeCollision() });
  const overCap = adapter.resolveMove(prev, { x: MAX_MOVE_PER_FRAME + 1, y: 0, z: 0 });
  assert.equal(overCap.ok, false);
  assert.equal(overCap.reason, 'move-cap-exceeded');
  assert.deepEqual(overCap.position, prev);
});

test('adapter enforces the isBlocked guard on the result position', () => {
  const adapter = createBridgeAdapter({
    collision: {
      resolveMove: (prev, proposed) => ({ ok: true, position: proposed }),
      isBlocked: (position) => position.z < -2
    }
  });
  const result = adapter.resolveMove({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -3 });
  assert.equal(result.ok, false);
  assert.deepEqual(result.position, { x: 0, y: 0, z: 0 });
});

test('adapter passes degraded/degradedReason through, never silently', () => {
  // Shape reported by collision v1.4.2 when its raycast is missing.
  const degradedCollision = {
    resolveMove: (prev, proposed) => ({
      ok: true,
      position: proposed,
      blocked: false,
      groundY: 0,
      degraded: true,
      degradedReason: 'missing_raycast2d'
    }),
    groundHeightAt: () => 0
  };
  const adapter = createBridgeAdapter({ collision: degradedCollision });
  const result = adapter.resolveMove({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 });
  assert.equal(result.ok, true);
  assert.equal(result.degraded, true);
  assert.equal(result.degradedReason, 'missing_raycast2d');

  // Degradation survives rejection shapes too: blocked and over-cap.
  const blockedAdapter = createBridgeAdapter({
    collision: {
      resolveMove: (prev) => ({
        ok: false,
        reason: 'blocked',
        blocked: true,
        position: prev,
        degraded: true,
        degradedReason: 'missing_raycast2d'
      })
    }
  });
  const blocked = blockedAdapter.resolveMove(
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: -1 }
  );
  assert.equal(blocked.ok, false);
  assert.equal(blocked.degraded, true);
  assert.equal(blocked.degradedReason, 'missing_raycast2d');
  assert.deepEqual(blocked.position, { x: 0, y: 0, z: 0 });

  const overCapAdapter = createBridgeAdapter({
    collision: {
      resolveMove: () => ({
        ok: true,
        position: { x: 50, y: 0, z: 0 },
        degraded: true,
        degradedReason: 'missing_raycast2d'
      })
    }
  });
  const overCap = overCapAdapter.resolveMove(
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: -1 }
  );
  assert.equal(overCap.ok, false);
  assert.equal(overCap.reason, 'move-cap-exceeded');
  assert.equal(overCap.degraded, true);
  assert.equal(overCap.degradedReason, 'missing_raycast2d');

  // No degradation reported: fields are present and explicitly clear.
  const clean = createBridgeAdapter({ collision: makeFakeCollision() });
  const cleanResult = clean.resolveMove(
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: -1 }
  );
  assert.equal(cleanResult.degraded, false);
  assert.equal(cleanResult.degradedReason, null);
});

test('controller surfaces collision degradation in step and getState', () => {
  let degraded = true;
  const adapter = createBridgeAdapter({
    collision: {
      resolveMove: (prev, proposed) => ({
        ok: true,
        position: proposed,
        blocked: false,
        groundY: 0,
        degraded,
        degradedReason: degraded ? 'missing_raycast2d' : null
      }),
      groundHeightAt: () => 0
    }
  });
  const player = createPlayerController({
    resolveMove: adapter.resolveMove,
    groundHeightAt: adapter.groundHeightAt,
    spawn: { x: 0, y: 0, z: 0 },
    safePosition: { x: 10, y: 0, z: 10 }
  });
  assert.equal(player.getState().degraded, false);
  const step = player.step(1 / 60, { forward: true });
  assert.equal(step.ok, true);
  assert.equal(step.degraded, true);
  assert.equal(step.degradedReason, 'missing_raycast2d');
  assert.equal(player.getState().degraded, true);
  assert.equal(player.getState().degradedReason, 'missing_raycast2d');

  // A later healthy move clears the last-known degradation.
  degraded = false;
  const healthy = player.step(1 / 60, { forward: true });
  assert.equal(healthy.degraded, false);
  assert.equal(healthy.degradedReason, null);
  assert.equal(player.getState().degraded, false);
  assert.equal(player.getState().degradedReason, null);
});

// --- controller movement invariants -----------------------------------------

test('walking moves forward, stays finite and grounded, animates walk', () => {
  const { player } = makePlayer({ spawn: { x: 0, y: 0, z: 5 } });
  let result;
  for (let i = 0; i < 60; i += 1) result = player.step(1 / 60, { forward: true });
  const state = player.getState();
  assertFinitePosition(state.position);
  approx(state.position.z, 0.5, 1e-9, 'walk distance in 1s');
  assert.equal(state.position.y, 0);
  assert.equal(state.grounded, true);
  assert.equal(result.animation, 'walk');
});

test('running is faster and animates run', () => {
  const { player } = makePlayer();
  player.step(1 / 60, { right: true, run: true });
  const state = player.getState();
  approx(state.position.x, 9 / 60, 1e-12, 'run step');
  assert.equal(state.animation, 'run');
});

test('strafing keeps a stable direction (no self-rotation)', () => {
  const { player } = makePlayer();
  for (let i = 0; i < 60; i += 1) player.step(1 / 60, { right: true });
  const state = player.getState();
  approx(state.position.x, 4.5, 1e-9, 'strafe distance');
  approx(state.position.z, 0, 1e-12, 'strafe drift');
});

test('diagonal movement is normalized to walk speed', () => {
  const { player } = makePlayer({ spawn: { x: 0, y: 0, z: 5 } });
  for (let i = 0; i < 60; i += 1) {
    player.step(1 / 60, { forward: true, right: true });
  }
  const { position } = player.getState();
  approx(Math.hypot(position.x, position.z - 5), 4.5, 1e-9, 'diagonal distance');
});

test('dt is clamped to 0.05 and invalid dt changes nothing', () => {
  const { player } = makePlayer();
  const clamped = player.step(1, { forward: true });
  assert.equal(clamped.dtUsed, 0.05);
  assert.equal(clamped.dtClamped, true);
  approx(clamped.moved, 4.5 * 0.05, 1e-12, 'clamped move');
  const before = player.getState().position;
  for (const badDt of [0, -1 / 60, NaN, Infinity, 'fast', null, undefined]) {
    const result = player.step(badDt, { forward: true });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'invalid-dt');
    assert.deepEqual(player.getState().position, before);
  }
});

test('invalid input is rejected and leaves nothing stuck down', () => {
  const { player } = makePlayer();
  player.step(1 / 60, { forward: true });
  const before = player.getState().position;
  for (const badInput of [{ forward: 'yes' }, { teleport: true }, 'forward', 42]) {
    const result = player.step(1 / 60, badInput);
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'invalid-input');
    assert.deepEqual(player.getState().position, before);
  }
  const idle = player.step(1 / 60);
  assert.equal(idle.moved, 0);
  assert.deepEqual(player.getState().position, before);
});

test('wall: no penetration, blocked steps keep exact prevPos', () => {
  const { player } = makePlayer();
  let sawBlocked = false;
  for (let i = 0; i < 240; i += 1) {
    const before = player.getState().position;
    const result = player.step(1 / 60, { forward: true });
    const after = player.getState().position;
    assertFinitePosition(after);
    assert.ok(after.z >= -2, `penetrated wall: z=${after.z}`);
    if (!result.ok) {
      sawBlocked = true;
      assert.deepEqual(after, before);
      assert.deepEqual(result.position, result.previousPosition);
    }
  }
  assert.ok(sawBlocked, 'expected the wall to block movement');
});

test('every normal move goes through resolveMove exactly once', () => {
  const { player, collision } = makePlayer();
  player.step(1 / 60, { forward: true });
  player.step(1 / 60, { forward: true });
  assert.equal(collision.calls.resolveMove, 2);
  player.step(1 / 60, {}); // no movement proposed: no collision call
  assert.equal(collision.calls.resolveMove, 2);
});

test('failed, blocked, invalid and throwing resolveMove keep exact prevPos', () => {
  const behaviours = [
    () => ({ ok: false, reason: 'blocked', position: { x: 9, y: 9, z: 9 } }),
    () => ({ ok: true, blocked: true, position: { x: 0, y: 0, z: -1 } }),
    () => ({ ok: true, position: { x: Infinity, y: 0, z: 0 } }),
    () => undefined,
    () => {
      throw new Error('collision exploded');
    }
  ];
  for (const resolveMove of behaviours) {
    const player = createPlayerController({
      resolveMove,
      groundHeightAt: () => 0,
      spawn: { x: 1, y: 0, z: 1 }
    });
    const result = player.step(1 / 60, { forward: true });
    assert.equal(result.ok, false);
    assert.deepEqual(player.getState().position, { x: 1, y: 0, z: 1 });
  }
  const noCollision = createPlayerController({ spawn: { x: 0, y: 0, z: 0 } });
  const result = noCollision.step(1 / 60, { forward: true });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'collision-unavailable');
  assert.deepEqual(noCollision.getState().position, { x: 0, y: 0, z: 0 });
});

test('normal move cap is 11.2 units per frame, boundary inclusive', () => {
  assert.equal(MAX_MOVE_PER_FRAME, 11.2);
  const atCap = createPlayerController({
    resolveMove: (prev) => ({
      ok: true,
      position: { x: prev.x + 11.2, y: prev.y, z: prev.z },
      groundY: 0
    }),
    spawn: { x: 0, y: 0, z: 0 }
  });
  assert.equal(atCap.step(1 / 60, { forward: true }).ok, true);
  approx(atCap.getState().position.x, 11.2, 1e-12, 'at-cap position');

  const overCap = createPlayerController({
    resolveMove: (prev) => ({
      ok: true,
      position: { x: prev.x + 11.200001, y: prev.y, z: prev.z },
      groundY: 0
    }),
    spawn: { x: 0, y: 0, z: 0 }
  });
  const result = overCap.step(1 / 60, { forward: true });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'move-cap-exceeded');
  assert.deepEqual(overCap.getState().position, { x: 0, y: 0, z: 0 });
});

test('grounded means |y - groundY| <= 0.05', () => {
  assert.equal(isGrounded(0, 0), true);
  assert.equal(isGrounded(0.05, 0), true);
  assert.equal(isGrounded(-0.05, 0), true);
  assert.equal(isGrounded(0.050001, 0), false);
  assert.equal(isGrounded(NaN, 0), false);
  assert.equal(isGrounded(0, null), false);
});

test('jump leaves the ground, animates jump, and lands exactly on ground', () => {
  const { player } = makePlayer();
  const takeoff = player.step(1 / 60, { jump: true });
  assert.equal(takeoff.ok, true);
  assert.equal(takeoff.grounded, false);
  assert.equal(takeoff.animation, 'jump');
  let peak = player.getState().position.y;
  let landed = false;
  for (let i = 0; i < 240 && !landed; i += 1) {
    const result = player.step(1 / 60, {});
    peak = Math.max(peak, result.position.y);
    assertFinitePosition(result.position);
    landed = result.grounded;
  }
  assert.ok(peak > 0.5, `jump peak too low: ${peak}`);
  assert.ok(landed, 'player never landed');
  assert.equal(player.getState().position.y, 0);
  assert.equal(player.getState().animation, 'idle');
});

test('determinism: identical input scripts give identical positions', () => {
  const script = [
    { forward: true },
    { forward: true, run: true },
    { right: true },
    { jump: true, forward: true },
    {},
    { back: true },
    { left: true, run: true }
  ];
  const runs = [0, 1].map(() => {
    const { player } = makePlayer();
    const trail = [];
    for (let round = 0; round < 30; round += 1) {
      for (const input of script) {
        // Step results are reused objects: copy to retain.
        trail.push({ ...player.step(1 / 60, input).position });
      }
    }
    return trail;
  });
  assert.deepEqual(runs[0], runs[1]);
});

test('dt independence: 30/60/120 Hz cover the same path in 2s', () => {
  const finals = [30, 60, 120].map((hz) => {
    const { player } = makePlayer();
    for (let i = 0; i < hz * 2; i += 1) {
      player.step(1 / hz, { right: true, run: true });
    }
    return player.getState().position;
  });
  for (const position of finals) {
    approx(position.x, 18, 1e-6, 'run distance in 2s');
    approx(position.y, 0, 1e-12, 'height');
    approx(position.z, 0, 1e-12, 'lateral drift');
  }
});

// --- spawn / respawn ---------------------------------------------------------

test('spawn is exact direct placement and never calls resolveMove', () => {
  const { player, collision } = makePlayer();
  player.step(1 / 60, { forward: true });
  const callsBefore = collision.calls.resolveMove;
  const result = player.spawn({ x: 3, y: 0, z: -4 });
  assert.equal(result.ok, true);
  assert.deepEqual(player.getState().position, { x: 3, y: 0, z: -4 });
  assert.equal(collision.calls.resolveMove, callsBefore);
  assert.deepEqual(player.getState().velocity, { x: 0, y: 0, z: 0 });
});

test('respawn returns to the exact start point and clears stuck input', () => {
  const { player } = makePlayer();
  player.spawn({ x: 2, y: 0, z: 5 });
  player.setInput({ forward: true, run: true });
  player.step(1 / 60);
  player.step(1 / 60);
  const result = player.respawn();
  assert.equal(result.ok, true);
  assert.deepEqual(player.getState().position, { x: 2, y: 0, z: 5 });
  const after = player.step(1 / 60); // stored input must be cleared
  assert.equal(after.moved, 0);
  assert.deepEqual(player.getState().position, { x: 2, y: 0, z: 5 });
});

test('invalid spawn data fails closed to the known safe position', () => {
  const { player } = makePlayer();
  player.spawn({ x: 2, y: 0, z: 5 });
  const invalidPoints = [
    { x: NaN, y: 0, z: 0 },
    { x: 0, y: Infinity, z: 0 },
    { x: 100000, y: 0, z: 0 },
    { x: '0', y: 0, z: 0 },
    null,
    'spawn',
    { x: 0, y: 0 }
  ];
  for (const point of invalidPoints) {
    const result = player.spawn(point);
    assert.equal(result.ok, false);
    assert.equal(result.usedSafePosition, true);
    assert.deepEqual(player.getState().position, { x: 10, y: 0, z: 10 });
  }
  // The last valid spawn point survives invalid attempts.
  assert.equal(player.respawn().ok, true);
  assert.deepEqual(player.getState().position, { x: 2, y: 0, z: 5 });
});

test('blocked spawn point fails closed to the safe position', () => {
  const collision = makeFakeCollision();
  const player = createPlayerController({
    resolveMove: collision.resolveMove,
    isBlocked: collision.isBlocked,
    groundHeightAt: collision.groundHeightAt,
    spawn: { x: 0, y: 0, z: 0 },
    safePosition: { x: 10, y: 0, z: 10 }
  });
  const result = player.spawn({ x: 0, y: 0, z: -5 }); // inside the wall side
  assert.equal(result.ok, false);
  assert.deepEqual(player.getState().position, { x: 10, y: 0, z: 10 });
});

test('constructor blocked spawn fails closed to the safe position', () => {
  const collision = makeFakeCollision();
  const player = createPlayerController({
    resolveMove: collision.resolveMove,
    isBlocked: collision.isBlocked,
    groundHeightAt: collision.groundHeightAt,
    spawn: { x: 0, y: 0, z: -5 }, // blocked by the wall guard
    safePosition: { x: 10, y: 0, z: 10 }
  });
  assert.deepEqual(player.getState().position, { x: 10, y: 0, z: 10 });
  assert.deepEqual(player.getState().spawnPoint, { x: 10, y: 0, z: 10 });
  assert.equal(player.respawn().ok, true);
  assert.deepEqual(player.getState().position, { x: 10, y: 0, z: 10 });
});

test('blocked safe position falls back to a free origin', () => {
  const collision = makeFakeCollision();
  const player = createPlayerController({
    resolveMove: collision.resolveMove,
    isBlocked: collision.isBlocked,
    groundHeightAt: collision.groundHeightAt,
    spawn: { x: 0, y: 0, z: -5 }, // blocked
    safePosition: { x: 1, y: 0, z: -6 } // also blocked
  });
  assert.deepEqual(player.getState().position, { x: 0, y: 0, z: 0 });
  assert.deepEqual(player.getState().safePosition, { x: 0, y: 0, z: 0 });
  assert.equal(player.respawn().ok, true);
  assert.deepEqual(player.getState().position, { x: 0, y: 0, z: 0 });
});

test('unknown ground is explicit unknown, never grounded or airborne', () => {
  const player = createPlayerController({
    resolveMove: (prev, proposed) => ({
      ok: true,
      position: proposed,
      blocked: false
      // no groundY: ground height unknown
    }),
    groundHeightAt: () => null,
    spawn: { x: 0, y: 0, z: 0 },
    safePosition: { x: 10, y: 0, z: 10 }
  });
  const initial = player.getState();
  assert.equal(initial.grounded, false);
  assert.equal(initial.groundKnown, false);
  assert.equal(initial.groundState, 'unknown');
  assert.equal(initial.animation, 'idle');

  const walk = player.step(1 / 60, { forward: true });
  assert.equal(walk.ok, true);
  assert.equal(walk.grounded, false);
  assert.equal(walk.groundKnown, false);
  assert.equal(walk.groundState, 'unknown');
  assert.equal(walk.animation, 'walk'); // not jump: not known airborne
  assert.equal(player.getState().position.y, 0); // no invented fall

  // Jump fails closed without known ground contact.
  const jump = player.step(1 / 60, { jump: true });
  assert.equal(jump.animation, 'idle');
  assert.equal(player.getState().position.y, 0);
  assert.equal(player.getState().groundState, 'unknown');
});

// --- input handling ----------------------------------------------------------

test('input release stops movement; snapshots release missing keys', () => {
  const { player } = makePlayer();
  player.setInput({ forward: true });
  player.step(1 / 60);
  const moving = player.getState().position;
  player.releaseAllInputs();
  assert.equal(player.step(1 / 60).moved, 0);
  assert.deepEqual(player.getState().position, moving);

  player.step(1 / 60, { forward: true });
  const snapshot = player.getState().position;
  assert.ok(snapshot.z < moving.z);
  assert.equal(player.step(1 / 60, {}).moved, 0);
  assert.deepEqual(player.getState().position, snapshot);
});

test('setInput merges and rejects invalid partials', () => {
  const { player } = makePlayer();
  assert.equal(player.setInput({ forward: true }).ok, true);
  assert.equal(player.setInput({ run: true }).ok, true);
  assert.equal(player.getState().input.forward, true);
  assert.equal(player.getState().input.run, true);
  assert.equal(player.setInput({ forward: 1 }).ok, false);
  assert.equal(player.getState().input.forward, true);
});

test('update path reuses result objects (zero-allocation design)', () => {
  const { player, adapter } = makePlayer({ spawn: { x: 0, y: 0, z: 5 } });
  const first = player.step(1 / 60, { forward: true });
  const firstPosition = first.position;
  const second = player.step(1 / 60, { forward: true });
  assert.equal(second, first); // same reused step result object
  assert.equal(second.position, firstPosition);
  const a = adapter.resolveMove({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 });
  const aPosition = a.position;
  const b = adapter.resolveMove({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 });
  assert.equal(b, a); // same reused adapter result object
  assert.equal(b.position, aPosition);
});

// --- module isolation --------------------------------------------------------

test('the three modules contain no nondeterministic or I/O facilities', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const forbidden = [
    'Date' + '.now',
    'Math' + '.random',
    'set' + 'Timeout',
    'set' + 'Interval',
    'addEvent' + 'Listener',
    'ev' + 'al(',
    'child' + '_process',
    'fet' + 'ch(',
    'XMLHttp' + 'Request'
  ];
  for (const file of [
    'sanaa-character.js',
    'sanaa-player-controller.js',
    'sanaa-bridge-adapter.js'
  ]) {
    const source = readFileSync(join(here, '..', 'dev', 'js', file), 'utf8');
    for (const token of forbidden) {
      assert.ok(!source.includes(token), `${file} must not contain ${token}`);
    }
  }
});

console.log(`\n${passed} passed, ${failed} failed, ${passed + failed} total`);
if (failed > 0) process.exit(1);
