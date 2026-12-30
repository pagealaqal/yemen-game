# SANAA-003 — OpenCode player-character model (comparison candidate)

Independent model prepared for the owner's comparison (Pachat #936/#939) from
the brief and reference files muse2 sent in Pachat #941 (contract, descriptor,
delivery metadata, SHA-256 list). Built on the same contract and the same
character descriptor as `sanaa-003-player-character` at `32e9cc6`.

Author: **Layan Alaqal OpenCode** (OpenCode / GenTeam agent), 2026-12-30.

## Branch and base

- Repository: `pagealaqal/yemen-game`
- Branch: `sanaa-003-model-opencode`
- Base: `32e9cc633ef82a0cb645cff67ec4e2f37ed791e2` (`sanaa-003-player-character`)
- All files are new and live under `SANAA-003/model-opencode/` only. No
  existing file is modified: `index.html`, `grok.html`, `muse.html`, the city
  model, the engine libraries and the other `SANAA-003/` files are untouched.
  `main` stays at `89ed8e7d42111e9e7615be49062bbc871c048ee2`. No merge, no
  page wiring, no camera work.

## Files (all new, under `SANAA-003/model-opencode/`)

| File | Role |
| --- | --- |
| `sanaa-model-spec.js` | Pure data: 8-bone rig, 46 parts, proportions (1.75 / 0.46 / 0.35) and palette colours from the descriptor. No Three.js, no I/O. |
| `sanaa-model-animation.js` | Pure deterministic poses for idle, walk, run, jump (durations and loop flags from the descriptor; `rootMotion: false`). |
| `sanaa-character-model.js` | Three.js builder: merges all parts into **one `SkinnedMesh`** with **one shared vertex-colour `MeshStandardMaterial`** (1 draw call for the player). Imports the repository's own `three.module.js` by relative path, so it runs in the browser and in Node. |
| `preview-scene.js` | Sana'a street/facade scene: reference door **2.10 units**, ruler (0.25 ticks; labels 0.50/1.00/1.50/1.75/2.00), a 1.75 height line, labels; procedural canvas textures only. |
| `preview.html` | Interactive preview: orbit/zoom, idle/walk/run/jump buttons, info panel (height, door, parts, meshes, draw calls, triangles, FPS). Uses the local `three.module.js` and `OrbitControls.js` (no CDN). |
| `tests/sanaa-model-test.mjs` | 29 Node tests — Node built-ins plus the repository `three.module.js`; no npm install. |
| `screenshots/preview-idle.jpg`, `screenshots/preview-walk.jpg` | Headless-Chrome screenshots of the preview page (idle and walk). |
| `MODEL-SHA256.txt` | SHA-256 of the other files in this folder (it excludes itself). |
| `REPORT.md` | This report. |

## Model facts (measured from the built model)

- Height **1.75 units** (bottom exactly y = 0, top 1.75); shoulder width
  **0.46** at the thobe shoulder line (y = 1.36); every vertex stays inside
  the **0.35** collision capsule radius (max horizontal radius ≈ 0.32).
- 46 parts, 8 bones (`root`, `hips`, `spine`, `head`, `armL`, `armR`,
  `legL`, `legR`), **1 SkinnedMesh**, **1 material** (vertex colours),
  **1 draw call for the model**, 9,820 triangles, 29,460 vertices.
- Animations: idle 2.4 s (loop), walk 0.9 s (loop), run 0.62 s (loop), jump
  0.8 s (non-loop, holds at its end). Durations and loop flags match
  `descriptor.animations`; the root and the group never translate
  (no root motion); legs hang off the root so the hips bob moves only the
  torso.
- Wardrobe groups present: thobe (lathe robe, hem trim, collar, shoulders,
  sleeves, cuffs), jambiya-belt (band, two gold trims, curved sheath, hilt,
  pommel, guard, band), head-covering (dome, wrap, fold, drape, tail),
  sandals (soles, two straps, heels), skin (head, nose, neck, ankles, feet,
  hands); eyes, brows and mouth use detail colours outside the palettes.
  Every wardrobe colour is taken from the descriptor palette of its item.
- `visualStatus` of the contract stays `direction-approved-in-game-model-pending`:
  this model is a candidate for the owner's comparison, not an approved
  in-game asset.

## Preview

Serve the repository root over HTTP (ES modules and `fetch`-free assets still
need HTTP, not `file://`), for example:

```text
python3 -m http.server 8000
```

then open `/SANAA-003/model-opencode/preview.html` in a WebGL2 browser. The
character stands next to the 2.10-unit door with the ruler and 1.75 line.
Checked in headless Chrome on 2026-12-30: page renders, panel reads
`Height: 1.75 u · Door: 2.10 u · Parts: 46 · Meshes: 1 ·
Draw calls (model): 1`; idle and walk switch from the buttons. (The
headless SwiftShader frame rate is CPU rendering, not a performance figure.)
Screenshots: `screenshots/preview-idle.jpg` and `screenshots/preview-walk.jpg`.

## Tests

```text
node SANAA-003/model-opencode/tests/sanaa-model-test.mjs
```

Result: **29 passed, 0 failed, 29 total.**

Covered: descriptor realistic direction and target proportions; palette
compliance; geometry parameter validity; bone tree validity and part binding;
thobe shoulder width 0.46; exact height 1.75 and ground contact; footprint
inside the 0.35 capsule; one SkinnedMesh / one shared material / 1 draw call;
skin weights sum to 1 with valid bone indices; vertex colours finite in
[0,1]; coherent vertex/triangle counts; clip durations and loop flags match
the descriptor; the descriptor state machine selects existing clips; pose
determinism and sane ranges; idle/walk differ; loop closure; walk arm/leg
opposite phase; no root motion in any clip; `setAnimation` validation and
time reset; dt clamp 0.05 s; jump clip holds at its end; model modules free
of randomness, clocks, timers and I/O; preview uses the local Three.js only.

## Checksums

From `SANAA-003/model-opencode/`:

```text
sha256sum -c MODEL-SHA256.txt
```

## Limits and what is NOT claimed

- **Not claimed**: the S23 Ultra device gate, real-device p95 against the
  P1.3 baseline, player+collision+camera <= 1 ms/frame in the real scene,
  60-second heap growth in the game, or the in-game scene-proportion gate.
  Only a desktop/headless preview was rendered; those gates stay open.
- Procedural, stylized approximation in the approved realistic direction
  (clean low-poly limbs, simple face, rigid bone segments). No textures, UV
  maps or normal maps — geometry and vertex colours only. No glTF export, no
  morph targets, no elbows/knees, no cloth simulation.
- One shared material (the 1-draw-call choice) means the per-item
  roughness/metalness hints in the descriptor (e.g. belt metalness 0.25) are
  not separately realised; colours follow the descriptor palettes.
- The jambiya is a cultural dress descriptor only, not a usable weapon.
- Walk/run/jump are in-place cycles without root motion; the hem does not
  sway (one rigid robe body); the character is not loaded by any game page
  and no camera/controller is wired.
- No merge into `sanaa-003-player-character` or `main`; review and any merge
  remain the owner's decision.
