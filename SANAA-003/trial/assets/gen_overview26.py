"""Overview board: all 26 clips, 6 frames each, side view."""
import asyncio, os, io, json
from PIL import Image, ImageDraw
from playwright.async_api import async_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
BASE = 'http://127.0.0.1:8766/workspace/sanaa-side-edit/anim-26/media/viewer26.html'
CELL = 190; N = 6
VIEW = {'Idle': ('front', 2.5, 0.0), 'Walk': ('side', 2.6, 0.0), 'Run': ('side', 2.6, 0.0),
        'Sprint': ('side', 2.6, 0.0), 'Jump': ('side', 2.9, 0.12), 'Fall': ('34', 2.6, 0.10),
        'Land': ('side', 2.6, 0.0), 'Crouch': ('34', 2.5, 0.0), 'Climb': ('34', 2.7, 0.15),
        'Turn': ('front', 2.7, 0.0), 'Jump Start': ('side', 2.6, 0.0), 'Jump Loop': ('34', 2.8, 0.15),
        'Jump Land': ('side', 2.6, 0.0), 'Hard Landing': ('side', 2.6, 0.0),
        'Running Jump': ('side', 2.9, 0.10), 'Long Jump': ('side', 2.9, 0.10),
        'Vault Low': ('side', 2.8, 0.20), 'Vault High': ('side', 2.8, 0.20),
        'Climb Up': ('side', 2.8, 0.10), 'Climb Down': ('side', 2.6, 0.0),
        'Mantle': ('side', 2.8, 0.10), 'Drop Down': ('side', 2.6, 0.0),
        'Roll Landing': ('side', 3.0, 0.05), 'Get Up': ('side', 2.9, 0.0),
        'Ladder Climbing': ('34', 2.7, 0.10), 'Obstacle Traversal': ('side', 2.7, 0.0)}

async def main():
    m = json.load(open(os.path.join(HERE, 'verify26_metrics.json')))
    names = list(m.keys())
    rows = []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True,
            args=['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--disable-dev-shm-usage'])
        for name in names:
            view, dist, ty = VIEW[name]; dur = m[name]['dur']
            page = await browser.new_page(viewport={'width': CELL, 'height': CELL})
            await page.goto(f"{BASE}?clip={name}&view={view}&dist={dist}&targetY={ty}&t=0", wait_until='load')
            await page.wait_for_function('window.__ready === true', timeout=30000)
            fr = []
            for i in range(N):
                await page.evaluate(f'window.__seek({dur * i / N})')
                fr.append(Image.open(io.BytesIO(await page.screenshot())).convert('RGB'))
            await page.close()
            rows.append((name, dur, fr))
        await browser.close()
    for part, chunk in (('a', rows[:13]), ('b', rows[13:])):
        W = 170 + N * CELL; H = 22 + len(chunk) * (CELL + 4)
        im = Image.new('RGB', (W, H), (22, 26, 32)); d = ImageDraw.Draw(im)
        d.text((6, 5), f"SANAA-003 v7 — 26 clips ({'1-13' if part == 'a' else '14-26'}) — 6 frames each", fill=(235, 235, 235))
        for r, (name, dur, fr) in enumerate(chunk):
            y = 22 + r * (CELL + 4)
            d.text((6, y + 80), f"{name}\n{dur:.2f}s", fill=(245, 245, 245))
            for i, f in enumerate(fr):
                im.paste(f, (170 + i * CELL, y))
        im.save(os.path.join(HERE, 'media', f'overview26_{part}.jpg'), quality=87)
        print('ok', part)

asyncio.run(main())
