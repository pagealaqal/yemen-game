# SANAA-005 — city WebGL2 integration (SANAA-004 bridge + v8 player + NPCs)

Development branch `sanaa-005-city-integration-opencode` (off
`sanaa-004-bridge-opencode` @ `1c813e9`). Adds only `SANAA-005/`; `main`,
approved trial bundles, `SANAA-004/`, closed modules and `SANAA-LIFE-REVIEW` are
untouched. Read `REPORT.md` for the wiring description, verification numbers,
evidence and limits.

## Run locally

```sh
cd SANAA-005/city
python3 serve.py        # serves the city page at http://127.0.0.1:8000/
```

Open the printed URL in a WebGL2 browser (Chrome). On a phone on the same Wi-Fi use
the printed LAN URL. Controls: on-screen ▲▼◀▶ / جري / قفز, `WASD`/arrows, `Shift`,
`Space`, drag to orbit, wheel to zoom. Short Arabic instructions: `city/README-AR.md`.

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
means all checks passed (last run: 86/86).

## Layout

- `city/` — the city page (copy of the SANAA-LIFE-REVIEW P0 dev page + wiring
  patches), the SANAA-004 bridge copy + loader, vendored closed modules, player v8
  and 30 NPC LOD GLBs, the integration module (`js/sanaa-city-integration.js`).
- `tests/city-integration-verify.py` — static scope/byte-identity checks + runtime
  verification + rendering pixel proof + evidence.
- `evidence/` — metrics JSON and screenshots (01…08).
- `SHA256SUMS.txt`, `REPORT.md`, `REPORT` sections in `REPORT.md`.

## Trial bundle

`SANAA-005-city-integration.zip` (37,145,984 B, sha256 `b949ce8d…cfc743`) is the
same `city/` folder ready for the S23 Ultra (`python3 serve.py` or static hosting).
