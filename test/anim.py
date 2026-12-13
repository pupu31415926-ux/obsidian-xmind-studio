import os
import asyncio
from playwright.async_api import async_playwright
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),"out")
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME","/usr/bin/google-chrome"), args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width":1300,"height":760})
        logs=[]
        pg.on("pageerror", lambda e: logs.append("PAGEERROR: "+str(e)))
        await pg.goto(f"file://{OUT}/index.html"); await pg.wait_for_function("window.ready")
        await pg.evaluate("ed.loadWorkbook(sample('classic')); ed.panel.setVisible(false,false)")
        await pg.wait_for_timeout(500)
        c = await pg.evaluate("ed.sheet.rootTopic.children.attached[0].id")
        await pg.evaluate(f"ed.select('{c}'); ed.focus()")
        await pg.keyboard.press("Control+/")
        for i,t in enumerate([40,90,300]):
            await pg.wait_for_timeout(t if i==0 else t-[40,90,300][i-1])
            await pg.screenshot(path=f"{OUT}/anim-fold-{i}.png", clip={"x":500,"y":180,"width":560,"height":360})
        await pg.keyboard.press("Control+/")
        await pg.wait_for_timeout(90)
        await pg.screenshot(path=f"{OUT}/anim-unfold-mid.png", clip={"x":500,"y":180,"width":560,"height":360})
        await pg.wait_for_timeout(400)
        await pg.keyboard.press("Tab"); await pg.keyboard.press("Escape")
        await pg.wait_for_timeout(400)
        n = await pg.evaluate("document.getAnimations().length")
        print("lingering animations:", n, logs)
        await b.close()
asyncio.run(main())
