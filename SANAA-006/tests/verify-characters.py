#!/usr/bin/env python3
"""SANAA-006 — headless-Chrome (three.js) verification for the Yemeni roster.

Loads every character .glb through the repo's three.js r160 + GLTFLoader in the
viewer page (viewer/preview.html) and checks, measured from the loaded scene:

  1. the GLB loads with no page error and exposes exactly one skinned mesh;
  2. it carries the 5 clips Idle/Walk/Run/Sit/Wave with durations 2.0/1.0/0.7/2.0/2.0 s;
  3. the loaded scene bounds have the feet on y = 0 and a plausible height;
  4. every one of the 8x5 = 40 clip animations plays in three.js without error;
  5. the skinned pose actually changes between clips: the Walk frame at t=0 and
     t=0.5 differ in pixels, and Idle vs Wave differ in pixels (visual proof
     that the animations drive the mesh);
  6. all 8 characters load together in one scene (roster mode) with 8 meshes,
     40 animations, and a screenshot is written to evidence/.

Usage: python3 SANAA-006/tests/verify-characters.py
Requires: playwright (python), google-chrome at /usr/bin/google-chrome.
"""
import asyncio
import functools
import http.server
import json
import threading
import time
from pathlib import Path

import numpy as np
from PIL import Image
from playwright.async_api import async_playwright

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
CHARS = ROOT / "characters"
EVID = ROOT / "evidence"
EVID.mkdir(exist_ok=True)
CHROME = "/usr/bin/google-chrome"
PORT = 8894
BASE = f"http://127.0.0.1:{PORT}/viewer/preview.html"

EXPECT = {
    "layers": [("01-young-man-brown-blazer.glb", 1.76), ("02-young-man-navy-blazer.glb", 1.74),
               ("03-young-man-grey-blazer.glb", 1.78), ("04-woman-hijab-abaya.glb", 1.63),
               ("05-vendor-fruit-seller.glb", 1.70), ("06-bus-driver.glb", 1.76),
               ("07-soldier.glb", 1.78), ("08-traffic-officer.glb", 1.75)],
    "clips": {"Idle": 2.0, "Walk": 1.0, "Run": 0.7, "Sit": 2.0, "Wave": 2.0},
    "bones": 24,
}
checks = []
failed = []


def check(name, ok, details=None):
    checks.append({"name": name, "pass": bool(ok), **({"details": details} if details is not None else {})})
    print(("PASS " if ok else "FAIL ") + name + ("" if ok or details is None else " :: " + json.dumps(details)[:300]), flush=True)
    if not ok:
        failed.append(name)
    return ok


class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve():
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), functools.partial(H, directory=str(ROOT)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()


async def open_shot(page, q, w, h, shot_path=None):
    await page.set_viewport_size({"width": w, "height": h})
    await page.goto(BASE + "?" + "&".join(q), wait_until="load")
    await page.wait_for_function("window.__report && window.__report.ready === true", timeout=60000)
    await page.wait_for_timeout(250)
    rep = await page.evaluate("window.__report")
    if shot_path:
        await page.screenshot(path=str(shot_path))
    return rep


def img_diff(a, b):
    A = np.asarray(Image.open(a).convert("RGB"), np.float32)
    B = np.asarray(Image.open(b).convert("RGB"), np.float32)
    d = np.abs(A - B).max(axis=2)
    return float((d > 24).mean())


async def main():
    t0 = time.time()
    serve()
    res = {}
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(
            executable_path=CHROME, headless=True,
            args=["--no-sandbox", "--enable-unsafe-swiftshader", "--use-angle=swiftshader",
                  "--disable-dev-shm-usage", "--force-device-scale-factor=1"])
        page = await browser.new_page(viewport={"width": 480, "height": 640})
        errs = []
        page.on("pageerror", lambda e: errs.append(str(e)))
        page.on("console", lambda m: errs.append(m.text) if m.type == "error" and "favicon" not in m.text.lower() else None)

        # ---- 1-3. per-character load through three.js GLTFLoader
        res["characters"] = {}
        for glb, nom_h in EXPECT["layers"]:
            errs.clear()
            rep = await open_shot(page, ["mode=single", f"files=../characters/{glb}", "poses=Idle:0.4",
                                         "cam=0,1.0,4.0", "target=0,0.90,0", "fov=28", "w=480", "h=640"], 480, 640)
            f = rep["files"][0] if rep and rep.get("files") else None
            clips = dict(c.split(":") for c in f["clips"]) if f else {}
            clips = {k: float(v) for k, v in clips.items()}
            mn, mx = f["min"], f["max"]
            height = mx[1] - mn[1]
            info = {"clips": clips, "min_y": round(mn[1], 4), "height": round(height, 3),
                    "meshes": f["meshes"]["meshes"], "tris": int(f["meshes"]["tris"])}
            res["characters"][glb] = info
            check(f"{glb}: loads in three.js with no page error", f is not None and not errs, {"errors": errs[:2]})
            check(f"{glb}: single mesh", f and f["meshes"]["meshes"] == 1, info)
            check(f"{glb}: 5 clips with expected durations",
                  all(k in clips and abs(clips[k] - v) < 0.02 for k, v in EXPECT["clips"].items()), clips)
            check(f"{glb}: feet on y=0", abs(mn[1]) < 0.002, {"min_y": mn[1]})
            check(f"{glb}: height plausible (nominal {nom_h} ± 0.15)", abs(height - nom_h) < 0.15, {"height": height})
            check(f"{glb}: triangles 5k..40k", 5000 < info["tris"] < 40000, info["tris"])

        # ---- 4. every clip plays for every character (40 combos)
        play_fail = []
        for glb, _ in EXPECT["layers"]:
            for clip, t in (("Idle", 0.4), ("Walk", 0.25), ("Run", 0.1), ("Sit", 0.6), ("Wave", 0.9)):
                errs.clear()
                rep = await open_shot(page, ["mode=single", f"files=../characters/{glb}", f"poses={clip}:{t}",
                                             "cam=0,1.0,4.0", "target=0,0.90,0", "fov=28", "w=200", "h=260"], 200, 260)
                if not rep or rep.get("error") or errs:
                    play_fail.append({"glb": glb, "clip": clip, "errors": errs[:2], "rep": (rep or {}).get("error")})
        check("all 8 x 5 = 40 clips play in three.js without error", not play_fail, {"failures": play_fail[:3]})

        # ---- 5. visual pose change: Walk t=0 vs t=0.5 and Idle vs Wave (character 01 and 06)
        diff_paths = {}
        for glb in ("01-young-man-brown-blazer.glb", "06-bus-driver.glb"):
            tag = glb[:2]
            pa = EVID / f"pose_{tag}_walk0.png"
            pb = EVID / f"pose_{tag}_walk5.png"
            pc = EVID / f"pose_{tag}_idle.png"
            pd = EVID / f"pose_{tag}_wave.png"
            for clip, t, path in (("Walk", 0.0, pa), ("Walk", 0.5, pb), ("Idle", 0.4, pc), ("Wave", 0.9, pd)):
                await open_shot(page, ["mode=single", f"files=../characters/{glb}", f"poses={clip}:{t}",
                                       "cam=1.9,1.02,3.2", "target=0,0.86,0", "fov=28", "w=420", "h=560"], 420, 560, path)
            d_walk = img_diff(pa, pb)
            d_wave = img_diff(pc, pd)
            diff_paths[tag] = {"walk_t0_vs_t05": round(d_walk, 4), "idle_vs_wave": round(d_wave, 4)}
            check(f"{glb}: Walk pose changes t=0 -> t=0.5 ({d_walk*100:.1f}% pixels)", d_walk > 0.03)
            check(f"{glb}: Wave differs visually from Idle ({d_wave*100:.1f}% pixels)", d_wave > 0.05)
        res["pose_diff"] = diff_paths

        # ---- 6. full roster in one scene
        errs.clear()
        glbs = ",".join("../characters/" + g for g, _ in EXPECT["layers"])
        rep = await open_shot(page, ["mode=roster", f"files={glbs}",
                                     "poses=" + ",".join(["Idle:0.40", "Idle:0.10", "Idle:0.70", "Idle:0.30",
                                                          "Idle:0.50", "Idle:0.20", "Idle:0.60", "Idle:0.80"]),
                                     "w=1600", "h=800"], 1600, 800, EVID / "roster-verify.png")
        n_files = len(rep.get("files", [])) if rep else 0
        n_clips = sum(len(f["clips"]) for f in rep.get("files", [])) if rep else 0
        n_meshes = sum(f["meshes"]["meshes"] for f in rep.get("files", [])) if rep else 0
        check("roster mode loads all 8 characters (8 meshes, 40 animations) in one three.js scene",
              n_files == 8 and n_clips == 40 and n_meshes == 8 and not errs,
              {"files": n_files, "clips": n_clips, "meshes": n_meshes, "errors": errs[:2]})
        res["roster"] = {"files": n_files, "clips": n_clips, "meshes": n_meshes}
        await browser.close()

    res.update({"pass": not failed, "total": len(checks), "failed": failed, "checks": checks,
                "seconds": round(time.time() - t0, 1)})
    (EVID / "headless-verify-results.json").write_text(json.dumps(res, indent=1, ensure_ascii=False))
    print(f"\n{len(checks) - len(failed)}/{len(checks)} checks passed, {len(failed)} failed ({res['seconds']} s)")
    raise SystemExit(0 if not failed else 1)


if __name__ == "__main__":
    asyncio.run(main())
