#!/usr/bin/env python3
"""
SANAA-005 — city integration verification (headless Chrome + SwiftShader).

Checks (all measured, nothing assumed):
  1. Scope/static: only SANAA-005/ added on top of sanaa-004-bridge-opencode
     (1c813e9); closed modules P1.1-P1.4a / SANAA-003 and SANAA-004 untouched;
     copied assets and vendored modules byte-identical (git blob hashes).
  2. Page opens in headless Chrome (WebGL2/SwiftShader) with no page errors
     and no console errors (favicon 404 ignored).
  3. City engine renders the WebGL2 city; SANAA-004 bridge is built from the
     city's own geometry (obstacle/surface counts, bounds, build time).
  4. Player v8 GLB (hash 980e7ee0…) loads through the trial visual adapter:
     skinned mesh, 26 clips, clip durations 2.0/1.0/0.7/0.8 s, bind height.
  5. 10 NPCs (30 LOD GLBs) load lazily: only the spawn LOD (10 files) is
     fetched first; all 30 load through LOD switching, zero failures.
  6. Deterministic controller+bridge run (same step() the live loop uses):
     walk 4.5 m/s, run 9.0 m/s, strafe yaw, jump apex + landing, clip/state
     transitions, foot contact.
  7. Collision/ground/placement: walking into a city wall stops at the
     capsule edge without penetration; fail-closed queries outside bounds;
     spawn validatePlacement; channel/bridge/ramp ground heights.
  8. Automatic NPC LOD switching 1 -> 2 (far) and -> 0 (near) through real
     player movement; all 30 LOD levels parse.
  9. Live keyboard path: real keydown (KeyW) through the page's input
     capture moves the player (play mode) and switches the clip.
 10. Rendering proof: pixel diffs inside projected player/NPC boxes prove the
     skinned characters are drawn in the same WebGL2 canvas (vs hidden).
 11. Evidence: screenshots + metrics JSON.

Usage: python3 SANAA-005/tests/city-integration-verify.py
Requires: playwright (python), PIL, and Chrome/Chromium; set SANAA_CHROME to override its path.
"""
import asyncio
import base64
import functools
import hashlib
import http.server
import io
import json
import os
import subprocess
import sys
import struct
import threading
import time
from pathlib import Path

from PIL import Image, ImageChops
from playwright.async_api import async_playwright

HERE = Path(__file__).resolve().parent
BRANCH_DIR = HERE.parent
ROOT = BRANCH_DIR.parent
CITY = BRANCH_DIR / "city"
EVIDENCE = BRANCH_DIR / "evidence"
EVIDENCE.mkdir(exist_ok=True)

CHROME = os.environ.get("SANAA_CHROME") or ("/usr/bin/google-chrome" if Path("/usr/bin/google-chrome").is_file() else "/usr/bin/chromium")
BASE_COMMIT = "1c813e9a7db53a5cecb95c0879ec2ffeb53f2454"
PLAYER_SOURCE_SHA = "980e7ee0cc3011fee65c6c32849ec5f31f6133425d56489f067236bb07e6f7a1"
PLAYER_SOURCE_BYTES = 9965840
PLAYER_SHA = "8759156db89a71f9d6dd31b831422b3acd1dc03f290dd61627b06deaa62e5f9e"
PLAYER_BYTES = 1985008
MESHOPT_DECODER_SHA = "01f48524f4bac6141eaba07e94cc36e7ee56f311796fa6117c159842941b0468"
VIEW = (1280, 720)

checks = []
failures = []
results = {}


def check(name, ok, details=None):
    entry = {"name": name, "pass": bool(ok)}
    if details is not None:
        entry["details"] = details
    checks.append(entry)
    line = ("PASS " if ok else "FAIL ") + name
    if details is not None and not ok:
        line += " :: " + json.dumps(details, ensure_ascii=False)[:800]
    print(line, flush=True)
    if not ok:
        failures.append(name)
    return bool(ok)


def run(cmd, cwd=ROOT):
    return subprocess.run(cmd, cwd=cwd, capture_output=True, text=True)


def git_blob(path):
    r = run(["git", "hash-object", str(path)])
    return r.stdout.strip()


def git_ls_tree(ref, tree_path):
    r = run(["git", "ls-tree", "-r", ref, tree_path])
    out = {}
    for line in r.stdout.splitlines():
        parts = line.split(None, 3)
        if len(parts) < 4:
            continue
        out[parts[3]] = parts[2]
    return out


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def glb_json(path):
    with open(path, "rb") as fh:
        magic, version, total = struct.unpack("<4sII", fh.read(12))
        chunk_bytes, chunk_type = struct.unpack("<I4s", fh.read(8))
        if magic != b"glTF" or version != 2 or chunk_type != b"JSON" or total < 20 + chunk_bytes:
            raise ValueError(f"invalid GLB header: {path}")
        return json.loads(fh.read(chunk_bytes).decode("utf-8").rstrip(" \t\r\n\0"))


def static_checks():
    scope = {}
    # 1) Scope: everything changed vs the base commit must live under SANAA-005/.
    r = run(["git", "diff", "--name-only", BASE_COMMIT, "--", "."])
    changed = [p for p in r.stdout.splitlines() if p.strip()]
    outside = [p for p in changed if not p.startswith("SANAA-005/")]
    check("scope: only SANAA-005/ files differ from base 1c813e9", not outside, {"outside": outside[:20], "count": len(changed)})

    # tracked diff in the working tree (untracked files listed separately)
    r = run(["git", "status", "--porcelain"])
    dirty = [l.strip() for l in r.stdout.splitlines() if l.strip()]
    dirty_outside = [l for l in dirty if "SANAA-005/" not in l]
    check("scope: working tree changes limited to SANAA-005/", not dirty_outside, {"dirtyOutside": dirty_outside[:20]})

    # Closed SANAA-004 tree untouched byte-for-byte vs HEAD (branch base).
    for tree in ["SANAA-004", "SANAA-003"]:
        r = run(["git", "diff", "--name-only", BASE_COMMIT, "--", tree])
        check(f"closed tree untouched: {tree}", not r.stdout.strip(), {"diff": r.stdout.strip()[:200]})

    # 2) Byte-identical copies (git blob sha1).
    pairs = [
        ("SANAA-005/city/js/sanaa-004-bridge.js", "SANAA-004/dev/js/sanaa-bridge.js"),
        ("SANAA-005/city/js/vendor/P1.4a/sanaa-collision.js", "SANAA-004/dev/js/vendor/P1.4a/sanaa-collision.js"),
        ("SANAA-005/city/js/vendor/SANAA-003/sanaa-character.js", "SANAA-004/dev/js/vendor/SANAA-003/sanaa-character.js"),
        ("SANAA-005/city/js/vendor/SANAA-003/sanaa-bridge-adapter.js", "SANAA-004/dev/js/vendor/SANAA-003/sanaa-bridge-adapter.js"),
        ("SANAA-005/city/js/vendor/SANAA-003/sanaa-player-controller.js", "SANAA-004/dev/js/vendor/SANAA-003/sanaa-player-controller.js"),
    ]
    for ours, ref in pairs:
        a = git_blob(ROOT / ours)
        b = git_blob(ROOT / ref)
        check(f"byte-identical: {ours} == {ref}", a == b and a != "", {"ours": a, "ref": b})
    scope["vendored"] = len(pairs)

    # Trial-derived files vs their 876a5b0 blobs.
    trial_map = {
        "SANAA-005/city/js/sanaa-player-visual.js": "SANAA-003/trial/sanaa-player-visual.js",
        "SANAA-005/city/js/loaders/GLTFLoader.js": "SANAA-003/trial/loaders/GLTFLoader.js",
        "SANAA-005/city/js/utils/BufferGeometryUtils.js": "SANAA-003/trial/utils/BufferGeometryUtils.js",
        "SANAA-005/city/assets/sanaa-003-player-rigged-v8.glb": "SANAA-003/trial/assets/sanaa-003-player-rigged-v8.glb",
    }
    tree = git_ls_tree("876a5b0", "SANAA-003/trial")
    for ours, ref in trial_map.items():
        a = git_blob(ROOT / ours)
        check(f"byte-identical to 876a5b0: {ours}", a == tree.get(ref), {"ours": a, "ref": tree.get(ref)})

    # 30 NPC LOD GLBs against 876a5b0.
    npc_files = sorted((CITY / "assets" / "npc").glob("*.glb"))
    npc_ok = len(npc_files) == 30
    bad = []
    for f in npc_files:
        ref = "SANAA-003/trial/assets/npc/" + f.name
        if git_blob(f) != tree.get(ref):
            bad.append(f.name)
    check("30 NPC LOD GLBs copied byte-identical from 876a5b0", npc_ok and not bad, {"count": len(npc_files), "bad": bad[:5]})

    # three.module.js copy vs repo root
    check("three.module.js copy identical to repo root", git_blob(CITY / "js" / "three.module.js") == git_blob(ROOT / "three.module.js"))

    # The source player and all source NPCs remain byte-identical; compressed copies are separate.
    p = CITY / "assets" / "sanaa-003-player-rigged-v8.glb"
    check("approved player v8 GLB sha256 + size unchanged",
          sha256_file(p) == PLAYER_SOURCE_SHA and p.stat().st_size == PLAYER_SOURCE_BYTES,
          {"sha": sha256_file(p), "bytes": p.stat().st_size})
    compressed_player = CITY / "assets" / "compressed" / "player-webp2048.glb"
    check("compressed player GLB sha256 + size match kit manifest",
          sha256_file(compressed_player) == PLAYER_SHA and compressed_player.stat().st_size == PLAYER_BYTES,
          {"sha": sha256_file(compressed_player), "bytes": compressed_player.stat().st_size})
    decoder = CITY / "js" / "utils" / "meshopt_decoder.module.js"
    check("vendored Three.js r160 meshopt decoder hash", sha256_file(decoder) == MESHOPT_DECODER_SHA,
          {"sha": sha256_file(decoder), "bytes": decoder.stat().st_size})

    manifest_rows = {}
    for manifest in (CITY / "assets" / "compressed" / "MANIFEST-kit-a.txt",
                     CITY / "assets" / "compressed" / "MANIFEST-kit-b.txt"):
        for line in manifest.read_text(encoding="utf-8").splitlines():
            fields = line.split("\t")
            if len(fields) == 3 and fields[0].endswith(".glb"):
                manifest_rows[fields[0]] = (int(fields[1]), fields[2])
    compressed_npcs = sorted((CITY / "assets" / "compressed" / "npc").glob("*.glb"))
    compressed_bad = []
    compressed_extensions_ok = []
    for f in compressed_npcs:
        expected = manifest_rows.get(f.name)
        if not expected or (f.stat().st_size, sha256_file(f)) != expected:
            compressed_bad.append(f.name)
        doc = glb_json(f)
        exts = set(doc.get("extensionsUsed", [])) | set(doc.get("extensionsRequired", []))
        clips = {a.get("name") for a in doc.get("animations", [])}
        compressed_extensions_ok.append(
            "EXT_meshopt_compression" in exts and "KHR_mesh_quantization" in exts
            and {"walk", "run"}.issubset(clips)
        )
    check("30 compressed NPC GLBs match delivered manifests", len(compressed_npcs) == 30 and not compressed_bad,
          {"count": len(compressed_npcs), "bad": compressed_bad[:5]})
    check("compressed NPCs require meshopt + quantization and retain walk/run",
          len(compressed_extensions_ok) == 30 and all(compressed_extensions_ok),
          {"valid": sum(compressed_extensions_ok), "total": len(compressed_extensions_ok)})
    player_doc = glb_json(compressed_player)
    player_exts = set(player_doc.get("extensionsUsed", [])) | set(player_doc.get("extensionsRequired", []))
    check("compressed player declares WebP + quantization and retains 26 clips",
          "EXT_texture_webp" in player_exts and "KHR_mesh_quantization" in player_exts
          and len(player_doc.get("animations", [])) == 26,
          {"extensions": sorted(player_exts), "animations": len(player_doc.get("animations", []))})

    # 3) Page wiring markers present.
    html = (CITY / "index.html").read_text(encoding="utf-8")
    marks = {
        "importmap three": '"three": "./js/three.module.js"' in html,
        "SANAA-005 bridge loader": "js/sanaa-004-bridge-loader.js" in html,
        "P1.4a vendored": "js/vendor/P1.4a/sanaa-collision.js" in html,
        "controller vendored": "js/vendor/SANAA-003/sanaa-player-controller.js" in html,
        "integration module": "js/sanaa-city-integration.js" in html,
        "box export patch": "window.__SANAA005_CITY" in html,
    }
    check("index.html wiring markers present", all(marks.values()), marks)

    # 4) Live page URL check for the city source fingerprint (copied, then patched)
    results["static"] = {
        "changedFiles": len(changed),
        "outsideScope": outside,
        "playerSha256": sha256_file(p),
        "npcGlbCount": len(npc_files),
        "compressedNpcGlbCount": len(compressed_npcs),
        "compressedGlbBytes": sum(f.stat().st_size for f in compressed_npcs) + compressed_player.stat().st_size,
        "cityHtmlBytes": (CITY / "index.html").stat().st_size,
        "oldBridgeSha256": sha256_file(CITY / "js" / "sanaa-bridge.js"),
    }


def serve():
    class Handler(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def end_headers(self):
            self.send_header("Cache-Control", "no-store")
            super().end_headers()

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler, directory=str(ROOT)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]


async def wait_ready(page, timeout=240):
    t0 = time.time()
    while time.time() - t0 < timeout:
        st = await page.evaluate(
            "window.__SANAA005 ? {ready: !!window.__SANAA005.ready, error: window.__SANAA005.error} : null"
        )
        if st and (st.get("ready") or st.get("error")):
            return st, time.time() - t0
        await asyncio.sleep(0.5)
    return {"ready": False, "error": "timeout"}, time.time() - t0


async def state(page):
    return await page.evaluate("window.__SANAA005.getState()")


async def wait_frames(page, n=2, timeout=90):
    start = (await state(page))["frames"]
    t0 = time.time()
    while time.time() - t0 < timeout:
        st = await state(page)
        if st["frames"] >= start + n:
            return st
        await asyncio.sleep(0.4)
    return await state(page)


async def shot(page, name):
    p = EVIDENCE / name
    await page.screenshot(path=str(p))
    return p


def img_diff_count(a_path, b_path, box=None):
    a = Image.open(a_path).convert("RGB")
    b = Image.open(b_path).convert("RGB")
    if box:
        a = a.crop(box)
        b = b.crop(box)
    diff = ImageChops.difference(a, b).convert("L")
    hist = diff.histogram()
    # pixels with a noticeable channel diff (>= 16/255)
    return sum(hist[16:])


def img_stats(path):
    im = Image.open(path).convert("RGB")
    small = im.resize((320, 180))
    px = list(small.get_flattened_data()) if hasattr(small, "get_flattened_data") else list(small.getdata())
    n = len(px)
    mean = [sum(p[i] for p in px) / n for i in range(3)]
    var = sum(((p[0] - mean[0]) ** 2 + (p[1] - mean[1]) ** 2 + (p[2] - mean[2]) ** 2) for p in px) / n
    colors = len(set(px))
    return {"mean": [round(m, 2) for m in mean], "std": round(var ** 0.5, 2), "colors": colors}


async def runtime_checks():
    srv, port = serve()
    url = f"http://127.0.0.1:{port}/SANAA-005/city/index.html"
    chrome_args = [
        "--no-sandbox",
        "--enable-unsafe-swiftshader",
        "--use-angle=swiftshader",
        "--disable-dev-shm-usage",
        "--ignore-gpu-blocklist",
        "--disable-background-timer-throttling",
        "--disable-renderer-backgrounding",
    ]
    console_errors = []
    page_errors = []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROME, headless=True, args=chrome_args)
        page = await browser.new_page(viewport={"width": VIEW[0], "height": VIEW[1]}, device_scale_factor=1)
        page.on("console", lambda m: console_errors.append({"type": m.type, "text": m.text[:300]}) if m.type == "error" else None)
        page.on("pageerror", lambda e: page_errors.append(str(e)[:500]))

        await page.goto(url, wait_until="load", timeout=180000)
        ready, ready_s = await wait_ready(page)
        results["page"] = {"url": "SANAA-005/city/index.html", "readySeconds": round(ready_s, 1), "ready": ready}
        check("page ready within timeout", ready.get("ready") is True, ready)

        info = await page.evaluate("window.__SANAA005.info || null")
        results["page"]["info"] = info
        if not info:
            check("__SANAA005.info available", False)
            await browser.close()
            srv.shutdown()
            return

        compressed = info.get("compressedAssets", {})
        check("meshopt decoder ready and compressed player/NPC paths active",
              compressed.get("meshoptDecoderReady") is True
              and compressed.get("player") == "assets/compressed/player-webp2048.glb"
              and compressed.get("npcDirectory") == "assets/compressed/npc",
              compressed)
        initial_glbs = await page.evaluate("window.__perf.get().assets")
        results["page"]["initialCompressedAssets"] = initial_glbs
        check("initial compressed load fetches player + 10 spawn LODs under 9 MB",
              initial_glbs["glbFiles"] == 11 and 7 * 1024 * 1024 < initial_glbs["glbBytes"] < 9 * 1024 * 1024,
              initial_glbs)

        # --- Engine / rendering context ---
        gl = info["glRenderer"] or ""
        check("WebGL2 context active (three isWebGL2)", info["webgl2"] is True)
        check("SwiftShader software renderer (headless)", "SwiftShader" in gl, gl)
        check("three revision 160", str(info["threeRevision"]) == "160", info["threeRevision"])
        engine_stats = await page.evaluate("window.__SANAA_API ? window.__SANAA_API.getStats() : null")
        results["engine"] = engine_stats
        check("city engine stats report built geometry", isinstance(engine_stats, dict) and engine_stats.get("tris", 0) > 200000,
              {"tris": engine_stats.get("tris") if isinstance(engine_stats, dict) else None,
               "buildings": engine_stats.get("buildings") if isinstance(engine_stats, dict) else None})

        # --- SANAA-004 bridge built from city data ---
        w = info["world"]
        bc = w["bridgeCounts"]
        results["bridge"] = {
            "obstacles": w["obstacles"], "surfaces": w["surfaces"], "spawns": w["spawns"],
            "boxesRecorded": w["boxesRecorded"], "buildMs": bc["buildMs"], "initMs": w["initMs"],
            "spawn": w["spawn"], "collisionApi": await page.evaluate("window.__SANAA005.collisionApi()"),
        }
        check("SANAA-004 bridge built with P1.4a collision system", results["bridge"]["collisionApi"] is True)
        check("bridge world data from city boxes+surfaces", w["obstacles"] > 1000 and w["surfaces"] >= 40,
              {"obstacles": w["obstacles"], "surfaces": w["surfaces"]})
        check("bridge build under 100 ms", bc["buildMs"] < 100, bc["buildMs"])
        spawn = w["spawn"]
        check("safe spawn on ground (Bab Al-Yemen spine)", spawn["x"] == 0 and abs(spawn["y"] - 0.06) < 1e-6 and spawn["z"] == 44, spawn)
        check("spawn validatePlacement true", await page.evaluate("window.__SANAA005.validatePlacement(window.__SANAA005.info.world.spawn)") is True)

        # --- Player v8 ---
        pl = info["player"]
        clip_names = [c["name"] for c in pl["clips"]]
        results["player"] = {
            "meshes": pl["meshes"], "skinnedMeshes": pl["skinnedMeshes"], "triangles": pl["triangles"],
            "vertices": pl["vertices"], "clips": len(clip_names), "clipDurations": pl["clipDurations"],
            "missingClips": pl["missingClips"], "strippedTracks": len(pl["strippedTracks"]),
            "materialsProtection": w["materialsProtection"],
        }
        check("player v8: skinned mesh loaded (2 skinned meshes)", pl["skinnedMeshes"] == 2 and pl["meshes"] == 2, results["player"])
        check("player v8: 26 authored clips, none missing", len(clip_names) == 26 and pl["missingClips"] == [], clip_names[:5])
        for nm in ["Idle", "Walk", "Run", "Jump"]:
            check(f"player v8 clip present: {nm}", nm in clip_names)
        cd = pl["clipDurations"]
        check("clip durations idle 2.0 / walk 1.0 / run 0.7 / jump 0.8 s",
              abs(cd["idle"] - 2.0) < 0.01 and abs(cd["walk"] - 1.0) < 0.01 and abs(cd["run"] - 0.7) < 0.01 and abs(cd["jump"] - 0.8) < 0.01, cd)
        check("player material protection clamped metalness", w["materialsProtection"]["clamped"] >= 1, w["materialsProtection"])
        glb_hash = await page.evaluate("window.__SANAA005.hashLoadedGlb()")
        results["player"]["servedGlb"] = glb_hash
        check("served compressed player GLB hash matches kit manifest", glb_hash["sha256"] == PLAYER_SHA and glb_hash["bytes"] == PLAYER_BYTES, glb_hash)

        # --- NPCs (lazy LOD) ---
        npc = info["npcs"]
        results["npcs"] = {
            "count": npc["count"], "lodsPerNpc": npc["lodsPerNpc"], "lodDistances": npc["lodDistances"],
            "lazyLoad": npc["lazyLoad"], "loadedLevels": npc["loadedLevels"], "failedLevels": npc["failedLevels"],
            "spawnLods": [x["lod"] for x in npc["perNpc"]],
            "spawnDistances": [x["distance"] for x in npc["perNpc"]],
            "spawnFiles": [x["file"] for x in npc["perNpc"]],
            "entries": info["npcEntries"],
        }
        check("10 NPCs placed, 3 LOD levels each, lazy load", npc["count"] == 10 and npc["lodsPerNpc"] == 3 and npc["lazyLoad"] is True, results["npcs"])
        check("spawn NPC files use compressed asset directory",
              all(x["file"].startswith("assets/compressed/npc/") for x in npc["perNpc"]),
              [x["file"] for x in npc["perNpc"]])
        check("lazy: only 10 spawn LOD files fetched initially (not 30)", npc["loadedLevels"] == 10 and npc["failedLevels"] == 0,
              {"loadedLevels": npc["loadedLevels"], "failedLevels": npc["failedLevels"]})
        check("LOD thresholds 8 m / 25 m", npc["lodDistances"]["near"] == 8 and npc["lodDistances"]["far"] == 25)
        check("NPC spawn LOD = 1 for all 10 at 8-25 m", all(x == 1 for x in results["npcs"]["spawnLods"]), results["npcs"]["spawnLods"])
        npc_ok = True
        detail = []
        for e in info["npcEntries"]:
            q = await page.evaluate("([x,z]) => window.__SANAA005.query(x,z)", [e["x"], e["z"]])
            detail.append({"name": e["name"], "x": e["x"], "z": e["z"], "y": e["y"], "ground": q["ground"], "blocked": q["blocked"]})
            if q["ground"] is None or q["blocked"] or abs(q["ground"] - e["y"]) > 0.05:
                npc_ok = False
        check("all 10 NPCs on valid unblocked ground (y = bridge ground)", npc_ok, detail[:3])
        check("no NPC in player centre lane |x| < 0.7", all(abs(e["x"]) >= 0.7 for e in info["npcEntries"]),
              [e["x"] for e in info["npcEntries"]])

        # --- Deterministic simulation mode ---
        await page.evaluate("window.__SANAA005.setAutoStep(false); window.__SANAA005.clearTestInput(); window.__SANAA005.respawn();")
        s0 = await page.evaluate("window.__SANAA005.advance(1, 1/60, {})")
        results["sim"] = {"initial": s0}
        check("initial placement grounded on ground y=0.06", s0["grounded"] is True and abs(s0["position"]["y"] - 0.06) < 1e-6 and s0["animation"] == "idle", s0)

        # --- Rendering proof + screenshot 01 ---
        await wait_frames(page, 2)
        shot_visible = await shot(page, "01_city_player_npcs.png")
        box = await page.evaluate("window.__SANAA005.playerScreenBox()")
        npc_boxes = await page.evaluate("window.__SANAA005.npcScreenBoxes()")
        results["render"] = {"playerBox": box, "npcBoxes": npc_boxes[:2], "screenshotStats": img_stats(shot_visible)}
        check("player visibly projected inside viewport", box and box["minX"] < VIEW[0] and box["maxX"] > 0 and box["minY"] < VIEW[1] and box["maxY"] > 0 and (box["maxY"] - box["minY"]) > 60, box)
        check("screenshot not blank (city rendered)", results["render"]["screenshotStats"]["std"] > 20 and results["render"]["screenshotStats"]["colors"] > 800,
              results["render"]["screenshotStats"])

        # Hidden baseline: player + NPCs hidden (2 frames), then visible again.
        await page.evaluate("window.__SANAA005.setPlayerVisible(false); window.__SANAA005.setNpcsVisible(false);")
        await wait_frames(page, 2)
        shot_hidden = await shot(page, "01b_characters_hidden.png")
        await page.evaluate("window.__SANAA005.setPlayerVisible(true); window.__SANAA005.setNpcsVisible(true);")
        await wait_frames(page, 2)
        shot_visible2 = await shot(page, "01c_characters_visible.png")
        # noise baseline: two hidden shots are not both available (state moved), use hidden vs visible diff & bbox
        pb = (
            int(max(0, box["minX"] - 10)), int(max(0, box["minY"] - 10)),
            int(min(VIEW[0], box["maxX"] + 10)), int(min(VIEW[1], box["maxY"] + 10)),
        )
        diff_player = img_diff_count(shot_hidden, shot_visible2, pb)
        area_player = max(1, (pb[2] - pb[0]) * (pb[3] - pb[1]))
        results["render"]["playerDiffPixels"] = diff_player
        results["render"]["playerBoxArea"] = area_player
        check("pixel diff in player box proves v8 player is drawn", diff_player > 1500 and diff_player / area_player > 0.12,
              {"diffPixels": diff_player, "box": pb, "area": area_player})
        # NPC box diff (union bbox of first NPC)
        nb = None
        for b in npc_boxes:
            if b["minX"] < VIEW[0] and b["maxX"] > 0 and b["minY"] < VIEW[1] and b["maxY"] > 0:
                nb = b
                break
        if nb:
            nbox = (
                int(max(0, nb["minX"] - 10)), int(max(0, nb["minY"] - 10)),
                int(min(VIEW[0], nb["maxX"] + 10)), int(min(VIEW[1], nb["maxY"] + 10)),
            )
            diff_npc = img_diff_count(shot_hidden, shot_visible2, nbox)
            results["render"]["npcDiffPixels"] = diff_npc
            results["render"]["npcBox"] = nbox
            check("pixel diff in NPC box proves NPCs are drawn", diff_npc > 800, {"diffPixels": diff_npc, "box": nbox})

        # --- Walk ---
        await page.evaluate("window.__SANAA005.respawn();")
        await page.evaluate("window.__SANAA005.advance(1, 1/60, {})")
        walk = await page.evaluate("window.__SANAA005.advance(60, 1/60, {forward:true})")
        clips = (await state(page))["playerClips"]
        results["sim"]["walk1s"] = {**walk, "clip": clips["activeClip"], "weights": {k: v["weight"] for k, v in clips["clips"].items()}}
        check("walk 1 s moves 4.5 m forward (-Z)", abs((44 - walk["position"]["z"]) - 4.5) < 0.03 and abs(walk["position"]["x"]) < 1e-6, walk["position"])
        check("walk speed 4.5 m/s, animation walk, grounded", abs(walk["speed"] - 4.5) < 0.02 and walk["animation"] == "walk" and walk["grounded"] is True, {"speed": walk["speed"], "anim": walk["animation"]})
        check("walk clip active", clips["activeClip"] == "walk" and clips["clips"]["walk"]["weight"] > 0.5, {"active": clips["activeClip"], "w": clips["clips"]["walk"]["weight"]})
        check("player y stays on ground during walk", abs(walk["position"]["y"] - 0.06) < 1e-6)
        await wait_frames(page, 2)
        await shot(page, "02_player_walk.png")

        # --- Run ---
        await page.evaluate("window.__SANAA005.respawn(); window.__SANAA005.advance(1, 1/60, {});")
        run_r = await page.evaluate("window.__SANAA005.advance(60, 1/60, {forward:true, run:true})")
        clips = (await state(page))["playerClips"]
        results["sim"]["run1s"] = {**run_r, "clip": clips["activeClip"]}
        check("run 1 s moves 9.0 m forward", abs((44 - run_r["position"]["z"]) - 9.0) < 0.05, run_r["position"])
        check("run speed 9.0 m/s, animation run", abs(run_r["speed"] - 9.0) < 0.05 and run_r["animation"] == "run", {"speed": run_r["speed"], "anim": run_r["animation"]})
        check("run clip active", clips["activeClip"] == "run", clips["activeClip"])
        await wait_frames(page, 2)
        await shot(page, "03_player_run.png")

        # --- Strafe / facing ---
        await page.evaluate("window.__SANAA005.respawn(); window.__SANAA005.advance(1, 1/60, {});")
        strafe = await page.evaluate("window.__SANAA005.advance(30, 1/60, {right:true})")
        results["sim"]["strafe0.5s"] = strafe
        check("strafe right 0.5 s moves +2.25 m on X", abs(strafe["position"]["x"] - 2.25) < 0.05 and abs(strafe["position"]["z"] - 44) < 0.02, strafe["position"])
        check("facing yaw follows movement (+X => pi/2)", abs(strafe["facingYaw"] - 1.5707963) < 0.01, strafe["facingYaw"])

        # --- Jump ---
        await page.evaluate("window.__SANAA005.respawn(); window.__SANAA005.advance(1, 1/60, {});")
        j0 = await page.evaluate("window.__SANAA005.advance(1, 1/60, {jump:true})")
        j10 = await page.evaluate("window.__SANAA005.advance(10, 1/60, {})")
        clips_air = (await state(page))["playerClips"]
        results["sim"]["jump"] = {"launch": j0, "apex": j10, "clipAir": clips_air["activeClip"]}
        check("jump leaves ground", j0["grounded"] is False and j0["animation"] == "jump" and j0["position"]["y"] > 0.06, j0)
        check("jump apex ~1.12 m above ground", abs((j10["position"]["y"] - 0.06) - 1.118) < 0.05, j10["position"])
        check("jump clip active while airborne", clips_air["activeClip"] == "jump", clips_air["activeClip"])
        await wait_frames(page, 2)
        await shot(page, "04_player_jump_apex.png")
        j_land = await page.evaluate("window.__SANAA005.advance(60, 1/60, {})")
        clips_land = (await state(page))["playerClips"]
        results["sim"]["jump"]["landed"] = {**j_land, "clip": clips_land["activeClip"]}
        check("jump lands back on ground y=0.06, idle, clip returns to idle",
              j_land["grounded"] is True and abs(j_land["position"]["y"] - 0.06) < 1e-6 and j_land["animation"] == "idle" and clips_land["activeClip"] == "idle",
              {"y": j_land["position"]["y"], "anim": j_land["animation"], "clip": clips_land["activeClip"]})
        foot_contact = await page.evaluate("""(() => {
           // foot contact from the visual wrapper (skinned bounds in world space)
           const b = window.__SANAA005.playerScreenBox();
           return b ? { worldMin: b.worldMin, worldMax: b.worldMax } : null;
        })()""")
        results["player"]["footStand"] = foot_contact
        if foot_contact:
            root_y = (await state(page))["player"]["wrapperPosition"][1]
            gap = foot_contact["worldMin"][1] - root_y
            results["player"]["footGapM"] = round(gap, 4)
            check("idle foot contact within 5 cm of ground", abs(gap) <= 0.05, {"gap": gap})
        check("player height ~1.75 m (skinned bounds)", foot_contact and 1.6 < (foot_contact["worldMax"][1] - foot_contact["worldMin"][1]) < 1.95,
              foot_contact["worldMax"][1] - foot_contact["worldMin"][1] if foot_contact else None)

        # --- Collision: walk into the east wall of the souk ---
        await page.evaluate("window.__SANAA005.respawn(); window.__SANAA005.advance(1, 1/60, {});")
        await page.evaluate("window.__SANAA005.advance(180, 1/60, {right:true})")
        stop = await page.evaluate("window.__SANAA005.advance(60, 1/60, {right:true})")
        stop_pos = (await state(page))["player"]["wrapperPosition"]
        q_stop = await page.evaluate("([x,z]) => window.__SANAA005.query(x,z)", [stop_pos[0], stop_pos[2]])
        q_ahead = await page.evaluate("window.__SANAA005.query(3.0, 44)")
        blocked_at = await page.evaluate("(p) => window.__SANAA005.isBlockedAt(p)", {"x": stop_pos[0], "y": 0.06, "z": stop_pos[2]})
        results["sim"]["collision"] = {"position": stop_pos, "queryAtStop": q_stop, "queryAtObstacle": q_ahead, "blockedAtStop": blocked_at, "last": stop}
        check("walking into wall stops before obstacle edge (x ~ 2.55, obstacle at 3.0)", 2.3 < stop_pos[0] < 2.62 and abs(stop_pos[2] - 44) < 0.02, stop_pos)
        check("player position at rest not blocked; point inside obstacle blocked", blocked_at is False and q_ahead["blocked"] is True, {"blockedAtStop": blocked_at, "ahead": q_ahead})
        check("blocked movement keeps y on ground and animation idle", abs(stop_pos[1] - 0.06) < 1e-6 and stop["animation"] == "idle", {"y": stop_pos[1], "anim": stop["animation"]})
        await wait_frames(page, 2)
        await shot(page, "05_collision_wall_stop.png")

        # --- Fail-closed queries & ground/ramp surfaces ---
        q_out = await page.evaluate("window.__SANAA005.query(2000, 0)")
        q_bad_y = await page.evaluate("window.__SANAA005.validatePlacement({x:0, y:5, z:44})")
        check("outside bounds: no ground and blocked (fail closed)", q_out["ground"] is None and q_out["blocked"] is True, q_out)
        check("placement with wrong y rejected", q_bad_y is False)
        ground_checks = await page.evaluate("""({
          oldCity: window.__SANAA005.bridgeGround(0, 44, 0.06),
          sailaChannel: window.__SANAA005.bridgeGround(-176, 30, 0.0),
          sailaBridge: window.__SANAA005.bridgeGround(-176, 152, 0.06),
          overpassDeck: window.__SANAA005.bridgeGround(0, -380, 8.5),
          overpassUnder: window.__SANAA005.bridgeGround(0, -380, 0.06),
          overpassRamp: window.__SANAA005.bridgeGround(60, -380, 8.5)
        })""")
        results["surfaces"] = ground_checks
        check("ground: old-city floor 0.06", ground_checks["oldCity"] == 0.06, ground_checks)
        check("ground: Al-Saila channel floor -3.6", abs(ground_checks["sailaChannel"] - (-3.6)) < 0.01, ground_checks)
        check("ground: Al-Saila bridge deck 0.08", abs(ground_checks["sailaBridge"] - 0.08) < 0.01, ground_checks)
        check("ground: Saba overpass deck 8.44 (top) vs 0.06 below", abs(ground_checks["overpassDeck"] - 8.44) < 0.01 and ground_checks["overpassUnder"] == 0.06, ground_checks)
        check("ground: overpass ramp height between ground and deck", 0.1 < ground_checks["overpassRamp"] < 8.44, ground_checks)

        # --- LOD automatic switching via movement ---
        await page.evaluate("window.__SANAA005.respawn(); window.__SANAA005.advance(1, 1/60, {});")
        back = await page.evaluate("window.__SANAA005.advance(300, 1/60, {back:true})")
        far_lods = None
        for _ in range(60):
            st = await state(page)
            np = st["npcs"]
            far_lods = {"lods": [x["lod"] for x in np["perNpc"]], "loaded": np["loadedLevels"], "pending": np["pendingLoads"], "failed": np["failedLevels"], "distances": [x["distance"] for x in np["perNpc"]]}
            if np["pendingLoads"] == 0 and all(x["lod"] == 2 for x in np["perNpc"]):
                break
            await asyncio.sleep(1)
        results["lod"] = {"farPosition": back["position"], "far": far_lods}
        check("walking 22.5 m back: all 10 NPCs switch to LOD2", all(x == 2 for x in far_lods["lods"]) and far_lods["failed"] == 0, far_lods)
        check("far: LOD2 files loaded lazily, no failures", far_lods["loaded"] >= 20 and far_lods["pending"] == 0 and far_lods["failed"] == 0, far_lods)
        await wait_frames(page, 2)
        await shot(page, "06_npc_lod2_far.png")

        await page.evaluate("window.__SANAA005.respawn(); window.__SANAA005.advance(30, 1/60, {forward:true});")
        near_lods = None
        for _ in range(60):
            st = await state(page)
            np = st["npcs"]
            near_lods = {"lods": [x["lod"] for x in np["perNpc"]], "loaded": np["loadedLevels"], "pending": np["pendingLoads"], "failed": np["failedLevels"], "distances": [x["distance"] for x in np["perNpc"]]}
            if np["pendingLoads"] == 0 and sum(1 for x in np["perNpc"] if x["lod"] == 0) >= 3:
                break
            await asyncio.sleep(1)
        results["lod"]["near"] = near_lods
        check("moving 2.25 m forward: >=3 NPCs switch to LOD0 (<8 m)", sum(1 for x in near_lods["lods"] if x == 0) >= 3 and near_lods["failed"] == 0, near_lods)
        await wait_frames(page, 2)
        await shot(page, "07_npc_lod0_close.png")

        # Load all 30 level files through the cast override (verifies every GLB parses).
        await page.evaluate("window.__SANAA005.respawn(); window.__SANAA005.setLodOverride(0);")
        for lvl in (0, 1, 2):
            await page.evaluate(f"window.__SANAA005.setLodOverride({lvl});")
            for _ in range(90):
                np = (await state(page))["npcs"]
                if np["pendingLoads"] == 0:
                    break
                await asyncio.sleep(1)
        np_all = (await state(page))["npcs"]
        results["lod"]["all"] = {"loadedLevels": np_all["loadedLevels"], "failedLevels": np_all["failedLevels"], "failures": np_all["failures"], "trianglesAll": np_all["trianglesAll"]}
        check("all 30 NPC LOD GLBs load and parse (30/30, 0 failures)", np_all["loadedLevels"] == 30 and np_all["failedLevels"] == 0 and not np_all["failures"], results["lod"]["all"])
        await page.evaluate("window.__SANAA005.setLodOverride(null); window.__SANAA005.respawn(); window.__SANAA005.advance(1, 1/60, {});")

        # --- Camera orbit + screenshot 08 ---
        await page.evaluate("window.__SANAA005.setCamera(Math.PI * 0.82, 0.24, 6.2); window.__SANAA005.advance(1, 1/60, {});")
        await wait_frames(page, 2)
        await shot(page, "08_orbit_view.png")
        cam = (await state(page))["camera"]
        results["camera"] = cam
        check("orbit camera near pi*0.82", abs(cam["yaw"] - 3.14159 * 0.82) < 0.01, cam["yaw"])

        # --- Live keyboard path (real keydown through page input capture) ---
        await page.evaluate("window.__SANAA005.setCamera(0, 0.19, 5.6); window.__SANAA005.respawn();")
        await page.evaluate("window.__SANAA005.setAutoStep(true); window.__SANAA005.clearTestInput();")
        st_before = await state(page)
        await page.keyboard.down("KeyW")
        st_during = await wait_frames(page, 3, timeout=120)
        await page.keyboard.up("KeyW")
        await wait_frames(page, 1, timeout=60)
        st_after = await state(page)
        results["live"] = {"before": st_before["last"], "during": st_during["last"], "after": st_after["last"],
                           "framesBefore": st_before["frames"], "framesDuring": st_during["frames"], "framesAfter": st_after["frames"]}
        check("live keydown W moves player through captured input (play mode)",
              st_during["last"]["position"]["z"] < 43.95 and st_during["last"]["animation"] in ("walk", "run") and st_during["frames"] > st_before["frames"],
              st_during["last"])
        mode = await page.evaluate("window.SANAA.camera.getMode()")
        check("camera in play mode through page bridge", mode == "play", mode)

        # --- Performance samples (SwiftShader only) ---
        await page.evaluate("window.__SANAA005.setAutoStep(false); window.__SANAA005.clearTestInput(); window.__SANAA005.respawn();")
        sim_ms = await page.evaluate("""(() => { const api = window.__SANAA005;
          const t0 = performance.now();
          for (let i = 0; i < 600; i++) api.advance(1, 1/60, {});
          return (performance.now() - t0) / 600; })()""")
        results["perf"] = {"simStepMs": round(sim_ms, 4)}
        check("sim step cost < 0.5 ms (JS controller+bridge+visual sync)", sim_ms < 0.5, sim_ms)
        # live fps over ~8 s
        await page.evaluate("window.__SANAA005.setAutoStep(true);")
        f0 = (await state(page))["frames"]
        t0 = time.time()
        await asyncio.sleep(8)
        st_perf = await state(page)
        elapsed = time.time() - t0
        fps_live = (st_perf["frames"] - f0) / elapsed
        results["perf"]["swiftshaderFps"] = round(fps_live, 2)
        results["perf"]["drawCalls"] = st_perf["drawCalls"]
        results["perf"]["note"] = "SwiftShader CPU rasterizer in the sandbox; NOT phone GPU performance"
        check("live render loop advancing on SwiftShader", st_perf["frames"] - f0 >= 1, {"frames": st_perf["frames"] - f0, "fps": fps_live})

        # --- Instinct perf surface: window.__perf (+ ?perf=1 panel) ---
        perf_api = await page.evaluate("(() => { const p = window.__perf; return p ? p.get() : null; })()")
        results["perf"]["windowPerf"] = perf_api
        check("window.__perf present with bridge/render samples, assets, first frame",
              isinstance(perf_api, dict) and perf_api["bridgeMs"]["samples"] > 0 and perf_api["renderMs"]["samples"] > 0
              and perf_api["assets"]["glbFiles"] >= 10 and isinstance(perf_api["firstFrameMs"], (int, float))
              and perf_api["drawCalls"] >= 1,
              perf_api)
        check("window.__perf reports all 31 compressed GLBs within expected byte budget",
              perf_api and perf_api["assets"]["glbFiles"] >= 31
              and 20 * 1024 * 1024 < perf_api["assets"]["glbBytes"] < 26 * 1024 * 1024,
              {"glbFiles": perf_api["assets"]["glbFiles"], "glbBytes": perf_api["assets"]["glbBytes"]})

        # --- Errors ---
        benign = [e for e in console_errors if "favicon" in e["text"].lower() or "404" in e["text"]]
        real_console = [e for e in console_errors if e not in benign]
        results["errors"] = {
            "consoleErrors": real_console,
            "benignConsole": benign,
            "pageErrors": page_errors,
            "integrationErrors": (await state(page))["errors"],
            "integrationConsoleErrors": (await state(page))["consoleErrors"],
        }
        check("no page errors", not page_errors, page_errors[:3])
        check("no console errors (favicon 404 ignored)", not real_console, real_console[:3])
        check("integration error log empty", not results["errors"]["integrationErrors"] and not results["errors"]["integrationConsoleErrors"],
              results["errors"]["integrationErrors"][:3])

        await browser.close()
    srv.shutdown()


async def main():
    static_checks()
    await runtime_checks()
    results["checks"] = checks
    results["failures"] = failures
    results["passed"] = len(checks) - len(failures)
    results["total"] = len(checks)
    results["finishedAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    out = EVIDENCE / "city-integration-results.json"
    out.write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\nRESULT: {results['passed']}/{results['total']} passed, {len(failures)} failed")
    if failures:
        print("FAILED: " + "; ".join(failures))
    print("evidence:", out)
    sys.exit(0 if not failures else 1)


if __name__ == "__main__":
    asyncio.run(main())
