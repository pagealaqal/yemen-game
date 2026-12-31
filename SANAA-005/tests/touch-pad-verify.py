#!/usr/bin/env python3
"""
SANAA-005 — touch controls verification on a phone viewport.

Reproduces the owner's P0 defect ("المفاتيح لم تظهر لي كي أحرّكه", Pachat #1431)
and verifies the fix on 390x844 in headless Chrome with touch emulation
(is_mobile + has_touch + real CDP touch events, no synthetic PointerEvent).

Controls verified (owner-chosen layout, Pachat #1453/#1454/#1460):
  - left: analogue stick (#sanaa005-stick, 128x128, knob #sanaa005-stick-knob)
    moving the player relative to the camera yaw (stick up = away from camera),
  - right: «جري» (#sanaa005-run, 76x76) and «قفز» (#sanaa005-jump, 76x76).

What it does and measures (nothing assumed):

  A. Layout / anchoring (390x844, before and after using the landmark dock):
     - the control layer is a child of the game frame (#viewport-wrap) and is
       laid over the canvas box itself, not the document;
     - the three controls are inside the canvas rect, at least 44 px, no two
       overlapping each other or the landmark dock / compass / header;
     - document.elementFromPoint at each control's centre returns THAT control
       (before and after a landmark-dock click), and the dock's own preset
       buttons stay reachable too;
     - no page scroll is needed (window.scrollY stays 0);
     - host geometry simulation: the game frame stretched to 1995 px with a
       342x560 canvas (what a hosted wrapper did to this page, Pachat #1433) —
       the controls must stay inside the canvas and every control must hit.
  B. Functional presses (real touchStart / touchMove / touchEnd):
       stick up/down/left/right move the player along the camera axes
       (walk ≈4.5 m/s), diagonal moves on both axes, stick is relative to the
       camera (camera yaw π/2 → stick up moves +X), «جري» + stick raises the
       speed to run (≈9.0 m/s, two-finger touch), «قفز» lifts the player off
       the ground (y rises, grounded false), knob follows the finger and
       returns to centre on release.
  C. window.__perf (Instinct's note in #1433): exists on the game page window,
     returns a snapshot via get(), answers a `sanaa005:perf:request`
     postMessage; ?perf=1 panel sits inside the canvas and overlaps nothing.

Usage:
  python3 SANAA-005/tests/touch-pad-verify.py [--label after] [--out DIR]
                                              [--dsf 2] [--quick]

    --quick   layout + hit tests + screenshots only (used to capture the
              "before" evidence on the unfixed page; functional presses are
              skipped because the broken controls cannot be pressed).
Exit code 0 = all checks passed; also writes <out>/touch-pad-results.json and
screenshots <label>-initial.png / <label>-after-preset.png / <label>-controls.png.
"""
import argparse
import asyncio
import functools
import http.server
import json
import os
import sys
import threading
import time
from pathlib import Path

from playwright.async_api import async_playwright

HERE = Path(__file__).resolve().parent
BRANCH_DIR = HERE.parent
ROOT = BRANCH_DIR.parent
EVIDENCE = BRANCH_DIR / "evidence" / "touch-pad"
CHROME = os.environ.get("SANAA_CHROME") or ("/usr/bin/google-chrome" if Path("/usr/bin/google-chrome").is_file() else "/usr/bin/chromium")
VIEW = (390, 844)
PAGE_PATH = "/SANAA-005/city/index.html"
CONTROL_KEYS = ["stick", "run", "jump"]
CONTROL_LABELS = {"stick": "عصا", "run": "جري", "jump": "قفز"}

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
  const canvas = document.getElementById('gl-canvas');
  const canvasRect = canvas ? canvas.getBoundingClientRect() : null;
  const visible = (el) => { if (!el) return false; const cs = getComputedStyle(el);
    const b = el.getBoundingClientRect(); return cs.display !== 'none' && cs.visibility !== 'hidden' && b.width > 0 && b.height > 0; };
  const item = (el, key, label) => {
    if (!el) return null;
    const bb = el.getBoundingClientRect();
    const cx = Math.round((bb.left + bb.right) / 2);
    const cy = Math.round((bb.top + bb.bottom) / 2);
    const h = hitAt(cx, cy);
    return {
      key, label, id: el.id || null, rect: R(el), center: [cx, cy],
      visible: visible(el), hit: h, hitIsSelf: document.elementFromPoint(cx, cy) === el,
      inCanvas: !!canvasRect && bb.left >= canvasRect.left - 0.5 && bb.top >= canvasRect.top - 0.5 &&
        bb.right <= canvasRect.right + 0.5 && bb.bottom <= canvasRect.bottom + 0.5 &&
        bb.left >= 0 && bb.top >= 0 && bb.right <= window.innerWidth && bb.bottom <= window.innerHeight
    };
  };
  const stick = document.getElementById('sanaa005-stick');
  const knob = document.getElementById('sanaa005-stick-knob');
  const run = document.getElementById('sanaa005-run');
  const jump = document.getElementById('sanaa005-jump');
  const controls = [item(stick, 'stick', 'عصا'), item(run, 'run', 'جري'), item(jump, 'jump', 'قفز')].filter(Boolean);

  const wrap = document.getElementById('viewport-wrap');
  const layer = document.getElementById('sanaa005-layer');
  const hud = document.getElementById('sanaa005-hud');
  const perf = document.getElementById('sanaa005-perf');
  const dock = document.querySelector('.preset-dock');
  const bottom = document.querySelector('.hud-bottom');
  const header = document.querySelector('.hud-header');
  const compass = document.querySelector('.compass-wrap');
  const layerRect = R(layer);
  const canvasBox = R(canvas);
  const anchor = (el) => {
    const chain = [];
    let cur = el;
    while (cur && cur !== document.documentElement) {
      chain.push(cur.tagName + (cur.id ? '#' + cur.id : ''));
      cur = cur.parentElement;
    }
    return chain;
  };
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
  return {
    viewport: [window.innerWidth, window.innerHeight],
    dpr: window.devicePixelRatio,
    scroll: [window.scrollX, window.scrollY],
    docScroll: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
    canvas: canvasBox, canvasBuffer: canvas ? [canvas.width, canvas.height] : null,
    wrap: R(wrap), layer: layerRect,
    layerEqualsCanvas: !!layerRect && !!canvasBox &&
      Math.abs(layerRect.x - canvasBox.x) <= 1 && Math.abs(layerRect.y - canvasBox.y) <= 1 &&
      Math.abs(layerRect.w - canvasBox.w) <= 1 && Math.abs(layerRect.h - canvasBox.h) <= 1,
    controlsParent: stick ? anchor(stick) : null,
    controlsInFrame: !!(stick && wrap && wrap.contains(stick)),
    pad: R(document.getElementById('sanaa005-pad')), stick: R(stick), knob: R(knob),
    hud: R(hud), hudVisible: visible(hud), perf: R(perf),
    dock: R(dock), bottom: R(bottom), header: R(header), compass: R(compass),
    controls, presetHits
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
    let done = false;
    let tries = 0;
    const finish = (v) => { if (done) return; done = true; clearInterval(tick); clearTimeout(deadline); window.removeEventListener('message', onMsg); resolve(v); };
    const onMsg = (ev) => { if (ev.data && ev.data.type === 'sanaa005:perf') finish(ev.data.snapshot || null); };
    window.addEventListener('message', onMsg);
    const ask = () => window.postMessage({ type: 'sanaa005:perf:request' }, '*');
    ask();
    // the game frame is busy rendering under SwiftShader: re-ask every 1.5 s,
    // give up after 12 s
    const tick = setInterval(() => { tries += 1; if (tries <= 8) ask(); }, 1500);
    const deadline = setTimeout(() => finish(null), 12000);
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
    controls = snap.get("controls") or []
    keys = sorted((c.get("key") or "") for c in controls)
    check(f"[{tag}] three touch controls present (stick + جري + قفز)",
          len(controls) == 3 and keys == sorted(CONTROL_KEYS) and all(c.get("visible") for c in controls),
          {"controls": [(c.get("key"), c.get("label"), c.get("visible")) for c in controls]})
    check(f"[{tag}] control layer is anchored inside the game frame (#viewport-wrap)",
          snap.get("controlsInFrame") is True and "MAIN#viewport-wrap" in (snap.get("controlsParent") or []),
          {"parent": snap.get("controlsParent"), "inFrame": snap.get("controlsInFrame")})
    check(f"[{tag}] layer box equals canvas box", snap.get("layerEqualsCanvas") is True,
          {"layer": snap.get("layer"), "canvas": snap.get("canvas")})
    canvas = snap.get("canvas")
    check(f"[{tag}] canvas fills the 390x844 viewport",
          bool(canvas) and abs(canvas["x"]) <= 1 and abs(canvas["y"]) <= 1 and
          abs(canvas["w"] - VIEW[0]) <= 1 and abs(canvas["h"] - VIEW[1]) <= 1, canvas)
    check(f"[{tag}] no page scroll", snap.get("scroll") == [0, 0], snap.get("scroll"))

    outside = [c["key"] for c in controls if not c.get("inCanvas")]
    check(f"[{tag}] all three controls lie inside the canvas / viewport", len(controls) == 3 and not outside, {"outside": outside})
    small = [c["key"] for c in controls if c["rect"]["w"] < 44 or c["rect"]["h"] < 44]
    check(f"[{tag}] every control is at least 44x44 px", not small, {"small": small})
    sizes = {c["key"]: [c["rect"]["w"], c["rect"]["h"]] for c in controls}
    check(f"[{tag}] stick is 128x128 and جري/قفز are 76x76",
          sizes.get("stick") == [128, 128] and sizes.get("run") == [76, 76] and sizes.get("jump") == [76, 76], sizes)

    overlaps = []
    for i in range(len(controls)):
        for j in range(i + 1, len(controls)):
            if rects_overlap(controls[i]["rect"], controls[j]["rect"]):
                overlaps.append([controls[i]["key"], controls[j]["key"]])
    check(f"[{tag}] controls do not overlap each other", not overlaps, {"overlaps": overlaps})

    pad = snap.get("pad")
    stick = snap.get("stick")
    dock = snap.get("dock")
    bottom = snap.get("bottom")
    header = snap.get("header")
    compass = snap.get("compass")
    check(f"[{tag}] controls do not overlap the landmark dock / bottom HUD / compass / header",
          not any(rects_overlap(stick, other) for other in (dock, bottom, compass, header)) and
          not any(rects_overlap(c["rect"], dock) for c in controls),
          {"stick": stick, "dock": dock, "bottom": bottom, "header": header, "compass": compass})
    hud = snap.get("hud")
    check(f"[{tag}] HUD diagnostic line hidden on the phone width (no overlap with the controls)",
          snap.get("hudVisible") is False and (snap.get("hud") is None or hud["w"] == 0),
          {"hudVisible": snap.get("hudVisible"), "hud": hud})

    bad = [(c["key"], c.get("hit")) for c in controls if not c.get("hitIsSelf")]
    check(f"[{tag}] elementFromPoint at each control centre returns that control (3/3)",
          len(controls) == 3 and not bad, {"misses": bad})
    visible_dock = [p for p in (snap.get("presetHits") or []) if p.get("inDockView")]
    dock_bad = [(p["label"], p.get("hit")) for p in visible_dock if not p.get("hitIsSelf")]
    check(f"[{tag}] visible landmark dock buttons stay reachable (elementFromPoint)",
          len(visible_dock) > 0 and not dock_bad,
          {"visible": [p["label"] for p in visible_dock], "misses": dock_bad})
    return controls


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


async def touch_move(cdp, points):
    await cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": points})


async def touch_end(cdp):
    await cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})


def stick_point(snap, dx, dy, travel=36.0):
    c = snap["stick"]
    return {"x": c["x"] + c["w"] / 2 + dx * travel, "y": c["y"] + c["h"] / 2 + dy * travel, "id": 1}


def angle_diff(a, b):
    import math
    return abs(math.atan2(math.sin(a - b), math.cos(a - b)))


async def stick_hold(page, cdp, snap, dx, dy, max_s=18.0, extra_points=None, min_speed=None, delta=0.05,
                     expect_facing=None, facing_tol=0.2):
    """Put a finger on the stick at (dx, dy) of full travel.

    The stick steers the facing towards camYaw + stick angle at a limited turn
    rate (12 rad/s), so when the requested direction differs from the current
    facing the player turns first and only then moves along that direction.
    With `expect_facing`, the baseline is re-taken once the facing has reached
    the target (within facing_tol radians) and the displacement is measured from
    there. Button `on` classes are sampled while the touch is still down.
    """
    before = (await state(page))["last"]
    pt = stick_point(snap, dx, dy)
    pts = [pt] + (extra_points or [])
    await touch_start(cdp, pts)
    t0 = time.time()
    baseline = before
    if expect_facing is not None:
        while time.time() - t0 < max_s:
            await asyncio.sleep(0.15)
            st = await state(page)
            last = st.get("last")
            if last and angle_diff(last.get("facingYaw", 0), expect_facing) <= facing_tol:
                baseline = last
                break
    p0 = baseline["position"] if baseline else None
    moved = None
    while time.time() - t0 < max_s:
        await asyncio.sleep(0.15)
        st = await state(page)
        last = st.get("last")
        if not last or not p0:
            continue
        if min_speed is not None:
            if last.get("speed", 0) > min_speed:
                moved = st
                break
            continue
        d = ((last["position"]["x"] - p0["x"]) ** 2 + (last["position"]["z"] - p0["z"]) ** 2) ** 0.5
        if d > delta:
            moved = st
            break
    on_classes = await page.evaluate(
        "[...document.querySelectorAll('#sanaa005-actions button')].filter(b => b.classList.contains('on')).map(b => b.textContent.trim())")
    await touch_end(cdp)
    await asyncio.sleep(0.4)
    after = await state(page)
    return {"before": baseline, "movedState": moved, "after": after, "onButtons": on_classes,
            "initialFacing": before.get("facingYaw"),
            "facingAtMove": (moved["last"].get("facingYaw") if moved else None)}


def disp(a, b):
    return {"dx": round(b["position"]["x"] - a["position"]["x"], 3),
            "dz": round(b["position"]["z"] - a["position"]["z"], 3),
            "dy": round(b["position"]["y"] - a["position"]["y"], 3)}


async def reset(page, cam_yaw=0.0):
    await page.evaluate("window.__SANAA005.respawn(); window.__SANAA005.setCamera(%s, 0.19, 5.6);" % cam_yaw)
    await wait_frames(page, 2)


async def functional_checks(page, cdp, snap, tag):
    ctl = {c["key"]: c for c in snap["controls"]}
    await reset(page)
    base = (await state(page))["last"]
    check(f"[{tag}] baseline snapshot at spawn available", bool(base), base)
    y0 = base["position"]["y"]
    print("baseline", json.dumps({"pos": base["position"], "facing": base.get("facingYaw"), "grounded": base.get("grounded")}, ensure_ascii=False), flush=True)

    # stick up = forward (away from camera): -Z at camera yaw 0
    await reset(page)
    r = await stick_hold(page, cdp, snap, 0.0, -1.0, expect_facing=0.0)
    fwd = r["movedState"]["last"] if r["movedState"] else None
    d = disp(r["before"], fwd) if fwd else None
    check(f"[{tag}] stick up moves the player forward (-Z) at walk speed (≈4.5 m/s)",
          bool(fwd) and d["dz"] < -0.05 and abs(d["dx"]) < 0.15 and 4.0 <= fwd.get("speed", 0) <= 5.2,
          {"disp": d, "speed": fwd.get("speed") if fwd else None})

    # stick down = back
    await reset(page)
    r = await stick_hold(page, cdp, snap, 0.0, 1.0, expect_facing=3.141592653589793)
    back = r["movedState"]["last"] if r["movedState"] else None
    d = disp(r["before"], back) if back else None
    check(f"[{tag}] stick down moves the player backward (+Z)",
          bool(back) and d["dz"] > 0.05 and abs(d["dx"]) < 0.15,
          {"disp": d, "speed": back.get("speed") if back else None})

    # stick left / right: strafe and turn
    facings = {}
    for sign, name, exp in ((-1.0, "left", "dx < 0"), (1.0, "right", "dx > 0")):
        await reset(page)
        r = await stick_hold(page, cdp, snap, sign, 0.0, expect_facing=sign * 1.5707963267948966)
        st = r["movedState"]["last"] if r["movedState"] else None
        d = disp(r["before"], st) if st else None
        df = (st.get("facingYaw") - r["initialFacing"]) if st else None
        facings[name] = {"disp": d, "deltaFacing": round(df, 3) if df is not None else None}
        ok = bool(st) and ((d["dx"] < -0.05) if sign < 0 else (d["dx"] > 0.05)) and abs(df) > 0.2
        check(f"[{tag}] stick {name} strafes and turns the player ({exp})", ok,
              {"disp": d, "deltaFacing": facings[name]["deltaFacing"]})
    if facings.get("left", {}).get("deltaFacing") is not None and facings.get("right", {}).get("deltaFacing") is not None:
        check(f"[{tag}] stick left and right turn in opposite directions",
              facings["left"]["deltaFacing"] * facings["right"]["deltaFacing"] < 0, facings)

    # diagonal (up-right): both axes move
    await reset(page)
    r = await stick_hold(page, cdp, snap, 0.7071, -0.7071, expect_facing=0.7853981633974483)
    diag = r["movedState"]["last"] if r["movedState"] else None
    d = disp(r["before"], diag) if diag else None
    check(f"[{tag}] stick diagonal (up-right) moves on both axes (≈45°)",
          bool(diag) and d["dx"] > 0.03 and d["dz"] < -0.03,
          {"disp": d, "facing": diag.get("facingYaw") if diag else None})

    # stick is relative to the camera: rotate the camera to yaw π/2 → stick up moves +X
    await reset(page, cam_yaw=1.5707963267948966)
    r = await stick_hold(page, cdp, snap, 0.0, -1.0, expect_facing=1.5707963267948966)
    rel = r["movedState"]["last"] if r["movedState"] else None
    d = disp(r["before"], rel) if rel else None
    check(f"[{tag}] stick is relative to the camera (camera yaw π/2 → stick up moves +X)",
          bool(rel) and d["dx"] > 0.05 and abs(d["dz"]) < 0.15,
          {"disp": d, "speed": rel.get("speed") if rel else None})

    # knob follows the finger, then returns to centre
    await reset(page)
    pt = stick_point(snap, 0.0, -1.0)
    await touch_start(cdp, [pt])
    await asyncio.sleep(0.5)
    knob_during = await page.evaluate("(() => { const k = document.getElementById('sanaa005-stick-knob'); const s = document.getElementById('sanaa005-stick'); const kb = k.getBoundingClientRect(); const sb = s.getBoundingClientRect(); return { dx: Math.round((kb.left + kb.width/2) - (sb.left + sb.width/2)), dy: Math.round((kb.top + kb.height/2) - (sb.top + sb.height/2)), on: s.classList.contains('on') }; })()")
    stick_state = await page.evaluate("window.__SANAA005.getState().stick")
    await touch_end(cdp)
    await asyncio.sleep(0.5)
    knob_after = await page.evaluate("(() => { const k = document.getElementById('sanaa005-stick-knob'); const s = document.getElementById('sanaa005-stick'); const kb = k.getBoundingClientRect(); const sb = s.getBoundingClientRect(); return { dx: Math.round((kb.left + kb.width/2) - (sb.left + sb.width/2)), dy: Math.round((kb.top + kb.height/2) - (sb.top + sb.height/2)), on: s.classList.contains('on') }; })()")
    stick_after = await page.evaluate("window.__SANAA005.getState().stick")
    check(f"[{tag}] stick knob follows the finger (up) and returns to centre on release",
          knob_during["dy"] < -20 and abs(knob_during["dx"]) <= 3 and knob_during["on"] is True and
          abs(knob_after["dx"]) <= 1 and abs(knob_after["dy"]) <= 1 and knob_after["on"] is False and
          stick_state.get("active") is True and stick_after.get("active") is False,
          {"during": knob_during, "after": knob_after, "stickDuring": stick_state, "stickAfter": stick_after})

    # جري: two-finger — stick up + جري → run speed ≈ 9 m/s
    await reset(page)
    r = await stick_hold(page, cdp, snap, 0.0, -1.0, min_speed=6.0, expect_facing=0.0,
                         extra_points=[{"x": ctl["run"]["center"][0], "y": ctl["run"]["center"][1], "id": 2}])
    run_state = r["movedState"]["last"] if r["movedState"] else None
    on_classes = r["onButtons"]
    check(f"[{tag}] «جري» held with the stick raises the speed to run (≈9.0 m/s, > 6.5)",
          bool(run_state) and run_state.get("speed", 0) > 6.5,
          {"speed": run_state.get("speed") if run_state else None, "onButtons": on_classes})
    check(f"[{tag}] two-finger touch lights «جري» while the stick is held",
          "جري" in on_classes, {"onButtons": on_classes})

    # قفز: lifts the player off the ground
    await reset(page)
    await page.evaluate("""
      window.__jumpProbe = { maxY: -1e9, airborne: false };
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
    jump_pt = {"x": ctl["jump"]["center"][0], "y": ctl["jump"]["center"][1], "id": 1}
    await touch_start(cdp, [jump_pt])
    await asyncio.sleep(0.25)
    await touch_end(cdp)
    t0 = time.time()
    while time.time() - t0 < 20:
        await asyncio.sleep(0.4)
        pr = await page.evaluate("window.__jumpProbe")
        if pr["airborne"] and pr["maxY"] - st0["position"]["y"] > 0.4:
            break
    pr = await page.evaluate("clearInterval(window.__jumpProbeTimer); window.__jumpProbe")
    check(f"[{tag}] «قفز» lifts the player off the ground (y rises ≥ 0.4 m, grounded false)",
          pr["airborne"] and (pr["maxY"] - st0["position"]["y"]) >= 0.4,
          {"startY": st0["position"]["y"], "maxY": pr["maxY"], "airborne": pr["airborne"]})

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
            await reset(page)
            r = await stick_hold(page, cdp, snap2, 0.0, -1.0, expect_facing=None)
            after = r["movedState"]["last"] if r["movedState"] else None
            check("after dock click: stick up still moves the player",
                  bool(after), {"position": after["position"] if after else None})

        # ---- host geometry simulation (Pachat #1433: frame 1995 px, canvas 342x560) ----
        await page.evaluate(HOST_SIM_JS)
        await asyncio.sleep(1.6)
        sim = await page.evaluate(LAYOUT_JS)
        results["layout_host_sim"] = sim
        sim_controls = sim.get("controls") or []
        sim_bad = [(c["key"], c.get("hit")) for c in sim_controls if not c.get("hitIsSelf") or not c.get("inCanvas")]
        check("host geometry (frame 1995 px, canvas 342x560): controls stay inside the canvas",
              bool(sim.get("canvas")) and sim["canvas"]["w"] == 342 and sim["canvas"]["h"] == 560 and
              sim.get("layerEqualsCanvas") is True and
              bool(sim.get("stick")) and sim["stick"]["bottom"] <= sim["canvas"]["bottom"] + 0.5 and
              sim["stick"]["y"] >= sim["canvas"]["y"] - 0.5 and
              bool(sim.get("controls")) and not [c["key"] for c in sim_controls if not c.get("inCanvas")],
              {"canvas": sim.get("canvas"), "layer": sim.get("layer"), "stick": sim.get("stick")})
        check("host geometry: elementFromPoint at all three centres still returns the control (3/3)",
              len(sim_controls) == 3 and not sim_bad, {"misses": sim_bad})
        await shot(page, out_dir / f"{args.label}-host-sim.png")
        await page.evaluate(RESTORE_JS)
        await asyncio.sleep(1.4)
        back = await page.evaluate(LAYOUT_JS)
        results["layout_restored"] = {k: back.get(k) for k in ("layer", "canvas", "layerEqualsCanvas", "stick")}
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
                                         "header": snap3.get("header"), "stick": snap3.get("stick")}
                panel = snap3.get("perf")
                check("?perf=1 perf panel sits inside the canvas and overlaps stick/run/jump/header/dock",
                      bool(panel) and panel["x"] >= 0 and panel["y"] >= 0 and
                      panel["right"] <= VIEW[0] + 0.5 and panel["bottom"] <= VIEW[1] + 0.5 and
                      not any(rects_overlap(panel, other) for other in (snap3.get("stick"), snap3.get("header"), snap3.get("dock"), snap3.get("bottom"))) and
                      not any(rects_overlap(panel, c.get("rect")) for c in (snap3.get("controls") or [])),
                      {"panel": panel, "header": snap3.get("header"), "stick": snap3.get("stick")})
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
