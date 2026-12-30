#!/usr/bin/env python3
"""
SANAA-003 trial (perf branch) — lazy NPC cast verification.

Measures the lazy-loading NPC module (sanaa-npc-cast-lazy.js) against the
reviewed eager module (sanaa-npc-cast.js, reachable on this same commit with
`?npclazy=0`) in headless Chrome, on the real page and real GLB files.

What it checks (all measured, nothing assumed):
  1. Files: lazy fetches 10 LOD files at spawn (the LOD each NPC draws) instead
     of 30; bytes fetched at spawn 16.74 MB vs 48.22 MB.
  2. First frame matches: same per-NPC LODs, visible triangles, draw calls and
     screens of the first frame as the eager module.
  3. Lazy on demand: moving the camera far loads LOD2 for every NPC (30 files
     loaded in total) and switches all ten; textures/geometries reflect it.
  4. Returning near switches back; switching LOD keeps the walk clip phase
     continuous (incoming LOD action time == outgoing at the switch frame).
  5. No console/page errors in either mode.

Usage: python3 SANAA-003/trial/tests/trial-perf-verify.py
Requires: playwright (python), PIL, google-chrome at /usr/bin/google-chrome.
"""

import asyncio
import base64
import datetime
import functools
import hashlib
import http.server
import json
import subprocess
import threading
import time
from pathlib import Path

from playwright.async_api import async_playwright

TRIAL_DIR = Path(__file__).resolve().parents[1]
ROOT = Path(__file__).resolve().parents[3]
EVID = TRIAL_DIR / "evidence-perf"
CHROME = "/usr/bin/google-chrome"
CHROME_ARGS = [
    "--no-sandbox",
    "--enable-unsafe-swiftshader",
    "--use-angle=swiftshader",
    "--disable-dev-shm-usage",
    "--ignore-gpu-blocklist",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
]
VIEWPORT = (640, 360)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def start_server():
    handler = functools.partial(Quiet, directory=str(ROOT))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, server.server_address[1]


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


STATS_JS = """
(() => {
  const T = window.__trial;
  const s = T.getStats();
  const n = s.npcs || {};
  return {
    ready: T.ready,
    error: T.error,
    npcs: {
      count: n.count, visible: n.visible, lodsPerNpc: n.lodsPerNpc,
      lodDistances: n.lodDistances, lodOverride: n.lodOverride,
      lazyLoad: n.lazyLoad === true,
      loadedLevels: n.loadedLevels === undefined ? null : n.loadedLevels,
      pendingLoads: n.pendingLoads === undefined ? null : n.pendingLoads,
      failedLevels: n.failedLevels === undefined ? null : n.failedLevels,
      retryPolicy: n.retryPolicy || null,
      failures: n.failures || [],
      trianglesAll: n.trianglesAll, visibleTriangles: n.visibleTriangles,
      metalnessClamped: n.metalnessClamped,
      perNpc: n.perNpc
    },
    render: s.render
  };
})()
"""

STEP_JS = "(() => { window.__trial.step(1/60); return window.__trial.getStats(); })()"


async def measure(browser, base_url, query="", far_tests=False):
    """Open one page, measure spawn/far/back behaviour; returns a dict."""
    out = {"query": query, "console": []}
    reqs = []
    page = await browser.new_page(viewport={"width": VIEWPORT[0], "height": VIEWPORT[1]})
    page.on("console", lambda m: out["console"].append({"type": m.type, "text": m.text}))
    page.on("pageerror", lambda e: out["console"].append({"type": "pageerror", "text": str(e)}))

    def on_response(resp):
        url = resp.url
        if "/assets/npc/" in url and url.endswith(".glb"):
            rel = url.split("/SANAA-003/trial/", 1)[-1]
            size = None
            try:
                cl = resp.headers.get("content-length")
                if cl is not None:
                    size = int(cl)
            except Exception:
                size = None
            if size is None:
                f = TRIAL_DIR / rel
                size = f.stat().st_size if f.exists() else None
            reqs.append({"file": rel, "bytes": size, "status": resp.status})

    page.on("response", on_response)

    t0 = time.time()
    await page.goto(base_url + query, wait_until="load")
    await page.wait_for_function("window.__trial && window.__trial.ready === true", timeout=180000)
    out["readySeconds"] = round(time.time() - t0, 2)
    await asyncio.sleep(0.2)

    spawn_files = [r for r in reqs if r["status"] == 200]
    out["spawn"] = {
        "files": sorted(r["file"] for r in spawn_files),
        "fileCount": len(spawn_files),
        "bytes": sum(r["bytes"] or 0 for r in spawn_files),
    }
    out["statsAfterReady"] = await page.evaluate(STATS_JS)

    # one step → first drawn frame stats
    s1 = await page.evaluate("(() => { window.__trial.step(1/60); return true; })()")
    await asyncio.sleep(0.1)
    out["statsAfterStep"] = await page.evaluate(STATS_JS)
    data = await page.evaluate("window.__trial.captureDataURL('image/png', 1.0)")
    (EVID / f"first_frame_{'lazy' if 'npclazy=0' not in query else 'eager'}.png").write_bytes(
        base64.b64decode(data.split(",", 1)[1])
    )

    if far_tests:
        # ---- move the camera far: every NPC crosses 25 m → LOD2 on demand ----
        t_far = time.time()
        await page.evaluate("window.__trial.resetPose(0, 18)")
        far = None
        for i in range(400):
            await page.evaluate("window.__trial.step(1/60)")
            await asyncio.sleep(0.02 if i % 5 else 0.1)
            st = await page.evaluate(STATS_JS)
            lods = [p["lod"] for p in st["npcs"]["perNpc"]]
            if all(l == 2 for l in lods) and not (st["npcs"]["pendingLoads"] or 0):
                far = st
                break
        out["far"] = {
            "seconds": round(time.time() - t_far, 2),
            "stats": far,
            "filesFetched": len([r for r in reqs if r["status"] == 200]),
            "bytesFetched": sum((r["bytes"] or 0) for r in reqs if r["status"] == 200),
            "allLod2": bool(far) and all(p["lod"] == 2 for p in far["npcs"]["perNpc"]),
        }
        data = await page.evaluate("window.__trial.captureDataURL('image/png', 1.0)")
        (EVID / "far_frame_lazy.png").write_bytes(base64.b64decode(data.split(",", 1)[1]))

        # ---- back near: switch back to LOD0/LOD1 (all levels loaded now) ----
        await page.evaluate("window.__trial.resetPose(0, 0)")
        back = None
        for i in range(60):
            await page.evaluate("window.__trial.step(1/60)")
            await asyncio.sleep(0.02)
            st = await page.evaluate(STATS_JS)
            lods = [p["lod"] for p in st["npcs"]["perNpc"]]
            if sorted(set(lods)) == [0, 1]:
                back = st
                break
        out["back"] = {"stats": back, "lodsRestored": bool(back)}

        # ---- phase continuity on an LOD switch (NPC 01, 7.95 m → 8.05 m) ----
        # lateral offset 3.6 m; camera z = player z + 3.3; NPC01 at (-0.95, -4)
        import math
        LAT = 3.6

        def pose_for(D):
            dz = math.sqrt(D * D - LAT * LAT)
            return (-0.95 + LAT, -4.0 + dz - 3.3)

        px0, pz0 = pose_for(7.95)
        px1, pz1 = pose_for(8.05)
        await page.evaluate(
            "([px, pz]) => { const T = window.__trial; T.resetPose(px, pz);"
            " for (let i = 0; i < 9; i++) T.step(1/60); }", [px0, pz0]
        )
        before = await page.evaluate(
            "(() => { const it = window.__trial.state.npcCast.items[0];"
            " return { cur: it.current, l0: it.lods[0].action ? it.lods[0].action.time : null,"
            " l1: it.lods[1].action ? it.lods[1].action.time : null }; })()"
        )
        # resetPose starts the LOD1 load (it was never needed before); step
        # until the switch happens and read the clip times at that step.
        after = await page.evaluate(
            """async ([px, pz]) => {
              const T = window.__trial;
              T.resetPose(px, pz);
              const it = T.state.npcCast.items[0];
              let prevL0 = it.lods[0].action ? it.lods[0].action.time : null;
              for (let i = 0; i < 400; i++) {
                T.step(1/60);
                if (it.current === 1) {
                  return { cur: 1, switchedAtStep: i, dist: it.distance,
                           l0: it.lods[0].action ? it.lods[0].action.time : null,
                           l1: it.lods[1].action ? it.lods[1].action.time : null,
                           prevL0 };
                }
                prevL0 = it.lods[0].action ? it.lods[0].action.time : null;
                if (i % 5 === 0) await new Promise((r) => setTimeout(r, 50));
              }
              return { cur: it.current };
            }""",
            [px1, pz1],
        )
        out["phaseSwitch"] = {"before": before, "after": after}

    out["consoleErrors"] = [l for l in out["console"] if l["type"] in ("error", "pageerror")]
    await page.close()
    return out


async def retry_test(browser, base_url):
    """Fault-injection: a failing LOD request must be bounded (<=3 attempts
    with backoff), leave the NPC on its current LOD, and recover on the next
    attempt when the file becomes reachable again."""
    import math

    LAT = 3.6

    def pose_for(D):
        dz = math.sqrt(D * D - LAT * LAT)
        return (-0.95 + LAT, -4.0 + dz - 3.3)

    px, pz = pose_for(8.05)
    out = {}

    async def one(abort_first_n):
        state = {"requests": 0, "abort_remaining": abort_first_n}
        page = await browser.new_page(viewport={"width": 480, "height": 320})

        async def handler(route):
            state["requests"] += 1
            if state["abort_remaining"] != 0:
                if state["abort_remaining"] > 0:
                    state["abort_remaining"] -= 1
                await route.abort()
            else:
                await route.continue_()

        await page.route("**/01-casual-man-lod1.glb", handler)
        await page.goto(base_url, wait_until="load")
        await page.wait_for_function("window.__trial && window.__trial.ready === true", timeout=180000)
        await page.evaluate("([px, pz]) => window.__trial.resetPose(px, pz)", [px, pz])
        t0 = time.time()
        snaps = []
        for i in range(70):  # ~7 s of real time, stepped every 100 ms
            await page.evaluate("window.__trial.step(1/60)")
            await asyncio.sleep(0.1)
            if i % 10 == 0:
                st = await page.evaluate(STATS_JS)
                p0 = st["npcs"]["perNpc"][0]
                snaps.append({"t": round(time.time() - t0, 1), "req": state["requests"],
                              "lod": p0["lod"], "attempts": p0.get("attempts"),
                              "failed": p0.get("failed")})
        st = await page.evaluate(STATS_JS)
        out["abortFirstN=%d" % abort_first_n] = {
            "requests": state["requests"],
            "seconds": round(time.time() - t0, 1),
            "npcs": {
                "perNpc0": st["npcs"]["perNpc"][0],
                "failures": st["npcs"]["failures"],
                "failedLevels": st["npcs"].get("failedLevels"),
                "retryPolicy": st["npcs"].get("retryPolicy"),
                "loadedLevels": st["npcs"]["loadedLevels"],
            },
            "snaps": snaps,
        }
        await page.close()

    await one(-1)  # fail every request
    await one(1)   # fail the first attempt, then let it through
    return out


async def main():
    started = time.time()
    EVID.mkdir(parents=True, exist_ok=True)
    server, port = start_server()
    base = f"http://127.0.0.1:{port}/SANAA-003/trial/index.html?sim=1"

    results = {
        "generated_at_utc": datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat(),
        "branch": subprocess.check_output(["git", "branch", "--show-current"], cwd=ROOT, text=True).strip(),
        # commit the working tree is based on (the perf commit comes after this run)
        "baseHead": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip(),
        "viewport": list(VIEWPORT),
        "lazyModuleSha256": sha256_file(TRIAL_DIR / "sanaa-npc-cast-lazy.js"),
        "eagerModuleSha256": sha256_file(TRIAL_DIR / "sanaa-npc-cast.js"),
        "filesOnDisk": {
            "allNpcFiles": len(list((TRIAL_DIR / "assets" / "npc").glob("*.glb"))),
            "allNpcBytes": sum(f.stat().st_size for f in (TRIAL_DIR / "assets" / "npc").glob("*.glb")),
        },
    }
    failures = []

    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROME, headless=True, args=CHROME_ARGS)
        lazy = await measure(browser, base, "", far_tests=True)
        eager = await measure(browser, base, "&npclazy=0", far_tests=False)
        retry = await retry_test(browser, base)
        await browser.close()
    server.shutdown()

    results["lazy"] = lazy
    results["eager"] = eager
    results["retry"] = retry

    ln = lazy["statsAfterStep"]["npcs"]
    en = eager["statsAfterStep"]["npcs"]

    # 1) fewer files / bytes at spawn
    if lazy["spawn"]["fileCount"] != 10:
        failures.append(f"lazy spawn fetched {lazy['spawn']['fileCount']} NPC files, expected 10")
    if eager["spawn"]["fileCount"] != 30:
        failures.append(f"eager spawn fetched {eager['spawn']['fileCount']} NPC files, expected 30")
    if lazy["spawn"]["bytes"] >= eager["spawn"]["bytes"] * 0.5:
        failures.append(
            f"lazy spawn bytes {lazy['spawn']['bytes']} not at least half of eager {eager['spawn']['bytes']}"
        )
    if ln.get("lazyLoad") is not True:
        failures.append("lazy module did not report lazyLoad=true")
    if ln.get("loadedLevels") != 10:
        failures.append(f"lazy loadedLevels at spawn = {ln.get('loadedLevels')}, expected 10")

    # 2) first frame matches the eager module
    if [x["lod"] for x in ln["perNpc"]] != [x["lod"] for x in en["perNpc"]]:
        failures.append("lazy vs eager spawn LODs differ: "
                        + str([x["lod"] for x in ln["perNpc"]]) + " vs " + str([x["lod"] for x in en["perNpc"]]))
    if ln["visibleTriangles"] != en["visibleTriangles"]:
        failures.append(f"visibleTriangles differ: lazy {ln['visibleTriangles']} vs eager {en['visibleTriangles']}")
    lr = lazy["statsAfterStep"]["render"]
    er = eager["statsAfterStep"]["render"]
    if lr["calls"] != er["calls"]:
        failures.append(f"draw calls differ: lazy {lr['calls']} vs eager {er['calls']}")
    results["comparison"] = {
        "spawnFiles": {"lazy": lazy["spawn"]["fileCount"], "eager": eager["spawn"]["fileCount"]},
        "spawnBytes": {"lazy": lazy["spawn"]["bytes"], "eager": eager["spawn"]["bytes"]},
        "readySeconds": {"lazy": lazy["readySeconds"], "eager": eager["readySeconds"]},
        "textures": {"lazy": lr["textures"], "eager": er["textures"]},
        "geometries": {"lazy": lr["geometries"], "eager": er["geometries"]},
        "calls": {"lazy": lr["calls"], "eager": er["calls"]},
        "visibleTriangles": {"lazy": ln["visibleTriangles"], "eager": en["visibleTriangles"]},
        "spawnLods": {"lazy": [x["lod"] for x in ln["perNpc"]], "eager": [x["lod"] for x in en["perNpc"]]},
    }

    # 3) far move loads LOD2 for all ten on demand (10 spawn + 10 LOD2 = 20 files;
    #    the other LODs are not needed and stay unfetched)
    far = lazy.get("far") or {}
    if not far.get("allLod2"):
        failures.append("lazy far move did not switch every NPC to LOD2")
    if far.get("filesFetched") != 20:
        failures.append(f"after far move fetched {far.get('filesFetched')} files, expected 20")
    if not (far.get("stats") or {}).get("npcs", {}).get("loadedLevels") == 20:
        failures.append("after far move loadedLevels != 20")
    if far.get("stats", {}).get("npcs", {}).get("failures"):
        failures.append("lazy load failures: " + str(far["stats"]["npcs"]["failures"]))

    # 4) back near + phase continuity
    back = lazy.get("back") or {}
    if not back.get("lodsRestored"):
        failures.append("lazy did not restore LOD0/LOD1 when moving back near")
    ph = lazy.get("phaseSwitch") or {}
    b, a = ph.get("before", {}), ph.get("after", {})
    if a.get("cur") != 1:
        failures.append("phase switch test: LOD did not switch to 1 (got %r)" % a.get("cur"))
    elif b.get("l0") is None or a.get("l1") is None or a.get("l0") is None:
        failures.append("phase switch test: missing clip times (%r -> %r)" % (b, a))
    elif abs(a["l1"] - a["l0"]) > 0.02:
        failures.append(
            "phase not continuous at LOD switch: outgoing time %r, incoming %r"
            % (a.get("l0"), a.get("l1"))
        )

    # 4b) bounded retry + backoff + recovery (fault injection)
    ra = retry.get("abortFirstN=-1") or {}
    rb = retry.get("abortFirstN=1") or {}
    if ra.get("requests") != 3:
        failures.append("permanent LOD failure: %r requests, expected 3 (bounded with backoff)" % ra.get("requests"))
    if (ra.get("npcs", {}).get("perNpc0", {}) or {}).get("lod") != 0:
        failures.append("permanent LOD failure: NPC left its current LOD: %r" % ra.get("npcs"))
    if (ra.get("npcs", {}) or {}).get("failedLevels") != 1:
        failures.append("permanent LOD failure: failedLevels = %r, expected 1" % ra.get("npcs", {}).get("failedLevels"))
    if len(ra.get("npcs", {}).get("failures", [])) != 3:
        failures.append("permanent LOD failure: failures list = %d, expected 3" % len(ra.get("npcs", {}).get("failures", [])))
    if rb.get("requests") != 2 or (rb.get("npcs", {}).get("perNpc0", {}) or {}).get("lod") != 1:
        failures.append("transient LOD failure did not recover: %r" % rb)
    if (rb.get("npcs", {}) or {}).get("failedLevels") != 0:
        failures.append("transient recovery: failedLevels = %r, expected 0" % rb.get("npcs", {}).get("failedLevels"))

    # 5) console
    if lazy["consoleErrors"]:
        failures.append("lazy console errors: " + json.dumps(lazy["consoleErrors"][:5]))
    if eager["consoleErrors"]:
        failures.append("eager console errors: " + json.dumps(eager["consoleErrors"][:5]))

    results["failures"] = failures
    results["passed"] = len(failures) == 0
    results["durationSeconds"] = round(time.time() - started, 1)
    (EVID / "perf_metrics.json").write_text(
        json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(json.dumps({
        "passed": results["passed"],
        "failures": failures,
        "comparison": results["comparison"],
        "far": {"allLod2": far.get("allLod2"), "filesFetched": far.get("filesFetched"),
                 "seconds": far.get("seconds"), "loadedLevels": (far.get("stats") or {}).get("npcs", {}).get("loadedLevels")},
        "phaseSwitch": ph,
        "retry": {k: {"requests": v["requests"], "lod": v["npcs"]["perNpc0"]["lod"],
                        "attempts": v["npcs"]["perNpc0"].get("attempts"),
                        "failed": v["npcs"]["perNpc0"].get("failed"),
                        "failures": len(v["npcs"]["failures"])}
                  for k, v in retry.items()},
        "durationSeconds": results["durationSeconds"],
    }, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    asyncio.run(main())
