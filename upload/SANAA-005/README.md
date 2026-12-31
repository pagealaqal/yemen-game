# SANAA-005 — city WebGL2 integration (SANAA-004 bridge + v8 player + Yemeni roster + vehicles)

Current development branch: `sanaa-007-roster-cleanup-apk-manus2`, based on `sanaa-006-yemeni-characters-opencode` at `4fe5e84`. The active city roster contains eight single-GLB Yemeni characters. All 20 vehicle GLBs (10 static + 10 animated) are retained under `city/assets/vehicles/`; the 10 animated models supply bodies for the existing live traffic types. The original city traffic simulation controls position, speed and heading. The embedded vehicle clips are root-translation-only and keep wheels fixed, so they are intentionally not played. The former 10-character cartoon cast and 30 LOD files remain in `city/assets/npc/` as inactive sources. Player v8 is unchanged. See `SANAA-007-REPORT.md` for implementation, checksums, evidence and APK limitations, and `city/assets/vehicles/README-VEHICLES.md` for source/model notes.

## Run locally

```sh
cd SANAA-005/city
python3 serve.py        # serves the city page at http://127.0.0.1:8000/
```

Open the printed URL in a WebGL2 browser. On a phone on the same Wi-Fi, use the printed LAN URL. Controls: on-screen analogue stick, جري / قفز, `WASD`/arrows, `Shift`, `Space`, drag to orbit, wheel to zoom. Arabic guide: `city/README-AR.md`. This is a web build; no APK was produced.

## Verification (headless Chromium / SwiftShader)

```sh
node SANAA-006/tests/verify-glb.mjs
python3 SANAA-006/tests/verify-characters.py
python3 SANAA-005/tests/city-integration-verify.py
```

Recorded results: **376/376** character-asset checks, **54/54** character scene/animation checks, and **95/95** city integration checks. The city suite verified WebGL2, the unchanged player, all eight NPCs, loading all ten animated vehicle models, vehicle visibility within live traffic, hide/show pixel evidence, and movement/collision behavior. It reported 145 live imported vehicle instances for that test state. SwiftShader is a software renderer; this is not a phone-GPU performance test. The character test expects `/usr/bin/google-chrome`; in the available environment it was run with `/usr/bin/chromium` through an in-memory executable-path override, without editing the test. See `evidence/city-integration-results.json` and `SANAA-007-REPORT.md`.

## Assets and evidence

- `city/assets/yemeni-roster/` — eight active Yemeni character GLBs.
- `city/assets/vehicles/` — 20 vehicle GLBs, source SHA-256 manifest and mapping notes.
- `city/js/sanaa-vehicle-cast.js` — vehicle asset loader and traffic cast.
- `tests/city-integration-verify.py` — integration assertions and visual pixel proof.
- `evidence/` — results JSON plus roster, vehicle visibility and gameplay screenshots.
- `city/README-AR.md` — Arabic run guide.

The original vehicle archive's audit checked GLB headers and file sizes only; its license is not independently verified here. No Android project/SDK/Gradle tooling is available in this repository/environment, so there is no APK and no claim of installation or phone testing. All changes remain local on the development branch; `main` is untouched and no push was made.
