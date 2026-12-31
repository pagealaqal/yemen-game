#!/usr/bin/env python3
"""SANAA-006 — headless preview renderer (Playwright + Chrome/SwiftShader).

Usage:
  python3 render_previews.py single <file.glb> <clip> <t> <view> <out.png> [cam=..] [target=..] [yaw=..] [w=..] [h=..]
  python3 render_previews.py roster <out.png> [--files a,b,c] [--labels ..] [--poses ..]
"""
import asyncio
import functools
import http.server
import json
import os
import sys
import threading
from pathlib import Path

from playwright.async_api import async_playwright

HERE = Path(__file__).resolve().parent            # SANAA-006/tools
ROOT = HERE.parent                                 # SANAA-006
CHARS = ROOT / "characters"
EVID = ROOT / "evidence"
CHROME = "/usr/bin/google-chrome"


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve(port=8891):
    h = functools.partial(Handler, directory=str(ROOT))
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), h)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


async def shot(url, out, wait_timeout=60000, w=None, h=None):
    from urllib.parse import urlparse, parse_qs
    q = parse_qs(urlparse(url).query)
    w = int(w or (q.get("w") or ["1920"])[0])
    h = int(h or (q.get("h") or ["1080"])[0])
    async with async_playwright() as p:
        browser = await p.chromium.launch(
            executable_path=CHROME, headless=True,
            args=["--no-sandbox", "--enable-unsafe-swiftshader", "--use-angle=swiftshader",
                  "--disable-dev-shm-usage", "--force-device-scale-factor=1"])
        page = await browser.new_page(viewport={"width": w, "height": h})
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        await page.goto(url, wait_until="load")
        try:
            await page.wait_for_function("window.__report && window.__report.ready === true", timeout=wait_timeout)
        except Exception as e:
            print("TIMEOUT waiting ready:", e)
        rep = await page.evaluate("window.__report")
        await page.wait_for_timeout(400)
        await page.screenshot(path=out)
        await browser.close()
        return rep, errors


async def main():
    port = 8891
    serve(port)
    base = f"http://127.0.0.1:{port}/viewer/preview.html"
    cmd = sys.argv[1]
    if cmd == "single":
        f, clip, t, out = sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[6]
        q = [f"mode=single", f"files=../characters/{f}", f"poses={clip}:{t}"]
        for kv in sys.argv[7:]:
            q.append(kv)
        url = base + "?" + "&".join(q)
        rep, err = await shot(url, out)
        print(json.dumps({"out": out, "report": rep, "errors": err})[:600])
    elif cmd == "roster":
        out = sys.argv[2]
        files = []
        labels = []
        poses = []
        i = 3
        while i < len(sys.argv):
            a = sys.argv[i]
            if a == "--files":
                files = sys.argv[i + 1].split(","); i += 2
            elif a == "--labels":
                labels = sys.argv[i + 1]; i += 2
            elif a == "--poses":
                poses = sys.argv[i + 1]; i += 2
            else:
                i += 1
        q = ["mode=roster", "files=" + ",".join("../characters/" + f for f in files)]
        if labels:
            q.append("labels=" + labels)
        if poses:
            q.append("poses=" + ",".join(poses))
        url = base + "?" + "&".join(q)
        rep, err = await shot(url, out)
        print(json.dumps({"out": out, "report": rep, "errors": err})[:1200])


if __name__ == "__main__":
    asyncio.run(main())
