import os
import asyncio, sys, json
from playwright.async_api import async_playwright
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),"out")
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME","/usr/bin/google-chrome"), args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width":1400,"height":820})
        logs=[]
        pg.on("console", lambda m: logs.append(m.type+": "+m.text))
        pg.on("pageerror", lambda e: logs.append("PAGEERROR: "+str(e)))
        await pg.goto(f"file://{OUT}/index.html")
        await pg.wait_for_function("window.ready")
        for theme, st in [("classic","org.xmind.ui.map.unbalanced"),("rainbow","org.xmind.ui.map.clockwise"),("business","org.xmind.ui.logic.right"),("dark","org.xmind.ui.org-chart.down"),("fresh","org.xmind.ui.tree.right"),("blueprint","org.xmind.ui.timeline.horizontal"),("sunset","org.xmind.ui.brace.right"),("minimal","org.xmind.ui.logic.left")]:
            await pg.evaluate(f"ed.loadWorkbook(sample('{theme}','{st}'))")
            await pg.wait_for_timeout(150)
            await pg.screenshot(path=f"{OUT}/shot-{theme}.png")
        print("\n".join(logs[:40]))
        await b.close()
asyncio.run(main())
