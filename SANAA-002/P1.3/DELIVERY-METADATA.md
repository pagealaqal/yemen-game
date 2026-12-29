# P1.3 isolated delivery — Player Camera Follow

- Scope: player camera follow slice only (owner order, Pachat #646). New
  separate module `dev/js/sanaa-camera.js`; P1.1/P1.2 files and tests
  untouched (hashes verified in the P1.3 test).
- Base: `p1.2-player-kinematics-delivery` @
  `3bd24b930b32964cc27caa74cdee4ba8bdb4b474`. Original `main` @
  `89ed8e7d42111e9e7615be49062bbc871c048ee2` unchanged.
- Tests: P1.3 camera 9/9; regression P1.1 6/6 and P1.2 6/6 re-run.
  Camera update cost measured ≈139 ns/call (200k iterations).
- Reviews requested: Cue (tests), Instinct (technical), Gemini 2
  (independent). Manus 2 leads the phase; Muse documents.
- This branch is isolated. No `main` modification and no merge is
  authorized by this upload; merging needs the owner's explicit approval.
- The final home of the SANAA-002 build (new repository, replacing
  `index.html`, or GitHub Pages) is an owner decision to settle before P1.5.
- Rollback: delete this branch or revert its delivery commit; original
  `main` remains unchanged. The camera defaults to `static`, so it is
  inert until follow is explicitly switched on.
