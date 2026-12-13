import os
import asyncio
from playwright.async_api import async_playwright
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),"out")
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME","/usr/bin/google-chrome"), args=["--no-sandbox"])
        for lang in ["ja","de","ru","zh-TW"]:
            pg = await b.new_page(viewport={"width":1300,"height":760})
            await pg.add_init_script(f"window.__lang='{lang}'")
            await pg.goto(f"file://{OUT}/index.html"); await pg.wait_for_function("window.ready")
            await pg.evaluate("ed.loadWorkbook(sample('classic')); ed.select(ed.sheet.rootTopic.children.attached[0].id); ed.panel.tab='style'; ed.panel.refresh()")
            await pg.wait_for_timeout(400)
            await pg.screenshot(path=f"{OUT}/lang-{lang}.png", clip={"x":1000,"y":0,"width":300,"height":760})
            await pg.close()
        await b.close()
asyncio.run(main())
