"""Screenshots of the format panel in light and dark mode (for visual review)."""
import os, sys, asyncio
from playwright.async_api import async_playwright
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")
TAG = sys.argv[1] if len(sys.argv) > 1 else "panel"

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"), args=["--no-sandbox"])
        for mode in ["light", "dark"]:
            pg = await b.new_page(viewport={"width": 1100, "height": 1000}, device_scale_factor=2)
            await pg.goto(f"file://{OUT}/index.html?{mode}")
            await pg.wait_for_function("window.ready")
            await pg.evaluate("window.__lang='zh'; ed.loadWorkbook(sample('classic'))")
            await pg.wait_for_timeout(300)
            await pg.evaluate("""(()=>{let id;const w=t=>{if(t.title==='用户访谈')id=t.id;(t.children?.attached??[]).forEach(w)};w(ed.sheet.rootTopic);ed.select(id)})()""")
            await pg.wait_for_timeout(400)
            panel = pg.locator(".xs-panel")
            await panel.screenshot(path=f"{OUT}/{TAG}-style-{mode}.png")
            await pg.evaluate("document.querySelectorAll('.xs-color-field')[2].click()")
            await pg.wait_for_timeout(300)
            await panel.screenshot(path=f"{OUT}/{TAG}-palette-{mode}.png")
            await pg.keyboard.press("Escape")
            await pg.wait_for_timeout(100)
            await pg.evaluate("document.querySelectorAll('.xs-panel-tab')[1].click()")
            await pg.wait_for_timeout(300)
            await panel.screenshot(path=f"{OUT}/{TAG}-topic-{mode}.png")
            await pg.evaluate("ed.sel.clear(); ed.paintSelection(); ed.panel.refresh()")
            await pg.wait_for_timeout(300)
            await panel.screenshot(path=f"{OUT}/{TAG}-map-{mode}.png")
            await pg.close()
        await b.close()
asyncio.run(main())
