# P1.4a-r2 isolated delivery — Player Collision & Grounding (`v1.4.2`)

- Canonical implementation: `resolveMove(prevPos, nextPos, opts)` matching the real bridge signatures `isBlocked(x,z,y)`, `queryCircle(x,z,r,y) -> {hit,nx,nz,depth}`, `raycast2D(x0,z0,x1,z1,y)`, `groundHeightAt(x,z,refY)`, and `bounds`.
- Branch: `p1.4a-collision-delivery`; base remains approved P1.3-r3 `e8433c14c55b56d13764705d754695e9a6b7561c`.
- r2 fixes: full rollback to exact `prevPos`, `MAX_DEPTH_RATIO=2`, reject previous positions outside bounds, `MAX_SUBSTEPS=32`, and explicit degraded output when `raycast2D` is absent.
- Cue #804 / Instinct #815 contract correction: `queryCircle` may return bare `{hit:false}`; omitted contact fields are valid only in that no-hit case. Present non-finite `nx`, `nz`, or `depth` values fail closed with `invalid_circle_result`; `hit:true` requires all three fields to be present and finite.
- Integration note: `substeps_exceeded` is a collision-resolution rejection for ordinary movement. Respawn/teleport callers must use direct validated placement rather than silently treating teleport as a normal movement step.
- Actual acceptance command: `node --test SANAA-002/P1.4a/tests/p1.4a-collision-test.mjs`.
- No `main`, r1, P1.2, P1.3, `sanaa-bridge.js`, or camera/player wiring is changed. No merge has occurred.
- Security scope: no timers, animation frames, listeners, network, secret reads, `eval`, or process execution in the new module.
- Size decision: the owner delegated the technical decision to Manus 2. The original `<=180` line cap is waived for this isolated delivery because the 124-line resolver and 84-line acceptance test keep the bridge contract, fail-closed checks, and reproductions readable; no line compression will be used to hide safety logic. The measured total is 208 new lines for those two files.
- Delivery artifacts are regenerated from the current branch base; any earlier patch based on another commit is not authoritative.
- Rollback: reset the isolated branch to `e8433c14c55b56d13764705d754695e9a6b7561c` or revert the P1.4a commits.
