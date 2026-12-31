#!/usr/bin/env python3
"""SANAA-006 — render the coloured preview sheets (headless Chrome + three.js).

Renders every character through the three.js GLTFLoader viewer (viewer/preview.html)
and composes labelled sheets with PIL into SANAA-006/previews/:
  01-roster-front.png      — all 8 characters, front view, Idle
  02-roster-34.png         — all 8 characters, 3/4 view
  03-faces.png             — face close-ups (eyes, brows, mouth visible)
  04-animations.jpg        — 8 characters x 5 clips (Idle, Walk, Run, Sit, Wave)
  05-single-<slug>.png     — one full-body card per character (3/4 view)

Usage: python3 SANAA-006/tools/make_previews.py
"""
import asyncio
import functools
import http.server
import io
import json
import os
import sys
import threading
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from playwright.async_api import async_playwright

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
CHARS = ROOT / "characters"
PREV = ROOT / "previews"
PREV.mkdir(exist_ok=True)
TMP = Path("/tmp/sanaa006_shots")
TMP.mkdir(exist_ok=True)
CHROME = "/usr/bin/google-chrome"
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FONT_R = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"

CHARS_META = [
    ("01", "01-young-man-brown-blazer.glb", "01 · Young Man — Brown Blazer", "شاب ١ — بليزر بني"),
    ("02", "02-young-man-navy-blazer.glb", "02 · Young Man — Navy Blazer", "شاب ٢ — بدلة كحلي"),
    ("03", "03-young-man-grey-blazer.glb", "03 · Young Man — Grey Blazer", "شاب ٣ — بدلة رمادية"),
    ("04", "04-woman-hijab-abaya.glb", "04 · Woman — Hijab & Abaya", "فتاة — حجاب وعباية"),
    ("05", "05-vendor-fruit-seller.glb", "05 · Vendor — Fruit Seller", "البائع"),
    ("06", "06-bus-driver.glb", "06 · Bus Driver", "سائق الباص"),
    ("07", "07-soldier.glb", "07 · Soldier", "العسكري"),
    ("08", "08-traffic-officer.glb", "08 · Traffic Officer", "رجل المرور"),
]
CLIPS = [("Idle", 0.4), ("Walk", 0.25), ("Run", 0.10), ("Sit", 0.6), ("Wave", 0.9)]


class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve():
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 8893), functools.partial(H, directory=str(ROOT)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()


async def render_all():
    base = "http://127.0.0.1:8893/viewer/preview.html"
    shots = {}

    async def one(page, name, glb, clip, t, cam, tgt, w, h, fov=28, yaw=0):
        q = [f"mode=single", f"files=../characters/{glb}", f"poses={clip}:{t}",
             f"cam={cam}", f"target={tgt}", f"fov={fov}", f"w={w}", f"h={h}", f"yaw={yaw}"]
        if name.startswith("face_"):
            q.append("ground=0")
        await page.set_viewport_size({"width": w, "height": h})
        await page.goto(base + "?" + "&".join(q), wait_until="load")
        await page.wait_for_function("window.__report && window.__report.ready === true", timeout=60000)
        await page.wait_for_timeout(250)
        p = TMP / name
        await page.screenshot(path=str(p))
        shots[name] = str(p)

    async with async_playwright() as pw:
        browser = await pw.chromium.launch(
            executable_path=CHROME, headless=True,
            args=["--no-sandbox", "--enable-unsafe-swiftshader", "--use-angle=swiftshader",
                  "--disable-dev-shm-usage", "--force-device-scale-factor=1"])
        page = await browser.new_page(viewport={"width": 520, "height": 780})
        errs = []
        page.on("pageerror", lambda e: errs.append(str(e)))
        for cid, glb, en, ar in CHARS_META:
            k = {"01": 1.76, "02": 1.74, "03": 1.78, "04": 1.63, "05": 1.70, "06": 1.76,
                 "07": 1.78, "08": 1.75}[cid] / 1.75
            hs = 0.95 if cid == "04" else 1.0
            hc = 1.535 * k + 0.095 * hs
            # full-body 3/4
            await one(page, f"full34_{cid}.png", glb, "Idle", 0.4, "1.95,1.02,3.2", "0,0.88,0", 520, 780)
            # full-body front
            await one(page, f"front_{cid}.png", glb, "Idle", 0.4, "0,1.0,4.1", "0,0.90,0", 520, 780)
            # face close-up
            await one(page, f"face_{cid}.png", glb, "Idle", 0.4, f"0,{hc:.3f},0.64", f"0,{hc - 0.012:.3f},0", 460, 460, fov=25)
            # animation tiles (3/4)
            for clip, t in CLIPS:
                if clip == "Sit":
                    cam, tgt = "1.95,0.82,3.05", "0,0.60,0.12"
                elif clip == "Wave":
                    cam, tgt = "1.95,1.05,3.25", "0,0.92,0"
                else:
                    cam, tgt = "1.95,1.02,3.2", "0,0.85,0"
                await one(page, f"anim_{cid}_{clip}.png", glb, clip, t, cam, tgt, 300, 410, fov=28)
        await browser.close()
    return shots, errs


def font(sz, bold=True):
    return ImageFont.truetype(FONT if bold else FONT_R, sz)


def compose_grid(items, cols, tile, title=None, labels=True, out="out.png", label_h=46, pad=10, bg=(141, 153, 171)):
    """items: list of (label, image_path)."""
    tw, th = tile
    n = len(items)
    rows = (n + cols - 1) // cols
    head = 64 if title else 0
    W = cols * (tw + pad) + pad
    H = head + rows * (th + label_h + pad) + pad
    sheet = Image.new("RGB", (W, H), bg)
    d = ImageDraw.Draw(sheet)
    if title:
        d.text((pad + 6, 14), title, font=font(30), fill=(22, 30, 42))
    for i, (lab, path) in enumerate(items):
        r, c = divmod(i, cols)
        x = pad + c * (tw + pad)
        y = head + pad + r * (th + label_h + pad)
        im = Image.open(path).convert("RGB")
        if im.size != (tw, th):
            im = im.resize((tw, th), Image.LANCZOS)
        sheet.paste(im, (x, y))
        if labels:
            f = font(20)
            tw_ = d.textlength(lab, font=f)
            d.text((x + (tw - tw_) / 2, y + th + 10), lab, font=f, fill=(20, 28, 38))
    sheet.save(out)
    return out


def compose_anim(items_by_clip, out):
    """8 columns (characters) x 5 rows (clips) with row labels."""
    tile_w, tile_h = 300, 410
    lab_w = 92
    head = 60
    rows = len(CLIPS)
    cols = len(CHARS_META)
    pad = 6
    W = lab_w + cols * (tile_w + pad) + pad + 30
    H = head + rows * (tile_h + pad) + 86
    sheet = Image.new("RGB", (W, H), (141, 153, 171))
    d = ImageDraw.Draw(sheet)
    d.text((20, 14), "SANAA-006 — Yemeni character roster · 5 clips per character  (Idle 2.0s · Walk 1.0s · Run 0.7s · Sit 2.0s · Wave 2.0s)",
           font=font(26), fill=(20, 28, 38))
    for r, (clip, t) in enumerate(CLIPS):
        y = head + pad + r * (tile_h + pad)
        d.text((16, y + tile_h // 2 - 16), clip, font=font(30), fill=(20, 28, 38))
        d.text((16, y + tile_h // 2 + 22), f"t={t}", font=font(15, False), fill=(40, 48, 60))
        for c, (cid, glb, en, ar) in enumerate(CHARS_META):
            x = lab_w + pad + c * (tile_w + pad)
            im = Image.open(TMP / f"anim_{cid}_{clip}.png").convert("RGB")
            sheet.paste(im.resize((tile_w, tile_h), Image.LANCZOS), (x, y))
    ylab = head + pad + rows * (tile_h + pad) + 8
    for c, (cid, glb, en, ar) in enumerate(CHARS_META):
        x = lab_w + pad + c * (tile_w + pad)
        f = font(18)
        lab = f"{cid} {en.split('· ')[1]}"
        tw_ = d.textlength(lab, font=f)
        d.text((x + (tile_w - tw_) / 2, ylab), lab, font=f, fill=(20, 28, 38))
    sheet.save(out, quality=90)
    return out


def main():
    serve()
    shots, errs = asyncio.run(render_all())
    if errs:
        print("page errors:", errs)
    # 1 roster front (4x2, bigger tiles)
    items = [(f"{en}", shots[f"front_{cid}.png"]) for cid, glb, en, ar in CHARS_META]
    compose_grid(items, 4, (520, 780), title="SANAA-006 — Yemeni-attire roster — front view (Idle)",
                 out=str(PREV / "01-roster-front.png"), label_h=44, pad=8)
    # 2 roster 3/4
    items = [(f"{en}", shots[f"full34_{cid}.png"]) for cid, glb, en, ar in CHARS_META]
    compose_grid(items, 4, (520, 780), title="SANAA-006 — Yemeni-attire roster — 3/4 view (Idle)",
                 out=str(PREV / "02-roster-34.png"), label_h=44, pad=8)
    # 3 faces
    items = [(f"{en}", shots[f"face_{cid}.png"]) for cid, glb, en, ar in CHARS_META]
    compose_grid(items, 4, (460, 460), title="SANAA-006 — face close-ups (visible eyes, brows, mouth)",
                 out=str(PREV / "03-faces.png"), label_h=42, pad=8)
    # 4 animations
    compose_anim(None, str(PREV / "04-animations.jpg"))
    # 5 single cards
    for cid, glb, en, ar in CHARS_META:
        im = Image.open(shots[f"full34_{cid}.png"]).convert("RGB")
        d = ImageDraw.Draw(im)
        d.text((16, 14), en, font=font(22), fill=(20, 28, 38))
        d.text((16, 44), "Idle · 24 bones · 5 clips", font=font(15, False), fill=(36, 44, 56))
        im.save(PREV / f"05-single-{glb.replace('.glb', '')}.png")
    print(json.dumps({"previews": sorted(p.name for p in PREV.iterdir())}, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
