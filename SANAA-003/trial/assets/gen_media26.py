"""Render contact sheets + gifs for all 26 v7 clips via the local viewer."""
import asyncio, os, io, json, sys
from PIL import Image, ImageDraw
from playwright.async_api import async_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'media')
BASE = 'http://127.0.0.1:8766/workspace/sanaa-side-edit/anim-26/media/viewer26.html'

VIEWS = {  # view, dist, targetY, frames
    'Idle': ('front', 2.5, 0.0, 10),
    'Walk': ('side', 2.6, 0.0, 12),
    'Run': ('side', 2.6, 0.0, 12),
    'Sprint': ('side', 2.6, 0.0, 12),
    'Jump': ('side', 2.9, 0.12, 14),
    'Fall': ('34', 2.6, 0.10, 8),
    'Land': ('side', 2.6, 0.0, 12),
    'Crouch': ('34', 2.5, 0.0, 10),
    'Climb': ('34', 2.7, 0.15, 12),
    'Turn': ('front', 2.7, 0.0, 12),
    'Jump Start': ('side', 2.6, 0.0, 10),
    'Jump Loop': ('34', 2.8, 0.15, 10),
    'Jump Land': ('side', 2.6, 0.0, 12),
    'Hard Landing': ('side', 2.6, 0.0, 14),
    'Running Jump': ('side', 2.9, 0.10, 12),
    'Long Jump': ('side', 2.9, 0.10, 16),
    'Vault Low': ('side', 2.8, 0.20, 14),
    'Vault High': ('side', 2.8, 0.20, 16),
    'Climb Up': ('side', 2.8, 0.10, 16),
    'Climb Down': ('side', 2.6, 0.0, 12),
    'Mantle': ('side', 2.8, 0.10, 16),
    'Drop Down': ('side', 2.6, 0.0, 12),
    'Roll Landing': ('side', 3.0, 0.05, 16),
    'Get Up': ('side', 2.9, 0.0, 14),
    'Ladder Clamping': ('34', 2.7, 0.10, 12),
    'Ladder Climbing': ('34', 2.7, 0.10, 12),
    'Obstacle Traversal': ('side', 2.7, 0.00, 12),
}
SIZE = 300

async def main():
    os.makedirs(OUT + '/sheets', exist_ok=True); os.makedirs(OUT + '/gifs', exist_ok=True)
    durs = json.load(open(os.path.join(HERE, 'verify26_metrics.json')))
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True,
            args=['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--disable-dev-shm-usage'])
        for name, m in durs.items():
            view, dist, ty, n = VIEWS.get(name, ('34', 2.6, 0.0, 10))
            dur = m['dur']
            page = await browser.new_page(viewport={'width': SIZE, 'height': SIZE})
            errs = []
            page.on('pageerror', lambda e: errs.append(str(e)))
            url = f"{BASE}?clip={name}&view={view}&dist={dist}&targetY={ty}&t=0"
            await page.goto(url, wait_until='load')
            await page.wait_for_function('window.__ready === true', timeout=30000)
            e = await page.evaluate('window.__error || null')
            frames = []
            for i in range(n):
                t = dur * i / n
                await page.evaluate(f'window.__seek({t})')
                buf = await page.screenshot()
                frames.append(Image.open(io.BytesIO(buf)).convert('RGB'))
            await page.close()
            cols = min(n, 8); rows = (n + cols - 1) // cols
            sheet = Image.new('RGB', (SIZE * cols, SIZE * rows + 22), (22, 26, 32))
            d = ImageDraw.Draw(sheet)
            d.text((6, 5), f"{name}  ({dur:.3f}s, {m['keys']} keys)  view={view}", fill=(235, 235, 235))
            for i, im in enumerate(frames):
                sheet.paste(im, ((i % cols) * SIZE, 22 + (i // cols) * SIZE))
            sheet.save(f"{OUT}/sheets/{name.replace(' ', '_')}_sheet.jpg", quality=88)
            gif = [im.resize((SIZE // 2, SIZE // 2)) for im in frames]
            gif[0].save(f"{OUT}/gifs/{name.replace(' ', '_')}.gif", save_all=True, append_images=gif[1:],
                        duration=max(40, int(dur / n * 1000)), loop=0)
            print(name, 'ok', n, 'err', e or errs or '')
        await browser.close()

asyncio.run(main())
