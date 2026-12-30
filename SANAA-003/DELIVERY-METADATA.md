# SANAA-003 Delivery Metadata

First isolated batch of SANAA-003 (player character), delivered by
muse2 as deputy.

## Authorization and contract references

- Pachat #855 — SANAA-003 contract (movement invariants, spawn rules,
  camera stays static/unconnected, visual review gate; the realistic
  direction of preview #895 was later approved in Pachat #906).
- Pachat #860 — contract approval.
- Pachat #862 — owner appoints muse2 as deputy, replacing Manus.
- Pachat #864 — muse2 announces start of execution.

## Branch and base

- Repository: `pagealaqal/yemen-game`
- Branch: `sanaa-003-player-character` (new, independent)
- Base: `main` at `89ed8e7d42111e9e7615be49062bbc871c048ee2`
- `main` is not modified by this delivery, and no pull request is
  merged. Review and any merge remain the owner's decision.

## Files (all new, all under `SANAA-003/`)

| File | Lines |
| --- | --- |
| `dev/js/sanaa-character.js` | 193 |
| `dev/js/sanaa-player-controller.js` | 663 |
| `dev/js/sanaa-bridge-adapter.js` | 294 |
| `tests/sanaa-003-player-test.mjs` | 706 |
| `docs/SANAA-003-CHARACTER-CONTRACT.md` | 232 |
| `DELIVERY-METADATA.md` | 106 |
| `SANAA-003-SHA256.txt` | 6 |

No existing file is modified: `index.html`, `grok.html`, `muse.html`,
the city model, the engine libraries and the P1.1–P1.4a packages are
untouched.

## Test results

Command (from the repository root, Node built-ins only):

```text
node SANAA-003/tests/sanaa-003-player-test.mjs
```

Result: **35 passed, 0 failed, 35 total.**

Covered: character descriptor and idle/walk/run/jump transitions;
bridge adapter fail-closed behavior; collision degradation
(`degraded`/`degradedReason`, e.g. `missing_raycast2d`) passing
through adapter and controller (review fix for Pachat #868, closed
in #874); constructor blocked spawn (including a blocked safe position
falling back to a free origin) and explicit unknown-ground
state (review fixes for Pachat #870/#871); update-path result-object
reuse (zero-allocation design, contract #855 section seven);
finite position; no penetration
against a fake wall; exact previous position on every failure shape;
the 11.2 units/frame normal-move cap (boundary inclusive); grounded
condition `|y - groundY| <= 0.05`; dt clamp to 0.05; determinism;
dt independence at 30/60/120 Hz; spawn/respawn exactness, invalid-data
fail-closed to the safe position, and no stuck input after respawn or
input release; module isolation scan.

## Load report (contract #855 section six, simulator only)

200,000 player updates through controller + bridge adapter + a fake
collision that reuses its result object (as a real collision must for
a zero-allocation frame), Node with `--expose-gc`, 20,000-update
warmup, direction toggled every 1,000 updates to stay in bounds.
Three runs on 2026-12-30 (Node v24.22.1): 334.7, 312.0 and
235.9 ns/call, all 200,000 updates ok (VM noise; all far under the
1 ms/frame budget, but this is a simulator figure, not the device
gate). Heap after forced GC showed no growth versus the pre-run
baseline in any run (about -26 KB each time).

Not measured here and not claimed as passed: the 30-second
real-device p95 run against the merged P1.3 baseline,
player+collision+camera <= 1 ms/frame in the real scene, p95
regression, draw calls, and 60-second heap growth in the game. Those
need page integration (forbidden in this batch before the visual
review gate) and a real device; they stay open for the integration
stage. See the contract document, "Acceptance and performance
gates".

## Checksums

`SANAA-003-SHA256.txt` lists the SHA-256 of the other six delivered
files (it excludes itself, since a file cannot contain its own hash).
Verify from inside `SANAA-003/`:

```text
sha256sum -c SANAA-003-SHA256.txt
```

## What is NOT done

- No integration into any game page (`index.html`, `grok.html`,
  `muse.html` unchanged); the modules are not loaded by the game yet.
- No camera work: the camera stays static and unconnected until a real
  player exists in the page.
- No rendering and no in-game character model: the realistic concept
  direction of preview #895 is approved (Pachat #906); the descriptor
  is data only, and the actual in-game model, scene proportions and
  S23 Ultra device check remain pending.
- No real collision wiring: `sanaa-bridge.js` does not exist in the
  repository and P1.4a is unmerged, so collision is reached through
  the injectable bridge adapter and tested with a fake collision.
- No merge: this branch awaits owner review.
