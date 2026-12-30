# SANAA-003 Player Character Contract

Status: first isolated batch. Contract approved in Pachat #855/#860;
execution assigned to muse2 as deputy in Pachat #862 (replacing Manus);
start announced in #864.

This batch delivers isolated, deterministic, Node-testable modules only.
It does **not** integrate anything into the game pages, does **not**
touch the city model or engine libraries, and does **not** fix the final
visual look of the character. That decision belongs to the later visual
review gate.

## Files

| File | Role |
| --- | --- |
| `dev/js/sanaa-character.js` | Yemeni character descriptor (Stylized Realism data) plus the idle/walk/run/jump animation state machine. Pure data and pure transitions; no rendering. |
| `dev/js/sanaa-player-controller.js` | Deterministic player movement: input validation, dt clamp, jump/gravity, grounded state, spawn/respawn. Every normal move goes through an injected `resolveMove`. |
| `dev/js/sanaa-bridge-adapter.js` | Injectable seam in front of the collision implementation. `sanaa-bridge.js` does not exist in the repository yet and the P1.4a collision package is unmerged, so the controller talks to collision v1.4.2 through this adapter. |
| `tests/sanaa-003-player-test.mjs` | Node tests (built-ins only, no dependencies). |

The three JS modules contain no wall-clock reads, no randomness, no
network, no timers, no event listeners and no dynamic code execution.
They load as CommonJS under Node (for the tests) and as browser globals
(`SanaaCharacter`, `SanaaPlayerController`, `SanaaBridgeAdapter`) when
loaded with a plain script tag. Wiring them into a page is a later,
separately approved step.

## Character descriptor

`CHARACTER_DESCRIPTOR` is frozen data describing a Yemeni player
character in a Stylized Realism direction:

- thobe (long robe, shoulders to ankles),
- jambiya belt (wide embroidered belt with the curved jambiya worn at
  the front; a cultural dress descriptor only, not a usable weapon),
- wrapped head covering,
- leather sandals,
- proportions (height, capsule radius/height) and material hints
  (roughness/metalness) for a future model builder or renderer.

`visualStatus` is `descriptor-only-pending-visual-review`: nothing here
fixes the final look. Colors, proportions and silhouettes are a brief
for the visual review gate, not an approved design.

Animation states are `idle`, `walk`, `run`, `jump`, each with loop,
duration, blend time, speed range and `rootMotion: false` (the
controller owns position; animations never move the player).
`transitionCharacterState(current, { grounded, speed, jumping })` is a
pure function: airborne always selects `jump`; on the ground, speed
selects `idle` (≤ 0.05 u/s), `walk` (≤ 7 u/s) or `run` (> 7 u/s).
Invalid context fails safe to a grounded idle.

## Movement invariants

1. **Validated input.** Input is `{ forward, back, left, right, run,
   jump }` with boolean values only. Unknown keys or non-boolean values
   reject the step and clear stored input, so nothing stays stuck down.
   A step snapshot releases every key it does not list.
2. **Validated, clamped dt.** Non-finite or non-positive `dt` rejects
   the step without moving. `dt` is clamped to **0.05 s**, the same
   clamp as the game page, so movement is frame-rate independent
   (30/60/120 Hz over the same total time cover the same path).
3. **Every normal move goes through `resolveMove`.** The controller
   proposes `proposedPos` and calls the injected
   `resolveMove(prevPos, proposedPos)`. There is no other movement
   path except spawn/respawn (below). With no `resolveMove` injected,
   every move fails closed.
4. **Failure keeps the exact previous position.** `ok: false`, a
   `blocked` result, a non-finite or malformed result, or a throwing
   collision implementation all leave the player at exactly `prevPos`.
5. **Success is finite and not blocked.** A successful result must be a
   finite position, must not be flagged blocked, and must pass the
   optional `isBlocked` guard when one is supplied.
6. **Normal move cap: 11.2 units per frame** (`32 * 0.35`). A proposed
   or returned move longer than the cap is rejected as movement and the
   player stays at `prevPos`. Exactly 11.2 is allowed.
7. **Grounded** means `|y - groundY| <= 0.05`. Ground height comes from
   the collision result (`groundY`) or an injected `groundHeightAt`;
   unknown ground height is `null`, never invented. Landing clamps `y`
   to the ground and zeroes vertical velocity.
8. **Determinism.** Identical input scripts at identical `dt` produce
   identical positions. Diagonal movement is normalized; input axes use
   a reference yaw, so strafing never rotates its own direction. The
   character's visual facing follows movement but does not feed back
   into the axes.

Default speeds: walk 4.5 u/s, run 9 u/s, jump velocity 8.5 u/s,
gravity 24 u/s². All are constructor options, validated with safe
fallbacks.

## Spawn and respawn

Spawn/respawn is a separate, validated **direct-placement** path. It
never calls `resolveMove`, because placing the player at a known start
point is not a move through the world.

- A valid spawn point (finite coordinates within ±10000, and not
  blocked when an `isBlocked` guard is supplied) is placed **exactly**,
  with velocity zeroed and all input released.
- Invalid spawn data fails closed to the known safe position
  (`safePosition`, itself validated, defaulting to the origin) and
  reports `usedSafePosition: true`. An invalid attempt never overwrites
  the last valid spawn point.
- `respawn()` returns to the exact stored start point and resets
  velocity and input state, so no input is ever stuck after respawn.

## Bridge adapter

`createBridgeAdapter({ collision })` (or direct function options)
exposes `resolveMove`, `isBlocked` and `groundHeightAt` with validation
on both sides of the seam:

- Invalid previous/proposed positions, over-cap proposals, a missing or
  throwing collision implementation, and malformed, non-finite, blocked
  or over-cap results all return `{ ok: false, position: <exact
  prevPos> }`.
- The underlying collision may return a bare position or
  `{ ok, position, blocked, groundY, degraded, degradedReason }`; both
  shapes are validated.
- Degradation is never swallowed at the seam: when the collision layer
  reports `degraded: true` (for example
  `degradedReason: 'missing_raycast2d'` from collision v1.4.2), the
  adapter passes both fields through on success and on every rejection
  shape, and the controller surfaces the last-known values in its
  `step` result and `getState()`. When none is reported the fields are
  present as `degraded: false, degradedReason: null`, and a later
  healthy move clears them.
- `isBlocked` fails closed: an invalid position, a missing check, a
  throwing check or a non-boolean answer all count as blocked.
  `resolveMove` applies the blocked check internally when the collision
  provides one, so callers normally pass only `adapter.resolveMove` and
  `adapter.groundHeightAt` to the controller.
- `groundHeightAt` returns `null` when unknown (no provider, invalid
  position, throwing provider, non-finite answer).

When P1.4a merges and a real `sanaa-bridge.js` exists, integration
supplies that collision object to the adapter; the controller and its
invariants do not change.

## Camera

No camera code is included or changed. Per the contract, the camera
stays static and unconnected before a real player exists in the page.
Camera follow is a later stage, after page integration is approved.

## Explicitly not in this batch

- No changes to `index.html`, `grok.html` or `muse.html`.
- No changes to the city model, engine libraries, or the P1.1–P1.4a
  packages.
- No page integration, no rendering of the character, no camera work.
- No final visual look: the descriptor awaits the visual review gate.

## Tests

```text
node SANAA-003/tests/sanaa-003-player-test.mjs
```

Covers: descriptor and state transitions; adapter fail-closed behavior;
collision degradation (`degraded`/`degradedReason`) passing through the
adapter and controller without being dropped; finite position; no
penetration against a fake wall; exact `prevPos` on
every failure shape; the 11.2 cap (boundary inclusive); the grounded
condition; determinism; dt independence at 30/60/120 Hz; spawn/respawn
exactness and invalid-data fail-closed; input release with no stuck
input; and a scan proving the three modules contain no nondeterministic
or I/O facilities.
