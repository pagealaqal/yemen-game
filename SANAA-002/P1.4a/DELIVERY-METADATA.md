# P1.4a isolated delivery — Collision Resolution (`v1.4.0`)

- Scope: isolated collision resolver with dependency injection, tunneling prevention, explicit ground-layer reference, fail-closed bridge handling, bounded push-out, deep-frozen results, and no player/camera/page integration.
- Branch: `p1.4a-collision-delivery`.
- Base: approved P1.3-r3 commit `e8433c14c55b56d13764705d754695e9a6b7561c`.
- Protected references unchanged by this delivery: `main` `89ed8e7d42111e9e7615be49062bbc871c048ee2`, r1 `c8ead6cd930af32fd4b4793721b9f82d835a48fd`, P1.2 delivery branch unchanged.
- Delivery mode: local `ZIP` + `patch` + `SHA-256`; upload only to the independent P1.4a branch after review.
- Actual acceptance test command: `node --test SANAA-002/P1.4a/tests/p1.4a-collision-test.mjs`.
- Actual result on the working tree: `10/10 PASS`; `git diff --check` clean.
- Security scope: no `child_process`, `exec`, `spawn`, `eval`, network calls, secret reads, timers, animation frames, or event listeners in the new module.
- Integration status: intentionally deferred. This package does not modify `sanaa-bridge.js`, `dev/index.html`, the player system, the camera system, P1.1, P1.2, or P1.3.
- Rollback: revert the P1.4a commit or reset the isolated branch to `e8433c14c55b56d13764705d754695e9a6b7561c`.
