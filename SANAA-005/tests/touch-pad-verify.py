#!/usr/bin/env python3
"""
SANAA-005 — touch control pad verification on a phone viewport.

Reproduces the owner's P0 defect ("المفاتيح لم تظهر لي كي أحرّكه", Pachat #1431)
and verifies the fix on 390x844 in headless Chrome with touch emulation
(is_mobile + has_touch + real CDP touch events, no synthetic PointerEvent).

What it does and measures (nothing assumed):

  A. Layout / anchoring (390x844, before and after using the landmark dock):
     - the control layer is a child of the game frame (#viewport-wrap) and is
       laid over the canvas box itself, not the document;
     - the six buttons (▲ ◀ ▶ ▼ جري قفز) exist, each in its own grid cell,
       inside the canvas rect, no two overlapping, no button overlapping the
       landmark dock / compass / header;
     - document.elementFromPoint at each button's centre returns THAT button
       (before and after a landmark-dock click), and the dock's own preset
       buttons stay reachable too;
     - no page scroll is needed (window.scrollY stays 0);
     - host geometry simulation: the game frame stretched to 1995 px with a
       342x560 canvas (what a hosted wrapper did to this page, Pachat #1433) —
       the pad must stay inside the canvas and every button must still hit.
  B. Functional presses (real touchStart/touchEnd at the button centre):
     each of the six buttons is pressed and must do what it owns:
       ▲ / ▼ move the player (forward / back), ◀ / ▶ change facingYaw,
       جري raises the speed (walk ≈4.5 m/s → run ≈9.0 m/s, two-finger touch),
       قفز lifts the player off the ground (y rises, grounded false).
  C. window.__perf (Instinct's note in #1433): exists on the game page window,
     returns a snapshot via get(), is non-null on the game frame and answers a
     `sanaa005:perf:request` postMessage; ?perf=1 panel sits inside the canvas
     and overlaps nothing.

Usage:
  python3 SANAA-005/tests/touch-pad-verify.py [--label after] [--out DIR]
                                              [--dsf 2] [--quick]

    --quick   layout + hit tests + screenshots only (used to capture the
              "before" evidence on the unfixed page; functional presses are
              skipped because the broken buttons cannot be pressed).
Exit code 0 = all checks passed; also writes <out>/touch-pad-results.json and
screenshots <label>-initial.png / <label>-after-preset.png / <label>-controls.png.
"""
import argparse
import asyncio
import functools
import http.server
import json
import sys
import threading
import time
from pathlib import Path

from PIL import Image
from playwright.async_api import async_playwright

HERE = Path(__file__).resolve().parent
BRANCH_DIR = HERE.parent
ROOT = BRANCH_DIR.parent
EVIDENCE = BRANCH_DIR / "evidence" / "touch-pad"
CHROME = "/usr/bin/google-chrome"
VIEW = (390, 844)
PAGE_PATH = "/SANAA-005/city/index.html"
LABELS = ["▲", "◀", "▶", "▼", "جري", "قفز"]
KEY_BY_LABEL = {"▲": "forward", "◀": "left", "▶": "right", "▼": "back", "جري": "run", "قفز": "jump"}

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
        line += " :: " + json.dumps(details, ensure_ascii=False)[:700]
    print(line, flush=True)
    if not ok:
        failures.append(name)
    return bool(ok)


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


async def wait_ready(page, timeout=360):
    t0 = time.time()
    while time.time() - t0 < timeout:
        st = await page.evaluate(
            "window.__SANAA005 ? {ready: !!window.__SANAA005.ready, error: window.__SANAA005.error} : null"
        )
        if st and (st.get("ready") or st.get("error")):
            return st, time.time() - t0
        await asyncio.sleep(0.4)
    return {"ready": False, "error": "timeout"}, time.time() - t0


LAYOUT_JS = r"""
(() => {
  const R = (el) => { if (!el) return null; const b = el.getBoundingClientRect();
    return { x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1),
             right: +b.right.toFixed(1), bottom: +b.bottom.toFixed(1) }; };
  const hitAt = (cx, cy) => {
    const e = document.elementFromPoint(cx, cy);
    if (!e) return null;
    const cls = (typeof e.className === 'string' && e.className.trim()) ? '.' + e.className.trim().split(/\s+/).join('.') : '';
    return { tag: e.tagName, id: e.id || null, cls: cls, key: e.dataset ? (e.dataset.key || null) : null,
             text: (e.textContent || '').trim().slice(0, 12) };
  };
  const wrap = document.getElementById('viewport-wrap');
  const canvas = document.getElementById('gl-canvas');
  const layer = document.getElementById('sanaa005-layer');
  const pad = document.getElementById('sanaa005-pad');
  const hud = document.getElementById('sanaa005-hud');
  const perf = document.getElementById('sanaa005-perf');
  const dock = document.querySelector('.preset-dock');
  const bottom = document.querySelector('.hud-bottom');
  const header = document.querySelector('.hud-header');
  const compass = document.querySelector('.compass-wrap');
  const btns = pad ? [...pad.querySelectorAll('button')].map((b) => {
    const bb = b.getBoundingClientRect();
    const cx = Math.round((bb.left + bb.right) / 2);
    const cy = Math.round((bb.top + bb.bottom) / 2);
    const cs = getComputedStyle(b);
    const h = hitAt(cx, cy);
    return {
      label: (b.textContent || '').trim(), key: b.dataset.key || null, cls: b.className || '',
      rect: R(b), center: [cx, cy],
      gridRowStart: cs.gridRowStart, gridColumnStart: cs.gridColumnStart,
      gridRowEnd: cs.gridRowEnd, gridColumnEnd: cs.gridColumnEnd,
      hit: h,
      hitIsSelf: document.elementFromPoint(cx, cy) === b,
      inCanvas: !!canvas && bb.left >= canvas.getBoundingClientRect().left - 0.5 &&
        bb.top >= canvas.getBoundingClientRect().top - 0.5 &&
        bb.right <= canvas.getBoundingClientRect().right + 0.5 &&
        bb.bottom <= canvas.getBoundingClientRect().bottom + 0.5 &&
        bb.left >= 0 && bb.top >= 0 && bb.right <= window.innerWidth && bb.bottom <= window.innerHeight
    };
  }) : [];
  const dockRect = dock ? dock.getBoundingClientRect() : null;
  const presetHits = [...document.querySelectorAll('.preset-btn')].map((b) => {
    const bb = b.getBoundingClientRect();
    const cx = Math.round((bb.left + bb.right) / 2);
    const cy = Math.round((bb.top + bb.bottom) / 2);
    // the dock scrolls horizontally on a phone: only buttons inside its
    // visible strip can be hit-tested, the rest are off the dock's scroll area
    const inDockView = !!dockRect && cx >= dockRect.left && cx <= dockRect.right &&
      cy >= dockRect.top && cy <= dockRect.bottom;
    const h = inDockView ? hitAt(cx, cy) : null;
    return { label: (b.textContent || '').trim(), center: [cx, cy], rect: R(b), inDockView,
             hit: h, hitIsSelf: inDockView ? (document.elementFromPoint(cx, cy) === b) : null };
  });
  const layerRect = R(layer);
  const canvasRect = R(canvas);
  const anchor = (el) => {
    const chain = [];
    let cur = el;
    while (cur && cur !== document.documentElement) {
      chain.push(cur.tagName + (cur.id ? '#' + cur.id : ''));
      cur = cur.parentElement;
    }
    return chain;
  };
  return {
    viewport: [window.innerWidth, window.innerHeight],
    dpr: window.devicePixelRatio,
    scroll: [window.scrollX, window.scrollY],
    docScroll: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
    canvas: canvasRect, canvasBuffer: canvas ? [canvas.width, canvas.height] : null,
    wrap: R(wrap), layer: layerRect,
    layerEqualsCanvas: !!layerRect && !!canvasRect &&
      Math.abs(layerRect.x - canvasRect.x) <= 1 && Math.abs(layerRect.y - canvasRect.y) <= 1 &&
      Math.abs(layerRect.w - canvasRect.w) <= 1 && Math.abs(layerRect.h - canvasRect.h) <= 1,
    padParent: pad ? anchor(pad) : null,
    padInFrame: !!(pad && wrap && wrap.contains(pad)),
    pad: R(pad), hud: R(hud), perf: R(perf),
    dock: R(dock), bottom: R(bottom), header: R(header), compass: R(compass),
    btns, presetHits
  };
})()
"""

RESTORE_JS = r"""
(() => {
  const wrap = document.getElementById('viewport-wrap');
  const canvas = document.getElementById('gl-canvas');
  wrap.style.removeProperty('height');
  canvas.style.removeProperty('width');
  canvas.style.removeProperty('height');
  window.dispatchEvent(new Event('resize'));
  return true;
})()
"""

HOST_SIM_JS = r"""
(() => {
  // Hosted-wrapper geometry from Pachat #1433: game frame 1995 px tall,
  // canvas 342x560 inside it, phone screen 390x844.
  const wrap = document.getElementById('viewport-wrap');
  const canvas = document.getElementById('gl-canvas');
  wrap.style.height = '1995px';
  canvas.style.width = '342px';
  canvas.style.height = '560px';
  window.dispatchEvent(new Event('resize'));
  return true;
})()
"""

PERF_JS = r"""
(async () => {
  const p = window.__perf;
  const out = {
    typeofPerf: typeof window.__perf,
    isObject: !!p && typeof p === 'object',
    keys: p ? Object.keys(p) : null,
    hasGet: !!(p && typeof p.get === 'function'),
    live: p ? { frames: p.frames, fps: p.fps, drawCalls: p.drawCalls, triangles: p.triangles,
                bridgeMsLast: p.bridgeMsLast, renderMsLast: p.renderMsLast, firstFrameMs: p.firstFrameMs } : null,
    snapshot: null,
    messageReply: null
  };
  try { out.snapshot = p.get(); } catch (e) { out.snapshotError = String(e); }
  const reply = await new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), 1500);
    window.addEventListener('message', function onMsg(ev) {
      if (ev.data && ev.data.type === 'sanaa005:perf') {
        clearTimeout(t);
        window.removeEventListener('message', onMsg);
        resolve(ev.data.snapshot || null);
      }
    });
    window.postMessage({ type: 'sanaa005:perf:request' }, '*');
  });
  out.messageReply = reply;
  return out;
})()
"""


def rects_overlap(a, b):
    if not a or not b:
        return False
    return not (a["right"] <= b["x"] or b["right"] <= a["x"] or a["bottom"] <= b["y"] or b["bottom"] <= a["y"])


def layout_checks(snap, tag):
    btns = snap.get("btns") or []
    check(f"[{tag}] six touch buttons present with distinct keys",
          len(btns) == 6 and sorted((b.get("label") or "") for b in btns) == sorted(LABELS) and
          sorted((b.get("key") or "") for b in btns) == sorted(KEY_BY_LABEL.values()),
          {"labels": [b.get("label") for b in btns], "keys": [b.get("key") for b in btns]})
    check(f"[{tag}] control layer is anchored inside the game frame (#viewport-wrap)",
          snap.get("padInFrame") is True and "MAIN#viewport-wrap" in (snap.get("padParent") or []),
          {"padParent": snap.get("padParent"), "padInFrame": snap.get("padInFrame")})
    check(f"[{tag}] layer box equals canvas box", snap.get("layerEqualsCanvas") is True,
          {"layer": snap.get("layer"), "canvas": snap.get("canvas")})
    canvas = snap.get("canvas")
    check(f"[{tag}] canvas fills the 390x844 viewport",
          bool(canvas) and abs(canvas["x"]) <= 1 and abs(canvas["y"]) <= 1 and
          abs(canvas["w"] - VIEW[0]) <= 1 and abs(canvas["h"] - VIEW[1]) <= 1, canvas)
    check(f"[{tag}] no page scroll", snap.get("scroll") == [0, 0], snap.get("scroll"))

    # button geometry
    inside = [b["label"] for b in btns if not b.get("inCanvas")]
    check(f"[{tag}] all six buttons lie inside the canvas / viewport", len(btns) == 6 and not inside, {"outside": inside})
    small = [b["label"] for b in btns if b["rect"]["w"] < 44 or b["rect"]["h"] < 44]
    check(f"[{tag}] every button is at least 44x44 px", not small, {"small": small})
    cells = [(b.get("gridRowStart"), b.get("gridColumnStart"), b.get("gridRowEnd"), b.get("gridColumnEnd")) for b in btns]
    check(f"[{tag}] six distinct grid cells (no shared cell)", len(btns) == 6 and len(set(cells)) == 6, {"cells": cells})

    overlaps = []
    for i in range(len(btns)):
        for j in range(i + 1, len(btns)):
            if rects_overlap(btns[i]["rect"], btns[j]["rect"]):
                overlaps.append([btns[i]["label"], btns[j]["label"]])
    check(f"[{tag}] buttons do not overlap each other", not overlaps, {"overlaps": overlaps})

    pad = snap.get("pad")
    hud = snap.get("hud")
    dock = snap.get("dock")
    bottom = snap.get("bottom")
    header = snap.get("header")
    compass = snap.get("compass")
    check(f"[{tag}] pad does not overlap the landmark dock / bottom HUD / compass / header",
          not any(rects_overlap(pad, other) for other in (dock, bottom, compass, header)) and
          not any(rects_overlap(b["rect"], dock) for b in btns),
          {"pad": pad, "dock": dock, "bottom": bottom, "header": header, "compass": compass})
    check(f"[{tag}] HUD instruction line sits inside the canvas and clear of pad/dock/header",
          bool(hud) and not any(rects_overlap(hud, other) for other in (pad, dock, bottom, compass, header)) and
          hud["x"] >= 0 and hud["y"] >= 0 and hud["right"] <= VIEW[0] + 0.5 and hud["bottom"] <= VIEW[1] + 0.5,
          {"hud": hud, "pad": pad, "dock": dock})

    bad = [(b["label"], b.get("hit")) for b in btns if not b.get("hitIsSelf")]
    check(f"[{tag}] elementFromPoint at each button centre returns that button (6/6)",
          len(btns) == 6 and not bad, {"misses": bad})
    visible_dock = [p for p in (snap.get("presetHits") or []) if p.get("inDockView")]
    dock_bad = [(p["label"], p.get("hit")) for p in visible_dock if not p.get("hitIsSelf")]
    check(f"[{tag}] visible landmark dock buttons stay reachable (elementFromPoint)",
          len(visible_dock) > 0 and not dock_bad,
          {"visible": [p["label"] for p in visible_dock], "misses": dock_bad})
    return btns


async def state(page):
    return await page.evaluate("window.__SANAA005.getState()")


async def wait_frames(page, n=2, timeout=60):
    start = (await state(page))["frames"]
    t0 = time.time()
    while time.time() - t0 < timeout:
        st = await state(page)
        if st["frames"] >= start + n:
            return st
        await asyncio.sleep(0.2)
    return await state(page)


async def touch_start(cdp, points):
    await cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": points})


async def touch_end(cdp):
    await cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})


async def hold_until_moved(page, cdp, center, min_frames=1, max_s=18.0, delta=0.05):
    """Press at centre, wait until the player moved (or timeout), release."""
    before = (await state(page))["last"]
    p0 = before["position"] if before else None
    f0 = (await state(page))["frames"]
    await touch_start(cdp, [{"x": center[0], "y": center[1], "id": 1}])
    t0 = time.time()
    moved = None
    while time.time() - t0 < max_s:
        await asyncio.sleep(0.15)
        st = await state(page)
        last = st.get("last")
        if last and p0:
            d = ((last["position"]["x"] - p0["x"]) ** 2 + (last["position"]["z"] - p0["z"]) ** 2) ** 0.5
            if d > delta and st["frames"] >= f0 + min_frames:
                moved = st
                break
    await touch_end(cdp)
    await asyncio.sleep(0.4)
    after = await state(page)
    return {"before": before, "movedState": moved, "after": after}


async def functional_checks(page, cdp, snap, tag):
    btns = {b["label"]: b for b in snap["btns"]}
    # determinism: back to spawn, camera yaw 0 (spawn faces -Z)
    await page.evaluate("window.__SANAA005.respawn(); window.__SANAA005.setCamera(0, 0.19, 5.6);")
    await wait_frames(page, 2)
    base = (await state(page))["last"]
    check(f"[{tag}] baseline snapshot at spawn available", bool(base), base)
    y0 = base["position"]["y"]
    print("baseline", json.dumps({"pos": base["position"], "facing": base.get("facingYaw"), "grounded": base.get("grounded")}, ensure_ascii=False), flush=True)

    def disp(a, b):
        return {"dx": round(b["position"]["x"] - a["position"]["x"], 3),
                "dz": round(b["position"]["z"] - a["position"]["z"], 3),
                "dy": round(b["position"]["y"] - a["position"]["y"], 3)}

    # ▲ forward
    await page.evaluate("window.__SANAA005.respawn(); window.__SANAA005.setCamera(0, 0.19, 5.6);")
    await wait_frames(page, 2)
    r = await hold_until_moved(page, cdp, btns["▲"]["center"])
    fwd = r["movedState"]["last"] if r["movedState"] else None
    d = disp(r["before"], fwd) if fwd else None
    check(f"[{tag}] ▲ (forward) touch moves the player forward (-Z) at walk speed",
          bool(fwd) and d["dz"] < -0.05 and abs(d["dx"]) < 0.15 and 4.0 <= fwd.get("speed", 0) <= 5.2,
          {"disp": d, "speed": fwd.get("speed") if fwd else None, "hit": btns["▲"]["hit"]})

    # ▼ back
    await page.evaluate("window.__SANAA005.respawn(); window.__SANAA005.setCamera(0, 0.19, 5.6);")
    await wait_frames(page, 2)
    r = await hold_until_moved(page, cdp, btns["▼"]["center"])
    back = r["movedState"]["last"] if r["movedState"] else None
    d = disp(r["before"], back) if back else None
    check(f"[{tag}] ▼ (back) touch moves the player backward (+Z)",
          bool(back) and d["dz"] > 0.05 and abs(d["dx"]) < 0.15,
          {"disp": d, "speed": back.get("speed") if back else None, "hit": btns["▼"]["hit"]})

    # ◀ and ▶ change direction (facingYaw)
    facings = {}
    for label, sign in (("◀", -1), ("▶", 1)):
        await page.evaluate("window.__SANAA005.respawn(); window.__SANAA005.setCamera(0, 0.19, 5.6);")
        await wait_frames(page, 2)
        r = await hold_until_moved(page, cdp, btns[label]["center"])
        st = r["movedState"]["last"] if r["movedState"] else None
        d = disp(r["before"], st) if st else None
        df = (st.get("facingYaw") - r["before"].get("facingYaw")) if st else None
        facings[label] = {"disp": d, "deltaFacing": round(df, 3) if df is not None else None}
        check(f"[{tag}] {label} ({'left' if sign < 0 else 'right'}) touch strafes and turns the player",
              bool(st) and abs(d["dx"]) > 0.05 and abs(df) > 0.2,
              {"disp": d, "deltaFacing": facings[label]["deltaFacing"], "hit": btns[label]["hit"]})
    if facings.get("◀", {}).get("deltaFacing") is not None and facings.get("▶", {}).get("deltaFacing") is not None:
        check(f"[{tag}] ◀ and ▶ turn in opposite directions",
              facings["◀"]["deltaFacing"] * facings["▶"]["deltaFacing"] < 0, facings)

    # جري: two-finger hold ▲ + جري → run speed ≈ 9 m/s
    await page.evaluate("window.__SANAA005.respawn(); window.__SANAA005.setCamera(0, 0.19, 5.6);")
    await wait_frames(page, 2)
    b0 = (await state(page))["last"]
    await touch_start(cdp, [{"x": btns["▲"]["center"][0], "y": btns["▲"]["center"][1], "id": 1},
                            {"x": btns["جري"]["center"][0], "y": btns["جري"]["center"][1], "id": 2}])
    await asyncio.sleep(0.4)
    on_classes = await page.evaluate(
        "[...document.querySelectorAll('#sanaa005-pad button')].filter(b => b.classList.contains('on')).map(b => b.textContent.trim())")
    t0 = time.time()
    run_state = None
    while time.time() - t0 < 18:
        await asyncio.sleep(0.15)
        st = await state(page)
        last = st.get("last")
        if last and last.get("speed", 0) > 6.0:
            run_state = last
            break
    await touch_end(cdp)
    await asyncio.sleep(0.4)
    check(f"[{tag}] جري (run) held with ▲ raises the speed to run (≈9 m/s, > 6.5)",
          bool(run_state) and run_state.get("speed", 0) > 6.5,
          {"speed": run_state.get("speed") if run_state else None, "hit": btns["جري"]["hit"], "onButtons": on_classes})
    check(f"[{tag}] two-finger touch lights ▲ and جري together",
          sorted(on_classes) == sorted(["▲", "جري"]), {"onButtons": on_classes})

    # قفز: lifts the player off the ground
    await page.evaluate("window.__SANAA005.respawn(); window.__SANAA005.setCamera(0, 0.19, 5.6);")
    await wait_frames(page, 2)
    await page.evaluate("""
      window.__jumpProbe = { maxY: -1e9, airborne: false, t0: performance.now() };
      clearInterval(window.__jumpProbeTimer);
      window.__jumpProbeTimer = setInterval(() => {
        const s = window.__SANAA005.getState();
        const l = s && s.last;
        if (!l) return;
        if (l.position.y > window.__jumpProbe.maxY) window.__jumpProbe.maxY = l.position.y;
        if (l.grounded === false) window.__jumpProbe.airborne = true;
      }, 20);
    """)
    st0 = (await state(page))["last"]
    await touch_start(cdp, [{"x": btns["قفز"]["center"][0], "y": btns["قفز"]["center"][1], "id": 1}])
    await asyncio.sleep(0.25)
    await touch_end(cdp)
    t0 = time.time()
    while time.time() - t0 < 20:
        await asyncio.sleep(0.4)
        pr = await page.evaluate("window.__jumpProbe")
        if pr["airborne"] and pr["maxY"] - st0["position"]["y"] > 0.4:
            break
    pr = await page.evaluate("clearInterval(window.__jumpProbeTimer); window.__jumpProbe")
    check(f"[{tag}] قفز (jump) lifts the player off the ground (y rises ≥ 0.4 m, grounded false)",
          pr["airborne"] and (pr["maxY"] - st0["position"]["y"]) >= 0.4,
          {"startY": st0["position"]["y"], "maxY": pr["maxY"], "airborne": pr["airborne"], "hit": btns["قفز"]["hit"]})

    # after landing: back on the ground (sim time advances slowly under SwiftShader:
    # dt is clamped to 0.05 s per frame, so poll real time until landed)
    land = None
    t0 = time.time()
    while time.time() - t0 < 90:
        await asyncio.sleep(0.5)
        land = (await state(page))["last"]
        if land.get("grounded") is True and abs(land["position"]["y"] - y0) < 0.35:
            break
    check(f"[{tag}] player lands back on the ground after the jump",
          bool(land) and land.get("grounded") is True and abs(land["position"]["y"] - y0) < 0.35,
          {"y": land["position"]["y"] if land else None, "grounded": land.get("grounded") if land else None, "y0": y0})


async def tap_point(cdp, point, hold_ms=90):
    await touch_start(cdp, [{"x": point[0], "y": point[1], "id": 1}])
    await asyncio.sleep(hold_ms / 1000.0)
    await touch_end(cdp)


async def shot(page, path, clip=None):
    if clip:
        await page.screenshot(path=str(path), clip=clip)
    else:
        await page.screenshot(path=str(path))
    return path


async def run(args):
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    srv, port = serve()
    url = f"http://127.0.0.1:{port}{PAGE_PATH}"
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
    bad_404 = []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROME, headless=True, args=chrome_args)
        ctx = await browser.new_context(viewport={"width": VIEW[0], "height": VIEW[1]},
                                        device_scale_factor=args.dsf, is_mobile=True, has_touch=True)
        page = await ctx.new_page()
        page.on("console", lambda m: console_errors.append({"type": m.type, "text": m.text[:300]}) if m.type == "error" else None)
        page.on("pageerror", lambda e: page_errors.append(str(e)[:400]))
        page.on("response", lambda r: bad_404.append(r.url) if r.status >= 400 and "favicon" not in r.url else None)
        t_load = time.time()
        await page.goto(url, wait_until="load", timeout=240000)
        ready, ready_s = await wait_ready(page)
        print(f"page ready={ready} in {round(time.time() - t_load, 1)} s", flush=True)
        check("page ready on 390x844 touch viewport", ready.get("ready") is True, ready)
        results["page"] = {"url": PAGE_PATH, "viewport": list(VIEW), "deviceScaleFactor": args.dsf,
                           "isMobile": True, "hasTouch": True, "loadSeconds": round(time.time() - t_load, 1), "ready": ready}
        if not ready.get("ready"):
            await browser.close()
            srv.shutdown()
            return

        await wait_frames(page, 3)
        cdp = await ctx.new_cdp_session(page)

        # ---- A. layout + hit tests, before using the landmark dock ----
        snap = await page.evaluate(LAYOUT_JS)
        results["layout_initial"] = snap
        layout_checks(snap, "before-dock")
        await shot(page, out_dir / f"{args.label}-initial.png")
        await shot(page, out_dir / f"{args.label}-controls.png", clip={"x": 0, "y": VIEW[1] - 300, "width": VIEW[0], "height": 300})

        if not args.quick:
            # ---- B. functional presses (real touch) before the dock click ----
            await functional_checks(page, cdp, snap, "before-dock")

        # ---- A2. after using the landmark dock ----
        dock_btn = next((b for b in snap["presetHits"] if "السور" in b["label"]), snap["presetHits"][1])
        await tap_point(cdp, dock_btn["center"])
        await asyncio.sleep(1.0)
        snap2 = await page.evaluate(LAYOUT_JS)
        results["layout_after_preset"] = snap2
        layout_checks(snap2, "after-dock")
        await shot(page, out_dir / f"{args.label}-after-preset.png", clip={"x": 0, "y": VIEW[1] - 300, "width": VIEW[0], "height": 300})
        pressed = await page.evaluate("!!document.querySelector('.preset-btn[aria-pressed=\"true\"]') && document.querySelector('.preset-btn[aria-pressed=\"true\"]').textContent.trim()")
        check("landmark dock click registered (preset button pressed)", pressed == "السور", {"pressed": pressed})
        if not args.quick:
            r = await hold_until_moved(page, cdp, {b["label"]: b for b in snap2["btns"]}["▲"]["center"])
            after = r["after"]["last"]
            check("after dock click: ▲ touch still moves the player",
                  bool(r["movedState"]) and bool(after), {"disp": None if not r["movedState"] else r["movedState"]["last"]["position"]})

        # ---- host geometry simulation (Pachat #1433: frame 1995 px, canvas 342x560) ----
        await page.evaluate(HOST_SIM_JS)
        await asyncio.sleep(1.6)
        sim = await page.evaluate(LAYOUT_JS)
        results["layout_host_sim"] = sim
        sim_btns = sim.get("btns") or []
        sim_bad = [(b["label"], b.get("hit")) for b in sim_btns if not b.get("hitIsSelf") or not b.get("inCanvas")]
        check("host geometry (frame 1995 px, canvas 342x560): pad stays inside the canvas",
              bool(sim.get("canvas")) and sim["canvas"]["w"] == 342 and sim["canvas"]["h"] == 560 and
              sim.get("layerEqualsCanvas") is True and
              bool(sim.get("pad")) and sim["pad"]["bottom"] <= sim["canvas"]["bottom"] + 0.5 and
              sim["pad"]["y"] >= sim["canvas"]["y"] - 0.5,
              {"canvas": sim.get("canvas"), "layer": sim.get("layer"), "pad": sim.get("pad")})
        check("host geometry: elementFromPoint at all six centres still returns the button (6/6)",
              len(sim_btns) == 6 and not sim_bad, {"misses": sim_bad})
        await shot(page, out_dir / f"{args.label}-host-sim.png")
        await page.evaluate(RESTORE_JS)
        await asyncio.sleep(1.4)
        back = await page.evaluate(LAYOUT_JS)
        results["layout_restored"] = {k: back.get(k) for k in ("layer", "canvas", "layerEqualsCanvas", "pad")}
        check("host geometry removed: layer returns to the full canvas box", back.get("layerEqualsCanvas") is True,
              {"layer": back.get("layer"), "canvas": back.get("canvas")})

        # ---- C. window.__perf + message bridge ----
        perf = await page.evaluate(PERF_JS)
        results["perf"] = {k: perf.get(k) for k in ("typeofPerf", "isObject", "keys", "hasGet", "live", "messageReply")}
        results["perf"]["snapshot"] = {
            k: perf.get("snapshot", {}).get(k) for k in ("version", "perfMode", "frames", "fps", "drawCalls", "triangles",
                                                         "firstFrameMs", "canvas", "assets")
        } if perf.get("snapshot") else None
        check("window.__perf exists on the game page window (object, non-null)", perf.get("isObject") is True,
              {"typeof": perf.get("typeofPerf"), "keys": perf.get("keys")})
        snap_perf = perf.get("snapshot") or {}
        check("window.__perf.get() returns a live snapshot (frames > 0, canvas set)",
              perf.get("hasGet") is True and (snap_perf.get("frames") or 0) > 0 and bool(snap_perf.get("canvas")),
              {"frames": snap_perf.get("frames"), "canvas": snap_perf.get("canvas")})
        check("sanaa005:perf:request postMessage is answered with a snapshot",
              bool(perf.get("messageReply")) and (perf["messageReply"].get("frames") or 0) > 0,
              {"reply": perf.get("messageReply")})
        real_console = [e for e in console_errors if "404" not in e.get("text", "").lower() and "favicon" not in e.get("text", "").lower()]
        check("no page errors / console errors / failed requests on the game page",
              not page_errors and not real_console and not bad_404,
              {"pageErrors": page_errors[:5], "consoleErrors": real_console[:5], "http4xx": bad_404[:5]})

        await browser.close()

        # ---- C2. ?perf=1 panel layout (second page load) ----
        if not args.quick:
            browser = await p.chromium.launch(executable_path=CHROME, headless=True, args=chrome_args)
            ctx2 = await browser.new_context(viewport={"width": VIEW[0], "height": VIEW[1]},
                                             device_scale_factor=1, is_mobile=True, has_touch=True)
            page2 = await ctx2.new_page()
            await page2.goto(url + "?perf=1", wait_until="load", timeout=240000)
            r2, t2 = await wait_ready(page2)
            check("?perf=1 page ready", r2.get("ready") is True, r2)
            if r2.get("ready"):
                await wait_frames(page2, 2)
                snap3 = await page2.evaluate(LAYOUT_JS)
                results["perf_panel"] = {"perf": snap3.get("perf"), "canvas": snap3.get("canvas"),
                                         "header": snap3.get("header"), "pad": snap3.get("pad"), "hud": snap3.get("hud")}
                panel = snap3.get("perf")
                check("?perf=1 perf panel sits inside the canvas and overlaps pad/hud/header/dock/frame",
                      bool(panel) and panel["x"] >= 0 and panel["y"] >= 0 and
                      panel["right"] <= VIEW[0] + 0.5 and panel["bottom"] <= VIEW[1] + 0.5 and
                      not any(rects_overlap(panel, other) for other in (snap3.get("pad"), snap3.get("hud"), snap3.get("header"), snap3.get("dock"))),
                      {"panel": panel, "header": snap3.get("header"), "pad": snap3.get("pad"), "hud": snap3.get("hud")})
                await shot(page2, out_dir / f"{args.label}-perf-panel.png")
            await browser.close()

    srv.shutdown()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(EVIDENCE))
    ap.add_argument("--label", default="after")
    ap.add_argument("--dsf", type=int, default=2)
    ap.add_argument("--quick", action="store_true")
    args = ap.parse_args()
    t0 = time.time()
    asyncio.run(run(args))
    total = len(checks)
    passed = sum(1 for c in checks if c["pass"])
    results["summary"] = {"label": args.label, "checks": total, "passed": passed, "failed": total - passed,
                          "failures": failures, "seconds": round(time.time() - t0, 1), "quick": args.quick}
    results["check_log"] = checks
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    with open(out_dir / f"touch-pad-results-{args.label}.json", "w", encoding="utf-8") as fh:
        json.dump(results, fh, ensure_ascii=False, indent=1)
    print(f"\nSUMMARY {args.label}: {passed}/{total} passed, failures={failures}, {round(time.time() - t0, 1)} s", flush=True)
    sys.exit(0 if not failures else 1)


if __name__ == "__main__":
    main()
