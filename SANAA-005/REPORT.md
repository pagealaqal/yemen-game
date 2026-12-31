# SANAA-005 — SANAA-004 bridge + v8 player + NPCs wired into the WebGL2 city

Branch: `sanaa-005-city-integration-opencode` (off `sanaa-004-bridge-opencode` @ `1c813e9`).
Scope: independent development branch only. `main` (`89ed8e7`), the approved trial
bundles (`cd121f1` / `876a5b0`), `pagealaqal/SANAA-LIFE-REVIEW`, `SANAA-004/` and the
closed modules (P1.1–P1.4a, SANAA-003) are untouched — the closed modules and the
SANAA-004 bridge are copied byte-for-byte (SHA-256 / git-blob checked in the test).
No public deploy.

> الخلاصة: رُبط جسر SANAA-004 واللاعب v8 وعشر شخصيات NPC فعليًا بمدينة صنعاء WebGL2 على
> فرع تطوير مستقل، بنفس سياق WebGL2 ومصفوفات كاميرا المحرك (بدون استبدال المحرك)، مع اختبار
> تشغيل فعلي Headless Chrome (WebGL2/SwiftShader) 86/86 وحزمة تجربة 37 MB للجهاز.
> إضافة (P0 #1435): طبقة التحكم صارت مثبّتة على إطار اللعبة/الكانفس لا على المستند،
> بتخطيط اختاره المالك (#1453/#1454/#1460): عصا تحكم يسارًا و«جري/قفز» يمينًا فوق شريط
> المعالم، ومتحقَّقة بلمس فعلي على 390×844 (51/51).

## 1. Files added (all under `SANAA-005/`)

| Path | What |
|---|---|
| `city/index.html` | Copy of `SANAA-LIFE-REVIEW` P0 city page (`SANAA-002/P0/delivery/sanaa-002/dev/index.html`, 450,700 B) + wiring patches only (list in §2) |
| `city/js/sanaa-bridge.js` | Byte-identical copy of the page's existing SANAA bridge v1 (hooks/camera/world) — untouched |
| `city/js/sanaa-004-bridge.js` | Byte-identical copy of `SANAA-004/dev/js/sanaa-bridge.js` (the approved bridge contract) |
| `city/js/sanaa-004-bridge-loader.js` | Wiring loader that executes the bridge bytes with a CommonJS `module` shim (see §3 finding a) |
| `city/js/vendor/P1.4a/sanaa-collision.js` | Byte-identical copy from `SANAA-004/dev/js/vendor/P1.4a/` |
| `city/js/vendor/SANAA-003/*.js` | Byte-identical copies: `sanaa-character.js`, `sanaa-bridge-adapter.js`, `sanaa-player-controller.js` |
| `city/js/sanaa-player-visual.js`, `loaders/GLTFLoader.js`, `utils/BufferGeometryUtils.js`, `three.module.js` | Player/NPC render layer: byte-identical copies of the 876a5b0 trial files (three r160 from repo root) |
| `city/js/sanaa-npc-cast-lazy.js` | 876a5b0 lazy LOD cast module + **one** integration patch: per-entry ground `y` |
| `city/js/sanaa-asset-config.js` | 876a5b0 trial asset config (unchanged: 26 clips, NPC cast, LOD 8/25 m) |
| `city/js/sanaa-city-integration.js` | **New wiring layer**: world data → bridge → controller → v8 visual + NPC cast → same-context render pass → input/HUD |
| `city/assets/sanaa-003-player-rigged-v8.glb` | Approved v8 player, sha256 `980e7ee0…f7a1`, 9,965,840 B (from 876a5b0) |
| `city/assets/npc/*.glb` | 30 NPC LOD GLBs (10 characters × LOD0/1/2), byte-identical from 876a5b0 |
| `city/serve.py`, `city/README-AR.md` | Local python server + short Arabic device instructions for the trial bundle |
| `tests/city-integration-verify.py` | Headless Chrome (Playwright) verification: static scope, runtime, evidence |
| `tests/touch-pad-verify.py` | Headless Chrome phone viewport (390×844, touch) verification of the touch controls: anchoring, hit tests, real touch presses (§8) |
| `evidence/touch-pad/` | Before/after touch-pad evidence: `touch-pad-results-{before,after}.json`, `{before,after}-{initial,controls,after-preset,host-sim}.png`, `after-perf-panel.png` |
| `evidence/city-integration-results.json` | Full measured results of the run below (86 checks) |
| `evidence/01…08*.png` | Screenshots: spawn view, hidden-character diff baseline, walk, run, jump apex, collision stop, LOD2 far, LOD0 near, orbit view |
| `REPORT.md`, `README.md`, `SHA256SUMS.txt` | This report, index, fingerprints |

Verified byte-identity (git blob sha1 in the test): SANAA-004 bridge, 4 vendor modules,
`three.module.js`, `sanaa-player-visual.js`, GLTFLoader, BufferGeometryUtils, player
v8 GLB and all 30 NPC GLBs against their 876a5b0 / SANAA-004 sources.

## 2. How the wiring works

**World data → SANAA-004 bridge.** The bridge takes world data as input, so the city
page exports what the bridge needs — and nothing else:

- two `[SANAA-005-PATCH]` blocks in `MeshBuilder.addBox` / `addCylinder` record a world
  AABB when a builder has `boxes` enabled (`h >= 1.2 m`, footprint ≥ 0.8 m²; cylinders
  `rBot >= 1.2`, `h >= 1.5`); `buildSanaaScene` enables recording on the six static
  city builders and publishes `window.__SANAA005_CITY.boxes` (2,505 boxes).
- surfaces (82) are synthesized from the engine's own geo constants (read through the
  page's SANAA v1 `world` API): ground `0.06 m`, Al-Saila edge strips `0.08 m`, channel
  floor `-3.6 m`, 7 Al-Saila bridge decks `0.08 m`, and the 4 overpasses — flat deck
  `deckY + 0.04` plus 8 linear ramp segments per side following the engine
  `bridgeDeckY()` S-curve.
- 263 spawn candidates along the Bab Al-Yemen / Souq Al-Milh pedestrian spine; the
  bridge's own `spawn.getSafeSpawn()` picks `(0, 0.06, 44)`.

**Closed modules.** `SanaaBridge.createSanaaBridge(world, { collision: SanaaCollision })`
builds the P1.4a collision system; `bridge.createCollisionSeam()` feeds
`SanaaBridgeAdapter.createBridgeAdapter()` → `SanaaPlayerController.createPlayerController()`
(spawn from the bridge, `facingYaw` = spawn yaw). No closed module is edited.

**Rendering — same WebGL2 context, engine camera, no engine replacement.** The
integration registers the page's existing `SANAA.on('update')` and `SANAA.on('draw')`
hooks. In `update` it steps the controller (dt via `bridge.time`), syncs the v8 visual
and sets the follow camera through `SANAA.camera.set()` (play mode). In `draw` — after
the city pass, before the frame ends — it draws the skinned characters with three r160
on the **same** `#gl-canvas` / same WebGL2 context (`new THREE.WebGLRenderer({ canvas,
context: gl })`, `autoClear = false`, `resetState()` each frame), using the engine's
own camera position and target (identical fov `0.72 rad`, near 1, far 7600). Because
the city depth buffer is still bound, buildings occlude characters correctly. The city
engine, its geometry, shaders, textures, lighting, traffic and pedestrians are
untouched; three.js is only a skinned-mesh draw layer inside the engine's frame.

**Player v8.** `createPlayerVisual` (876a5b0, unchanged) with the approved
`sanaa-asset-config.js`: Idle/Walk/Run/Jump state machine, cross-fades, LoopOnce jump,
wrapper transforms, root-motion guard; material protection clamps metallic (2/2
materials).

**NPCs (10 × 3 LOD).** `createNpcCast` from the 876a5b0 lazy perf module: spawn LOD
only is fetched, other LODs load on first need, retry cap 3 with 1/2/4 s backoff,
camera-distance thresholds 8 m / 25 m. Integration places the approved trial cast
offsets around the player's spawn (centre lane kept clear, per-NPC ground `y` from the
bridge, obstacle-free check). One patch in the copied module: `entry.y` support
(`obj.position.y = it.y - box.min.y`).

**Input, camera, phone.** `SANAA.camera.setMode('play')` captures keyboard/pointer; the
integration subscribes to `SANAA.on('input')`: WASD/arrows, Shift run, Space jump;
drag orbits the camera around the player, wheel zooms (3.5–12 m). The module injects a
small HUD and an on-screen D-pad + «جري»/«قفز» buttons (pointer events) for the S23
Ultra trial. Camera-relative movement uses `controller.setFacingYaw(camYaw)`.

**City page patch list (wiring only):** importmap for `three`; 5 classic script tags
(bridge loader, P1.4a, SANAA-003 ×3); module script tag; `MeshBuilder.boxes` field +
2 recording blocks; `buildSanaaScene` enable + `window.__SANAA005_CITY` export. No
other line of the page was changed.

**Debug/test surface:** `window.__SANAA005` — `getState()` (frames/fps/player clips/
NPC LODs/bridge stats/last step), `setAutoStep`, `setTestInput`, `advance(steps, dt,
input)`, `respawn`, `setCamera`, `setLodOverride`, `setNpcsVisible`, `setPlayerVisible`,
`query`, `validatePlacement`, `bridgeGround`, `playerScreenBox`, `npcScreenBoxes`,
`hashLoadedGlb`, plus `window.__perf.get()` and the `?perf=1` on-screen panel (Instinct).

## 3. Wiring findings & fixes

- **a) SANAA-004 bridge cannot load as a classic browser script (wiring bug).**
  `sanaa-bridge.js` is a UMD module whose `factory()` runs the
  `Object.defineProperty(window, 'SanaaBridge', { writable: false, … })` block *inside*
  the factory, i.e. before the UMD wrapper's `root.SanaaBridge = api`. Under a classic
  `<script>` in strict mode that assignment throws `TypeError: Cannot assign to read
  only property 'SanaaBridge'`. The bridge had only ever been loaded under Node
  (`module.exports` branch). **Fix without touching the bridge bytes:** the loader
  executes the file with a CommonJS `module` shim, so the `module.exports` branch is
  taken and the factory still publishes the frozen `window.SanaaBridge`. → contract
  note for Gemini 2: move the global define block out of `factory()` (or guard the UMD
  assignment) in the next contract revision; the bridge API is unchanged here.
- **b) `groundHeightAt` requires a finite `refY`.** Passing `undefined` returns `null`
  (contract: `refY` selects the layer). Integration always passes `refY` (spawn.y for
  placement, explicit values for queries).
- **c) NPC cast module assumed ground y = 0.** Added per-entry `y` in the copied lazy
  module (the only change in that file); GLB files are unchanged.
- **d) Edge case fix from Manus 2 #1408** (lookupGround leaking ground outside
  `world.bounds`) is the branch base `1c813e9` and is included unchanged; verified by
  the fail-closed checks (`query(2000, 0)` → ground `null`, blocked `true`).
- **e) Depth / occlusion.** Characters are drawn after the city pass in the same
  context, so the city depth buffer occludes them; no overlay canvas is used.

## 4. Verification — headless Chrome WebGL2/SwiftShader

Command: `python3 SANAA-005/tests/city-integration-verify.py`
Result: **86/86 checks passed, 0 failed** (`evidence/city-integration-results.json`).
Run time ≈ 7 min (SwiftShader; city load 9.3 s to ready; 0.38 fps at 1280×720 —
CPU rasterizer, **not** phone GPU performance).

| Area | Measured |
|---|---|
| Scope/static | only `SANAA-005/` differs from `1c813e9`; `SANAA-004/` and `SANAA-003/` 0 diff; SHA-256/git-blob byte-identity for bridge + 4 vendor modules + three + player v8 + 30 NPC GLBs |
| City engine | WebGL2 active, SwiftShader, 957 buildings / 317,200 static tris reported by the engine; screenshot std 81.2, 23,769 colours |
| Bridge | 2,505 obstacles, 82 surfaces, 263 spawns; collisionSystem (P1.4a) active; build **5.2 ms**; init (load GLBs) 6.1 s |
| Player v8 | 2 skinned meshes, 15,604 tris, 9,549 verts, materials protection clamped 2/2; 26 clips (all present, 0 missing), durations Idle 2.0 / Walk 1.0 / Run 0.7 / Jump 0.8 s; served GLB sha256 = `980e7ee0…`; skinned height 1.74 m, foot gap 0.000 m; stripped root-motion tracks 0 |
| NPCs | 10 placed on valid unblocked ground (y=0.06), none in the player's centre lane; 3 LODs each; spawn LOD = 1 for all 10; **lazy: only 10 files fetched initially**; all **30/30 LOD GLBs** load and parse (1,074,473 tris across all levels), 0 failures |
| Walk | 1 s forward → −4.500 m, speed 4.500 m/s, animation `walk`, clip `walk`, y = 0.06 |
| Run | 1 s forward+Shift → −9.000 m, speed 9.000 m/s, animation `run`, clip `run` |
| Strafe/turn | 0.5 s right → +2.250 m on X, facing yaw = π/2 |
| Jump | launch frame airborne `jump`; apex y = 1.1783 = **+1.118 m** above ground; lands y = 0.06, grounded, `idle`, clip returns to `idle` |
| Collision | 3 s walking right stops at **x = 2.55** against the wall whose obstacle edge is at x = 3.0 (capsule 0.35); rest position not blocked, query at 3.0 blocked; y stays 0.06, animation idle |
| Fail-closed | `query(2000,0)` → ground null, blocked true; placement with wrong y rejected; spawn valid |
| Surfaces | old-city floor 0.06; Al-Saila channel −3.6; Al-Saila bridge deck 0.08; Saba overpass deck 8.44 / below 0.06 / ramp 6.757 |
| LOD via movement | 22.5 m back → all 10 NPCs LOD2 (distances 30.8–39.0 m); 2.25 m forward → 4 NPCs LOD0 (6.1–7.8 m); 0 failures |
| Live input | real `KeyW` keydown captured in play mode → z 44 → 43.48, animation `walk`, camera mode `play` |
| Rendering proof | player visible-vs-hidden diff inside projected box **51,847 px / 83,268 px (62%)**; NPC box diff **7,481 px** |
| Perf (JS only) | controller+bridge+visual+NPC step **0.11 ms**; character pass 12 draw calls / 312,329 tris; SwiftShader 0.38 fps (not device) |

### Evidence screenshots (`evidence/`)

- `01_city_player_npcs.png` — city + v8 player (back view) + 10 NPCs at spawn (Bab Al-Yemen / Souq Al-Milh)
- `01b_characters_hidden.png` / `01c_characters_visible.png` — hidden/visible pair used for the pixel-diff proof
- `02_player_walk.png` — walk clip mid-stride (HUD shows `walk`)
- `03_player_run.png` — run clip
- `04_player_jump_apex.png` — jump apex (+1.118 m above ground)
- `05_collision_wall_stop.png` — stopped against the souk wall (x = 2.55)
- `06_npc_lod2_far.png` — all NPCs at LOD2 from 22.5 m back
- `07_npc_lod0_close.png` — LOD0 close-ups (< 8 m, 4 NPCs)
- `08_orbit_view.png` — orbit camera (yaw ≈ 0.82π) showing the player from the side

## 5. Trial bundle (device, S23 Ultra style)

`SANAA-005-city-integration-touchfix.zip` (the build with the §8 touch-controls fix and the
stick layout) — **37,150,207 B**, 56 files, sha256
`3d97ac81de08ee62351d3b8d0b97af6f6f9bde08e57d042f32e66a3e30549f66`
(workspace copy: `/home/user/agent-state/workspace/sanaa-005/SANAA-005-city-integration-touchfix.zip`;
not committed to git — the branch holds the identical unpacked files). The previous
480e8f9 bundle `SANAA-005-city-integration.zip` (37,147,710 B, sha256 `8bdf3807…770859`,
56 files) stays as delivered in Pachat #1419; the only file that differs in the new one
is `js/sanaa-city-integration.js` (sha256 `9500fcd4…0c6f`).

Contents: `index.html`, `serve.py`, `README-AR.md`, `js/…`, `assets/…` (v8 + 30 NPC GLBs).
Use: unzip → `python3 serve.py` → open `http://<pc-ip>:8000/` on the phone (same Wi-Fi),
or upload the folder to any static HTTPS host. Controls: on-screen ▲▼◀▶, «جري», «قفز»,
drag to orbit (adds `WASD/Shift/Space` on desktop). Install `?perf=1` (e.g.
`http://<ip>:8000/?perf=1`) for the perf panel; the numbers are also at
`window.__perf.get()`.

## 6. Limits / what was not verified here

- **Phone performance not measured**: SwiftShader 0.38 fps at 1280×720 is a CPU
  rasterizer number only. The same bundle is the input for Instinct's perf measurement:
  `?perf=1` panel / `window.__perf.get()` / `window.__SANAA005.getState().fps`. In the
  headless run `window.__perf.get()` reported: first character frame 14,473 ms;
  bridge+controller (`bridgeMs`) mean 0.03 ms / p95 0.2 ms; whole sim step 0.48 ms mean;
  character render pass median 0.8 ms / p95 4.6 ms (first frames up to 3 s in
  SwiftShader); 12 draw calls; 312,329 character triangles; all 32 GLB files (68.2 MB)
  after all LOD levels loaded (22 MB at lazy spawn).
- **No real-device interaction run by me (S23 Ultra)**: the touch controls are verified on
  a 390×844 phone viewport in headless Chrome with touch emulation and real touch events
  (§8: 3/3 elementFromPoint, stick + «جري» + «قفز» press-tested, before/after the landmark
  dock, and under the hosted 1995 px / 342×560 frame geometry); the owner's device session
  was on the hosted build, so this page itself has not run on the phone yet. Performance
  numbers stay SwiftShader numbers (0 fps at 390×844 DPR 2 in headless). The stick is
  directional + turn-rate limited; speed stays walk 4.5 / run 9.0 m/s (closed controller).
- **Character lighting/shadows**: characters use the trial's hemisphere+sun lights
  (ACES), not the city's time-of-day sun; they do not cast into the city shadow map and
  have no contact-shadow decal. Night / clay (maqette) modes do not tint them.
- **Collision world is the recorded box/cylinder AABBs** (2,505): rotated houses are
  over-approximated by their AABB; domes, spheres, trees, market awnings and inner
  details are not obstacles; city traffic and the city's own pedestrians are not
  colliders; our 10 NPCs are visual only (the player can pass through them, though they
  are placed off the centre lane).
- **Overpass ramps** are 8 linear segments per side (piecewise approximation of the
  engine S-curve); the saila channel floor is modelled as a flat −3.6 m surface.
- **Camera**: in play mode the page bridge hides landmark pins and stops auto-orbit;
  the city's explore shortcuts are bypassed. Camera does not auto-rotate behind the
  player (it follows position; yaw is user-controlled by drag), and movement axes follow
  the last camera yaw via `setFacingYaw` (rotating the camera turns the idle character).
- **`SANAA-004` bridge browser-load bug (§3a)** is worked around by the loader; the
  bridge contract file itself is unchanged — recommended for Gemini 2's contract update.
- **Not done / untouched**: `main` (`89ed8e7`), approved bundles (`cd121f1` / `876a5b0`),
  `SANAA-LIFE-REVIEW`, `SANAA-004/`, closed P1.1–P1.4a / SANAA-003 files, no public
  deploy, no Pages, no new commits on other branches.

## 7. Recommendations for the team (Pachat #1413 follow-up)

- **Instinct**: measure on `SANAA-005-city-integration.zip` (same files as the branch);
  expected hot points: city pass (unchanged), NPC LOD1 ≈ 297k visible tris across 10
  characters at spawn, v8 15.6k tris, character pass 12 draw calls; sim step 0.11 ms.
  `?perf=1` panel or `window.__perf.get()` gives last-300-frame mean/p50/p95 samples.
- **Gemini 2**: contract v1.2 — (1) bridge browser load (move the window define outside
  `factory()` or guard the UMD assignment), (2) note that `world.groundHeightAt`
  requires finite `refY`, (3) optional world-data builder helper (boxes/surfaces from
  engine data) so the page patch shrinks to the export only.
- **Instinct**: the hosted build already carries the same layout (#1448/#1453/#1475); the
  repository file is `js/sanaa-city-integration.js` sha256 `9500fcd4…0c6f`. A wrapper that
  embeds the game in a frame can read the perf numbers with
  `postMessage({type:'sanaa005:perf:request'}, '*')` → `{type:'sanaa005:perf', snapshot}` if
  it cannot touch the game frame's `window.__perf` (and the `?perf=1` flag must reach the
  frame's `src`, #1468).
- **Manus 2**: this report + `evidence/city-integration-results.json` + `evidence/touch-pad/`
  + screenshots are the record; branch and commit are in the Pachat reply.

## 8. Touch controls fix (P0 — Pachat #1435, #1440, #1441, #1442, #1453/#1454/#1460)

Owner session (#1431): «أما المرور فالمفاتيح لم تظهر لي كي أحرّكه». Two separate causes
were confirmed and both are fixed in **one file**: `city/js/sanaa-city-integration.js`
(no page HTML change, no asset change, no change to the bridge / closed modules):

1. **Control layer anchored to the document, not the game frame.** `#sanaa005-pad`,
   `#sanaa005-hud` and the `?perf=1` panel were appended to `document.body` with
   `position: fixed`. When the document is taller than the canvas — the hosted wrapper in
   #1433 gave the frame a 1995 px document with a 342×560 canvas — they land at the bottom
   of the document, 700–900 px below the canvas and off-screen (buttons at y 1813 / 1929).
   Fix: a new `#sanaa005-layer` child of the game frame (`#viewport-wrap`) is laid over the
   **canvas box itself** (`layoutHudLayer()` reads the canvas box on install, on `resize`,
   `orientationchange`, `scroll`, by `ResizeObserver` and once a second), and the controls,
   HUD and perf panel are `position: absolute` inside it. The layout no longer depends on
   the document height.
2. **Overlap inside the pad and with the landmark dock** (#1440): `▶` and `قفز` shared the
   grid cell `1 / 3 / 2 / 4`, so `elementFromPoint` at `▶`'s centre returned `قفز`; the
   bottom row (`▼`, `جري`, y 778–830) sat under the landmark dock (y 780–830), and the HUD
   line (y 766–834) was behind it too. The first fix (`ee84cae`) gave the six-button D-pad
   six distinct grid cells and lifted it 70 px above the dock. Then the owner-chosen
   layout arrived (#1453/#1454, confirmed by the owner in #1460/#1465): **left analogue
   stick + «جري/قفز» on the right, no return to the arrows** — the hosted build added the
   same in #1475 (stick relative to the camera, turn rate 12 rad/s). The repository now
   implements that layout:

- `#sanaa005-stick` 128×128 at left 12, bottom 70 (`calc(70px + env(safe-area-inset-bottom))`),
  knob `#sanaa005-stick-knob` 56×56 following the finger (travel 36 px), `pointer-events: auto`,
  `touch-action: none`; dead zone 0.2.
- `#sanaa005-run` («جري») and `#sanaa005-jump` («قفز») 76×76, 8 px apart, right 10, bottom 70.
- Stick → player facing `camYaw + atan2(x, -y)` at most **12 rad/s** (`applyStickFacing`,
  `STICK_TURN_RATE`), moving forward along that facing (walk 4.5 m/s, run 9.0 m/s while
  «جري» is held); stick up = away from the camera, right = the player's right — the same
  axes the keyboard/arrow keys use with `referenceYaw = camera yaw`.
- `#sanaa005-hud` diagnostic line is `display: none` at ≤600 px (the group closed the
  overlap report the same way in #1466: `#sanaa005-hud` hidden on the hosted page).
- The perf panel is placed just below the measured header height (the header wraps to 74 px
  on a phone).
- Each control carries a `data-key` (`stick`, `run`, `jump`); `window.__SANAA005.getState()`
  exposes `stick: {active, x, y, mag}`.

Test: `tests/touch-pad-verify.py` — headless Chrome (SwiftShader), viewport 390×844,
`is_mobile`, `has_touch`, DPR 2, **real touch events through CDP
`Input.dispatchTouchEvent`** (`touchStart`/`touchMove`/`touchEnd`, no synthetic
`PointerEvent`), no scrolling. Evidence: `evidence/touch-pad/touch-pad-results-before.json`
(480e8f9, `--quick`: 15/35 — the 20 failures are the defect, captured with the six-button
D-pad revision of the script) and `touch-pad-results-after.json` (51/51, stick layout),
screenshots `{before,after}-initial.png` (390×844), `…-controls.png` (bottom 300 px),
`…-after-preset.png`, `after-host-sim.png`, `after-perf-panel.png`.

Measured on 390×844:

| Check | Before (480e8f9) | After |
|---|---|---|
| controls anchor | child of `BODY`, `position: fixed` | child of `#viewport-wrap` (`#sanaa005-layer`); layer box == canvas box 390×844 at 0,0 |
| control rects | D-pad 210,662 → 378,830 (under the dock; `▶`/`قفز` same cell) | stick 12,646 → 140,774 (128×128), «جري» 220,698 → 296,774, «قفز» 304,698 → 380,774 (both 76×76) — 70 px above the dock 780–830 |
| `elementFromPoint` at centre | 3/6 (D-pad: `▶`→«قفز», `▼`→preset-btn «السور», `جري`→preset-btn «التحرير») | 3/3 controls return themselves, before **and** after the dock click («السور») |
| hosted geometry: frame 1995 px, canvas 342×560 | pad stays at y 662–830, outside the canvas (0–560) | layer = canvas (48,0 342×560); stick 60,362 → 188,490 inside it; 3/3 hit |
| HUD line | 10,766 → 212,834 behind the dock | hidden at ≤600 px (`display: none`, rect 0×0) |
| stick up (real touch) | n/a | moves −0.225 m in −Z, speed 4.50 m/s |
| stick down / left / right | n/a | +0.225 m in +Z / −0.225 m in X (facing −1.571) / +0.225 m in X (facing +1.571) |
| stick diagonal (up-right) | n/a | +0.159 m X, −0.159 m Z (≈45°, facing 0.785) |
| stick relative to camera (yaw π/2) | n/a | stick up moves +0.225 m in +X (4.50 m/s) |
| knob | n/a | follows the finger 36 px up while held, returns to 0,0 on release; `stick.active` true → false |
| «جري» + stick (two-finger) | n/a | speed 9.00 m/s, «جري» lit while held |
| «قفز» | n/a | y 0.06 → 1.385 m, `grounded:false`, lands back at 0.06 grounded |
| after dock click | n/a | 3/3 hit again; stick up still moves (z 44 → 43.55) |
| `?perf=1` panel | behind the header | 10,94 → 306,193 (header ends 88.3), no overlap with the controls |

Note: the controller (closed SANAA-003 module) takes boolean axes and fixed walk/run speeds,
so the stick sets the direction (angle + turn rate) and the speed stays walk 4.5 / run 9.0
m/s — no partial-speed magnitude.

### `window.__perf` (Instinct's note in #1433)

`window.__perf` is defined in `city/js/sanaa-city-integration.js` on the **game page's own
window** (module top level, right after `window.__SANAA005`), and is a non-null object on
this build before and after ready: keys `version, frames, fps, drawCalls, triangles,
bridgeMsLast, renderMsLast, firstFrameMs, get`. Measured on 390×844: `frames 232`,
`drawCalls 12`, `triangles 346,619`, `firstFrameMs 12,758`, canvas `[780, 1688]`;
`window.__perf.get()` returns the full snapshot (bridge/sim/render mean·p50·p95, assets,
NPC LOD state). So `null` inside the game frame in that session was `null` on the
*wrapper's* window (the numbers came from the wrapper page), or a cross-origin frame where
the wrapper cannot read the game frame's `window.__perf` at all (the later hosted diagnosis
in #1468/#1469: the wrapper did not pass `?perf=1` into the `src` of the frame, so
`#sanaa005-perf` and `window.__perf` were absent inside it — no game defect). New in this
fix: the game frame answers `postMessage({type: 'sanaa005:perf:request'}, '*')` with
`{type: 'sanaa005:perf', snapshot}` (tested), so a wrapper can display the numbers without
same-origin access; the `?perf=1` panel is also inside the game frame.

Re-run after the fix: `python3 SANAA-005/tests/city-integration-verify.py` → **86/86
passed, 0 failed** (evidence refreshed); `python3 SANAA-005/tests/touch-pad-verify.py`
→ **51/51 passed** (before-fix capture: 15/35).

## 9. Compression kit integration (Manus development branch)

Work branch: `manus1/sanaa-005-pressure-controls`, created from
`origin/sanaa-005-city-integration-opencode` at `9e6c997`. The integration stays
inside `SANAA-005/`; `main`, the approved source player, and all 30 source NPC LOD
files remain unchanged. The optimized files are separate copies under
`city/assets/compressed/`, with both delivered kit manifests retained alongside them.

The player path now selects `player-webp2048.glb` (1,985,008 B) while the approved
source remains available and hash-pinned at its original path (9,965,840 B): an
80.08% size reduction. The 30 optimized NPC LODs total 22,424,312 B versus
48,218,648 B for their source counterparts (53.49% smaller). Across the player and
all NPC levels, character assets decrease from 58,184,488 B to 24,409,320 B
(58.05%). At spawn, the player plus ten LOD1 NPCs total 8,238,888 B instead of
23,040,516 B (64.24% smaller). These are file-size comparisons; phone GPU
performance has not been measured here.

`sanaa-city-integration.js` waits for the vendored Three.js r160 `MeshoptDecoder`
and calls `GLTFLoader.setMeshoptDecoder()` before the player and NPC requests. The
existing r160 loader handles `EXT_texture_webp`. The optimized player retains all
26 authored clips; each compressed NPC LOD retains `walk` and `run`. Regression
checks compare all 31 optimized assets against the delivered manifests and verify
the declared glTF extensions, while still checking byte identity of the original
player and 30 NPC assets. The inherited owner-approved analogue stick and
«جري/قفز» controls are unchanged on this branch.

Verification on Chromium 156 / WebGL2 SwiftShader: `python3 SANAA-005/tests/city-integration-verify.py`
→ **94/94 passed, 0 failed**. The page
loaded the player and ten spawn LODs as 11 GLBs / 8,238,888 B; all 30 compressed
NPC levels later parsed with 0 failures, the player kept all 26 clips, and the
page/console error checks were clean. `window.__perf` measured the first character
frame at 27,380 ms and 32 GLB resources / 26,394,328 B after all LODs loaded; the
resource total includes one city-engine GLB in addition to the 31 compressed
character GLBs. These are sandbox SwiftShader timings, not phone GPU measurements.

Final touch-control regression re-run: `python3 SANAA-005/tests/touch-pad-verify.py`
→ **51/51 passed, 0 failed** in 402.5 s (`evidence/touch-pad/touch-pad-results-after.json`).
This is Chromium touch emulation at 390×844 with real CDP touch events, not a physical
phone-device run.
