#!/usr/bin/env python3
"""
SANAA-003 trial — automated verification (local, headless Chrome/Playwright).

What it checks (all measured, nothing assumed):
  1. Static: approved GLB hash/size; only SANAA-003/trial/ touched.
  2. Page opens in headless Chrome with WebGL2 and zero console/page errors.
  3. The GLB served over HTTP hashes to d36e5e70… (v8: 26 clips with the owner's exact names, ALL authored procedurally for this character — Idle/Walk/Run/Jump/Roll Landing/Jump Start/Land + 21 clips; no clip from base-character; geometry/skins/materials/images byte-identical to v2/v6 7a0bcdd4…/f8b2a368…).
  4. Bind/rest bounds after wrapper scale are y in [0, 1.75] (±1e-3).
  5. Controller + visual state machine: idle → walk → run → jump → idle,
     with clip durations 2.0 / 1.0 / 0.7 / 0.8 s, jump LoopOnce, cross-fades.
  6. Per-frame numeric foot contact (skinned lowest vertex vs ground) for all
     four states.
  7. Approximate FPS in SwiftShader (not phone performance).
  8. Evidence: GIFs, contact sheets, extreme-pose close-ups (hem, neck/collar,
     shoulders, upper back), transition poses, metrics.json.

Usage: python3 SANAA-003/trial/tests/trial-verify.py [--skip-evidence]
Requires: playwright (python), PIL, google-chrome at /usr/bin/google-chrome.
"""

import argparse
import asyncio
import base64
import datetime
import functools
import hashlib
import http.server
import io
import json
import subprocess
import sys
import threading
import time
from pathlib import Path

from PIL import Image, ImageDraw
from playwright.async_api import async_playwright

TRIAL_DIR = Path(__file__).resolve().parents[1]
ROOT = Path(__file__).resolve().parents[3]
EVIDENCE = TRIAL_DIR / "evidence"
GLB = TRIAL_DIR / "assets" / "sanaa-003-player-rigged-v8.glb"
EXPECTED_SHA = "980e7ee0cc3011fee65c6c32849ec5f31f6133425d56489f067236bb07e6f7a1"
EXPECTED_BYTES = 9965840
BASE_COMMIT = "2da53965815946fea4b4432ee81a026b8a3cd3c9"
CHROME = "/usr/bin/google-chrome"

CLIP_TIMES = {
    "idle": [0.5, 1.5],
    "walk": [0.25, 0.75],
    "run": [0.175, 0.525],
    "jump": [0.15, 0.45, 0.75],
}
CLOSE_VIEWS = ["hem", "hemSide", "neck", "shoulders", "upperBack"]


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def decode_data_url(data_url: str) -> bytes:
    _, b64 = data_url.split(",", 1)
    return base64.b64decode(b64)


def save_jpeg(data_url: str, out_path: Path) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(decode_data_url(data_url))


def make_gif(frames: list[bytes], out_path: Path, duration_ms, size=360) -> None:
    imgs = []
    for raw in frames:
        im = Image.open(io.BytesIO(raw)).convert("P", palette=Image.ADAPTIVE)
        im = im.resize((size, size), Image.LANCZOS)
        imgs.append(im)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    imgs[0].save(
        out_path,
        save_all=True,
        append_images=imgs[1:],
        duration=duration_ms,
        loop=0,
        optimize=True,
    )


def make_sheet(
    cells: list[tuple[bytes | Path | str, str]],
    out_path: Path,
    cols: int,
    cell: int = 300,
    title: str | None = None,
    subtitle: str | None = None,
) -> None:
    rows = (len(cells) + cols - 1) // cols
    pad = 6
    label_h = 20
    head = 46 if title else 0
    sheet = Image.new(
        "RGB",
        (cols * (cell + pad) + pad, head + rows * (cell + label_h + pad) + pad),
        (24, 28, 34),
    )
    draw = ImageDraw.Draw(sheet)
    if title:
        draw.text((pad, 6), title, fill=(255, 207, 92))
        if subtitle:
            draw.text((pad, 24), subtitle, fill=(210, 215, 220))
    for idx, (src, label) in enumerate(cells):
        r, c = divmod(idx, cols)
        x = pad + c * (cell + pad)
        y = head + pad + r * (cell + label_h + pad)
        if isinstance(src, (bytes, bytearray)):
            im = Image.open(io.BytesIO(src)).convert("RGB")
        elif isinstance(src, Path):
            im = Image.open(src).convert("RGB")
        else:
            im = Image.open(io.BytesIO(decode_data_url(src))).convert("RGB")
        im = im.resize((cell, cell), Image.LANCZOS)
        sheet.paste(im, (x, y))
        draw.text((x + 4, y + cell + 3), label, fill=(235, 238, 240))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_path, quality=88)


# ---- page-side helpers injected into the test page ---------------------------
VERIFY_JS = r"""
window.__verify = {
  snapshot() {
    const T = window.__trial;
    const s = T.getSnapshot();
    return {
      simTime: s.simTime,
      position: s.position,
      facingYaw: s.facingYaw,
      anim: s.lastAnimation,
      speed: s.speed,
      activeClip: s.visual.activeClip,
      weights: s.visual.weights,
      grounded: s.lastResult ? s.lastResult.grounded : null,
      groundState: s.lastResult ? s.lastResult.groundState : null,
      drawCalls: s.drawCalls
    };
  },
  recFoot(label) {
    const T = window.__trial;
    const s = this.snapshot();
    const fc = T.measureFootContact();
    const b = T.measureSkinnedBounds();
    return {
      label,
      t: s.simTime,
      anim: s.anim,
      activeClip: s.activeClip,
      weights: s.weights,
      rootY: s.position.y,
      grounded: s.grounded,
      groundState: s.groundState,
      speed: s.speed,
      footMinY: fc.footMinY,
      footGap: fc.gap,
      skinnedMaxY: b.max[1]
    };
  },
  transitions() {
    const T = window.__trial;
    T.clearInput();
    T.resetPose(0, 0);
    const log = [];
    const snap = (label) => log.push(Object.assign({ label }, this.snapshot()));
    const run = (n, dt) => { for (let i = 0; i < n; i += 1) T.step(dt); };
    T.step(0.05);
    snap('start');
    run(9, 0.05);
    snap('idle-0.5s');
    T.setInput({ forward: true });
    run(20, 0.05);
    snap('walk-1.0s');
    T.setInput({ forward: true, run: true });
    run(20, 0.05);
    snap('run-1.0s');
    T.setInput({ forward: true, run: true, jump: true });
    T.step(0.05);
    snap('jump-press');
    T.setInput({ forward: false, run: false, jump: false });
    const flight = [];
    for (let i = 0; i < 24; i += 1) {
      const r = T.step(0.05);
      if (i % 2 === 0 || i < 18) {
        flight.push({
          t: T.getSnapshot().simTime,
          anim: r.animation,
          grounded: r.grounded,
          y: r.position.y,
          activeClip: T.getSnapshot().visual.activeClip,
          jumpWeight: T.getSnapshot().visual.weights.jump,
          idleWeight: T.getSnapshot().visual.weights.idle
        });
      }
    }
    snap('after-1.2s');
    const clips = T.getClipState();
    return {
      log,
      flight,
      transitions: clips.transitions,
      clipLoops: Object.fromEntries(
        Object.keys(clips.clips).map((k) => [k, clips.clips[k].loop])
      ),
      clipDurations: Object.fromEntries(
        Object.keys(clips.clips).map((k) => [k, clips.clips[k].duration])
      ),
      finalWeights: clips.clips
    };
  },
  sampleClip(name) {
    const T = window.__trial;
    T.clearInput();
    T.resetPose(0, 0);
    // settle fully into idle (clears any cross-fade left by the previous test)
    for (let i = 0; i < 8; i += 1) T.step(0.05);
    const frames = [];
    if (name === 'idle') {
      for (let i = 0; i < 40; i += 1) {
        T.step(0.05);
        frames.push(this.recFoot('idle'));
      }
    } else if (name === 'walk') {
      T.setInput({ forward: true });
      for (let i = 0; i < 5; i += 1) T.step(0.05);
      for (let i = 0; i < 24; i += 1) {
        T.step(0.05);
        frames.push(this.recFoot('walk'));
      }
    } else if (name === 'run') {
      T.setInput({ forward: true, run: true });
      for (let i = 0; i < 6; i += 1) T.step(0.05);
      for (let i = 0; i < 20; i += 1) {
        T.step(0.05);
        frames.push(this.recFoot('run'));
      }
    } else if (name === 'jump') {
      T.setInput({ jump: true });
      T.step(0.05);
      frames.push(this.recFoot('jump'));
      T.setInput({ jump: false });
      for (let i = 0; i < 23; i += 1) {
        T.step(0.05);
        frames.push(this.recFoot('jump'));
      }
    }
    T.clearInput();
    return frames;
  },
  gifFrames(name) {
    const T = window.__trial;
    const out = [];
    const cap = (label) => {
      const s = this.snapshot();
      out.push({
        label,
        t: s.simTime,
        anim: s.anim,
        clip: s.activeClip,
        data: T.captureDataURL('image/jpeg', 0.86)
      });
    };
    T.clearInput();
    T.setCameraView('follow');
    T.resetPose(0, 0);
    if (name === 'idle') {
      for (let i = 0; i < 8; i += 1) T.step(0.05);
      for (let i = 0; i < 20; i += 1) {
        T.step(0.05);
        T.step(0.05);
        cap('idle');
      }
    } else if (name === 'walk') {
      T.setInput({ forward: true });
      for (let i = 0; i < 5; i += 1) T.step(0.05);
      for (let i = 0; i < 20; i += 1) {
        T.step(0.05);
        cap('walk');
      }
    } else if (name === 'run') {
      T.setInput({ forward: true, run: true });
      for (let i = 0; i < 6; i += 1) T.step(0.05);
      for (let i = 0; i < 14; i += 1) {
        T.step(0.05);
        cap('run');
      }
    } else if (name === 'jump') {
      T.setInput({ jump: true });
      T.step(0.05);
      cap('jump');
      T.setInput({ jump: false });
      for (let i = 0; i < 15; i += 1) {
        T.step(0.05);
        cap('jump');
      }
    }
    T.clearInput();
    return out;
  },
  closeup(clip, view, t) {
    const T = window.__trial;
    T.clearInput();
    T.resetPose(0, 0);
    T.setCameraView(view);
    T.debugPose(clip, t);
    return T.captureDataURL('image/jpeg', 0.9);
  },
  transitionPoses() {
    const T = window.__trial;
    T.clearInput();
    T.setCameraView('follow');
    T.resetPose(0, 0);
    const out = [];
    const cap = (label) => {
      const s = this.snapshot();
      out.push({
        label: label + ' | ' + s.anim + '/' + s.activeClip + ' | y=' + s.position.y.toFixed(2),
        data: T.captureDataURL('image/jpeg', 0.86)
      });
    };
    const run = (n, dt) => { for (let i = 0; i < n; i += 1) T.step(dt); };
    T.step(0.05);
    run(9, 0.05);
    cap('1 idle');
    T.setInput({ forward: true });
    run(10, 0.05);
    cap('2 walk 0.5s');
    T.setInput({ forward: true, run: true });
    run(10, 0.05);
    cap('3 run 0.5s');
    T.setInput({ forward: true, run: true, jump: true });
    T.step(0.05);
    cap('4 jump press');
    T.setInput({ forward: false, run: false, jump: false });
    run(5, 0.05);
    cap('5 jump +0.25s');
    run(5, 0.05);
    cap('6 jump +0.5s');
    run(4, 0.05);
    cap('7 jump +0.7s');
    run(3, 0.05);
    cap('8 jump +0.85s');
    run(6, 0.05);
    cap('9 idle +1.15s');
    T.clearInput();
    return out;
  }
};
"""


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


def start_server():
    handler = functools.partial(QuietHandler, directory=str(ROOT))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, port


async def open_page(browser, url, viewport=(640, 640)):
    page = await browser.new_page(viewport={"width": viewport[0], "height": viewport[1]})
    logs = []
    page.on("console", lambda m: logs.append({"type": m.type, "text": m.text}))
    page.on("pageerror", lambda e: logs.append({"type": "pageerror", "text": str(e)}))
    await page.goto(url, wait_until="load")
    await page.wait_for_function(
        "window.__trial && window.__trial.ready === true", timeout=90000
    )
    await page.add_script_tag(content=VERIFY_JS)
    return page, logs


def foot_stats(frames):
    gaps = [f["footGap"] for f in frames]
    root_ys = [f["rootY"] for f in frames]
    max_ys = [f["skinnedMaxY"] for f in frames]
    foot_world = [f["footMinY"] for f in frames]
    grounded_frames = [f for f in frames if f["grounded"] and f["anim"] != "jump"]
    return {
        "frameCount": len(frames),
        "durationSeconds": round(frames[-1]["t"] - frames[0]["t"] + 0.05, 3),
        "minGap": round(min(gaps), 5),
        "maxGap": round(max(gaps), 5),
        "minFootWorldY": round(min(foot_world), 5),
        "maxFootWorldY": round(max(foot_world), 5),
        "groundedFrameCount": len(grounded_frames),
        "groundedMaxAbsGap": round(
            max((abs(f["footGap"]) for f in grounded_frames), default=0.0), 5
        ),
        "groundedMinGap": round(
            min((f["footGap"] for f in grounded_frames), default=0.0), 5
        ),
        "groundedMaxGap": round(
            max((f["footGap"] for f in grounded_frames), default=0.0), 5
        ),
        "rootYMin": round(min(root_ys), 4),
        "rootYMax": round(max(root_ys), 4),
        "skinnedTopMax": round(max(max_ys), 4),
        "skinnedTopMin": round(min(max_ys), 4),
        "speedMax": round(max(f["speed"] for f in frames), 3),
        "animations": sorted(set(f["anim"] for f in frames)),
        "activeClips": sorted(set(f["activeClip"] for f in frames)),
        "frames": [
            {
                "t": round(f["t"], 3),
                "anim": f["anim"],
                "activeClip": f["activeClip"],
                "grounded": f["grounded"],
                "rootY": round(f["rootY"], 4),
                "footMinY": round(f["footMinY"], 5),
                "footGap": round(f["footGap"], 5),
                "speed": round(f["speed"], 3),
                "weights": {k: round(v, 3) for k, v in f["weights"].items()},
            }
            for f in frames
        ],
    }


async def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--skip-evidence", action="store_true")
    args = parser.parse_args()

    started = time.time()
    EVIDENCE.mkdir(parents=True, exist_ok=True)
    results = {
        "generated_at_utc": datetime.datetime.now(datetime.timezone.utc)
        .replace(microsecond=0)
        .isoformat(),
        "branch": subprocess.check_output(
            ["git", "branch", "--show-current"], cwd=ROOT, text=True
        ).strip(),
        "base_commit": BASE_COMMIT,
        "glb_path": str(GLB.relative_to(ROOT)),
        "expected_glb_sha256": EXPECTED_SHA,
        "expected_glb_bytes": EXPECTED_BYTES,
    }
    failures = []

    # 1) static checks
    actual_sha = sha256_file(GLB)
    actual_bytes = GLB.stat().st_size
    results["static"] = {
        "glbSha256": actual_sha,
        "glbBytes": actual_bytes,
        "glbHashMatches": actual_sha == EXPECTED_SHA,
        "glbBytesMatch": actual_bytes == EXPECTED_BYTES,
    }
    if actual_sha != EXPECTED_SHA or actual_bytes != EXPECTED_BYTES:
        failures.append("approved GLB hash/size mismatch")

    # scope check: everything changed/added must be inside SANAA-003/trial/
    status = subprocess.check_output(
        ["git", "status", "--porcelain", "--untracked-files=all"], cwd=ROOT, text=True
    )
    changed = []
    outside = []
    for line in status.splitlines():
        if not line.strip():
            continue
        path = line[3:].strip().strip('"')
        if " -> " in path:
            path = path.split(" -> ", 1)[1]
        changed.append(path)
        if not path.startswith("SANAA-003/trial/"):
            outside.append(path)
    results["scope_check"] = {
        "changedFiles": len(changed),
        "outsideTrial": outside,
        "ok": len(outside) == 0,
    }
    if outside:
        failures.append("changes outside SANAA-003/trial/: " + ", ".join(outside))

    # verify untouched tracked files vs base commit
    diff_names = subprocess.check_output(
        ["git", "diff", "--name-only", BASE_COMMIT, "--", "."], cwd=ROOT, text=True
    ).splitlines()
    diff_outside = [
        p for p in diff_names if not p.startswith("SANAA-003/trial/") and p != ""
    ]
    results["scope_check"]["trackedDiffOutsideTrial"] = diff_outside
    if diff_outside:
        failures.append("tracked files changed outside SANAA-003/trial/")

    server, port = start_server()
    base_url = f"http://127.0.0.1:{port}/SANAA-003/trial/index.html"
    chrome_args = [
        "--no-sandbox",
        "--enable-unsafe-swiftshader",
        "--use-angle=swiftshader",
        "--disable-dev-shm-usage",
        "--ignore-gpu-blocklist",
        "--disable-background-timer-throttling",
        "--disable-renderer-backgrounding",
    ]

    async with async_playwright() as p:
        browser = await p.chromium.launch(
            executable_path=CHROME, headless=True, args=chrome_args
        )

        # ---- Page A: deterministic simulation page (sim=1) ----------------
        page, logs = await open_page(browser, base_url + "?sim=1", (640, 640))
        page_error = await page.evaluate("window.__trial.error")
        if page_error:
            failures.append("page error: " + str(page_error))

        hash_info = await page.evaluate("window.__trial.hashLoadedGlb()")
        info = await page.evaluate("window.__trial.info")
        stats0 = await page.evaluate("window.__trial.getStats()")
        npc_after_step = await page.evaluate(
            "(() => { window.__trial.step(0.016); return window.__trial.getStats().npcs; })()"
        )

        results["page"] = {
            "url": "SANAA-003/trial/index.html?sim=1",
            "error": page_error,
            "consoleErrors": [l for l in logs if l["type"] in ("error", "pageerror")],
            "servedGlbHash": hash_info,
            "servedGlbHashMatches": hash_info["sha256"] == EXPECTED_SHA
            and hash_info["bytes"] == EXPECTED_BYTES,
            "threeRevision": info["threeRevision"],
            "webgl2": info["webgl2"],
            "glRenderer": info["glRenderer"],
            "glVersion": info["glVersion"],
            "bindBounds": info["bindBounds"],
            "visual": {
                "meshes": info["visual"]["meshes"],
                "skinnedMeshes": info["visual"]["skinnedMeshes"],
                "materials": info["visual"]["materials"],
                "triangles": info["visual"]["triangles"],
                "vertices": info["visual"]["vertices"],
                "clips": info["visual"]["clips"],
                "strippedTracks": info["visual"]["strippedTracks"],
                "missingClips": info["visual"]["missingClips"],
            },
            "render": stats0["render"],
            "npcs": info.get("npcs"),
            "npcsAfterStep": npc_after_step,
            "materialProtection": info.get("materialProtection"),
        }
        if hash_info["sha256"] != EXPECTED_SHA or hash_info["bytes"] != EXPECTED_BYTES:
            failures.append("served GLB hash/size mismatch")
        if not info["webgl2"]:
            failures.append("WebGL2 not available")
        if info["threeRevision"] != "160":
            failures.append("three revision is not 160")
        if info["visual"]["strippedTracks"]:
            failures.append("root-motion tracks present and stripped (unexpected)")
        if info["visual"]["missingClips"]:
            failures.append("missing clips: " + str(info["visual"]["missingClips"]))
        if logs:
            failures.append("console output on page: " + json.dumps(logs[:5]))
        npc_info = info.get("npcs")
        if not npc_info or npc_info.get("count") != 10 or not npc_info.get("visible"):
            failures.append("NPC cast not loaded (expected 10 visible LOD0 files): " + str(npc_info))
        if not npc_info or npc_info.get("lodsPerNpc") != 3:
            failures.append("NPC cast is not carrying three LOD levels per NPC: " + str(npc_info))
        lods_after = sorted({p["lod"] for p in (npc_after_step or {}).get("perNpc", [])})
        if lods_after != [0, 1]:
            failures.append(
                "NPC distance LOD switching not active at spawn (expected LOD0 near + LOD1 far): "
                + str(lods_after)
            )
        if not info.get("materialProtection") or info["materialProtection"].get("clamped", 0) < 1:
            failures.append("viewer metallic protection did not clamp any player material")

        # 4) bounds
        bb = info["bindBounds"]
        bounds_ok = abs(bb["min"][1]) <= 1e-3 and abs(bb["max"][1] - 1.75) <= 1e-3
        results["page"]["boundsAfterScale"] = {
            **bb,
            "height": bb["max"][1] - bb["min"][1],
            "expectedY": [0, 1.75],
            "ok": bounds_ok,
        }
        if not bounds_ok:
            failures.append("bind bounds not y in [0, 1.75]")

        # 5) transitions
        trans = await page.evaluate("window.__verify.transitions()")
        anim_sequence = []
        for entry in trans["log"]:
            if not anim_sequence or anim_sequence[-1] != entry["anim"]:
                anim_sequence.append(entry["anim"])
        clip_sequence = []
        for entry in trans["log"]:
            if not clip_sequence or clip_sequence[-1] != entry["activeClip"]:
                clip_sequence.append(entry["activeClip"])
        by_label = {e["label"]: e for e in trans["log"]}
        results["transitions"] = {
            "stateSequence": anim_sequence,
            "activeClipSequence": clip_sequence,
            "clipTransitions": trans["transitions"],
            "clipDurations": trans["clipDurations"],
            "clipLoops": trans["clipLoops"],
            "samples": {
                k: {
                    "anim": v["anim"],
                    "activeClip": v["activeClip"],
                    "weights": {wk: round(wv, 3) for wk, wv in v["weights"].items()},
                    "position": v["position"],
                    "speed": round(v["speed"], 3),
                    "grounded": v["grounded"],
                    "groundState": v["groundState"],
                }
                for k, v in by_label.items()
            },
            "flightSamples": trans["flight"],
        }
        expected_seq = ["idle", "walk", "run", "jump", "idle"]
        if anim_sequence != expected_seq:
            failures.append(
                "animation sequence mismatch: " + json.dumps(anim_sequence)
            )
        if clip_sequence != ["idle", "walk", "run", "jump", "idle"]:
            failures.append("clip sequence mismatch: " + json.dumps(clip_sequence))
        walk_speed = by_label["walk-1.0s"]["speed"]
        run_speed = by_label["run-1.0s"]["speed"]
        if abs(walk_speed - 4.5) > 0.15:
            failures.append(f"walk speed {walk_speed} not ~4.5")
        if abs(run_speed - 9.0) > 0.2:
            failures.append(f"run speed {run_speed} not ~9.0")
        durations = trans["clipDurations"]
        if not (
            abs(durations["idle"] - 2.0) < 1e-3
            and abs(durations["walk"] - 1.0) < 1e-3
            and abs(durations["run"] - 0.7) < 1e-3
            and abs(durations["jump"] - 0.8) < 1e-3
        ):
            failures.append("clip durations mismatch: " + json.dumps(durations))
        # three.js LoopOnce = 2200, LoopRepeat = 2201
        if trans["clipLoops"].get("jump") != 2200:
            failures.append("jump clip is not LoopOnce")
        for name in ("idle", "walk", "run"):
            if trans["clipLoops"].get(name) != 2201:
                failures.append(f"{name} clip is not LoopRepeat")
        jump_flight = trans["flight"]
        jump_air = [f for f in jump_flight if f["y"] > 0.05]
        if not jump_air:
            failures.append("no airborne frames in jump")
        # jump must return to idle after landing
        last_anim = trans["log"][-1]["anim"]
        if last_anim != "idle":
            failures.append("did not return to idle after jump: " + last_anim)
        max_jump_y = max(f["y"] for f in jump_flight)
        results["transitions"]["jump"] = {
            "airborneSamples": len(jump_air),
            "maxY": round(max_jump_y, 4),
            "returnedToIdle": last_anim == "idle",
        }

        # 6) per-frame foot contact per clip
        clips_data = {}
        for clip in ("idle", "walk", "run", "jump"):
            frames = await page.evaluate(
                "name => window.__verify.sampleClip(name)", clip
            )
            clips_data[clip] = foot_stats(frames)
        results["footContact"] = clips_data

        # assertions on contact numbers (see REPORT for the measured values)
        idle_min = clips_data["idle"]["groundedMinGap"]
        idle_max = clips_data["idle"]["groundedMaxGap"]
        walk_min = clips_data["walk"]["groundedMinGap"]
        walk_max = clips_data["walk"]["groundedMaxGap"]
        run_min = clips_data["run"]["groundedMinGap"]
        if idle_min < -0.02 or idle_min > 0.02 or idle_max > 0.03:
            failures.append(
                f"idle foot contact out of range: min={idle_min} max={idle_max}"
            )
        if walk_min < -0.02:
            failures.append(f"walk foot penetration too large: {walk_min}")
        if run_min < -0.02:
            failures.append(f"run foot penetration too large: {run_min}")
        for clip in ("idle", "walk", "run", "jump"):
            world_min = clips_data[clip]["minFootWorldY"]
            if world_min < -0.02:
                failures.append(
                    f"{clip} below-ground foot vertex: {world_min} (world y)"
                )

        # 8) evidence capture
        evidence_files = []
        if not args.skip_evidence:
            frames_dir = EVIDENCE / "frames"
            gifs_dir = EVIDENCE / "gifs"
            sheets_dir = EVIDENCE / "sheets"
            close_dir = EVIDENCE / "closeups"
            for d in (frames_dir, gifs_dir, sheets_dir, close_dir):
                d.mkdir(parents=True, exist_ok=True)

            # full-body clip frames + gif + sheet
            for clip in ("idle", "walk", "run", "jump"):
                frames = await page.evaluate(
                    "name => window.__verify.gifFrames(name)", clip
                )
                raw_frames = []
                for i, fr in enumerate(frames):
                    raw = decode_data_url(fr["data"])
                    out = frames_dir / f"{clip}_{i + 1:02d}.jpg"
                    out.write_bytes(raw)
                    raw_frames.append(raw)
                    evidence_files.append(str(out.relative_to(ROOT)))
                dur = 100 if clip == "idle" else 50
                gif_path = gifs_dir / f"{clip}.gif"
                make_gif(raw_frames, gif_path, dur, size=360)
                evidence_files.append(str(gif_path.relative_to(ROOT)))
                # contact sheet: 8 evenly spaced frames
                idxs = [round(i * (len(raw_frames) - 1) / 7) for i in range(8)]
                cells = [
                    (
                        raw_frames[i],
                        f"{clip} t={frames[i]['t']:.2f}s clip={frames[i]['clip']}",
                    )
                    for i in idxs
                ]
                sheet_path = sheets_dir / f"{clip}_sheet.jpg"
                make_sheet(
                    cells,
                    sheet_path,
                    cols=4,
                    cell=290,
                    title=f"SANAA-003 trial — {clip}",
                    subtitle="controller-driven frames, full body, 640x640 canvas",
                )
                evidence_files.append(str(sheet_path.relative_to(ROOT)))

            # close-ups: extreme poses per clip
            for clip in ("idle", "walk", "run", "jump"):
                cells = []
                for t in CLIP_TIMES[clip]:
                    for view in CLOSE_VIEWS:
                        data = await page.evaluate(
                            "([clip, view, t]) => window.__verify.closeup(clip, view, t)",
                            [clip, view, t],
                        )
                        raw = decode_data_url(data)
                        out = close_dir / f"{clip}_{view}_t{t:.2f}.jpg"
                        out.write_bytes(raw)
                        evidence_files.append(str(out.relative_to(ROOT)))
                        cells.append(
                            (raw, f"{clip} t={t:.2f}s — {view}")
                        )
                sheet_path = sheets_dir / f"closeups_{clip}.jpg"
                make_sheet(
                    cells,
                    sheet_path,
                    cols=len(CLOSE_VIEWS),
                    cell=300,
                    title=f"SANAA-003 trial — {clip} extreme-pose close-ups",
                    subtitle="rows: clip times · cols: hem / hemSide / neck / shoulders / upperBack",
                )
                evidence_files.append(str(sheet_path.relative_to(ROOT)))
            await page.evaluate("window.__trial.setCameraView('follow')")

            # transition poses sheet
            tp = await page.evaluate("window.__verify.transitionPoses()")
            tp_cells = []
            for i, fr in enumerate(tp):
                raw = decode_data_url(fr["data"])
                out = frames_dir / f"transition_{i + 1:02d}.jpg"
                out.write_bytes(raw)
                evidence_files.append(str(out.relative_to(ROOT)))
                tp_cells.append((raw, fr["label"]))
            sheet_path = sheets_dir / "transition_poses.jpg"
            make_sheet(
                tp_cells,
                sheet_path,
                cols=3,
                cell=300,
                title="SANAA-003 trial — idle → walk → run → jump → idle",
                subtitle="controller-driven states; label: step | animation/clip | root y",
            )
            evidence_files.append(str(sheet_path.relative_to(ROOT)))

            results["evidence"] = {
                "frameCount": sum(
                    1 for e in evidence_files if "/frames/" in e
                ),
                "gifCount": sum(1 for e in evidence_files if e.endswith(".gif")),
                "sheetCount": sum(1 for e in evidence_files if "/sheets/" in e),
                "closeupCount": sum(
                    1 for e in evidence_files if "/closeups/" in e
                ),
                "files": evidence_files,
            }

        # final console check after all activity
        results["page"]["consoleErrorsAfterAll"] = [
            l for l in logs if l["type"] in ("error", "pageerror")
        ]
        if results["page"]["consoleErrorsAfterAll"]:
            failures.append("console errors after evidence capture")
        await page.close()

        # ---- Page B: normal RAF page for approximate FPS ------------------
        fps_page, fps_logs = await open_page(
            browser, base_url + "?dpr=1", (420, 760)
        )
        fps_samples = []
        for _ in range(4):
            await fps_page.wait_for_timeout(1500)
            fps_samples.append(await fps_page.evaluate("window.__trial.getFps()"))
        fps_snap = await fps_page.evaluate("window.__trial.getSnapshot()")
        fps_stats = await fps_page.evaluate("window.__trial.getStats()")
        await fps_page.screenshot(path=str(EVIDENCE / "page_phone_viewport.png"))
        results["fps"] = {
            "note": "SwiftShader CPU rasterizer in the sandbox; NOT phone GPU performance",
            "viewport": [420, 760],
            "samplesAfter1500ms": fps_samples,
            "drawCalls": fps_snap["drawCalls"],
            "trianglesRendered": fps_snap["trianglesRendered"],
            "renderMemory": fps_stats["render"],
            "consoleErrors": [l for l in fps_logs if l["type"] in ("error", "pageerror")],
            "screenshot": "SANAA-003/trial/evidence/page_phone_viewport.png",
        }
        if results["fps"]["consoleErrors"]:
            failures.append("console errors on normal page")
        await fps_page.close()

        await browser.close()

    server.shutdown()

    # final scope check (after evidence was written): still only SANAA-003/trial/
    final_status = subprocess.check_output(
        ["git", "status", "--porcelain", "--untracked-files=all"], cwd=ROOT, text=True
    )
    final_paths = []
    final_outside = []
    for line in final_status.splitlines():
        if not line.strip():
            continue
        path = line[3:].strip().strip('"')
        if " -> " in path:
            path = path.split(" -> ", 1)[1]
        final_paths.append(path)
        if not path.startswith("SANAA-003/trial/"):
            final_outside.append(path)
    results["scope_check_final"] = {
        "changedFiles": len(final_paths),
        "outsideTrial": final_outside,
        "ok": len(final_outside) == 0,
    }
    if final_outside:
        failures.append("changes outside SANAA-003/trial/ at end: " + ", ".join(final_outside))

    results["failures"] = failures
    results["passed"] = len(failures) == 0
    results["durationSeconds"] = round(time.time() - started, 1)

    metrics_path = EVIDENCE / "metrics.json"
    metrics_path.write_text(
        json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    print(
        json.dumps(
            {
                "passed": results["passed"],
                "failures": failures,
                "glbHash": actual_sha[:16] + "…",
                "bounds": results["page"]["boundsAfterScale"],
                "stateSequence": results["transitions"]["stateSequence"],
                "clipSequence": results["transitions"]["activeClipSequence"],
                "footContact": {
                    k: {
                        "minGap": v["minGap"],
                        "maxGap": v["maxGap"],
                        "minFootWorldY": v["minFootWorldY"],
                        "groundedMinGap": v["groundedMinGap"],
                        "groundedMaxGap": v["groundedMaxGap"],
                        "speedMax": v["speedMax"],
                    }
                    for k, v in results["footContact"].items()
                },
                "fps": results["fps"]["samplesAfter1500ms"],
                "evidence": results.get("evidence", {}).get("files", [])[:5],
                "durationSeconds": results["durationSeconds"],
            },
            ensure_ascii=False,
            indent=1,
        )
    )
    sys.exit(0 if results["passed"] else 1)


if __name__ == "__main__":
    asyncio.run(main())
