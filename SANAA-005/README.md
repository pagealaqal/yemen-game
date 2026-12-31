# SANAA-005 — city WebGL2 integration (SANAA-004 bridge + v8 player + NPCs)

Work branch `manus1/sanaa-005-pressure-controls` (from
`sanaa-005-city-integration-opencode` @ `9e6c997`). Adds only `SANAA-005/`; `main`,
approved trial bundles, `SANAA-004/`, closed modules and `SANAA-LIFE-REVIEW` are
untouched. Read `REPORT.md` for the wiring description, verification numbers,
evidence and limits.

## Compressed character assets

The city loads the separate optimized player at `city/assets/compressed/player-webp2048.glb`
and the optimized NPC LODs from `city/assets/compressed/npc/`. The approved player and
original NPC GLBs remain unchanged at their original paths. `city/js/sanaa-city-integration.js`
waits for the vendored Three.js r160 `MeshoptDecoder` and calls `GLTFLoader.setMeshoptDecoder()`
before loading; GLTFLoader r160 handles the player's `EXT_texture_webp` textures. The two
delivered kit manifests are kept beside the compressed files for integrity checks.

## Run locally

```sh
cd SANAA-005/city
python3 serve.py        # serves the city page at http://127.0.0.1:8000/
```

Open the printed URL in a WebGL2 browser (Chrome). On a phone on the same Wi-Fi use
the printed LAN URL. Controls: on-screen analogue stick (left) + جري / قفز (right), `WASD`/arrows,
`Shift`, `Space`, drag to orbit, wheel to zoom. Short Arabic instructions: `city/README-AR.md`.

## Performance surface (for Instinct)

Open `index.html?perf=1` for the on-screen perf panel, or read the same numbers from
`window.__perf.get()` (last 300 samples: `bridgeMs`, `simMs`, `renderMs` mean/p50/p95,
`drawCalls`, `triangles`, `assets.glbFiles/glbBytes`, `npcLevelsLoaded`, `firstFrameMs`,
`fps`, `frames`). `window.__perf` also keeps the live fields `frames`, `fps`,
`drawCalls`, `triangles`, `bridgeMsLast`, `renderMsLast`, `firstFrameMs`.

## Verify (headless Chrome, WebGL2/SwiftShader)

```sh
python3 SANAA-005/tests/city-integration-verify.py
```

Writes `evidence/city-integration-results.json` and the evidence PNGs; exit code 0
means all checks passed (latest run: 94/94, including compressed-asset checks).

Touch controls on a phone viewport (390×844, touch emulation, real touch events):

```sh
python3 SANAA-005/tests/touch-pad-verify.py          # after-fix run: 51/51
python3 SANAA-005/tests/touch-pad-verify.py --quick --label before   # layout/hit checks only
```

Writes `evidence/touch-pad/touch-pad-results-<label>.json` and the screenshots; exit
code 0 means all checks passed. Controls (owner-chosen layout): analogue stick on the
left (`#sanaa005-stick`, relative to the camera yaw, turn rate 12 rad/s), «جري» and
«قفز» on the right, all inside a layer anchored to the game frame (`#viewport-wrap`)
over the canvas box and 70 px above the landmark dock; the HUD diagnostic line is
hidden at ≤600 px.

## Layout

- `city/` — the city page (copy of the SANAA-LIFE-REVIEW P0 dev page + wiring
  patches), the SANAA-004 bridge copy + loader, vendored closed modules, original
  and separately optimized player/NPC GLBs, the meshopt decoder, and the integration
  module (`js/sanaa-city-integration.js`).
- `tests/city-integration-verify.py` — static scope/byte-identity checks + runtime
  verification + rendering pixel proof + evidence.
- `tests/touch-pad-verify.py` — 390×844 touch viewport: pad anchoring, elementFromPoint
  at each of the six buttons, real touch presses (move/turn/run/jump), hosted-geometry
  check, `window.__perf` + perf panel layout.
- `evidence/` — metrics JSON and screenshots (01…08); `evidence/touch-pad/` — before/after
  touch-pad results JSON and screenshots.
- `SHA256SUMS.txt`, `REPORT.md`, `REPORT` sections in `REPORT.md`.

## Trial bundle

`SANAA-005-city-integration-touchfix.zip` (37,150,207 B, sha256 `3d97ac81…30549f66`, 56
files) is the same `city/` folder with the touch-controls fix and stick layout (§8 of `REPORT.md`),
ready for the S23 Ultra (`python3 serve.py` or static hosting). The earlier 480e8f9 bundle
`SANAA-005-city-integration.zip` (37,147,710 B, sha256 `8bdf3807…770859`) differs only
in `js/sanaa-city-integration.js` (sha256 `9500fcd4…0c6f`).
