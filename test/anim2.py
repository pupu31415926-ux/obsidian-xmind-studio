import os
import asyncio
from playwright.async_api import async_playwright
from PIL import Image
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),"out")
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME","/usr/bin/google-chrome"), args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width":1300,"height":760})
        await pg.goto(f"file://{OUT}/index.html"); await pg.wait_for_function("window.ready")
        await pg.evaluate("ed.loadWorkbook(sample('rainbow')); ed.panel.setVisible(false,false)")
        await pg.wait_for_timeout(500)
        c = await pg.evaluate("ed.sheet.rootTopic.children.attached[1].id")
        clip={"x":560,"y":250,"width":560,"height":300}
        frames=[]
        # slow animations 4x for capture
        await pg.evaluate("document.timeline && (window.__rate=0.25)")
        async def run(label):
            await pg.evaluate("for (const a of document.getAnimations()) a.playbackRate=1")
            await pg.evaluate(f"ed.toggleFold('{c}'); for (const a of document.getAnimations()) a.playbackRate=0.25")
            for i in range(4):
                await pg.wait_for_timeout(240)
                f=f"{OUT}/a2-{label}-{i}.png"; await pg.screenshot(path=f, clip=clip); frames.append(f)
            await pg.wait_for_timeout(800)
        await run("fold"); await run("unfold")
        ims=[Image.open(f) for f in frames]; w,h=ims[0].size
        out=Image.new('RGB',(w*4+30,h*2+10),'white')
        for i,im in enumerate(ims): out.paste(im,((i%4)*(w+10),(i//4)*(h+10)))
        out.save(f"{OUT}/a2-grid.png")
        await b.close()
asyncio.run(main())
